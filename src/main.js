import { CONFIG } from './config.js';
import {
  DEG, LEFT, RIGHT, makeLayout, initialAim, aimDeviation, aimTolerance,
  randomLayout, layoutTolerance, hitThickness, coverageLabel,
} from './geometry.js';
import { planReplay, planShot, pocketInView } from './motion.js';
import {
  ANGLE_LESSON, CONTACT_LESSON, FAR, LESSON, NEAR, angleLayout, contactLayout, farLayout, lessonLayout,
} from './lesson.js';
import {
  CONTACTS, STAGES, TARGETS, TEST_STEP, afterPick, afterShot, courseLayout, drawAngle, judgeContact, loadStage,
  missAdvice, saveStage, startAim, startStep,
} from './course.js';
import {
  beginSet, clearDaily, dailyLayout, dateKey, daysThisWeek, exportBackup, freshDaily, importBackup, loadDaily, reach,
  recordBall, saveDaily, setFinished, unlockedAngles, weakSpot,
} from './daily.js';
import { drawChart, shortDate } from './chart.js';
import { createScene } from './scene.js';
import { createSound } from './sound.js';
import { attachDrag, lockPage, reliableTaps } from './input.js';
import { summarize, formatDeviation, isPass, resultText, practiceReport } from './session.js';

const $ = (id) => document.getElementById(id);
const canvas = $('stage');
const scene = createScene(canvas, CONFIG);
const sound = createSound();
const tolerance = aimTolerance(CONFIG);

// phase：menu 菜单 / teach 课程讲解 / aiming 瞄准中 / rolling 球在滚动 / result 单次结果
//        replay 慢放 / pick 标接触点 / report 练习小结 / today 每天 10 球小结 / summary 精度测试整组结果
// mode：course 分角度训练 / daily 每天 10 球 / practice 判断练习（藏起假想球）/ test 精度测试（阶段 0）
const state = {
  phase: 'menu', mode: 'test', viewKey: 'low', speed: 'coarse',
  layout: makeLayout(RIGHT, CONFIG), aim: 0, startedAt: 0, trials: [], voided: false,
  // 练习：本次第几题、进了几题。只算每题的第一次，只留在内存里。
  levelKey: 'easy', question: 0, potted: 0, retrying: false, viewBefore: 'stand',
  answers: [], // 上次小结之后每题的第一次结果，也只留在内存里
  hint: 0, // 本题用到的提示：0 没有，1 进球线，2 假想球
  // 分角度训练
  intro: null, // 关卡开头讲到第几步；null 表示不在讲解
  away: false, // 镜头不在白球后面（俯视或走位），这时不画瞄准线
  mark: 0, // 标的接触点：离红球中心多少个半径，正 = 右边
  coachThen: null, // 顶部说明里的按钮点了以后做什么
  run: startStep(0, 0), // 关卡、步骤、辅助等，规则在 course.js
  outcome: null, side: LEFT, angle: 0, deck: [],
  reached: loadStage(), // 打到第几关，存在本机
  daily: loadDaily(CONFIG), // 每天 10 球的难度和成绩，存在本机
  gap: null, // 击球动画里球杆离母球多远；null 表示没有球杆
  shot: null, // 刚打的这一杆，慢放用
  animation: 0, // 每次换球或退出时加一，让旧动画停下
};
state.aim = state.layout.aimAngle;

const isPortrait = () => window.innerHeight > window.innerWidth;

/** 黄色瞄准线。过关测试和自由练习瞄准时不画，出杆后或用了提示才画。 */
function sightShown() {
  const { mode, phase, run, hint } = state;
  if (phase === 'menu' || phase === 'today') return false; // 免得从面板后面透出来
  if (mode === 'test') return true;
  if (state.away || phase === 'pick') return false;
  if (mode === 'daily') return phase !== 'aiming' || state.retrying;
  if (mode === 'course' && state.intro !== null) return false;
  if (phase !== 'aiming') return true;
  return mode === 'course' ? run.step < TEST_STEP || run.aid > 0 : hint > 0;
}

/** 球杆只跟着玩家的瞄准方向，不提示答案。精度测试不画，免得影响测量。 */
function stickGap() {
  return state.phase === 'aiming' && state.mode !== 'test' ? CONFIG.stick.rest : state.gap;
}

function render() {
  const answered = state.mode !== 'test' && state.phase === 'result';
  scene.render(state.layout, state.aim, {
    inset: answered ? $('inset').getBoundingClientRect() : null,
    sight: sightShown(),
    gap: stickGap(),
  });
}

let queued = false;
function draw() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    render();
  });
}

function setPhase(phase) {
  state.phase = phase;
  document.body.dataset.phase = phase;
  draw(); // 放大图和瞄准线是否显示取决于 phase
}

function setSpeed(speed) {
  state.speed = speed;
  for (const s of ['coarse', 'fine']) $(s).setAttribute('aria-pressed', String(s === speed));
}

function setMode(mode) {
  state.mode = mode;
  document.body.dataset.mode = mode;
}

function setView(viewKey) {
  state.viewKey = viewKey;
  scene.setView(CONFIG.views[viewKey]);
  const other = viewKey === 'stand' ? 'low' : 'stand';
  $('view').textContent = CONFIG.views[other].shortLabel;
  draw();
}

