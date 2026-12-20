// tests/unit/core-fresh.test.js (v1.2.3, brief item 22a): the fresh-read guard of `withTasksLock` in src/core/adapters.js, over Node's own
// `navigator.locks` and the fakes of the browser's storage (tests/helpers/fake-storage.js). `tests/e2e/core/stale-read.spec.js` is the
// same guard on the real storage of three engines; these are its contract cases, in the brief's order.
//
// Every "page" of a Node process shares one adapters.js, so one module memory (the page's own receipt). A case that needs another page's
// receipt holds the lock `mp.tasks.gen:<n>` itself with `navigator.locks.request`, and a stale page is a Storage over a fake tab whose
// first reads show an older state (or always do). The page's own receipt is module memory, so the numbers of the cases after the first
// are relative to it (`ownGen()`); the first publishing hold of the file, case 2, is the one that writes `0000000000000001`.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): skip the comparison of the
// counter with the receipt (case 5); write the counter before `fn` runs (case 2: not the last write); release `mp.tasks` before the
// receipt's grant (case 3); count the writes per adapter instead of per storage area (case 4); read a malformed counter as a large one
// (case 6); no own-receipt rule (case 7 stays pending); no deadline (case 5's never case stays pending); publish only when `fn` resolves
// (case 9).

import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import * as adapters from '../../src/core/adapters.js';
import { createFakeOrigin } from '../helpers/fake-storage.js';

const {
  FRESH_READ_MS, LOCK_GEN_KEY, LOCK_RECEIPT_PREFIX, LOCK_TASKS, StaleReadError, createLocalAdapter, createLocks, withTasksLock,
} = adapters;

const NOW = 1_800_000_000_000;

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW }));
afterEach(() => mock.timers.reset());

const flush = () => new Promise((r) => setImmediate(r));
const gen = (n) => String(n).padStart(16, '0');

function track(promise) {
  const t = { state: 'pending', value: undefined, error: undefined, promise };
  promise.then(
    (v) => { t.state = 'resolved'; t.value = v; },
    (e) => { t.state = 'rejected'; t.error = e; },
  );
  return t;
}

/** Let promises and native lock grants run, without moving the mocked clock. */
async function settleNow(rounds = 12) {
  for (let i = 0; i < rounds; i++) await flush();
}

/** Move the mocked clock by `ms` in steps of at most 16 ms (the guard's longest pause), letting the guard's re-reads run between steps. */
async function advance(ms) {
  let left = ms;
  while (left > 0) {
    const step = Math.min(16, left);
    left -= step;
    mock.timers.tick(step);
    await flush();
    await flush();
  }
}

/** Drive a promise to its end without moving the clock more than needed: settle, then 16 ms steps, up to `maxMs`. */
async function finish(promiseOrTracked, maxMs = 400) {
  const t = promiseOrTracked.promise === undefined ? track(promiseOrTracked) : promiseOrTracked;
  await settleNow();
  for (let spent = 0; t.state === 'pending' && spent < maxMs; spent += 16) await advance(16);
  if (t.state === 'pending') assert.fail('the call is still pending');
  if (t.state === 'rejected') throw t.error;
  return t.value;
}

/** The receipt locks the lock manager lists as held, as numbers, sorted. */
async function receipts() {
  const snapshot = await navigator.locks.query();
  return snapshot.held
    .map((l) => l.name)
    .filter((name) => name.startsWith(LOCK_RECEIPT_PREFIX))
    .map((name) => Number(name.slice(LOCK_RECEIPT_PREFIX.length)))
    .sort((a, b) => a - b);
}

/** The number of this page's own receipt (the largest held; no test receipt is held between cases). */
async function ownGen() {
  const held = await receipts();
  return held.length === 0 ? 0 : held[held.length - 1];
}

/** The test holds `mp.tasks.gen:<n>` as another page would. Resolves `{ release }` once the lock is granted. */
function holdReceipt(n) {
  return new Promise((resolve) => {
    let release;
    const kept = new Promise((r) => {
      release = r;
    });
    navigator.locks.request(LOCK_RECEIPT_PREFIX + gen(n), () => {
      resolve({ release });
      return kept;
    });
  });
}

function world() {
  const origin = createFakeOrigin();
  const tab = origin.tab('A');
  const local = createLocalAdapter({ storage: tab.storage, events: tab.events });
  return { origin, tab, local, read: (k) => origin.map.get(k) ?? null, log: () => origin.log.slice() };
}

/**
 * A page whose localStorage shows an older state: while it lags, every `getItem` answers from `stale` (an object, absent keys are null);
 * the lag ends after `reads` reads of the counter (`Infinity`: never). `reads()` counts the reads of the counter.
 */
function lagging(real, { stale, reads: lagReads }) {
  let counted = 0;
  const lags = () => counted <= lagReads;
  return {
    reads: () => counted,
    storage: {
      getItem(k) {
        if (k === LOCK_GEN_KEY) counted++;
        if (lags()) return Object.hasOwn(stale, k) ? stale[k] : null;
        return real.getItem(k);
      },
      setItem: (k, v) => real.setItem(k, v),
      removeItem: (k) => real.removeItem(k),
      key: (i) => real.key(i),
      get length() {
        return real.length;
      },
    },
  };
}

