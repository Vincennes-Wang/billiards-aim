import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { DEG, dist, isOnTable, isPotted, strike } from '../src/geometry.js';
import {
  ANGLES, beginSet, clearDaily, dailyLayout, dateKey, daysThisWeek, exportBackup, freshDaily, importBackup,
  loadDaily, planSet, reach, recordBall, saveDaily, setFinished, unlockedAngles, weakSpot,
} from '../src/daily.js';

const { balls, distances, upAfter } = CONFIG.daily;
/** 可重复的随机数。 */
const seeded = (s = 7) => () => (s = (s * 16807) % 2147483647) / 2147483647;
const count = (list, a) => list.filter((x) => x === a).length;
const withLevels = (ds) => Object.fromEntries(ANGLES.map((a, i) => [a, { d: ds[i], run: 0 }]));
const memory = (start = {}) => {
  const data = new Map(Object.entries(start));
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) };
};
const play = (daily, hits) => hits.reduce((d, hit) => recordBall(d, hit, CONFIG).daily, daily);

test('过了前两关才开放；只出已过关的角度', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map((n) => unlockedAngles(n).join()),
    ['', '', '0,30', '0,15,30', '0,15,30,45', '0,15,30,45,60', '0,15,30,45,60', '0,15,30,45,60']);
});

test('出题：共 10 球，每种角度都有，弱的更多，五种角度时最多 3 球', () => {
  const random = seeded();
  for (let i = 0; i < 300; i++) for (const reached of [2, 3, 4, 7]) {
    const angles = unlockedAngles(reached);
    const plan = planSet(withLevels([4, 3, 2, 1, 0]), angles, CONFIG, random);
    assert.equal(plan.length, balls);
    assert.ok(plan.every((a) => angles.includes(a)));
    for (const a of angles) assert.ok(count(plan, a) >= 1);
    const weak = angles.at(-1), strong = angles[0]; // 这组档位里角度越大越弱
    assert.ok(count(plan, weak) > count(plan, strong));
    if (angles.length >= 4) assert.ok(Math.max(...angles.map((a) => count(plan, a))) <= 3);
    if (angles.length === 5) {
      assert.deepEqual(ANGLES.map((a) => count(plan, a)), [1, 1, 2, 3, 3]);
      assert.ok(plan.every((a, j) => a !== plan[j - 1]), `连着出同一种角度：${plan}`);
    }
  }
});

test('难度：同一角度连进 2 球远一档，没进近一档，到头不越界，别的角度不受影响', () => {
  let d = { ...freshDaily(), set: { date: '2027-01-05', plan: Array(40).fill(30), results: [] } };
  const step = (hit) => { const r = recordBall(d, hit, CONFIG); d = r.daily; return [r.change, d.levels[30].d]; };
  assert.deepEqual(step(false), [0, 0], '最近一档不再变近');
  assert.deepEqual(step(true), [0, 0]);
  assert.deepEqual(step(true), [1, 1]);
  assert.deepEqual(step(true), [0, 1], '换档后重新数');
  assert.deepEqual(step(false), [-1, 0]);
  for (let i = 0; i < 2 * distances.length + 4; i++) step(true);
  assert.equal(d.levels[30].d, distances.length - 1);
  assert.ok(d.levels[30].run < upAfter);
  for (const a of [0, 15, 45, 60]) assert.deepEqual(d.levels[a], { d: 0, run: 0 });
});

test('中途退出接着打；过了一天换新的一组，已打的球仍算进难度', () => {
  const random = seeded();
  let d = beginSet(freshDaily(), '2027-01-05', ANGLES, CONFIG, random);
  d = play(d, [true, false, true]);
  assert.equal(beginSet(d, '2027-01-05', ANGLES, CONFIG, random), d, '同一天应接着打');
  const next = beginSet(d, '2027-01-06', ANGLES, CONFIG, random);
  assert.deepEqual([next.set.date, next.set.results.length, next.days.length], ['2027-01-06', 0, 0]);
  assert.equal(next.levels, d.levels);
});

test('每天一个点：打满一组才记，同一天再打一组进球数累加、袋距取最新', () => {
  const random = seeded();
  let d = beginSet(freshDaily(), '2027-01-05', ANGLES, CONFIG, random);
  d = play(d, Array(9).fill(true));
  assert.equal(d.days.length, 0);
  d = play(d, [false]);
  assert.ok(setFinished(d.set));
  assert.deepEqual(d.days, [{ date: '2027-01-05', potted: 9, total: 10, reach: reach(d.levels, CONFIG) }]);
  d = play(beginSet(d, '2027-01-05', ANGLES, CONFIG, random), Array(10).fill(true));
  assert.deepEqual(d.days, [{ date: '2027-01-05', potted: 19, total: 20, reach: reach(d.levels, CONFIG) }]);
  d = play(beginSet(d, '2027-01-07', ANGLES, CONFIG, random), Array(10).fill(false));
  assert.deepEqual(d.days.map((x) => x.date), ['2027-01-05', '2027-01-07']);
  assert.ok(d.days[1].reach < d.days[0].reach);
});

test('平均袋距和最弱角度', () => {
  assert.equal(reach(freshDaily().levels, CONFIG), 14);
  assert.equal(reach(withLevels([6, 6, 6, 6, 6]), CONFIG), 100);
  assert.equal(weakSpot({ levels: withLevels([3, 2, 1, 0, 2]), set: null }, ANGLES), 45);
  assert.equal(weakSpot({ levels: withLevels([1, 1, 1, 1, 1]), set: null }, ANGLES), null, '都一样就没有');
  const set = { date: '2027-01-05', plan: [0, 15, 30], results: [true, false, true] };
  assert.equal(weakSpot({ levels: withLevels([0, 0, 0, 0, 0]), set }, ANGLES), 15, '同一档看这组没进的');
  assert.equal(weakSpot({ levels: withLevels([2, 0, 2, 0, 0]), set: null }, [0, 30]), null, '没学的角度不算');
});