function setHint(level) {
  state.hint = level;
  scene.showHint(level, state.layout);
  $('hint').textContent = level === 0 ? '提示' : '再提示';
  $('hint').disabled = level === 2;
  draw();
}

function clearCourseMarks() {
  scene.showRuler(null);
  scene.showClock(0);
  scene.showLines(null);
  scene.showContact(null);
  scene.showGuess(null);
  scene.showDouble(false);
}

/** 摆好球，从瞄准目标球中心开始，不提示答案在哪边附近。 */
function placeBalls(layout, hint = 0) {
  Object.assign(state, { away: false, gap: null, animation: state.animation + 1 });
  setView(state.viewKey); // 看答案时可能临时换过视角
  state.layout = layout;
  state.aim = Math.atan2(layout.object.y - layout.cue.y, layout.object.x - layout.cue.x);
  scene.setLayout(layout);
  scene.showAnswer(null);
  clearCourseMarks();
  setHint(hint);
  setSpeed('coarse');
}

// ---- 分角度训练 ----

const STEP_COUNT = TEST_STEP + 1;

function coach(text, action = null, then = null) {
  state.coachThen = then;
  const { stage, step } = state.run;
  if (state.mode === 'daily') {
    const { results, plan } = state.daily.set;
    $('coach-title').textContent = state.retrying ? '再试' : `今天 ${results.length + 1}/${plan.length}`;
  } else $('coach-title').textContent = state.intro !== null ? (stage ? '看角度' : '开始前') : `第 ${stage + 1} 关 ${step + 1}/${STEP_COUNT}`;
  $('coach-text').textContent = text;
  $('coach-action').hidden = !action;
  $('coach-action').textContent = action ?? '';
}

function startStage(stage) {
  setMode('course');
  Object.assign(state, { run: startStep(stage, 0), deck: [], viewKey: 'low' });
  if (stage < 2) startIntro(0);
  else startDemo();
}

/** 换成俯视镜头，从假想球正上方看角度。level 见 scene.showClock。 */
function lookDown(level) {
  state.away = true;
  state.aim = state.layout.aimAngle;
  scene.setView(CONFIG.topView);
  scene.showGhost(true);
  scene.showClock(level, state.layout);
  draw();
}

/** 关卡开头的讲解。第 1 关讲进球线和假想球，第 2 关讲怎么看角度。先提问，点按钮后揭晓。 */
function startIntro(index) {
  const angles = state.run.stage === 1;
  const steps = angles ? ANGLE_LESSON : LESSON;
  const step = steps[index];
  state.intro = index;
  if (angles) {
    placeBalls(angleLayout(CONFIG));
    lookDown(steps[index - 1]?.clock ?? 0);
  } else {
    placeBalls(lessonLayout(CONFIG), step.hint - 1); // 第 2 步保留第 1 步画出的进球线
    scene.setView(CONFIG.teachView);
  }
  const next = () => (index < steps.length - 1 ? startIntro(index + 1) : startDemo());
  coach(step.ask, step.action, () => {
    if (step.lower) {
      lowerCamera(() => coach(step.done, '下一步', next));
      return;
    }
    if (angles) lookDown(step.clock);
    else setHint(step.hint);
    coach(step.done, '下一步', next);
  });
  setPhase('teach');
}

const ease = (k) => k * k * (3 - 2 * k);

/** 镜头从 from 平滑移到 to。around：绕着红球走。 */
function moveCamera(from, to, seconds, then, around = false) {
  state.away = true;
  animate(seconds, (t) => scene.setView({ from, to, around, k: ease(t / seconds) }), then);
}

/** 从俯视降到站立，再降到俯身。钟面留在桌上。 */
function lowerCamera(then) {
  const { stand, low } = CONFIG.views;
  coach('看钟面怎么变。');
  moveCamera(CONFIG.topView, stand, 1.8, () => moveCamera(stand, low, 1.5, then));
}

/** 走到红球后面看接触点，再走回来。then 在回来以后执行。keepDot：走回来后粉点是否留在球上。 */
function walkBehind({ showDot, keepDot, text }, then) {
  const from = CONFIG.views[state.viewKey];
  setPhase('teach');
  coach('走到红球后面，正对袋口。');
  moveCamera(from, CONFIG.behindView, 1.5, () => {
    if (showDot) scene.showContact(state.layout);
    draw();
    coach(text, '走回去', () => {
      if (!keepDot) scene.showContact(null);
      coach('走回白球后面。');
      moveCamera(CONFIG.behindView, from, 1.5, () => {
        state.away = false;
        scene.setView(from);
        draw();
        then();
      }, true);
    });
  }, true);
}

/** 摆一个新球：左右轮流，角度按关卡抽。 */
function placeCourseBall() {
  state.side = -state.side;
  const { angles } = STAGES[state.run.stage];
  Object.assign(state, drawAngle(state.deck, angles));
  const layout = courseLayout(state.angle, state.side, CONFIG);
  placeBalls(layout);
  state.aim = startAim(layout, CONFIG);
}

