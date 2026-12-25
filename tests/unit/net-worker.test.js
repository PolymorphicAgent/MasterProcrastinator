// src/net/worker.js (v1.7.1, the brief's item 4), in Node over a fake `navigator.serviceWorker`, `BroadcastChannel`, `caches` and `fetch`, with the timers
// mocked: when it is off, the Trusted Types policy, when it registers, when it fetches the server's build and how that ends, every way to retire, who hears
// of a waiting or a taken worker, each row of `ready()`'s table, the takeover and the deadlines. The real worker in real browsers is tests/e2e/sw/'s.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): registering at `start()`, before an answer,
// after `killSW` or after a retire; a policy that makes any URL; no update on `same` with another build waiting, or one with it alone; no 404 look; `gone`
// retiring without the look at `/`; the caches deleted though `unregister()` rejected; served until the caches are gone, or not until; the own build marking;
// a silent worker taken for the own build; `asked` ignored; `onTaken` twice; `ready()` not waiting for what runs; `waiting` without the server's build; a
// failed install counted by the older waiting worker; the fetch done twice for one answer; each deadline. v1.7.2: registering after `different`; `gone()`
// letting a callback through, a registration, an update or an answer other than 'plain', or forgetting the registration under a running `ready()`.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { BUILD_MS, INSTALL_MS, PROBE_MS, TAKE_MS, createWorker } from '../../src/net/worker.js';

const B0 = '00000000000000b0'; // the page's own
const B1 = '00000000000000b1';
const B2 = '00000000000000b2';

const GLOBALS = ['fetch', 'caches', 'BroadcastChannel', 'trustedTypes'];
const before = new Map(GLOBALS.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
const setGlobal = (name, value) => Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });

/** Let every promise, and the real MessageChannel, run. */
const settle = async () => { for (let i = 0; i < 12; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

let rejections;
const onRejection = (reason) => rejections.push(reason);

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout'] });
  rejections = [];
  process.on('unhandledRejection', onRejection);
});
afterEach(async () => {
  await settle();
  mock.timers.reset();
  process.off('unhandledRejection', onRejection);
  for (const [name, d] of before) {
    if (d === undefined) delete globalThis[name];
    else Object.defineProperty(globalThis, name, d);
  }
  assert.deepEqual(rejections, [], 'no unhandled rejection');
});

class Target {
  constructor() { Object.defineProperty(this, 'map', { value: new Map() }); }
  addEventListener(type, fn) { this.map.set(type, [...(this.map.get(type) ?? []), fn]); }
  removeEventListener(type, fn) { this.map.set(type, (this.map.get(type) ?? []).filter((f) => f !== fn)); }
  fire(type, event = {}) { for (const fn of [...(this.map.get(type) ?? [])]) fn({ currentTarget: this, ...event }); }
}

class FakeWorker extends Target {
  constructor(build, state = 'activated', { silent = false } = {}) {
    super();
    Object.assign(this, { build, state, silent, posted: [] });
  }

  postMessage(data, ports = []) {
    this.posted.push(data.type);
    if (data.type === 'mp-build' && !this.silent) ports[0].postMessage({ type: 'mp-build', build: this.build });
    if (data.type === 'mp-skip-waiting') this.onSkip?.();
  }

  to(state) {
    this.state = state;
    this.fire('statechange');
  }
}

class FakeRegistration extends Target {
  constructor({ installing = null, waiting = null, active = null, log = [] } = {}) {
    super();
    Object.assign(this, { installing, waiting, active, log, updates: 0, onUpdate: () => {}, onUnregister: async () => true });
  }

  async update() {
    this.updates += 1;
    await this.onUpdate(this);
  }

  async unregister() {
    this.log.push('unregister');
    return this.onUnregister();
  }

  /** An install of `w` begins, as the browser says it. */
  begin(w) {
    w.state = 'installing';
    this.installing = w;
    this.fire('updatefound');
    return w;
  }

  /** It ends: waiting, or (`ok` false) redundant with whatever waited still there; with no active worker, or `skip`, it activates by itself. */
  end(ok = true, { skip = false } = {}) {
    const w = this.installing;
    this.installing = null;
    if (!ok) { w.to('redundant'); return; }
    this.waiting?.to('redundant');
    this.waiting = w;
    w.to('installed');
    if (this.active === null || skip) this.activate();
  }

  activate() {
    const w = this.waiting;
    this.waiting = null;
    this.active?.to('redundant');
    this.active = w;
    w.to('activating');
    w.to('activated');
  }
}

