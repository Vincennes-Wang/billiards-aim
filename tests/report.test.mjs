import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { DEG, LEFT, RIGHT, buildLayout, coverage, coverageLabel } from '../src/geometry.js';
import { practiceReport } from '../src/session.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `实际 ${a}，期望 ${b}`);

test('厚度公式：0° 全厚，30° 一半，90° 擦边', () => {
  near(coverage(0), 1);
  near(coverage(30 * DEG), 0.5);
  near(coverage(90 * DEG), 0);
  near(coverage(14.4775 * DEG), 0.75, 1e-5);
  near(coverage(48.5904 * DEG), 0.25, 1e-5);
});

test('厚度等于从瞄准方向看，假想球盖住目标球的宽度比例', () => {
  for (const cutSide of [LEFT, RIGHT]) for (const deg of [0, 10, 25, 40, 60]) {
    const l = buildLayout({
      corner: cutSide, cutSide, cutAngle: deg * DEG, offAxis: 0, objectToPocket: 500, cueToGhost: 600,
    }, CONFIG);
    const across = Math.abs((l.object.x - l.ghost.x) * Math.sin(l.aimAngle)
      - (l.object.y - l.ghost.y) * Math.cos(l.aimAngle));
    near(coverage(l.cutAngle), 1 - across / CONFIG.ballDiameter, 1e-9);
  }
});

test('厚度用常见分数显示', () => {
  const label = (deg) => coverageLabel(deg * DEG).trim();
  assert.deepEqual([0, 14.5, 30, 48.6, 60].map(label), ['全厚', '3/4 厚', '1/2 厚', '1/4 厚', '1/8 厚']);
  assert.equal(label(18), '3/4 厚');
  assert.equal(label(22), '5/8 厚');
  assert.equal(label(89), '1/8 厚', '不应出现 0');
});

const q = (thickness, deviation, potted = false, hinted = false) => ({ thickness, deviation, potted, hinted });
const many = (n, item) => Array.from({ length: n }, () => item);

test('小结：进球数、厚薄次数、中位数只算没用提示的题', () => {
  const r = practiceReport([
    q('thick', 1, true), q('thick', -4), q('thin', 6), q('thick', 8),
    q('thick', 99, true, true), q('left', -5),
  ]);
  assert.equal(r.total, 6);
  assert.equal(r.hinted, 1);
  assert.equal(r.potted, 1);
  assert.equal(r.thick, 2, '进了的和用提示的不算');
  assert.equal(r.thin, 1);
  assert.equal(r.medianAbs, 5);
});

test('建议：多数打厚、多数打薄、没有偏向、很准、全用提示', () => {
  const advice = (list) => practiceReport(list).advice;
  const pot = q('thick', 0.5, true);
  assert.equal(advice([...many(4, pot), ...many(5, q('thick', 5)), q('thin', 5)]), 'thick');
  assert.equal(advice([...many(4, pot), ...many(5, q('thin', 5)), q('thick', 5)]), 'thin');
  assert.equal(advice([...many(4, pot), ...many(3, q('thin', 5)), ...many(3, q('thick', 5))]), 'mixed');
  assert.equal(advice([...many(8, pot), ...many(2, q('thick', 5))]), 'good');
  assert.equal(advice([...many(7, pot), ...many(3, q('thick', 5))]), 'thick');
  const r = practiceReport(many(10, q('thick', 1, true, true)));
  assert.equal(r.advice, 'hinted');
  assert.equal(r.medianAbs, null);
});

test('没用提示的题太少时，不评价水平', () => {
  assert.equal(practiceReport([...many(8, q('thick', 1, true, true)), ...many(2, q('thin', 1, true))]).advice, 'hinted');
});