function startDemo() {
  state.intro = null;
  const { read, ask } = STAGES[state.run.stage];
  const start = () => {
    state.run = startStep(state.run.stage, 1);
    courseBall();
  };
  if (read) contactDemo(ask, start);
  else {
    placeCourseBall();
    coach(ask, '看示范', () => playDemo(STAGES[state.run.stage].done, '我来试试', start));
  }
  setPhase('teach');
}

/** 示范：瞄准线慢慢转到瞄点，然后打进。action 和 then 是打完后的按钮。 */
function playDemo(text, action, then) {
  const { layout, aim: from } = state;
  coach(text);
  if (!STAGES[state.run.stage].read) scene.showRuler(layout, state.angle);
  const turn = Math.atan2(Math.sin(layout.aimAngle - from), Math.cos(layout.aimAngle - from));
  state.gap = CONFIG.stick.rest;
  animate(1.6, (t) => {
    const k = Math.min(t / 1.2, 1); // 转到位后停 0.4 秒再出杆
    state.aim = from + turn * ease(k);
  }, () => {
    playShot(planShot(layout, state.aim, CONFIG), () => {
      scene.setLayout(layout);
      coach(text, action, then);
      draw();
    });
  });
}

/** 第 7 关示范：走过去看接触点 → 走回来 → 距离加倍 → 打进 → 远近对比。 */
function contactDemo(ask, start) {
  const text = CONTACT_LESSON;
  placeBalls(contactLayout(CONFIG));
  coach(ask, '走过去', () => walkBehind({ showDot: true, keepDot: true, text: text.behind }, () => {
    coach(text.back, '看瞄点', () => {
      scene.showDouble(true);
      playDemo(text.double, '下一步', () => {
        showDistance(NEAR);
        coach(text.far, '拉远白球', () => {
          coach('看桌上的夹角，再看粉点。');
          animate(3, (t) => showDistance(NEAR + (FAR - NEAR) * ease(t / 3)), () => {
            coach(text.farDone, '我来试试', start);
          });
        });
      });
    });
  }));
}

/** 远近对比：同样的角度，白球离假想球 distance 毫米，镜头跟着白球走。 */
function showDistance(distance) {
  const layout = farLayout(distance, CONFIG);
  Object.assign(state, { layout, aim: layout.aimAngle, away: true });
  scene.setLayout(layout);
  scene.showDouble(false);
  scene.showLines(layout);
  scene.showContact(layout);
  draw();
}

/** 第 7 关第 2、3 步：在红球上标出接触点。第 2 步可以先走过去看，第 3 步全靠想象。 */
function askContact() {
  placeCourseBall();
  const { layout, run } = state;
  state.aim = Math.atan2(layout.object.y - layout.cue.y, layout.object.x - layout.cue.x);
  state.mark = 0;
  const ready = (text, action, then) => {
    scene.showGuess(layout, state.mark);
    coach(`${text}已标对 ${run.potted}/${CONFIG.course.picksNeeded}。`, action, then);
    setPhase('pick');
  };
  if (run.step === 2) ready('这次不走过去。想象从袋口穿过红球的线，左右拖动橙点，标出接触点。');
  else {
    const walk = () => {
      scene.showGuess(null);
      walkBehind({ showDot: true, text: '粉点就是接触点。记住它在球上的位置，走回去就看不到了。' }, again);
    };
    const again = () => ready('左右拖动橙点，标出接触点。', '再看一次', walk);
    ready('接触点在哪？先走过去看，再回来标。', '走过去看', walk);
  }
}

function moveMark(pixels) {
  state.mark = Math.max(-0.98, Math.min(0.98, state.mark + pixels * CONFIG.course.markPerPx));
  scene.showGuess(state.layout, state.mark);
  draw();
}

function answerContact() {
  if (state.phase !== 'pick') return;
  const { layout, angle } = state;
  const { correct, advice } = judgeContact(layout, state.mark, CONFIG);
  const { run, outcome } = afterPick(state.run, correct, CONFIG);
  scene.showContact(layout);
  coach(`${advice}粉点是正确位置，${CONTACTS[angle]}：这球是 ${angle}°。`,
    outcome === 'step' ? '下一步' : '下一球', courseBall);
  state.run = run; // 标题先按这一步写好，再进入下一步
  state.away = true;
  setPhase('teach');
}

/** 打一球：新球，或没进后重打同一球。 */
function courseBall() {
  const { run } = state;
  if (STAGES[run.stage].read && run.step < TEST_STEP) {
    askContact();
    return;
  }
  if (run.retry) {
    placeBalls(state.layout);
    state.aim = startAim(state.layout, CONFIG);
  } else placeCourseBall();

  const { read } = STAGES[run.stage];
  if (run.aid > 0) {
    if (read) {
      scene.showContact(state.layout);
      scene.showDouble(run.aid === 2);
    } else scene.showRuler(state.layout, run.aid === 2 ? state.angle : null);
  }
  setHint(run.aid === 2 ? 2 : 0);
  coachCourse();
  setPhase('aiming');
}