/**
 * A page of build B0 on a site. `reg` is its registration (null: none), `status` answers `fetch` by URL (a number, or a function of the signal), `caches` are
 * the cache names there.
 */
function world({ reg = null, status = {}, names = ['mp-1.7.1-x', 'other'], register, start = true } = {}) {
  const log = [];
  const w = { log, reg, asked: [], registered: [], names: new Set(names), channels: [], heard: { outdated: 0, taken: 0 } };
  if (reg !== null) reg.log = log;
  setGlobal('fetch', async (url, options) => {
    w.asked.push([url, options]);
    const s = status[url] ?? 200;
    const got = typeof s === 'function' ? await s(options.signal) : s;
    return { status: got, ok: got >= 200 && got < 300 };
  });
  setGlobal('caches', {
    keys: async () => [...w.names],
    delete: async (name) => { log.push(`delete ${name}`); return w.names.delete(name); },
  });
  setGlobal('BroadcastChannel', class extends Target {
    constructor(name) { super(); this.name = name; w.channels.push(this); }
  });
  const container = new Target();
  container.controller = reg?.active ?? null;
  container.getRegistration = async () => w.reg ?? undefined;
  container.register = async (url, options) => {
    w.registered.push([url, options]);
    if (register !== undefined) return register(w);
    w.reg = new FakeRegistration({ log });
    w.reg.begin(new FakeWorker(B0));
    return w.reg;
  };
  w.container = container;
  w.worker = createWorker({ build: B0, container, onOutdated: () => { w.heard.outdated += 1; }, onTaken: () => { w.heard.taken += 1; } });
  if (start) w.worker.start();
  w.urls = () => w.asked.map(([url]) => url);
  w.say = (data) => w.channels[0].fire('message', { data });
  return w;
}

const answer = (verdict, build = null, extra = {}) => Object.freeze({ at: 1, verdict, build, killSW: false, gone: false, ...extra });
const same = () => answer('same', B0);
const different = (build = B1) => answer('different', build);
const failed = () => answer('failed');
const offline = () => answer('offline');
const gone = () => answer('failed', null, { gone: true });
const kill = (build = B0) => answer(build === B0 ? 'same' : 'different', build, { killSW: true });

const active = (build = B0, options) => new FakeWorker(build, 'activated', options);
const waiting = (build = B1, options) => new FakeWorker(build, 'installed', options);
/** A served page: B0 active, and what else is given. */
const servedReg = (more = {}) => new FakeRegistration({ active: active(), ...more });
/** `update()` installs `build` to its end (`ok` false: the install fails). */
const brings = (build, ok = true, options) => (reg) => {
  reg.begin(new FakeWorker(build));
  setImmediate(() => reg.end(ok, options));
};
const result = async (promise) => {
  let got = 'pending';
  promise.then((v) => { got = v; });
  await settle();
  return { get value() { return got; } };
};

describe('off', () => {
  test('without the API: every method answers, nothing is called', async () => {
    const w = createWorker({ build: B0, container: undefined, onOutdated: assert.fail, onTaken: assert.fail });
    assert.ok(Object.isFrozen(w));
    w.gone();
    w.start();
    await w.heard(same());
    assert.equal(w.served(), false);
    assert.equal(await w.ready(different()), 'plain');
    assert.equal(await w.takeOver(), false);
  });

  for (const [name, register] of [['gives undefined', () => undefined], ['rejects', () => { throw new TypeError('no'); }]]) {
    test(`\`register()\` ${name}: asked once, then no more; a registration another tab made is still followed`, async () => {
      const w = world({ register });
      await w.worker.heard(same());
      await w.worker.heard(same());
      assert.equal(w.registered.length, 1);
      assert.equal(w.worker.served(), false);
      assert.equal(await w.worker.ready(different()), 'plain');
      w.reg = servedReg({ waiting: waiting(B1) });
      await w.worker.heard(different());
      assert.equal(w.worker.served(), true);
      assert.equal(w.heard.outdated, 1);
    });
  }

  test('a `getRegistration()` that rejects is no registration', async () => {
    const w = world({ reg: servedReg() });
    w.container.getRegistration = async () => { throw new Error('blocked'); };
    await w.worker.heard(failed());
    assert.equal(w.worker.served(), false);
  });

  test('no BroadcastChannel: start() still follows the rest', async () => {
    const w = world({ reg: servedReg({ waiting: waiting() }), start: false });
    delete globalThis.BroadcastChannel;
    w.worker.start();
    await settle();
    assert.equal(w.heard.outdated, 1);
  });

  test('the arguments', () => {
    const good = { build: B0, container: null, onOutdated: () => {}, onTaken: () => {} };
    assert.throws(() => createWorker(), /createWorker: build/);
    assert.throws(() => createWorker({ ...good, build: 7 }), /createWorker: build/);
    assert.throws(() => createWorker({ ...good, onOutdated: null }), /createWorker: onOutdated/);
    assert.throws(() => createWorker({ ...good, onTaken: 1 }), /createWorker: onTaken/);
  });
});

