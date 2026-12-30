// The sums of drawing with fingers, apart from the screen so that they can be tested.

/** Moves the aim as much as the finger, wherever the finger is, without leaving the pane. */
export const moveAim = (aim, from, to, { width, height }) => ({
  x: Math.min(Math.max(aim.x + to.x - from.x, 0), width),
  y: Math.min(Math.max(aim.y + to.y - from.y, 0), height),
});

const middle = ([a, b]) => (a.x + b.x) / 2;
const distance = ([a, b]) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));

/** The candles that show after two fingers go from one place to another: the one between them stays between them. */
export function pinchRange({ from, to }, width, before, after) {
  const candles = (to - from) * (distance(before) / distance(after));
  const between = from + ((to - from) * middle(before)) / width;
  const start = between - (candles * middle(after)) / width;
  return { from: start, to: start + candles };
}

/** The closest of some points to another one, if it is not farther than reach. */
export function nearest(points, { x, y }, reach) {
  const far = (point) => Math.hypot(point.x - x, point.y - y);
  const [closest] = points.filter((point) => far(point) <= reach).sort((a, b) => far(a) - far(b));
  return closest ?? null;
}
