// Deletes the drawings of an area: the user drags a box, sees which ones it touches, and confirms.
import { hitTestKind, makeCoords } from 'lightweight-charts-drawing';
import { t } from './i18n.js';
import { onPreferences } from './preferences.js';

const STEP = 6; // px between the points tried along the box, the slop of the library's own hit test

/** getBars and drawings are the ones of the chart. onToggle gets whether the eraser is on. */
export function createEraser(chart, series, drawings, getBars, layer, onToggle) {
  const box = layer.querySelector('.box');
  const text = layer.querySelector('p');
  const erase = layer.querySelector('.danger');
  const surface = chart.chartElement();
  const coords = makeCoords(chart, series, getBars);
  let start = null;
  let empty = 'eraserStart'; // what to say while nothing is marked

  /** The drawings, from back to front, that show inside the box or on its edge. */
  function touching({ left, top, right, bottom }) {
    const { width, height } = chart.paneSize(0);
    const edge = [];
    for (let x = left; x < right + STEP; x += STEP) edge.push({ x: Math.min(x, right), y: top }, { x: Math.min(x, right), y: bottom });
    for (let y = top; y < bottom + STEP; y += STEP) edge.push({ x: left, y: Math.min(y, bottom) }, { x: right, y: Math.min(y, bottom) });
    return drawings.drawings().filter((drawing) => {
      const points = drawing.points.map(({ time, price }) => ({ x: coords.timeToX(time), y: coords.priceToY(price) }));
      if (points.some(({ x, y }) => x === null || y === null)) return false;
      // What does not cross the edge is either outside or whole inside, with its points.
      return points.some(({ x, y }) => x >= left && x <= right && y >= top && y <= bottom)
        || edge.some((point) => hitTestKind(drawing, points, point, width, height, coords));
    });
  }
  function pointOf({ clientX, clientY }) {
    const { left, top } = surface.getBoundingClientRect();
    return { x: clientX - left, y: clientY - top };
  }
  // The box stays in the pane of the candles, the one with the drawings.
  function insidePane({ x, y }) {
    const { width, height } = chart.paneSize(0);
    return { x: Math.min(Math.max(x, 0), width), y: Math.min(Math.max(y, 0), height) };
  }
  function boxTo(end) {
    const area = { left: Math.min(start.x, end.x), right: Math.max(start.x, end.x), top: Math.min(start.y, end.y), bottom: Math.max(start.y, end.y) };
    Object.assign(box.style, { left: `${area.left}px`, top: `${area.top}px`, width: `${area.right - area.left}px`, height: `${area.bottom - area.top}px` });
    return area;
  }
  function describe() {
    const count = drawings.selection().length;
    erase.disabled = count === 0;
    text.textContent = count ? t('eraserCount', count) : t(empty);
  }
  function toggle(on) {
    layer.hidden = !on;
    box.hidden = true;
    start = null;
    empty = 'eraserStart';
    if (on) describe();
    onToggle(on);
  }

  layer.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !event.isPrimary || event.target.closest('.bar')) return;
    layer.setPointerCapture(event.pointerId);
    start = insidePane(pointOf(event));
    boxTo(start);
    box.hidden = false;
  });
  layer.addEventListener('pointermove', (event) => start && event.isPrimary && boxTo(insidePane(pointOf(event))));
  layer.addEventListener('pointerup', (event) => {
    if (!start || !event.isPrimary) return;
    drawings.select(touching(boxTo(insidePane(pointOf(event)))).map(({ id }) => id));
    start = null;
    empty = 'eraserEmpty';
    describe();
  });
  onPreferences(describe);
  // The candles move when the chart changes size, and the box would be left around something else.
  new ResizeObserver(() => { box.hidden = true; }).observe(layer);
  layer.addEventListener('pointercancel', () => { start = null; box.hidden = true; });
  erase.addEventListener('click', () => {
    [...drawings.selection()].forEach((id) => drawings.remove(id));
    toggle(false);
  });
  layer.querySelector('.cancel').addEventListener('click', () => { drawings.select([]); toggle(false); });
  window.addEventListener('keydown', ({ key }) => !layer.hidden && ['Escape', 'Delete', 'Backspace'].includes(key) && toggle(false));

  // The library ignores mouse clicks on the coloured area of a ruler, which left only its thin arrows to pick it.
  // The chart's own click event is not enough: it drops a click that comes soon after another one.
  let pressed = null;
  surface.addEventListener('pointerdown', (event) => { pressed = pointOf(event); }, true);
  surface.addEventListener('click', (event) => {
    const { x, y } = pointOf(event);
    const { width, height } = chart.paneSize(0);
    const dragged = Math.hypot(x - pressed.x, y - pressed.y) > STEP;
    if (dragged || x > width || y > height || drawings.tool() || drawings.selection().length) return;
    const top = touching({ left: x, right: x, top: y, bottom: y }).at(-1);
    if (top) drawings.select([top.id]);
  });

  return { toggle, active: () => !layer.hidden };
}
