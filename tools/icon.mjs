// 用公式画主屏图标，不用第三方图片。运行：node tools/icon.mjs
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
/** 坐标 0–1，左上为原点。返回 [红, 绿, 蓝]。 */
function color(x, y) {
  let c = mix([38, 150, 112], [20, 92, 68], Math.hypot(x - 0.4, y - 0.3));
  const ball = (cx, cy, r, base) => {
    const shade = Math.hypot((x - cx - 0.02) / 1.25, (y - cy - r * 0.55) / 0.8) / r;
    if (shade < 1) c = mix(c, [6, 30, 22], 0.55 * (1 - shade));
    const d = Math.hypot(x - cx, y - cy) / r;
    if (d >= 1) return;
    const light = Math.max(0, 1 - Math.hypot(x - cx + r * 0.35, y - cy + r * 0.4) / (1.55 * r));
    c = mix(base.map((v) => v * 0.45), mix(base, [255, 255, 255], 0.25 * light), 0.35 + 0.65 * light ** 0.6);
  };
  ball(0.6, 0.34, 0.19, [217, 67, 47]);
  if (Math.abs(x - 0.41) < 0.011) c = [255, 230, 0];
  ball(0.41, 0.68, 0.22, [250, 245, 231]);
  return c;
}

function png(size) {
  const S = 4; // 每个像素取 4×4 个点，边缘平滑
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const sum = [0, 0, 0];
    for (let n = 0; n < S * S; n++)
      color((i + (n % S + 0.5) / S) / size, (j + (Math.floor(n / S) + 0.5) / S) / size).forEach((v, k) => { sum[k] += v; });
    sum.forEach((v, k) => { raw[j * (size * 3 + 1) + 1 + i * 3 + k] = Math.round(Math.min(255, v / (S * S))); });
  }
  const crc = (bytes) => {
    let c = -1;
    for (const b of bytes) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); }
    return ~c >>> 0;
  };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const size of [180, 512]) writeFileSync(new URL(`../icon-${size}.png`, import.meta.url), png(size));
console.log('已生成 icon-180.png 和 icon-512.png');
