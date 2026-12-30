// The alerts, on a price or on an average: the panel of the bell, the lines of the prices on the chart, and the messages of the
// ones that went off. The server keeps them and looks at the prices, in alerts.py. Here they are only shown and changed.
import { day, node, number, parsePrice, precisionOf } from './format.js';
import { button } from './help.js';
import { language, problem, serverProblem, t } from './i18n.js';
import { createPanel } from './panels.js';
import { phone, touch } from './phone.js';
import { color, onPreferences } from './preferences.js';
import { userData } from './user-data.js';

const price = (value) => number(value, 8);

/** How an alert shows on the chart. */
export const lineAt = (target) => ({
  price: target, color: color('alert'), lineWidth: 1, lineStyle: 3, title: t('alert'), axisLabelColor: color('alert'), axisLabelTextColor: color('panel'),
});

/** Two notes made here, so that there is no file to load. */
function playSound() {
  if (!navigator.userActivation.hasBeenActive) return; // browsers keep a page silent until the first click on it
  const audio = new AudioContext();
  [660, 880].forEach((frequency, i) => {
    const start = audio.currentTime + 0.05 + i * 0.18;
    const note = new OscillatorNode(audio, { frequency });
    const volume = new GainNode(audio, { gain: 0 });
    volume.gain.setValueAtTime(0.25, start);
    volume.gain.exponentialRampToValueAtTime(0.001, start + 0.4);
    note.connect(volume).connect(audio.destination);
    note.start(start);
    note.stop(start + 0.4);
    if (i) note.onended = () => audio.close();
  });
}

// Phones do not let a page show notifications, and in some of them only asking is an error. There, Telegram does it.
const notifications = () => 'Notification' in window && !touch.matches;

/** What the alert waits for: its price, or the name of its average. */
const goalOf = ({ target, average }) => (average ? `${average.kind} ${average.period}` : price(target));
function headline(alert) {
  const { side, symbol, average } = alert;
  if (average) return side === 'below' ? t('alertClosedAbove', symbol, goalOf(alert)) : t('alertClosedBelow', symbol, goalOf(alert));
  return side === 'below' ? t('alertRose', symbol, goalOf(alert)) : t('alertFell', symbol, goalOf(alert));
}

/** messages is where the alerts that went off stay until the user closes them, and series the one that gets the lines.
    pickPrice(done) lets the user choose a price on the chart. Returns { setSymbol, setAverages }, to tell which symbol and
    averages, as [{ name, period }], are on the chart. */
