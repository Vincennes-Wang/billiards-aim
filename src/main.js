import { CONFIG } from './config.js';
import {
  DEG, LEFT, RIGHT, makeLayout, initialAim, aimDeviation, aimTolerance,
  randomLayout, layoutTolerance, hitThickness,
} from './geometry.js';
import { planShot, pocketInView } from './motion.js';
import { createScene } from './scene.js';
import { attachDrag, lockPage } from './input.js';
import { summarize, formatDeviation, isPass, resultText } from './session.js';

const $ = (id) => document.getElementById(id);
const canvas = $('stage');
const scene = createScene(canvas, CONFIG);
const tolerance = aimTolerance(CONFIG);

// phase：menu 菜单 / aiming 瞄准中 / rolling 球在滚动 / result 单次结果 / summary 整组结果
// mode：practice 判断练习（藏起假想球）/ test 精度测试（阶段 0）
const state = {
  phase: 'menu', mode: 'test', viewKey: 'low', speed: 'coarse',
  layout: makeLayout(RIGHT, CONFIG), aim: 0, startedAt: 0, trials: [], voided: false,
  // 练习：本次第几题、进了几题。只算每题的第一次，只留在内存里。
  levelKey: 'easy', question: 0, potted: 0, retrying: false,
};
state.aim = state.layout.aimAngle;

const isPortrait = () => window.innerHeight > window.innerWidth;

function render() {
  const answered = state.mode === 'practice' && state.phase === 'result';
  scene.render(state.layout, state.aim, answered ? $('inset').getBoundingClientRect() : null);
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

// ---- 判断练习 ----

function startQuestion(layout, retrying = false) {
  state.retrying = retrying;
  if (!retrying) state.question += 1;
  showScore();
  setView(state.viewKey); // 看答案时可能临时换过视角
  state.layout = layout;
  // 从瞄准目标球中心开始，不提示答案在哪边附近。
  state.aim = Math.atan2(layout.object.y - layout.cue.y, layout.object.x - layout.cue.x);
  scene.setLayout(layout);
  scene.showGhost(false);
  scene.showAnswer(null);
  setSpeed('coarse');
  setPhase('aiming');
  draw();
}

function showScore() {
  $('progress').textContent = `${CONFIG.levels[state.levelKey].label} · 第 ${state.question} 题 · `
    + (state.retrying ? '再试，不计数' : `已进 ${state.potted}`);
}

const nextQuestion = () => startQuestion(randomLayout(CONFIG.levels[state.levelKey], CONFIG));

function startPractice(levelKey) {
  setMode('practice');
  Object.assign(state, { levelKey, question: 0, potted: 0, viewKey: 'stand' });
  nextQuestion();
}

function shoot() {
  const shot = planShot(state.layout, state.aim, CONFIG);
  if (shot.potted && !state.retrying) state.potted += 1;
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
  const allowed = layoutTolerance(layout, CONFIG).toFixed(1);

  scene.showGhost(true);
  scene.showAnswer({ object: layout.object, pocket: layout.pocket, contact: hit?.contact, end });

  const size = Math.abs(deviation).toFixed(1);
  const how = size === '0.0' ? '正中' : `${THICKNESS[hitThickness(layout, deviation)]} ${size} 毫米`;
  $('result-deviation').textContent = potted ? '进了' : hit ? '没进' : '没碰到目标球';
  $('result-detail').textContent =
    `${how} · 允许 ±${allowed} · 切角 ${Math.round(layout.cutAngle / DEG)}°`;
  $('result').dataset.pass = String(potted);
  // 目标球往右走时，放大图放左边，不挡路线。
  $('inset').dataset.side = layout.cutSide === RIGHT ? 'left' : 'right';
  $('next').textContent = '下一题';
  setPhase('result');
  draw();
}

// ---- 精度测试 ----

function startTrial() {
  state.voided = false;
  state.layout = makeLayout(Math.random() < 0.5 ? LEFT : RIGHT, CONFIG);
  state.aim = initialAim(state.layout.aimAngle, CONFIG);
  scene.setLayout(state.layout);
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
  if (state.mode === 'practice') {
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
  if (state.mode === 'practice') nextQuestion();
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
$('retry').addEventListener('click', () => startQuestion(state.layout, true));
$('view').addEventListener('click', () => setView(state.viewKey === 'stand' ? 'low' : 'stand'));
$('exit').addEventListener('click', () => setPhase('menu'));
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
scene.showAnswer(null);
setView(state.viewKey);
resize();
setPhase('menu');
