import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { DEG, LEFT, RIGHT, buildLayout, dist, strike } from '../src/geometry.js';
import { planShot, pocketInView } from '../src/motion.js';

const near = (a, b, eps = 1e-6, msg = '') =>
  assert.ok(Math.abs(a - b) <= eps, `${msg} 实际 ${a}，期望 ${b}`);
const layout = buildLayout({
  corner: RIGHT, cutSide: LEFT, cutAngle: 20 * DEG, offAxis: 0, objectToPocket: 450, cueToGhost: 700,
}, CONFIG);
const aimAt = (mm) => layout.aimAngle - Math.asin(mm / 700);

test('进球：母球停在假想球，目标球沿直线进袋并落下', () => {
  const shot = planShot(layout, layout.aimAngle, CONFIG);
  assert.ok(shot.potted);
  const start = shot.at(0);
  near(dist(start.cue, layout.cue), 0);
  near(dist(start.object, layout.object), 0);
  const hit = shot.at(shot.hitTime);
  near(dist(hit.cue, layout.ghost), 0, 1e-6, '碰撞时母球位置');
  near(dist(hit.object, layout.object), 0, 1e-6, '碰撞前目标球不动');
  const end = shot.at(shot.duration);
  near(dist(end.cue, layout.ghost), 0, 1e-6, '碰撞后母球停下');
  near(end.drop, 1);
  assert.ok(dist(end.object, layout.object) > 450, '要越过袋口');
  // 全程在目标球→袋口的直线上
  for (let t = shot.hitTime; t <= shot.duration; t += 0.05) {
    const o = shot.at(t).object;
    const a = { x: layout.pocket.x - layout.object.x, y: layout.pocket.y - layout.object.y };
    const b = { x: o.x - layout.object.x, y: o.y - layout.object.y };
    near(a.x * b.y - a.y * b.x, 0, 1e-3);
    assert.ok(a.x * b.x + a.y * b.y >= -1e-6);
  }
});

test('没进：目标球停在库边，不落袋', () => {
  for (const mm of [-10, 10]) {
    const shot = planShot(layout, aimAt(mm), CONFIG);
    assert.ok(!shot.potted && shot.hit);
    const end = shot.at(shot.duration);
    assert.equal(end.drop, 0);
    near(dist(end.object, shot.end), 0);
    const { contact } = strike(layout.cue, layout.object, aimAt(mm), CONFIG.ballDiameter);
    near(dist(end.cue, contact), 0);
  }
});

test('没碰到：目标球不动，母球停在库边', () => {
  const shot = planShot(layout, aimAt(100), CONFIG);
  assert.equal(shot.hit, null);
  const end = shot.at(shot.duration);
  near(dist(end.object, layout.object), 0);
  const inside = { x: end.cue.x, y: end.cue.y };
  const r = CONFIG.ballDiameter / 2;
  assert.ok(inside.x >= r - 1e-6 && inside.y >= r - 1e-6
    && inside.x <= CONFIG.table.length - r + 1e-6 && inside.y <= CONFIG.table.width - r + 1e-6);
});

test('动画不拖沓：任何打法都在 3.5 秒内结束，时间越界也安全', () => {
  for (let mm = -56; mm <= 90; mm += 1) {
    const shot = planShot(layout, aimAt(mm), CONFIG);
    assert.ok(shot.duration > 0 && shot.duration <= 3.5, `${mm}：${shot.duration}`);
    const last = shot.at(shot.duration), later = shot.at(shot.duration + 9);
    near(dist(last.cue, later.cue), 0);
    near(dist(last.object, later.object), 0);
    near(last.drop, later.drop);
  }
});

test('袋口是否在画面内：大切角俯身看不到，站立看得到', () => {
  for (const cutSide of [LEFT, RIGHT]) {
    const wide = buildLayout({
      corner: cutSide, cutSide, cutAngle: 55 * DEG, offAxis: 0, objectToPocket: 900, cueToGhost: 400,
    }, CONFIG);
    assert.equal(pocketInView(wide, wide.aimAngle, CONFIG.views.low), false);
    assert.equal(pocketInView(wide, wide.aimAngle, CONFIG.views.stand), true);
  }
  assert.equal(pocketInView(layout, layout.aimAngle, CONFIG.views.low), true);
});
