// 用 CDP 直连 headless Chrome 检查页面，不加 npm 依赖。
// 用法：node tests/browser.mjs [网址]   不给网址时自己起本地服务器。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { rmSync } from 'node:fs';
import { loadavg, tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../src/config.js';
import { SOUNDS } from '../src/sound.js';
import { ANGLES, dailyLayout, dateKey, freshDaily, loadDaily, planSet, saveDaily } from '../src/daily.js';
import { DEG, LEFT, RIGHT, dist, randomLayout } from '../src/geometry.js';
import { STAGES, contactOffset, courseLayout, drawAngle, startAim } from '../src/course.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SHOTS = join(ROOT, 'screenshots');
const CHROME = process.env.CHROME
  ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png',
};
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
const running = new Set(); // 正在跑的部分
setTimeout(() => {
  console.error(`浏览器检查超过 180 秒，已中止。没跑完：${[...running].join('，')}。系统负载 ${loadavg()[0].toFixed(0)}（平时约 30）`);
  process.exit(1);
}, 180_000).unref(); // 平时约 1 分钟；电脑忙着别的事时会慢一倍，时限只用来发现卡死

process.setMaxListeners(20); // 每个 Chrome 一个退出监听

/** 每部分用独立的 Chrome，互不影响，可以同时运行。 */
async function inChrome(part) {
const startedAt = Date.now();
const scale = part.sharp ? 3 : 1; // 精度测试用手机的 3 倍像素，其余用 1 倍，渲染快得多
const profile = await mkdtemp(join(tmpdir(), 'billiards-chrome-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
  '--no-first-run', '--enable-unsafe-swiftshader', '--mute-audio', 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });
process.on('exit', () => { // 某一部分失败时，其余 Chrome 也要关掉，临时目录也要删掉
  chrome.kill('SIGKILL');
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); } catch { /* 系统会清理临时目录 */ }
});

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
      width, height, deviceScaleFactor: scale, mobile: true, screenWidth: width, screenHeight: height,
    });
    await sleep(300);
  };
  const touch = (type, points) => send('Input.dispatchTouchEvent', {
    type, touchPoints: points.map(([x, y], i) => ({ x, y, id: i })),
  });
  const tap = async (selector) => {
    const p = await run(`(() => { const e = document.querySelector('${selector}');
      e.scrollIntoView({ block: 'nearest' });
      const r = e.getBoundingClientRect();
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
  /** 截图后读像素：区域里有没有满足条件（r、g、b 的表达式）的像素。 */
  const pixels = async (clip, test) => {
    await sleep(100);
    const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 1 } });
    return run(`(async () => { const i = new Image(); i.src = 'data:image/png;base64,${data}'; await i.decode();
      const c = Object.assign(document.createElement('canvas'), { width: i.width, height: i.height }).getContext('2d');
      c.drawImage(i, 0, 0); const d = c.getImageData(0, 0, i.width, i.height).data;
      for (let k = 0; k < d.length; k += 4) { const r = d[k], g = d[k + 1], b = d[k + 2]; if (${test}) return true; }
      return false; })()`);
  };
  /** 画面正中有没有黄色瞄准线。 */
  const sight = () => pixels({ x: 418, y: 95, width: 8, height: 2 }, 'r > 200 && g > 180 && b < 90');
  const text = (selector) => run(`document.querySelector('${selector}').textContent`);
  const phase = () => run('document.body.dataset.phase');
  const deviation = async () => {
    const [, side, mm] = (await text('#result-deviation')).match(/偏(差|左|右) ([\d.]+)/);
    return side === '左' ? -mm : Number(mm);
  };
  const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}：实际 ${a}，期望 ${b}`);

  for (const d of ['Page', 'Runtime', 'Log', 'Network']) await send(`${d}.enable`);
  if (part.still) await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await viewport(844, 390);
  await send('Page.navigate', { url });
  for (let i = 0; i < 100 && !(await run(`document.body?.dataset.phase === 'menu'`)); i++) await sleep(100);
  assert.equal(await phase(), 'menu', `页面没有启动：${problems.join('\n')}`);
  assert.deepEqual(await run(`[stage.width, stage.height]`), [844 * scale, 390 * scale], '画布应为完整物理像素');

  await part({ run, viewport, touch, tap, drag, shot, sight, pixels, text, phase, deviation, near });

  const origin = new URL(url).origin;
  // 脚本和样式都要带指纹，否则更新后可能用到缓存里的旧文件。
  const unstamped = requests.filter((u) => new URL(u).origin === origin && /\.(js|css)(\?|$)/.test(u) && !/\?v=[0-9a-f]{10}$/.test(u));
  assert.deepEqual(unstamped, [], '有文件没带指纹');
  const external = requests.filter((u) => /^(https?|wss?):/.test(u) && new URL(u).origin !== origin);
  assert.deepEqual(external, [], '不应请求外部域名');
  assert.deepEqual(problems, [], '控制台不应有报错或警告');
  return { requests: requests.length, seconds: (Date.now() - startedAt) / 1000, name: part.name || part.label };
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

const precision = (key) => async ({ pixels, run, viewport, tap, drag, shot, text, phase, deviation, near }) => {
  // 固定随机数：右切，初始瞄准偏左 3.8°。加载后再改，避免影响 Three.js 初始化。
  await run('Math.random = () => 0.6; 0');
  const start = -1000 * Math.sin(3.8 * Math.PI / 180);

  await tap('#more');
  await tap(`[data-view=${key}]`);
  assert.equal(await phase(), 'aiming');
  assert.equal(await stickSeen({ pixels }), false, '精度测试不画球杆');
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
  await tap('#copy'); // 紧接着上一次点按，不应被当成重复点击拦下
  await waitText({ text }, '#copy', '已复制'); // 复制是异步的
  await shot(`${key}-5-summary`);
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

  await tap('#more');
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

/** 训练里的一球。页面的随机数固定为 0.6，这里算出同一个球局，再拖到指定偏差（正 = 打厚）。 */
const courseBall = (page, angle, side) => {
  const l = courseLayout(angle, side, CONFIG, () => 0.6);
  const from = startAim(l, CONFIG, () => 0.6);
  return async (thickMm) => {
    const turn = from - l.aimAngle + Math.asin((thickMm * side) / dist(l.cue, l.ghost));
    await page.drag(Math.atan2(Math.sin(turn), Math.cos(turn)) / DEG / CONFIG.dragDegPerPx.coarse);
    await page.tap('#confirm');
    await waitResult(page);
  };
};
const waitText = async ({ text }, selector, want) => {
  for (let i = 0; i < 100 && (await text(selector)) !== want; i++) await sleep(60);
  assert.equal(await text(selector), want);
};
const stored = (page) => page.run('JSON.stringify({ ...localStorage })');

/** 第 1 关：讲解、示范、看假想球、只看刻度、过关、存进度。 */
const courseFirst = async (page) => {
  const { run, tap, shot, text, phase } = page;
  await shot('course-0-menu');
  await run('Math.random = () => 0.6; 0');
  assert.equal(await text('#continue'), '从第 1 关开始');
  await tap('#continue');
  assert.equal(await phase(), 'teach');
  await tap('#coach-action');
  await shot('course-1-line');
  await tap('#coach-action');
  await tap('#coach-action');
  await shot('course-1-ghost');
  await tap('#coach-action');
  assert.equal(await text('#coach-title'), '第 1 关 1/4');
  await tap('#coach-action');
  await waitText(page, '#coach-action', '我来试试');
  await tap('#coach-action');

  let side = RIGHT; // 示范用掉了第一个右切
  const good = async (label) => {
    side = -side;
    await courseBall(page, 0, side)(0);
    assert.equal(await text('#result-deviation'), '进了');
    assert.equal(await text('#next'), label);
  };
  assert.match(await text('#coach-text'), /^0°：黄线对准粉色刻度，也就是红球中心/);
  await good('下一球'); await tap('#next');
  await good('下一步'); await tap('#next');
  assert.equal(await text('#coach-title'), '第 1 关 3/4');
  await good('下一球'); await tap('#next');
  await good('下一步'); await tap('#next');
  for (let i = 0; i < 3; i++) {
    assert.equal(await text('#coach-text'), `0°，没有黄线，用白球中心瞄。5 球进 4 过关：第 ${i + 1} 球，已进 ${i}。`);
    await good('下一球'); await tap('#next');
  }
  assert.equal(await stored(page), '{}', '没过关不应存进度');
  await good('下一关');
  await shot('course-1-passed');
  assert.equal(await stored(page), '{"billiards-aim.stage":"1"}', '只存关卡号');
  await tap('#next');
  assert.equal(await text('#coach-title'), '看角度');
  await tap('#exit');
  assert.equal(await text('#continue'), '继续：第 2 关 30°');
  assert.equal(await run(`document.querySelectorAll('#stages .passed').length`), 1);
  await run('document.body.dataset.old = 1; location.reload()');
  for (let i = 0; i < 100 && !(await run(`document.body?.dataset.phase === 'menu' && !document.body.dataset.old`)); i++) await sleep(100);
  await waitText(page, '#continue', '继续：第 2 关 30°');
};

/** 第 2 关：没进时加辅助、错两球退回一步、示范中途退出。 */
const angleIntro = async (page) => {
  const { run, tap, shot, sight, text, phase } = page;
  await run('Math.random = () => 0.6; 0');
  await tap('[data-stage="1"]');
  assert.equal(await text('#coach-title'), '看角度');
  await shot('angle-1-ask');
  await tap('#coach-action');
  await shot('angle-2-lines');
  await tap('#coach-action');
  await tap('#coach-action');
  assert.match(await text('#coach-text'), /蓝线指 1 点，就是 30°/);
  await shot('angle-3-clock');
  assert.equal(await sight(), false, '俯视讲解不画瞄准线');
  await tap('#coach-action');
  await shot('angle-4-other');
  await tap('#coach-action');
  await tap('#coach-action');
  await tap('#coach-action');
  await sleep(1750);
  await shot('angle-5-stand');
  await waitText(page, '#coach-action', '下一步');
  await shot('angle-6-low');
  await tap('#coach-action');
  assert.equal(await text('#coach-title'), '第 2 关 1/4');
  await shot('course-2-ask');
  await tap('#coach-action');
  await sleep(300);
  await tap('#exit'); // 示范中途退出，旧动画不能再改页面
  await sleep(2500);
  assert.equal(await phase(), 'menu');
};

/** 第 2 关：没进加辅助，过关测试错两球退回。 */
const courseMiss = async (page) => {
  const { run, tap, shot, sight, text } = page;
  const ball = (side) => courseBall(page, 30, side);
  await run('Math.random = () => 0.6; 0');
  await tap('[data-stage="1"]');
  for (let i = 0; i < 7; i++) await tap('#coach-action');
  await waitText(page, '#coach-action', '下一步'); // 镜头放低后才能继续
  await tap('#coach-action');
  await tap('#coach-action');
  await sleep(1350);
  await shot('course-2-demo');
  await waitText(page, '#coach-action', '我来试试');
  await shot('course-2-demo-done');
  await tap('#coach-action');
  await shot('course-2-aid2');
  assert.equal(await sight(), true, '练习步骤有黄线');
  await ball(LEFT)(0); await tap('#next');
  await ball(RIGHT)(0); await tap('#next');

  await shot('course-2-aid1');
  await ball(LEFT)(12);
  assert.equal(await text('#result-deviation'), '没进');
  assert.match(await text('#result-detail'), /太近，再往外/);
  assert.equal(await text('#next'), '再打这一球');
  assert.equal(await run('retry.hidden'), true);
  await shot('course-2-miss');
  await tap('#next');
  assert.match(await text('#coach-text'), /粉色刻度/, '没进应加一级辅助');
  await ball(LEFT)(0);
  assert.equal(await text('#next'), '下一球', '加了辅助的进球不算');
  await tap('#next');
  await ball(RIGHT)(0); await tap('#next');
  await ball(LEFT)(0); await tap('#next');

  assert.match(await text('#coach-text'), /第 1 球，已进 0/);
  await shot('course-2-test');
  assert.equal(await sight(), false, '过关测试瞄准时不应有黄线');
  await ball(RIGHT)(-12);
  assert.equal(await sight(), true, '出杆后应显示黄线');
  assert.match(await text('#result-detail'), /太远，再往里/);
  await tap('#next');
  assert.match(await text('#coach-text'), /再打这一球.*刻度/);
  assert.equal(await sight(), true, '重打时黄线应回来');
  await ball(RIGHT)(0); await tap('#next');
  assert.match(await text('#coach-text'), /第 2 球，已进 0/);
  await ball(LEFT)(12); await tap('#next');
  await ball(LEFT)(0);
  assert.equal(await text('#next'), '再练练');
  await tap('#next');
  assert.equal(await text('#coach-title'), '第 2 关 3/4', '错两球应退回看刻度那一步');
  assert.equal(await stored(page), '{}');
};

/** 小屏：文字不能超出屏幕或压到按钮。 */
const smallScreen = async (page) => {
  const { run, viewport, tap, shot } = page;
  await viewport(568, 320);
  const fits = async (name) => {
    assert.ok(await run(`coach.getBoundingClientRect().height <= 70 && exit.getBoundingClientRect().right <= innerWidth`), name);
    await shot(name);
  };
  await shot('course-small-menu');
  await tap('[data-stage="5"]');
  await tap('#coach-action');
  await fits('course-small-mixed');
  await tap('#exit');
  await tap('[data-stage="1"]');
  for (let i = 0; i < 6; i++) { // 每一句都要放得下
    await fits(`angle-small-${i}`);
    await tap('#coach-action');
  }
  await tap('#exit');
};

/** 混合关：五种角度各打进一次后过关；跳关通过不改进度。 */
const courseMixed = async (page) => {
  const { run, tap, shot, text } = page;
  await run('Math.random = () => 0.6; 0');
  for (const index of [2, 3, 4]) { // 每个角度的画面各截一张
    await tap(`[data-stage="${index}"]`);
    await tap('#coach-action');
    await waitText(page, '#coach-action', '我来试试');
    await tap('#coach-action');
    await shot(`course-${STAGES[index].angles[0]}-aid2`);
    await tap('#exit');
  }
  await tap('[data-stage="5"]');
  await tap('#coach-action');
  await waitText(page, '#coach-action', '我来试试');
  await shot('course-6-demo-done');
  await tap('#coach-action');
  let side = RIGHT; // 前三关各用掉两球，这次示范是右切
  const seen = new Set();
  for (let i = 0; i < 8; i++) {
    side = -side;
    const angle = Number((await text('#coach-text')).match(/^(\d+)°/)[1]);
    if (i >= 4) seen.add(angle);
    await courseBall(page, angle, side)(0);
    assert.equal(await text('#result-deviation'), '进了', `${angle}°`);
    if (angle >= 45) await shot(`course-6-${angle}-result`);
    if (i < 7) await tap('#next');
  }
  assert.equal(seen.size, 4, '过关的四球角度应各不相同');
  assert.equal(await text('#next'), '下一关');
  assert.equal(await stored(page), '{}', '跳关通过不改进度');
  await tap('#next');
  assert.equal(await text('#coach-title'), '第 7 关 1/4');
};

/** 画面某个区域里有没有接近指定颜色的像素。区域是 CSS 像素。 */
const hasColor = (page, [x, y, width, height], [R, G, B]) => page.pixels({ x, y, width, height },
  `Math.abs(r - ${R}) < 12 && Math.abs(g - ${G}) < 12 && Math.abs(b - ${B}) < 12`);

/** 画面下方有没有木色的球杆。取黄线右边一点，避开黄线的边缘。 */
const stickSeen = (page) => page.pixels({ x: 424, y: 376, width: 3, height: 12 }, 'r > 150 && r - b > 60 && g > 100 && g < r - 10');

/** 第 7 关示范：走位、距离加倍、远近对比，中途退出。 */
const contactDemo = async (page) => {
  const { run, viewport, tap, shot, sight, text, phase } = page;
  const next = (label) => waitText(page, '#coach-action', label);
  await run('localStorage.setItem("billiards-aim.stage", "6"); document.body.dataset.old = 1; location.reload(); 0');
  for (let i = 0; i < 100 && !(await run(`document.body?.dataset.phase === 'menu' && !document.body.dataset.old`)); i++) await sleep(100);
  await run('Math.random = () => 0.6; 0');
  assert.equal(await text('#continue'), '继续：第 7 关 接触点', '旧进度应接着打第 7 关');
  await tap('#continue');
  await tap('#coach-action');
  await sleep(700);
  await shot('contact-1-walking');
  assert.equal(await sight(), false, '走位时不画瞄准线');
  await next('走回去');
  await shot('contact-2-behind');
  await tap('#coach-action');
  await next('看瞄点');
  await shot('contact-3-back');
  await tap('#coach-action');
  await next('下一步');
  await shot('contact-4-double');
  // 第 1 段是粉色横条，在红球中心（约 x=472）和黄线（x=422）之间、球顶上方
  assert.ok(await hasColor(page, [448, 95, 24, 18], [255, 95, 196]), '没有画出第 1 段');
  assert.ok(await hasColor(page, [424, 95, 20, 18], [255, 255, 255]), '没有画出第 2 段');
  await tap('#coach-action');
  await shot('contact-5-near');
  assert.ok(await hasColor(page, [418, 220, 8, 60], [255, 230, 0]), '白球靠近时也应看得到黄线');
  await tap('#coach-action');
  await next('我来试试');
  await shot('contact-6-far');
  await tap('#coach-action');
  assert.equal(await phase(), 'pick');
  await tap('#exit');

  // 小屏：走位中途退出，再进来；文字和按钮不重叠。
  await viewport(568, 320);
  await tap('[data-stage="6"]');
  await tap('#coach-action');
  await sleep(300);
  await tap('#exit');
  await sleep(1500);
  assert.equal(await phase(), 'menu');
  await tap('[data-stage="6"]');
  await tap('#coach-action');
  await next('走回去');
  assert.ok(await run(`coach.getBoundingClientRect().height <= 70 && exit.getBoundingClientRect().right <= innerWidth`));
  await shot('contact-small');
};

/** 第 7 关练习：标接触点（含一次标错）、自己找接触点过关。 */
const contactMarks = async (page) => {
  const { run, tap, drag, shot, sight, text, phase } = page;
  const next = (label) => waitText(page, '#coach-action', label);
  await run('localStorage.setItem("billiards-aim.stage", "6"); document.body.dataset.old = 1; location.reload(); 0');
  for (let i = 0; i < 100 && !(await run(`document.body?.dataset.phase === 'menu' && !document.body.dataset.old`)); i++) await sleep(100);
  await run('Math.random = () => 0.6; 0');
  await tap('#continue');
  for (const label of ['走回去', '看瞄点', '下一步', '拉远白球', '我来试试']) {
    await tap('#coach-action');
    await next(label);
  }
  await tap('#coach-action');

  // 随机数固定：按同样的发牌规则算出每球的角度。
  let deck = [], side = LEFT, missed = false;
  const deal = () => {
    side = -side;
    const d = drawAngle(deck, CONFIG.course.angles, () => 0.6);
    deck = d.deck;
    return d.angle;
  };
  const markAt = async (offset) => {
    await drag(offset / CONFIG.course.markPerPx);
    await tap('#mark');
  };
  for (const step of [2, 3]) {
    for (let right = 0; right < 3;) {
      assert.equal(await text('#coach-title'), `第 7 关 ${step}/4`);
      assert.equal(await phase(), 'pick');
      assert.match(await text('#coach-text'), new RegExp(`已标对 ${right}/3`));
      const angle = deal();
      const truth = contactOffset(courseLayout(angle, side, CONFIG, () => 0.6));
      if (right === 0) assert.equal(await sight(), false);
      if (right === 0) assert.equal(await stickSeen(page), false, '标接触点时不画球杆');
      if (step === 2 && right === 0) { // 走过去再回来，标记从中间开始
        await tap('#coach-action');
        await next('走回去');
        await tap('#coach-action');
        await next('再看一次');
        assert.equal(await phase(), 'pick');
        await shot('contact-7-mark');
      }
      assert.equal(await run('getComputedStyle(document.getElementById("coach-action")).display !== "none"'), step === 2, '第 3 步不能走过去看');
      if (step === 2 && right === 1 && !missed) {
        missed = true;
        await markAt(truth + 0.3 * (Math.sign(truth) || 1));
        assert.doesNotMatch(await text('#coach-text'), /^对/);
        await shot('contact-8-wrong');
        // 这球 30° 且接触点在右边：粉点在红球右半边中间，橙点更靠外
        assert.ok(await hasColor(page, [438, 160, 12, 14], [255, 95, 196]), '答完没有画出正确位置的粉点');
        assert.ok(await hasColor(page, [454, 160, 12, 14], [255, 176, 0]), '橙点没有画在标的位置');
      } else {
        await markAt(truth);
        assert.match(await text('#coach-text'), new RegExp(`^对。.*这球是 ${angle}°。$`));
        right += 1;
      }
      assert.equal(await text('#coach-action'), right === 3 ? '下一步' : '下一球');
      await tap('#coach-action');
    }
  }
  assert.equal(await text('#coach-title'), '第 7 关 4/4');
  await shot('contact-9-test');
  for (let i = 0; i < 4; i++) {
    const angle = deal();
    assert.doesNotMatch(await text('#coach-text'), /\d°/, '不应告诉角度');
    assert.equal(await sight(), false);
    if (i === 0) { // 过关时也可以走过去看，回来后瞄准方向不变
      await tap('#coach-action');
      await next('走回去');
      await tap('#coach-action');
      await next('走过去看');
      assert.equal(await phase(), 'aiming');
    }
    await courseBall(page, angle, side)(i === 0 ? 12 : 0);
    if (i === 0) {
      await tap('#next');
      assert.match(await text('#coach-text'), /^再打这一球。粉点是接触点/);
      await shot('contact-10-retry');
      await courseBall(page, angle, side)(12);
      await tap('#next');
      await shot('contact-11-aid2');
      await courseBall(page, angle, side)(0);
    }
    assert.equal(await text('#result-deviation'), '进了');
    await tap('#next');
  }
  const last = deal();
  await courseBall(page, last, side)(0);
  assert.equal(await text('#next'), '自由练习');
  await shot('contact-12-passed');
  assert.equal(await stored(page), '{"billiards-aim.stage":"7"}');
  await tap('#next');
  assert.equal(await text('#progress'), '入门 · 第 1 题 · 已进 0');
  assert.equal(await run(`getComputedStyle(document.getElementById('coach')).display`), 'none');
  await tap('#exit');
  assert.equal(await text('#continue'), '七关已过，再练接触点');

};

/** 自由练习的提示：第一次进球线，第二次假想球；用过提示的进球不计数。 */
const hints = async (page) => {
  const { run, tap, drag, shot, sight, text } = page;
  await run('Math.random = () => 0.6; 0');
  const l = randomLayout(CONFIG.levels.easy, CONFIG, () => 0.6);
  const first = Math.atan2(l.object.y - l.cue.y, l.object.x - l.cue.x);
  await tap('#more');
  await tap('[data-level=easy]');
  assert.equal(await sight(), false, '自由练习默认没有黄线');
  await tap('#hint');
  assert.equal(await sight(), true, '提示后应有黄线');
  assert.equal(await text('#progress'), '入门 · 第 1 题 · 用了提示，不计数');
  await shot('hint-1-line');
  await tap('#hint');
  assert.equal(await run('hint.disabled'), true);
  await shot('hint-2-ghost');
  await drag((first - l.aimAngle) / DEG / CONFIG.dragDegPerPx.coarse);
  await tap('#confirm');
  await waitResult(page);
  assert.equal(await text('#result-deviation'), '进了');
  assert.equal(await run('retry.hidden'), false);
  await tap('#next');
  assert.equal(await text('#progress'), '入门 · 第 2 题 · 已进 0');
  assert.equal(await text('#hint'), '提示');
};

/** 每 10 题小结：前 2 题用提示，再进 2 球，其余打厚。 */
const report = async (page) => {
  const { run, viewport, tap, drag, shot, text, phase } = page;
  await run('Math.random = () => 0.6; 0');
  const l = randomLayout(CONFIG.levels.easy, CONFIG, () => 0.6);
  const first = Math.atan2(l.object.y - l.cue.y, l.object.x - l.cue.x);
  const px = (mm) => (first - l.aimAngle + Math.asin(mm / dist(l.cue, l.ghost))) / DEG / CONFIG.dragDegPerPx.coarse;
  await tap('#more');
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
  await tap('#more');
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

/** 写好本机数据后重新打开页面，随机数固定为 0.6。 */
const reopen = async ({ run }, data = {}) => {
  for (const [key, value] of Object.entries(data)) await run(`localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(value)}); 0`);
  await run('document.body.dataset.old = 1; location.reload(); 0');
  for (let i = 0; i < 100 && !(await run(`document.body?.dataset.phase === 'menu' && !document.body.dataset.old`)); i++) await sleep(100);
  await run('Math.random = () => 0.6; 0');
};
/** 每天 10 球的成绩转成页面存的格式。 */
const dailyText = (daily) => {
  let text;
  saveDaily(daily, { setItem: (_, v) => { text = v; } });
  return text;
};
const storedDaily = async (page) => {
  const text = await page.run(`localStorage.getItem('billiards-aim.daily')`);
  return text && loadDaily(CONFIG, { getItem: () => text });
};
/** 打一球，偏差单位毫米，正 = 打厚。wait 为假时出杆后不等结果。 */
const dailyShot = async (page, { angle, d = 0 }, thickMm, wait = true) => {
  const l = dailyLayout(angle, CONFIG.daily.distances[d], CONFIG, () => 0.6);
  const turn = startAim(l, CONFIG, () => 0.6) - l.aimAngle + Math.asin((thickMm * l.cutSide) / dist(l.cue, l.ghost));
  await page.drag(Math.atan2(Math.sin(turn), Math.cos(turn)) / DEG / CONFIG.dragDegPerPx.coarse);
  await page.tap('#confirm');
  if (wait) await waitResult(page);
};

/** 每天 10 球：入口、没有黄线、再试不计数、出杆后退出也算数、重开接着打。 */
const dailyPlay = async (page) => {
  const { run, tap, shot, sight, text, phase } = page;
  assert.equal(await run('daily.hidden'), true, '没过两关不显示入口');
  assert.match(await text('#daily-note'), /过了第 2 关/);
  await reopen(page, { 'billiards-aim.stage': '7' });
  assert.equal(await text('#daily'), '今天的 10 球');
  assert.deepEqual(await run(`[daily.className, document.getElementById('continue').className]`), ['primary', '']);
  await shot('daily-1-menu');
  const plan = planSet(freshDaily().levels, ANGLES, CONFIG, () => 0.6);
  await tap('#daily');
  assert.equal(await text('#coach-title'), '今天 1/10');
  assert.doesNotMatch(await text('#coach-text'), /\d°/, '不应告诉角度');
  assert.equal(await sight(), false, '不应有黄线');
  await shot('daily-2-aim');
  await tap('#coach-action');
  await waitText(page, '#coach-action', '走回去');
  await tap('#coach-action');
  await waitText(page, '#coach-action', '走过去看');
  assert.equal(await phase(), 'aiming');
  await dailyShot(page, { angle: plan[0] }, 0);
  assert.equal(await text('#result-deviation'), '进了');
  assert.match(await text('#result-detail'), new RegExp(`^${plan[0]}°：瞄`));
  await tap('#next');

  assert.equal(await text('#coach-title'), '今天 2/10');
  await dailyShot(page, { angle: plan[1] }, 12);
  assert.equal(await text('#result-deviation'), '没进');
  await shot('daily-3-miss');
  const before = await storedDaily(page);
  assert.deepEqual(before.set.results, [true, false]);
  await tap('#retry');
  assert.equal(await text('#coach-title'), '再试');
  assert.equal(await sight(), true, '再试时有黄线');
  await shot('daily-4-retry');
  await dailyShot(page, { angle: plan[1] }, 0);
  assert.equal(await text('#result-deviation'), '进了');
  assert.deepEqual(await storedDaily(page), before, '再试不计数');
  await tap('#next');

  assert.equal(await text('#coach-title'), '今天 3/10');
  assert.equal(await text('#view'), '俯身', '再试后应回到站立视角');
  await dailyShot(page, { angle: plan[2] }, 12, false);
  assert.equal(await phase(), 'rolling');
  await tap('#exit'); // 看到要没进就退出，也算打过
  assert.equal(await text('#daily'), '接着打：第 4/10 球');
  await reopen(page);
  assert.equal(await text('#daily'), '接着打：第 4/10 球', '重开后接着打');
  await tap('#daily');
  assert.equal(await text('#coach-title'), '今天 4/10');
};

/** 每天 10 球：打完一组、小结、曲线、备份、恢复、清除。 */
const dailyData = async (page) => {
  const { run, viewport, touch, tap, shot, text, phase } = page;
  const today = dateKey(), ago = (n) => dateKey(new Date(Date.now() - n * 86400000));
  const days = [24, 21, 20, 17, 15, 12, 9, 8, 5, 3, 1].map((n, i) => ({ date: ago(n), potted: 6 + i % 3, total: 10, reach: 14 + 3 * i - 4 * (i % 4 === 3) }));
  const plan = [60, 15, 60, 30, 45, 0, 45, 60, 45, 30];
  const daily = {
    levels: { 0: { d: 4, run: 0 }, 15: { d: 3, run: 0 }, 30: { d: 2, run: 1 }, 45: { d: 2, run: 0 }, 60: { d: 1, run: 0 } },
    days, set: { date: today, plan, results: [true, true, false, true, true, true, false, true, true] },
  };
  await reopen(page, { 'billiards-aim.stage': '7', 'billiards-aim.daily': dailyText(daily) });
  const nine = daily.set.results;
  daily.set.results = nine.slice(0, 8); // 第 9 球是 45°，没进时说明最长
  await reopen(page, { 'billiards-aim.daily': dailyText(daily) });
  await viewport(568, 320);
  await tap('#daily');
  await dailyShot(page, { angle: 45, d: 2 }, 12);
  assert.match(await text('#result-detail'), /^45°：瞄得离红球中心太近，再往外一点。下次近一点：20 厘米。$/);
  assert.ok(await run(`next.getBoundingClientRect().right <= innerWidth
    && document.getElementById('inset').getBoundingClientRect().bottom <= result.getBoundingClientRect().top`), '小屏结果布局重叠');
  await shot('daily-5-miss-small');
  await viewport(844, 390);
  daily.set.results = nine;
  await reopen(page, { 'billiards-aim.daily': dailyText(daily) });
  await tap('#daily');
  assert.equal(await text('#coach-title'), '今天 10/10');
  await dailyShot(page, { angle: 30, d: 2 }, 0);
  assert.match(await text('#result-detail'), /下次远一点：39 厘米/);
  assert.equal(await text('#next'), '看小结');
  await shot('daily-5-last');
  await tap('#next');
  assert.equal(await phase(), 'today');
  assert.equal(await text('#today-title'), '这 10 球，进了 8 球');
  assert.equal(await run(`document.querySelectorAll('#today-balls .missed').length`), 2);
  assert.match(await text('#today-advice'), /^多练 60°：瞄边缘外约 3\/8 个球。现在打到离袋口 20 厘米/);
  await shot('daily-6-summary');
  const box = await run(`(() => { const r = chart.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()`);
  await touch('touchStart', [[box[0] + box[2] * 0.1, box[1] + box[3] / 2]]);
  await touch('touchEnd', []);
  const [, month, day] = days[0].date.split('-').map(Number);
  assert.equal(await text('#chart-note'), `${month}月${day}日：平均 14 厘米，进 6/10`);
  await shot('daily-7-picked');
  await viewport(568, 320);
  assert.ok(await run(`(() => { const p = today.getBoundingClientRect(), b = document.getElementById('today-exit').getBoundingClientRect();
    return p.top >= 0 && p.right <= innerWidth && b.bottom <= innerHeight; })()`), '小屏小结按钮看不到');
  await shot('daily-8-small');
  await viewport(844, 390);
  await tap('#today-exit');
  assert.equal(await text('#daily'), '再来 10 球');
  assert.match(await text('#daily-note'), /^今天打完了，进了 8\/10。这周练了 \d 天 · 平均能打 36 厘米$/);
  assert.deepEqual(await run(`[daily.className, document.getElementById('continue').className]`), ['', 'primary']);
  await shot('daily-9-menu-done');
  await run(`{ const now = Date.now() + 86400000, D = Date; globalThis.Date = class extends D { constructor(...a) { super(...(a.length ? a : [now])); } };
    document.dispatchEvent(new Event('visibilitychange')); globalThis.Date = D; } 0`);
  assert.equal(await text('#daily'), '今天的 10 球', '隔天从后台回来应刷新');

  await tap('#more');
  await tap('#backup');
  await waitText(page, '#data-note', '已复制。发给自己存好，或在新图标里点“粘贴恢复”。');
  await shot('daily-10-more');
  const saved = await storedDaily(page);
  assert.equal(saved.days.length, 12);
  const backup = `台球瞄准备份 ${JSON.stringify({ stage: 7, daily: JSON.parse(dailyText(saved)) })}`;
  await tap('#clear');
  assert.ok(await storedDaily(page), '点一次不应清除');
  assert.equal(await text('#clear'), '确定清除？');
  await tap('#clear');
  assert.equal(await stored(page), '{"billiards-aim.stage":"7"}');
  assert.equal(await run(`document.getElementById('history').disabled`), true);

  const paste = (value) => run(`document.getElementById('backup-text').value = ${JSON.stringify(value)}; 0`);
  await paste('随便写的');
  await tap('#restore');
  await waitText(page, '#data-note', '没认出来。请复制完整的备份文字。');
  await paste(backup);
  await tap('#restore'); // 已有关卡进度，要再点一次
  await waitText(page, '#restore', '确定恢复？');
  assert.equal(await storedDaily(page), null);
  await tap('#restore');
  await waitText(page, '#data-note', '已恢复。');
  assert.deepEqual(await storedDaily(page), saved);
  await tap('#history');
  assert.equal(await phase(), 'today');
  assert.equal(await run(`chart.hasAttribute('hidden')`), false);

  const manifest = await run(`fetch('manifest.json').then((r) => r.json())`);
  for (const { src } of manifest.icons)
    assert.equal(await run(`createImageBitmap(await (await fetch('${src}')).blob()).then((b) => b.width)`.replace(/^(.*)$/, '(async () => $1)()')), Number(src.match(/\d+/)[0]), src);
};

/** 手感：影子、球杆、声音、静音、慢放。 */
const feel = async (page) => {
  const { run, viewport, tap, drag, shot, text, phase } = page;
  // 记下页面放了哪些声音：每种声音长度不同。
  await run(`window.played = []; const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...a) { played.push(+this.buffer.duration.toFixed(3)); return start.apply(this, a); };
    Math.random = () => 0.6; 0`);
  const heard = async () => {
    const list = await run('played.splice(0)');
    return list.map((d) => Object.keys(SOUNDS).find((k) => Math.abs(SOUNDS[k] - d) < 0.002));
  };
  const l = randomLayout(CONFIG.levels.easy, CONFIG, () => 0.6);
  const first = Math.atan2(l.object.y - l.cue.y, l.object.x - l.cue.x);
  const px = (mm) => (first - l.aimAngle + Math.asin(mm * l.cutSide / dist(l.cue, l.ghost))) / DEG / CONFIG.dragDegPerPx.coarse;

  await tap('#more');
  await tap('[data-level=easy]');
  await shot('feel-1-aim');
  assert.equal(await stickSeen(page), true, '瞄准时应有球杆');
  assert.equal(await page.pixels({ x: 408, y: 223, width: 28, height: 6 }, 'g < 70 && g > r + 10'), true, '红球下面应有影子');
  await drag(px(0));
  await tap('#confirm');
  await waitResult(page);
  assert.deepEqual((await heard()).filter((k) => k !== 'cushion'), ['strike', 'hit', 'drop'], '进球的声音');

  await tap('#retry');
  await drag(px(8));
  await tap('#confirm');
  await waitResult(page);
  const miss = await heard();
  assert.ok(miss.includes('hit') && miss.includes('cushion') && !miss.includes('drop'), `没进的声音：${miss}`);
  const before = [await text('#result-deviation'), await text('#result-detail')];
  await shot('feel-2-result');
  await tap('#slow');
  assert.equal(await phase(), 'replay');
  await sleep(950);
  await shot('feel-3-replay');
  await waitResult(page);
  assert.deepEqual([await text('#result-deviation'), await text('#result-detail')], before, '慢放不改结果');
  assert.deepEqual(await heard(), [], '慢放不出声');
  await shot('feel-4-after');

  await tap('#retry'); // 完全打空：没有碰撞可以慢放
  await drag(-l.cutSide * 200);
  await tap('#confirm');
  await waitResult(page);
  assert.equal(await run('slow.hidden'), true);
  assert.deepEqual((await heard()).filter((k) => k !== 'cushion'), ['strike']);

  await tap('#next');
  assert.equal(await text('#progress'), '入门 · 第 2 题 · 已进 1', '慢放不计数');
  await tap('#top .mute');
  assert.equal(await stored(page), '{"billiards-aim.muted":"1"}');
  await drag(px(0));
  await tap('#confirm');
  await waitResult(page);
  assert.deepEqual(await heard(), [], '静音后不应出声');
  await viewport(568, 320);
  await shot('feel-5-small');
  await tap('#next');
  await tap('#exit');
  await shot('feel-6-small-menu');
  await run('document.body.dataset.old = 1; location.reload(); 0');
  for (let i = 0; i < 100 && !(await run(`document.body?.dataset.phase === 'menu' && !document.body.dataset.old`)); i++) await sleep(100);
  assert.equal(await run(`document.querySelector('#menu .mute').getAttribute('aria-label')`), '打开声音', '静音应记住');
  await tap('#menu .mute');
  assert.equal(await stored(page), '{}');
};

/** 手指按下后滑动一点再抬起：没离开按钮就算点中一次，离开按钮不算。 */
const sloppyTaps = async ({ run, touch, tap, text, phase }) => {
  const slide = async (selector, dx, dy = 0) => {
    const [x, y] = await run(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    await touch('touchStart', [[x, y]]);
    for (let i = 1; i <= 3; i++) { await touch('touchMove', [[x + dx * i / 3, y + dy * i / 3]]); await sleep(15); }
    await touch('touchEnd', []);
    await sleep(80);
  };
  await slide('#continue', 20);
  assert.equal(await phase(), 'teach', '菜单按钮');
  await slide('#coach-action', 0, 100);
  assert.equal(await text('#coach-action'), '画出来', '滑出按钮再抬起不应触发');
  for (const want of ['下一步', '放上去', '下一步', '看示范']) { // 每次正好前进一步
    await slide('#coach-action', 20, 5);
    assert.equal(await text('#coach-action'), want);
  }
  await slide('#coach-action', -20);
  await waitText({ text }, '#coach-action', '我来试试');
  await slide('#coach-action', 20);
  assert.equal(await phase(), 'aiming');
  await slide('#view', 18);
  assert.equal(await text('#view'), '俯身');
  await slide('#exit', 20);
  assert.equal(await phase(), 'menu');
  await run(`document.getElementById('continue').focus(); 0`);
  await run(`document.getElementById('continue').click(); 0`); // 键盘和辅助功能直接发 click
  assert.equal(await phase(), 'teach');
};

const pageLock = async ({ run, viewport, touch, tap, drag, shot }) => {
  // 双指缩放和拖动后，页面不能滚动或缩放。
  await tap('#more');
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
  const sharp = (part) => Object.assign(part, { sharp: true, label: '精度测试' });
  const still = (part) => Object.assign((page) => part(page), { still: true, label: part.name || '其他' }); // 不播动画，更快
  // 耗时长的排前面；同时最多 6 个 Chrome，再多会争抢 CPU，反而更慢。
  const queue = [
    courseMiss, feel, dailyPlay, angleIntro, courseFirst, practice, contactDemo, sloppyTaps, pageLock,
    sharp(precision('stand')), sharp(precision('low')), still(smallScreen), still(courseMixed), still(contactMarks), still(dailyData),
    still(hints), still(report), still(level('medium')), still(level('hard')),
  ].filter((part) => !process.env.ONLY || (part.label ?? part.name) === process.env.ONLY);
  const parts = [];
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (queue.length) {
      const part = queue.shift(), name = part.label ?? part.name;
      running.add(name);
      parts.push(await inChrome(part));
      running.delete(name);
    }
  }));
  console.log(`浏览器检查通过：${url}`);
  console.log(`请求 ${parts.reduce((a, b) => a + b.requests, 0)} 个，外部域名 0 个，控制台报错和警告 0 个。截图在 screenshots/`);
  console.log(`各部分秒数：${parts.sort((a, b) => b.seconds - a.seconds).map((p) => `${p.name} ${p.seconds.toFixed(0)}`).join('，')}`);
} finally {
  server.close();
}
