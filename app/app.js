import { createChartEx, CandlestickSeries } from 'lightweight-charts';
import { DrawingManager } from 'lightweight-charts-drawing';
import { createAlertPicker } from './alert-picker.js';
import { createAlerts } from './alerts.js';
import { openCompany, setPrice, showCompany } from './company.js';
import { changesBetween, createDrawingSync } from './drawing-sync.js';
import { createEraser } from './eraser.js';
import { precisionOf, seekingAlphaPage } from './format.js';
import { language, problem, serverProblem, t, translatePage } from './i18n.js';
import { waitForLimit } from './limit.js';
import { createMarkers } from './markers.js';
import { followKeyboard, moveOnPhone, phone, swipeToClose, touch } from './phone.js';
import { color, createPreferences, onPreferences } from './preferences.js';
import { closeChart } from './rosen.js';
import { samePeriod, shadeSessions } from './sessions.js';
import { createStudies, format } from './studies.js';
import { createStudyMenus } from './study-menu.js';
import { isIntraday, LocalTimeScale } from './time-scale.js';
import { createTelegram } from './telegram.js';
import { explainTools } from './tool-help.js';
import { createTouchDrawing, REACH } from './touch-drawing.js';
import { createPanel } from './panels.js';
import { createWatchlist } from './watchlist.js';

const $ = (selector) => document.querySelector(selector);
const FONT = 'Author, system-ui, sans-serif';

translatePage();
document.body.hidden = false;
createPreferences($('#preferences'));
createTelegram($('#preferences'), $('#telegram'));

// Canvas text is not repainted when a font arrives late. Without the font the app still works, with the system one.
await document.fonts.load('300 13px Author').catch(() => {});

const timeScale = new LocalTimeScale();
const chart = createChartEx($('#chart'), timeScale, {
  autoSize: true,
  layout: { fontFamily: FONT },
  grid: { vertLines: { visible: false }, horzLines: { style: 2 } },
  rightPriceScale: { borderVisible: false },
  timeScale: { borderVisible: false, allowBoldLabels: false }, // only weight 300 is loaded
  crosshair: { mode: 0 },
  localization: { dateFormat: 'dd MMM \'yy' },
});
const candles = chart.addSeries(CandlestickSeries, { borderVisible: false });
function styleChart() {
  chart.applyOptions({
    layout: { background: { color: color('panel') }, textColor: color('soft'), fontSize: phone.matches ? 11 : 13, panes: { separatorColor: color('border') } },
    grid: { horzLines: { color: color('hover') } },
    localization: { locale: language() },
  });
  candles.applyOptions({
    upColor: color('candle-up'), downColor: color('candle-down'), wickUpColor: color('wick'), wickDownColor: color('wick'),
  });
}
styleChart();
const MARGINS = { top: 0.1, bottom: 0.16 }; // leaves the bottom to the volume and the icons
chart.priceScale('right').applyOptions({ scaleMargins: MARGINS });
// With a window open its keys must not reach the drawings behind it. This goes before the drawings' own listener.
window.addEventListener('keydown', (event) => {
  if (document.querySelector('dialog[open], :popover-open')) event.stopImmediatePropagation();
}, true);
let plotted = []; // the bars in the chart
const drawings = new DrawingManager(chart, candles, {
  fontFamily: FONT,
  bars: () => plotted, // by default it copies the whole history for every point of every drawing, in every frame
  touchHitTolerance: REACH,
  formatLabel: (label) => (label.id === 'bars-range' ? t('barsRange', label.bars) : undefined),
});

shadeSessions(chart, candles, () => plotted);

const markers = createMarkers(chart, candles, $('#chart'), $('#card'), openCompany);

const studies = createStudies(chart, candles, $('#legend'), $('#pane-legends'));

