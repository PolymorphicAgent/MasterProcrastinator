// tests/unit/core-cleanup.test.js (v1.7.3, brief item 1): src/core/cleanup.js, the look (`findUnused`), the press (`queueUnused`), the stored
// record (`readCleanup`) and what the Data tab shows (`cleanupInfo`), over the real adapters and v1.2.1's fakes (tests/helpers/store-world.js),
// with `mock.timers` driving the clock. The rule under test: a file that anything uses, waits for or can't be asked about is never recorded and
// never queued, and nothing here deletes a record.
//
// `fake.onRequest` sees a request as it is created, inside the call that is about to be awaited: a change made there is a change during that
// await, so a stop, a holder, the flag or the token read before it (instead of after) makes a case fail.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): each holder left out of `heldIds`; each
// stop left out of `viewStop`, or two swapped; `keysOnce`'s reads or the flag moved before `readStore`; each `isHeld` left out; `isOutdated`
// not asked again before the look's write; 48 h and 24 h one ms off; the press that looks for itself; the look removed before the queue is
// written; the removal left out when nothing is queued; `queued` files deleted at the press.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { functionSourceOf } from '../helpers/classic-fn.js';
import { stripComments } from '../helpers/js-code.js';
import { classicPath } from '../helpers/paths.js';
import { sealOf, sealedLocal } from '../helpers/seal.js';
import { finish, item, rawBackup, settle, storeWorld } from '../helpers/store-world.js';
import { loadStore } from '../helpers/store-vm.js';
import { FILES_DB, LOCK_GEN_KEY, OP_DEADLINE_MS, createIdbAdapter, withTasksLock } from '../../src/core/adapters.js';
import { CLEANUP_REFUSALS, CLEANUP_STOPS, cleanupInfo, findUnused, queueUnused, readCleanup } from '../../src/core/cleanup.js';
import { openFileStore } from '../../src/core/db.js';
import { protectFiles, recomputeProtected, runFileMaintenance } from '../../src/core/refs.js';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const LOOK = 'mp.cleanupCandidates';
const QUEUE = 'mp.pendingDeletes';

let warns = [];
beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW });
  warns = [];
  mock.method(console, 'warn', (...args) => warns.push(args));
});
afterEach(() => {
  mock.restoreAll();
  mock.timers.reset();
});

// ---------- the rig ----------

const rec = (id, extra = {}) => ({ id, blob: new Blob([id]), name: id, type: 'text/plain', ...extra });
const TASKS = [item('t_a')];

/** One profile (the list sealed, one backup that holds `f_inbackup`), one env over it, and what the storage held when it was made. */
async function rig({ tasks = TASKS, local = {}, records = [], backups = [rawBackup('daily', NOW - DAY, { fileIds: ['f_inbackup'] })], wrap = null } = {}) {
  const w = storeWorld({ initial: { ...sealedLocal(tasks), ...local }, backups: [...records, ...backups] });
  const { local: adapter } = w.tab('A', { wrap });
  const files = await finish(openFileStore({ mode: 'real', idb: createIdbAdapter({ factory: w.fake.factory() }), preview: null }));
  let flag = false;
  const env = { local: adapter, files, outdated: () => flag };
  const r = { w, env, files, flag: () => { flag = true; } };
  r.from = w.fake.log.length;
  r.before = shot(w);
  return r;
}

/** Every localStorage key but the lock's counter. */
const shot = (w) => Object.fromEntries([...w.origin.map].filter(([k]) => k !== LOCK_GEN_KEY));
const inLock = (r, fn, advanceMs = 0) => finish(withTasksLock((held) => fn(held, r.env), { mode: 'real', local: r.env.local }), advanceMs);
const look = (r, advanceMs) => inLock(r, (held, env) => findUnused(held, env), advanceMs);
const press = (r, scannedAt, advanceMs) => inLock(r, (held, env) => queueUnused(held, env, { scannedAt }), advanceMs);
const stored = (r) => JSON.parse(r.w.read(LOOK));
const lookText = (ids, scannedAt = NOW - 25 * HOUR, bytes = 100) => JSON.stringify({ scannedAt, bytes, ids });
const OLD = NOW - 25 * HOUR;
/** What this rig's file store was asked to change since it was made: nothing here ever puts or deletes a record. */
const recordWrites = (r) => r.w.fake.log.slice(r.from).filter((e) => e.mode === 'readwrite');
const unchanged = (r, message) => {
  assert.deepEqual(shot(r.w), r.before, message);
  assert.deepEqual(recordWrites(r), [], message);
};
const queued = (r) => r.w.queue().map((e) => e.id);

/** Run `then` once, inside the request that `match` picks (the n-th one that does); an answer of `then` is that request's fault rule. */
function during(r, match, then, nth = 1) {
  let n = 0;
  r.w.fake.onRequest = (q) => (match(q) && ++n === nth ? then(q) : undefined);
}
const IN_BACKUPS = [(q) => q.op === 'get' && q.key.startsWith('b_'), 1];
const IN_LISTING = [(q) => q.op === 'getAllKeys', 2]; // the first getAllKeys lists the backups
const error = (name = 'UnknownError') => ({ kind: 'error', name });

