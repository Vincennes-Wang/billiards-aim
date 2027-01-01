// 所有尺寸和参数都在这里。长度：毫米；角度：度（几何模块内部用弧度）。
export const CONFIG = {
  table: { length: 2540, width: 1260 },
  ballDiameter: 57.15,
  pocket: { cornerWidth: 85 }, // 待实测

  layout: {
    cutAngleDeg: 30,
    objectToPocket: 1000,
    cueToGhost: 1000,
  },

  // 判断练习的难度：范围内随机。offAxisDeg 是进袋方向偏离袋口轴线的最大角度。
  levels: {
    easy: { label: '入门', cutAngleDeg: [0, 30], objectToPocket: [300, 500], cueToGhost: [400, 1000], offAxisDeg: 15 },
    medium: { label: '进阶', cutAngleDeg: [15, 45], objectToPocket: [500, 750], cueToGhost: [400, 1000], offAxisDeg: 15 },
    hard: { label: '挑战', cutAngleDeg: [30, 60], objectToPocket: [750, 1000], cueToGhost: [400, 1000], offAxisDeg: 15 },
  },

  // 分角度训练：近袋、母球近，新手也能打进。每步进 practicePots 球往下走；测试 testBalls 球进 testNeeded 过关。
  course: {
    angles: [0, 15, 30, 45, 60],
    objectToPocket: [120, 160], cueToGhost: [300, 450], startErrorDeg: { min: 2, max: 4 },
    contactTolerance: 0.12, // 标接触点允许的误差（红球半径的比例）
    markPerPx: 0.012, // 拖动 1 像素，标记移动多少个半径
    practicePots: 2, picksNeeded: 3, testBalls: 5, testNeeded: 4,
  },

  // 每天 10 球。distances：红球离袋口的各档距离；连进 upAfter 球远一档，没进近一档，进球率会稳定在七成左右。
  daily: {
    balls: 10, upAfter: 2, distances: [140, 200, 280, 390, 540, 740, 1000],
    cueToGhost: [300, 700], offAxisDeg: 10,
  },

  questionsPerReport: 10, // 练习每几题出一次小结

  // 击球动画。速度：毫米/秒；时间：秒。
  // backTime、strikeTime：球杆后拉和击出的时间。cueSlide：母球碰撞后最多沿切线滑多少毫米。
  motion: {
    backTime: 0.3, strikeTime: 0.08,
    cueSpeed: 1500, minObjectSpeed: 500, maxLegTime: 1.4, dropTime: 0.15, cueSlide: 300, pause: 0.35,
  },
  // 球杆。rest、pull、follow：瞄准时、后拉到底、打完时，杆头离母球多少毫米。
  stick: { length: 1450, liftDeg: 4, rest: 12, pull: 120, follow: 40 },
  // 慢放。speed：几倍速；before、after：碰撞前后各放多少秒（原速）；hold：碰到时停几秒。
  replay: { speed: 0.25, before: 0.2, after: 0.3, hold: 0.5 },

  startErrorDeg: { min: 2, max: 5 },
  trialsPerSet: 10,

  // back：镜头在母球后方的水平距离；height：镜头离台面的高度。
  // lookAhead：画面中心对准瞄准线上、母球前方多远处。只影响俯仰，不影响左右。
  // 手机横屏约占视野 23°，所以俯身用 24°，球接近真实大小。
  views: {
    stand: { label: '站立 50°', shortLabel: '站立', hfovDeg: 50, back: 1300, height: 600, lookAhead: 1000 },
    low: { label: '俯身 24°', shortLabel: '俯身', hfovDeg: 24, back: 700, height: 150, lookAhead: 285 },
  },

  // 第 1 关开头的讲解镜头：从高处靠近看目标球和袋口。
  teachView: { hfovDeg: 32, back: 300, height: 900, lookAhead: 880 },

  // 俯视讲解：从假想球正上方看，瞄准方向朝上。span 是画面高度对应的毫米数，ahead 是画面中心在假想球前方多远。
  topView: { top: true, height: 1500, span: 500, ahead: 65 },
  // 走到红球后面，正对袋口。behind 是离红球的水平距离。
  behindView: { behind: 600, hfovDeg: 24, height: 230 },

  // 慢放镜头：在瞄准线上、假想球旁边，从斜上方看。back 和 lookAhead 从离假想球最近的一点算。
  replayView: { nearGhost: true, hfovDeg: 36, back: 300, height: 420, lookAhead: 10 },

  // 手指向右拖，瞄准方向向右转。
  dragDegPerPx: { coarse: 0.1, fine: 0.005 },
  nudgeDeg: 0.005,
};
