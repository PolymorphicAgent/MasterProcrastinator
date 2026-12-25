// src/core/db.js (v1.2.2, roadmap §3, §4.1, §4.4, §4.8, §4.9, §4.10, §4.12): the file store, v2's one way to read and write the records
// of IndexedDB: file records `{ id, blob, name, type }` under a file id (classic's own, frozen) and backup records under a `b_` key
// (§4.9), in classic's `masterProcrastinator` database (real mode) or in the preview's own `mpPreview` (preview mode, §4.10).
//
// What it holds:
//   - openFileStore(adapters, { timeoutMs }): the open, with the 5 s timeout (a rejection is a failure the caller turns into
//     `files: null`), and the frozen store it resolves with:
//     { mode, get, putFile, putBackup, delete, listBackupIds, listFileIds, kv, replacePreview, close }.
//   - putFile and putBackup write one record each, with `addedAt` (§4.12), always as a fresh put: a put that passes its deadline is
//     aborted and the adapter starts a clean-up delete of its id in the same synchronous step (§4.4, "A write that timed out never
//     lingers"). `delete` is aborted at its deadline unless it is a clean-up, which has no deadline and is never aborted.
//   - `kv` (preview mode only): the preview's copy of the localStorage keys as `{ key, value }`; a `kv` put is never fresh (the
//     previous value stays when it times out). Since v1.3.1 `kv.entries` reads every record, and `kv.write` writes several keys in ONE
//     transaction (the write-back of the copy, §4.10).
//   - `replacePreview(entries, { copiedAt })` (preview mode only, v1.3.1): the first open's copy and Reset. One transaction clears `kv` and
//     the preview's own `files` (its `f_` records and `b_` backups, so a stale `b_pre2` of the old copy can't make the new copy skip its own)
//     and puts the new entries and `preview.copiedAt`: the preview database holds the old copy whole or the new one whole, never a mix.
//     It needs `mpPreview`'s `batch`, which no other database has, so nothing here can clear `masterProcrastinator`. In real mode `kv`
//     and `replacePreview` are `null`.
//   - openPreviewCopy(copyAdapter, { files }) (v1.3.8, §4.10 "After the switch-over"): REAL mode's view of the preview's `mpPreview`, opened
//     through `createPreviewCopyAdapter` (never creating it): `null` when there is none, else a frozen `{ entries, get, deleteAfter,
//     setDeleteAfter, close }`. It writes one record, `preview.deleteAfter` in `kv`, its meta key's one writer; the copy's tasks, files and
//     settings are only read (a stored record that is not `{ key: string, value: string }` is skipped, never a throw).
//   - putDeadlineMs(size): the deadline of a put of a Blob of `size` bytes.
//
// It is the one module that puts and deletes records (the grep of tests/unit/core-greps.test.js), through the adapters of adapters.js:
// it never touches indexedDB itself. A caller's mistake (a wrong argument, an id of the wrong shape) is a TypeError (a rejection: every
// call is async, and its checks and the adapter's call share one synchronous step, so a transaction starts in the task of the call). A
// storage failure is the browser's error, unchanged, and a ReadOnlyError of a read-only adapter is thrown as it is.
//
// It must never: write `masterProcrastinator` in preview mode (every write goes to the mode's own database), create a database in
// preview mode that the real side lacks, list `f_` records for anything but cleanup.js (`listFileIds`, v1.7.3: the file ids of the mode's own
// database, never another key; classic never enumerates the store), check that an id is unused before a put (ids are random or unique per
// kind, and a get-then-put would race), read a blob, log, or put a stored value or an id into an error message. Timers and the clock are
// the globals, looked up at call time.

import { FILES_DB, FILES_STORE, KV_STORE, OPEN_TIMEOUT_MS, OP_DEADLINE_MS, PREVIEW_DB } from './adapters.js';
import { isFileId, parseBackupId } from './ids.js';
import { COPIED_AT_KEY, DELETE_AFTER_KEY, PREVIEW_META_PREFIX, copyFromKv, deleteAfterOf, isCopiedKey } from './preview.js';

export const FILE_PUT_STEP_BYTES = 10 * 1024 * 1024;

/**
 * The deadline of a put of a Blob of `size` bytes: 10 s, plus 1 s for every whole 10 MiB (§4.4: "about 10 s in v2"; every backup and
 * every small file gets exactly 10 s). A size that is not a non-negative finite number counts as 0.
 */
