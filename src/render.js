// Tegner planen som SVG. Alt kommer fra planens data — udsnit, net, farver og
// skriftstørrelser skaleres efter rummets størrelse, så et lille eller stort rum
// ser lige rigtigt ud uden faste tal.

import { bbox, rotatePoint, readableAngle, rayToBoundary } from './geometry.js';
import { roomOutline } from './room.js';
import { itemDef, itemPolygon, itemBacks, conflicts } from './model.js';
import { isLine } from './shapes.js';

export const NS = 'http://www.w3.org/2000/svg';

export function el(name, attrs, parent) {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  if (parent) parent.appendChild(node);
  return node;
}

export function pointsAttr(points) {
  return points.map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(' ');
}

function text(parent, x, y, str, o = {}) {
  const t = el(
    'text',
    {
      x,
      y,
      'font-size': o.size,
      'font-family': 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace',
      'text-anchor': o.anchor || 'middle',
      'dominant-baseline': o.baseline || 'middle',
      fill: o.fill || 'var(--ink)',
      'font-weight': o.weight || 400,
      'letter-spacing': o.tracking || 0,
      'pointer-events': 'none',
      transform: o.rotate ? `rotate(${o.rotate} ${x} ${y})` : null,
    },
    parent
  );
  t.textContent = str;
  return t;
}

export function viewport(plan) {
  const outline = roomOutline(plan.room.shape);
  const b = bbox(outline);
  const span = Math.max(b.w, b.h);
  const margin = Math.max(span * 0.07, 30);
  // u = skalafaktor så skrift og streger følger rummets størrelse
  const u = span / 640;
  return { outline, b, margin, u, viewBox: `${b.x0 - margin} ${b.y0 - margin} ${b.w + margin * 2} ${b.h + margin * 2}` };
}

