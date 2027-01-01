// 第 1 关开头讲进球线和假想球，第 2 关开头讲怎么看角度。流程在 main.js。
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
];
