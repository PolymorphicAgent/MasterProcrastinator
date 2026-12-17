// tests/unit/core-storage.test.js (v1.2.5, item 5): src/core/storage.js, the readout over navigator.storage, run over written-out
// fake `storage` objects. The timer is the global setTimeout looked up at call time, so a test replaces it with a counting clock
// of its own: `pending()` is how many timers are still set, `advance(ms)` runs the due ones.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { STORAGE_DEADLINE_MS, createStorageInfo } from '../../src/core/storage.js';

let clock;
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;

beforeEach(() => {
  const timers = new Map();
  let now = 0;
  let nextId = 1;
  clock = {
    pending: () => timers.size,
    advance(ms) {
      now += ms;
      for (const [id, t] of [...timers]) {
        if (t.at <= now) {
          timers.delete(id);
          t.fn();
        }
      }
    },
  };
  globalThis.setTimeout = (fn, ms) => {
    const id = nextId++;
    timers.set(id, { fn, at: now + ms });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    timers.delete(id);
  };
});

afterEach(() => {
  globalThis.setTimeout = realSetTimeout;
  globalThis.clearTimeout = realClearTimeout;
});

const flush = () => new Promise((resolve) => setImmediate(resolve));

/** A promise that stays pending until `release` is called. */
function gate() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('estimate', () => {
  test('a usage and a quota are passed through as the browser gave them', async () => {
    const info = createStorageInfo({ storage: { estimate: async () => ({ usage: 10, quota: 100, usageDetails: { x: 1 } }) } });
    assert.deepEqual(await info.estimate(), { status: 'ok', usage: 10, quota: 100 });
    assert.equal(clock.pending(), 0);
  });

  test('zero is a valid usage; the result is frozen', async () => {
    const info = createStorageInfo({ storage: { estimate: async () => ({ usage: 0, quota: 0 }) } });
    const r = await info.estimate();
    assert.deepEqual(r, { status: 'ok', usage: 0, quota: 0 });
    assert.equal(Object.isFrozen(r), true);
  });

  test('a NaN, missing, negative, infinite or non-number usage or quota is an error', async () => {
    for (const answer of [{ usage: NaN, quota: 1 }, { usage: 1 }, { quota: 1 }, { usage: 1, quota: Infinity }, { usage: -1, quota: 1 },
      { usage: '10', quota: 100 }, { usage: 1, quota: null }, null, undefined, 5, 'x', {}]) {
      const info = createStorageInfo({ storage: { estimate: async () => answer } });
      assert.deepEqual(await info.estimate(), { status: 'unavailable', cause: 'error' }, JSON.stringify(answer));
    }
    assert.equal(clock.pending(), 0);
  });

  test('a synchronous throw and a rejection are errors, never a throw or a rejection', async () => {
    const sync = createStorageInfo({ storage: { estimate() { throw new Error('boom'); } } });
    assert.deepEqual(await sync.estimate(), { status: 'unavailable', cause: 'error' });
    const rejecting = createStorageInfo({ storage: { estimate: () => Promise.reject(new Error('boom')) } });
    assert.deepEqual(await rejecting.estimate(), { status: 'unavailable', cause: 'error' });
    const getter = createStorageInfo({ storage: { get estimate() { throw new Error('boom'); } } });
    assert.deepEqual(await getter.estimate(), { status: 'unavailable', cause: 'error' });
    const badAnswer = createStorageInfo({ storage: { estimate: async () => ({ get usage() { throw new Error('boom'); }, quota: 1 }) } });
    assert.deepEqual(await badAnswer.estimate(), { status: 'unavailable', cause: 'error' });
    assert.equal(clock.pending(), 0);
  });

  test('no answer within STORAGE_DEADLINE_MS is a timeout, the timer is cleared and a late answer changes nothing', async () => {
    assert.equal(STORAGE_DEADLINE_MS, 5000);
    const g = gate();
    const info = createStorageInfo({ storage: { estimate: () => g.promise } });
    let result = null;
    const p = info.estimate().then((r) => { result = r; });
    await flush();
    assert.equal(result, null);
    assert.equal(clock.pending(), 1);
    clock.advance(STORAGE_DEADLINE_MS - 1);
    await flush();
    assert.equal(result, null, 'not yet at 4,999 ms');
    clock.advance(1);
    await p;
    assert.deepEqual(result, { status: 'unavailable', cause: 'timeout' });
    assert.equal(clock.pending(), 0);
    g.resolve({ usage: 1, quota: 2 });
    await flush();
    assert.deepEqual(result, { status: 'unavailable', cause: 'timeout' });
  });

  test('a late rejection after the timeout is handled (no unhandled rejection) and ignored', async () => {
    const g = gate();
    const info = createStorageInfo({ storage: { estimate: () => g.promise } });
    const p = info.estimate();
    clock.advance(STORAGE_DEADLINE_MS);
    assert.deepEqual(await p, { status: 'unavailable', cause: 'timeout' });
    g.reject(new Error('late'));
    await flush();
  });

  test('the timer of an answered call is cleared at once, and each call has its own', async () => {
    const g = gate();
    const info = createStorageInfo({ storage: { estimate: () => g.promise } });
    const a = info.estimate();
    const b = info.estimate();
    assert.equal(clock.pending(), 2);
    g.resolve({ usage: 3, quota: 4 });
    assert.deepEqual(await a, { status: 'ok', usage: 3, quota: 4 });
    assert.deepEqual(await b, { status: 'ok', usage: 3, quota: 4 });
    assert.equal(clock.pending(), 0);
  });

  test('the function is called as a method of the storage object, once per call, and nothing is cached', async () => {
    let calls = 0;
    const storage = { estimate() { calls++; assert.equal(this, storage); return Promise.resolve({ usage: calls, quota: 9 }); } };
    const info = createStorageInfo({ storage });
    assert.equal((await info.estimate()).usage, 1);
    assert.equal((await info.estimate()).usage, 2);
    assert.equal(calls, 2);
  });
});

