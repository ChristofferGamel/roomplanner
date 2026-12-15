// Kører hele den byggede app i en lille DOM-attrap. Unit-testene rører ikke
// render.js, panels.js og interactions.js — det gør denne.

import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

import { buildArtifact } from '../tools/bundle.mjs';

/* ------------------------------------------------------------- mini-DOM */

function makeNode(tag = 'div') {
  const listeners = Object.create(null);
  const node = {
    tagName: tag.toUpperCase(),
    children: [],
    attrs: Object.create(null),
    listeners,
    style: {},
    dataset: {},
    className: '',
    textContent: '',
    value: '',
    checked: false,
    selected: false,
    disabled: false,
    hidden: false,
    files: [],
    classList: {
      add() {},
      remove() {},
      contains: () => false,
    },
    setAttribute(k, v) {
      node.attrs[k] = String(v);
      if (k === 'class') node.className = String(v);
    },
    getAttribute(k) {
      return k in node.attrs ? node.attrs[k] : null;
    },
    removeAttribute(k) {
      delete node.attrs[k];
    },
    appendChild(child) {
      node.children.push(child);
      child.parent = node;
      return child;
    },
    append(...kids) {
      for (const k of kids) node.appendChild(k);
    },
    replaceChildren(...kids) {
      node.children = [];
      for (const k of kids) node.appendChild(k);
    },
    remove() {
      if (node.parent) node.parent.children = node.parent.children.filter((c) => c !== node);
    },
    addEventListener(type, fn) {
      (listeners[type] = listeners[type] || []).push(fn);
    },
    removeEventListener(type, fn) {
      listeners[type] = (listeners[type] || []).filter((f) => f !== fn);
    },
    dispatch(type, evt = {}) {
      for (const fn of listeners[type] || []) fn({ preventDefault() {}, stopPropagation() {}, target: node, ...evt });
    },
    closest() {
      return null;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    focus() {},
    click() {
      node.dispatch('click');
    },
    setPointerCapture() {},
    releasePointerCapture() {},
    hasPointerCapture: () => false,
    getScreenCTM: () => ({ inverse: () => ({}) }),
    createSVGPoint: () => ({ x: 0, y: 0, matrixTransform() { return { x: this.x, y: this.y }; } }),
  };
  return node;
}

function walk(node, out = []) {
  out.push(node);
  for (const c of node.children) walk(c, out);
  return out;
}

function countPolygons(svg) {
  return walk(svg).filter((n) => n.tagName === 'POLYGON').length;
}

function findByText(root, text) {
  return walk(root).find((n) => n.textContent === text);
}

function makeEnvironment(seed) {
  const registry = new Map();
  for (const id of ['plan', 'panel', 'toast', 'plan-title', 'plan-meta']) {
    const node = makeNode(id === 'plan' ? 'svg' : 'div');
    registry.set(id, node);
  }
  const store = new Map(seed ? [seed] : []);
  const docListeners = {};

  const documentStub = {
    baseURI: 'http://localhost/',
    body: makeNode('body'),
    documentElement: makeNode('html'),
    getElementById: (id) => registry.get(id) || null,
    createElement: (tag) => makeNode(tag),
    createElementNS: (_ns, tag) => makeNode(tag),
    createTextNode: (t) => ({ ...makeNode('#text'), textContent: t, children: [] }),
    addEventListener(type, fn) {
      (docListeners[type] = docListeners[type] || []).push(fn);
    },
    removeEventListener(type, fn) {
      docListeners[type] = (docListeners[type] || []).filter((f) => f !== fn);
    },
    querySelectorAll: () => [],
  };

  const sandbox = {
    document: documentStub,
    console,
    structuredClone,
    setTimeout,
    clearTimeout,
    URL,
    Blob: class {},
    DOMPoint: class {
      constructor(x, y) {
        this.x = x;
        this.y = y;
      }
      matrixTransform() {
        return { x: this.x, y: this.y };
      }
    },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    fetch: async () => {
      throw new Error('den byggede fil må ikke hente noget over netværket');
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  const winListeners = {};
  sandbox.window.addEventListener = (type, fn) => {
    (winListeners[type] = winListeners[type] || []).push(fn);
  };
  sandbox.window.removeEventListener = (type, fn) => {
    winListeners[type] = (winListeners[type] || []).filter((f) => f !== fn);
  };
  sandbox.dispatchWindow = (type, evt = {}) => {
    for (const fn of [...(winListeners[type] || [])]) fn({ preventDefault() {}, altKey: false, ...evt });
  };
  sandbox.windowListenerCount = () => Object.values(winListeners).reduce((n, l) => n + l.length, 0);
  sandbox.window.print = () => {};

  return { sandbox, registry, storage: store, docListeners };
}

async function boot(seed) {
  const html = buildArtifact();
  const code = html.slice(html.indexOf('<script type="module">') + '<script type="module">'.length, html.lastIndexOf('</script>'));
  const env = makeEnvironment(seed);
  vm.createContext(env.sandbox);
  vm.runInContext(code, env.sandbox, { filename: 'plan-bundle.js' });
  // boot() er async — lad mikrotaskerne løbe færdig
  await new Promise((resolve) => setTimeout(resolve, 0));
  return env;
}

/* ----------------------------------------------------------------- tests */

test('appen starter, tegner planen og bygger panelet', async () => {
  const { registry } = await boot();
  const svg = registry.get('plan');
  const panel = registry.get('panel');

  assert.ok(svg.getAttribute('viewBox'), 'planen mangler et udsnit');
  // gulv + 5 møbler + væg + ryglæn på sofaen
  assert.ok(countPolygons(svg) >= 8, `for få figurer tegnet: ${countPolygons(svg)}`);
  assert.ok(panel.children.length >= 6, 'panelet mangler sektioner');
  assert.equal(registry.get('plan-title').textContent, 'Stue med niche');
  assert.match(registry.get('plan-meta').textContent, /5,70 × 6,40 m · 29,6 m²/);
});

test('et møbel kan markeres og trækkes, og planen gemmes', async () => {
  const { registry, storage } = await boot();
  const svg = registry.get('plan');

  const target = walk(svg).find((n) => n.getAttribute?.('data-id'));
  assert.ok(target, 'ingen møbler at tage fat i');
  const id = target.getAttribute('data-id');

  const evt = (x, y) => ({
    clientX: x,
    clientY: y,
    pointerId: 1,
    altKey: false,
    target: { closest: (sel) => (sel === '[data-handle]' ? null : { getAttribute: () => id }) },
  });

  svg.dispatch('pointerdown', evt(135, 165));
  svg.dispatch('pointermove', evt(300, 400));
  svg.dispatch('pointerup', evt(300, 400));

  const saved = JSON.parse(storage.get('roomplanner:plan:v1'));
  const moved = saved.items.find((i) => String(i.id) === id);
  assert.ok(moved, 'det flyttede møbel blev ikke gemt');
  assert.notEqual(moved.x, 135, 'møblet rykkede sig ikke');
});

test('paletten kan lægge et nyt møbel i rummet med tastaturet', async () => {
  const { registry, storage } = await boot();
  const panel = registry.get('panel');

  // intet er gemt endnu ved opstart, så tæl møblerne i den tegnede plan
  const before = walk(registry.get('plan')).filter((n) => n.getAttribute?.('data-id')).length;
  const palItem = walk(panel).find((n) => n.getAttribute?.('data-type') === 'laenestol');
  assert.ok(palItem, 'lænestolen mangler i paletten');
  palItem.dispatch('keydown', { key: 'Enter' });

  const after = JSON.parse(storage.get('roomplanner:plan:v1')).items;
  assert.equal(after.length, before + 1);
  assert.equal(after.at(-1).type, 'laenestol');
});

test('paletten har to uafhængige knapper pr. møbel', async () => {
  const { registry, storage } = await boot();
  const panel = registry.get('panel');
  const nodes = walk(panel);
  const insert = nodes.find((n) => n.getAttribute?.('data-type') === 'laenestol');
  const edit = insert.parent.children.find((n) => n !== insert && n.className === 'pal-edit');
  assert.ok(edit, 'redigeringsknappen mangler');
  assert.equal(insert.tagName, 'BUTTON');
  assert.equal(edit.tagName, 'BUTTON');
  assert.equal(edit.parent, insert.parent);
  assert.ok(!walk(insert).includes(edit) && !walk(edit).includes(insert), 'knapperne er indlejret');
  assert.ok(insert.getAttribute('aria-label') && edit.getAttribute('aria-label'));
  assert.notEqual(insert.getAttribute('aria-label'), edit.getAttribute('aria-label'));

  const count = () => {
    const raw = storage.get('roomplanner:plan:v1');
    return raw ? JSON.parse(raw).items.length : walk(registry.get('plan')).filter((n) => n.getAttribute?.('data-id')).length;
  };
  const before = count();
  edit.dispatch('pointerdown', {});
  edit.dispatch('click');
  assert.ok(walk(panel).some((n) => n.getAttribute?.('id') === 'cat-name'), 'katalogformularen vises ikke');
  assert.equal(count(), before, 'redigering tilføjede et møbel');

  insert.dispatch('keydown', { key: 'Enter' });
  assert.equal(count(), before + 1);
});

test('et forslag kan skiftes fra panelet', async () => {
  const { registry, storage } = await boot();
  const panel = registry.get('panel');

  const button = findByText(panel, 'B · Kontor i nichen');
  assert.ok(button, 'knappen til forslag B mangler');
  button.dispatch('click');

  const items = JSON.parse(storage.get('roomplanner:plan:v1')).items;
  assert.equal(items.length, 5);
  assert.equal(items[0].type, 'skrivebord');
  assert.equal(items[0].x, 80);
});

test('rummet kan ændres uden at appen går ned', async () => {
  const { registry, storage } = await boot();
  const panel = registry.get('panel');
  const svg = registry.get('plan');

  const kind = walk(panel).find((n) => n.getAttribute?.('id') === 'room-kind');
  const width = walk(panel).find((n) => n.getAttribute?.('id') === 'room-width');
  assert.ok(kind && width, 'rumeditoren mangler felter');

  width.value = '400';
  const length = walk(panel).find((n) => n.getAttribute?.('id') === 'room-length');
  length.value = '500';
  const apply = findByText(panel, 'Anvend');
  apply.dispatch('click');

  const saved = JSON.parse(storage.get('roomplanner:plan:v1'));
  assert.equal(saved.plan.room.shape.width, 400);
  assert.ok(svg.getAttribute('viewBox').includes('400') || countPolygons(svg) > 0);
});

function paletteSetup(env) {
  const panel = env.registry.get('panel');
  const btn = walk(panel).find((n) => n.className === 'pal-item');
  assert.ok(btn, 'ingen palet-knap');
  const count = () =>
    new Set(walk(env.registry.get('plan')).map((n) => n.getAttribute?.('data-id')).filter((v) => v != null)).size;
  const ids = () =>
    [...new Set(walk(env.registry.get('plan')).map((n) => n.getAttribute?.('data-id')).filter((v) => v != null))].sort();
  const undo = () => {
    findByText(env.registry.get('panel'), 'Fortryd').dispatch('click');
  };
  return { btn, count, ids, undo };
}

test('en afbrudt palet-træk fjerner forhåndsvisningen uden fortryd-spor', async () => {
  const env = await boot();
  const { btn, count, ids, undo } = paletteSetup(env);
  const initial = count();
  // forudgående fortrydelig handling: en almindelig drop
  btn.dispatch('pointerdown', { clientX: 10, clientY: 10, pointerId: 1, altKey: false });
  env.sandbox.dispatchWindow('pointermove', { clientX: 50, clientY: 50, pointerId: 1 });
  env.sandbox.dispatchWindow('pointerup', { pointerId: 1 });
  assert.equal(count(), initial + 1);
  const before = ids();
  const baseline = env.sandbox.windowListenerCount();

  btn.dispatch('pointerdown', { clientX: 10, clientY: 10, pointerId: 1, altKey: false });
  assert.equal(env.sandbox.windowListenerCount(), baseline + 3);
  env.sandbox.dispatchWindow('pointermove', { clientX: 50, clientY: 50, pointerId: 1 });
  env.sandbox.dispatchWindow('pointercancel', { pointerId: 1 });

  assert.deepEqual(ids(), before);
  assert.equal(env.sandbox.windowListenerCount(), baseline);
  // ét fortryd skal kun rulle den forudgående handling tilbage
  undo();
  assert.equal(count(), initial);
});

test('en almindelig palet-drop tilføjer ét møbel med ét fortryd-trin', async () => {
  const env = await boot();
  const { btn, count, undo } = paletteSetup(env);
  const before = count();
  const baseline = env.sandbox.windowListenerCount();

  btn.dispatch('pointerdown', { clientX: 10, clientY: 10, pointerId: 1, altKey: false });
  env.sandbox.dispatchWindow('pointermove', { clientX: 50, clientY: 50, pointerId: 1 });
  env.sandbox.dispatchWindow('pointerup', { pointerId: 1 });

  assert.equal(count(), before + 1);
  assert.equal(env.sandbox.windowListenerCount(), baseline);
  undo();
  assert.equal(count(), before);
});

test('rotationsskyderen giver ét fortryd-trin pr. bevægelse', async () => {
  const { registry, storage } = await boot();
  const svg = registry.get('plan');
  const panel = registry.get('panel');

  const target = walk(svg).find((n) => n.getAttribute?.('data-id'));
  const id = target.getAttribute('data-id');
  const evt = (x, y) => ({
    clientX: x,
    clientY: y,
    pointerId: 1,
    altKey: false,
    target: { closest: (sel) => (sel === '[data-handle]' ? null : { getAttribute: () => id }) },
  });
  svg.dispatch('pointerdown', evt(135, 165));
  svg.dispatch('pointerup', evt(135, 165));

  const rotOf = () => JSON.parse(storage.get('roomplanner:plan:v1')).items.find((i) => String(i.id) === id).rot;
  const slider = () => walk(panel).find((n) => n.getAttribute?.('id') === 'p-r');
  const undoBtn = () => findByText(panel, 'Fortryd');
  const isDisabled = () => undoBtn().getAttribute('disabled') !== null;
  const original = Number(slider().value);
  const wasDisabled = isDisabled();

  const s = slider();
  for (const v of ['15', '30', '45']) {
    s.value = v;
    s.dispatch('input');
  }
  s.dispatch('change');
  assert.equal(rotOf(), 45);

  undoBtn().dispatch('click');
  assert.equal(rotOf(), original, 'fortryd gendanner ikke den oprindelige vinkel');
  assert.equal(isDisabled(), wasDisabled, 'bevægelsen gav mere end ét trin');

  // undo kan fjerne markeringen, så vælg møblet igen
  if (!slider()) {
    svg.dispatch('pointerdown', evt(135, 165));
    svg.dispatch('pointerup', evt(135, 165));
  }
  const s2 = slider();
  const before = isDisabled();
  for (const v of ['20', String(original)]) {
    s2.value = v;
    s2.dispatch('input');
  }
  s2.dispatch('change');
  assert.equal(rotOf(), original);
  assert.equal(isDisabled(), before, 'uændret bevægelse tilføjede historik');
});

async function bootWithSelection() {
  const env = await boot();
  const svg = env.registry.get('plan');
  const target = walk(svg).find((n) => n.getAttribute?.('data-id'));
  const id = target.getAttribute('data-id');
  const evt = {
    clientX: 135,
    clientY: 165,
    pointerId: 1,
    altKey: false,
    target: { closest: (sel) => (sel === '[data-handle]' ? null : { getAttribute: () => id }) },
  };
  const select = () => {
    svg.dispatch('pointerdown', evt);
    svg.dispatch('pointerup', evt);
  };
  select();
  const count = () => walk(svg).filter((n) => n.getAttribute?.('data-id')).length;
  const saved = () => JSON.parse(env.storage.get('roomplanner:plan:v1')).items;
  const key = (k, mods = {}, tag = 'BODY') => {
    const e = { key: k, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, target: { tagName: tag }, prevented: false, ...mods };
    e.preventDefault = () => { e.prevented = true; };
    for (const fn of env.docListeners.keydown || []) fn(e);
    return e;
  };
  return { ...env, id, select, count, saved, key };
}

test('Ctrl/Cmd+D og Ctrl+Shift+Z overlades til browseren', async () => {
  const { count, key } = await bootWithSelection();
  const n = count();
  for (const mods of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
    const e = key('d', mods);
    assert.equal(count(), n);
    assert.equal(e.prevented, false);
  }
  key('d');
  assert.equal(count(), n + 1);
  const z = key('z', { ctrlKey: true, shiftKey: true });
  assert.equal(z.prevented, false);
  assert.equal(count(), n + 1, 'Ctrl+Shift+Z må ikke fortryde');
  const ctrlR = key('r', { ctrlKey: true });
  assert.equal(ctrlR.prevented, false);
  const ctrlDel = key('Delete', { metaKey: true });
  assert.equal(ctrlDel.prevented, false);
  assert.equal(count(), n + 1);
});

test('Ctrl+Z fortryder og de almindelige genveje virker stadig', async () => {
  const { id, select, count, saved, key } = await bootWithSelection();
  const n = count();
  key('d');
  assert.equal(count(), n + 1);
  const z = key('z', { ctrlKey: true });
  assert.equal(z.prevented, true);
  assert.equal(count(), n);
  select();

  const find = () => saved().find((i) => String(i.id) === id);
  const rot0 = find().rot || 0;
  assert.equal(key('r').prevented, true);
  assert.equal(find().rot, (rot0 + 90) % 360);

  const x0 = find().x;
  key('ArrowRight');
  assert.equal(find().x, x0 + 1);
  key('ArrowRight', { shiftKey: true });
  assert.equal(find().x, x0 + 11);

  key('Delete');
  assert.equal(count(), n - 1);
});

test('tastetryk fra inputfelter ignoreres', async () => {
  const { count, key } = await bootWithSelection();
  const n = count();
  for (const tag of ['INPUT', 'TEXTAREA', 'SELECT']) {
    const e = key('d', {}, tag);
    assert.equal(e.prevented, false);
  }
  key('Delete', {}, 'INPUT');
  assert.equal(count(), n);
});

test('valgt møbels mål viser overstyring, nulstilles og isolerer andre', async () => {
  const { registry, storage, id } = await bootWithSelection();
  const panel = registry.get('panel');
  const svg = registry.get('plan');
  const input = (i) => walk(panel).find((n) => n.getAttribute?.('id') === i);
  const val = (i) => { const n = input(i); return n.value !== '' ? n.value : n.getAttribute('value'); };
  const items = () => JSON.parse(storage.get('roomplanner:plan:v1')).items;
  const mine = () => items().find((i) => String(i.id) === id);
  const polyPoints = () => walk(svg).find((n) => n.getAttribute?.('data-id') === id && walk(n).some((c) => c.tagName === 'POLYGON'));
  const sig = () => JSON.stringify(walk(polyPoints()).filter((n) => n.tagName === 'POLYGON').map((n) => n.getAttribute('points')));

  const cat0 = Number(val('p-w'));
  const catH0 = Number(val('p-h'));
  const sig0 = sig();

  input('p-w').value = String(cat0 + 40);
  input('p-w').dispatch('change');
  input('p-h').value = String(catH0 + 20);
  input('p-h').dispatch('change');
  assert.equal(val('p-w'), String(cat0 + 40));
  assert.equal(val('p-h'), String(catH0 + 20));
  assert.notEqual(sig(), sig0, 'tegningen skal følge overstyringen');

  // ugyldig overstyring falder tilbage til katalog i felt og tegning
  input('p-w').value = 'abc';
  input('p-w').dispatch('change');
  assert.equal(val('p-w'), String(cat0));
  input('p-h').value = '0';
  input('p-h').dispatch('change');
  assert.equal(val('p-h'), String(catH0));
  assert.equal(sig(), sig0);

  // genindsæt gyldig overstyring, og tjek isolation og nulstilling
  input('p-w').value = String(cat0 + 40);
  input('p-w').dispatch('change');
  const others = items().filter((i) => String(i.id) !== id).map((i) => JSON.stringify(i));
  findByText(panel, 'Nulstil mål').dispatch('click');
  assert.equal(val('p-w'), String(cat0));
  assert.equal(val('p-h'), String(catH0));
  assert.equal(sig(), sig0);
  assert.equal('w' in mine(), false);
  assert.equal('h' in mine(), false);
  assert.deepEqual(items().filter((i) => String(i.id) !== id).map((i) => JSON.stringify(i)), others);
});

test('katalogformularen afviser uanvendelige mål uden fortryd-spor', async () => {
  const { registry, storage } = await boot();
  const panel = registry.get('panel');
  const toast = registry.get('toast');
  const undoBtn = () => findByText(panel, 'Fortryd');
  const isDisabled = () => undoBtn().getAttribute('disabled') !== null;
  findByText(panel, '+ Nyt møbel').dispatch('click');
  const wasDisabled = isDisabled();
  const before = storage.get('roomplanner:plan:v1');
  const byId = (id) => walk(panel).find((n) => n.getAttribute?.('id') === id);
  byId('cat-name').value = 'Test';
  byId('cat-w').value = '1e999';
  byId('cat-h').value = '50';
  findByText(panel, 'Tilføj').dispatch('click');

  assert.ok(String(toast.textContent).length > 0, 'ingen toast');
  assert.equal(isDisabled(), wasDisabled, 'fortryd-trin blev oprettet');
  assert.equal(storage.get('roomplanner:plan:v1'), before, 'kataloget blev ændret');
});

test('markeringens længde afvises uden fortryd-spor, gyldige rettelser fortrydes i ét trin', async () => {
  const { registry, storage } = await boot();
  const panel = registry.get('panel');
  const toast = registry.get('toast');
  const undoBtn = () => findByText(panel, 'Fortryd');
  const isDisabled = () => undoBtn().getAttribute('disabled') !== null;
  const byId = (id) => walk(panel).find((n) => n.getAttribute?.('id') === id);
  const stored = () => JSON.parse(storage.get('roomplanner:plan:v1'));
  const origLen = '110';
  const wasDisabled = isDisabled();
  const before = storage.get('roomplanner:plan:v1');
  for (const bad of ['', '0', '-5']) {
    byId('feat-len-0').value = bad;
    byId('feat-len-0').dispatch('change');
    assert.ok(String(toast.textContent).length > 0, 'ingen toast');
    assert.equal(String(byId('feat-len-0').value), origLen, 'feltet blev ikke nulstillet');
    assert.equal(isDisabled(), wasDisabled, 'fortryd-trin blev oprettet');
    assert.equal(storage.get('roomplanner:plan:v1'), before);
  }
  byId('feat-len-0').value = '123';
  byId('feat-len-0').dispatch('change');
  assert.equal(stored().plan.room.features[0].length, 123);
  assert.equal(isDisabled(), false);
  undoBtn().dispatch('click');
  assert.equal(stored().plan.room.features[0].length, Number(origLen));
});

test('katalogformularen tager imod bredde 0 og tegner en streg', async () => {
  const { registry, storage } = await boot();
  const panel = registry.get('panel');
  findByText(panel, '+ Nyt møbel').dispatch('click');
  const byId = (id) => walk(panel).find((n) => n.getAttribute?.('id') === id);
  assert.equal(byId('cat-w').getAttribute('min'), '0');
  byId('cat-name').value = 'Skillevæg';
  byId('cat-shape').value = 'rect';
  byId('cat-w').value = '0';
  byId('cat-h').value = '120';
  findByText(panel, 'Tilføj').dispatch('click');
  const stored = JSON.parse(storage.get('roomplanner:plan:v1'));
  const entry = stored.plan.catalog.find((c) => c.name === 'Skillevæg');
  assert.ok(entry && entry.w === 0);

  // genstart med en streg lagt i rummet: den tegnes som linje, ikke som polygon
  const seeded = JSON.parse(storage.get('roomplanner:plan:v1'));
  seeded.items = [{ id: 1, type: entry.id, x: 200, y: 200, rot: 30 }];
  const env2 = await boot(['roomplanner:plan:v1', JSON.stringify(seeded)]);
  const lines = walk(env2.registry.get('plan')).filter((n) => n.getAttribute?.('data-line'));
  assert.equal(lines.length, 1);
  for (const k of ['x1', 'y1', 'x2', 'y2']) assert.ok(Number.isFinite(Number(lines[0].getAttribute(k))));
  assert.doesNotMatch(JSON.stringify(walk(env2.registry.get('plan')).map((n) => n.textContent)), /NaN/);
});

test('katalogformularen afviser negativ bredde', async () => {
  const { registry, storage } = await boot();
  const panel = registry.get('panel');
  const byId = (id) => walk(panel).find((n) => n.getAttribute?.('id') === id);
  findByText(panel, '+ Nyt møbel').dispatch('click');
  const before = storage.get('roomplanner:plan:v1');
  byId('cat-name').value = 'Dårlig';
  byId('cat-shape').value = 'rect';
  byId('cat-w').value = '-1';
  byId('cat-h').value = '50';
  findByText(panel, 'Tilføj').dispatch('click');
  assert.ok(String(registry.get('toast').textContent).length > 0);
  assert.equal(storage.get('roomplanner:plan:v1'), before);
});

test('katalogformularen afviser tom bredde', async () => {
  const { registry, storage } = await boot();
  const panel = registry.get('panel');
  const byId = (id) => walk(panel).find((n) => n.getAttribute?.('id') === id);
  findByText(panel, '+ Nyt møbel').dispatch('click');
  const before = storage.get('roomplanner:plan:v1');
  byId('cat-name').value = 'Tom';
  byId('cat-shape').value = 'rect';
  byId('cat-w').value = '';
  byId('cat-h').value = '50';
  findByText(panel, 'Tilføj').dispatch('click');
  assert.ok(String(registry.get('toast').textContent).length > 0);
  assert.equal(storage.get('roomplanner:plan:v1'), before);
});

/* ------------------------------------------------------------ PNG-eksport */

function installExportStubs(env, { failImage = false } = {}) {
  const sb = env.sandbox;
  const log = { downloads: [], canvas: null, markup: null };
  sb.XMLSerializer = class {
    serializeToString(n) {
      return JSON.stringify(walk(n).map((c) => c.tagName + ':' + JSON.stringify(c.attrs) + c.textContent));
    }
  };
  sb.window.getComputedStyle = () => ({ getPropertyValue: (n) => (n === 'paper' ? '#f3f5f1' : n === 'grid' ? '#abcdef' : '#123456') });
  sb.Image = class {
    set src(v) {
      log.markup = decodeURIComponent(v.split(',')[1]);
      setTimeout(() => (failImage ? this.onerror() : this.onload()), 0);
    }
  };
  const origCreate = sb.document.createElement;
  sb.document.createElement = (tag) => {
    const n = origCreate(tag);
    if (tag === 'canvas') {
      log.canvas = n;
      n.getContext = () => ({ drawImage() {} });
      n.toBlob = (cb) => cb({ size: 1 });
    }
    if (tag === 'a') n.click = () => log.downloads.push({ href: n.attrs.href, download: n.download });
    return n;
  };
  sb.URL = { createObjectURL: () => 'blob:x', revokeObjectURL() {} };
  return log;
}

test('Hent PNG-knappen hentér et PNG uden at røre planen', async () => {
  const env = await boot();
  const panel = env.registry.get('panel');
  const btn = findByText(panel, 'Hent PNG');
  assert.ok(btn, 'knappen mangler');
  assert.equal(btn.tagName, 'BUTTON');
  assert.equal(btn.getAttribute('type'), 'button');
  const log = installExportStubs(env);
  btn.dispatch('click');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(log.downloads.length, 1);
  assert.match(log.downloads[0].download, /\.png$/);
  assert.ok(Math.max(log.canvas.width, log.canvas.height) >= 1600);
  assert.ok(!log.markup.includes('var(--'), 'CSS-variabler er ikke omsat');
  assert.ok(!/--[a-z]/.test(log.markup.replace(/font-family[^,]*/g, '')), 'bar --variabel står tilbage');
  assert.equal(findByText(env.registry.get('panel'), 'Fortryd').getAttribute('disabled') !== null, true, 'fortryd-trin tilføjet');
});

test('Hent PNG viser en dansk fejl og efterlader planen uændret', async () => {
  const env = await boot();
  const btn = findByText(env.registry.get('panel'), 'Hent PNG');
  const log = installExportStubs(env, { failImage: true });
  btn.dispatch('click');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(log.downloads.length, 0);
  assert.match(env.registry.get('toast').textContent, /Kunne ikke hente PNG/);
  assert.equal(findByText(env.registry.get('panel'), 'Fortryd').getAttribute('disabled') !== null, true);
});

test('Hent PNG udelader markering, mål, frizone og net', async () => {
  const env = await bootWithSelection();
  const panel = env.registry.get('panel');
  const clr = walk(panel).find((n) => n.textContent?.includes('frizone om valgt'));
  const input = walk(clr).find((n) => n.tagName === 'INPUT') || clr;
  input.checked = true;
  input.dispatch('change');
  const onScreen = JSON.stringify(walk(env.registry.get('plan')).map((n) => n.attrs));
  assert.ok(onScreen.includes('data-handle'), 'forudsætning: markering vises på skærmen');
  assert.ok(onScreen.includes('stroke-dasharray'), 'forudsætning: mållinjer/frizone vises');
  const log = installExportStubs(env);
  findByText(env.registry.get('panel'), 'Hent PNG').dispatch('click');
  await new Promise((r) => setTimeout(r, 20));
  const m = log.markup;
  assert.ok(!m.includes('data-handle'), 'drejehåndtag med');
  assert.ok(!m.includes('stroke-dasharray'), 'stiplede mål/frizone med');
  assert.ok(!m.includes('#abcdef'), 'net med');
  const items = JSON.parse(m);
  const dimText = (s) => items.find((i) => /^text:/i.test(i) && i.endsWith(s));
  const w = dimText('570 cm');
  const h = dimText('640 cm');
  assert.ok(w, 'rummets bredde mangler');
  assert.ok(h, 'rummets højde mangler');
  const fs = (i) => Number(/"font-size":"?([\d.]+)/.exec(i)[1]);
  const labelFs = fs(w);
  assert.equal(fs(h), labelFs);
  assert.equal(labelFs, 15, 'skriftstørrelse = 15*u (u = 1 for 640 cm)');
  const labels = walk(env.registry.get('plan')).filter((n) => /^text$/i.test(n.tagName)).map((n) => n.textContent);
  assert.ok(labels.length > 0);
  assert.ok(m.includes(labels[0]), 'møbeltekst mangler');
});
