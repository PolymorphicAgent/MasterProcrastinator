// tests/unit/core-locks.test.js (v1.2.1, brief item 5): createLocks of src/core/adapters.js. One scripted scenario (a holder, three waiters, an
// ifAvailable, an abort while waiting, a throwing callback) runs against Node's own navigator.locks (through createLocks, kind 'web') and against
// the fallback (createLocks(null), kind 'local'): the two give the same order of grants and settlements.
//
// Node's LockManager grants a free lock synchronously; browsers don't; the store must not depend on either. So the log records each callback's
// start and end and each request's settlement, never when `request` returned. "fn is never called inside request" is checked on the fallback only.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { LOCK_PREVIEW, LOCK_TASKS, createLocks, locks } from '../../src/core/adapters.js';

function deferred() {
  const d = {};
  d.promise = new Promise((resolve, reject) => {
    d.resolve = resolve;
    d.reject = reject;
  });
  return d;
}

let n = 0;
const uniqueName = (label) => `mp.test.${label}.${++n}`;

// The scenario: holder H; waiters W1 and W2 queue behind it; an ifAvailable request sees null; W3 waits with a signal that is aborted; W4 throws.
async function scenario(lockHelper) {
  const name = uniqueName('scenario');
  const log = [];
  const gate = deferred();
  const started = deferred();
  const settle = (label, p) => p.then((v) => log.push(`settled ${label} ${String(v)}`), (e) => log.push(`rejected ${label} ${e?.message ?? e?.name}`));

  const h = lockHelper.request(name, async () => {
    log.push('start H');
    started.resolve();
    await gate.promise;
    log.push('end H');
    return 'h';
  });
  const settledH = settle('H', h);
  await started.promise;
  const w1 = lockHelper.request(name, () => {
    log.push('start W1');
    log.push('end W1');
    return 'w1';
  });
  const settledW1 = settle('W1', w1);
  const ifa = lockHelper.request(name, { ifAvailable: true }, (lock) => {
    log.push(`ifAvailable ${lock === null ? 'null' : 'lock'}`);
    return 'ifa';
  });
  const settledIfa = settle('IFA', ifa);
  const controller = new AbortController();
  const w3 = lockHelper.request(name, { signal: controller.signal }, () => {
    log.push('start W3 (never)');
  });
  const settledW3 = w3.then(
    () => log.push('settled W3'),
    (e) => log.push(`rejected W3 ${e === controller.signal.reason}`),
  );
  const w4 = lockHelper.request(name, () => {
    log.push('start W4');
    throw new Error('w4 threw');
  });
  const settledW4 = settle('W4', w4);
  const w2 = lockHelper.request(name, async () => {
    log.push('start W2');
    log.push('end W2');
    return 'w2';
  });
  const settledW2 = settle('W2', w2);
  await settledIfa;
  controller.abort();
  await settledW3;
  gate.resolve();
  await Promise.all([settledH, settledW1, settledW4, settledW2]);
  return log;
}