let view = null; // what is on screen: { symbol, interval, extended, precision, bars }
let socket = null; // crypto: live connection
let refreshTimer = null; // stocks: one request per minute
let asked = null; // the last symbol asked for, on screen or not
let hovered = null; // bar index under the crosshair
let changing = false; // the chart also reports crosshair moves while its series are being replaced
let lastRequest = 0;
let loading = false; // the last request is on its way
let drawn = []; // the drawings as they were last stored or shown
let loadFailure = null; // text that says why what the user asked for is not on screen
let unsaved = false; // the browser had no room for the last change in the drawings
let unsent = null; // text that says why the server does not have the last changes in the drawings
let companyFailure = null; // text that says why the D or E icons are missing

// Messages are functions that return the text, so that they can be written again in another language.
function messageIn(element) {
  let current = () => '';
  const write = () => { element.textContent = current(); };
  onPreferences(write);
  return (text, isError = false) => {
    current = text;
    element.classList.toggle('error', isError);
    write();
  };
}
// The state of the data on screen, which updates by itself, and the result of the last thing the user did.
const setStatus = messageIn($('#status'));
const setHoliday = messageIn($('#holiday'));
const setNotice = messageIn($('#notice'));
function clearNotice() {
  const trouble = unsaved ? () => t('unsaved') : loadFailure ?? unsent ?? companyFailure;
  setNotice(trouble ?? (() => ''), trouble !== null);
}

// US tickers have up to 5 letters (AAPL, BRK.B). Binance pairs are longer (BTCUSDT).
const isStock = (symbol) => /^(?![A-Z]USD[TC]$)[A-Z]{1,5}(\.[A-Z])?$/.test(symbol); // WUSDT is a pair

// Resolves to { bars, last, reopens }. Only for stocks, last is the latest IEX trade, and reopens the epoch time when the
// market opens again if today it is closed for a holiday.
const fetchData = ({ symbol, interval, extended }) =>
  isStock(symbol) ? fetchStock(symbol, interval, extended) : fetchBars(symbol, interval).then((bars) => ({ bars }));

async function fetchStock(symbol, interval, extended) {
  const query = new URLSearchParams({ symbol, interval, ...(extended && { extended }) });
  const response = await fetch(`/api/stocks/bars?${query}`).catch(() => null);
  if (!response) throw problem('serverDown');
  const answer = await response.json();
  if (!response.ok) throw Object.assign(serverProblem(answer), { limited: response.status === 429 });
  const { bars, last, reopens } = answer;
  return { last, reopens, bars: bars.map(([time, open, high, low, close, volume, session]) => ({ time, open, high, low, close, volume, session })) };
}

async function fetchBars(symbol, interval) {
  const query = new URLSearchParams({ symbol, interval, limit: 1000 });
  // Binance sends no CORS header on errors, so a wrong symbol and a dead connection look the same here.
  const response = await fetch(`https://data-api.binance.vision/api/v3/klines?${query}`).catch(() => null);
  if (!response?.ok) throw problem('noBars', symbol);
  return (await response.json()).map(([time, open, high, low, close, volume]) => ({
    time: time / 1000, open: +open, high: +high, low: +low, close: +close, volume: +volume,
  }));
}

const loadFromForm = () =>
  load(() => {
    const symbol = $('#symbol').value.trim().toUpperCase();
    if (!symbol) throw problem('emptySymbol');
    asked = symbol;
    return { symbol, interval: $('#intervals [aria-pressed=true]').dataset.interval, extended: $('#extended').getAttribute('aria-pressed') === 'true' };
  });