export function putDeadlineMs(size) {
  const bytes = typeof size === 'number' && Number.isFinite(size) && size >= 0 ? size : 0;
  return OP_DEADLINE_MS + 1000 * Math.floor(bytes / FILE_PUT_STEP_BYTES);
}

function fail(fnName, what) {
  return new TypeError(`${fnName}: ${what}`);
}

function isAdapter(a) {
  return a !== null && typeof a === 'object' && typeof a.open === 'function';
}

// `adapters` is any `{ mode, idb, preview }`: a createAdapters result, or one a test builds over a fake factory.
function checkAdapters(adapters) {
  if (adapters === null || typeof adapters !== 'object') throw fail('openFileStore', 'adapters must be an object');
  const { mode, idb, preview } = adapters;
  if (mode !== 'real' && mode !== 'preview') throw fail('openFileStore', "adapters.mode must be 'real' or 'preview'");
  if (!isAdapter(idb)) throw fail('openFileStore', 'adapters.idb must be an IndexedDB adapter');
  if (mode === 'real') {
    if (preview !== null) throw fail('openFileStore', "adapters.preview must be null in 'real' mode");
    if (idb.readOnly === true) throw fail('openFileStore', "adapters.idb must be writable in 'real' mode");
  } else {
    if (!isAdapter(preview)) throw fail('openFileStore', "adapters.preview must be an IndexedDB adapter in 'preview' mode");
    if (idb.readOnly !== true) throw fail('openFileStore', "adapters.idb must be read-only in 'preview' mode");
    if (preview.readOnly === true) throw fail('openFileStore', "adapters.preview must be writable in 'preview' mode");
  }
}

function checkRecordId(fnName, id) {
  if (!isFileId(id) && !(typeof id === 'string' && id.startsWith('b_'))) {
    throw fail(fnName, 'id must be a file id or a b_ key');
  }
}

function checkKvKey(fnName, key) {
  if (typeof key !== 'string' || key === '') throw fail(fnName, 'key must be a non-empty string');
}

function optionsOf(fnName, options) {
  if (options === null || typeof options !== 'object') throw fail(fnName, 'options must be an object');
  return options;
}

function isSortedUniqueFileIds(ids) {
  if (!Array.isArray(ids)) return false;
  for (let i = 0; i < ids.length; i++) {
    if (!isFileId(ids[i])) return false;
    if (i > 0 && !(ids[i - 1] < ids[i])) return false; // strictly increasing by code unit: sorted and unique
  }
  return true;
}

const isCount = (n) => Number.isSafeInteger(n) && n >= 0;
const isText = (s) => typeof s === 'string' && s !== '';

/**
 * Open the file store of `adapters.mode`. Real mode: classic's `masterProcrastinator` (created with classic's layout on a fresh profile).
 * Preview mode: the real database read-only (`null` on a profile with none: nothing is created) and `mpPreview` writable, both opened
 * at once. A rejected open (TimeoutError after `timeoutMs`, VersionError, NotSupportedError, SecurityError) rejects with that error
 * unchanged; in preview mode the other handle is closed when it arrives. The caller then uses `files: null`.
 */
