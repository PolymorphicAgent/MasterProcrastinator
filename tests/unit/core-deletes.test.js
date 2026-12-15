// tests/unit/core-deletes.test.js (v1.2.2, brief items 12 and 13): src/core/refs.js, the deferred-deletion queue and its processor, over
// v1.2.1's fakes with the real adapters and against classic's own queue code (js/store.js, loaded into a vm).
//
// The two cases of the brief's list that need `createBackup` and `deleteBackup` ("a backup holding a file that a task dropped", "fileIds and
// an unparseable hw.tasks") are tests/unit/core-backups.test.js's (part 4); a backup record is seeded here through `putBackup`.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): delete a due entry whose later entry
// is in the future; process a `b_` id; skip the marker check before each entry; an `await` between the reads and the delete's start (the
// one-step test: the mark comes first); write the queue after every entry; drop the ill-formed entries after a stop in step 3; a `get` of
// `hw.tasks` or `mp.tiles` that throws taken as an absent key (the throwing-read test: the due file is deleted); (fix loop 1, FX2-4) remove the loop's
// `if (!isHeld(held)) { stopped = 'lock'; break; }`, remove the `isHeld` check after `readBackupHolders`;
// (FX2-5) remove `if (queue.state !== 'ok') return stop('queue');` from `readStep` (the run then rejects with a TypeError); (FX2-8) the argument spread
// `ids.push(...record.fileIds)` back in `readBackupHolders`; (FX2-9) the try/catch around `planDueDeletes` in `processDueDeletes` removed (the run
// rejects with a RangeError); `removeQueueEntries` hoisted out of the end write's `try` (the deep-entry-at-the-end-write case).

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { createFakeIndexedDB } from '../helpers/fake-indexeddb.js';
import { createFakeOrigin } from '../helpers/fake-storage.js';
import { loadStore } from '../helpers/store-vm.js';
import { sealOf, sealedLocal } from '../helpers/seal.js';
import { FILES_DB, PREVIEW_DB, ReadOnlyError, createIdbAdapter, createLocalAdapter, withTasksLock } from '../../src/core/adapters.js';
import { openFileStore } from '../../src/core/db.js';
import { backupIdOf } from '../../src/core/ids.js';
import {
  DELETE_DELAY_MS, freedFiles, isQueueEntry, newQueueEntries, planDueDeletes, processDueDeletes, queueFileDeletes,
  queueHoldsLaterEntry, removeQueueEntries,
} from '../../src/core/refs.js';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW }));
afterEach(() => mock.timers.reset());

const flush = () => new Promise((r) => setImmediate(r));

async function settle(ms = 0) {
  await flush();
  mock.timers.tick(ms);
  await flush();
  mock.timers.tick(0);
  await flush();
  mock.timers.tick(0);
  await flush();
}

function track(promise) {
  const t = { state: 'pending', value: undefined, error: undefined };
  promise.then(
    (v) => { t.state = 'resolved'; t.value = v; },
    (e) => { t.state = 'rejected'; t.error = e; },
  );
  return t;
}

/** Settle until the promise ends; while it is still pending after a few rounds, advance the mocked clock by `advanceMs` once. */
async function finish(promise, advanceMs = 0) {
  const t = track(promise);
  let advanced = false;
  for (let i = 0; i < 60 && t.state === 'pending'; i++) {
    await settle(0);
    if (i === 10 && advanceMs > 0 && t.state === 'pending' && !advanced) {
      advanced = true;
      await settle(advanceMs);
    }
  }
  if (t.state === 'pending') assert.fail('the call is still pending');
  if (t.state === 'rejected') throw t.error;
  return t.value;
}

const LAYOUT = [{ name: 'files', keyPath: 'id' }];

function adaptersOf(fake, mode) {
  const factory = fake.factory();
  return mode === 'real'
    ? { mode: 'real', idb: createIdbAdapter({ factory }), preview: null }
    : { mode: 'preview', idb: createIdbAdapter({ factory, readOnly: true }), preview: createIdbAdapter({ factory, names: [PREVIEW_DB] }) };
}

const fileRecord = (id) => ({ id, blob: new Blob([id]), name: id, type: 'text/plain' });

/** One origin and one fake IndexedDB; `files` are the ids of file records to seed. */
function world({ initial = {}, files = [], backups = [] } = {}) {
  const origin = createFakeOrigin({ initial });
  const fake = createFakeIndexedDB();
  fake.seed(FILES_DB, 1, LAYOUT, [...files.map((id) => ['files', fileRecord(id)]), ...backups.map((r) => ['files', r])]);
  return {
    origin,
    fake,
    async tab(label = 'A', { wrap = null } = {}) {
      const t = origin.tab(label);
      const storage = wrap === null ? t.storage : wrap(t.storage);
      const local = createLocalAdapter({ storage, events: t.events });
      const filesStore = await finish(openFileStore(adaptersOf(fake, 'real')));
      return { env: { local, files: filesStore }, local, files: filesStore };
    },
    nullTab(label = 'N') {
      const t = origin.tab(label);
      return { env: { local: createLocalAdapter({ storage: t.storage, events: t.events }), files: null } };
    },
    read: (key) => origin.map.get(key) ?? null,
    set: (key, value) => origin.write(key, value),
    stored: () => new Set(fake.records(FILES_DB, 'files').map(([k]) => k)),
    /** What a tab's own code wrote to `key` (a seed through `set()` is the origin's, tab null). */
    writesOf: (key) => origin.log.filter((e) => e.key === key && e.tab !== null && e.op === 'set'),
    fileWrites: () => fake.log.filter((e) => e.db === FILES_DB && e.mode === 'readwrite'),
  };
}

const entry = (id, notBefore = NOW - 1000) => ({ id, notBefore });
const queueText = (...entries) => JSON.stringify(entries);
const processNow = (tab, options = {}, advanceMs = 0) => finish(withTasksLock((held) => processDueDeletes(held, tab.env, options)), advanceMs);
const sealedTasks = (list) => sealedLocal(list);
const taskWith = (iconId, attachments = []) => [{ id: 't_1', title: 'one', iconId, attachments }];

