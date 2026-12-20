// tests/unit/core-preview.test.js (v1.3.1, brief item 11): src/core/preview.js, the pure pieces of the preview mode: modeOf, isCopiedKey,
// copyEntriesOf (over a fake origin and the real read-only local adapter), copyFromKv, the memory storage (through the real
// createLocalAdapter, the store's own path) and the copy writer under node:test's mock.timers.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): the writer reading the value at
// note time (the "value at flush time" case); no re-dirty on a failed write (the retry writes nothing); the quota refusing a shrinking
// write; no `stopped` check after the wait (the queued-flush case sees two writes); modeOf returning 'real' for a missing value, or
// comparing trimmed or case-folded.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { createFakeOrigin } from '../helpers/fake-storage.js';
import { createLocalAdapter } from '../../src/core/adapters.js';
import {
  COPIED_AT_KEY, COPY_QUOTA, DELETE_AFTER_KEY, PREVIEW_META_PREFIX, WRITE_DELAY_MS, WRITE_MAX_DELAY_MS, WRITE_RETRY_MS,
  copyEntriesOf, copyFromKv, createCopyWriter, createMemoryStorage, deleteAfterOf, isCopiedKey, modeOf,
} from '../../src/core/preview.js';

beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }));
afterEach(() => mock.timers.reset());

const flushMicrotasks = () => new Promise((r) => setImmediate(r));

