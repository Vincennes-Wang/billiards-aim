// 纯几何计算，不依赖 Three.js。单位：毫米、弧度。
// 坐标：俯视台面，x 沿长边，y 沿短边；角度从 +x 逆时针为正。
// 因此“向右转”= 角度减小。

export const DEG = Math.PI / 180;
export const LEFT = -1; // 左切：目标球往击球方向的左边走
export const RIGHT = 1;

export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const angleFromTo = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
const move = (p, angle, d) => ({ x: p.x + d * Math.cos(angle), y: p.y + d * Math.sin(angle) });

/** 假想球：袋口→目标球的延长线上，与目标球相切。 */
export function ghostPosition(object, pocket, ballDiameter) {
  return move(object, angleFromTo(pocket, object), ballDiameter);
}

/** 母球：从这里瞄准假想球中心，切角正好是 cutAngle。 */
export function cuePosition({ ghost, object, cutAngle, cutSide, distance }) {
  const aimAngle = angleFromTo(ghost, object) + cutSide * cutAngle;
  return move(ghost, aimAngle, -distance);
}

/** 进球线：从袋口穿过目标球和假想球的中心，再向后延长两个球径。 */
export function potLine({ pocket, object, ghost }, config) {
  return { from: pocket, to: move(ghost, angleFromTo(pocket, object), 2 * config.ballDiameter) };
}

const cornerAxis = (corner) => (corner === LEFT ? 45 : -45) * DEG; // 袋口指向台内的方向

/** 角袋袋口中心。袋口线与 45° 轴线垂直，宽 w 时离台角 w/2。LEFT、RIGHT 各指一个角袋。 */
export function cornerPocket(corner, config) {
  const inset = (config.pocket.cornerWidth / 2) * Math.SQRT1_2;
  return { x: inset, y: corner === LEFT ? inset : config.table.width - inset };
}

/** 按参数摆球。offAxis：进袋方向偏离袋口轴线的角度。 */
export function buildLayout(
  { corner, cutSide, cutAngle, offAxis, objectToPocket, cueToGhost }, config,
) {
  const pocket = cornerPocket(corner, config);
  const object = move(pocket, cornerAxis(corner) + offAxis, objectToPocket);
  const ghost = ghostPosition(object, pocket, config.ballDiameter);
  const cue = cuePosition({ ghost, object, cutAngle, cutSide, distance: cueToGhost });
  return {
    corner, cutSide, cutAngle, offAxis, pocket, object, ghost, cue,
    aimAngle: angleFromTo(cue, ghost),
  };
}

/** 精度测试的固定球局。正对袋口时，一个角袋只放得下一种切向，所以左右切各用一个角袋。 */
export function makeLayout(cutSide, config) {
  const { cutAngleDeg, objectToPocket, cueToGhost } = config.layout;
  return buildLayout({
    corner: cutSide, cutSide, cutAngle: cutAngleDeg * DEG, offAxis: 0, objectToPocket, cueToGhost,
  }, config);
}

/** 在范围内随机摆球，放不进台面就重抽。 */
export function randomLayout(level, config, random = Math.random) {
  const pick = ([min, max]) => min + (max - min) * random();
  const side = () => (random() < 0.5 ? LEFT : RIGHT);
  for (let i = 0; i < 1000; i++) {
    const layout = buildLayout({
      corner: side(),
      cutSide: side(),
      cutAngle: pick(level.cutAngleDeg) * DEG,
      offAxis: pick([-level.offAxisDeg, level.offAxisDeg]) * DEG,
      objectToPocket: pick(level.objectToPocket),
      cueToGhost: pick(level.cueToGhost),
    }, config);
    if ([layout.cue, layout.object, layout.ghost].every((b) => isOnTable(b, config))) return layout;
  }
  throw new Error('球局参数放不进台面，请检查 config.js');
}

export function isOnTable(ball, config) {
  const r = config.ballDiameter / 2;
  return ball.x >= r && ball.x <= config.table.length - r
    && ball.y >= r && ball.y <= config.table.width - r;
}

/** 球心偏离袋口中心多少毫米仍能进。进袋方向越斜，有效袋口越窄。 */
const pocketMargin = (offAxis, config) =>
  (config.pocket.cornerWidth * Math.cos(offAxis) - config.ballDiameter) / 2;

