import assert from 'node:assert/strict';
import test from 'node:test';
import { figures, fourQuarters } from '../fundamentals.js';

const ENDS = ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31', '2025-09-30', '2025-06-30', '2025-03-31', '2024-12-31'];
const quarters = ENDS.map((end, i) => {
  const thisYear = i < 4;
  return { end, revenue: thisYear ? 120 : 100, profit: thisYear ? 12 : -5, operating: 30, freeCash: 9, eps: 0.5, shares: thisYear ? 90 : 100 };
});
const reports = (changes) => ({ quarters, years: [], currency: 'USD', foreign: false, balance: { shares: 1000 }, ...changes });
const without = (key) => quarters.map((row, i) => (i === 2 ? { ...row, [key]: null } : row));

test('adds the last four quarters and compares them with the four before', () => {
  const found = figures(reports(), 50);
  assert.deepEqual([found.end, found.yearly, found.revenue, found.profit, found.freeCash], ['2026-09-30', false, 480, 48, 36]);
  assert.equal(Math.round(found.revenueGrowth), 20);
  assert.equal(found.profitGrowth, null); // a percentage over a loss means nothing
  assert.deepEqual([found.operatingMargin, found.netMargin], [25, 10]);
  assert.deepEqual([found.marketValue, found.earningsRatio], [50_000, 25]);
  assert.equal(Math.round(found.sharesChange), -10);
});

test('a missing quarter leaves no total instead of a smaller one', () => {
  const found = figures(reports({ quarters: without('revenue') }), 50);
  assert.deepEqual([found.revenue, found.revenueGrowth, found.netMargin, found.profit], [null, null, null, 48]);
  assert.equal(fourQuarters([quarters[0], quarters[1], quarters[4], quarters[5]]), null);
});

test('uses the yearly report when there are not four quarters in a row, and nothing when there is none', () => {
  const years = [{ end: '2025-12-31', revenue: 400, profit: 40 }, { end: '2024-12-31', revenue: 320, profit: 50 }];
  const found = figures(reports({ quarters: quarters.slice(0, 2), years }), 50);
  assert.deepEqual([found.end, found.yearly, found.revenue], ['2025-12-31', true, 400]);
  assert.deepEqual([Math.round(found.revenueGrowth), Math.round(found.profitGrowth)], [25, -20]);
  assert.equal(figures(reports({ quarters: quarters.slice(0, 2) }), 50), null);
});

test('a fall into losses has no percentage, and the average shares give an approximate value', () => {
  const falling = quarters.map((row, i) => ({ ...row, profit: i < 4 ? -5 : 12 }));
  const found = figures(reports({ quarters: falling, balance: { shares: null } }), 50);
  assert.deepEqual([found.profitGrowth, found.marketValue, found.marketValueDerived], [null, 4500, true]);
});

test('no market value for foreign companies, and no ratio with a loss', () => {
  assert.equal(figures(reports({ foreign: true }), 50).marketValue, null);
  assert.equal(figures(reports({ quarters: quarters.map((row) => ({ ...row, eps: -1 })) }), 50).earningsRatio, 'loss');
});
