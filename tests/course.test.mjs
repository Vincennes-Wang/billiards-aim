import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import {
  DEG, LEFT, RIGHT, buildLayout, dist, isOnTable, isPotted, strike,
} from '../src/geometry.js';
import { pocketInView } from '../src/motion.js';
import {
  STAGES, TARGETS, afterPick, afterShot, aimOffset, CONTACTS, contactOffset, courseLayout, drawAngle, judgeContact, loadStage, missAdvice, saveStage,
  startAim, startStep,
} from '../src/course.js';

const D = CONFIG.ballDiameter, R = D / 2;
const C = CONFIG.course;
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `实际 ${a}，期望 ${b}`);
const sides = [LEFT, RIGHT];
const ANGLES = [0, 15, 30, 45, 60];
/** 瞄准线离红球中心 offset 毫米（正 = 该瞄的那一侧）时的瞄准角度。 */
const aimAt = (l, offset) =>
  Math.atan2(l.object.y - l.cue.y, l.object.x - l.cue.x)
  + l.cutSide * Math.asin(offset / dist(l.cue, l.object));
const pots = (l, aim) => isPotted(l, strike(l.cue, l.object, aim, D), CONFIG);
/** 袋距、母球距取两端，左右切和两个角袋都试。 */
function* extremes(angle) {
  for (const corner of sides) for (const cutSide of sides)
    for (const objectToPocket of C.objectToPocket) for (const cueToGhost of C.cueToGhost)
      yield buildLayout({ corner, cutSide, cutAngle: angle * DEG, offAxis: 0, objectToPocket, cueToGhost }, CONFIG);
}

test('瞄点：0° 中心，30° 正好边缘，60° 在边缘外', () => {
  near(aimOffset(0, CONFIG), 0);
  near(aimOffset(30, CONFIG), R);
  near(aimOffset(60, CONFIG), D * Math.sqrt(3) / 2);
});

test('照课文说的位置瞄，每个角度都能进；瞄准线离假想球中心为 0', () => {
  const said = { 0: 0, 15: R / 2, 30: R, 45: R + D / 5, 60: R + D * 3 / 8 };
  assert.deepEqual(Object.keys(TARGETS).map(Number), ANGLES);
  for (const a of ANGLES) for (const l of extremes(a)) {
    near(Math.sin(aimAt(l, aimOffset(a, CONFIG)) - l.aimAngle), 0);
    assert.ok(pots(l, aimAt(l, said[a])), `${a}° 照课文瞄打不进`);
  }
});

test('相邻角度的瞄点不能混用：瞄错一档打不进', () => {
  for (const a of ANGLES) for (const other of ANGLES) if (a !== other)
    for (const l of extremes(a)) assert.ok(!pots(l, aimAt(l, aimOffset(other, CONFIG))), `${a}° 用了 ${other}°`);
});

test('课程球局：在台面内，俯身时从开始到对准都看得到袋口', () => {
  for (const a of ANGLES) for (const l of extremes(a)) {
    for (const b of [l.cue, l.object, l.ghost]) assert.ok(isOnTable(b, CONFIG), `${a}° 出台面`);
    for (const k of [0, 0.49, 0.5, 0.999])
      assert.ok(pocketInView(l, startAim(l, CONFIG, () => k), CONFIG.views.low), `${a}° 看不到袋口`);
    assert.ok(pocketInView(l, l.aimAngle, CONFIG.views.low), `${a}° 对准后看不到袋口`);
  }
  for (const side of sides) {
    const l = courseLayout(45, side, CONFIG);
    assert.equal(l.cutSide, side);
    near(l.cutAngle, 45 * DEG);
  }
});

test('开局不能直接打进，否则不用瞄', () => {
  for (const a of ANGLES) for (const l of extremes(a)) for (const k of [0, 0.25, 0.49, 0.5, 0.75])
    if (a === 0) assert.ok(!pots(l, startAim(l, CONFIG, () => k)));
});

