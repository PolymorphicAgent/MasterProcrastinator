// tests/unit/boot-classic.test.js (v1.3.9, item 10; v1.7.2, items 1 and 2): src/boot/classic.js, the plain script that sends a browser that chose classic to
// /v1/, answers a rollback's `mp-retire` and looks for a newer build when the page doesn't boot.
//
// The file is run in a `vm` context over a world of fakes: `location`, the two storages, `document.documentElement`, a `window` that is an EventTarget, timers
// on a clock of the test's, and `navigator.serviceWorker` with a registration and workers. `w.calls` is every observable step in order.
//
// The script swallows what it can't do, which would hide a fake that lacks something. So each `catch` of the source is made to report (`reporting`), every
// fake throws at a name it doesn't have (`strict`), and the end of each test fails unless every swallowed error is one the test planted.
//
// Mutations (each made once in a scratch copy, never committed; each fails the test named):
//   - `!== '1'` written as `=== null` (any stored value leaves)                            -> the exact-value cases;
//   - `search.includes('v2')` for `URLSearchParams(...).has('v2')`                         -> `?xv2=1` and `?v20` stay on the page;
//   - the marker set after `location.replace`                                              -> the order test;
//   - `location.href = 'v1/'` for `location.replace('v1/')`                                -> the replace test;
//   - (v1.7.1) no `onLine` look; a falsy `onLine` taken for offline; the marker without the `return`; the look before the stored choice's -> the offline cases;
//   - (v1.7.2) the ones named at their tests in brackets.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { afterEach, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { APP_PAGE, REPO_ROOT } from '../helpers/paths.js';

const FILE = fileURLToPath(new URL('../../src/boot/classic.js', import.meta.url));
const CODE = fs.readFileSync(FILE, 'utf8');
const MAIN = fs.readFileSync(fileURLToPath(new URL('../../src/main.js', import.meta.url)), 'utf8');
const withoutComments = (code) => code.split('\n').filter((l) => !/^\s*(\/\/|\/\*\*.*\*\/$)/.test(l)).join('\n');