describe('registering', () => {
  // Changes on purpose in v1.7.2: only an answer with the page's own build registers.
  test('start() registers nothing; the first answer with the page\'s own build does, once, at scope / past every cache', async () => {
    const w = world();
    await settle();
    assert.equal(w.registered.length, 0);
    await w.worker.heard(same());
    assert.deepEqual(w.registered, [['/sw.js', { scope: '/', updateViaCache: 'none' }]]);
    assert.equal(w.worker.served(), false, 'not before it is active');
    w.reg.end();
    assert.equal(w.worker.served(), true);
    await w.worker.heard(same());
    assert.equal(w.registered.length, 1);
  });

  test('never after `different`: another build\'s /sw.js may be the tombstone, which a register() would revive; a later `same` does', async () => {
    const w = world();
    // Not awaited: a page that did register would wait here for an install that never ends.
    w.worker.heard(different());
    await settle();
    w.worker.heard(different(B2));
    await settle();
    assert.equal(w.registered.length, 0);
    assert.deepEqual(w.asked, [], 'nothing is fetched either');
    w.worker.heard(same());
    await settle();
    assert.equal(w.registered.length, 1);
  });

  test('never after `failed`, `offline`, a 404 or `killSW`, nor after a later answer without it', async () => {
    const w = world();
    for (const last of [failed(), offline(), gone(), kill()]) await w.worker.heard(last);
    assert.equal(w.registered.length, 0);
    await w.worker.heard(same());
    assert.equal(w.registered.length, 0, 'this page has seen killSW');
    const v = world();
    await v.worker.heard(failed());
    await v.worker.heard(same());
    assert.equal(v.registered.length, 1, 'a failed answer bars nothing');
  });

  test('the policy `mp-sw` makes the one URL, once per page; anything else is a TypeError', async () => {
    const made = [];
    setGlobal('trustedTypes', { createPolicy: (name, rules) => { made.push([name, rules]); return { createScriptURL: (u) => ({ trusted: rules.createScriptURL(u) }) }; } });
    const w = world();
    assert.equal(made.length, 0, 'not before it is needed');
    await w.worker.heard(same());
    assert.deepEqual(made.map(([name]) => name), ['mp-sw']);
    assert.deepEqual(w.registered[0][0], { trusted: '/sw.js' });
    for (const url of ['/sw.js?x', 'sw.js', '//evil.test/sw.js', '']) assert.throws(() => made[0][1].createScriptURL(url), TypeError, url);
    w.reg = null; // its first install failed: the browser dropped the registration
    await w.worker.heard(same());
    assert.equal(w.registered.length, 2);
    assert.equal(made.length, 1);
  });
});

