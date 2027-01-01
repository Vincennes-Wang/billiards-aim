import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { DEG, LEFT, RIGHT, buildLayout, dist, isOnTable, isPotted, strike } from '../src/geometry.js';
import { planReplay, planShot, pocketInView } from '../src/motion.js';

const near = (a, b, eps = 1e-6, msg = '') =>
  assert.ok(Math.abs(a - b) <= eps, `${msg} 实际 ${a}，期望 ${b}`);
const layout = buildLayout({
  corner: RIGHT, cutSide: LEFT, cutAngle: 20 * DEG, offAxis: 0, objectToPocket: 450, cueToGhost: 700,
}, CONFIG);
const aimAt = (mm) => layout.aimAngle - Math.asin(mm / 700);

test('进球：母球在假想球处碰撞，目标球沿直线进袋并落下', () => {
  const shot = planShot(layout, layout.aimAngle, CONFIG);
  assert.ok(shot.potted);
  const start = shot.at(0);
  near(dist(start.cue, layout.cue), 0);
  near(dist(start.object, layout.object), 0);
  const hit = shot.at(shot.hitTime);
  near(dist(hit.cue, layout.ghost), 0, 1e-6, '碰撞时母球位置');
  near(dist(hit.object, layout.object), 0, 1e-6, '碰撞前目标球不动');
  const end = shot.at(shot.duration);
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
  }
});

