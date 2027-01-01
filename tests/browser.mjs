// 用 CDP 直连 headless Chrome 检查页面，不加 npm 依赖。
// 用法：node tests/browser.mjs [网址]   不给网址时自己起本地服务器。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../src/config.js';
import { DEG, dist, randomLayout } from '../src/geometry.js';
import { lessonLayout } from '../src/lesson.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SHOTS = join(ROOT, 'screenshots');
const CHROME = process.env.CHROME
  ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
  try {
    const body = await readFile(join(ROOT, path === '/' ? 'index.html' : path));
    res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'text/html' }).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = process.argv[2] ?? `http://127.0.0.1:${server.address().port}/`;

await mkdir(SHOTS, { recursive: true });
setTimeout(() => {
  console.error('浏览器检查超过 90 秒，已中止');
  process.exit(1);
}, 90_000).unref();

/** 每部分用独立的 Chrome，互不影响，可以同时运行。 */
async function inChrome(part) {
const profile = await mkdtemp(join(tmpdir(), 'billiards-chrome-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
  '--no-first-run', '--enable-unsafe-swiftshader', 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });

let ws;
try {
  const port = await new Promise((resolve, reject) => {
    let log = '';
    chrome.stderr.on('data', (d) => {
      log += d;
      const m = log.match(/ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (m) resolve(m[1]);
    });
    chrome.on('exit', () => reject(new Error(`Chrome 启动失败：${log}`)));
  });
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });

  let id = 0;
  const pending = new Map();
  const problems = [];
  const requests = [];
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      return m.error ? reject(new Error(m.error.message)) : resolve(m.result);
    }
    const p = m.params;
    if (m.method === 'Runtime.exceptionThrown')
      problems.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(p.type))
      problems.push(p.args.map((a) => a.value ?? a.description).join(' '));
    if (m.method === 'Log.entryAdded' && p.entry.level === 'error') problems.push(p.entry.text);
    if (m.method === 'Network.requestWillBeSent') requests.push(p.request.url);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description);
    return r.result.value;
  };
  const viewport = async (width, height) => {
    await send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 3, mobile: true, screenWidth: width, screenHeight: height,
    });
    await sleep(300);
  };
  const touch = (type, points) => send('Input.dispatchTouchEvent', {
    type, touchPoints: points.map(([x, y], i) => ({ x, y, id: i })),
  });
  const tap = async (selector) => {
    const p = await run(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    await touch('touchStart', [p]);
    await touch('touchEnd', []);
    await sleep(80);
  };
  const drag = async (dx) => {
    const x0 = 400, steps = 10;
    await touch('touchStart', [[x0, 150]]);
    for (let i = 1; i <= steps; i++) await touch('touchMove', [[x0 + (dx * i) / steps, 150]]);
    await touch('touchEnd', []);
    await sleep(80);
  };
  const shot = async (name) => {
    await sleep(150);
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
  };
  const text = (selector) => run(`document.querySelector('${selector}').textContent`);
  const phase = () => run('document.body.dataset.phase');
  const deviation = async () => {
    const [, side, mm] = (await text('#result-deviation')).match(/偏(差|左|右) ([\d.]+)/);
    return side === '左' ? -mm : Number(mm);
  };
  const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}：实际 ${a}，期望 ${b}`);

  for (const d of ['Page', 'Runtime', 'Log', 'Network']) await send(`${d}.enable`);
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await viewport(844, 390);
  await send('Page.navigate', { url });
  for (let i = 0; i < 100 && !(await run(`document.body?.dataset.phase === 'menu'`)); i++) await sleep(100);
  assert.equal(await phase(), 'menu', `页面没有启动：${problems.join('\n')}`);
  assert.deepEqual(await run(`[stage.width, stage.height]`), [2532, 1170], '画布应为完整物理像素');

  await part({ run, viewport, touch, tap, drag, shot, text, phase, deviation, near });

  const origin = new URL(url).origin;
  // 脚本和样式都要带指纹，否则更新后可能用到缓存里的旧文件。
  const unstamped = requests.filter((u) => new URL(u).origin === origin && /\.(js|css)(\?|$)/.test(u) && !/\?v=[0-9a-f]{10}$/.test(u));
  assert.deepEqual(unstamped, [], '有文件没带指纹');
  const external = requests.filter((u) => /^(https?|wss?):/.test(u) && new URL(u).origin !== origin);
  assert.deepEqual(external, [], '不应请求外部域名');
  assert.deepEqual(problems, [], '控制台不应有报错或警告');
  return requests.length;
} finally {
  ws?.close();
  chrome.removeAllListeners('exit');
  const gone = new Promise((r) => chrome.once('exit', r));
  chrome.kill();
  await Promise.race([gone, sleep(3000)]);
  chrome.stderr.destroy(); // Chrome 启动的更新程序可能还握着这个管道，不关 node 就退不出
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
}

const precision = (key) => async ({ run, viewport, tap, drag, shot, text, phase, deviation, near }) => {
  // 固定随机数：右切，初始瞄准偏左 3.8°。加载后再改，避免影响 Three.js 初始化。
  await run('Math.random = () => 0.6; 0');
  const start = -1000 * Math.sin(3.8 * Math.PI / 180);

  await tap(`[data-view=${key}]`);
  assert.equal(await phase(), 'aiming');
  await shot(`${key}-1-start`);
  await tap('#confirm');
  near(await deviation(), start, 0.01, `${key} 初始偏差`);
  await tap('#next');

  await drag(38); // 粗调 38 px × 0.1° = 3.8°，正好对准
  await shot(`${key}-2-aimed`);
  await tap('#confirm');
  near(await deviation(), 0, 0.01, `${key} 粗调后`);
  assert.match(await text('#result-detail'), /^合格/);
  await shot(`${key}-3-result`);
  await tap('#next');

  await drag(38);
  await tap('#fine');
  await drag(20); // 微调 20 px × 0.005° = 0.1° = 1.745 毫米
  await tap('#nudge-right');
  await tap('#nudge-right');
  await tap('#nudge-left'); // 净右移 0.005°
  await tap('#confirm');
  near(await deviation(), 1000 * Math.sin(0.105 * Math.PI / 180), 0.01, `${key} 微调和按钮`);
  assert.match(await text('#result-detail'), /^不合格/);
  await tap('#next');

  if (key === 'low') {
    // 竖屏时提示旋转；转回后这一次重新开始，不计入成绩。
    await drag(38);
    await viewport(390, 844);
    assert.equal(await run(`getComputedStyle(rotate).display`), 'grid');
    await shot('4-portrait');
    await viewport(844, 390);
    assert.equal(await run(`getComputedStyle(rotate).display`), 'none');
    assert.match(await text('#progress'), /第 4\/10 次/);
  }
  for (let i = 4; i <= 10; i++) {
    assert.match(await text('#progress'), new RegExp(`第 ${i}/10 次`));
    if (key === 'low' && i === 4) { // 作废后应回到初始偏差
      await tap('#confirm');
      near(await deviation(), start, 0.01, '竖屏作废后重新开始');
    } else {
      await drag(38);
      await tap('#confirm');
    }
    await tap('#next');
  }
  assert.equal(await phase(), 'summary');
  const passed = key === 'low' ? 7 : 8;
  assert.ok((await text('#summary-title')).includes(`${passed}/10`), await text('#summary-title'));
  const copied = await run(`document.getElementById('copy-text').value`);
  assert.ok(copied.includes('devicePixelRatio：3') && copied.includes('844×390'));
  await shot(`${key}-5-summary`);
  await tap('#copy');
  assert.equal(await text('#copy'), '已复制');
  await tap('#again');
};

const waitResult = async ({ phase }) => {
  for (let i = 0; i < 80 && (await phase()) !== 'result'; i++) await sleep(60);
  assert.equal(await phase(), 'result', '动画没有结束');
};

const practice = async (page) => {
  const { run, viewport, tap, drag, shot, text, phase } = page;
  const confirm = async () => { await tap('#confirm'); await waitResult(page); };
  await shot('0-menu');
  await run('Math.random = () => 0.6; 0');
  const l = randomLayout(CONFIG.levels.easy, CONFIG, () => 0.6); // 与页面同一题
  const first = Math.atan2(l.object.y - l.cue.y, l.object.x - l.cue.x);
  const dragTo = (mm) => { // 拖到指定偏差（正 = 偏右）需要的粗调像素
    const target = l.aimAngle - Math.asin(mm / dist(l.cue, l.ghost));
    return (first - target) / DEG / CONFIG.dragDegPerPx.coarse;
  };
  const thickSide = l.cutSide; // 右切时偏右 = 打厚

  await tap('[data-level=easy]');
  assert.equal(await phase(), 'aiming');
  await shot('practice-1-stand');
  await tap('#view');
  assert.equal(await text('#view'), '站立');
  await shot('practice-2-low');

  assert.equal(await text('#progress'), '入门 · 第 1 题 · 已进 0');
  await drag(dragTo(0));
  await tap('#confirm');
  assert.equal(await phase(), 'rolling');
  await shot('practice-3-rolling');
  await waitResult(page);
  assert.equal(await text('#result-deviation'), '进了');
  assert.match(await text('#result-detail'), /^正中/);
  await shot('practice-3-potted');

  for (const [mm, word, name] of [[6, '打厚了', 'thick'], [-6, '打薄了', 'thin']]) {
    await tap('#retry');
    assert.equal(await phase(), 'aiming');
    assert.equal(await text('#progress'), '入门 · 第 1 题 · 再试，不计数');
    await drag(dragTo(mm * thickSide));
    await confirm();
    assert.equal(await text('#result-deviation'), '没进');
    assert.ok((await text('#result-detail')).startsWith(`${word} 6.0 毫米`), await text('#result-detail'));
    await shot(`practice-4-${name}`);
  }

  await tap('#retry');
  await drag(-l.cutSide * 200);
  await confirm();
  assert.equal(await text('#result-deviation'), '没碰到目标球');
  await tap('#next');
  assert.equal(await text('#progress'), '入门 · 第 2 题 · 已进 1');

  // 练习中转屏不换题，瞄准方向不变。
  await drag(dragTo(0));
  await viewport(390, 844);
  await viewport(844, 390);
  await confirm();
  assert.match(await text('#result-detail'), /^正中/);

  await viewport(568, 320);
  assert.ok(await run(`next.getBoundingClientRect().right <= innerWidth
    && document.getElementById('inset').getBoundingClientRect().bottom <= result.getBoundingClientRect().top`),
  '小屏结果布局重叠或超出屏幕');
  await shot('practice-5-small-result');
  await tap('#next');
  await tap('#exit');
  assert.equal(await phase(), 'menu');
  await shot('practice-6-small-menu');
};

/** 入门课：走完四步，包括一次打偏；再检查练习里的提示按钮。 */
const lesson = async (page) => {
  const { run, viewport, tap, drag, shot, text, phase } = page;
  const pxTo = (l, mm) => { // 从目标球中心拖到指定偏差（正 = 偏右）
    const first = Math.atan2(l.object.y - l.cue.y, l.object.x - l.cue.x);
    return (first - l.aimAngle + Math.asin(mm / dist(l.cue, l.ghost))) / DEG / CONFIG.dragDegPerPx.coarse;
  };
  const shown = (sel) => run(`getComputedStyle(document.querySelector('${sel}')).visibility === 'visible'
    && document.querySelector('${sel}').offsetParent !== null`);

  await run('Math.random = () => 0.6; 0');
  await tap('#lesson');
  assert.equal(await phase(), 'teach');
  assert.equal(await shown('#controls'), false);
  await shot('lesson-1a-ask');
  await tap('#coach-action');
  await shot('lesson-1b-line');
  await tap('#coach-action');
  assert.equal(await text('#coach-title'), '2/4');
  await tap('#coach-action');
  await shot('lesson-2b-ghost');
  await tap('#coach-action');

  const demo = lessonLayout(CONFIG);
  assert.equal(await text('#coach-title'), '3/4');
  assert.equal(await phase(), 'aiming');
  await shot('lesson-3-aim');
  await tap('#confirm'); // 直接瞄目标球中心：应打不进
  await waitResult(page);
  assert.equal(await text('#result-deviation'), '没进');
  assert.match(await text('#result-detail'), /太偏右了，往左一点/);
  assert.equal(await run('retry.hidden'), true, '不应有两个“再试一次”');
  await shot('lesson-3-miss');
  await tap('#next');
  assert.equal(await text('#coach-title'), '3/4', '没进应留在这一步');
  await drag(pxTo(demo, 0));
  await tap('#confirm');
  await waitResult(page);
  assert.equal(await text('#result-deviation'), '进了');
  await shot('lesson-3-potted');
  await tap('#next');

  assert.equal(await text('#coach-title'), '4/4');
  await shot('lesson-4-solo');
  const solo = randomLayout(CONFIG.levels.easy, CONFIG, () => 0.6);
  await drag(pxTo(solo, -8));
  await tap('#confirm');
  await waitResult(page);
  assert.match(await text('#result-detail'), /太偏左了，往右一点/);
  assert.equal(await text('#next'), '换一球');
  await tap('#retry');
  await drag(pxTo(solo, 0));
  await tap('#confirm');
  await waitResult(page);
  assert.equal(await text('#next'), '去练习');
  await tap('#next');
  assert.equal(await text('#progress'), '入门 · 第 1 题 · 已进 0');

  // 提示：第一次进球线，第二次假想球；用过提示的进球不计数。
  await tap('#hint');
  assert.equal(await text('#progress'), '入门 · 第 1 题 · 用了提示，不计数');
  await shot('hint-1-line');
  await tap('#hint');
  assert.equal(await run('hint.disabled'), true);
  await shot('hint-2-ghost');
  await drag(pxTo(solo, 0));
  await tap('#confirm');
  await waitResult(page);
  assert.equal(await text('#result-deviation'), '进了');
  assert.equal(await run('retry.hidden'), false);
  await tap('#next');
  assert.equal(await text('#progress'), '入门 · 第 2 题 · 已进 0');
  assert.equal(await text('#hint'), '提示');

  // 小屏：顶部文字不能超出屏幕或压到底部按钮。
  await tap('#exit');
  await viewport(568, 320);
  await shot('lesson-small-menu');
  await tap('#lesson');
  await tap('#coach-action');
  assert.ok(await run('coach.getBoundingClientRect().height <= 64 && exit.getBoundingClientRect().right <= innerWidth'));
  await shot('lesson-small-1b');
  await tap('#coach-action'); await tap('#coach-action'); await tap('#coach-action');
  await shot('lesson-small-3');
};

/** 每 10 题小结：前 2 题用提示，再进 2 球，其余打厚。 */
const report = async (page) => {
  const { run, viewport, tap, drag, shot, text, phase } = page;
  await run('Math.random = () => 0.6; 0');
  const l = randomLayout(CONFIG.levels.easy, CONFIG, () => 0.6);
  const first = Math.atan2(l.object.y - l.cue.y, l.object.x - l.cue.x);
  const px = (mm) => (first - l.aimAngle + Math.asin(mm / dist(l.cue, l.ghost))) / DEG / CONFIG.dragDegPerPx.coarse;
  await tap('[data-level=easy]');
  for (let i = 1; i <= 10; i++) {
    if (i <= 2) await tap('#hint');
    await drag(px(i <= 4 ? 0 : 6 * l.cutSide)); // 右切时偏右 = 打厚
    await tap('#confirm');
    await waitResult(page);
    if (i === 5) assert.match(await text('#result-detail'), /^打厚了 6\.0 毫米 · .* · 切角 18°，应打 3\/4 厚$/);
    if (i < 10) { await tap('#next'); assert.equal(await phase(), 'aiming'); }
  }
  await shot('report-0-result');
  await tap('#retry'); // 再试一次不影响小结
  await drag(px(0));
  await tap('#confirm');
  await waitResult(page);
  await tap('#next');
  assert.equal(await phase(), 'report');
  assert.equal(await text('#report-title'), '这 10 题，自己打进 2 球（2 题用了提示，不计）');
  assert.equal(await text('#report-thick'), '6 次');
  assert.equal(await text('#report-thin'), '0 次');
  assert.equal(await text('#report-median'), '6.0 毫米');
  assert.match(await text('#report-advice'), /多数打厚/);
  await shot('report-1');
  await viewport(568, 320);
  assert.ok(await run(`(() => { const p = report.getBoundingClientRect(), b = document.getElementById('report-next').getBoundingClientRect();
    return p.top >= 0 && b.bottom <= innerHeight; })()`), '小屏看不到“继续练习”');
  await shot('report-2-small');
  await tap('#report-next');
  assert.equal(await text('#progress'), '入门 · 第 11 题 · 已进 2');
};

/** 每档难度用随机球局连做几题，不应报错。 */
const level = (key) => async (page) => {
  const { run, tap, drag, shot, text } = page;
  await run('{ let s = 7; Math.random = () => (s = (s * 16807) % 2147483647) / 2147483647; } 0');
  await tap(`[data-level=${key}]`);
  for (let i = 0; i < 6; i++) {
    if (i === 0) await tap('#view'); // 第一题用俯身
    await drag((i - 3) * 6);
    if (i === 0) await shot(`level-${key}-1-low`);
    await tap('#confirm');
    await waitResult(page);
    if (i === 0) await shot(`level-${key}-2-result`);
    await tap('#next');
    assert.equal(await text('#view'), '站立', '看完答案应回到所选视角');
    assert.match(await text('#progress'), new RegExp(`^${CONFIG.levels[key].label} · 第 ${i + 2} 题`));
  }
};

const pageLock = async ({ run, viewport, touch, tap, drag, shot }) => {
  // 双指缩放和拖动后，页面不能滚动或缩放。
  await tap('[data-view=low]');
  await touch('touchStart', [[300, 150], [500, 150]]);
  for (let i = 1; i <= 8; i++) await touch('touchMove', [[300 - i * 15, 150], [500 + i * 15, 150]]);
  await touch('touchEnd', []);
  await drag(-200);
  assert.deepEqual(await run('[visualViewport.scale, scrollX, scrollY]'), [1, 0, 0]);

  // 小屏手机上，按钮和面板不能超出屏幕。
  await viewport(568, 320);
  for (const sel of ['#coarse', '#nudge-right', '#confirm'])
    assert.ok(await run(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect();
      return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()`), `${sel} 超出屏幕`);
  assert.equal(await run('document.elementFromPoint(innerWidth / 2, innerHeight - 30).id'), 'stage', '按钮挡住了瞄准线');
  await shot('5-small-screen');
};

try {
  const counts = await Promise.all([
    precision('stand'), precision('low'), practice, lesson, report, pageLock,
    level('medium'), level('hard'),
  ].map(inChrome));
  console.log(`浏览器检查通过：${url}`);
  console.log(`请求 ${counts.reduce((a, b) => a + b)} 个，外部域名 0 个，控制台报错和警告 0 个。截图在 screenshots/`);
} finally {
  server.close();
}