describe('the exports and their formats (case 11)', () => {
  // Changes on purpose in v1.3.8 (item 1): `createPreviewCopyAdapter` joins the adapters' exports.
  test('the constants and the export list, written out', () => {
    assert.equal(FRESH_READ_MS, 10000);
    assert.equal(LOCK_GEN_KEY, 'mp.lockGen');
    assert.equal(LOCK_RECEIPT_PREFIX, 'mp.tasks.gen:');
    assert.equal(LOCK_TASKS, 'mp.tasks');
    assert.equal(Object.keys(adapters).sort().join(), [
      'DB_LAYOUTS', 'FILES_DB', 'FILES_STORE', 'FRESH_READ_MS', 'KV_STORE', 'LOCK_GEN_KEY', 'LOCK_PREVIEW', 'LOCK_RECEIPT_PREFIX', 'LOCK_TASKS',
      'OPEN_TIMEOUT_MS', 'OP_DEADLINE_MS', 'PREVIEW_DB', 'ReadOnlyError', 'StaleReadError', 'assertHeld', 'createAdapters', 'createIdbAdapter',
      'createLocalAdapter', 'createLocks', 'createPreviewCopyAdapter', 'fnv1a32', 'isHeld', 'locks', 'sealOf', 'withTasksLock',
    ].join());
  });

  test('StaleReadError is an Error named StaleReadError with a fixed message that holds no value', () => {
    const e = new StaleReadError();
    assert.ok(e instanceof Error);
    assert.equal(e.name, 'StaleReadError');
    assert.equal(e.message, new StaleReadError().message);
    assert.doesNotMatch(e.message, /[0-9]/);
  });

  test('createLocalAdapter\'s shape is unchanged', () => {
    const { local } = world();
    assert.deepEqual(Object.keys(local).sort(), ['get', 'keys', 'kind', 'onChange', 'readOnly', 'remove', 'set']);
    assert.equal(Object.isFrozen(local), true);
  });

  test('the web helper has query() and the page-local fallback has none', async () => {
    assert.equal(typeof createLocks(navigator.locks).query, 'function');
    assert.equal(createLocks(null).query, undefined);
    assert.equal(createLocks({ request: navigator.locks.request.bind(navigator.locks) }).query, undefined, 'a native without query gives a helper without it');
    const snapshot = await createLocks(navigator.locks).query();
    assert.ok(Array.isArray(snapshot.held) && Array.isArray(snapshot.pending));
  });

  test('local that createLocalAdapter did not make is a TypeError naming withTasksLock, in real mode only (case 11)', async () => {
    const { local } = world();
    const plain = { get: local.get, set: local.set, remove: local.remove, keys: local.keys, onChange: local.onChange };
    for (const bad of [plain, { ...local }, Object.freeze({ ...local }), null, 'local', 5]) {
      let ran = 0;
      await assert.rejects(withTasksLock(() => { ran++; }, { local: bad }), (e) => e instanceof TypeError && /withTasksLock/.test(e.message));
      assert.equal(ran, 0);
    }
    // preview mode accepts it and ignores it
    assert.equal(await finish(withTasksLock(() => 'ok', { mode: 'preview', local: plain })), 'ok');
    // and a real local adapter is fine
    assert.equal(await finish(withTasksLock(() => 'ok', { local })), 'ok');
  });
});

describe('no guard without a reason (case 1)', () => {
  test('without local, in preview mode, over the fallback or over a native with no query: no query() call, no counter, nothing else changed', async () => {
    const queryCalls = mock.method(navigator.locks, 'query');
    try {
      const w = world();
      const fnWrites = async () => { w.local.set('k', 'v'); return 'done'; };
      const rest = [
        [fnWrites, {}],
        [fnWrites, { mode: 'preview', local: w.local }],
        [fnWrites, { locks: createLocks(null), local: w.local }],
        [fnWrites, { locks: createLocks({ request: navigator.locks.request.bind(navigator.locks) }), local: w.local }],
      ];
      for (const [fn, options] of rest) {
        w.origin.map.delete('k');
        w.origin.log.length = 0;
        assert.equal(await finish(withTasksLock(fn, options)), 'done');
        assert.deepEqual(w.log().map((e) => e.key), ['k'], 'only the hold\'s own write');
        assert.equal(w.read(LOCK_GEN_KEY), null);
      }
      assert.equal(queryCalls.mock.callCount(), 0);
      assert.deepEqual(await receipts(), [], 'no receipt was taken');
    } finally {
      queryCalls.mock.restore();
    }
  });
});