function backupRecord(kind, createdAt, fileIds) {
  const text = JSON.stringify({ format: 'mp-backup', version: 1, kind, createdAt, keys: {} });
  return { id: backupIdOf(kind, createdAt), blob: new Blob([text]), name: 'b.json', type: 'application/json', kind, createdAt, app: '1.2.2', build: 't', size: text.length, fileIds };
}

const SHAPE = { deleted: [], done: 0, dropped: 0, stopped: null, queueWrite: 'noop' };

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the queue functions are classic\'s, on a written-out corpus', () => {
  const classic = loadStore();
  const run = (code, vars) => {
    Object.assign(classic.sandbox, vars);
    return classic.plain(classic.run(code));
  };
  const plain = (v) => JSON.parse(JSON.stringify(v));

  // Ill-formed and well-formed entries, as the stored text gives them (NaN becomes null through JSON).
  const QUEUES = [
    '[]',
    '[{"id":"f_a","notBefore":100},{"id":"f_b","notBefore":200},{"id":"f_c","notBefore":300}]',
    '[null,{},{"id":"b_pre2_1","notBefore":0},{"id":"f_a","notBefore":"1"},{"id":"f_a","notBefore":null},{"id":"f_a","notBefore":NaNX},5,"f_x",[]]'.replace('NaNX', 'null'),
    '[{"id":"f_a","notBefore":100},{"id":"f_a","notBefore":100},{"id":"f_a","notBefore":900}]',
    '[{"id":"f_a","notBefore":150},{"id":"f_a","notBefore":250},{"id":"f_b","notBefore":150}]',
    '[{"id":"f_a","notBefore":100,"extra":1},{"notBefore":1},{"id":"f_ABC","notBefore":1},{"id":"f_a","notBefore":-5},{"id":"f_a","notBefore":1e400}]',
  ];
  const NOWS = [0, 99, 100, 150, 250, 300, 1000];

  test('newQueueEntries and isQueueEntry', () => {
    for (const ids of [[], ['f_a'], ['f_a', 'f_b', 'f_a']]) {
      for (const now of [0, 5, NOW]) {
        assert.deepEqual(plain(newQueueEntries(ids, now)), run('newQueueEntries(__ids, __now)', { __ids: ids, __now: now }));
      }
    }
    assert.deepEqual(plain(newQueueEntries(['f_a'], 5)), [{ id: 'f_a', notBefore: 5 + DAY }]);
    assert.equal(DELETE_DELAY_MS, 86_400_000);
    for (const text of QUEUES) {
      for (const e of JSON.parse(text)) assert.equal(isQueueEntry(e), run('isQueueEntry(__e)', { __e: e }), JSON.stringify(e));
    }
    assert.equal(isQueueEntry({ id: 'f_a', notBefore: 1 }), true);
    assert.equal(isQueueEntry({ id: 'b_pre2_1', notBefore: 0 }), false);
  });

  test('planDueDeletes, queueHoldsLaterEntry and removeQueueEntries', () => {
    for (const text of QUEUES) {
      const list = JSON.parse(text);
      for (const now of NOWS) {
        assert.deepEqual(plain(planDueDeletes(list, now)), run('planDueDeletes(__list, __now)', { __list: list, __now: now }), `${text} at ${now}`);
        for (const id of ['f_a', 'f_b', 'f_zz']) {
          assert.equal(queueHoldsLaterEntry(list, id, now), run('queueHoldsLaterEntry(__list, __id, __now)', { __list: list, __id: id, __now: now }));
        }
        const { due, dropped } = planDueDeletes(list, now);
        assert.deepEqual(
          plain(removeQueueEntries(list, due, dropped)),
          run('removeQueueEntries(__list, __due, __dropped)', { __list: list, __due: due, __dropped: dropped }),
        );
        // a subset of the processed entries, and entries that are not in the queue
        const some = [...due.slice(0, 1), { id: 'f_none', notBefore: 5 }];
        assert.deepEqual(
          plain(removeQueueEntries(list, some, dropped.slice(0, 1))),
          run('removeQueueEntries(__list, __due, __dropped)', { __list: list, __due: some, __dropped: dropped.slice(0, 1) }),
        );
      }
    }
  });

  test('the same id due and later: the later entry is seen; removal takes one occurrence per processed entry', () => {
    const list = [entry('f_a', 100), entry('f_a', 900), entry('f_a', 100)];
    assert.equal(queueHoldsLaterEntry(list, 'f_a', 500), true);
    assert.equal(queueHoldsLaterEntry(list, 'f_a', 900), false, 'notBefore equal to now is due, not later');
    assert.deepEqual(removeQueueEntries(list, [entry('f_a', 100)], []), [entry('f_a', 900), entry('f_a', 100)]);
  });

  test('freedFiles', () => {
    const lists = [
      [],
      [{ id: 't_1', iconId: 'f_a', attachments: [{ id: 'f_b' }] }, null, { id: 't_2' }],
      [{ iconId: 'f_a' }, { attachments: [{ id: 'f_c' }, null, { id: 7 }] }],
    ];
    const candidateSets = [[], ['f_a'], ['f_a', 'f_b', 'f_c', 'f_d', 'b_x_1', 5, 'x'], new Set(['f_b', 'f_zz'])];
    for (const list of lists) {
      for (const candidates of candidateSets) {
        assert.deepEqual(
          freedFiles(candidates, list),
          run('filesFreed(__c, __list)', { __c: candidates, __list: list }),
        );
      }
    }
  });
});

