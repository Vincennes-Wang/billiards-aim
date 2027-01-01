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

  // 判断练习（入门）：范围内随机。offAxisDeg 是进袋方向偏离袋口轴线的最大角度。
  practice: {
    cutAngleDeg: [0, 30],
    objectToPocket: [300, 500],
    cueToGhost: [400, 1000],
    offAxisDeg: 15,
  },

  startErrorDeg: { min: 2, max: 5 },
  trialsPerSet: 10,

  // back：镜头在母球后方的水平距离；height：镜头离台面的高度。
  // lookAhead：画面中心对准瞄准线上、母球前方多远处。只影响俯仰，不影响左右。
  // 手机横屏约占视野 23°，所以俯身用 24°，球接近真实大小。
  views: {
    stand: { label: '站立 50°', shortLabel: '站立', hfovDeg: 50, back: 1300, height: 600, lookAhead: 1000 },
    low: { label: '俯身 24°', shortLabel: '俯身', hfovDeg: 24, back: 700, height: 150, lookAhead: 285 },
  },

  // 手指向右拖，瞄准方向向右转。
  dragDegPerPx: { coarse: 0.1, fine: 0.005 },
  nudgeDeg: 0.005,
};
