// src/core/refs.js (v1.2.2, roadmap §3, §4.4, §4.8, §4.11, §4.12): who holds a file record, the protected set, the deferred-deletion queue
// and its processor: the rules of file lifetime that classic 1.1 and v2 share, rule for rule.
//
// What it holds:
//   - The holder set (`HOLDERS`, frozen, §4.8) and the pure functions that read it: `scanFileIds` (the conservative scan of a raw string),
//     `taskRefs` / `taskFileIds` (classic's `fileRefsOf`), `tasksHolders`, `tilesHolders`, `settingsHolders` and `readBackupHolders` (a
//     complete view or not: "complete for holders").
//   - `mp.protectedFiles`: `readProtected`, `recomputeProtected` (derived from every holder; it shrinks only on a complete view),
//     `protectFiles` and `withProtection` (the union of the old and new holders is written before any reference leaves `hw.tasks`), and
//     `holdFiles` (v1.4.4: protect, then look that the records exist, before a new reference to them is written).
//   - The queue `mp.pendingDeletes` (frozen format `[{ id, notBefore }]`): classic's pure queue functions ported word for word, and
//     `queueFileDeletes`.
//   - The processor `processDueDeletes` (classic's `runDueDeletes` rule for rule, plus v2's holders) and `runFileMaintenance`, which is
//     what the load and the 20-minute tick call. `readHolders` (v1.7.3) is the processor's reads and stops, all but the queue's, for cleanup.js too.
//   - `isOutdated(env)` (v1.7.0): the store's outdated flag. An outdated tab (another build is deployed) deletes no queued file and never
//     shrinks `mp.protectedFiles`. The flag can come at any time, so it is read at each use, in the synchronous step of what it stops.
//
// It is the one module that writes `mp.pendingDeletes` and `mp.protectedFiles` (the grep of tests/unit/core-greps.test.js), through the
// local adapter it is given. Every function that reads or writes under the `mp.tasks` lock is an in-lock function: it takes the token of
// `withTasksLock` (adapters.js) first and refuses a dead one or one made for the other mode than its file store's (a TypeError). Its reads
// of localStorage and the start of the write that depends on them share one synchronous step; nothing is awaited inside the lock but
// calls of the file store, which have deadlines (a clean-up delete is never awaited). A storage failure is a result with a `cause`
// (`full`, `timeout`, `unavailable`, `lock`, or a call-specific one), never a throw; a caller's mistake is a TypeError that names the
// function and the argument, never a value; a ReadOnlyError of a read-only adapter is a caller's mistake too and is thrown as it is.
//
// It must never: touch indexedDB or localStorage itself, read a backup's blob (a record's `fileIds` is all it reads), delete a record
// that something may still use (an unreadable holder stops the run; a throwing read is never an absent key), delete anything but a file id
// (an ill-formed entry, a `b_` id among them, is dropped without a delete), shrink `mp.protectedFiles` on an incomplete view, replace an
// unreadable `mp.protectedFiles` other than from a complete recompute, log anything but the two queue cases of `queueFileDeletes` (a fixed
// text and a count, never an id or a stored value), alert, confirm or prompt, or put a stored value into an error message. The clock and
// `console.warn` are the globals, looked up at call time.

import { ReadOnlyError, assertHeld, isHeld, sealOf, withTasksLock } from './adapters.js';
import { isFileId } from './ids.js';
import { KEYS, isObj, readVerdict } from './schema.js';

/**
 * The frozen holder set (§4.8): `hw.tasks` (each item's `iconId` and each attachment's `id`), the icon tiles, the default icon and the
 * backup records (through their `fileIds`). A new holder needs a §9 decision, and must be visible to the rollback floor's `refs.js`.
 */
export const HOLDERS = Object.freeze(['hw.tasks', 'mp.tiles.icons', 'mp.settings.defaultIconId', 'b_.fileIds']);

export const DELETE_DELAY_MS = 24 * 60 * 60 * 1000;

const SCAN_RE = /f_[a-z0-9]+/g;

function fail(fnName, what) {
  return new TypeError(`${fnName}: ${what}`);
}