describe('the publish (cases 2 to 4)', () => {
  test('case 2: a writing hold writes the counter last and takes its receipt; the next one numbers on; a hold that wrote nothing changes nothing', async () => {
    const w = world();
    // The file's first publishing hold: nothing in this process has published before.
    assert.deepEqual(await receipts(), []);
    await finish(withTasksLock((held) => {
      assert.equal(adapters.isHeld(held), true);
      w.local.set('a', '1');
      w.local.set('b', '2');
    }, { local: w.local }));
    assert.equal(w.read(LOCK_GEN_KEY), '0000000000000001');
    assert.deepEqual(w.log().map((e) => e.key), ['a', 'b', LOCK_GEN_KEY], 'the counter is the last write of the hold');
    assert.deepEqual(await receipts(), [1]);
    assert.match(w.read(LOCK_GEN_KEY), /^[0-9]{16}$/);

    await finish(withTasksLock(() => { w.local.remove('a'); }, { local: w.local }));
    assert.equal(w.read(LOCK_GEN_KEY), '0000000000000002');
    assert.deepEqual(w.log().map((e) => e.key).slice(-2), ['a', LOCK_GEN_KEY]);
    assert.deepEqual(await receipts(), [2], 'receipt 2 is held and receipt 1 no longer is');

    const before = w.log().length;
    await finish(withTasksLock(() => { w.local.get('b'); return 1; }, { local: w.local }));
    assert.equal(w.log().length, before, 'a hold that wrote nothing writes no counter');
    assert.equal(w.read(LOCK_GEN_KEY), '0000000000000002');
    assert.deepEqual(await receipts(), [2], 'and leaves the receipts as they were');
  });

  test('case 3: the receipt is granted before mp.tasks is released: a request queued behind the hold sees it first', async () => {
    const w = world();
    const base = await ownGen();
    let open;
    const gate = new Promise((r) => {
      open = r;
    });
    const hold = track(withTasksLock(async () => {
      await gate;
      w.local.set('k', 'v');
    }, { local: w.local }));
    await settleNow();
    let seen = null;
    const behind = track(navigator.locks.request(LOCK_TASKS, async () => {
      const snapshot = await navigator.locks.query();
      seen = snapshot.held.map((l) => l.name).filter((n) => n.startsWith(LOCK_RECEIPT_PREFIX));
    }));
    await settleNow();
    assert.equal(behind.state, 'pending', 'the request is queued behind the hold');
    open();
    await settleNow();
    assert.equal(hold.state, 'resolved');
    assert.equal(behind.state, 'resolved');
    assert.ok(seen.includes(LOCK_RECEIPT_PREFIX + gen(base + 1)), 'the next holder\'s first query lists the new receipt');
    assert.equal(w.read(LOCK_GEN_KEY), gen(base + 1));
  });

  test('case 4: a write through a second adapter over the same storage counts; one over another tab\'s storage does not', async () => {
    const w = world();
    const second = createLocalAdapter({ storage: w.tab.storage, events: w.tab.events });
    const base = await ownGen();
    await finish(withTasksLock(() => { second.set('k', 'v'); }, { local: w.local }));
    assert.equal(w.read(LOCK_GEN_KEY), gen(base + 1), 'the write of another adapter over this area made the hold a writing one');

    const other = w.origin.tab('B');
    const foreign = createLocalAdapter({ storage: other.storage, events: other.events });
    const before = w.log().length;
    await finish(withTasksLock(() => { foreign.set('k2', 'v'); }, { local: w.local }));
    assert.deepEqual(w.log().slice(before).map((e) => e.key), ['k2'], 'no counter: this area was not written');
    assert.equal(w.read(LOCK_GEN_KEY), gen(base + 1));
    // a write that throws counts for nothing
    w.origin.failWrites((c) => c.key === 'k3');
    const failed = w.log().length;
    await finish(withTasksLock(() => { assert.throws(() => w.local.set('k3', 'v')); }, { local: w.local }));
    assert.equal(w.log().length, failed, 'a refused write is no write');
    w.origin.failWrites(null);
    // a removal counts
    await finish(withTasksLock(() => { w.local.remove('k'); }, { local: w.local }));
    assert.equal(w.read(LOCK_GEN_KEY), gen(base + 2));
  });
});

