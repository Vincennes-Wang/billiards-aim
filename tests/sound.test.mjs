import test from 'node:test';
import assert from 'node:assert/strict';
import { SOUNDS, generate, loadMuted, saveMuted } from '../src/sound.js';

const RATE = 48000;
const loudness = (w) => Math.sqrt(w.reduce((a, v) => a + v * v, 0) / w.length);
/** 平均每秒穿过 0 多少次：越大声音越尖。 */
const pitch = (w) => w.reduce((n, v, i) => n + (i > 0 && v * w[i - 1] < 0 ? 1 : 0), 0) / (w.length / RATE);

test('四种声音：长度对，不破音，开头不静，结尾收干净', () => {
  assert.deepEqual(Object.keys(SOUNDS), ['strike', 'hit', 'cushion', 'drop']);
  assert.equal(new Set(Object.values(SOUNDS)).size, 4, '长度各不相同');
  for (const kind of Object.keys(SOUNDS)) {
    const w = generate(kind, RATE);
    assert.equal(w.length, Math.round(SOUNDS[kind] * RATE));
    const peak = w.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
    assert.ok(peak > 0.3 && peak <= 1, `${kind} 峰值 ${peak}`);
    assert.ok(w.filter((v) => Math.abs(v) === 1).length < 5, `${kind} 破音`);
    assert.ok(loudness(w.subarray(0, 480)) > 0.05, `${kind} 开头太轻，会像慢半拍`);
    assert.ok(Math.abs(w.at(-1)) < 1e-6, `${kind} 结尾有杂音`);
  }
});

test('碰球声最尖，库边和落袋低沉', () => {
  const p = Object.fromEntries(Object.keys(SOUNDS).map((k) => [k, pitch(generate(k, RATE).subarray(0, 1400))]));
  assert.ok(p.hit > 2 * p.strike && p.strike > p.cushion && p.strike > p.drop, JSON.stringify(p));
});

test('静音记在本机，只在静音时存；存储不可用时当作有声', () => {
  const data = new Map();
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) };
  assert.equal(loadMuted(storage), false);
  saveMuted(true, storage);
  assert.equal(loadMuted(storage), true);
  saveMuted(false, storage);
  assert.equal(data.size, 0);
  const broken = { getItem() { throw new Error(); }, setItem() { throw new Error(); }, removeItem() { throw new Error(); } };
  assert.equal(loadMuted(broken), false);
  saveMuted(true, broken);
});
