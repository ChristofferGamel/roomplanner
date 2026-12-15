// Planens datamodel: validering, tilstand, historik og lagring.
// Alt i en plan er data — rum, farver, møbelkatalog, forslag og indstillinger.

import { transformPolygon, polygonInside, partsCollide, bbox } from './geometry.js';
import { shapeOutline, shapeParts, shapeBacks, shapeArea, isLine, SHAPES } from './shapes.js';
import { roomOutline, roomAreaM2 } from './room.js';

export const PLAN_VERSION = 1;
export const STORAGE_KEY = 'roomplanner:plan:v1';

const DEFAULT_SETTINGS = {
  grid: 50,
  gridMajor: 100,
  snapTolerance: 11,
  clearance: 70,
  rotationStep: 15,
  wallThickness: 12,
};

function fail(msg) {
  throw new Error(`Ugyldig plan: ${msg}`);
}

function num(v, name) {
  const n = Number(v);
  if (!Number.isFinite(n)) fail(`${name} skal være et tal (fik ${JSON.stringify(v)})`);
  return n;
}

function reqNum(v, name) {
  if (v === '' || v === null || v === undefined) fail(`${name} mangler`);
  return num(v, name);
}

function posNum(v, name) {
  const n = num(v, name);
  if (n <= 0) fail(`${name} skal være større end 0`);
  return n;
}

function nonNegNum(v, name) {
  const n = reqNum(v, name);
  if (n < 0) fail(`${name} må ikke være negativ`);
  return n;
}

const SETTING_RULES = {
  grid: 'pos',
  gridMajor: 'pos',
  wallThickness: 'pos',
  snapTolerance: 'nonneg',
  rotationStep: 'nonneg',
  clearance: 'nonneg',
};

function validateSettings(s) {
  if (s == null) return {};
  if (typeof s !== 'object' || Array.isArray(s)) fail('settings skal være et objekt');
  for (const [key, rule] of Object.entries(SETTING_RULES)) {
    if (!(key in s)) continue;
    const v = s[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      fail(`indstillingen ${key} skal være et endeligt tal (fik ${JSON.stringify(v)})`);
    }
    if (rule === 'pos' && v <= 0) fail(`indstillingen ${key} skal være større end 0`);
    if (rule === 'nonneg' && v < 0) fail(`indstillingen ${key} skal være 0 eller større`);
  }
  return s;
}