describe('missing', () => {
  test('storage: null, and an object without the function, is missing, for all three calls', async () => {
    for (const storage of [null, {}, { estimate: 5 }, { persisted: 'x', persist: null }, Object.create(null)]) {
      const info = createStorageInfo({ storage });
      assert.deepEqual(await info.estimate(), { status: 'unavailable', cause: 'missing' });
      assert.deepEqual(await info.persisted(), { status: 'unavailable', cause: 'missing' });
      assert.deepEqual(await info.persist(), { status: 'unavailable', cause: 'missing' });
    }
    assert.equal(clock.pending(), 0);
  });

  test('a storage object with only estimate: persisted and persist are missing', async () => {
    const info = createStorageInfo({ storage: { estimate: async () => ({ usage: 1, quota: 2 }) } });
    assert.equal((await info.estimate()).status, 'ok');
    assert.deepEqual(await info.persisted(), { status: 'unavailable', cause: 'missing' });
    assert.deepEqual(await info.persist(), { status: 'unavailable', cause: 'missing' });
  });
});

describe('persisted and persist', () => {
  test('persisted gives the browser\'s boolean', async () => {
    for (const answer of [true, false]) {
      const info = createStorageInfo({ storage: { persisted: async () => answer } });
      assert.deepEqual(await info.persisted(), { status: 'ok', persisted: answer });
    }
  });

  test('persist returns true when granted and false when not, and asks the browser each time', async () => {
    let calls = 0;
    const answers = [true, false];
    const info = createStorageInfo({ storage: { persist: async () => answers[calls++] } });
    assert.deepEqual(await info.persist(), { status: 'ok', persisted: true });
    assert.deepEqual(await info.persist(), { status: 'ok', persisted: false });
    assert.equal(calls, 2);
  });

  test('a non-boolean answer, a throw and a rejection are errors; no answer is a timeout; timers are cleared', async () => {
    for (const name of ['persisted', 'persist']) {
      for (const answer of ['yes', 1, null, undefined, {}]) {
        const info = createStorageInfo({ storage: { [name]: async () => answer } });
        assert.deepEqual(await info[name](), { status: 'unavailable', cause: 'error' }, `${name} ${String(answer)}`);
      }
      assert.deepEqual(await createStorageInfo({ storage: { [name]() { throw new Error('x'); } } })[name](), { status: 'unavailable', cause: 'error' });
      assert.deepEqual(await createStorageInfo({ storage: { [name]: () => Promise.reject(new Error('x')) } })[name](), { status: 'unavailable', cause: 'error' });
      const never = createStorageInfo({ storage: { [name]: () => new Promise(() => {}) } })[name]();
      clock.advance(STORAGE_DEADLINE_MS);
      assert.deepEqual(await never, { status: 'unavailable', cause: 'timeout' });
      assert.equal(clock.pending(), 0);
    }
  });

  test('persisted never calls persist, and neither is called by creating the info', async () => {
    const seen = [];
    const storage = {
      estimate: async () => { seen.push('estimate'); return { usage: 1, quota: 2 }; },
      persisted: async () => { seen.push('persisted'); return false; },
      persist: async () => { seen.push('persist'); return true; },
    };
    const info = createStorageInfo({ storage });
    assert.deepEqual(seen, []);
    await info.estimate();
    await info.persisted();
    assert.deepEqual(seen, ['estimate', 'persisted']);
  });
});

