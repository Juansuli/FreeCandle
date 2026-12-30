// The panel on the right with the symbols the user follows: their price, a click to open them, and a mark to remove them.
import { number, node, precisionOf } from './format.js';
import { problem, serverProblem, t } from './i18n.js';
import { createPanel } from './panels.js';
import { onPreferences } from './preferences.js';

const read = (key) => JSON.parse(localStorage.getItem(key));

export const ask = (url) => fetch(url).catch(() => { throw problem('noConnection'); });

async function stockQuotes(symbols) {
  const response = await ask(`/api/stocks/quotes?${new URLSearchParams({ symbols })}`);
  if (!response.ok) throw serverProblem(await response.json());
  return response.json();
}
async function cryptoQuotes(symbols) {
  const query = new URLSearchParams({ symbols: JSON.stringify(symbols), type: 'MINI' });
  const response = await ask(`https://data-api.binance.vision/api/v3/ticker/tradingDay?${query}`);
  if (!response.ok) throw problem('binanceError', response.status);
  // The day opens at the price the previous one closed.
  return Object.fromEntries((await response.json()).map((t) => [t.symbol, [+t.lastPrice, +t.openPrice]]));
}

/** follow is the button that adds or removes the symbol on screen. Returns the function that tells which one it is. */
export function createWatchlist(panel, toggle, follow, isStock, open) {
  const list = panel.querySelector('ul');
  const note = panel.querySelector('.note');
  const remove = panel.querySelector('.danger');
  let symbols = read('watchlist') ?? [];
  let quotes = {}; // symbol -> [price, previous close]
  let failure = null; // of the last request for quotes
  let current = null;
  const marked = new Set();

  function row(symbol) {
    const mark = node('input', []);
    Object.assign(mark, { type: 'checkbox', checked: marked.has(symbol), ariaLabel: t('mark', symbol) });
    mark.addEventListener('change', () => { marked[mark.checked ? 'add' : 'delete'](symbol); draw(); });
    const cells = [node('span', symbol)];
    if (quotes[symbol]?.[0] > 0) { // Binance gives 0 for the coins it no longer trades
      const [price, previous] = quotes[symbol];
      cells.push(node('span', number(price, precisionOf(isStock(symbol), price)), 'price'));
      const change = previous && (price / previous - 1) * 100;
      if (previous) cells.push(node('span', t('percent', `${change > 0 ? '+' : ''}${number(change)}`), change < 0 ? 'down' : 'up'));
    }
    const link = node('button', cells);
    link.setAttribute('aria-current', symbol === current);
    link.addEventListener('click', () => open(symbol));
    return node('li', [mark, link]);
  }
  function draw() {
    list.replaceChildren(...symbols.map(row));
    panel.querySelector('.empty').hidden = symbols.length > 0;
    remove.hidden = marked.size === 0;
    remove.textContent = t('removeMarked', marked.size);
    const followed = symbols.includes(current);
    follow.hidden = !current;
    follow.setAttribute('aria-pressed', followed);
    follow.textContent = t(followed ? 'following' : 'follow', current);
    note.textContent = failure ? t('staleQuotes', failure.message) : '';
  }

  async function refresh() {
    if (panel.inert || !symbols.length) return;
    const stocks = symbols.filter(isStock);
    const coins = symbols.filter((symbol) => !isStock(symbol));
    const answers = await Promise.allSettled([stocks.length && stockQuotes(stocks), coins.length && cryptoQuotes(coins)]);
    for (const { value } of answers) Object.assign(quotes, value);
    failure = answers.find(({ reason }) => reason)?.reason;
    draw();
  }
  function save(next) {
    localStorage.setItem('watchlist', JSON.stringify(next));
    adopt(next);
  }
  function adopt(next) {
    symbols = next;
    for (const symbol of marked) if (!symbols.includes(symbol)) marked.delete(symbol);
    draw();
  }

  follow.addEventListener('click', () => {
    if (symbols.includes(current)) return save(symbols.filter((symbol) => symbol !== current));
    save([...symbols, current]);
    show(true);
  });
  remove.addEventListener('click', () => save(symbols.filter((symbol) => !marked.has(symbol))));
  window.addEventListener('storage', ({ key, newValue }) => { // another tab saved the list
    if (key !== 'watchlist') return;
    adopt(JSON.parse(newValue) ?? []);
    refresh();
  });
  onPreferences(draw);
  setInterval(refresh, 60_000);
  draw();
  const show = createPanel(panel, toggle, refresh);

  return (symbol) => { current = symbol; draw(); };
}