/** The source with every `catch` telling `__caught` what it swallowed. */
const reporting = (source) => source
  .replace(/catch \{/g, 'catch (caught) { __caught(caught);')
  .replace(/\.catch\(\(\) => \{\}\)/g, '.catch((caught) => { __caught(caught); })');

const planted = (text) => Object.assign(new Error(text), { planted: true });

/** `target`, throwing at the read of a name it doesn't have (but `then`: a promise asks every value for it). */
const strict = (name, target) => new Proxy(target, {
  get(t, key) {
    if (typeof key === 'string' && key !== 'then' && !(key in t)) throw new Error(`the world has no ${name}.${key}`);
    const value = t[key];
    return typeof value === 'function' ? value.bind(t) : value;
  },
  set(t, key, value) {
    if (!(key in t)) throw new Error(`the world has no ${name}.${key} to set`);
    t[key] = value;
    return true;
  },
});

const flush = async () => {
  for (let i = 0; i < 20; i += 1) await null;
};

/** What the scripts of this test swallowed, and the promises they left rejected. */
let swallowed = [];
const unhandled = [];
process.on('unhandledRejection', (err) => unhandled.push(err));

afterEach(async () => {
  await new Promise((resolve) => { setImmediate(resolve); }); // unhandled rejections are reported after the microtasks
  const bad = [...swallowed.filter((err) => err.planted !== true), ...unhandled];
  swallowed = [];
  unhandled.length = 0;
  assert.deepEqual(bad.map(String), [], 'every swallowed error is one the test planted, and no rejection is left');
});

/**
 * Run the script once. `store` is the stored value of mp.classic (undefined: absent), `getItem` can be replaced (to throw), `source` is the code. `guard` is
 * the stored `mp.bootReload` (null: absent), `session` replaces methods of `sessionStorage`; `api` false is a browser without service workers;
 * `registration` what `getRegistration()` gives (`registrationOf`); `controller` the page's worker (null: the page came from the network).
 */
function world({
  search = '', hash = '', store, getItem, source = CODE, storageThrows = false, onLine = true, guard = null, session = {}, api = true, registration,
  controller = { postMessage() {} },
} = {}) {
  const calls = [];
  const access = [];
  const attrs = {};
  const logs = [];
  const step = (...what) => calls.push(what);
  const location = strict('location', {
    search,
    hash,
    replace(url) { step('replace', url); },
    assign(url) { step('assign', url); },
    set href(v) { step('href', v); },
    get href() { return `http://x.invalid/${search}${hash}`; },
    reload() { step('reload'); },
  });
  const local = {
    getItem: getItem ?? ((k) => (k === 'mp.classic' && store !== undefined ? store : null)),
    setItem: () => {},
    removeItem: () => {},
    clear: () => {},
    key: () => null,
    length: 0,
  };
  const localStorage = new Proxy(local, {
    get(t, name) {
      access.push(String(name));
      return t[name];
    },
    set(t, name, v) {
      access.push(`set ${String(name)}`);
      t[name] = v;
      return true;
    },
    has(t, name) {
      access.push(`has ${String(name)}`);
      return name in t;
    },
  });
  const kept = new Map(guard === null ? [] : [['mp.bootReload', guard]]);
  const sessionStorage = strict('sessionStorage', {
    getItem: (key) => kept.get(key) ?? null,
    setItem(key, value) {
      step('set', key, value);
      kept.set(key, String(value));
    },
    removeItem(key) {
      step('remove', key);
      kept.delete(key);
    },
    ...session,
  });
  const documentElement = strict('documentElement', {
    setAttribute(name, value) {
      step('mark', name);
      attrs[name] = value;
    },
  });
  const document = new Proxy({ documentElement }, {
    get(t, name) {
      if (name === 'documentElement') return t.documentElement;
      access.push(`document.${String(name)}`);
      return undefined;
    },
  });

  const window = new EventTarget();
  window.addEventListener('mp-retire', () => step('mp-retire'));
  const heard = []; // the types the script listens for now
  const { addEventListener, removeEventListener } = EventTarget.prototype;
  window.addEventListener = (type, ...rest) => {
    heard.push(type);
    addEventListener.call(window, type, ...rest);
  };
  window.removeEventListener = (type, ...rest) => {
    heard.splice(heard.indexOf(type), 1);
    removeEventListener.call(window, type, ...rest);
  };

  let now = 0;
  let nextTimer = 1;
  const timers = new Map();
  const setTimeout = (fn, ms) => {
    timers.set(nextTimer, { fn, at: now + ms });
    return nextTimer++;
  };
  const clearTimeout = (id) => { timers.delete(id); };

  const container = strict('serviceWorker', {
    onmessage: null,
    controller,
    async getRegistration() {
      step('getRegistration');
      return registration;
    },
  });
  if (registration) registration.step = step;
  const navigator = api ? { onLine, serviceWorker: container } : { onLine };

  const consoleStub = new Proxy({}, { get: () => (...a) => logs.push(a) });
  const context = vm.createContext({
    location, document, window, URLSearchParams, Event, setTimeout, clearTimeout, sessionStorage, navigator, console: consoleStub,
    __caught: (err) => swallowed.push(err), __blocked: () => { throw planted('SecurityError'); },
  });
  if (storageThrows) {
    vm.runInContext("Object.defineProperty(globalThis, 'localStorage', { get: __blocked })", context);
  } else {
    context.localStorage = localStorage;
  }
  const before = new Set(Object.getOwnPropertyNames(context));
  vm.runInContext(reporting(source), context, { filename: 'classic.js' });
  const added = Object.getOwnPropertyNames(context).filter((n) => !before.has(n));

  /** A sender of `mp-retire`, whose answers are steps. */
  const tombstone = { postMessage: (data) => step('answer', data.type) };
  return {
    calls, access, attrs, logs, added, heard, timers, navigator, kept,
    names: () => calls.map((c) => c[0]),
    count: (name) => calls.filter((c) => c[0] === name).length,
    guard: () => kept.get('mp.bootReload') ?? null,
    async fire(type, target) {
      const event = new Event(type);
      if (target !== undefined) Object.defineProperty(event, 'target', { value: target });
      window.dispatchEvent(event);
      await flush();
    },
    async retire(source = tombstone, data = { type: 'mp-retire' }) {
      container.onmessage?.({ data, source });
      await flush();
    },
    async pass(ms) {
      const until = now + ms;
      for (;;) {
        const due = [...timers].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (due === undefined) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
        await flush();
      }
      now = until;
      await flush();
    },
  };
}

/** A worker in `state`; `become(state)` changes it as the browser does. */
function workerIn(state, onPost = () => {}) {
  const target = new EventTarget();
  const w = {
    state,
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    postMessage(data) {
      w.log?.('post', data.type);
      onPost(w, data);
    },
  };
  const seen = strict('worker', w);
  return {
    worker: seen,
    raw: w,
    async become(next) {
      w.state = next;
      target.dispatchEvent(new Event('statechange'));
      await flush();
    },
  };
}

/** A registration: `update` runs at the page's `update()`. */
function registrationOf({ installing = null, waiting = null, update = async () => {} } = {}) {
  const reg = {
    installing,
    waiting,
    step: () => {},
    async update() {
      reg.step('update');
      await update(reg);
    },
  };
  return strict('registration', reg);
}

const replaced = (r) => r.calls.filter((c) => c[0] === 'replace');

for (const api of [true, false]) describe(`src/boot/classic.js, ${api ? 'with' : 'without'} service workers: when it leaves`, () => {
  test('mp.classic exactly "1" and no ?v2: one replace to v1/ with the marker first, nothing else', () => {
    const r = world({ api, store: '1' });
    assert.deepEqual(r.calls, [['mark', 'data-mp-leaving'], ['replace', 'v1/']]);
  });

  test('the target is relative and carries no query or hash, whatever the address had', () => {
    for (const [search, hash] of [['', ''], ['?x=1', ''], ['', '#top'], ['?a=b&c=d', '#z']]) {
      assert.deepEqual(replaced(world({ api, store: '1', search, hash })), [['replace', 'v1/']], `${search}${hash}`);
    }
  });

  test('the marker is set before the navigation starts', () => {
    const r = world({ api, store: '1' });
    assert.deepEqual(r.calls.map((c) => c[0]), ['mark', 'replace']);
    assert.equal(r.attrs['data-mp-leaving'], '');
  });

  test('replace, never a second history entry: no assign, no href write, no reload', () => {
    const r = world({ api, store: '1' });
    assert.deepEqual(r.calls.map((c) => c[0]).filter((n) => n !== 'mark'), ['replace']);
  });

  test('"on" is exactly "1": "1 ", "true", "0", "", "2", " 1" and an absent key stay', () => {
    for (const store of ['1 ', ' 1', 'true', '0', '', '2', '11', 'yes', undefined]) {
      const r = world({ api, store });
      assert.deepEqual(r.calls, [], JSON.stringify(store));
      assert.deepEqual(r.attrs, {}, `${JSON.stringify(store)} sets no marker`);
    }
  });

  test('a ?v2 load stays: ?v2, ?a=1&v2, ?v2=0, ?v2=, ?a=1&v2=x&b (the parameter is named v2, any value)', () => {
    for (const search of ['?v2', '?a=1&v2', '?v2=0', '?v2=', '?a=1&v2=x&b']) {
      const r = world({ api, store: '1', search });
      assert.deepEqual(r.calls, [], search);
      assert.deepEqual(r.attrs, {}, `${search} sets no marker`);
    }
  });

  test('a name that only contains v2 is not ?v2: ?xv2=1, ?v20, ?V2, ?a=v2 and #v2 still leave', () => {
    for (const [search, hash] of [['?xv2=1', ''], ['?v20', ''], ['?V2', ''], ['?a=v2', ''], ['', '#v2']]) {
      assert.deepEqual(replaced(world({ api, store: '1', search, hash })), [['replace', 'v1/']], `${search}${hash}`);
    }
  });
});

// v1.7.1 (item 6): classic is not kept by the service worker.
for (const api of [true, false]) describe(`src/boot/classic.js, ${api ? 'with' : 'without'} service workers: offline`, () => {
  test('where it would leave, it stays and marks the page for the toast: no navigation, no leaving marker', () => {
    for (const search of ['', '?x=1']) {
      const r = world({ api, store: '1', search, onLine: false });
      assert.deepEqual(r.calls, [['mark', 'data-mp-classic-offline']]);
      assert.deepEqual(r.attrs, { 'data-mp-classic-offline': '' });
      assert.deepEqual(r.logs, []);
    }
  });

  test('a ?v2 load, or a browser that did not choose classic, marks nothing', () => {
    assert.deepEqual(world({ api, store: '1', search: '?v2', onLine: false }).calls, []);
    for (const store of [undefined, '0', '1 ']) assert.deepEqual(world({ api, store, onLine: false }).calls, []);
  });

  test('only exactly false is offline: a browser that does not say leaves as before', () => {
    for (const onLine of [true, undefined, null, 0]) assert.deepEqual(world({ api, store: '1', onLine }).calls, [['mark', 'data-mp-leaving'], ['replace', 'v1/']], String(onLine));
  });
});

for (const api of [true, false]) describe(`src/boot/classic.js, ${api ? 'with' : 'without'} service workers: what the choice touches`, () => {
  test('a getItem that throws: no navigation, no marker, nothing logged, nothing thrown', () => {
    const r = world({ api, store: '1', getItem: () => { throw planted('blocked'); } });
    assert.deepEqual(r.calls, []);
    assert.deepEqual(r.logs, []);
  });

  test('a localStorage that throws on access at all: no navigation, nothing logged', () => {
    const r = world({ api, store: '1', storageThrows: true });
    assert.deepEqual(r.calls, []);
    assert.deepEqual(r.logs, []);
  });

  test('localStorage is touched by one getItem of mp.classic and nothing else (a Proxy records every access)', () => {
    const keys = [];
    world({ api, store: '1', getItem: (k) => { keys.push(k); return '1'; } });
    assert.deepEqual(keys, ['mp.classic']);
    const r = world({ api, store: '1' });
    assert.deepEqual(r.access.filter((a) => !a.startsWith('document.')), ['getItem']);
    const stay = world({ api, store: '0' });
    assert.deepEqual(stay.access.filter((a) => !a.startsWith('document.')), ['getItem']);
  });

  test('a ?v2 load reads nothing at all', () => {
    const r = world({ api, store: '1', search: '?v2' });
    assert.deepEqual(r.access, []);
  });

  test('the page is touched only through documentElement (the marker): no element, no innerHTML', () => {
    const r = world({ api, store: '1' });
    assert.deepEqual(r.access.filter((a) => a.startsWith('document.')), []);
    assert.deepEqual(r.calls.filter((c) => c[0] === 'mark'), [['mark', 'data-mp-leaving']]);
  });

  test('no global is added to the page, and nothing is logged', () => {
    for (const store of ['1', '0', undefined]) {
      const r = world({ api, store });
      assert.deepEqual(r.added, [], JSON.stringify(store));
      assert.deepEqual(r.logs, []);
    }
  });
});

const RETIRE = ['answer', 'mp-retire-handled'];
const TAKE = ['set', 'mp.bootReload', '1'];
const LEAVE = [['mark', 'data-mp-leaving'], ['reload']];
const SKIP = ['post', 'mp-skip-waiting'];

describe('what is armed (v1.7.2)', () => {
  test('a page that leaves for classic arms nothing: no message, no timer, no listener', async () => {
    const w = world({ store: '1', registration: registrationOf({ waiting: workerIn('installed').worker }) });
    assert.equal(w.timers.size, 0);
    assert.deepEqual(w.heard, []);
    await w.retire();
    await w.pass(200_000);
    await w.fire('error');
    assert.deepEqual(w.calls, [['mark', 'data-mp-leaving'], ['replace', 'v1/']]);
  });

  // [the ways out after an early return of the choice]
  for (const [name, options] of [
    ['a page that did not choose classic', {}],
    ['a ?v2 load', { store: '1', search: '?v2' }],
    ['offline with classic chosen', { store: '1', onLine: false }],
    ['a getItem that throws', { getItem: () => { throw planted('blocked'); } }],
  ]) {
    test(`${name} listens and watches`, async () => {
      const w = world(options);
      const before = w.calls.length;
      await w.fire('mp-boot');
      await w.retire();
      assert.deepEqual(w.calls.slice(before), [['mp-retire'], RETIRE]);
      const other = world(options);
      await other.pass(8_000);
      assert.equal(other.count('getRegistration'), 1);
    });
  }

  test('without service workers nothing is touched: no timer, no listener, no storage', async () => {
    const w = world({ api: false, session: { getItem: () => { throw planted('touched'); } } });
    assert.equal(w.timers.size, 0);
    assert.deepEqual(w.heard, []);
    await w.pass(200_000);
    await w.fire('error');
    await w.fire('mp-boot');
    assert.deepEqual(w.calls, []);
    assert.deepEqual(swallowed, []);
  });
});

describe('mp-retire: every answer is a promise to reload (v1.7.2)', () => {
  test('booted: the app is told first, then the answer; a second message is answered too, and handed over once', async () => {
    const w = world();
    await w.fire('mp-boot');
    await w.retire();
    assert.deepEqual(w.calls, [['mp-retire'], RETIRE]);
    await w.retire();
    assert.deepEqual(w.calls, [['mp-retire'], RETIRE, RETIRE]);
    await w.pass(200_000);
    assert.equal(w.count('reload'), 0, 'the app reloads, not this script');
  });

  test('not booted, not failed: the guard, then the answer; at mp-boot the guard goes and the app is told [only the answer]', async () => {
    const w = world();
    await w.retire();
    assert.deepEqual(w.calls, [TAKE, RETIRE]);
    await w.retire();
    assert.deepEqual(w.calls, [TAKE, RETIRE, RETIRE], 'the guard is its own: a second message is answered');
    await w.pass(7_900);
    await w.fire('mp-boot');
    assert.deepEqual(w.calls.slice(3), [['remove', 'mp.bootReload'], ['mp-retire']]);
    await w.pass(200_000);
    assert.equal(w.calls.length, 5, 'nothing more: no reload, no look');
  });

  test('not booted, and then failed: one reload under the guard it took, with no look for a newer build', async () => {
    const w = world({ registration: registrationOf({ waiting: workerIn('installed').worker }) });
    await w.retire();
    await w.pass(8_000);
    assert.deepEqual(w.calls, [TAKE, RETIRE, ...LEAVE]);
    assert.equal(w.guard(), '1', 'until the next page boots');
  });

  test('failed: the guard, the answer and one reload', async () => {
    const w = world();
    await w.pass(8_000);
    assert.deepEqual(w.calls, [['getRegistration']]);
    await w.retire();
    assert.deepEqual(w.calls.slice(1), [TAKE, RETIRE, ...LEAVE]);
    await w.retire();
    assert.equal(w.calls.length, 5, 'a page that is reloading hears nothing');
  });

  const blocked = () => { throw planted('blocked'); };
  for (const [name, options] of [
    ['spent by an earlier load', { guard: '1' }],
    ['a sessionStorage that throws at the read', { session: { getItem: blocked } }],
    ['one that throws at the write', { session: { setItem: blocked } }],
    ['one that keeps nothing', { session: { setItem() {} } }],
  ]) {
    test(`no guard (${name}): no answer and no reload, before the failure and after it`, async () => {
      const w = world(options);
      await w.retire();
      await w.pass(8_000);
      await w.retire();
      await w.pass(200_000);
      assert.deepEqual(w.calls, [['getRegistration']]);
    });
  }

  // The tombstone navigates a visible page that said nothing after 10 s, and this one is in use by then.
  test('no guard, but the page boots after all: the app is told and the page answers then [the message forgotten]', async () => {
    const w = world({ guard: '1' });
    await w.retire();
    assert.deepEqual(w.calls, []);
    await w.fire('mp-boot');
    assert.deepEqual(w.calls, [['remove', 'mp.bootReload'], ['mp-retire'], RETIRE]);
    await w.retire();
    assert.deepEqual(w.calls.slice(3), [RETIRE], 'handed over once');
  });

  test('an answer that throws: a booted page has been told, and one that is not keeps its promise', async () => {
    const broken = { postMessage() { throw planted('gone'); } };
    const w = world();
    await w.fire('mp-boot');
    await w.retire(broken);
    assert.deepEqual(w.calls, [['mp-retire']]);
    const other = world();
    await other.retire(broken);
    await other.pass(8_000);
    assert.deepEqual(other.calls, [TAKE, ...LEAVE]);
  });

  test('a message without a source is answered through the controller; other messages are nothing', async () => {
    const w = world({ controller: { postMessage: (data) => w.calls.push(['controller', data.type]) } });
    for (const data of [null, undefined, 'mp-retire', { type: 'mp-activated' }]) await w.retire(undefined, data ?? null);
    assert.deepEqual(w.calls, []);
    await w.retire(null);
    assert.deepEqual(w.calls, [TAKE, ['controller', 'mp-retire-handled']]);
  });

  test('offline: the reload waits for `online`, looks again there, and is one', async () => {
    const w = world({ onLine: false });
    await w.retire();
    await w.pass(8_000);
    assert.deepEqual(w.calls, [TAKE, RETIRE]);
    await w.fire('online'); // the browser still says it is offline
    assert.equal(w.count('reload'), 0);
    w.navigator.onLine = true;
    await w.fire('online');
    await w.fire('online');
    assert.deepEqual(w.calls.slice(2), LEAVE);
  });

  test('offline, and it boots before the connection is back: no reload', async () => {
    const w = world({ onLine: false });
    await w.retire();
    await w.pass(8_000);
    await w.fire('mp-boot');
    w.navigator.onLine = true;
    await w.fire('online');
    assert.deepEqual(w.calls.slice(2), [['remove', 'mp.bootReload'], ['mp-retire']]);
  });

  test('booted and told, then its start throws: the app can keep the promise no more, so this script does', async () => {
    const w = world();
    await w.fire('mp-boot');
    await w.retire();
    await w.fire('mp-boot-failed');
    assert.deepEqual(w.calls, [['mp-retire'], RETIRE, TAKE, ...LEAVE]);
  });
});

describe('the guard and the leaving marker (v1.7.2)', () => {
  test('mp-boot clears the guard only where it is there, and writes nothing otherwise', async () => {
    const w = world({ guard: '1' });
    await w.fire('mp-boot');
    assert.deepEqual(w.calls, [['remove', 'mp.bootReload']]);
    const none = world();
    await none.fire('mp-boot');
    assert.deepEqual(none.calls, []);
  });

  test('a storage that throws at mp-boot changes nothing: the page is booted', async () => {
    const w = world({ session: { getItem: () => { throw planted('blocked'); } } });
    await w.fire('mp-boot');
    await w.retire();
    assert.deepEqual(w.calls, [['mp-retire'], RETIRE]);
  });

  test('from the reload on the page is leaving: a late mp-boot keeps the guard, and no message, event or timer does anything', async () => {
    const w = world({ registration: registrationOf() });
    await w.retire();
    await w.fire('error');
    const upTo = w.calls.length;
    assert.deepEqual(w.calls, [TAKE, RETIRE, ...LEAVE]);
    await w.fire('mp-boot');
    await w.retire();
    await w.fire('mp-boot-failed');
    await w.fire('online');
    await w.pass(200_000);
    assert.equal(w.calls.length, upTo);
    assert.equal(w.guard(), '1');
  });
});

describe('the watchdog (v1.7.2)', () => {
  /** A registration with a waiting worker that takes over when it is asked. */
  function takesOver() {
    const w = workerIn('installed', () => { w.become('activated'); });
    return registrationOf({ waiting: w.worker });
  }
  const TOOK = [['getRegistration'], ['update'], SKIP, TAKE, ...LEAVE];

  /** `world` whose workers' posts are steps too. */
  function watched(workers, options) {
    const w = world(options);
    for (const one of workers) one.raw.log = (...what) => w.calls.push(what);
    return w;
  }

  test('after 8 s without mp-boot: the update, the takeover of what waits, one reload under the guard', async () => {
    const next = workerIn('installed', () => { next.become('activated'); });
    const w = watched([next], { registration: registrationOf({ waiting: next.worker }) });
    await w.pass(7_999);
    assert.deepEqual(w.calls, []);
    await w.pass(1);
    assert.deepEqual(w.calls, TOOK);
    await w.pass(200_000);
    assert.deepEqual(w.calls, TOOK, 'one look, one reload');
  });

  test("the window's own error and a module script's fail the boot at once; an image's, a stylesheet's and a plain script's do not", async () => {
    for (const target of [undefined, { tagName: 'SCRIPT', type: 'module' }]) {
      const w = world({ registration: takesOver() });
      await w.fire('error', target);
      assert.equal(w.count('reload'), 1);
      await w.fire('error', target);
      await w.pass(8_000);
      assert.equal(w.count('getRegistration'), 1, 'one look for each load');
    }
    for (const target of [{ tagName: 'IMG' }, { tagName: 'LINK', type: 'text/css' }, { tagName: 'SCRIPT', type: '' }, null]) {
      const w = world({ registration: takesOver() });
      await w.fire('error', target);
      assert.deepEqual(w.calls, []);
    }
  });

  test('a page that booted is never looked at, whatever error comes later', async () => {
    const w = world({ registration: takesOver() });
    assert.ok(w.heard.includes('error'));
    await w.fire('mp-boot');
    assert.equal(w.timers.size, 0);
    assert.ok(!w.heard.includes('error'), 'nor listens for one');
    await w.fire('error');
    await w.pass(200_000);
    assert.deepEqual(w.calls, []);
  });

  // [no look at the controller: the page came from the network, so what waits may be the build that just failed in it]
  test('no controller: no update, no post, no reload', async () => {
    for (const way of ['the 8 s', 'an error', 'mp-boot-failed']) {
      const next = workerIn('installed', () => { next.become('activated'); });
      const w = watched([next], { controller: null, registration: registrationOf({ waiting: next.worker }) });
      if (way === 'an error') await w.fire('error');
      if (way === 'mp-boot-failed') await w.fire('mp-boot-failed');
      await w.pass(200_000);
      assert.deepEqual(w.calls, [], way);
      assert.equal(w.guard(), null, way);
    }
  });

  test('no registration, or nothing newer: no reload', async () => {
    const none = world();
    await none.pass(200_000);
    assert.deepEqual(none.calls, [['getRegistration']]);
    const same = world({ registration: registrationOf() });
    await same.pass(200_000);
    assert.deepEqual(same.calls, [['getRegistration'], ['update']]);
  });

  test('an update() that rejects (offline) still takes what waits already', async () => {
    const next = workerIn('installed', () => { next.become('activated'); });
    const w = watched([next], { registration: registrationOf({ waiting: next.worker, update: async () => { throw planted('offline'); } }) });
    await w.pass(8_000);
    assert.deepEqual(w.calls, TOOK);
  });

  test('a worker that installs is waited for: installed, it takes over; redundant, nothing', async () => {
    for (const [end, steps] of [['installed', TOOK], ['redundant', TOOK.slice(0, 2)]]) {
      const next = workerIn('installing', () => { next.become('activated'); });
      const registration = registrationOf({ update: async (reg) => { reg.installing = next.worker; } });
      const w = watched([next], { registration });
      await w.pass(60_000);
      assert.deepEqual(w.calls, TOOK.slice(0, 2), 'it still installs');
      registration.installing = null;
      if (end === 'installed') registration.waiting = next.worker;
      await next.become(end);
      assert.deepEqual(w.calls, steps, end);
    }
  });

  test('an install is waited for at most 2 minutes', async () => {
    const next = workerIn('installing');
    const registration = registrationOf({ installing: next.worker });
    const w = watched([next], { registration });
    await w.pass(8_000 + 120_000);
    assert.equal(w.timers.size, 0, 'it has given up');
    registration.installing = null;
    registration.waiting = next.worker;
    await next.become('installed');
    await w.pass(200_000);
    assert.deepEqual(w.calls, TOOK.slice(0, 2));
  });

  test('a takeover that ends redundant, or not in 10 s, gives no reload', async () => {
    const next = workerIn('installed', () => { next.become('redundant'); });
    const w = watched([next], { registration: registrationOf({ waiting: next.worker }) });
    await w.pass(8_000);
    assert.deepEqual(w.calls, TOOK.slice(0, 3));
    const slow = workerIn('installed');
    const s = watched([slow], { registration: registrationOf({ waiting: slow.worker }) });
    await s.pass(8_000 + 10_000);
    await slow.become('activated');
    await s.pass(200_000);
    assert.deepEqual(s.calls, TOOK.slice(0, 3));
  });

  test('booted during the install: no takeover; booted during the takeover: no reload', async () => {
    const next = workerIn('installing');
    const registration = registrationOf({ installing: next.worker });
    const w = watched([next], { registration });
    await w.pass(8_000);
    await w.fire('mp-boot');
    registration.installing = null;
    registration.waiting = next.worker;
    await next.become('installed');
    assert.deepEqual(w.calls, TOOK.slice(0, 2));
    const slow = workerIn('installed');
    const s = watched([slow], { registration: registrationOf({ waiting: slow.worker }) });
    await s.pass(8_000);
    await s.fire('mp-boot');
    await slow.become('activated');
    await s.pass(200_000);
    assert.deepEqual(s.calls, TOOK.slice(0, 3));
  });

  test('a spent guard stops the reload, not the takeover', async () => {
    const next = workerIn('installed', () => { next.become('activated'); });
    const w = watched([next], { guard: '1', registration: registrationOf({ waiting: next.worker }) });
    await w.pass(200_000);
    assert.deepEqual(w.calls, TOOK.slice(0, 3));
  });

  test('a slow boot that made it and then throws in its start is looked at again: mp-boot takes "failed" back', async () => {
    const registration = registrationOf();
    const w = world({ registration });
    await w.pass(8_000);
    await w.fire('mp-boot');
    assert.equal(w.count('update'), 1);
    await w.fire('mp-boot-failed');
    assert.equal(w.count('update'), 2);
    const quick = world({ registration: takesOver() });
    await quick.fire('mp-boot');
    await quick.fire('mp-boot-failed');
    assert.equal(quick.count('reload'), 1, 'a start that throws is a failed boot');
  });

  test('an mp-retire in the middle of a takeover: one reload', async () => {
    const next = workerIn('installed');
    const w = watched([next], { registration: registrationOf({ waiting: next.worker }) });
    await w.pass(8_000);
    await w.retire();
    await next.become('activated');
    await w.pass(200_000);
    assert.deepEqual(w.calls, [...TOOK.slice(0, 3), TAKE, RETIRE, ...LEAVE]);
  });

  test('an mp-retire in the middle of a takeover, offline: the reload still waits for the connection', async () => {
    const next = workerIn('installed');
    const w = watched([next], { onLine: false, registration: registrationOf({ waiting: next.worker }) });
    await w.pass(8_000);
    await w.retire();
    await next.become('activated');
    await w.pass(200_000);
    assert.equal(w.count('reload'), 0);
  });

  test('a getRegistration() that rejects is nothing: no reload, no rejection left', async () => {
    const w = world({ registration: { then: (ok, no) => no(planted('no access')) } });
    await w.pass(200_000);
    assert.deepEqual(w.calls, [['getRegistration']]);
  });
});

describe('the sources (v1.7.2)', () => {
  const code = withoutComments(CODE);
  const count = (re) => (code.match(re) ?? []).length;

  test('classic.js: one IIFE; one getItem of localStorage, one location.replace, one location.reload; no other navigation, no element, no log, no eval', () => {
    assert.match(code, /^\(function \(\) \{\n[\s\S]*\n\}\)\(\);\s*$/);
    assert.equal(count(/\blocalStorage\b/g), 1);
    assert.equal(count(/\blocalStorage\.getItem\('mp\.classic'\)/g), 1);
    assert.equal(count(/\blocation\.replace\(/g), 1);
    assert.equal(count(/\blocation\.reload\(/g), 1);
    assert.equal(count(/\blocation\.(?!replace\(|reload\(|search\b)/g), 0);
    for (const re of [/createElement|innerHTML|insertAdjacent|querySelector|getElementBy|\.append/, /\bconsole\b/, /\bindexedDB\b|\bcaches\b|\bfetch\b/, /setInterval|requestAnimationFrame/, /\beval\b|\bFunction\b|\bimport\b/]) {
      assert.doesNotMatch(code, re);
    }
  });

  // Nothing that can throw stands between the start and the signal, and `mp-retire`'s listener is there before both (item 2).
  test('main.js ends with the two statements: run(), then mp-boot; every listener is added before them', () => {
    const lines = withoutComments(MAIN).trimEnd().split('\n');
    assert.deepEqual(lines.slice(-2), ['export const boot = run();', "window.dispatchEvent(new Event('mp-boot'));"]);
    const before = lines.slice(0, -2).join('\n');
    assert.match(before, /^window\.addEventListener\('mp-retire', onRetire\);$/m);
    assert.equal(before.match(/'mp-boot'/g), null);
  });

  // A load that hears of the retire has no prompt to mark the store for it, and goes on once the lock is free: without this line it would back up and roll off.
  test('main.js: onRetire marks the store before it branches on the prompt, in any phase of the load', () => {
    assert.match(withoutComments(MAIN), /^function onRetire\(\) \{\n[^}]*?\n  S\.store\?\.markOutdated\(\);\n  if \(S\.prompt !== null\) goBack\(\);/m);
  });

  test("main.js: `run()`'s catch shows the fallback again and says mp-boot-failed, after `failed()`", () => {
    assert.match(withoutComments(MAIN), /const end = failed\('unexpected', err\);\n\s*showFallback\(\);\n\s*window\.dispatchEvent\(new Event\('mp-boot-failed'\)\);\n\s*return end;/);
  });

  test('the page loads it first, as a plain script', () => {
    assert.match(fs.readFileSync(`${REPO_ROOT}/${APP_PAGE}`, 'utf8'), /<script src="src\/boot\/classic\.js"><\/script>[\s\S]*<script type="module"/);
  });
});
