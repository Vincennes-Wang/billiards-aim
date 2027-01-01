import { CONFIG } from './config.js';
import {
  DEG, LEFT, RIGHT, makeLayout, initialAim, aimDeviation, aimTolerance,
  randomLayout, layoutTolerance, hitThickness, coverageLabel,
} from './geometry.js';
import { planShot, pocketInView } from './motion.js';
import { LESSON, lessonLayout } from './lesson.js';
import {
  STAGES, TARGETS, TEST_STEP, afterShot, courseLayout, drawAngle, loadStage, missAdvice,
  saveStage, startAim, startStep,
} from './course.js';
import { createScene } from './scene.js';
import { attachDrag, lockPage, reliableTaps } from './input.js';
import { summarize, formatDeviation, isPass, resultText, practiceReport } from './session.js';

const $ = (id) => document.getElementById(id);
const canvas = $('stage');
const scene = createScene(canvas, CONFIG);
const tolerance = aimTolerance(CONFIG);

// phase：menu 菜单 / teach 课程讲解 / aiming 瞄准中 / rolling 球在滚动 / result 单次结果
//        report 练习小结 / summary 精度测试整组结果
// mode：course 分角度训练 / practice 判断练习（藏起假想球）/ test 精度测试（阶段 0）
const state = {
  phase: 'menu', mode: 'test', viewKey: 'low', speed: 'coarse',
  layout: makeLayout(RIGHT, CONFIG), aim: 0, startedAt: 0, trials: [], voided: false,
  // 练习：本次第几题、进了几题。只算每题的第一次，只留在内存里。
  levelKey: 'easy', question: 0, potted: 0, retrying: false,
  answers: [], // 上次小结之后每题的第一次结果，也只留在内存里
  hint: 0, // 本题用到的提示：0 没有，1 进球线，2 假想球
  // 分角度训练
  intro: null, // 第 1 关开头讲到第几步；null 表示不在讲解
  run: startStep(0, 0), // 关卡、步骤、辅助等，规则在 course.js
  demoShown: false, outcome: null, side: LEFT, angle: 0, deck: [],
  reached: loadStage(), // 打到第几关，只有这个数存在本机
  animation: 0, // 每次换球或退出时加一，让旧动画停下
};
state.aim = state.layout.aimAngle;

const isPortrait = () => window.innerHeight > window.innerWidth;

