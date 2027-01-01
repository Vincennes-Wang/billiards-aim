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

const TAP_MARGIN = 12; // 抬起时离按钮边缘这么近（CSS 像素）仍算点中

/**
 * 按钮在手指抬起时触发。浏览器自带的 click 在手指稍微滑动后就不发了，会让人觉得要点好几次。
 * 带 data-native-click 的按钮除外（复制需要浏览器认可的点击）。
 */
export function reliableTaps() {
  const pressed = new Map(); // pointerId → 按钮
  let handledAt = -Infinity;

  document.addEventListener('pointerdown', (e) => {
    handledAt = -Infinity; // 新的一次点按，不再拦截
    const button = e.target.closest?.('button:not([data-native-click])');
    if (button && e.button === 0) pressed.set(e.pointerId, button);
  });
  document.addEventListener('pointercancel', (e) => pressed.delete(e.pointerId));
  document.addEventListener('pointerup', (e) => {
    const button = pressed.get(e.pointerId);
    pressed.delete(e.pointerId);
    if (!button) return;
    const r = button.getBoundingClientRect();
    if (e.clientX < r.left - TAP_MARGIN || e.clientX > r.right + TAP_MARGIN
      || e.clientY < r.top - TAP_MARGIN || e.clientY > r.bottom + TAP_MARGIN) return;
    handledAt = e.timeStamp;
    button.click();
  });
  // 同一次点按随后还会来一个浏览器自带的 click，拦下它，免得触发两次。键盘的 click 不受影响。
  document.addEventListener('click', (e) => {
    if (!e.isTrusted || e.detail === 0 || e.timeStamp - handledAt > 700) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);
}