export function createAlerts(panel, toggle, messages, series, isStock, open, pickPrice) {
  const [form, averageForm] = panel.querySelectorAll('form');
  const [input, create, pick] = [form.querySelector('input'), form.querySelector('button'), form.querySelector('.pick-price')];
  const [averages, createOnAverage] = [averageForm.querySelector('select'), averageForm.querySelector('button')];
  let state = null; // what the server answered last: { alerts, prices, failure }
  let current = null;
  let lines = [];
  let refusal = null; // why the last thing the user asked for was not done
  let unreachable = null; // why the last question to the server had no answer
  let changes = 0; // an answer from before a change is old

  /** A finished candle in words: its day, its close and the average, with the decimals of the chart. */
  function candleText(symbol, candle) {
    const digits = precisionOf(isStock(symbol), candle.price);
    return t('alertCandle', day(candle.day), number(candle.price, digits), number(candle.average, digits));
  }
  function whenFired({ symbol, average, fired }) {
    if (average) return candleText(symbol, fired);
    if (!fired.time) return t('alertMissed', price(fired.price));
    return t('alertFiredAt', new Date(fired.time * 1000).toLocaleString(language(), { dateStyle: 'short', timeStyle: 'short' }), price(fired.price));
  }
  function waiting({ symbol, average, side, last }) {
    if (average) return `${side === 'below' ? t('alertIsBelow') : t('alertIsAbove')} ${candleText(symbol, last)}`;
    const latest = state.prices[symbol];
    return (side === 'below' ? t('alertWaitsRise') : t('alertWaitsFall')) + (latest ? t('alertLatest', price(latest)) : '');
  }
  function row(alert) {
    const { id, symbol, fired } = alert;
    const link = button([node('span', symbol), node('span', goalOf(alert)), node('small', fired ? whenFired(alert) : waiting(alert))], fired ? 'fired' : '', '', () => open(symbol));
    link.setAttribute('aria-current', symbol === current);
    return node('li', [link, button('✕', 'remove', t('deleteAlert', symbol, goalOf(alert)), () => change('DELETE', 'alerts', { id }))]);
  }
  function draw() {
    const alerts = state?.alerts ?? [];
    panel.querySelector('ul').replaceChildren(...alerts.map(row));
    panel.querySelector('.empty').hidden = !state || alerts.length > 0;
    form.querySelector('label span').textContent = t('alertPrice', current ?? '');
    averageForm.querySelector('label span').textContent = t('alertAverage', current ?? '');
    create.disabled = pick.disabled = createOnAverage.disabled = !current;
    panel.querySelector('.refusal').textContent = refusal?.message ?? '';
    const stale = state?.failure && serverProblem(state.failure);
    panel.querySelector('.failure').textContent = unreachable?.message ?? (stale ? t('staleQuotes', stale.message) : '');
    lines.forEach((line) => series.removePriceLine(line));
    lines = alerts.filter(({ symbol, target, fired }) => target && symbol === current && !fired).map(({ target }) => series.createPriceLine(lineAt(target)));
    messages.replaceChildren(...alerts.filter(({ fired, seen }) => fired && !seen).map((alert) => node('div', [
      node('h2', headline(alert)),
      node('p', whenFired(alert)),
      button('✕', 'x', t('close'), () => change('POST', 'alerts/seen', { id: alert.id })),
    ])));
  }

  function announce(fired) {
    playSound();
    if (!notifications() || Notification.permission !== 'granted') return;
    for (const alert of fired) {
      const notification = new Notification(headline(alert), { body: whenFired(alert), tag: alert.id }); // with a tag, two tabs show one
      notification.onclick = () => { window.focus(); open(alert.symbol); };
    }
  }
  function receive(answer) {
    const known = state && new Map(state.alerts.map((alert) => [alert.id, alert]));
    const same = !unreachable && JSON.stringify(answer) === JSON.stringify(state);
    state = answer;
    unreachable = null;
    if (!same) draw();
    // The ones that went off with the page closed only leave their message.
    const fired = known ? answer.alerts.filter(({ id, fired: now }) => now && known.has(id) && !known.get(id).fired) : [];
    if (fired.length) announce(fired);
  }
  async function change(method, path, body) {
    changes += 1;
    refusal = null;
    try {
      receive(await userData(method, path, body));
      return true;
    } catch (error) {
      refusal = error;
      draw();
      return false;
    }
  }
  async function refresh() {
    const asked = changes;
    try {
      const answer = await userData('GET', 'alerts');
      if (asked === changes) receive(answer);
    } catch (error) {
      unreachable = error;
      draw();
    }
  }

  function add(path, goal) {
    if (notifications() && Notification.permission === 'default') Notification.requestPermission();
    return change('POST', path, { symbol: current, language: language(), ...goal });
  }
  const createAt = (target) => add('alerts', { target });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const target = parsePrice(input.value, language());
    if (!(target > 0)) {
      refusal = problem('alertNeedsPrice');
      return draw();
    }
    create.disabled = true;
    if (await createAt(target)) input.value = '';
    draw();
  });
  averageForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const [kind, period] = averages.value.split(' ');
    createOnAverage.disabled = true;
    await add('alerts/average', { kind, period: Number(period) });
    draw();
  });

  const show = createPanel(panel, toggle);
  pick.addEventListener('click', () => {
    if (phone.matches) show(false); // there the panel covers the chart
    pickPrice(async (target) => {
      if (!await createAt(target)) show(true); // it says why
    });
  });
  onPreferences(draw);
  setInterval(refresh, 15_000);
  draw();
  refresh();

  return {
    setSymbol(symbol) {
      current = symbol;
      refusal = null;
      draw();
    },
    setAverages(shown) {
      const names = shown.map(({ name, period }) => `${name} ${period}`);
      const chosen = names.includes(averages.value) ? averages.value : names.at(-1); // the longest one, for the long trend
      averages.replaceChildren(...names.map((name) => new Option(name, name, false, name === chosen)));
      averageForm.hidden = !names.length;
      panel.querySelector('.no-averages').hidden = names.length > 0;
    },
  };
}