describe('the check (cases 5 and 6)', () => {
  test('case 5: a view that lags 3 reads runs fn after the fourth read, with the caught-up values, and the counter goes past the receipt', async () => {
    const w = world();
    const base = await ownGen();
    const T = base + 5;
    w.origin.write('k', 'new');
    w.origin.write(LOCK_GEN_KEY, gen(T));
    const view = lagging(w.tab.storage, { stale: { k: 'old', [LOCK_GEN_KEY]: gen(T - 2) }, reads: 3 });
    const local = createLocalAdapter({ storage: view.storage });
    const other = await holdReceipt(T);
    try {
      let seen = null;
      const run = track(withTasksLock(() => {
        seen = { k: local.get('k'), reads: view.reads() };
        local.set('k2', 'x');
        return 'ran';
      }, { local }));
      await settleNow();
      assert.equal(run.state, 'pending', 'the first read shows an older counter than the receipt');
      assert.equal(seen, null, 'fn does not run while the view lags');
      assert.equal(await finish(run), 'ran');
      assert.deepEqual(seen, { k: 'new', reads: 4 }, 'fn ran after the fourth read and saw the caught-up value');
      assert.equal(w.read(LOCK_GEN_KEY), gen(T + 1), 'the counter goes past the receipt it waited for');
      assert.deepEqual(await receipts(), [T, T + 1], 'the test\'s receipt and the page\'s new one');
    } finally {
      other.release();
    }
  });

  test('case 5: a view that never catches up is still waiting at FRESH_READ_MS - 1, rejects StaleReadError at FRESH_READ_MS, writes nothing and frees the lock', async () => {
    const w = world();
    const base = await ownGen();
    const T = base + 5;
    w.origin.write(LOCK_GEN_KEY, gen(T));
    const view = lagging(w.tab.storage, { stale: { [LOCK_GEN_KEY]: gen(T - 2) }, reads: Infinity });
    const local = createLocalAdapter({ storage: view.storage });
    const other = await holdReceipt(T);
    try {
      let ran = 0;
      const logBefore = w.log().length;
      const run = track(withTasksLock(() => { ran++; local.set('k', 'v'); }, { local }));
      while (view.reads() === 0) await settleNow(1); // the check has begun: the clock below counts from here
      await advance(FRESH_READ_MS - 1);
      assert.equal(run.state, 'pending', 'still waiting at FRESH_READ_MS - 1');
      assert.ok(view.reads() > 50, 'it kept re-reading');
      await advance(1);
      await settleNow();
      assert.equal(run.state, 'rejected');
      assert.ok(run.error instanceof StaleReadError);
      assert.equal(run.error.name, 'StaleReadError');
      assert.equal(ran, 0, 'fn never ran');
      assert.equal(w.log().length, logBefore, 'nothing was written');
      assert.equal(await finish(withTasksLock(() => 'next')), 'next', 'mp.tasks was released: another request is granted');
    } finally {
      other.release();
    }
  });

  test('case 6: a counter ahead of every receipt runs fn at once, and the next counter is that plus one', async () => {
    const w = world();
    const base = await ownGen();
    w.origin.write(LOCK_GEN_KEY, gen(base + 40));
    const view = lagging(w.tab.storage, { stale: {}, reads: 0 });
    const local = createLocalAdapter({ storage: view.storage });
    let ran = false;
    const run = track(withTasksLock(() => { ran = true; local.set('k', 'v'); }, { local }));
    await settleNow();
    assert.equal(run.state, 'resolved', 'no wait, no timer');
    assert.equal(ran, true);
    assert.equal(w.read(LOCK_GEN_KEY), gen(base + 41));
  });

  test('case 6: a malformed counter reads as 0, so the hold waits for the receipt (a short, a long, a non-number and a number past the safe integers, and the top of the safe range, MAX_SAFE_INTEGER - 3 and above: FX3-7)', async () => {
    for (const bad of ['x', '12', '00000000000000012', gen(1).slice(1), '9999999999999999', '000000000000000a', ' 000000000000001', '',
      '9007199254740991', '9007199254740989', '9007199254740988']) {
      const w = world();
      const T = (await ownGen()) + 9;
      w.origin.write(LOCK_GEN_KEY, bad);
      const other = await holdReceipt(T);
      try {
        let ran = 0;
        const run = track(withTasksLock(() => { ran++; w.local.set('k', 'v'); }, { local: w.local }));
        await settleNow();
        await advance(100);
        assert.equal(run.state, 'pending', `${JSON.stringify(bad)} counts as 0`);
        assert.equal(ran, 0);
        w.origin.write(LOCK_GEN_KEY, gen(T));
        assert.equal(await finish(run, 100), undefined);
        assert.equal(ran, 1, 'a valid counter that has reached the receipt lets it run');
      } finally {
        other.release();
      }
    }
  });

  test('a valid counter behind the receipt waits too; one equal to it does not', async () => {
    const w = world();
    const T = (await ownGen()) + 9;
    const other = await holdReceipt(T);
    try {
      w.origin.write(LOCK_GEN_KEY, gen(T - 1));
      let ran = 0;
      const run = track(withTasksLock(() => { ran++; }, { local: w.local }));
      await settleNow();
      await advance(50);
      assert.equal(ran, 0);
      w.origin.write(LOCK_GEN_KEY, gen(T));
      await finish(run, 100);
      assert.equal(ran, 1);
    } finally {
      other.release();
    }
  });
});