// ---------------------------------------------------------------------------------------------------------------------------------
describe('readCleanup: the record', () => {
  const good = { scannedAt: 5, bytes: 7, ids: ['f_a', 'f_b'] };

  test('a well-formed record is read back, one written now too', () => {
    assert.deepEqual(readCleanup(JSON.stringify(good), 5), good);
    assert.deepEqual(readCleanup(JSON.stringify({ ...good, bytes: 0 }), 6), { ...good, bytes: 0 });
  });

  test('anything else is no look', () => {
    const bad = {
      absent: null, empty: '', broken: '{"scannedAt":5', number: '5', array: '[]', 'null text': 'null', 'an extra field': { ...good, more: 1 },
      'no scannedAt': { bytes: 7, ids: ['f_a'] }, 'scannedAt a string': { ...good, scannedAt: '5' }, 'scannedAt null': { ...good, scannedAt: null },
      'scannedAt a fraction': { ...good, scannedAt: 4.5 }, 'scannedAt negative': { ...good, scannedAt: -1 }, 'scannedAt one ms ahead': { ...good, scannedAt: 6 },
      'no bytes': { scannedAt: 5, ids: ['f_a'] }, 'bytes a string': { ...good, bytes: '7' }, 'bytes negative': { ...good, bytes: -1 },
      'no ids': { scannedAt: 5, bytes: 7 }, 'ids empty': { ...good, ids: [] }, 'ids an object': { ...good, ids: { 0: 'f_a', length: 1 } }, 'ids a string': { ...good, ids: 'f_a' },
      unsorted: { ...good, ids: ['f_b', 'f_a'] }, repeated: { ...good, ids: ['f_a', 'f_a'] }, 'a backup id': { ...good, ids: ['b_daily_1', 'f_a'] },
      'not a file id': { ...good, ids: ['f_odd_x'] }, 'a prototype name': { ...good, ids: ['__proto__'] }, 'an id that is no string': { ...good, ids: [5] },
    };
    for (const [name, value] of Object.entries(bad)) {
      assert.equal(readCleanup(typeof value === 'string' || value === null ? value : JSON.stringify(value), 5), null, name);
    }
    assert.equal(readCleanup(undefined, 5), null);
  });

  test('the stops and the refusals are frozen lists, in order', () => {
    assert.deepEqual(CLEANUP_STOPS, ['outdated', 'files', 'backups', 'tasks', 'no-list', 'seal', 'marker', 'protected', 'tiles', 'settings']);
    assert.deepEqual(CLEANUP_REFUSALS, ['changed', 'too-early']);
    assert.ok(Object.isFrozen(CLEANUP_STOPS) && Object.isFrozen(CLEANUP_REFUSALS));
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
/** One way to hold `f_x`, each: what is stored, beside a list that is otherwise empty of it. */
const HOLDERS = {
  "a task's icon": { tasks: [item('t_a', { iconId: 'f_x' })] },
  "a task's attachment": { tasks: [item('t_a', { attachments: [{ id: 'f_x', name: 'x', type: '' }] })] },
  "a completed event's attachment": { tasks: [item('t_a', { kind: 'event', completed: true, attachments: [{ id: 'f_x' }] })] },
  'an unknown field of a task': { tasks: [item('t_a', { cover: { file: 'f_x' } })] },
  'an escaped id of a task': { tasks: JSON.stringify([item('t_a', { iconId: 'f_x' })]).replace('f_x', '\\u0066_x') },
  'a saved icon': { local: { 'mp.tiles': JSON.stringify({ icons: ['f_x'] }) } },
  'an escaped saved icon': { local: { 'mp.tiles': '{"icons":["\\u0066_x"]}' } },
  'an unknown field of the tiles': { local: { 'mp.tiles': JSON.stringify({ icons: [], covers: { a: 'f_x' } }) } },
  'the default icon': { local: { 'mp.settings': JSON.stringify({ defaultIconId: 'f_x' }) } },
  'an escaped default icon': { local: { 'mp.settings': '{"defaultIconId":"\\u0066_x"}' } },
  'an unknown field of the settings': { local: { 'mp.settings': JSON.stringify({ wallpaper: 'f_x' }) } },
  'mp.protectedFiles alone': { local: { 'mp.protectedFiles': JSON.stringify(['f_x']) } },
  'a backup': { backups: [rawBackup('daily', NOW - DAY, { fileIds: ['f_x'] })] },
};

describe('findUnused: what is unused', () => {
  test('the look records the unused files, sorted, with their size and the time of its write, and writes nothing else', async () => {
    const r = await rig({ records: [rec('f_two'), rec('f_one'), rec('f_inbackup')], local: { [QUEUE]: 'nope' } });
    during(r, (q) => q.op === 'get' && q.key === 'f_two', () => ({ kind: 'late', afterMs: 3000 }));
    const result = await look(r, 3000);
    assert.deepEqual(result, { status: 'written', count: 2, bytes: 10, scannedAt: NOW + 3000 }, 'the write comes 3 s after the reads');
    assert.deepEqual(stored(r), { scannedAt: NOW + 3000, bytes: 10, ids: ['f_one', 'f_two'] });
    assert.deepEqual(shot(r.w), { ...r.before, [LOOK]: r.w.read(LOOK) }, 'the one key that changed');
    assert.deepEqual(recordWrites(r), []);
    assert.equal(readCleanup(r.w.read(LOOK), Date.now()).ids.length, 2, 'the reader accepts what the look wrote');
  });

  for (const [name, setup] of Object.entries(HOLDERS)) {
    test(`held by ${name}: not found, and the file beside it is`, async () => {
      const r = await rig({ records: [rec('f_x'), rec('f_free')], ...setup });
      assert.equal((await look(r)).count, 1);
      assert.deepEqual(stored(r).ids, ['f_free']);
    });
  }

  test('waiting, due or not: not found; an ill-formed entry makes nothing wait', async () => {
    const queue = [{ id: 'f_wait', notBefore: NOW + HOUR }, { id: 'f_due', notBefore: NOW - HOUR }, { id: 'f_bad', notBefore: 'soon' }, null];
    const r = await rig({ records: [rec('f_wait'), rec('f_due'), rec('f_bad')], local: { [QUEUE]: JSON.stringify(queue) } });
    await look(r);
    assert.deepEqual(stored(r).ids, ['f_bad']);
  });

  test('a record with an addedAt is found from 48 h on; one that is odd or ahead never', async () => {
    const r = await rig({
      records: [
        rec('f_classic'), rec('f_exact', { addedAt: NOW - 2 * DAY }), rec('f_young', { addedAt: NOW - 2 * DAY + 1 }), rec('f_ahead', { addedAt: NOW + 9 * DAY }),
        rec('f_text', { addedAt: String(NOW - 9 * DAY) }), rec('f_null', { addedAt: null }), rec('f_nan', { addedAt: NaN }), rec('f_minus', { addedAt: -Infinity }),
        rec('f_undef', { addedAt: undefined }),
      ],
    });
    await look(r);
    assert.deepEqual(stored(r).ids, ['f_classic', 'f_exact']);
  });

  test('a file that only the preview copy shows is found: the copy is not a holder (decided)', async () => {
    const r = await rig({ records: [rec('f_x')] });
    r.w.fake.seed('mpPreview', 1, [{ name: 'kv', keyPath: 'key' }, { name: 'files', keyPath: 'id' }],
      { kv: [{ key: 'hw.tasks', value: JSON.stringify([item('t_a', { iconId: 'f_x' })]) }], files: [] });
    await look(r);
    assert.deepEqual(stored(r).ids, ['f_x']);
  });

  test('a gone record and one whose read fails are left out; a blob that is none counts 0 bytes', async () => {
    const r = await rig({ records: [rec('f_gone'), rec('f_fails'), rec('f_noblob', { blob: 'text' }), rec('f_ok')] });
    during(r, (q) => q.op === 'get' && q.key === 'f_fails', () => error());
    r.env.files = { ...r.files, get: (id) => (id === 'f_gone' ? Promise.resolve(undefined) : r.files.get(id)) }; // gone since the listing
    assert.deepEqual(await look(r), { status: 'written', count: 2, bytes: 4, scannedAt: NOW });
    assert.deepEqual(stored(r).ids, ['f_noblob', 'f_ok']);
  });

  test('a read that times out ends the look: nothing written, a look stored before stays', async () => {
    for (const before of [{}, { [LOOK]: lookText(['f_a']) }]) {
      const r = await rig({ records: [rec('f_a'), rec('f_b')], local: before });
      during(r, (q) => q.op === 'get' && q.key === 'f_b', () => ({ kind: 'never' }));
      const result = await look(r, OP_DEADLINE_MS);
      assert.deepEqual([result.status, result.cause], ['failed', 'timeout']);
      unchanged(r);
    }
  });

  test('none unused: nothing written without a stored look, and any stored value removed', async () => {
    const none = await rig({ records: [rec('f_inbackup')] });
    assert.deepEqual(await look(none), { status: 'noop', count: 0 });
    unchanged(none);
    assert.equal(none.w.read(LOCK_GEN_KEY), null, 'not even a remove, which would move the lock counter');
    for (const text of [lookText(['f_inbackup']), 'nope', '']) {
      const r = await rig({ records: [rec('f_inbackup')], local: { [LOOK]: text } });
      assert.deepEqual(await look(r), { status: 'noop', count: 0 });
      assert.equal(r.w.read(LOOK), null);
    }
  });

  test('a stored look of any shape is replaced', async () => {
    for (const text of ['nope', lookText(['f_old']), lookText(['f_old'], NOW + 5)]) {
      const r = await rig({ records: [rec('f_x')], local: { [LOOK]: text } });
      await look(r);
      assert.deepEqual(stored(r).ids, ['f_x']);
    }
  });

  test('a write that fails is a failed look with the cause; so is a removal, and a read that throws', async () => {
    const r = await rig({ records: [rec('f_x')], wrap: broken({ set: LOOK }) });
    assert.deepEqual(pick(await look(r)), ['failed', 'full']);
    unchanged(r);
    const gone = await rig({ local: { [LOOK]: lookText(['f_x']) }, wrap: broken({ remove: LOOK }) });
    assert.deepEqual(pick(await look(gone)), ['failed', 'unavailable']);
    for (const key of ['hw.tasks', 'hw.tasksSeal', 'mp.tiles', 'mp.settings', 'mp.protectedFiles', QUEUE]) {
      const t = await rig({ records: [rec('f_x')], wrap: broken({ get: key }) });
      assert.deepEqual(pick(await look(t)), ['failed', 'unavailable'], key);
      unchanged(t, key);
    }
  });
});

const pick = (result) => [result.status, result.cause ?? result.reason];

/** A Storage whose `get`, `set` or `remove` of one key throws. */
function broken({ get, set, remove }) {
  return (st) => ({
    get length() { return st.length; },
    key: (i) => st.key(i),
    getItem(k) {
      if (k === get) throw new Error('no read');
      return st.getItem(k);
    },
    setItem(k, v) {
      if (k === set) throw new DOMException('full', 'QuotaExceededError');
      return st.setItem(k, v);
    },
    removeItem(k) {
      if (k === remove) throw new Error('no remove');
      return st.removeItem(k);
    },
  });
}

// ---------------------------------------------------------------------------------------------------------------------------------
describe('queueUnused: the press', () => {
  test('24 h after the look the files are queued for 24 h more and the look goes; no record is touched', async () => {
    const r = await rig({ records: [rec('f_a'), rec('f_b')], local: { [LOOK]: lookText(['f_a', 'f_b'], NOW - DAY) } });
    assert.deepEqual(await press(r, NOW - DAY), { status: 'written', queued: 2, kept: 0, gone: 0, after: NOW + DAY });
    assert.deepEqual(r.w.queue(), [{ id: 'f_a', notBefore: NOW + DAY }, { id: 'f_b', notBefore: NOW + DAY }]);
    assert.deepEqual(shot(r.w), (({ [LOOK]: _, ...rest }) => ({ ...rest, [QUEUE]: r.w.read(QUEUE) }))(r.before), 'the queue and the look, nothing else');
    assert.deepEqual(recordWrites(r), [], 'files.delete is never called');
    const ops = r.w.origin.log.filter((e) => e.tab !== null && [LOOK, QUEUE].includes(e.key)).map((e) => `${e.op} ${e.key}`);
    assert.deepEqual(ops, [`set ${QUEUE}`, `remove ${LOOK}`], 'the queue first');
  });

  test('one ms under 24 h: too-early, nothing written', async () => {
    const r = await rig({ records: [rec('f_a')], local: { [LOOK]: lookText(['f_a'], NOW - DAY + 1) } });
    assert.deepEqual(await press(r, NOW - DAY + 1), { status: 'refused', reason: 'too-early' });
    unchanged(r);
  });

  test('an outdated tab is told so first, whatever the look is', async () => {
    for (const local of [{}, { [LOOK]: lookText(['f_a'], NOW - 1) }]) {
      const r = await rig({ records: [rec('f_a')], local });
      r.flag();
      assert.deepEqual(await press(r, NOW - 1), { status: 'refused', reason: 'outdated' });
      unchanged(r);
    }
  });

  test('another look than the confirmed one, none, or one that is no look: changed, nothing written', async () => {
    for (const text of [lookText(['f_a'], OLD), null, '', 'nope', lookText(['f_a'], NOW + 1), lookText(['b_daily_1']), lookText(['f_odd_x']), lookText(['__proto__'])]) {
      const r = await rig({ records: [rec('f_a')], local: text === null ? {} : { [LOOK]: text } });
      assert.deepEqual(await press(r, text === lookText(['f_a'], NOW + 1) ? NOW + 1 : OLD - 1), { status: 'refused', reason: 'changed' }, String(text));
      unchanged(r, String(text));
    }
    for (const ids of [['b_daily_1'], ['f_odd_x'], ['__proto__']]) {
      const r = await rig({ records: [rec('f_odd_x')], local: { [LOOK]: lookText(ids) } });
      assert.deepEqual(await press(r, OLD), { status: 'refused', reason: 'changed' });
      unchanged(r, ids[0]);
    }
  });

  for (const [name, setup] of Object.entries(HOLDERS)) {
    test(`taken up since the look by ${name}: kept, the others go`, async () => {
      const r = await rig({ records: [rec('f_x'), rec('f_free')], ...setup, local: { ...setup.local, [LOOK]: lookText(['f_free', 'f_x']) } });
      assert.deepEqual(await press(r, OLD), { status: 'written', queued: 1, kept: 1, gone: 0, after: NOW + DAY });
      assert.deepEqual(queued(r), ['f_free']);
    });
  }

  test('it never adds a file the look did not find; a gone file and a waiting one are counted, not queued', async () => {
    const wait = { id: 'f_wait', notBefore: NOW + 5 };
    const r = await rig({ records: [rec('f_a'), rec('f_new'), rec('f_wait')], local: { [LOOK]: lookText(['f_a', 'f_gone', 'f_wait']), [QUEUE]: JSON.stringify([wait]) } });
    assert.deepEqual(await press(r, OLD), { status: 'written', queued: 1, kept: 0, gone: 2, after: NOW + DAY });
    assert.deepEqual(r.w.queue(), [wait, { id: 'f_a', notBefore: NOW + DAY }]);
  });

  test('nothing left to queue: the look goes all the same, the queue stays byte for byte', async () => {
    const queue = ` [ {"id":"f_wait","notBefore":${NOW + 5}} ] `;
    const cases = {
      held: [['f_x'], { kept: 1, gone: 0 }], waiting: [['f_wait'], { kept: 0, gone: 1 }], gone: [['f_away', 'f_away2'], { kept: 0, gone: 2 }], both: [['f_away', 'f_x'], { kept: 1, gone: 1 }],
    };
    for (const [name, [ids, counts]] of Object.entries(cases)) {
      const r = await rig({ tasks: [item('t_a', { iconId: 'f_x' })], records: [rec('f_x'), rec('f_wait')], local: { [LOOK]: lookText(ids), [QUEUE]: queue } });
      assert.deepEqual(await press(r, OLD), { status: 'noop', ...counts }, name);
      assert.equal(r.w.read(LOOK), null, name);
      assert.equal(r.w.read(QUEUE), queue, name);
      assert.equal(r.w.writesOf(QUEUE).length, 0, name);
    }
  });

  test('an unreadable queue stops nothing and is replaced by the new entries', async () => {
    const r = await rig({ records: [rec('f_a')], local: { [LOOK]: lookText(['f_a']), [QUEUE]: '{"f_a":1}' } });
    assert.equal((await press(r, OLD)).status, 'written');
    assert.deepEqual(r.w.queue(), [{ id: 'f_a', notBefore: NOW + DAY }]);
    assert.equal(warns.length, 1, "queueFileDeletes' one warning");
  });

  test('a queue write that fails: failed, the look stays', async () => {
    const r = await rig({ records: [rec('f_a')], local: { [LOOK]: lookText(['f_a']) }, wrap: broken({ set: QUEUE }) });
    assert.deepEqual(pick(await press(r, OLD)), ['failed', 'full']);
    unchanged(r);
  });

  test('a removal that fails: written all the same; the next press removes the look and adds no second entry', async () => {
    let on = true;
    const r = await rig({
      records: [rec('f_a')], local: { [LOOK]: lookText(['f_a']) },
      wrap: (st) => ({ ...broken({})(st), get length() { return st.length; }, removeItem(k) { if (on && k === LOOK) throw new Error('no'); return st.removeItem(k); } }),
    });
    assert.deepEqual(await press(r, OLD), { status: 'written', queued: 1, kept: 0, gone: 0, after: NOW + DAY });
    assert.equal(r.w.read(LOOK), r.before[LOOK]);
    assert.deepEqual(pick(await press(r, OLD)), ['failed', 'unavailable'], 'nothing queued and the look still there');
    on = false;
    assert.deepEqual(await press(r, OLD), { status: 'noop', kept: 0, gone: 1 });
    assert.equal(r.w.read(LOOK), null);
    assert.deepEqual(queued(r), ['f_a']);
  });

  test('a read that throws: failed, nothing written', async () => {
    for (const key of [LOOK, 'hw.tasks', 'hw.tasksSeal', 'hw.tasksSealBroken', 'mp.tiles', 'mp.settings', 'mp.protectedFiles', QUEUE]) {
      const r = await rig({ records: [rec('f_a')], local: { [LOOK]: lookText(['f_a']) }, wrap: broken({ get: key }) });
      assert.deepEqual(pick(await press(r, OLD)), ['failed', 'unavailable'], key);
      unchanged(r, key);
    }
  });

  test('a caller\'s mistake is a TypeError: a dead token, a wrong env, a scannedAt that is no safe integer', async () => {
    const r = await rig({ local: { [LOOK]: lookText(['f_a']) } });
    await assert.rejects(findUnused({}, r.env), /^TypeError: findUnused: /);
    await assert.rejects(queueUnused({}, r.env, { scannedAt: OLD }), /^TypeError: queueUnused: /);
    for (const options of [undefined, null, {}, { scannedAt: String(OLD) }, { scannedAt: NaN }, { scannedAt: 1.5 }]) {
      await assert.rejects(inLock(r, (held, env) => queueUnused(held, env, options)), /^TypeError: queueUnused: options\.scannedAt /);
    }
    unchanged(r);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
/** Each stop alone, by name: `[reason, apply(r)]`, applied to a profile where both phases would write. */
const BREAKS = {
  outdated: ['outdated', (r) => r.flag()],
  'no file store': ['files', (r) => { r.env.files = null; }],
  'a listing that fails': ['files', (r) => during(r, IN_LISTING[0], () => error(), 2)],
  'a malformed backup record': ['backups', (r) => reseed(r, { ...rawBackup('daily', NOW - DAY), fileIds: ['weird'] })],
  'a backup whose read fails': ['backups', (r) => during(r, IN_BACKUPS[0], () => error())],
  'an unreadable list': ['tasks', (r) => { r.w.set('hw.tasks', '{"a":1}'); r.w.set('hw.tasksSeal', sealOf('{"a":1}')); }],
  'no list': ['no-list', (r) => r.w.set('hw.tasks', null)],
  'an empty string for a list': ['no-list', (r) => r.w.set('hw.tasks', '')],
  'a broken seal': ['seal', (r) => r.w.set('hw.tasksSeal', '2:00000000')],
  'no seal': ['seal', (r) => r.w.set('hw.tasksSeal', null)],
  'a marker of an hour ago': ['marker', (r) => r.w.set('hw.tasksSealBroken', String(NOW - HOUR))],
  'a marker ahead': ['marker', (r) => r.w.set('hw.tasksSealBroken', String(NOW + DAY - 1))],
  'an unreadable protected set': ['protected', (r) => r.w.set('mp.protectedFiles', '{"f_a":1}')],
  'an empty protected set': ['protected', (r) => r.w.set('mp.protectedFiles', '')],
  'unreadable tiles': ['tiles', (r) => r.w.set('mp.tiles', 'nope')],
  'one bad saved icon': ['tiles', (r) => r.w.set('mp.tiles', '{"icons":["weird"]}')],
  'unreadable settings': ['settings', (r) => r.w.set('mp.settings', '[]')],
  'a bad default icon': ['settings', (r) => r.w.set('mp.settings', '{"defaultIconId":5}')],
};

function reseed(r, record) {
  const files = r.w.records().map(([, v]) => v).filter((v) => v.id !== record.id);
  r.w.fake.seed(FILES_DB, 1, [{ name: 'files', keyPath: 'id' }], [...files, record].map((v) => ['files', v]));
}

const PHASES = { look, press: (r, advanceMs) => press(r, OLD, advanceMs) };
const profile = (extra = {}) => ({ records: [rec('f_a')], local: { [LOOK]: lookText(['f_a']) }, ...extra });

describe('the stops, for both phases', () => {
  test('the profile they break lets both phases write', async () => {
    for (const [name, phase] of Object.entries(PHASES)) assert.equal((await phase(await rig(profile()))).status, 'written', name);
  });

  test('every name of CLEANUP_STOPS has a break here', () => {
    assert.deepEqual([...new Set(Object.values(BREAKS).map(([reason]) => reason))], [...CLEANUP_STOPS]);
  });

  for (const [name, [reason, apply]] of Object.entries(BREAKS)) {
    for (const [phaseName, phase] of Object.entries(PHASES)) {
      test(`${phaseName}: ${name} refuses with ${reason} and writes nothing`, async () => {
        const r = await makeBroken(apply);
        assert.deepEqual(await phase(r), { status: 'refused', reason });
        unchanged(r);
      });
    }
  }

  test('two at once: the earlier one of CLEANUP_STOPS is named', async () => {
    const one = Object.values(BREAKS).filter(([reason], i, all) => all.findIndex(([x]) => x === reason) === i);
    let pairs = 0;
    for (let i = 0; i < one.length; i++) {
      for (let j = i + 1; j < one.length; j++) {
        if (one[i][0] === 'tasks' && one[j][0] === 'no-list') continue; // one key can't be both
        for (const phase of Object.values(PHASES)) {
          const r = await makeBroken(one[j][1], one[i][1]);
          assert.deepEqual(await phase(r), { status: 'refused', reason: one[i][0] }, `${one[i][0]} before ${one[j][0]}`);
          unchanged(r);
          pairs++;
        }
      }
    }
    assert.equal(pairs, 88);
  });

  test('a marker a day old, one that is no number, and an unreadable queue stop nothing', async () => {
    for (const local of [{ 'hw.tasksSealBroken': String(NOW - DAY) }, { 'hw.tasksSealBroken': 'soon' }, { 'hw.tasksSealBroken': '' }, { [QUEUE]: 'nope' }]) {
      for (const phase of Object.values(PHASES)) {
        assert.equal((await phase(await rig(profile({ local: { ...profile().local, ...local } })))).status, 'written', JSON.stringify(local));
      }
    }
  });
});

async function makeBroken(...applies) {
  const r = await rig(profile());
  if (applies.some((f) => f === BREAKS['a malformed backup record'][1])) {
    // the record has to be there before the store is opened: a new profile over the seeded one
    const w = storeWorld({ initial: Object.fromEntries(r.w.origin.map), backups: [rec('f_a'), { ...rawBackup('daily', NOW - DAY), fileIds: ['weird'] }] });
    const files = await finish(openFileStore({ mode: 'real', idb: createIdbAdapter({ factory: w.fake.factory() }), preview: null }));
    let flag = false;
    Object.assign(r, { w, files, env: { local: w.tab('A').local, files, outdated: () => flag }, flag: () => { flag = true; }, from: w.fake.log.length });
  }
  for (const f of applies) if (f !== BREAKS['a malformed backup record'][1]) f(r);
  r.before = shot(r.w);
  return r;
}

// ---------------------------------------------------------------------------------------------------------------------------------
describe('what changes while a phase waits for the file store', () => {
  const NEW_LIST = JSON.stringify([item('t_a', { iconId: 'f_a' })]);
  /** Classic's writes: a sealed list that takes f_a up, a 1.0 tab's list with no seal, the marker of a load, the flag. */
  const CHANGES = {
    'the list takes the file up': [(r) => { r.w.set('hw.tasksSeal', sealOf(NEW_LIST)); r.w.set('hw.tasks', NEW_LIST); }, null],
    'the seal breaks': [(r) => r.w.set('hw.tasks', JSON.stringify([item('t_b')])), 'seal'],
    'the marker is set': [(r) => r.w.set('hw.tasksSealBroken', String(NOW)), 'marker'],
    'the tab becomes outdated': [(r) => r.flag(), 'outdated'],
    'a saved icon takes the file up': [(r) => r.w.set('mp.tiles', '{"icons":["f_a"]}'), null],
  };
  for (const [when, [match, nth]] of Object.entries({ "the backups' read": IN_BACKUPS, 'the listing': IN_LISTING })) {
    for (const [change, [apply, reason]] of Object.entries(CHANGES)) {
      for (const [phaseName, phase] of Object.entries(PHASES)) {
        test(`${phaseName}: ${change} during ${when}`, async () => {
          const r = await rig(profile());
          let fired = 0;
          during(r, match, () => { fired++; apply(r); r.before = shot(r.w); }, nth);
          const result = await phase(r);
          assert.equal(fired, 1);
          if (reason !== null) {
            assert.deepEqual(result, { status: 'refused', reason });
            unchanged(r);
          } else {
            assert.deepEqual(result, phaseName === 'look' ? { status: 'noop', count: 0 } : { status: 'noop', kept: 1, gone: 0 });
            assert.equal(r.w.read(QUEUE), null, 'nothing queued');
            assert.equal(r.w.read(LOOK), null);
          }
        });
      }
    }

    for (const [phaseName, phase] of Object.entries(PHASES)) {
      test(`${phaseName}: the token dies during ${when}: failed lock, nothing written`, async () => {
        const r = await rig(profile());
        await lostDuring(r, phaseName, match, nth);
      });
    }
  }

  /** Start the phase in a hold that ends while the picked request is on its way. */
  async function lostDuring(r, phaseName, match, nth) {
    during(r, match, () => ({ kind: 'late', afterMs: 500 }), nth);
    let inner;
    await finish(withTasksLock(async (held) => {
      inner = phaseName === 'look' ? findUnused(held, r.env) : queueUnused(held, r.env, { scannedAt: OLD });
      for (let i = 0; i < 12; i++) await settle(0);
    }, { mode: 'real', local: r.env.local }));
    assert.deepEqual(await finish(inner, 500), { status: 'failed', cause: 'lock' });
    unchanged(r);
  }

  test('the look: the token dies, or the tab becomes outdated, while a file is read: nothing written', async () => {
    const reads = [(q) => q.op === 'get' && q.key === 'f_a', 1];
    const lost = await rig(profile());
    await lostDuring(lost, 'look', ...reads);
    const late = await rig(profile());
    during(late, reads[0], () => late.flag());
    assert.deepEqual(await look(late), { status: 'refused', reason: 'outdated' });
    unchanged(late);
  });

  test('the look: a token that died during a failing listing gives lock, not files; one that dies at the first file reads no second', async () => {
    const r = await rig(profile());
    during(r, IN_LISTING[0], () => error(), 2);
    let inner;
    await finish(withTasksLock((held) => { inner = findUnused(held, r.env); }, { mode: 'real', local: r.env.local })); // the hold ends at once
    assert.deepEqual(await finish(inner), { status: 'failed', cause: 'lock' });
    unchanged(r);
    const two = await rig(profile({ records: [rec('f_a'), rec('f_b')] }));
    await lostDuring(two, 'look', (q) => q.op === 'get' && q.key === 'f_a', 1);
    assert.equal(two.w.fake.log.some((e) => e.keys?.includes('f_b')), false);
  });

  test('the look: the token dies while the last file\'s read fails', async () => {
    const r = await rig(profile());
    const real = r.files.get;
    r.env.files = { ...r.files, async get(id) { if (id !== 'f_a') return real(id); await new Promise((res) => { setTimeout(res, 500); }); throw new Error('x'); } };
    await lostDuring(r, 'look', () => false, 1);
  });

  test('the press asks for nothing after its first read: the queue is written in the task of the reads', async () => {
    let armed = false;
    const marks = [];
    const r = await rig(profile({
      wrap: (st) => ({
        ...broken({})(st),
        get length() { return st.length; },
        getItem(k) {
          if (armed && k === LOOK) {
            armed = false;
            queueMicrotask(() => marks.push('microtask'));
          }
          return st.getItem(k);
        },
        setItem(k, v) { if (k === QUEUE) marks.push('queue'); return st.setItem(k, v); },
        removeItem(k) { if (k === LOOK) marks.push('removed'); return st.removeItem(k); },
      }),
    }));
    armed = true;
    assert.equal((await press(r, OLD)).status, 'written');
    assert.deepEqual(marks, ['queue', 'removed', 'microtask']);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('from the look to the end', () => {
  const maintain = (r) => finish(runFileMaintenance(r.env, { mode: 'real' }), 0);
  const ids = (r) => r.w.records().map(([k]) => k).filter((k) => k.startsWith('f_')).sort();
  const sealed = (r, list) => {
    const raw = JSON.stringify(list);
    r.w.set('hw.tasksSeal', sealOf(raw));
    r.w.set('hw.tasks', raw);
  };

  test('a day, the press, a day: the unused file goes, one taken up again after the press stays', async () => {
    const r = await rig({ records: [rec('f_free'), rec('f_again'), rec('f_inbackup')] });
    const { scannedAt } = await look(r);
    await settle(DAY, DAY);
    assert.equal((await press(r, scannedAt)).queued, 2);
    await maintain(r);
    assert.deepEqual(ids(r), ['f_again', 'f_free', 'f_inbackup'], 'nothing goes at the press');
    sealed(r, [item('t_a', { attachments: [{ id: 'f_again', name: 'x', type: '' }] })]);
    await settle(DAY - 1, DAY);
    await maintain(r);
    assert.deepEqual(ids(r), ['f_again', 'f_free', 'f_inbackup'], 'one ms early');
    await settle(1);
    const { process } = await maintain(r);
    assert.deepEqual([process.deleted, process.stopped], [['f_free'], null]);
    assert.deepEqual(ids(r), ['f_again', 'f_inbackup']);
    assert.deepEqual(r.w.queue(), []);
  });

  test("the same end with classic's own processor, for a file that a new saved icon took up", async () => {
    const r = await rig({ records: [rec('f_free'), rec('f_tile')] });
    const { scannedAt } = await look(r);
    await settle(DAY, DAY);
    await press(r, scannedAt);
    // the new app saves a tile: protected first, then written (store.js' keyInLock)
    await inLock(r, async (held, env) => {
      assert.equal(protectFiles(held, env, ['f_tile']).status, 'written');
      env.local.set('mp.tiles', '{"icons":["f_tile"]}');
      return recomputeProtected(held, env);
    });
    await settle(DAY, DAY);
    const deleted = [];
    const s = loadStore({
      local: Object.fromEntries(r.w.origin.map),
      globals: { Date, openDB: async () => {}, deleteFileById: async (id) => { deleted.push(id); } },
    });
    const utils = stripComments(fs.readFileSync(classicPath('js', 'utils.js'), 'utf8')); // its comments hold braces
    for (const name of ['dueDeletesMayRead', 'readQueueForRun']) s.run(functionSourceOf(utils, name));
    s.run(`async ${functionSourceOf(utils, 'runDueDeletes')}`);
    await finish(s.run('runDueDeletes()'));
    assert.deepEqual(deleted, ['f_free']);
    assert.equal(s.storage.map.get(QUEUE), '[]');
  });

  test('the processor reads the stored seal again for each file: a seal that breaks between two deletes stops it', async () => {
    const queue = [{ id: 'f_a', notBefore: NOW - 1 }, { id: 'f_b', notBefore: NOW - 1 }];
    const r = await rig({ records: [rec('f_a'), rec('f_b')], local: { [QUEUE]: JSON.stringify(queue) } });
    during(r, (q) => q.op === 'delete', () => r.w.set('hw.tasksSeal', '1:00000000'));
    const { process } = await maintain(r);
    assert.deepEqual([process.deleted, process.stopped], [['f_a'], 'seal']);
    assert.deepEqual(ids(r), ['f_b']);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('cleanupInfo: what the Data tab shows', () => {
  const info = (r, advanceMs = 0) => finish(cleanupInfo(r.env), advanceMs);
  const Q = (...entries) => JSON.stringify(entries.map(([id, notBefore]) => ({ id, notBefore })));
  const waitingRig = (extra = {}) => rig({ records: [rec('f_w1'), rec('f_w22')], ...extra, local: { [QUEUE]: Q(['f_w1', NOW + 5], ['f_w22', NOW + HOUR]), ...extra.local } });
  const WAITING = { count: 2, bytes: 9, after: NOW + HOUR };

  test('nothing waiting, nothing found', async () => {
    const r = await rig();
    assert.deepEqual(await info(r), { waiting: { count: 0, bytes: 0, after: null }, found: null, reason: null });
    unchanged(r);
  });

  test('waiting: the distinct ids that have a record and that nothing holds, their size and the latest date; it writes nothing and takes no lock', async () => {
    const r = await waitingRig({
      tasks: [item('t_a', { iconId: 'f_held' })],
      records: [rec('f_w1'), rec('f_w22'), rec('f_held'), rec('f_free')],
      local: { [QUEUE]: Q(['f_w1', NOW + 9], ['f_w1', NOW + 5], ['f_w22', NOW - 5], ['f_held', NOW + DAY], ['f_nofile', NOW + DAY], ['b_daily_1', NOW + DAY]) },
    });
    let release;
    const hold = withTasksLock(() => new Promise((res) => { release = res; }));
    await settle(0);
    assert.deepEqual(await info(r), { waiting: { count: 2, bytes: 9, after: NOW + 9 }, found: null, reason: null });
    release();
    await finish(hold);
    assert.deepEqual(Object.fromEntries(r.w.origin.map), r.before, 'not even the lock counter');
    assert.deepEqual(recordWrites(r), []);
  });

  test('a file held only by its text in an unknown field is counted out, as it is held for the cleanup', async () => {
    const r = await waitingRig({ local: { 'mp.settings': '{"cover":"f_w22"}' } });
    assert.deepEqual((await info(r)).waiting, { count: 1, bytes: 4, after: NOW + 5 });
  });

  test('found: from the stored look alone, beside any reason; no look is null', async () => {
    const found = { count: 2, bytes: 100, scannedAt: OLD, readyAt: OLD + DAY };
    const r = await waitingRig({ local: { [LOOK]: lookText(['f_a', 'f_b']) } });
    assert.deepEqual(await info(r), { waiting: WAITING, found, reason: null });
    for (const [name, [reason, apply]] of Object.entries(BREAKS)) {
      if (name === 'a malformed backup record') continue;
      const b = await waitingRig({ local: { [LOOK]: lookText(['f_a', 'f_b']) } });
      apply(b);
      const got = await info(b);
      assert.deepEqual([got.found, got.reason], [found, reason], name);
    }
    for (const text of ['nope', lookText(['f_a'], NOW + 1)]) assert.equal((await info(await waitingRig({ local: { [LOOK]: text } }))).found, null);
  });

  test('waiting is null, with the reason files, without a store, with a listing that fails or times out and with a key that can\'t be read', async () => {
    const none = await waitingRig();
    none.env.files = null;
    assert.deepEqual(await info(none), { waiting: null, found: null, reason: 'files' });
    for (const [rule, ms] of [[error(), 0], [{ kind: 'never' }, OP_DEADLINE_MS]]) {
      const r = await waitingRig();
      during(r, IN_LISTING[0], () => rule, 2);
      assert.deepEqual(await info(r, ms), { waiting: null, found: null, reason: 'files' });
    }
    for (const key of ['hw.tasks', 'hw.tasksSeal', 'hw.tasksSealBroken', 'mp.protectedFiles', 'mp.tiles', 'mp.settings', QUEUE, LOOK]) {
      const r = await waitingRig({ wrap: broken({ get: key }) });
      assert.deepEqual(await info(r), { waiting: null, found: null, reason: 'files' }, key);
    }
  });

  test('after is null for each stop of the processor, behind outdated too, and stays for no-list and outdated alone', async () => {
    for (const [name, [reason, apply]] of Object.entries(BREAKS)) {
      if (reason === 'files' || name === 'a malformed backup record') continue;
      const r = await waitingRig();
      apply(r);
      const own = reason === 'outdated' || reason === 'no-list';
      assert.deepEqual(await info(r), { waiting: { ...WAITING, after: own ? WAITING.after : null }, found: null, reason }, name);
      if (reason === 'outdated') continue;
      const b = await waitingRig();
      apply(b);
      b.flag();
      assert.deepEqual(await info(b), { waiting: { ...WAITING, after: own ? WAITING.after : null }, found: null, reason: 'outdated' }, `${name}, outdated`);
    }
    // behind no-list, a stop of the processor still counts
    const r = await waitingRig();
    r.w.set('hw.tasks', null);
    r.w.set('mp.tiles', 'nope');
    assert.deepEqual(await info(r), { waiting: { ...WAITING, after: null }, found: null, reason: 'no-list' });
  });

  test('with an incomplete holder the ids that a readable one names are still counted out', async () => {
    const r = await waitingRig({ local: { 'mp.settings': '{"defaultIconId":"f_w1"}', 'mp.tiles': 'nope' } });
    assert.deepEqual(await info(r), { waiting: { count: 1, bytes: 5, after: null }, found: null, reason: 'tiles' });
    const p = await waitingRig({ local: { 'mp.protectedFiles': '{"f_w1":"f_w22"}' } });
    assert.equal((await info(p)).waiting.count, 2, 'an unreadable protected set names none');
  });

  test('sizes: a gone record is left out with its date, a failing one counts 0 bytes, a timeout gives null', async () => {
    const gone = await waitingRig();
    gone.env.files = { ...gone.files, get: (id) => (id === 'f_w22' ? Promise.resolve(undefined) : gone.files.get(id)) };
    assert.deepEqual((await info(gone)).waiting, { count: 1, bytes: 4, after: NOW + 5 });
    const fails = await waitingRig();
    during(fails, (q) => q.op === 'get' && q.key === 'f_w22', () => error());
    assert.deepEqual((await info(fails)).waiting, { ...WAITING, bytes: 4 });
    const slow = await waitingRig();
    during(slow, (q) => q.op === 'get' && q.key === 'f_w1', () => ({ kind: 'never' }));
    assert.deepEqual((await info(slow, OP_DEADLINE_MS)).waiting, { ...WAITING, bytes: null });
  });

  test('an unreadable queue counts as empty', async () => {
    const r = await waitingRig({ local: { [QUEUE]: 'nope' } });
    assert.deepEqual(await info(r), { waiting: { count: 0, bytes: 0, after: null }, found: null, reason: null });
  });
});