test('七关：角度顺序固定，混合和接触点包含全部角度', () => {
  assert.deepEqual(STAGES.map((s) => s.angles), [[0], [30], [15], [45], [60], ANGLES, ANGLES]);
  assert.deepEqual(STAGES.map((s) => Boolean(s.read)), [false, false, false, false, false, false, true]);
  for (const s of STAGES) assert.ok(s.label && s.ask && (s.done || s.read));
  let deck = [];
  const drawn = [];
  for (let i = 0; i < 5; i++) { const d = drawAngle(deck, ANGLES); deck = d.deck; drawn.push(d.angle); }
  assert.deepEqual(drawn.sort((a, b) => a - b), ANGLES, '每五球每个角度各一次');
});

const play = (run, shots) => shots.reduce(({ run: r }, potted) => afterShot(r, potted, CONFIG), { run });

test('第 2 步看假想球、第 3 步看刻度：各进两球往下走', () => {
  let r = play(startStep(0, 1), [true]);
  assert.equal(r.outcome, 'ball');
  r = play(r.run, [true]);
  assert.equal(r.outcome, 'step');
  assert.deepEqual([r.run.step, r.run.aid], [2, 1]);
  r = play(r.run, [true, true]);
  assert.deepEqual([r.outcome, r.run.step, r.run.aid], ['step', 3, 0]);
});

test('第 3 步没进：重打并加假想球；加了辅助的进球不算，下一球恢复', () => {
  let r = play(startStep(0, 2), [false]);
  assert.deepEqual([r.outcome, r.run.aid, r.run.retry], ['retry', 2, true]);
  r = play(r.run, [true]);
  assert.deepEqual([r.outcome, r.run.aid, r.run.retry, r.run.potted], ['ball', 1, false, 0]);
});

test('过关：5 球进 4；错一球仍可过', () => {
  const r = play(startStep(0, 3), [true, true, true, true]);
  assert.equal(r.outcome, 'passed');
  // 第 2 球没进，重打（加刻度，再没进加假想球，再进），不计数
  let q = play(startStep(0, 3), [true, false]);
  assert.deepEqual([q.outcome, q.run.aid], ['retry', 1]);
  q = play(q.run, [false]);
  assert.equal(q.run.aid, 2);
  q = play(q.run, [false]);
  assert.equal(q.run.aid, 2, '辅助最多两级');
  q = play(q.run, [true]);
  assert.deepEqual([q.outcome, q.run.aid, q.run.potted, q.run.missed], ['ball', 0, 1, 1]);
  q = play(q.run, [true, true]);
  assert.equal(q.outcome, 'ball');
  assert.equal(play(q.run, [true]).outcome, 'passed');
});

test('错两球：重打进了以后，回到看刻度那一步', () => {
  const r = play(startStep(0, 3), [false, true, false]);
  assert.equal(r.outcome, 'retry');
  const q = play(r.run, [true]);
  assert.deepEqual([q.outcome, q.run.step, q.run.aid, q.run.potted], ['failed', 2, 1, 0]);
});

test('没进的说明：太近、太远、瞄错边、直球左右', () => {
  for (const side of sides) for (const a of [15, 30, 45, 60]) {
    const l = courseLayout(a, side, CONFIG);
    const t = aimOffset(a, CONFIG);
    assert.match(missAdvice(l, aimAt(l, t - 6)), /太近.*往外/);
    assert.match(missAdvice(l, aimAt(l, t + 6)), /太远.*往里/);
    assert.match(missAdvice(l, aimAt(l, -10)),
      side === RIGHT ? /往右走.*左边/ : /往左走.*右边/);
  }
  const l = courseLayout(0, RIGHT, CONFIG);
  assert.match(missAdvice(l, l.aimAngle + 2 * DEG), /偏左.*往右/); // 角度增大 = 向左转
  assert.match(missAdvice(l, l.aimAngle - 2 * DEG), /偏右.*往左/);
});