describe('a counter at the top of the safe range (case 6, fix loop 1: G3-1 and S3-2)', () => {
  test('MAX_SAFE_INTEGER - 4 is the largest number read; the next hold publishes a safe 16-digit counter and receipt, and a page whose view lags still waits for it', async () => {
    const w = world();
    w.origin.write(LOCK_GEN_KEY, '9007199254740991');
    const base = await ownGen();
    await finish(withTasksLock(() => { w.local.set('k', 'v'); }, { local: w.local }));
    const counter = w.read(LOCK_GEN_KEY);
    assert.match(counter, /^[0-9]{16}$/);
    assert.ok(Number.isSafeInteger(Number(counter)), 'the counter is a safe integer');
    assert.equal(counter, gen(base + 1), 'the hostile counter read as 0, so the next number follows the page\'s own receipt');
    assert.deepEqual(await receipts(), [base + 1]);

    // another page's newer receipt, and a view that still shows the hostile value: it reads as 0 and waits
    const T = base + 5;
    const other = await holdReceipt(T);
    try {
      const view = lagging(w.tab.storage, { stale: { [LOCK_GEN_KEY]: '9007199254740991' }, reads: Infinity });
      let ran = 0;
      const run = track(withTasksLock(() => { ran++; }, { local: createLocalAdapter({ storage: view.storage }) }));
      await settleNow();
      await advance(100);
      assert.equal(ran, 0, 'a counter of MAX_SAFE_INTEGER does not pass a receipt');
      assert.equal(run.state, 'pending');
      // it ends by the deadline (a view that never catches up)
      await advance(FRESH_READ_MS);
      await settleNow();
      assert.equal(run.state, 'rejected');
      assert.ok(run.error instanceof StaleReadError);
    } finally {
      other.release();
    }
  });
});

