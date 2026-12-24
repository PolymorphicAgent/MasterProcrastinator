// src/core/backups.js (v1.2.2, roadmap §3, §4.4, §4.8, §4.9, §4.12): v2's backups. A backup is a `b_<kind>_<createdAt>` record in IndexedDB
// `files` whose blob is a JSON copy of the keys the app keeps (§4.9), and whose `fileIds` hold the file records the copy references.
//
// What it holds:
//   - The format: `BACKUP_KINDS`, `RETENTION` (per kind: `keepAll`, `newest`, `withinMs`) with its rule `retainedBy`, `isBackedUpKey` (which
//     keys a backup holds) and `backupFileIds` (the `fileIds` of a set of keys: computed once, when the backup is written).
//   - `createBackup` (the keys read in one synchronous step, their `fileIds` protected in `mp.protectedFiles` BEFORE the record is put, then
//     the retention of its kind) and `copyBackup` (a new record of another kind made from an existing one, keeping its date: the
//     `shadow` that becomes a `foreign` backup).
//   - `listBackups` (metadata only: no blob is read), `deleteBackup`, `removeBackups` and `applyRetention` (a roll-off or a delete queues,
//     in `mp.pendingDeletes`, the ids only that backup held, BEFORE its record is deleted; a record that can't be read is deleted all
//     the same, a timeout excepted). In an outdated tab (v1.7.0) only the `shadow` is retained: every other kind waits for a current tab.
//
// Every function that writes is an in-lock function: it takes the token of `withTasksLock` (adapters.js) as its first argument, refuses a
// dead one or one made for the other mode than its file store's (a TypeError), and checks the token again after every await before it
// writes anything (a dead one writes nothing and gives `cause: 'lock'`). Every file-store call has a deadline, and a clean-up delete is
// never awaited. A storage failure is a result with the browser's error unchanged (`error`) and a `cause` (`full`, `timeout`,
// `unavailable`, `lock`, or `protect` / `unreadable`), never a throw; a caller's mistake is a TypeError that names the function and the
// argument, never a value; a ReadOnlyError of a read-only adapter is a caller's mistake too and is thrown as it is.
//
// It must never: write `mp.pendingDeletes` or `mp.protectedFiles` itself (refs.js does, the grep of tests/unit/core-greps.test.js), put or
// delete a record itself (db.js does), touch indexedDB or localStorage, read or parse a backup's blob (a record's `fileIds` is all it
// reads), put a record before its `fileIds` are protected, delete a record before the ids only it held are queued, roll off a kind this
// build doesn't know, an unreadable record or a record whose id isn't a backup id, shrink `mp.protectedFiles` under `mayShrink: false`,
// log, alert, confirm or prompt, or put a stored value into an error message. The clock is the global `Date.now()`, looked up at call time.

import { LOCK_GEN_KEY, ReadOnlyError, isHeld } from './adapters.js';
import { backupIdOf, isBackupId, isFileId, parseBackupId } from './ids.js';
import {
  assertEnv, isOutdated, isQueueEntry, protectFiles, queueFileDeletes, readProtected, recomputeProtected, scanFileIds, settingsHolders, taskFileIds,
  taskRefs, tilesHolders,
} from './refs.js';
import { KEYS, isObj, readVerdict } from './schema.js';
import { isVersion } from './semver.js';
import { localDate } from './time.js';

export const BACKUP_KINDS = Object.freeze(['pre2', 'prerelease', 'daily', 'preimport', 'prerestore', 'foreign', 'shadow']);

const DAY_MS = 86400000;

/**
 * How many backups of each kind are kept (§4.9). `keepAll`: until the user deletes it; `newest`: the newest n; `withinMs`: and every one
 * younger than that (a `createdAt` ahead of now counts as younger).
 */