/** 瞄准线允许偏离假想球中心多少毫米，目标球仍能进袋（近似，误差在 6% 内）。 */
export function layoutTolerance(layout, config) {
  const maxObjectAngle = Math.atan(
    pocketMargin(layout.offAxis, config) / dist(layout.object, layout.pocket),
  );
  return config.ballDiameter * Math.cos(layout.cutAngle) * Math.sin(maxObjectAngle);
}

/** 精度测试固定球局的容差。 */
export const aimTolerance = (config) => layoutTolerance(makeLayout(LEFT, config), config);

/**
 * 母球沿 aimAngle 直线走，碰到目标球时的位置和目标球的去向。碰不到返回 null。
 * 不计摩擦：目标球沿两球心连线走。
 */
export function strike(cue, object, aimAngle, ballDiameter) {
  const dx = object.x - cue.x, dy = object.y - cue.y;
  const along = dx * Math.cos(aimAngle) + dy * Math.sin(aimAngle);
  const across = dx * Math.sin(aimAngle) - dy * Math.cos(aimAngle); // 正 = 目标球在右
  if (along <= 0 || Math.abs(across) >= ballDiameter) return null;
  const contact = move(cue, aimAngle, along - Math.sqrt(ballDiameter ** 2 - across ** 2));
  return { contact, objectAngle: angleFromTo(contact, object) };
}

/** 目标球的路线能否整颗通过袋口。 */
export function isPotted(layout, hit, config) {
  if (!hit) return false;
  const { object, pocket, corner } = layout;
  const dx = pocket.x - object.x, dy = pocket.y - object.y;
  const c = Math.cos(hit.objectAngle), s = Math.sin(hit.objectAngle);
  if (dx * c + dy * s <= 0) return false;
  const miss = Math.abs(dx * s - dy * c);
  const offAxis = hit.objectAngle - (cornerAxis(corner) + Math.PI);
  return miss <= pocketMargin(offAxis, config);
}

/** 从 ball 沿 angle 走多远碰到库边（球心离库边半个球径）。 */
export function cushionDistance(ball, angle, config) {
  const r = config.ballDiameter / 2;
  const limit = (p, v, size) => (v > 1e-12 ? (size - r - p) / v : v < -1e-12 ? (r - p) / v : Infinity);
  return Math.min(
    limit(ball.x, Math.cos(angle), config.table.length),
    limit(ball.y, Math.sin(angle), config.table.width),
  );
}

/** 厚度：从瞄准方向看，目标球被盖住的宽度比例。0° 为 1（全厚），30° 为 1/2。 */
export const coverage = (cutAngle) => 1 - Math.sin(cutAngle);

const EIGHTHS = ['1/8', '1/8', '1/4', '3/8', '1/2', '5/8', '3/4', '7/8'];
/** 取最接近的八分之几。 */
export function coverageLabel(cutAngle) {
  const n = Math.round(coverage(cutAngle) * 8);
  return n >= 8 ? '全厚' : ` ${EIGHTHS[n]} 厚`; // 数字前留空格，可直接接在“应打”后面
}

/** 偏差的含义：thick 打厚、thin 打薄；切角小于 1° 时只分 left / right。 */
export function hitThickness(layout, deviation) {
  if (layout.cutAngle < DEG) return deviation > 0 ? 'right' : 'left';
  return deviation * layout.cutSide > 0 ? 'thick' : 'thin';
}

/** 瞄准线到假想球中心的垂直距离。正 = 瞄准线偏右，负 = 偏左。 */
export function aimDeviation(cue, ghost, aimAngle) {
  return (cue.x - ghost.x) * Math.sin(aimAngle) - (cue.y - ghost.y) * Math.cos(aimAngle);
}

/** 随机偏离正确方向 min–max 度，左右各半。 */
export function initialAim(correctAngle, config, random = Math.random) {
  const sign = random() < 0.5 ? -1 : 1;
  const { min, max } = config.startErrorDeg;
  return correctAngle + sign * (min + (max - min) * random()) * DEG;
}

/** Three.js 的 camera.fov 是垂直视场（度）。aspect = 宽 / 高。 */
export function verticalFov(horizontalDeg, aspect) {
  return 2 * Math.atan(Math.tan((horizontalDeg / 2) * DEG) / aspect) / DEG;
}
