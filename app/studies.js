// Moving averages and indicators: how each one is drawn and which pane it lives in. What it is for is in texts.js, under its id.
import { BaselineSeries, createSeriesMarkers, HistogramSeries, LineSeries } from 'lightweight-charts';
import { atr, bollinger, directional, doji, ema, obv, relativeMacd, rsi, sma, stochastic } from './indicators.js';
import { koncorde } from './koncorde.js';
import { node } from './format.js';
import { language, t } from './i18n.js';
import { onPaint } from './paint.js';
import { color } from './preferences.js';

// Koncorde, RSI and MACD share one pane, each around its own height.
const KONCORDE_BASE = 250;
const MACD_BASE = -350;
const ORANGE = '#ff6d00';
const DOJI_MARKS = {
  gravestone: { shape: 'square', color: 'gravestone' },
  dragonfly: { shape: 'circle', color: 'dragonfly' },
  longLegged: { shape: 'circle', color: 'long-legged' },
};
const quiet = { priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false };

// The averages are saved with one of these colours, and each theme shows its own version of it.
export const AVERAGE_COLORS = ['#f7c948', '#42a5f5', '#ef5da8', '#7ee787', '#ff9f43', '#b388ff', '#f4f4f5', '#ff6b6b', '#2dd4bf', '#a3e635'];
export function averageColor(saved) {
  const at = AVERAGE_COLORS.indexOf(saved);
  return at < 0 ? saved : color(`average-${at}`);
}

export const AVERAGES = {
  EMA: {
    compute: ema, icon: '<path d="M2 19c6 0 7-13 20-14"/>',
  },
  SMA: {
    compute: sma, icon: '<path d="M2 18c8 0 12-4 20-11" stroke-dasharray="3 3"/>',
  },
};

/* Studies are drawn in this order, and those that share a pane are stacked in it.
   create(add) makes the series and returns draw(bars, close, plot), which returns the legend cells of a bar. */
