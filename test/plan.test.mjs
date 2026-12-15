import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { normalizePlan, createStore, STORAGE_KEY, itemBBox, conflicts, stats, slugify } from '../src/model.js';
import { snapPosition } from '../src/snap.js';

const DEFAULT_PLAN = JSON.parse(fs.readFileSync(new URL('../data/default-plan.json', import.meta.url), 'utf8'));

function freshStore() {
  return createStore(structuredClone(DEFAULT_PLAN), null);
}

test('standardplanen kan valideres', () => {
  const plan = normalizePlan(structuredClone(DEFAULT_PLAN));
  assert.equal(plan.version, 1);
  assert.equal(plan.catalog.length, 7);
  assert.equal(plan.presets.length, 3);
  assert.equal(plan.room.features[0].label, 'TV');
});

test('validering afviser en plan med ukendt møbel i et forslag', () => {
  const broken = structuredClone(DEFAULT_PLAN);
  broken.presets[0].items[0].type = 'findes-ikke';
  assert.throws(() => normalizePlan(broken), /findes ikke i kataloget/);
});

test('validering afviser møbler uden mål', () => {
  const broken = structuredClone(DEFAULT_PLAN);
  broken.catalog[0].w = 'bred';
  assert.throws(() => normalizePlan(broken), /skal være et tal/);
});

test('validering afviser dobbelte katalog-id', () => {
  const broken = structuredClone(DEFAULT_PLAN);
  broken.catalog.push({ ...broken.catalog[0] });
  assert.throws(() => normalizePlan(broken), /bruges to gange/);
});

test('nyt møbel kan tilføjes med egne mål og bruges i planen', () => {
  const store = freshStore();
  const id = store.addCatalogEntry({ name: 'Reol', w: 200, h: 35, shape: 'rect', color: 'p6' });
  assert.equal(id, 'reol');
  const entry = store.catalogById('reol');
  assert.equal(entry.w, 200);
  assert.equal(entry.h, 35);

  const item = store.addItem('reol', 200, 400, 0);
  const b = itemBBox(store.plan, item);
  assert.equal(Math.round(b.w), 200);
  assert.equal(Math.round(b.h), 35);
});

test('to møbler med samme navn får hver sit id', () => {
  const store = freshStore();
  assert.equal(store.addCatalogEntry({ name: 'Reol', w: 100, h: 40, shape: 'rect', color: 'p1' }), 'reol');
  assert.equal(store.addCatalogEntry({ name: 'Reol', w: 120, h: 40, shape: 'rect', color: 'p1' }), 'reol-2');
});

test('danske tegn overlever slugify', () => {
  assert.equal(slugify('Sofabord æøå'), 'sofabord-aeoeaa');
  assert.equal(slugify('  '), 'moebel');
});

test('et møbel kan få mål der afviger fra katalogets', () => {
  const store = freshStore();
  const item = store.addItem('spisebord', 200, 400, 0, { w: 240, h: 100 });
  const b = itemBBox(store.plan, item);
  assert.equal(Math.round(b.w), 240);
  assert.equal(Math.round(b.h), 100);
  assert.equal(store.catalogById('spisebord').w, 180, 'katalogets mål må ikke ændres');
});

test('sletning af et katalogmøbel fjerner det også fra planen', () => {
  const store = freshStore();
  store.loadPreset('A');
  const before = store.items.length;
  const removed = store.removeCatalogEntry('sofa');
  assert.equal(removed, 1);
  assert.equal(store.items.length, before - 1);
  assert.ok(!store.plan.catalog.some((c) => c.id === 'sofa'));
  assert.ok(!store.plan.presets.some((p) => p.items.some((i) => i.type === 'sofa')));
});

test('det sidste katalogmøbel kan ikke slettes', () => {
  const store = freshStore();
  store.loadPreset('A');
  for (const c of [...store.plan.catalog]) if (c.id !== 'sofa') store.removeCatalogEntry(c.id);
  assert.equal(store.plan.catalog.length, 1);
  const plan = structuredClone(store.plan);
  const items = structuredClone(store.items);
  const undo = store.canUndo();
  assert.equal(store.canRemoveCatalogEntry('sofa'), false);
  assert.throws(() => store.removeCatalogEntry('sofa'), /Mindst/);
  assert.deepEqual(store.plan, plan);
  assert.deepEqual(store.items, items);
  assert.equal(store.canUndo(), undo);
});