describe('the page\'s own receipt, collisions, errors and the abort (cases 7 to 10)', () => {
  test('case 7: a counter write that fails leaves the counter and takes the receipt; the next hold runs at once and writes past it', async () => {
    const w = world();
    const base = await ownGen();
    w.origin.failWrites((c) => c.key === LOCK_GEN_KEY);
    assert.equal(await finish(withTasksLock(() => { w.local.set('k', '1'); return 'value'; }, { local: w.local })), 'value');
    assert.equal(w.read(LOCK_GEN_KEY), null, 'the counter stays as it was (absent)');
    assert.deepEqual(await receipts(), [base + 1], 'the page holds the new receipt');

    // the next hold: the receipt of the page is the newest one, whatever the counter shows
    let ran = 0;
    const run = track(withTasksLock(() => { ran++; w.local.set('k', '2'); }, { local: w.local }));
    await settleNow();
    assert.equal(run.state, 'resolved', 'it runs at once, no wait');
    assert.equal(ran, 1);
    assert.equal(w.read(LOCK_GEN_KEY), null, 'its counter write failed as well');
    assert.deepEqual(await receipts(), [base + 2]);

    w.origin.failWrites(null);
    await finish(withTasksLock(() => { w.local.set('k', '3'); }, { local: w.local }));
    assert.equal(w.read(LOCK_GEN_KEY), gen(base + 3), 'once writes work again the counter passes the page\'s receipt');
    assert.deepEqual(await receipts(), [base + 3]);
  });

  test('case 7: another page does not get through on that page\'s receipt (the counter it can read is behind)', async () => {
    const w = world();
    const base = await ownGen();
    // the receipt of "this page" is base; a counter that shows less, read through another page's lagging view, makes the other page wait
    w.origin.write(LOCK_GEN_KEY, gen(base - 1 < 0 ? 0 : base - 1));
    const view = lagging(w.tab.storage, { stale: {}, reads: 0 });
    const other = await holdReceipt(base + 7);
    try {
      let ran = 0;
      const run = track(withTasksLock(() => { ran++; }, { local: createLocalAdapter({ storage: view.storage }) }));
      await settleNow();
      await advance(100);
      assert.equal(ran, 0, 'a receipt that is not its own and a counter behind it: it waits');
      w.origin.write(LOCK_GEN_KEY, gen(base + 7));
      await finish(run, 100);
      assert.equal(ran, 1);
    } finally {
      other.release();
    }
  });

  test('case 8: when another holder has the receipt the hold would take, it takes the next number for the receipt and the counter', async () => {
    const w = world();
    const g = (await ownGen()) + 20;
    w.origin.write(LOCK_GEN_KEY, gen(g));
    let taken = null;
    await finish(withTasksLock(async () => {
      taken = await holdReceipt(g + 1); // appears between the check and the publish (this hold's own request can't see it coming)
      w.local.set('k', 'v');
    }, { local: w.local }));
    try {
      assert.equal(w.read(LOCK_GEN_KEY), gen(g + 2));
      assert.deepEqual(await receipts(), [g + 1, g + 2]);
    } finally {
      taken.release();
    }
  });

  test('case 8: three receipts taken in a row leave the hold without a receipt, the old one is kept, and the counter is still written', async () => {
    const w = world();
    const g = (await ownGen()) + 20;
    const keep = await ownGen();
    w.origin.write(LOCK_GEN_KEY, gen(g));
    const taken = [];
    await finish(withTasksLock(async () => {
      for (const n of [g + 1, g + 2, g + 3]) taken.push(await holdReceipt(n));
      w.local.set('k', 'v');
    }, { local: w.local }));
    try {
      const held = await receipts();
      assert.ok(held.includes(keep) || keep === 0, 'the page\'s previous receipt was not released');
      assert.deepEqual(held.filter((n) => n > g + 3), [], 'no fourth number was tried');
      assert.ok(Number(w.read(LOCK_GEN_KEY)) >= g + 3);
    } finally {
      for (const t of taken) t.release();
    }
  });

  test('case 9: fn writes and then throws: the counter is published and the call rejects with fn\'s error', async () => {
    const w = world();
    const base = await ownGen();
    const boom = new Error('boom');
    await assert.rejects(finish(withTasksLock(() => { w.local.set('k', 'v'); throw boom; }, { local: w.local })), (e) => e === boom);
    assert.equal(w.read(LOCK_GEN_KEY), gen(base + 1));
    assert.deepEqual(await receipts(), [base + 1]);
    // an async rejection the same
    await assert.rejects(finish(withTasksLock(async () => { w.local.set('k', 'w'); throw boom; }, { local: w.local })), (e) => e === boom);
    assert.equal(w.read(LOCK_GEN_KEY), gen(base + 2));
  });

  test('case 10: a signal aborted during the wait rejects with its reason and fn never runs', async () => {
    const w = world();
    const T = (await ownGen()) + 9;
    w.origin.write(LOCK_GEN_KEY, gen(T - 1));
    const other = await holdReceipt(T);
    try {
      const controller = new AbortController();
      let ran = 0;
      const reason = new Error('stop waiting');
      const run = track(withTasksLock(() => { ran++; }, { local: w.local, signal: controller.signal }));
      await settleNow();
      await advance(40);
      assert.equal(run.state, 'pending');
      controller.abort(reason);
      await advance(32);
      assert.equal(run.state, 'rejected');
      assert.equal(run.error, reason);
      assert.equal(ran, 0);
      assert.equal(await finish(withTasksLock(() => 'next')), 'next', 'the lock was released');
    } finally {
      other.release();
    }
  });

  test('case 10: a helper whose query rejects rejects the call with that error; fn never runs, nothing is written', async () => {
    const w = world();
    const boom = new Error('query failed');
    const helper = Object.freeze({ ...createLocks(navigator.locks), query: () => Promise.reject(boom) });
    let ran = 0;
    await assert.rejects(finish(withTasksLock(() => { ran++; w.local.set('k', 'v'); }, { local: w.local, locks: helper })), (e) => e === boom);
    assert.equal(ran, 0);
    assert.equal(w.log().length, 0);
    assert.equal(await finish(withTasksLock(() => 'next')), 'next');
  });

  test('case 10: a query that never settles rejects StaleReadError at exactly FRESH_READ_MS (pending one ms before), fn never runs, and mp.tasks is released', async () => {
    const w = world();
    const helper = Object.freeze({ ...createLocks(navigator.locks), query: () => new Promise(() => {}) });
    let ran = 0;
    const run = track(withTasksLock(() => { ran++; w.local.set('k', 'v'); }, { local: w.local, locks: helper }));
    await settleNow();
    await advance(FRESH_READ_MS - 1);
    assert.equal(run.state, 'pending', 'pending at FRESH_READ_MS - 1');
    await advance(1);
    await settleNow();
    assert.equal(run.state, 'rejected');
    assert.ok(run.error instanceof StaleReadError);
    assert.equal(ran, 0);
    assert.equal(w.log().length, 0, 'nothing was written');
    assert.equal(await finish(withTasksLock(() => 'next')), 'next', 'another mp.tasks request is granted');
  });

  test('case 10: a signal aborted while a query never settles rejects with its reason; the listener and the timer are gone', async () => {
    const w = world();
    const helper = Object.freeze({ ...createLocks(navigator.locks), query: () => new Promise(() => {}) });
    const controller = new AbortController();
    const reason = new Error('stop waiting');
    let ran = 0;
    const run = track(withTasksLock(() => { ran++; }, { local: w.local, locks: helper, signal: controller.signal }));
    await settleNow();
    await advance(1000);
    assert.equal(run.state, 'pending');
    controller.abort(reason);
    await settleNow();
    assert.equal(run.state, 'rejected');
    assert.equal(run.error, reason);
    assert.equal(ran, 0);
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0, 'no abort listener is left');
    assert.equal(await finish(withTasksLock(() => 'next')), 'next');
  });

  test('case 10: the query\'s race leaves no abort listener on a signal that never aborts (the query settles, or the deadline passes first)', async () => {
    const w = world();
    const controller = new AbortController();
    assert.equal(await finish(withTasksLock(() => 'ok', { local: w.local, signal: controller.signal })), 'ok');
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0, 'the query settled first');
    const never = Object.freeze({ ...createLocks(navigator.locks), query: () => new Promise(() => {}) });
    const second = new AbortController();
    const run = track(withTasksLock(() => 'ok', { local: w.local, locks: never, signal: second.signal }));
    await settleNow();
    await advance(FRESH_READ_MS);
    await settleNow();
    assert.ok(run.error instanceof StaleReadError);
    assert.equal(getEventListeners(second.signal, 'abort').length, 0, 'the deadline came first');
  });

  test('case 10: a local whose get throws rejects the call with that error; fn never runs', async () => {
    const boom = new Error('get failed');
    const area = {
      getItem() { throw boom; }, setItem() {}, removeItem() {}, key: () => null, length: 0,
    };
    const local = createLocalAdapter({ storage: area });
    let ran = 0;
    await assert.rejects(finish(withTasksLock(() => { ran++; }, { local })), (e) => e === boom);
    assert.equal(ran, 0);
  });
});

