// 分角度瞄准训练：关卡内容、球局、过关规则、进度。不依赖网页，流程在 main.js。
import { DEG, LEFT, RIGHT, aimDeviation, buildLayout, initialAim } from './geometry.js';

/** 每个切角瞄哪里。文字的准确性由 tests/course.test.mjs 保证。 */
export const TARGETS = {
  0: '红球中心',
  15: '中心和边缘的正中间',
  30: '红球边缘',
  45: '边缘外约 1/5 个球',
  60: '边缘外约 3/8 个球',
};

export const STAGES = [
  {
    label: '0°', angles: [0],
    ask: '白球、红球、袋口在一条直线上，红球不用拐弯，这叫 0°。瞄哪里？',
    done: '0°：瞄红球中心。',
  },
  {
    label: '30°', angles: [30],
    ask: '红球要拐 30° 才能进袋。瞄哪里？',
    done: '30°：瞄红球边缘。红球往右拐就瞄左边缘，往左拐就瞄右边缘。先记住这一条。',
  },
  {
    label: '15°', angles: [15],
    ask: '红球只拐 15°，比 30° 小。瞄哪里？',
    done: '15°：比 30° 小，往里瞄。瞄中心和边缘的正中间。',
  },
  {
    label: '45°', angles: [45],
    ask: '红球要拐 45°，比 30° 大。瞄哪里？',
    done: '45°：比 30° 大，往外瞄。瞄边缘外约 1/5 个球。',
  },
  {
    label: '60°', angles: [60],
    ask: '红球要拐 60°。瞄哪里？',
    done: '60°：再往外。瞄边缘外约 3/8 个球。',
  },
  {
    label: '混合', angles: [0, 15, 30, 45, 60],
    ask: '五种角度混着来，每球都告诉你角度。先复习一遍。',
    done: '0° 中心，15° 正中间，30° 边缘，45° 外 1/5 个球，60° 外 3/8 个球。',
  },
  {
    label: '接触点', angles: [0, 15, 30, 45, 60], read: true, // 不告诉角度；第 2、3 步是标接触点
    ask: '真打球时没人告诉你角度。不用猜度数，看红球就行。先走到红球后面。',
  },
];

/** 瞄准线离红球中心多少毫米。 */
export const aimOffset = (angleDeg, config) => config.ballDiameter * Math.sin(angleDeg * DEG);

const pick = ([min, max], random) => min + (max - min) * random();

/** 近袋球局：红球在袋口正前方，角度和切向固定。 */
export function courseLayout(
  angleDeg, cutSide, config, random = Math.random, cueToGhost = config.course.cueToGhost,
) {
  return buildLayout({
    corner: random() < 0.5 ? LEFT : RIGHT, cutSide, cutAngle: angleDeg * DEG, offAxis: 0,
    objectToPocket: pick(config.course.objectToPocket, random),
    cueToGhost: pick(cueToGhost, random),
  }, config);
}

/** 开局瞄准方向：从红球中心随机偏开一点。直球也要自己瞄。 */
export const startAim = ({ cue, object }, config, random = Math.random) =>
  initialAim(Math.atan2(object.y - cue.y, object.x - cue.x), config.course, random);

/** 像发牌一样抽角度：每种各出一次，再重新洗牌。 */
export function drawAngle(deck, angles, random = Math.random) {
  const rest = deck.length ? [...deck] : [...angles];
  const [angle] = rest.splice(Math.floor(random() * rest.length), 1);
  return { angle, deck: rest };
}

// 步骤：0 示范，1 看假想球和瞄点，2 只看刻度，3 过关测试。
// 辅助：0 没有，1 刻度，2 刻度 + 瞄点 + 假想球。
const BASE_AID = [2, 2, 1, 0];
export const TEST_STEP = 3;

export const startStep = (stage, step) =>
  ({ stage, step, aid: BASE_AID[step], potted: 0, missed: 0, retry: false });

/**
 * 打完一球后怎么走。返回新状态和 outcome：
 * retry 重打同一球 / ball 下一球 / step 下一步 / passed 过关 / failed 回到看刻度那一步。
 */