test('rummet kan skiftes ud, og møbler udenfor bliver markeret', () => {
  const store = freshStore();
  store.loadPreset('A');
  assert.equal(conflicts(store.plan, store.items).size, 0);
  store.setRoomShape({ type: 'rect', width: 300, length: 300 });
  assert.ok(conflicts(store.plan, store.items).size > 0, 'et mindre rum skal give konflikter');
});

test('en ugyldig rumform bliver afvist inden den gemmes', () => {
  const store = freshStore();
  const before = structuredClone(store.plan.room.shape);
  assert.throws(() => store.setRoomShape({ type: 'custom', points: [[0, 0]] }));
  assert.deepEqual(store.plan.room.shape, before);
});

test('forslag kan gemmes og hentes igen', () => {
  const store = freshStore();
  store.loadPreset('B');
  store.items[0].x += 40;
  const saved = store.savePreset('Mit forsøg');
  assert.equal(saved.id, 'mit-forsoeg');

  store.loadPreset('A');
  assert.equal(store.items.length, 3 + 2);
  store.loadPreset('mit-forsoeg');
  assert.equal(store.items[0].x, 120);
});

test('eksport og import bevarer den aktuelle opstilling', () => {
  const store = freshStore();
  store.loadPreset('C');
  store.items[1].rot = 45;
  const exported = JSON.parse(JSON.stringify(store.exportPlan()));

  const other = freshStore();
  other.importPlan(exported);
  assert.equal(other.items.length, store.items.length);
  assert.equal(other.items[1].rot, 45);
});

test('historik: fortryd fører tilstanden tilbage', () => {
  const store = freshStore();
  store.loadPreset('A');
  const x = store.items[0].x;
  store.snapshot();
  store.items[0].x = x + 100;
  assert.equal(store.undo(), true);
  assert.equal(store.items[0].x, x);
  assert.equal(store.canUndo(), false);
});

test('lagring kan tåle at localStorage ikke virker', () => {
  const broken = {
    getItem() {
      throw new Error('nope');
    },
    setItem() {
      throw new Error('nope');
    },
    removeItem() {
      throw new Error('nope');
    },
  };
  const store = createStore(structuredClone(DEFAULT_PLAN), broken);
  store.loadPreset('A');
  assert.doesNotThrow(() => store.persist());
  assert.equal(store.restore(), false);
});

test('lagring gemmer og genskaber både plan og opstilling', () => {
  const memory = new Map();
  const storage = {
    getItem: (k) => (memory.has(k) ? memory.get(k) : null),
    setItem: (k, v) => memory.set(k, v),
    removeItem: (k) => memory.delete(k),
  };
  const store = createStore(structuredClone(DEFAULT_PLAN), storage);
  store.addCatalogEntry({ name: 'Klaver', w: 150, h: 60, shape: 'rect', color: 'p7' });
  store.loadPreset('A');
  store.addItem('klaver', 300, 500, 0);
  store.persist();

  const again = createStore(structuredClone(DEFAULT_PLAN), storage);
  assert.equal(again.restore(), true);
  assert.ok(again.catalogById('klaver'), 'det nye møbel skal overleve');
  assert.equal(again.items.length, store.items.length);
});

test('snap fanger både væg og nabomøbel', () => {
  const store = freshStore();
  const tolerance = store.plan.settings.snapTolerance;

  const wall = store.addItem('skab', 135, 28, 0); // 5,5 cm fra topvæggen
  const snapped = snapPosition(store.plan, store.items, wall, tolerance);
  assert.equal(snapped.y, 22.5, 'skabet skal sætte sig fladt mod væggen');
  wall.x = snapped.x;
  wall.y = snapped.y;

  const neighbour = store.addItem('sofabord', 135, 78, 0); // 3 cm under skabets kant
  const snapped2 = snapPosition(store.plan, store.items, neighbour, tolerance);
  assert.equal(snapped2.y, 75, 'sofabordet skal sætte sig mod skabets kant');
});

