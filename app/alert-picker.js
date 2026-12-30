// Choosing the price of an alert on the chart. A line follows the mouse, or moves as much as the finger so that it is not
// covered, and a click or a tap leaves the alert there.
import { lineAt } from './alerts.js';
import { moveAim } from './gestures.js';
import { t } from './i18n.js';
import { touch } from './phone.js';
import { onPreferences } from './preferences.js';

const TAP = 10; // px that a finger may move and still be a tap

/** layer covers the chart while the user chooses. start(done) begins, and done(price) returns a promise of the alert. */
export function createAlertPicker(chart, series, layer) {
  let line = null;
  let price = null;
  let done = null;
  let press = null; // { id, at, line, tap }: the pointer that is down, where it began, where the line was, and if it is a tap

  function pointOf({ clientX, clientY }) {
    const { left, top } = layer.getBoundingClientRect();
    return { x: clientX - left, y: clientY - top };
  }
  /** Takes the line to a height, rounded to what the price scale shows, so that the alert is at the price that was read. */
  function moveTo(y) {
    const inside = Math.min(Math.max(y, 0), chart.paneSize(0).height);
    price = Number(series.coordinateToPrice(inside).toFixed(series.options().priceFormat.precision));
    line.applyOptions({ price });
  }
  function finish() {
    layer.hidden = true;
    press = null;
    const chosen = line;
    line = null;
    return chosen;
  }
  function stop() {
    if (line) series.removePriceLine(finish());
  }
  async function choose() {
    const chosen = finish(); // it stays on the chart until the alert has its own
    await done(price);
    series.removePriceLine(chosen);
  }

  layer.addEventListener('pointerdown', (event) => {
    if (event.target.closest('.bar') || event.button !== 0) return;
    if (press) { press.tap = false; return; } // another finger
    layer.setPointerCapture(event.pointerId);
    press = { id: event.pointerId, at: pointOf(event), line: { x: 0, y: series.priceToCoordinate(price) }, tap: true };
  });
  layer.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'touch') {
      if (!event.target.closest('.bar')) moveTo(pointOf(event).y);
      return;
    }
    if (press?.id !== event.pointerId) return;
    const now = pointOf(event);
    if (press.tap && Math.hypot(now.x - press.at.x, now.y - press.at.y) < TAP) return;
    press.tap = false;
    moveTo(moveAim(press.line, press.at, now, chart.paneSize(0)).y);
  });
  layer.addEventListener('pointerup', (event) => {
    if (press?.id !== event.pointerId) return;
    const chosen = press.tap;
    press = null;
    if (chosen) choose();
  });
  layer.addEventListener('pointercancel', () => { press = null; });
  layer.querySelector('.cancel').addEventListener('click', stop);
  window.addEventListener('keydown', ({ key }) => key === 'Escape' && stop());

  const describe = () => { layer.querySelector('p').textContent = t(touch.matches ? 'pickPriceTouch' : 'pickPriceMouse'); };
  onPreferences(describe);

  return {
    start(whenChosen) {
      done = whenChosen;
      describe();
      layer.hidden = false;
      line = series.createPriceLine(lineAt(0));
      // In the next frame, because the candles get their height back then if an indicator was enlarged.
      requestAnimationFrame(() => line && moveTo(chart.paneSize(0).height / 2));
    },
    stop,
  };
}
