// 用 CDP 直连 headless Chrome 检查页面，不加 npm 依赖。
// 用法：node tests/browser.mjs [网址]   不给网址时自己起本地服务器。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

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

  await mkdir(SHOTS, { recursive: true });
  for (const d of ['Page', 'Runtime', 'Log', 'Network']) await send(`${d}.enable`);
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await viewport(844, 390);
  await send('Page.navigate', { url });
  for (let i = 0; i < 100 && !(await run(`document.body?.dataset.phase === 'menu'`)); i++) await sleep(100);
  assert.equal(await phase(), 'menu', `页面没有启动：${problems.join('\n')}`);
  await shot('0-menu');
  assert.deepEqual(await run(`[stage.width, stage.height]`), [2532, 1170], '画布应为完整物理像素');

  // 固定随机数：右切，初始瞄准偏左 3.8°。加载后再改，避免影响 Three.js 初始化。
  await run('Math.random = () => 0.6; 0');
  const start = -1000 * Math.sin(3.8 * Math.PI / 180);

  for (const key of ['stand', 'low12', 'low6']) {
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

    if (key === 'low6') {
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
      if (key === 'low6' && i === 4) { // 作废后应回到初始偏差
        await tap('#confirm');
        near(await deviation(), start, 0.01, '竖屏作废后重新开始');
      } else {
        await drag(38);
        await tap('#confirm');
      }
      await tap('#next');
    }
    assert.equal(await phase(), 'summary');
    const passed = key === 'low6' ? 7 : 8;
    assert.ok((await text('#summary-title')).includes(`${passed}/10`), await text('#summary-title'));
    const copied = await run(`document.getElementById('copy-text').value`);
    assert.ok(copied.includes('devicePixelRatio：3') && copied.includes('844×390'));
    await shot(`${key}-5-summary`);
    if (key === 'low6') console.log(copied, '\n');
    await tap('#copy');
    assert.equal(await text('#copy'), '已复制');
    await tap('#again');
  }

  // 双指缩放和拖动后，页面不能滚动或缩放。
  await tap('[data-view=low12]');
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

  const origin = new URL(url).origin;
  const external = requests.filter((u) => /^(https?|wss?):/.test(u) && new URL(u).origin !== origin);
  assert.deepEqual(external, [], '不应请求外部域名');
  assert.deepEqual(problems, [], '控制台不应有报错或警告');
  console.log(`浏览器检查通过：${url}`);
  console.log(`请求 ${requests.length} 个，外部域名 0 个，控制台报错和警告 0 个。截图在 screenshots/`);
} finally {
  ws?.close();
  chrome.removeAllListeners('exit');
  const gone = new Promise((r) => chrome.once('exit', r));
  chrome.kill();
  await Promise.race([gone, sleep(3000)]);
  server.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