test('没碰到：目标球不动，母球停在台面内', () => {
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

const at = (cutDeg, cutSide = RIGHT) => buildLayout({
  corner: cutSide, cutSide, cutAngle: cutDeg * DEG, offAxis: 0, objectToPocket: 600, cueToGhost: 600,
}, CONFIG);
const { backTime, strikeTime } = CONFIG.motion;

test('出杆：球杆先后拉再击出，碰到母球的那一刻母球才动', () => {
  const shot = planShot(layout, layout.aimAngle, CONFIG), start = backTime + strikeTime;
  near(shot.at(0).stick, CONFIG.stick.rest);
  near(shot.at(backTime).stick, CONFIG.stick.pull);
  near(shot.at(start).stick, 0);
  near(dist(shot.at(start).cue, layout.cue), 0, 1e-6, '击出前母球不动');
  assert.ok(dist(shot.at(start + 0.05).cue, layout.cue) > 50);
  for (let t = 0; t < start; t += 0.005) assert.ok(shot.at(t).stick >= 0, `${t}：球杆穿进了母球`);
  for (let t = start; t < shot.duration; t += 0.01) {
    const p = shot.at(t);
    if (p.stick !== null) assert.ok(-p.stick <= CONFIG.stick.follow);
  }
  assert.equal(shot.at(shot.duration).stick, null, '打完要收杆');
});

test('碰撞后母球沿切线滑开：方向与目标球垂直，往瞄准方向的另一侧，角度越大滑得越远', () => {
  for (const side of [LEFT, RIGHT]) {
    let last = -1;
    for (const cut of [0, 15, 30, 45, 60]) {
      const l = at(cut, side), shot = planShot(l, l.aimAngle, CONFIG);
      assert.ok(shot.potted);
      const end = shot.at(shot.duration).cue;
      const slide = { x: end.x - l.ghost.x, y: end.y - l.ghost.y };
      const length = Math.hypot(slide.x, slide.y);
      near(length, CONFIG.motion.cueSlide * Math.sin(cut * DEG), 1e-6, `${cut}° 滑行距离`);
      assert.ok(length > last);
      last = length;
      if (!cut) continue;
      const line = { x: l.pocket.x - l.object.x, y: l.pocket.y - l.object.y };
      near((slide.x * line.x + slide.y * line.y) / length, 0, 1e-6, `${cut}° 应与目标球垂直`);
      assert.ok(slide.x * Math.cos(l.aimAngle) + slide.y * Math.sin(l.aimAngle) > 0, '不会往回滚');
    }
  }
});

test('没进的红球逐渐减速，每一步都不比前一步快；所有球始终在台面内', () => {
  for (let mm = -56; mm <= 56; mm += 4) {
    const shot = planShot(layout, aimAt(mm), CONFIG);
    if (shot.potted) continue;
    let before = Infinity;
    for (let t = shot.hitTime; t + 0.01 <= shot.duration; t += 0.01) {
      const a = shot.at(t), b = shot.at(t + 0.01);
      const step = dist(a.object, b.object);
      assert.ok(step <= before + 1e-6, `${mm}：${t} 秒时变快了`);
      before = step;
      for (const ball of [b.cue, b.object]) {
        const nudged = { // 贴着库边时容许浮点误差
          x: ball.x + Math.sign(CONFIG.table.length / 2 - ball.x) * 1e-6, y: ball.y + Math.sign(CONFIG.table.width / 2 - ball.y) * 1e-6,
        };
        assert.ok(isOnTable(nudged, CONFIG), `${mm}：球跑出台面`);
      }
    }
  }
});

test('进没进只由 isPotted 判断，动画不改结果', () => {
  for (const cut of [0, 30, 60]) for (let mm = -20; mm <= 20; mm += 0.5) {
    const l = at(cut), aim = l.aimAngle - Math.asin(mm / 600);
    const shot = planShot(l, aim, CONFIG);
    assert.equal(shot.potted, isPotted(l, strike(l.cue, l.object, aim, CONFIG.ballDiameter), CONFIG));
    near(shot.at(shot.duration).drop, shot.potted ? 1 : 0);
  }
});

test('声音的时刻：出杆、碰球、落袋或碰库，碰得越正越响', () => {
  const kinds = (shot) => shot.events.map((e) => e.kind).filter((k) => k !== 'cushion');
  const good = planShot(layout, layout.aimAngle, CONFIG);
  assert.deepEqual(kinds(good), ['strike', 'hit', 'drop']);
  near(good.events[0].time, backTime + strikeTime);
  near(good.events[1].time, good.hitTime);
  near(good.at(good.events.find((e) => e.kind === 'drop').time + 0.01).drop, 0.01 / CONFIG.motion.dropTime, 1e-6);
  const miss = planShot(layout, aimAt(10), CONFIG);
  assert.deepEqual(kinds(miss), ['strike', 'hit']);
  assert.ok(miss.events.some((e) => e.kind === 'cushion'));
  assert.deepEqual(kinds(planShot(layout, aimAt(100), CONFIG)), ['strike'], '没碰到就没有碰球声');
  const loud = (cut) => { const l = at(cut); return planShot(l, l.aimAngle, CONFIG).events.find((e) => e.kind === 'hit').strength; };
  assert.ok(loud(0) > loud(30) && loud(30) > loud(60) && loud(60) > 0);
  for (const shot of [good, miss]) for (const [i, e] of shot.events.entries()) {
    assert.ok(e.strength >= 0 && e.strength <= 1 && e.time <= shot.duration);
    assert.ok(i === 0 || e.time >= shot.events[i - 1].time, '要按时间排好');
  }
});

test('慢放：四分之一速度，碰到时停住，最后母球已滑开', () => {
  const { speed, before, after, hold } = CONFIG.replay;
  const l = at(45), shot = planShot(l, l.aimAngle, CONFIG), replay = planReplay(shot, CONFIG);
  near(replay.seconds, before / speed + hold + after / speed);
  const contact = before / speed;
  near(dist(replay.at(contact).cue, l.ghost), 0, 1e-6, '停在碰撞点');
  near(dist(replay.at(contact + hold).cue, l.ghost), 0, 1e-6);
  near(dist(replay.at(0.4).cue, replay.at(0.5).cue), 0.1 * speed * CONFIG.motion.cueSpeed, 1e-6);
  assert.ok(dist(replay.at(replay.seconds).cue, l.ghost) > 100);
  assert.equal(replay.at(0).stick, null);
  // 母球离得很近时，从出杆后开始放。
  const close = buildLayout({ corner: RIGHT, cutSide: RIGHT, cutAngle: 0.5, offAxis: 0, objectToPocket: 300, cueToGhost: 150 }, CONFIG);
  near(dist(planReplay(planShot(close, close.aimAngle, CONFIG), CONFIG).at(0).cue, close.cue), 0, 1e-6);
});