const sortedUnique = (ids) => [...new Set(ids)].sort();

// ---------------------------------------------------------------------------------------------------------------------
// Failures and the in-lock preconditions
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

const isLocal = (l) => l !== null && typeof l === 'object' && ['get', 'set', 'remove', 'keys'].every((m) => typeof l[m] === 'function');

/**
 * Is the tab of this env outdated (v1.7.0)? `env.outdated` is a function because an env outlives an `await`: call this at each use and never
 * keep its answer over an `await`. An env without it is not outdated.
 */
export function isOutdated(env) {
  return typeof env.outdated === 'function' && env.outdated() === true;
}

/**
 * Every in-lock function starts here: a live token, an env of the shape `{ local, files, outdated? }`, and a token made for the file store's
 * mode. Exported for backups.js.
 */
export function assertEnv(held, env, fnName) {
  assertHeld(held, fnName);
  if (env === null || typeof env !== 'object') throw fail(fnName, 'env must be an object');
  if (!isLocal(env.local)) throw fail(fnName, 'env.local must be a local adapter');
  if (env.files !== null) {
    if (env.files === undefined || typeof env.files !== 'object') throw fail(fnName, 'env.files must be a file store or null');
    if (held.mode !== env.files.mode) throw fail(fnName, 'the lock token was made for another mode than env.files');
  }
  if (env.outdated !== undefined && typeof env.outdated !== 'function') throw fail(fnName, 'env.outdated must be a function');
}

function checkOptions(fnName, options) {
  if (options === null || typeof options !== 'object') throw fail(fnName, 'options must be an object');
  return options;
}

function checkFlag(fnName, name, value) {
  if (typeof value !== 'boolean') throw fail(fnName, `${name} must be a boolean`);
}

// ---------------------------------------------------------------------------------------------------------------------
// Holders (pure)
// ---------------------------------------------------------------------------------------------------------------------

/** The conservative scan of a raw string: every match of /f_[a-z0-9]+/, unique and sorted (`[]` for null or ''). Reads the text as stored. */
export function scanFileIds(raw) {
  if (raw === null || raw === undefined || raw === '') return [];
  if (typeof raw !== 'string') throw fail('scanFileIds', 'raw must be a string or null');
  return sortedUnique(raw.match(SCAN_RE) ?? []);
}

/**
 * Every non-empty string `iconId` of an object item and every non-empty string `id` of an object attachment, whatever its shape
 * (classic's `fileRefsOf`, word for word): the processor's "referenced" test.
 */
export function taskRefs(list) {
  const refs = new Set();
  for (const t of list) {
    if (!isObj(t)) continue;
    if (typeof t.iconId === 'string' && t.iconId) refs.add(t.iconId);
    if (Array.isArray(t.attachments)) {
      for (const a of t.attachments) if (isObj(a) && typeof a.id === 'string' && a.id) refs.add(a.id);
    }
  }
  return refs;
}

/** The file ids among `taskRefs(list)`, sorted (for a backup's `fileIds`). */
export function taskFileIds(list) {
  return [...taskRefs(list)].filter(isFileId).sort();
}

const complete = (ids) => ({ complete: true, ids });
const incomplete = (raw) => ({ complete: false, ids: scanFileIds(raw) });

/**
 * `hw.tasks` for holders: complete when readable (absent, '' or a JSON array); then `ids` is [] (the list holds its own references: they
 * are never copied into the protected set). Unreadable: incomplete, `ids` the conservative scan.
 */
export function tasksHolders(raw) {
  const verdict = readVerdict(KEYS.tasks, raw);
  return verdict.state === 'unreadable' ? incomplete(raw) : complete([]);
}

/** `mp.tiles` for holders: complete when absent or '', or an object whose `icons` is absent or an array of file ids. */
export function tilesHolders(raw) {
  const verdict = readVerdict(KEYS.tiles, raw);
  if (verdict.state === 'absent' || verdict.state === 'empty') return complete([]);
  if (verdict.state === 'ok') {
    const value = verdict.value;
    if (!Object.hasOwn(value, 'icons')) return complete([]);
    if (Array.isArray(value.icons) && value.icons.every(isFileId)) return complete(sortedUnique(value.icons));
  }
  return incomplete(raw);
}

