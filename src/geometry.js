// Rene geometrifunktioner. Ingen DOM, ingen tilstand — alt kan testes i node.
// Alle koordinater er i planens enhed (cm i standardplanen).

export function toRad(deg) {
  return (deg * Math.PI) / 180;
}

// Rette vinkler regnes eksakt. Math.cos(Math.PI/2) er 6.1e-17, ikke 0, og den
// fejl vandrer videre til mål som "45,00000000000001 cm til væggen".
const QUARTER_TURNS = { 0: [1, 0], 90: [0, 1], 180: [-1, 0], 270: [0, -1] };

export function rotatePoint(p, deg, cx = 0, cy = 0) {
  const exact = QUARTER_TURNS[((deg % 360) + 360) % 360];
  const [c, s] = exact || [Math.cos(toRad(deg)), Math.sin(toRad(deg))];
  return [cx + p[0] * c - p[1] * s, cy + p[0] * s + p[1] * c];
}

export function transformPolygon(points, deg, cx, cy) {
  return points.map((p) => rotatePoint(p, deg, cx, cy));
}

export function bbox(points) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of points) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}

export function polygonArea(points) {
  let sum = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    sum += points[j][0] * points[i][1] - points[i][0] * points[j][1];
  }
  return Math.abs(sum) / 2;
}

export function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function segmentsIntersect(a, b, c, d) {
  const cross = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  return d1 > 0 !== d2 > 0 && d3 > 0 !== d4 > 0;
}

// Trækker en kontur ind mod sit eget centrum. Bruges så et møbel, der snapper
// helt op ad væggen, ikke tælles som liggende uden for rummet.
export function insetPolygon(poly, d) {
  let cx = 0;
  let cy = 0;
  for (const p of poly) {
    cx += p[0];
    cy += p[1];
  }
  cx /= poly.length;
  cy /= poly.length;
  return poly.map((p) => {
    const dx = cx - p[0];
    const dy = cy - p[1];
    const len = Math.hypot(dx, dy) || 1;
    return [p[0] + (dx / len) * d, p[1] + (dy / len) * d];
  });
}

export function polygonInside(poly, container, tolerance = 0.8) {
  const q = insetPolygon(poly, tolerance);
  for (const [x, y] of q) {
    if (!pointInPolygon(x, y, container)) return false;
  }
  for (let i = 0; i < q.length; i++) {
    const a = q[i];
    const b = q[(i + 1) % q.length];
    for (let j = 0; j < container.length; j++) {
      if (segmentsIntersect(a, b, container[j], container[(j + 1) % container.length])) return false;
    }
  }
  return true;
}

// Separating Axis Theorem. Begge polygoner skal være konvekse.
// eps > 0 betyder at to møbler, der står kant mod kant, ikke tæller som overlap.
export function convexOverlap(A, B, eps = 0.6) {
  for (const P of [A, B]) {
    for (let i = 0; i < P.length; i++) {
      const p1 = P[i];
      const p2 = P[(i + 1) % P.length];
      let ax = -(p2[1] - p1[1]);
      let ay = p2[0] - p1[0];
      const len = Math.hypot(ax, ay);
      if (!len) continue;
      ax /= len;
      ay /= len;
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const [x, y] of A) {
        const v = x * ax + y * ay;
        if (v < a0) a0 = v;
        if (v > a1) a1 = v;
      }
      for (const [x, y] of B) {
        const v = x * ax + y * ay;
        if (v < b0) b0 = v;
        if (v > b1) b1 = v;
      }
      if (a1 - b0 < eps || b1 - a0 < eps) return false;
    }
  }
  return true;
}

export function partsCollide(partsA, partsB, eps = 0.6) {
  for (const a of partsA) {
    for (const b of partsB) {
      if (convexOverlap(a, b, eps)) return true;
    }
  }
  return false;
}

// Afstand fra et punkt langs en retning til nærmeste kant i polygonen.
// Returnerer null hvis strålen ikke rammer noget.
export function rayToBoundary(poly, px, py, dx, dy) {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((a[0] - px) * ey - (a[1] - py) * ex) / den;
    const u = ((a[0] - px) * dy - (a[1] - py) * dx) / den;
    if (t > 0.01 && u >= -0.001 && u <= 1.001 && t < best) best = t;
  }
  return best === Infinity ? null : best;
}

export function normalizeAngle(deg) {
  return ((deg % 360) + 360) % 360;
}

// Holder tekst læselig: vender den 180° hvis den ellers ville stå på hovedet.
export function readableAngle(deg) {
  let a = normalizeAngle(deg);
  if (a > 90 && a <= 270) a -= 180;
  return a;
}
