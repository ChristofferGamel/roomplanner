import test from 'node:test';
import assert from 'node:assert/strict';

import {
  bbox,
  polygonArea,
  pointInPolygon,
  polygonInside,
  convexOverlap,
  rayToBoundary,
  rotatePoint,
  readableAngle,
  transformPolygon,
} from '../src/geometry.js';
import { SHAPES, shapeOutline, shapeParts, shapeArea, isLine } from '../src/shapes.js';
import { roomOutline, roomAreaM2 } from '../src/room.js';

const RECT = [
  [0, 0],
  [100, 0],
  [100, 100],
  [0, 100],
];

test('polygonArea regner arealet af et rektangel', () => {
  assert.equal(polygonArea(RECT), 10000);
});

test('pointInPolygon skelner inde fra ude', () => {
  assert.equal(pointInPolygon(50, 50, RECT), true);
  assert.equal(pointInPolygon(150, 50, RECT), false);
});

test('polygonInside tillader en form der ligger helt op ad kanten', () => {
  const flush = [
    [0, 0],
    [40, 0],
    [40, 40],
    [0, 40],
  ];
  assert.equal(polygonInside(flush, RECT), true);
});

test('polygonInside fanger en form der stikker ud', () => {
  const over = [
    [80, 80],
    [120, 80],
    [120, 120],
    [80, 120],
  ];
  assert.equal(polygonInside(over, RECT), false);
});

test('polygonInside fanger en form i et udskåret hjørne', () => {
  const room = roomOutline({ type: 'lshape', width: 570, length: 640, notchWidth: 300, notchDepth: 230, corner: 'NE' });
  const inNotch = transformPolygon(shapeOutline({ shape: 'rect', w: 180, h: 90 }), 0, 420, 100);
  assert.equal(polygonInside(inNotch, room), false);
});

test('convexOverlap: overlap ja, kant mod kant nej', () => {
  const a = [
    [0, 0],
    [100, 0],
    [100, 100],
    [0, 100],
  ];
  const b = a.map(([x, y]) => [x + 50, y]);
  const c = a.map(([x, y]) => [x + 100, y]);
  assert.equal(convexOverlap(a, b), true);
  assert.equal(convexOverlap(a, c), false);
});

test('rayToBoundary måler afstanden til nærmeste væg', () => {
  const room = roomOutline({ type: 'lshape', width: 570, length: 640, notchWidth: 300, notchDepth: 230, corner: 'NE' });
  assert.equal(Math.round(rayToBoundary(room, 100, 400, -1, 0)), 100);
  assert.equal(Math.round(rayToBoundary(room, 400, 300, 0, -1)), 70);
  assert.equal(Math.round(rayToBoundary(room, 100, 300, 0, -1)), 300);
});

test('rotation med 90 grader bytter bredde og dybde', () => {
  const b = bbox(transformPolygon(shapeOutline({ shape: 'rect', w: 160, h: 80 }), 90, 0, 0));
  assert.equal(Math.round(b.w), 80);
  assert.equal(Math.round(b.h), 160);
});

test('readableAngle holder tekst med hovedet opad', () => {
  assert.equal(readableAngle(0), 0);
  assert.equal(readableAngle(180), 0);
  assert.equal(readableAngle(270), 90);
});

test('rotatePoint drejer om et valgt centrum', () => {
  const [x, y] = rotatePoint([10, 0], 90, 100, 100);
  assert.equal(Math.round(x), 100);
  assert.equal(Math.round(y), 110);
});

test('L-formen består af to konvekse dele med korrekt areal', () => {
  const def = { shape: 'L', w: 250, h: 220, shapeParams: { leg: 90 } };
  assert.equal(shapeParts(def).length, 2);
  assert.equal(shapeArea(def), 250 * 90 + 220 * 90 - 90 * 90);
  assert.equal(shapeOutline(def).length, 6);
});

test('L-formens ben kan ikke være større end møblet', () => {
  const def = { shape: 'L', w: 100, h: 80, shapeParams: { leg: 500 } };
  const b = bbox(shapeOutline(def));
  assert.equal(Math.round(b.w), 100);
  assert.equal(Math.round(b.h), 80);
});

test('runde møbler får en konveks kontur i rette mål', () => {
  const b = bbox(shapeOutline({ shape: 'round', w: 120, h: 120 }));
  assert.equal(Math.round(b.w), 120);
  assert.ok(Math.abs(shapeArea({ shape: 'round', w: 120, h: 120 }) - Math.PI * 60 * 60) < 200);
});

