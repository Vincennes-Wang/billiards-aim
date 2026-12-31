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

  startErrorDeg: { min: 2, max: 5 },
  trialsPerSet: 10,

  // back：镜头在母球后方的水平距离；height：镜头离台面的高度。
  views: {
    stand: { label: '站立 50°', hfovDeg: 50, back: 1300, height: 600 },
    low12: { label: '俯身 12°', hfovDeg: 12, back: 500, height: 95 },
    low6: { label: '俯身 6°', hfovDeg: 6, back: 500, height: 95 },
  },

  // 手指向右拖，瞄准方向向右转。
  dragDegPerPx: { coarse: 0.1, fine: 0.005 },
  nudgeDeg: 0.005,
};
