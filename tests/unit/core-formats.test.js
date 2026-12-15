// tests/unit/core-formats.test.js (v1.2.2, brief items 14, 15 and the "Tests" list): the roadmap section 4.12 rows this version writes, pinned
// with VALUES WRITTEN OUT here (never computed from the module under test), so a field added, renamed or reordered by a later version fails
// a test that says which frozen format moved:
//
//   - an `f_` file record: `{ id, blob, name, type }` (classic's) plus `addedAt` (v2's), in that key order;
//   - a queue entry of `mp.pendingDeletes`: exactly `['id', 'notBefore']`, `notBefore` = now + 24 h;
//   - `mp.protectedFiles`: a JSON array of file ids, sorted and unique, no whitespace;
//   - a backup record (section 4.9): `{ id, blob, name, type, kind, createdAt, app, build, size, fileIds }` plus `addedAt`, and the blob's
//     top-level keys `format, version, kind, createdAt, app, build, keys`;
//   - the tables: `BACKUP_KINDS`, `RETENTION`, `HOLDERS`, `DB_LAYOUTS.mpPreview`, `DELETE_DELAY_MS`.
//
// v1.2.3 (brief item 25) adds the store's formats, also written out: "Export raw data"'s file (its text and its name), `mp.sealBrokenHandled` (the
// marker's raw string byte for byte), the seal the store writes (equal to tests/helpers/seal.js's `sealOf`), the store's constants, and the
// fresh-read guard's counter `mp.lockGen` (16 decimal digits) with the receipt lock `mp.tasks.gen:<those digits>`.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): add a field to a queue entry (v1.2.2);
// a raw export written with a 4-space indent; `mp.sealBrokenHandled` written with a trimmed or parsed marker; a changed constant; a counter
// of 15 digits.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { createFakeIndexedDB } from '../helpers/fake-indexeddb.js';
import { createFakeOrigin } from '../helpers/fake-storage.js';
import { sealOf, sealedLocal } from '../helpers/seal.js';
import { finish as worldFinish, item, settle, storeWorld } from '../helpers/store-world.js';
import {
  DB_LAYOUTS, FILES_DB, FRESH_READ_MS, LOCK_GEN_KEY, LOCK_RECEIPT_PREFIX, PREVIEW_DB, createIdbAdapter, createLocalAdapter, withTasksLock,
} from '../../src/core/adapters.js';
import { BACKUP_KINDS, RETENTION, createBackup } from '../../src/core/backups.js';
import { openFileStore } from '../../src/core/db.js';
import { DELETE_DELAY_MS, HOLDERS, protectFiles, queueFileDeletes } from '../../src/core/refs.js';
import { PLACE_IDS_MAX } from '../../src/core/schema.js';
import {
  BUSY_AFTER_MS, FOREIGN_SEALS_MAX, GROUP_KEYS, INLINE_CAUSE_ORDER, LOCK_WAIT_MS, RAW_EXPORT_KEYS, SEAL_REREAD_MS, SHADOW_DEBOUNCE_MS, rawExportOf,
} from '../../src/core/store.js';

const NOW = 1_800_000_000_000;

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW }));
afterEach(() => mock.timers.reset());

const flush = () => new Promise((r) => setImmediate(r));

/** Let a promise that waits on the fake's timers and microtasks end (the mocked clock is advanced only for a call that needs it). */
async function finish(promise) {
  let state = 'pending';
  let value;
  let error;
  promise.then((v) => { state = 'resolved'; value = v; }, (e) => { state = 'rejected'; error = e; });
  for (let i = 0; i < 60 && state === 'pending'; i++) {
    await flush();
    mock.timers.tick(0);
  }
  if (state === 'pending') assert.fail('the call is still pending');
  if (state === 'rejected') throw error;
  return value;
}

/** One origin, one fake IndexedDB and one tab with the real adapters. */
async function tab(initial = {}) {
  const origin = createFakeOrigin({ initial });
  const fake = createFakeIndexedDB();
  const t = origin.tab('A');
  const local = createLocalAdapter({ storage: t.storage, events: t.events });
  const files = await finish(openFileStore({ mode: 'real', idb: createIdbAdapter({ factory: fake.factory() }), preview: null }));
  return { origin, fake, env: { local, files } };
}

const storedRecord = (t, id) => t.fake.records(FILES_DB, 'files').find(([k]) => k === id)?.[1];