/** 瞄准时的说明。第 7 关过关测试可以先走到红球后面看，和真打球一样。 */
function coachCourse() {
  const { run } = state;
  if (!STAGES[run.stage].read || run.aid > 0) {
    coach(courseText());
    return;
  }
  coach(courseText(), '走过去看', () => walkBehind({
    text: '正对袋口，红球离你最近的一点就是接触点。记住它。',
  }, () => {
    coachCourse();
    setPhase('aiming');
  }));
}

function courseText() {
  const { run, angle } = state;
  const { read } = STAGES[run.stage];
  if (read && run.aid === 2) return '黄线对准第二段的末端：离中心两倍远。';
  if (read && run.aid === 1) return '再打这一球。粉点是接触点，瞄点离中心两倍远。';
  if (run.aid === 2) return `${angle}°：黄线对准粉色刻度，也就是${TARGETS[angle]}。`;
  if (run.aid === 1) return `${angle}°：${run.retry ? '再打这一球，这次有刻度' : '粉色标记没有了，自己在刻度上找'}。`;
  const { testBalls, testNeeded } = CONFIG.course;
  const what = read ? '自己找接触点，瞄两倍远' : `${angle}°，没有黄线，用白球中心瞄`;
  return `${what}。${testBalls} 球进 ${testNeeded} 过关：第 ${run.potted + run.missed + 1} 球，已进 ${run.potted}。`;
}

/** 记下这一球的结果，返回结果条上的说明和按钮文字。 */
function finishCourseBall(potted) {
  const { layout, aim, angle } = state;
  const { stage } = state.run;
  const { run, outcome } = afterShot(state.run, potted, CONFIG);
  Object.assign(state, { run, outcome });
  if (outcome === 'passed' && stage === state.reached) {
    state.reached = stage + 1;
    saveStage(state.reached);
  }
  const { read } = STAGES[stage];
  const rule = read ? `这球 ${angle}°：接触点${CONTACTS[angle]}，瞄${TARGETS[angle]}。` : `${angle}°：瞄${TARGETS[angle]}。`;
  const last = stage === STAGES.length - 1;
  return {
    retry: [missAdvice(layout, aim), '再打这一球'],
    ball: [rule, '下一球'],
    step: [`${rule}下一步少一点帮助。`, '下一步'],
    failed: [read ? '这组没过关。先再练练找接触点。' : '这组没过关。先看着刻度再练两球。', '再练练'],
    passed: [last ? '过关了。任何角度都一样：找接触点，瞄两倍远。' : `第 ${stage + 1} 关过了。${rule}`,
      last ? '自由练习' : '下一关'],
  }[outcome];
}

function courseNext() {
  if (state.outcome !== 'passed') courseBall();
  else if (state.run.stage < STAGES.length - 1) startStage(state.run.stage + 1);
  else startPractice('easy');
}

function showMenu() {
  state.animation += 1;
  state.gap = null;
  const { reached } = state;
  const next = Math.min(reached, STAGES.length - 1);
  $('continue').textContent = reached === 0 ? '从第 1 关开始'
    : reached < STAGES.length ? `继续：第 ${next + 1} 关 ${STAGES[next].label}` : '七关已过，再练接触点';
  $('continue').onclick = () => startStage(next);
  showDailyEntry();
  $('data-note').textContent = '';
  resetRestore();
  resetClear();
  for (const button of $('stages').children)
    button.classList.toggle('passed', Number(button.dataset.stage) < reached);
  setPhase('menu');
}

// ---- 每天 10 球 ----

/** 菜单上的入口。今天没打完时它是主按钮。 */
function showDailyEntry() {
  const { daily, reached } = state;
  const { set, days } = daily, today = dateKey();
  const open = unlockedAngles(reached).length > 0;
  const done = days.find((d) => d.date === today);
  const playing = set?.date === today && !setFinished(set) && set.results.length > 0;
  $('daily').hidden = !open;
  $('daily').textContent = playing ? `接着打：第 ${set.results.length + 1}/${set.plan.length} 球`
    : done ? '再来 10 球' : '今天的 10 球';
  const week = days.length ? `这周练了 ${daysThisWeek(days, today)} 天 · 平均能打 ${reach(daily.levels, CONFIG)} 厘米` : '';
  $('daily-note').textContent = !open ? '过了第 2 关，就能打每天 10 球。'
    : done && !playing ? `今天打完了，进了 ${done.potted}/${done.total}。${week}` : week || '难度跟着你走：进了变远，没进变近。';
  const main = open && (!done || playing);
  $('daily').classList.toggle('primary', main);
  $('continue').classList.toggle('primary', !main);
  $('intro').hidden = open;
  $('history').disabled = $('clear').disabled = !days.length && !set;
}

function startDaily() {
  state.daily = beginSet(state.daily, dateKey(), unlockedAngles(state.reached), CONFIG);
  saveDaily(state.daily);
  setMode('daily');
  Object.assign(state, { viewKey: 'stand', intro: null, retrying: false });
  dailyBall();
}

function dailyBall() {
  const { set, levels } = state.daily;
  if (setFinished(set)) {
    showToday();
    return;
  }
  if (state.retrying) state.viewKey = state.viewBefore;
  state.retrying = false;
  state.angle = set.plan[set.results.length];
  const layout = dailyLayout(state.angle, CONFIG.daily.distances[levels[state.angle].d], CONFIG);
  placeBalls(layout);
  state.aim = startAim(layout, CONFIG);
  coachDaily();
  setPhase('aiming');
}