/** `mp.settings` for holders: complete when absent or '', or an object whose `defaultIconId` is absent, null or a file id. */
export function settingsHolders(raw) {
  const verdict = readVerdict(KEYS.settings, raw);
  if (verdict.state === 'absent' || verdict.state === 'empty') return complete([]);
  if (verdict.state === 'ok') {
    const value = verdict.value;
    if (!Object.hasOwn(value, 'defaultIconId') || value.defaultIconId === null) return complete([]);
    if (isFileId(value.defaultIconId)) return complete([value.defaultIconId]);
  }
  return incomplete(raw);
}

const validFileIds = (v) => Array.isArray(v) && v.every(isFileId);

const incompleteBackups = (ids = [], byId = new Map()) => ({ complete: false, ids: sortedUnique(ids), byId });

/**
 * The backup records as holders: `{ complete, ids, byId }` (`byId` maps a `b_` key to its `fileIds`). Incomplete when the store is
 * unavailable (`files` is null), the listing fails, or a listed record can't be read or has no valid `fileIds`. No blob is ever read or
 * parsed (§4.8). Every read has the file store's deadline; a record whose read times out ends the reading (the store is stuck).
 */
export async function readBackupHolders(env) {
  if (env === null || typeof env !== 'object') throw fail('readBackupHolders', 'env must be an object');
  const files = env.files;
  if (files === null) return incompleteBackups();
  if (files === undefined || typeof files !== 'object') throw fail('readBackupHolders', 'env.files must be a file store or null');
  let keys;
  try {
    keys = await files.listBackupIds();
  } catch (err) {
    guard(err);
    return incompleteBackups();
  }
  const ids = [];
  const byId = new Map();
  let ok = true;
  for (const key of keys) {
    let record;
    try {
      record = await files.get(key);
    } catch (err) {
      guard(err);
      ok = false;
      if (err !== null && typeof err === 'object' && err.name === 'TimeoutError') break;
      continue;
    }
    if (record === null || typeof record !== 'object' || !validFileIds(record.fileIds)) {
      ok = false;
      continue;
    }
    for (const id of record.fileIds) ids.push(id);
    byId.set(key, [...record.fileIds]);
  }
  return { complete: ok, ids: sortedUnique(ids), byId };
}

// ---------------------------------------------------------------------------------------------------------------------
// The protected set (mp.protectedFiles)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * `mp.protectedFiles` as stored: `{ ok, ids }`. Absent: ok, none. '' or anything but a JSON array: not ok (it protects every file),
 * `ids` the scan. An array: ok, `ids` its members that are file ids (sorted, unique; a member that isn't one protects nothing, since
 * only file ids are ever deleted).
 */
export function readProtected(raw) {
  const verdict = readVerdict(KEYS.protectedFiles, raw);
  if (verdict.state === 'absent') return { ok: true, ids: [] };
  if (verdict.state !== 'ok') return { ok: false, ids: scanFileIds(raw) };
  return { ok: true, ids: sortedUnique(verdict.value.filter(isFileId)) };
}

const sameIds = (a, b) => a.length === b.length && a.every((id, i) => id === b[i]);

/**
 * Recompute `mp.protectedFiles` from every holder (in-lock). The backups are read first (the only awaits); then, in one synchronous step,
 * the stored set, `hw.tasks`, `mp.tiles` and `mp.settings` are read and the set is computed and written. A view that is complete (every
 * holder readable, the file store available) may shrink the set; an incomplete one, `mayShrink: false` or an outdated tab only adds. An unreadable stored
 * value is replaced only by a complete view with `mayShrink`; otherwise nothing is written (every processor stops on it: it protects every
 * file). Result `{ status: 'written' | 'noop' | 'failed', complete, ids, unreadable?, cause?, error? }`.
 */