async function load(readSettings) {
  const request = ++lastRequest;
  loading = true;
  let settings;
  try {
    settings = readSettings();
    setNotice(() => t('loading'));
    const { bars, last, reopens } = await fetchData(settings);
    if (request !== lastRequest) return;
    loading = false;
    loadFailure = null;
    show(settings, bars);
    clearNotice();
    clearInterval(refreshTimer);
    showHoliday(reopens);
    if (isStock(settings.symbol)) followStock(last);
    else follow();
  } catch (error) {
    if (request !== lastRequest) return;
    const shown = view?.symbol;
    loadFailure = () => (shown ? t('stillShowing', error.message, shown) : error.message);
    setNotice(loadFailure, true);
    if (error.limited) {
      await waitForLimit();
      if (request === lastRequest) load(() => settings);
      return;
    }
    loading = false;
    if (view) pressInterval(view.interval);
    if (socket?.readyState === WebSocket.CLOSED) reloadSoon();
  }
}

// Reloads what is on screen, unless the user asks for something else first.
function reloadSoon() {
  const request = lastRequest;
  setTimeout(() => request === lastRequest && load(() => view), 3000);
}

// Which clock the hours of the chart follow. Daily and longer candles have no hours.
const clock = (interval) => (isIntraday(interval) ? t(touch.matches ? 'localTimesPhone' : 'localTimes') : '');

function showHoliday(reopens) {
  setHoliday(() => {
    if (!reopens) return '';
    const opening = new Date(reopens * 1000);
    const write = (options) => opening.toLocaleString(language(), options);
    return t('holiday', write({ weekday: 'long' }), write({ day: 'numeric', month: 'numeric' }), write({ hour: 'numeric', minute: '2-digit' }));
  });
}

function followStock(last) {
  const followed = view;
  socket?.close();
  socket = null;
  const showStatus = (trade) => setStatus(() => {
    const candles = t('delayed') + clock(followed.interval);
    if (!trade) return candles;
    const when = new Date(trade.time).toLocaleString(language(), { dateStyle: 'short', timeStyle: 'short' });
    return candles + t('lastTrade', trade.price.toLocaleString(language()), when);
  });
  showStatus(last);
  refreshTimer = setInterval(async () => {
    try {
      const fresh = await fetchStock(followed.symbol, followed.interval, followed.extended);
      if (view !== followed) return;
      const added = fresh.bars.length - view.bars.length;
      const range = chart.timeScale().getVisibleLogicalRange();
      const watchingLatest = range.to >= view.bars.length - 1;
      view.bars = fresh.bars;
      render(false);
      setPrice(fresh.bars.at(-1).close);
      const shift = watchingLatest ? added : 0;
      chart.timeScale().setVisibleLogicalRange({ from: range.from + shift, to: range.to + shift });
      showStatus(fresh.last);
      showHoliday(fresh.reopens);
    } catch (error) {
      if (view === followed) setStatus(() => t('staleRetry', error.message), true);
      if (error.limited) waitForLimit();
    }
  }, 60_000);
}

function follow() {
  const { symbol, interval, bars } = view;
  const current = new WebSocket(`wss://data-stream.binance.vision/ws/${symbol.toLowerCase()}@kline_${interval}`);
  socket?.close();
  socket = current;
  setStatus(() => t('connecting'));
  let lastBarClosed = false;
  current.onopen = () => socket === current && setStatus(() => t('live') + clock(interval));
  current.onmessage = ({ data }) => {
    if (socket !== current) return;
    const { k } = JSON.parse(data);
    const bar = { time: k.t / 1000, open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v };
    const last = bars.at(-1);
    if (bar.time < last.time) return;
    if (bar.time > last.time) {
      // The end of the previous bar was missed, so what we have of it is incomplete.
      if (!lastBarClosed) return load(() => view);
      bars.push(bar);
    } else {
      bars[bars.length - 1] = bar;
    }
    lastBarClosed = k.x;
    render(true);
  };
  current.onclose = () => {
    if (socket !== current) return;
    setStatus(() => t('disconnected'), true);
    if (!loading) reloadSoon(); // it would cancel what the user asked for
  };
}