export function renderPlan(svg, store, { light = false } = {}) {
  const { plan, items, selection, view } = store.state;
  const vp = viewport(plan);
  const { outline, b, u } = vp;
  const s = plan.settings;
  const colorOf = (id) => `var(${(plan.palette.find((p) => p.id === id) || plan.palette[0]).var})`;

  svg.setAttribute('viewBox', vp.viewBox);
  svg.replaceChildren();

  const defs = el('defs', {}, svg);
  const clip = el('clipPath', { id: 'roomclip' }, defs);
  el('polygon', { points: pointsAttr(outline) }, clip);

  el('polygon', { points: pointsAttr(outline), fill: 'var(--floor)' }, svg);

  if (view.grid && s.grid > 0) {
    const g = el('g', { 'clip-path': 'url(#roomclip)', stroke: 'var(--grid)', 'pointer-events': 'none' }, svg);
    for (let x = Math.ceil(b.x0 / s.grid) * s.grid; x <= b.x1; x += s.grid) {
      el('line', { x1: x, y1: b.y0, x2: x, y2: b.y1, 'stroke-width': (x % s.gridMajor === 0 ? 1.3 : 0.7) * u }, g);
    }
    for (let y = Math.ceil(b.y0 / s.grid) * s.grid; y <= b.y1; y += s.grid) {
      el('line', { x1: b.x0, y1: y, x2: b.x1, y2: y, 'stroke-width': (y % s.gridMajor === 0 ? 1.3 : 0.7) * u }, g);
    }
  }

  const layer = el('g', { 'data-layer': 'furniture' }, svg);

  el(
    'polygon',
    {
      points: pointsAttr(outline),
      fill: 'none',
      stroke: 'var(--wall)',
      'stroke-width': s.wallThickness,
      'stroke-linejoin': 'miter',
      'pointer-events': 'none',
    },
    svg
  );

  for (const f of plan.room.features) {
    const g = el('g', { 'pointer-events': 'none' }, svg);
    const thick = 12;
    if (f.orientation === 'h') {
      el('rect', { x: f.x, y: f.y + 6, width: f.length, height: thick, rx: 2, fill: 'var(--accent)' }, g);
      if (f.label) text(g, f.x + f.length / 2, f.y + 40 * u, f.label, { size: 17 * u, fill: 'var(--accent)', weight: 600, tracking: 1.4 });
    } else {
      el('rect', { x: f.x + 6, y: f.y, width: thick, height: f.length, rx: 2, fill: 'var(--accent)' }, g);
      if (f.label) text(g, f.x + 40 * u, f.y + f.length / 2, f.label, { size: 17 * u, fill: 'var(--accent)', weight: 600, tracking: 1.4 });
    }
  }

  const overlay = el('g', { 'data-layer': 'overlay', 'pointer-events': 'none' }, svg);
  const bad = conflicts(plan, items);

  for (const item of items) {
    const def = itemDef(plan, item);
    const color = colorOf(def.color);
    const isBad = bad.has(item.id);
    const isSel = selection === item.id;
    const g = el('g', { 'data-id': item.id, style: 'cursor:grab' }, layer);

    if (isLine(def)) {
      const a = rotatePoint([0, -def.h / 2], item.rot, item.x, item.y);
      const b = rotatePoint([0, def.h / 2], item.rot, item.x, item.y);
      // Bred, usynlig streg gør den let at ramme med musen
      el('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], stroke: 'transparent', 'stroke-width': 16 * u }, g);
      el(
        'line',
        {
          'data-line': '1',
          x1: a[0],
          y1: a[1],
          x2: b[0],
          y2: b[1],
          stroke: color,
          'stroke-width': (isSel ? 4.5 : 3) * u,
          'stroke-linecap': 'round',
        },
        g
      );
      drawLabel(g, plan, item, def, u);
      if (isSel) drawSelection(overlay, svg, store, item, def, vp);
      continue;
    }

    el(
      'polygon',
      {
        points: pointsAttr(itemPolygon(plan, item)),
        fill: isBad ? 'var(--danger)' : color,
        'fill-opacity': isBad ? 0.22 : 'var(--fill-op)',
        stroke: isBad ? 'var(--danger)' : color,
        'stroke-width': (isSel ? 4.5 : 3) * u,
        'stroke-linejoin': 'round',
      },
      g
    );

    for (const back of itemBacks(plan, item)) {
      el('polygon', { points: pointsAttr(back), fill: isBad ? 'var(--danger)' : color, 'fill-opacity': 0.5 }, g);
    }

    drawLabel(g, plan, item, def, u);
    if (isSel) drawSelection(overlay, svg, store, item, def, vp);
  }
}

function drawLabel(g, plan, item, def, u) {
  const tall = def.h > def.w * 1.25;
  const angle = readableAngle(item.rot + (tall ? -90 : 0));
  const off = def.labelAt || [0, 0];
  const gap = 9 * u;
  const p1 = rotatePoint(tall ? [off[0] - gap, off[1]] : [off[0], off[1] - gap], item.rot, item.x, item.y);
  const p2 = rotatePoint(tall ? [off[0] + gap + u, off[1]] : [off[0], off[1] + gap + u], item.rot, item.x, item.y);
  text(g, p1[0], p1[1], def.name, { size: 15 * u, weight: 600, rotate: angle });
  text(g, p2[0], p2[1], `${round(def.w)}×${round(def.h)}`, { size: 12.5 * u, fill: 'var(--ink-2)', rotate: angle });
}

function drawSelection(overlay, svg, store, item, def, vp) {
  const { plan, view } = store.state;
  const { outline, u } = vp;
  const bb = bbox(itemPolygon(plan, item));
  const clearance = plan.settings.clearance;

  if (view.clearance && clearance > 0) {
    el(
      'rect',
      {
        x: bb.x0 - clearance,
        y: bb.y0 - clearance,
        width: bb.w + clearance * 2,
        height: bb.h + clearance * 2,
        rx: 8,
        fill: 'none',
        stroke: 'var(--ink-3)',
        'stroke-width': 2 * u,
        'stroke-dasharray': `${10 * u} ${9 * u}`,
        'stroke-opacity': 0.85,
        'clip-path': 'url(#roomclip)',
      },
      overlay
    );
  }

  if (view.dims) {
    const cx = (bb.x0 + bb.x1) / 2;
    const cy = (bb.y0 + bb.y1) / 2;
    const sides = [
      { px: bb.x0, py: cy, dx: -1, dy: 0 },
      { px: bb.x1, py: cy, dx: 1, dy: 0 },
      { px: cx, py: bb.y0, dx: 0, dy: -1 },
      { px: cx, py: bb.y1, dx: 0, dy: 1 },
    ];
    for (const side of sides) {
      const d = rayToBoundary(outline, side.px, side.py, side.dx, side.dy);
      if (d == null) continue;
      const ex = side.px + side.dx * d;
      const ey = side.py + side.dy * d;
      el(
        'line',
        {
          x1: side.px,
          y1: side.py,
          x2: ex,
          y2: ey,
          stroke: 'var(--accent)',
          'stroke-width': 1.5 * u,
          'stroke-dasharray': `${5 * u} ${4 * u}`,
        },
        overlay
      );
      const label = `${Math.round(d)} ${plan.unit}`;
      const mx = (side.px + ex) / 2;
      const my = (side.py + ey) / 2;
      const horiz = side.dx !== 0;
      const boxLen = (label.length * 8.4 + 8) * u;
      el(
        'rect',
        {
          x: horiz ? mx - boxLen / 2 : mx - 10 * u,
          y: horiz ? my - 10 * u : my - boxLen / 2,
          width: horiz ? boxLen : 20 * u,
          height: horiz ? 20 * u : boxLen,
          rx: 2,
          fill: 'var(--surface)',
        },
        overlay
      );
      text(overlay, mx, my, label, { size: 14 * u, fill: 'var(--accent)', weight: 600, rotate: horiz ? 0 : -90 });
    }
  }

  // Drejehåndtag
  const anchor = rotatePoint([0, -def.h / 2], item.rot, item.x, item.y);
  const handle = rotatePoint([0, -def.h / 2 - 34 * u], item.rot, item.x, item.y);
  const hg = el('g', { 'data-handle': 'rotate', style: 'cursor:grab', 'pointer-events': 'all' }, svg);
  el('line', { x1: anchor[0], y1: anchor[1], x2: handle[0], y2: handle[1], stroke: 'var(--accent)', 'stroke-width': 2 * u }, hg);
  el('circle', { cx: handle[0], cy: handle[1], r: 13 * u, fill: 'var(--surface)', stroke: 'var(--accent)', 'stroke-width': 2.5 * u }, hg);
  el(
    'path',
    {
      d: `M ${handle[0] - 5 * u} ${handle[1] + 2 * u} a ${5 * u} ${5 * u} 0 1 1 ${4 * u} ${4 * u}`,
      fill: 'none',
      stroke: 'var(--accent)',
      'stroke-width': 2 * u,
      'stroke-linecap': 'round',
    },
    hg
  );
}

function round(n) {
  return Math.round(n * 10) / 10;
}

/* ------------------------------------------------------------ PNG-eksport */

// Bygger en selvstændig SVG (uden markering, mål, frizoner og net) som tekst.
// `readVar` slår CSS-variabler op, så billedet ikke afhænger af sidens CSS.
export function exportPlanSvg(store, readVar, minSide = 1600) {
  const state = store.state;
  const clean = { state: { ...state, selection: null, view: { ...state.view, grid: false, dims: false, clearance: false } } };
  const svg = document.createElementNS(NS, 'svg');
  renderPlan(svg, clean);
  const vp = viewport(state.plan);
  const { b, u, margin } = vp;
  const vbW = b.w + margin * 2;
  const vbH = b.h + margin * 2;
  const font = 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace';

  // Rummets mål i marginen
  const unit = state.plan.unit || '';
  const label = (x, y, str, rotate) => {
    const t = el('text', { x, y, 'font-size': 15 * u, 'font-family': font, 'text-anchor': 'middle', 'dominant-baseline': 'middle', fill: 'var(--ink-2)', transform: rotate ? `rotate(${rotate} ${x} ${y})` : null }, svg);
    t.textContent = str;
  };
  const fmt = (n) => `${Math.round(n * 10) / 10} ${unit}`.trim();
  label(b.x0 + b.w / 2, b.y0 - margin / 2, fmt(b.w));
  label(b.x0 - margin / 2, b.y0 + b.h / 2, fmt(b.h), -90);

  const scale = Math.max(1, minSide / Math.max(vbW, vbH));
  const width = Math.round(vbW * scale);
  const height = Math.round(vbH * scale);
  svg.setAttribute('xmlns', NS);
  svg.setAttribute('width', width);
  svg.setAttribute('height', height);
  const bg = el('rect', { x: b.x0 - margin, y: b.y0 - margin, width: vbW, height: vbH, fill: 'var(--paper)' });
  svg.replaceChildren(bg, ...Array.from(svg.children));

  const markup = new XMLSerializer().serializeToString(svg).replace(/var\(--([\w-]+)\)/g, (m, name) => readVar(name) || m);
  return { markup, width, height };
}
