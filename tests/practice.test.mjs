import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import {
  DEG, LEFT, RIGHT, buildLayout, randomLayout, strike, isPotted, layoutTolerance,
  aimDeviation, hitThickness, cushionDistance, isOnTable, dist,
} from '../src/geometry.js';

const near = (a, b, eps = 1e-6, msg = '') =>
  assert.ok(Math.abs(a - b) <= eps, `${msg} 实际 ${a}，期望 ${b}`);
const D = CONFIG.ballDiameter;
const levels = Object.entries(CONFIG.levels);

// 可重复的伪随机数，失败时能重现。
const seeded = (s) => () => {
  s = (s + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
/** 把瞄准线平移 mm 毫米（正 = 偏右）后的瞄准角。 */
const aimWithDeviation = (l, mm) => l.aimAngle - Math.asin(mm / dist(l.cue, l.ghost));

test('碰撞方向：手算基准', () => {
  const cue = { x: 0, y: 0 };
  // 向 +x 打，目标球中心在右边（-y）半个球径 → 切角 30°，目标球往右走。
  const hit = strike(cue, { x: 1000, y: -D / 2 }, 0, D);
  near(hit.objectAngle, -30 * DEG);
  near(hit.contact.x, 1000 - D * Math.cos(30 * DEG));
  near(hit.contact.y, 0);
  near(strike(cue, { x: 1000, y: 0 }, 0, D).objectAngle, 0, 1e-9, '正面碰撞');
  assert.equal(strike(cue, { x: 1000, y: D + 0.01 }, 0, D), null, '擦不到');
  assert.equal(strike(cue, { x: -1000, y: 0 }, 0, D), null, '目标球在身后');
});

for (const [name, level] of levels) test(`${name}：随机球局 2000 个，都在台面内、参数在范围内、正确瞄准必进`, () => {
  const random = seeded(1);
  const seen = new Set();
  for (let i = 0; i < 2000; i++) {
    const l = randomLayout(level, CONFIG, random);
    for (const b of [l.cue, l.object, l.ghost]) assert.ok(isOnTable(b, CONFIG));
    const d = dist(l.object, l.pocket);
    assert.ok(d >= level.objectToPocket[0] - 1e-6 && d <= level.objectToPocket[1] + 1e-6);
    assert.ok(l.cutAngle >= level.cutAngleDeg[0] * DEG && l.cutAngle <= level.cutAngleDeg[1] * DEG);
    near(dist(l.ghost, l.object), D, 1e-9);
    const hit = strike(l.cue, l.object, l.aimAngle, D);
    near(dist(hit.contact, l.ghost), 0, 1e-6, '碰撞点应为假想球');
    assert.ok(isPotted(l, hit, CONFIG));
    seen.add(`${l.corner}${l.cutSide}`);
  }
  assert.equal(seen.size, 4, '两个角袋 × 左右切都应出现');
});

for (const [name, level] of levels) test(`${name}：进袋判断和容差公式一致，容差内 6% 必进，超出 6% 必不进`, () => {
  const random = seeded(2);
  for (let i = 0; i < 2000; i++) {
    const l = randomLayout(level, CONFIG, random);
    const t = layoutTolerance(l, CONFIG);
    for (const side of [-1, 1]) {
      const at = (k) => isPotted(l, strike(l.cue, l.object, aimWithDeviation(l, side * k * t), D), CONFIG);
      assert.ok(at(0.94), `应进：${JSON.stringify(l)}`);
      assert.ok(!at(1.06), `不应进：${JSON.stringify(l)}`);
    }
  }
});

test('斜着进袋时有效袋口变窄，容差变小', () => {
  const base = { corner: LEFT, cutSide: LEFT, cutAngle: 0, objectToPocket: 500, cueToGhost: 500 };
  const straight = layoutTolerance(buildLayout({ ...base, offAxis: 0 }, CONFIG), CONFIG);
  const skew = layoutTolerance(buildLayout({ ...base, offAxis: 15 * DEG }, CONFIG), CONFIG);
  near(straight, 1.591, 0.001);
  near(skew / straight, (85 * Math.cos(15 * DEG) - D) / (85 - D), 0.001);
});

test('厚薄：厚 = 实际切角变小，薄 = 实际切角变大', () => {
  for (const cutSide of [LEFT, RIGHT]) {
    const l = buildLayout({
      corner: cutSide, cutSide, cutAngle: 25 * DEG, offAxis: 0, objectToPocket: 400, cueToGhost: 600,
    }, CONFIG);
    for (const mm of [-5, 5]) {
      const aim = aimWithDeviation(l, mm);
      const deviation = aimDeviation(l.cue, l.ghost, aim);
      near(deviation, mm, 1e-9);
      const hit = strike(l.cue, l.object, aim, D);
      const actualCut = Math.abs(hit.objectAngle - aim) % (2 * Math.PI);
      const cut = Math.min(actualCut, 2 * Math.PI - actualCut);
      assert.equal(hitThickness(l, deviation), cut < 25 * DEG ? 'thick' : 'thin');
    }
  }
});

test('切角接近 0 时不分厚薄，只分左右', () => {
  const l = buildLayout({
    corner: LEFT, cutSide: LEFT, cutAngle: 0.5 * DEG, offAxis: 0, objectToPocket: 400, cueToGhost: 600,
  }, CONFIG);
  assert.equal(hitThickness(l, 3), 'right');
  assert.equal(hitThickness(l, -3), 'left');
});

test('没进的球停在库边，球心离库边半个球径', () => {
  const d = cushionDistance({ x: 500, y: 500 }, Math.PI, CONFIG);
  near(d, 500 - D / 2);
  near(cushionDistance({ x: 500, y: 500 }, Math.PI / 2, CONFIG), 1260 - D / 2 - 500);
});