function show(settings, bars) {
  const { symbol, interval, extended } = settings;
  const symbolChanged = view?.symbol !== symbol;
  const rangeChanged = symbolChanged || view.interval !== interval;
  const period = !rangeChanged && view.extended !== extended && samePeriod(chart.timeScale().getVisibleLogicalRange(), view.bars, bars);
  view = null; // nothing reads or saves while the screen mixes the previous view and the next one
  if (symbolChanged) {
    alertPicker.stop();
    markers.setCompany(null);
    drawings.clear();
    drawings.cancelPending();
    unsaved = false;
    companyFailure = null;
  }
  const saved = symbolChanged && drawingSync.of(symbol);

  const { close: lastClose } = bars.at(-1);
  const precision = precisionOf(isStock(symbol), lastClose);
  candles.applyOptions({ priceFormat: { type: 'price', precision, minMove: 10 ** -precision } });

  const next = { symbol, interval, extended, precision, bars };
  hovered = null;
  if (rangeChanged) chart.applyOptions(timeScale.optionsFor(interval));
  render(false, next);
  if (rangeChanged) {
    // Two hundred candles do not fit in a phone, so there it shows the ones that can be told apart.
    const [candles, space] = phone.matches ? [Math.round(chart.timeScale().width() / 5), 5] : [200, 15];
    chart.timeScale().setVisibleLogicalRange({ from: bars.length - candles, to: bars.length + space });
  } else if (period) chart.timeScale().setVisibleLogicalRange(period);
  $('#extended').hidden = !(isStock(symbol) && isIntraday(interval));
  if (symbolChanged) {
    const loaded = drawings.importJSON(saved);
    drawn = drawings.drawings();
    if (loaded !== saved.length) alert(t('recovered', loaded, saved.length, symbol));
  }
  view = next;
  if (symbolChanged) {
    watch(symbol);
    setAlertSymbol(symbol);
    linkSeekingAlpha();
    loadCompany(symbol, lastClose);
  }
}

function linkSeekingAlpha() {
  const page = view && seekingAlphaPage(view.symbol, isStock(view.symbol));
  const link = $('#seeking-alpha');
  link.hidden = !page;
  if (!page) return;
  link.href = page;
  link.title = t('seekingAlphaAbout', view.symbol);
}

async function loadCompany(symbol, price) {
  try {
    const data = await showCompany(symbol, isStock(symbol), price);
    if (!data) return;
    markers.setCompany(data);
    if (!data.reportsError) return;
    const reason = serverProblem(data.reportsError);
    companyFailure = () => t('missingReports', reason.message);
  } catch (error) {
    companyFailure = () => t('missingCompany', error.message);
  }
  clearNotice();
}

function render(live, target = view) {
  const { interval, precision, bars } = target;
  changing = true;
  plotted = bars;
  if (live) candles.update(bars.at(-1));
  else {
    candles.setData(bars);
    markers.setBars(interval, bars);
  }
  studies.render(target, live);
  changing = false;
  studies.showLegend(hovered ?? bars.length - 1);
  $('#close').innerHTML = closeChart(bars, interval, (v) => format(v, precision));
}

chart.subscribeCrosshairMove(({ logical }) => {
  if (!view || changing) return;
  hovered = view.bars[logical] ? logical : null;
  studies.showLegend(hovered ?? view.bars.length - 1);
});