export const STUDIES = {
  koncorde: {
    pane: 'script', icon: '<path d="M2 19l5-9 4 5 4-10 7 14z"/>',
    create(add) {
      const area = (fill) => add(BaselineSeries, {
        baseValue: { type: 'price', price: KONCORDE_BASE }, lineVisible: false,
        topFillColor1: fill, topFillColor2: fill, bottomFillColor1: fill, bottomFillColor2: fill,
      });
      const line = (color) => add(LineSeries, { color, lineWidth: 2 });
      // Creation order is drawing order.
      const areas = { green: area('#00ff00'), brown: area('#ffb974'), blue: area('#00fbff') };
      const lines = { brown: line('#743800'), green: line('#008c00'), blue: line('#0095ff'), red: line('#ff0000') };
      level(lines.red, KONCORDE_BASE, color('zero'), 3);
      return (bars, close, plot) => {
        const k = koncorde(bars);
        for (const name in areas) plot(areas[name], k[name], KONCORDE_BASE);
        for (const name in lines) plot(lines[name], k[name], KONCORDE_BASE);
        return (i) => [[t('green'), k.green[i]], [t('brown'), k.brown[i]], [t('blue'), k.blue[i]], [t('average'), k.red[i]]];
      };
    },
  },
  macd: {
    pane: 'script', icon: '<path d="M4 20v-5M8 20v-9M12 20v-6M16 20v-3M20 20v-8M2 9c6-9 12 6 20-4"/>',
    create(add) {
      const histogram = add(HistogramSeries, { base: MACD_BASE });
      const line = add(LineSeries, { color: '#0094ff', lineWidth: 1 });
      const signal = add(LineSeries, { color: '#ff6a00', lineWidth: 1 });
      level(signal, MACD_BASE, color('zero'), 3);
      return (bars, close, plot) => {
        const macd = relativeMacd(close);
        plot(line, macd.line, MACD_BASE);
        plot(signal, macd.signal, MACD_BASE);
        plot(histogram, macd.histogram, MACD_BASE, (value, i) => {
          const growing = macd.histogram[i - 1] !== null && macd.histogram[i - 1] < value;
          return value >= 0 ? (growing ? '#26A69A' : '#B2DFDB') : (growing ? '#FFCDD2' : '#EF5350');
        });
        return (i) => [[t('line'), macd.line[i]], [t('signal'), macd.signal[i]]];
      };
    },
  },
  rsi: {
    pane: 'script', icon: '<path d="M2 5h20M2 19h20" stroke-dasharray="2 3"/><path d="M2 14l5-6 5 8 5-9 5 5"/>',
    create(add) {
      const line = add(LineSeries, { color: color('rsi'), lineWidth: 2 });
      level(line, 0, color('zero'), 1, 2);
      level(line, 100, '#ff5252', 1);
      level(line, -100, '#4caf50', 1);
      return (bars, close, plot) => {
        const values = rsi(close, 14);
        plot(line, values.map((v) => (v === null ? null : (v - 50) * 5))); // scaled to share the pane
        return (i) => [['14', values[i]]];
      };
    },
  },
  bollinger: {
    pane: 'price', icon: '<path d="M2 8c7-7 12 3 20-4M2 20c7-6 12 2 20-4"/><path d="M2 14c7-6 12 2 20-4" stroke-dasharray="2 3"/>',
    create(add) {
      const lines = { middle: color('blue'), upper: '#f23645', lower: '#089981' };
      for (const name in lines) lines[name] = add(LineSeries, { color: lines[name], lineWidth: 1 });
      return (bars, close, plot, precision) => {
        const bands = bollinger(close);
        for (const name in lines) plot(lines[name], bands[name]);
        return (i) => [[t('average'), bands.middle[i], precision], [t('upper'), bands.upper[i], precision], [t('lower'), bands.lower[i], precision]];
      };
    },
  },
  volume: {
    pane: 'price', icon: '<path d="M4 20v-6M9 20V9M14 20v-8M19 20V4"/>',
    create(add) {
      const columns = add(HistogramSeries, { priceScaleId: 'volume', priceFormat: { type: 'volume' } });
      columns.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
      return (bars, close, plot) => {
        plot(columns, bars.map((b) => b.volume), 0, (_, i) => (bars[i].close >= bars[i].open ? '#10b98159' : '#ef444459'));
        return () => []; // its value is in the first row, with the prices
      };
    },
  },
  doji: {
    pane: 'price', icon: '<path d="M12 2v20M6 12h12"/>',
    create(add) {
      // The marks hang from an invisible line along the highs, so they go away with it like any other series.
      // They stay above the candles because the D and E icons are at the bottom.
      const highs = add(LineSeries, { lineVisible: false });
      const marks = createSeriesMarkers(highs, [], { autoScale: false }); // a mark that comes and goes must not move the scale
      return (bars, close, plot) => {
        const types = doji(bars);
        plot(highs, bars.map((b) => b.high));
        marks.setMarkers(bars.flatMap(({ time }, i) => {
          if (!types[i]) return [];
          const mark = DOJI_MARKS[types[i]];
          return [{ time, position: 'aboveBar', shape: mark.shape, color: color(mark.color), size: 1 }];
        }));
        return (i) => (types[i] ? [['', t(types[i])]] : []);
      };
    },
  },
  stochastic: {
    pane: 'stochastic', icon: '<path d="M2 17C6 17 6 5 10 5s4 13 8 13c2 0 3-4 4-8"/><path d="M2 12c5 6 6-4 10-3s5 8 10 5" stroke-dasharray="2 3"/>',
    create(add) {
      const [k, d] = [color('blue'), ORANGE].map((stroke) => add(LineSeries, { color: stroke, lineWidth: 1 }));
      level(k, 80, color('level'), 1, 2);
      level(k, 20, color('level'), 1, 2);
      return (bars, close, plot) => {
        const values = stochastic(bars);
        plot(k, values.k);
        plot(d, values.d);
        return (i) => [['%K', values.k[i]], ['%D', values.d[i]]];
      };
    },
  },
  adx: {
    pane: 'adx', icon: '<path d="M3 20L13 8l3 4 5-8M21 9V4h-5"/>',
    create(add) {
      const lines = { plus: color('blue'), minus: ORANGE, adx: '#f50057' };
      for (const name in lines) lines[name] = add(LineSeries, { color: lines[name], lineWidth: name === 'adx' ? 2 : 1 });
      level(lines.adx, 25, color('level'), 1, 2);
      return (bars, close, plot) => {
        const values = directional(bars);
        for (const name in lines) plot(lines[name], values[name]);
        return (i) => [['14', values.adx[i]], ['+DI', values.plus[i]], ['−DI', values.minus[i]]];
      };
    },
  },
  atr: {
    pane: 'atr', icon: '<path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4M3 12h4M17 12h4"/>',
    create(add) {
      const line = add(LineSeries, { color: '#ef5350', lineWidth: 2 });
      return (bars, close, plot, precision) => {
        const values = atr(bars);
        plot(line, values);
        return (i) => [['14', values[i], precision]];
      };
    },
  },
  obv: {
    pane: 'obv', icon: '<path d="M2 20h4v-4h4v-5h4V8h4V4h4"/>',
    create(add) {
      const line = add(LineSeries, { color: color('blue'), lineWidth: 2, priceFormat: { type: 'volume' } });
      return (bars, close, plot) => {
        const values = obv(bars);
        plot(line, values);
        return (i) => [['', values[i], 'compact']];
      };
    },
  },
};

function level(series, price, color, lineWidth, lineStyle = 0) {
  series.createPriceLine({ price, color, lineWidth, lineStyle, axisLabelVisible: false });
}

export const format = (value, precision = 2) => {
  if (value === null) return t('noData');
  const options = precision === 'compact' ? { notation: 'compact', maximumSignificantDigits: 3 } : { maximumFractionDigits: precision };
  return value.toLocaleString(language(), options);
};