function coachDaily() {
  coach('找接触点，瞄两倍远。', '走过去看', () => walkBehind({
    text: '正对袋口，红球离你最近的一点就是接触点。记住它。',
  }, () => {
    coachDaily();
    setPhase('aiming');
  }));
}

/** 重打同一球，画出接触点和两倍距离。不计数，也不影响难度。 */
function retryDaily() {
  const { layout } = state;
  if (!state.retrying) state.viewBefore = state.viewKey;
  Object.assign(state, { retrying: true, viewKey: 'low' }); // 俯身才看得清刻度，下一球再换回来
  placeBalls(layout);
  state.aim = startAim(layout, CONFIG);
  scene.showContact(layout);
  scene.showDouble(true);
  coach('黄线对准第二段的末端。这次不计数。');
  setPhase('aiming');
}

/** 出杆时就记下结果，中途退出也算数。 */
function saveDailyBall(potted) {
  const { daily, change } = recordBall(state.daily, potted, CONFIG);
  Object.assign(state, { daily, change });
  saveDaily(daily);
}

/** 结果条上的说明和按钮文字。 */
function dailyResult(potted) {
  const { layout, aim, angle, retrying, change, daily } = state;
  const cm = CONFIG.daily.distances[daily.levels[angle].d] / 10;
  const level = retrying || !change ? '' : change > 0 ? `下次远一点：${cm} 厘米。` : `下次近一点：${cm} 厘米。`;
  return [`${angle}°：${potted ? `瞄${TARGETS[angle]}。` : missAdvice(layout, aim)}${level}`, setFinished(daily.set) ? '看小结' : '下一球'];
}

/** 小结和进步曲线。从菜单进来时，今天没打完就不显示进球数。 */
function showToday() {
  const { daily, reached } = state;
  const { set, days } = daily, angles = unlockedAngles(reached);
  const done = setFinished(set) && set.date === days.at(-1)?.date;
  $('today-title').textContent = done ? `这 ${set.plan.length} 球，进了 ${set.results.filter(Boolean).length} 球` : '进步曲线';
  $('today-balls').replaceChildren(...(done ? set.results : []).map((potted) => {
    const ball = document.createElement('span');
    ball.textContent = potted ? '✓' : '✗';
    ball.className = potted ? '' : 'missed';
    return ball;
  }));
  const weak = weakSpot(daily, angles);
  $('today-advice').textContent = weak === null ? '几种角度差不多，继续。'
    : `多练 ${weak}°：瞄${TARGETS[weak]}。现在打到离袋口 ${CONFIG.daily.distances[daily.levels[weak].d] / 10} 厘米，下一组会多出。`;
  const describe = (d) => `${shortDate(d.date)}：平均 ${d.reach} 厘米，进 ${d.potted}/${d.total}`;
  $('chart').toggleAttribute('hidden', days.length < 2);
  $('chart-note').textContent = days.length < 2
    ? `平均能打到离袋口 ${reach(daily.levels, CONFIG)} 厘米。再练一天，这里就有进步曲线。`
    : '五种角度平均能打到离袋口多远（厘米）。点曲线看某一天。';
  if (days.length > 1) drawChart($('chart'), days, (d) => { $('chart-note').textContent = describe(d); });
  $('today-again').hidden = !angles.length;
  $('today-again').textContent = set && !setFinished(set) && set.date === dateKey() ? '接着打' : '再来 10 球';
  setPhase('today');
}

// ---- 备份和清除 ----

let pending = null; // 已读到、等用户再点一次确认的备份
function resetRestore() {
  pending = null;
  $('restore').textContent = '粘贴恢复';
}
function resetClear() {
  delete $('clear').dataset.sure;
  $('clear').textContent = '清除成绩';
}

async function copyBackup() {
  const ok = await copyText(exportBackup(state.reached, state.daily), $('backup-text'));
  $('data-note').textContent = ok ? '已复制。发给自己存好，或在新图标里点“粘贴恢复”。' : '复制失败，请长按下方文字复制。';
  if (ok) $('backup-text').value = '';
}

async function restoreBackup() {
  if (!pending) {
    let text = $('backup-text').value.trim();
    if (!text) {
      try { text = await navigator.clipboard.readText(); } catch { /* 不允许读剪贴板时，请用户手动粘贴 */ }
    }
    pending = importBackup(text, CONFIG);
    if (!pending) {
      $('data-note').textContent = text ? '没认出来。请复制完整的备份文字。' : '读不到剪贴板。请长按下方框粘贴，再点一次。';
      return;
    }
    if (state.reached || state.daily.days.length || state.daily.set) {
      $('restore').textContent = '确定恢复？';
      $('data-note').textContent = `备份里过了 ${pending.stage} 关，有 ${pending.daily.days.length} 天成绩。恢复会覆盖现在的进度。`;
      return;
    }
  }
  const { stage, daily } = pending;
  Object.assign(state, { reached: stage, daily });
  saveStage(stage);
  saveDaily(daily);
  $('backup-text').value = '';
  showMenu();
  $('data-note').textContent = '已恢复。';
}