export const RETENTION = Object.freeze({
  pre2: Object.freeze({ keepAll: true }),
  prerelease: Object.freeze({ newest: 3, withinMs: 30 * DAY_MS }),
  daily: Object.freeze({ newest: 3 }),
  preimport: Object.freeze({ newest: 3 }),
  prerestore: Object.freeze({ newest: 3 }),
  foreign: Object.freeze({ newest: 3 }),
  shadow: Object.freeze({ newest: 1 }),
});

const BACKUP_TYPE = 'application/json';

/**
 * The keys a backup never holds (§4.9, exact names): the device's reminder id, the two file-lifetime keys, the cleanup's list and the lock
 * counter (v1.2.3: no restore may write an old `mp.lockGen` back).
 */
const EXCLUDED = Object.freeze(['mp.reminders.device', 'mp.pendingDeletes', 'mp.protectedFiles', 'mp.cleanupCandidates', LOCK_GEN_KEY]);

function fail(fnName, what) {
  return new TypeError(`${fnName}: ${what}`);
}

const sortedUnique = (ids) => [...new Set(ids)].sort();
const isCount = (n) => Number.isSafeInteger(n) && n >= 0;
const isText = (s) => typeof s === 'string' && s !== '';
const isKind = (k) => typeof k === 'string' && BACKUP_KINDS.includes(k);
const isBKey = (k) => typeof k === 'string' && k.startsWith('b_');

// ---------------------------------------------------------------------------------------------------------------------
// Failures
// ---------------------------------------------------------------------------------------------------------------------

/** `full` for a quota error, `timeout` for a deadline, `unavailable` for anything else. */
function causeOf(err) {
  const name = err !== null && typeof err === 'object' ? err.name : undefined;
  if (name === 'QuotaExceededError') return 'full';
  if (name === 'TimeoutError') return 'timeout';
  return 'unavailable';
}

/** A ReadOnlyError is a caller's mistake (a broken wiring): thrown as it is, never a result. */
function guard(err) {
  if (err instanceof ReadOnlyError) throw err;
}

function failure(err, extra = {}) {
  return { status: 'failed', ...extra, cause: causeOf(err), error: err };
}

const nameOf = (err) => (err !== null && typeof err === 'object' ? err.name : undefined);
/** A deadline or an abort: the store is stuck, so the call stops instead of going on to the next record. */
const isStuck = (err) => nameOf(err) === 'TimeoutError' || nameOf(err) === 'AbortError';

// ---------------------------------------------------------------------------------------------------------------------
// The format (pure)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Is a record kept by its kind's row? `rank` is its place among the readable records of its kind, newest first (0 is the newest). Kept
 * when the row says `keepAll`, when `rank < row.newest`, or when the row has `withinMs` and `now - createdAt < withinMs`. Exported for the
 * pressure roll-off (v1.2.4).
 */
export function retainedBy(row, rank, createdAt, now) {
  if (!isObj(row)) throw fail('retainedBy', 'row must be an object');
  if (!isCount(rank)) throw fail('retainedBy', 'rank must be a non-negative integer');
  if (!Number.isFinite(createdAt)) throw fail('retainedBy', 'createdAt must be a finite number');
  if (!Number.isFinite(now)) throw fail('retainedBy', 'now must be a finite number');
  if (row.keepAll === true) return true;
  if (typeof row.newest === 'number' && rank < row.newest) return true;
  if (typeof row.withinMs === 'number' && now - createdAt < row.withinMs) return true;
  return false;
}

/**
 * Does a backup hold this localStorage key (§4.9)? Every `hw.` key, `noFirstVisit`, `lastLoadedVersion` (exact names) and every `mp.` key
 * but the five excluded ones.
 */
export function isBackedUpKey(name) {
  if (typeof name !== 'string') return false;
  return name.startsWith('hw.') || name === 'noFirstVisit' || name === 'lastLoadedVersion'
    || (name.startsWith('mp.') && !EXCLUDED.includes(name));
}

/**
 * The sorted, unique file ids that a backup's keys (`{ name: raw string }`) reference: `hw.tasks` by its items when it parses to an array,
 * else by the conservative scan; `mp.tiles` and `mp.settings` as holders (a scan when malformed). No other key holds a file.
 */
