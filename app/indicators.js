// Every function returns an array aligned with its input; null means "not enough history yet".

function smooth(values, length, alpha) {
  const out = new Array(values.length).fill(null);
  const start = values.findIndex((v) => v !== null);
  if (start < 0 || values.length - start < length) return out;
  // Seeded with the SMA of the first `length` values.
  let prev = values.slice(start, start + length).reduce((a, b) => a + b, 0) / length;
  out[start + length - 1] = prev;
  for (let i = start + length; i < values.length; i++) {
    prev += alpha * (values[i] - prev);
    out[i] = prev;
  }
  return out;
}

export const ema = (values, length) => smooth(values, length, 2 / (length + 1));
const wilder = (values, length) => smooth(values, length, 1 / length);

export function rolling(values, length, fn) {
  return values.map((_, i) => {
    if (i < length - 1) return null;
    const window = values.slice(i - length + 1, i + 1);
    return window.includes(null) ? null : fn(window);
  });
}

export const mean = (w) => w.reduce((a, b) => a + b, 0) / w.length;
export const sma = (values, length) => rolling(values, length, mean);

export function rsi(values, length) {
  const change = values.map((v, i) => (i ? v - values[i - 1] : null));
  const up = wilder(change.map((c) => (c === null ? null : Math.max(c, 0))), length);
  const down = wilder(change.map((c) => (c === null ? null : Math.max(-c, 0))), length);
  return up.map((u, i) => {
    if (u === null) return null;
    return u + down[i] === 0 ? 50 : (100 * u) / (u + down[i]);
  });
}

// Not the standard MACD: the line is relative to the slow EMA, times 1000 and times 5, to share a pane with Koncorde and RSI.
export function relativeMacd(values, fast = 12, slow = 26, signalLength = 9) {
  const fastEma = ema(values, fast);
  const slowEma = ema(values, slow);
  const line = slowEma.map((s, i) => (s === null ? null : ((fastEma[i] - s) / s) * 1000 * 5));
  const signal = ema(line, signalLength);
  return { line, signal, histogram: signal.map((s, i) => (s === null ? null : line[i] - s)) };
}

// The ones below follow TradingView's built-in versions and default lengths.
export function bollinger(values, length = 20, width = 2) {
  const middle = sma(values, length);
  const deviation = rolling(values, length, (w) => Math.sqrt(mean(w.map((v) => (v - mean(w)) ** 2))));
  const band = (side) => middle.map((m, i) => (m === null ? null : m + side * width * deviation[i]));
  return { middle, upper: band(1), lower: band(-1) };
}

export function stochastic(bars, length = 14, smoothing = 3) {
  const lowest = rolling(bars.map((b) => b.low), length, (w) => Math.min(...w));
  const highest = rolling(bars.map((b) => b.high), length, (w) => Math.max(...w));
  const k = bars.map((b, i) => {
    if (lowest[i] === null) return null;
    return highest[i] === lowest[i] ? 50 : (100 * (b.close - lowest[i])) / (highest[i] - lowest[i]);
  });
  return { k, d: sma(k, smoothing) };
}

const trueRange = (bars) =>
  bars.map((b, i) => {
    const previous = i ? bars[i - 1].close : b.close;
    return Math.max(b.high, previous) - Math.min(b.low, previous);
  });
export const atr = (bars, length = 14) => wilder(trueRange(bars), length);

export function directional(bars, length = 14) {
  const fromSecond = (fn) => wilder(bars.map((b, i) => (i ? fn(i, b, bars[i - 1]) : null)), length);
  const ranges = trueRange(bars);
  const range = fromSecond((i) => ranges[i]);
  const move = (own, other) => (own > other && own > 0 ? own : 0);
  const up = fromSecond((_, b, p) => move(b.high - p.high, p.low - b.low));
  const down = fromSecond((_, b, p) => move(p.low - b.low, b.high - p.high));
  const share = (values) => values.map((v, i) => (v === null ? null : range[i] ? (100 * v) / range[i] : 0));
  const [plus, minus] = [share(up), share(down)];
  const spread = plus.map((p, i) => (p === null ? null : p + minus[i] ? (100 * Math.abs(p - minus[i])) / (p + minus[i]) : 0));
  return { plus, minus, adx: wilder(spread, length) };
}

export function obv(bars) {
  let total = 0;
  return bars.map((b, i) => (total += i ? Math.sign(b.close - bars[i - 1].close) * b.volume : 0));
}

// Shares of the candle's range, from its low to its high. The body limit is TradingView's; its wick limits are
// stricter and leave almost no gravestones or dragonflies.
const DOJI = { body: 0.05, tinyWick: 0.1, longWick: 0.3 };

/** The type of doji of each bar, or null if it is not one of the three. */
export function doji(bars) {
  return bars.map(({ open, high, low, close }) => {
    const range = high - low;
    if (range === 0 || Math.abs(close - open) > DOJI.body * range) return null;
    const upper = (high - Math.max(open, close)) / range;
    const lower = (Math.min(open, close) - low) / range;
    if (lower <= DOJI.tinyWick) return 'gravestone';
    if (upper <= DOJI.tinyWick) return 'dragonfly';
    return Math.min(upper, lower) >= DOJI.longWick ? 'longLegged' : null;
  });
}