test('alle registrerede former kan tegnes', () => {
  for (const shape of Object.keys(SHAPES)) {
    const def = { shape, w: 120, h: 90, shapeParams: {} };
    assert.ok(shapeOutline(def).length >= 3, `${shape} mangler kontur`);
    assert.ok(shapeParts(def).length >= 1, `${shape} mangler kollisionsdele`);
  }
});

test('rumformer: rektangel, L-form i fire hjørner og egne punkter', () => {
  assert.equal(roomAreaM2({ type: 'rect', width: 400, length: 500 }), 20);
  for (const corner of ['NE', 'NW', 'SE', 'SW']) {
    const shape = { type: 'lshape', width: 570, length: 640, notchWidth: 300, notchDepth: 230, corner };
    assert.equal(roomOutline(shape).length, 6);
    assert.ok(Math.abs(roomAreaM2(shape) - 29.58) < 1e-9, `${corner} gav forkert areal`);
  }
  assert.equal(roomOutline({ type: 'custom', points: RECT }).length, 4);
});

test('en ugyldig rumform giver en forklarende fejl', () => {
  assert.throws(() => roomOutline({ type: 'custom', points: [[0, 0], [10, 10]] }), /mindst 3 hjørnepunkter/);
  assert.throws(() => roomOutline({ type: 'custom', points: [[0, 0], [10, 'x'], [5, 5]] }), /ikke er et tal/);
});

test('roomOutline afviser ugyldige rect/lshape-mål med dansk besked', () => {
  for (const type of ['rect', 'lshape', 'ukendt']) {
    for (const bad of [undefined, null, NaN, Infinity, '400', 0, -1]) {
      assert.throws(() => roomOutline({ type, width: bad, length: 500, notchWidth: 100, notchDepth: 100 }), /Bredde skal være et tal større end 0/);
      assert.throws(() => roomOutline({ type, width: 400, length: bad, notchWidth: 100, notchDepth: 100 }), /Længde skal være et tal større end 0/);
    }
  }
});

test('roomOutline bevarer gyldige former', () => {
  assert.deepEqual(roomOutline({ type: 'rect', width: 4, length: 5 }), [[0, 0], [4, 0], [4, 5], [0, 5]]);
  assert.deepEqual(
    roomOutline({ type: 'lshape', width: 500, length: 600, notchWidth: 900, notchDepth: 100, corner: 'NE' }),
    [[0, 0], [1, 0], [1, 100], [500, 100], [500, 600], [0, 600]],
  );
  assert.equal(roomOutline({ type: 'custom', points: [[-10, -10], [0, 5], [10, -10]] }).length, 3);
});

test('roomOutline afviser ugyldige nichemål på L-rum med dansk besked', () => {
  const base = { type: 'lshape', width: 570, length: 640, notchWidth: 300, notchDepth: 230, corner: 'NE' };
  for (const bad of [undefined, NaN, Infinity, '300', 0, -1]) {
    assert.throws(() => roomOutline({ ...base, notchWidth: bad }), /Niche bredde skal være et tal større end 0/);
    assert.throws(() => roomOutline({ ...base, notchDepth: bad }), /Niche dybde skal være et tal større end 0/);
  }
});

test('roomOutline L-rum: standardplan og alle hjørner er uændrede', () => {
  const base = { type: 'lshape', width: 570, length: 640, notchWidth: 300, notchDepth: 230 };
  assert.deepEqual(roomOutline({ ...base, corner: 'NE' }), [[0, 0], [270, 0], [270, 230], [570, 230], [570, 640], [0, 640]]);
  assert.deepEqual(roomOutline({ ...base, corner: 'NW' }), [[300, 0], [570, 0], [570, 640], [0, 640], [0, 230], [300, 230]]);
  assert.deepEqual(roomOutline({ ...base, corner: 'SE' }), [[0, 0], [570, 0], [570, 410], [270, 410], [270, 640], [0, 640]]);
  assert.deepEqual(roomOutline({ ...base, corner: 'SW' }), [[0, 0], [570, 0], [570, 640], [300, 640], [300, 410], [0, 410]]);
});

test('bredde 0 giver et streg-møbel uden NaN og uden areal', () => {
  const def = { shape: 'rect', w: 0, h: 100 };
  assert.equal(isLine(def), true);
  assert.equal(shapeArea(def), 0);
  for (const p of [...shapeOutline(def), ...shapeParts(def).flat()]) assert.ok(p.every(Number.isFinite));
  assert.equal(isLine({ shape: 'rect', w: 5, h: 100 }), false);
});