test('日期用当地时间；一周从周一算', () => {
  assert.equal(dateKey(new Date(2027, 0, 5, 0, 1)), '2027-01-05');
  assert.equal(dateKey(new Date(2027, 0, 5, 23, 59)), '2027-01-05');
  const days = ['2027-01-03', '2027-01-04', '2027-01-06', '2027-01-10'].map((date) => ({ date }));
  assert.equal(daysThisWeek(days, '2027-01-10'), 3, '周日：从 4 号周一算起');
  assert.equal(daysThisWeek(days, '2027-01-04'), 1, '周一');
  assert.equal(daysThisWeek(days, '2027-01-03'), 1, '上周日属于上一周');
});

test('球局：角度和袋距正确，都在台面内，白球不会贴着红球', () => {
  const random = seeded();
  for (const a of ANGLES) for (const d of distances) for (let i = 0; i < 50; i++) {
    const l = dailyLayout(a, d, CONFIG, random);
    assert.ok(Math.abs(dist(l.object, l.pocket) - d) < 1e-6 && Math.abs(l.cutAngle - a * DEG) < 1e-9);
    assert.ok([l.cue, l.object].every((b) => isOnTable(b, CONFIG)));
    assert.ok(dist(l.cue, l.object) > 250);
    assert.ok(isPotted(l, strike(l.cue, l.object, l.aimAngle, CONFIG.ballDiameter), CONFIG), '瞄准就能进');
  }
});

test('存取和备份一致；坏数据当作没有，不报错', () => {
  const random = seeded(), storage = memory();
  let d = play(beginSet(freshDaily(), '2027-01-05', ANGLES, CONFIG, random), Array(10).fill(true));
  d = play(beginSet(d, '2027-01-06', ANGLES, CONFIG, random), [true, false]);
  saveDaily(d, storage);
  assert.deepEqual(loadDaily(CONFIG, storage), d);
  const text = exportBackup(5, d);
  assert.deepEqual(importBackup(`转发：\n${text} \n`, CONFIG), { stage: 5, daily: d });

  const [key, good] = [...storage.data][0];
  const broken = (change) => { const x = JSON.parse(good); change(x); return JSON.stringify(x); };
  for (const bad of ['', '{', 'null', '[]', '{"v":1}', good.slice(0, -5),
    broken((x) => { x.v = 2; }), broken((x) => { x.levels[0][0] = 99; }), broken((x) => { x.levels.pop(); }),
    broken((x) => { x.days[0][0] = '<b>'; }), broken((x) => { x.days[0][1] = 11; }), broken((x) => { x.set[1][0] = 33; }),
    broken((x) => { x.set[2] = Array(11).fill(1); })])
    assert.deepEqual(loadDaily(CONFIG, memory({ [key]: bad })), freshDaily(), bad);
  for (const bad of ['', '你好', text.replace('"stage":5', '"stage":99'), text.slice(0, -9)])
    assert.equal(importBackup(bad, CONFIG), null, bad);
  const locked = { getItem() { throw new Error(); }, setItem() { throw new Error(); }, removeItem() { throw new Error(); } };
  assert.deepEqual(loadDaily(CONFIG, locked), freshDaily());
  saveDaily(d, locked); clearDaily(locked);
  clearDaily(storage);
  assert.equal(storage.data.size, 0);
});

test('模拟 60 天：难度会稳定，进球率在七成左右；瞄得越准走得越远，进步的人曲线上升', () => {
  /** error(day)：瞄准误差的标准差（度）。 */
  const simulate = (error, seed) => {
    const random = seeded(seed);
    const normal = () => Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
    let d = freshDaily(), potted = 0;
    for (let day = 0; day < 60; day++) {
      d = beginSet(d, dateKey(new Date(2027, 0, 5 + day)), ANGLES, CONFIG, random);
      while (!setFinished(d.set)) {
        const angle = d.set.plan[d.set.results.length];
        const l = dailyLayout(angle, distances[d.levels[angle].d], CONFIG, random);
        const hit = strike(l.cue, l.object, l.aimAngle + normal() * error(day) * DEG, CONFIG.ballDiameter);
        d = recordBall(d, isPotted(l, hit, CONFIG), CONFIG).daily;
      }
      if (day >= 30) potted += d.set.results.filter(Boolean).length;
    }
    const mean = (from, to) => d.days.slice(from, to).reduce((s, x) => s + x.reach, 0) / (to - from);
    return { rate: potted / 300, early: mean(10, 20), late: mean(40, 60) };
  };
  const average = (error) => {
    const runs = Array.from({ length: 20 }, (_, i) => simulate(error, 11 + 97 * i));
    return Object.fromEntries(['rate', 'early', 'late'].map((k) => [k, runs.reduce((s, r) => s + r[k], 0) / runs.length]));
  };
  const weak = average(() => 0.35), good = average(() => 0.15), learner = average((day) => 0.4 - 0.25 * day / 59);
  const text = JSON.stringify({ weak, good, learner });
  if (process.env.SHOW) console.log(text);
  for (const p of [weak, good, learner]) assert.ok(p.rate > 0.6 && p.rate < 0.8, text);
  assert.ok(good.late > 1.5 * weak.late, text);
  assert.ok(Math.abs(weak.late - weak.early) < 5, `水平不变时曲线应平稳：${text}`);
  assert.ok(learner.late > 1.3 * learner.early, text);
});
