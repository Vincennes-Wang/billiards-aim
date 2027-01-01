import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import {
  DEG, LEFT, RIGHT, buildLayout, dist, isOnTable, potLine, aimDeviation, layoutTolerance,
} from '../src/geometry.js';
import { planShot, pocketInView } from '../src/motion.js';
import { ANGLE_LESSON, LESSON, angleLayout, lessonLayout } from '../src/lesson.js';

const near = (a, b, eps = 1e-6, msg = '') =>
  assert.ok(Math.abs(a - b) <= eps, `${msg} 实际 ${a}，期望 ${b}`);
/** 点到线段所在直线的距离，以及沿线的位置。 */
const onLine = ({ from, to }, p) => {
  const ux = (to.x - from.x) / dist(from, to), uy = (to.y - from.y) / dist(from, to);
  const dx = p.x - from.x, dy = p.y - from.y;
  return { off: dx * uy - dy * ux, at: dx * ux + dy * uy };
};

test('进球线：从袋口出发，依次穿过目标球和假想球，并再延长一段', () => {
  for (const corner of [LEFT, RIGHT]) for (const offAxis of [-15, 0, 15]) {
    const l = buildLayout({
      corner, cutSide: RIGHT, cutAngle: 20 * DEG, offAxis: offAxis * DEG, objectToPocket: 400, cueToGhost: 500,
    }, CONFIG);
    const line = potLine(l, CONFIG);
    near(dist(line.from, l.pocket), 0);
    const object = onLine(line, l.object), ghost = onLine(line, l.ghost), end = onLine(line, line.to);
    near(object.off, 0); near(ghost.off, 0);
    near(object.at, 400);
    near(ghost.at, 400 + CONFIG.ballDiameter);
    assert.ok(end.at > ghost.at + CONFIG.ballDiameter / 2, '要露出假想球');
  }
});

test('入门课的示范球局：在台面内，俯身看得到袋口', () => {
  const l = lessonLayout(CONFIG);
  for (const b of [l.cue, l.object, l.ghost]) assert.ok(isOnTable(b, CONFIG));
  const atObject = Math.atan2(l.object.y - l.cue.y, l.object.x - l.cue.x);
  for (const aim of [atObject, l.aimAngle])
    for (const view of Object.values(CONFIG.views)) assert.ok(pocketInView(l, aim, view));
});

test('示范球局：瞄目标球中心打不进，瞄假想球中心能进', () => {
  const l = lessonLayout(CONFIG);
  const atObject = Math.atan2(l.object.y - l.cue.y, l.object.x - l.cue.x);
  assert.equal(planShot(l, atObject, CONFIG).potted, false);
  assert.ok(Math.abs(aimDeviation(l.cue, l.ghost, atObject)) > 5 * layoutTolerance(l, CONFIG));
  assert.equal(planShot(l, l.aimAngle, CONFIG).potted, true);
});

test('讲解：每步都有问题、按钮和答案', () => {
  assert.deepEqual(LESSON.map((s) => s.hint), [1, 2]);
  assert.deepEqual(ANGLE_LESSON.map((s) => s.clock), [1, 2, 2, 2]);
  const l = angleLayout(CONFIG); // 课文说蓝线指 1 点
  assert.equal(l.cutSide, RIGHT);
  near(l.cutAngle, 30 * DEG);
  for (const step of [...LESSON, ...ANGLE_LESSON]) assert.ok(step.ask && step.action && step.done);
});
