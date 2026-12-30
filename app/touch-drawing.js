// Drawing with a finger. A finger covers the point it touches, so while a tool is on there is a mark that moves as much as the
// finger, from wherever it touches, and a tap leaves the point where the mark is. The library only sees a mouse at the mark.
import { makeCoords } from 'lightweight-charts-drawing';
import { moveAim, nearest, pinchRange } from './gestures.js';
import { t } from './i18n.js';
import { phone, touch } from './phone.js';
import { onPreferences } from './preferences.js';

const TAP = 10; // px that a finger may move and still be a tap
export const REACH = 22; // px around a line or a point that count as touching it

/** layer covers the chart while a tool is on, and picked is the bar of the selected drawings. isErasing says whether the
    eraser is on, which has its own bar. onLeave runs when the crosshair goes away, which the chart does not tell. */
export function createTouchDrawing(chart, series, drawings, getBars, layer, picked, isErasing, onLeave) {
  const surface = chart.chartElement();
  const coords = makeCoords(chart, series, getBars);
  const mark = layer.querySelector('.mark');
  const text = layer.querySelector('p');
  const pane = () => chart.paneSize(0);
  let aim = { x: 0, y: 0 };
  let placed = 0; // points of the drawing in progress

  function pointOf({ clientX, clientY }) {
    const { left, top } = surface.getBoundingClientRect();
    return { x: clientX - left, y: clientY - top };
  }
  function send(target, type, { x, y }, more) {
    const { left, top } = surface.getBoundingClientRect();
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, pointerType: 'mouse', clientX: x + left, clientY: y + top, ...more }));
  }
  /** The chart's own crosshair at a point, for its price and date. It has none past the last candle. */
  function showValues({ x, y }) {
    const bar = getBars()[chart.timeScale().coordinateToLogical(x)];
    if (bar) chart.setCrosshairPosition(series.coordinateToPrice(y), bar.time, series);
    else hideValues();
  }

  function hideValues() {
    chart.clearCrosshairPosition();
    onLeave();
  }

  // ── Placing points ──
  function aimAt(point) {
    aim = point;
    mark.style.transform = `translate(${aim.x}px, ${aim.y}px)`;
    showValues(aim);
    send(surface, 'pointermove', aim);
  }
  const describe = () => { text.textContent = t(placed ? 'aimNext' : 'aimFirst'); };
  function place() {
    placed += 1; // before the library, which takes the tool off with the last point
    send(surface, 'pointerdown', aim, { buttons: 1 });
    send(surface, 'pointerup', aim);
    describe();
  }
  drawings.on('tool', () => {
    const on = drawings.tool() !== null && touch.matches;
    if (!on && !layer.hidden) hideValues();
    layer.hidden = !on;
    fingers.clear();
    if (!on) return;
    placed = 0;
    describe();
    aimAt({ x: pane().width / 2, y: pane().height / 2 });
  });
  layer.querySelector('.cancel').addEventListener('click', () => drawings.setTool(null));

  const fingers = new Map(); // pointerId -> where it is
  let start = null; // how everything was when the number of fingers last changed
  let tap = false;
  function restart() {
    start = { fingers: [...fingers.values()], aim, range: chart.timeScale().getVisibleLogicalRange() };
  }
  layer.addEventListener('pointerdown', (event) => {
    if (event.target.closest('.bar')) return;
    layer.setPointerCapture(event.pointerId);
    fingers.set(event.pointerId, pointOf(event));
    tap = fingers.size === 1;
    restart();
  });
  layer.addEventListener('pointermove', (event) => {
    if (!fingers.has(event.pointerId)) return;
    fingers.set(event.pointerId, pointOf(event));
    const now = [...fingers.values()];
    if (now.length === 2) chart.timeScale().setVisibleLogicalRange(pinchRange(start.range, pane().width, start.fingers, now));
    if (now.length !== 1) return;
    if (tap && Math.hypot(now[0].x - start.fingers[0].x, now[0].y - start.fingers[0].y) < TAP) return;
    tap = false;
    aimAt(moveAim(start.aim, start.fingers[0], now[0], pane()));
  });
  const lift = (event) => {
    if (!fingers.delete(event.pointerId)) return;
    if (tap && event.type === 'pointerup') place();
    tap = false;
    restart();
  };
  layer.addEventListener('pointerup', lift);
  layer.addEventListener('pointercancel', lift);
  // The chart changes size when the phone rotates, and the mark could be left outside.
  new ResizeObserver(() => layer.hidden || aimAt(moveAim(aim, aim, aim, pane()))).observe(layer);

  // ── Moving a point of the selected drawing ──
  // The library would make it jump under the finger. Here it keeps its distance, so that taking it from one side leaves it in sight.
  let gap = null; // { id, x, y }: from the finger to the point
  let shifting = false; // while this file sends the events, which must not come back to it
  function shifted(event, target) {
    const { x, y } = pointOf(event);
    const point = { x: x + gap.x, y: y + gap.y };
    event.stopImmediatePropagation();
    shifting = true;
    send(target, event.type, point, { pointerType: 'touch', pointerId: event.pointerId, buttons: 1 });
    shifting = false;
    showValues(point);
  }
  window.addEventListener('pointerdown', (event) => {
    if (shifting || event.pointerType !== 'touch' || !event.isPrimary || drawings.tool() || isErasing() || !surface.contains(event.target)) return;
    const finger = pointOf(event);
    const [id, another] = drawings.selection();
    if (!id || another) return;
    const points = drawings.get(id).points.map(({ time, price }) => ({ x: coords.timeToX(time), y: coords.priceToY(price) }));
    const taken = nearest(points, finger, REACH);
    if (!taken || taken.y > pane().height) return;
    gap = { id: event.pointerId, x: taken.x - finger.x, y: taken.y - finger.y };
    shifted(event, surface);
  }, true);
  window.addEventListener('pointermove', (event) => !shifting && gap?.id === event.pointerId && shifted(event, document), true);
  for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, (event) => {
    if (gap?.id !== event.pointerId) return;
    gap = null;
    hideValues();
  }, true);
  // While a drawing moves the library turns off the scrolling of the chart, but a finger that waits a little still starts
  // its crosshair, which then stays on and takes the next gesture. So the chart does not hear about that finger.
  window.addEventListener('touchstart', (event) => {
    if (surface.contains(event.target) && !chart.options().handleScroll.horzTouchDrag) event.stopPropagation();
  }, true);

  // ── What to do with the selected drawings, which on a computer is the Delete key ──
  function drawPicked() {
    const count = drawings.selection().length;
    picked.hidden = !count || isErasing() || !(phone.matches || touch.matches);
    picked.querySelector('p').textContent = t('eraserCount', count);
  }
  picked.querySelector('.danger').addEventListener('click', () => [...drawings.selection()].forEach((id) => drawings.remove(id)));
  picked.querySelector('.done').addEventListener('click', () => drawings.select([]));
  drawings.on('selection', drawPicked);
  drawings.on('change', drawPicked);
  onPreferences(() => { describe(); drawPicked(); });
}