test('snap langt fra alt rører ikke ved positionen', () => {
  const store = freshStore();
  const item = store.addItem('sofabord', 300.4, 400.6, 0);
  const snapped = snapPosition(store.plan, store.items, item, store.plan.settings.snapTolerance);
  assert.deepEqual(snapped, { x: 300.4, y: 400.6 });
});

test('stats regner areal, forbrug og konflikter', () => {
  const store = freshStore();
  store.loadPreset('A');
  const s = stats(store.plan, store.items);
  assert.ok(Math.abs(s.area - 29.58) < 1e-9);
  assert.equal(s.count, 5);
  assert.equal(s.conflicts, 0);
  assert.ok(s.free < s.area);
  assert.ok(Math.abs(s.area - s.used - s.free) < 1e-9);
});

function memStorage(initial) {
  const data = new Map(initial ? [[STORAGE_KEY, initial]] : []);
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) };
}

function savedBody(items, nextId) {
  const body = { plan: structuredClone(DEFAULT_PLAN), items };
  if (nextId !== undefined) body.nextId = nextId;
  return JSON.stringify(body);
}

test('mislykket restore efterlader tilstanden uændret', () => {
  const bad = savedBody([
    { id: 1, type: 'skab', x: 100, y: 100, rot: 0 },
    { id: 1, type: 'skab', x: 200, y: 200, rot: 0 },
  ], 3);
  const store = createStore(structuredClone(DEFAULT_PLAN), memStorage(bad));
  const a = store.addItem('skab', 50, 50, 0);
  store.select(a.id);
  const before = JSON.stringify(store.state);
  assert.equal(store.restore(), false);
  assert.equal(JSON.stringify(store.state), before);
  assert.equal(store.state.selection, a.id);
});

test('restore uden nextId giver unikke id ved addItem', () => {
  const store = createStore(structuredClone(DEFAULT_PLAN), memStorage(savedBody([
    { id: 4, type: 'skab', x: 100, y: 100, rot: 0 },
    { id: 7, type: 'skab', x: 200, y: 200, rot: 0 },
  ])));
  assert.equal(store.restore(), true);
  assert.deepEqual(store.items.map((i) => i.id), [4, 7]);
  assert.equal(store.addItem('skab', 300, 300, 0).id, 8);
});

test('restore med forældet nextId giver unikke id ved addItem', () => {
  const store = createStore(structuredClone(DEFAULT_PLAN), memStorage(savedBody([
    { id: 2, type: 'skab', x: 100, y: 100, rot: 0 },
    { id: 5, type: 'skab', x: 200, y: 200, rot: 0 },
  ], 2)));
  assert.equal(store.restore(), true);
  const ids = store.items.map((i) => i.id);
  const added = store.addItem('skab', 300, 300, 0);
  assert.ok(!ids.includes(added.id));
  assert.equal(added.id, 6);
});

test('ugyldige rumdimensioner afvises og ændrer ikke planen', () => {
  const store = freshStore();
  const before = structuredClone(store.plan.room.shape);
  for (const bad of [
    { type: 'rect', width: 0, length: 500 },
    { type: 'rect', width: 400, length: -5 },
    { type: 'rect', width: NaN, length: 500 },
    { type: 'lshape', width: 500, length: 600, notchWidth: 100, notchDepth: 100, corner: 'NE', extra: 1, ...{ length: '600' } },
  ]) {
    assert.throws(() => store.setRoomShape(bad), /skal være et tal større end 0/);
    assert.deepEqual(store.plan.room.shape, before);
  }
});

test('import af plan med ugyldigt rum afvises og bevarer planen', () => {
  const store = freshStore();
  store.loadPreset('A');
  const plan = store.plan;
  const n = store.items.length;
  const broken = structuredClone(DEFAULT_PLAN);
  broken.room.shape = { type: 'rect', width: 400 };
  assert.throws(() => normalizePlan(broken), /Længde skal være/);
  assert.throws(() => store.importPlan(broken), /Længde skal være/);
  assert.equal(store.plan, plan);
  assert.equal(store.items.length, n);
});

