// src/core/db.js (v1.2.2, roadmap §3, §4.1, §4.4, §4.8, §4.9, §4.10, §4.12): the file store, v2's one way to read and write the records
// of IndexedDB: file records `{ id, blob, name, type }` under a file id (classic's own, frozen) and backup records under a `b_` key
// (§4.9), in classic's `masterProcrastinator` database (real mode) or in the preview's own `mpPreview` (preview mode, §4.10).
//
// What it holds:
//   - openFileStore(adapters, { timeoutMs }): the open, with the 5 s timeout (a rejection is a failure the caller turns into
//     `files: null`), and the frozen store it resolves with: { mode, get, putFile, putBackup, delete, listBackupIds, kv, close }.
//   - putFile and putBackup write one record each, with `addedAt` (§4.12), always as a fresh put: a put that passes its deadline is
//     aborted and the adapter starts a clean-up delete of its id in the same synchronous step (§4.4, "A write that timed out never
//     lingers"). `delete` is aborted at its deadline unless it is a clean-up, which has no deadline and is never aborted.
//   - `kv` (preview mode only): the preview's copy of the localStorage keys as `{ key, value }`; a `kv` put is never fresh (the
//     previous value stays when it times out).
//   - putDeadlineMs(size): the deadline of a put of a Blob of `size` bytes.
//
// It is the one module that puts and deletes records (the grep of tests/unit/core-greps.test.js), through the adapters of adapters.js:
// it never touches indexedDB itself. A caller's mistake (a wrong argument, an id of the wrong shape) is a TypeError (a rejection: every
// call is async, and its checks and the adapter's call share one synchronous step, so a transaction starts in the task of the call). A
// storage failure is the browser's error, unchanged, and a ReadOnlyError of a read-only adapter is thrown as it is.
//
// It must never: write `masterProcrastinator` in preview mode (every write goes to the mode's own database), create a database in
// preview mode that the real side lacks, list `f_` records (classic never enumerates the store; only `b_` keys are listed), check that
// an id is unused before a put (ids are random or unique per kind, and a get-then-put would race), read a blob, log, or put a stored
// value or an id into an error message. Timers and the clock are the globals, looked up at call time.

import { FILES_DB, FILES_STORE, KV_STORE, OPEN_TIMEOUT_MS, OP_DEADLINE_MS, PREVIEW_DB } from './adapters.js';
import { isFileId, parseBackupId } from './ids.js';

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
    })
    : null;

  function close() {
    for (const h of handles) h.close();
  }

  return Object.freeze({ mode, get, putFile, putBackup, delete: del, listBackupIds, kv, close });
}
