// src/net/reminders.js (v1.8.2, items 2 and 3), in Node: the reminders' requests and engine over the real key module, a fake Web Storage of several tabs
// (tests/helpers/fake-storage.js), Node's own `navigator.locks`, a fake `fetch` and `mock.timers`. The expectations are the brief's numbers, written out
// here, and every schedule that is sent is read by the server's own `parseReminders`.
//
// Every test was shown to fail once by a mutant of the engine in a scratch copy (the progress Log names them).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { createFakeOrigin } from '../helpers/fake-storage.js';
import { finish, settle } from '../helpers/store-world.js';
import { sealedLocal } from '../helpers/seal.js';
import { parseReminders } from '../../server/lib/schedules.mjs';
import { LOCK_GEN_KEY, createLocalAdapter, locks } from '../../src/core/adapters.js';
import { listView } from '../../src/core/schema.js';
import { createReminders } from '../../src/net/reminders.js';

const T0 = 1_800_000_000_000;
const MIN = 60_000;
const HOUR = 60 * MIN;
const TOKEN = 'Tok-_'.repeat(8) + 'abc';
const NEW_TOKEN = 'New-_'.repeat(8) + 'xyz';
const ID = '0123456789abcdef';
const NEW_ID = 'fedcba9876543210';
const TOPIC = 'a-topic_of_22_chars_xy';
const TOPIC_2 = 'other-topic_22_chars_x';
const KEY = 'an-access-key-nobody-may-see';
const S = 'mp.reminders';
const D = 'mp.reminders.device';
const j = JSON.stringify;
const DEVICE = j({ token: TOKEN, deviceId: ID, topic: TOPIC });
const ON = { [S]: j({ enabled: true, paused: false }), [D]: DEVICE };
const PAUSED = { [S]: j({ enabled: true, paused: true }), [D]: DEVICE };
const LEAVING = { [S]: j({ enabled: false, paused: false }), [D]: DEVICE };
const MODES = { on: ON, paused: PAUSED, leaving: LEAVING };
const task = (id, extra = {}) => ({ id, title: `Title ${id}`, due: '2027-02-01', dueTime: '10:00', reminders: [60], ...extra });
const LIST = [task('t_1')];

const realFetch = globalThis.fetch;
const navigatorOf = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
let online;
let calls;
let answer;
let logged;
/** Set by a test whose tabs hold mp.tasks at the same moment as another's request. */
let othersHold;
const consoleOf = {};

/** An answer of the server: a status, a JSON value (a string is sent as it is; undefined: no body) and headers. */
const res = (status, value, headers = {}) => ({
  status,
  ok: status >= 200 && status < 300,
  headers: new Headers(headers),
  json: async () => JSON.parse(typeof value === 'string' ? value : value === undefined ? '' : j(value)),
});
const NO_CONTENT = () => res(204);
const OWN_401 = () => res(401, { error: 'unlock this device first' });
const STATUS = { topic: TOPIC, count: 1, lastSync: T0, expires: T0 + 30 * 24 * HOUR, sent: 3, dropped: { limit: 0, late: 1, failed: 2 }, lastError: null };
/** What a server with this device answers. */
const good = ({ path }) => {
  if (path === 'unlock') return res(200, { deviceId: NEW_ID, token: NEW_TOKEN });
  if (path === 'status') return res(200, STATUS);
  if (path === 'test') return res(200, { sent: true });
  if (path === 'devices') return res(200, { devices: [{ id: ID, created: T0, lastSync: null }, { id: NEW_ID, created: T0 + 1, lastSync: T0 + 2 }] });
  return NO_CONTENT();
};

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  online = true;
  calls = [];
  logged = [];
  answer = good;
  othersHold = false;
  const nav = globalThis.navigator;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { get onLine() { return online; }, locks: nav.locks } });
  for (const name of ['log', 'info', 'warn', 'error', 'debug']) {
    consoleOf[name] = console[name];
    console[name] = (...args) => logged.push(args.map(String).join(' '));
  }
  globalThis.fetch = async (url, options) => {
    const call = { url, options, path: String(url).replace('/api/reminders/', ''), method: options.method ?? 'GET', at: Date.now() - T0 };
    call.held = (await navigator.locks.query()).held.map((l) => l.name);
    calls.push(call);
    const stopped = new Promise((_, reject) => {
      options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
    });
    return Promise.race([Promise.resolve(answer(call)), stopped]);
  };
});
afterEach(async () => {
  for (const [name, fn] of Object.entries(consoleOf)) console[name] = fn;
  mock.timers.reset();
  globalThis.fetch = realFetch;
  Object.defineProperty(globalThis, 'navigator', navigatorOf);
  assert.deepEqual(logged, [], 'nothing is logged');
  for (const { path, method, options, held } of calls) {
    assert.equal('keepalive' in options, false, 'no request outlives its page');
    assert.deepEqual([options.cache, options.credentials, options.redirect], ['no-store', 'omit', 'error'], path);
    if (!othersHold) assert.equal(held.includes('mp.tasks'), false, `${path}: no hold of mp.tasks during a request`);
    if (path === 'schedule' || path === 'topic' || path === 'unlock') {
      assert.ok(held.includes('mp.reminders'), `${path}: in the send lock`);
      assert.equal(options.headers['Content-Type'], 'application/json');
    }
    if (path === 'schedule') assert.ok(Array.isArray(parseReminders(JSON.parse(options.body), T0 + 48 * HOUR)), 'the server takes it');
    if (method === 'DELETE' || method === 'GET') assert.equal(options.body, undefined);
  }
});

/** A shared storage and its tabs. Each tab is an engine over a fake store that shows `list`. */
function world(initial = {}, { list = LIST } = {}) {
  const origin = createFakeOrigin({ initial: { ...(list === null ? {} : sealedLocal(list)), ...initial } });
  const w = {
    origin,
    tabs: [],
    stored: (key) => origin.map.get(key) ?? null,
    settings: () => JSON.parse(origin.map.get(S)),
    snapshot: () => Object.fromEntries([...origin.map].filter(([k]) => k !== LOCK_GEN_KEY)),
    /** A saved change of the list, which every tab's store has taken. */
    edit(next = [task(`t_${Date.now()}`)]) {
      for (const [k, v] of Object.entries(sealedLocal(next))) origin.write(k, v);
      for (const t of w.tabs) t.show(next);
    },
    tab(label = 'A', { focused = true } = {}) {
      const { storage, events } = origin.tab(label);
      const area = new Proxy(storage, {
        get(target, prop) {
          if (prop === 'getItem') {
            return (key) => {
              if (t.failGet?.(key)) throw new DOMException('no', 'SecurityError');
              return target.getItem(key);
            };
          }
          const v = target[prop];
          return typeof v === 'function' ? v.bind(target) : v;
        },
      });
      // The adapter keeps the events of its own area.
      const target = new EventTarget();
      events.addEventListener('storage', (e) => {
        const copy = new Event('storage');
        Object.defineProperties(copy, { key: { value: e.key }, oldValue: { value: e.oldValue }, newValue: { value: e.newValue }, storageArea: { value: area } });
        target.dispatchEvent(copy);
      });
      const listeners = { change: [], state: [] };
      const store = { readOnly: null, pendingForeign: null, outdated: false, views: listView(list ?? []), tracked: [] };
      const t = {
        failGet: null,
        focused,
        live: true,
        store,
        checks: 0,
        lockRequests: 0,
        onCheck: () => {},
        show(next) {
          store.views = listView(next);
          for (const fn of listeners.change) fn({ what: 'tasks' });
        },
        say(change) {
          Object.assign(store, change);
          for (const fn of listeners.state) fn(store);
        },
      };
      t.r = createReminders({
        local: createLocalAdapter({ storage: area, events: target }),
        locks: {
          ...locks,
          request(...args) {
            t.lockRequests += 1;
            return locks.request(...args);
          },
        },
        store: {
          state: () => ({ readOnly: store.readOnly, pendingForeign: store.pendingForeign, outdated: store.outdated }),
          tasks: () => ({ views: store.views }),
          on: (name, fn) => listeners[name].push(fn),
          track(promise, kind) {
            store.tracked.push(kind);
            return promise;
          },
        },
        updates: { check: async () => { t.checks += 1; await t.onCheck(); return 'same'; } },
        attention: () => t.focused,
        live: () => t.live,
      });
      w.tabs.push(t);
      return t;
    },
  };
  return w;
}

/** A gate: `answer = gate.hold(fn)` keeps an answer back until `gate.open()`. */
function gateOf() {
  let open;
  const opened = new Promise((r) => { open = r; });
  return { open: () => open(), hold: (fn) => async (call) => { await opened; return fn(call); } };
}
const long = (ms) => settle(ms, 1000);
/** The schedules sent: `full` (with reminders) or `[]`; other routes by method and path. */
const kinds = (list = calls) => list.map((c) => (c.path !== 'schedule' ? `${c.method} ${c.path}` : JSON.parse(c.options.body).reminders.length > 0 ? 'full' : '[]'));
const lastBody = () => JSON.parse(calls.at(-1).options.body);
/** A tab whose load's send has landed; the calls are forgotten. */
async function loaded(w, options, label) {
  const t = w.tab(label, options);
  t.r.load();
  await settle(0);
  assert.equal(t.r.state().waiting, false, 'the load landed');
  calls = [];
  return t;
}
/** Another tab's write of the settings. */
const otherTab = (w, settings) => w.origin.write(S, j(settings));

