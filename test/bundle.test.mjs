import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

import { buildArtifact, collectModules, bundleModules } from '../tools/bundle.mjs';

const root = new URL('..', import.meta.url);

test('modulerne kan samles i afhængighedsrækkefølge med main til sidst', () => {
  const modules = collectModules(path.join(root.pathname, 'src', 'main.js'));
  const names = modules.map((m) => path.basename(m.file));
  assert.equal(names.at(-1), 'main.js');
  assert.ok(names.indexOf('geometry.js') < names.indexOf('model.js'), 'geometry skal komme før model');
  assert.ok(names.indexOf('model.js') < names.indexOf('render.js'), 'model skal komme før render');
});

test('bundtet har ingen import- eller export-sætninger tilbage', () => {
  const code = bundleModules(collectModules(path.join(root.pathname, 'src', 'main.js')));
  assert.equal(/^import\s/m.test(code), false);
  assert.equal(/^export\s/m.test(code), false);
});

test('bundteren opdager navnesammenfald mellem moduler', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-test-'));
  fs.writeFileSync(path.join(dir, 'a.js'), 'export const DUP = 1;\n');
  fs.writeFileSync(path.join(dir, 'b.js'), "import { DUP } from './a.js';\nconst DUP2 = DUP;\nconst DUP = 2;\n");
  assert.throws(() => bundleModules(collectModules(path.join(dir, 'b.js'))), /findes både i/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('den byggede fil er selvbærende og uden eksterne kald', () => {
  const html = buildArtifact();

  assert.match(html, /<title>/);
  assert.match(html, /<style>/);
  assert.match(html, /id="plan"/);
  assert.match(html, /globalThis\.__DEFAULT_PLAN__ = \{/);

  // ingen doctype/html/head/body — artefakten leverer selv skelettet
  assert.equal(/<!doctype/i.test(html), false);
  assert.equal(/<body[\s>]/i.test(html), false);

  // ingen fjernressourcer
  assert.equal(/src="https?:/i.test(html), false);
  assert.equal(/<link\b/i.test(html), false);
  assert.equal(/@import/i.test(html), false);

  // standardplanen er med, så filen ikke behøver fetche noget
  assert.match(html, /"notchDepth":230/);
  assert.match(html, /"id":"sofa"/);
});

test('planens JSON kan ikke lukke script-tagget', () => {
  const html = buildArtifact();
  const script = html.slice(html.indexOf('<script'), html.lastIndexOf('</script>'));
  assert.equal(script.includes('</script>'), false);
});