describe('the fetch of the server\'s build', () => {
  test('`different`: a look at /sw.js past the cache, then update(); the new worker waits and marks the tab', async () => {
    const w = world({ reg: servedReg() });
    w.reg.onUpdate = brings(B1);
    await w.worker.heard(different());
    assert.deepEqual(w.urls(), ['/sw.js']);
    const { signal, ...options } = w.asked[0][1];
    assert.ok(signal instanceof AbortSignal);
    assert.deepEqual(options, { cache: 'no-store', credentials: 'omit', redirect: 'error' });
    assert.equal(w.reg.updates, 1);
    await settle();
    assert.deepEqual(w.heard, { outdated: 1, taken: 0 });
  });

  test('`same` with another build waiting calls update(); alone, or with the server\'s build waiting, nothing', async () => {
    const w = world({ reg: servedReg({ waiting: waiting(B1) }) });
    await w.worker.heard(same());
    assert.equal(w.reg.updates, 1);
    const alone = world({ reg: servedReg() });
    await alone.worker.heard(same());
    assert.equal(alone.reg.updates, 0);
    assert.deepEqual(alone.asked, []);
    const has = world({ reg: servedReg({ waiting: waiting(B1) }) });
    await has.worker.heard(different(B1));
    assert.equal(has.reg.updates, 0);
  });

  test('a rejected or refused look at /sw.js, or a 500, still updates; a failing check fetches nothing', async () => {
    for (const status of [() => { throw new TypeError('network'); }, 500, 200]) {
      const w = world({ reg: servedReg(), status: { '/sw.js': status } });
      await w.worker.heard(different());
      assert.equal(w.reg.updates, 1);
      assert.equal(w.worker.served(), true);
    }
    const w = world({ reg: servedReg({ waiting: waiting() }) });
    await w.worker.heard(failed());
    await w.worker.heard(offline());
    assert.equal(w.reg.updates, 0);
    assert.deepEqual(w.asked, []);
  });

  test('a look at /sw.js that hangs ends after 10 s, aborted', async () => {
    assert.equal(PROBE_MS, 10_000);
    const w = world({ reg: servedReg(), status: { '/sw.js': (signal) => new Promise((_r, reject) => { signal.addEventListener('abort', () => reject(new Error('aborted'))); }) } });
    w.worker.heard(different());
    await settle();
    mock.timers.tick(PROBE_MS - 1);
    await settle();
    assert.equal(w.reg.updates, 0);
    mock.timers.tick(1);
    await settle();
    assert.equal(w.asked[0][1].signal.aborted, true);
    assert.equal(w.reg.updates, 1);
  });

  test('one at a time; of the answers that come meanwhile only the last is acted on', async () => {
    const w = world({ reg: servedReg() });
    let end;
    w.reg.onUpdate = () => new Promise((resolve) => { end = resolve; });
    w.worker.heard(different(B1));
    await settle();
    w.worker.heard(kill(B1)); // overtaken by the next
    w.worker.heard(different(B2));
    await settle();
    assert.equal(w.reg.updates, 1);
    end();
    await settle();
    assert.equal(w.reg.updates, 2);
    assert.deepEqual(w.log, []);
    end();
  });

  test('every later answer tries again', async () => {
    const w = world({ reg: servedReg() });
    w.reg.onUpdate = brings(B1, false);
    await w.worker.heard(different());
    await w.worker.heard(different());
    assert.equal(w.reg.updates, 2);
  });
});

describe('retiring', () => {
  test('killSW: unregistered, then the mp- caches deleted and no other; nobody is told', async () => {
    const w = world({ reg: servedReg({ waiting: null }), names: ['mp-1.7.1-x', 'mp-1.7.0-y', 'other', 'xmp-z'] });
    await w.worker.heard(kill(B1));
    assert.deepEqual(w.log, ['unregister', 'delete mp-1.7.1-x', 'delete mp-1.7.0-y']);
    assert.deepEqual([...w.names], ['other', 'xmp-z']);
    assert.equal(w.worker.served(), false);
    assert.equal(w.reg.updates, 0);
    assert.deepEqual(w.heard, { outdated: 0, taken: 0 });
    w.reg = null;
    await w.worker.heard(different());
    assert.equal(w.registered.length, 0);
    assert.equal(await w.worker.ready(different()), 'plain');
  });

  test('`served()` ends when unregister() has resolved, before the caches are gone', async () => {
    const w = world({ reg: servedReg() });
    await settle();
    let end;
    w.reg.onUnregister = () => new Promise((resolve) => { end = resolve; });
    let emptied;
    caches.delete = () => new Promise((resolve) => { emptied = resolve; });
    w.worker.heard(kill());
    await settle();
    assert.equal(w.worker.served(), true);
    end(true);
    await settle();
    assert.equal(w.worker.served(), false);
    emptied();
  });

  test('an unregister() that rejects: still served, the caches stay, and the next answer tries again', async () => {
    const w = world({ reg: servedReg() });
    w.reg.onUnregister = async () => { throw new Error('no'); };
    await w.worker.heard(kill());
    assert.deepEqual(w.log, ['unregister']);
    assert.equal(w.worker.served(), true);
    w.reg.onUnregister = async () => true;
    await w.worker.heard(kill());
    assert.equal(w.worker.served(), false);
    assert.deepEqual([...w.names], ['other']);
  });

  test('after killSW this page registers no more, though its unregister() rejected and another tab\'s did not', async () => {
    const w = world({ reg: servedReg() });
    w.reg.onUnregister = async () => { throw new Error('no'); };
    await w.worker.heard(kill());
    w.reg = null;
    await w.worker.heard(same());
    assert.equal(w.registered.length, 0);
  });

  test('another build on the server and a 404 for /sw.js: retired, with no look at / and no update', async () => {
    const w = world({ reg: servedReg(), status: { '/sw.js': 404 } });
    await w.worker.heard(different());
    assert.deepEqual(w.urls(), ['/sw.js']);
    assert.equal(w.worker.served(), false);
    assert.equal(w.reg.updates, 0);
  });

  const hang = (signal) => new Promise((_r, reject) => { signal.addEventListener('abort', () => reject(new Error('aborted'))); });
  for (const [name, status, retires, urls] of [
    ['/sw.js a 404 and / ok', { '/sw.js': 404, '/': 200 }, true, ['/sw.js', '/']],
    ['/sw.js a 404 and / a 404 too (the tunnel\'s route)', { '/sw.js': 404, '/': 404 }, false, ['/sw.js', '/']],
    ['/ a 503', { '/sw.js': 404, '/': 503 }, false, ['/sw.js', '/']],
    ['/ rejected', { '/sw.js': 404, '/': () => { throw new TypeError('x'); } }, false, ['/sw.js', '/']],
    ['/ hanging', { '/sw.js': 404, '/': hang }, false, ['/sw.js', '/']],
    ['/sw.js there', { '/sw.js': 200, '/': 200 }, false, ['/sw.js']],
    ['/sw.js a 500', { '/sw.js': 500, '/': 200 }, false, ['/sw.js']],
  ]) {
    test(`no version.json, ${name}: ${retires ? 'retired' : 'kept'}, and nobody is told`, async () => {
      const w = world({ reg: servedReg(), status });
      const done = w.worker.heard(gone());
      await settle();
      mock.timers.tick(PROBE_MS);
      await done;
      assert.deepEqual(w.urls(), urls);
      assert.equal(w.worker.served(), !retires);
      assert.deepEqual([...w.names], retires ? ['other'] : ['mp-1.7.1-x', 'other']);
      assert.deepEqual(w.heard, { outdated: 0, taken: 0 });
      if (urls.length === 2) {
        const { signal, ...options } = w.asked[1][1];
        assert.ok(signal instanceof AbortSignal);
        assert.deepEqual(options, { cache: 'no-store', credentials: 'omit', redirect: 'error' });
      }
    });
  }

  test('an answer that only failed, or a 404 with no worker, looks nowhere', async () => {
    const w = world({ reg: servedReg(), status: { '/sw.js': 404 } });
    await w.worker.heard(failed());
    assert.deepEqual(w.asked, []);
    const none = world({ status: { '/sw.js': 404 } });
    await none.worker.heard(gone());
    assert.deepEqual(none.asked, []);
  });
});

