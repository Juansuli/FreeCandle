import assert from 'node:assert/strict';
import test from 'node:test';
import { samePeriod } from '../sessions.js';

// Two days with two pre-market candles, three regular ones and one after-hours.
const extended = [4, 5, 9, 10, 11, 16, 28, 29, 33, 34, 35, 40].map((time, i) => ({ time, session: ['pre', 'pre', null, null, null, 'post'][i % 6] }));
const regular = extended.filter(({ session }) => !session);

test('the same dates stay on screen when extended hours come and go', () => {
  assert.deepEqual(samePeriod({ from: 1, to: 4 }, regular, extended), { from: 3, to: 9 }); // from 10 of day 1 to 34 of day 2
  assert.deepEqual(samePeriod({ from: 3, to: 9 }, extended, regular), { from: 1, to: 4 });
});

test('the space past the last candle and before the first one is kept', () => {
  assert.deepEqual(samePeriod({ from: -2, to: 15 }, regular, extended), { from: -2, to: 21 });
});

test('with only extended candles on screen the chart does not end up empty', () => {
  const { from, to } = samePeriod({ from: 6, to: 7 }, extended, regular);
  assert.ok(from < to);
  assert.equal((from + to) / 2, 3); // the first regular candle after them
});
