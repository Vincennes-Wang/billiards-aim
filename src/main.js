import { CONFIG } from './config.js';
import {
  DEG, LEFT, RIGHT, makeLayout, initialAim, aimDeviation, aimTolerance,
  randomLayout, layoutTolerance, hitThickness, coverageLabel,
} from './geometry.js';
import { planShot, pocketInView } from './motion.js';
import { LESSON, lessonLayout } from './lesson.js';
import { createScene } from './scene.js';
import { attachDrag, lockPage } from './input.js';
import { summarize, formatDeviation, isPass, resultText, practiceReport } from './session.js';

const $ = (id) => document.getElementById(id);
const canvas = $('stage');
const scene = createScene(canvas, CONFIG);
const tolerance = aimTolerance(CONFIG);

// phase：menu 菜单 / teach 课程讲解 / aiming 瞄准中 / rolling 球在滚动 / result 单次结果
//        report 练习小结 / summary 精度测试整组结果
// mode：lesson 入门课 / practice 判断练习（藏起假想球）/ test 精度测试（阶段 0）
const state = {
  phase: 'menu', mode: 'test', viewKey: 'low', speed: 'coarse',
  layout: makeLayout(RIGHT, CONFIG), aim: 0, startedAt: 0, trials: [], voided: false,
  // 练习：本次第几题、进了几题。只算每题的第一次，只留在内存里。
  levelKey: 'easy', question: 0, potted: 0, retrying: false,
  answers: [], // 上次小结之后每题的第一次结果，也只留在内存里
  hint: 0, // 本题用到的提示：0 没有，1 进球线，2 假想球
  step: 0, // 入门课第几步（从 0 数）
};
state.aim = state.layout.aimAngle;

const isPortrait = () => window.innerHeight > window.innerWidth;

function render() {
  const answered = state.mode !== 'test' && state.phase === 'result';
  scene.render(state.layout, state.aim, {
    inset: answered ? $('inset').getBoundingClientRect() : null,
    sight: state.phase !== 'teach', // 讲进球线时不画瞄准线，免得混淆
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
  setView(state.viewKey); // 看答案时可能临时换过视角
  state.layout = layout;
  state.aim = Math.atan2(layout.object.y - layout.cue.y, layout.object.x - layout.cue.x);
  scene.setLayout(layout);
  scene.showAnswer(null);
  setHint(hint);
  setSpeed('coarse');
}

// ---- 入门课 ----

function startStep(index) {
  const step = LESSON[index];
  Object.assign(state, { step: index, viewKey: step.view });
  // 第 2 步开始时保留第 1 步画出的进球线。
  const shown = step.action ? step.hint - 1 : step.hint;
  placeBalls(index < 3 ? lessonLayout(CONFIG) : randomLayout(CONFIG.levels.easy, CONFIG), shown);
  if (step.action) scene.setView(CONFIG.teachView);
  $('coach-title').textContent = `${index + 1}/${LESSON.length}`;
  $('coach-text').textContent = step.ask;
  $('coach-action').textContent = step.action ?? '';
  setPhase(step.action ? 'teach' : 'aiming');
}

function coachAction() {
  const step = LESSON[state.step];
  if (state.hint < step.hint) {
    setHint(step.hint);
    $('coach-text').textContent = step.done;
    $('coach-action').textContent = '下一步';
  } else startStep(state.step + 1);
}

function retryStep() {
  placeBalls(state.layout, LESSON[state.step].hint);
  setPhase('aiming');
}

function lessonNext() {
  const last = state.step === LESSON.length - 1;
  if ($('result').dataset.pass !== 'true') {
    if (last) startStep(state.step); // 换一个球局
    else retryStep();
  } else if (last) startPractice('easy');
  else startStep(state.step + 1);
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

  const startedAt = performance.now();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const frame = () => {
    const t = reduced ? Infinity : (performance.now() - startedAt) / 1000;
    if (t >= shot.duration + CONFIG.motion.pause) {
      scene.setLayout(state.layout); // 球复位，方便对照答案
      showAnswer(shot);
      return;
    }
    scene.setBalls(shot.at(t));
    render();
    requestAnimationFrame(frame);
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
  $('result-detail').textContent = state.mode === 'lesson' ? lessonFeedback(potted, deviation)
    : `${how} · 允许 ±${allowed} · 切角 ${Math.round(layout.cutAngle / DEG)}°，应打${coverageLabel(layout.cutAngle)}`;
  $('result').dataset.pass = String(potted);
  // 目标球往右走时，放大图放左边，不挡路线。
  $('inset').dataset.side = layout.cutSide === RIGHT ? 'left' : 'right';
  // 课程里“再试一次”只在最后一步没进时出现，其余情况主按钮已经够用。
  $('retry').hidden = state.mode === 'lesson' && (potted || state.step < LESSON.length - 1);
  $('next').textContent = state.mode === 'practice' ? '下一题'
    : state.step < LESSON.length - 1 ? (potted ? '下一步' : '再试一次')
      : potted ? '去练习' : '换一球';
  setPhase('result');
  draw();
}

/** 课程里不用术语和数字，只说下一次怎么改。 */
function lessonFeedback(potted, deviation) {
  if (potted) return state.step < LESSON.length - 1 ? '对准假想球中心，红球就沿进球线走。' : '你会找瞄准点了。';
  return `黄线太偏${deviation > 0 ? '右' : '左'}了，往${deviation > 0 ? '左' : '右'}一点。`;
}

// ---- 精度测试 ----

function startTrial() {
  state.voided = false;
  state.layout = makeLayout(Math.random() < 0.5 ? LEFT : RIGHT, CONFIG);
  state.aim = initialAim(state.layout.aimAngle, CONFIG);
  scene.setLayout(state.layout);
  scene.showHint(0);
  scene.showGhost(true);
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
  else if (state.mode === 'lesson') lessonNext();
  else if (state.trials.length < CONFIG.trialsPerSet) startTrial();
  else showSummary();
});
for (const [key, level] of Object.entries(CONFIG.levels)) {
  const button = document.createElement('button');
  button.textContent = level.label;
  button.dataset.level = key;
  button.className = 'primary';
  button.addEventListener('click', () => startPractice(key));
  $('levels').append(button);
}
$('retry').addEventListener('click', () => {
  if (state.mode === 'lesson') retryStep();
  else startQuestion(state.layout, true);
});
$('lesson').addEventListener('click', () => {
  setMode('lesson');
  startStep(0);
});
$('coach-action').addEventListener('click', coachAction);
$('hint').addEventListener('click', () => {
  setHint(Math.min(state.hint + 1, 2));
  showScore();
});
$('view').addEventListener('click', () => setView(state.viewKey === 'stand' ? 'low' : 'stand'));
$('exit').addEventListener('click', () => setPhase('menu'));
$('report-next').addEventListener('click', nextQuestion);
$('report-exit').addEventListener('click', () => setPhase('menu'));
$('copy').addEventListener('click', copyResult);
$('again').addEventListener('click', () => setPhase('menu'));
$('intro-count').textContent = CONFIG.trialsPerSet;
$('intro-tolerance').textContent = tolerance.toFixed(2);

attachDrag(canvas, (dx) => rotateAim(dx * CONFIG.dragDegPerPx[state.speed]));
lockPage();
document.addEventListener('visibilitychange', checkInterruption);
canvas.addEventListener('webglcontextrestored', draw);
new ResizeObserver(resize).observe(canvas);

scene.setLayout(state.layout);
scene.showHint(0);
scene.showGhost(true);
scene.showAnswer(null);
setView(state.viewKey);
resize();
setPhase('menu');
