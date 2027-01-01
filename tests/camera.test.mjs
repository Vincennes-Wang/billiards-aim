import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { DEG, LEFT, RIGHT, buildLayout, isOnTable } from '../src/geometry.js';
import { planReplay, planShot } from '../src/motion.js';
import { cameraPose } from '../src/camera.js';
import { FAR, NEAR, angleLayout, contactLayout, farLayout } from '../src/lesson.js';

const R = CONFIG.ballDiameter / 2;
const ASPECT = 844 / 390;
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ''} 实际 ${a}，期望 ${b}`);
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const unit = (a) => { const n = Math.sqrt(dot(a, a)); return { x: a.x / n, y: a.y / n, z: a.z / n }; };
/** 点在画面里的位置：右、上为正，画面上下边缘为 ±1。 */
const project = (pose, p) => {
  const f = unit(sub(pose.target, pose.position)), right = unit(cross(f, pose.up)), up = cross(right, f);
  const d = sub(p, pose.position), k = dot(d, f) * Math.tan(pose.fov * DEG / 2);
  return { x: dot(d, right) / k, y: dot(d, up) / k };
};
const at = (p, z = R) => ({ ...p, z });
const contactOf = (l) => at({ x: (l.object.x + l.ghost.x) / 2, y: (l.object.y + l.ghost.y) / 2 });
const look = (l, view, aim = l.aimAngle) => (p) => project(cameraPose(view, l, aim, ASPECT, CONFIG), p);
/** 画面里进袋方向偏离竖直多少度。 */
const seenAngle = (l, view) => {
  const g = look(l, view)(at(l.ghost, 2)), q = look(l, view)(at(l.pocket, 2)); // 线画在台布上
  return Math.atan2(Math.abs(q.x - g.x), q.y - g.y) / DEG;
};
/** 画面里接触点离红球中心多少个半径。 */
const seenContact = (l, view) => {
  const see = look(l, view), c = see(at(l.object)), a = l.aimAngle;
  const edge = see(at({ x: l.object.x + R * Math.sin(a), y: l.object.y - R * Math.cos(a) }));
  return Math.abs((see(contactOf(l)).x - c.x) / (edge.x - c.x));
};

test('课文：白球拉远，桌上夹角看起来变大，接触点几乎不动', () => {
  const [a, b] = [NEAR, FAR].map((d) => farLayout(d, CONFIG));
  for (const l of [a, b]) for (const p of [l.cue, l.object, l.ghost]) assert.ok(isOnTable(p, CONFIG));
  const { low } = CONFIG.views;
  assert.ok(seenAngle(b, low) > seenAngle(a, low) + 8, `${seenAngle(a, low)} → ${seenAngle(b, low)}`);
  near(seenContact(a, low), seenContact(b, low), 0.02);
});

test('课文：俯视时角度不变形，俯身时被压扁', () => {
  const l = angleLayout(CONFIG);
  near(seenAngle(l, CONFIG.topView), 30, 0.5);
  assert.ok(seenAngle(l, CONFIG.views.low) > 60);
});

test('走到红球后面：接触点在红球正中间，袋口在正后方，也看得到', () => {
  for (const corner of [LEFT, RIGHT]) for (const cutSide of [LEFT, RIGHT]) for (const angle of [0, 30, 60]) {
    const l = buildLayout({
      corner, cutSide, cutAngle: angle * DEG, offAxis: 0, objectToPocket: 150, cueToGhost: 375,
    }, CONFIG);
    const see = look(l, CONFIG.behindView);
    near(see(contactOf(l)).x, 0, 1e-9);
    near(see(at(l.pocket)).x, 0, 1e-9);
    assert.ok(see(at(l.pocket, 0)).y > see(at(l.object, 2 * R)).y * 0.5 && see(at(l.pocket)).y < 0.7, '袋口应在画面里');
  }
});

test('走位过程：两端与固定镜头一致，离红球不会太近，画面不翻转', () => {
  const l = contactLayout(CONFIG), { low, stand } = CONFIG.views;
  for (const [from, to, around] of [[low, CONFIG.behindView, true], [CONFIG.topView, stand, false], [stand, low, false]]) {
    for (const [k, end] of [[0, from], [1, to]]) {
      const p = cameraPose({ from, to, k, around }, l, l.aimAngle, ASPECT, CONFIG);
      const q = cameraPose(end, l, l.aimAngle, ASPECT, CONFIG);
      for (const key of ['x', 'y', 'z']) near(p.position[key], q.position[key], 1e-6);
    }
    for (let k = 0; k <= 1; k += 0.05) {
      const pose = cameraPose({ from, to, k, around }, l, l.aimAngle, ASPECT, CONFIG);
      assert.ok(Math.hypot(pose.position.x - l.object.x, pose.position.y - l.object.y, pose.position.z - R) > 400);
      const o = project(pose, at(l.object));
      assert.ok(Math.abs(o.x) < 1.5 && Math.abs(o.y) < 1, '红球应一直在画面里');
      assert.ok(project(pose, at(l.pocket)).y > project(pose, at(l.cue)).y || around, '袋口应在白球上方');
    }
  }
});

test('慢放镜头：黄线仍在正中，碰撞前后两个球都完整可见', () => {
  for (const side of [LEFT, RIGHT]) for (const cut of [0, 15, 30, 45, 60]) for (const mm of [-15, 0, 15]) {
    const l = buildLayout({
      corner: side, cutSide: side, cutAngle: cut * DEG, offAxis: 0, objectToPocket: 500, cueToGhost: 600,
    }, CONFIG);
    const aim = l.aimAngle - Math.asin(mm / 600), shot = planShot(l, aim, CONFIG);
    if (!shot.hit) continue; // 60° 再偏外 15 毫米就打空了，没有慢放
    const see = look(l, CONFIG.replayView, aim), replay = planReplay(shot, CONFIG);
    const moment = replay.at(CONFIG.replay.before / CONFIG.replay.speed);
    near(see(at(moment.cue)).x, 0, 1e-9, '白球在黄线上');
    for (const ball of [moment.cue, moment.object, l.ghost])
      for (const [dx, dy, dz] of [[R, 0, 0], [-R, 0, 0], [0, R, 0], [0, -R, 0], [0, 0, R], [0, 0, -R]]) {
        const p = see({ x: ball.x + dx, y: ball.y + dy, z: R + dz });
        assert.ok(Math.abs(p.x) < ASPECT && Math.abs(p.y) < 1, `${cut}° ${mm}：球在画面外 ${JSON.stringify(p)}`);
      }
  }
});