function clearScores() {
  if (!$('clear').dataset.sure) {
    $('clear').dataset.sure = '1';
    $('clear').textContent = '确定清除？';
    $('data-note').textContent = '会删掉每天 10 球的全部成绩，不能撤销。关卡进度会保留。';
    return;
  }
  state.daily = freshDaily();
  clearDaily();
  showMenu();
  $('data-note').textContent = '已清除。';
}

// ---- 判断练习 ----

function startQuestion(layout, retrying = false) {
  state.retrying = retrying;
  if (!retrying) state.question += 1;
  placeBalls(layout);
  showScore();
  setPhase('aiming');
}

function showScore() {
  $('progress').textContent = `${CONFIG.levels[state.levelKey].label} · 第 ${state.question} 题 · `
    + (state.retrying ? '再试，不计数' : state.hint ? '用了提示，不计数' : `已进 ${state.potted}`);
}

const nextQuestion = () => startQuestion(randomLayout(CONFIG.levels[state.levelKey], CONFIG));

function startPractice(levelKey) {
  setMode('practice');
  Object.assign(state, { levelKey, question: 0, potted: 0, answers: [], viewKey: 'stand' });
  nextQuestion();
}

const ADVICE = {
  thick: '没进的球多数打厚：瞄准点再离红球中心远一点。',
  thin: '没进的球多数打薄：瞄准点再靠近红球中心一点。',
  mixed: '厚薄都有，没有固定偏向。先想清楚进球线，再找假想球中心。',
  hinted: '多数题用了提示。下一组先自己想，再看提示核对。',
};

function showReport() {
  const r = practiceReport(state.answers);
  const levels = Object.values(CONFIG.levels);
  const harder = levels[levels.indexOf(CONFIG.levels[state.levelKey]) + 1];
  $('report-title').textContent = `这 ${r.total} 题，自己打进 ${r.potted} 球`
    + (r.hinted ? `（${r.hinted} 题用了提示，不计）` : '');
  $('report-thick').textContent = `${r.thick} 次`;
  $('report-thin').textContent = `${r.thin} 次`;
  $('report-median').textContent = r.medianAbs === null ? '—' : `${r.medianAbs.toFixed(1)} 毫米`;
  $('report-advice').textContent = ADVICE[r.advice]
    ?? (harder ? `很准，可以试试“${harder.label}”。` : '很准，最难的一档也难不住你。');
  state.answers = [];
  setPhase('report');
}

function shoot() {
  const shot = planShot(state.layout, state.aim, CONFIG);
  if (state.mode === 'daily' && !state.retrying) saveDailyBall(shot.potted);
  if (shot.potted && !state.retrying && !state.hint) state.potted += 1;
  state.shot = shot;
  scene.setView(resultView());
  setPhase('rolling');
  playShot(shot, () => {
    scene.setLayout(state.layout); // 球复位，方便对照答案
    showAnswer(shot);
  });
}

/** 俯身看不到袋口时，改用站立视角看结果。 */
function resultView() {
  const view = CONFIG.views[state.viewKey];
  return pocketInView(state.layout, state.aim, view) ? view : CONFIG.views.stand;
}

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 播放一杆：球、球杆和声音。 */
function playShot(shot, done) {
  // 不播动画时所有声音会挤在一起，只留最后一声：落袋或碰库。
  const waiting = reducedMotion() ? shot.events.slice(-1) : [...shot.events];
  animate(shot.duration + CONFIG.motion.pause, (t) => {
    const position = shot.at(t);
    scene.setBalls(position);
    state.gap = position.stick;
    while (waiting.length && waiting[0].time <= t) {
      const { kind, strength } = waiting.shift();
      sound.play(kind, strength);
    }
  }, () => {
    state.gap = null;
    done();
  });
}

/** 慢放碰撞前后，同时显示正确的假想球。只是重看，不计数。 */
function slowReplay() {
  if (state.phase !== 'result' || !state.shot?.hit) return;
  const replay = planReplay(state.shot, CONFIG);
  clearCourseMarks();
  scene.showAnswer(null); // 只留假想球，别的标记会挡住碰撞
  scene.setView(CONFIG.replayView);
  setPhase('replay');
  animate(replay.seconds, (t) => scene.setBalls(replay.at(t)), () => {
    scene.setLayout(state.layout);
    scene.setView(resultView());
    showAnswerMarks();
    setPhase('result');
  }, true);
}