export function backupFileIds(keys) {
  if (!isObj(keys)) throw fail('backupFileIds', 'keys must be an object');
  const ids = [];
  const tasks = Object.hasOwn(keys, KEYS.tasks) ? keys[KEYS.tasks] : null;
  if (typeof tasks === 'string') {
    const verdict = readVerdict(KEYS.tasks, tasks);
    for (const id of verdict.state === 'ok' ? taskFileIds(verdict.value) : verdict.state === 'unreadable' ? scanFileIds(tasks) : []) ids.push(id);
  }
  const tiles = Object.hasOwn(keys, KEYS.tiles) ? keys[KEYS.tiles] : null;
  if (typeof tiles === 'string') for (const id of tilesHolders(tiles).ids) ids.push(id);
  const settings = Object.hasOwn(keys, KEYS.settings) ? keys[KEYS.settings] : null;
  if (typeof settings === 'string') for (const id of settingsHolders(settings).ids) ids.push(id);
  return sortedUnique(ids);
}

const backupName = (kind, createdAt) => `todo-backup-${kind}-${localDate(createdAt)}.json`;

/** The metadata of a stored record when its fields have §4.9's types and its `fileIds` are valid file ids, else null. */
function metadataOf(key, rec) {
  if (!isObj(rec)) return null;
  if (!(rec.blob instanceof Blob)) return null;
  if (!isText(rec.name) || typeof rec.type !== 'string' || !isText(rec.kind) || !isText(rec.app) || !isText(rec.build)) return null;
  if (!isCount(rec.createdAt) || !isCount(rec.size)) return null;
  if (!Array.isArray(rec.fileIds) || !rec.fileIds.every(isFileId)) return null;
  return { id: key, kind: rec.kind, createdAt: rec.createdAt, app: rec.app, build: rec.build, size: rec.size, name: rec.name, fileIds: [...rec.fileIds] };
}

const newestFirst = (a, b) => (b.createdAt - a.createdAt) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

// ---------------------------------------------------------------------------------------------------------------------
// Listing
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The listing with its cause: `{ complete, backups, unreadable, cause?, error? }`. `complete` is false when the store is unavailable or
 * the `b_` listing failed (both lists empty), or when a record's read timed out (the store is stuck: the rest is not read).
 */
async function readListing(env) {
  const files = env.files;
  if (files === null) return { complete: false, backups: [], unreadable: [], cause: 'unavailable' };
  let keys;
  try {
    keys = await files.listBackupIds();
  } catch (err) {
    guard(err);
    return { complete: false, backups: [], unreadable: [], cause: causeOf(err), error: err };
  }
  const backups = [];
  const unreadable = [];
  let complete = true;
  let cause;
  let error;
  for (const key of keys) {
    let record;
    try {
      record = await files.get(key);
    } catch (err) {
      guard(err);
      unreadable.push(key);
      if (nameOf(err) === 'TimeoutError') {
        complete = false;
        cause = 'timeout';
        error = err;
        break;
      }
      continue;
    }
    const meta = metadataOf(key, record);
    if (meta === null) unreadable.push(key);
    else backups.push(meta);
  }
  backups.sort(newestFirst);
  const out = { complete, backups, unreadable };
  if (!complete) Object.assign(out, { cause, error });
  return out;
}

/**
 * The backups in IndexedDB (no lock needed: it only reads): `{ complete, backups, unreadable }`. `backups` is one metadata object per
 * readable record, `{ id, kind, createdAt, app, build, size, name, fileIds }`, newest first (by `createdAt`, then by id, descending);
 * `unreadable` the `b_` keys whose record couldn't be read or whose fields lack §4.9's types. A blob is never read. `complete` is false,
 * with both lists empty, when the store is unavailable or the listing fails.
 */
export async function listBackups(env) {
  if (env === null || typeof env !== 'object') throw fail('listBackups', 'env must be an object');
  const files = env.files;
  if (files === undefined || (files !== null && typeof files !== 'object')) throw fail('listBackups', 'env.files must be a file store or null');
  const { complete, backups, unreadable } = await readListing(env);
  return { complete, backups, unreadable };
}

