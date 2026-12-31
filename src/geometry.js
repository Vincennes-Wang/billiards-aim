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

/**
 * 角袋袋口中心。袋口线与 45° 轴线垂直，宽 w 时离台角 w/2。
 * 45° 进袋时，一个角袋只放得下一种切向，所以左切、右切各用一个角袋。
 */
export function cornerPocket(cutSide, config) {
  const inset = (config.pocket.cornerWidth / 2) * Math.SQRT1_2;
  return { x: inset, y: cutSide === LEFT ? inset : config.table.width - inset };
}

export function makeLayout(cutSide, config) {
  const { cutAngleDeg, objectToPocket, cueToGhost } = config.layout;
  const pocket = cornerPocket(cutSide, config);
  const axis = (cutSide === LEFT ? 45 : -45) * DEG; // 袋口指向台内的方向
  const object = move(pocket, axis, objectToPocket);
  const ghost = ghostPosition(object, pocket, config.ballDiameter);
  const cue = cuePosition({
    ghost, object, cutAngle: cutAngleDeg * DEG, cutSide, distance: cueToGhost,
  });
  return { cutSide, pocket, object, ghost, cue, aimAngle: angleFromTo(cue, ghost) };
}

export function isOnTable(ball, config) {
  const r = config.ballDiameter / 2;
  return ball.x >= r && ball.x <= config.table.length - r
    && ball.y >= r && ball.y <= config.table.width - r;
}

/** 瞄准线允许偏离假想球中心多少毫米，目标球仍能进袋。假设正对袋口。 */
export function aimTolerance(config) {
  const { cutAngleDeg, objectToPocket } = config.layout;
  const margin = (config.pocket.cornerWidth - config.ballDiameter) / 2;
  const maxObjectAngle = Math.atan(margin / objectToPocket);
  return config.ballDiameter * Math.cos(cutAngleDeg * DEG) * Math.sin(maxObjectAngle);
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