function setUnsaved(value) {
  if (value === unsaved) return;
  unsaved = value;
  clearNotice();
}
drawings.on('change', (now) => {
  if (!view) return;
  try {
    drawingSync.change(view.symbol, changesBetween(drawn, now));
    drawn = now;
    setUnsaved(false);
  } catch {
    setUnsaved(true);
  }
});
const drawingSync = createDrawingSync(() => {
  if (!view || unsaved) return;
  const latest = drawingSync.of(view.symbol);
  if (JSON.stringify(latest) === drawings.exportJSON()) return;
  const shown = view;
  const selected = drawings.selection();
  view = null; // so that this is not saved as a change
  drawings.importJSON(latest);
  drawn = drawings.drawings();
  drawings.select(selected);
  view = shown;
}, (waiting, failure) => {
  if (!failure && !unsent) return;
  unsent = failure && (() => (waiting ? t('drawingsWaiting', waiting, failure.message) : t('drawingsOld', failure.message)));
  if (!loading) clearNotice();
});
function pressTool(tool) {
  $('#chart').classList.toggle('drawing', tool !== ''); // the icons must not take the clicks of a drawing
  for (const button of document.querySelectorAll('[data-tool]')) button.setAttribute('aria-pressed', button.dataset.tool === tool);
  for (const opener of document.querySelectorAll('.opener')) opener.setAttribute('aria-pressed', opener.parentElement.dataset.current === tool);
}
drawings.on('tool', () => pressTool(drawings.tool() ?? ''));
const eraser = createEraser(chart, candles, drawings, () => plotted, $('#eraser'), (on) => pressTool(on ? 'erase' : ''));
createTouchDrawing(chart, candles, drawings, () => plotted, $('#aim'), $('#picked'), eraser.active, () => {
  hovered = null;
  if (view) studies.showLegend(view.bars.length - 1);
});

const alertPicker = createAlertPicker(chart, candles, $('#pick-price'));

function openFlyout(opener) {
  for (const other of document.querySelectorAll('.opener')) other.setAttribute('aria-expanded', other === opener);
}
function setTool(tool) {
  const startErasing = tool === 'erase' && !eraser.active();
  alertPicker.stop();
  if (eraser.active()) eraser.toggle(false);
  drawings.setTool(tool === 'erase' ? null : tool || null);
  if (startErasing) eraser.toggle(true);
}
// A drawing opener picks the last tool used in its group and shows the others, so repeating a tool takes one click.
$('#tools').addEventListener('click', ({ target }) => {
  const button = target.closest('button');
  if (!button) return;
  const { tool } = button.dataset;
  const group = button.closest('.group');
  if (button.className === 'opener') {
    openFlyout(button.getAttribute('aria-expanded') === 'true' ? null : button);
    if (group?.dataset.current) setTool(group.dataset.current);
    return;
  }
  if (tool === undefined) return;
  if (group) {
    group.dataset.current = tool;
    group.querySelector('.opener use').setAttribute('href', `#i-${tool}`);
  }
  openFlyout(null);
  setTool(tool);
});
document.addEventListener('pointerdown', ({ target }) => target.closest('.group, #drawing') || openFlyout(null), true);
$('#reset').addEventListener('click', () => {
  const count = drawings.drawings().length;
  const button = $('#reset-dialog [value=drawings]');
  button.disabled = count === 0;
  button.textContent = count === 0 ? t('resetNoDrawings') : t('resetDrawings', count, view.symbol);
  $('#reset-dialog').returnValue = ''; // it keeps the last answer when the window is closed without choosing
  $('#reset-dialog').showModal();
});
$('#reset-dialog').addEventListener('close', ({ target }) => {
  if (!target.returnValue) return;
  setTool('');
  drawings.clear();
  if (target.returnValue === 'all') clearStudies();
});
function showClose(visible) {
  $('#close-card').inert = !visible;
  $('#show-close').setAttribute('aria-pressed', visible);
}
$('#show-close').addEventListener('click', () => showClose($('#close-card').inert));
$('#hide-close').addEventListener('click', () => showClose(false));
$('#controls').addEventListener('submit', (event) => {
  event.preventDefault();
  loadFromForm();
  if (touch.matches) $('#symbol').blur(); // takes the keyboard away
});
function pressInterval(interval) {
  for (const button of $('#intervals').children) button.setAttribute('aria-pressed', button.dataset.interval === interval);
}
$('#intervals').addEventListener('click', ({ target }) => {
  if (!target.dataset.interval) return;
  pressInterval(target.dataset.interval);
  loadFromForm();
});

