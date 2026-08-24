// Snap: trækker et møbel på plads mod rummets vægge og mod andre møblers kanter.
// Kandidatlinjerne udledes af rummets faktiske hjørnepunkter, så det virker for
// enhver rumform — ikke kun rektangler.

import { bbox } from './geometry.js';
import { roomOutline } from './room.js';
import { itemPolygon } from './model.js';

export function snapLines(plan, items, exceptId) {
  const outline = roomOutline(plan.room.shape);
  const xs = new Set();
  const ys = new Set();
  for (const [x, y] of outline) {
    xs.add(x);
    ys.add(y);
  }
  for (const other of items) {
    if (other.id === exceptId) continue;
    const b = bbox(itemPolygon(plan, other));
    xs.add(b.x0);
    xs.add(b.x1);
    ys.add(b.y0);
    ys.add(b.y1);
  }
  return { xs: [...xs], ys: [...ys] };
}

// Returnerer den korrigerede midte for item. Ændrer ikke på item selv.
export function snapPosition(plan, items, item, tolerance) {
  const b = bbox(itemPolygon(plan, item));
  const { xs, ys } = snapLines(plan, items, item.id);

  const best = (edges, lines) => {
    let delta = null;
    for (const line of lines) {
      for (const edge of edges) {
        const d = line - edge;
        if (Math.abs(d) <= tolerance && (delta === null || Math.abs(d) < Math.abs(delta))) delta = d;
      }
    }
    return delta ?? 0;
  };

  return {
    x: round1(item.x + best([b.x0, b.x1], xs)),
    y: round1(item.y + best([b.y0, b.y1], ys)),
  };
}

export function round1(n) {
  return Math.round(n * 10) / 10;
}
