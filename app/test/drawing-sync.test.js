import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import { changesBetween, createDrawingSync, withChanges } from '../drawing-sync.js';

const line = (id, price = 100) => ({ id, kind: 'horizontal-line', points: [{ time: 1, price }] });

test('only the drawings that are new, changed or deleted are sent', () => {
  const before = [line('a'), line('b'), line('c')];
  assert.deepEqual(changesBetween(before, [line('a'), line('b', 120), line('d')]), { b: line('b', 120), c: null, d: line('d') });
  assert.deepEqual(changesBetween(before, structuredClone(before)), {});
});

test('the changes of this browser go over what the server has, and the rest stays', () => {
  const list = [line('a'), line('b'), line('other')];
  assert.deepEqual(withChanges(list, { a: line('a', 120), b: null, c: line('c') }), [line('a', 120), line('other'), line('c')]);
});

// ── Whole browsers against a server ──
let server; // { id, drawings, applied, requests, options, down, silent, refuses }
let listeners;
const settle = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };

/** Each browser has its own storage, and is the one in use until another one is opened. */
function open(storage = {}) {
  globalThis.localStorage = Object.defineProperties(storage, {
    getItem: { value: (key) => storage[key] ?? null, configurable: true },
    setItem: { value: (key, value) => { storage[key] = value; }, configurable: true },
    removeItem: { value: (key) => { delete storage[key]; }, configurable: true },
  });
  const seen = [];
  listeners = {};
  return { storage, seen, sync: createDrawingSync(() => {}, (waiting, failure) => seen.push([waiting, Boolean(failure)])) };
}

beforeEach(() => {
  mock.restoreAll();
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout'] });
  server = { id: null, drawings: {}, applied: {}, requests: [], options: [], down: false, silent: false, refuses: () => false };
  globalThis.document = { documentElement: { lang: 'es' }, hidden: false, addEventListener: (type, run) => { listeners[type] = run; } };
  globalThis.window = { addEventListener() {} };
  globalThis.fetch = async (path, { method, body, ...options }) => {
    server.requests.push(method);
    server.options.push(options);
    if (server.down) throw new TypeError('no connection');
    const { browser, batch, changes } = body ? JSON.parse(body) : { changes: {} };
    if (server.refuses(changes)) return { ok: false, json: async () => ({ error: 'tooManyDrawings', values: [1] }) };
    const repeated = batch && server.applied[browser] === batch;
    if (batch) server.applied[browser] = batch;
    for (const [symbol, changed] of Object.entries(repeated ? {} : changes)) {
      server.id ??= 'file';
      const kept = (server.drawings[symbol] ?? []).filter(({ id }) => !(id in changed));
      server.drawings[symbol] = [...kept, ...Object.values(changed).filter(Boolean)];
    }
    const answer = structuredClone({ id: server.id, drawings: server.drawings });
    if (server.silent) return new Promise((_, reject) => { options.signal?.addEventListener('abort', () => reject(options.signal.reason)); });
    return { ok: true, json: async () => answer };
  };
});

test('moving a drawing for a second is one request', async () => {
  const { sync } = open();
  await settle();
  for (let i = 0; i < 60; i += 1) {
    sync.change('KO', { a: line('a', i) });
    mock.timers.tick(16);
  }
  mock.timers.tick(1000);
  await settle();
  assert.deepEqual(server.requests, ['GET', 'POST']);
  assert.deepEqual(server.drawings.KO, [line('a', 59)]);
});

test('the drawings from before go up once, those of every symbol, and join the ones of another device', async () => {
  const mac = open({ 'drawings:KO': JSON.stringify([line('mac')]), 'drawings:BTCUSDT': JSON.stringify([line('coin')]), theme: 'dark' });
  await settle();
  const pc = open({ 'drawings:KO': JSON.stringify([line('pc')]) });
  await settle();
  assert.deepEqual(server.drawings, { KO: [line('mac'), line('pc')], BTCUSDT: [line('coin')] });
  assert.deepEqual(pc.sync.of('KO'), [line('mac'), line('pc')]);
  assert.deepEqual(Object.keys(mac.storage).sort(), ['drawings', 'theme']);
  open(mac.storage);
  await settle();
  assert.deepEqual(server.requests, ['POST', 'POST', 'GET']);
});

test('with the server down a drawing stays, also after closing the page, and is sent when it comes back', async () => {
  server.down = true;
  const first = open({ 'drawings:KO': JSON.stringify([line('old')]) });
  await settle();
  first.sync.change('KO', { new: line('new'), old: null });
  mock.timers.tick(1000);
  await settle();
  assert.deepEqual(first.seen.at(-1), [2, true]);
  const again = open(first.storage);
  assert.deepEqual(again.sync.of('KO'), [line('new')]);
  await settle();
  server.down = false;
  for (const ms of [15_000, 1000]) { // first the ones that were already sent, and then the rest
    mock.timers.tick(ms);
    await settle();
  }
  assert.deepEqual(again.seen.at(-1), [0, false]);
  assert.deepEqual(server.drawings.KO, [line('new')]);
});

