// src/core/cleanup.js (v1.7.3, roadmap §4.8 "Old orphans", §4.4, §4.5; D4): the file records that nothing uses and nothing will ever delete
// (classic 1.0 left some behind), found once and, a day later, queued for deferred deletion.
//
// What it holds:
//   - The record `mp.cleanupCandidates`, `{ "scannedAt": <ms>, "bytes": <n>, "ids": ["f_…", …] }` (ids sorted, unique, at least one), and its
//     pure reader `readCleanup`. Anything else counts as no look: it is never acted on, and the next look replaces it.
//   - `findUnused` (the look) and `queueUnused` (the press), in-lock functions; `cleanupInfo`, what the Data tab shows, which only reads.
//   - `CLEANUP_STOPS`: why nothing is done, in the order they are looked at. They are the deletion processor's own stops (refs.js'
//     `readHolders`), and `no-list`: an absent or '' `hw.tasks` was never written or was lost (the app writes `[]`), and then the files are
//     what is left. `CLEANUP_REFUSALS`: the press's own two.
//
// Words. Held: the id is named by `hw.tasks`, the saved icons, the default icon, a backup's `fileIds` or `mp.protectedFiles`, or its text is
// anywhere in the raw `hw.tasks`, `mp.tiles` or `mp.settings` (an unknown field of a later version counts). Waiting: a well-formed entry of
// `mp.pendingDeletes` names it, due or not; an unreadable queue names nothing (its lost entries are what the cleanup is for). Unused: a
// stored file id neither held nor waiting, whose record has no `addedAt` (classic wrote it) or one at least 48 h old.
//
// The press queues, it does not delete: classic takes no lock, so a file its import just found and has not named yet looks unused here. The
// processor reads every holder again for each file 24 h later, and it stays the one deletion path of the app.
//
// Every awaited read comes first; the token, the flag, the stops and the holders are then read in one synchronous step, each key once, so
// what is refused and what is held are judged on the same strings.
//
// It is the one writer of `mp.cleanupCandidates` (a grep of tests/unit/core-greps.test.js) and the one user of the file store's
// `listFileIds`. It must never: delete or put a record, take the lock, write another key itself (`queueFileDeletes` writes the queue), act on an
// id the look did not record, read a blob's content, touch the DOM, log, or put a stored value into an error. A storage failure is a result with a
// `cause` (`full`, `timeout`, `unavailable`, `lock`), never a throw; a caller's mistake is a TypeError. The clock is the global.

import { ReadOnlyError, isHeld } from './adapters.js';
import { isFileId } from './ids.js';
import { DELETE_DELAY_MS, assertEnv, isOutdated, isQueueEntry, queueFileDeletes, readBackupHolders, readHolders, readProtected, scanFileIds, settingsHolders, tilesHolders } from './refs.js';
import { KEYS, isObj, parseJSON, readVerdict } from './schema.js';

/** How old a record with an `addedAt` must be before a look can call it unused. */
export const UNUSED_AGE_MS = 48 * 60 * 60 * 1000;
/** How old a look must be before its files can be queued. */
export const LOOK_AGE_MS = 24 * 60 * 60 * 1000;

export const CLEANUP_STOPS = Object.freeze(['outdated', 'files', 'backups', 'tasks', 'no-list', 'seal', 'marker', 'protected', 'tiles', 'settings']);
export const CLEANUP_REFUSALS = Object.freeze(['changed', 'too-early']);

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

const failed = (err) => ({ status: 'failed', cause: causeOf(err), error: err });
const refused = (reason) => ({ status: 'refused', reason });
const LOST = Object.freeze({ status: 'failed', cause: 'lock' });

const isCount = (n) => Number.isSafeInteger(n) && n >= 0;
const isTimeout = (err) => err !== null && typeof err === 'object' && err.name === 'TimeoutError';
const sizeOfRecord = (record) => (isObj(record) && record.blob instanceof Blob ? record.blob.size : 0);

// ---------------------------------------------------------------------------------------------------------------------
// The record
// ---------------------------------------------------------------------------------------------------------------------

/** The stored look as `{ scannedAt, bytes, ids }`, or `null` for anything that isn't one (pure). */
export function readCleanup(raw, now) {
  if (typeof raw !== 'string') return null;
  let value;
  try {
    value = parseJSON(raw);
  } catch {
    return null;
  }
  if (!isObj(value) || Object.keys(value).length !== 3) return null;
  const { scannedAt, bytes, ids } = value;
  if (!isCount(scannedAt) || scannedAt > now || !isCount(bytes)) return null;
  if (!Array.isArray(ids) || ids.length === 0) return null;
  for (let i = 0; i < ids.length; i++) {
    if (!isFileId(ids[i]) || (i > 0 && !(ids[i - 1] < ids[i]))) return null; // strictly increasing by code unit: sorted and unique
  }
  return { scannedAt, bytes, ids };
}

// ---------------------------------------------------------------------------------------------------------------------
// What both phases read
// ---------------------------------------------------------------------------------------------------------------------

