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
// v1.2.4 (brief item 25) adds the first-load formats, written out: after a switch-over load at `Date.UTC(2026, 11, 15, 12, 0)`, `hw.schema` is
// exactly `'2'`, `mp.lastBackupBuild` and `mp.lastBackupVersion` are the build and app strings byte for byte, the `pre2` record's id is
// `b_pre2_1797336000000` and its name `todo-backup-pre2-<local date>.json`; a roll-off writes `mp.lastRollOff` exactly
// `{"build":"test-build","date":1797336000000}`; a moved attachment entry is exactly `{"id":"f_...","name":...,"type":...}` in that key order and
// a moved icon leaves `iconId` and no `iconDataURL`, `iconName` or `iconType`; and `SCHEMA`, `FIRST_LOAD_KINDS` and `ROLL_OFF_KINDS` are written out.
//
// v1.2.5 (brief item 24) adds the formats of src/core/io.js, written out at the same instant (`Date.UTC(2026, 11, 15, 12, 0)`; local dates through this
// file's own helper): the export v2 file of a written-out profile byte for byte (2-space JSON; the members in the order `format, version, app, exportedAt,
// tasks, tiles, defaults, themes, settings`; `iconId` beside `iconDataURL`; an attachment `{ name, type, dataURL }`), its name `todo-list-<local date>.json`, the same
// file with "Include attachments" off (the markers), a backup's export name, a conflict copy (`id`, `title` with ' (imported)' and `importedFrom` in their
// places), a theme copy's id and name, an imported attachment exactly `{"id":...,"name":...,"type":...}` with its stored type, and the constants `EXPORT_FORMAT`,
// `EXPORT_VERSION`, `IMPORTED_SUFFIX`, `TASKS_SIZE_LIMIT`, `GROUP_SIZE_LIMIT`, `THEME_VALUE_MAX` and `STORAGE_DEADLINE_MS`. Each assertion's message names the format that moved.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): add a field to a queue entry (v1.2.2);
// a raw export written with a 4-space indent; `mp.sealBrokenHandled` written with a trimmed or parsed marker; a changed constant; a counter
// of 15 digits. v1.2.4's: `hw.schema` written as `'3'`, the roll-off record written with the `date` as a string, a moved attachment entry written
// with its keys in another order (schema.js's normalizeAttachments), and `FIRST_LOAD_KINDS` with a fourth kind. v1.2.5's: the export's members in another
// order (io.js's exportDataIn), and one field of each of the other formats changed (the conflict copy's `importedFrom` key, the theme copy's name suffix, the
// imported attachment's key order). v1.3.3's (brief item 2): the seen keys written out (`mp.welcomed` `'1'`, `mp.lastSeenVersion` the given version's text);
// the version written as `v1.3.3`, `mp.welcomed` written as `'true'` and the two written in the other order each fail the last describe.
// v1.3.6's (brief item 1): the duplicate's title suffix `' (copy)'` (`'(copy)'` for a title that is not a string) and `SORT_SEED_KEY` written out; the
// suffix changed to ` (Copy)` or `-copy` and the empty-title case written as `'(copy)'` each fail the last describe.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { createFakeIndexedDB } from '../helpers/fake-indexeddb.js';
import { createFakeOrigin } from '../helpers/fake-storage.js';
import { sealOf, sealedLocal } from '../helpers/seal.js';
import { finish as worldFinish, item, rawBackup, settle, storeWorld } from '../helpers/store-world.js';
import {
  DB_LAYOUTS, FILES_DB, FRESH_READ_MS, LOCK_GEN_KEY, LOCK_RECEIPT_PREFIX, PREVIEW_DB, createIdbAdapter, createLocalAdapter, withTasksLock,
} from '../../src/core/adapters.js';
import { BACKUP_KINDS, RETENTION, createBackup } from '../../src/core/backups.js';
import { openFileStore } from '../../src/core/db.js';
import { DELETE_DELAY_MS, HOLDERS, protectFiles, queueFileDeletes } from '../../src/core/refs.js';
import { moveInlineFiles } from '../../src/core/inline.js';
import { ALIGN_BUDGET_CELLS, EXPORT_FORMAT, EXPORT_VERSION, GROUP_SIZE_LIMIT, IMPORTED_SUFFIX, TASKS_SIZE_LIMIT, createIO } from '../../src/core/io.js';
import { STORAGE_DEADLINE_MS } from '../../src/core/storage.js';
import { THEME_VALUE_MAX } from '../../src/core/themeschema.js';
import { FIRST_LOAD_KINDS, ROLL_OFF_KINDS, SCHEMA, createFirstLoad } from '../../src/core/migrate.js';
import { KEYS, PLACE_IDS_MAX, SORTS, SORT_SEED_KEY } from '../../src/core/schema.js';
import {
  BUSY_AFTER_MS, FOREIGN_SEALS_MAX, GROUP_KEYS, INLINE_CAUSE_ORDER, LOCK_WAIT_MS, RAW_EXPORT_KEYS, SEAL_REREAD_MS, SHADOW_DEBOUNCE_MS, rawExportOf,
} from '../../src/core/store.js';

