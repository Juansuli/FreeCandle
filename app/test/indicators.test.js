import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { atr, bollinger, directional, doji, ema, obv, relativeMacd, rsi, sma, stochastic } from '../indicators.js';
import { koncorde } from '../koncorde.js';

const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url)));
const rows = read('invented-candles.json');
const expected = read('expected.json');
const bars = rows.map(([open, high, low, close, volume]) => ({ open, high, low, close, volume }));

function assertSeries(actual, wanted, name) {
  assert.equal(actual.length, wanted.length);
  wanted.forEach((w, i) => {
    if (w === null) return assert.equal(actual[i], null, `${name}[${i}] should be empty`);
    assert.ok(Math.abs(actual[i] - w) <= 1e-7 * Math.max(1, Math.abs(w)), `${name}[${i}]: ${actual[i]} vs ${w}`);
  });
}

test('EMA matches the reference', () => {
  const close = bars.map((b) => b.close);
  assertSeries(ema(close, 20), expected.ema20, 'ema20');
  assertSeries(ema(close, 200), expected.ema200, 'ema200');
});

test('Koncorde matches the reference on every bar', () => {
  const k = koncorde(bars);
  for (const name of ['brown', 'green', 'blue', 'red']) assertSeries(k[name], expected[name], name);
});

test('RSI and the relative MACD match the reference', () => {
  const close = bars.map((b) => b.close);
  const macd = relativeMacd(close);
  assertSeries(rsi(close, 14), expected.rsi, 'rsi');
  assertSeries(macd.line, expected.macd, 'macd');
  assertSeries(macd.signal, expected.signal, 'signal');
});

test('SMA and the TradingView indicators match the reference', () => {
  const close = bars.map((b) => b.close);
  assertSeries(sma(close, 20), expected.sma20, 'sma20');
  const { upper, lower } = bollinger(close);
  const { k, d } = stochastic(bars);
  const { plus, minus, adx } = directional(bars);
  const actual = { upper, lower, k, d, plus, minus, adx, atr: atr(bars), obv: obv(bars) };
  for (const name in actual) assertSeries(actual[name], expected[name], name);
});

test('RSI is 50 on a flat price instead of NaN', () => {
  assert.equal(rsi(new Array(20).fill(10), 14).at(-1), 50);
});

test('a history shorter than the period gives no values', () => {
  assert.deepEqual(ema([1, 2, 3], 200), [null, null, null]);
});

const candle = (open, high, low, close) => ({ open, high, low, close });
const dojiOf = (...prices) => doji([candle(...prices)])[0];

test('each type of doji is recognised, whether the candle rose or fell', () => {
  assert.equal(dojiOf(101, 110, 100, 100.5), 'gravestone');
  assert.equal(dojiOf(100.5, 110, 100, 101), 'gravestone');
  assert.equal(dojiOf(109, 110, 100, 109.5), 'dragonfly');
  assert.equal(dojiOf(109.5, 110, 100, 109), 'dragonfly');
  assert.equal(dojiOf(105, 110, 100, 105), 'longLegged');
  assert.equal(dojiOf(104, 110, 100, 103.5), 'longLegged');
});

test('candles that are not a doji get no type', () => {
  assert.equal(dojiOf(100, 110, 100, 110), null, 'all body');
  assert.equal(dojiOf(104, 110, 100, 106), null, 'long wicks with too much body');
  assert.equal(dojiOf(105, 110, 100, 105.6), null, 'a body of 6 %, over the limit of 5 %');
  assert.equal(dojiOf(100, 110, 100, 102), null, 'long upper wick with too much body');
  assert.equal(dojiOf(102, 110, 100, 102), null, 'the lower wick is neither tiny nor long');
  assert.equal(dojiOf(108, 110, 100, 108), null, 'the upper wick is neither tiny nor long');
});

test('a candle whose high equals its low is not a doji', () => {
  assert.equal(dojiOf(100, 100, 100, 100), null);
});

test('each candle is judged on its own and keeps its place', () => {
  assert.deepEqual(doji([candle(100, 110, 100, 110), candle(100, 110, 100, 100), candle(105, 110, 100, 105)]), [null, 'gravestone', 'longLegged']);
});