/** The awaited reads: the backups as holders, and the stored file ids (`null` without a store or when the listing failed). */
async function readStore(env) {
  const backups = await readBackupHolders(env);
  let listed = null;
  if (env.files !== null) {
    try {
      listed = await env.files.listFileIds();
    } catch (err) {
      guard(err);
    }
  }
  return { backups, listed };
}

/** The keys of one synchronous step: each is read from storage once, at its first `get`. */
function keysOnce(local) {
  const values = new Map();
  return {
    get(key) {
      if (!values.has(key)) values.set(key, local.get(key));
      return values.get(key);
    },
  };
}

/**
 * The stops (synchronous): `reason`, the first of `CLEANUP_STOPS` that holds or `null`; `processorStops`, whether one holds that stops the
 * deletion processor too, whatever `reason` says; `refs`, the ids the readable list references. Throws when a read does.
 */
function viewStop(env, keys, { backups, listed }) {
  const holders = readHolders(keys, null);
  const tasksRaw = keys.get(KEYS.tasks);
  let reason = holders.stop;
  if (tasksRaw === null || tasksRaw === '') reason = 'no-list'; // never 'tasks' then, and before 'seal'
  if (!backups.complete) reason = 'backups';
  if (listed === null) reason = 'files';
  if (isOutdated(env)) reason = 'outdated';
  return { reason, processorStops: listed === null || !backups.complete || holders.stop !== null, refs: holders.seen.refs };
}

/** Every held id that a readable holder names, or whose text is in a raw key (synchronous; the whole set when `viewStop` finds no reason). */
function heldIds(keys, backups, refs) {
  const tilesRaw = keys.get(KEYS.tiles);
  const settingsRaw = keys.get(KEYS.settings);
  const protectedFiles = readProtected(keys.get(KEYS.protectedFiles));
  const held = new Set(refs);
  const sources = [
    scanFileIds(keys.get(KEYS.tasks)), scanFileIds(tilesRaw), scanFileIds(settingsRaw), tilesHolders(tilesRaw).ids, settingsHolders(settingsRaw).ids,
    backups.ids, protectedFiles.ok ? protectedFiles.ids : [],
  ];
  for (const ids of sources) for (const id of ids) held.add(id);
  return held;
}

/** The waiting ids, each with the latest `notBefore` among its entries. */
function waitingIds(raw) {
  const verdict = readVerdict(KEYS.pendingDeletes, raw);
  const waiting = new Map();
  if (verdict.state !== 'ok') return waiting;
  for (const e of verdict.value) {
    if (isQueueEntry(e)) waiting.set(e.id, Math.max(e.notBefore, waiting.get(e.id) ?? -Infinity));
  }
  return waiting;
}

// ---------------------------------------------------------------------------------------------------------------------
// The two phases (in-lock)
// ---------------------------------------------------------------------------------------------------------------------

/** Old enough to be a leftover: classic's record (no `addedAt`), or a finite `addedAt` at least 48 h ago. */
const isOldRecord = (record) => !Object.hasOwn(record, 'addedAt') || (Number.isFinite(record.addedAt) && Date.now() - record.addedAt >= UNUSED_AGE_MS);

/**
 * The look (in-lock): records in `mp.cleanupCandidates` the stored files that are unused now. It writes nothing else and deletes nothing. A
 * record that is gone or can't be read is left out; a read that times out ends the look. With none unused, a stored look is removed.
 * `{ status: 'written', count, bytes, scannedAt }`, `{ status: 'noop', count: 0 }`, `{ status: 'refused', reason }` (`CLEANUP_STOPS`) or
 * `{ status: 'failed', cause, error? }`.
 */
export async function findUnused(held, env) {
  assertEnv(held, env, 'findUnused');
  const store = await readStore(env);

  // One synchronous step: the token, the flag, the stops and the holders.
  if (!isHeld(held)) return LOST;
  let candidates;
  try {
    const keys = keysOnce(env.local);
    const { reason, refs } = viewStop(env, keys, store);
    if (reason !== null) return refused(reason);
    const inUse = heldIds(keys, store.backups, refs);
    const waiting = waitingIds(keys.get(KEYS.pendingDeletes));
    candidates = store.listed.filter((id) => !inUse.has(id) && !waiting.has(id));
  } catch (err) {
    return failed(err);
  }

  const ids = [];
  let bytes = 0;
  for (const id of candidates) {
    let record;
    try {
      record = await env.files.get(id);
    } catch (err) {
      guard(err);
      if (isTimeout(err)) return failed(err);
      continue;
    }
    if (!isHeld(held)) return LOST;
    if (!isObj(record) || !isOldRecord(record)) continue;
    ids.push(id);
    bytes += sizeOfRecord(record);
  }

  if (!isHeld(held)) return LOST;
  if (isOutdated(env)) return refused('outdated');
  const scannedAt = Date.now();
  try {
    if (ids.length === 0) {
      if (env.local.get(KEYS.cleanupCandidates) !== null) env.local.remove(KEYS.cleanupCandidates);
      return { status: 'noop', count: 0 };
    }
    env.local.set(KEYS.cleanupCandidates, JSON.stringify({ scannedAt, bytes, ids: ids.sort() }));
  } catch (err) {
    guard(err);
    return failed(err);
  }
  return { status: 'written', count: ids.length, bytes, scannedAt };
}