export async function recomputeProtected(held, env, options = {}) {
  assertEnv(held, env, 'recomputeProtected');
  const { mayShrink = true } = checkOptions('recomputeProtected', options);
  checkFlag('recomputeProtected', 'options.mayShrink', mayShrink);
  const backups = await readBackupHolders(env);
  if (!isHeld(held)) return { status: 'failed', cause: 'lock', complete: false, ids: [] };

  // One synchronous step: the reads and the write.
  const { local } = env;
  let storedRaw;
  try {
    storedRaw = local.get(KEYS.protectedFiles);
  } catch (err) {
    return failure(err, { complete: false, ids: [] });
  }
  const read = (key, holders) => {
    try {
      return holders(local.get(key));
    } catch {
      return { complete: false, ids: [] }; // a throwing read counts as an unreadable key with nothing to scan
    }
  };
  const tasks = read(KEYS.tasks, tasksHolders);
  const tiles = read(KEYS.tiles, tilesHolders);
  const settings = read(KEYS.settings, settingsHolders);
  const stored = readProtected(storedRaw);

  const isComplete = backups.complete && tasks.complete && tiles.complete && settings.complete;
  const keepStored = !isComplete || !mayShrink || isOutdated(env);
  const next = sortedUnique([...tiles.ids, ...settings.ids, ...backups.ids, ...tasks.ids, ...(keepStored ? stored.ids : [])]);

  if (!stored.ok && keepStored) return { status: 'noop', complete: isComplete, ids: next, unreadable: true };
  if (stored.ok && sameIds(stored.ids, next)) return { status: 'noop', complete: isComplete, ids: next }; // also an absent key and an empty set
  try {
    local.set(KEYS.protectedFiles, JSON.stringify(next));
  } catch (err) {
    guard(err);
    return failure(err, { complete: isComplete, ids: next });
  }
  return { status: 'written', complete: isComplete, ids: next };
}

/**
 * Add the file ids among `ids` to `mp.protectedFiles` (in-lock, synchronous): the stored set plus the new ids, written when it changes. An
 * unreadable stored value already protects every file: nothing is written (`unreadable: true`), and only a complete recompute replaces
 * it. Result `{ status: 'written' | 'noop' | 'failed', unreadable?, cause?, error? }`.
 */
export function protectFiles(held, env, ids) {
  assertEnv(held, env, 'protectFiles');
  if (!Array.isArray(ids)) throw fail('protectFiles', 'ids must be an array');
  let raw;
  try {
    raw = env.local.get(KEYS.protectedFiles);
  } catch (err) {
    return failure(err);
  }
  const stored = readProtected(raw);
  if (!stored.ok) return { status: 'noop', unreadable: true };
  const next = sortedUnique([...stored.ids, ...ids.filter(isFileId)]);
  if (sameIds(stored.ids, next)) return { status: 'noop' };
  try {
    env.local.set(KEYS.protectedFiles, JSON.stringify(next));
  } catch (err) {
    guard(err);
    return failure(err);
  }
  return { status: 'written' };
}

/**
 * Protection before removal (in-lock, synchronous): `protectFiles` first, then the caller's `commit()` (its synchronous write of
 * `hw.tasks` and the other keys). A failed protect returns `{ status: 'failed', stage: 'protect', cause, error }` and never calls
 * `commit`. Otherwise `{ status: 'committed', protect, result }` with `commit`'s return value; an error thrown by `commit` passes through
 * (the protected set stays enlarged: harmless).
 */
export function withProtection(held, env, ids, commit) {
  assertEnv(held, env, 'withProtection');
  if (!Array.isArray(ids)) throw fail('withProtection', 'ids must be an array');
  if (typeof commit !== 'function') throw fail('withProtection', 'commit must be a function');
  const protect = protectFiles(held, env, ids);
  if (protect.status === 'failed') return { status: 'failed', stage: 'protect', cause: protect.cause, error: protect.error };
  return { status: 'committed', protect, result: commit() };
}