/** 每帧调用 step(秒)，到时间后调用 done。换球或退出时自动停下。always：减少动态效果时也照常播放。 */
function animate(seconds, step, done, always = false) {
  const startedAt = performance.now();
  const reduced = reducedMotion() && !always;
  state.animation += 1;
  const mine = state.animation;
  const frame = () => {
    if (state.animation !== mine) return;
    const t = reduced ? seconds : (performance.now() - startedAt) / 1000;
    step(Math.min(t, seconds));
    render();
    if (t >= seconds) done();
    else requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

const THICKNESS = { thick: '打厚了', thin: '打薄了', left: '偏左', right: '偏右' };

/** 桌上的答案：正确位置、你的位置和两条路线，训练时再加刻度。 */
function showAnswerMarks() {
  const { layout, shot } = state;
  scene.showHint(0);
  scene.showGhost(true);
  scene.showAnswer({ object: layout.object, pocket: layout.pocket, contact: shot.hit?.contact, end: shot.end });
  if (state.mode === 'practice') return;
  if (state.mode === 'daily' || STAGES[state.run.stage].read) {
    scene.showContact(layout);
    scene.showDouble(true);
  } else scene.showRuler(layout, state.angle);
}

function showAnswer({ hit, potted }) {
  const { layout } = state;
  const deviation = aimDeviation(layout.cue, layout.ghost, state.aim);
  const thickness = hitThickness(layout, deviation);
  if (state.mode === 'practice' && !state.retrying)
    state.answers.push({ deviation, thickness, potted, hinted: state.hint > 0 });
  const allowed = layoutTolerance(layout, CONFIG).toFixed(1);

  showAnswerMarks();

  const size = Math.abs(deviation).toFixed(1);
  const how = size === '0.0' ? '正中' : `${THICKNESS[thickness]} ${size} 毫米`;
  $('result-deviation').textContent = potted ? '进了' : hit ? '没进' : '没碰到目标球';
  $('result-detail').textContent = `${how} · 允许 ±${allowed} · 切角 ${Math.round(layout.cutAngle / DEG)}°，应打${coverageLabel(layout.cutAngle)}`;
  $('result').dataset.pass = String(potted);
  // 目标球往右走时，放大图放左边，不挡路线。
  $('inset').dataset.side = layout.cutSide === RIGHT ? 'left' : 'right';
  $('retry').hidden = state.mode === 'course'; // 训练里重打由主按钮负责
  $('next').textContent = '下一题';
  $('slow').hidden = !hit;
  if (state.mode === 'course')
    [$('result-detail').textContent, $('next').textContent] = finishCourseBall(potted);
  if (state.mode === 'daily')
    [$('result-detail').textContent, $('next').textContent] = dailyResult(potted);
  setPhase('result');
}

// ---- 精度测试 ----

function startTrial() {
  state.voided = false;
  state.layout = makeLayout(Math.random() < 0.5 ? LEFT : RIGHT, CONFIG);
  state.aim = initialAim(state.layout.aimAngle, CONFIG);
  scene.setLayout(state.layout);
  scene.showHint(0);
  scene.showGhost(true);
  clearCourseMarks();
  scene.showAnswer(null);
  setSpeed('coarse');
  $('progress').textContent =
    `${CONFIG.views[state.viewKey].label} · 第 ${state.trials.length + 1}/${CONFIG.trialsPerSet} 次`;
  setPhase('aiming');
  draw();
  state.startedAt = performance.now();
}

function startSet(viewKey) {
  setMode('test');
  setView(viewKey);
  state.trials = [];
  startTrial();
}

function rotateAim(degreesToRight) {
  if (state.phase !== 'aiming') return;
  state.aim -= degreesToRight * DEG;
  draw();
}

function confirmAim() {
  if (state.phase !== 'aiming' || state.voided) return;
  if (state.mode !== 'test') {
    shoot();
    return;
  }
  const deviation = aimDeviation(state.layout.cue, state.layout.ghost, state.aim);
  const seconds = (performance.now() - state.startedAt) / 1000;
  state.trials.push({ deviation, seconds });
  const pass = isPass(deviation, tolerance);
  $('result-deviation').textContent = formatDeviation(deviation);
  $('result-detail').textContent =
    `${pass ? '合格' : '不合格'}（容差 ±${tolerance.toFixed(2)}）· 用时 ${seconds.toFixed(1)} 秒`;
  $('result').dataset.pass = String(pass);
  $('next').textContent = state.trials.length < CONFIG.trialsPerSet ? '下一次' : '看整组结果';
  setPhase('result');
}

function showSummary() {
  const s = summarize(state.trials, tolerance);
  const label = CONFIG.views[state.viewKey].label;
  $('summary-title').textContent = `${label}：${s.passed}/${s.count} 次合格`;
  $('sum-median').textContent = `${s.medianAbs.toFixed(2)} 毫米`;
  $('sum-max').textContent = `${s.maxAbs.toFixed(2)} 毫米`;
  $('sum-time').textContent = `${s.medianSeconds.toFixed(1)} 秒`;
  $('copy-text').value = resultText({
    viewLabel: label, trials: state.trials, tolerance,
    device: {
      screen: `${screen.width}×${screen.height}`,
      viewport: `${window.innerWidth}×${window.innerHeight}`,
      dpr: window.devicePixelRatio,
      buffer: scene.bufferSize(),
      userAgent: navigator.userAgent,
    },
  });
  $('copy').textContent = '复制结果';
  setPhase('summary');
}

/** 复制文字。box 是页面上的文本框，复制不了时留给用户自己长按。 */
async function copyText(text, box) {
  box.value = text;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 部分内置浏览器没有剪贴板 API，改用选中后复制。
    box.focus();
    box.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  }
}

async function copyResult() {
  const ok = await copyText($('copy-text').value, $('copy-text'));
  $('copy').textContent = ok ? '已复制' : '复制失败，请长按下方文字';
}

// 精度测试中切到后台或转成竖屏：这一次作废，回来后换一个新球局重新计时。
function checkInterruption() {
  document.body.classList.toggle('portrait', isPortrait());
  const interrupted = document.hidden || isPortrait();
  if (state.mode !== 'test' || state.phase !== 'aiming') return;
  if (interrupted) state.voided = true;
  else if (state.voided) startTrial();
}

function resize() {
  scene.resize(canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio);
  checkInterruption();
  // 改画布尺寸会清空画面，立即重画，避免闪黑。
  render();
}

for (const [key, view] of Object.entries(CONFIG.views)) {
  const button = document.createElement('button');
  button.textContent = view.label;
  button.dataset.view = key;
  button.addEventListener('click', () => startSet(key));
  $('views').append(button);
}
$('coarse').addEventListener('click', () => setSpeed('coarse'));
$('fine').addEventListener('click', () => setSpeed('fine'));
$('nudge-left').addEventListener('click', () => rotateAim(-CONFIG.nudgeDeg));
$('nudge-right').addEventListener('click', () => rotateAim(CONFIG.nudgeDeg));
$('confirm').addEventListener('click', confirmAim);
$('next').addEventListener('click', () => {
  if (state.mode === 'practice') {
    if (state.answers.length >= CONFIG.questionsPerReport) showReport();
    else nextQuestion();
  }
  else if (state.mode === 'course') courseNext();
  else if (state.mode === 'daily') dailyBall();
  else if (state.trials.length < CONFIG.trialsPerSet) startTrial();
  else showSummary();
});
for (const [key, level] of Object.entries(CONFIG.levels)) {
  const button = document.createElement('button');
  button.textContent = level.label;
  button.dataset.level = key;
  button.addEventListener('click', () => startPractice(key));
  $('levels').append(button);
}
for (const [index, stage] of STAGES.entries()) {
  const button = document.createElement('button');
  button.textContent = `第 ${index + 1} 关 ${stage.label}`;
  button.dataset.stage = index;
  button.addEventListener('click', () => startStage(index));
  $('stages').append(button);
}
$('slow').addEventListener('click', slowReplay);
$('retry').addEventListener('click', () => (state.mode === 'daily' ? retryDaily() : startQuestion(state.layout, true)));
$('coach-action').addEventListener('click', () => state.coachThen?.());
$('mark').addEventListener('click', answerContact);
$('hint').addEventListener('click', () => {
  setHint(Math.min(state.hint + 1, 2));
  showScore();
});
$('view').addEventListener('click', () => setView(state.viewKey === 'stand' ? 'low' : 'stand'));
$('exit').addEventListener('click', showMenu);
$('daily').addEventListener('click', startDaily);
$('today-again').addEventListener('click', startDaily);
$('today-exit').addEventListener('click', showMenu);
$('history').addEventListener('click', showToday);
$('more').addEventListener('click', () => {
  $('extra').hidden = !$('extra').hidden;
  $('more').setAttribute('aria-expanded', String(!$('extra').hidden));
  $('more').textContent = $('extra').hidden ? '更多' : '收起';
});
$('backup').addEventListener('click', copyBackup);
$('restore').addEventListener('click', restoreBackup);
$('clear').addEventListener('click', clearScores);
$('report-next').addEventListener('click', nextQuestion);
$('report-exit').addEventListener('click', showMenu);
$('copy').addEventListener('click', copyResult);
$('again').addEventListener('click', showMenu);
$('intro-count').textContent = CONFIG.trialsPerSet;
$('intro-tolerance').textContent = tolerance.toFixed(2);

attachDrag(canvas, (dx) => {
  if (state.phase === 'pick') moveMark(dx);
  else rotateAim(dx * CONFIG.dragDegPerPx[state.speed]);
});
lockPage();
reliableTaps();

function showMuted() {
  for (const button of document.querySelectorAll('.mute')) {
    button.dataset.muted = String(sound.muted);
    button.setAttribute('aria-label', sound.muted ? '打开声音' : '静音');
  }
}
for (const button of document.querySelectorAll('.mute')) button.addEventListener('click', () => {
  sound.setMuted(!sound.muted);
  sound.wake();
  showMuted();
});
showMuted();
// 浏览器只在用户点按时允许出声，不同浏览器认的事件不同，都试一次。
for (const type of ['pointerup', 'touchend', 'click', 'keydown'])
  document.addEventListener(type, () => sound.wake(), { capture: true, passive: true });
document.addEventListener('visibilitychange', () => {
  checkInterruption();
  if (document.hidden) return;
  if (state.phase === 'menu') showDailyEntry(); // 隔天回来要换成“今天的 10 球”
  else sound.wake();
});
canvas.addEventListener('webglcontextrestored', draw);
new ResizeObserver(resize).observe(canvas);

scene.setLayout(state.layout);
scene.showHint(0);
scene.showGhost(true);
clearCourseMarks();
scene.showAnswer(null);
setView(state.viewKey);
resize();
showMenu();