describe('queueFileDeletes', () => {
  const STORED = [null, '', '[]', 'nope', '{"a":1}', '[{"id":"f_old","notBefore":5}]', '[{"id":"f_a","notBefore":1},null]'];
  const IDS = [
    ['f_a', 'f_b'],
    ['f_a', 'f_a', 'f_b', 'f_a'],
    ['b_pre2_1', 'f_a', 5, null, 'x', 'f_b'],
    ['f_ABC'],
  ];

  async function v2(stored, ids) {
    const w = world({ initial: stored === null ? {} : { 'mp.pendingDeletes': stored } });
    const a = await w.tab();
    const warn = mock.method(console, 'warn', () => {});
    try {
      const result = await finish(withTasksLock((held) => queueFileDeletes(held, a.env, ids, { now: NOW })));
      return { result, text: w.read('mp.pendingDeletes'), warns: warn.mock.calls.map((c) => c.arguments) };
    } finally {
      warn.mock.restore();
    }
  }

  test('the stored string is byte for byte classic\'s, and both warn once exactly when the queue was unreadable', async () => {
    for (const stored of STORED) {
      for (const ids of IDS) {
        const s = loadStore({ local: stored === null ? {} : { 'mp.pendingDeletes': stored } });
        s.sandbox.__ids = ids;
        s.run(`queueFileDeletes(__ids, ${NOW})`);
        const mine = await v2(stored, ids);
        const label = `${JSON.stringify(stored)} with ${JSON.stringify(ids)}`;
        assert.equal(mine.text, s.stored('mp.pendingDeletes'), label);
        assert.equal(mine.warns.length, s.warns.length, label);
        const unreadable = stored === 'nope' || stored === '{"a":1}';
        const wrote = ids.some((id) => typeof id === 'string' && /^f_[a-z0-9]+$/.test(id));
        assert.equal(mine.warns.length, unreadable && wrote ? 1 : 0, label);
        if (mine.warns.length > 0) assert.ok(mine.warns.every((w) => w.every((a) => typeof a === 'string' && !/f_|b_/.test(a))), 'no id in a log line');
      }
    }
  });

  test('exactly { id, notBefore } entries, appended; the existing entries are never changed', async () => {
    const existing = [{ id: 'f_a', notBefore: 1, note: 'kept' }, null, { id: 'f_b', notBefore: NOW + 5 }];
    const { result, text } = await v2(JSON.stringify(existing), ['f_a', 'f_c']);
    assert.deepEqual(result, { status: 'written', replaced: false });
    const list = JSON.parse(text);
    assert.deepEqual(list.slice(0, 3), existing);
    assert.deepEqual(list.slice(3), [{ id: 'f_a', notBefore: NOW + DAY }, { id: 'f_c', notBefore: NOW + DAY }]);
    assert.deepEqual(Object.keys(list[3]), ['id', 'notBefore']);
  });

  test('an unreadable queue is replaced by the new entries, with one warning that holds no id', async () => {
    const { result, text, warns } = await v2('nope f_secret', ['f_a']);
    assert.deepEqual(result, { status: 'written', replaced: true });
    assert.equal(text, JSON.stringify([{ id: 'f_a', notBefore: NOW + DAY }]));
    assert.deepEqual(warns, [['mp.pendingDeletes was unreadable and has been replaced']]);
  });

  test('a failed write warns once with a count and returns failed; it never throws', async () => {
    const w = world({ initial: { 'mp.pendingDeletes': '[]' } });
    const a = await w.tab();
    w.origin.failWrites(({ key }) => key === 'mp.pendingDeletes');
    const warn = mock.method(console, 'warn', () => {});
    try {
      const result = await finish(withTasksLock((held) => queueFileDeletes(held, a.env, ['f_a', 'f_b', 'f_a'])));
      assert.deepEqual({ status: result.status, replaced: result.replaced, cause: result.cause, name: result.error.name }, { status: 'failed', replaced: false, cause: 'full', name: 'QuotaExceededError' });
      assert.deepEqual(warn.mock.calls.map((c) => c.arguments), [["mp.pendingDeletes couldn't be written; 2 files stay as orphans"]]);
    } finally {
      warn.mock.restore();
      w.origin.failWrites(null);
    }
    assert.equal(w.read('mp.pendingDeletes'), '[]');
  });

  test('non-file ids and duplicates are left out, and no ids writes nothing', async () => {
    const w = world();
    const a = await w.tab();
    const before = w.origin.log.length;
    assert.deepEqual(await finish(withTasksLock((held) => queueFileDeletes(held, a.env, []))), { status: 'noop', replaced: false });
    assert.deepEqual(await finish(withTasksLock((held) => queueFileDeletes(held, a.env, ['b_x_1', 5, 'nope', null]))), { status: 'noop', replaced: false });
    assert.equal(w.origin.log.length, before);
    assert.equal(w.read('mp.pendingDeletes'), null);
    await finish(withTasksLock((held) => {
      assert.throws(() => queueFileDeletes(held, a.env, 'f_a'), (e) => e instanceof TypeError && /queueFileDeletes/.test(e.message));
      assert.throws(() => queueFileDeletes(held, a.env, ['f_a'], { now: 'x' }), TypeError);
    }));
  });

  test('over a read-only local adapter it throws ReadOnlyError, never a result and never a warning', async () => {
    const w = world();
    const t = w.origin.tab('R');
    const local = createLocalAdapter({ storage: t.storage, events: t.events, readOnly: true });
    const files = await finish(openFileStore(adaptersOf(w.fake, 'real')));
    const warn = mock.method(console, 'warn', () => {});
    try {
      await finish(withTasksLock((held) => {
        assert.throws(() => queueFileDeletes(held, { local, files }, ['f_a']), (e) => e.name === 'ReadOnlyError');
      }));
      assert.equal(warn.mock.callCount(), 0);
    } finally {
      warn.mock.restore();
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the processor against classic\'s own queue', () => {
  test('a queue written by classic: f_2 and f_3 are deleted after 24 h, f_1 stays for its later entry, and its due entry is dropped', async () => {
    const s = loadStore();
    s.run(`queueFileDeletes(['f_1', 'f_2', 'f_3'], ${NOW})`);
    s.run(`queueFileDeletes(['f_1'], ${NOW + 20 * HOUR})`);
    const queue = s.stored('mp.pendingDeletes');
    assert.equal(JSON.parse(queue).length, 4);
    const w = world({ initial: { 'mp.pendingDeletes': queue, ...sealedTasks([]) }, files: ['f_1', 'f_2', 'f_3'] });
    const a = await w.tab();

    mock.timers.tick(DAY + 1000); // now = NOW + 24 h + 1 s
    const result = await processNow(a);
    assert.deepEqual(result, { deleted: ['f_2', 'f_3'], done: 3, dropped: 0, stopped: null, queueWrite: 'written' });
    assert.deepEqual([...w.stored()].sort(), ['f_1']);
    assert.deepEqual(JSON.parse(w.read('mp.pendingDeletes')), [{ id: 'f_1', notBefore: NOW + 20 * HOUR + DAY }]);
  });

  test('a b_ id in the queue is dropped, and the backup record still exists', async () => {
    const w = world({
      initial: { 'mp.pendingDeletes': queueText({ id: 'b_pre2_1', notBefore: 0 }, entry('f_a')), ...sealedTasks([]) },
      files: ['f_a'],
      backups: [backupRecord('pre2', 1, ['f_keep'])],
    });
    const a = await w.tab();
    const result = await processNow(a);
    assert.deepEqual(result, { deleted: ['f_a'], done: 1, dropped: 1, stopped: null, queueWrite: 'written' });
    assert.ok(w.stored().has('b_pre2_1'), 'the backup record exists');
    assert.ok(!w.stored().has('f_a'));
    assert.equal(w.read('mp.pendingDeletes'), '[]');
  });
});

describe('the stop rules: each leaves the file, the queue byte for byte, and a full result', () => {
  const QUEUE = queueText(entry('f_a'));

  async function setupStop(initial = {}, extra = {}) {
    const w = world({ initial: { 'mp.pendingDeletes': QUEUE, ...initial }, files: ['f_a'], ...extra });
    const a = await w.tab();
    return { w, a };
  }

  async function expectStop(reason, initial, { before = null, options = {}, extra = {} } = {}) {
    const { w, a } = await setupStop(initial, extra);
    if (before !== null) before(w);
    const result = await processNow(a, options);
    assert.deepEqual(result, { ...SHAPE, stopped: reason }, reason);
    assert.ok(w.stored().has('f_a'), `${reason}: the file is still there`);
    assert.equal(w.fileWrites().length, 0, `${reason}: no readwrite transaction on files`);
    assert.equal(w.read('mp.pendingDeletes'), QUEUE, `${reason}: the queue is byte for byte as before`);
    assert.equal(w.writesOf('mp.pendingDeletes').length, 0);
  }

  test('hw.tasks unreadable', () => expectStop('tasks', { 'hw.tasks': '[{"id":"t_1"', 'hw.tasksSeal': '0:00000000' }));
  test('a seal that does not match', () => expectStop('seal', { 'hw.tasks': '[]', 'hw.tasksSeal': '9:00000000' }));
  test('a non-empty list with no seal', () => expectStop('seal', { 'hw.tasks': JSON.stringify(taskWith(null)) }));
  test('mp.protectedFiles "" and "{}"', async () => {
    await expectStop('protected', { 'mp.protectedFiles': '' });
    await expectStop('protected', { 'mp.protectedFiles': '{}' });
  });
  test('a malformed mp.tiles and a malformed mp.settings', async () => {
    await expectStop('tiles', { 'mp.tiles': '{"icons":"f_x"}' });
    await expectStop('settings', { 'mp.settings': '{"defaultIconId":7}' });
  });
  test('a backup listing that fails', () => expectStop('backups', {}, {
    before: (w) => { w.fake.onRequest = ({ op }) => (op === 'getAllKeys' ? { kind: 'error', name: 'UnknownError' } : undefined); },
  }));
  test('a backup record with an invalid fileIds', () => expectStop('backups', {}, { extra: { backups: [{ id: 'b_daily_1', fileIds: 'f_a' }] } }));
  test('mayContinue false', () => expectStop('caller', {}, { options: { mayContinue: () => false } }));

  test('files null: nothing is read or written', async () => {
    const w = world({ initial: { 'mp.pendingDeletes': QUEUE }, files: ['f_a'] });
    const reads = [];
    const t = w.origin.tab('N');
    const spy = new Proxy(t.storage, {
      get(target, prop) {
        if (prop === 'getItem') return (k) => { reads.push(k); return target.getItem(k); };
        const v = target[prop];
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
    const env = { local: createLocalAdapter({ storage: spy, events: t.events }), files: null };
    const result = await finish(withTasksLock((held) => processDueDeletes(held, env)));
    assert.deepEqual(result, { ...SHAPE, stopped: 'unavailable' });
    assert.deepEqual(reads, []);
    assert.equal(w.read('mp.pendingDeletes'), QUEUE);
  });

  describe('the marker table (classic\'s queue-processor.spec.js)', () => {
    const CASES = [
      ['1 h old', String(NOW - HOUR), 'marker'],
      ['1 h ahead', String(NOW + HOUR), 'marker'],
      ['23 h 59 m old', String(NOW - DAY + 60_000), 'marker'],
      ['25 h old', String(NOW - 25 * HOUR), null],
      ['3 days ahead', String(NOW + 3 * DAY), null],
      ['not a number', 'x', null],
      ['empty', '', null],
      ['absent', null, null],
    ];
    for (const [name, marker, stop] of CASES) {
      test(`${name}: ${stop === null ? 'deletes' : 'stops'}`, async () => {
        const w = world({ initial: { 'mp.pendingDeletes': QUEUE, ...(marker === null ? {} : { 'hw.tasksSealBroken': marker }) }, files: ['f_a'] });
        const a = await w.tab();
        const result = await processNow(a);
        if (stop === null) {
          assert.deepEqual(result, { deleted: ['f_a'], done: 1, dropped: 0, stopped: null, queueWrite: 'written' });
          assert.ok(!w.stored().has('f_a'));
        } else {
          assert.deepEqual(result, { ...SHAPE, stopped: stop });
          assert.ok(w.stored().has('f_a'));
          assert.equal(w.read('mp.pendingDeletes'), QUEUE);
        }
      });
    }
  });

  test('a stop before the loop writes nothing, not even the removal of an ill-formed entry (a failing listing, and files null)', async () => {
    const queue = queueText(entry('f_a'), {});
    const w = world({ initial: { 'mp.pendingDeletes': queue }, files: ['f_a'] });
    const a = await w.tab();
    w.fake.onRequest = ({ op }) => (op === 'getAllKeys' ? { kind: 'error', name: 'UnknownError' } : undefined);
    assert.deepEqual(await processNow(a), { ...SHAPE, stopped: 'backups' });
    w.fake.onRequest = null;
    assert.deepEqual(await processNow(w.nullTab()), { ...SHAPE, stopped: 'unavailable' });
    assert.equal(w.read('mp.pendingDeletes'), queue);
    assert.equal(w.writesOf('mp.pendingDeletes').length, 0);
    assert.ok(w.stored().has('f_a'));
  });

  test('an ill-formed entry is dropped even when the run stops at its first due entry', async () => {
    const w = world({
      initial: { 'mp.pendingDeletes': queueText(entry('f_a'), {}, entry('f_b')), 'hw.tasks': '[{"x"', 'hw.tasksSeal': '1:00000000' },
      files: ['f_a', 'f_b'],
    });
    const a = await w.tab();
    const result = await processNow(a);
    assert.deepEqual(result, { deleted: [], done: 0, dropped: 1, stopped: 'tasks', queueWrite: 'written' });
    assert.equal(w.read('mp.pendingDeletes'), queueText(entry('f_a'), entry('f_b')));
  });
});

describe('holders each keep a due file', () => {
  const HOLDING = [
    ['a task\'s icon', { ...sealedTasks(taskWith('f_a')) }],
    ['a task\'s attachment', { ...sealedTasks(taskWith(null, [{ id: 'f_a', name: 'a', type: 'x' }])) }],
    ['the stored protected set', { 'mp.protectedFiles': '["f_a"]' }],
    ['a tile', { 'mp.tiles': '{"icons":["f_a"]}' }],
    ['the default icon', { 'mp.settings': '{"defaultIconId":"f_a"}' }],
  ];
  for (const [name, local] of HOLDING) {
    test(name, async () => {
      const w = world({ initial: { 'mp.pendingDeletes': queueText(entry('f_a')), ...local }, files: ['f_a'] });
      const a = await w.tab();
      const result = await processNow(a);
      assert.deepEqual(result, { deleted: [], done: 1, dropped: 0, stopped: null, queueWrite: 'written' });
      assert.ok(w.stored().has('f_a'));
      assert.equal(w.read('mp.pendingDeletes'), '[]', 'the due entry is done and removed');
    });
  }

  test('a backup\'s fileIds', async () => {
    const w = world({ initial: { 'mp.pendingDeletes': queueText(entry('f_a'), entry('f_free')) }, files: ['f_a', 'f_free'], backups: [backupRecord('daily', 5, ['f_a'])] });
    const a = await w.tab();
    const result = await processNow(a);
    assert.deepEqual(result, { deleted: ['f_free'], done: 2, dropped: 0, stopped: null, queueWrite: 'written' });
    assert.ok(w.stored().has('f_a') && !w.stored().has('f_free'));
  });

  test('a backup record of 200,000 file ids is a complete view: the due file is still deleted, nothing throws (FX2-8)', async () => {
    const big = Array.from({ length: 200_000 }, (_, i) => `f_${i.toString(36).padStart(5, '0')}`);
    const w = world({ initial: { 'mp.pendingDeletes': queueText(entry('f_due'), entry('f_00007')), ...sealedTasks([]) }, files: ['f_due', 'f_00007'], backups: [backupRecord('daily', 5, big)] });
    const a = await w.tab();
    const result = await processNow(a);
    assert.deepEqual(result, { deleted: ['f_due'], done: 2, dropped: 0, stopped: null, queueWrite: 'written' });
    assert.ok(w.stored().has('f_00007'), 'held by the big record');
    assert.ok(!w.stored().has('f_due'));
  });

  test('a file nothing holds is deleted, and the later entry of the same id decides (D27)', async () => {
    const w = world({ initial: { 'mp.pendingDeletes': queueText(entry('f_a', NOW - 5), entry('f_a', NOW + HOUR)) }, files: ['f_a'] });
    const a = await w.tab();
    const kept = await processNow(a);
    assert.deepEqual(kept, { deleted: [], done: 1, dropped: 0, stopped: null, queueWrite: 'written' });
    assert.ok(w.stored().has('f_a'));
    assert.equal(w.read('mp.pendingDeletes'), queueText(entry('f_a', NOW + HOUR)));
    mock.timers.tick(2 * HOUR);
    const gone = await processNow(a);
    assert.deepEqual(gone.deleted, ['f_a']);
    assert.ok(!w.stored().has('f_a'));
  });
});

describe('failures, ends and the one-step rule', () => {
  test('a delete that fails stops the run: that entry and the later ones stay, the done ones are removed', async () => {
    const w = world({
      initial: { 'mp.pendingDeletes': queueText(entry('f_held'), entry('f_2'), entry('f_3')), ...sealedTasks(taskWith('f_held')) },
      files: ['f_held', 'f_2', 'f_3'],
    });
    const a = await w.tab();
    w.fake.onRequest = ({ op, key }) => (op === 'delete' && key === 'f_2' ? { kind: 'error', name: 'UnknownError' } : undefined);
    const result = await processNow(a);
    w.fake.onRequest = null;
    assert.deepEqual({ ...result, error: result.error.name }, { deleted: [], done: 1, dropped: 0, stopped: 'delete', queueWrite: 'written', error: 'UnknownError' });
    assert.deepEqual([...w.stored()].sort(), ['f_2', 'f_3', 'f_held']);
    assert.equal(w.read('mp.pendingDeletes'), queueText(entry('f_2'), entry('f_3')));
  });

  test('a delete that never settles is aborted at 10 s and stops the run the same way', async () => {
    const w = world({ initial: { 'mp.pendingDeletes': queueText(entry('f_1'), entry('f_2')) }, files: ['f_1', 'f_2'] });
    const a = await w.tab();
    w.fake.onRequest = ({ op, key }) => (op === 'delete' && key === 'f_1' ? { kind: 'never' } : undefined);
    const result = await processNow(a, {}, 10_000);
    w.fake.onRequest = null;
    assert.deepEqual({ ...result, error: result.error.name }, { deleted: [], done: 0, dropped: 0, stopped: 'delete', queueWrite: 'noop', error: 'TimeoutError' });
    assert.deepEqual([...w.stored()].sort(), ['f_1', 'f_2']);
    assert.equal(w.read('mp.pendingDeletes'), queueText(entry('f_1'), entry('f_2')));
    const tx = w.fileWrites().find((e) => e.keys.includes('f_1'));
    assert.equal(tx.outcome, 'abort', 'the transaction was aborted at the deadline');
  });

  test('between two entries another tab appends an entry and writes a reference to the second id: the entry stays, the second file is kept', async () => {
    const first = queueText(entry('f_1'), entry('f_2'));
    const w = world({ initial: { 'mp.pendingDeletes': first, ...sealedTasks([]) }, files: ['f_1', 'f_2'] });
    const a = await w.tab();
    w.fake.onRequest = ({ op, key }) => (op === 'delete' && key === 'f_1' ? { kind: 'late', afterMs: 500 } : undefined);
    const run = withTasksLock((held) => processDueDeletes(held, a.env));
    for (let i = 0; i < 12; i++) await settle(0);
    assert.ok(w.fileWrites().some((e) => e.keys.includes('f_1')), 'the first delete is in flight');
    w.fake.onRequest = null;
    const appended = entry('f_9', NOW + DAY);
    w.set('mp.pendingDeletes', queueText(entry('f_1'), entry('f_2'), appended));
    for (const [k, v] of Object.entries(sealedTasks(taskWith('f_2')))) w.set(k, v);
    const result = await finish(run, 500);
    assert.deepEqual(result, { deleted: ['f_1'], done: 2, dropped: 0, stopped: null, queueWrite: 'written' });
    assert.deepEqual([...w.stored()].sort(), ['f_2']);
    assert.equal(w.read('mp.pendingDeletes'), queueText(appended), 'the appended entry stays');
  });

  test('the reads and the delete\'s start share one synchronous step', async () => {
    const w = world({ initial: { 'mp.pendingDeletes': queueText(entry('f_a')), ...sealedTasks([]) }, files: ['f_a'] });
    let queueReads = 0;
    const a = await w.tab('A', {
      wrap: (storage) => new Proxy(storage, {
        get(target, prop) {
          if (prop === 'getItem') {
            return (k) => {
              if (k === 'mp.pendingDeletes' && ++queueReads === 2) queueMicrotask(() => w.fake.mark('after-reads')); // 1: the plan, 2: the entry's step
              return target.getItem(k);
            };
          }
          const v = target[prop];
          return typeof v === 'function' ? v.bind(target) : v;
        },
      }),
    });
    const result = await processNow(a);
    assert.deepEqual(result.deleted, ['f_a']);
    assert.equal(queueReads, 3, 'the plan, the entry\'s step, the end write');
    const mark = w.fake.log.find((e) => e.note === 'after-reads');
    const del = w.fileWrites().find((e) => e.keys.includes('f_a'));
    assert.ok(mark && del);
    assert.ok(del.seq < mark.seq, 'the delete\'s transaction was created before the microtask that follows the last read');
  });

  test('a token that dies before the end write: nothing is written, stopped lock, queueWrite noop', async () => {
    const queue = queueText(entry('f_a'));
    const w = world({ initial: { 'mp.pendingDeletes': queue, ...sealedTasks([]) }, files: ['f_a'] });
    const a = await w.tab();
    w.fake.onRequest = ({ op }) => (op === 'delete' ? { kind: 'late', afterMs: 500 } : undefined);
    let inner;
    await finish(withTasksLock(async (held) => {
      inner = processDueDeletes(held, a.env);
      for (let i = 0; i < 12; i++) await settle(0); // the delete is in flight (a late fault)
      // returns without awaiting the run: the token dies while the delete is still in flight
    }));
    const result = await finish(inner, 500);
    w.fake.onRequest = null;
    assert.deepEqual(result, { deleted: ['f_a'], done: 1, dropped: 0, stopped: 'lock', queueWrite: 'noop' });
    assert.equal(w.read('mp.pendingDeletes'), queue, 'the processed entry stays queued');
    assert.equal(w.writesOf('mp.pendingDeletes').length, 0);
  });

  // FX2-4: the token dies while the run waits for the file store; every isHeld check of the processor has a case of its own.
  test('the loop\'s own check: two due entries, a slow first delete, the token dies at that await: the second file is never deleted', async () => {
    const queue = queueText(entry('f_a'), entry('f_b'));
    const w = world({ initial: { 'mp.pendingDeletes': queue, ...sealedTasks([]) }, files: ['f_a', 'f_b'] });
    const a = await w.tab();
    w.fake.onRequest = ({ op, key }) => (op === 'delete' && key === 'f_a' ? { kind: 'late', afterMs: 500 } : undefined);
    let inner;
    await finish(withTasksLock(async (held) => {
      inner = processDueDeletes(held, a.env);
      for (let i = 0; i < 12; i++) await settle(0); // the first delete is in flight
    }));
    const result = await finish(inner, 500);
    w.fake.onRequest = null;
    assert.deepEqual(result, { deleted: ['f_a'], done: 1, dropped: 0, stopped: 'lock', queueWrite: 'noop' });
    assert.equal(w.stored().has('f_b'), true, 'the second file is still present: nothing is deleted outside the lock');
    assert.equal(w.fileWrites().filter((e) => e.keys.includes('f_b')).length, 0, 'no transaction on f_b');
    assert.equal(w.read('mp.pendingDeletes'), queue);
  });

  test('the check after the backups are read: a token that died during an incomplete read stops with lock, not backups', async () => {
    const w = world({ initial: { 'mp.pendingDeletes': queueText(entry('f_a')), ...sealedTasks([]) }, files: ['f_a'] });
    const a = await w.tab();
    w.fake.onRequest = ({ op }) => (op === 'getAllKeys' ? { kind: 'error', name: 'UnknownError' } : undefined);
    let inner;
    await finish(withTasksLock((held) => { inner = processDueDeletes(held, a.env); })); // returns at once: the token is dead at the first await
    const result = await finish(inner);
    w.fake.onRequest = null;
    assert.deepEqual(result, { deleted: [], done: 0, dropped: 0, stopped: 'lock', queueWrite: 'noop' });
    assert.equal(w.stored().has('f_a'), true);
  });

  // FX2-5: the queue is read again for each entry; a second read that gives an unreadable string stops the run.
  for (const second of ['nope', '']) {
    test(`the second read of mp.pendingDeletes gives ${JSON.stringify(second)}: stopped queue, nothing deleted, no end write`, async () => {
      const queue = queueText(entry('f_a'));
      const w = world({ initial: { 'mp.pendingDeletes': queue, ...sealedTasks([]) }, files: ['f_a'] });
      let reads = 0;
      const a = await w.tab('A', {
        wrap: (storage) => new Proxy(storage, {
          get(target, prop) {
            if (prop === 'getItem') return (k) => (k === 'mp.pendingDeletes' && ++reads === 2 ? second : target.getItem(k)); // 1: the plan, 2: the entry's step
            const v = target[prop];
            return typeof v === 'function' ? v.bind(target) : v;
          },
        }),
      });
      const result = await processNow(a);
      assert.deepEqual(result, { deleted: [], done: 0, dropped: 0, stopped: 'queue', queueWrite: 'noop' });
      assert.equal(w.fileWrites().length, 0, 'no readwrite transaction on files');
      assert.equal(w.writesOf('mp.pendingDeletes').length, 0, 'no end write');
      assert.equal(w.read('mp.pendingDeletes'), queue);
      assert.ok(w.stored().has('f_a'));
    });
  }

  // FX2-9: JSON.parse accepts nesting that JSON.stringify can't print, and classic's planDueDeletes stringifies every ill-formed entry. The
  // guard is at the callers (classic's functions stay word for word): a full-shape stop, no end write, and a failed append.
  const DEEP = `[${'['.repeat(10_000)}${']'.repeat(10_000)},{"id":"f_due","notBefore":0}]`;

  test('a 10,000-level ill-formed queue entry: the processor stops with queue, a full result, no end write, nothing deleted', async () => {
    const w = world({ initial: { 'mp.pendingDeletes': DEEP, ...sealedTasks([]) }, files: ['f_due'] });
    const a = await w.tab();
    const result = await processNow(a);
    assert.deepEqual({ ...result, error: undefined }, { deleted: [], done: 0, dropped: 0, stopped: 'queue', queueWrite: 'noop', error: undefined });
    assert.ok(result.error instanceof RangeError);
    assert.equal(w.writesOf('mp.pendingDeletes').length, 0, 'no end write');
    assert.equal(w.read('mp.pendingDeletes'), DEEP, 'byte for byte');
    assert.equal(w.fileWrites().length, 0);
    assert.ok(w.stored().has('f_due'));
  });

  test('a deep entry that arrives before the end write: queueWrite failed with the error, nothing thrown, the delete stands', async () => {
    const w = world({ initial: { 'mp.pendingDeletes': queueText(entry('f_a'), null), ...sealedTasks([]) }, files: ['f_a'] });
    let reads = 0;
    const deepFresh = `[[${'['.repeat(10_000)}${']'.repeat(10_000)}],null,{"id":"f_a","notBefore":${NOW - 1000}}]`;
    const a = await w.tab('A', {
      wrap: (storage) => new Proxy(storage, {
        get(target, prop) {
          if (prop === 'getItem') return (k) => (k === 'mp.pendingDeletes' && ++reads === 3 ? deepFresh : target.getItem(k)); // 1: the plan, 2: the entry's step, 3: the end write
          const v = target[prop];
          return typeof v === 'function' ? v.bind(target) : v;
        },
      }),
    });
    const result = await processNow(a);
    assert.deepEqual({ ...result, error: undefined }, { deleted: ['f_a'], done: 1, dropped: 0, stopped: null, queueWrite: 'failed', error: undefined });
    assert.ok(result.error instanceof RangeError);
    assert.equal(w.writesOf('mp.pendingDeletes').length, 0);
  });

  test('queueFileDeletes over that queue returns its failed result (one warning with a count), never a throw', async () => {
    const w = world({ initial: { 'mp.pendingDeletes': DEEP } });
    const a = await w.tab();
    const warn = mock.method(console, 'warn', () => {});
    let result;
    try {
      result = await finish(withTasksLock((held) => queueFileDeletes(held, a.env, ['f_a', 'f_b'])));
    } finally {
      warn.mock.restore();
    }
    assert.deepEqual({ status: result.status, replaced: result.replaced, cause: result.cause }, { status: 'failed', replaced: false, cause: 'unavailable' });
    assert.ok(result.error instanceof RangeError);
    assert.deepEqual(warn.mock.calls.map((c) => c.arguments), [["mp.pendingDeletes couldn't be written; 2 files stay as orphans"]]);
    assert.equal(w.read('mp.pendingDeletes'), DEEP);
  });

  describe('a read that throws stops the run', () => {
    const KEYS = ['hw.tasks', 'hw.tasksSeal', 'hw.tasksSealBroken', 'mp.protectedFiles', 'mp.tiles', 'mp.settings', 'mp.pendingDeletes'];
    for (const key of KEYS) {
      test(`getItem of ${key}`, async () => {
        const queue = queueText(entry('f_a'), {});
        // The key under test is the one that holds f_a (the seal, the marker and the queue hold nothing): a throwing read taken as an
        // absent key would delete the file.
        const HOLDERS = {
          'hw.tasks': sealedTasks(taskWith('f_a')),
          'mp.protectedFiles': { 'mp.protectedFiles': '["f_a"]' },
          'mp.tiles': { 'mp.tiles': '{"icons":["f_a"]}' },
          'mp.settings': { 'mp.settings': '{"defaultIconId":"f_a"}' },
        };
        const initial = { 'mp.pendingDeletes': queue, ...(Object.hasOwn(HOLDERS, key) ? HOLDERS[key] : sealedTasks([])) };
        const w = world({ initial, files: ['f_a'] });
        let armed = false;
        const a = await w.tab('A', {
          wrap: (storage) => new Proxy(storage, {
            get(target, prop) {
              if (prop === 'getItem') {
                return (k) => {
                  if (armed && k === key) {
                    // the queue is read once for the plan first: only a later read throws
                    if (key !== 'mp.pendingDeletes' || armed === 'later') throw new Error('storage is gone');
                    armed = 'later';
                  }
                  return target.getItem(k);
                };
              }
              const v = target[prop];
              return typeof v === 'function' ? v.bind(target) : v;
            },
          }),
        });
        armed = true;
        const result = await processNow(a);
        assert.equal(result.stopped, 'unavailable', key);
        assert.equal(result.error.message, 'storage is gone');
        assert.deepEqual({ ...result, error: undefined }, { deleted: [], done: 0, dropped: 0, stopped: 'unavailable', queueWrite: 'noop', error: undefined });
        assert.equal(w.fileWrites().length, 0, 'no readwrite transaction on files');
        assert.equal(w.read('mp.pendingDeletes'), queue, 'the queue is byte for byte as before');
        assert.ok(w.stored().has('f_a'));
      });
    }
  });

  test('one end write only, and none when nothing was done or dropped', async () => {
    const w = world({ initial: { 'mp.pendingDeletes': queueText(entry('f_1'), entry('f_2'), entry('f_3')), ...sealedTasks([]) }, files: ['f_1', 'f_2', 'f_3'] });
    const a = await w.tab();
    const result = await processNow(a);
    assert.deepEqual(result.deleted, ['f_1', 'f_2', 'f_3']);
    assert.equal(w.writesOf('mp.pendingDeletes').length, 1, 'one write of the queue for three entries');
    // nothing due: nothing written
    w.set('mp.pendingDeletes', queueText(entry('f_x', NOW + DAY)));
    const before = w.origin.log.length;
    assert.deepEqual(await processNow(a), SHAPE);
    assert.equal(w.origin.log.length, before);
    // an absent, an empty and an unreadable queue: done, nothing written
    for (const raw of [null, '', 'nope']) {
      if (raw === null) w.origin.clear(); else w.set('mp.pendingDeletes', raw);
      const mark = w.origin.log.length;
      assert.deepEqual(await processNow(a), SHAPE, String(raw));
      assert.equal(w.origin.log.length, mark);
    }
  });

  test('a failing end write gives queueWrite failed with the error, and nothing is thrown', async () => {
    const queue = queueText(entry('f_1'));
    const w = world({ initial: { 'mp.pendingDeletes': queue, ...sealedTasks([]) }, files: ['f_1'] });
    const a = await w.tab();
    w.origin.failWrites(({ key }) => key === 'mp.pendingDeletes');
    const result = await processNow(a);
    w.origin.failWrites(null);
    assert.deepEqual({ ...result, error: result.error.name }, { deleted: ['f_1'], done: 1, dropped: 0, stopped: null, queueWrite: 'failed', error: 'QuotaExceededError' });
    assert.equal(w.read('mp.pendingDeletes'), queue, 'the processed entry stays queued (the next run does it again)');
  });

  test('it deletes only file ids and only without cleanup: a b_ entry never reaches the store', async () => {
    const w = world({ initial: { 'mp.pendingDeletes': queueText({ id: 'b_daily_5', notBefore: 0 }, entry('f_a')), ...sealedTasks([]) }, files: ['f_a'], backups: [backupRecord('daily', 5, [])] });
    const a = await w.tab();
    await processNow(a);
    assert.deepEqual(w.fileWrites().flatMap((e) => e.keys), ['f_a']);
    assert.ok(w.stored().has('b_daily_5'));
  });

  test('a ReadOnlyError from the file store is thrown as it is, not turned into a stop', async () => {
    const w = world({ initial: { 'mp.pendingDeletes': queueText(entry('f_a')), ...sealedTasks([]) }, files: ['f_a'] });
    const files = await finish(openFileStore(adaptersOf(w.fake, 'real')));
    const local = createLocalAdapter({ storage: w.origin.tab('Z').storage });
    const throwing = { ...files, delete: () => { throw new ReadOnlyError('delete', 'files'); } };
    await assert.rejects(finish(withTasksLock((held) => processDueDeletes(held, { local, files: throwing }))), (e) => e.name === 'ReadOnlyError');
    assert.ok(w.stored().has('f_a'));
  });
});

describe('the lock and the mode', () => {
  test('a dead token, a look-alike, and a preview token over a real file store are TypeErrors naming the function', async () => {
    const w = world({ files: [] });
    const a = await w.tab();
    let dead;
    await withTasksLock((held) => { dead = held; });
    for (const bad of [dead, {}, null]) await assert.rejects(processDueDeletes(bad, a.env), (e) => e instanceof TypeError && /processDueDeletes/.test(e.message));
    await withTasksLock((held) => assert.rejects(processDueDeletes(held, a.env), (e) => e instanceof TypeError && /another mode/.test(e.message)), { mode: 'preview' });
    await withTasksLock((held) => assert.rejects(processDueDeletes(held, a.env, { mayContinue: 'yes' }), TypeError));
  });
});
