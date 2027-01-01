import test from 'node:test';
import assert from 'node:assert/strict';
import { chartPoints, shortDate } from '../src/chart.js';

const day = (date, reach) => ({ date, reach, potted: 7, total: 10 });

test('曲线：横轴按真实日期，越远越高，都在图内', () => {
  const { top, points } = chartPoints([day('2026-12-30', 14), day('2026-12-31', 28), day('2027-01-09', 56)]);
  assert.equal(top, 60);
  const [a, b, c] = points;
  assert.ok(Math.abs((b.x - a.x) * 10 - (c.x - a.x)) < 1e-9, '隔 1 天和隔 10 天的距离应成比例');
  assert.ok(a.y > b.y && b.y > c.y);
  const zero = chartPoints([day('2027-01-01', 0), day('2027-01-02', 0)]).points[0].y;
  assert.ok(Math.abs((zero - b.y) / (zero - a.y) - 2) < 1e-9, '纵轴从 0 开始，28 的高度是 14 的两倍');
  assert.ok(points.every((p) => p.x >= 0 && p.x <= 270 && p.y >= 0 && p.y <= 132));
});

test('只有一天也不出错；日期写法', () => {
  const { points, top } = chartPoints([day('2027-01-05', 100)]);
  assert.ok(Number.isFinite(points[0].x) && Number.isFinite(points[0].y) && top === 100);
  assert.equal(shortDate('2027-01-05'), '1月5日');
});