describe('a waiting worker', () => {
  test('of another build marks the tab, at start() and later, whatever the checks say', async () => {
    const w = world({ reg: servedReg({ waiting: waiting(B1) }) });
    await settle();
    assert.equal(w.heard.outdated, 1);
    await w.worker.heard(failed());
    assert.equal(w.heard.outdated, 1, 'once for each worker');
    const later = world({ reg: servedReg() });
    await settle();
    later.reg.begin(new FakeWorker(B2)); // the browser's own update
    await settle();
    assert.equal(later.heard.outdated, 0, 'not while it installs');
    later.reg.end();
    await settle();
    assert.equal(later.heard.outdated, 1);
  });

  test('one whose install had begun before the registration was first looked at marks it too, once it waits', async () => {
    const reg = servedReg();
    reg.installing = new FakeWorker(B2, 'installing'); // its `updatefound` is gone
    const w = world({ reg });
    await settle();
    assert.equal(w.heard.outdated, 0, 'not while it installs');
    reg.end();
    await settle();
    assert.equal(w.heard.outdated, 1);
  });

  test('of the own build does not (a page loaded past the worker), nor one whose install failed', async () => {
    const w = world({ reg: new FakeRegistration({ active: active(B1), waiting: waiting(B0) }) });
    await settle();
    assert.equal(w.heard.outdated, 0);
    const f = world({ reg: servedReg() });
    await settle();
    f.reg.begin(new FakeWorker(B1));
    f.reg.end(false);
    await settle();
    assert.equal(f.heard.outdated, 0);
  });

  test('that says no build within 3 s counts as another', async () => {
    assert.equal(BUILD_MS, 3_000);
    const w = world({ reg: servedReg({ waiting: waiting(B0, { silent: true }) }) });
    await settle();
    mock.timers.tick(BUILD_MS - 1);
    await settle();
    assert.equal(w.heard.outdated, 0);
    mock.timers.tick(1);
    await settle();
    assert.equal(w.heard.outdated, 1);
  });
});

