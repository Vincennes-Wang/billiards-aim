// 给 index.html 引用的每个文件加内容指纹（?v=...），避免新页面配上缓存里的旧脚本。
// 改过 src/、style.css 或 vendor/ 后运行：node tools/stamp.mjs
// 模块之间的 import 不用改：import map 会把它们指向带指纹的网址。
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8');
const scripts = (dir) => readdirSync(new URL(dir, ROOT)).filter((f) => f.endsWith('.js')).sort()
  .map((f) => dir + f);
const stamped = (path) =>
  `${path}?v=${createHash('sha256').update(read(path)).digest('hex').slice(0, 10)}`;

/** 返回指纹正确的 index.html 内容。 */
export function stampedIndex() {
  const imports = Object.fromEntries(
    [...scripts('src/'), ...scripts('vendor/three/')].map((p) => [`./${p}`, `./${stamped(p)}`]),
  );
  return read('index.html')
    .replace(/(<script type="importmap">)[\s\S]*?(<\/script>)/,
      (_, open, close) => `${open}\n${JSON.stringify({ imports }, null, 2)}\n${close}`)
    .replace(/href="style\.css[^"]*"/, `href="${stamped('style.css')}"`)
    .replace(/src="src\/main\.js[^"]*"/, `src="${stamped('src/main.js')}"`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(new URL('index.html', ROOT), stampedIndex());
  console.log('index.html 的文件指纹已更新');
}
