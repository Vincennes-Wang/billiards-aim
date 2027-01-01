// 进步曲线：一条折线，内联 SVG。横轴按真实日期，纵轴是平均袋距（厘米）。
const NS = 'http://www.w3.org/2000/svg';
const W = 270, H = 132, LEFT = 26, RIGHT = 212, TOP = 10, BOTTOM = 112; // 右边留给最新数值

const time = (key) => Date.parse(`${key}T00:00:00Z`);
export const shortDate = (key) => `${Number(key.slice(5, 7))}月${Number(key.slice(8))}日`;

/** 每天在图上的位置和纵轴上限。纵轴从 0 开始，不夸大变化。 */
export function chartPoints(days) {
  const top = Math.max(40, Math.ceil(Math.max(...days.map((d) => d.reach)) / 20) * 20);
  const from = time(days[0].date), span = Math.max(1, time(days.at(-1).date) - from);
  return {
    top,
    points: days.map((d) => ({
      ...d,
      x: LEFT + (RIGHT - LEFT) * (time(d.date) - from) / span,
      y: BOTTOM - (BOTTOM - TOP) * d.reach / top,
    })),
  };
}

/** 画图。点按或拖动时，把最近一天的数据交给 onPick。 */
export function drawChart(svg, days, onPick) {
  const { top, points } = chartPoints(days);
  const add = (tag, attributes, text = '') => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attributes)) e.setAttribute(k, v);
    e.textContent = text;
    svg.append(e);
    return e;
  };
  svg.replaceChildren();
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const first = points[0], last = points.at(-1);
  svg.setAttribute('aria-label', `平均袋距：${shortDate(first.date)} ${first.reach} 厘米，${shortDate(last.date)} ${last.reach} 厘米`);
  for (const value of [0, top / 2, top]) {
    const y = BOTTOM - (BOTTOM - TOP) * value / top;
    add('line', { class: 'grid', x1: LEFT, x2: RIGHT, y1: y, y2: y });
    add('text', { class: 'tick', x: LEFT - 5, y: y + 4, 'text-anchor': 'end' }, value);
  }
  add('text', { class: 'tick', x: LEFT, y: H - 4 }, shortDate(first.date));
  add('text', { class: 'tick', x: RIGHT, y: H - 4, 'text-anchor': 'end' }, shortDate(last.date));
  add('polyline', { class: 'line', points: points.map((p) => `${p.x},${p.y}`).join(' ') });
  add('circle', { class: 'dot', cx: last.x, cy: last.y, r: 4 });
  add('text', { class: 'value', x: last.x + 9, y: last.y + 4 }, `${last.reach} 厘米`);

  const cursor = add('line', { class: 'cursor', y1: TOP, y2: BOTTOM, visibility: 'hidden' });
  const ring = add('circle', { class: 'dot', r: 4, visibility: 'hidden' });
  svg.onpointerdown = svg.onpointermove = (e) => {
    const box = svg.getBoundingClientRect();
    const x = (e.clientX - box.left) / box.width * W;
    const p = points.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a));
    for (const [k, v] of [['x1', p.x], ['x2', p.x], ['visibility', 'visible']]) cursor.setAttribute(k, v);
    for (const [k, v] of [['cx', p.x], ['cy', p.y], ['visibility', 'visible']]) ring.setAttribute(k, v);
    onPick(p);
  };
}
