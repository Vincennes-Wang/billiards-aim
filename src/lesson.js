// 第 1 关开头讲进球线和假想球，第 2 关开头讲角度，第 7 关教看接触点。流程在 main.js。
import { DEG, RIGHT, buildLayout } from './geometry.js';

/** 示范球局：切角 30°，进球线和瞄准方向差别明显。 */
export const lessonLayout = (config) => buildLayout({
  corner: RIGHT, cutSide: RIGHT, cutAngle: 30 * DEG, offAxis: 0, objectToPocket: 400, cueToGhost: 700,
}, config);

// hint：点按钮后显示的提示。1 进球线，2 再加假想球。
export const LESSON = [
  {
    hint: 1,
    ask: '红球要进右边的袋，必须沿一条直线滚过去。这条线在哪里？',
    action: '画出来',
    done: '这是进球线：从袋口出发，穿过红球中心，再向后延长。',
  },
  {
    hint: 2,
    ask: '白球要从进球线的后端撞上红球。相撞那一刻，白球在哪里？',
    action: '放上去',
    done: '这叫假想球。瞄准就是让白球走到这里。真打球时看不见它，下面学怎么找。',
  },
];

/** 看角度的示范球局：30°，袋口在右。 */
export const angleLayout = (config) => buildLayout({
  corner: RIGHT, cutSide: RIGHT, cutAngle: 30 * DEG, offAxis: 0, objectToPocket: 150, cueToGhost: 140,
}, config);

// clock：点按钮后显示什么。1 两条线，2 再加钟面。
export const ANGLE_LESSON = [
  {
    clock: 1,
    ask: '从上往下看。红球要拐弯，拐多少度看两条线的夹角。是哪两条线？',
    action: '画出来',
    done: '黄线：白球走向假想球。蓝线：红球进袋。它们在假想球中心相交。',
  },
  {
    clock: 2,
    ask: '没有量角器，怎么看出夹角有多大？',
    action: '放上钟面',
    done: '钟面中心放在假想球上，黄线指 12 点。蓝线指 1 点，就是 30°。',
  },
  {
    clock: 2,
    ask: '半小时 15°，一小时 30°，一个半小时 45°，两小时 60°。袋口在左边，就往 11 点、10 点数。',
    action: '要注意什么',
    done: '一定从假想球开始量。用白球到红球的连线来量，角度会看小。',
  },
  {
    clock: 2, lower: true, // 镜头从俯视降到俯身，钟面留在桌上
    ask: '刚才是从上往下看。打球时要俯身，钟面会变成什么样？',
    action: '放低镜头',
    done: '钟面压扁了，直接估度数很难。先记住每种角度瞄哪里，第 7 关教不用估度数的办法。',
  },
];

/** 第 7 关示范：30°，袋口在右。 */
export const contactLayout = (config) => buildLayout({
  corner: RIGHT, cutSide: RIGHT, cutAngle: 30 * DEG, offAxis: 0, objectToPocket: 150, cueToGhost: 375,
}, config);

/** 第 7 关远近对比：15°，只改变白球的距离。 */
export const NEAR = 250, FAR = 1000;
export const farLayout = (distance, config) => buildLayout({
  corner: RIGHT, cutSide: RIGHT, cutAngle: 15 * DEG, offAxis: 0, objectToPocket: 150, cueToGhost: distance,
}, config);

export const CONTACT_LESSON = {
  behind: '正对袋口看，红球离你最近的这一点叫接触点，白球要撞在这里。记住它。',
  back: '粉点还在原处。它离红球中心多远，瞄点就离中心两倍远。',
  double: '第一段到粉点，第二段一样长，末端就是瞄点。不用知道度数。',
  far: '白球离得远近不同，看起来也不同。看桌上两条线的夹角，再看粉点。',
  farDone: '桌上的夹角看起来变大了，其实一直是 15°。粉点几乎没动。所以看球，不看桌面。',
};
