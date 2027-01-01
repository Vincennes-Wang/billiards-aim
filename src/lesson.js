// 第 1 关开头的两步讲解：进球线、假想球。流程在 main.js。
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
