import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { stampedIndex } from '../tools/stamp.mjs';

const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('index.html 的文件指纹是最新的', () => {
  assert.ok(index === stampedIndex(), '指纹过期，请运行：node tools/stamp.mjs');
});

test('每个模块都在 import map 里', () => {
  const { imports } = JSON.parse(index.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
  for (const dir of ['src/', 'vendor/three/'])
    for (const f of readdirSync(new URL(`../${dir}`, import.meta.url)).filter((n) => n.endsWith('.js')))
      assert.match(imports[`./${dir}${f}`] ?? '', /\?v=[0-9a-f]{10}$/, dir + f);
});
