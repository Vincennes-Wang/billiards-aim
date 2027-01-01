// 击球动画的公式。不依赖 Three.js。直线运动，不模拟旋转和反弹。
import { DEG, cushionDistance, dist, isPotted, strike } from './geometry.js';

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const along = (p, angle, d) => ({ x: p.x + d * Math.cos(angle), y: p.y + d * Math.sin(angle) });

/** 球以 speed 滚出去并逐渐减速：最多滚 free 毫米；先碰到库边就停在库边（那时还剩四分之一的速度）。 */
function roll(from, angle, speed, free, config) {
  const limit = cushionDistance(from, angle, config);
  const cushion = limit < free;
  const distance = Math.max(0, Math.min(limit, free));
  const brake = cushion ? 0.6 : 1;
  const time = distance ? (1 + brake) * distance / speed : 0;
  return {
    time, cushion, end: along(from, angle, distance),
    at: (t) => {
      const u = time ? clamp01(t / time) : 1;
      return along(from, angle, distance * u * (1 + brake - brake * u));
    },
  };
}

/** 球杆离母球的距离：先后拉，再加速击出，打完往前送一点，然后收走（null）。 */
function stickGap(t, config) {
  const { backTime, strikeTime } = config.motion;
  const { rest, pull, follow } = config.stick;
  const ease = (k) => k * k * (3 - 2 * k);
  if (t < backTime) return rest + (pull - rest) * ease(clamp01(t / backTime));
  const u = (t - backTime) / strikeTime;
  if (u < 1) return pull * (1 - u * u);
  const after = t - backTime - strikeTime;
  return after < 0.25 ? -follow * clamp01(after / 0.1) : null;
}

/**
 * 算出一杆的全过程：出杆 → 母球匀速走到碰撞点 → 目标球进袋或减速停下，母球沿切线滑开一小段。
 * at(t) 返回 t 秒时的位置；drop 从 0 到 1 表示落袋；stick 是球杆离母球的距离，null 表示收走了。
 * events 是要发声的时刻，strength 从 0 到 1。
 */
export function planShot(layout, aimAngle, config) {
  const { backTime, strikeTime, cueSpeed, minObjectSpeed, maxLegTime, dropTime, cueSlide } = config.motion;
  const { cue, object, pocket } = layout;
  const hit = strike(cue, object, aimAngle, config.ballDiameter);
  const potted = isPotted(layout, hit, config);
  const start = backTime + strikeTime; // 球杆碰到母球的时刻
  const freeRoll = (speed) => speed * maxLegTime / 2; // 减速到停要 maxLegTime 秒
  const events = [{ time: start, kind: 'strike', strength: 0.6 }];
  const cushionSound = (path, from, speed) => {
    if (path.cushion) events.push({ time: from + path.time, kind: 'cushion', strength: speed / cueSpeed });
  };

  if (!hit) {
    const path = roll(cue, aimAngle, cueSpeed, freeRoll(cueSpeed), config);
    cushionSound(path, start, cueSpeed);
    return {
      hit, potted, end: object, events, hitTime: null, duration: start + path.time,
      at: (t) => ({ cue: path.at(t - start), object, drop: 0, stick: stickGap(t, config) }),
    };
  }

  const reach = dist(cue, hit.contact);
  const legTime = Math.min(reach / cueSpeed, maxLegTime);
  const hitTime = start + legTime;
  const cut = hit.objectAngle - aimAngle;
  events.push({ time: hitTime, kind: 'hit', strength: Math.cos(cut) }); // 碰得越正越响

  // 碰撞后目标球速度 = 母球速度 × cos(切角)。擦得很薄时设下限，免得等太久。
  const speed = Math.max(cueSpeed * Math.cos(cut), minObjectSpeed);
  let objectPath;
  if (potted) {
    const distance = dist(object, pocket) + config.pocket.cornerWidth / 3; // 越过袋口线再落下
    const time = Math.min(distance / speed, maxLegTime);
    objectPath = {
      time, end: along(object, hit.objectAngle, distance),
      at: (t) => along(object, hit.objectAngle, distance * clamp01(t / time)),
    };
    events.push({ time: hitTime + time, kind: 'drop', strength: speed / cueSpeed });
  } else {
    objectPath = roll(object, hit.objectAngle, speed, freeRoll(speed), config);
    cushionSound(objectPath, hitTime, speed);
  }

  // 母球剩下的速度 = 母球速度 × sin(切角)，方向与目标球垂直。滑多远是简化的，不用来判断走位。
  const side = Math.abs(Math.sin(cut));
  const cuePath = roll(
    hit.contact, hit.objectAngle - Math.sign(Math.sin(cut)) * Math.PI / 2, cueSpeed * side, cueSlide * side, config,
  );
  cushionSound(cuePath, hitTime, cueSpeed * side);
  events.sort((a, b) => a.time - b.time);

  return {
    hit, potted, end: objectPath.end, events, hitTime,
    duration: hitTime + Math.max(objectPath.time + (potted ? dropTime : 0), cuePath.time),
    at: (t) => ({
      cue: t < hitTime ? along(cue, aimAngle, reach * clamp01((t - start) / legTime)) : cuePath.at(t - hitTime),
      object: objectPath.at(t - hitTime),
      drop: potted ? clamp01((t - hitTime - objectPath.time) / dropTime) : 0,
      stick: stickGap(t, config),
    }),
  };
}

/** 慢放：只放碰撞前后，碰到的瞬间停一下。at(t) 是慢放第 t 秒对应的画面。 */
export function planReplay(shot, config) {
  const { speed, before, after, hold } = config.replay;
  const { backTime, strikeTime } = config.motion;
  const from = Math.max(shot.hitTime - before, backTime + strikeTime);
  const lead = (shot.hitTime - from) / speed;
  return {
    seconds: lead + hold + after / speed,
    at: (t) => ({
      ...shot.at(t < lead ? from + t * speed : shot.hitTime + Math.max(0, t - lead - hold) * speed),
      stick: null,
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
