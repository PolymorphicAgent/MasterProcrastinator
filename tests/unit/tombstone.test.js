// The tombstone (server/lib/tombstone.mjs), run as a service worker would run it: its source in a vm context whose global has
// `self` (the global itself), `addEventListener`, `clients`, `caches`, `registration`, `skipWaiting`, `URL` (a fresh context has
// none) and fake `setTimeout` / `clearTimeout` that the test advances (node:test's mock timers do not reach a vm context).
// The fake install and activate events capture the waitUntil promise; the test awaits it after flushing microtasks. A
// process-level `unhandledRejection` spy proves that every rejection is swallowed.
//
// The tombstone is frozen into every checkpoint commit from CP-1 on (a rollback deploys an old commit as it is), so every branch
// of it is covered here. The /v1/ rule's branches live here; tests/e2e/sw/tombstone-v1.spec.js checks it in Chromium on a real
// /v1/ page (v1.3.0). The other real-browser cases are in tests/e2e/sw/ too.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import vm from 'node:vm';
import { TOMBSTONE_JS } from '../../server/lib/tombstone.mjs';

const unhandled = [];
const spy = (reason) => unhandled.push(reason);
before(() => process.on('unhandledRejection', spy));
after(() => process.off('unhandledRejection', spy));

const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve));
};

const ORIGIN = 'http://127.0.0.1:5000';

/** Objects made inside the vm context have that context's Object.prototype; a copy made here compares with deepStrictEqual. */
const plain = (value) => JSON.parse(JSON.stringify(value));

/** A fake WindowClient. `navigate` and `postMessage` record their calls; `fail` makes one of them throw or reject. */
function client(id, url, { visibilityState = 'visible', post = 'ok', nav = 'ok' } = {}) {
  const c = {
    id,
    url: url.startsWith('http') ? url : ORIGIN + url,
    visibilityState,
    posted: [],
    navigated: [],
    postMessage(message) {
      if (post === 'throw') throw new Error('postMessage failed');
      c.posted.push(plain(message));
    },
    navigate(to) {
      c.navigated.push(to);
      if (nav === 'throw') throw new Error('navigate failed');
      return nav === 'reject' ? Promise.reject(new Error('navigate failed')) : Promise.resolve({});
    },
  };
  return c;
}

/**
 * Load the tombstone into a fresh context. `world` shapes the fakes:
 *   lists: what each successive matchAll returns (an array of clients, or an Error to reject with, or 'throw', or null);
 *     the last entry repeats.
 *   caches: { keys: [...] | 'reject' | 'throw', deleteFails: [names], absent: true }
 *   unregister: 'ok' | 'reject' | 'throw'; skip: 'ok' | 'reject' | 'throw'
 */
function load(world = {}) {
  const calls = { matchAll: [], deleted: [], unregister: 0, claim: 0, skipWaiting: 0, addEventListener: [], timers: [], cleared: [] };
  const listeners = { install: [], activate: [], message: [] };
  let now = 0;
  let nextTimer = 1;
  const timers = new Map();
  const lists = world.lists ?? [[]];
  let matchIndex = 0;

  const sandbox = {
    URL,
    console,
    addEventListener(type, fn, ...rest) {
      calls.addEventListener.push({ type, rest });
      (listeners[type] ??= []).push(fn);
    },
    clients: {
      matchAll(options) {
        calls.matchAll.push(plain(options));
        const entry = lists[Math.min(matchIndex++, lists.length - 1)];
        if (entry === 'throw') throw new Error('matchAll threw');
        if (entry instanceof Error) return Promise.reject(entry);
        return Promise.resolve(entry);
      },
      claim() {
        calls.claim++;
        return Promise.resolve();
      },
    },
    registration: {
      unregister() {
        calls.unregister++;
        if (world.unregister === 'throw') throw new Error('unregister threw');
        return world.unregister === 'reject' ? Promise.reject(new Error('unregister failed')) : Promise.resolve(true);
      },
    },
    skipWaiting() {
      calls.skipWaiting++;
      if (world.skip === 'throw') throw new Error('skipWaiting threw');
      return world.skip === 'reject' ? Promise.reject(new Error('skipWaiting failed')) : Promise.resolve();
    },
    setTimeout(fn, delay) {
      const id = nextTimer++;
      calls.timers.push(delay);
      timers.set(id, { fn, at: now + delay });
      return id;
    },
    clearTimeout(id) {
      calls.cleared.push(id);
      timers.delete(id);
    },
  };
  if (!world.caches?.absent) {
    const spec = world.caches ?? { keys: [] };
    sandbox.caches = {
      keys() {
        if (spec.keys === 'throw') throw new Error('caches.keys threw');
        return spec.keys === 'reject' ? Promise.reject(new Error('caches.keys failed')) : Promise.resolve(spec.keys);
      },
      delete(name) {
        calls.deleted.push(name);
        return (spec.deleteFails ?? []).includes(name) ? Promise.reject(new Error('delete failed')) : Promise.resolve(true);
      },
    };
  }
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(TOMBSTONE_JS, sandbox, { filename: 'tombstone.js' });

  const waits = [];
  const fire = (type, event) => {
    for (const fn of listeners[type]) fn.call(sandbox, event);
  };
  const w = {
    sandbox,
    calls,
    listeners,
    waits,
    install() {
      fire('install', { waitUntil: (p) => waits.push(p) });
    },
    /** Dispatch activate; resolves to the waitUntil promise (not awaited). */
    activate() {
      const before = waits.length;
      fire('activate', { waitUntil: (p) => waits.push(p) });
      assert.equal(waits.length, before + 1, 'activate calls waitUntil exactly once');
      return waits[waits.length - 1];
    },
    message(data, source) {
      fire('message', { data, source });
    },
    /** Move the fake clock forward, running every timer that falls due, with microtasks flushed around each. */
    async advance(ms) {
      const end = now + ms;
      await flush();
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
        await flush();
      }
      now = end;
      await flush();
    },
    pendingTimers: () => timers.size,
  };
  return w;
}

