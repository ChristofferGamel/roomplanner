#!/usr/bin/env node
// Rigtig-browser-tjek: åbner dist/plan.html i Chromium (file://), klikker
// "Hent PNG" og bekræfter at et ikke-tomt image/png hentes uden fejl-toast.
// Brug: node tools/png-smoke.mjs [sti-til-chromium]
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const chrome = process.argv[2] || process.env.CHROMIUM || 'chromium';
const page = resolve(import.meta.dirname, '../dist/plan.html');
const dir = mkdtempSync(join(tmpdir(), 'png-smoke-'));
const dl = join(dir, 'dl');
const port = 9222 + Math.floor(Math.random() * 500);
const proc = spawn(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${join(dir, 'p')}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ok = false;
try {
  let targets;
  for (let i = 0; i < 50; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (targets.length) break; } catch {}
    await sleep(200);
  }
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const pending = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); pending.get(d.id)?.(d); };
  const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl });
  await send('Page.navigate', { url: pathToFileURL(page).href });
  await sleep(1500);
  const r = await send('Runtime.evaluate', { expression: `(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='Hent PNG'); if(!b) return 'ingen knap'; b.click(); return 'klikket'; })()`, returnByValue: true });
  if (r.result.result.value !== 'klikket') throw new Error(r.result.result.value);
  let files = [];
  for (let i = 0; i < 40 && !files.some((f) => f.endsWith('.png')); i++) { await sleep(250); try { files = readdirSync(dl); } catch {} }
  const png = files.find((f) => f.endsWith('.png'));
  if (!png) throw new Error('ingen PNG hentet');
  const buf = readFileSync(join(dl, png));
  if (buf.length < 1000 || buf.toString('latin1', 1, 4) !== 'PNG') throw new Error('ugyldig PNG');
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  if (Math.max(w, h) < 1600) throw new Error(`for lille: ${w}x${h}`);
  const t = await send('Runtime.evaluate', { expression: `document.body.innerText.includes('Kunne ikke hente PNG')`, returnByValue: true });
  if (t.result.result.value) throw new Error('fejl-toast vist');
  console.log(`OK: ${png} ${w}x${h}, ${buf.length} bytes`);
  ok = true;
  ws.close();
} catch (e) {
  console.error('FEJL:', e.message);
} finally {
  proc.kill();
  await sleep(300);
  rmSync(dir, { recursive: true, force: true });
}
process.exit(ok ? 0 : 1);