test('setRoomShape afviser ugyldig niche og efterlader planen uændret', () => {
  const store = freshStore();
  const plan = structuredClone(store.plan);
  const undo = store.canUndo();
  const shape = { ...store.plan.room.shape, type: 'lshape', notchWidth: 0, notchDepth: 230, corner: 'NE' };
  assert.throws(() => store.setRoomShape(shape), /Niche bredde skal være et tal større end 0/);
  assert.throws(() => store.setRoomShape({ ...shape, notchWidth: 300, notchDepth: NaN }), /Niche dybde/);
  assert.deepEqual(store.plan, plan);
  assert.equal(store.canUndo(), undo);
});

test('katalogmål skal være større end 0 (normalizePlan)', () => {
  for (const field of ['w', 'h']) {
    for (const bad of field === 'w' ? [-1, NaN, Infinity, undefined] : [0, -1, NaN, Infinity, undefined]) {
      const broken = structuredClone(DEFAULT_PLAN);
      broken.catalog[0][field] = bad;
      if (bad === undefined) delete broken.catalog[0][field];
      const label = field === 'w' ? 'bredde' : 'dybde';
      assert.throws(
        () => normalizePlan(broken),
        (e) => e.message.includes(label) && e.message.includes(`"${broken.catalog[0].id}"`) && /^Ugyldig plan/.test(e.message),
      );
    }
  }
  assert.throws(
    () => normalizePlan({ ...structuredClone(DEFAULT_PLAN), catalog: [{ ...DEFAULT_PLAN.catalog[0], id: 'sofa', h: 0 }, ...DEFAULT_PLAN.catalog.slice(1)] }),
    /Ugyldig plan: dybde på "sofa" skal være større end 0/,
  );
});

test('addCatalogEntry og updateCatalogEntry afviser ugyldige mål og lader planen urørt', () => {
  const store = freshStore();
  const snap = JSON.stringify(store.plan);
  const id = store.plan.catalog[0].id;
  for (const bad of [0, -1, NaN, Infinity]) {
    for (const field of ['w', 'h']) {
      if (field === 'w' && bad === 0) continue;
      const entry = { name: 'Test', w: 100, h: 60, shape: 'rect', shapeParams: {}, color: store.plan.palette[0].id, back: false };
      entry[field] = bad;
      assert.throws(() => store.addCatalogEntry(entry), /Ugyldig plan/);
      assert.equal(JSON.stringify(store.plan), snap);
      assert.throws(() => store.updateCatalogEntry(id, { [field]: bad }), /Ugyldig plan/);
      assert.equal(JSON.stringify(store.plan), snap);
    }
  }
});

test('indstillinger: manglende falder tilbage til standard, gyldige bevares', () => {
  const base = structuredClone(DEFAULT_PLAN);
  delete base.settings;
  assert.equal(normalizePlan(base).settings.grid, 50);
  assert.doesNotThrow(() => normalizePlan(structuredClone(DEFAULT_PLAN)));
  base.settings = { grid: 25, clearance: 0 };
  const s = normalizePlan(base).settings;
  assert.equal(s.grid, 25);
  assert.equal(s.clearance, 0);
  assert.equal(s.gridMajor, 100);
  base.settings = null;
  assert.equal(normalizePlan(base).settings.wallThickness, 12);
});

test('indstillinger: ugyldige værdier afvises med feltnavn', () => {
  const pos = ['grid', 'gridMajor', 'wallThickness'];
  const nonneg = ['snapTolerance', 'rotationStep', 'clearance'];
  const bad = (k, v) => {
    const p = structuredClone(DEFAULT_PLAN);
    p.settings = { ...(p.settings || {}), [k]: v };
    assert.throws(() => normalizePlan(p), new RegExp(`Ugyldig plan: .*${k}`), `${k}=${String(v)}`);
  };
  for (const k of [...pos, ...nonneg]) {
    for (const v of [NaN, Infinity, '50', null, -50]) bad(k, v);
  }
  for (const k of pos) bad(k, 0);
  for (const k of nonneg) {
    const p = structuredClone(DEFAULT_PLAN);
    p.settings = { ...(p.settings || {}), [k]: 0 };
    assert.equal(normalizePlan(p).settings[k], 0);
  }
  const p = structuredClone(DEFAULT_PLAN);
  p.settings = 5;
  assert.throws(() => normalizePlan(p), /Ugyldig plan/);
});

