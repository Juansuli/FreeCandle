// Dividend and earnings icons at the bottom of the price pane, and the card that each one opens.
import { compact, day, money, node, today } from './format.js';
import { t } from './i18n.js';
import { onPaint } from './paint.js';

const BARS_PER_DAY = { '15m': [26, 64], '1h': [7, 17], '4h': [2, 5] }; // without and with extended hours
// The candles of a day go from 08:00 UTC, the earliest pre-market, to 01:00 UTC of the next date, the latest after-hours.
const DAY_STARTS = 5 * 3600;
const isoDay = (time) => new Date(time * 1000).toISOString().slice(0, 10);

/** Position of a date on the time scale; past the last bar it counts the sessions to come. null: before the first bar. */
export function barIndex(iso, interval, bars, sessions) {
  const time = Date.parse(iso) / 1000;
  const last = bars.length - 1;
  const perDay = BARS_PER_DAY[interval]?.[bars.some((b) => b.session) ? 1 : 0];
  const starts = perDay ? DAY_STARTS : 0;
  const lastDay = isoDay(bars[last].time - starts);
  if (iso < isoDay(bars[0].time - starts)) return null;
  if (iso <= lastDay) return perDay ? bars.findIndex((b) => b.time >= time + starts) : bars.findLastIndex((b) => b.time <= time);
  if (interval === '1w') return last + Math.floor((time - bars[last].time) / (7 * 86400));
  if (interval === '1M') {
    const months = (text) => 12 * text.slice(0, 4) + +text.slice(5, 7);
    return last + months(iso) - months(lastDay);
  }
  const ahead = sessions.filter((d) => d > lastDay && d <= iso).length;
  return last + (perDay && ahead ? (ahead - 1) * perDay + 1 : ahead);
}

const long = (iso) => day(iso, { weekday: 'short' });
const row = (label, value) => node('div', [node('span', label, 'label'), node('span', value)], 'card-row');
const big = (label, value, unit) => [node('div', label), node('div', [value, node('small', ` ${unit}`)], 'big')];

function dividendContent(d) {
  const step = (label, iso) =>
    node('div', [node('span', iso && iso <= today() ? '✓' : '', 'dot'), node('span', label), node('span', long(iso))], 'step');
  const steps = node('div', [step(t('exDate'), d.exDate), step(t('payment'), d.payDate)], 'steps');
  steps.classList.toggle('done', d.payDate !== null && d.payDate <= today());
  const amount = money(d.amount, '', 4).trim();
  return [...big(t(d.special ? 'specialAmount' : 'amount'), amount, 'USD'), steps, row(t('lastDayToBuy'), long(d.buyBy))];
}
function earningsCard(q, currency) {
  const eps = q.eps == null ? t('noData') : `${q.epsDerived ? '≈ ' : ''}${money(q.eps, '').trim()}`;
  return [t('earnings'), [
    ...big(t('eps'), eps, q.eps == null ? '' : currency),
    row(t('revenue'), compact(q.revenue, currency)),
    row(t('profit'), compact(q.profit, currency)),
    row(t('quarterEnded'), day(q.end)),
    row(t('announcedOn'), long(q.announced)),
  ]];
}
const estimateCard = (iso) => [t('nextReport'), [
  ...big(t('estimatedDate'), `≈ ${day(iso)}`, ''),
  node('p', t('estimateAbout')),
]];

export function createMarkers(chart, series, container, card, onMore) {
  const layer = node('div', [], 'markers');
  container.append(layer);
  let items = []; // { iso, button, index }
  let bars, interval, sessions = [];
  let open = null; // { item, x } while a card is on screen

  function add(iso, className, text, titleKey, tab, content) {
    const button = node('button', text, `marker ${className}`);
    button.title = t(titleKey);
    const item = { iso, button, titleKey, index: null };
    button.addEventListener('click', () => {
      const [heading, body] = content();
      const more = node('button', t(tab === 'dividends' ? 'moreDividends' : 'moreEarnings'), 'more');
      more.addEventListener('click', () => { card.hidePopover(); onMore(tab); });
      card.replaceChildren(node('h2', heading), ...body, more);
      card.showPopover();
      const at = button.getBoundingClientRect();
      card.style.left = `${Math.min(Math.max(8, at.x + at.width / 2 - card.offsetWidth / 2), innerWidth - card.offsetWidth - 8)}px`;
      card.style.top = `${Math.max(8, at.y - card.offsetHeight - 10)}px`;
      open = { item, x: button.style.left };
    });
    items.push(item);
  }

  function locate() {
    for (const item of items) item.index = barIndex(item.iso, interval, bars, sessions);
    place();
  }

  function place() {
    const bottom = chart.panes()[0].getHeight();
    const width = chart.timeScale().width();
    const rows = [[], []]; // x of the icons already placed in each row, from the bottom up
    for (const { button, index } of items) {
      const x = index === null ? null : chart.timeScale().logicalToCoordinate(index);
      // What does not fit is left out until the user zooms in. Newest come first, so they win.
      const usable = button.classList.contains('dividend') ? 1 : 2;
      const level = rows.slice(0, usable).findIndex((row) => row.every((other) => Math.abs(other - x) >= 24));
      button.hidden = x === null || x < 0 || x > width || level < 0;
      if (button.hidden) continue;
      rows[level].push(x);
      button.style.left = `${x}px`;
      button.style.top = `${bottom - 16 - 25 * level}px`;
    }
    if (open && open.item.button.style.left !== open.x) card.hidePopover();
  }
  card.addEventListener('toggle', ({ newState }) => newState === 'closed' && (open = null));
  onPaint(series, () => items.length && place());

  return {
    translate() {
      for (const { button, titleKey } of items) button.title = t(titleKey);
    },
    setBars(nextInterval, nextBars) {
      [interval, bars] = [nextInterval, nextBars];
      if (items.length) locate();
    },
    setCompany(data) {
      items = [];
      sessions = data?.sessions ?? [];
      const { quarters = [], currency, nextReport } = data?.reports ?? {};
      // A regular and a special dividend can share the date, and then they share the icon.
      for (const [exDate, group] of Object.entries(Object.groupBy(data?.dividends ?? [], (d) => d.exDate))) {
        add(exDate, 'dividend', 'D', 'dividend', 'dividends', () => [t('dividends'), group.flatMap(dividendContent)]);
      }
      if (nextReport) add(nextReport, 'estimate', '≈E', 'nextReportEstimated', 'reports', () => estimateCard(nextReport));
      for (const q of quarters) add(q.announced, 'earnings', 'E', 'earnings', 'reports', () => earningsCard(q, currency));
      layer.replaceChildren(...items.map(({ button }) => button));
      if (items.length) locate();
    },
  };
}
