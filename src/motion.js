// 击球动画的公式。不依赖 Three.js。匀速直线，不模拟摩擦和反弹。
import { DEG, cushionDistance, dist, isPotted, strike } from './geometry.js';

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const along = (p, angle, d) => ({ x: p.x + d * Math.cos(angle), y: p.y + d * Math.sin(angle) });
const between = (a, b, k) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });

/**
 * 算出一杆的全过程。母球走到碰撞点停下，目标球沿直线进袋，或停在库边。
 * at(t) 返回 t 秒时的位置；drop 从 0 到 1 表示落袋。
 */
export function planShot(layout, aimAngle, config) {
  const { cueSpeed, minObjectSpeed, maxLegTime, dropTime } = config.motion;
  const { cue, object, pocket } = layout;
  const hit = strike(cue, object, aimAngle, config.ballDiameter);
  const potted = isPotted(layout, hit, config);

  const cueEnd = hit ? hit.contact : along(cue, aimAngle, cushionDistance(cue, aimAngle, config));
  const hitTime = Math.min(dist(cue, cueEnd) / cueSpeed, maxLegTime);

  let end = object;
  let rollTime = 0;
  if (hit) {
    const distance = potted
      ? dist(object, pocket) + config.pocket.cornerWidth / 3 // 越过袋口线再落下
      : cushionDistance(object, hit.objectAngle, config);
    end = along(object, hit.objectAngle, distance);
    // 碰撞后目标球速度 = 母球速度 × cos(切角)。擦得很薄时设下限，免得等太久。
    const speed = Math.max(cueSpeed * Math.cos(hit.objectAngle - aimAngle), minObjectSpeed);
    rollTime = Math.min(distance / speed, maxLegTime);
  }
  const duration = hitTime + rollTime + (potted ? dropTime : 0);

  return {
    hit, potted, end, hitTime, duration,
    at: (t) => ({
      cue: between(cue, cueEnd, hitTime ? clamp01(t / hitTime) : 1),
      object: between(object, end, rollTime ? clamp01((t - hitTime) / rollTime) : 0),
      drop: potted ? clamp01((t - hitTime - rollTime) / dropTime) : 0,
    }),
  };
}

/** 袋口是否在画面的左右范围内（两边各留 1.5°）。 */
export function pocketInView(layout, aimAngle, view) {
  const dx = layout.pocket.x - layout.cue.x, dy = layout.pocket.y - layout.cue.y;
  const ahead = dx * Math.cos(aimAngle) + dy * Math.sin(aimAngle) + view.back;
  const side = dx * Math.sin(aimAngle) - dy * Math.cos(aimAngle);
  return ahead > 0 && Math.atan2(Math.abs(side), ahead) < (view.hfovDeg / 2 - 1.5) * DEG;
}