/**
 * The press (in-lock): queues, for 24 h from now, the files of the look dated `scannedAt` that are still stored and still neither held nor
 * waiting, and then removes the look. It deletes no record. `changed`: there is no such look any more; `too-early`: it is under 24 h old. A
 * refusal or a failed queue write leaves the look. A failed removal after the queue write is still `written`: those ids are waiting now, and
 * the next press removes the look. `kept`: how many ids are held now; `gone`: how many have no record or were waiting already.
 * `{ status: 'written', queued, kept, gone, after }`, `{ status: 'noop', kept, gone }`, `{ status: 'refused', reason }` or
 * `{ status: 'failed', cause, error? }`.
 */
export async function queueUnused(held, env, options) {
  assertEnv(held, env, 'queueUnused');
  if (options === null || typeof options !== 'object' || !Number.isSafeInteger(options.scannedAt)) {
    throw new TypeError('queueUnused: options.scannedAt must be a safe integer');
  }
  const { scannedAt } = options;
  const store = await readStore(env);

  // One synchronous step from the first read to the last write.
  if (!isHeld(held)) return LOST;
  if (isOutdated(env)) return refused('outdated');
  const now = Date.now();
  const unused = [];
  let kept = 0;
  let gone = 0;
  try {
    const keys = keysOnce(env.local);
    const look = readCleanup(keys.get(KEYS.cleanupCandidates), now);
    if (look === null || look.scannedAt !== scannedAt) return refused('changed');
    if (now - look.scannedAt < LOOK_AGE_MS) return refused('too-early');
    const { reason, refs } = viewStop(env, keys, store);
    if (reason !== null) return refused(reason);
    const inUse = heldIds(keys, store.backups, refs);
    const waiting = waitingIds(keys.get(KEYS.pendingDeletes));
    const stored = new Set(store.listed);
    for (const id of look.ids) {
      if (inUse.has(id)) kept++;
      else if (!stored.has(id) || waiting.has(id)) gone++;
      else unused.push(id);
    }
  } catch (err) {
    return failed(err);
  }

  if (unused.length > 0) {
    const queue = queueFileDeletes(held, env, unused, { now });
    if (queue.status !== 'written') return { status: 'failed', cause: queue.cause, error: queue.error };
  }
  try {
    env.local.remove(KEYS.cleanupCandidates);
  } catch (err) {
    guard(err);
    if (unused.length === 0) return failed(err);
  }
  if (unused.length === 0) return { status: 'noop', kept, gone };
  return { status: 'written', queued: unused.length, kept, gone, after: now + DELETE_DELAY_MS };
}

// ---------------------------------------------------------------------------------------------------------------------
// What the Data tab shows
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The state of the stored files, for the screen (no lock, writes nothing, never rejects for storage):
 * `{ waiting: null | { count, bytes, after }, found: null | { count, bytes, scannedAt, readyAt }, reason: null | <a CLEANUP_STOPS> }`.
 * `waiting`: the waiting ids that have a record and that nothing readable holds; `null` when the files or the keys can't be read. `bytes` is
 * `null` when a size read times out (a failing one counts 0). `after`: the latest `notBefore`; `null` for none, and while anything stops the
 * processor (nothing goes then), whatever `reason` says. `found` is the stored look alone.
 */
export async function cleanupInfo(env) {
  const store = await readStore(env);

  // One synchronous step: every key.
  const keys = keysOnce(env.local);
  let found = null;
  let view;
  let shown;
  try {
    const look = readCleanup(keys.get(KEYS.cleanupCandidates), Date.now());
    if (look !== null) found = { count: look.ids.length, bytes: look.bytes, scannedAt: look.scannedAt, readyAt: look.scannedAt + LOOK_AGE_MS };
    view = viewStop(env, keys, store);
    if (store.listed === null) return { waiting: null, found, reason: view.reason };
    const inUse = heldIds(keys, store.backups, view.refs);
    const waiting = waitingIds(keys.get(KEYS.pendingDeletes));
    shown = store.listed.filter((id) => waiting.has(id) && !inUse.has(id)).map((id) => ({ id, after: waiting.get(id) }));
  } catch {
    return { waiting: null, found, reason: isOutdated(env) ? 'outdated' : 'files' };
  }

  let bytes = 0;
  const gone = new Set();
  for (const { id } of shown) {
    try {
      const record = await env.files.get(id);
      if (record === undefined || record === null) gone.add(id);
      else bytes += sizeOfRecord(record);
    } catch (err) {
      guard(err);
      if (isTimeout(err)) {
        bytes = null;
        break;
      }
    }
  }
  const left = shown.filter(({ id }) => !gone.has(id));
  const after = left.length === 0 || view.processorStops ? null : left.reduce((latest, e) => Math.max(latest, e.after), -Infinity);
  return { waiting: { count: left.length, bytes, after }, found, reason: view.reason };
}