describe('a taken worker', () => {
  const activated = (build, asked) => ({ type: 'mp-activated', build, asked });

  test('a controllerchange to another build is taken, to the own one not; one that says nothing is', async () => {
    for (const [to, count] of [[active(B1), 1], [active(B0), 0], [active(null, { silent: true }), 1], [null, 0]]) {
      const w = world({ reg: servedReg() });
      await settle();
      w.container.controller = to;
      w.container.fire('controllerchange');
      await settle();
      mock.timers.tick(BUILD_MS);
      await settle();
      assert.deepEqual(w.heard, { outdated: 0, taken: count });
    }
  });

  test('the channel: another build with `asked` is taken, without it only outdated; the own build and foreign messages are nothing', async () => {
    const w = world();
    assert.equal(w.channels[0].name, 'mp-update');
    for (const data of [null, 'x', {}, { type: 'other', build: B1, asked: true }, activated(B0, true)]) w.say(data);
    await settle();
    assert.deepEqual(w.heard, { outdated: 0, taken: 0 });
    w.say(activated(B1, false));
    await settle();
    assert.deepEqual(w.heard, { outdated: 1, taken: 0 });
    w.say(activated(B1, true));
    await settle();
    assert.deepEqual(w.heard, { outdated: 1, taken: 1 });
  });

  test('both at once, or a second build later: once', async () => {
    const w = world({ reg: servedReg() });
    await settle();
    w.container.controller = active(B1);
    w.container.fire('controllerchange');
    w.say(activated(B1, true));
    await settle();
    w.say(activated(B2, true));
    await settle();
    assert.equal(w.heard.taken, 1);
  });

  test('a registration another tab made is found with its message: the tab is served from then on', async () => {
    const w = world();
    await settle();
    assert.equal(w.worker.served(), false);
    w.reg = new FakeRegistration({ active: active(B1) });
    w.say(activated(B1, false));
    await settle();
    assert.equal(w.worker.served(), true);
  });
});

describe('ready()', () => {
  /** `ready(last)` after `heard(last)`, as a press does it. */
  const press = async (w, last) => {
    w.worker.heard(last);
    return w.worker.ready(last);
  };

  test('not served: plain', async () => {
    assert.equal(await world().worker.ready(different()), 'plain');
  });

  test('the active worker is of the server\'s build: plain, a withdrawn one waiting or not', async () => {
    const w = world({ reg: new FakeRegistration({ active: active(B1) }) });
    assert.equal(await press(w, different(B1)), 'plain');
    const v = world({ reg: servedReg({ waiting: waiting(B1) }) });
    v.reg.onUpdate = brings(B0);
    assert.equal(await press(v, same()), 'plain');
  });

  test('the server\'s build waits: waiting, with no fetch', async () => {
    const w = world({ reg: servedReg({ waiting: waiting(B1) }) });
    assert.equal(await press(w, different(B1)), 'waiting');
    assert.equal(w.reg.updates, 0);
  });

  test('another build on the server: fetched, then waiting; the answer\'s one fetch is not done twice', async () => {
    const w = world({ reg: servedReg() });
    w.reg.onUpdate = brings(B1);
    assert.equal(await press(w, different(B1)), 'waiting');
    assert.equal(w.reg.updates, 1);
    const v = world({ reg: servedReg() });
    v.reg.onUpdate = brings(B1);
    assert.equal(await v.worker.ready(different(B1)), 'waiting', 'and asked alone it fetches itself');
    assert.equal(v.reg.updates, 1);
  });

  test('a withdrawn build waits and the server\'s own does not come: failed, and the withdrawn one is never offered', async () => {
    const w = world({ reg: servedReg({ waiting: waiting(B1) }) });
    w.reg.onUpdate = brings(B2, false);
    assert.equal(await press(w, different(B2)), 'failed');
    const quick = world({ reg: servedReg({ waiting: waiting(B1) }) });
    quick.reg.onUpdate = (reg) => { reg.begin(new FakeWorker(B2)); reg.end(false); }; // over before update() resolves
    assert.equal(await press(quick, different(B2)), 'failed');
    const down = world({ reg: servedReg({ waiting: waiting(B1) }) });
    down.reg.onUpdate = () => { throw new TypeError('network'); };
    assert.equal(await press(down, different(B2)), 'failed');
  });

  // The ordinary way a page comes to hold a withdrawn build: its own earlier fetch brought it.
  test("a build this page's earlier fetch brought is withdrawn and the next does not come: failed, not the old one", async () => {
    const w = world({ reg: servedReg() });
    w.reg.onUpdate = brings(B1);
    assert.equal(await press(w, different(B1)), 'waiting');
    w.reg.onUpdate = () => { throw new TypeError('network'); };
    assert.equal(await press(w, different(B2)), 'failed');
  });

  test('a waiting worker the fetch brought or confirmed counts though its build is another than version.json\'s', async () => {
    const w = world({ reg: servedReg() });
    w.reg.onUpdate = brings(B2);
    assert.equal(await press(w, different(B1)), 'waiting');
    const v = world({ reg: servedReg({ waiting: waiting(B2) }) }); // /sw.js is byte for byte the waiting one's
    assert.equal(await press(v, different(B1)), 'waiting');
  });

  test('a worker that activates by itself (the tombstone): plain', async () => {
    const w = world({ reg: servedReg() });
    w.reg.onUpdate = (reg) => {
      reg.begin(new FakeWorker(null, 'installing', { silent: true }));
      setImmediate(() => reg.end(true, { skip: true }));
    };
    const got = await result(press(w, different(B1)));
    mock.timers.tick(BUILD_MS);
    await settle();
    assert.equal(got.value, 'plain');
  });

  test('an update() that brings nothing fails at once', async () => {
    const w = world({ reg: servedReg() });
    assert.equal(await press(w, different(B1)), 'failed');
    assert.equal(w.reg.updates, 1);
  });

  test('an install longer than 2 minutes, or an update() that hangs, has failed; not a moment earlier', async () => {
    assert.equal(INSTALL_MS, 120_000);
    for (const onUpdate of [(reg) => { reg.begin(new FakeWorker(B1)); }, () => new Promise(() => {})]) {
      const w = world({ reg: servedReg() });
      w.reg.onUpdate = onUpdate;
      const got = await result(press(w, different(B1)));
      mock.timers.tick(INSTALL_MS - 1);
      await settle();
      assert.equal(got.value, 'pending');
      mock.timers.tick(1);
      await settle();
      assert.equal(got.value, 'failed');
    }
  });

  for (const [name, last] of [['offline', offline()], ['a failed check', failed()]]) {
    test(`no answer (${name}): a waiting build is taken as it is, a newer active one is plain, else failed`, async () => {
      assert.equal(await press(world({ reg: servedReg({ waiting: waiting(B1) }) }), last), 'waiting');
      assert.equal(await press(world({ reg: new FakeRegistration({ active: active(B1) }) }), last), 'plain');
      assert.equal(await press(world({ reg: servedReg() }), last), 'failed');
      assert.equal(await press(world({ reg: servedReg({ waiting: waiting(B0) }) }), last), 'failed', 'the own build waiting is no new version');
    });
  }

  test('it waits for a retire that runs', async () => {
    const w = world({ reg: servedReg() });
    let end;
    w.reg.onUnregister = () => new Promise((resolve) => { end = resolve; });
    const got = await result(press(w, kill(B1)));
    assert.equal(got.value, 'pending');
    end(true);
    await settle();
    assert.equal(got.value, 'plain');
  });

  test('a registration another tab retired is no registration', async () => {
    const w = world({ reg: servedReg() });
    await settle();
    assert.equal(w.worker.served(), true);
    w.reg = null;
    assert.equal(await w.worker.ready(different()), 'plain');
  });
});

