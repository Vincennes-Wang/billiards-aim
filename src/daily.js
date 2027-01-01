// 每天 10 球：出题、难度升降、记录和备份。不依赖网页，流程在 main.js。
import { randomLayout } from './geometry.js';
import { STAGES } from './course.js';

export const ANGLES = [0, 15, 30, 45, 60];
const MAX_DAYS = 400; // 最多保留多少天的记录

/**
 * levels：每种角度的档位 d（对应 config.daily.distances）和在这一档连进了几球 run。
 * days：每天一条 { date, potted, total, reach }，reach 是当天最后的平均袋距（厘米）。
 * set：正在打或刚打完的一组 { date, plan: 角度列表, results: 每球进没进 }。
 */
export const freshDaily = () => ({
  levels: Object.fromEntries(ANGLES.map((a) => [a, { d: 0, run: 0 }])), days: [], set: null,
});

/** 当地日期，例如 2027-01-05。 */
export const dateKey = (date = new Date()) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
const dayNumber = (key) => Date.parse(`${key}T00:00:00Z`) / 86400000;

/** 这周（从周一算）练了几天。 */
export function daysThisWeek(days, today) {
  const now = dayNumber(today);
  const monday = now - (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  return days.filter(({ date }) => dayNumber(date) >= monday && dayNumber(date) <= now).length;
}

/** 已过关的角度。过了前两关（0° 和 30°）才能开始每天 10 球。 */
export const unlockedAngles = (reached) =>
  (reached < 2 ? [] : ANGLES.filter((a) => STAGES.slice(0, reached).some((s) => s.angles.includes(a))));

function shuffle(list, random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** 从弱到强：档位低的在前，同一档里连进少的在前，再相同就随机。 */
export const weakestFirst = (levels, angles, random = Math.random) =>
  shuffle(angles, random).sort((a, b) => levels[a].d - levels[b].d || levels[a].run - levels[b].run);

/** 排一组球：每种角度都有，弱的多两球，尽量不连着出同一种角度。 */
export function planSet(levels, angles, config, random = Math.random) {
  const { balls } = config.daily;
  const base = Math.max(1, Math.floor(balls / angles.length) - 1);
  const plan = angles.flatMap((a) => Array(base).fill(a));
  for (const angle of weakestFirst(levels, angles, random))
    for (let i = 0; i < 2 && plan.length < balls; i++) plan.push(angle);
  const repeats = (list) => list.filter((a, i) => a === list[i - 1]).length;
  return Array.from({ length: 50 }, () => shuffle(plan, random))
    .reduce((best, list) => (repeats(list) < repeats(best) ? list : best));
}

/** 接着打今天没打完的一组，否则开一组新的。 */
export function beginSet(daily, today, angles, config, random = Math.random) {
  const { set } = daily;
  if (set && set.date === today && set.results.length < set.plan.length) return daily;
  return { ...daily, set: { date: today, plan: planSet(daily.levels, angles, config, random), results: [] } };
}

export const setFinished = (set) => Boolean(set) && set.results.length >= set.plan.length;

/** 平均袋距，厘米。还没学的角度按最近一档算，所以学会新角度时曲线不会往下掉。 */
export const reach = (levels, config) =>
  Math.round(ANGLES.reduce((sum, a) => sum + config.daily.distances[levels[a].d], 0) / ANGLES.length / 10);

/** 记一球。连进 upAfter 球远一档，没进近一档。change：1 变远，-1 变近，0 不变。 */
export function recordBall(daily, potted, config) {
  const { distances, upAfter } = config.daily;
  const { set } = daily;
  const angle = set.plan[set.results.length];
  const { d, run } = daily.levels[angle];
  const streak = potted ? run + 1 : 0;
  const up = streak >= upAfter;
  const next = Math.min(distances.length - 1, Math.max(0, d + (up ? 1 : potted ? 0 : -1)));
  const levels = { ...daily.levels, [angle]: { d: next, run: up ? 0 : streak } };
  const after = { ...daily, levels, set: { ...set, results: [...set.results, potted] } };
  if (setFinished(after.set)) after.days = addDay(daily.days, after.set, reach(levels, config));
  return { daily: after, angle, change: next - d };
}

/** 每天一条：当天再打一组时，进球数累加，平均袋距换成最新的。 */
function addDay(days, { date, results }, value) {
  const before = days.find((d) => d.date === date) ?? { potted: 0, total: 0 };
  const day = {
    date, reach: value,
    potted: before.potted + results.filter(Boolean).length, total: before.total + results.length,
  };
  return [...days.filter((d) => d.date !== date), day]
    .sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-MAX_DAYS);
}

/** 最该练的角度：档位最低的里面，这一组没进最多的。都一样就返回 null。 */
export function weakSpot({ levels, set }, angles) {
  const missed = (a) => (set ? set.plan.filter((p, i) => p === a && set.results[i] === false).length : 0);
  const [worst, ...rest] = [...angles].sort((a, b) => levels[a].d - levels[b].d || missed(b) - missed(a) || b - a);
  return rest.some((a) => levels[a].d > levels[worst].d) || missed(worst) ? worst : null;
}

/** 固定角度和袋距的球局，位置随机。 */
export const dailyLayout = (angle, distance, config, random = Math.random) => randomLayout({
  cutAngleDeg: [angle, angle], objectToPocket: [distance, distance],
  cueToGhost: config.daily.cueToGhost, offAxisDeg: config.daily.offAxisDeg,
}, config, random);

// ---- 存储和备份。只存成绩，不存名字，不上传。 ----

const KEY = 'billiards-aim.daily';
const isCount = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && !Number.isNaN(dayNumber(s));

const pack = ({ levels, days, set }) => ({
  v: 1,
  levels: ANGLES.map((a) => [levels[a].d, levels[a].run]),
  days: days.map((d) => [d.date, d.potted, d.total, d.reach]),
  set: set && [set.date, set.plan, set.results.map(Number)],
});

/** 读回数据。格式不对返回 null，不会带着坏数据往下走。 */
function unpack(data, config) {
  try {
    const { v, levels, days, set } = data;
    const top = config.daily.distances.length - 1;
    const ok = v === 1 && levels.length === ANGLES.length
      && levels.every(([d, run]) => isCount(d, top) && isCount(run, config.daily.upAfter - 1))
      && days.every(([date, potted, total, value]) => isDate(date) && isCount(total, 1e6) && isCount(potted, total) && isCount(value, 1000))
      && (set === null || (isDate(set[0]) && set[1].length > 0 && set[1].every((a) => ANGLES.includes(a))
        && set[2].length <= set[1].length && set[2].every((r) => r === 0 || r === 1)));
    if (!ok) return null;
    return {
      levels: Object.fromEntries(ANGLES.map((a, i) => [a, { d: levels[i][0], run: levels[i][1] }])),
      days: days.map(([date, potted, total, value]) => ({ date, potted, total, reach: value })),
      set: set && { date: set[0], plan: set[1], results: set[2].map(Boolean) },
    };
  } catch { return null; }
}

export function loadDaily(config, storage) {
  try { return unpack(JSON.parse((storage ?? localStorage).getItem(KEY)), config) ?? freshDaily(); }
  catch { return freshDaily(); }
}

export function saveDaily(daily, storage) {
  try { (storage ?? localStorage).setItem(KEY, JSON.stringify(pack(daily))); } catch { /* 存不了也能继续玩 */ }
}

export function clearDaily(storage) {
  try { (storage ?? localStorage).removeItem(KEY); } catch { /* 没有存储就没有可清的 */ }
}

/** 备份文字：关卡进度和每天 10 球的成绩。 */
export const exportBackup = (stage, daily) => `台球瞄准备份 ${JSON.stringify({ stage, daily: pack(daily) })}`;

/** 前后多了别的字也能认出来。认不出返回 null。 */
export function importBackup(text, config) {
  try {
    const { stage, daily } = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    const restored = unpack(daily, config);
    return restored && isCount(stage, STAGES.length) ? { stage, daily: restored } : null;
  } catch { return null; }
}
