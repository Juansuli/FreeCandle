// The time scale, with hours in the time zone of the computer. The candles keep their UTC times, so the stored drawings stay
// on them: only what is written changes, and which candle starts a new day. Daily and longer candles are dates and stay in UTC.
import { defaultHorzScaleBehavior } from 'lightweight-charts';
import { language } from './i18n.js';

export const isIntraday = (interval) => ['15m', '1h', '4h'].includes(interval);

// In the order of the library's TickMarkType: year, month, day, time.
const TICKS = [{ year: 'numeric' }, { month: 'short' }, { day: 'numeric' }, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }];
const write = (time, options) => new Date(time * 1000).toLocaleString(language(), options);

export class LocalTimeScale extends defaultHorzScaleBehavior() {
  #intraday = false;

  /** The chart options for an interval. Apply them before its candles, which are weighed as they arrive. */
  optionsFor(interval) {
    this.#intraday = isIntraday(interval);
    return {
      // The drawings use this one too. With null, both libraries write the UTC date.
      localization: { timeFormatter: this.#intraday ? (time) => write(time, { day: 'numeric', month: 'short', year: 'numeric', ...TICKS[3] }) : null },
      timeScale: {
        timeVisible: this.#intraday,
        tickMarkFormatter: (time, type) => (this.#intraday ? write(time, TICKS[type]) : null),
      },
    };
  }

  /** The weight of a candle says whether it starts a day, a month or an hour, and the library works it out in UTC. */
  fillWeightsForPoints(points, start) {
    if (!this.#intraday) return super.fillWeightsForPoints(points, start);
    const first = Math.max(0, start - 1); // the first new point is compared with the previous one
    const local = points.slice(first).map(({ time, timeWeight }) => {
      const utc = this.key(time);
      return { time: this.convertHorzItemToInternal(utc - new Date(utc * 1000).getTimezoneOffset() * 60), timeWeight };
    });
    super.fillWeightsForPoints(local, start - first);
    local.forEach(({ timeWeight }, i) => { points[first + i].timeWeight = timeWeight; });
  }
}
