// Window with all the dividends and financial reports of the stock on screen.
import { compact, day, money, node, number, today } from './format.js';
import { problem, serverProblem, t } from './i18n.js';
import { fourQuarters, total } from './fundamentals.js';
import { waitForLimit } from './limit.js';
import { onPreferences } from './preferences.js';
import { showFigures, showSummary } from './summary.js';

const $ = (selector) => document.querySelector(selector);
let company = null; // { symbol, price, data } or, while there is nothing to show, { symbol, reason }, an error
let tab = 'dividends';
let period = 'quarters';

const daysBetween = (from, to) => (new Date(to) - new Date(from)) / 86_400_000;
const tiles = (items) => items.map(([label, value]) => node('div', [node('span', label, 'label'), node('span', value)], 'tile'));
const table = (headings, rows) =>
  node('table', [
    node('thead', node('tr', headings.map((heading) => node('th', heading)))),
    node('tbody', rows.map((cells) => node('tr', cells.map((cell) => node('td', cell))))),
  ]);
const note = (text) => node('p', text, 'note');

function dividendTiles({ dividends }, price) {
  if (!dividends.length) return [];
  const now = today();
  const next = dividends.filter((d) => d.exDate > now).at(-1); // newest first, so the last one is the closest
  const shown = next ?? dividends[0];
  const year = dividends.filter((d) => d.exDate <= now && daysBetween(d.exDate, now) < 365);
  const paid = year.reduce((sum, d) => sum + d.amount, 0);
  return tiles([
    [t(next ? 'nextDividend' : 'lastDividend'), t('amountPerShare', money(shown.amount, 'USD', 4))],
    [t('buyBy'), day(shown.buyBy)],
    [t('exDate'), day(shown.exDate)],
    [t('paidOn'), day(shown.payDate)],
    [t('last12Months'), t('yieldOfPrice', money(paid, 'USD', 4), t('percent', number((100 * paid) / price)))],
  ]);
}

function dividendContent({ dividends }) {
  if (!dividends.length) return [note(t('noDividends', company.symbol))];
  const announced = dividends.some((d) => d.exDate > today());
  return [
    note(t('dividendsAbout') + (announced ? '' : t('notAnnounced'))),
    table([t('buyBy'), t('exDate'), t('paidOn'), t('perShare')], dividends.map((d) =>
      [day(d.buyBy), day(d.exDate), day(d.payDate), `${money(d.amount, 'USD', 4)}${d.special ? t('special') : ''}`])),
  ];
}

function reportTiles({ reports }, price) {
  const last = fourQuarters(reports?.quarters ?? []);
  if (!last) return [];
  const eps = total(last, 'eps');
  const ratio = eps == null || reports.currency !== 'USD' ? t('noData') : eps > 0 ? number(price / eps) : t('lossNoRatio');
  return tiles([
    [t('revenue12Months'), compact(total(last, 'revenue'), reports.currency)],
    [t('profit12Months'), compact(total(last, 'profit'), reports.currency)],
    [t('eps12Months'), money(eps, reports.currency)],
    [t('priceToEarnings'), ratio],
    [t('lastQuarter'), day(last[0].end)],
  ]);
}

function reportContent({ reports, reportsError }) {
  if (reportsError) return [note(serverProblem(reportsError).message)];
  if (!reports?.years.length && !reports?.quarters.length) {
    return [note(t('noReports', company.symbol))];
  }
  const shown = reports[period].length ? period : period === 'years' ? 'quarters' : 'years';
  const rows = reports[shown];
  const switcher = node('div', [['quarters', t('quarterly')], ['years', t('yearly')]].map(([value, text]) => {
    const button = node('button', text);
    button.setAttribute('aria-pressed', value === shown);
    button.disabled = !reports[value].length;
    button.addEventListener('click', () => { period = value; render(); });
    return button;
  }), 'switcher');
  const notes = [
    rows.some((r) => r.epsDerived) && t('derivedQuarter'),
    reports.foreign && t('foreignCompany'),
    daysBetween(rows[0].end, today()) > (shown === 'years' ? 500 : 200) && t('oldReports', day(rows[0].end)),
  ].filter(Boolean);
  return [
    switcher,
    ...notes.map(note),
    table([t(shown === 'years' ? 'yearEnded' : 'quarterEnded'), t('revenue'), t('profit'), t('eps')], rows.map((r) =>
      [day(r.end), compact(r.revenue, reports.currency), compact(r.profit, reports.currency), `${r.epsDerived ? '≈ ' : ''}${money(r.eps, reports.currency)}`])),
  ];
}

const TABS = { dividends: [dividendTiles, dividendContent], reports: [reportTiles, reportContent] };

function render() {
  const { symbol, data, reason } = company;
  const { name, industry, exchanges } = data?.reports ?? {};
  $('#company-name').textContent = name ? [name, industry, [...new Set(exchanges)].filter(Boolean).join(', ')].filter(Boolean).join(' · ') : symbol;
  $('#company-content').replaceChildren(...(reason ? [note(reason.message)] : TABS[tab][1](data)));
  renderTiles();
  showSummary(company);
}

const renderTiles = () => $('#company-tiles').replaceChildren(...(company.data ? TABS[tab][0](company.data, company.price) : []));

/** Resolves to the data, or to null for crypto or if another symbol was asked for meanwhile. Fails with the reason if it cannot be loaded. */
export async function showCompany(symbol, isStock, price) {
  const requested = { symbol, price, reason: problem(isStock ? 'loading' : 'noCompany') };
  company = requested;
  render();
  if (!isStock) return null;
  const response = await fetch(`/api/stocks/company?${new URLSearchParams({ symbol })}`).catch(() => null);
  const data = await response?.json();
  if (company !== requested) return null;
  if (response?.status === 429) {
    requested.reason = serverProblem(data);
    render();
    await waitForLimit();
    return company === requested ? showCompany(symbol, isStock, company.price) : null;
  }
  if (!data || data.error) requested.reason = data ? serverProblem(data) : problem('serverDown');
  else Object.assign(requested, { data, reason: null });
  render();
  if (requested.reason) throw requested.reason;
  return requested.data;
}

export function setPrice(price) {
  company.price = price;
  renderTiles();
  showFigures(company);
}

export function openCompany(next) {
  tab = next;
  for (const button of document.querySelectorAll('#company [data-tab]')) button.setAttribute('aria-pressed', button.dataset.tab === tab);
  if (company) render();
  $('#company-body').scrollTop = 0;
  if (!$('#company').open) $('#company').showModal();
}
$('#all-reports').addEventListener('click', () => openCompany('reports'));
onPreferences(() => company && render());
$('#company').addEventListener('click', ({ target }) => target.dataset.tab && openCompany(target.dataset.tab));