export function normalizePlan(raw) {
  if (!raw || typeof raw !== 'object') fail('planen er ikke et objekt');
  if (raw.version != null && Number(raw.version) > PLAN_VERSION) {
    fail(`planen er version ${raw.version}, men denne udgave kan kun ${PLAN_VERSION}`);
  }

  const palette = (raw.palette || []).map((c, i) => ({
    id: String(c.id ?? `p${i + 1}`),
    name: String(c.name ?? `Farve ${i + 1}`),
    var: String(c.var ?? `--pigment-${i + 1}`),
  }));
  if (!palette.length) fail('planen mangler en farvepalet');

  const seen = new Set();
  const catalog = (raw.catalog || []).map((c) => {
    if (!c.id) fail('et katalogmøbel mangler id');
    if (seen.has(c.id)) fail(`katalog-id "${c.id}" bruges to gange`);
    seen.add(c.id);
    if (!c.shape) fail(`møblet "${c.id}" mangler en form`);
    if (!SHAPES[c.shape]) {
      fail(`møblet "${c.id}" har en ukendt form "${c.shape}" — kendte former: ${Object.keys(SHAPES).join(', ')}`);
    }
    return {
      id: String(c.id),
      name: String(c.name ?? c.id),
      w: nonNegNum(c.w, `bredde på "${c.id}"`),
      h: posNum(c.h, `dybde på "${c.id}"`),
      shape: String(c.shape),
      shapeParams: { ...(c.shapeParams || {}) },
      color: palette.some((p) => p.id === c.color) ? c.color : palette[0].id,
      labelAt: Array.isArray(c.labelAt) ? [num(c.labelAt[0], 'labelAt.x'), num(c.labelAt[1], 'labelAt.y')] : [0, 0],
      back: Boolean(c.back),
    };
  });
  if (!catalog.length) fail('planen har ingen møbler i kataloget');

  const presets = (raw.presets || []).map((p, i) => ({
    id: String(p.id ?? `preset-${i + 1}`),
    name: String(p.name ?? `Forslag ${i + 1}`),
    note: p.note ? String(p.note) : '',
    items: (p.items || []).map((it) => normalizeItem(it, catalog)),
  }));

  const shape = raw.room?.shape ?? { type: 'rect', width: 400, length: 500 };
  roomOutline(shape); // kaster hvis formen ikke kan tegnes

  return {
    version: PLAN_VERSION,
    id: String(raw.id ?? 'plan'),
    name: String(raw.name ?? 'Plan'),
    unit: String(raw.unit ?? 'cm'),
    source: raw.source ? String(raw.source) : '',
    room: {
      shape: { ...shape },
      features: (raw.room?.features || []).map((f, i) => ({
        id: String(f.id ?? `feature-${i + 1}`),
        label: String(f.label ?? ''),
        x: reqNum(f.x, `x på markering "${f.id ?? i + 1}"`),
        y: reqNum(f.y, `y på markering "${f.id ?? i + 1}"`),
        length: posNum(f.length ?? 100, `længde på markering "${f.id ?? i + 1}"`),
        orientation: f.orientation === 'v' ? 'v' : 'h',
      })),
    },
    palette,
    catalog,
    presets,
    settings: { ...DEFAULT_SETTINGS, ...validateSettings(raw.settings) },
  };
}

function normalizeItem(it, catalog) {
  const type = String(it.type ?? '');
  if (!catalog.some((c) => c.id === type)) fail(`møblet "${type}" findes ikke i kataloget`);
  const out = { type, x: num(it.x, 'x'), y: num(it.y, 'y'), rot: num(it.rot ?? 0, 'rot') };
  if (it.w != null) out.w = num(it.w, 'w');
  if (it.h != null) out.h = num(it.h, 'h');
  return out;
}

/* ------------------------------------------------------------------ store */