test('import med ugyldig grid afvises og efterlader planen uændret', () => {
  const store = freshStore();
  store.loadPreset('A');
  const plan = store.plan;
  const n = store.items.length;
  const broken = structuredClone(DEFAULT_PLAN);
  broken.settings = { ...(broken.settings || {}), grid: -50 };
  assert.throws(() => store.importPlan(broken), /Ugyldig plan: .*grid/);
  assert.equal(store.plan, plan);
  assert.equal(store.items.length, n);
});

test('markeringer med ugyldig længde eller tom x/y afvises', () => {
  const bad = (mut) => {
    const p = structuredClone(DEFAULT_PLAN);
    mut(p.room.features[0]);
    return p;
  };
  for (const len of [0, -5, '', 'abc']) {
    assert.throws(() => normalizePlan(bad((f) => (f.length = len))), /Ugyldig plan: .*længde/);
  }
  for (const key of ['x', 'y']) {
    for (const v of ['', null]) {
      assert.throws(() => normalizePlan(bad((f) => (f[key] = v))), /Ugyldig plan/);
    }
    assert.throws(() => normalizePlan(bad((f) => delete f[key])), /Ugyldig plan/);
  }
  const noLen = normalizePlan(bad((f) => delete f.length));
  assert.equal(noLen.room.features[0].length, 100);
});

test('bredde 0 er en streg: normalisering, kollision og rundtur', () => {
  const store = freshStore();
  const base = JSON.parse(JSON.stringify(store.plan));
  const withW = (w) => ({ ...base, catalog: [...base.catalog, { id: 'streg', name: 'Streg', w, h: 100, shape: 'rect', color: base.palette[0].id }] });
  assert.equal(normalizePlan(withW(0)).catalog.at(-1).w, 0);
  for (const bad of [-1, NaN, 'abc', null, '', undefined]) assert.throws(() => normalizePlan(withW(bad)));
  assert.throws(() => normalizePlan({ ...withW(0), catalog: withW(0).catalog.map((c) => (c.id === 'streg' ? { ...c, h: 0 } : c)) }));

  const id = store.addCatalogEntry({ name: 'Streg2', w: 0, h: 100, shape: 'rect', color: base.palette[0].id });
  const a = store.addItem(id, 1e6, 1e6, 30); // langt uden for rummet
  const bb = itemBBox(store.plan, a);
  assert.ok(Number.isFinite(bb.w) && Number.isFinite(bb.h));
  assert.equal(conflicts(store.plan, [a]).size, 0);
  assert.ok(Number.isFinite(stats(store.plan, [a]).used));
  const again = normalizePlan(JSON.parse(JSON.stringify(store.plan)));
  assert.equal(again.catalog.find((c) => c.id === id).w, 0);
});

test('streg overlapper normalt møbel uden konflikt (begge rækkefølger)', () => {
  const store = freshStore();
  const lineId = store.addCatalogEntry({ name: 'Streg3', w: 0, h: 200, shape: 'rect', color: store.plan.palette[0].id });
  const normalId = store.plan.catalog.find((c) => c.w > 0).id;
  const n = store.addItem(normalId, 200, 200, 0);
  const l = store.addItem(lineId, 200, 200, 0);
  const alone = conflicts(store.plan, [n]);
  for (const order of [[n, l], [l, n]]) {
    const c = conflicts(store.plan, order);
    assert.ok(!c.has(l.id ?? l), 'streg er aldrig i konflikt');
    assert.equal(c.size, alone.size, 'streg ændrer ikke konflikterne');
  }
});
