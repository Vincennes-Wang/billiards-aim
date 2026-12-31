import test from 'node:test';
import assert from 'node:assert/strict';
import { median, summarize, formatDeviation, resultText } from '../src/session.js';

const trials = [
  { deviation: 0.5, seconds: 10 },
  { deviation: -0.689, seconds: 20 },
  { deviation: -0.7, seconds: 12 },
  { deviation: 2, seconds: 14 },
];

test('中位数：奇数个、偶数个、不改动原数组', () => {
  const a = [3, 1, 2];
  assert.equal(median(a), 2);
  assert.deepEqual(a, [3, 1, 2]);
  assert.equal(median([4, 1, 3, 2]), 2.5);
});

test('统计用偏差绝对值，左右都按容差判断', () => {
  const s = summarize(trials, 0.6892);
  assert.equal(s.passed, 2);
  assert.ok(Math.abs(s.medianAbs - 0.6945) < 1e-9);
  assert.equal(s.maxAbs, 2);
  assert.equal(s.medianSeconds, 13);
});

test('偏差文字带左右方向', () => {
  assert.equal(formatDeviation(0.123), '偏右 0.12 毫米');
  assert.equal(formatDeviation(-1.5), '偏左 1.50 毫米');
  assert.equal(formatDeviation(0.001), '偏差 0.00 毫米');
});

test('复制文字包含屏幕尺寸、devicePixelRatio 和统计', () => {
  const text = resultText({
    viewLabel: '俯身 6°', trials, tolerance: 0.6892,
    device: { screen: '390×844', viewport: '844×390', dpr: 3, buffer: '2532×1170', userAgent: 'UA' },
  });
  for (const part of ['俯身 6°', '390×844', 'devicePixelRatio：3', '2/4', 'UA'])
    assert.ok(text.includes(part), part);
});
