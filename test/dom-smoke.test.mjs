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

function makeEnvironment() {
  const registry = new Map();
  for (const id of ['plan', 'panel', 'toast', 'plan-title', 'plan-meta']) {
    const node = makeNode(id === 'plan' ? 'svg' : 'div');
    registry.set(id, node);
  }
  const store = new Map();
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

async function boot() {
  const html = buildArtifact();
  const code = html.slice(html.indexOf('<script type="module">') + '<script type="module">'.length, html.lastIndexOf('</script>'));
  const env = makeEnvironment();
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
