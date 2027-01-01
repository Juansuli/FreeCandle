// The drawings, which the server keeps so that every device shows the same ones. The browser has a copy of what the server
// answered last, and the changes that the server has not confirmed yet, which stay here until it does.
import { userData } from './user-data.js';

// { browser, server, sending, waiting }. server is its last answer, { id, drawings: { symbol: [drawing] } }, and waiting the changes,
// { symbol: { id: drawing, or null if it was deleted } }. sending is { batch, changes }: the ones on their way. Without an answer
// they are sent again just the same, so that the server can tell that it already has them.
const KEY = 'drawings';
const OLD = 'drawings:'; // before the server kept them, a list for each symbol
const SOON = 1000; // ms without changes. Moving a drawing makes dozens of changes a second and the server writes each one to its disk
const RETRY = 15_000;
const PATIENCE = 30_000; // for an answer. A connection that is cut can leave a request waiting for many minutes
const OUTLIVES = 60_000; // characters. Browsers refuse larger requests that go on after the page closes

const same = (one, other) => JSON.stringify(one) === JSON.stringify(other);

/** The server refuses the rest, and the chart does not show them. */
const isWhole = ({ points }) => points?.length > 0 && points.every(({ time, price }) => Number.isFinite(time) && Number.isFinite(price));

/** What has to change in one list to get the other, as { id: drawing, or null if it was deleted }. */
export function changesBetween(before, after) {
  const gone = new Map(before.map((drawing) => [drawing.id, drawing]));
  const changes = {};
  for (const drawing of after) {
    if (!same(drawing, gone.get(drawing.id))) changes[drawing.id] = drawing;
    gone.delete(drawing.id);
  }
  for (const id of gone.keys()) changes[id] = null;
  return changes;
}

export function withChanges(list, changes) {
  const result = new Map(list.map((drawing) => [drawing.id, drawing]));
  for (const [id, drawing] of Object.entries(changes)) {
    if (drawing) result.set(id, drawing);
    else result.delete(id);
  }
  return [...result.values()];
}

/** The drawings that only this browser has, because the server lost its file, except the ones in sent that were deleted. */
function lost(known, answer, sent) {
  const changes = {};
  if (known.id === answer.id) return changes;
  for (const [symbol, list] of Object.entries(known.drawings)) {
    const there = new Set(answer.drawings[symbol]?.map(({ id }) => id));
    const missing = list.filter(({ id }) => !there.has(id) && sent?.[symbol]?.[id] !== null);
    if (missing.length) changes[symbol] = changesBetween([], missing);
  }
  return changes;
}

const newId = () => Math.random().toString(36).slice(2);
// Always read again, because another tab can change it.
const stored = () => JSON.parse(localStorage.getItem(KEY))
  ?? { browser: newId(), server: { id: null, drawings: {} }, sending: null, waiting: {} };
const store = (value) => localStorage.setItem(KEY, JSON.stringify(value));

function joined(earlier, later = {}) {
  const result = { ...earlier };
  for (const [symbol, changes] of Object.entries(later)) result[symbol] = { ...result[symbol], ...changes };
  return result;
}
/** Every change that the server has not confirmed. */
const unconfirmed = ({ sending, waiting }) => joined(sending?.changes, waiting);
const count = () => Object.values(unconfirmed(stored())).reduce((total, changes) => total + Object.keys(changes).length, 0);

function addWaiting(symbol, changes) {
  const now = stored();
  store({ ...now, waiting: joined(now.waiting, { [symbol]: changes }) });
}

/** onUpdate runs when another device or another tab could have changed the drawings. onServer(waiting, failure) tells, after each
    request, how many changes only this browser has and, if it failed, why. */
export function createDrawingSync(onUpdate, onServer) {
  let timer = null;
  let busy = false;

  async function sync() {
    clearTimeout(timer);
    if (busy) return; // when it ends it sees what is waiting
    busy = true;
    let failure = null;
    let sending = null;
    try {
      const before = stored();
      if (!before.sending && count()) store({ ...before, sending: { batch: newId(), changes: before.waiting }, waiting: {} });
      const ready = stored();
      sending = ready.sending;
      const body = sending && { browser: ready.browser, ...sending };
      const answer = await userData(sending ? 'POST' : 'GET', 'drawings', body, {
        signal: AbortSignal.timeout(PATIENCE),
        keepalive: document.hidden && JSON.stringify(body).length < OUTLIVES,
      });
      const now = stored();
      const left = now.sending?.batch === sending?.batch ? null : now.sending; // another tab can be sending its own
      store({ ...now, server: answer, sending: left, waiting: joined(lost(now.server, answer, sending?.changes), now.waiting) });
    } catch (error) {
      failure = error;
      // None of them was saved. Joined with the next ones they can be right, as when some are deleted to make room.
      if (error.refused && sending) store({ ...stored(), sending: null, waiting: unconfirmed(stored()) });
    }
    busy = false;
    const waiting = count();
    clearTimeout(timer);
    if (waiting || failure) timer = setTimeout(sync, failure ? RETRY : SOON);
    if (!failure) onUpdate();
    onServer(waiting, failure);
  }

  for (const key of Object.keys(localStorage).filter((name) => name.startsWith(OLD))) {
    addWaiting(key.slice(OLD.length), changesBetween([], JSON.parse(localStorage.getItem(key)).filter(isWhole)));
    localStorage.removeItem(key);
  }
  document.addEventListener('visibilitychange', () => (!document.hidden || count()) && sync());
  window.addEventListener('focus', sync);
  window.addEventListener('storage', ({ key }) => key === KEY && onUpdate());
  sync();

  return {
    of(symbol) {
      const now = stored();
      return withChanges(now.server.drawings[symbol] ?? [], unconfirmed(now)[symbol] ?? {});
    },
    /** Throws if the browser has no room for it. */
    change(symbol, changes) {
      addWaiting(symbol, changes);
      clearTimeout(timer);
      timer = setTimeout(sync, SOON);
    },
  };
}