/** The state of a promise right now: 'pending', 'fulfilled' or 'rejected'. */
async function stateOf(promise) {
  const pending = Symbol('pending');
  const winner = await Promise.race([promise.then(() => 'fulfilled', () => 'rejected'), flush().then(() => pending)]);
  return winner === pending ? 'pending' : winner;
}

describe('what the worker registers', () => {
  test('exactly install, activate and message, all at top level, with no on* handler and no fetch listener', () => {
    const w = load();
    assert.deepEqual(w.calls.addEventListener.map((c) => c.type), ['install', 'activate', 'message']);
    assert.deepEqual(Object.keys(w.listeners).filter((t) => w.listeners[t].length), ['install', 'activate', 'message']);
    for (const t of ['install', 'activate', 'message']) assert.equal(w.listeners[t].length, 1);
    for (const c of w.calls.addEventListener) assert.deepEqual(c.rest, [], 'no options argument');
    const handlers = Object.keys(w.sandbox).filter((k) => /^on[a-z]+$/.test(k));
    assert.deepEqual(handlers, [], 'no on* handler is set');
    assert.equal(w.calls.timers.length, 0, 'nothing is scheduled when the script first runs');
    assert.equal(w.calls.skipWaiting + w.calls.unregister + w.calls.matchAll.length, 0, 'nothing runs before an event');
  });

  test('the listeners are added when the script first runs, never later', async () => {
    const w = load({ lists: [[client('a', '/')]], caches: { keys: ['one'] } });
    const count = w.calls.addEventListener.length;
    w.install();
    const p = w.activate();
    w.message({ type: 'mp-retire-handled' }, { id: 'a' });
    await w.advance(10_000);
    await p;
    assert.equal(w.calls.addEventListener.length, count);
  });

  test('plain ES2017: no optional chaining, no nullish coalescing, no Promise.allSettled, no backtick or dollar-brace', () => {
    assert.doesNotMatch(TOMBSTONE_JS, /\?\.|\?\?|allSettled|`|\$\{|\basync\b|\bawait\b/);
    assert.doesNotMatch(TOMBSTONE_JS, /\r/, 'LF only, whatever the line endings of the checkout (the container serves the committed bytes)');
    assert.doesNotThrow(() => new vm.Script(TOMBSTONE_JS));
    assert.match(TOMBSTONE_JS, /^\/\/ /, 'it starts with a comment saying what it is');
  });

  test('its bytes are pinned: a change to the tombstone changes what every checkpoint from CP-1 on ships', () => {
    // The tombstone is frozen into every checkpoint commit (a rollback deploys an old commit as it is), and the server sends
    // exactly these bytes. A deliberate edit, a comment line included, updates this hash and records why in the progress file's
    // Pins; an accidental one (an editor's line endings, a reformat) fails here before it reaches a checkpoint.
    const sha256 = createHash('sha256').update(TOMBSTONE_JS, 'utf8').digest('hex');
    assert.equal(
      sha256,
      '3be9517ee085bbbaf63a9f83754c94153fc8996908ecd01363cd8b68a72e2c7c',
      `TOMBSTONE_JS changed (sha-256 now ${sha256}). If it is deliberate, update the literal here and record why in the progress file; every checkpoint from CP-1 on ships these bytes.`,
    );
  });

  test('it never asks for includeUncontrolled and has no claim() call outside comments', () => {
    const code = TOMBSTONE_JS.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    assert.doesNotMatch(code, /includeUncontrolled/);
    assert.doesNotMatch(code, /claim\s*\(/);
  });
});

describe('install', () => {
  test('calls skipWaiting once', () => {
    const w = load();
    w.install();
    assert.equal(w.calls.skipWaiting, 1);
    assert.equal(w.calls.claim, 0);
  });

  test('a skipWaiting that throws or rejects does not escape', async () => {
    for (const skip of ['throw', 'reject']) {
      const w = load({ skip });
      assert.doesNotThrow(() => w.install(), skip);
      await flush();
      assert.equal(w.calls.skipWaiting, 1);
    }
    assert.deepEqual(unhandled, []);
  });
});

describe('activate', () => {
  test('deletes every cache, unregisters, asks for window clients only, and never claims', async () => {
    const w = load({ caches: { keys: ['a', 'b', 'c'] }, lists: [[]] });
    const p = w.activate();
    await flush();
    assert.deepEqual(w.calls.deleted, ['a', 'b', 'c']);
    assert.equal(w.calls.unregister, 1);
    assert.deepEqual(w.calls.matchAll, [{ type: 'window' }]);
    assert.equal('includeUncontrolled' in w.calls.matchAll[0], false);
    assert.equal(Object.keys(w.calls.matchAll[0]).length, 1);
    await w.advance(10_000);
    await p;
    assert.equal(w.calls.claim, 0, 'clients.claim() is never called');
    assert.deepEqual(unhandled, []);
  });

  test('the order is caches, then unregister, then the clients are listed and messaged', async () => {
    const order = [];
    const a = client('a', '/');
    const w = load({ lists: [[a]], caches: { keys: ['x'] } });
    w.sandbox.caches.delete = async (n) => { order.push(`delete ${n}`); return true; };
    w.sandbox.registration.unregister = async () => { order.push('unregister'); return true; };
    w.sandbox.clients.matchAll = async () => { order.push('matchAll'); return [a]; };
    a.postMessage = () => order.push('postMessage');
    const p = w.activate();
    await w.advance(10_000);
    await p;
    assert.deepEqual(order.slice(0, 4), ['delete x', 'unregister', 'matchAll', 'postMessage']);
  });

  test('with no caches at all it still unregisters and messages', async () => {
    const a = client('a', '/');
    const w = load({ lists: [[a]], caches: { keys: [] } });
    const p = w.activate();
    await flush();
    assert.equal(w.calls.deleted.length, 0);
    assert.equal(w.calls.unregister, 1);
    assert.deepEqual(a.posted, [{ type: 'mp-retire' }]);
    await w.advance(10_000);
    await p;
  });

  test('mp-retire goes only to clients whose path does not start with /v1/ (and the message is exactly {type})', async () => {
    const clients = [
      client('root', '/'),
      client('index', '/index.html?x=1#y'),
      client('v1', '/v1/'),
      client('v1page', '/v1/index.html'),
      client('v1q', '/v1/?a=b#c'),
      client('v1bare', '/v1'), // not "/v1/": the server redirects it, and the rule is the prefix as written
      client('v10', '/v10/x'),
      client('nested', '/x/v1/'),
      client('hidden', '/', { visibilityState: 'hidden' }), // messaged whatever its visibility
    ];
    const w = load({ lists: [clients] });
    const p = w.activate();
    await flush();
    const messaged = clients.filter((c) => c.posted.length).map((c) => c.id);
    assert.deepEqual(messaged, ['root', 'index', 'v1bare', 'v10', 'nested', 'hidden']);
    for (const c of clients.filter((x) => x.posted.length)) assert.deepEqual(c.posted, [{ type: 'mp-retire' }]);
    for (const id of ['v1', 'v1page', 'v1q']) assert.equal(clients.find((c) => c.id === id).posted.length, 0, id);
    await w.advance(10_000);
    await p;
  });

  test('a client whose URL cannot be read is left alone: not messaged, not navigated', async () => {
    const odd = client('odd', 'not a url');
    odd.url = 'not a url';
    const w = load({ lists: [[odd]] });
    const p = w.activate();
    await w.advance(10_000);
    await p;
    assert.deepEqual(odd.posted, []);
    assert.deepEqual(odd.navigated, []);
  });

  test('matchAll resolving to nothing counts as no clients', async () => {
    for (const list of [null, undefined]) {
      const w = load({ lists: [list] });
      const p = w.activate();
      await w.advance(10_000);
      assert.equal(await stateOf(p), 'fulfilled');
    }
  });
});

describe('the 10 s mark', () => {
  test('one timer of exactly 10 s, inside waitUntil: the promise stays pending until it fires, then settles', async () => {
    const w = load({ lists: [[]] });
    const p = w.activate();
    await flush();
    assert.deepEqual(w.calls.timers, [10_000]);
    assert.equal(await stateOf(p), 'pending');
    await w.advance(9_999);
    assert.equal(await stateOf(p), 'pending');
    assert.equal(w.calls.matchAll.length, 1, 'no second matchAll before 10 s');
    await w.advance(1);
    assert.equal(await stateOf(p), 'fulfilled');
    assert.equal(w.calls.matchAll.length, 2, 'a fresh matchAll at 10 s');
    assert.deepEqual(w.calls.matchAll[1], { type: 'window' });
    assert.equal(w.pendingTimers(), 0);
  });

  test('a visible client that did not answer is navigated at 10 s, and not before', async () => {
    const a = client('a', '/');
    const w = load({ lists: [[a]] });
    const p = w.activate();
    await w.advance(9_999);
    assert.deepEqual(a.navigated, []);
    await w.advance(1);
    await p;
    assert.deepEqual(a.navigated, [ORIGIN + '/']);
  });

  test('a client that answered mp-retire-handled is never navigated (matched by client id, in any order of arrival)', async () => {
    const early = client('early', '/');
    const late = client('late', '/page');
    const silent = client('silent', '/other');
    const w = load({ lists: [[early, late, silent]] });
    w.message({ type: 'mp-retire-handled' }, { id: 'early' }); // even before the activation reached it
    const p = w.activate();
    await flush();
    await w.advance(9_000);
    w.message({ type: 'mp-retire-handled' }, { id: 'late' });
    await w.advance(1_000);
    await p;
    assert.deepEqual(early.navigated, []);
    assert.deepEqual(late.navigated, []);
    assert.deepEqual(silent.navigated, [ORIGIN + '/other']);
  });

  test('other messages are ignored: wrong type, no data, no source, a source without an id, an id of a different client', async () => {
    const a = client('a', '/');
    const w = load({ lists: [[a]] });
    const p = w.activate();
    await flush();
    w.message({ type: 'something-else' }, { id: 'a' });
    w.message({ type: 'mp-retire' }, { id: 'a' });
    w.message({}, { id: 'a' });
    w.message(null, { id: 'a' });
    w.message(undefined, { id: 'a' });
    w.message('mp-retire-handled', { id: 'a' });
    w.message({ type: 'mp-retire-handled' }, null);
    w.message({ type: 'mp-retire-handled' }, undefined);
    w.message({ type: 'mp-retire-handled' }, {});
    w.message({ type: 'mp-retire-handled' }, { id: '' });
    w.message({ type: 'mp-retire-handled' }, { id: 'someone-else' });
    await w.advance(10_000);
    await p;
    assert.deepEqual(a.navigated, [ORIGIN + '/'], 'none of those answered for a');
    assert.deepEqual(unhandled, []);
  });

  test('a fresh matchAll at 10 s: clients that left are not touched, a new hidden one is not navigated, a new visible one that never answered is', async () => {
    const stays = client('stays', '/', { visibilityState: 'hidden' });
    const leaves = client('leaves', '/gone');
    const newHidden = client('newHidden', '/new-hidden', { visibilityState: 'hidden' });
    const newVisible = client('newVisible', '/new-visible');
    const w = load({ lists: [[stays, leaves], [stays, newHidden, newVisible]] });
    const p = w.activate();
    await w.advance(10_000);
    await p;
    assert.deepEqual(leaves.navigated, [], 'a client that left is not in the second list');
    assert.deepEqual(stays.navigated, []);
    assert.deepEqual(newHidden.navigated, []);
    assert.deepEqual(newVisible.navigated, [ORIGIN + '/new-visible']);
    assert.equal(newHidden.posted.length + newVisible.posted.length, 0, 'clients first seen at 10 s were never messaged');
  });

  test('visibility is read at the moment of the second pass: a page visible at the message but hidden at 10 s is not navigated, and the reverse is', async () => {
    const wasVisible = client('wasVisible', '/a');
    const wasHidden = client('wasHidden', '/b', { visibilityState: 'hidden' });
    const w = load({ lists: [[wasVisible, wasHidden]] });
    const p = w.activate();
    await flush();
    wasVisible.visibilityState = 'hidden';
    wasHidden.visibilityState = 'visible';
    await w.advance(10_000);
    await p;
    assert.deepEqual(wasVisible.navigated, []);
    assert.deepEqual(wasHidden.navigated, [ORIGIN + '/b']);
  });

  test('only "visible" is navigated: hidden, prerender and anything else are left alone', async () => {
    const clients = ['visible', 'hidden', 'prerender', 'unloaded', undefined, ''].map((v, i) => {
      const c = client(`c${i}`, `/p${i}`);
      c.visibilityState = v; // set after the fact: a default parameter would turn undefined into 'visible'
      return c;
    });
    const w = load({ lists: [clients] });
    const p = w.activate();
    await w.advance(10_000);
    await p;
    assert.deepEqual(clients.filter((c) => c.navigated.length).map((c) => c.id), ['c0']);
  });

  test('/v1/ pages are never navigated, even visible and unanswered (and a path that merely contains /v1/ is)', async () => {
    const v1 = client('v1', '/v1/');
    const v1deep = client('v1deep', '/v1/index.html?a=1#b');
    const notV1 = client('notV1', '/x/v1/');
    const w = load({ lists: [[v1, v1deep, notV1]] });
    const p = w.activate();
    await w.advance(10_000);
    await p;
    assert.deepEqual(v1.navigated, []);
    assert.deepEqual(v1deep.navigated, []);
    assert.deepEqual(notV1.navigated, [ORIGIN + '/x/v1/']);
  });

  test('a /v1/ client that appears only in the second list is not navigated either', async () => {
    const v1 = client('v1new', '/v1/');
    const w = load({ lists: [[], [v1]] });
    const p = w.activate();
    await w.advance(10_000);
    await p;
    assert.deepEqual(v1.navigated, []);
  });

  test('a client is navigated to its own URL without the fragment, query kept; no fragment means the exact URL', async () => {
    const cases = [
      ['/x?q=1#frag', '/x?q=1'],
      ['/x#', '/x'],
      ['/#x', '/'],
      ['/x?q=1', '/x?q=1'],
      ['/tests/harness/sw-page.html', '/tests/harness/sw-page.html'],
      ['/x?a=#b#c', '/x?a='],
    ];
    const clients = cases.map(([url], i) => client(`c${i}`, url));
    // new URL() would drop an empty fragment ('/x#' becomes '/x'); the client's url string is what the worker uses, so give it raw
    clients[1].url = ORIGIN + '/x#';
    clients[5].url = ORIGIN + '/x?a=#b#c';
    const w = load({ lists: [clients] });
    const p = w.activate();
    await w.advance(10_000);
    await p;
    cases.forEach(([, expected], i) => assert.deepEqual(clients[i].navigated, [ORIGIN + expected], cases[i][0]));
  });
});

describe('every step is isolated: a failure never stops the steps after it', () => {
  const retired = async (w, a) => {
    const p = w.activate();
    await flush();
    assert.equal(w.calls.unregister, 1, 'unregister still ran');
    assert.deepEqual(a.posted, [{ type: 'mp-retire' }], 'the message still went out');
    assert.deepEqual(w.calls.timers, [10_000], 'the 10 s pass is still scheduled');
    await w.advance(10_000);
    assert.equal(await stateOf(p), 'fulfilled', 'waitUntil settles without rejecting');
    assert.deepEqual(a.navigated, [ORIGIN + '/'], 'the 10 s pass still ran');
  };

  test('caches.keys rejects', async () => {
    const a = client('a', '/');
    await retired(load({ lists: [[a]], caches: { keys: 'reject' } }), a);
    assert.deepEqual(unhandled, []);
  });

  test('caches.keys throws at once', async () => {
    const a = client('a', '/');
    await retired(load({ lists: [[a]], caches: { keys: 'throw' } }), a);
  });

  test('there is no caches object at all', async () => {
    const a = client('a', '/');
    await retired(load({ lists: [[a]], caches: { absent: true } }), a);
  });

  test('caches.keys gives something that is not a list', async () => {
    const a = client('a', '/');
    await retired(load({ lists: [[a]], caches: { keys: 'not a list' } }), a);
  });

  test('caches.delete rejects for one cache: the others are still deleted, then unregister and the rest', async () => {
    const a = client('a', '/');
    const w = load({ lists: [[a]], caches: { keys: ['one', 'two', 'three'], deleteFails: ['two'] } });
    await retired(w, a);
    assert.deepEqual(w.calls.deleted, ['one', 'two', 'three']);
    assert.deepEqual(unhandled, []);
  });

  test('unregister rejects, or throws: the clients are still messaged', async () => {
    for (const unregister of ['reject', 'throw']) {
      const a = client('a', '/');
      await retired(load({ lists: [[a]], unregister, caches: { keys: ['x'] } }), a);
    }
    assert.deepEqual(unhandled, []);
  });

  test('the first matchAll rejects or throws: no message, but the 10 s pass still runs and its own matchAll works', async () => {
    for (const first of [new Error('matchAll failed'), 'throw']) {
      const later = client('later', '/later');
      const w = load({ lists: [first, [later]] });
      const p = w.activate();
      await flush();
      assert.deepEqual(w.calls.timers, [10_000], String(first));
      await w.advance(10_000);
      assert.equal(await stateOf(p), 'fulfilled');
      assert.deepEqual(later.navigated, [ORIGIN + '/later']);
      assert.deepEqual(later.posted, []);
    }
    assert.deepEqual(unhandled, []);
  });

  test('a postMessage that throws for one client does not stop the others', async () => {
    const bad = client('bad', '/bad', { post: 'throw' });
    const good = client('good', '/good');
    const good2 = client('good2', '/good2');
    const w = load({ lists: [[good, bad, good2]] });
    const p = w.activate();
    await flush();
    assert.deepEqual(good.posted, [{ type: 'mp-retire' }]);
    assert.deepEqual(good2.posted, [{ type: 'mp-retire' }]);
    await w.advance(10_000);
    assert.equal(await stateOf(p), 'fulfilled');
    assert.equal(w.calls.matchAll.length, 2, 'the 10 s pass ran');
  });

  test('a navigate that rejects, or throws, for one client does not stop the others and is caught', async () => {
    for (const nav of ['reject', 'throw']) {
      const bad = client('bad', '/bad', { nav });
      const good = client('good', '/good');
      const good2 = client('good2', '/good2');
      const w = load({ lists: [[bad, good, good2]] });
      const p = w.activate();
      await w.advance(10_000);
      assert.equal(await stateOf(p), 'fulfilled', nav);
      assert.deepEqual(bad.navigated, [ORIGIN + '/bad'], nav);
      assert.deepEqual(good.navigated, [ORIGIN + '/good'], nav);
      assert.deepEqual(good2.navigated, [ORIGIN + '/good2'], nav);
    }
    assert.deepEqual(unhandled, []);
  });

  test('the second matchAll rejects or throws: waitUntil still settles', async () => {
    for (const second of [new Error('failed'), 'throw']) {
      const a = client('a', '/');
      const w = load({ lists: [[a], second] });
      const p = w.activate();
      await w.advance(10_000);
      assert.equal(await stateOf(p), 'fulfilled');
      assert.deepEqual(a.navigated, []);
    }
    assert.deepEqual(unhandled, []);
  });

  test('everything fails at once and the worker still ends cleanly', async () => {
    const bad = client('bad', '/bad', { post: 'throw', nav: 'reject' });
    const w = load({ lists: [[bad], [bad]], caches: { keys: 'reject' }, unregister: 'reject', skip: 'reject' });
    w.install();
    const p = w.activate();
    await w.advance(10_000);
    assert.equal(await stateOf(p), 'fulfilled');
    assert.deepEqual(bad.navigated, [ORIGIN + '/bad']);
    await flush();
    assert.deepEqual(unhandled, []);
  });
});

describe('separate activations share nothing', () => {
  test('a client that answered in one worker context is not treated as answered in another', async () => {
    const one = load({ lists: [[client('same', '/')]] });
    one.message({ type: 'mp-retire-handled' }, { id: 'same' });
    const a = client('same', '/');
    const two = load({ lists: [[a]] });
    const p = two.activate();
    await two.advance(10_000);
    await p;
    assert.deepEqual(a.navigated, [ORIGIN + '/']);
  });
});
