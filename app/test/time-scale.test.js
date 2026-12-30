import assert from 'node:assert/strict';
import test from 'node:test';

process.env.TZ = 'America/Argentina/Buenos_Aires'; // UTC-3
globalThis.document = { documentElement: { lang: 'es' } };
const { LocalTimeScale } = await import('../time-scale.js');

const DAY = 50; // the library's weight of a candle that starts a day
const at = (text) => Date.parse(`${text}Z`) / 1000;
function weights(scale, times, start = 0) {
  const points = times.map((time) => ({ time: scale.convertHorzItemToInternal(time), timeWeight: 0 }));
  scale.fillWeightsForPoints(points, start);
  return points.map(({ timeWeight }) => timeWeight);
}

test('intraday: the day changes at midnight of the computer, not of UTC', () => {
  const scale = new LocalTimeScale();
  const { localization, timeScale } = scale.optionsFor('1h');
  const times = ['2026-12-23T23:00', '2026-12-24T00:00', '2026-12-24T09:00', '2026-12-24T10:00'].map(at); // 20:00, 21:00, 06:00, 07:00
  assert.deepEqual(weights(scale, times).slice(1).map((weight) => weight >= DAY), [false, true, false]);
  assert.deepEqual(weights(scale, times, 2).slice(2).map((weight) => weight >= DAY), [true, false]); // only the new candles
  assert.equal(timeScale.tickMarkFormatter(times[1], 3), '21:00');
  assert.equal(timeScale.tickMarkFormatter(times[1], 2), '23');
  assert.match(localization.timeFormatter(times[1]), /23 dic 2026, 21:00/);
});

test('daily: the dates stay in UTC and the library writes them', () => {
  const scale = new LocalTimeScale();
  const { localization, timeScale } = scale.optionsFor('1d');
  assert.deepEqual(weights(scale, ['2026-12-23T00:00', '2026-12-24T00:00'].map(at))[1], DAY);
  assert.equal(localization.timeFormatter, null);
  assert.equal(timeScale.tickMarkFormatter(at('2026-12-24T00:00'), 2), null);
});