/**
 * The look before a write that adds a reference to records that already exist (in-lock; v1.4.4): `protectFiles` FIRST, then `files.get(id)`
 * for each id (each with the store's deadline), then the token. The order matters: classic takes no lock, so a look before the protect would
 * leave a window in which its processor deletes the record. The caller writes in the same hold, and a caller whose write did not land runs
 * `recomputeProtected` before the hold ends when `added` (an id only `mp.protectedFiles` held is not queued when a later recompute drops it).
 * Resolves `{ status: 'held' }`, `{ status: 'gone', ids }` (no record) or `{ status: 'failed', stage: 'protect' | 'look', cause, error? }`
 * (`cause` 'lock' when the token died), each with `added`: whether the protect wrote. No file store: a failed look, nothing written.
 */
export async function holdFiles(held, env, ids) {
  assertEnv(held, env, 'holdFiles');
  if (!Array.isArray(ids) || !ids.every(isFileId)) throw fail('holdFiles', 'ids must be an array of file ids');
  if (env.files === null) return { status: 'failed', stage: 'look', cause: 'unavailable', added: false };
  const protect = protectFiles(held, env, ids);
  if (protect.status === 'failed') return { status: 'failed', stage: 'protect', cause: protect.cause, error: protect.error, added: false };
  const added = protect.status === 'written';
  const gone = [];
  for (const id of ids) {
    let record;
    try {
      record = await env.files.get(id);
    } catch (err) {
      guard(err);
      return { status: 'failed', stage: 'look', cause: causeOf(err), error: err, added };
    }
    if (!isHeld(held)) return { status: 'failed', stage: 'look', cause: 'lock', added };
    if (record === undefined || record === null) gone.push(id);
  }
  return gone.length > 0 ? { status: 'gone', ids: gone, added } : { status: 'held', added };
}

// ---------------------------------------------------------------------------------------------------------------------
// The queue (mp.pendingDeletes, frozen format), classic's functions word for word (js/store.js)
// ---------------------------------------------------------------------------------------------------------------------

/** The queue entries for some freed ids, each with a deadline 24 h after `now` (frozen format: [{id, notBefore}]). */
export function newQueueEntries(ids, now) {
  return ids.map((id) => ({ id, notBefore: now + DELETE_DELAY_MS }));
}

/** A queue entry that the processor can act on: an object with a file id and a finite numeric notBefore. */
export function isQueueEntry(e) {
  return isObj(e) && isFileId(e.id) && typeof e.notBefore === 'number' && Number.isFinite(e.notBefore);
}

/**
 * What a run has to do with a parsed queue at time `now`: `due` are the well-formed entries with notBefore <= now, in queue order, as
 * {id, notBefore}; `dropped` is the JSON text of each entry that isn't well-formed (dropped without a delete: a stray `b_...` id can never
 * delete a backup, §4.8). Entries that are not due yet are in neither.
 */
export function planDueDeletes(list, now) {
  const due = [];
  const dropped = [];
  for (const e of list) {
    if (!isQueueEntry(e)) dropped.push(String(JSON.stringify(e)));
    else if (e.notBefore <= now) due.push({ id: e.id, notBefore: e.notBefore });
  }
  return { due, dropped };
}

/**
 * The later-entry rule (§4.8, frozen, both apps): does the queue hold an entry for `id` that is still in the future at `now`, wherever it
 * sits in the queue? Then a due entry of that id deletes nothing, so a file goes no sooner than 24 h after its last release.
 */
export function queueHoldsLaterEntry(list, id, now) {
  return list.some((e) => isQueueEntry(e) && e.id === id && e.notBefore > now);
}

/**
 * The fresh queue without the entries a run has processed: each `done` entry ({id, notBefore}) removes the first entry that has both, each
 * `dropped` text the first entry whose JSON text it is, one occurrence per processed entry, so entries appended meanwhile (even for the
 * same id) stay. Returns a new array.
 */
export function removeQueueEntries(list, done, dropped) {
  const out = list.slice();
  for (const d of done) {
    const i = out.findIndex((e) => isQueueEntry(e) && e.id === d.id && e.notBefore === d.notBefore);
    if (i >= 0) out.splice(i, 1);
  }
  for (const text of dropped) {
    const i = out.findIndex((e) => String(JSON.stringify(e)) === text);
    if (i >= 0) out.splice(i, 1);
  }
  return out;
}