export function createStore(plan, storage) {
  const state = {
    plan: normalizePlan(plan),
    items: [],
    selection: null,
    nextId: 1,
    view: { grid: true, dims: true, clearance: false, snap: true },
  };
  const listeners = new Set();
  const history = [];

  function emit() {
    for (const fn of listeners) fn(state);
  }

  function snapshotBody() {
    return JSON.stringify({ plan: state.plan, items: state.items, nextId: state.nextId });
  }

  const store = {
    get state() {
      return state;
    },
    get plan() {
      return state.plan;
    },
    get items() {
      return state.items;
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    emit,

    /* ---- historik ---- */
    canUndo: () => history.length > 0,
    snapshot() {
      history.push(snapshotBody());
      if (history.length > 80) history.shift();
    },
    dropSnapshot() {
      history.pop();
    },
    undo() {
      const body = history.pop();
      if (!body) return false;
      const s = JSON.parse(body);
      state.plan = s.plan;
      state.items = s.items;
      state.nextId = s.nextId;
      state.selection = null;
      store.persist();
      emit();
      return true;
    },

    /* ---- lagring ---- */
    persist() {
      if (!storage) return;
      try {
        storage.setItem(STORAGE_KEY, snapshotBody());
      } catch {
        /* privat browsing eller fuld kvote — kør videre uden at gemme */
      }
    },
    restore() {
      if (!storage) return false;
      try {
        const raw = storage.getItem(STORAGE_KEY);
        if (!raw) return false;
        const s = JSON.parse(raw);
        const plan = normalizePlan(s.plan);
        const rawItems = s.items == null ? [] : s.items;
        if (!Array.isArray(rawItems)) throw new Error('items skal være en liste');
        const seen = new Set();
        let maxId = 0;
        const items = rawItems.map((it) => {
          const id = it && it.id;
          if (typeof id !== 'number' || !Number.isFinite(id)) throw new Error('ugyldigt id');
          if (seen.has(id)) throw new Error('id bruges to gange');
          seen.add(id);
          if (id > maxId) maxId = id;
          return { ...normalizeItem(it, plan.catalog), id };
        });
        const saved = Number(s.nextId);
        const nextId = Math.max(1, Number.isFinite(saved) ? Math.floor(saved) : 1, Math.floor(maxId) + 1);
        state.plan = plan;
        state.items = items;
        state.nextId = nextId;
        return true;
      } catch {
        return false;
      }
    },
    clearStorage() {
      try {
        storage?.removeItem(STORAGE_KEY);
      } catch {
        /* ligegyldigt */
      }
    },

    /* ---- møbler i planen ---- */
    addItem(type, x, y, rot = 0, extra = {}) {
      const item = { id: state.nextId++, type, x, y, rot, ...extra };
      state.items.push(item);
      return item;
    },
    removeItem(id) {
      state.items = state.items.filter((i) => i.id !== id);
      if (state.selection === id) state.selection = null;
    },
    byId(id) {
      return state.items.find((i) => i.id === id);
    },
    select(id) {
      state.selection = id;
    },
    get selected() {
      return state.selection == null ? null : store.byId(state.selection);
    },

    /* ---- katalog ---- */
    catalogById(id) {
      return state.plan.catalog.find((c) => c.id === id);
    },
    addCatalogEntry(entry) {
      const base = slugify(entry.name || 'moebel');
      let id = base;
      let n = 2;
      while (state.plan.catalog.some((c) => c.id === id)) id = `${base}-${n++}`;
      const created = normalizePlan({
        ...state.plan,
        catalog: [...state.plan.catalog, { ...entry, id }],
      });
      state.plan = created;
      return id;
    },
    updateCatalogEntry(id, patch) {
      state.plan = normalizePlan({
        ...state.plan,
        catalog: state.plan.catalog.map((c) => (c.id === id ? { ...c, ...patch, id } : c)),
      });
    },
    canRemoveCatalogEntry(id) {
      return state.plan.catalog.some((c) => c.id === id) && state.plan.catalog.length > 1;
    },
    removeCatalogEntry(id) {
      if (state.plan.catalog.length <= 1 && state.plan.catalog.some((c) => c.id === id)) {
        throw new Error('Mindst ét møbel skal blive i listen');
      }
      const used = state.items.filter((i) => i.type === id).length;
      state.items = state.items.filter((i) => i.type !== id);
      state.plan = normalizePlan({
        ...state.plan,
        catalog: state.plan.catalog.filter((c) => c.id !== id),
        presets: state.plan.presets.map((p) => ({ ...p, items: p.items.filter((i) => i.type !== id) })),
      });
      return used;
    },

    /* ---- rum ---- */
    setRoomShape(shape) {
      roomOutline(shape);
      state.plan = { ...state.plan, room: { ...state.plan.room, shape } };
    },
    setFeatures(features) {
      state.plan = normalizePlan({ ...state.plan, room: { ...state.plan.room, features } });
    },

    /* ---- forslag ---- */
    loadPreset(id) {
      const preset = state.plan.presets.find((p) => p.id === id);
      state.items = [];
      state.nextId = 1;
      state.selection = null;
      if (preset) for (const it of preset.items) store.addItem(it.type, it.x, it.y, it.rot, sizeOverride(it));
      return preset;
    },
    savePreset(name) {
      const id = uniquePresetId(state.plan.presets, slugify(name || 'forslag'));
      const preset = {
        id,
        name: name || id,
        note: '',
        items: state.items.map((i) => ({ type: i.type, x: i.x, y: i.y, rot: i.rot, ...sizeOverride(i) })),
      };
      state.plan = { ...state.plan, presets: [...state.plan.presets, preset] };
      return preset;
    },
    removePreset(id) {
      state.plan = { ...state.plan, presets: state.plan.presets.filter((p) => p.id !== id) };
    },

    /* ---- import / eksport ---- */
    exportPlan() {
      return {
        ...state.plan,
        presets: [
          ...state.plan.presets.filter((p) => p.id !== '__aktuel'),
          {
            id: '__aktuel',
            name: 'Aktuel opstilling',
            note: 'Gemt ved eksport',
            items: state.items.map((i) => ({ type: i.type, x: i.x, y: i.y, rot: i.rot, ...sizeOverride(i) })),
          },
        ],
      };
    },
    importPlan(raw) {
      const next = normalizePlan(raw);
      state.plan = next;
      state.items = [];
      state.nextId = 1;
      state.selection = null;
      const current = next.presets.find((p) => p.id === '__aktuel') || next.presets[0];
      if (current) for (const it of current.items) store.addItem(it.type, it.x, it.y, it.rot, sizeOverride(it));
    },
  };

  return store;
}

function sizeOverride(item) {
  const out = {};
  if (item.w != null) out.w = item.w;
  if (item.h != null) out.h = item.h;
  return out;
}

export function slugify(s) {
  return (
    String(s)
      .toLowerCase()
      .replace(/[æä]/g, 'ae')
      .replace(/[øö]/g, 'oe')
      .replace(/å/g, 'aa')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'moebel'
  );
}

function uniquePresetId(presets, base) {
  let id = base;
  let n = 2;
  while (presets.some((p) => p.id === id)) id = `${base}-${n++}`;
  return id;
}

/* -------------------------------------------------- afledt geometri på items */

export function itemDef(plan, item) {
  const cat = plan.catalog.find((c) => c.id === item.type);
  if (!cat) throw new Error(`Ukendt møbeltype "${item.type}"`);
  return { ...cat, w: isLine(cat) ? 0 : effectiveDim(item.w, cat.w), h: effectiveDim(item.h, cat.h) };
}

/** Mindste mål et overstyret møbel kan have (matcher min på inputfelterne). */
export const MIN_ITEM_DIM = 5;

function effectiveDim(override, fallback) {
  return typeof override === 'number' && Number.isFinite(override) && override >= MIN_ITEM_DIM ? override : fallback;
}

export function itemPolygon(plan, item) {
  return transformPolygon(shapeOutline(itemDef(plan, item)), item.rot, item.x, item.y);
}

export function itemParts(plan, item) {
  return shapeParts(itemDef(plan, item)).map((p) => transformPolygon(p, item.rot, item.x, item.y));
}

export function itemBacks(plan, item) {
  return shapeBacks(itemDef(plan, item)).map((p) => transformPolygon(p, item.rot, item.x, item.y));
}

export function itemBBox(plan, item) {
  return bbox(itemPolygon(plan, item));
}

// Ids på de møbler der enten stikker uden for rummet eller støder ind i hinanden.
export function conflicts(plan, items) {
  const outline = roomOutline(plan.room.shape);
  const bad = new Set();
  const parts = items.map((it) => itemParts(plan, it));
  items.forEach((it, i) => {
    if (isLine(itemDef(plan, it))) return;
    if (!polygonInside(itemPolygon(plan, it), outline)) bad.add(it.id);
    for (let j = i + 1; j < items.length; j++) {
      if (isLine(itemDef(plan, items[j]))) continue;
      if (partsCollide(parts[i], parts[j])) {
        bad.add(it.id);
        bad.add(items[j].id);
      }
    }
  });
  return bad;
}

export function stats(plan, items) {
  const area = roomAreaM2(plan.room.shape);
  let used = 0;
  for (const it of items) used += shapeArea(itemDef(plan, it));
  used /= 10000;
  return {
    area,
    used,
    free: Math.max(0, area - used),
    count: items.length,
    conflicts: conflicts(plan, items).size,
  };
}
