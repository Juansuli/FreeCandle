// Koncorde. Based on Blai5 Koncorde v.09 (2008) by Blai5 (https://blai5.net).
// Changes: rewritten in JavaScript, with the same formula. The current v10 is closed source and may differ.
// Unlike the rest of the project, this file is under CC BY-NC-SA 3.0: https://creativecommons.org/licenses/by-nc-sa/3.0/
import { ema, mean, rolling, rsi, sma } from './indicators.js';

function mfi(bars, length) {
  const typical = bars.map((b) => (b.high + b.low + b.close) / 3);
  const flow = (sign) =>
    bars.map((b, i) => (i ? (Math.sign(typical[i] - typical[i - 1]) === sign ? typical[i] * b.volume : 0) : null));
  const up = rolling(flow(1), length, mean);
  const down = rolling(flow(-1), length, mean);
  return up.map((u, i) => {
    if (u === null) return null;
    return u + down[i] === 0 ? 50 : (100 * u) / (u + down[i]);
  });
}

// direction 1 = Positive Volume Index, -1 = Negative Volume Index.
function volumeIndex(bars, direction) {
  let value = 1000;
  return bars.map((b, i) => {
    if (i && Math.sign(b.volume - bars[i - 1].volume) === direction) value *= b.close / bars[i - 1].close;
    return value;
  });
}

function volumeOscillator(index, length) {
  const average = ema(index, length);
  const range = rolling(average, 90, (w) => Math.max(...w) - Math.min(...w));
  return index.map((v, i) => (range[i] ? (100 * (v - average[i])) / range[i] : null));
}

export function koncorde(bars, m = 15) {
  const price = bars.map((b) => (b.open + b.high + b.low + b.close) / 4);
  const rsi14 = rsi(price, 14);
  const mfi14 = mfi(bars, 14);
  const bollinger = rolling(price, 25, (w) => {
    const mid = mean(w);
    const deviation = Math.sqrt(mean(w.map((v) => (v - mid) ** 2)));
    return deviation ? (100 * (w.at(-1) - mid)) / (4 * deviation) : 0;
  });
  const lowest = rolling(bars.map((b) => b.low), 21, (w) => Math.min(...w));
  const highest = rolling(bars.map((b) => b.high), 21, (w) => Math.max(...w));
  const rawStochastic = price.map((p, i) => {
    if (lowest[i] === null) return null;
    const range = highest[i] - lowest[i];
    return range ? (100 * (p - lowest[i])) / range : 50;
  });
  const stochastic = sma(rawStochastic, 3);

  const brown = price.map((_, i) =>
    [rsi14[i], mfi14[i], bollinger[i], stochastic[i]].includes(null)
      ? null
      : (rsi14[i] + mfi14[i] + bollinger[i] + stochastic[i] / 3) / 2,
  );
  const smallHands = volumeOscillator(volumeIndex(bars, 1), m);
  const blue = volumeOscillator(volumeIndex(bars, -1), m);
  const green = brown.map((b, i) => (b === null || smallHands[i] === null ? null : b + smallHands[i]));
  return { brown, green, blue, red: ema(brown, m) };
}