/** The file ids among `candidates` that no item of `list` references any more (classic's `filesFreed`). */
export function freedFiles(candidates, list) {
  const used = taskRefs(list);
  return [...candidates].filter((id) => isFileId(id) && !used.has(id));
}

/**
 * Queue freed files for deletion (in-lock, synchronous): one `{ id, notBefore: now + 24 h }` entry per distinct file id among `ids`,
 * appended to whatever the queue holds (an existing entry is never changed or removed: the processor lets the latest one decide). An absent
 * or '' queue starts empty; an unreadable one is replaced by an array of only the new entries (one warning). A failed write is one warning
 * and a `failed` result, and no action is ever refused because of it (§4.4: the orphan is accepted). Result
 * `{ status: 'written' | 'noop' | 'failed', replaced, cause?, error? }`.
 */
export function queueFileDeletes(held, env, ids, options = {}) {
  assertEnv(held, env, 'queueFileDeletes');
  if (!Array.isArray(ids)) throw fail('queueFileDeletes', 'ids must be an array');
  const { now = Date.now() } = checkOptions('queueFileDeletes', options);
  if (!Number.isFinite(now)) throw fail('queueFileDeletes', 'options.now must be a finite number');
  const unique = [...new Set(ids)].filter(isFileId);
  if (unique.length === 0) return { status: 'noop', replaced: false };

  const couldNot = () => console.warn(`${KEYS.pendingDeletes} couldn't be written; ${unique.length} files stay as orphans`);
  let raw;
  try {
    raw = env.local.get(KEYS.pendingDeletes);
  } catch (err) {
    couldNot();
    return failure(err, { replaced: false });
  }
  const verdict = readVerdict(KEYS.pendingDeletes, raw);
  const replaced = verdict.state === 'unreadable';
  const list = verdict.state === 'ok' ? verdict.value : [];
  try {
    env.local.set(KEYS.pendingDeletes, JSON.stringify(list.concat(newQueueEntries(unique, now))));
  } catch (err) {
    guard(err);
    if (replaced) console.warn(`${KEYS.pendingDeletes} was unreadable and has been replaced`);
    couldNot();
    return failure(err, { replaced });
  }
  if (replaced) console.warn(`${KEYS.pendingDeletes} was unreadable and has been replaced`);
  return { status: 'written', replaced };
}

// ---------------------------------------------------------------------------------------------------------------------
// The processor
// ---------------------------------------------------------------------------------------------------------------------

function outcome(state, stopped, queueWrite, dropped, error) {
  const out = { deleted: state.deleted, done: state.done.length, dropped, stopped, queueWrite };
  if (error !== undefined) out.error = error;
  return out;
}

/**
 * Delete the files of every due queue entry that nothing holds (in-lock). An outdated tab deletes none (`outdated`, v1.7.0): it stops before
 * it reads anything, or, when the flag comes during a run, before the next entry. Classic's `runDueDeletes` rule for rule, plus v2's holders:
 *   1. `files` null: stop `unavailable`. 2. Read the queue; nothing due and nothing ill-formed: done; a queue that can't be planned (an
 *   ill-formed entry nested too deeply to print) stops the run: `queue`, with the error and no end write. 3. Read the backups as holders; an
 *   incomplete view stops the run (`backups`) before any delete. A stop in 1 or 3 writes nothing.
 *   4. For each due entry, in one synchronous step from the reads to the start of the delete: the token (`lock`), the flag, `mayContinue()`
 *   (`caller`), `hw.tasks` readable (`tasks`) and sealed (`seal`), the marker not within 24 h of now (`marker`), `mp.protectedFiles`
 *   readable (`protected`), `mp.tiles` and `mp.settings` complete (`tiles`, `settings`), the queue readable (`queue`); then the entry is
 *   done with no delete when a holder holds its id or the queue holds a later entry for it, else `files.delete(id)` is awaited (a failure
 *   stops the run: `delete`). A read that throws stops the run (`unavailable`) with the error and no end write.
 *   5. One end write that removes the done and the ill-formed entries from a fresh read of the queue.
 * Always `{ deleted: [ids], done, dropped, stopped, queueWrite: 'written' | 'noop' | 'failed', error? }`.
 */