describe('takeOver()', () => {
  test('asks the worker ready() answered for, and is true once it is active, not before', async () => {
    const w = world({ reg: servedReg({ waiting: waiting(B1) }) });
    const it = w.reg.waiting;
    assert.equal(await w.worker.ready(different(B1)), 'waiting');
    const got = await result(w.worker.takeOver());
    assert.ok(it.posted.includes('mp-skip-waiting'));
    assert.equal(got.value, 'pending');
    it.to('activating');
    await settle();
    assert.equal(got.value, 'pending', 'its activation still clears the old cache');
    it.to('activated');
    await settle();
    assert.equal(got.value, true);
  });

  test('false after 10 s, at once when the worker became redundant, and with none waiting', async () => {
    assert.equal(TAKE_MS, 10_000);
    const w = world({ reg: servedReg({ waiting: waiting(B1) }) });
    await w.worker.ready(different(B1));
    const got = await result(w.worker.takeOver());
    mock.timers.tick(TAKE_MS - 1);
    await settle();
    assert.equal(got.value, 'pending');
    mock.timers.tick(1);
    await settle();
    assert.equal(got.value, false);

    const v = world({ reg: servedReg({ waiting: waiting(B1) }) });
    await v.worker.ready(different(B1));
    v.reg.waiting.onSkip = () => v.reg.waiting.to('redundant');
    assert.equal(await v.worker.takeOver(), false);
    assert.equal(await world({ reg: servedReg() }).worker.takeOver(), false);
  });
});