const NOW = 1_800_000_000_000;
const KEYS_OF_SEEN = () => [KEYS.welcomed, KEYS.lastSeenVersion];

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

describe('the first load\'s formats (v1.2.4, brief item 25), written out', () => {
  // the instant of the brief: 2026-12-15 12:00 UTC
  const AT = Date.UTC(2026, 11, 15, 12, 0);
  const DAY = 24 * 3_600_000;
  const LEGACY = JSON.stringify([
    {
      id: 't_fmt_inline', title: 'inline', due: '', description: '', color: '#6d28d9', iconDataURL: 'data:image/png;base64,iVBORw0KGgo=', iconName: 'dot.png',
      iconType: 'image/png', attachments: [{ name: 'note.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,aGVsbG8=' }], completed: false, createdAt: 1757450000000,
    },
    item('t_fmt_plain', { title: 'plain' }),
  ]);
  const localDate = (ms) => {
    const d = new Date(ms);
    const two = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  };

  const opened = [];
  beforeEach(() => {
    mock.timers.reset();
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: AT });
  });
  afterEach(async () => {
    const closes = opened.splice(0).map((s) => s.close());
    try {
      await worldFinish(Promise.all(closes), 120000);
    } catch {
      // nothing more to wait for
    }
  });

  function boot(w, build = 'test-build', app = '1.3.0') {
    const t = w.tab('A', { app, build });
    opened.push(t.store);
    const fl = createFirstLoad({ app, build });
    return { ...t, fl, load: async () => { const st = await worldFinish(t.store.load({ backups: fl.backups, migrate: fl.migrate }), 400); await worldFinish(t.store.idle(), 6000); return st; } };
  }

  test('the switch-over load: hw.schema, the build keys, and the pre2 record\'s id and name', async () => {
    assert.equal(AT, 1797336000000, 'the instant is the one the formats are written for');
    const w = storeWorld({ initial: { noFirstVisit: 'true', lastLoadedVersion: '"1.0"', ...sealedLocal(LEGACY) } });
    const a = boot(w, 'build-fmt-1', '1.3.0-rc.1');
    const st = await a.load();
    assert.equal(st.phase, 'ready');
    assert.equal(w.read('hw.schema'), '2');
    assert.equal(w.read('mp.lastBackupBuild'), 'build-fmt-1');
    assert.equal(w.read('mp.lastBackupVersion'), '1.3.0-rc.1');
    const pre2 = w.records().filter(([k]) => k.startsWith('b_pre2_'));
    assert.deepEqual(pre2.map(([k]) => k), ['b_pre2_1797336000000']);
    assert.equal(pre2[0][1].name, `todo-backup-pre2-${localDate(AT)}.json`);
    assert.match(pre2[0][1].name, /^todo-backup-pre2-\d{4}-\d{2}-\d{2}\.json$/);
    assert.equal(pre2[0][1].kind, 'pre2');
    assert.equal(pre2[0][1].createdAt, 1797336000000);
  });

  test('the roll-off writes mp.lastRollOff exactly {"build":"test-build","date":1797336000000}', async () => {
    const dailies = [rawBackup('daily', AT - 10 * DAY), rawBackup('daily', AT - 9 * DAY)];
    const w = storeWorld({
      initial: { ...sealedLocal(JSON.stringify([item('t_a')])), noFirstVisit: 'true', 'hw.schema': '2', 'mp.lastBackupBuild': 'build-0', 'mp.lastBackupVersion': '1.3.0' },
      backups: dailies,
    });
    let n = 0;
    w.fake.onRequest = ({ op, key }) => (op === 'put' && typeof key === 'string' && key.startsWith('b_prerelease_') && n++ < 1 ? { kind: 'error', name: 'QuotaExceededError' } : undefined);
    const a = boot(w);
    assert.equal((await a.load()).phase, 'ready');
    assert.equal(a.fl.lastRun().backups.rollOff.recorded, true, 'a roll-off ran');
    assert.equal(w.read('mp.lastRollOff'), '{"build":"test-build","date":1797336000000}');
    assert.equal(typeof JSON.parse(w.read('mp.lastRollOff')).date, 'number');
    assert.deepEqual(Object.keys(JSON.parse(w.read('mp.lastRollOff'))), ['build', 'date']);
  });

  test('a moved item: the attachment entry is exactly {id, name, type} in that order, the icon is iconId alone', async () => {
    const w = storeWorld({ initial: { noFirstVisit: 'true', ...sealedLocal(LEGACY) } });
    const a = boot(w);
    assert.equal((await a.load()).phase, 'ready');
    let n = 0;
    const res = await worldFinish(moveInlineFiles(a.store, { newId: () => `f_fmtmv${++n}` }), 400);
    await worldFinish(a.store.idle(), 6000);
    assert.equal(res.status, 'done');
    const stored = w.read('hw.tasks');
    const list = JSON.parse(stored);
    assert.equal(JSON.stringify(list[0].attachments), '[{"id":"f_fmtmv2","name":"note.txt","type":"text/plain"}]');
    assert.deepEqual(Object.keys(list[0].attachments[0]), ['id', 'name', 'type']);
    assert.equal(list[0].iconId, 'f_fmtmv1');
    for (const gone of ['iconDataURL', 'iconName', 'iconType']) assert.equal(Object.hasOwn(list[0], gone), false, `${gone} is gone`);
    assert.doesNotMatch(stored, /dataURL/i, 'no inline data is left');
    assert.equal(JSON.stringify(list[1]), JSON.stringify(item('t_fmt_plain', { title: 'plain' })), 'the other item is untouched');
  });

  test('SCHEMA, FIRST_LOAD_KINDS and ROLL_OFF_KINDS, written out and frozen', () => {
    assert.equal(SCHEMA, '2');
    assert.deepEqual([...FIRST_LOAD_KINDS], ['pre2', 'prerelease', 'daily']);
    assert.deepEqual([...ROLL_OFF_KINDS], ['prerelease', 'daily']);
    assert.ok(Object.isFrozen(FIRST_LOAD_KINDS) && Object.isFrozen(ROLL_OFF_KINDS));
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// v1.2.5: the formats of src/core/io.js (brief item 24)
// ---------------------------------------------------------------------------------------------------------------------------------

describe('the export and import formats of v1.2.5 (roadmap section 4.13), written out', () => {
  // the instant of the brief: 2026-12-15 12:00 UTC
  const AT = Date.UTC(2026, 11, 15, 12, 0);
  const DAY = 24 * 3_600_000;
  const localDateOf = (ms) => {
    const d = new Date(ms);
    const two = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  };
  const b64 = (text) => Buffer.from(text).toString('base64');
  const typed = (id, bytes, type, name) => ({ id, blob: new Blob([bytes], { type }), name, type });

  const opened = [];
  beforeEach(() => {
    mock.timers.reset();
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: AT });
  });
  afterEach(async () => {
    const closes = opened.splice(0).map((s) => s.close());
    try {
      await worldFinish(Promise.all(closes), 120000);
    } catch {
      // nothing more to wait for
    }
  });

  // The written-out profile: one task with a stored icon and a stored attachment, one inline item, two tile colors and one tile icon,
  // a default color, one custom theme and mp.settings with three fields (and the default color, which the export carries in `defaults`).
  const THEME = {
    id: 'custom_1797152400000_fmt001', name: 'Fmt theme', description: 'Custom theme', isPreset: false, vars: { '--bg': '#0a1a2a' },
    particles: { h: 200, s: 0.5, l: 0.5, opacity: 0.6 },
  };
  const LIST = [
    {
      id: 't_fmt_files', title: 'With files', due: '2026-12-20', description: '', color: '#6d28d9', iconId: 'f_fmticon01',
      attachments: [{ id: 'f_fmtfile01', name: 'note.txt', type: 'text/plain' }], completed: false, createdAt: 1797066000000, updatedAt: 1797066000001, completedAt: null,
    },
    {
      id: 't_fmt_inline', title: 'Inline', due: '', description: '', color: '#10b981', iconId: null,
      attachments: [{ name: 'old.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,aGVsbG8=' }], completed: false, createdAt: 1797066000002,
    },
  ];
  const LOCAL = {
    ...sealedLocal(LIST),
    'mp.tiles': '{"colors":["#6d28d9","#10b981"],"icons":["f_fmttile01"]}',
    'mp.settings': '{"view":"list","sort":"title","showCreated":true,"defaultColor":"#10b981"}',
    'hw.mp_custom_themes_v1': JSON.stringify([THEME]),
  };
  const RECORDS = () => [
    typed('f_fmticon01', 'icon-bytes', 'image/png', 'dot.png'),
    typed('f_fmtfile01', 'note-bytes', 'text/plain', 'note.txt'),
    typed('f_fmttile01', 'tile-bytes', 'image/png', 'tile.png'),
  ];

  async function boot(initial = LOCAL, records = RECORDS(), { backups = [], ioOptions = {} } = {}) {
    const w = storeWorld({ initial, backups: [...records, ...backups] });
    const t = w.tab('A', { app: '1.3.0', build: 'fmt-build' });
    opened.push(t.store);
    const io = createIO({ store: t.store, local: t.local, app: '1.3.0', build: 'fmt-build', ...ioOptions });
    const st = await worldFinish(t.store.load({}), 400);
    assert.equal(st.phase, 'ready');
    return { w, io, store: t.store };
  }

  // the data URLs the export writes for the three records: the Blob's own type, then the bytes in base64
  const ICON_URL = `data:image/png;base64,${'aWNvbi1ieXRlcw=='}`; // 'icon-bytes'
  const FILE_URL = `data:text/plain;base64,${'bm90ZS1ieXRlcw=='}`; // 'note-bytes'
  const TILE_URL = `data:image/png;base64,${'dGlsZS1ieXRlcw=='}`; // 'tile-bytes'

  const EXPORT_ON = [
    '{',
    '  "format": "master-procrastinator",',
    '  "version": 2,',
    '  "app": "1.3.0",',
    '  "exportedAt": "2026-12-15T12:00:00.000Z",',
    '  "tasks": [',
    '    {',
    '      "id": "t_fmt_files",',
    '      "title": "With files",',
    '      "due": "2026-12-20",',
    '      "description": "",',
    '      "color": "#6d28d9",',
    '      "iconId": "f_fmticon01",',
    '      "attachments": [',
    '        {',
    '          "name": "note.txt",',
    '          "type": "text/plain",',
    `          "dataURL": "${FILE_URL}"`,
    '        }',
    '      ],',
    '      "completed": false,',
    '      "createdAt": 1797066000000,',
    '      "updatedAt": 1797066000001,',
    '      "completedAt": null,',
    `      "iconDataURL": "${ICON_URL}",`,
    '      "iconName": "dot.png",',
    '      "iconType": "image/png"',
    '    },',
    '    {',
    '      "id": "t_fmt_inline",',
    '      "title": "Inline",',
    '      "due": "",',
    '      "description": "",',
    '      "color": "#10b981",',
    '      "iconId": null,',
    '      "attachments": [',
    '        {',
    '          "name": "old.txt",',
    '          "type": "text/plain",',
    '          "dataURL": "data:text/plain;base64,aGVsbG8="',
    '        }',
    '      ],',
    '      "completed": false,',
    '      "createdAt": 1797066000002',
    '    }',
    '  ],',
    '  "tiles": {',
    '    "colors": [',
    '      "#6d28d9",',
    '      "#10b981"',
    '    ],',
    '    "icons": [',
    `      "${TILE_URL}"`,
    '    ]',
    '  },',
    '  "defaults": {',
    '    "color": "#10b981",',
    '    "icon": null',
    '  },',
    '  "themes": [',
    '    {',
    '      "id": "custom_1797152400000_fmt001",',
    '      "name": "Fmt theme",',
    '      "description": "Custom theme",',
    '      "isPreset": false,',
    '      "vars": {',
    '        "--bg": "#0a1a2a"',
    '      },',
    '      "particles": {',
    '        "h": 200,',
    '        "s": 0.5,',
    '        "l": 0.5,',
    '        "opacity": 0.6',
    '      }',
    '    }',
    '  ],',
    '  "settings": {',
    '    "view": "list",',
    '    "sort": "title",',
    '    "showCreated": true',
    '  }',
    '}',
  ].join('\n');

  test('export v2 of the written-out profile, files on: this text byte for byte, this name, application/json', async () => {
    const { io } = await boot();
    const r = await worldFinish(io.exportData({ includeAttachments: true, now: AT }));
    assert.equal(r.status, 'ok');
    assert.equal(r.name, `todo-list-${localDateOf(AT)}.json`, 'the export v2 file name is todo-list-<local date>.json');
    assert.match(r.name, /^todo-list-\d{4}-\d{2}-\d{2}\.json$/);
    assert.equal(r.blob.type, 'application/json');
    const text = await r.blob.text();
    assert.equal(text, EXPORT_ON, 'the export v2 file (members, key order, member shapes) changed: roadmap 4.13 and the pins of v1.2.5');
    assert.deepEqual(Object.keys(JSON.parse(text)), ['format', 'version', 'app', 'exportedAt', 'tasks', 'tiles', 'defaults', 'themes', 'settings'], 'export v2 member order');
  });

  test('the same profile with "Include attachments" off: the same file with the markers, no tile icon, no default icon, the inline data still in', async () => {
    const { io } = await boot();
    const r = await worldFinish(io.exportData({ includeAttachments: false, now: AT }));
    assert.equal(r.status, 'ok');
    assert.equal(r.name, `todo-list-${localDateOf(AT)}.json`);
    const text = await r.blob.text();
    // the marker rows of classic's buildExportTasks (files down): iconId, iconDataURL, iconName and iconType gone, iconOmitted true; an attachment { name, type, omitted: true }
    const expected = EXPORT_ON
      .replace(`      "iconId": "f_fmticon01",\n`, '')
      .replace(/        \{\n          "name": "note\.txt",\n          "type": "text\/plain",\n          "dataURL": "[^"]*"\n        \}/, '        {\n          "name": "note.txt",\n          "type": "text/plain",\n          "omitted": true\n        }')
      .replace(`      "completedAt": null,\n      "iconDataURL": "${ICON_URL}",\n      "iconName": "dot.png",\n      "iconType": "image/png"\n`, '      "completedAt": null,\n      "iconOmitted": true\n')
      .replace(`    "icons": [\n      "${TILE_URL}"\n    ]`, '    "icons": []');
    assert.equal(text, expected, 'the export v2 file with the markers changed: roadmap 4.13 "Include attachments" off');
    assert.match(text, /"iconOmitted": true/);
    assert.match(text, /"omitted": true/);
    assert.doesNotMatch(text, /f_fmt/, 'no file id leaves the profile');
  });

  test('a backup\'s export: its own dated name when it has one, else todo-backup-<kind>-<local date of createdAt>.json', async () => {
    const keys = { 'hw.tasks': JSON.stringify(LIST), 'hw.tasksSeal': sealOf(JSON.stringify(LIST)) };
    const named = rawBackup('daily', AT - 2 * DAY, { keys });
    named.name = 'todo-backup-daily-2026-12-13.json';
    const unnamed = rawBackup('preimport', AT - DAY, { keys }); // rawBackup's name has no date: todo-backup-preimport.json
    const { io } = await boot(LOCAL, RECORDS(), { backups: [named, unnamed] });
    const a = await worldFinish(io.exportBackup(named.id));
    assert.equal(a.status, 'ok');
    assert.equal(a.name, 'todo-backup-daily-2026-12-13.json', 'a record name of the form todo-backup-<kind>-<date>.json is kept');
    const b = await worldFinish(io.exportBackup(unnamed.id));
    assert.equal(b.status, 'ok');
    assert.equal(b.name, `todo-backup-preimport-${localDateOf(AT - DAY)}.json`, 'the backup export name is todo-backup-<kind>-<local date>.json');
    assert.equal(a.blob.type, 'application/json');
    assert.deepEqual(Object.keys(JSON.parse(await b.blob.text())), ['format', 'version', 'app', 'exportedAt', 'tasks', 'tiles', 'defaults', 'themes', 'settings'], 'a backup exports as an export v2');
  });

  // ---- what an import writes ----
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const v1File = (tasks) => JSON.stringify({ version: 1, exportedAt: '2026-12-01T00:00:00.000Z', tasks });
  const v2File = (members) => JSON.stringify({ format: 'master-procrastinator', version: 2, app: '1.3.0', exportedAt: '2026-12-01T00:00:00.000Z', ...members });
  const sequence = (prefix) => {
    let n = 0;
    return () => `${prefix}${String(++n).padStart(4, '0')}`;
  };
  async function importFile(a, text, opts) {
    const p = await worldFinish(a.io.previewImport(text));
    assert.equal(p.status, 'ok', JSON.stringify(p));
    const r = await worldFinish(a.io.applyImport(p.plan, opts), 400);
    assert.equal(r.status, 'written', JSON.stringify(r));
    return r;
  }

  test('a conflict copy: the new id in the id key\'s place, the title with " (imported)" in its place, importedFrom appended, or replaced in its place', async () => {
    const stamp = 1797066000001;
    const local = [item('t_fmt_a', { title: 'Local A', createdAt: 1797066000000, updatedAt: stamp }), item('t_fmt_b', { title: 'Local B', createdAt: 1797066000000, updatedAt: stamp })];
    const a = await boot(sealedLocal(local), [], { ioOptions: { newTaskId: sequence('t_fmtcopy') } });
    const fileItems = [
      // no importedFrom: the copy gets one at the end
      item('t_fmt_a', { title: 'File A', createdAt: 1797066000000, updatedAt: stamp }),
      // an importedFrom already in the file item, between description and color: the copy keeps it in that place with the file item's id
      { id: 't_fmt_b', title: 'File B', due: '', description: '', importedFrom: 't_fmt_old', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1797066000000, updatedAt: stamp, completedAt: null },
    ];
    const r = await importFile(a, v1File(fileItems), { mode: 'merge' });
    assert.equal(r.tasks.counts.conflicts, 2);
    const stored = JSON.parse(a.w.read('hw.tasks'));
    assert.equal(stored.length, 4);
    const copies = stored.filter((t) => typeof t.importedFrom === 'string');
    assert.equal(copies.length, 2);
    const byFrom = Object.fromEntries(copies.map((c) => [c.importedFrom, c]));
    // the ids are the maker's, in the id key's place; the text of each copy is written out
    assert.match(byFrom.t_fmt_a.id, /^t_fmtcopy\d{4}$/);
    assert.match(byFrom.t_fmt_b.id, /^t_fmtcopy\d{4}$/);
    assert.notEqual(byFrom.t_fmt_a.id, byFrom.t_fmt_b.id);
    assert.equal(
      JSON.stringify(byFrom.t_fmt_a),
      `{"id":"${byFrom.t_fmt_a.id}","title":"File A (imported)","due":"","description":"","color":"#6d28d9","iconId":null,"attachments":[],"completed":false,"createdAt":1797066000000,"updatedAt":1797066000001,"completedAt":null,"importedFrom":"t_fmt_a"}`,
      'a conflict copy (conflict copy format, roadmap 4.13): id and title in place, importedFrom appended',
    );
    assert.equal(
      JSON.stringify(byFrom.t_fmt_b),
      `{"id":"${byFrom.t_fmt_b.id}","title":"File B (imported)","due":"","description":"","importedFrom":"t_fmt_b","color":"#6d28d9","iconId":null,"attachments":[],"completed":false,"createdAt":1797066000000,"updatedAt":1797066000001,"completedAt":null}`,
      'a conflict copy (conflict copy format): a carried importedFrom stays in its place and names the file item\'s id',
    );
    assert.equal(IMPORTED_SUFFIX, ' (imported)');
  });

  test('a theme copy: an id of classic\'s custom_<ms>_<6 base 36> form, the name with " (imported)", every other key as the file had it, in its place', async () => {
    const a = await boot(LOCAL, RECORDS());
    const changed = { ...THEME, vars: { '--bg': '#112233' } }; // the id of the local theme, other content
    await importFile(a, v2File({ tasks: [], themes: [changed] }), { mode: 'merge', tiles: false, themes: true, settings: false });
    const themes = JSON.parse(a.w.read('hw.mp_custom_themes_v1'));
    assert.equal(themes.length, 2);
    assert.equal(JSON.stringify(themes[0]), JSON.stringify(THEME), 'the local theme is as it was, byte for byte');
    const copy = themes[1];
    assert.match(copy.id, /^custom_\d+_[a-z0-9]{6}$/, 'a theme copy takes a new id of classic\'s format');
    assert.notEqual(copy.id, THEME.id);
    assert.equal(copy.name, 'Fmt theme (imported)', 'a theme copy\'s name is the file\'s name and " (imported)"');
    assert.deepEqual(Object.keys(copy), ['id', 'name', 'description', 'isPreset', 'vars', 'particles'], 'the copy keeps the file theme\'s key order');
    assert.equal(
      JSON.stringify(copy),
      `{"id":"${copy.id}","name":"Fmt theme (imported)","description":"Custom theme","isPreset":false,"vars":{"--bg":"#112233"},"particles":{"h":200,"s":0.5,"l":0.5,"opacity":0.6}}`,
    );
  });

  test('an imported attachment is exactly {"id","name","type"} in that order with its stored type, on the record and on its Blob; the icon is iconId alone', async () => {
    const a = await boot(sealedLocal([item('t_fmt_a', { title: 'Local A' })]), [], { ioOptions: { newFileId: sequence('f_fmtatt') } });
    const svg = `data:image/svg+xml;base64,${b64('<svg xmlns="http://www.w3.org/2000/svg"/>')}`;
    const fileItem = {
      id: 't_fmt_new', title: 'New with files', due: '', description: '', color: '#6d28d9', iconDataURL: PNG, iconName: 'dot.png', iconType: 'image/png',
      attachments: [
        { name: 'pic.png', type: 'application/octet-stream', dataURL: PNG }, // the bytes say PNG: the label loses
        { name: 'logo.svg', type: 'image/svg+xml', dataURL: svg }, // an SVG is never stored as one: a download in both apps
        { name: 'read.txt', type: 'text/plain; charset=utf-8', dataURL: `data:text/plain;base64,${b64('hello')}` },
      ],
      completed: false, createdAt: 1797066000000,
    };
    await importFile(a, v1File([fileItem]), { mode: 'merge' });
    const stored = JSON.parse(a.w.read('hw.tasks')).find((t) => t.id === 't_fmt_new');
    const ids = stored.attachments.map((x) => x.id);
    for (const id of [stored.iconId, ...ids]) assert.match(id, /^f_fmtatt\d{4}$/);
    assert.equal(
      JSON.stringify(stored.attachments),
      `[{"id":"${ids[0]}","name":"pic.png","type":"image/png"},{"id":"${ids[1]}","name":"logo.svg","type":"application/octet-stream"},{"id":"${ids[2]}","name":"read.txt","type":"text/plain"}]`,
      'an imported attachment ({ id, name, type }, key order, stored type: roadmap 4.12 and 4.13)',
    );
    assert.deepEqual(Object.keys(stored.attachments[0]), ['id', 'name', 'type']);
    for (const gone of ['iconDataURL', 'iconName', 'iconType']) assert.equal(gone in stored, false, `${gone} is not stored`);
    const expectedTypes = [[stored.iconId, 'image/png'], [ids[0], 'image/png'], [ids[1], 'application/octet-stream'], [ids[2], 'text/plain']];
    for (const [id, type] of expectedTypes) {
      const rec = a.w.record(id);
      assert.equal(rec.type, type, `the record of ${id} is stored with type ${type}`);
      assert.equal(rec.blob.type, type, 'and so is its Blob (the stored type of an imported file)');
    }
  });

  test('the constants of v1.2.5, written out (a change says why in its progress file)', () => {
    assert.equal(EXPORT_FORMAT, 'master-procrastinator', 'EXPORT_FORMAT');
    assert.equal(EXPORT_VERSION, 2, 'EXPORT_VERSION');
    assert.equal(IMPORTED_SUFFIX, ' (imported)', 'IMPORTED_SUFFIX');
    assert.equal(TASKS_SIZE_LIMIT, 4_500_000, 'TASKS_SIZE_LIMIT');
    assert.equal(GROUP_SIZE_LIMIT, 524_288, 'GROUP_SIZE_LIMIT (512 KiB, fix loop 1 FX5-9)');
    assert.equal(ALIGN_BUDGET_CELLS, 4_000_000, 'ALIGN_BUDGET_CELLS (table cells of one Merge decision, fix loop 2 FX5-16)');
    assert.equal(THEME_VALUE_MAX, 64, 'THEME_VALUE_MAX');
    assert.equal(STORAGE_DEADLINE_MS, 5000, 'STORAGE_DEADLINE_MS');
  });
});

describe('the seen keys of v1.3.3 (roadmap section 4.5 and 4.12; brief item 2), written out', () => {
  const opened = [];
  afterEach(async () => {
    const closes = opened.splice(0).map((st) => st.close());
    try {
      await worldFinish(Promise.all(closes), 120000);
    } catch {
      // nothing more to wait for
    }
  });

  async function markWith(version) {
    const w = storeWorld({ initial: { ...sealedLocal(JSON.stringify([item('t_a')])), 'hw.schema': '2', noFirstVisit: 'true' } });
    const t = w.tab('A');
    opened.push(t.store);
    await worldFinish(t.store.load(), 400);
    await worldFinish(t.store.idle(), 6000);
    const res = await worldFinish(t.store.run('seen', async (tx) => tx.markSeen({ welcomed: true, version })));
    return { w, res };
  }

  test('mp.welcomed is exactly the one-character string "1" and mp.lastSeenVersion is the given version text byte for byte, in that order', async () => {
    const { w, res } = await markWith('1.3.3');
    assert.equal(res.status, 'written');
    assert.equal(w.read('mp.welcomed'), '1', 'mp.welcomed: the string "1", not JSON and not "true"');
    assert.equal(w.read('mp.lastSeenVersion'), '1.3.3', 'mp.lastSeenVersion: the version text, no quotes and no "v"');
    const keys = w.origin.log.filter((e) => e.tab !== null && (e.key === 'mp.welcomed' || e.key === 'mp.lastSeenVersion')).map((e) => [e.key, e.op, e.value]);
    assert.deepEqual(keys, [['mp.welcomed', 'set', '1'], ['mp.lastSeenVersion', 'set', '1.3.3']], 'the order of the two writes');
  });

  test('the version is kept as given, prerelease and build included (mp.lastSeenVersion is the text of the version)', async () => {
    const { w } = await markWith('1.3.3-rc.1+b5');
    assert.equal(w.read('mp.lastSeenVersion'), '1.3.3-rc.1+b5');
  });

  test('the key names are written out', () => {
    // the stored names are part of the frozen formats of roadmap 4.12: a change says why in its progress file
    assert.deepEqual(KEYS_OF_SEEN(), ['mp.welcomed', 'mp.lastSeenVersion']);
  });
});

describe('the duplicate of v1.3.6 (roadmap section 4.3; brief item 1) and the sort\'s seed key, written out', () => {
  const opened = [];
  afterEach(async () => {
    const closes = opened.splice(0).map((st) => st.close());
    try {
      await worldFinish(Promise.all(closes), 120000);
    } catch {
      // nothing more to wait for
    }
  });

  async function duplicated(raw) {
    const w = storeWorld({ initial: sealedLocal(JSON.stringify(raw)) });
    const t = w.tab('A');
    opened.push(t.store);
    await worldFinish(t.store.load(), 400);
    const res = await worldFinish(t.store.duplicateItem('t_a'));
    return { w, res };
  }

  test('the copy\'s title is the original\'s plus " (copy)" (a space, lower case, round brackets); the stored copy\'s keys are the original\'s, in its order', async () => {
    const { w, res } = await duplicated([item('t_a', { title: 'Essay' })]);
    assert.equal(res.status, 'written');
    const copy = JSON.parse(w.read('hw.tasks'))[1];
    assert.equal(copy.title, 'Essay (copy)', 'the duplicate\'s title suffix is " (copy)"');
    assert.deepEqual(Object.keys(copy), ['id', 'title', 'due', 'description', 'color', 'iconId', 'attachments', 'completed', 'createdAt', 'updatedAt', 'completedAt']);
    assert.equal(copy.completed, false, 'the duplicate is never completed');
    assert.equal(copy.completedAt, null);
  });

  test('an empty title gives " (copy)" and a title that is not a string gives exactly "(copy)"', async () => {
    const empty = await duplicated([item('t_a', { title: '' })]);
    assert.equal(JSON.parse(empty.w.read('hw.tasks'))[1].title, ' (copy)', 'the empty title: the suffix alone, with its space');
    const odd = await duplicated([item('t_a', { title: 3 })]);
    assert.equal(JSON.parse(odd.w.read('hw.tasks'))[1].title, '(copy)', 'a title that is not a string: "(copy)" with no leading space');
  });

  test('the sort\'s names and the key it is seeded from', () => {
    assert.deepEqual([...SORTS], ['manual', 'dueAsc', 'dueDesc', 'title']);
    assert.equal(SORT_SEED_KEY, 'hw.sort');
  });
});
