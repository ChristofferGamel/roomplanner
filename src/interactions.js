// Musen, fingeren og tastaturet. Alt der ændrer tilstand går gennem store,
// og alt der skal ses igen går gennem den redraw-funktion der gives ind.

import { normalizeAngle } from './geometry.js';
import { itemPolygon, itemDef, conflicts } from './model.js';
import { snapPosition, round1 } from './snap.js';
import { polygonInside } from './geometry.js';
import { roomOutline } from './room.js';

export function svgPoint(svg, evt) {
  const ctm = svg.getScreenCTM();
  if (!ctm) return { x: 0, y: 0 };
  const inverse = ctm.inverse();
  const point = typeof DOMPoint === 'function' ? new DOMPoint(evt.clientX, evt.clientY) : svg.createSVGPoint();
  if (typeof DOMPoint !== 'function') {
    point.x = evt.clientX;
    point.y = evt.clientY;
  }
  const p = point.matrixTransform(inverse);
  return { x: p.x, y: p.y };
}

export function attachInteractions(svg, store, redraw) {
  let drag = null;

  function place(item, altKey) {
    if (store.state.view.snap && !altKey) {
      const snapped = snapPosition(store.plan, store.items, item, store.plan.settings.snapTolerance);
      item.x = snapped.x;
      item.y = snapped.y;
    } else {
      item.x = round1(item.x);
      item.y = round1(item.y);
    }
  }

  svg.addEventListener('pointerdown', (e) => {
    if (e.target.closest('[data-handle]') && store.selected) {
      store.snapshot();
      drag = { mode: 'rotate', id: store.selected.id, moved: false };
      svg.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    const node = e.target.closest('[data-id]');
    if (!node) {
      store.select(null);
      redraw();
      return;
    }
    const id = Number(node.getAttribute('data-id'));
    const item = store.byId(id);
    if (!item) return;
    store.select(id);
    const p = svgPoint(svg, e);
    store.snapshot();
    drag = { mode: 'move', id, dx: item.x - p.x, dy: item.y - p.y, moved: false };
    svg.setPointerCapture(e.pointerId);
    redraw();
    e.preventDefault();
  });

  svg.addEventListener('pointermove', (e) => {
    if (!drag || drag.external) return;
    const item = store.byId(drag.id);
    if (!item) return;
    drag.moved = true;
    const p = svgPoint(svg, e);
    if (drag.mode === 'move') {
      item.x = p.x + drag.dx;
      item.y = p.y + drag.dy;
      place(item, e.altKey);
    } else {
      let angle = (Math.atan2(p.y - item.y, p.x - item.x) * 180) / Math.PI + 90;
      const step = store.plan.settings.rotationStep;
      if (!e.altKey && step > 0) angle = Math.round(angle / step) * step;
      item.rot = normalizeAngle(Math.round(angle));
    }
    redraw({ light: true });
    e.preventDefault();
  });

  const end = (e) => {
    if (!drag) return;
    if (!drag.moved) store.dropSnapshot();
    drag = null;
    store.persist();
    redraw();
    if (e?.pointerId != null && svg.hasPointerCapture?.(e.pointerId)) svg.releasePointerCapture(e.pointerId);
  };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);

  // Træk et nyt møbel ind fra paletten. Startes uden for SVG'en, så den kører
  // på window og markerer sig selv som "external", så handleren ovenfor holder sig væk.
  function beginPaletteDrag(type, evt) {
    store.snapshot();
    const start = svgPoint(svg, evt);
    const item = store.addItem(type, start.x, start.y, 0);
    store.select(item.id);
    drag = { mode: 'move', id: item.id, external: true, moved: false };
    place(item, evt.altKey);
    redraw();

    const move = (ev) => {
      const p = svgPoint(svg, ev);
      item.x = p.x;
      item.y = p.y;
      place(item, ev.altKey);
      redraw({ light: true });
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      drag = null;
    };
    const cancel = () => {
      cleanup();
      store.removeItem(item.id);
      store.dropSnapshot();
      if (store.selection === item.id) store.select(null);
      store.persist();
      redraw();
    };
    const up = () => {
      cleanup();
      if (!polygonInside(itemPolygon(store.plan, item), roomOutline(store.plan.room.shape))) {
        const center = roomCenter(store.plan);
        item.x = center.x;
        item.y = center.y;
        place(item, false);
      }
      store.persist();
      redraw();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  }

  function addAtCenter(type) {
    store.snapshot();
    const center = roomCenter(store.plan);
    const item = store.addItem(type, center.x, center.y, 0);
    nudgeUntilFree(store, item);
    store.select(item.id);
    store.persist();
    redraw();
    return item;
  }

  function onKeyDown(e) {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      store.undo();
      redraw();
      return;
    }
    // Andre genveje med Ctrl/Cmd/Alt tilhører browseren (fx Ctrl+D = bogmærke).
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') {
      store.select(null);
      redraw();
      return;
    }
    const item = store.selected;
    if (!item) return;
    const step = e.shiftKey ? 10 : 1;
    let changed = false;

    if (e.key === 'ArrowLeft') { store.snapshot(); item.x -= step; changed = true; }
    if (e.key === 'ArrowRight') { store.snapshot(); item.x += step; changed = true; }
    if (e.key === 'ArrowUp') { store.snapshot(); item.y -= step; changed = true; }
    if (e.key === 'ArrowDown') { store.snapshot(); item.y += step; changed = true; }
    if (e.key.toLowerCase() === 'r') { store.snapshot(); item.rot = normalizeAngle(item.rot + 90); changed = true; }
    if (e.key.toLowerCase() === 'd') {
      store.snapshot();
      const copy = store.addItem(item.type, item.x + 30, item.y + 30, item.rot, sizeOf(item));
      store.select(copy.id);
      changed = true;
    }
    if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      store.snapshot();
      store.removeItem(item.id);
      store.persist();
      redraw();
      return;
    }
    if (changed) {
      e.preventDefault();
      store.persist();
      redraw();
    }
  }

  document.addEventListener('keydown', onKeyDown);

  return {
    beginPaletteDrag,
    addAtCenter,
    destroy() {
      document.removeEventListener('keydown', onKeyDown);
    },
  };
}

function sizeOf(item) {
  const out = {};
  if (item.w != null) out.w = item.w;
  if (item.h != null) out.h = item.h;
  return out;
}

export function roomCenter(plan) {
  const outline = roomOutline(plan.room.shape);
  let x = 0;
  let y = 0;
  for (const p of outline) {
    x += p[0];
    y += p[1];
  }
  return { x: x / outline.length, y: y / outline.length };
}

// Skubber et nyt møbel lidt til siden indtil det står frit — så det ikke
// lander oven i noget når man tilføjer med tastaturet.
function nudgeUntilFree(store, item) {
  const def = itemDef(store.plan, item);
  const stepSize = Math.max(def.w, def.h) * 0.6;
  const outline = roomOutline(store.plan.room.shape);
  for (let ring = 0; ring < 6; ring++) {
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      const tryX = item.x + dx * stepSize * ring;
      const tryY = item.y + dy * stepSize * ring;
      const probe = { ...item, x: tryX, y: tryY };
      const others = store.items.filter((i) => i.id !== item.id);
      if (!polygonInside(itemPolygon(store.plan, probe), outline)) continue;
      if (conflicts(store.plan, [...others, probe]).has(probe.id)) continue;
      item.x = tryX;
      item.y = tryY;
      return;
    }
  }
}
