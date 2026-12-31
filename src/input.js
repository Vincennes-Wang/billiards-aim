// 拖动画布。只跟踪第一根手指，回调收到 CSS 像素的水平位移。
export function attachDrag(canvas, onDrag) {
  let active = null;
  let lastX = 0;

  canvas.addEventListener('pointerdown', (e) => {
    if (active !== null) return;
    active = e.pointerId;
    lastX = e.clientX;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== active) return;
    onDrag(e.clientX - lastX);
    lastX = e.clientX;
  });
  const end = (e) => { if (e.pointerId === active) active = null; };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
    canvas.addEventListener(type, end);
}

/** 禁止页面滚动和缩放。结果面板（.scroll）内允许单指滚动。 */
export function lockPage() {
  document.addEventListener('touchmove', (e) => {
    if (e.touches.length > 1 || !e.target.closest?.('.scroll')) e.preventDefault();
  }, { passive: false });
  // iOS Safari 忽略 user-scalable=no，双指缩放要单独拦截。
  for (const type of ['gesturestart', 'gesturechange', 'dblclick'])
    document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}