// ---------------------------------------------------------------------------------------------------------------------------------
describe('no device: no request, for every trigger', () => {
  test('locked, whatever the settings say: nothing is asked and no key is written', async () => {
    for (const initial of [{}, { [S]: j({ enabled: true, paused: false }) }, { [S]: j({ enabled: true }), [D]: '{"token":"short"}' }]) {
      const w = world(initial);
      const t = w.tab();
      const before = w.snapshot();
      t.r.load();
      w.edit();
      await long(3 * MIN);
      t.say({ readOnly: 'unreadable' });
      t.r.tick();
      await t.r.shown();
      t.r.hidden();
      t.r.online();
      otherTab(w, { enabled: true, includeTitles: true });
      await long(25 * HOUR / 60);
      t.r.tick();
      await long(MIN);
      for (const name of ['status', 'devices', 'test']) assert.deepEqual(await finish(t.r[name]()), { status: 'failed', cause: 'locked' }, name);
      assert.deepEqual(await finish(t.r.forget(NEW_ID)), { status: 'failed', cause: 'locked' });
      assert.deepEqual(await finish(t.r.setTopic(TOPIC_2)), { status: 'failed', cause: 'locked' });
      assert.deepEqual(await finish(t.r.turnOff()), { status: 'ok' });
      assert.deepEqual(await finish(t.r.resume()), { status: 'failed', cause: 'locked' });
      assert.equal(calls.length, 0);
      assert.equal(w.stored(D), before[D] ?? null);
      assert.equal(t.checks, 0, 'not even an update check of its own');
      const s = t.r.state();
      assert.deepEqual([s.mode, s.waiting, s.running, s.quiet, s.topic], ['locked', false, false, true, null]);
    }
  });

  test('a page without a device takes no lock and writes nothing at a load, an edit, a tick or a look', async () => {
    const w = world();
    const t = w.tab();
    const before = w.snapshot();
    t.r.load();
    w.origin.log.length = 0;
    t.show(LIST);
    t.r.tick();
    await t.r.shown();
    t.r.hidden();
    t.r.online();
    await long(2 * MIN);
    assert.deepEqual(w.snapshot(), before);
    assert.deepEqual(w.origin.log, []);
    assert.equal(t.lockRequests, 0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('a send: what goes out is decided by the mode it reads', () => {
  test('on: the schedule, with the token only in the header, and titles only by choice', async () => {
    const w = world(ON);
    const t = w.tab();
    t.r.load();
    await settle(0);
    assert.deepEqual(kinds(), ['full']);
    const [{ url, options, method }] = calls;
    assert.deepEqual([url, method], ['/api/reminders/schedule', 'PUT']);
    assert.deepEqual(options.headers, { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' });
    assert.equal(options.body.includes('Title'), false);
    const s = t.r.state();
    assert.deepEqual([s.mode, s.waiting, s.cause, s.running, s.quiet, s.unreadable, s.topic], ['on', false, null, false, false, false, TOPIC]);
    assert.deepEqual(s.report, { at: T0, count: 1, untitled: 0, over: 0, far: 0, titles: false });
    assert.ok(Object.isFrozen(s) && Object.isFrozen(s.report));
    assert.deepEqual(await finish(t.r.change({ includeTitles: true })), { status: 'ok' });
    await settle(0);
    assert.equal(lastBody().reminders[0].title, 'Title t_1');
    assert.equal(t.r.state().report.titles, true);
  });

  test('paused: the empty schedule; leaving: the DELETE of this device, whose 204 clears it', async () => {
    const p = world(PAUSED);
    const a = p.tab();
    a.r.load();
    await settle(0);
    assert.deepEqual(kinds(), ['[]']);
    assert.equal(calls[0].options.body, '{"reminders":[]}');
    assert.equal(a.r.state().quiet, true);
    calls = [];
    const l = world({ ...LEAVING, [S]: j({ enabled: false, paused: false, mine: 1 }) });
    const b = l.tab();
    b.r.load();
    await settle(0);
    assert.deepEqual(calls.map((c) => [c.method, c.url, c.options.headers]), [['DELETE', `/api/reminders/device/${ID}`, { Authorization: `Bearer ${TOKEN}` }]]);
    assert.equal(l.stored(D), null);
    assert.deepEqual(l.settings(), { enabled: false, paused: false, mine: 1 });
    assert.deepEqual([b.r.state().mode, b.r.state().forgotten], ['locked', false]);
  });

  test('two sends never overlap, in one tab or two, and a send that waits covers what comes meanwhile', async () => {
    const w = world(ON);
    const a = w.tab('A');
    const b = w.tab('B');
    let open = 0;
    let most = 0;
    answer = async () => {
      open += 1;
      most = Math.max(most, open);
      await new Promise((r) => { setTimeout(r, 1000); });
      open -= 1;
      return NO_CONTENT();
    };
    a.r.load();
    b.r.load();
    await settle(100);
    a.r.change({ allDayTime: '08:00' });
    await settle(100);
    a.r.change({ allDayTime: '07:00' });
    b.r.change({ includeTitles: true });
    await settle(8000, 100);
    assert.equal(most, 1);
    assert.equal(a.r.state().running, false);
    // Two loads, A's two changes in one send, and B's change (which A's send, not yet read then, covers).
    assert.equal(calls.length, 4, j(kinds()));
  });

  test('the keys are read inside the lock: a Pause of another tab while a send waits makes it send []', async () => {
    const w = world(ON);
    const a = await loaded(w);
    let release;
    const holding = navigator.locks.request('mp.reminders', () => new Promise((r) => { release = r; }));
    await settle(0);
    a.r.change({ allDayTime: '08:00' }); // its send waits for the lock
    await settle(100);
    otherTab(w, { enabled: true, paused: true });
    await settle(100);
    release();
    await holding;
    await settle(0);
    assert.deepEqual(kinds(), ['[]']);
  });

  test('a page that died while its send waited or read sends nothing', async () => {
    const w = world(ON);
    const t = w.tab();
    t.r.load();
    t.live = false;
    await settle(0);
    w.edit();
    t.r.tick();
    await t.r.shown();
    t.r.hidden();
    await long(3 * MIN);
    assert.equal(calls.length, 0);
    assert.deepEqual(await finish(t.r.pause()), { status: 'failed', cause: 'failed' });
    assert.deepEqual(w.settings(), { enabled: true, paused: false }, 'nothing written');
  });

  test('a page that dies during its wait for mp.tasks sends nothing', async () => {
    const w = world(ON);
    const t = w.tab();
    let release;
    const holding = navigator.locks.request('mp.tasks', () => new Promise((r) => { release = r; }));
    await settle(0);
    t.r.load();
    await settle(100);
    t.live = false;
    release();
    await holding;
    await settle(100);
    assert.equal(calls.length, 0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('a list or a key that can\'t be trusted sends nothing, and the send is waiting', () => {
  const sealed = sealedLocal(LIST);
  const lists = {
    'an unreadable list': [{ 'hw.tasks': '{', 'hw.tasksSeal': sealedLocal('{')['hw.tasksSeal'] }, {}],
    'a newer schema': [{ ...sealed, 'hw.schema': '3' }, {}],
    'an open old-tab question': [sealed, { pendingForeign: { source: 'load', cause: 'ask' } }],
    'a missing seal': [{ 'hw.tasks': sealed['hw.tasks'] }, {}],
    'a wrong seal': [{ ...sealed, 'hw.tasksSeal': '2:00000000' }, {}],
    'a list that vanished while the store holds items': [{}, {}],
    'an empty string while the store holds items': [{ 'hw.tasks': '' }, {}],
  };
  for (const [name, [initial, store]] of Object.entries(lists)) {
    test(`on, ${name}: no request; waiting, unreadable; tried again after 30 s, 2 min and 10 min, then at the ticks, and at the next change`, async () => {
      const w = world({ ...ON, ...initial }, { list: null });
      const t = w.tab();
      Object.assign(t.store, store, { views: listView(LIST) });
      t.r.load();
      await settle(0);
      const s = t.r.state();
      assert.deepEqual([calls.length, s.waiting, s.unreadable, s.cause, s.mode], [0, true, true, 'unreadable', 'on']);
      // Mended without a word: the retry finds it.
      t.store.pendingForeign = null;
      w.origin.write('hw.schema', null);
      for (const [k, v] of Object.entries(sealed)) w.origin.write(k, v);
      await long(29_000);
      assert.equal(calls.length, 0, 'not before 30 s');
      await long(1000);
      assert.deepEqual(kinds(), ['full']);
      assert.deepEqual([t.r.state().waiting, t.r.state().unreadable], [false, false]);
    });

    test(`paused and leaving don't look at the list (${name})`, async () => {
      for (const [mode, sent] of [['paused', '[]'], ['leaving', `DELETE device/${ID}`]]) {
        calls = [];
        const w = world({ ...MODES[mode], ...initial }, { list: null });
        const t = w.tab();
        Object.assign(t.store, store, { views: listView(LIST) });
        t.r.load();
        await settle(0);
        assert.deepEqual(kinds(), [sent], mode);
      }
    });
  }

  test('an absent list of a store without items is an empty one: [] in on', async () => {
    const w = world(ON, { list: null });
    const t = w.tab();
    t.r.load();
    await settle(0);
    assert.deepEqual(kinds(), ['[]']);
    assert.equal(t.r.state().waiting, false);
    assert.equal(t.r.state().quiet, false, 'on is never quiet');
  });

  test('the list that becomes readable, or a question that is answered, is a change: a send 2 s later', async () => {
    const w = world(ON);
    const t = w.tab();
    t.say({ pendingForeign: { source: 'load', cause: 'ask' } });
    await settle(2100);
    assert.equal(calls.length, 0);
    assert.equal(t.r.state().unreadable, true);
    t.say({ pendingForeign: null });
    await settle(2000);
    assert.deepEqual(kinds(), ['full']);
  });

  for (const key of [S, D, 'hw.tasks', 'hw.tasksSeal', 'hw.schema']) {
    test(`a read of ${key} that throws sends nothing in any mode that reads it`, async () => {
      for (const mode of key.startsWith('mp.') ? ['on', 'paused', 'leaving'] : ['on']) {
        const w = world(MODES[mode]);
        const t = w.tab();
        t.failGet = (k) => k === key;
        t.r.load();
        await settle(0);
        const s = t.r.state();
        assert.deepEqual([calls.length, s.waiting, s.cause], [0, true, 'storage'], mode);
        assert.equal(s.mode, key.startsWith('mp.') ? 'unknown' : 'on');
        assert.equal(s.quiet, false, 'never counts as locked');
        t.failGet = null;
        await long(30_000);
        assert.equal(calls.length, 1, `${mode}: again after 30 s`);
        assert.equal(t.r.state().waiting, false);
        calls = [];
      }
    });
  }

  test('a wait for the send lock (30 s) or for mp.tasks (20 s) that ends sends nothing, in every mode; a stale read too', async () => {
    for (const mode of ['on', 'paused', 'leaving']) {
      for (const [name, ends] of [['mp.reminders', 30_000], ['mp.tasks', 20_000], ['mp.tasks.gen:0000000000009999', 10_000]]) {
        calls = [];
        const w = world(MODES[mode]);
        const t = w.tab();
        let release;
        const holding = navigator.locks.request(name, () => new Promise((r) => { release = r; }));
        await settle(0);
        t.r.load();
        await long(ends - 1000);
        assert.deepEqual([t.r.state().running, t.r.state().waiting], [true, false], `${mode} ${name}: still waiting for it`);
        await long(1100);
        assert.deepEqual([calls.length, t.r.state().running, t.r.state().waiting, t.r.state().cause], [0, false, true, 'storage'], `${mode} ${name}`);
        assert.equal(w.stored(D), DEVICE);
        release();
        await holding;
        await long(30_000);
        assert.equal(calls.length, 1, `${mode} ${name}: again after 30 s`);
        assert.equal(t.r.state().waiting, false);
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('after a failure', () => {
  const undocumented = {
    network: () => { throw new TypeError('no network'); },
    500: () => res(500, { error: 'x' }),
    502: () => res(502, '<html>'),
    'a 200 page': () => res(200, '<!doctype html>'),
    'a 200 with JSON': () => res(200, {}),
    403: () => res(403, { error: 'not accepted' }),
    'a 401 page': () => res(401, '<html>'),
    'a 401 without a body': () => res(401),
    'a 401 with another error': () => res(401, { error: 'unlock this device first.' }),
    'a 401 with an error that is no text': () => res(401, { error: ['unlock this device first'] }),
    'a 401 with an array': () => res(401, ['unlock this device first']),
  };
  for (const [name, make] of Object.entries(undocumented)) {
    test(`${name}, in each mode: both keys byte for byte the same, waiting, again after 30 s, 2 min, 10 min, then only at the ticks`, async () => {
      for (const mode of ['on', 'paused', 'leaving']) {
        calls = [];
        const w = world(MODES[mode]);
        const t = w.tab();
        const before = w.snapshot();
        const t0 = Date.now() - T0;
        answer = make;
        t.r.load();
        await long(60 * MIN);
        assert.deepEqual(calls.map((c) => Math.round((c.at - t0) / 1000)), [0, 30, 150, 750], mode);
        assert.deepEqual([t.r.state().waiting, t.r.state().cause, t.r.state().quiet, t.r.state().forgotten], [true, 'failed', false, false]);
        assert.deepEqual(w.snapshot(), before);
        t.r.tick();
        await long(15 * MIN);
        assert.equal(calls.length, 5, 'the tick tries once');
        answer = good;
        t.r.tick();
        await settle(0);
        assert.equal(calls.length, 6);
        assert.equal(t.r.state().waiting, false);
      }
    });
  }

  test('a request that hangs is ended after 20 s, over its body too', async () => {
    for (const make of [() => new Promise(() => {}), (c) => ({ ...res(401), json: () => new Promise((_, no) => { c.options.signal.addEventListener('abort', () => no(new Error('cut')), { once: true }); }) })]) {
      const w = world(ON);
      const t = w.tab();
      answer = make;
      t.r.load();
      await settle(19_900, 100);
      assert.equal(t.r.state().running, true);
      await settle(200, 100);
      assert.deepEqual([t.r.state().running, t.r.state().waiting, t.r.state().cause], [false, true, 'failed']);
      assert.equal(w.stored(D), DEVICE);
      t.live = false;
    }
  });

  test('offline sends nothing and waits for `online`', async () => {
    const w = world(ON);
    const t = w.tab();
    online = false;
    t.r.load();
    await long(20 * MIN);
    assert.deepEqual([calls.length, t.r.state().waiting, t.r.state().cause], [0, true, 'offline']);
    online = true;
    t.r.online();
    await settle(0);
    assert.deepEqual([kinds(), t.r.state().waiting, t.r.state().cause], [['full'], false, null]);
    t.r.online();
    await settle(0);
    assert.equal(calls.length, 1, 'nothing waits: `online` sends nothing');
  });

  test('429: again after Retry-After, or 60 s without a valid one; changes go at its end; a press doesn\'t wait', async () => {
    for (const [header, seconds] of [['7', 7], ['3600', 3600], ['3601', 60], ['0', 60], ['-5', 60], ['1.5', 60], ['Wed, 21 Oct 2027 07:28:00 GMT', 60], [null, 60]]) {
      calls = [];
      const w = world(ON);
      const t = w.tab();
      answer = () => res(429, { error: 'too many requests' }, header === null ? {} : { 'Retry-After': header });
      t.r.load();
      await settle(0);
      assert.deepEqual([t.r.state().waiting, t.r.state().cause], [true, 'busy']);
      answer = good;
      await long(1000);
      w.edit();
      t.r.tick();
      await t.r.shown();
      t.r.hidden();
      t.r.online();
      await long((seconds - 2) * 1000);
      assert.equal(calls.length, 1, `${header}: nothing before its end`);
      await long(1000);
      assert.equal(calls.length, 2, `${header}: at its end`);
      await long(5000);
      assert.equal(calls.length, 2, 'the change went with it');
      assert.equal(t.r.state().waiting, false);
      t.live = false;
    }
    calls = [];
    const w = world(ON);
    const t = w.tab();
    answer = () => res(429, { error: 'too many requests' }, { 'Retry-After': '600' });
    t.r.load();
    await settle(0);
    answer = good;
    assert.deepEqual(await finish(t.r.pause()), { status: 'ok' });
    assert.deepEqual(kinds(), ['full', '[]']);
  });

  test('404, 400, 409 and 413: waiting, no retry of its own; again at the next change, load or tick', async () => {
    for (const [code, cause] of [[404, 'off'], [400, 'refused'], [409, 'many'], [413, 'large']]) {
      calls = [];
      const w = world(ON);
      const t = w.tab();
      answer = () => res(code, { error: 'x' });
      t.r.load();
      await long(20 * MIN);
      assert.deepEqual([calls.length, t.r.state().waiting, t.r.state().cause], [1, true, cause], String(code));
      t.r.tick();
      await long(5 * MIN);
      assert.equal(calls.length, 2, 'the tick');
      w.edit();
      await settle(2000);
      assert.equal(calls.length, 3, 'the change');
      await t.r.shown();
      await settle(0);
      assert.equal(calls.length, 4, 'shown again');
      assert.equal(w.stored(D), DEVICE);
    }
  });

  test('status, test, devices, topic and forget: each row of the table is that press\'s cause; nothing is stored, nothing is waiting, nothing is tried again', async () => {
    const routes = {
      status: (r) => r.status(), test: (r) => r.test(), devices: (r) => r.devices(), topic: (r) => r.setTopic(TOPIC_2), forget: (r) => r.forget(NEW_ID),
    };
    const rows = [
      ['offline', null, { cause: 'offline' }],
      ['network', () => { throw new TypeError('no network'); }, { cause: 'failed' }],
      ['500', () => res(500, { error: 'x' }), { cause: 'failed' }],
      ['429', () => res(429, { error: 'too many requests' }, { 'Retry-After': '120' }), { cause: 'busy', retryAfter: 120 }],
      ['404', () => res(404, {}), { cause: 'off' }],
      ['400', () => res(400, {}), { cause: 'refused' }],
      ['409', () => res(409, {}), { cause: 'many' }],
      ['413', () => res(413, {}), { cause: 'large' }],
    ];
    for (const [route, ask] of Object.entries(routes)) {
      for (const [name, make, expected] of rows) {
        if (route === 'forget' && name === '404') continue; // gone already: success, asserted with the devices
        const w = world(ON);
        const t = await loaded(w);
        const before = w.snapshot();
        if (make === null) online = false;
        else answer = make;
        assert.deepEqual(await finish(ask(t.r)), { status: 'failed', ...expected }, `${route}, ${name}`);
        assert.equal(calls.length, make === null ? 0 : 1, `${route}, ${name}: one request, none offline`);
        await long(15 * MIN);
        assert.equal(calls.length, make === null ? 0 : 1, `${route}, ${name}: not tried again`);
        assert.deepEqual([t.r.state().waiting, t.r.state().cause], [false, null], `${route}, ${name}`);
        assert.deepEqual(w.snapshot(), before, `${route}, ${name}`);
        online = true;
        answer = good;
        t.live = false;
      }
    }
  });

  test('a proxy\'s 401 confirms no Pause and ends no Turn off: the press is `failed`, the keys stay byte for byte', async () => {
    for (const make of [() => res(401, '<html>'), () => res(401), () => res(401, { error: 'login' })]) {
      for (const [mode, ask] of [['paused', (r) => r.pause()], ['leaving', (r) => r.turnOff()]]) {
        calls = [];
        const w = world(MODES[mode]);
        const t = w.tab();
        // The load's own request is refused the same way: a `leaving` browser that heard a 204 would have no device left.
        answer = make;
        t.r.load();
        await settle(0);
        const before = w.snapshot();
        assert.deepEqual(await finish(ask(t.r)), { status: 'failed', cause: 'failed' }, mode);
        assert.deepEqual(w.snapshot(), before, mode);
        assert.deepEqual([t.r.state().mode, t.r.state().waiting, t.r.state().quiet], [mode, true, false], mode);
        assert.deepEqual(kinds(), mode === 'paused' ? ['[]', '[]'] : [`DELETE device/${ID}`, `DELETE device/${ID}`], mode);
        answer = good;
        t.live = false;
      }
    }
  });

  test('the server\'s own 401 clears the device; `forgotten` only when reminders were on here', async () => {
    for (const [mode, forgotten] of [['on', true], ['paused', true], ['leaving', false]]) {
      const w = world(MODES[mode]);
      const t = w.tab();
      const said = [];
      t.r.onChange((s) => said.push(s.forgotten));
      answer = OWN_401;
      t.r.load();
      await settle(0);
      assert.equal(w.stored(D), null, mode);
      assert.equal(w.settings().enabled, false);
      assert.deepEqual([t.r.state().mode, t.r.state().forgotten, t.r.state().waiting], ['locked', forgotten, false], mode);
      assert.equal(said.includes(true), forgotten);
      const n = calls.length;
      w.edit();
      t.r.tick();
      await long(5 * MIN);
      assert.equal(calls.length, n, 'and nothing is asked again');
    }
  });

  test('every other route: its own 401 clears the device too, another 401 clears nothing', async () => {
    const routes = {
      status: (r) => r.status(), devices: (r) => r.devices(), test: (r) => r.test(), topic: (r) => r.setTopic(TOPIC_2), forget: (r) => r.forget(NEW_ID),
    };
    for (const [name, ask] of Object.entries(routes)) {
      const w = world(ON);
      const t = await loaded(w);
      const before = w.snapshot();
      for (const make of [() => res(401, '<html>'), () => res(401), () => res(401, { error: 'login' })]) {
        answer = make;
        assert.deepEqual(await finish(ask(t.r)), { status: 'failed', cause: 'failed' }, name);
        assert.deepEqual(w.snapshot(), before, name);
      }
      answer = OWN_401;
      assert.deepEqual(await finish(ask(t.r)), { status: 'failed', cause: 'forgotten' }, name);
      assert.equal(w.stored(D), null, name);
      assert.equal(t.r.state().forgotten, true, name);
      answer = good;
    }
  });

  test('a status whose own 401 couldn\'t be acted on: waiting, and the send at 30 s clears the device', async () => {
    const w = world(ON);
    const t = await loaded(w);
    w.origin.failWrites(({ key }) => key === S);
    answer = OWN_401;
    assert.deepEqual(await finish(t.r.status()), { status: 'failed', cause: 'forgotten' });
    assert.deepEqual([w.stored(D), t.r.state().waiting, t.r.state().cause, t.r.state().forgotten], [DEVICE, true, 'storage', false]);
    w.origin.failWrites(null);
    await long(30_000);
    assert.deepEqual([w.stored(D), t.r.state().waiting, t.r.state().forgotten], [null, false, true]);
  });

  test('a 401 for a token that another tab has replaced meanwhile clears nothing', async () => {
    const w = world(ON);
    const t = await loaded(w);
    w.origin.delivery = 'hold'; // no event says so
    const next = j({ token: NEW_TOKEN, deviceId: NEW_ID, topic: TOPIC });
    answer = () => { w.origin.write(D, next); return OWN_401(); };
    w.edit();
    await settle(2000);
    assert.equal(w.stored(D), next);
    assert.deepEqual([t.r.state().forgotten, t.r.state().mode, t.r.state().waiting], [false, 'on', true]);
    answer = good;
    await settle(5100);
    assert.equal(calls.at(-1).options.headers.Authorization, `Bearer ${NEW_TOKEN}`);
    assert.equal(t.r.state().waiting, false);
  });

  test('a device that can\'t be cleared after a 204 or a 401 is waiting; the next send gets the 401 and clears it', async () => {
    for (const first of [NO_CONTENT, OWN_401]) {
      const w = world(LEAVING);
      const t = w.tab();
      w.origin.failWrites(({ key }) => key === S);
      w.origin.write(S, j({ enabled: false, paused: true })); // a write that changes nothing would pass
      await settle(0);
      t.r.load();
      answer = first;
      w.origin.failWrites(({ key }) => key === S || key === D);
      await settle(0);
      assert.equal(w.stored(D) === null, false);
      assert.deepEqual([t.r.state().mode, t.r.state().waiting, t.r.state().cause], ['leaving', true, 'storage']);
      w.origin.failWrites(null);
      answer = OWN_401;
      await long(30_000);
      assert.equal(w.stored(D), null);
      assert.deepEqual([t.r.state().mode, t.r.state().waiting], ['locked', false]);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('when a change goes out', () => {
  const secs = () => calls.map((c) => c.at / 1000);

  test('in use: 2 s after the last change, also right after the load\'s send', async () => {
    const w = world(ON);
    const t = w.tab();
    t.r.load();
    await settle(3000, 100);
    w.edit();
    await settle(1000, 100);
    w.edit();
    await settle(1900, 100);
    assert.deepEqual(secs(), [0]);
    await settle(100, 100);
    assert.deepEqual(secs(), [0, 6]);
    assert.equal(t.r.state().waiting, false);
  });

  test('in use: five starts without spacing, then 30 s between two; free again after 10 minutes', async () => {
    const w = world(ON);
    const t = w.tab();
    t.r.load();
    for (let i = 0; i < 12; i++) {
      await long(10_000);
      w.edit();
    }
    await long(30_000);
    assert.deepEqual(secs(), [0, 12, 22, 32, 42, 72, 102, 132]);
    await long(11 * MIN);
    const n = calls.length;
    w.edit();
    await settle(2000, 100);
    assert.equal(calls.length, n + 1, 'the window is over');
    w.edit();
    await settle(2000, 100);
    assert.equal(calls.length, n + 2, 'and starts anew');
  });

  test('not in use: 60 s after the first unsent change, and 180 s between two starts', async () => {
    const w = world(ON);
    const t = w.tab('A', { focused: false });
    t.r.load();
    await long(300_000);
    for (let i = 0; i < 30; i++) {
      w.edit();
      await long(10_000);
    }
    assert.deepEqual(secs(), [0, 360, 540]);
    t.focused = true;
    await long(120_000);
    w.edit();
    await settle(2000, 100);
    assert.equal(calls.at(-1).at, Date.now() - T0);
  });

  test('hidden: a planned send starts at once; with none planned nothing goes', async () => {
    const w = world(ON);
    const t = await loaded(w);
    t.r.hidden();
    await settle(0);
    assert.equal(calls.length, 0);
    w.edit();
    await settle(500);
    t.r.hidden();
    await settle(0);
    assert.deepEqual(kinds(), ['full']);
    await long(5 * MIN);
    assert.equal(calls.length, 1, 'and not again');
  });

  test('a change during a send has a send of its own', async () => {
    const w = world(ON);
    const t = w.tab();
    const gate = gateOf();
    answer = gate.hold(NO_CONTENT);
    t.r.load();
    await settle(100);
    w.edit([task('t_1'), task('t_2')]);
    await settle(3000);
    assert.equal(calls.length, 1);
    gate.open();
    await settle(0);
    assert.equal(calls.length, 2);
    assert.equal(lastBody().reminders.length, 2);
    assert.equal(t.r.state().waiting, false);
  });

  test('paused, with its empty schedule landed: a change of the tasks sends nothing', async () => {
    const w = world(PAUSED);
    const t = await loaded(w);
    w.edit();
    await long(5 * MIN);
    assert.equal(calls.length, 0);
    assert.equal(t.r.state().quiet, true);
  });

  test('the heartbeat: at a tick or when shown again, once none has landed for 24 h', async () => {
    const w = world(PAUSED);
    const t = await loaded(w);
    await settle(24 * HOUR - 1000, MIN);
    t.r.tick();
    await t.r.shown();
    await settle(0);
    assert.equal(calls.length, 0, 'not before');
    assert.equal(t.checks, 0);
    await settle(1000);
    t.r.tick();
    await settle(0);
    assert.deepEqual(kinds(), ['[]']);
    await settle(24 * HOUR, MIN);
    await finish(t.r.shown());
    await settle(0);
    assert.equal(calls.length, 2);
    assert.equal(t.checks, 1, 'an update check comes first');
  });

  test('an outdated tab has no heartbeat, but a change and a waiting send go', async () => {
    const w = world(ON);
    const t = await loaded(w);
    t.store.outdated = true;
    await settle(25 * HOUR, MIN);
    t.r.tick();
    await t.r.shown();
    await settle(0);
    assert.equal(calls.length, 0);
    answer = () => res(404, {});
    w.edit();
    await settle(2000);
    assert.equal(calls.length, 1);
    t.r.tick();
    await settle(0);
    assert.equal(calls.length, 2);
    await t.r.shown();
    await settle(0);
    assert.equal(calls.length, 3);
  });

  test('the outdated flag is read after the check that was running when the page was shown; a page that died in it sends nothing', async () => {
    const w = world(ON);
    const t = await loaded(w);
    await settle(24 * HOUR, MIN);
    t.onCheck = () => { t.store.outdated = true; };
    await finish(t.r.shown());
    await settle(0);
    assert.equal(calls.length, 0);
    t.store.outdated = false;
    t.onCheck = () => { t.live = false; };
    await finish(t.r.shown());
    await settle(0);
    assert.equal(calls.length, 0);
    assert.equal(t.checks, 2);
  });

  test('one page in use, four others and an open Notifications tab, a change every 10 s for 10 minutes: under 60 calls in any 10 minutes', async () => {
    othersHold = true; // a status of one page and a schedule of another
    const w = world(ON);
    const pages = ['A', 'B', 'C', 'D', 'E'].map((label) => w.tab(label, { focused: label === 'A' }));
    for (const p of pages) p.r.load();
    for (let i = 0; i < 60; i++) {
      w.edit();
      if (i % 6 === 0) pages[0].r.status();
      await long(10_000);
    }
    await long(3 * MIN);
    const at = calls.map((c) => c.at);
    const most = Math.max(...at.map((start) => at.filter((x) => x >= start && x < start + 10 * MIN).length));
    assert.ok(most < 60, `${most} calls`);
    assert.ok(most > 20, `${most} calls: the pages did send`);
    assert.ok(pages.every((p) => !p.r.state().waiting));
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('pause, resume, turn off', () => {
  test('a Pause with a change planned: the flag, then one [], and nothing after it', async () => {
    const w = world(ON);
    const t = await loaded(w);
    w.edit();
    await settle(500);
    let flag = null;
    answer = () => { flag = w.settings().paused; return NO_CONTENT(); };
    assert.deepEqual(await finish(t.r.pause()), { status: 'ok' });
    assert.equal(flag, true, 'written before the request');
    await settle(10_000, 100);
    assert.deepEqual(kinds(), ['[]']);
    assert.deepEqual([t.r.state().mode, t.r.state().quiet], ['paused', true]);
    assert.deepEqual(t.store.tracked, ['save']);
  });

  test('a Pause during a full send: [] comes after it, and only then it is ok', async () => {
    const w = world(ON);
    const t = await loaded(w);
    const gate = gateOf();
    answer = gate.hold(NO_CONTENT);
    w.edit();
    await settle(2000);
    let result = null;
    t.r.pause().then((r) => { result = r; });
    await settle(1000);
    assert.deepEqual([kinds(), result, t.r.state().quiet], [['full'], null, false]);
    gate.open();
    await settle(0);
    assert.deepEqual([kinds(), result, t.r.state().quiet], [['full', '[]'], { status: 'ok' }, true]);
  });

  test('a Pause during another tab\'s full send, whose next one waits: full, [], []', async () => {
    const w = world(ON);
    const a = await loaded(w, {}, 'A');
    const b = await loaded(w, {}, 'B');
    const gate = gateOf();
    answer = gate.hold(NO_CONTENT);
    b.r.change({ allDayTime: '08:00' });
    await settle(0);
    b.r.change({ allDayTime: '07:00' });
    await settle(0);
    const pausing = a.r.pause();
    await settle(0);
    gate.open();
    assert.deepEqual(await finish(pausing), { status: 'ok' });
    assert.deepEqual(kinds(), ['full', '[]', '[]']);
  });

  test('a Pause with a retry due: the retry is gone, one [] goes', async () => {
    const w = world(ON);
    const t = w.tab();
    answer = () => res(500);
    t.r.load();
    await long(29_000);
    answer = good;
    assert.deepEqual(await finish(t.r.pause()), { status: 'ok' });
    await long(10_000);
    assert.deepEqual(kinds(), ['full', '[]']);
  });

  test('20 s after a Pause\'s [] landed it is sent once more, if still paused; ok and quiet don\'t wait for it', async () => {
    const w = world(ON);
    const t = await loaded(w);
    await finish(t.r.pause());
    await settle(19_900, 100);
    assert.equal(calls.length, 1);
    answer = () => res(500);
    await settle(200, 100);
    assert.deepEqual(kinds(), ['[]', '[]']);
    assert.deepEqual([t.r.state().waiting, t.r.state().quiet], [false, true], 'one that fails changes nothing: the first has landed');
    await long(3 * MIN);
    assert.equal(calls.length, 2, 'once');
    answer = good;
    const w2 = world(ON);
    const t2 = await loaded(w2);
    await finish(t2.r.pause());
    await long(5 * MIN);
    assert.deepEqual(kinds(), ['[]', '[]'], 'once, also when it lands');
    t2.live = false;
    await finish(t.r.resume());
    await finish(t.r.pause());
    await settle(5000);
    await finish(t.r.resume());
    await settle(0);
    calls = [];
    await long(MIN);
    assert.deepEqual(calls, [], 'resumed: no second one');
  });

  test('the second [] is not sent when another tab has resumed, unseen here', async () => {
    const w = world(ON);
    const t = await loaded(w);
    await finish(t.r.pause());
    await settle(19_000, 100);
    w.origin.delivery = 'hold';
    otherTab(w, { enabled: true, paused: false });
    calls = [];
    await settle(1100, 100);
    assert.deepEqual(calls, []);
  });

  test('a Pause whose [] landed only at a retry has its second [] too', async () => {
    const w = world(ON);
    const t = await loaded(w);
    answer = () => res(500);
    assert.deepEqual(await finish(t.r.pause()), { status: 'failed', cause: 'failed' });
    assert.deepEqual([w.settings().paused, t.r.state().quiet, t.r.state().waiting], [true, false, true]);
    answer = good;
    await long(30_000);
    assert.equal(t.r.state().quiet, true);
    assert.equal(calls.length, 2);
    await long(21_000);
    assert.equal(calls.length, 3);
  });

  test('a Pause\'s answers: offline, a 401 of a proxy, the server\'s own 401', async () => {
    for (const [set, expected, mode] of [
      [() => { online = false; }, { status: 'failed', cause: 'offline' }, 'paused'],
      [() => { answer = () => res(401, '<html>'); }, { status: 'failed', cause: 'failed' }, 'paused'],
      [() => { answer = () => res(429, {}); }, { status: 'failed', cause: 'failed' }, 'paused'],
      [() => { answer = OWN_401; }, { status: 'ok' }, 'locked'],
    ]) {
      online = true;
      answer = good;
      const w = world(ON);
      const t = await loaded(w);
      set();
      assert.deepEqual(await finish(t.r.pause()), expected);
      assert.equal(t.r.state().mode, mode);
      assert.equal(w.settings().paused, true);
    }
  });

  test('a Pause that can\'t be written changes nothing, and what was planned still goes', async () => {
    const w = world(ON);
    const t = await loaded(w);
    const before = w.stored(S);
    w.edit();
    await settle(500);
    w.origin.failWrites(({ key }) => key === S);
    assert.deepEqual(await finish(t.r.pause()), { status: 'failed', cause: 'storage' });
    assert.equal(w.stored(S), before);
    assert.equal(t.r.state().mode, 'on');
    assert.equal(calls.length, 0);
    await settle(2000);
    assert.deepEqual(kinds(), ['full']);
    // The same for a waiting send and for Turn off.
    answer = () => res(500);
    w.edit();
    await settle(2000);
    assert.equal(t.r.state().waiting, true);
    answer = good;
    assert.deepEqual(await finish(t.r.turnOff()), { status: 'failed', cause: 'storage' });
    assert.equal(t.r.state().waiting, true);
    await settle(2000);
    assert.equal(t.r.state().waiting, false);
    assert.equal(w.stored(S), before);
  });

  test('a Pause whose write waits 20 s for mp.tasks is `storage`; a send that never gets the lock after its flag is `failed`', async () => {
    const w = world(ON);
    const t = await loaded(w);
    for (const [name, cause, paused] of [['mp.tasks', 'storage', false], ['mp.reminders', 'failed', true]]) {
      let release;
      const holding = navigator.locks.request(name, () => new Promise((r) => { release = r; }));
      await settle(0);
      assert.deepEqual(await finish(t.r.pause(), 31_000), { status: 'failed', cause }, name);
      assert.equal(w.settings().paused, paused);
      release();
      await holding;
      await settle(0);
    }
  });

  test('after 30 s a Pause answers `failed`, its send goes on, and quiet comes when it lands', async () => {
    const w = world(ON);
    const a = await loaded(w, {}, 'A');
    const b = await loaded(w, {}, 'B');
    answer = () => new Promise(() => {});
    b.r.change({ allDayTime: '08:00' }); // 20 s in the lock
    await settle(0);
    let result = null;
    a.r.pause().then((r) => { result = r; });
    await settle(29_900, 100);
    assert.equal(result, null);
    await settle(200, 100);
    assert.deepEqual(result, { status: 'failed', cause: 'failed' });
    assert.equal(a.r.state().running, true);
    answer = good;
    await long(40_000);
    assert.equal(a.r.state().quiet, true);
    assert.equal(kinds().at(-1), '[]');
  });

  test('Resume clears the flag, mends a malformed value and sends at once; it never undoes a Turn off', async () => {
    for (const settings of [j({ enabled: true, paused: true, mine: 1 }), '{', 'null']) {
      const w = world({ ...PAUSED, [S]: settings });
      const t = await loaded(w);
      assert.equal(t.r.state().mode, 'paused');
      assert.deepEqual(await finish(t.r.resume()), { status: 'ok' });
      await settle(0);
      assert.deepEqual(kinds(), ['full']);
      assert.deepEqual([w.settings().enabled, w.settings().paused, t.r.state().mode], [true, false, 'on']);
    }
    const w = world(PAUSED);
    const t = await loaded(w);
    w.origin.delivery = 'hold';
    otherTab(w, { enabled: false, paused: false });
    assert.deepEqual(await finish(t.r.resume()), { status: 'failed', cause: 'leaving' });
    assert.equal(w.settings().enabled, false);
  });

  test('Turn off: enabled false and paused false in one write, the DELETE, then no device', async () => {
    const w = world(PAUSED);
    const t = await loaded(w);
    w.origin.log.length = 0;
    assert.deepEqual(await finish(t.r.turnOff()), { status: 'ok' });
    assert.deepEqual(w.origin.log.find((e) => e.key === S).value, j({ enabled: false, paused: false }));
    assert.deepEqual(kinds(), [`DELETE device/${ID}`]);
    assert.equal(w.stored(D), null);
    assert.deepEqual([t.r.state().mode, t.r.state().forgotten], ['locked', false]);
  });

  test('Turn off, offline: leaving; at `online` the DELETE goes; pressed again it tries again', async () => {
    const w = world(ON);
    const t = await loaded(w);
    online = false;
    assert.deepEqual(await finish(t.r.turnOff()), { status: 'failed', cause: 'offline' });
    assert.deepEqual([t.r.state().mode, t.r.state().waiting, w.stored(D)], ['leaving', true, DEVICE]);
    online = true;
    answer = () => res(500);
    assert.deepEqual(await finish(t.r.turnOff()), { status: 'failed', cause: 'failed' });
    answer = good;
    t.r.online();
    await settle(0);
    assert.equal(w.stored(D), null);
    assert.equal(t.r.state().mode, 'locked');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('other tabs', () => {
  test('a change of the device, enabled, paused or includeTitles: a send 5 s later, also from a hidden or outdated tab; other fields: none', async () => {
    const w = world(ON);
    const t = await loaded(w, { focused: false });
    t.store.outdated = true;
    for (const [settings, sent] of [
      [{ enabled: true, paused: true }, '[]'], [{ enabled: true, paused: false }, 'full'], [{ enabled: true, paused: false, includeTitles: true }, 'full'],
    ]) {
      calls = [];
      otherTab(w, settings);
      await settle(4900, 100);
      assert.deepEqual([calls.length, t.r.state().waiting], [0, true], j(settings));
      await settle(200, 100);
      assert.deepEqual([kinds(), t.r.state().waiting], [[sent], false], j(settings));
    }
    calls = [];
    otherTab(w, { enabled: true, paused: false, includeTitles: true, defaults: [60], allDayTime: '08:00' });
    w.origin.write(D, j({ token: TOKEN, deviceId: ID, topic: TOPIC_2 }));
    w.origin.write('mp.settings', '{}');
    await settle(10_000, 100);
    assert.equal(calls.length, 0);
    assert.deepEqual([t.r.state().defaults, t.r.state().allDayTime, t.r.state().topic], [[60], '08:00', TOPIC_2], 'but the state shows them');
    otherTab(w, { enabled: false, paused: false });
    await settle(5100, 100);
    assert.deepEqual(kinds(), [`DELETE device/${ID}`]);
  });

  test('a change planned here is replaced by that send', async () => {
    const w = world(ON);
    const t = await loaded(w);
    w.edit();
    await settle(1000);
    otherTab(w, { enabled: true, paused: true });
    await settle(4000, 100);
    assert.equal(calls.length, 0);
    await settle(1100, 100);
    assert.deepEqual(kinds(), ['[]']);
    await long(20_000);
    assert.equal(calls.length, 1);
    assert.equal(t.r.state().quiet, true);
  });

  test('a Pause here landed, another tab resumes, then its Pause fails: this page is not quiet, and sends [] itself', async () => {
    const w = world(ON);
    const t = await loaded(w);
    await finish(t.r.pause());
    assert.equal(t.r.state().quiet, true);
    calls = [];
    // Both events come after the storage holds `paused` again.
    w.origin.delivery = 'hold';
    otherTab(w, { enabled: true, paused: false });
    otherTab(w, { enabled: true, paused: true });
    w.origin.release();
    assert.deepEqual([t.r.state().mode, t.r.state().quiet, t.r.state().waiting], ['paused', false, true]);
    w.origin.delivery = 'task';
    await settle(5100, 100);
    assert.deepEqual(kinds(), ['[]']);
    assert.equal(t.r.state().quiet, true);
  });

  test('a send that read the keys before another tab\'s change proves nothing about it', async () => {
    const w = world(PAUSED);
    const t = w.tab();
    const gate = gateOf();
    answer = gate.hold(NO_CONTENT);
    t.r.load();
    await settle(100);
    otherTab(w, { enabled: true, paused: false });
    otherTab(w, { enabled: true, paused: true });
    await settle(100);
    gate.open();
    await settle(100);
    assert.deepEqual([kinds(), t.r.state().quiet, t.r.state().waiting], [['[]'], false, true]);
    await settle(5000, 100);
    assert.deepEqual([kinds(), t.r.state().quiet], [['[]', '[]'], true]);
  });

  test('the storage cleared, or the device gone: locked, everything planned is dropped', async () => {
    for (const clear of [(w) => w.origin.clear(), (w) => w.origin.write(D, null)]) {
      const w = world(ON);
      const t = await loaded(w);
      w.edit();
      clear(w);
      await long(5 * MIN);
      assert.equal(calls.length, 0);
      assert.deepEqual([t.r.state().mode, t.r.state().waiting, t.r.state().forgotten], ['locked', false, false]);
    }
  });

  test('a page that got no events looks when it is shown again, and `fresh()` looks at once', async () => {
    for (const look of [(t) => t.r.shown(), (t) => t.r.fresh()]) {
      const w = world(ON);
      const t = await loaded(w);
      w.origin.delivery = 'hold';
      otherTab(w, { enabled: true, paused: true });
      assert.equal(t.r.state().mode, 'on');
      const said = look(t);
      assert.deepEqual([t.r.state().mode, t.r.state().waiting, t.r.state().quiet], ['paused', true, false]);
      if (!(said instanceof Promise)) assert.deepEqual(said, t.r.state());
      await settle(5100, 100);
      assert.deepEqual(kinds(), ['[]']);
      assert.equal(t.r.state().quiet, true);
      calls = [];
    }
  });

  test('restored from the back/forward cache: the keys are read as changed even if they are as they were, and one send goes (review D27-1)', async () => {
    for (const [mode, away, back, sent] of [
      ['paused', { enabled: true, paused: false }, { enabled: true, paused: true }, '[]'],
      ['on', { enabled: true, paused: true }, { enabled: true, paused: false }, 'full'],
    ]) {
      const w = world(MODES[mode]);
      const t = await loaded(w);
      w.origin.delivery = 'hold'; // two changes of another tab, neither of them heard
      otherTab(w, away);
      otherTab(w, back);
      t.r.shown();
      await settle(10_000, 100);
      assert.equal(calls.length, 0, `${mode}: being shown alone finds the same keys`);
      t.r.restored();
      assert.deepEqual([t.r.state().waiting, t.r.state().quiet], [true, false], mode);
      t.r.shown(); // main.js looks again after it
      await settle(4900, 100);
      assert.equal(calls.length, 0, mode);
      await settle(200, 100);
      assert.deepEqual([kinds(), t.r.state().waiting], [[sent], false], mode);
      calls = [];
    }
    const locked = world({}).tab();
    locked.r.restored();
    await long(60_000);
    assert.equal(calls.length, 0, 'a locked browser asks nothing');
    assert.equal(locked.r.state().waiting, false);
  });

  test('shown again with a send waiting: at once', async () => {
    const w = world(ON);
    const t = w.tab();
    answer = () => res(500);
    t.r.load();
    await settle(1000);
    answer = good;
    t.r.shown();
    await settle(0);
    assert.equal(t.r.state().waiting, false);
    assert.equal(t.checks, 0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('unlock', () => {
  const askedUnlock = () => calls.filter((c) => c.path === 'unlock');

  test('the POST with the key in its body only; the device, then the settings with the titles off; then a send', async () => {
    const w = world({ [S]: j({ enabled: false, paused: false, includeTitles: true, defaults: [60], allDayTime: '08:00' }) });
    const t = w.tab();
    w.origin.log.length = 0;
    assert.deepEqual(await finish(t.r.unlock({ key: KEY, topic: TOPIC })), { status: 'ok' });
    await settle(0);
    assert.deepEqual(kinds(), ['POST unlock', 'full']);
    const [{ url, options }] = calls;
    assert.equal(url, '/api/reminders/unlock');
    assert.deepEqual([options.headers, JSON.parse(options.body)], [{ 'Content-Type': 'application/json' }, { key: KEY, topic: TOPIC }]);
    assert.deepEqual(w.origin.log.filter((e) => e.key.startsWith(S)).map((e) => e.key), [D, S]);
    assert.deepEqual(w.settings(), { enabled: true, paused: false, includeTitles: false, defaults: [60], allDayTime: '08:00' });
    assert.deepEqual(JSON.parse(w.stored(D)), { token: NEW_TOKEN, deviceId: NEW_ID, topic: TOPIC });
    assert.equal(calls[1].options.body.includes('Title'), false);
    assert.equal(calls[1].options.headers.Authorization, `Bearer ${NEW_TOKEN}`);
    assert.equal([...w.origin.map.values()].some((v) => v.includes(KEY)), false);
    assert.deepEqual(t.store.tracked, ['save']);
  });

  test('a forgotten device: the word goes at the next unlock, here or in another tab', async () => {
    for (const again of [(w, t) => finish(t.r.unlock({ key: KEY, topic: TOPIC })), async (w) => { w.origin.write(D, DEVICE); await settle(0); }]) {
      answer = OWN_401;
      const w = world(ON);
      const t = w.tab();
      t.r.load();
      await settle(0);
      assert.equal(t.r.state().forgotten, true);
      answer = good;
      await again(w, t);
      assert.equal(t.r.state().forgotten, false);
    }
  });

  test('each refusal and each answer of another shape: its cause, and nothing stored', async () => {
    for (const [make, expected] of [
      [() => res(403, { error: 'not accepted' }), { cause: 'refused' }],
      [() => res(409, { error: 'x' }), { cause: 'many' }],
      [() => res(429, { error: 'too many requests' }, { 'Retry-After': '240' }), { cause: 'busy', retryAfter: 240 }],
      [() => res(429, '<html>'), { cause: 'busy', retryAfter: null }],
      [() => res(404, {}), { cause: 'off' }],
      [OWN_401, { cause: 'failed' }],
      [() => res(500), { cause: 'failed' }],
      [() => res(200, '<html>'), { cause: 'failed' }],
      [() => res(200, [NEW_ID]), { cause: 'failed' }],
      [() => res(200, { deviceId: NEW_ID, token: 'short' }), { cause: 'failed' }],
      [() => res(200, { deviceId: '../status', token: NEW_TOKEN }), { cause: 'failed' }],
      [() => res(200, { deviceId: NEW_ID }), { cause: 'failed' }],
      [() => res(204), { cause: 'failed' }],
    ]) {
      const w = world();
      const t = w.tab();
      const before = w.snapshot();
      answer = make;
      assert.deepEqual(await finish(t.r.unlock({ key: KEY, topic: TOPIC })), { status: 'failed', ...expected });
      assert.deepEqual(w.snapshot(), before);
    }
    online = false;
    const n = calls.length;
    assert.deepEqual(await finish(world().tab().r.unlock({ key: KEY, topic: TOPIC })), { status: 'failed', cause: 'offline' });
    assert.equal(calls.length, n);
  });

  test('a write that fails, or a device that appeared meanwhile: the new device is deleted again with its own token', async () => {
    for (const [meanwhile, cause] of [
      [(w) => w.origin.failWrites(({ key }) => key === D), 'storage'],
      [(w) => w.origin.failWrites(({ key }) => key === S), 'storage'],
      [(w) => { w.origin.write(D, DEVICE); w.origin.write(S, ON[S]); }, 'present'],
    ]) {
      calls = [];
      const w = world();
      const t = w.tab();
      answer = (call) => { if (call.path === 'unlock') meanwhile(w); return good(call); };
      assert.deepEqual(await finish(t.r.unlock({ key: KEY, topic: TOPIC })), { status: 'failed', cause });
      assert.deepEqual(calls.slice(0, 2).map((c) => [c.method, c.path, c.options.headers.Authorization]), [
        ['POST', 'unlock', undefined], ['DELETE', `device/${NEW_ID}`, `Bearer ${NEW_TOKEN}`],
      ]);
      assert.equal(w.stored(D), cause === 'present' ? DEVICE : null);
    }
  });

  test('refused while leaving or with a device, without a request; a wrong argument is a TypeError without the value', async () => {
    for (const [initial, cause] of [[LEAVING, 'leaving'], [ON, 'present']]) {
      assert.deepEqual(await finish(world(initial).tab().r.unlock({ key: KEY, topic: TOPIC })), { status: 'failed', cause });
    }
    assert.equal(askedUnlock().length, 0);
    const { r } = world().tab();
    await assert.rejects(r.unlock({ key: '', topic: TOPIC }), /^TypeError: unlock: key/);
    await assert.rejects(r.unlock({ key: KEY, topic: 'secret topic' }), (e) => e instanceof TypeError && !e.message.includes('secret') && !e.message.includes(KEY));
    await assert.rejects(r.setTopic('secret topic'), (e) => e instanceof TypeError && !e.message.includes('secret'));
    await assert.rejects(r.forget('../status'), (e) => e instanceof TypeError && !e.message.includes('..'));
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the topic, the status, the test and the devices', () => {
  test('setTopic: the PUT, then the stored topic; a refusal or a lost answer leaves it', async () => {
    const w = world(ON);
    const t = await loaded(w);
    assert.deepEqual(await finish(t.r.setTopic(TOPIC_2)), { status: 'ok' });
    assert.deepEqual([calls[0].method, calls[0].path, calls[0].options.body], ['PUT', 'topic', j({ topic: TOPIC_2 })]);
    assert.equal(JSON.parse(w.stored(D)).topic, TOPIC_2);
    assert.equal(t.r.state().topic, TOPIC_2);
    answer = () => res(500);
    assert.deepEqual(await finish(t.r.setTopic(TOPIC)), { status: 'failed', cause: 'failed' });
    assert.equal(t.r.state().topic, TOPIC_2);
    assert.deepEqual(t.store.tracked, ['save', 'save']);
  });

  test('setTopic that never gets the send lock is `failed`: no request was made, and no storage is blamed (review C27-1)', async () => {
    const w = world(ON);
    const t = await loaded(w);
    let release;
    const holding = navigator.locks.request('mp.reminders', () => new Promise((r) => { release = r; }));
    try {
      const pressed = t.r.setTopic(TOPIC_2);
      await long(30_000);
      assert.deepEqual(await finish(pressed), { status: 'failed', cause: 'failed' });
      assert.equal(calls.length, 0);
      assert.equal(JSON.parse(w.stored(D)).topic, TOPIC);
    } finally {
      release(); // else a failure here would hold the lock under the tests that follow
      await holding;
    }
  });

  test('a status with another topic corrects the stored one; its result holds no topic', async () => {
    const w = world(ON);
    const t = await loaded(w);
    answer = () => res(200, { ...STATUS, topic: TOPIC_2, more: 1 });
    const { topic: _, ...shown } = STATUS;
    assert.deepEqual(await finish(t.r.status()), { status: 'ok', ...shown });
    assert.equal(t.r.state().topic, TOPIC_2);
    assert.equal(JSON.parse(w.stored(D)).topic, TOPIC_2);
    assert.equal(calls[0].method, 'GET');
  });

  test('a status that was asked before a Save topic, or whose stored topic another tab changed, corrects nothing', async () => {
    const w = world(ON);
    const t = await loaded(w);
    const gate = gateOf();
    const held = gate.hold(() => res(200, { ...STATUS, topic: TOPIC }));
    answer = (call) => (call.path === 'status' ? held(call) : good(call));
    const asked = t.r.status();
    await settle(0);
    await finish(t.r.setTopic(TOPIC_2));
    // Set back by hand to what the status was asked with: only the count of setTopic can tell.
    w.origin.write(D, j({ token: TOKEN, deviceId: ID, topic: 'back_to_what_it_was_x' }));
    gate.open();
    assert.equal((await finish(asked)).status, 'ok');
    assert.equal(JSON.parse(w.stored(D)).topic, 'back_to_what_it_was_x');

    const w2 = world(ON);
    const t2 = await loaded(w2);
    answer = () => {
      w2.origin.write(D, j({ token: TOKEN, deviceId: ID, topic: TOPIC_2 }));
      return res(200, { ...STATUS, topic: 'the_servers_older_one_' });
    };
    await finish(t2.r.status());
    assert.equal(JSON.parse(w2.stored(D)).topic, TOPIC_2);
  });

  test('a status asked before a Save topic that has the same stored topic: only the count of setTopic can tell', async () => {
    const w = world(ON);
    const t = await loaded(w);
    const gate = gateOf();
    const held = gate.hold(() => res(200, { ...STATUS, topic: TOPIC_2 }));
    answer = (call) => (call.path === 'status' ? held(call) : good(call));
    const asked = t.r.status();
    await settle(0);
    await finish(t.r.setTopic(TOPIC)); // saved again as it is; the held answer names an older one
    gate.open();
    await finish(asked);
    assert.equal(JSON.parse(w.stored(D)).topic, TOPIC);
  });

  test('a status of another shape is `failed`; the last error\'s reason is one we know or `other`', async () => {
    const w = world(ON);
    const t = await loaded(w);
    for (const bad of [{ topic: 'x' }, { count: -1 }, { count: '1' }, { lastSync: 'x' }, { expires: null }, { sent: 1.5 }, { dropped: null }, { dropped: { limit: 0, late: 0 } },
      { lastError: 'x' }, { lastError: { at: 'x', reason: 'busy', status: null } }, { lastError: { at: 1, reason: 5, status: null } }]) {
      answer = () => res(200, { ...STATUS, ...bad });
      assert.deepEqual(await finish(t.r.status()), { status: 'failed', cause: 'failed' }, j(bad));
    }
    for (const [reason, said] of [['rejected', 'rejected'], ['stopped', 'stopped'], ['<b>', 'other']]) {
      answer = () => res(200, { ...STATUS, lastSync: null, lastError: { at: 5, reason, status: 403, text: 'x' } });
      const s = await finish(t.r.status());
      assert.deepEqual([s.lastSync, s.lastError], [null, { at: 5, reason: said, status: 403 }]);
    }
  });

  test('the test\'s answers', async () => {
    const w = world(ON);
    const t = await loaded(w);
    for (const [make, expected] of [
      [() => res(200, { sent: true }), { status: 'ok', sent: true, error: null }],
      [() => res(200, { sent: false, error: { at: 5, reason: 'busy', status: 429 } }), { status: 'ok', sent: false, error: { at: 5, reason: 'busy', status: 429 } }],
      [() => res(200, { sent: false }), { status: 'failed', cause: 'failed' }],
      [() => res(200, { sent: 'true' }), { status: 'failed', cause: 'failed' }],
      [() => res(429, { error: 'too many requests' }, { 'Retry-After': '300' }), { status: 'failed', cause: 'busy', retryAfter: 300 }],
      [() => res(429, { error: 'daily limit reached' }, { 'Retry-After': '40000' }), { status: 'failed', cause: 'limit', retryAfter: null }],
    ]) {
      answer = make;
      assert.deepEqual(await finish(t.r.test()), expected);
    }
    assert.deepEqual([calls[0].method, calls[0].path], ['POST', 'test']);
    assert.equal(t.r.state().waiting, false, 'a test that failed is no waiting send');
  });

  test('the devices: this one marked, without its id; a list of another shape is `failed`', async () => {
    const w = world(ON);
    const t = await loaded(w);
    assert.deepEqual(await finish(t.r.devices()), {
      status: 'ok', devices: [{ id: null, own: true, created: T0, lastSync: null }, { id: NEW_ID, own: false, created: T0 + 1, lastSync: T0 + 2 }],
    });
    for (const bad of [{}, { devices: {} }, { devices: [{ id: '../x', created: 1, lastSync: null }] }, { devices: [{ id: NEW_ID, created: 'x', lastSync: null }] }, { devices: [null] }]) {
      answer = () => res(200, bad);
      assert.deepEqual(await finish(t.r.devices()), { status: 'failed', cause: 'failed' }, j(bad));
    }
  });

  test('forget: 204 and 404 are both success, and the list is asked again; its failure is the list\'s', async () => {
    const w = world(ON);
    const t = await loaded(w);
    for (const code of [204, 404]) {
      calls = [];
      answer = (call) => (call.method === 'DELETE' ? res(code, {}) : good(call));
      const said = await finish(t.r.forget(NEW_ID));
      assert.equal(said.status, 'ok', String(code));
      assert.equal(said.list.devices.length, 2);
      assert.deepEqual(kinds(), [`DELETE device/${NEW_ID}`, 'GET devices']);
    }
    answer = () => res(404, {});
    assert.deepEqual((await finish(t.r.forget(NEW_ID))).list, { status: 'failed', cause: 'off' }, 'the server is off');
    answer = () => res(500);
    assert.deepEqual(await finish(t.r.forget(NEW_ID)), { status: 'failed', cause: 'failed' });
    calls = [];
    assert.deepEqual(await finish(t.r.forget(ID)), { status: 'failed', cause: 'refused' });
    assert.deepEqual([calls.length, w.stored(D)], [0, DEVICE]);
  });

  test('change: the settings; a send only for titles and the all-day time, and none for the time while quiet', async () => {
    const w = world(ON);
    const t = await loaded(w);
    assert.deepEqual(await finish(t.r.change({ defaults: [60, 1440] })), { status: 'ok' });
    await settle(0);
    assert.equal(calls.length, 0);
    assert.deepEqual(t.r.state().defaults, [60, 1440]);
    await finish(t.r.change({ allDayTime: '08:00' }));
    await settle(0);
    assert.equal(calls.length, 1);
    await finish(t.r.pause());
    calls = [];
    await finish(t.r.change({ allDayTime: '07:00' }));
    await settle(0);
    assert.equal(calls.length, 0);
    w.origin.failWrites(({ key }) => key === S);
    assert.deepEqual(await finish(t.r.change({ includeTitles: true })), { status: 'failed', cause: 'storage' });
    assert.equal(t.r.state().includeTitles, false);
    await assert.rejects(finish(t.r.change({ enabled: 'x' })), TypeError);
  });

  test('titles turned off: `report.titles` stays true until a schedule without them has landed', async () => {
    const w = world({ ...ON, [S]: j({ enabled: true, includeTitles: true }) });
    const t = await loaded(w);
    assert.equal(t.r.state().report.titles, true);
    answer = () => res(500);
    await finish(t.r.change({ includeTitles: false }));
    await settle(0);
    assert.deepEqual([t.r.state().includeTitles, t.r.state().waiting, t.r.state().report.titles], [false, true, true]);
    answer = good;
    await long(30_000);
    assert.equal(t.r.state().report.titles, false);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the secrets', () => {
  test('the token only in the Authorization header; it and the key in no state, result, error or console text; the topic only in state().topic', async () => {
    const w = world();
    const t = w.tab();
    const heard = [];
    t.r.onChange((s) => heard.push(s));
    const results = [await finish(t.r.unlock({ key: KEY, topic: TOPIC }))];
    await settle(0);
    for (const make of [good, () => res(401, { error: `${NEW_TOKEN} ${KEY} ${TOPIC}` }), () => { throw new Error(`${NEW_TOKEN} ${KEY} ${TOPIC}`); }, OWN_401]) {
      answer = make;
      for (const ask of ['status', 'test', 'devices', 'pause', 'resume']) results.push(await finish(t.r[ask]()));
      results.push(await finish(t.r.setTopic(TOPIC)), await finish(t.r.forget(ID)));
      await settle(0);
    }
    const states = heard.concat(t.r.state()).map(({ topic, ...rest }) => rest);
    const text = j([results, states]);
    for (const secret of [NEW_TOKEN, KEY, TOPIC, NEW_ID]) assert.equal(text.includes(secret), false);
    for (const { url, options, path } of calls) {
      const { Authorization, ...headers } = options.headers;
      assert.equal(Authorization, path === 'unlock' ? undefined : `Bearer ${NEW_TOKEN}`);
      assert.equal(`${url}${options.body ?? ''}${j(headers)}`.includes(NEW_TOKEN), false);
      assert.equal(`${url}${j(headers)}${path === 'unlock' ? '' : options.body ?? ''}`.includes(KEY), false);
      if (path !== 'unlock' && path !== 'topic') assert.equal(`${url}${options.body ?? ''}`.includes(TOPIC), false);
    }
  });

  test('the module names no DOM and no log', () => {
    const text = fs.readFileSync(new URL('../../src/net/reminders.js', import.meta.url), 'utf8');
    assert.doesNotMatch(text, /\bdocument\b|\bwindow\b|console\./);
  });
});