describe('onGranted (fix loop 1: G3-3)', () => {
  test('it is called once, synchronously at the start of the lock callback, before the guard\'s query; a non-function is a TypeError', async () => {
    const w = world();
    const order = [];
    const helper = Object.freeze({ ...createLocks(navigator.locks), query: () => { order.push('query'); return navigator.locks.query(); } });
    assert.equal(await finish(withTasksLock(() => { order.push('fn'); return 'ok'; }, {
      local: w.local, locks: helper, onGranted: () => order.push('granted'),
    })), 'ok');
    assert.deepEqual(order, ['granted', 'query', 'fn']);
    for (const bad of [null, 'x', 5, {}]) {
      await assert.rejects(withTasksLock(() => {}, { onGranted: bad }), (e) => e instanceof TypeError && /withTasksLock/.test(e.message));
    }
  });

  test('it is called in every mode and without a guard, and not for a request that is aborted before the grant', async () => {
    const w = world();
    let granted = 0;
    await finish(withTasksLock(() => 1, { mode: 'preview', onGranted: () => { granted++; } }));
    await finish(withTasksLock(() => 1, { onGranted: () => { granted++; } }));
    await finish(withTasksLock(() => 1, { locks: createLocks(null), local: w.local, onGranted: () => { granted++; } }));
    assert.equal(granted, 3);
    // another request holds mp.tasks; the aborted one is never granted
    let open;
    const gate = new Promise((r) => { open = r; });
    const holder = track(withTasksLock(() => gate, {}));
    await settleNow();
    const controller = new AbortController();
    let late = 0;
    const waiting = track(withTasksLock(() => 1, { signal: controller.signal, onGranted: () => { late++; } }));
    await settleNow();
    controller.abort(new Error('gone'));
    await settleNow();
    assert.equal(waiting.state, 'rejected');
    open();
    await finish(holder);
    assert.equal(late, 0);
  });

  test('a guard that fails after the grant has already called it', async () => {
    const w = world();
    const T = (await ownGen()) + 9;
    w.origin.write(LOCK_GEN_KEY, gen(T - 1));
    const other = await holdReceipt(T);
    try {
      let granted = 0;
      const run = track(withTasksLock(() => 'ran', { local: w.local, onGranted: () => { granted++; } }));
      await settleNow();
      assert.equal(granted, 1, 'called at the grant, while the guard still waits');
      await advance(FRESH_READ_MS);
      await settleNow();
      assert.ok(run.error instanceof StaleReadError);
      assert.equal(granted, 1);
    } finally {
      other.release();
    }
  });
});

// Fix loop 2, FX3-14: no counter and no receipt is ever made at or above GEN_MAX (= MAX_SAFE_INTEGER - 4, the largest number a page reads;
// anything above it reads as 0). A hold whose next number would be, or whose stored counter is unreadable, restarts from the listed
// receipts: a hostile counter lasts at most one hold, and no page is left waiting on an idle tab's receipt (it is a number every page reads).
// Mutations these cases fail on (shown once in a scratch copy): the loop-1 publish; the pre-loop bound `>` for `>=`; no restart inside the
// retry loop; no unreadable-counter test; the own-receipt-free fallback of the restart.
const GEN_MAX = Number.MAX_SAFE_INTEGER - 4;

/** No receipt at or above GEN_MAX is listed, and the stored counter is not either. */
async function assertNothingHigh(w) {
  for (const n of await receipts()) assert.ok(n < GEN_MAX, `receipt ${n} is below GEN_MAX`);
  const c = w.read(LOCK_GEN_KEY);
  assert.ok(c === null || Number(c) < GEN_MAX, `counter ${c} is below GEN_MAX`);
}

