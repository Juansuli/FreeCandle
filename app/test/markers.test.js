import assert from 'node:assert/strict';
import test from 'node:test';
import { barIndex } from '../markers.js';

const at = (text) => ({ time: Date.parse(`${text}Z`) / 1000 });
const sessions = ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-04', '2027-01-05']; // closed on January 1

test('daily: past dates fall on their candle and future ones skip closed days', () => {
  const bars = ['2026-12-23T00:00', '2026-12-24T00:00', '2026-12-28T00:00'].map(at);
  const index = (iso) => barIndex(iso, '1d', bars, sessions);
  assert.equal(index('2026-12-22'), null);
  assert.equal(index('2026-12-24'), 1);
  assert.equal(index('2026-12-26'), 1); // Saturday
  assert.equal(index('2027-01-05'), 2 + 5);
});

test('intraday: the first candle of the day', () => {
  const bars = ['2026-12-24T14:30', '2026-12-28T14:30', '2026-12-28T18:30'].map(at);
  const index = (iso) => barIndex(iso, '4h', bars, sessions);
  assert.equal(index('2026-12-24'), 0);
  assert.equal(index('2026-12-28'), 1);
  assert.equal(index('2026-12-30'), 2 + 3);
});

test('extended hours: the evening after midnight UTC is still the same day', () => {
  const bars = ['2026-12-24T09:00', '2026-12-24T14:30', '2026-12-25T00:00', '2026-12-28T09:00', '2026-12-28T14:30', '2026-12-29T00:00'].map(at);
  bars[0].session = 'pre';
  const index = (iso) => barIndex(iso, '1h', bars, sessions);
  assert.equal(index('2026-12-23'), null);
  assert.equal(index('2026-12-24'), 0);
  assert.equal(index('2026-12-28'), 3);
  assert.equal(index('2026-12-29'), 5 + 1);
  assert.equal(index('2026-12-30'), 5 + 1 + 17);
});

test('weekly and monthly: the candle that contains the date', () => {
  const weeks = ['2026-12-21T00:00', '2026-12-28T00:00'].map(at);
  assert.deepEqual(['2026-12-23', '2026-12-31', '2027-01-05'].map((d) => barIndex(d, '1w', weeks, sessions)), [0, 1, 2]);
  const months = ['2026-11-01T00:00', '2026-12-01T00:00'].map(at);
  assert.deepEqual(['2026-11-12', '2026-12-31', '2027-02-05'].map((d) => barIndex(d, '1M', months, sessions)), [0, 1, 3]);
});
