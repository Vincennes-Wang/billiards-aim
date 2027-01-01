// 入门课的内容。流程在 main.js。
import { DEG, RIGHT, buildLayout } from './geometry.js';

/** 前三步用同一个球局：切角 30°，差别够明显，又容易打进。 */
export const lessonLayout = (config) => buildLayout({
  corner: RIGHT, cutSide: RIGHT, cutAngle: 30 * DEG, offAxis: 0, objectToPocket: 400, cueToGhost: 700,
}, config);

// hint：1 显示进球线，2 再显示假想球。有 action 的步骤先提问，点按钮后揭晓 done。
export const LESSON = [
  {
    hint: 1, view: 'stand',
    ask: '红球要进右边的袋，必须沿一条直线滚过去。这条线在哪里？',
    action: '画出来',
    done: '这是进球线：从袋口出发，穿过红球中心，再向后延长。',
  },
  {
    hint: 2, view: 'stand',
    ask: '白球要从进球线的后端撞上红球。相撞那一刻，白球在哪里？',
    action: '放上去',
    done: '半透明的球叫假想球：球心在进球线上，紧贴红球。',
  },
  { hint: 2, view: 'low', ask: '瞄红球中心打不进。拖动屏幕，让黄线穿过假想球中心，再点“确认”。' },
  { hint: 0, view: 'stand', ask: '自己来：想象进球线和假想球，瞄准假想球中心。' },
];
