// Møbelformer. Nye former tilføjes her og bliver automatisk valgbare i
// møbeleditoren — der er ingen liste andre steder, der skal holdes i sync.
//
// En form leverer to ting i lokale koordinater med (0,0) i møblets midte:
//   outline(w, h, params) -> ét polygon, det man ser
//   parts(w, h, params)   -> en eller flere KONVEKSE polygoner til kollisionstjek

function rectPoints(x, y, w, h) {
  return [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ];
}

export const SHAPES = {
  rect: {
    id: 'rect',
    name: 'Rektangel',
    params: [],
    outline(w, h) {
      return rectPoints(-w / 2, -h / 2, w, h);
    },
    parts(w, h) {
      return [rectPoints(-w / 2, -h / 2, w, h)];
    },
  },

  L: {
    id: 'L',
    name: 'L-form (hjørnesofa)',
    params: [{ key: 'leg', label: 'Bendybde', def: 90, min: 20, step: 5 }],
    // Ryggen ligger langs bund- og højrekant; formen åbner sig mod nordvest.
    outline(w, h, p = {}) {
      const leg = clampLeg(p.leg, w, h);
      const hw = w / 2;
      const hh = h / 2;
      return [
        [hw - leg, -hh],
        [hw, -hh],
        [hw, hh],
        [-hw, hh],
        [-hw, hh - leg],
        [hw - leg, hh - leg],
      ];
    },
    parts(w, h, p = {}) {
      const leg = clampLeg(p.leg, w, h);
      const hw = w / 2;
      const hh = h / 2;
      return [rectPoints(-hw, hh - leg, w, leg), rectPoints(hw - leg, -hh, leg, h)];
    },
    // Ryglænsstriber, så man kan se hvilken vej møblet vender.
    backs(w, h, p = {}) {
      const leg = clampLeg(p.leg, w, h);
      const t = Math.min(22, leg / 3);
      const hw = w / 2;
      const hh = h / 2;
      return [rectPoints(hw - t, -hh, t, h), rectPoints(-hw, hh - t, w, t)];
    },
  },

  round: {
    id: 'round',
    name: 'Rund / oval',
    params: [],
    outline(w, h) {
      const n = 32;
      const pts = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        pts.push([(Math.cos(a) * w) / 2, (Math.sin(a) * h) / 2]);
      }
      return pts;
    },
    parts(w, h) {
      return [SHAPES.round.outline(w, h)];
    },
  },
};

function clampLeg(leg, w, h) {
  const v = Number.isFinite(leg) ? leg : 90;
  return Math.max(10, Math.min(v, Math.min(w, h)));
}

export function getShape(id) {
  return SHAPES[id] || SHAPES.rect;
}

export function shapeList() {
  return Object.values(SHAPES).map((s) => ({ id: s.id, name: s.name, params: s.params }));
}

export function shapeOutline(def) {
  return getShape(def.shape).outline(def.w, def.h, def.shapeParams || {});
}

export function shapeParts(def) {
  return getShape(def.shape).parts(def.w, def.h, def.shapeParams || {});
}

export function shapeBacks(def) {
  const s = getShape(def.shape);
  if (!def.back || !s.backs) return [];
  return s.backs(def.w, def.h, def.shapeParams || {});
}

/** Et møbel med bredde 0 er en streg langs dybdeaksen. */
export function isLine(def) {
  return def.w === 0;
}

export function shapeArea(def) {
  if (isLine(def)) return 0;
  // Summen af delarealer minus overlap mellem dem er svær i almindelighed;
  // formerne her er konstrueret så delene kun deler et hjørne, som trækkes fra.
  const parts = shapeParts(def);
  if (parts.length === 1) {
    let sum = 0;
    const pts = parts[0];
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      sum += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
    }
    return Math.abs(sum) / 2;
  }
  const leg = clampLeg((def.shapeParams || {}).leg, def.w, def.h);
  return def.w * leg + def.h * leg - leg * leg;
}