export async function processDueDeletes(held, env, options = {}) {
  assertEnv(held, env, 'processDueDeletes');
  const { mayContinue = () => true } = checkOptions('processDueDeletes', options);
  if (typeof mayContinue !== 'function') throw fail('processDueDeletes', 'options.mayContinue must be a function');
  const state = { deleted: [], done: [] };
  if (isOutdated(env)) return outcome(state, 'outdated', 'noop', 0); // the queue stays for a tab of the current build

  // 1. The file store.
  if (env.files === null) return outcome(state, 'unavailable', 'noop', 0);
  const { local, files } = env;

  // 2. The queue.
  let queueRaw;
  try {
    queueRaw = local.get(KEYS.pendingDeletes);
  } catch (err) {
    return outcome(state, 'unavailable', 'noop', 0, err);
  }
  const first = readVerdict(KEYS.pendingDeletes, queueRaw);
  if (first.state !== 'ok') return outcome(state, null, 'noop', 0);
  let plan;
  try {
    plan = planDueDeletes(first.value, Date.now());
  } catch (err) {
    // An ill-formed entry that JSON.stringify can't print (nesting JSON.parse accepted): the queue can't be planned, so the run stops with
    // no delete and no end write. Guarded here, never inside classic's `planDueDeletes` (ported word for word).
    return outcome(state, 'queue', 'noop', 0, err);
  }
  if (plan.due.length === 0 && plan.dropped.length === 0) return outcome(state, null, 'noop', 0);

  // 3. The backups, once per run (only v2 writes `b_` records, and only under the lock this run holds).
  const backups = await readBackupHolders(env);
  if (!isHeld(held)) return outcome(state, 'lock', 'noop', 0);
  if (!backups.complete) return outcome(state, 'backups', 'noop', 0);
  const backupIds = new Set(backups.ids);

  // 4. The loop.
  let stopped = null;
  let stopError;
  let seen = null; // hw.tasks as last read: its string, its verdict, its references and its computed seal (made again only when the string changed)
  for (const entry of plan.due) {
    // From here to the start of files.delete nothing is awaited: the checks and the delete's transaction share one task.
    if (!isHeld(held)) {
      stopped = 'lock';
      break;
    }
    if (isOutdated(env)) {
      stopped = 'outdated';
      break;
    }
    if (!mayContinue()) {
      stopped = 'caller';
      break;
    }
    let step;
    try {
      step = readStep(local, seen);
    } catch (err) {
      return outcome(state, 'unavailable', 'noop', 0, err); // a throwing read: no more deletes and no end write
    }
    seen = step.seen;
    if (step.stop !== null) {
      stopped = step.stop;
      break;
    }
    const holdsIt = step.protectedIds.has(entry.id) || step.tiles.ids.includes(entry.id) || step.settings.ids.includes(entry.id)
      || backupIds.has(entry.id) || seen.refs.has(entry.id) || queueHoldsLaterEntry(step.queue, entry.id, Date.now());
    if (holdsIt) {
      state.done.push(entry);
      continue;
    }
    try {
      await files.delete(entry.id); // the call, and so the transaction, starts now, in this step
    } catch (err) {
      guard(err);
      stopped = 'delete';
      stopError = err;
      break;
    }
    state.deleted.push(entry.id);
    state.done.push(entry);
  }

  // 5. The end write.
  if (state.done.length === 0 && plan.dropped.length === 0) return outcome(state, stopped, 'noop', 0, stopError);
  if (!isHeld(held)) return outcome(state, 'lock', 'noop', 0);
  let freshRaw;
  try {
    freshRaw = local.get(KEYS.pendingDeletes);
  } catch (err) {
    return outcome(state, stopped, 'failed', 0, stopError ?? err);
  }
  const fresh = readVerdict(KEYS.pendingDeletes, freshRaw);
  if (fresh.state !== 'ok') return outcome(state, stopped, 'noop', 0, stopError);
  try {
    local.set(KEYS.pendingDeletes, JSON.stringify(removeQueueEntries(fresh.value, state.done, plan.dropped)));
  } catch (err) {
    guard(err);
    return outcome(state, stopped, 'failed', 0, stopError ?? err);
  }
  return outcome(state, stopped, 'written', plan.dropped.length, stopError);
}