// ---------------------------------------------------------------------------------------------------------------------
// Create and copy
// ---------------------------------------------------------------------------------------------------------------------

function checkOptions(fnName, options) {
  if (options === null || typeof options !== 'object') throw fail(fnName, 'options must be an object');
  return options;
}

function checkMayShrink(fnName, mayShrink) {
  if (typeof mayShrink !== 'boolean') throw fail(fnName, 'options.mayShrink must be a boolean');
}

const isPlain = (v) => isObj(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

/**
 * The retention that follows a write, reported and never a failure of the write; a dead token is reported as `cause: 'lock'`. In an outdated tab
 * every kind but `shadow` (its own write replaces the previous one) is a `noop`: the next backup of the kind from a current tab catches up.
 */
async function retentionAfter(held, env, options) {
  if (!isHeld(held)) return { status: 'failed', rolledOff: [], queued: [], protect: null, cause: 'lock' };
  if (isOutdated(env) && !options.kinds.includes('shadow')) return { status: 'noop', rolledOff: [], queued: [], protect: null };
  return applyRetention(held, env, options);
}

/**
 * Create a backup of `kind` (in-lock). The backup ids are listed first (the only await before the keys are read); then, in one synchronous
 * step: the backed-up keys are read (an `overrides` value replaces the stored one, `null` leaves the key out), `createdAt` is the larger of
 * now and one more than the newest backup of the kind, the `fileIds` are computed and protected in `mp.protectedFiles`, and the put starts.
 * `{ status: 'written', id, createdAt, fileIds, size, retention }` (the retention of the kind has run, but never rolls off an id in
 * `options.keep`, default none: a restore keeps the record it restores; its outcome is reported, never a failure of this call), or `{ status: 'failed', cause, error?, cleanup? }`: `unavailable` (no file store, a listing or a read that
 * failed, or a listed id whose timestamp leaves no safe integer for the new one), `lock`, `protect` (the ids could not be protected: nothing was put), or the put's own (`full`, `timeout` with `cleanup`, the
 * clean-up delete the adapter started, `unavailable`).
 */
export async function createBackup(held, env, options) {
  assertEnv(held, env, 'createBackup');
  const { kind, app, build, overrides = {}, mayShrink = true, keep = [] } = checkOptions('createBackup', options);
  if (!isKind(kind)) throw fail('createBackup', 'options.kind must be a backup kind');
  if (typeof app !== 'string' || !isVersion(app)) throw fail('createBackup', 'options.app must be a version');
  if (!isText(build)) throw fail('createBackup', 'options.build must be a non-empty string');
  if (!isPlain(overrides)) throw fail('createBackup', 'options.overrides must be a plain object');
  for (const name of Object.keys(overrides)) {
    if (!isBackedUpKey(name)) throw fail('createBackup', 'options.overrides names a key that is not backed up');
    if (typeof overrides[name] !== 'string' && overrides[name] !== null) throw fail('createBackup', 'options.overrides values must be strings or null');
  }
  checkMayShrink('createBackup', mayShrink);
  if (!Array.isArray(keep) || !keep.every((k) => typeof k === 'string')) throw fail('createBackup', 'options.keep must be an array of strings');

  // 1. The file store.
  const { local, files } = env;
  if (files === null) return { status: 'failed', cause: 'unavailable' };

  // 2. The listing: the only await before the keys are read.
  let listed;
  try {
    listed = await files.listBackupIds();
  } catch (err) {
    guard(err);
    return failure(err);
  }
  if (!isHeld(held)) return { status: 'failed', cause: 'lock' };

  // 3. One synchronous step: the keys, createdAt, fileIds, protection, and the start of the put.
  let record;
  let protect;
  let putPromise;
  try {
    const names = sortedUnique([...local.keys().filter(isBackedUpKey), ...Object.keys(overrides)]);
    const keys = {};
    for (const name of names) {
      const value = Object.hasOwn(overrides, name) ? overrides[name] : local.get(name);
      if (typeof value === 'string') keys[name] = value;
    }
    let newest = -1;
    for (const id of listed) {
      const parsed = parseBackupId(id);
      if (parsed !== null && parsed.kind === kind && parsed.createdAt > newest) newest = parsed.createdAt;
    }
    const createdAt = Math.max(Date.now(), newest + 1);
    if (!Number.isSafeInteger(createdAt)) return { status: 'failed', cause: 'unavailable' }; // a listed id at the end of the safe integers: stored data, not a caller's mistake
    const fileIds = backupFileIds(keys);
    const blob = new Blob([JSON.stringify({ format: 'mp-backup', version: 1, kind, createdAt, app, build, keys })], { type: BACKUP_TYPE });
    record = { id: backupIdOf(kind, createdAt), blob, name: backupName(kind, createdAt), type: BACKUP_TYPE, kind, createdAt, app, build, size: blob.size, fileIds };
    protect = protectFiles(held, env, fileIds);
    if (protect.status !== 'failed') putPromise = files.putBackup(record);
  } catch (err) {
    guard(err);
    return failure(err); // a throwing local read, or anything stored data makes throw: the argument checks at the top are the only TypeErrors
  }
  if (protect.status === 'failed') return { status: 'failed', cause: 'protect', error: protect.error };

  // 4. The put (the ids stay protected when it fails: harmless, they only keep files longer).
  try {
    await putPromise;
  } catch (err) {
    guard(err);
    const out = failure(err);
    if (err !== null && typeof err === 'object' && err.cleanup !== undefined) out.cleanup = err.cleanup;
    return out;
  }

  // 5. The retention of the kind: the new backup counts among the newest; `keep` names records it never rolls off (a restore's own target).
  const retention = await retentionAfter(held, env, { kinds: [kind], keep, mayShrink });
  return { status: 'written', id: record.id, createdAt: record.createdAt, fileIds: record.fileIds, size: record.size, retention };
}

/**
 * Make a new record of `kind` from the existing record `from`, keeping its date (in-lock): §4.4's "turns its `shadow` backup into a
 * `foreign` one". The blob, `app`, `build` and `fileIds` are the source's; `createdAt` is the source's too, or, when `b_<kind>_<that>` is
 * already listed, the smallest larger value whose id isn't. The ids are protected before the put; the new record is never rolled off by the
 * retention that follows (`keep`). `{ status: 'written', id, createdAt, fileIds, size, retention }`, `{ status: 'missing' }` for a source
 * that doesn't exist, or `{ status: 'failed', cause, error?, cleanup? }` (`unreadable`: the source's fields are not a valid backup's).
 */
export async function copyBackup(held, env, options) {
  assertEnv(held, env, 'copyBackup');
  const { from, kind, mayShrink = true } = checkOptions('copyBackup', options);
  if (!isBackupId(from)) throw fail('copyBackup', 'options.from must be a backup id');
  if (!isKind(kind)) throw fail('copyBackup', 'options.kind must be a backup kind');
  checkMayShrink('copyBackup', mayShrink);
  const files = env.files;
  if (files === null) return { status: 'failed', cause: 'unavailable' };

  // 1. The source.
  let source;
  try {
    source = await files.get(from);
  } catch (err) {
    guard(err);
    return failure(err);
  }
  if (source === undefined) return { status: 'missing' };
  const meta = metadataOf(from, source);
  const sortedIds = meta !== null && meta.fileIds.every((id, i) => i === 0 || meta.fileIds[i - 1] < id);
  if (meta === null || source.type !== BACKUP_TYPE || !sortedIds) return { status: 'failed', cause: 'unreadable' };

  // 2. The listing, for a free id.
  let listed;
  try {
    listed = await files.listBackupIds();
  } catch (err) {
    guard(err);
    return failure(err);
  }
  if (!isHeld(held)) return { status: 'failed', cause: 'lock' };
  const taken = new Set(listed);
  let createdAt = meta.createdAt;
  while (taken.has(`b_${kind}_${createdAt}`)) {
    createdAt += 1;
    if (!Number.isSafeInteger(createdAt)) return { status: 'failed', cause: 'unavailable' }; // stored ids up to the end of the safe integers
  }

  // 3. Protect, then put, in one synchronous step.
  const record = {
    id: backupIdOf(kind, createdAt), blob: source.blob, name: backupName(kind, createdAt), type: BACKUP_TYPE, kind, createdAt, app: meta.app,
    build: meta.build, size: source.blob.size, fileIds: meta.fileIds,
  };
  const protect = protectFiles(held, env, record.fileIds);
  if (protect.status === 'failed') return { status: 'failed', cause: 'protect', error: protect.error };
  try {
    await files.putBackup(record);
  } catch (err) {
    guard(err);
    const out = failure(err);
    if (err !== null && typeof err === 'object' && err.cleanup !== undefined) out.cleanup = err.cleanup;
    return out;
  }

  // 4. The retention: the copy stays, whatever its date.
  const retention = await retentionAfter(held, env, { kinds: [kind], keep: [record.id], mayShrink });
  return { status: 'written', id: record.id, createdAt, fileIds: record.fileIds, size: record.size, retention };
}

// ---------------------------------------------------------------------------------------------------------------------
// Delete and retention
// ---------------------------------------------------------------------------------------------------------------------

const removal = (status, removed, missing, queued, extra = {}) => ({ status, removed, missing, queued, ...extra });

/** The ids that only the record being removed held: its candidates minus every other holder, read fresh (in-lock, after an `isHeld` check). */
function onlyHeldBy(env, candidatesOf, others) {
  const { local } = env;
  const holding = new Set(others);
  const attempt = (key, holders) => {
    try {
      return holders(local.get(key));
    } catch {
      return { ids: [] }; // a throwing read subtracts nothing: more is queued, and the processor rechecks every holder
    }
  };
  let tasksRaw = null;
  try {
    tasksRaw = local.get(KEYS.tasks);
  } catch {
    tasksRaw = null;
  }
  const verdict = readVerdict(KEYS.tasks, tasksRaw);
  if (verdict.state === 'ok') for (const id of taskRefs(verdict.value)) holding.add(id);
  else if (verdict.state === 'unreadable') for (const id of scanFileIds(tasksRaw)) holding.add(id);
  for (const id of attempt(KEYS.tiles, tilesHolders).ids) holding.add(id);
  for (const id of attempt(KEYS.settings, settingsHolders).ids) holding.add(id);
  return sortedUnique(candidatesOf()).filter((id) => !holding.has(id));
}

/** The file ids of the stored `mp.protectedFiles` (when ok) and of the queue's well-formed entries: an unreadable record's candidates. */
function protectedAndQueued(local) {
  const ids = [];
  try {
    const stored = readProtected(local.get(KEYS.protectedFiles));
    if (stored.ok) for (const id of stored.ids) ids.push(id);
  } catch {
    // nothing from this key
  }
  try {
    const verdict = readVerdict(KEYS.pendingDeletes, local.get(KEYS.pendingDeletes));
    if (verdict.state === 'ok') for (const e of verdict.value) if (isQueueEntry(e)) ids.push(e.id);
  } catch {
    // nothing from this key
  }
  return ids;
}

/**
 * Remove backup records (in-lock; also what the retention and v1.2.4's pressure roll-off use; it recomputes nothing). Each id in turn:
 *   1. the record is read: a `TimeoutError` or `AbortError` stops the call (the record stays and is tried again later); a missing record
 *      is `missing`; any other failure, a value that isn't an object or an invalid `fileIds` makes it unreadable, and it is removed all the
 *      same;
 *   2. its candidates are its `fileIds`, or, for an unreadable record, the file ids of `mp.protectedFiles` and of the queue;
 *   3. the other holders are read fresh (the other backups, `hw.tasks`, the tiles, the default icon), and the ids only this record held are
 *      queued (a failed append keeps the record: `stage: 'queue'`); a `TimeoutError` or `AbortError` of the listing or of another record's
 *      read stops the call as in 1, before anything is queued or deleted for this id;
 *   4. the record is deleted (a failure: `stage: 'delete'`; its ids stay queued).
 * `{ status: 'removed' | 'missing' | 'noop' | 'failed', removed, missing, queued, stage?, cause?, error? }`.
 */
export async function removeBackups(held, env, ids) {
  assertEnv(held, env, 'removeBackups');
  if (!Array.isArray(ids) || !ids.every(isBKey)) throw fail('removeBackups', 'ids must be an array of b_ keys');
  const files = env.files;
  const removed = [];
  const missing = [];
  const queued = [];
  const stop = (err, stage, cause = causeOf(err)) => {
    const extra = { stage, cause };
    if (err !== undefined) extra.error = err;
    return removal('failed', removed, missing, queued, extra);
  };
  if (files === null) return removal('failed', removed, missing, queued, { cause: 'unavailable' });
  const unique = [...new Set(ids)];
  if (unique.length === 0) return removal('noop', removed, missing, queued);
  const { local } = env;

  for (const id of unique) {
    // 1. The record.
    let record;
    let unreadable = false;
    try {
      record = await files.get(id);
    } catch (err) {
      guard(err);
      if (isStuck(err)) return stop(err, 'read');
      unreadable = true;
    }
    if (!isHeld(held)) return stop(undefined, 'read', 'lock');
    if (!unreadable) {
      if (record === undefined) {
        missing.push(id);
        continue;
      }
      if (!isObj(record) || !Array.isArray(record.fileIds) || !record.fileIds.every(isFileId)) unreadable = true;
    }

    // 3a. The other backups, read fresh for this id (a listing or a record that can't be read only subtracts less). A `TimeoutError` or
    // `AbortError` (the store is stuck) stops the call before anything is queued or deleted for this id: the record stays, and the lock is
    // held for one deadline, not one per record.
    const others = [];
    try {
      const listed = await files.listBackupIds();
      for (const key of listed) {
        if (key === id) continue;
        try {
          const other = await files.get(key);
          if (isObj(other) && Array.isArray(other.fileIds) && other.fileIds.every(isFileId)) for (const fid of other.fileIds) others.push(fid);
        } catch (err) {
          guard(err);
          if (isStuck(err)) return stop(err, 'read');
        }
      }
    } catch (err) {
      guard(err);
      if (isStuck(err)) return stop(err, 'read');
    }
    if (!isHeld(held)) return stop(undefined, 'read', 'lock');

    // 2 and 3b. In one synchronous step: the candidates, the ids only this record held, and the queue write.
    const candidates = () => (unreadable ? protectedAndQueued(local) : record.fileIds);
    const onlyIt = onlyHeldBy(env, candidates, others);
    const queue = queueFileDeletes(held, env, onlyIt);
    if (queue.status === 'failed') return stop(queue.error, 'queue', queue.cause);
    if (queue.status === 'written') for (const fid of onlyIt) queued.push(fid);

    // 4. The delete (the call starts in this step).
    try {
      await files.delete(id);
    } catch (err) {
      guard(err);
      return stop(err, 'delete');
    }
    removed.push(id);
  }
  if (removed.length > 0) return removal('removed', removed, missing, queued);
  return removal('missing', removed, missing, queued);
}

/**
 * Delete one backup (in-lock; allowed in read-only mode: it reads `hw.tasks` only to subtract holders and writes only the two
 * file-lifetime keys). `id` must be a `b_` key (a file id is a TypeError). A record that can't be read is deleted too. Then the protected
 * set is recomputed (it shrinks on a complete view unless `mayShrink` is false). `{ status: 'deleted' | 'missing' | 'failed', queued,
 * protect, stage?, cause?, error? }` (`protect` is the recompute's result, `null` when the removal failed).
 */
export async function deleteBackup(held, env, id, options = {}) {
  assertEnv(held, env, 'deleteBackup');
  if (!isBKey(id)) throw fail('deleteBackup', 'id must be a b_ key');
  const { mayShrink = true } = checkOptions('deleteBackup', options);
  checkMayShrink('deleteBackup', mayShrink);
  const result = await removeBackups(held, env, [id]);
  if (result.status === 'failed') {
    const out = { status: 'failed', queued: result.queued, protect: null, cause: result.cause };
    if (result.stage !== undefined) out.stage = result.stage;
    if (result.error !== undefined) out.error = result.error;
    return out;
  }
  const status = result.status === 'removed' ? 'deleted' : 'missing';
  if (!isHeld(held)) return { status, queued: result.queued, protect: { status: 'failed', cause: 'lock', complete: false, ids: [] } };
  const protect = await recomputeProtected(held, env, { mayShrink });
  return { status, queued: result.queued, protect };
}

/**
 * The retention (in-lock): for each kind named (default every kind), the readable records of that kind that its row (`RETENTION`, by
 * `retainedBy`) doesn't keep and that `keep` doesn't name are removed, oldest first, one `removeBackups` each; then one
 * `recomputeProtected`. In an outdated tab nothing but a `shadow` is removed, also when the flag comes after the listing or between two
 * records. A kind this build doesn't know, an unreadable record and a record whose id isn't a backup id are never rolled
 * off; a failed listing deletes nothing. `{ status: 'written' | 'noop' | 'failed', rolledOff, queued, protect, cause?, error? }`.
 */
export async function applyRetention(held, env, options = {}) {
  assertEnv(held, env, 'applyRetention');
  const { kinds = BACKUP_KINDS, keep = [], mayShrink = true } = checkOptions('applyRetention', options);
  if (!Array.isArray(kinds) || !kinds.every(isKind)) throw fail('applyRetention', 'options.kinds must be an array of backup kinds');
  if (!Array.isArray(keep) || !keep.every((k) => typeof k === 'string')) throw fail('applyRetention', 'options.keep must be an array of strings');
  checkMayShrink('applyRetention', mayShrink);
  const done = (status, rolledOff, queued, protect, extra = {}) => ({ status, rolledOff, queued, protect, ...extra });

  const listing = await readListing(env);
  if (!isHeld(held)) return done('failed', [], [], null, { cause: 'lock' });
  if (!listing.complete) {
    const extra = { cause: listing.cause };
    if (listing.error !== undefined) extra.error = listing.error;
    return done('failed', [], [], null, extra);
  }
  const now = Date.now();
  const kept = new Set(keep);
  const doomed = [];
  for (const kind of sortedUnique(kinds)) {
    const own = listing.backups.filter((b) => b.kind === kind && parseBackupId(b.id)?.kind === kind); // newest first
    const old = [];
    own.forEach((b, rank) => {
      if (!retainedBy(RETENTION[kind], rank, b.createdAt, now) && !kept.has(b.id)) old.push(b.id);
    });
    for (const id of old.reverse()) doomed.push({ id, kind }); // oldest first
  }
  const rolledOff = [];
  const queued = [];
  for (const { id, kind } of doomed) {
    if (kind !== 'shadow' && isOutdated(env)) continue; // read before each record: the flag may come during the listing or the last removal
    const result = await removeBackups(held, env, [id]);
    for (const b of result.removed) rolledOff.push(b);
    for (const fid of result.queued) queued.push(fid);
    if (result.status === 'failed') {
      const extra = { cause: result.cause };
      if (result.error !== undefined) extra.error = result.error;
      return done('failed', rolledOff, queued, null, extra);
    }
    if (!isHeld(held)) return done('failed', rolledOff, queued, null, { cause: 'lock' });
  }
  const protect = await recomputeProtected(held, env, { mayShrink });
  return done(rolledOff.length > 0 ? 'written' : 'noop', rolledOff, queued, protect);
}