describe('no counter and no receipt at or above GEN_MAX (fix loop 2, FX3-14)', () => {
  for (const seed of [gen(GEN_MAX), gen(GEN_MAX - 1), '9007199254740991']) {
    test(`a counter seeded ${seed}: the next hold publishes the small number, and a page with a lagging view waits for it`, async () => {
      const w = world();
      const base = await ownGen();
      w.origin.write(LOCK_GEN_KEY, seed);
      await finish(withTasksLock(() => { w.local.set('k', 'v'); }, { local: w.local }));
      assert.equal(w.read(LOCK_GEN_KEY), gen(base + 1), 'the counter is back to a number every page reads');
      assert.deepEqual(await receipts(), [base + 1], 'the page\'s receipt is that number');
      await assertNothingHigh(w);

      // the recheck's case: a second page whose view still shows no counter takes the lock next and must wait for the receipt
      // (a second instance of the module: its own receipt memory, as another page has)
      const pageB = await import(`../../src/core/adapters.js?page-b-${seed}`);
      const view = lagging(w.tab.storage, { stale: {}, reads: 10 });
      let ran = 0;
      const run = track(pageB.withTasksLock(() => { ran++; }, { local: pageB.createLocalAdapter({ storage: view.storage }) }));
      await settleNow();
      await advance(50);
      assert.equal(ran, 0, 'no proof of the first page\'s write: it waits');
      assert.equal(run.state, 'pending');
      await finish(run, 400);
      assert.equal(ran, 1, 'and runs once its view has the counter');
    });
  }

  test('a counter two below GEN_MAX climbs once; the page\'s own receipt is then too high to build on, and the next hold restarts from the others', async () => {
    const w = world();
    w.origin.write(LOCK_GEN_KEY, gen(GEN_MAX - 2));
    await finish(withTasksLock(() => { w.local.set('k', '1'); }, { local: w.local }));
    assert.equal(w.read(LOCK_GEN_KEY), gen(GEN_MAX - 1), 'GEN_MAX - 1 is the largest number a hold makes');
    assert.deepEqual(await receipts(), [GEN_MAX - 1]);
    await finish(withTasksLock(() => { w.local.set('k', '2'); }, { local: w.local }));
    assert.equal(w.read(LOCK_GEN_KEY), gen(1), 'the next number would be GEN_MAX: a restart that ignores the own receipt, there is no other');
    assert.deepEqual(await receipts(), [1], 'the old receipt is released');
    await finish(withTasksLock(() => { w.local.set('k', '3'); }, { local: w.local }));
    assert.equal(w.read(LOCK_GEN_KEY), gen(2), 'and the page publishes from there');
  });

  test('an unreadable counter takes its number from the receipts listed at the publish (one taken during the hold), not from the check', async () => {
    const w = world();
    const base = await ownGen();
    w.origin.write(LOCK_GEN_KEY, '9007199254740991');
    let other = null;
    await finish(withTasksLock(async () => {
      other = await holdReceipt(base + 50);
      w.local.set('k', 'v');
    }, { local: w.local }));
    try {
      assert.equal(w.read(LOCK_GEN_KEY), gen(base + 51), 'past the largest listed receipt');
      assert.deepEqual(await receipts(), [base + 50, base + 51]);
    } finally {
      other.release();
    }
  });

  // The retry path: the numbers the hold tries (GEN_MAX - 2, GEN_MAX - 1) are taken during the hold, so the third try would be GEN_MAX.
  async function holdNearTop(w, locks) {
    w.origin.write(LOCK_GEN_KEY, gen(GEN_MAX - 3));
    const held = [];
    await finish(withTasksLock(async () => {
      held.push(await holdReceipt(GEN_MAX - 2), await holdReceipt(GEN_MAX - 1));
      w.local.set('k', 'v');
    }, { local: w.local, ...(locks === undefined ? {} : { locks }) }));
    return held;
  }

  test('a retry that would pass GEN_MAX restarts: with the listing failing, from this page\'s own receipt', async () => {
    const w = world();
    const base = await ownGen();
    let queries = 0;
    const real = navigator.locks;
    const locks = createLocks({
      request: (...a) => real.request(...a),
      query: () => (++queries === 1 ? real.query() : Promise.reject(new Error('no listing'))),
    });
    const held = await holdNearTop(w, locks);
    try {
      assert.equal(w.read(LOCK_GEN_KEY), gen(base + 1));
      assert.equal(queries, 2, 'the check listed once and the restart once');
      assert.ok((await receipts()).includes(base + 1));
      await assertNothingHigh(w);
    } finally {
      for (const h of held) h.release();
    }
  });

  test('three taken numbers that end at GEN_MAX (no receipt, no listing): the counter is written from the restart, never at GEN_MAX', async () => {
    const w = world();
    const base = await ownGen();
    let queries = 0;
    const real = navigator.locks;
    const locks = createLocks({
      request: (...a) => real.request(...a),
      query: () => (++queries === 1 ? real.query() : Promise.reject(new Error('no listing'))),
    });
    w.origin.write(LOCK_GEN_KEY, gen(GEN_MAX - 4));
    const held = [];
    await finish(withTasksLock(async () => {
      for (const n of [GEN_MAX - 3, GEN_MAX - 2, GEN_MAX - 1]) held.push(await holdReceipt(n));
      w.local.set('k', 'v');
    }, { local: w.local, locks }));
    try {
      assert.equal(w.read(LOCK_GEN_KEY), gen(base + 1), 'the three tries are taken and the fourth number is GEN_MAX: restarted');
      await assertNothingHigh(w);
    } finally {
      for (const h of held) h.release();
    }
  });

  test('a retry that would pass GEN_MAX with the listing working: the receipts held at GEN_MAX - 2 and GEN_MAX - 1 leave no number, so nothing is published', async () => {
    const w = world();
    const base = await ownGen();
    const held = await holdNearTop(w);
    try {
      assert.equal(w.read(LOCK_GEN_KEY), gen(GEN_MAX - 3), 'the counter is as it was');
      const listed = await receipts();
      assert.deepEqual(listed, base === 0 ? [GEN_MAX - 2, GEN_MAX - 1] : [base, GEN_MAX - 2, GEN_MAX - 1], 'the page keeps its old receipt, and takes none');
      await assertNothingHigh(w);
    } finally {
      for (const h of held) h.release();
    }
  });
});