/**
 * The keys as holders, read in one synchronous step in a fixed order, each read followed by its check: everything that stops a run but the
 * queue (v1.7.3: split out of `readStep`, so cleanup.js stops where the processor does). `seen` is the step before's (null for the first):
 * the list's string, verdict, references and computed seal, made again only when the string changed; the stored seal is read each time.
 * Throws when a read does. `{ stop: reason | null, seen }`, and with no stop also `{ protectedIds, tiles, settings, tilesRaw, settingsRaw }`.
 */
export function readHolders(local, seen) {
  const stop = (reason) => ({ stop: reason, seen });
  const tasksRaw = local.get(KEYS.tasks);
  if (seen === null || seen.raw !== tasksRaw) {
    const verdict = readVerdict(KEYS.tasks, tasksRaw);
    const seal = verdict.state === 'ok' ? sealOf(tasksRaw) : null; // absent and '' have no seal to check
    seen = { raw: tasksRaw, verdict, seal, refs: verdict.state === 'ok' ? taskRefs(verdict.value) : new Set() };
  }
  if (seen.verdict.state === 'unreadable') return stop('tasks');
  const seal = local.get(KEYS.seal);
  if (tasksRaw !== null && tasksRaw !== '' && seal !== seen.seal) return stop('seal');
  const marker = local.get(KEYS.sealBroken);
  if (marker !== null && marker !== '') {
    const at = Number(marker);
    if (Number.isFinite(at) && Math.abs(Date.now() - at) < DELETE_DELAY_MS) return stop('marker');
  }
  const protectedFiles = readProtected(local.get(KEYS.protectedFiles));
  if (!protectedFiles.ok) return stop('protected');
  const tilesRaw = local.get(KEYS.tiles);
  const tiles = tilesHolders(tilesRaw);
  if (!tiles.complete) return stop('tiles');
  const settingsRaw = local.get(KEYS.settings);
  const settings = settingsHolders(settingsRaw);
  if (!settings.complete) return stop('settings');
  return { stop: null, seen, protectedIds: new Set(protectedFiles.ids), tiles, settings, tilesRaw, settingsRaw };
}

/**
 * The reads of one entry's step of the processor: `readHolders`, then the queue. Throws when a read does (the caller stops the run with
 * `unavailable`). `{ stop: reason | null, seen, protectedIds, tiles, settings, queue }`.
 */
function readStep(local, seen) {
  const holders = readHolders(local, seen);
  if (holders.stop !== null) return holders;
  const queue = readVerdict(KEYS.pendingDeletes, local.get(KEYS.pendingDeletes));
  if (queue.state !== 'ok') return { stop: 'queue', seen: holders.seen };
  return { ...holders, queue: queue.value };
}

/**
 * The maintenance the load and the 20-minute tick run: under the `mp.tasks` lock (`mode` and `locks` as `withTasksLock` takes them),
 * `recomputeProtected` and then `processDueDeletes` (whatever the recompute's status: the processor re-reads every holder per entry and
 * stops on what it can't read). Resolves `{ protect, process }`. In an outdated tab it is a recompute that only adds; `mayContinue` stands the
 * processor down while the store decides a seal mismatch. The lock is requested with `local: env.local` (v1.2.3), so every read of the two
 * functions follows `withTasksLock`'s fresh-read check; a `StaleReadError` rejects it as it is (nothing ran, nothing was written).
 */
export async function runFileMaintenance(env, options = {}) {
  const { mode, locks, mayShrink = true, mayContinue = () => true } = checkOptions('runFileMaintenance', options);
  const lockOptions = { local: env.local }; // the fresh-read guard (v1.2.3): every read below comes after its check
  if (mode !== undefined) lockOptions.mode = mode;
  if (locks !== undefined) lockOptions.locks = locks;
  return withTasksLock(async (held) => {
    const protect = await recomputeProtected(held, env, { mayShrink });
    const processed = await processDueDeletes(held, env, { mayContinue });
    return { protect, process: processed };
  }, lockOptions);
}
