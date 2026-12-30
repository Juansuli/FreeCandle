// The panel on the right with the main figures of the company on screen and a chart of its revenue and profit.
import { compact, day, node, number, today } from './format.js';
import { figures } from './fundamentals.js';
import { language, serverProblem, t } from './i18n.js';

const $ = (selector) => document.querySelector(selector);
const PERIODS = 8;
let period = 'quarters';

const amount = (value) => compact(value, '').trim();
const percent = (value, options) =>
  value == null ? t('noData') : t('percent', value.toLocaleString(language(), { maximumFractionDigits: 1, ...options }));
const change = (value) => percent(value, { signDisplay: 'exceptZero' });

function section(title, rows) {
  return [
    node('h3', title),
    node('dl', rows.map(([label, value, growth]) => node('div', [
      node('dt', label),
      node('dd', growth == null ? value : [value, node('span', change(growth), growth < 0 ? 'down' : 'up')]),
    ]))),
  ];
}

function sections({ reports }, price) {
  const found = figures(reports, price);
  if (!found) return [node('p', t('notEnoughReports'))];
  const { balance, currency } = reports;
  const { earningsRatio: ratio } = found;
  const old = Math.round((new Date(today()) - new Date(found.end)) / 86_400_000) > (found.yearly ? 500 : 200);
  return [
    ...(old ? [node('p', t('oldReports', day(found.end)))] : []),
    ...section(t(found.yearly ? 'yearTo' : 'twelveMonthsTo', day(found.end), currency), [
      [t('revenue'), amount(found.revenue), found.revenueGrowth],
      [t('profit'), amount(found.profit), found.profitGrowth],
      [t('operatingMargin'), percent(found.operatingMargin)],
      [t('netMargin'), percent(found.netMargin)],
      [t('freeCash'), amount(found.freeCash)],
    ]),
    ...(balance ? section(t('balanceAt', day(balance.end)), [[t('cash'), amount(balance.cash)], [t('debt'), amount(balance.debt)]]) : []),
    ...section(t('onTheMarket'), [
      [t('marketValue'), `${found.marketValue && found.marketValueDerived ? '≈ ' : ''}${amount(found.marketValue)}`],
      [t('priceToEarnings'), ratio == null ? t('noData') : ratio === 'loss' ? t('lossNoRatio') : number(ratio)],
      [t('sharesChange'), change(found.sharesChange)],
    ]),
  ];
}

/** Two bars for each period, from the oldest to the newest. The one under the mouse or with the focus is read below. */
function bars(rows, shown, currency) {
  const series = ['revenue', 'profit'];
  const values = rows.flatMap((row) => series.map((key) => row[key] ?? 0));
  const top = Math.max(0, ...values);
  const span = top - Math.min(0, ...values) || 1;
  const reading = node('div', [], 'reading');
  const read = (row) => reading.replaceChildren(
    node('p', `${t(shown === 'years' ? 'yearEnded' : 'quarterEnded')} ${day(row.end)}`),
    ...series.map((key) => node('p', [node('i', '', key), node('span', t(key)), node('span', compact(row[key], currency))])),
  );
  const columns = rows.map((row) => {
    const column = node('button', series.map((key) => {
      const value = row[key] ?? 0;
      const bar = node('i', '', `${key}${value < 0 ? ' loss' : ''}`);
      bar.style.top = `${(100 * (top - Math.max(0, value))) / span}%`;
      bar.style.height = `${(100 * Math.abs(value)) / span}%`;
      return bar;
    }));
    column.ariaLabel = [day(row.end), ...series.map((key) => `${t(key)}: ${compact(row[key], currency)}`)].join(', ');
    for (const event of ['pointerenter', 'focus', 'click']) column.addEventListener(event, () => read(row));
    return column;
  });
  const zero = node('span', '', 'zero');
  zero.style.top = `${(100 * top) / span}%`;
  const plot = node('div', [...columns, zero], 'columns');
  const month = (row) => day(row.end, { day: undefined });
  plot.addEventListener('pointerleave', () => read(rows.at(-1)));
  read(rows.at(-1));
  return [plot, node('div', [node('span', month(rows[0])), node('span', month(rows.at(-1)))], 'dates'), reading];
}

function chart(reports) {
  const shown = reports[period].length ? period : period === 'years' ? 'quarters' : 'years';
  const switcher = node('div', [['quarters', t('quarterly')], ['years', t('yearly')]].map(([value, text]) => {
    const button = node('button', text);
    button.setAttribute('aria-pressed', value === shown);
    button.disabled = !reports[value].length;
    button.addEventListener('click', () => { period = value; $('#summary-chart').replaceChildren(...chart(reports)); });
    return button;
  }), 'switcher');
  return [switcher, ...bars(reports[shown].slice(0, PERIODS).reverse(), shown, reports.currency)];
}

/** Takes what company.js knows about the symbol on screen. */
export function showSummary({ symbol, price, data, reason }) {
  const { reports, reportsError } = data ?? {};
  const known = Boolean(reports?.years.length || reports?.quarters.length);
  const message = reason?.message ?? (reportsError ? serverProblem(reportsError).message : known ? '' : t('noReports', symbol));
  $('#summary-name').textContent = reports?.name ?? symbol;
  $('#summary-message').textContent = message;
  $('#summary-known').hidden = !known;
  $('#summary-chart').replaceChildren(...(known ? chart(reports) : []));
  showFigures({ price, data });
}

/** Only the figures, which follow the price. The chart stays as it is under the mouse. */
export function showFigures({ price, data }) {
  const { reports } = data ?? {};
  $('#summary-figures').replaceChildren(...(reports?.years.length || reports?.quarters.length ? sections(data, price) : []));
}