export function afterShot(run, potted, config) {
  const { practicePots, testBalls, testNeeded } = config.course;
  const test = run.step === TEST_STEP;
  const next = { ...run };
  // 测试只算每球第一次；练习只算没有额外辅助的进球。
  if (test ? !run.retry : run.aid === BASE_AID[run.step]) next[potted ? 'potted' : 'missed'] += 1;
  if (!potted)
    return { run: { ...next, aid: Math.min(run.aid + 1, 2), retry: true }, outcome: 'retry' };

  Object.assign(next, { aid: BASE_AID[run.step], retry: false });
  if (test) {
    if (next.potted >= testNeeded) return { run: next, outcome: 'passed' };
    if (next.missed > testBalls - testNeeded) return { run: startStep(run.stage, 2), outcome: 'failed' };
  } else if (next.potted >= practicePots) {
    return { run: startStep(run.stage, run.step + 1), outcome: 'step' };
  }
  return { run: next, outcome: 'ball' };
}

/** 标完一次接触点后怎么走。标对 picksNeeded 次往下走；标错不扣，换一球。 */
export function afterPick(run, correct, config) {
  const potted = run.potted + (correct ? 1 : 0);
  return potted >= config.course.picksNeeded
    ? { run: startStep(run.stage, run.step + 1), outcome: 'step' }
    : { run: { ...run, potted }, outcome: 'ball' };
}

/**
 * 接触点在红球上的位置：离红球中心多少个半径，正 = 右边。
 * 从白球朝红球中心看过去的位置；正对瞄准方向看时正好是 sin(切角)。
 */
export function contactOffset({ cue, object, ghost }) {
  const facing = Math.atan2(object.y - cue.y, object.x - cue.x);
  const toGhost = Math.atan2(ghost.y - object.y, ghost.x - object.x);
  return -Math.sin(toGhost - facing);
}

/** 检查标的接触点。advice 说明往哪里改。 */
export function judgeContact(layout, mark, config) {
  const truth = contactOffset(layout);
  if (Math.abs(mark - truth) <= config.course.contactTolerance) return { correct: true, advice: '对。' };
  const side = Math.sign(truth);
  let advice = mark > truth ? '太靠右了。' : '太靠左了。'; // 直球只分左右
  if (Math.abs(truth) > 0.05) {
    advice = mark * side < -0.05 ? '标错边了：接触点在背对袋口的那一边。'
      : mark * side < truth * side ? '离中心太近，再往外。' : '离中心太远，再往里。';
  }
  return { correct: false, advice };
}

/** 接触点离中心多远的说法，和 TARGETS 对应：瞄点是它的两倍。 */
export const CONTACTS = {
  0: '正中间', 15: '离中心约 1/4 个半径', 30: '离中心约半个半径',
  45: '离中心约 2/3 个半径', 60: '快到边缘',
};

/** 没进时下一次怎么改。 */
export function missAdvice(layout, aim) {
  const { cue, object, ghost, cutSide, cutAngle } = layout;
  const deviation = aimDeviation(cue, ghost, aim); // 正 = 偏右
  if (cutAngle < DEG) return deviation > 0 ? '瞄偏右了，往左一点。' : '瞄偏左了，往右一点。';
  if (aimDeviation(cue, object, aim) * cutSide > 1) // 超过中心 1 毫米才算瞄错边
    return cutSide === RIGHT ? '瞄错边了：红球要往右走，就瞄它的左边。' : '瞄错边了：红球要往左走，就瞄它的右边。';
  return deviation * cutSide > 0 ? '瞄得离红球中心太近，再往外一点。' : '瞄得离红球中心太远，再往里一点。';
}

// 进度：只存打到第几关（从 0 数；等于关卡数表示全部过关）。不存成绩，不上传。
const KEY = 'billiards-aim.stage';

export function loadStage(storage) {
  try {
    const text = (storage ?? localStorage).getItem(KEY) ?? '0';
    return /^\d$/.test(text) && Number(text) <= STAGES.length ? Number(text) : 0;
  } catch { return 0; } // 隐私模式可能禁用存储
}

export function saveStage(stage, storage) {
  try { (storage ?? localStorage).setItem(KEY, String(stage)); } catch { /* 存不了也能继续玩 */ }
}