describe('the storage object', () => {
  test('undefined reads globalThis.navigator?.storage when createStorageInfo is called, not later', async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    try {
      const first = { estimate: async () => ({ usage: 1, quota: 10 }) };
      const second = { estimate: async () => ({ usage: 2, quota: 20 }) };
      Object.defineProperty(globalThis, 'navigator', { value: { storage: first }, configurable: true, writable: true });
      const a = createStorageInfo();
      const b = createStorageInfo({});
      Object.defineProperty(globalThis, 'navigator', { value: { storage: second }, configurable: true, writable: true });
      const c = createStorageInfo({ storage: undefined });
      assert.deepEqual(await a.estimate(), { status: 'ok', usage: 1, quota: 10 });
      assert.deepEqual(await b.estimate(), { status: 'ok', usage: 1, quota: 10 });
      assert.deepEqual(await c.estimate(), { status: 'ok', usage: 2, quota: 20 });
      Object.defineProperty(globalThis, 'navigator', { value: undefined, configurable: true, writable: true });
      assert.deepEqual(await createStorageInfo().estimate(), { status: 'unavailable', cause: 'missing' });
    } finally {
      if (original) Object.defineProperty(globalThis, 'navigator', original);
      else delete globalThis.navigator;
    }
  });

  test('Node 24 has a navigator without storage: missing', async () => {
    if (globalThis.navigator === undefined || globalThis.navigator.storage !== undefined) return; // another Node: nothing to say
    assert.deepEqual(await createStorageInfo().estimate(), { status: 'unavailable', cause: 'missing' });
  });

  test('a non-object storage is a TypeError that names the function and holds no value', () => {
    for (const storage of [5, 'secret-text', true, () => {}, Symbol('s')]) {
      assert.throws(() => createStorageInfo({ storage }), (e) => e instanceof TypeError && /^createStorageInfo:/.test(e.message) && !/secret-text/.test(e.message));
    }
    for (const options of [null, 5, 'x']) assert.throws(() => createStorageInfo(options), (e) => e instanceof TypeError && /^createStorageInfo:/.test(e.message));
  });

  test('the result is frozen with exactly estimate, persisted and persist', () => {
    const info = createStorageInfo({ storage: null });
    assert.equal(Object.isFrozen(info), true);
    assert.deepEqual(Object.keys(info).sort(), ['estimate', 'persist', 'persisted']);
  });
});