export async function openFileStore(adapters, { timeoutMs = OPEN_TIMEOUT_MS } = {}) {
  checkAdapters(adapters);
  const { mode, idb, preview } = adapters;
  let real = null;
  let own = null;
  if (mode === 'real') {
    own = await idb.open(FILES_DB, { timeoutMs });
    real = own;
    if (own === null) throw fail('openFileStore', 'adapters.idb did not open the database');
  } else {
    const pReal = idb.open(FILES_DB, { timeoutMs });
    const pOwn = preview.open(PREVIEW_DB, { timeoutMs });
    try {
      [real, own] = await Promise.all([pReal, pOwn]);
    } catch (err) {
      // The other open may still be on its way: close whatever arrives, so no connection is left to block a later upgrade.
      for (const p of [pReal, pOwn]) {
        p.then((h) => h?.close(), () => {});
      }
      throw err;
    }
    if (own === null) {
      real?.close();
      throw fail('openFileStore', 'adapters.preview did not open the database');
    }
  }

  const handles = Object.freeze(real === null || real === own ? [own] : [real, own]);

  // A deadline for every call (the adapter checks it); `deadlineMs` unset is the adapter's default of 10 s.
  const limit = (options, fallback) => {
    const o = optionsOf('files', options);
    return o.deadlineMs === undefined ? fallback : o.deadlineMs;
  };

  async function get(id, options = {}) {
    checkRecordId('files.get', id);
    const deadlineMs = limit(options, OP_DEADLINE_MS);
    const found = await own.get(FILES_STORE, id, { deadlineMs });
    if (found !== undefined || mode === 'real') return found;
    // Preview: a file id with no record of its own falls back to the real database (read-only), when there is one.
    if (isFileId(id) && real !== null) return real.get(FILES_STORE, id, { deadlineMs });
    return undefined;
  }

  async function putFile(record, options = {}) {
    if (record === null || typeof record !== 'object') throw fail('files.putFile', 'record must be an object');
    const { id, blob, name, type } = record;
    if (!isFileId(id)) throw fail('files.putFile', 'record.id must be a file id');
    if (!(blob instanceof Blob)) throw fail('files.putFile', 'record.blob must be a Blob');
    if (typeof name !== 'string') throw fail('files.putFile', 'record.name must be a string');
    if (typeof type !== 'string') throw fail('files.putFile', 'record.type must be a string');
    const deadlineMs = limit(options, putDeadlineMs(blob.size));
    const stored = { id, blob, name, type, addedAt: Date.now() };
    await own.put(FILES_STORE, stored, { deadlineMs, fresh: true });
    return stored;
  }

  async function putBackup(record, options = {}) {
    if (record === null || typeof record !== 'object') throw fail('files.putBackup', 'record must be an object');
    const { id, blob, name, type, kind, createdAt, app, build, size, fileIds } = record;
    const parsed = parseBackupId(id);
    if (parsed === null) throw fail('files.putBackup', 'record.id must be a backup id');
    if (!(blob instanceof Blob)) throw fail('files.putBackup', 'record.blob must be a Blob');
    if (type !== 'application/json') throw fail('files.putBackup', "record.type must be 'application/json'");
    if (!isText(name)) throw fail('files.putBackup', 'record.name must be a non-empty string');
    if (!isText(kind) || kind !== parsed.kind) throw fail('files.putBackup', 'record.kind must be the kind of the id');
    if (!isCount(createdAt) || createdAt !== parsed.createdAt) throw fail('files.putBackup', 'record.createdAt must be the timestamp of the id');
    if (!isText(app)) throw fail('files.putBackup', 'record.app must be a non-empty string');
    if (!isText(build)) throw fail('files.putBackup', 'record.build must be a non-empty string');
    if (!isCount(size)) throw fail('files.putBackup', 'record.size must be a non-negative safe integer');
    if (!isSortedUniqueFileIds(fileIds)) throw fail('files.putBackup', 'record.fileIds must be sorted, unique file ids');
    const deadlineMs = limit(options, putDeadlineMs(blob.size));
    const stored = { id, blob, name, type, kind, createdAt, app, build, size, fileIds: [...fileIds], addedAt: Date.now() };
    await own.put(FILES_STORE, stored, { deadlineMs, fresh: true });
    return stored;
  }

  async function del(id, options = {}) {
    checkRecordId('files.delete', id);
    const o = optionsOf('files.delete', options);
    if (o.cleanup === true) {
      // A clean-up of a record nothing ever referenced: no deadline, never aborted (and the caller never awaits it inside the lock).
      return own.delete(FILES_STORE, id, { deadlineMs: Infinity });
    }
    return own.delete(FILES_STORE, id, { deadlineMs: limit(o, OP_DEADLINE_MS), abortOnDeadline: true });
  }

  async function listBackupIds(options = {}) {
    return own.keys(FILES_STORE, { prefix: 'b_', deadlineMs: limit(options, OP_DEADLINE_MS) });
  }

  // The file ids of the store, for cleanup.js only (v1.7.3). A key that starts with f_ and is no file id is never handed out.
  async function listFileIds(options = {}) {
    const keys = await own.keys(FILES_STORE, { prefix: 'f_', deadlineMs: limit(options, OP_DEADLINE_MS) });
    return keys.filter(isFileId);
  }

  const kv = mode === 'preview'
    ? Object.freeze({
      async get(key, options = {}) {
        checkKvKey('files.kv.get', key);
        const record = await own.get(KV_STORE, key, { deadlineMs: limit(options, OP_DEADLINE_MS) });
        return record !== null && typeof record === 'object' && typeof record.value === 'string' ? record.value : null;
      },
      async put(key, value, options = {}) {
        checkKvKey('files.kv.put', key);
        if (typeof value !== 'string') throw fail('files.kv.put', 'value must be a string');
        // Never fresh: at its deadline the put is only aborted, and the previous value stays.
        await own.put(KV_STORE, { key, value }, { deadlineMs: limit(options, OP_DEADLINE_MS), fresh: false });
      },
      async delete(key, options = {}) {
        checkKvKey('files.kv.delete', key);
        await own.delete(KV_STORE, key, { deadlineMs: limit(options, OP_DEADLINE_MS), abortOnDeadline: true });
      },
      async keys(options = {}) {
        return own.keys(KV_STORE, { deadlineMs: limit(options, OP_DEADLINE_MS) });
      },
      // Every record as a frozen array of frozen { key, value }, sorted by key (code units); a record whose value isn't a string, or
      // one removed between the key listing and its read, is left out.
      async entries(options = {}) {
        const deadlineMs = limit(options, OP_DEADLINE_MS);
        const keys = await own.keys(KV_STORE, { deadlineMs });
        const records = await Promise.all(keys.map((key) => own.get(KV_STORE, key, { deadlineMs })));
        const out = [];
        for (const record of records) {
          if (record !== null && typeof record === 'object' && typeof record.key === 'string' && typeof record.value === 'string') {
            out.push(Object.freeze({ key: record.key, value: record.value }));
          }
        }
        out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
        return Object.freeze(out);
      },
      // The write-back: `puts` [key, value] pairs and `deletes` keys in ONE transaction, made in this call's synchronous step. A meta key
      // is never written here (replacePreview writes preview.copiedAt).
      async write({ puts = [], deletes = [] } = {}, options = {}) {
        if (!Array.isArray(puts)) throw fail('files.kv.write', 'puts must be an array');
        if (!Array.isArray(deletes)) throw fail('files.kv.write', 'deletes must be an array');
        const seen = new Set();
        let units = 0;
        const checkKey = (key) => {
          if (typeof key !== 'string' || key === '') throw fail('files.kv.write', 'a key must be a non-empty string');
          if (key.startsWith(PREVIEW_META_PREFIX)) throw fail('files.kv.write', 'a meta key is never written here');
          if (seen.has(key)) throw fail('files.kv.write', 'a key must not appear twice');
          seen.add(key);
          units += key.length;
        };
        for (const pair of puts) {
          if (!Array.isArray(pair) || pair.length !== 2) throw fail('files.kv.write', 'a put must be a [key, value] pair');
          checkKey(pair[0]);
          if (typeof pair[1] !== 'string') throw fail('files.kv.write', 'a value must be a string');
          units += pair[1].length;
        }
        for (const key of deletes) checkKey(key);
        const o = optionsOf('files.kv.write', options);
        if (puts.length === 0 && deletes.length === 0) return;
        const ops = [];
        for (const [key, value] of puts) ops.push({ op: 'put', store: KV_STORE, record: { key, value } });
        for (const key of deletes) ops.push({ op: 'delete', store: KV_STORE, key });
        await own.batch([KV_STORE], ops, { deadlineMs: o.deadlineMs === undefined ? putDeadlineMs(2 * units) : o.deadlineMs });
      },
    })
    : null;

  // The copy of the real profile, replaced whole (the first open, Reset): see the header. `entries` are [key, value] pairs of copied keys.
  const replacePreview = mode === 'preview'
    ? async function replacePreview(entries, options = {}) {
      if (!Array.isArray(entries)) throw fail('files.replacePreview', 'entries must be an array');
      const o = optionsOf('files.replacePreview', options);
      if (!Number.isSafeInteger(o.copiedAt) || o.copiedAt < 0) throw fail('files.replacePreview', 'copiedAt must be a non-negative safe integer');
      const seen = new Set();
      let units = COPIED_AT_KEY.length + String(o.copiedAt).length;
      for (const pair of entries) {
        if (!Array.isArray(pair) || pair.length !== 2) throw fail('files.replacePreview', 'an entry must be a [key, value] pair');
        if (!isCopiedKey(pair[0])) throw fail('files.replacePreview', 'an entry key must be a copied key');
        if (typeof pair[1] !== 'string') throw fail('files.replacePreview', 'an entry value must be a string');
        if (seen.has(pair[0])) throw fail('files.replacePreview', 'an entry key must not appear twice');
        seen.add(pair[0]);
        units += pair[0].length + pair[1].length;
      }
      const ops = [{ op: 'clear', store: KV_STORE }, { op: 'clear', store: FILES_STORE }];
      for (const [key, value] of entries) ops.push({ op: 'put', store: KV_STORE, record: { key, value } });
      ops.push({ op: 'put', store: KV_STORE, record: { key: COPIED_AT_KEY, value: String(o.copiedAt) } });
      await own.batch([KV_STORE, FILES_STORE], ops, { deadlineMs: o.deadlineMs === undefined ? putDeadlineMs(2 * units) : o.deadlineMs });
    }
    : null;

  function close() {
    for (const h of handles) h.close();
  }

  return Object.freeze({ mode, get, putFile, putBackup, delete: del, listBackupIds, listFileIds, kv, replacePreview, close });
}