function render() {
  const answered = state.mode !== 'test' && state.phase === 'result';
  scene.render(state.layout, state.aim, {
    inset: answered ? $('inset').getBoundingClientRect() : null,
    sight: state.mode !== 'course' || state.intro === null, // 讲进球线时不画瞄准线，免得混淆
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

/** 摆好球，从瞄准目标球中心开始，不提示答案在哪边附近。 */
function placeBalls(layout, hint = 0) {
  state.animation += 1;
  setView(state.viewKey); // 看答案时可能临时换过视角
  state.layout = layout;
  state.aim = Math.atan2(layout.object.y - layout.cue.y, layout.object.x - layout.cue.x);
  scene.setLayout(layout);
  scene.showAnswer(null);
  scene.showRuler(null);
  setHint(hint);
  setSpeed('coarse');
}

// ---- 分角度训练 ----

const STEP_COUNT = TEST_STEP + 1;

function coach(text, action = null) {
  const { stage, step } = state.run;
  $('coach-title').textContent = state.intro !== null ? '开始前' : `第 ${stage + 1} 关 ${step + 1}/${STEP_COUNT}`;
  $('coach-text').textContent = text;
  $('coach-action').hidden = !action;
  $('coach-action').textContent = action ?? '';
}

function startStage(stage) {
  setMode('course');
  Object.assign(state, { run: startStep(stage, 0), deck: [], viewKey: 'low' });
  if (stage === 0) startIntro(0);
  else startDemo();
}

/** 第 1 关开头：进球线和假想球。 */
function startIntro(index) {
  state.intro = index;
  placeBalls(lessonLayout(CONFIG), LESSON[index].hint - 1); // 第 2 步保留第 1 步画出的进球线
  scene.setView(CONFIG.teachView);
  coach(LESSON[index].ask, LESSON[index].action);
  setPhase('teach');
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
  Object.assign(state, { intro: null, demoShown: false });
  placeCourseBall();
  coach(STAGES[state.run.stage].ask, '看示范');
  setPhase('teach');
}

/** 示范：显示刻度，瞄准线慢慢转到瞄点，然后打进。 */
function playDemo() {
  const { layout, aim: from } = state;
  coach(STAGES[state.run.stage].done);
  scene.showRuler(layout, state.angle);
  const turn = Math.atan2(Math.sin(layout.aimAngle - from), Math.cos(layout.aimAngle - from));
  animate(1.6, (t) => {
    const k = Math.min(t / 1.2, 1); // 转到位后停 0.4 秒再出杆
    state.aim = from + turn * k * k * (3 - 2 * k);
  }, () => {
    const shot = planShot(layout, state.aim, CONFIG);
    animate(shot.duration + CONFIG.motion.pause, (t) => scene.setBalls(shot.at(t)), () => {
      scene.setLayout(layout);
      coach(STAGES[state.run.stage].done, '我来试试');
      draw();
    });
  });
}

function coachAction() {
  if (state.intro !== null) {
    const step = LESSON[state.intro];
    if (state.hint < step.hint) {
      setHint(step.hint);
      coach(step.done, '下一步');
    } else if (state.intro < LESSON.length - 1) startIntro(state.intro + 1);
    else startDemo();
  } else if (!state.demoShown) {
    state.demoShown = true;
    playDemo();
  } else {
    state.run = startStep(state.run.stage, 1);
    courseBall();
  }
}

/** 打一球：新球，或没进后重打同一球。 */
function courseBall() {
  const { run } = state;
  if (run.retry) {
    placeBalls(state.layout);
    state.aim = startAim(state.layout, CONFIG);
  } else placeCourseBall();

  if (run.aid > 0) scene.showRuler(state.layout, run.aid === 2 ? state.angle : null);
  setHint(run.aid === 2 ? 2 : 0);
  coach(courseText());
  setPhase('aiming');
}

function courseText() {
  const { run, angle } = state;
  if (run.aid === 2) return `${angle}°：黄线对准粉色刻度，也就是${TARGETS[angle]}。`;
  if (run.aid === 1) return `${angle}°：${run.retry ? '再打这一球，这次有刻度' : '粉色标记没有了，自己在刻度上找'}。`;
  const { testBalls, testNeeded } = CONFIG.course;
  return `${angle}° · 过关：${testBalls} 球进 ${testNeeded}。第 ${run.potted + run.missed + 1} 球，已进 ${run.potted}。`;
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
  const rule = `${angle}°：瞄${TARGETS[angle]}。`;
  const last = stage === STAGES.length - 1;
  return {
    retry: [missAdvice(layout, aim), '再打这一球'],
    ball: [rule, '下一球'],
    step: [`${rule}下一步少一点帮助。`, '下一步'],
    failed: ['这组没过关。先看着刻度再练两球。', '再练练'],
    passed: [last ? '混合关过了。别的角度，用这几个瞄点来估。' : `第 ${stage + 1} 关过了。${rule}`,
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
  const { reached } = state;
  const next = Math.min(reached, STAGES.length - 1);
  $('continue').textContent = reached === 0 ? '从第 1 关开始'
    : reached < STAGES.length ? `继续：第 ${next + 1} 关 ${STAGES[next].label}` : '六关已过，再练混合';
  $('continue').onclick = () => startStage(next);
  for (const button of $('stages').children)
    button.classList.toggle('passed', Number(button.dataset.stage) < reached);
  setPhase('menu');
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
  if (shot.potted && !state.retrying && !state.hint) state.potted += 1;
  // 俯身看不到袋口时，改用站立视角看结果。
  if (!pocketInView(state.layout, state.aim, CONFIG.views[state.viewKey]))
    scene.setView(CONFIG.views.stand);
  setPhase('rolling');

  animate(shot.duration + CONFIG.motion.pause, (t) => scene.setBalls(shot.at(t)), () => {
    scene.setLayout(state.layout); // 球复位，方便对照答案
    showAnswer(shot);
  });
}

/** 每帧调用 step(秒)，到时间后调用 done。换球或退出时自动停下。 */
function animate(seconds, step, done) {
  const startedAt = performance.now();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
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

function showAnswer({ hit, potted, end }) {
  const { layout } = state;
  const deviation = aimDeviation(layout.cue, layout.ghost, state.aim);
  const thickness = hitThickness(layout, deviation);
  if (state.mode === 'practice' && !state.retrying)
    state.answers.push({ deviation, thickness, potted, hinted: state.hint > 0 });
  const allowed = layoutTolerance(layout, CONFIG).toFixed(1);

  scene.showHint(0);
  scene.showGhost(true);
  scene.showAnswer({ object: layout.object, pocket: layout.pocket, contact: hit?.contact, end });

  const size = Math.abs(deviation).toFixed(1);
  const how = size === '0.0' ? '正中' : `${THICKNESS[thickness]} ${size} 毫米`;
  $('result-deviation').textContent = potted ? '进了' : hit ? '没进' : '没碰到目标球';
  $('result-detail').textContent = `${how} · 允许 ±${allowed} · 切角 ${Math.round(layout.cutAngle / DEG)}°，应打${coverageLabel(layout.cutAngle)}`;
  $('result').dataset.pass = String(potted);
  // 目标球往右走时，放大图放左边，不挡路线。
  $('inset').dataset.side = layout.cutSide === RIGHT ? 'left' : 'right';
  $('retry').hidden = state.mode === 'course'; // 训练里重打由主按钮负责
  $('next').textContent = '下一题';
  if (state.mode === 'course') {
    scene.showRuler(layout, state.angle);
    [$('result-detail').textContent, $('next').textContent] = finishCourseBall(potted);
  }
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
  scene.showRuler(null);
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

async function copyResult() {
  const box = $('copy-text');
  let ok = false;
  try {
    await navigator.clipboard.writeText(box.value);
    ok = true;
  } catch {
    // 部分内置浏览器没有剪贴板 API，改用选中后复制。
    box.focus();
    box.setSelectionRange(0, box.value.length);
    ok = document.execCommand('copy');
  }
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
$('retry').addEventListener('click', () => startQuestion(state.layout, true));
$('coach-action').addEventListener('click', coachAction);
$('hint').addEventListener('click', () => {
  setHint(Math.min(state.hint + 1, 2));
  showScore();
});
$('view').addEventListener('click', () => setView(state.viewKey === 'stand' ? 'low' : 'stand'));
$('exit').addEventListener('click', showMenu);
$('report-next').addEventListener('click', nextQuestion);
$('report-exit').addEventListener('click', showMenu);
$('copy').addEventListener('click', copyResult);
$('again').addEventListener('click', showMenu);
$('intro-count').textContent = CONFIG.trialsPerSet;
$('intro-tolerance').textContent = tolerance.toFixed(2);

attachDrag(canvas, (dx) => rotateAim(dx * CONFIG.dragDegPerPx[state.speed]));
lockPage();
reliableTaps();
document.addEventListener('visibilitychange', checkInterruption);
canvas.addEventListener('webglcontextrestored', draw);
new ResizeObserver(resize).observe(canvas);

scene.setLayout(state.layout);
scene.showHint(0);
scene.showGhost(true);
scene.showRuler(null);
scene.showAnswer(null);
setView(state.viewKey);
resize();
showMenu();
