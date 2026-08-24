// Samler delene: henter standardplanen, laver store, tegner og binder UI.

import { createStore } from './model.js';
import { renderPlan, viewport } from './render.js';
import { attachInteractions } from './interactions.js';
import { buildPanel } from './panels.js';
import { loadDefaultPlan } from './default-plan.js';
import { bbox } from './geometry.js';
import { roomOutline, roomAreaM2 } from './room.js';

const svg = document.getElementById('plan');
const panelRoot = document.getElementById('panel');
const toastEl = document.getElementById('toast');
const titleEl = document.getElementById('plan-title');
const metaEl = document.getElementById('plan-meta');

let toastTimer = null;
function toast(message) {
  if (!toastEl) return;
  toastEl.textContent = message;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1900);
}

function describe(plan) {
  const b = bbox(roomOutline(plan.room.shape));
  const toM = (v) => (v / 100).toFixed(2).replace('.', ',');
  const area = roomAreaM2(plan.room.shape).toFixed(1).replace('.', ',');
  return `${toM(b.w)} × ${toM(b.h)} m · ${area} m²`;
}

async function boot() {
  const defaultPlan = await loadDefaultPlan();
  const store = createStore(defaultPlan, globalThis.localStorage);

  if (!store.restore()) {
    const first = store.plan.presets[0];
    if (first) store.loadPreset(first.id);
  }

  let panel = null;

  function redraw(options) {
    renderPlan(svg, store, options);
    if (titleEl) titleEl.textContent = store.plan.name;
    if (metaEl) metaEl.textContent = describe(store.plan);
    if (!options?.light) panel?.refresh();
  }

  const interactions = attachInteractions(svg, store, redraw);

  panel = buildPanel(panelRoot, store, {
    beginPaletteDrag: interactions.beginPaletteDrag,
    addAtCenter: interactions.addAtCenter,
    redraw,
    toast,
    resetToDefault() {
      store.clearStorage();
      store.importPlan(structuredClone(defaultPlan));
      const first = store.plan.presets[0];
      if (first) store.loadPreset(first.id);
      store.persist();
      redraw();
    },
  });

  redraw();
  // Nyt udsnit når vinduet skifter størrelse er gratis — viewBox skalerer selv,
  // men rummets proportioner styrer højden på kortet.
  window.addEventListener('resize', () => svg.setAttribute('viewBox', viewport(store.plan).viewBox));
}

boot().catch((err) => {
  console.error(err);
  const box = document.getElementById('panel');
  if (box) box.textContent = `Kunne ikke starte planlæggeren: ${err.message}`;
});