/**
 * The preview copy seen from real mode (v1.3.8, item 2). `copyAdapter` is `createPreviewCopyAdapter`'s (or a test's), `files` the real
 * file store (`openFileStore`'s result) or `null`. Resolves `null` when the copy has no database; else a frozen:
 *   - `entries()`: the copy's records as frozen `[key, value]` pairs sorted by key (`copyFromKv`'s: meta keys left out, the keys the
 *     preview's store wrote kept, `mp.settings` among them); a record that is not `{ key: string, value: string }` is skipped;
 *   - `get(id)`: the copy's own `files` record (a file or a `b_` backup), else, for a file id only, the real store's record (read-only,
 *     the other direction of preview mode's `get`); `undefined` when neither has it;
 *   - `deleteAfter()`: the date of `preview.deleteAfter` as a safe non-negative integer, or `null` (absent, or not such a string);
 *   - `setDeleteAfter(ms)`: that date, one `batch` put into `kv` (a TypeError unless `ms` is a safe non-negative integer);
 *   - `close()`.
 * Every call has the adapter's deadline (10 s, or `options.deadlineMs`); a failure is the browser's error, unchanged.
 */
export async function openPreviewCopy(copyAdapter, options) {
  if (!isAdapter(copyAdapter)) throw fail('openPreviewCopy', 'copyAdapter must be a preview copy adapter');
  if (options === null || typeof options !== 'object') throw fail('openPreviewCopy', 'options must be an object');
  const { files } = options;
  if (files !== null && !(files !== undefined && typeof files === 'object' && typeof files.get === 'function')) {
    throw fail('openPreviewCopy', 'options.files must be a file store or null');
  }
  const own = await copyAdapter.open();
  if (own === null) return null;
  const limit = (o) => {
    const opts = optionsOf('copy', o);
    return opts.deadlineMs === undefined ? OP_DEADLINE_MS : opts.deadlineMs;
  };

  async function entries(o = {}) {
    const deadlineMs = limit(o);
    const keys = await own.keys(KV_STORE, { deadlineMs });
    const records = await Promise.all(keys.map((key) => own.get(KV_STORE, key, { deadlineMs })));
    const valid = [];
    for (const record of records) {
      if (record !== null && typeof record === 'object' && typeof record.key === 'string' && typeof record.value === 'string') {
        valid.push({ key: record.key, value: record.value });
      }
    }
    return copyFromKv(valid).entries;
  }

  async function get(id, o = {}) {
    if (typeof id !== 'string' || id === '') throw fail('copy.get', 'id must be a non-empty string');
    const deadlineMs = limit(o);
    const found = await own.get(FILES_STORE, id, { deadlineMs });
    if (found !== undefined) return found;
    if (isFileId(id) && files !== null) return files.get(id, { deadlineMs });
    return undefined;
  }

  async function deleteAfter(o = {}) {
    const record = await own.get(KV_STORE, DELETE_AFTER_KEY, { deadlineMs: limit(o) });
    return record !== null && typeof record === 'object' ? deleteAfterOf(record.value) : null;
  }

  async function setDeleteAfter(ms, o = {}) {
    if (!isCount(ms)) throw fail('copy.setDeleteAfter', 'ms must be a non-negative safe integer');
    const deadlineMs = limit(o);
    await own.batch([KV_STORE], [{ op: 'put', store: KV_STORE, record: { key: DELETE_AFTER_KEY, value: String(ms) } }], { deadlineMs });
  }

  return Object.freeze({ entries, get, deleteAfter, setDeleteAfter, close: () => own.close() });
}