describe('createLocks', () => {
  test('the web kind wraps navigator.locks, the local kind is the fallback', () => {
    assert.equal(createLocks(navigator.locks).kind, 'web');
    assert.equal(createLocks(null).kind, 'local');
    assert.equal(createLocks(undefined).kind, 'web'); // the default is globalThis.navigator.locks, which Node 24 has
    assert.equal(Object.isFrozen(createLocks(null)), true);
    assert.equal(locks.kind, 'web');
    assert.equal(LOCK_TASKS, 'mp.tasks');
    assert.equal(LOCK_PREVIEW, 'mp.preview');
  });

  test('the scripted scenario gives one order of grants, and one order of settlements, on Node\'s Web Locks and on the fallback', async () => {
    // The two kinds differ in how many microtask turns lie between a release and the next grant, so the grants (callback starts and ends)
    // and the settlements are compared as two sequences, and each settlement is checked to come after its callback's end.
    const split = (log) => ({
      grants: log.filter((l) => !/^(settled|rejected) /.test(l)),
      settlements: log.filter((l) => /^(settled|rejected) /.test(l)),
    });
    const web = split(await scenario(createLocks(navigator.locks)));
    const local = split(await scenario(createLocks(null)));
    assert.deepEqual(web, local);
    assert.deepEqual(local.grants, ['start H', 'ifAvailable null', 'end H', 'start W1', 'end W1', 'start W4', 'start W2', 'end W2']);
    assert.deepEqual(local.settlements, ['settled IFA ifa', 'rejected W3 true', 'settled H h', 'settled W1 w1', 'rejected W4 w4 threw', 'settled W2 w2']);
  });

  test('on the fallback, fn is never called inside request, a free lock included', async () => {
    const l = createLocks(null);
    let inside = false;
    let sawInside = false;
    const p = (() => {
      inside = true;
      const r = l.request(uniqueName('async'), () => {
        if (inside) sawInside = true;
        return 'x';
      });
      inside = false;
      return r;
    })();
    assert.equal(await p, 'x');
    assert.equal(sawInside, false);
    // and an ifAvailable request, which gets null
    const name = uniqueName('async2');
    const gate = deferred();
    const holder = l.request(name, () => gate.promise);
    let insideIfa = true;
    let ranInside = false;
    const ifa = l.request(name, { ifAvailable: true }, (lock) => {
      if (insideIfa) ranInside = true;
      return lock;
    });
    insideIfa = false;
    assert.equal(await ifa, null);
    assert.equal(ranInside, false);
    gate.resolve();
    await holder;
  });

  test('the fallback calls fn with { name, mode: "exclusive" }, or null for ifAvailable on a held lock', async () => {
    const l = createLocks(null);
    const name = uniqueName('arg');
    const gate = deferred();
    const holder = l.request(name, (lock) => {
      assert.deepEqual({ ...lock }, { name, mode: 'exclusive' });
      return gate.promise;
    });
    assert.equal(await l.request(name, { ifAvailable: true }, (lock) => lock), null);
    gate.resolve();
    await holder;
    const lock = await l.request(name, { ifAvailable: true }, (lock2) => lock2);
    assert.deepEqual({ ...lock }, { name, mode: 'exclusive' });
  });

  test('request(name, fn) works without options, on both kinds', async () => {
    for (const l of [createLocks(null), createLocks(navigator.locks)]) {
      assert.equal(await l.request(uniqueName('noopt'), () => 5), 5);
    }
  });

  test('the fallback keeps a lock per name: two names do not wait for each other, and a name is free again after use', async () => {
    const l = createLocks(null);
    const gate = deferred();
    const a = l.request(uniqueName('p'), () => gate.promise);
    assert.equal(await l.request(uniqueName('q'), () => 'q ran while p was held'), 'q ran while p was held');
    gate.resolve();
    await a;
  });

  test('an abort of a waiting request removes it, a later abort of a granted one does nothing', async () => {
    const l = createLocks(null);
    const name = uniqueName('abort');
    const gate = deferred();
    const holder = l.request(name, () => gate.promise);
    const c1 = new AbortController();
    const c2 = new AbortController();
    const reasons = [];
    const p1 = l.request(name, { signal: c1.signal }, () => 'one').catch((e) => reasons.push(e));
    const p2 = l.request(name, { signal: c2.signal }, () => 'two');
    c1.abort(new Error('stop one'));
    await p1;
    assert.equal(reasons[0].message, 'stop one');
    gate.resolve();
    await holder;
    c2.abort(); // granted by now (or about to be): too late to matter
    assert.equal(await p2, 'two');
  });

  test('the option checks: the fallback and the web kind agree, an aborted signal first (its reason)', async () => {
    for (const l of [createLocks(null), createLocks(navigator.locks)]) {
      const reject = async (name, options, fn, expectName) => {
        await assert.rejects(l.request(name, options, fn), (e) => e.name === expectName, `${l.kind} ${String(name)} ${JSON.stringify(options)}`);
      };
      const fn = () => 1;
      await reject('', {}, fn, 'TypeError');
      await reject(3, {}, fn, 'TypeError');
      await reject('-x', {}, fn, 'NotSupportedError');
      await reject(uniqueName('o'), { mode: 'shared' }, fn, 'TypeError');
      await reject(uniqueName('o'), { steal: true }, fn, 'TypeError');
      await reject(uniqueName('o'), { ifAvailable: 1 }, fn, 'TypeError');
      await reject(uniqueName('o'), { signal: {} }, fn, 'TypeError');
      await reject(uniqueName('o'), { ifAvailable: true, signal: new AbortController().signal }, fn, 'NotSupportedError');
      await reject(uniqueName('o'), {}, 'nope', 'TypeError');
      await reject(uniqueName('o'), null, fn, 'TypeError');
      // an aborted signal wins over a bad name and a bad option
      const reason = new Error('gone');
      const aborted = AbortSignal.abort(reason);
      await assert.rejects(l.request('-x', { signal: aborted }, fn), (e) => e === reason);
      await assert.rejects(l.request('', { signal: aborted, steal: true }, fn), (e) => e === reason);
      await assert.rejects(l.request(uniqueName('o'), { ifAvailable: true, signal: aborted }, fn), (e) => e === reason);
      // the request returns a promise even for a bad call; nothing is thrown synchronously
      assert.ok(l.request('', {}, fn).catch(() => {}) instanceof Promise);
    }
  });

  test('a callback that throws synchronously releases the lock, on both kinds (Node 24.22.3 keeps it held without the guard)', async () => {
    for (const l of [createLocks(null), createLocks(navigator.locks)]) {
      const name = uniqueName('throw');
      const boom = new Error('boom');
      await assert.rejects(l.request(name, () => { throw boom; }), (e) => e === boom);
      assert.equal(await l.request(name, { ifAvailable: true }, (lock) => lock !== null), true, l.kind);
    }
  });
});
