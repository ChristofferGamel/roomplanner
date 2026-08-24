#!/usr/bin/env node
// Pakker index.html + src/*.js + src/styles.css + data/default-plan.json til én
// selvbærende HTML-fil i dist/. Ingen afhængigheder, ingen netværk på sidefod.
//
// Bundteren er bevidst lille og stiller derfor krav til kildekoden:
//   • kun `import { a, b } from './fil.js';` på én linje
//   • kun `export function|const|let|var|class` — ingen default eller export {}
//   • navne på øverste niveau skal være entydige på tværs af moduler
// Brydes en regel, stopper den med en fejl i stedet for at lave noget uforståeligt.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENTRY = path.join(root, 'src', 'main.js');

const IMPORT_RE = /^import\s*\{([^}]*)\}\s*from\s*['"](\.[^'"]+)['"];?[ \t]*$/gm;
const BAD_IMPORT_RE = /^import\s+(?!\{)/m;
const BAD_EXPORT_RE = /^export\s+(default|\{|\*)/m;
const TOP_DECL_RE = /^(?:export\s+)?(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/gm;

export function collectModules(entry) {
  const order = [];
  const seen = new Set();

  function visit(file) {
    const abs = path.resolve(file);
    if (seen.has(abs)) return;
    seen.add(abs);
    const src = fs.readFileSync(abs, 'utf8');

    if (BAD_IMPORT_RE.test(src)) {
      throw new Error(`${path.relative(root, abs)}: kun "import { … } from './fil.js'" er understøttet`);
    }
    if (BAD_EXPORT_RE.test(src)) {
      throw new Error(`${path.relative(root, abs)}: default-, stjerne- og listeeksport er ikke understøttet`);
    }

    for (const m of src.matchAll(IMPORT_RE)) {
      visit(path.resolve(path.dirname(abs), m[2]));
    }
    order.push({ file: abs, src });
  }

  visit(entry);
  return order;
}

export function bundleModules(modules) {
  const declaredIn = new Map();
  const chunks = [];

  for (const { file, src } of modules) {
    const rel = path.relative(root, file);
    for (const m of src.matchAll(TOP_DECL_RE)) {
      const name = m[1];
      // kun deklarationer der starter i kolonne 0 er på øverste niveau
      const lineStart = src.lastIndexOf('\n', m.index) + 1;
      if (m.index !== lineStart) continue;
      if (declaredIn.has(name)) {
        throw new Error(`Navnet "${name}" findes både i ${declaredIn.get(name)} og ${rel} — omdøb det ene`);
      }
      declaredIn.set(name, rel);
    }

    const body = src
      .replace(IMPORT_RE, '')
      .replace(/^export\s+(?=(async\s+)?(function|class|const|let|var)\b)/gm, '')
      .trim();

    chunks.push(`/* ---- ${rel} ---- */\n${body}`);
  }

  return chunks.join('\n\n');
}

export function buildArtifact({ title } = {}) {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'src', 'styles.css'), 'utf8');
  const plan = JSON.parse(fs.readFileSync(path.join(root, 'data', 'default-plan.json'), 'utf8'));

  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  if (!bodyMatch) throw new Error('index.html mangler <body>');
  const body = bodyMatch[1].replace(/<script\b[\s\S]*?<\/script>/gi, '').trim();

  const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
  const pageTitle = title || (titleMatch ? titleMatch[1].trim() : 'Rumplanlægger');

  const code = bundleModules(collectModules(ENTRY));

  // </script> inde i en streng ville lukke script-tagget for tidligt
  const planJson = JSON.stringify(plan).replace(/<\//g, '<\\/');

  return `<title>${pageTitle}</title>
<style>
${css.trim()}
</style>

${body}

<script type="module">
globalThis.__DEFAULT_PLAN__ = ${planJson};

${code}
</script>
`;
}

function main() {
  const out = path.join(root, 'dist', 'plan.html');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const html = buildArtifact();
  fs.writeFileSync(out, html, 'utf8');
  const kb = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1);
  console.log(`Skrev ${path.relative(root, out)} (${kb} kB)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
