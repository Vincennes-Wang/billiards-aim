// 每组的统计和结果文字。不依赖网页，便于测试。

export function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export const isPass = (deviation, tolerance) => Math.abs(deviation) <= tolerance;

export function summarize(trials, tolerance) {
  const abs = trials.map((t) => Math.abs(t.deviation));
  return {
    count: trials.length,
    passed: trials.filter((t) => isPass(t.deviation, tolerance)).length,
    medianAbs: median(abs),
    maxAbs: Math.max(...abs),
    medianSeconds: median(trials.map((t) => t.seconds)),
  };
}

export function formatDeviation(mm) {
  const size = Math.abs(mm).toFixed(2);
  const side = Number(size) === 0 ? '偏差' : mm > 0 ? '偏右' : '偏左';
  return `${side} ${size} 毫米`;
}

export function resultText({ viewLabel, trials, tolerance, device }) {
  const s = summarize(trials, tolerance);
  return [
    `台球瞄准测试 · ${viewLabel}`,
    `合格：${s.passed}/${s.count}（容差 ±${tolerance.toFixed(2)} 毫米）`,
    `偏差绝对值：中位数 ${s.medianAbs.toFixed(2)}，最大 ${s.maxAbs.toFixed(2)} 毫米`,
    `用时中位数：${s.medianSeconds.toFixed(1)} 秒`,
    `屏幕：${device.screen}，页面：${device.viewport}（CSS 像素）`,
    `devicePixelRatio：${device.dpr}，画布：${device.buffer}`,
    `浏览器：${device.userAgent}`,
    '每次：',
    ...trials.map((t, i) => `${i + 1}. ${formatDeviation(t.deviation)}，${t.seconds.toFixed(1)} 秒`),
  ].join('\n');
}

/**
 * 判断练习每 10 题的小结。每题只记第一次；用过提示的题不参与统计。
 * thick / thin 只数没进的球。advice 是建议的代号，文字在 main.js。
 */
export function practiceReport(questions) {
  const own = questions.filter((q) => !q.hinted);
  const missed = own.filter((q) => !q.potted);
  const count = (kind) => missed.filter((q) => q.thickness === kind).length;
  const potted = own.length - missed.length;
  const thick = count('thick'), thin = count('thin');

  let advice = 'mixed';
  if (own.length < questions.length / 2) advice = 'hinted';
  else if (potted >= own.length * 0.8) advice = 'good';
  else if (thick >= 2 && thick >= 2 * thin) advice = 'thick';
  else if (thin >= 2 && thin >= 2 * thick) advice = 'thin';

  return {
    total: questions.length, hinted: questions.length - own.length, potted, thick, thin, advice,
    medianAbs: own.length ? median(own.map((q) => Math.abs(q.deviation))) : null,
  };
}
