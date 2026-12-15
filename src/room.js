// Rumformer. Rummet gemmes som parametre, ikke som en fast punktliste, så
// editoren kan runde tur/retur — og "custom" giver stadig fuldt frit spil.

import { polygonArea } from './geometry.js';

export const ROOM_KINDS = {
  rect: {
    id: 'rect',
    name: 'Rektangel',
    fields: [
      { key: 'width', label: 'Bredde', def: 400 },
      { key: 'length', label: 'Længde', def: 500 },
    ],
    outline({ width, length }) {
      return [
        [0, 0],
        [width, 0],
        [width, length],
        [0, length],
      ];
    },
  },

  lshape: {
    id: 'lshape',
    name: 'L-form (rektangel med hjørne skåret ud)',
    fields: [
      { key: 'width', label: 'Bredde', def: 570 },
      { key: 'length', label: 'Længde', def: 640 },
      { key: 'notchWidth', label: 'Niche bredde', def: 300 },
      { key: 'notchDepth', label: 'Niche dybde', def: 230 },
      {
        key: 'corner',
        label: 'Hjørne',
        def: 'NE',
        choices: [
          { value: 'NE', label: 'Øverst til højre' },
          { value: 'NW', label: 'Øverst til venstre' },
          { value: 'SE', label: 'Nederst til højre' },
          { value: 'SW', label: 'Nederst til venstre' },
        ],
      },
    ],
    outline(s) {
      const W = s.width;
      const H = s.length;
      const nw = Math.min(s.notchWidth, W - 1);
      const nd = Math.min(s.notchDepth, H - 1);
      switch (s.corner) {
        case 'NW':
          return [[nw, 0], [W, 0], [W, H], [0, H], [0, nd], [nw, nd]];
        case 'SE':
          return [[0, 0], [W, 0], [W, H - nd], [W - nw, H - nd], [W - nw, H], [0, H]];
        case 'SW':
          return [[0, 0], [W, 0], [W, H], [nw, H], [nw, H - nd], [0, H - nd]];
        case 'NE':
        default:
          return [[0, 0], [W - nw, 0], [W - nw, nd], [W, nd], [W, H], [0, H]];
      }
    },
  },

  custom: {
    id: 'custom',
    name: 'Egne hjørnepunkter',
    fields: [],
    outline({ points }) {
      return (points || []).map((p) => [Number(p[0]), Number(p[1])]);
    },
  },
};

export function roomOutline(shape) {
  const kind = ROOM_KINDS[shape?.type] || ROOM_KINDS.rect;
  if (kind.id === 'rect' || kind.id === 'lshape') {
    const fields = [{ key: 'width', label: 'Bredde' }, { key: 'length', label: 'Længde' }];
    if (kind.id === 'lshape') {
      fields.push({ key: 'notchWidth', label: 'Niche bredde' }, { key: 'notchDepth', label: 'Niche dybde' });
    }
    for (const f of fields) {
      const v = shape?.[f.key];
      if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
        throw new Error(`${f.label} skal være et tal større end 0`);
      }
    }
  }
  const pts = kind.outline(shape || {});
  if (!Array.isArray(pts) || pts.length < 3) {
    throw new Error('Rummet skal have mindst 3 hjørnepunkter');
  }
  for (const p of pts) {
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) {
      throw new Error('Rummet har et hjørnepunkt som ikke er et tal');
    }
  }
  return pts;
}

// Areal i m², når planens enhed er cm.
export function roomAreaM2(shape) {
  return polygonArea(roomOutline(shape)) / 10000;
}

export function roomKindList() {
  return Object.values(ROOM_KINDS).map((k) => ({ id: k.id, name: k.name, fields: k.fields }));
}
