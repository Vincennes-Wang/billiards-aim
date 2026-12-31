import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import {
  DEG, LEFT, RIGHT, ghostPosition, cuePosition, cornerPocket, makeLayout,
  aimTolerance, aimDeviation, initialAim, verticalFov, dist, isOnTable,
} from '../src/geometry.js';

const near = (actual, expected, eps = 1e-6, msg = '') =>
  assert.ok(Math.abs(actual - expected) <= eps, `${msg} 实际 ${actual}，期望 ${expected}`);

// 手算基准：目标球在原点，袋口在正上方，假想球必在正下方 57.15 毫米。
// 右切 = 目标球往击球方向的右边走，所以母球从右下方来。
const object = { x: 0, y: 0 };
const pocket = { x: 0, y: 1000 };
const S30 = 500, C30 = 866.0254038, S45 = 707.1067812;
const cases = [
  [0, RIGHT, 0, -1057.15],
  [0, LEFT, 0, -1057.15],
  [30, RIGHT, S30, -57.15 - C30],
  [30, LEFT, -S30, -57.15 - C30],
  [45, RIGHT, S45, -57.15 - S45],
  [45, LEFT, -S45, -57.15 - S45],
];

for (const [cut, side, cueX, cueY] of cases) {
  const name = `切角 ${cut}°，${side === RIGHT ? '右' : '左'}切`;
  test(`${name}：假想球和母球位置`, () => {
    const ghost = ghostPosition(object, pocket, 57.15);
    near(ghost.x, 0);
    near(ghost.y, -57.15);
    const cue = cuePosition({ ghost, object, cutAngle: cut * DEG, cutSide: side, distance: 1000 });
    near(cue.x, cueX, 1e-5, '母球 x');
    near(cue.y, cueY, 1e-5, '母球 y');
  });

  test(`${name}：球局里两球相切，切角和方向正确`, () => {
    const l = makeLayout(side, { ...CONFIG, layout: { ...CONFIG.layout, cutAngleDeg: cut } });
    near(dist(l.ghost, l.object), CONFIG.ballDiameter, 1e-9);
    const aim = { x: l.ghost.x - l.cue.x, y: l.ghost.y - l.cue.y };
    const go = { x: l.pocket.x - l.object.x, y: l.pocket.y - l.object.y };
    const cross = aim.x * go.y - aim.y * go.x; // 正 = 目标球往左走
    const dot = aim.x * go.x + aim.y * go.y;
    near(Math.atan2(Math.abs(cross), dot), cut * DEG, 1e-9);
    if (cut > 0) assert.equal(Math.sign(cross), side === LEFT ? 1 : -1);
  });
}

for (const side of [LEFT, RIGHT]) {
  const l = makeLayout(side, CONFIG);

  test(`阶段 0 球局（${side === LEFT ? '左' : '右'}切）：距离正确，球都在台面内`, () => {
    near(dist(l.object, l.pocket), 1000, 1e-9);
    near(dist(l.cue, l.ghost), 1000, 1e-9);
    for (const b of [l.cue, l.object, l.ghost]) assert.ok(isOnTable(b, CONFIG));
  });

  test(`偏差（${side === LEFT ? '左' : '右'}切）：正确为 0，偏右为正，偏左为负`, () => {
    near(aimDeviation(l.cue, l.ghost, l.aimAngle), 0, 1e-9);
    const right = aimDeviation(l.cue, l.ghost, l.aimAngle - 1 * DEG); // 顺时针 = 右
    const left = aimDeviation(l.cue, l.ghost, l.aimAngle + 1 * DEG);
    near(right, 17.4524064, 1e-6);
    near(left, -17.4524064, 1e-6);
  });
}

test('容差公式：约 0.69 毫米，且随袋宽变化', () => {
  near(aimTolerance(CONFIG), 0.69, 0.002);
  const wider = { ...CONFIG, pocket: { ...CONFIG.pocket, cornerWidth: 95 } };
  assert.ok(aimTolerance(wider) > aimTolerance(CONFIG));
});

test('袋口中心在角袋轴线上，离台角半个袋宽', () => {
  const p = cornerPocket(LEFT, CONFIG);
  near(Math.hypot(p.x, p.y), 42.5, 1e-9);
  near(p.x, p.y, 1e-9);
});

test('初始瞄准偏离 2°–5°，左右都会出现', () => {
  const seen = new Set();
  for (const sign of [0, 0.999]) for (const mag of [0, 0.5, 0.999999]) {
    const values = [sign, mag];
    const off = (initialAim(1, CONFIG, () => values.shift()) - 1) / DEG;
    assert.ok(Math.abs(off) >= 2 - 1e-9 && Math.abs(off) <= 5 + 1e-9);
    seen.add(Math.sign(off));
  }
  assert.equal(seen.size, 2);
});

test('水平视场换算成垂直视场', () => {
  near(verticalFov(90, 2), 2 * Math.atan(0.5) / DEG, 1e-9);
  near(verticalFov(50, 1), 50, 1e-9);
});