$('#extended').setAttribute('aria-pressed', localStorage.getItem('extended-hours') === 'true');
$('#extended').addEventListener('click', ({ target }) => {
  const extended = target.getAttribute('aria-pressed') !== 'true';
  target.setAttribute('aria-pressed', extended);
  localStorage.setItem('extended-hours', extended);
  loadFromForm();
});

function openSymbol(symbol) {
  $('#symbol').value = symbol;
  loadFromForm();
}
createPanel($('#summary'), $('#show-summary'));
const watch = createWatchlist($('#watchlist'), $('#show-watchlist'), $('#follow'), isStock, openSymbol);
const { setSymbol: setAlertSymbol, setAverages: setAlertAverages } = createAlerts($('#alerts'), $('#show-alerts'), $('#fired'), candles, isStock, openSymbol, (done) => {
  setTool('');
  drawings.select([]); // their bar would be in the same place
  if (chart.paneSize(0).height < 20) studies.enlarge(0); // an indicator has the whole height
  alertPicker.start(done);
});
explainTools(document.querySelectorAll('.explained'));
const clearStudies = createStudyMenus($('#averages .flyout'), $('#indicators .flyout'), (chosen) => {
  changing = true; // until render() finishes
  studies.build(chosen);
  setAlertAverages(chosen.averages);
  if (view) render(false);
  requestAnimationFrame(clearLegends); // once the panes have their height
});

// ── Phones ──
// The keyboard of a phone closes with a button of its own, which only leaves the field. What was typed counts as asked for.
$('#symbol').addEventListener('focus', ({ target }) => touch.matches && target.setSelectionRange(0, target.value.length));
$('#symbol').addEventListener('blur', ({ target }) => {
  if (!phone.matches) return;
  const symbol = target.value.trim().toUpperCase();
  if (!symbol) target.value = view?.symbol ?? '';
  else if (symbol !== asked) loadFromForm();
});
for (const button of [$('#tools [data-tool=erase]'), $('#reset')]) moveOnPhone(button, (it) => $('.tool-sheet').append(it));
for (const button of [$('#extended'), $('#show-close'), $('#seeking-alpha')]) moveOnPhone(button, (it) => $('#more').append(it));
moveOnPhone($('#follow'), (it) => $('#watchlist-title').after(it));
$('#more').addEventListener('click', () => $('#preferences').hidePopover());
$('#status').addEventListener('click', ({ target }) => target.classList.toggle('whole')); // on a phone it only shows a line
swipeToClose($('#preferences'), () => $('#preferences').hidePopover());
for (const sheet of document.querySelectorAll('.tool-sheet, .studies')) swipeToClose(sheet, () => openFlyout(null));
followKeyboard();
chart.subscribeDblClick(({ paneIndex }) => touch.matches && view && studies.enlarge(paneIndex));

// The legends are over the candles and the indicators. On a phone there is no room beside them, so each scale leaves the height
// of its legend free.
function clearLegends() {
  if (!phone.matches || hovered !== null) return; // while the finger reads the values the candles must not move
  const legends = [$('#legend'), ...$('#pane-legends').children];
  chart.panes().forEach((pane, i) => {
    const top = Math.min(0.4, (legends[i].offsetHeight + 12) / pane.getHeight());
    pane.priceScale('right').applyOptions({ scaleMargins: { top, bottom: i ? 0.04 : 0.16 } });
  });
}
const sizes = new ResizeObserver(clearLegends);
for (const element of [$('#legend'), $('#chart')]) sizes.observe(element);
phone.addEventListener('change', () => {
  styleChart();
  if (!phone.matches) chart.panes().forEach((pane, i) => pane.priceScale('right').applyOptions({ scaleMargins: i ? { top: 0.2, bottom: 0.1 } : MARGINS }));
});

onPreferences(() => {
  styleChart();
  markers.translate();
  drawings.redraw();
  linkSeekingAlpha();
});
loadFromForm();