describe('gone(): the tombstone told the page (v1.7.2)', () => {
  const activated = (build, asked) => ({ type: 'mp-activated', build, asked });
  const later = () => {
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    return { promise, resolve };
  };

  test('before start(): nothing is followed, registered, asked or told, on any answer; served() false, ready() plain', async () => {
    const w = world({ reg: servedReg({ waiting: waiting(B1) }), start: false });
    w.worker.gone();
    w.worker.start();
    w.container.controller = active(B1);
    w.container.fire('controllerchange');
    w.say(activated(B1, false));
    w.say(activated(B1, true));
    await settle();
    for (const last of [same(), different(), gone(), kill()]) await w.worker.heard(last);
    assert.deepEqual(w.heard, { outdated: 0, taken: 0 });
    assert.equal(w.worker.served(), false);
    assert.equal(await w.worker.ready(different()), 'plain');
    assert.deepEqual([w.reg.updates, w.asked, w.log, w.registered], [0, [], [], []]);
  });

  test('with no registration, `same` registers no more', async () => {
    const w = world();
    await settle();
    w.worker.gone();
    await w.worker.heard(same());
    assert.equal(w.registered.length, 0);
  });

  test('after start(): a worker that installs and waits, and the channel, tell nobody', async () => {
    const w = world({ reg: servedReg() });
    await settle();
    w.worker.gone();
    w.reg.begin(new FakeWorker(B1));
    w.reg.end();
    w.say(activated(B1, false));
    w.say(activated(B1, true));
    await settle();
    assert.deepEqual(w.heard, { outdated: 0, taken: 0 });
    assert.equal(w.worker.served(), false);
  });

  test('a waiting worker whose question is still open marks nothing', async () => {
    const w = world({ reg: servedReg({ waiting: waiting(B1, { silent: true }) }) });
    await settle();
    w.worker.gone();
    mock.timers.tick(BUILD_MS);
    await settle();
    assert.equal(w.heard.outdated, 0);
  });

  test('a controllerchange whose question is still open, and a channel message whose look is, tell nobody', async () => {
    const w = world({ reg: servedReg() });
    await settle();
    w.container.controller = active(B1, { silent: true });
    w.container.fire('controllerchange');
    const look = later();
    w.container.getRegistration = () => look.promise;
    w.say(activated(B1, false));
    await settle();
    w.worker.gone();
    look.resolve(w.reg);
    mock.timers.tick(BUILD_MS);
    await settle();
    assert.deepEqual(w.heard, { outdated: 0, taken: 0 });
  });

  test('during the look of an answer: no fetch and no update', async () => {
    const w = world({ reg: servedReg() });
    await settle();
    const look = later();
    w.container.getRegistration = () => look.promise;
    const done = w.worker.heard(different());
    await settle();
    w.worker.gone();
    look.resolve(w.reg);
    await done;
    assert.deepEqual([w.asked, w.reg.updates], [[], 0]);
  });

  test('a ready() in the middle of its steps ends as plain, not thrown, whatever it was about to say', async () => {
    // The active worker's build is still being asked: the steps after it read the registration.
    const open = world({ reg: new FakeRegistration({ active: active(B0, { silent: true }) }) });
    await settle();
    const asked = await result(open.worker.ready(different()));
    assert.equal(asked.value, 'pending');
    open.worker.gone();
    mock.timers.tick(BUILD_MS);
    await settle();
    assert.equal(asked.value, 'plain');
    // Without an answer of the server: the waiting worker's build is being asked, and it would be 'waiting'.
    const none = world({ reg: servedReg({ waiting: waiting(B1, { silent: true }) }) });
    await settle();
    const got = await result(none.worker.ready(failed()));
    assert.equal(got.value, 'pending');
    none.worker.gone();
    mock.timers.tick(BUILD_MS);
    await settle();
    assert.equal(got.value, 'plain');
  });
});

test('no timer is left after a run of every kind', async () => {
  const timers = new Set();
  const set = globalThis.setTimeout;
  const clear = globalThis.clearTimeout;
  globalThis.setTimeout = (...args) => { const t = set(...args); timers.add(t); return t; };
  globalThis.clearTimeout = (t) => { timers.delete(t); clear(t); };
  try {
    const w = world({ reg: servedReg() });
    w.reg.onUpdate = brings(B1);
    const last = different(B1);
    w.worker.heard(last);
    assert.equal(await w.worker.ready(last), 'waiting');
    w.reg.waiting.onSkip = () => w.reg.activate();
    assert.equal(await w.worker.takeOver(), true);
    await w.worker.heard(gone());
    await w.worker.heard(kill());
    await settle();
    assert.equal(timers.size, 0);
  } finally {
    globalThis.setTimeout = set;
    globalThis.clearTimeout = clear;
  }
});
