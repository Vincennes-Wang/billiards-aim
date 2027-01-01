// 镜头位置。不依赖 Three.js，方便测试“画面里看起来是什么样”。坐标：台面 x、y，高度 z。
import { DEG, verticalFov } from './geometry.js';

const mix = (a, b, k) => a + (b - a) * k;
const mix3 = (a, b, k) => ({ x: mix(a.x, b.x, k), y: mix(a.y, b.y, k), z: mix(a.z, b.z, k) });
const UP = { x: 0, y: 0, z: 1 };

/**
 * view 有四种：
 * - 普通：在母球后方，朝瞄准方向看。nearGhost 为真时移到假想球旁边（慢放用）。
 * - top：假想球正上方，瞄准方向朝上。
 * - behind：红球后方，正对袋口。
 * - { from, to, k }：两个镜头之间；around 为真时绕着红球走，不从球上穿过。
 */
export function cameraPose(view, layout, aim, aspect, config) {
  const r = config.ballDiameter / 2;
  const { cue, object, ghost, pocket } = layout;
  const ray = (p, angle, d, z) => ({ x: p.x + d * Math.cos(angle), y: p.y + d * Math.sin(angle), z });

  if (view.from) {
    const a = cameraPose(view.from, layout, aim, aspect, config);
    const b = cameraPose(view.to, layout, aim, aspect, config);
    const pose = {
      position: mix3(a.position, b.position, view.k), target: mix3(a.target, b.target, view.k),
      up: mix3(a.up, b.up, view.k), fov: mix(a.fov, b.fov, view.k),
    };
    if (view.around) {
      const polar = ({ x, y }) => [Math.hypot(x - object.x, y - object.y), Math.atan2(y - object.y, x - object.x)];
      const [ra, ta] = polar(a.position), [rb, tb] = polar(b.position);
      const turn = Math.atan2(Math.sin(tb - ta), Math.cos(tb - ta));
      pose.position = ray(object, ta + turn * view.k, mix(ra, rb, view.k), pose.position.z);
    }
    return pose;
  }
  if (view.top) return {
    position: ray(ghost, aim, view.ahead, view.height), target: ray(ghost, aim, view.ahead, r),
    up: { x: Math.cos(aim), y: Math.sin(aim), z: 0 }, fov: 2 * Math.atan(view.span / 2 / view.height) / DEG,
  };
  const fov = verticalFov(view.hfovDeg, aspect);
  if (view.behind) {
    const toPocket = Math.atan2(pocket.y - object.y, pocket.x - object.x);
    return { position: ray(object, toPocket, -view.behind, view.height), target: { ...object, z: r }, up: UP, fov };
  }
  // 始终在瞄准线上，画面正中的黄线才准。nearGhost：从瞄准线上离假想球最近的一点算起。
  const start = view.nearGhost ? (ghost.x - cue.x) * Math.cos(aim) + (ghost.y - cue.y) * Math.sin(aim) : 0;
  return {
    position: ray(cue, aim, start - view.back, view.height), target: ray(cue, aim, start + view.lookAhead, r), up: UP, fov,
  };
}
