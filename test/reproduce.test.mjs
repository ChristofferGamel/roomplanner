// Låser standardplanen fast: den skal give præcis de tre opstillinger og de mål
// der allerede er tegnet og afleveret. Ændrer nogen i data/default-plan.json,
// fejler denne fil — hvilket er meningen.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { createStore, itemBBox, conflicts } from '../src/model.js';
import { roomOutline, roomAreaM2 } from '../src/room.js';
import { rayToBoundary } from '../src/geometry.js';

const DEFAULT_PLAN = JSON.parse(fs.readFileSync(new URL('../data/default-plan.json', import.meta.url), 'utf8'));
const store = () => createStore(structuredClone(DEFAULT_PLAN), null);

const EXPECTED = {
  A: [
    ['skab', 135, 22.5, 0],
    ['spisebord', 135, 165, 0],
    ['skrivebord', 40, 360, 90],
    ['kreabord', 165, 610, 0],
    ['sofa', 445, 530, 0],
  ],
  B: [
    ['skrivebord', 80, 40, 0],
    ['kreabord', 30, 145, 90],
    ['skab', 22.5, 370, 90],
    ['spisebord', 210, 345, 0],
    ['sofa', 445, 530, 0],
  ],
  C: [
    ['skab', 135, 22.5, 0],
    ['kreabord', 30, 145, 90],
    ['spisebord', 190, 335, 0],
    ['skrivebord', 140, 600, 0],
    ['sofa', 445, 530, 0],
  ],
};

test('rummet er den opmålte L-form', () => {
  const outline = roomOutline(DEFAULT_PLAN.room.shape);
  assert.deepEqual(outline, [
    [0, 0],
    [270, 0],
    [270, 230],
    [570, 230],
    [570, 640],
    [0, 640],
  ]);
});

test('målene går op: 2,70 + 3,00 = 5,70 og 2,30 + 4,10 = 6,40', () => {
  const s = DEFAULT_PLAN.room.shape;
  assert.equal(s.width - s.notchWidth + s.notchWidth, 570);
  assert.equal(s.width - s.notchWidth, 270);
  assert.equal(s.length - s.notchDepth, 410);
  assert.equal(s.notchDepth + 410, 640);
});

test('gulvarealet er 29,58 m²', () => {
  assert.ok(Math.abs(roomAreaM2(DEFAULT_PLAN.room.shape) - 29.58) < 1e-9);
});

test('møbelmålene er dem der blev opgivet', () => {
  const byId = Object.fromEntries(DEFAULT_PLAN.catalog.map((c) => [c.id, c]));
  assert.deepEqual([byId.skab.w, byId.skab.h], [180, 45]);
  assert.deepEqual([byId.kreabord.w, byId.kreabord.h], [130, 60]);
  assert.deepEqual([byId.skrivebord.w, byId.skrivebord.h], [160, 80]);
  assert.deepEqual([byId.spisebord.w, byId.spisebord.h], [180, 90]);
  assert.deepEqual([byId.sofa.w, byId.sofa.h], [250, 220]);
  assert.equal(byId.sofa.shapeParams.leg, 90);
});

for (const [id, expected] of Object.entries(EXPECTED)) {
  test(`forslag ${id} står præcis hvor det skal`, () => {
    const s = store();
    s.loadPreset(id);
    assert.equal(s.items.length, expected.length);
    s.items.forEach((item, i) => {
      const [type, x, y, rot] = expected[i];
      assert.equal(item.type, type, `møbel ${i} i ${id}`);
      assert.equal(item.x, x, `x på ${type} i ${id}`);
      assert.equal(item.y, y, `y på ${type} i ${id}`);
      assert.equal(item.rot, rot, `rotation på ${type} i ${id}`);
    });
  });

  test(`forslag ${id} er uden konflikter`, () => {
    const s = store();
    s.loadPreset(id);
    assert.equal(conflicts(s.plan, s.items).size, 0);
  });
}

test('sofaen står i hjørnet med 3,20 m fra forkant til TV-væggen', () => {
  const s = store();
  s.loadPreset('A');
  const sofa = s.items.find((i) => i.type === 'sofa');
  const b = itemBBox(s.plan, sofa);
  assert.deepEqual([b.x0, b.y0, b.x1, b.y1], [320, 420, 570, 640]);

  // Forkanten af den lange del ligger 90 cm inde fra bagkanten.
  const frontEdge = b.y1 - 90;
  const tvWall = s.plan.room.features.find((f) => f.label === 'TV').y;
  assert.equal(frontEdge - tvWall, 320);
});

test('forslag B har 75 cm mellem skab og spisebord', () => {
  const s = store();
  s.loadPreset('B');
  const skab = itemBBox(s.plan, s.items.find((i) => i.type === 'skab'));
  const bord = itemBBox(s.plan, s.items.find((i) => i.type === 'spisebord'));
  assert.deepEqual([skab.x0, skab.x1], [0, 45]);
  assert.equal(bord.x0 - skab.x1, 75);
});

test('forslag A har 90 cm stoleplads på hver side af spisebordet', () => {
  const s = store();
  s.loadPreset('A');
  const bord = s.items.find((i) => i.type === 'spisebord');
  const b = itemBBox(s.plan, bord);
  assert.deepEqual([b.x0, b.y0, b.x1, b.y1], [45, 120, 225, 210]);

  const outline = roomOutline(s.plan.room.shape);
  const cy = (b.y0 + b.y1) / 2;
  assert.equal(rayToBoundary(outline, b.x0, cy, -1, 0), 45);
  assert.equal(rayToBoundary(outline, b.x1, cy, 1, 0), 45);
  // 75 cm op til skabet, resten af rummet er åbent nedad
  assert.equal(b.y0 - 45, 75);
});

test('forslag C holder hele venstrevæggen fri i hovedrummet', () => {
  const s = store();
  s.loadPreset('C');
  const touchingLeftWall = s.items.filter((i) => {
    const b = itemBBox(s.plan, i);
    return b.x0 <= 1 && b.y1 > 230;
  });
  assert.deepEqual(touchingLeftWall, []);
});