test('without room in the browser the page hears about it', async () => {
  const { sync, storage } = open();
  await settle();
  Object.defineProperty(storage, 'setItem', { value() { throw new DOMException('full', 'QuotaExceededError'); } });
  assert.throws(() => sync.change('KO', { a: line('a') }), { name: 'QuotaExceededError' });
});

test('a change made while the answer is on its way is sent after it', async () => {
  const { sync } = open();
  await settle();
  sync.change('KO', { a: line('a'), b: line('b') });
  mock.timers.tick(1000);
  sync.change('KO', { a: line('a', 120), b: null });
  await settle();
  assert.deepEqual(sync.of('KO'), [line('a', 120)]);
  mock.timers.tick(1000);
  await settle();
  assert.deepEqual(server.drawings.KO, [line('a', 120)]);
});

test('if the server lost its file, what this browser had goes up again, except what it deleted', async () => {
  const { sync } = open({ 'drawings:KO': JSON.stringify([line('a'), line('b')]), 'drawings:BTCUSDT': JSON.stringify([line('coin')]) });
  await settle();
  Object.assign(server, { id: 'new', drawings: { KO: [line('there')] } });
  sync.change('KO', { b: null });
  for (let i = 0; i < 2; i += 1) {
    mock.timers.tick(1000);
    await settle();
  }
  assert.deepEqual(server.drawings, { KO: [line('there'), line('a')], BTCUSDT: [line('coin')] });
});

test('what another device deleted does not come back when the answer to its change was lost', async () => {
  const controller = new AbortController();
  mock.method(AbortSignal, 'timeout', () => controller.signal);
  const phone = open();
  await settle();
  server.silent = true;
  phone.sync.change('KO', { a: line('a') });
  mock.timers.tick(1000);
  await settle();
  assert.deepEqual(server.drawings.KO, [line('a')]); // it arrived, and the phone does not know
  server.silent = false;
  server.drawings.KO = []; // deleted on the computer
  const again = open(phone.storage);
  await settle();
  assert.deepEqual([server.drawings.KO, again.sync.of('KO'), again.seen.at(-1)], [[], [], [0, false]]);
});

test('a request without an answer is given up, said and tried again', async () => {
  const controller = new AbortController();
  mock.method(AbortSignal, 'timeout', () => controller.signal);
  const { sync, seen } = open();
  await settle();
  server.silent = true;
  sync.change('KO', { a: line('a') });
  mock.timers.tick(1000);
  await settle();
  controller.abort();
  await settle();
  assert.deepEqual(seen.at(-1), [1, true]);
  server.silent = false;
  mock.timers.tick(15_000);
  await settle();
  assert.deepEqual([seen.at(-1), server.drawings.KO], [[0, false], [line('a')]]);
});

test('a refusal does not keep the changes that would solve it from being sent', async () => {
  server.refuses = ({ KO }) => KO?.a;
  const { sync, seen } = open({ 'drawings:KO': JSON.stringify([line('a')]) });
  await settle();
  assert.deepEqual(seen, [[1, true]]);
  sync.change('KO', { a: null, b: line('b') });
  mock.timers.tick(1000);
  await settle();
  assert.deepEqual([server.drawings.KO, sync.of('KO')], [[line('b')], [line('b')]]);
});

test('an old drawing that the chart could not show does not stop the others', async () => {
  const broken = [{ ...line('null'), points: [{ time: 1, price: null }] }, { ...line('empty'), points: [] }, { id: 'none', kind: 'ray' }];
  open({ 'drawings:KO': JSON.stringify([...broken, line('good')]) });
  await settle();
  assert.deepEqual(server.drawings.KO, [line('good')]);
});

test('closing the page sends what is waiting with a request that outlives it', async () => {
  const { sync } = open();
  const close = () => { document.hidden = true; listeners.visibilitychange(); };
  await settle();
  sync.change('KO', { a: line('a') });
  close();
  await settle();
  assert.deepEqual(server.options.map(({ keepalive }) => Boolean(keepalive)), [false, true]);
  sync.change('KO', Object.fromEntries(Array.from({ length: 900 }, (_, i) => [`d${i}`, line(`d${i}`)]))); // browsers refuse more than 64 KB
  close();
  await settle();
  assert.equal(server.options.at(-1).keepalive, false);
});