// ---------------------------------------------------------------------------------------------------------------------------------
describe('constants', () => {
  test('the values of the brief', () => {
    assert.equal(PREVIEW_META_PREFIX, 'preview.');
    assert.equal(COPIED_AT_KEY, 'preview.copiedAt');
    assert.equal(COPY_QUOTA, 5242880);
    assert.equal(WRITE_DELAY_MS, 500);
    assert.equal(WRITE_MAX_DELAY_MS, 2000);
    assert.equal(WRITE_RETRY_MS, 5000);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('modeOf', () => {
  test("'real' only for the exact string 'real'", () => {
    assert.equal(modeOf('real'), 'real');
  });

  test('everything else is preview: the marker, empty, missing, other case, spaces, other values and other types', () => {
    for (const content of ['preview', '', undefined, null, 'REAL', 'Real', ' real', 'real ', 'real\n', 're al', 'realx', 'rea1', 'Preview', 0, 1, true, false, {}, [], ['real'], { toString: () => 'real' }, () => 'real']) {
      assert.equal(modeOf(content), 'preview', String(typeof content === 'object' ? JSON.stringify(content) : content));
    }
    assert.equal(modeOf(), 'preview');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('isCopiedKey', () => {
  test('hw.*, noFirstVisit and lastLoadedVersion are copied keys', () => {
    for (const key of ['hw.tasks', 'hw.', 'hw.mp_custom_themes_v1', 'hw.tasksSeal', 'noFirstVisit', 'lastLoadedVersion']) assert.equal(isCopiedKey(key), true, key);
  });

  test('mp.*, near misses, other cases, meta keys and non-strings are not', () => {
    for (const key of ['mp.classic', 'mp.settings', 'mp.pendingDeletes', 'hwtasks', 'HW.tasks', 'lastLoadedVersion2', 'noFirstVisit ', 'preview.copiedAt', '', 'hw', 'xhw.tasks']) {
      assert.equal(isCopiedKey(key), false, key);
    }
    for (const key of [undefined, null, 5, {}, ['hw.tasks']]) assert.equal(isCopiedKey(key), false);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('copyEntriesOf', () => {
  const readOnlyLocal = (origin) => createLocalAdapter({ storage: origin.tab('page').storage, readOnly: true });

  test('copies every copied key byte for byte, sorted, frozen, and leaves mp.* and the rest out', () => {
    const odd = '{"a":"' + String.fromCharCode(0x2028) + ' \u00e9 \ud83d\ude00 \\u0000 "}  \n';
    const origin = createFakeOrigin({
      initial: {
        'hw.tasks': odd, 'hw.tasksSeal': '40:0123abcd', noFirstVisit: 'true', lastLoadedVersion: '1.1', 'hw.sort': 'manual',
        'mp.classic': '1', 'mp.settings': '{}', 'mp.tiles': '{}', 'mp.lockGen': '0000000000000001', other: 'x', 'preview.copiedAt': '5', HW: 'upper',
      },
    });
    const got = copyEntriesOf(readOnlyLocal(origin));
    assert.deepEqual(got.map(([k]) => k), ['hw.sort', 'hw.tasks', 'hw.tasksSeal', 'lastLoadedVersion', 'noFirstVisit']);
    assert.equal(got.find(([k]) => k === 'hw.tasks')[1], odd, 'byte for byte');
    assert.equal(Object.isFrozen(got), true);
    assert.equal(got.every((p) => Object.isFrozen(p) && p.length === 2), true);
  });

  test('an unreadable hw.tasks is copied byte for byte too (the preview store then opens read-only, as the real one would)', () => {
    const origin = createFakeOrigin({ initial: { 'hw.tasks': '{"not":"an array"', 'hw.tasksSeal': '3:00000000' } });
    assert.deepEqual(copyEntriesOf(readOnlyLocal(origin)), [['hw.tasks', '{"not":"an array"'], ['hw.tasksSeal', '3:00000000']]);
  });

  test('an empty value is a value; a profile with no copied key gives an empty array', () => {
    assert.deepEqual(copyEntriesOf(readOnlyLocal(createFakeOrigin({ initial: { 'hw.tasks': '' } }))), [['hw.tasks', '']]);
    assert.deepEqual(copyEntriesOf(readOnlyLocal(createFakeOrigin({ initial: { 'mp.settings': '{}' } }))), []);
    assert.deepEqual(copyEntriesOf(readOnlyLocal(createFakeOrigin())), []);
  });

  test('a key whose value is null (removed meanwhile) is left out, and every value is read in one synchronous step', () => {
    const calls = [];
    const local = {
      keys: () => ['hw.a', 'hw.gone', 'hw.b'],
      get: (k) => {
        calls.push(k);
        return k === 'hw.gone' ? null : `v-${k}`;
      },
    };
    assert.deepEqual(copyEntriesOf(local), [['hw.a', 'v-hw.a'], ['hw.b', 'v-hw.b']]);
    assert.deepEqual(calls, ['hw.a', 'hw.gone', 'hw.b']);
  });

  test("an error of the adapter propagates, and a non-adapter is a TypeError naming the function", () => {
    const boom = new DOMException('denied', 'SecurityError');
    assert.throws(() => copyEntriesOf({ keys: () => { throw boom; }, get: () => null }), (e) => e === boom);
    assert.throws(() => copyEntriesOf({ keys: () => ['hw.a'], get: () => { throw boom; } }), (e) => e === boom);
    for (const bad of [null, undefined, {}, 'x', { keys: () => [] }]) assert.throws(() => copyEntriesOf(bad), (e) => e instanceof TypeError && /copyEntriesOf/.test(e.message));
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('copyFromKv', () => {
  const rec = (key, value) => ({ key, value });

  test('a valid date and the non-meta records as sorted [key, value] pairs; meta keys are left out', () => {
    const got = copyFromKv([rec('hw.b', '2'), rec(COPIED_AT_KEY, '1700000000000'), rec('hw.a', '1'), rec('preview.other', 'x'), rec('mp.settings', '{}')]);
    assert.deepEqual(got, { copiedAt: 1700000000000, entries: [['hw.a', '1'], ['hw.b', '2'], ['mp.settings', '{}']] });
    assert.equal(Object.isFrozen(got), true);
    assert.equal(Object.isFrozen(got.entries), true);
    assert.equal(got.entries.every((p) => Object.isFrozen(p)), true);
  });

  test('a non-copied key the preview wrote (mp.settings, mp.pendingDeletes) is kept: the copy is whatever the preview wrote', () => {
    const got = copyFromKv([rec('mp.pendingDeletes', '[]'), rec('hw.schema', '2'), rec(COPIED_AT_KEY, '5')]);
    assert.deepEqual(got.entries, [['hw.schema', '2'], ['mp.pendingDeletes', '[]']]);
  });

  // v1.3.8 (item 2): the deletion date is a meta key, so the copy never carries it.
  test('preview.deleteAfter is a meta key: copyFromKv leaves it out, and deleteAfterOf reads only a decimal safe integer', () => {
    assert.equal(DELETE_AFTER_KEY, 'preview.deleteAfter');
    assert.equal(DELETE_AFTER_KEY.startsWith(PREVIEW_META_PREFIX), true);
    assert.deepEqual(copyFromKv([rec(COPIED_AT_KEY, '5'), rec(DELETE_AFTER_KEY, '1800000000000'), rec('hw.a', '1')]).entries, [['hw.a', '1']]);
    assert.equal(deleteAfterOf('1800000000000'), 1800000000000);
    assert.equal(deleteAfterOf('0'), 0);
    for (const bad of ['-1', '1e3', '007', '', ' 5', '1.5', '12345678901234567', '9007199254740992', 'abc', 5, null, undefined]) assert.equal(deleteAfterOf(bad), null, String(bad));
  });

  test('no date, or a date that is not a decimal safe integer, means no copy exists (copiedAt null)', () => {
    assert.equal(copyFromKv([]).copiedAt, null);
    assert.equal(copyFromKv([rec('hw.a', '1')]).copiedAt, null);
    for (const bad of ['-1', '1e3', '007', '', ' 5', '5 ', '1.5', '0x10', '+5', '12345678901234567', '9007199254740992', '99999999999999999999', 'abc']) {
      assert.equal(copyFromKv([rec(COPIED_AT_KEY, bad)]).copiedAt, null, bad);
    }
    assert.equal(copyFromKv([rec(COPIED_AT_KEY, '0')]).copiedAt, 0);
    assert.equal(copyFromKv([rec(COPIED_AT_KEY, '9007199254740991')]).copiedAt, 9007199254740991);
    assert.equal(copyFromKv([rec(COPIED_AT_KEY, '1234567890123456')]).copiedAt, 1234567890123456);
  });

  test('the date record never appears in entries, even when invalid', () => {
    assert.deepEqual(copyFromKv([rec(COPIED_AT_KEY, 'nope'), rec('hw.a', '1')]).entries, [['hw.a', '1']]);
  });

  test('a non-array or a malformed record is a TypeError naming copyFromKv, and never holds a value', () => {
    assert.throws(() => copyFromKv('x'), (e) => e instanceof TypeError && /copyFromKv/.test(e.message));
    assert.throws(() => copyFromKv([null]), TypeError);
    assert.throws(() => copyFromKv([{ key: 'hw.a', value: 5 }]), TypeError);
    assert.throws(() => copyFromKv([{ key: 5, value: 'SECRET' }]), (e) => e instanceof TypeError && !/SECRET/.test(e.message));
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('createMemoryStorage', () => {
  const adapterOf = (mem) => createLocalAdapter({ storage: mem, events: new EventTarget() });

  test("through createLocalAdapter (the store's own path): get, set, remove and keys", () => {
    const mem = createMemoryStorage([['hw.b', '2'], ['hw.a', '1']]);
    const local = adapterOf(mem);
    assert.equal(local.get('hw.a'), '1');
    assert.equal(local.get('hw.zz'), null);
    assert.deepEqual(local.keys(), ['hw.a', 'hw.b'], 'the adapter sorts; the storage itself follows insertion order');
    assert.deepEqual([mem.key(0), mem.key(1), mem.key(2)], ['hw.b', 'hw.a', null]);
    local.set('hw.c', '3');
    local.set('hw.a', 'one');
    assert.equal(mem.length, 3);
    assert.deepEqual([mem.key(0), mem.key(1), mem.key(2)], ['hw.b', 'hw.a', 'hw.c'], 'replacing a value keeps its place');
    local.remove('hw.b');
    assert.equal(local.get('hw.b'), null);
    assert.deepEqual(local.keys(), ['hw.a', 'hw.c']);
    assert.equal(mem.length, 2);
    assert.deepEqual([mem.key(0), mem.key(1)], ['hw.a', 'hw.c']);
    local.remove('hw.never'); // an absent key is fine
  });

  test('keys and values go through String(), as localStorage does', () => {
    const mem = createMemoryStorage([]);
    mem.setItem(5, 6);
    mem.setItem('n', null);
    mem.setItem('u', undefined);
    assert.equal(mem.getItem(5), '6');
    assert.equal(mem.getItem('5'), '6');
    assert.equal(mem.getItem('n'), 'null');
    assert.equal(mem.getItem('u'), 'undefined');
    mem.removeItem(5);
    assert.equal(mem.getItem('5'), null);
  });

  test('the seed is not copied by reference: changes to the entries array afterwards change nothing', () => {
    const seed = [['hw.a', '1']];
    const mem = createMemoryStorage(seed);
    seed.push(['hw.b', '2']);
    seed[0][1] = 'changed';
    assert.equal(mem.getItem('hw.a'), '1');
    assert.equal(mem.getItem('hw.b'), null);
  });

  test('a meta key is refused by setItem and removeItem (and in the seed) with a TypeError, and nothing changes', () => {
    const mem = createMemoryStorage([['hw.a', '1']]);
    for (const key of ['preview.copiedAt', 'preview.', 'preview.anything']) {
      assert.throws(() => mem.setItem(key, 'x'), (e) => e instanceof TypeError && /memoryStorage\.setItem/.test(e.message), key);
      assert.throws(() => mem.removeItem(key), (e) => e instanceof TypeError && /memoryStorage\.removeItem/.test(e.message), key);
    }
    assert.equal(mem.length, 1);
    assert.equal(mem.getItem('preview.copiedAt'), null);
    assert.throws(() => createMemoryStorage([['preview.copiedAt', '5']]), (e) => e instanceof TypeError && /createMemoryStorage/.test(e.message));
    assert.throws(() => adapterOf(mem).set('preview.x', 'v'), TypeError);
    assert.equal(mem.getItem('preview.x'), null);
  });

  test('a malformed seed or option is a TypeError naming createMemoryStorage, without a value', () => {
    for (const bad of ['x', [['hw.a']], [['hw.a', 5]], [[5, 'v']], [null]]) assert.throws(() => createMemoryStorage(bad), (e) => e instanceof TypeError && /createMemoryStorage/.test(e.message));
    assert.throws(() => createMemoryStorage([], { quota: -1 }), TypeError);
    assert.throws(() => createMemoryStorage([], { quota: 'x' }), TypeError);
    assert.throws(() => createMemoryStorage([], { onWrite: 5 }), TypeError);
  });

  describe('the quota (units of keys plus values)', () => {
    test('a write that grows the total above the quota throws QuotaExceededError and changes nothing', () => {
      const mem = createMemoryStorage([['hw.a', '1234']], { quota: 20 }); // 4 + 4 = 8 units
      mem.setItem('hw.b', '12345'); // +9 = 17: fits
      assert.throws(() => mem.setItem('hw.c', '12345'), (e) => e instanceof DOMException && e.name === 'QuotaExceededError');
      assert.equal(mem.getItem('hw.c'), null);
      assert.equal(mem.length, 2);
      assert.throws(() => mem.setItem('hw.a', '1234567890'), (e) => e.name === 'QuotaExceededError', 'growing an existing value counts only the growth');
      assert.equal(mem.getItem('hw.a'), '1234');
      assert.throws(() => mem.setItem('hw.a', '12345678'), (e) => e.name === 'QuotaExceededError'); // 17 - 4 + 8 = 21 > 20
      mem.setItem('hw.a', '1234567'); // 20: the exact limit
      assert.equal(mem.getItem('hw.a'), '1234567');
    });

    test('a growth that stays within the quota lands, up to the exact total', () => {
      const mem = createMemoryStorage([], { quota: 10 });
      mem.setItem('abcde', '12345'); // exactly 10
      assert.equal(mem.getItem('abcde'), '12345');
      assert.throws(() => mem.setItem('f', ''), (e) => e.name === 'QuotaExceededError');
      assert.equal(mem.length, 1);
    });

    test('the seed is always accepted, even above the quota; a write that shrinks the total or keeps it lands', () => {
      const mem = createMemoryStorage([['hw.big', 'x'.repeat(100)], ['hw.small', 'y']], { quota: 20 });
      assert.equal(mem.getItem('hw.big').length, 100);
      assert.throws(() => mem.setItem('hw.new', 'z'), (e) => e.name === 'QuotaExceededError', 'a growth is refused');
      mem.setItem('hw.big', 'x'.repeat(50)); // shrinks: lands although the total is still above the quota
      assert.equal(mem.getItem('hw.big').length, 50);
      mem.setItem('hw.big', 'w'.repeat(50)); // the same size: lands
      assert.equal(mem.getItem('hw.big'), 'w'.repeat(50));
      mem.removeItem('hw.small');
      assert.equal(mem.getItem('hw.small'), null);
      assert.throws(() => mem.setItem('hw.big', 'x'.repeat(51)), (e) => e.name === 'QuotaExceededError');
    });

    test('removeItem frees its key and value, so a growth that fits only because of the freed room lands; a missing key frees nothing', () => {
      const mem = createMemoryStorage([['big', 'x'.repeat(30)], ['small', 'y']], { quota: 40 }); // 33 + 6 = 39 units
      assert.throws(() => mem.setItem('next', 'z'.repeat(20)), (e) => e.name === 'QuotaExceededError', 'no room yet');
      mem.removeItem('missing'); // frees nothing, and leaves the total as it was
      assert.throws(() => mem.setItem('k', 'zz'), (e) => e.name === 'QuotaExceededError', 'a missing key freed no room (39 + 3 > 40)');
      mem.removeItem('big'); // frees 3 + 30: the total is 6
      mem.setItem('next', 'z'.repeat(20)); // 6 + 24 = 30: fits only because the key and the value were both freed
      assert.equal(mem.getItem('next'), 'z'.repeat(20));
      mem.setItem('more', 'w'.repeat(6)); // 30 + 10 = 40: the exact limit, so the total after the removal was exact
      assert.equal(mem.getItem('more'), 'w'.repeat(6));
      assert.throws(() => mem.setItem('x', ''), (e) => e.name === 'QuotaExceededError');
    });

    test('the default quota is COPY_QUOTA; the store sees the refusal as local.set throwing the browser error', () => {
      const mem = createMemoryStorage([]);
      const local = adapterOf(mem);
      local.set('hw.a', 'x'.repeat(COPY_QUOTA - 4));
      assert.throws(() => local.set('hw.b', 'xx'), (e) => e.name === 'QuotaExceededError');
      local.set('hw.a', 'x'); // shrinks
      local.set('hw.b', 'xx');
    });
  });

  describe('onWrite', () => {
    test('is called with the key after every setItem and removeItem that did not throw, even when nothing changed', () => {
      const seen = [];
      const mem = createMemoryStorage([['hw.a', '1']], { onWrite: (k) => seen.push(k) });
      mem.setItem('hw.a', '1'); // unchanged
      mem.setItem('hw.b', '2');
      mem.removeItem('hw.b');
      mem.removeItem('hw.absent');
      assert.deepEqual(seen, ['hw.a', 'hw.b', 'hw.b', 'hw.absent']);
    });

    test('is not called for a refused write (a quota error, a meta key)', () => {
      const seen = [];
      const mem = createMemoryStorage([], { quota: 4, onWrite: (k) => seen.push(k) });
      assert.throws(() => mem.setItem('hw.long', 'value'));
      assert.throws(() => mem.setItem('preview.x', 'v'));
      assert.throws(() => mem.removeItem('preview.x'));
      assert.deepEqual(seen, []);
    });

    test('an error it throws is thrown again from a timer, never out of setItem or removeItem', () => {
      const mem = createMemoryStorage([['hw.a', '1']], { onWrite: () => { throw new Error('boom'); } });
      mem.setItem('hw.a', '2');
      assert.equal(mem.getItem('hw.a'), '2', 'the write landed');
      assert.throws(() => mock.timers.tick(0), /boom/);
      mem.removeItem('hw.a');
      assert.equal(mem.getItem('hw.a'), null);
      assert.throws(() => mock.timers.tick(0), /boom/);
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('createCopyWriter', () => {
  /** A writer over a Map, with a `write` that records its calls and settles on demand (auto: resolves at once). */
  function setup({ auto = true, ...options } = {}) {
    const values = new Map();
    const calls = [];
    const deferred = [];
    const states = [];
    const write = (ops) => {
      calls.push(ops);
      if (auto) return Promise.resolve();
      return new Promise((resolve, reject) => deferred.push({ resolve, reject }));
    };
    const writer = createCopyWriter({
      read: (k) => (values.has(k) ? values.get(k) : null),
      write,
      onState: (s) => states.push(s),
      ...options,
    });
    return { writer, values, calls, deferred, states };
  }

  test('a burst of notes is one write, delayMs after the latest note, with the keys sorted as noted', async () => {
    const { writer, values, calls } = setup();
    values.set('hw.a', '1');
    values.set('hw.b', '2');
    values.set('hw.c', '3');
    writer.note('hw.a');
    mock.timers.tick(200);
    writer.note('hw.b');
    mock.timers.tick(200);
    writer.note('hw.c');
    writer.note('hw.a'); // again: still one entry
    mock.timers.tick(WRITE_DELAY_MS - 1);
    assert.equal(calls.length, 0);
    mock.timers.tick(1);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], { puts: [['hw.a', '1'], ['hw.b', '2'], ['hw.c', '3']], deletes: [] });
    await flushMicrotasks();
    assert.deepEqual(writer.state(), { dirty: 0, writing: false, failed: null });
    mock.timers.tick(10 * WRITE_MAX_DELAY_MS);
    assert.equal(calls.length, 1, 'nothing is left armed');
  });

  test('a steady stream is flushed by maxDelayMs after the first note of the batch', async () => {
    const { writer, values, calls } = setup();
    values.set('hw.a', '1');
    for (let t = 0; t < 1600; t += 400) {
      writer.note('hw.a');
      mock.timers.tick(400); // notes at 0, 400, 800, 1200: the delay timer never fires (500 after the latest)
    }
    assert.equal(calls.length, 0, 'at 1600 nothing has been written');
    writer.note('hw.a'); // at 1600
    mock.timers.tick(WRITE_MAX_DELAY_MS - 1600 - 1);
    assert.equal(calls.length, 0);
    mock.timers.tick(1);
    assert.equal(calls.length, 1, 'written at 2000 from the first note');
    await flushMicrotasks();
    // the next batch starts its own clock
    writer.note('hw.a');
    mock.timers.tick(WRITE_DELAY_MS);
    assert.equal(calls.length, 2);
  });

  test('a key removed from the storage is a delete', async () => {
    const { writer, values, calls } = setup();
    values.set('hw.keep', 'k');
    writer.note('hw.keep');
    writer.note('hw.removed'); // not in the map: read gives null
    mock.timers.tick(WRITE_DELAY_MS);
    assert.deepEqual(calls[0], { puts: [['hw.keep', 'k']], deletes: ['hw.removed'] });
    await flushMicrotasks();
  });

  test('the value is read at flush time, not at note time', async () => {
    const { writer, values, calls } = setup();
    values.set('hw.a', 'first');
    writer.note('hw.a');
    values.set('hw.a', 'second'); // changed after the note, without another note
    mock.timers.tick(WRITE_DELAY_MS);
    assert.deepEqual(calls[0].puts, [['hw.a', 'second']]);
    await flushMicrotasks();
  });

  test('an empty string is a value (a put), not a delete', async () => {
    const { writer, values, calls } = setup();
    values.set('hw.a', '');
    writer.note('hw.a');
    mock.timers.tick(WRITE_DELAY_MS);
    assert.deepEqual(calls[0], { puts: [['hw.a', '']], deletes: [] });
    await flushMicrotasks();
  });

  test('flush() with nothing dirty is idle and writes nothing', async () => {
    const { writer, calls } = setup();
    assert.deepEqual(await writer.flush(), { status: 'idle' });
    assert.equal(calls.length, 0);
  });

  test('flush() writes at once, cancels the timers, and resolves written', async () => {
    const { writer, values, calls } = setup();
    values.set('hw.a', '1');
    writer.note('hw.a');
    assert.deepEqual(writer.state(), { dirty: 1, writing: false, failed: null });
    const t = writer.flush();
    assert.equal(calls.length, 1);
    assert.deepEqual(await t, { status: 'written' });
    mock.timers.tick(10 * WRITE_MAX_DELAY_MS);
    assert.equal(calls.length, 1, 'the armed timers were cancelled');
  });

  test('flush() with no write in flight calls write before it returns (checked synchronously), as a pagehide handler needs', () => {
    const { writer, values, calls } = setup({ auto: false });
    values.set('hw.a', '1');
    writer.note('hw.a');
    writer.flush();
    assert.equal(calls.length, 1);
    assert.deepEqual(writer.state(), { dirty: 0, writing: true, failed: null });
  });

  test('one write in flight: a second flush waits, and writes only the keys noted after the first started, in order', async () => {
    const { writer, values, calls, deferred } = setup({ auto: false });
    values.set('hw.a', '1');
    writer.note('hw.a');
    const first = writer.flush();
    assert.equal(calls.length, 1);
    values.set('hw.b', '2');
    writer.note('hw.b');
    assert.deepEqual(writer.state(), { dirty: 1, writing: true, failed: null });
    const second = writer.flush();
    mock.timers.tick(WRITE_MAX_DELAY_MS); // the timer's own flush waits too
    await flushMicrotasks();
    assert.equal(calls.length, 1, 'no second write while one is in flight');
    deferred[0].resolve();
    assert.deepEqual(await first, { status: 'written' });
    await flushMicrotasks();
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0].puts, [['hw.a', '1']]);
    assert.deepEqual(calls[1].puts, [['hw.b', '2']]);
    deferred[1].resolve();
    assert.deepEqual(await second, { status: 'written' });
    assert.equal(calls.length, 2, 'the waiting flushes made one write between them');
    assert.deepEqual(writer.state(), { dirty: 0, writing: false, failed: null });
  });

  test('a failed write puts its keys back, records the cause and retries retryMs later; a write that lands clears the cause', async () => {
    const { writer, values, calls, deferred } = setup({ auto: false });
    values.set('hw.a', '1');
    values.set('hw.b', '2');
    writer.note('hw.a');
    writer.note('hw.b');
    const first = writer.flush();
    deferred[0].reject(new DOMException('full', 'QuotaExceededError'));
    assert.deepEqual(await first, { status: 'failed', cause: 'full' });
    assert.deepEqual(writer.state(), { dirty: 2, writing: false, failed: 'full' });
    mock.timers.tick(WRITE_RETRY_MS - 1);
    assert.equal(calls.length, 1);
    mock.timers.tick(1);
    assert.equal(calls.length, 2, 'the retry');
    assert.deepEqual(calls[1].puts, [['hw.a', '1'], ['hw.b', '2']]);
    deferred[1].resolve();
    await flushMicrotasks();
    assert.deepEqual(writer.state(), { dirty: 0, writing: false, failed: null });
    mock.timers.tick(10 * WRITE_RETRY_MS);
    assert.equal(calls.length, 2);
  });

  test('a key noted again while the write is in flight and then failing stays dirty once', async () => {
    const { writer, values, calls, deferred } = setup({ auto: false });
    values.set('hw.a', '1');
    writer.note('hw.a');
    const first = writer.flush();
    writer.note('hw.a');
    deferred[0].reject(new DOMException('full', 'QuotaExceededError'));
    await first;
    assert.deepEqual(writer.state(), { dirty: 1, writing: false, failed: 'full' });
    mock.timers.tick(WRITE_DELAY_MS);
    assert.deepEqual(calls[1].puts, [['hw.a', '1']], 'written once');
    deferred[1].resolve();
    await flushMicrotasks();
    assert.deepEqual(writer.state(), { dirty: 0, writing: false, failed: null });
  });

  test("the cause: 'full' for QuotaExceededError, 'timeout' for TimeoutError, 'unavailable' for anything else", async () => {
    for (const [error, cause] of [
      [new DOMException('q', 'QuotaExceededError'), 'full'],
      [new DOMException('t', 'TimeoutError'), 'timeout'],
      [new DOMException('a', 'AbortError'), 'unavailable'],
      [new Error('plain'), 'unavailable'],
      ['a string', 'unavailable'],
      [undefined, 'unavailable'],
    ]) {
      const w = createCopyWriter({ read: () => '1', write: () => Promise.reject(error) });
      w.note('hw.a');
      assert.deepEqual(await w.flush(), { status: 'failed', cause }, cause);
      assert.equal(w.state().failed, cause);
      w.stop();
    }
  });

  test('a write that throws synchronously is a failed write, and flush never rejects', async () => {
    const w = createCopyWriter({ read: () => 'v', write: () => { throw new TypeError('bad'); } });
    w.note('hw.a');
    assert.deepEqual(await w.flush(), { status: 'failed', cause: 'unavailable' });
    assert.equal(w.state().dirty, 1);
    w.stop();
    const r = createCopyWriter({ read: () => { throw new Error('read'); }, write: () => Promise.resolve() });
    r.note('hw.a');
    assert.deepEqual(await r.flush(), { status: 'failed', cause: 'unavailable' });
    r.stop();
  });

  test('stop() during a flight: later notes and flushes do nothing, the flight finishes, and its promise settles after it', async () => {
    const { writer, values, calls, deferred } = setup({ auto: false });
    values.set('hw.a', '1');
    writer.note('hw.a');
    const first = writer.flush();
    values.set('hw.b', '2');
    writer.note('hw.b');
    let stopped = false;
    const stopPromise = writer.stop().then(() => { stopped = true; });
    await flushMicrotasks();
    assert.equal(stopped, false, "stop()'s promise waits for the write in flight");
    writer.note('hw.c');
    assert.deepEqual(await writer.flush(), { status: 'stopped' });
    mock.timers.tick(10 * WRITE_RETRY_MS);
    assert.equal(calls.length, 1, 'nothing else is written');
    deferred[0].resolve();
    assert.deepEqual(await first, { status: 'written' }, 'the write already in flight finishes');
    await stopPromise;
    assert.equal(stopped, true);
    assert.equal(writer.state().dirty, 1, 'hw.b stays dirty: it was never written');
  });

  test('a slow write, a second flush queued behind it, stop(), then the first write resolves: write was called once, the queued flush is stopped', async () => {
    const { writer, values, calls, deferred } = setup({ auto: false });
    values.set('hw.a', '1');
    writer.note('hw.a');
    const first = writer.flush();
    values.set('hw.b', '2');
    writer.note('hw.b');
    const queued = writer.flush();
    const order = [];
    queued.then((r) => order.push(['queued', r.status]));
    const stopPromise = writer.stop().then(() => order.push(['stop settled']));
    await flushMicrotasks();
    assert.deepEqual(order, [], 'neither has settled while the write is in flight');
    deferred[0].resolve();
    await first;
    await flushMicrotasks();
    deferred[1]?.resolve(); // only a flush that wrongly wrote after the stop has a second write to settle
    await stopPromise;
    await queued;
    await flushMicrotasks();
    assert.equal(calls.length, 1, 'write was called once');
    assert.deepEqual(order.map((o) => o[0]).sort(), ['queued', 'stop settled']);
    assert.deepEqual(order.find((o) => o[0] === 'queued'), ['queued', 'stopped']);
  });

  test('stop() with nothing in flight resolves at once and cancels every timer, the retry included', async () => {
    const { writer, values, calls, deferred } = setup({ auto: false });
    values.set('hw.a', '1');
    writer.note('hw.a');
    await writer.stop();
    mock.timers.tick(10 * WRITE_MAX_DELAY_MS);
    assert.equal(calls.length, 0);
    // a failure that arrives after stop() arms no retry
    const w = setup({ auto: false });
    w.values.set('hw.a', '1');
    w.writer.note('hw.a');
    const f = w.writer.flush();
    const s = w.writer.stop();
    w.deferred[0].reject(new Error('x'));
    await f;
    await s;
    mock.timers.tick(10 * WRITE_RETRY_MS);
    assert.equal(w.calls.length, 1);
    void deferred;
  });

  test('onState is called on every change of the state, and an error it throws reaches a timer, not the writer', async () => {
    const { writer, values, states, deferred } = setup({ auto: false });
    values.set('hw.a', '1');
    writer.note('hw.a');
    const f = writer.flush();
    deferred[0].reject(new DOMException('q', 'QuotaExceededError'));
    await f;
    mock.timers.tick(WRITE_RETRY_MS);
    deferred[1].resolve();
    await flushMicrotasks();
    assert.deepEqual(states.map((s) => [s.dirty, s.writing, s.failed]), [
      [1, false, null], [0, true, null], [1, false, 'full'], [0, true, 'full'], [0, false, null],
    ]);
    const bad = createCopyWriter({ read: () => 'v', write: () => Promise.resolve(), onState: () => { throw new Error('state boom'); } });
    bad.note('hw.a');
    assert.throws(() => mock.timers.tick(0), /state boom/);
    assert.deepEqual(await bad.flush(), { status: 'written' });
    assert.throws(() => mock.timers.tick(0), /state boom/);
    bad.stop();
  });

  test('arguments: read and write must be functions, onState a function, the times non-negative numbers', () => {
    const ok = { read: () => null, write: () => Promise.resolve() };
    for (const bad of [{}, { read: () => null }, { write: () => Promise.resolve() }, { ...ok, onState: 5 }, { ...ok, delayMs: -1 }, { ...ok, maxDelayMs: 'x' }, { ...ok, retryMs: NaN }]) {
      assert.throws(() => createCopyWriter(bad), (e) => e instanceof TypeError && /createCopyWriter/.test(e.message));
    }
    assert.throws(() => createCopyWriter(), TypeError);
    assert.equal(Object.isFrozen(createCopyWriter(ok)), true);
  });

  test('the memory storage feeds the writer: every setItem and removeItem is a note, and the copy ends up in the write', async () => {
    const calls = [];
    let writer;
    const mem = createMemoryStorage([['hw.keep', 'k'], ['hw.drop', 'd']], { onWrite: (k) => writer.note(k) });
    writer = createCopyWriter({ read: (k) => mem.getItem(k), write: (ops) => { calls.push(ops); return Promise.resolve(); } });
    mem.setItem('hw.new', 'n');
    mem.removeItem('hw.drop');
    mock.timers.tick(WRITE_DELAY_MS);
    assert.deepEqual(calls, [{ puts: [['hw.new', 'n']], deletes: ['hw.drop'] }]);
    await flushMicrotasks();
  });
});