describe('an f_ file record (classic\'s four fields, then addedAt)', () => {
  test('putFile writes exactly id, blob, name, type, addedAt in that key order, with addedAt the time of the put', async () => {
    const t = await tab();
    await finish(t.env.files.putFile({ id: 'f_fmt1', blob: new Blob(['bytes'], { type: 'text/plain' }), name: 'note.txt', type: 'text/plain' }));
    const rec = storedRecord(t, 'f_fmt1');
    assert.deepEqual(Object.keys(rec), ['id', 'blob', 'name', 'type', 'addedAt']);
    assert.equal(rec.id, 'f_fmt1');
    assert.equal(rec.name, 'note.txt');
    assert.equal(rec.type, 'text/plain');
    assert.equal(rec.addedAt, NOW);
    assert.equal(await rec.blob.text(), 'bytes');
  });
});

describe('a queue entry of mp.pendingDeletes', () => {
  test('queueFileDeletes writes entries of exactly id and notBefore (now + 24 h), the whole value is this JSON text', async () => {
    const t = await tab();
    await finish(withTasksLock((held) => queueFileDeletes(held, t.env, ['f_fmt1', 'f_fmt2'])));
    const raw = t.origin.map.get('mp.pendingDeletes');
    assert.equal(raw, '[{"id":"f_fmt1","notBefore":1800086400000},{"id":"f_fmt2","notBefore":1800086400000}]');
    for (const entry of JSON.parse(raw)) assert.deepEqual(Object.keys(entry), ['id', 'notBefore']);
  });

  test('an entry already in the queue is kept byte for byte and a new one is appended after it', async () => {
    const t = await tab({ 'mp.pendingDeletes': '[{"id":"f_old","notBefore":5}]' });
    await finish(withTasksLock((held) => queueFileDeletes(held, t.env, ['f_fmt1'])));
    assert.equal(t.origin.map.get('mp.pendingDeletes'), '[{"id":"f_old","notBefore":5},{"id":"f_fmt1","notBefore":1800086400000}]');
  });
});

describe('mp.protectedFiles', () => {
  test('a sorted, unique JSON array of file ids with no whitespace; a non-file id is left out', async () => {
    const t = await tab();
    await finish(withTasksLock((held) => protectFiles(held, t.env, ['f_b', 'f_a', 'f_b', 'b_daily_1', 'x'])));
    assert.equal(t.origin.map.get('mp.protectedFiles'), '["f_a","f_b"]');
    await finish(withTasksLock((held) => protectFiles(held, t.env, ['f_c', 'f_a'])));
    assert.equal(t.origin.map.get('mp.protectedFiles'), '["f_a","f_b","f_c"]');
  });
});

describe('a backup record and its blob (section 4.9)', () => {
  const list = [{ id: 't_1', title: 'one', iconId: 'f_icon', attachments: [{ id: 'f_att', name: 'a.txt', type: 'text/plain' }] }];

  test('the record has the section 4.9 fields in that order, then addedAt; the blob has the format\'s top-level keys', async () => {
    const t = await tab({ ...sealedLocal(list), 'hw.sort': 'manual' });
    const result = await finish(withTasksLock((held) => createBackup(held, t.env, { kind: 'daily', app: '1.2.2', build: 'fmt-build' })));
    assert.equal(result.status, 'written');
    assert.equal(result.id, 'b_daily_1800000000000');
    const rec = storedRecord(t, 'b_daily_1800000000000');
    assert.deepEqual(Object.keys(rec), ['id', 'blob', 'name', 'type', 'kind', 'createdAt', 'app', 'build', 'size', 'fileIds', 'addedAt']);
    assert.equal(rec.type, 'application/json');
    assert.equal(rec.kind, 'daily');
    assert.equal(rec.createdAt, NOW);
    assert.equal(rec.app, '1.2.2');
    assert.equal(rec.build, 'fmt-build');
    assert.equal(rec.size, rec.blob.size);
    assert.deepEqual(rec.fileIds, ['f_att', 'f_icon']);
    assert.equal(rec.addedAt, NOW);
    assert.match(rec.name, /^todo-backup-daily-\d{4}-\d{2}-\d{2}\.json$/);

    const text = await rec.blob.text();
    const parsed = JSON.parse(text);
    assert.deepEqual(Object.keys(parsed), ['format', 'version', 'kind', 'createdAt', 'app', 'build', 'keys']);
    assert.equal(parsed.format, 'mp-backup');
    assert.equal(parsed.version, 1);
    assert.equal(parsed.kind, 'daily');
    assert.equal(parsed.createdAt, NOW);
    assert.equal(parsed.app, '1.2.2');
    assert.equal(parsed.build, 'fmt-build');
    assert.deepEqual(Object.keys(parsed.keys), ['hw.sort', 'hw.tasks', 'hw.tasksSeal']); // in sorted order, each a raw string
    assert.equal(parsed.keys['hw.sort'], 'manual');
  });

  test('its fileIds are protected: mp.protectedFiles holds them after the create', async () => {
    const t = await tab(sealedLocal(list));
    await finish(withTasksLock((held) => createBackup(held, t.env, { kind: 'shadow', app: '1.2.2', build: 'fmt-build' })));
    assert.equal(t.origin.map.get('mp.protectedFiles'), '["f_att","f_icon"]');
  });
});