/** Draws the chosen averages and studies. Panes appear with their first study and go away with the last one. */
export function createStudies(chart, candles, legend, paneLegends) {
  let built = []; // { name, pane, draw, cells }, cells being the function that draw returned
  let panes = ['price'];
  let series = [];
  const sizes = { price: 3, script: 2 }; // relative heights, kept when the user drags a separator
  let enlarged = null; // position of the only pane that shows, if there is one
  let bars, precision, symbol;

  function rememberSizes() {
    if (enlarged === null) chart.panes().forEach((pane, i) => panes[i] && series.length && (sizes[panes[i]] = pane.getStretchFactor()));
  }
  const applySizes = () => chart.panes().forEach((pane, i) => pane.setStretchFactor(sizes[panes[i]] ?? 1));

  /** Gives a pane the whole height, or all of them theirs back. */
  function enlarge(index) {
    rememberSizes();
    enlarged = enlarged === null && panes.length > 1 ? index : null;
    if (enlarged === null) applySizes();
    else chart.panes().forEach((pane, i) => pane.setStretchFactor(i === index ? 1 : 1e-6));
  }

  /** The series take the colours of the current theme, so changing it means building them again. */
  function build({ averages, active }) {
    rememberSizes();
    enlarged = null;
    series.forEach((s) => chart.removeSeries(s)); // the chart drops the panes that end up empty
    series = [];
    const chosen = Object.keys(STUDIES).filter((id) => active.includes(id)).map((id) => ({ id, ...STUDIES[id] }));
    panes = [...new Set(['price', ...chosen.map(({ pane }) => pane)])];
    const adder = (pane) => (type, options) => {
      const added = chart.addSeries(type, { ...quiet, ...options }, panes.indexOf(pane));
      series.push(added);
      return added;
    };
    built = [
      ...averages.map(({ name, period, color: saved }) => {
        const stroke = averageColor(saved);
        const line = adder('price')(LineSeries, { color: stroke, lineWidth: 2 });
        return { name, pane: 'price', draw(_, close, plot, digits) {
          const values = AVERAGES[name].compute(close, period);
          plot(line, values);
          return (i) => [[String(period), values[i], digits, stroke]];
        } };
      }),
      ...chosen.map(({ id, pane, create }) => ({ name: t(`${id}.name`), pane, draw: create(adder(pane)) })),
    ];
    applySizes();
    paneLegends.replaceChildren(...panes.slice(1).map(() => node('div', [])));
  }

  /** Recalculates everything from the bars. A live update only touches the last point of each series. */
  function render(target, live) {
    ({ bars, precision, symbol } = target);
    const close = bars.map((b) => b.close);
    const plot = (series, values, offset = 0, color) => {
      const point = (v, i) => {
        if (v === null) return { time: bars[i].time };
        return color ? { time: bars[i].time, value: v + offset, color: color(v, i) } : { time: bars[i].time, value: v + offset };
      };
      if (live) series.update(point(values.at(-1), values.length - 1));
      else series.setData(values.map(point));
    };
    for (const item of built) item.cells = item.draw(bars, close, plot, precision);
  }

  const span = (text, className, color = '') => {
    const result = node('span', text, className);
    result.style.color = color;
    return result;
  };
  function row(name, cells) {
    return node('div', [span(name, 'name'), ...cells.map(([label, value, digits, color]) =>
      node('span', [span(label, 'label', color), span(format(value, digits), 'value')], 'cell'))], 'row');
  }

  function showLegend(i) {
    const { open, high, low, close, volume, session } = bars[i];
    const rowsOf = (wanted) => {
      const rows = new Map(); // averages of one kind share a row
      for (const { name, pane, cells } of built) if (pane === wanted) rows.set(name, [...(rows.get(name) ?? []), ...cells(i)]);
      return [...rows].filter(([, cells]) => cells.length).map(([name, cells]) => row(name, cells));
    };
    const prices = [[t('open'), open], [t('high'), high], [t('low'), low], [t('last'), close]].map((cell) => [...cell, precision]);
    // Last, so that moving over the candles does not push the other rows up and down.
    const hours = session ? [row(session === 'pre' ? t('preMarket') : t('afterHours'), [])] : [];
    legend.replaceChildren(row(symbol, [...prices, [t('vol'), volume, 'compact']]), ...rowsOf('price'), ...hours);
    panes.slice(1).forEach((pane, n) => paneLegends.children[n].replaceChildren(...rowsOf(pane)));
  }

  onPaint(candles, () => {
    let top = 0;
    chart.panes().forEach((pane, i) => {
      const text = i ? paneLegends.children[i - 1] : legend;
      if (text) text.style.visibility = pane.getHeight() < 20 ? 'hidden' : ''; // another pane is enlarged
      if (i && text) text.style.top = `${top + 4}px`;
      top += pane.getHeight() + 1;
    });
  });

  return { build, render, showLegend, enlarge };
}