test('进度：只存关卡号；内容坏了或不能存时从第 1 关开始', () => {
  const box = {};
  const storage = { getItem: (k) => box[k] ?? null, setItem: (k, v) => { box[k] = v; } };
  assert.equal(loadStage(storage), 0);
  saveStage(3, storage);
  assert.deepEqual(Object.values(box), ['3']);
  assert.equal(loadStage(storage), 3);
  saveStage(6, storage); // 旧版六关全过，现在应从第 7 关继续
  assert.equal(STAGES[loadStage(storage)].read, true);
  for (const bad of ['', 'abc', '-1', '8', '99', '1.5', 'null']) {
    box[Object.keys(box)[0]] = bad;
    assert.equal(loadStage(storage), 0, bad);
  }
  const broken = { getItem() { throw new Error('禁用'); }, setItem() { throw new Error('禁用'); } };
  assert.equal(loadStage(broken), 0);
  saveStage(2, broken);
});

test('标接触点：标对 3 次往下走，标错不扣', () => {
  let r = { run: startStep(6, 1) };
  for (const correct of [true, false, true]) {
    r = afterPick(r.run, correct, CONFIG);
    assert.equal(r.outcome, 'ball');
  }
  r = afterPick(r.run, true, CONFIG);
  assert.deepEqual([r.outcome, r.run.step, r.run.potted], ['step', 2, 0]);
});

test('课文说“用白球到红球的连线来量，角度会看小”，必须属实', () => {
  for (const a of ANGLES.slice(1)) for (const l of extremes(a)) {
    const centers = Math.atan2(l.object.y - l.cue.y, l.object.x - l.cue.x);
    const toPocket = Math.atan2(l.pocket.y - l.object.y, l.pocket.x - l.object.x);
    const seen = Math.acos(Math.cos(centers - toPocket)) / DEG;
    assert.ok(seen < a - 1, `${a}° 看成 ${seen.toFixed(1)}°`);
  }
});

test('接触点：标记位置与真实碰撞点一致，判断和说明正确', () => {
  for (const a of ANGLES) for (const l of extremes(a)) {
    const { contact } = strike(l.cue, l.object, l.aimAngle, D);
    // 真实接触点到“白球–红球中心”连线的距离
    const f = Math.atan2(l.object.y - l.cue.y, l.object.x - l.cue.x);
    const p = { x: (contact.x + l.object.x) / 2 - l.cue.x, y: (contact.y + l.object.y) / 2 - l.cue.y };
    const truth = contactOffset(l);
    near(truth, (p.x * Math.sin(f) - p.y * Math.cos(f)) / R);
    assert.equal(judgeContact(l, truth, CONFIG).correct, true);
    if (a === 0) {
      assert.match(judgeContact(l, 0.3, CONFIG).advice, /太靠右/);
      assert.match(judgeContact(l, -0.3, CONFIG).advice, /太靠左/);
      continue;
    }
    assert.equal(Math.sign(truth), -l.cutSide, '接触点在背对袋口的一边');
    const s = Math.sign(truth);
    assert.match(judgeContact(l, -truth, CONFIG).advice, /标错边/);
    assert.match(judgeContact(l, truth - s * 0.13, CONFIG).advice, /太近.*往外/);
    assert.match(judgeContact(l, truth + s * 0.13, CONFIG).advice, /太远.*往里/);
  }
});

test('距离加倍：正对瞄准方向时，瞄点正好是接触点的两倍远', () => {
  const said = { 0: 0, 15: 1 / 4, 30: 1 / 2, 45: 2 / 3, 60: 0.9 };
  for (const a of ANGLES) {
    near(aimOffset(a, CONFIG), 2 * R * Math.sin(a * DEG));
    assert.ok(CONTACTS[a]);
    assert.ok(Math.abs(said[a] - Math.sin(a * DEG)) < 0.05, `${a}° 的说法不准`);
  }
});