describe('the frozen tables', () => {
  test('BACKUP_KINDS (section 4.9), in order', () => {
    assert.deepEqual([...BACKUP_KINDS], ['pre2', 'prerelease', 'daily', 'preimport', 'prerestore', 'foreign', 'shadow']);
  });

  test('RETENTION, deep-equal to the written-out value of the brief\'s item 14, with every row frozen', () => {
    assert.deepEqual(RETENTION, {
      pre2: { keepAll: true },
      prerelease: { newest: 3, withinMs: 2_592_000_000 },
      daily: { newest: 3 },
      preimport: { newest: 3 },
      prerestore: { newest: 3 },
      foreign: { newest: 3 },
      shadow: { newest: 1 },
    });
    assert.ok(Object.isFrozen(RETENTION));
    for (const row of Object.values(RETENTION)) assert.ok(Object.isFrozen(row));
  });

  test('HOLDERS: a new holder needs a section 9 decision and must be visible to the rollback floor\'s refs.js (section 4.8)', () => {
    assert.deepEqual([...HOLDERS], ['hw.tasks', 'mp.tiles.icons', 'mp.settings.defaultIconId', 'b_.fileIds']);
    assert.ok(Object.isFrozen(HOLDERS));
  });

  test('DB_LAYOUTS.mpPreview: kv (keyPath key) then files (keyPath id); classic\'s database is the one store files (keyPath id)', () => {
    assert.equal(PREVIEW_DB, 'mpPreview');
    assert.deepEqual(DB_LAYOUTS.mpPreview, [{ name: 'kv', keyPath: 'key' }, { name: 'files', keyPath: 'id' }]);
    assert.equal(FILES_DB, 'masterProcrastinator');
    assert.deepEqual(DB_LAYOUTS.masterProcrastinator, [{ name: 'files', keyPath: 'id' }]);
    assert.deepEqual(Object.keys(DB_LAYOUTS), ['masterProcrastinator', 'mpPreview']);
  });

  test('DELETE_DELAY_MS is 24 hours in milliseconds (decision D19)', () => {
    assert.equal(DELETE_DELAY_MS, 86_400_000);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// v1.2.3: the store's formats (brief item 25)
// ---------------------------------------------------------------------------------------------------------------------------------

describe('the store: the seal it writes and the fresh-read guard\'s counter (brief item 22a, item 25)', () => {
  const L0 = JSON.stringify([item('t_a', { title: 'a' }), item('t_b', { title: 'b' })]);

  // This test must stay the first of the file that writes through a store: a Node process's first publishing hold writes the counter 1, and
  // nothing above it (the queue and protected-file cases take the lock without `local`) publishes one.
  test('after a store\'s first write mp.lockGen is 16 digits (the first publishing hold writes 0000000000000001) and that receipt is held; the seal is sealOf of the list string', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = w.tab('A');
    try {
      await worldFinish(a.store.load(), 400);
      const result = await worldFinish(a.store.updateItem('t_a', { title: 'edited' }));
      assert.equal(result.status, 'written');
      const list = w.read('hw.tasks');
      assert.equal(JSON.parse(list)[0].title, 'edited');
      assert.equal(w.read('hw.tasksSeal'), sealOf(list), 'the seal is tests/helpers/seal.js\'s sealOf of the exact stored string');
      assert.match(w.read('hw.tasksSeal'), /^\d+:[0-9a-f]{8}$/);
      const counter = w.read('mp.lockGen');
      assert.match(counter, /^[0-9]{16}$/);
      assert.equal(counter, '0000000000000001');
      assert.equal(w.origin.log.at(-1).key, 'mp.lockGen', 'the counter is the hold\'s last write');
      const held = (await navigator.locks.query()).held.map((l) => l.name);
      assert.ok(held.includes(`mp.tasks.gen:${counter}`), 'the receipt is mp.tasks.gen: plus the counter\'s digits');
    } finally {
      await worldFinish(a.store.close(), 120000);
    }
  });

  test('the names and the limit of the guard, written out', () => {
    assert.equal(LOCK_GEN_KEY, 'mp.lockGen');
    assert.equal(LOCK_RECEIPT_PREFIX, 'mp.tasks.gen:');
    assert.equal(FRESH_READ_MS, 10000);
  });
});

describe('"Export raw data" (roadmap section 4.12, brief item 18): the file, written out', () => {
  const NOW_RAW = Date.UTC(2026, 11, 15, 23, 30);
  const TEXT = '{\n  "rawExport": 1,\n  "exportedAt": "2026-12-15T23:30:00.000Z",\n  "keys": {\n    "hw.tasks": "{\\"a\\":1}",\n    "mp.tiles": "nope"\n  }\n}';

  test('an unreadable hw.tasks and a malformed mp.tiles give exactly this text (2-space indent, the keys in order) and this name, from the store and from rawExportOf', async () => {
    const w = storeWorld({ initial: { 'hw.tasks': '{"a":1}', 'mp.tiles': 'nope' } });
    const a = w.tab('A');
    try {
      await worldFinish(a.store.load(), 400);
      const ex = a.store.rawExport({ now: NOW_RAW });
      assert.equal(ex.name, 'master-procrastinator-raw-2026-12-15.json');
      assert.equal(ex.text, TEXT);
      assert.deepEqual(ex, rawExportOf((key) => w.read(key), NOW_RAW));
    } finally {
      await worldFinish(a.store.close(), 120000);
    }
  });

  test('the written-out text is what JSON.parse reads back: the raw strings of the two keys, byte for byte', () => {
    assert.deepEqual(JSON.parse(TEXT), { rawExport: 1, exportedAt: '2026-12-15T23:30:00.000Z', keys: { 'hw.tasks': '{"a":1}', 'mp.tiles': 'nope' } });
  });
});

describe('mp.sealBrokenHandled holds the marker\'s raw string byte for byte (roadmap section 4.5, brief item 10)', () => {
  const L0 = JSON.stringify([item('t_a', { title: 'a' })]);
  const L1 = JSON.stringify([item('t_a', { title: 'a changed by an old tab' })]);

  for (const marker of ['1765000000000', 'x']) {
    test(`a marker ${JSON.stringify(marker)} that appears with an old tab's write is recorded as it is, beside one foreign backup`, async () => {
      const w = storeWorld({ initial: sealedLocal(L0) });
      const a = w.tab('A');
      try {
        await worldFinish(a.store.load(), 400);
        w.origin.write('hw.tasks', L1); // an old tab: no seal event, the stored seal is now stale
        w.origin.write('hw.tasksSealBroken', marker);
        await settle(400);
        assert.equal(w.backupKeys().filter((k) => k.startsWith('b_foreign_')).length, 1, 'the response backed the previous list up');
        assert.equal(w.read('mp.sealBrokenHandled'), marker);
        assert.equal(w.read('hw.tasksSealBroken'), marker, 'the marker itself is left as classic wrote it');
        assert.equal(a.store.tasks().raw, L1);
        assert.equal(w.read('hw.tasksSeal'), sealOf(L1), 'and the store put the seal of the list it adopted');
      } finally {
        await worldFinish(a.store.close(), 120000);
      }
    });
  }
});

describe('the store\'s constants, written out (a change says why in its progress file)', () => {
  test('timing and counts', () => {
    assert.equal(BUSY_AFTER_MS, 1000);
    assert.equal(LOCK_WAIT_MS, 20000);
    assert.equal(SEAL_REREAD_MS, 250);
    assert.equal(SHADOW_DEBOUNCE_MS, 5000);
    assert.equal(FOREIGN_SEALS_MAX, 100);
    assert.equal(PLACE_IDS_MAX, 50);
  });

  test('GROUP_KEYS, RAW_EXPORT_KEYS and INLINE_CAUSE_ORDER, in order and frozen', () => {
    assert.deepEqual([...GROUP_KEYS], ['hw.mp_custom_themes_v1', 'mp.settings', 'mp.tiles']);
    assert.deepEqual([...RAW_EXPORT_KEYS], ['hw.tasks', 'hw.mp_custom_themes_v1', 'mp.settings', 'mp.tiles']);
    assert.deepEqual([...INLINE_CAUSE_ORDER], ['full', 'unavailable', 'unreadable']);
    for (const list of [GROUP_KEYS, RAW_EXPORT_KEYS, INLINE_CAUSE_ORDER]) assert.ok(Object.isFrozen(list));
  });
});
