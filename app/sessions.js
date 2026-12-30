// Pre-market and after-hours candles: their soft background, and how to keep the same dates on screen when they come and go.
import { color } from './preferences.js';

const BACKGROUNDS = { pre: () => color('pre-market'), post: () => color('after-hours') };

/** getBars gives the bars in the chart. The ones out of regular hours have a session, "pre" or "post". */
export function shadeSessions(chart, series, getBars) {
  const scale = chart.timeScale();
  const draw = (target) => target.useBitmapCoordinateSpace(({ context, bitmapSize, horizontalPixelRatio }) => {
    const bars = getBars();
    const visible = scale.getVisibleLogicalRange();
    if (!visible) return;
    const half = scale.options().barSpacing / 2;
    const end = Math.min(bars.length, Math.ceil(visible.to) + 1);
    for (let i = Math.max(0, Math.floor(visible.from)); i < end; i++) {
      const { session } = bars[i];
      if (!session) continue;
      const first = i;
      while (i + 1 < end && bars[i + 1].session === session) i++;
      const left = Math.round((scale.logicalToCoordinate(first) - half) * horizontalPixelRatio);
      const right = Math.round((scale.logicalToCoordinate(i) + half) * horizontalPixelRatio);
      context.fillStyle = BACKGROUNDS[session]();
      context.fillRect(left, 0, right - left, bitmapSize.height);
    }
  });
  series.attachPrimitive({ paneViews: () => [{ zOrder: () => 'bottom', renderer: () => ({ draw }) }] });
}

/** The range of positions that shows, over the bars of after, the dates that range shows over the ones of before.
    The empty space before the first candle or past the last one stays as wide. */
export function samePeriod({ from, to }, before, after) {
  const [left, right] = [Math.ceil(from), Math.floor(to)];
  const start = left <= 0 ? from : after.findIndex(({ time }) => time >= before[left]?.time) + from - left;
  const end = right >= before.length - 1 ? to + after.length - before.length : after.findLastIndex(({ time }) => time <= before[right]?.time) + to - right;
  if (end > start) return { from: start, to: end };
  return { from: start - (to - from) / 2, to: start + (to - from) / 2 }; // only candles that are gone were on screen
}
