// src/core/store.js (v1.2.3, parts 3a and 3b; roadmap §3, §4.4, §4.9, §4.11, §4.12): v2's store, the one module through which the new app reads
// and writes `hw.tasks` (with its seal `hw.tasksSeal`), the marker `hw.tasksSealBroken` and `mp.sealBrokenHandled`, and the three group keys
// (`hw.mp_custom_themes_v1`, `mp.settings`, `mp.tiles`), under the `mp.tasks` lock.
//
// What it holds:
//   - `createStore(options)` and the store it returns: `load`, `state`, `tasks`, `group`, `fileStore`, `on`, the writes (`mutateTasks`, the
//     operations `addItem`, `duplicateItem`, `updateItem`, `rescheduleItem` (v1.5.2: one date), `deleteItems`, `reinsertItems`, `moveItem` (v1.4.2: `top` and `bottom`), `swapItems` (v1.4.2), `clearCompleted`, `clearPastEvents`, `updateItems`, `moveItems`, `removeItems` (v1.4.3: the bulk actions, one write each), `mutateKey`, `resetGroup`, `run`,
//     `resolveForeign`), `itemJSON` (v1.3.7: a read, the JSON of the shown list's entry at an index), `rawExport`, `dismissNotice`, `resync`, `maintain`, `reportInlineFailure`, `track`, `pending`, `idle`, `close`;
//     and, from v1.2.4, `moveInlineItem` and `trackInlineMove` (the inline-data move's one write and its state), `listBackups` and
//     `deleteBackup` (a read-only store may still delete backups), and `noteBackupFailure` (the `daily` check's failure, shown once);
//     and, from v1.7.3, `findUnusedFiles`, `deleteUnusedFiles` and `cleanupInfo` (cleanup.js' look, press and state: the stored files nothing uses).
//   - The load (§4.4 "Nothing writes before the load has finished", §4.9 "Order on load", B23): `hw.tasks` is read before IndexedDB is
//     opened (5 s), then, in one `mp.tasks` hold, the v1.2.4 hooks, the marker turned into one `foreign` backup, the seal's checks, the
//     `shadow`, the migration hook. A failed or slow open never empties the shown list.
//   - The seal: written first, the old seal put back when the list write fails (classic's `restoreSeal`), checked on load, on every
//     `storage` event and inside every read-modify-write. v2 tells another 1.1+ tab's write from old code by the pair of events and by a
//     new marker (the brief's item 9), keeps a `foreign` backup of the previous state before adopting (item 10), and where no backup
//     can be written it doesn't adopt: `pendingForeign` and `resolveForeign` ("Put back" or "Keep", D30).
//   - The pipeline (item 11): the gate, the wait with `busy` after 1 s and the 20 s lock-wait failure, the fresh-read guard's
//     `StaleReadError` as a `stale` failure; `mutateTasks` (item 12's read loop, the freed files, writes only on change) and the operations
//     built on it, each patching the freshly read list by target (an id, or `{ index }`), with the inline guard of item 13 for every tasks write
//     (inline data is never edited, moved or dropped unseen; v1.2.4's `moveInlineItem` alone passes the guard the one pair it built from the
//     fresh item) and the results an undo builds on (`before` and `after`, `removed`, `from`). A call waits for the lock with a deadline
//     (`wait: 'deadline'`, the default) or, for background work, with none (`wait: 'background'`: the `lock-wait` notice after 20 s).
//   - `needFiles` (v1.4.4), an option of `addItem` and `updateItem` for a task that takes a file already stored (a saved icon): in the same
//     hold, before the fresh read, `holdFiles` (refs.js) protects the ids and looks that their records exist.
//   - The group keys (item 15): `mutateKey` (a malformed key is never written; protection before a new holder; the queue and the recompute
//     after), `resetGroup` (a `prerestore` backup, then the key removed). Write failures (item 16) are results and the `write-failed` notice.
//   - `run` (item 21): the lower layer for v1.2.4's undo, inline move and `daily` check and v1.2.5's import and restore: the pipeline, the read
//     loop, then `fn(tx)`; with `allowUnreadable` it is the way out of an unreadable `hw.tasks` (item 6's steps wait for it).
//     `tx.setActiveTheme(id, { restore })` (v1.2.5) is the one write of `hw.mp_active_theme_v1`, for a restore's themes group and its Undo.
//     `tx.markSeen({ welcomed, version })` (v1.3.3) is the one write of `mp.welcomed` and `mp.lastSeenVersion`, when a first-load dialog closes.
//   - The outdated flag (v1.7.0): `markOutdated()` sets it for good, in memory (another build is deployed; only a reload ends it). `state().outdated`
//     shows it, and `env().outdated()` hands it to refs.js, backups.js and migrate.js, which stop the background deletions and backups by it.
//   - "Export raw data" (`rawExportOf`), the debounced `shadow` and `maintain`, the pending counts and `idle()`.
//
// Every lock request passes `local: options.local` (the fresh-read guard of adapters.js). Inside the lock nothing is awaited but file-store
// calls and the functions of refs.js and backups.js (all with deadlines), the load's hooks and the 250 ms re-read; every read, patch and
// write of a key happens in one synchronous step after the last await before it, and `isHeld` is checked after every await.
//
// It must never: write a key outside the ones above, `hw.mp_active_theme_v1` (`tx.setActiveTheme` only), `mp.welcomed` or `mp.lastSeenVersion` (`tx.markSeen` only) or `mp.lockGen` (adapters.js does), touch `localStorage` or `indexedDB` itself (only
// through the adapters it is given), log, alert, confirm or prompt, touch the DOM, put a stored value into an error or a notice (notices
// hold ids, counts, causes and times only), write before the load has finished or over an unreadable list, adopt an old tab's list without
// a `foreign` backup or the pending state, or report a failed write as a success. The clock and the timers are the globals `Date.now()`,
// `setTimeout` and `clearTimeout`, looked up at call time.

import { OPEN_TIMEOUT_MS, ReadOnlyError, StaleReadError, isHeld, sealOf, withTasksLock } from './adapters.js';
import { copyBackup, createBackup, deleteBackup as deleteBackupIn, listBackups } from './backups.js';
import { createBus } from './bus.js';
import { cleanupInfo as readCleanupInfo, findUnused, queueUnused } from './cleanup.js';
import { openFileStore } from './db.js';
import { isFileId, newTaskId } from './ids.js';
import { casPatch, jobFileIds } from './inline.js';
import { DELETE_DELAY_MS, freedFiles, holdFiles, queueFileDeletes, recomputeProtected, runFileMaintenance, scanFileIds, settingsHolders, taskFileIds, tilesHolders, withProtection } from './refs.js';
import { KEYS, LEGACY_INLINE, findItemIndex, holdsInlineData, insertAt, isInlineAttachment, isObj, isPastEvent, itemView, listView, moveInList, parseJSON, patchItem, placeOf, readVerdict } from './schema.js';
import { compareVersions, isVersion } from './semver.js';
import { isDate } from './time.js';

export const BUSY_AFTER_MS = 1000;
export const LOCK_WAIT_MS = 20000;
export const SEAL_REREAD_MS = 250;
export const SHADOW_DEBOUNCE_MS = 5000;
export const FOREIGN_SEALS_MAX = 100;
export const GROUP_KEYS = Object.freeze([KEYS.themes, KEYS.settings, KEYS.tiles]);
export const RAW_EXPORT_KEYS = Object.freeze([KEYS.tasks, KEYS.themes, KEYS.settings, KEYS.tiles]);
export const INLINE_CAUSE_ORDER = Object.freeze(['full', 'unavailable', 'unreadable']);

const KINDS = Object.freeze(['save', 'import', 'restore', 'export', 'background']);
const OPTION_NAMES = Object.freeze(['adapters', 'local', 'app', 'build', 'openTimeoutMs', 'locks']);

function fail(fnName, what) {
  return new TypeError(`${fnName}: ${what}`);
}

/** `full` for a quota error, `timeout` for a deadline, `unavailable` for anything else. */
function causeOf(err) {
  const name = err !== null && typeof err === 'object' ? err.name : undefined;
  if (name === 'QuotaExceededError') return 'full';
  if (name === 'TimeoutError') return 'timeout';
  return 'unavailable';
}

function throwLater(err) {
  setTimeout(() => {
    throw err;
  }, 0);
}

/** Run `fn`, ignore any failure but a ReadOnlyError (a wiring bug, thrown as it is). Whether it worked. */
function attempt(fn) {
  try {
    fn();
    return true;
  } catch (err) {
    if (err instanceof ReadOnlyError) throw err;
    return false;
  }
}

const isNonEmpty = (s) => typeof s === 'string' && s !== '';
/** undo.js' `isIndex` (v1.4.3, B38: copied here, undo.js is not changed): a safe integer >= 0. */
const isIndex = (n) => Number.isSafeInteger(n) && n >= 0;
const hasObjectItem = (list) => list.some(isObj);

/** The seal state of a read: `none` (no list: any seal is ignored), `ok`, `missing` (no seal) or `mismatch` (classic's `sealStatus`). */
function sealStateOf(raw, seal) {
  if (raw === null || raw === '') return 'none';
  if (seal === null) return 'missing';
  return seal === sealOf(raw) ? 'ok' : 'mismatch';
}

/** One synchronous read of the list, its seal, the marker and `mp.sealBrokenHandled`; the parse is made on first use. A get that throws throws. */
function readTasks(local) {
  const raw = local.get(KEYS.tasks);
  const seal = local.get(KEYS.seal);
  const marker = local.get(KEYS.sealBroken);
  const handled = local.get(KEYS.sealBrokenHandled);
  const ss = sealStateOf(raw, seal);
  let verdict = null;
  return {
    raw,
    seal,
    marker,
    handled,
    ss,
    get verdict() {
      if (verdict === null) verdict = readVerdict(KEYS.tasks, raw);
      return verdict;
    },
    get unreadable() {
      return this.verdict.state === 'unreadable';
    },
    get sealed() {
      return ss === 'none' || ss === 'ok';
    },
    /** A fresh parse the caller owns (an absent or '' list is `[]`). */
    get list() {
      return this.verdict.value;
    },
  };
}

/** Whether the marker holds a finite number within 24 h of now, behind or ahead (`refs.js`'s `'marker'` stop). */
function withinHold(marker) {
  const at = Number(marker);
  return Number.isFinite(at) && Math.abs(Date.now() - at) < DELETE_DELAY_MS;
}

const countChanged = (list, since) => list.filter((it) => isObj(it) && Number.isFinite(it.updatedAt) && it.updatedAt > since).length;

/**
 * "Export raw data" (§4.4, §4.12, frozen format): the raw strings of the keys of RAW_EXPORT_KEYS that failed to parse, each labelled with its
 * key name, as `{ name, text }`, or null when none did. `get(key)` returns a raw string or null. It reads no other key.
 */
export function rawExportOf(get, now = Date.now()) {
  if (typeof get !== 'function') throw fail('rawExportOf', 'get must be a function');
  if (!Number.isFinite(now)) throw fail('rawExportOf', 'now must be a finite number');
  const keys = {};
  for (const key of RAW_EXPORT_KEYS) {
    const raw = get(key);
    if (readVerdict(key, raw ?? null).state === 'unreadable') keys[key] = raw;
  }
  if (Object.keys(keys).length === 0) return null;
  const exportedAt = new Date(now).toISOString();
  return {
    name: `master-procrastinator-raw-${exportedAt.slice(0, 10)}.json`,
    text: JSON.stringify({ rawExport: 1, exportedAt, keys }, null, 2),
  };
}

const isLocalAdapter = (l) => l !== null && typeof l === 'object' && ['get', 'set', 'remove', 'keys', 'onChange'].every((m) => typeof l[m] === 'function');

/**
 * The store. `options`: `adapters` (`{ mode, idb, preview, local? }`), `local` (default `adapters.local`), `app` (a version) and `build` (a
 * non-empty string), both required, `openTimeoutMs` (default 5 s) and `locks` (real mode only). Reads and writes nothing until `load()`.
 */
export function createStore(options) {
  if (options === null || typeof options !== 'object') throw fail('createStore', 'options must be an object');
  for (const name of Object.keys(options)) {
    if (!OPTION_NAMES.includes(name)) throw fail('createStore', 'an option is not one of the known ones');
  }
  const { adapters, app, build } = options;
  if (adapters === null || typeof adapters !== 'object') throw fail('createStore', 'options.adapters must be an object');
  const mode = adapters.mode;
  if (mode !== 'real' && mode !== 'preview') throw fail('createStore', "options.adapters.mode must be 'real' or 'preview'");
  if (adapters.idb === null || typeof adapters.idb !== 'object' || typeof adapters.idb.open !== 'function') {
    throw fail('createStore', 'options.adapters.idb must be an idb adapter');
  }
  const local = options.local === undefined ? adapters.local : options.local;
  if (!isLocalAdapter(local)) throw fail('createStore', 'options.local must be a local adapter');
  if (typeof app !== 'string' || !isVersion(app)) throw fail('createStore', 'options.app must be a version');
  if (!isNonEmpty(build)) throw fail('createStore', 'options.build must be a non-empty string');
  const openTimeoutMs = options.openTimeoutMs === undefined ? OPEN_TIMEOUT_MS : options.openTimeoutMs;
  if (typeof openTimeoutMs !== 'number' || !(openTimeoutMs > 0)) throw fail('createStore', 'options.openTimeoutMs must be a positive number');
  if (options.locks !== undefined) {
    if (mode !== 'real') throw fail('createStore', "options.locks is only allowed in 'real' mode");
    if (options.locks === null || typeof options.locks !== 'object' || typeof options.locks.request !== 'function') {
      throw fail('createStore', 'options.locks must be a lock helper');
    }
  }

  const bus = createBus();

  // ---------------------------------------------------------------------------------------------------------------------------------
  // The state
  // ---------------------------------------------------------------------------------------------------------------------------------

  let phase = 'new';
  let readOnly = null;
  let filesState = 'opening';
  let filesCause = null;
  let files = null;
  let closed = false;
  let busyNow = false;
  let outdated = false;

  const groupInfo = Object.fromEntries(GROUP_KEYS.map((k) => [k, { raw: null, state: 'absent' }]));
  const reportedCauses = new Set();
  let inlineCount = 0;
  let movingCount = 0;
  const failureNoted = new Set();
  const notices = [];

  /** The memory: `{ raw, list }` of the last list this store adopted under a matching seal or wrote; null until the load's seal step. */
  let memory = null;
  /** The list the load read at step 2 (what the screen shows while the load runs), and the list a load that can't copy its shadow shows. */
  let loadRead = null;
  let display = null;
  /** The raw `hw.tasksSealBroken` string (or null) at the last consistent look. */
  let lastMarker = null;
  let prevSeal = null;
  let lastPaired = null;
  const foreignSeals = new Set();
  const decisions = new Set();
  /** `{ raw, id }` of the `foreign` backup a restarted decision keeps (item 10). */
  let kept = null;
  /** `{ source, cause, previous, rawR, markerRef }` while a confirmed mismatch couldn't be backed up (item 10). */
  let pending = null;
  let loadStepsPending = false;
  let hooks = {};
  let markerHoldUntil = 0;
  let eventsDuring = false;

  let depth = 0;
  let dirty = false;
  let snap = null;

  function mark() {
    snap = null;
    dirty = true;
    if (depth === 0) flushState();
  }

  function flushState() {
    dirty = false;
    if (bus.listenerCount('state') > 0) bus.emit('state', state());
  }

  function batch(fn) {
    depth++;
    try {
      return fn();
    } finally {
      depth--;
      if (depth === 0 && dirty) flushState();
    }
  }

  const inlineCauseList = () => INLINE_CAUSE_ORDER.filter((c) => reportedCauses.has(c) || (c === 'unavailable' && filesState === 'unavailable'));

  function state() {
    if (snap === null) {
      snap = Object.freeze({
        phase,
        readOnly,
        files: filesState,
        filesCause,
        busy: busyNow,
        outdated,
        groups: Object.freeze(Object.fromEntries(GROUP_KEYS.map((k) => [k, groupInfo[k].state === 'unreadable' ? 'malformed' : 'ok']))),
        inline: Object.freeze({ count: inlineCount, causes: Object.freeze(inlineCauseList()), moving: movingCount > 0 }),
        pendingForeign: pending === null ? null : Object.freeze({ source: pending.source, cause: pending.cause }),
        notices: Object.freeze(notices.slice()),
      });
    }
    return snap;
  }

  const sameData = (a, b) => {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch {
      return false;
    }
  };

  /** One notice per id, in the order first shown; the same id replaces it in place and an identical one changes nothing. */
  function setNotice(id, kind, data = {}) {
    const notice = Object.freeze({ id, kind, ...data });
    const i = notices.findIndex((n) => n.id === id);
    if (i === -1) notices.push(notice);
    else if (sameData(notices[i], notice)) return;
    else notices[i] = notice;
    mark();
  }

  function removeNotice(id) {
    const i = notices.findIndex((n) => n.id === id);
    if (i === -1) return;
    notices.splice(i, 1);
    mark();
  }

  const emitChange = (what) => bus.emit('change', { what });

  function shownSource() {
    return memory ?? display ?? loadRead;
  }

  /** v1.3.7 (item 3): the JSON string of the shown list's entry at `index` when it is an object (printable), else `null`. A read. */
  function itemJSON(index) {
    if (!Number.isSafeInteger(index) || index < 0) throw fail('itemJSON', 'index must be a non-negative integer');
    const src = shownSource();
    const it = src === null ? undefined : src.list[index];
    return isObj(it) ? printable(it) : null;
  }

  let tasksCache = null;
  function tasks() {
    const src = shownSource();
    if (tasksCache !== null && tasksCache.src === src) return tasksCache.value;
    const value = Object.freeze({ raw: src === null ? null : src.raw, views: listView(src === null ? [] : src.list) });
    tasksCache = { src, value };
    return value;
  }

  function refreshInline() {
    const src = shownSource();
    const count = src === null ? 0 : src.list.filter((it) => isObj(it) && holdsInlineData(it)).length;
    inlineCount = count;
    if (count > 0) setNotice('inline', 'inline', { count, causes: inlineCauseList(), moving: movingCount > 0 });
    else removeNotice('inline');
    mark();
  }

  // The pending operations (item 20).
  const counts = { save: 0, import: 0, restore: 0, export: 0, background: 0 };
  const idleWaiters = [];
  const totalOf = (kinds) => kinds.reduce((n, k) => n + counts[k], 0);

  function begin(kind) {
    counts[kind]++;
    let over = false;
    return () => {
      if (over) return;
      over = true;
      counts[kind]--;
      for (const w of idleWaiters.slice()) {
        if (totalOf(w.kinds) === 0) {
          idleWaiters.splice(idleWaiters.indexOf(w), 1);
          w.resolve();
        }
      }
    };
  }

  const checkKind = (fnName, kind) => {
    if (!KINDS.includes(kind)) throw fail(fnName, 'kind must be one of save, import, restore, export, background');
  };

  function track(promise, kind) {
    checkKind('track', kind);
    if (promise === null || typeof promise !== 'object' || typeof promise.then !== 'function') throw fail('track', 'promise must be a promise');
    const end = begin(kind);
    promise.then(end, end);
    return promise;
  }

  function pendingCounts() {
    return Object.freeze({ total: totalOf(KINDS), ...counts });
  }

  function idle({ kinds = KINDS } = {}) {
    if (!Array.isArray(kinds)) return Promise.reject(fail('idle', 'kinds must be an array'));
    for (const k of kinds) {
      if (!KINDS.includes(k)) return Promise.reject(fail('idle', 'kinds holds an unknown kind'));
    }
    if (totalOf(kinds) === 0) return Promise.resolve();
    return new Promise((resolve) => idleWaiters.push({ kinds: [...kinds], resolve }));
  }

  // ---------------------------------------------------------------------------------------------------------------------------------
  // Waits, locks and the busy state (item 11)
  // ---------------------------------------------------------------------------------------------------------------------------------

  /** What refs.js, backups.js and migrate.js get. `outdated` is a function: an env outlives an `await`, and the flag may come during one. */
  const env = () => ({ local, files, outdated: () => outdated });
  const waiters = new Set();
  const aborts = new Set();
  const lockWaits = new Set();

  function lockOptions(lockLocal, signal, onGranted) {
    const o = { mode, local: lockLocal };
    if (options.locks !== undefined) o.locks = options.locks;
    if (signal !== undefined) o.signal = signal;
    if (onGranted !== undefined) o.onGranted = onGranted;
    return o;
  }

  function refreshBusy() {
    const on = [...waiters].some((w) => w.on);
    if (on !== busyNow) {
      busyNow = on;
      mark();
    }
  }

  /**
   * A call that waits for the lock: `busy` after BUSY_AFTER_MS, a deadline of LOCK_WAIT_MS (a mutation) or the `lock-wait` notice (the load).
   * `startWaiter` ends the deadline (or the notice) at the grant; `busy` stays on for a mutation until its call ends (a decision inside the
   * lock is waiting too), and ends at the grant for the load. A background wait (`busy: false`, v1.2.4: the inline move and the `daily`
   * check) has no deadline and never shows `busy`, only the `lock-wait` notice after LOCK_WAIT_MS; it stays in `waiters` until its call
   * ends (`keep`), so `close()` aborts it before and after the grant.
   */
  function makeWaiter({ deadline, busy = true, keep = deadline }) {
    const w = { on: false, ac: new AbortController(), busyTimer: null, deadlineTimer: null, granted: false, timedOut: false, keepBusy: keep, noticeShown: false };
    if (busy) {
      w.busyTimer = setTimeout(() => {
        w.on = true;
        refreshBusy();
      }, BUSY_AFTER_MS);
    }
    w.deadlineTimer = setTimeout(() => {
      if (deadline) {
        w.timedOut = true;
        w.ac.abort();
      } else {
        w.noticeShown = true;
        setNotice('lock-wait', 'lock-wait', { since: Date.now() });
      }
    }, LOCK_WAIT_MS);
    waiters.add(w);
    return w;
  }

  /** The `lock-wait` notice goes when the last waiter that shows it has been granted or has ended. */
  function dropWaitNotice(w) {
    if (!w.noticeShown) return;
    w.noticeShown = false;
    if (![...waiters].some((o) => o !== w && o.noticeShown)) removeNotice('lock-wait');
  }

  function startWaiter(w) {
    w.granted = true;
    clearTimeout(w.deadlineTimer);
    w.deadlineTimer = null;
    w.noticeShown = false;
    if (![...waiters].some((o) => o.noticeShown)) removeNotice('lock-wait');
    if (!w.keepBusy) endWaiter(w);
  }

  function endWaiter(w) {
    clearTimeout(w.busyTimer);
    clearTimeout(w.deadlineTimer);
    w.busyTimer = null;
    w.deadlineTimer = null;
    waiters.delete(w);
    dropWaitNotice(w);
    refreshBusy();
  }

  /** A lock request for background work: no deadline; `close()` aborts it. */
  async function requestBackground(fn) {
    const ac = new AbortController();
    aborts.add(ac);
    try {
      return await withTasksLock(fn, lockOptions(local, ac.signal));
    } catch (err) {
      if (closed && ac.signal.aborted) return undefined;
      throw err;
    } finally {
      aborts.delete(ac);
    }
  }

  /** The load's request: no deadline, a `StaleReadError` requests again at once, the timers run on from the first request. */
  async function requestLoadLock(fn) {
    const w = makeWaiter({ deadline: false });
    try {
      for (;;) {
        try {
          return await withTasksLock(async (held) => {
            startWaiter(w);
            return fn(held);
          }, lockOptions(local, w.ac.signal));
        } catch (err) {
          if (!w.granted && err instanceof StaleReadError && !closed) continue;
          if (closed && !w.granted && w.ac.signal.aborted) return undefined;
          throw err;
        }
      }
    } finally {
      endWaiter(w);
    }
  }

  /** A wait inside the lock (the 250 ms re-read); false when `close()` ended it. */
  function inLockWait(ms) {
    return new Promise((resolve) => {
      const entry = { resolve };
      entry.timer = setTimeout(() => {
        lockWaits.delete(entry);
        resolve(true);
      }, ms);
      lockWaits.add(entry);
    });
  }

  const isDead = (held) => closed || !isHeld(held);

  // ---------------------------------------------------------------------------------------------------------------------------------
  // Reads, the seal's writes, and adopting
  // ---------------------------------------------------------------------------------------------------------------------------------

  /** A synchronous read, or null when the storage throws. */
  function readNow() {
    try {
      return readTasks(local);
    } catch {
      return null;
    }
  }

  function addForeign(seal) {
    foreignSeals.delete(seal);
    foreignSeals.add(seal);
    while (foreignSeals.size > FOREIGN_SEALS_MAX) foreignSeals.delete(foreignSeals.values().next().value);
  }

  /** What the store records from `local.onChange` (item 9): reads no storage. */
  function record(e) {
    if (e.key === null) {
      prevSeal = null;
      return;
    }
    if (e.key === KEYS.seal) {
      prevSeal = e.newValue;
      return;
    }
    if (e.key !== KEYS.tasks) return;
    const v = e.newValue;
    if (v !== null) {
      if (prevSeal !== null && prevSeal === sealOf(v)) {
        lastPaired = v;
        for (const d of decisions) d.answered = v;
      } else if (memory !== null && v !== memory.raw) {
        addForeign(sealOf(v));
      }
    }
    prevSeal = null;
  }

  /**
   * Suspect (Words): a read with seal state ok whose raw differs from `rawRef` and from the last paired string, and either whose seal is
   * a foreign seal or for which the stored marker is present, not '' and differs from `markerRef`.
   */
  function isSuspect(R, rawRef, markerRef) {
    if (R.ss !== 'ok') return false;
    if (R.raw === rawRef || R.raw === lastPaired) return false;
    if (foreignSeals.has(R.seal)) return true;
    return isNonEmpty(R.marker) && R.marker !== markerRef;
  }

  function setMemory(raw, list, marker) {
    memory = { raw, list };
    lastMarker = marker;
    kept = null;
    display = null;
    for (const d of decisions) d.answered = null;
    refreshInline();
  }

  function enterReadOnly(why, hookNotice) {
    batch(() => {
      phase = 'read-only';
      readOnly = why;
      let rawExport = false;
      try {
        rawExport = rawExportOf((k) => local.get(k)) !== null;
      } catch {
        rawExport = false;
      }
      setNotice('read-only', 'read-only', { why, rawExport, ...(hookNotice === undefined || hookNotice === null ? {} : { notice: hookNotice }) });
      mark();
    });
  }

  function leaveReadOnly() {
    phase = 'ready';
    readOnly = null;
    removeNotice('read-only');
    mark();
  }

  function clearPending() {
    if (pending === null) return;
    pending = null;
    removeNotice('foreign-unsaved');
    mark();
  }

  /** Adopt a read (no write): the memory, the last marker, `inline`, 'change'. A store that was read-only 'unreadable' becomes ready. */
  function adoptRead(R, marker = R.marker) {
    batch(() => {
      setMemory(R.raw, R.list, marker);
      if (readOnly === 'unreadable' && !loadStepsPending) leaveReadOnly();
      emitChange('tasks');
    });
  }

  const resealOf = (R) => attempt(() => local.set(KEYS.seal, sealOf(R.raw)));

  /**
   * Item 8: write the list's string in one synchronous step, seal first; when the list write throws put the old seal back as classic's
   * `restoreSeal` does (`remove` when it was absent, else `set(old)`, and `remove` when that throws). `{ ok: true }` or
   * `{ ok: false, cause, error }`.
   */
  function writeTasks(raw) {
    const failure = (error) => ({ ok: false, cause: causeOf(error), error });
    let old;
    try {
      old = local.get(KEYS.seal);
    } catch (error) {
      return failure(error);
    }
    const restore = () => {
      let current;
      try {
        current = local.get(KEYS.seal);
      } catch {
        current = undefined;
      }
      if (current === old) return;
      try {
        if (old === null) local.remove(KEYS.seal);
        else local.set(KEYS.seal, old);
      } catch (err) {
        if (err instanceof ReadOnlyError) throw err;
        attempt(() => local.remove(KEYS.seal));
      }
    };
    try {
      local.set(KEYS.seal, sealOf(raw));
    } catch (error) {
      if (error instanceof ReadOnlyError) throw error;
      restore();
      return failure(error);
    }
    try {
      local.set(KEYS.tasks, raw);
    } catch (error) {
      if (error instanceof ReadOnlyError) throw error;
      restore();
      return failure(error);
    }
    prevSeal = null;
    lastPaired = raw;
    return { ok: true };
  }

  const writeFailed = (cause, key) => setNotice('write-failed', 'write-failed', { cause, key });

  // ---------------------------------------------------------------------------------------------------------------------------------
  // Deciding (item 10)
  // ---------------------------------------------------------------------------------------------------------------------------------

  /**
   * Confirmed (§4.4's "confirmed mismatch"): R is unreadable; R is absent or '' while `previous` holds an object item; R's seal is missing or
   * mismatched and its string isn't `previous`'s (or `previous` is null: the load); R is suspect.
   */
  function isConfirmed(R, previous, markerRef) {
    if (R.unreadable) return true;
    if (R.ss === 'none') return previous !== null && hasObjectItem(previous.list);
    if (R.ss !== 'ok') return previous === null || R.raw !== previous.raw;
    return isSuspect(R, previous === null ? null : previous.raw, markerRef);
  }

  function enterPending(source, cause, previous, R, markerRef) {
    batch(() => {
      pending = { source, cause, previous, rawR: R.raw, markerRef };
      setNotice('foreign-unsaved', 'foreign-unsaved', { source, cause });
      mark();
    });
  }

  /** The foreign backup of the previous state, kept for a restarted decision; `{ id }` or `{ cause }`. */
  async function backupFromMemory(held, previous) {
    if (kept !== null && kept.raw === previous.raw) return { id: kept.id };
    if (files === null) return { cause: 'unavailable' };
    let res;
    try {
      res = await createBackup(held, env(), {
        kind: 'foreign',
        app,
        build,
        overrides: { [KEYS.tasks]: previous.raw, [KEYS.seal]: previous.raw === null ? null : sealOf(previous.raw) },
      });
    } catch (err) {
      if (err instanceof ReadOnlyError) throw err;
      return { cause: 'unavailable' };
    }
    if (isDead(held)) return { closed: true };
    if (res.status !== 'written') return { cause: res.cause ?? 'unavailable' };
    kept = { raw: previous.raw, id: res.id };
    return { id: res.id };
  }

  /** The response from memory (item 10): the `foreign` backup, then, in one synchronous step, the reseal and the adoption. */
  async function respondFromMemory(held, R, previous) {
    const backup = await backupFromMemory(held, previous);
    if (backup.closed) return { ended: 'closed' };
    if (backup.cause !== undefined) {
      enterPending('memory', backup.cause, previous, R, previous.marker);
      return { ended: 'pending' };
    }
    const now = readNow();
    if (now === null) return { ended: 'failed', cause: 'unavailable' };
    if (now.raw !== R.raw) return { ended: 'restart' };
    batch(() => {
      if (R.unreadable) {
        lastMarker = now.marker;
        enterReadOnly('unreadable');
      } else {
        if (R.ss !== 'none' && R.ss !== 'ok') resealOf(R);
        adoptRead(now);
      }
      setNotice(`foreign:${backup.id}`, 'foreign', {
        backupId: backup.id, source: 'memory', at: Date.now(), shadowAt: null, changedSince: null, oneClickRestore: true,
      });
      if (isNonEmpty(now.marker) && now.marker !== previous.marker) attempt(() => local.set(KEYS.sealBrokenHandled, now.marker));
    });
    return { ended: 'adopted' };
  }

  /** The response on load (item 10): `previous` is null; the previous state comes from the `shadow` backup. */
  async function respondOnLoad(held, R, ctx) {
    if (R.unreadable) {
      loadStepsPending = true;
      enterReadOnly('unreadable');
      return { ended: 'read-only' };
    }
    if (ctx.loadMarker !== null && ctx.loadMarker.handled === true && ctx.copyDone === null) {
      // Step 5.3 handled the marker in this load: one incident, one record, one notice.
      // R is this step's own read (nothing was awaited since decideOnce took it), so the reseal, the adoption and `mp.sealBrokenHandled` come
      // from one read; a marker that a classic load wrote during the 250 ms is handled too, or the next load copies the same shadow again.
      batch(() => {
        if (R.ss !== 'none' && R.ss !== 'ok') resealOf(R);
        adoptRead(R);
        if (isNonEmpty(R.marker) && R.marker !== ctx.baseline) attempt(() => local.set(KEYS.sealBrokenHandled, R.marker));
      });
      return { ended: 'adopted' };
    }
    let cause = null;
    let shadow = null;
    if (ctx.copyDone === null) {
      if (files === null) {
        cause = 'unavailable';
      } else {
        let listing;
        try {
          listing = await listBackups(env());
        } catch (err) {
          if (err instanceof ReadOnlyError) throw err;
          listing = { complete: false, backups: [], unreadable: [] };
        }
        if (isDead(held)) return { ended: 'closed' };
        if (!listing.complete) {
          cause = 'unavailable';
        } else if (listing.unreadable.some((k) => k.startsWith('b_shadow_'))) {
          cause = 'unreadable';
        } else {
          shadow = listing.backups.find((b) => b.kind === 'shadow') ?? null;
          if (shadow === null) {
            ctx.copyDone = { backupId: null, shadowAt: null };
          } else {
            let res;
            try {
              res = await copyBackup(held, env(), { from: shadow.id, kind: 'foreign' });
            } catch (err) {
              if (err instanceof ReadOnlyError) throw err;
              res = { status: 'failed', cause: 'unavailable' };
            }
            if (isDead(held)) return { ended: 'closed' };
            if (res.status === 'written') ctx.copyDone = { backupId: res.id, shadowAt: shadow.createdAt };
            else cause = res.status === 'missing' ? 'unavailable' : (res.cause ?? 'unavailable');
          }
        }
      }
    }
    if (cause !== null) {
      batch(() => {
        display = { raw: R.raw, list: R.list };
        lastMarker = ctx.baseline;
        refreshInline();
        enterPending('shadow', cause, null, R, ctx.baseline);
        emitChange('tasks');
      });
      return { ended: 'pending' };
    }
    const now = readNow();
    if (now === null) return { ended: 'failed', cause: 'unavailable' };
    if (now.raw !== R.raw) return { ended: 'restart' };
    const { backupId, shadowAt } = ctx.copyDone;
    batch(() => {
      if (R.ss !== 'none' && R.ss !== 'ok') resealOf(R);
      adoptRead(now);
      setNotice(`foreign:${backupId === null ? 'none' : backupId}`, 'foreign', {
        backupId,
        source: 'shadow',
        at: Date.now(),
        shadowAt,
        changedSince: shadowAt === null ? null : countChanged(now.list, shadowAt),
        oneClickRestore: false,
      });
      if (isNonEmpty(now.marker) && now.marker !== ctx.baseline) attempt(() => local.set(KEYS.sealBrokenHandled, now.marker));
    });
    return { ended: 'adopted' };
  }

  /**
   * One decision in the lock (item 10), the 250 ms re-read already waited. `ctx`: `{ fromLoad, d, baseline, loadMarker, copyDone }`. Ends
   * `adopted`, `read-only`, `pending`, `restart` (the stored string changed during the backup), `closed` or `failed`.
   */
  async function decideOnce(held, ctx) {
    if (isDead(held)) return { ended: 'closed' };
    const R = readNow();
    if (R === null) return { ended: 'failed', cause: 'unavailable' };
    let previous = null;
    if (!ctx.fromLoad) {
      if (memory === null) {
        // Nothing was ever adopted: adopt a sealed read, else leave it to the load's steps.
        if (!R.unreadable && R.sealed) adoptRead(R);
        return { ended: 'adopted' };
      }
      previous = { raw: memory.raw, list: memory.list, marker: lastMarker };
      if (ctx.d.answered !== null) {
        const verdict = readVerdict(KEYS.tasks, ctx.d.answered);
        if (verdict.state !== 'unreadable') previous = { raw: ctx.d.answered, list: verdict.value, marker: previous.marker };
      }
    }
    const markerRef = ctx.fromLoad ? ctx.baseline : previous.marker;
    if (!isConfirmed(R, previous, markerRef)) {
      batch(() => {
        if (previous !== null && R.raw === previous.raw && (R.ss === 'missing' || R.ss === 'mismatch')) resealOf(R);
        adoptRead(R);
      });
      return { ended: 'adopted' };
    }
    return ctx.fromLoad ? respondOnLoad(held, R, ctx) : respondFromMemory(held, R, previous);
  }

  /** A decision with its restarts. `wait`: the first attempt waits SEAL_REREAD_MS too (a mutation's; the event path's wait is its timer). */
  async function decisionRun(held, { fromLoad = false, wait = false, baseline = null, loadMarker = null, maxRestarts = 3, d = null } = {}) {
    const own = d === null;
    const dec = own ? { answered: null } : d;
    if (own) decisions.add(dec);
    const ctx = { fromLoad, d: dec, baseline, loadMarker, copyDone: null };
    try {
      for (let attemptNo = 0; ; attemptNo++) {
        if (wait || attemptNo > 0) {
          const ok = await inLockWait(SEAL_REREAD_MS);
          if (!ok || isDead(held)) return { ended: 'closed' };
        }
        const out = await decideOnce(held, ctx);
        if (out.ended !== 'restart') return out;
        if (attemptNo >= maxRestarts) return { ended: 'unstable' };
      }
    } finally {
      if (own) decisions.delete(dec);
    }
  }

  // ---------------------------------------------------------------------------------------------------------------------------------
  // Events and checks (item 9)
  // ---------------------------------------------------------------------------------------------------------------------------------

  const phaseActive = () => phase === 'ready' || (phase === 'read-only' && readOnly === 'unreadable');

  /**
   * Whether a read resolves the pending question: another 1.1+ tab's write (readable, sealed, not suspect, not the string asked about). An
   * absent or '' list never does (no 1.1+ writer removes `hw.tasks`, item 10; classic's step 2 asks again): the list the question holds is the
   * only copy when its backup failed, and for a load's pending state (`previous` null) the shown list is the old tab's, so the next write would
   * reseal it and the next shadow replace the pre-incident one. Only when the held list has no object item is there nothing to lose.
   */
  function resolvesPending(R, p) {
    if (R.raw === p.rawR || R.unreadable || !R.sealed) return false;
    if (R.ss === 'none' && (p.previous === null || hasObjectItem(p.previous.list))) return false;
    return !isSuspect(R, memory === null ? null : memory.raw, p.markerRef);
  }

  /** What a fresh read calls for, with no lock: `nothing`, `look`, `adopt`, `resolve-pending`, `rest-of-load` or `decide`. */
  function classify(R) {
    if (pending !== null) {
      const resolves = resolvesPending(R, pending);
      return resolves ? 'resolve-pending' : 'nothing';
    }
    if (loadStepsPending) return R.unreadable ? 'nothing' : 'rest-of-load';
    if (memory === null) return 'nothing';
    if (readOnly !== 'unreadable' && R.raw === memory.raw && (R.ss === 'ok' || R.ss === 'none')) return 'look';
    if (!R.unreadable && R.sealed && !isSuspect(R, memory.raw, lastMarker) && !(R.ss === 'none' && hasObjectItem(memory.list))) return 'adopt';
    return 'decide';
  }

  function resolvePendingBy(R) {
    batch(() => {
      adoptRead(R);
      clearPending();
    });
  }

  let checkArmed = false;
  let checkTimer = null;
  let afterRest = false;

  function armCheck() {
    if (checkArmed || closed) return;
    checkArmed = true;
    const d = { answered: null };
    decisions.add(d);
    const endBackground = begin('background');
    const finish = () => {
      decisions.delete(d);
      checkArmed = false;
      endBackground();
      if (afterRest) {
        afterRest = false;
        afterSequence();
      }
      if (eventsDuring && !closed) {
        eventsDuring = false;
        checkTasks();
      }
    };
    const schedule = () => {
      checkTimer = setTimeout(fire, SEAL_REREAD_MS);
    };
    async function fire() {
      checkTimer = null;
      if (closed) {
        finish();
        return;
      }
      let again = false;
      try {
        again = (await requestBackground((held) => runEventCheck(held, d))) === 'again';
      } catch (err) {
        if (err instanceof StaleReadError && !closed) again = true;
        else {
          finish();
          throwLater(err);
          return;
        }
      }
      if (again && !closed) {
        schedule();
        return;
      }
      finish();
    }
    schedule();
  }

  /** The armed check, in the lock: a fresh read, then what it calls for; `'again'` when a decision stayed unstable. */
  async function runEventCheck(held, d) {
    if (isDead(held) || !phaseActive()) return 'done';
    const R = readNow();
    if (R === null) return 'done';
    switch (classify(R)) {
      case 'look':
        lastMarker = R.marker;
        return 'done';
      case 'adopt':
        adoptRead(R);
        return 'done';
      case 'resolve-pending':
        resolvePendingBy(R);
        return 'done';
      case 'rest-of-load':
        await runLoadSequence(held);
        afterRest = true;
        return 'done';
      case 'decide': {
        const out = await decisionRun(held, { fromLoad: false, wait: false, d });
        return out.ended === 'unstable' ? 'again' : 'done';
      }
      default:
        return 'done';
    }
  }

  /** The check of an event, `resync` and the end of the load: no lock unless it has to decide (item 9). */
  function checkTasks() {
    if (closed || !phaseActive()) return;
    if (decisions.size > 0) {
      eventsDuring = true;
      return;
    }
    const R = readNow();
    if (R === null) return;
    switch (classify(R)) {
      case 'look':
        lastMarker = R.marker;
        break;
      case 'adopt':
        adoptRead(R);
        break;
      case 'resolve-pending':
        resolvePendingBy(R);
        break;
      case 'rest-of-load':
        runLoadRest();
        break;
      case 'decide':
        armCheck();
        break;
      default:
        break;
    }
  }

  function refreshGroup(key) {
    let raw;
    try {
      raw = local.get(key);
    } catch {
      return;
    }
    groupInfo[key] = { raw, state: readVerdict(key, raw).state };
    mark();
    emitChange(key);
  }

  function onEvent(e) {
    if (closed) return;
    record(e);
    if (!phaseActive()) return;
    if (e.key === null) {
      checkTasks();
      for (const key of GROUP_KEYS) refreshGroup(key);
    } else if (e.key === KEYS.tasks || e.key === KEYS.seal) {
      checkTasks();
    } else if (GROUP_KEYS.includes(e.key)) {
      refreshGroup(e.key);
    }
  }

  function resync() {
    if (closed || !phaseActive()) return;
    checkTasks();
    for (const key of GROUP_KEYS) refreshGroup(key);
  }

  // ---------------------------------------------------------------------------------------------------------------------------------
  // The load (item 6, 7)
  // ---------------------------------------------------------------------------------------------------------------------------------

  const hookFailed = (res) => res === null || typeof res !== 'object' || res.ok === false;

  /**
   * `hw.schema` read again in the lock, in one synchronous step (§4.9: each condition is checked again inside the lock; §4.5: a build that
   * finds a higher value opens read-only): `'newer'` (not absent, '' or '2'), `'failed'` (the read throws) or `'ok'`.
   */
  function schemaNewerNow() {
    let schema;
    try {
      schema = local.get(KEYS.schema);
    } catch {
      return 'failed';
    }
    return schema !== null && schema !== '' && schema !== '2' ? 'newer' : 'ok';
  }

  /** A newer schema found in the lock: nothing was written in this hold; the store is read-only 'schema-newer'. */
  function enterSchemaNewer() {
    batch(() => {
      loadStepsPending = false;
      enterReadOnly('schema-newer');
    });
  }

  /** A backup failure is shown once per store (§4.9: "shown once per load"), also after the notice was dismissed. */
  function noteFailure(kind, cause) {
    if (failureNoted.has(kind)) return;
    failureNoted.add(kind);
    setNotice(`backup-failed:${kind}`, 'backup-failed', { kind, cause });
  }

  /** Item 7: the marker in the load's lock. `{ aborted?, ran, cleared }`; sets `ctx.baseline` and `ctx.loadMarker`. */
  async function markerStep(held, read, ctx) {
    const M = read.marker;
    const H = read.handled;
    ctx.baseline = M;
    const hasM = isNonEmpty(M);
    const hasH = isNonEmpty(H);
    if (!hasM && !hasH) return { ran: false, cleared: false };
    if (!hasM) {
      attempt(() => local.remove(KEYS.sealBrokenHandled));
      return { ran: false, cleared: false };
    }
    if (filesState !== 'available') return { ran: false, cleared: false };
    let handled = H === M;
    let awaited = false;
    if (!handled) {
      awaited = true;
      let listing;
      try {
        listing = await listBackups(env());
      } catch (err) {
        if (err instanceof ReadOnlyError) throw err;
        listing = { complete: false, backups: [], unreadable: [] };
      }
      if (isDead(held)) return { aborted: true };
      if (!listing.complete || listing.unreadable.some((k) => k.startsWith('b_shadow_'))) return { ran: true, cleared: false };
      const shadow = listing.backups.find((b) => b.kind === 'shadow') ?? null;
      if (shadow !== null) {
        let res;
        try {
          res = await copyBackup(held, env(), { from: shadow.id, kind: 'foreign' });
        } catch (err) {
          if (err instanceof ReadOnlyError) throw err;
          res = { status: 'failed', cause: 'unavailable' };
        }
        if (isDead(held)) return { aborted: true };
        if (res.status !== 'written') {
          setNotice('backup-failed:foreign', 'backup-failed', { kind: 'foreign', cause: res.status === 'missing' ? 'unavailable' : (res.cause ?? 'unavailable') });
          return { ran: true, cleared: false };
        }
        handled = attempt(() => local.set(KEYS.sealBrokenHandled, M));
        let changedSince = null;
        try {
          const stored = readVerdict(KEYS.tasks, local.get(KEYS.tasks));
          if (stored.state !== 'unreadable') changedSince = countChanged(stored.value, shadow.createdAt);
        } catch {
          changedSince = null;
        }
        setNotice('marker', 'marker', {
          markerAt: Number.isFinite(Number(M)) ? Number(M) : null, shadowAt: shadow.createdAt, backupId: res.id, changedSince,
        });
        ctx.loadMarker = { handled: true };
      } else {
        handled = attempt(() => local.set(KEYS.sealBrokenHandled, M));
        ctx.loadMarker = { handled: true };
      }
    }
    let cleared = false;
    if (handled && !withinHold(M)) {
      // Read both keys again in this step and remove each only if it still is M: a marker that classic wrote while the copy's put was awaited
      // is a new incident (and its 24 h hold), so it stays, and the baseline stays M (C3-3).
      let storedM = null;
      let storedH = null;
      try {
        storedM = local.get(KEYS.sealBroken);
        storedH = local.get(KEYS.sealBrokenHandled);
      } catch {
        storedM = null;
      }
      if (storedM === M && attempt(() => local.remove(KEYS.sealBroken))) {
        cleared = true;
        if (storedH === M) attempt(() => local.remove(KEYS.sealBrokenHandled));
      }
    }
    if (cleared) ctx.baseline = null;
    return { ran: awaited, cleared };
  }

  /**
   * Sub-step 5.1 of item 6 (v1.2.4's `backups` hook): `{ ok: true }` (each of its `failures` is now a `backup-failed` notice, shown once per
   * store), `{ ok: false, notice }` (a rejection counts as `{ ok: false }`), `{ closed: true }`, or, before the hook is called, `{ newer: true }`
   * (`hw.schema` is newer: no hook runs, nothing is written) or `{ readFailed: true }` (the read of `hw.schema` threw). No hook: `{ ok: true }`.
   */
  async function runBackupsHook(held) {
    const schema = schemaNewerNow();
    if (schema === 'newer') return { newer: true };
    if (schema === 'failed') return { readFailed: true };
    if (typeof hooks.backups !== 'function') return { ok: true };
    let res;
    try {
      res = await hooks.backups(held, env());
    } catch (err) {
      if (err instanceof ReadOnlyError) throw err;
      res = { ok: false };
    }
    if (isDead(held)) return { closed: true };
    if (res === null || typeof res !== 'object' || res.ok !== true) {
      return { ok: false, notice: res !== null && typeof res === 'object' ? res.notice : undefined };
    }
    if (Array.isArray(res.failures)) {
      for (const f of res.failures) {
        if (isObj(f) && isNonEmpty(f.kind)) noteFailure(f.kind, f.cause);
      }
    }
    return { ok: true };
  }

  /**
   * Steps 5.1 to 5.7 of item 6, in the load's lock; also run again when a store that loaded 'unreadable' gets a readable list. Every
   * condition is checked again, so a second run is safe. Resolves `'ready'`, `'read-only'` or `'closed'`.
   */
  async function runLoadSequence(held, { skipBackups = false } = {}) {
    const ctx = { fromLoad: true, baseline: null, loadMarker: null, copyDone: null };
    const unreadableNow = () => {
      loadStepsPending = true;
      enterReadOnly('unreadable');
      return 'read-only';
    };
    // 5.1 the backups hook (v1.2.4's pre2, prerelease, daily); a run that already ran it skips it (and checks `hw.schema` itself)
    if (skipBackups) {
      const schema = schemaNewerNow();
      if (schema === 'newer') {
        enterSchemaNewer();
        return 'read-only';
      }
      if (schema === 'failed') return unreadableNow();
    } else {
      const hook = await runBackupsHook(held);
      if (hook.closed) return 'closed';
      if (hook.newer) {
        enterSchemaNewer();
        return 'read-only';
      }
      if (hook.readFailed) return unreadableNow();
      if (hook.ok !== true) {
        loadStepsPending = false;
        enterReadOnly('first-load', hook.notice);
        return 'read-only';
      }
    }
    // 5.2 the re-read
    const read = readNow();
    if (read === null || read.unreadable) return unreadableNow();
    // 5.3 the marker
    const marker = await markerStep(held, read, ctx);
    if (marker.aborted) return 'closed';
    // 5.4 the seal step
    let look = read;
    if (marker.ran) {
      look = readNow();
      if (look === null || look.unreadable) return unreadableNow();
    }
    let checked = null; // { raw, seal }: the state the seal step checked, for the shadow
    switch (look.ss) {
      case 'none':
        setMemory(look.raw, [], look.marker);
        checked = { raw: look.raw, seal: look.seal };
        break;
      case 'ok':
        setMemory(look.raw, look.list, look.marker);
        checked = { raw: look.raw, seal: look.seal };
        break;
      case 'missing': {
        const wrote = resealOf(look);
        setMemory(look.raw, look.list, look.marker);
        checked = { raw: look.raw, seal: wrote ? sealOf(look.raw) : null };
        break;
      }
      default: {
        const ok = await inLockWait(SEAL_REREAD_MS);
        if (!ok || isDead(held)) return 'closed';
        const out = await decisionRun(held, { fromLoad: true, wait: false, baseline: ctx.baseline, loadMarker: ctx.loadMarker, maxRestarts: Infinity });
        if (out.ended === 'closed') return 'closed';
        if (out.ended === 'read-only') return 'read-only';
        if (out.ended === 'failed') {
          enterReadOnly('unreadable');
          loadStepsPending = true;
          return 'read-only';
        }
        if (out.ended === 'adopted' && memory !== null) checked = { raw: memory.raw, seal: memory.raw === null ? null : sealOf(memory.raw) };
        break;
      }
    }
    if (look.ss !== 'mismatch') emitChange('tasks');
    // 5.5 the shadow on load
    // (not while the marker hold of a Keep whose marker write failed runs: that shadow would replace the pre-incident copy, D3-2)
    if (checked !== null && pending === null && !isNonEmpty(read.marker) && filesState === 'available' && Date.now() >= markerHoldUntil) {
      let res;
      try {
        res = await createBackup(held, env(), { kind: 'shadow', app, build, overrides: { [KEYS.tasks]: checked.raw, [KEYS.seal]: checked.seal } });
      } catch (err) {
        if (err instanceof ReadOnlyError) throw err;
        res = { status: 'failed', cause: 'unavailable' };
      }
      if (isDead(held)) return 'closed';
      if (res.status !== 'written') setNotice('backup-failed:shadow', 'backup-failed', { kind: 'shadow', cause: res.cause ?? 'unavailable' });
    }
    // 5.6 the migration hook
    if (typeof hooks.migrate === 'function') {
      let res;
      try {
        res = await hooks.migrate(held, env());
      } catch (err) {
        if (err instanceof ReadOnlyError) throw err;
        res = { ok: false };
      }
      if (isDead(held)) return 'closed';
      if (hookFailed(res)) {
        loadStepsPending = false;
        enterReadOnly('first-load', res !== null && typeof res === 'object' ? res.notice : undefined);
        return 'read-only';
      }
    }
    // 5.7 ready
    batch(() => {
      loadStepsPending = false;
      if (phase === 'read-only') leaveReadOnly();
      else phase = 'ready';
      mark();
    });
    return 'ready';
  }

  /** After the lock of a load sequence: whatever events arrived, then the maintenance, once. */
  function afterSequence() {
    if (closed) return;
    resync();
    if (phase === 'ready' && filesState === 'available') maintain().catch(throwLater);
  }

  let restRunning = false;
  /** A store that loaded 'unreadable' got a readable list: steps 5.1 to 5.7 as background work in one lock. */
  function runLoadRest() {
    if (restRunning || closed) return;
    restRunning = true;
    const end = begin('background');
    requestBackground((held) => runLoadSequence(held))
      .catch((err) => {
        if (!(err instanceof StaleReadError)) throwLater(err);
      })
      .then((outcome) => {
        restRunning = false;
        end();
        // A sequence that ended read-only with its steps still pending (a read of `hw.schema` that throws, v1.2.4) waits for the next event or
        // resync: checking again now would start it again at once, forever.
        if (outcome === 'read-only' && loadStepsPending) return;
        // a StaleReadError, or an interrupted sequence: the next event or resync tries again
        afterSequence();
      });
  }

  let loadPromise = null;

  async function doLoad() {
    const endBackground = begin('background');
    let unsubscribe = null;
    try {
      batch(() => {
        phase = 'loading';
        mark();
      });
      unsubscribe = local.onChange(onEvent);
      onClose.push(unsubscribe);
      // Step 2: before IndexedDB is opened, in one synchronous step.
      let schema = null;
      let first = null;
      let readFailed = false;
      try {
        schema = local.get(KEYS.schema);
        first = readTasks(local);
        for (const key of GROUP_KEYS) {
          const raw = local.get(key);
          groupInfo[key] = { raw, state: readVerdict(key, raw).state };
        }
      } catch {
        readFailed = true;
      }
      batch(() => {
        if (first !== null && !first.unreadable) loadRead = { raw: first.raw, list: first.list };
        refreshInline();
        mark();
        emitChange('tasks');
        for (const key of GROUP_KEYS) emitChange(key);
      });
      // Step 3: the open (5 s).
      try {
        const opened = await openFileStore(adapters, { timeoutMs: openTimeoutMs });
        if (closed) {
          opened.close();
          return state();
        }
        files = opened;
        batch(() => {
          filesState = 'available';
          mark();
        });
      } catch (err) {
        if (closed) return state();
        batch(() => {
          filesState = 'unavailable';
          filesCause = err !== null && typeof err === 'object' && err.name === 'TimeoutError' ? 'timeout' : 'unavailable';
          setNotice('files', 'files', { cause: filesCause });
          refreshInline();
        });
      }
      // Step 4: a newer schema or an unreadable list.
      if (schema !== null && schema !== '' && schema !== '2') {
        enterReadOnly('schema-newer');
        return state();
      }
      if (readFailed || first.unreadable) {
        loadStepsPending = true;
        enterReadOnly('unreadable');
        return state();
      }
      // Step 5: in the lock.
      await requestLoadLock((held) => runLoadSequence(held));
      if (closed) return state();
      // Step 6: after the lock is released.
      afterSequence();
      return state();
    } finally {
      endBackground();
    }
  }

  const onClose = [];

  function load(opts = {}) {
    if (loadPromise !== null) return loadPromise;
    if (opts === null || typeof opts !== 'object') return Promise.reject(fail('load', 'options must be an object'));
    for (const name of ['backups', 'migrate']) {
      if (opts[name] !== undefined && typeof opts[name] !== 'function') return Promise.reject(fail('load', `options.${name} must be a function`));
    }
    if (closed) return Promise.resolve(state());
    hooks = { backups: opts.backups, migrate: opts.migrate };
    loadPromise = doLoad();
    return loadPromise;
  }

  // ---------------------------------------------------------------------------------------------------------------------------------
  // The pipeline (item 11)
  // ---------------------------------------------------------------------------------------------------------------------------------

  /** The synchronous gate: a refusal result, or null. */
  function gate({ tasksWrite = true, needsFiles = false, allowUnreadable = false, resetGroup = false, resolving = false, backupDelete = false } = {}) {
    if (closed) return { status: 'refused', reason: 'closed', ctx: {} };
    if (phase === 'new' || phase === 'loading') return { status: 'refused', reason: 'not-loaded', ctx: {} };
    if (phase === 'read-only') {
      // a backup delete (§4.9: "Deleting backups stays possible in read-only mode") is exempt in every read-only state but 'schema-newer'
      const exempt = (readOnly === 'unreadable' && allowUnreadable) || (resetGroup && readOnly !== 'schema-newer' && readOnly !== 'first-load')
        || (backupDelete && readOnly !== 'schema-newer');
      if (!exempt) return { status: 'refused', reason: 'read-only', why: readOnly, ctx: {} };
    }
    if (tasksWrite && pending !== null && !resolving) return { status: 'refused', reason: 'foreign-pending', ctx: {} };
    if (needsFiles && filesState !== 'available') return { status: 'refused', reason: 'files', cause: filesCause, ctx: {} };
    return null;
  }

  /**
   * The lock, the busy state and the deadline around `work(held)` (item 11). `kind` is the counted kind. Resolves a refusal, `work`'s result,
   * or a `failed` result (`lock-wait`, `stale`, `closed`); an error `work` throws rejects with it. `wait` is `'deadline'` (the default: `busy`
   * after BUSY_AFTER_MS, a `lock-wait` failure at LOCK_WAIT_MS) or `'background'` (v1.2.4, §4.4: no `busy`, no deadline, the `lock-wait` notice
   * after LOCK_WAIT_MS, and a `closed` failure when `close()` ends the wait before the grant).
   */
  async function pipeline(kind, gateOptions, work, { wait = 'deadline', counted = true } = {}) {
    const end = counted ? begin(kind) : () => {};
    try {
      const refusal = gate(gateOptions);
      if (refusal !== null) return refusal;
      const w = wait === 'background' ? makeWaiter({ deadline: false, busy: false, keep: true }) : makeWaiter({ deadline: true });
      try {
        // The grant ends the LOCK_WAIT_MS deadline before the guard's wait begins (onGranted), so a lagging counter fails 'stale' at
        // grant + FRESH_READ_MS, never 'lock-wait' (item 11 step 3).
        return await withTasksLock(async (held) => {
          if (closed) return { status: 'failed', cause: 'closed', ctx: {} };
          const again = gate({ ...gateOptions, resolving: gateOptions.resolving === true });
          if (again !== null) return again;
          return work(held);
        }, lockOptions(local, w.ac.signal, () => startWaiter(w)));
      } catch (err) {
        if (err instanceof StaleReadError) return { status: 'failed', cause: 'stale', ctx: {} };
        // `close()` after the grant (the guard's wait ends through the signal; onGranted has set `granted`): a failed result for a closed
        // store, as every other closed path gives, never the AbortError (fix loop 2, FX3-13). Before the grant it is a `lock-wait` failure.
        if (closed && w.granted && w.ac.signal.aborted) return { status: 'failed', cause: 'closed', ctx: {} };
        if (wait === 'background' && !w.granted && w.ac.signal.aborted) return { status: 'failed', cause: 'closed', ctx: {} };
        if (!w.granted && w.ac.signal.aborted) return { status: 'failed', cause: 'lock-wait', ctx: {} };
        throw err;
      } finally {
        endWaiter(w);
      }
    } finally {
      end();
    }
  }

  const refusedFor = (reason, extra = {}) => ({ status: 'refused', reason, ...extra, ctx: {} });
  const deadCause = () => (closed ? 'closed' : 'lock');

  /** The session's deleted-inline set (item 13): the JSON of an inline item a confirmed delete removed, until a reinsert writes it back. */
  const deletedInline = new Set();

  /** What an internal `apply` returns to end a mutation with a status of its own (`missing`, a refusal): nothing is written. */
  const EARLY = Symbol('early');
  const early = (status, fields = {}) => ({ [EARLY]: true, status, ...fields });

  /** Whether a fresh read is consistent with the memory (item 12 step 1): the read loop's test, and `replaceTasks`'s. */
  function consistentRead(R) {
    if (R.unreadable || memory === null) return false;
    return (R.ss === 'ok' && !isSuspect(R, memory.raw, lastMarker))
      || (R.ss === 'none' && !hasObjectItem(memory.list))
      || (R.ss === 'missing' && R.raw === memory.raw);
  }

  /**
   * Item 12 step 1, in the lock: read `hw.tasks`, the seal and the marker in one synchronous step; a read that is not consistent is decided
   * (item 10) and read again. `{ R }` or `{ result }`. With `allowUnreadable` (a `run`), an unreadable read passes once it has had its decision
   * (or at once when the store is already read-only 'unreadable').
   */
  async function readLoop(held, { allowUnreadable = false } = {}) {
    const ctx = {};
    for (let rounds = 0; ; rounds++) {
      if (isDead(held)) return { result: { status: 'failed', cause: deadCause(), ctx } };
      const R = readNow();
      if (R === null) return { result: { status: 'failed', cause: 'unavailable', ctx } };
      if (memory === null) {
        if (allowUnreadable && R.unreadable) return { R };
        return { result: refusedFor('not-loaded') };
      }
      if (consistentRead(R)) return { R };
      if (allowUnreadable && R.unreadable && (rounds > 0 || readOnly === 'unreadable')) return { R };
      if (rounds >= 3) return { result: { status: 'failed', cause: 'unstable', ctx } };
      const out = await decisionRun(held, { fromLoad: false, wait: true });
      if (out.ended === 'closed') return { result: { status: 'failed', cause: 'closed', ctx } };
      if (out.ended === 'unstable') return { result: { status: 'failed', cause: 'unstable', ctx } };
      if (out.ended === 'failed') return { result: { status: 'failed', cause: out.cause, ctx } };
      if (out.ended === 'pending') return { result: refusedFor('foreign-pending') };
      if ((out.ended === 'read-only' || phase === 'read-only') && !(allowUnreadable && readOnly === 'unreadable')) {
        return { result: refusedFor('read-only', { why: readOnly }) };
      }
    }
  }

  /** The read loop and then item 12's synchronous part: `apply`, the guard, the string, the freed files, the write. */
  async function patchTasksInLock(held, apply, { confirmedInline = [], movedRef = null } = {}) {
    const loop = await readLoop(held);
    if (loop.result !== undefined) return loop.result;
    return applyAndWrite(held, loop.R, apply, {}, confirmedInline, movedRef);
  }

  /**
   * Item 13 on the result of an `apply`: every inline item of the fresh list (`before`: object to its JSON, or `null` when it can't be
   * printed) must come out untouched or be removed with its id in `confirmedInline`; a new object holding inline data must be the reinsert of
   * a confirmed delete of this session (`deletedInline`). `{ ids, removed, readded }`, `ids` non-empty on a violation.
   * `moved` (v1.2.4; `null`, or `{ from, to }` that only `moveInlineItem` builds, from the fresh item): the inline item `from` may be absent
   * from `out` when `to` is in it exactly once, and `to` may hold inline data (a partial compare-and-swap leaves entries inline). No other
   * item is excused.
   */
  function inlineGuard(before, out, confirmedInline, moved = null) {
    const counts = new Map();
    for (const e of out) if (isObj(e)) counts.set(e, (counts.get(e) ?? 0) + 1);
    const ids = [];
    let violated = false;
    const note = (it) => {
      violated = true;
      if (typeof it.id === 'string' && !ids.includes(it.id)) ids.push(it.id);
    };
    const removed = [];
    const readded = [];
    const movedTo = moved !== null && counts.get(moved.to) === 1;
    for (const [obj, json] of before) {
      const n = counts.get(obj) ?? 0;
      if (moved !== null && obj === moved.from && n === 0 && movedTo) continue;
      if (n === 1) {
        if (json === null || JSON.stringify(obj) !== json) note(obj);
      } else if (n === 0) {
        if (typeof obj.id === 'string' && confirmedInline.includes(obj.id)) {
          if (json !== null) removed.push(json);
        } else {
          note(obj);
        }
      } else {
        note(obj);
      }
    }
    for (const obj of counts.keys()) {
      if (before.has(obj) || !holdsInlineData(obj)) continue;
      if (movedTo && obj === moved.to) continue;
      const json = JSON.stringify(obj);
      if (deletedInline.has(json)) readded.push(json);
      else note(obj);
    }
    return { violated, ids, removed, readded };
  }

  /**
   * The synchronous part of item 12: `apply` (an operation's gets a third argument, `extras`, whose keys join a `written` or `noop` result), the
   * inline guard, the string, the freed files, the write, the memory.
   */
  function applyAndWrite(held, R, apply, ctx, confirmedInline = [], movedRef = null) {
    const list = R.list;
    const candidates = taskFileIds(list);
    const extras = {};
    const inlineBefore = new Map();
    for (const it of list) {
      if (!isObj(it) || !holdsInlineData(it)) continue;
      try {
        inlineBefore.set(it, JSON.stringify(it));
      } catch {
        inlineBefore.set(it, null);
      }
    }
    const out = apply(list, ctx, extras);
    if (out === null || out === undefined) return { status: 'noop', ctx, ...extras };
    if (typeof out === 'object' && out[EARLY] === true) {
      const { status, [EARLY]: marker, ...rest } = out;
      return { status, ...rest, ...extras, ctx };
    }
    if (!Array.isArray(out)) throw fail('mutateTasks', 'apply must return an array or null');
    let raw;
    let guard;
    try {
      guard = inlineGuard(inlineBefore, out, confirmedInline, movedRef === null ? null : movedRef.pair);
      if (!guard.violated) raw = JSON.stringify(out);
    } catch (error) {
      writeFailed('stringify', KEYS.tasks);
      return { status: 'failed', cause: 'stringify', error, ctx };
    }
    if (guard.violated) return { status: 'refused', reason: 'inline', ids: guard.ids, ctx };
    if (raw === R.raw || (out.length === 0 && R.ss === 'none')) return { status: 'noop', ctx, ...extras };
    const freed = freedFiles(candidates, out);
    const written = writeTasks(raw);
    if (!written.ok) {
      writeFailed(written.cause, KEYS.tasks);
      return { status: 'failed', cause: written.cause, error: written.error, ctx };
    }
    for (const json of guard.removed) deletedInline.add(json);
    for (const json of guard.readded) deletedInline.delete(json);
    let stored = out;
    try {
      stored = parseJSON(raw);
    } catch {
      stored = out;
    }
    batch(() => {
      setMemory(raw, stored, R.marker);
      emitChange('tasks');
    });
    const result = { status: 'written', ctx, ...extras };
    if (freed.length > 0) result.queue = queueFileDeletes(held, env(), freed);
    scheduleShadow();
    return result;
  }

  function mutateTasks(apply, opts = {}) {
    if (typeof apply !== 'function') return Promise.reject(fail('mutateTasks', 'apply must be a function'));
    if (opts === null || typeof opts !== 'object') return Promise.reject(fail('mutateTasks', 'options must be an object'));
    const { name = 'mutate', needsFiles = false, confirmedInline = [] } = opts;
    if (typeof name !== 'string') return Promise.reject(fail('mutateTasks', 'options.name must be a string'));
    if (typeof needsFiles !== 'boolean') return Promise.reject(fail('mutateTasks', 'options.needsFiles must be a boolean'));
    if (!Array.isArray(confirmedInline) || !confirmedInline.every((id) => typeof id === 'string')) {
      return Promise.reject(fail('mutateTasks', 'options.confirmedInline must be an array of ids'));
    }
    return pipeline('save', { tasksWrite: true, needsFiles }, (held) => patchTasksInLock(held, (list, ctx) => apply(list, ctx), { confirmedInline }));
  }

  // ---------------------------------------------------------------------------------------------------------------------------------
  // The operations (item 12)
  // ---------------------------------------------------------------------------------------------------------------------------------

  /** A `{ index }` target whose shown item is not an object. */
  const GONE = Symbol('gone');
  const RESERVED_NEW = ['id', 'createdAt', 'updatedAt', 'completedAt'];

  /** A caller's TypeError from `patchItem` or `insertAt`, renamed for the store's function (its message holds no stored value). */
  const renamed = (fnName, err) => (err instanceof TypeError ? fail(fnName, err.message.replace(/^[A-Za-z]+: /, '')) : err);

  /**
   * A target (Words): an id (a non-empty string) or `{ index }`, the position in the shown list, taken now: the item there, which the lock then
   * finds by its id (or by its JSON when it has none). `GONE` when there is no object at that index.
   */
  function resolveTarget(fnName, target) {
    if (typeof target === 'string') {
      if (target === '') throw fail(fnName, 'a target id must not be empty');
      return target;
    }
    if (isObj(target) && Object.keys(target).length === 1 && Object.hasOwn(target, 'index')) {
      if (!Number.isSafeInteger(target.index) || target.index < 0) throw fail(fnName, 'a target index must be a non-negative integer');
      const src = shownSource();
      const it = src === null ? undefined : src.list[target.index];
      if (!isObj(it)) return GONE;
      return typeof it.id === 'string' ? it.id : it;
    }
    throw fail(fnName, 'a target must be an id or { index }');
  }

  const labelOf = (t, item = null) => {
    if (item !== null && typeof item.id === 'string') return item.id;
    if (typeof t === 'string') return t;
    return isObj(t) && typeof t.id === 'string' ? t.id : null;
  };
  const stringId = (item) => (typeof item.id === 'string' ? item.id : null);

  // A stored item can be too deeply nested to print (a hostile or other-engine write): `JSON.stringify` throws a `RangeError`. A storage problem
  // is a result, never a throw (item 1), so the operations print through `printable` and find through `findAt`, and an `unprintable()` answer
  // ends the operation failed `'stringify'` with nothing written, as the write's own print does (`applyAndWrite`). `schema.js`'s port of
  // `findItemIndex` stays word for word; its stringify is what `findAt` guards.
  const printable = (value) => {
    try {
      return JSON.stringify(value);
    } catch {
      return null;
    }
  };
  const findAt = (list, target) => {
    try {
      return findItemIndex(list, target);
    } catch {
      return null;
    }
  };
  const unprintable = () => {
    writeFailed('stringify', KEYS.tasks);
    return early('failed', { cause: 'stringify' });
  };

  function checkPlaceOption(fnName, place) {
    if (!isObj(place)) throw fail(fnName, 'the place must be an object');
    for (const side of ['before', 'after']) {
      if (place[side] !== undefined && !Array.isArray(place[side])) throw fail(fnName, `place.${side} must be an array`);
    }
  }

  function checkConfirmed(fnName, confirmedInline) {
    if (!Array.isArray(confirmedInline) || !confirmedInline.every((id) => typeof id === 'string')) {
      throw fail(fnName, 'options.confirmedInline must be an array of ids');
    }
  }

  const checkOptionsObject = (fnName, opts) => {
    if (opts === null || typeof opts !== 'object' || Array.isArray(opts)) throw fail(fnName, 'options must be an object');
  };

  const saveTasks = (apply, confirmedInline = []) => pipeline('save', { tasksWrite: true }, (held) => patchTasksInLock(held, apply, { confirmedInline }));

  /** v1.4.4 (item 4): `needFiles`, checked and copied: 1 or more distinct file ids, or `null` when the option is absent. */
  function checkNeedFiles(fnName, needFiles) {
    if (needFiles === undefined) return null;
    const ids = Array.isArray(needFiles) ? Array.from(needFiles) : [];
    if (ids.length === 0 || !ids.every(isFileId) || new Set(ids).size !== ids.length) throw fail(fnName, 'needFiles must be an array of distinct file ids');
    return ids;
  }

  /**
   * `saveTasks` for an item that takes files already stored (v1.4.4, item 4, §4.8): the gate asks for files; in the hold `holdFiles` protects
   * the ids and looks that their records exist BEFORE the fresh read, so nothing is awaited between that read and the write. A record that is
   * gone is `refused` / `file-gone` (with `ids`), a failed step `failed` with its `stage`. When the protect wrote, the protected set is
   * recomputed before the hold ends, whatever the outcome, so no id stays that only `mp.protectedFiles` holds. No `needFiles`: `saveTasks`.
   */
  function saveTasksHolding(needFiles, apply) {
    if (needFiles === null) return saveTasks(apply);
    return pipeline('save', { tasksWrite: true, needsFiles: true }, async (held) => {
      const hold = await holdFiles(held, env(), needFiles);
      try {
        if (hold.status === 'gone') return { status: 'refused', reason: 'file-gone', ids: hold.ids, ctx: {} };
        if (hold.status === 'failed') {
          if (hold.stage === 'protect') writeFailed(hold.cause, KEYS.protectedFiles);
          const cause = hold.cause === 'lock' ? deadCause() : hold.cause;
          return { status: 'failed', cause, stage: hold.stage, error: hold.error, ctx: {} };
        }
        return await patchTasksInLock(held, apply);
      } finally {
        if (hold.added && isHeld(held)) await recomputeAfter(held);
      }
    });
  }

  /**
   * `patchItem` knows an item's own attachment entries by identity, and a caller of the store holds copies (a view, a parse), so the entries of
   * `patch.attachments` that are references the fresh item already holds (the same id) are replaced by the item's own objects; a new reference
   * stays as it is. The patch is not changed.
   */
  function ownEntries(item, patch) {
    if (!Object.hasOwn(patch, 'attachments') || !Array.isArray(patch.attachments) || !Array.isArray(item.attachments)) return patch;
    const used = new Set();
    const entries = patch.attachments.map((e) => {
      if (!isObj(e) || typeof e.id !== 'string' || Object.hasOwn(e, 'dataURL')) return e;
      const at = item.attachments.findIndex((r, i) => !used.has(i) && isObj(r) && r.id === e.id);
      if (at < 0) return e;
      used.add(at);
      return item.attachments[at];
    });
    return { ...patch, attachments: entries };
  }

  /**
   * v1.3.7 (item 1): `attachmentChanges`, an option of `updateItem` and `addItem`: `{ add, remove }`, each an optional array. `add` holds new
   * references (`{ id, name, type }`: `id` a file id, `name` and `type` strings, ids distinct), `remove` string ids. Returns the checked,
   * copied value (`add` rebuilt as exactly `{ id, name, type }`), or `null` when the option is absent. A caller's mistake is a TypeError that
   * names the function and the field, never a value.
   */
  function checkAttachmentChanges(fnName, changes) {
    if (changes === undefined) return null;
    if (!isObj(changes)) throw fail(fnName, 'attachmentChanges must be an object');
    for (const name of Object.keys(changes)) {
      if (name !== 'add' && name !== 'remove') throw fail(fnName, 'attachmentChanges names a field that is not add or remove');
    }
    const { add = [], remove = [] } = changes;
    if (!Array.isArray(add)) throw fail(fnName, 'attachmentChanges.add must be an array');
    if (!Array.isArray(remove) || !remove.every((id) => typeof id === 'string')) throw fail(fnName, 'attachmentChanges.remove must be an array of strings');
    const seen = new Set();
    const refs = add.map((entry) => {
      if (!isObj(entry) || !isFileId(entry.id) || typeof entry.name !== 'string' || typeof entry.type !== 'string') {
        throw fail(fnName, 'attachmentChanges.add must hold references with a file id, a name and a type');
      }
      if (seen.has(entry.id)) throw fail(fnName, 'attachmentChanges.add must hold distinct ids');
      seen.add(entry.id);
      return { id: entry.id, name: entry.name, type: entry.type };
    });
    return { add: refs, remove: remove.slice() };
  }

  /**
   * The attachments patch of `attachmentChanges` on the attachments `current` of a fresh item (or of a parse): `{ attachments, removeAttachmentIds }`
   * for `patchItem` (the kept entries are `current`'s own objects), or `null` when nothing changes (nothing removed that is there, nothing to add).
   * `kept` is `current` (`[]` when it is not an array) without the reference objects whose string `id` is in `remove`; non-objects and inline
   * entries stay in place and order.
   */
  function attachmentsPatchOf(current, changes) {
    const all = Array.isArray(current) ? current : [];
    const gone = new Set(changes.remove);
    const kept = all.filter((a) => !(isObj(a) && typeof a.id === 'string' && !isInlineAttachment(a) && gone.has(a.id)));
    if (kept.length === all.length && changes.add.length === 0) return null;
    return { attachments: [...kept, ...changes.add], removeAttachmentIds: changes.remove };
  }

  /** A parse of `from` (addItem's option): an object that holds no inline data. A TypeError otherwise. */
  function parseFrom(from) {
    let parsed;
    try {
      parsed = parseJSON(from);
    } catch {
      throw fail('addItem', 'options.from must be the JSON of one item');
    }
    if (!isObj(parsed)) throw fail('addItem', 'options.from must be the JSON of one item');
    if (holdsInlineData(parsed)) throw fail('addItem', 'options.from must not hold inline data');
    return parsed;
  }

  /**
   * `addItem(fields, place, { from, attachmentChanges, needFiles })` (`needFiles`: v1.4.4, `saveTasksHolding`). Without `from`, a new item with
   * today's defaults. With `from` (v1.3.7, item 2: a JSON string of one stored item), the new item starts from its parse: every field kept
   * (unknown fields too), the legacy inline keys removed, then `fields` and the attachment changes applied; either way a fresh `t_` id,
   * `createdAt = updatedAt` = now, `completedAt` now when it is completed and `null` otherwise. Result extras: `id` and `json` (the item as written, for `undoAdd`'s compare-and-swap).
   */
  async function addItem(fields = {}, place = {}, opts = {}) {
    if (!isObj(fields)) throw fail('addItem', 'fields must be an object');
    for (const name of RESERVED_NEW) {
      if (Object.hasOwn(fields, name)) throw fail('addItem', `fields must not name ${name}`);
    }
    checkPlaceOption('addItem', place);
    // v1.3.7 (fix1, FX7-3): `place.top === true` puts the item at index 0 of the fresh list inside the lock, whatever the list starts with (an item with
    // no id cannot be named in `before`); `top` stands alone.
    if (Object.hasOwn(place, 'top')) {
      if (typeof place.top !== 'boolean') throw fail('addItem', 'place.top must be a boolean');
      if (place.top && (place.before !== undefined || place.after !== undefined)) throw fail('addItem', 'place.top stands alone');
    }
    checkOptionsObject('addItem', opts);
    for (const name of Object.keys(opts)) {
      if (name !== 'from' && name !== 'attachmentChanges' && name !== 'needFiles') {
        throw fail('addItem', 'options names an option that is not from, attachmentChanges or needFiles');
      }
    }
    const { from, attachmentChanges } = opts;
    if (from !== undefined && from !== null && typeof from !== 'string') throw fail('addItem', 'options.from must be a string');
    const changes = checkAttachmentChanges('addItem', attachmentChanges);
    if (changes !== null && Object.hasOwn(fields, 'attachments')) throw fail('addItem', 'fields must not name attachments beside attachmentChanges');
    const needFiles = checkNeedFiles('addItem', opts.needFiles);
    const source = typeof from === 'string' ? parseFrom(from) : null;
    let base;
    try {
      const patch = source === null
        ? { id: newTaskId(), title: '', due: '', description: '', iconId: null, attachments: [], completed: false, ...fields }
        : { id: newTaskId(), ...fields };
      let patchOptions = {};
      if (source !== null) patchOptions = { remove: [...LEGACY_INLINE] };
      if (changes !== null) {
        const change = attachmentsPatchOf(source === null ? [] : source.attachments, changes);
        if (change !== null) {
          patch.attachments = change.attachments;
          patchOptions.removeAttachmentIds = change.removeAttachmentIds;
        }
      }
      base = patchItem(source === null ? {} : source, patch, patchOptions);
    } catch (err) {
      throw renamed('addItem', err);
    }
    return saveTasksHolding(needFiles, (list, ctx, extras) => {
      const now = Date.now();
      const item = patchItem(base, { createdAt: now, updatedAt: now, completedAt: base.completed === true ? now : null });
      const json = printable(item);
      if (json === null) return unprintable();
      if (place.top === true) list.splice(0, 0, item);
      else insertAt(list, item, { before: place.before, after: place.after });
      extras.id = item.id;
      extras.json = json;
      return list;
    });
  }

  /**
   * v1.3.6 (B13, roadmap §4.3): a copy of one item, right after the original. The copy is never completed (classic's rule): a fresh `t_` id,
   * `createdAt = updatedAt` = now, `completed: false`, `completedAt: null`, the title plus `' (copy)'` (`'(copy)'` for a title that is not
   * a string), and every other field byte for byte (the copy shares the original's files, §4.8) but a leftover legacy inline icon beside a
   * stored icon, which is not copied (`remove`). An item that holds inline data is `refused` / `inline`. Result extras: `id` (the copy's),
   * `json` (the copy as written, for `undoDuplicate`'s compare-and-swap) and `source` (the original's id, or `null`).
   */
  async function duplicateItem(target) {
    const t = resolveTarget('duplicateItem', target);
    return saveTasks((list, ctx, extras) => {
      const at = t === GONE ? -1 : findAt(list, t);
      if (at === null) return unprintable();
      if (at < 0) return early('missing');
      const item = list[at];
      const id = stringId(item);
      if (holdsInlineData(item)) return early('refused', { reason: 'inline', ids: id === null ? [] : [id] });
      const now = Date.now();
      const title = typeof item.title === 'string' ? `${item.title} (copy)` : '(copy)';
      let copy;
      try {
        copy = patchItem(item, { id: newTaskId(), title, completed: false, createdAt: now, updatedAt: now, completedAt: null }, { remove: [...LEGACY_INLINE] });
      } catch (err) {
        throw renamed('duplicateItem', err);
      }
      const json = printable(copy);
      if (json === null) return unprintable();
      list.splice(at + 1, 0, copy);
      Object.assign(extras, { id: copy.id, json, source: id });
      return list;
    });
  }

  /**
   * v1.4.3 (item 1): the per-item body of an update, in the lock, shared by `updateItem` and `updateItems` so the stamp rules cannot drift. `item`
   * is the fresh object, `effective` the patch (attachments already worked out by the caller), `{ remove, removeAttachmentIds, restore }`
   * `patchItem`'s options. `nowOf()` is called only once the item changed (`updateItem` passes `Date.now`, `updateItems` its one lock read);
   * `newId` (an item with no id) gives the written item a fresh `t_` id. `updatedAt` is stamped, and `completedAt` when `completed` flips (unless
   * the options name it). Returns `null` (a value can't be printed: the caller answers `unprintable()`), `{ unchanged: true }`, or `{ out, before,
   * after }` (`before` and `after`: `{ values, absent }` for the names that differ, the shape `undoUpdates` reads). A `patchItem` TypeError
   * is thrown as it is (the caller renames it); it never returns `early(...)`.
   */
  function changeItem(item, effective, { remove, removeAttachmentIds, restore }, { nowOf, newId }) {
    const next = patchItem(item, effective, { remove, removeAttachmentIds, restore });
    const printedNext = printable(next);
    const printedItem = printable(item);
    if (printedNext === null || printedItem === null) return null;
    if (printedNext === printedItem) return { unchanged: true };
    const now = nowOf();
    const stamp = { updatedAt: now };
    const namesCompletedAt = Object.hasOwn(restore, 'completedAt') || remove.includes('completedAt');
    if (!namesCompletedAt && (item.completed === true) !== (next.completed === true)) stamp.completedAt = next.completed === true ? now : null;
    if (newId) stamp.id = newTaskId();
    const out = patchItem(next, stamp);
    const values = {};
    const absent = [];
    // `after` (v1.2.4): for the names `before` covers, what the written item holds (a parse copy) or that it has no such field
    const afterValues = {};
    const afterAbsent = [];
    for (const name of new Set([...Object.keys(item), ...Object.keys(out)])) {
      const had = Object.hasOwn(item, name);
      const has = Object.hasOwn(out, name);
      const was = had ? printable(item[name]) : null;
      const printedOut = has ? printable(out[name]) : null;
      if (had && was === null) return null;
      if (has && printedOut === null) return null;
      if (had && has && was === printedOut) continue;
      if (had) values[name] = parseJSON(was);
      else absent.push(name);
      if (has) afterValues[name] = parseJSON(printedOut);
      else afterAbsent.push(name);
    }
    return { out, before: { values, absent }, after: { values: afterValues, absent: afterAbsent } };
  }

  async function updateItem(target, patch, opts = {}) {
    const t = resolveTarget('updateItem', target);
    if (!isObj(patch)) throw fail('updateItem', 'patch must be an object');
    checkOptionsObject('updateItem', opts);
    const { remove = [], removeAttachmentIds = [], restore = {} } = opts;
    if (!Array.isArray(remove) || !Array.isArray(removeAttachmentIds) || !isObj(restore)) {
      throw fail('updateItem', 'remove and removeAttachmentIds must be arrays and restore an object');
    }
    const changes = checkAttachmentChanges('updateItem', opts.attachmentChanges);
    const needFiles = checkNeedFiles('updateItem', opts.needFiles);
    if (changes !== null && (Object.hasOwn(patch, 'attachments') || Object.hasOwn(opts, 'removeAttachmentIds'))) {
      throw fail('updateItem', 'attachments and removeAttachmentIds must not be named beside attachmentChanges');
    }
    for (const name of RESERVED_NEW) {
      if (Object.hasOwn(patch, name)) throw fail('updateItem', `patch must not name ${name}`);
    }
    for (const name of ['id', 'createdAt', 'updatedAt']) {
      if (Object.hasOwn(restore, name)) throw fail('updateItem', `restore must not name ${name}`);
    }
    return saveTasksHolding(needFiles, (list, ctx, extras) => {
      const at = t === GONE ? -1 : findAt(list, t);
      if (at === null) return unprintable();
      if (at < 0) return early('missing');
      const item = list[at];
      const id = stringId(item);
      if (holdsInlineData(item)) return early('refused', { reason: 'inline', ids: id === null ? [] : [id] });
      let changed;
      try {
        // the attachment changes are worked out on the fresh item's own entries (an entry another tab added stays, one it removed is not brought back)
        const change = changes === null ? null : attachmentsPatchOf(item.attachments, changes);
        const effective = change === null ? patch : { ...patch, attachments: change.attachments };
        changed = changeItem(item, ownEntries(item, effective), { remove, removeAttachmentIds: change === null ? removeAttachmentIds : change.removeAttachmentIds, restore }, { nowOf: () => Date.now(), newId: id === null });
      } catch (err) {
        throw renamed('updateItem', err);
      }
      if (changed === null) return unprintable();
      if (id !== null) extras.id = id;
      if (changed.unchanged === true) return null;
      extras.id = changed.out.id;
      extras.before = changed.before;
      extras.after = changed.after;
      list[at] = changed.out;
      return list;
    });
  }

  /**
   * v1.5.2 (item 1): move one item to another day, a change of `due` alone (with the stamp), for the calendar's drag and Move to date…. `id` is a
   * non-empty string (an id-less item has no way in), `to` a date and `from` the date the item had when the move began, or `''` for none. In the
   * lock, on the fresh list, in this order: not there is `missing`; inline data `refused` / `inline`; an id more than one entry holds `refused` /
   * `repeated`; the fresh view's `due` already `to` is `noop`; it is not `from` (another writer dated it since) `refused` / `date-changed`; else
   * `changeItem`. A stored invalid date reads `''`, as the view shows it. The result is `updateItem`'s `{ id, before, after }`, so
   * `undoUpdates(store, [result], { unique: true })` takes it back. Not `updateItem`: that takes the first of two items with one id, gives an
   * id-less item an id, and would overwrite a date another tab set during a drag.
   */
  async function rescheduleItem(id, move) {
    if (typeof id !== 'string' || id === '') throw fail('rescheduleItem', 'id must be a non-empty string');
    if (!isObj(move)) throw fail('rescheduleItem', 'the move must be an object');
    const { from, to } = move;
    if (from !== '' && !isDate(from)) throw fail('rescheduleItem', "from must be a date or ''");
    if (!isDate(to)) throw fail('rescheduleItem', 'to must be a date');
    return saveTasks((list, ctx, extras) => {
      const at = findAt(list, id);
      if (at === null) return unprintable();
      if (at < 0) return early('missing');
      const item = list[at];
      if (holdsInlineData(item)) return early('refused', { reason: 'inline', ids: [id] });
      if (idCount(list, id) > 1) return early('refused', { reason: 'repeated', ids: [id] });
      const due = itemView(item).due;
      extras.id = id;
      if (due === to) return null;
      if (due !== from) return early('refused', { reason: 'date-changed', ids: [id] });
      let changed;
      try {
        changed = changeItem(item, { due: to }, { remove: [], removeAttachmentIds: [], restore: {} }, { nowOf: () => Date.now(), newId: false });
      } catch (err) {
        throw renamed('rescheduleItem', err);
      }
      if (changed === null) return unprintable();
      if (changed.unchanged === true) return null;
      extras.before = changed.before;
      extras.after = changed.after;
      list[at] = changed.out;
      return list;
    });
  }

  async function deleteItems(targets, opts = {}) {
    if (!Array.isArray(targets)) throw fail('deleteItems', 'targets must be an array');
    checkOptionsObject('deleteItems', opts);
    const { confirmedInline = [] } = opts;
    checkConfirmed('deleteItems', confirmedInline);
    const resolved = targets.map((t) => resolveTarget('deleteItems', t));
    return saveTasks((list, ctx, extras) => {
      const removed = [];
      const skipped = [];
      const missing = [];
      for (const t of resolved) {
        const at = t === GONE ? -1 : findAt(list, t);
        if (at === null) return unprintable();
        if (at < 0) {
          missing.push(t === GONE ? null : labelOf(t));
          continue;
        }
        const item = list[at];
        if (holdsInlineData(item) && !(typeof item.id === 'string' && confirmedInline.includes(item.id))) {
          skipped.push(stringId(item));
          continue;
        }
        const place = placeOf(list, at);
        const json = printable(item);
        if (json === null) return unprintable();
        removed.push({ id: stringId(item), json, before: place.before, after: place.after, index: at });
        list.splice(at, 1);
      }
      for (const r of removed) r.size = list.length; // v1.4.3 (B38): where each stood, and the length the write leaves, for `reinsertItems`' exact path
      Object.assign(extras, { removed, skipped, missing });
      return removed.length > 0 ? list : null;
    }, confirmedInline);
  }

  async function reinsertItems(removed) {
    if (!Array.isArray(removed)) throw fail('reinsertItems', 'removed must be an array');
    const entries = removed.map((r) => {
      if (!isObj(r) || typeof r.json !== 'string') throw fail('reinsertItems', 'an entry must hold the json of an item');
      for (const side of ['before', 'after']) {
        if (r[side] !== undefined && !Array.isArray(r[side])) throw fail('reinsertItems', `an entry's ${side} must be an array`);
      }
      let item;
      try {
        item = parseJSON(r.json);
      } catch {
        throw fail('reinsertItems', "an entry's json is not valid JSON");
      }
      if (!isObj(item)) throw fail('reinsertItems', "an entry's json must be an object");
      return { item, place: { before: r.before ?? [], after: r.after ?? [] }, index: r.index, size: r.size };
    });
    // v1.4.3 (B38, item 4): when EVERY entry carries the exact `index` it was removed from and the `size` the write left (safe integers >= 0,
    // all sizes equal, each index within what the entries can add), the Undo is exact while the list is still that long and holds none of the
    // items: splice them back in reverse at their indexes (an id-less or `null` neighbour cannot be named in `before`/`after`). Anything else, or
    // a malformed `index` or `size` (not a TypeError), takes the neighbour rule below for every entry.
    const exactShape = entries.length > 0 && entries.every((e) => isIndex(e.index) && isIndex(e.size))
      && entries.every((e) => e.size === entries[0].size && e.index <= e.size + entries.length - 1);
    return saveTasks((list, ctx, extras) => {
      const skipped = [];
      const reinserted = [];
      if (exactShape && list.length === entries[0].size) {
        let none = true;
        for (const { item } of entries) {
          const at = findAt(list, item);
          if (at === null) return unprintable();
          if (at >= 0) {
            none = false;
            break;
          }
        }
        if (none) {
          for (let i = entries.length - 1; i >= 0; i--) {
            list.splice(entries[i].index, 0, entries[i].item);
            reinserted.push(stringId(entries[i].item));
          }
          Object.assign(extras, { skipped, reinserted });
          return list;
        }
      }
      for (let i = entries.length - 1; i >= 0; i--) {
        const { item, place } = entries[i];
        if (findItemIndex(list, item) >= 0) {
          skipped.push(stringId(item));
          continue;
        }
        insertAt(list, item, place);
        reinserted.push(stringId(item));
      }
      Object.assign(extras, { skipped, reinserted });
      return reinserted.length > 0 ? list : null;
    });
  }

  /**
   * v1.4.2 (item 1): `moveItem`'s own check of its place: `before` and `after` arrays as `checkPlaceOption` has them, plus `top` and `bottom`,
   * each a boolean; one that is `true` stands alone (no `before`, no `after`, not the other); any other key is a TypeError. `addItem`'s
   * `checkPlaceOption` is unchanged (it knows `top` itself).
   */
  function checkMovePlace(place) {
    checkPlaceOption('moveItem', place);
    for (const key of Object.keys(place)) {
      if (key !== 'before' && key !== 'after' && key !== 'top' && key !== 'bottom') throw fail('moveItem', 'the place names a key that is not before, after, top or bottom');
    }
    for (const edge of ['top', 'bottom']) {
      if (place[edge] === undefined) continue;
      if (typeof place[edge] !== 'boolean') throw fail('moveItem', `place.${edge} must be a boolean`);
      if (place[edge] && (place.before !== undefined || place.after !== undefined || place[edge === 'top' ? 'bottom' : 'top'] === true)) {
        throw fail('moveItem', `place.${edge} stands alone`);
      }
    }
  }

  /** The ids of the entries of `list` that hold `id` as their string id, counted (an object entry only). */
  const idCount = (list, id) => {
    let n = 0;
    for (const e of list) if (isObj(e) && e.id === id) n++;
    return n;
  };

  async function moveItem(target, place = {}) {
    const t = resolveTarget('moveItem', target);
    checkMovePlace(place);
    const edge = place.top === true ? 'top' : place.bottom === true ? 'bottom' : null;
    return saveTasks((list, ctx, extras) => {
      const at = t === GONE ? -1 : findAt(list, t);
      if (at === null) return unprintable();
      if (at < 0) return early('missing');
      const item = list[at];
      const id = stringId(item);
      if (holdsInlineData(item)) return early('refused', { reason: 'inline', ids: id === null ? [] : [id] });
      // top and bottom only: another tab may have added a twin since the click, and the store acts on the first (the drop's before/after is unchanged)
      if (edge !== null && id !== null && idCount(list, id) > 1) return early('refused', { reason: 'repeated', ids: [id] });
      const from = placeOf(list, at);
      let to;
      if (edge !== null) {
        to = edge === 'top' ? 0 : list.length - 1;
        if (to !== at) {
          list.splice(at, 1);
          list.splice(to, 0, item);
        }
      } else {
        try {
          to = moveInList(list, item, place); // its own finds print the item (and every entry, for an item with no id)
        } catch {
          return unprintable();
        }
      }
      extras.id = id;
      extras.from = from;
      // v1.4.2 (fix1, FX12-1): top and bottom also record the exact old index, the edge and the list length after the write, so `undoMoves`
      // can splice the item back to where it was while it still stands at that edge (the neighbour form in `from` cannot name an id-less or null entry)
      if (edge !== null) Object.assign(extras, { edge, index: at, size: list.length });
      return to === at ? null : list;
    });
  }

  /**
   * v1.4.2 (item 2): exchange the places of two items in one write. `a` and `b` are different non-empty ids. Both are found on the fresh list
   * (one or none: `missing`, naming the ids not found), neither id is held by more than one object entry (`refused` / `repeated`: another tab
   * may have added a twin since the click) and neither item holds inline data (`refused` / `inline`, §4.4). Everything between the two stays
   * where it is. Stamps nothing (§4.3). Result extras: `ids: [a, b]`, `at: [i, j]` (`a`'s index and `b`'s before the swap) and `from`: the
   * place of each (`placeOf`) before the exchange, which `undoSwap` reads.
   */
  async function swapItems(a, b) {
    if (typeof a !== 'string' || a === '') throw fail('swapItems', 'a must be a non-empty id');
    if (typeof b !== 'string' || b === '') throw fail('swapItems', 'b must be a non-empty id');
    if (a === b) throw fail('swapItems', 'a and b must be different ids');
    return saveTasks((list, ctx, extras) => {
      const i = findAt(list, a);
      const j = findAt(list, b);
      if (i === null || j === null) return unprintable();
      if (i < 0 || j < 0) return early('missing', { missing: [...(i < 0 ? [a] : []), ...(j < 0 ? [b] : [])] });
      const repeated = [a, b].filter((id) => idCount(list, id) > 1);
      if (repeated.length > 0) return early('refused', { reason: 'repeated', ids: repeated });
      const inline = [];
      if (holdsInlineData(list[i])) inline.push(a);
      if (holdsInlineData(list[j])) inline.push(b);
      if (inline.length > 0) return early('refused', { reason: 'inline', ids: inline });
      extras.ids = [a, b];
      extras.at = [i, j];
      extras.from = [placeOf(list, i), placeOf(list, j)];
      const first = list[i];
      list[i] = list[j];
      list[j] = first;
      return list;
    });
  }

  /**
   * The one body of the two Clear operations (`clearCompleted` and v1.4.0's `clearPastEvents`): the same targets (an id, or `{ index }`
   * resolved to the shown item's id, or for an item with no id its printed JSON), the same resolution, the same result `{ removed, skipped,
   * missing }`. `rule` is the per-item part: `held(view, now)` (kept and reported in `skipped`), `remove(view, now)` (the fresh item's own view and
   * the one `now` read in the lock), and `repeats` (a target that matches more than one fresh entry is removed from none and reported once
   * in `shared`, when one of its entries would have been removed: `reinsertItems` skips an id it finds, so an Undo could bring back only
   * one of two removed twins). `skipped` holds only the held ones (FX10-8); `shared` is in a result of a rule with `repeats` only.
   */
  async function clearWith(fnName, opts, rule) {
    if (!isObj(opts) || !Array.isArray(opts.targets)) throw fail(fnName, 'options.targets must be an array');
    const ids = new Set();
    const texts = new Set();
    let unresolved = 0;
    for (const target of opts.targets) {
      const t = resolveTarget(fnName, target);
      if (t === GONE) unresolved++;
      else if (typeof t === 'string') ids.add(t);
      else {
        const text = printable(t);
        if (text === null) {
          writeFailed('stringify', KEYS.tasks);
          return { status: 'failed', cause: 'stringify', ctx: {} };
        }
        texts.add(text);
      }
    }
    return saveTasks((list, ctx, extras) => {
      const now = Date.now(); // read here, in the lock: an event that went over since the click is over now
      const removed = [];
      const skipped = [];
      const shared = [];
      const foundIds = new Set();
      const foundTexts = new Set();
      const idCount = new Map();
      const textCount = new Map();
      if (rule.repeats) {
        for (const e of list) {
          if (!isObj(e)) continue;
          if (typeof e.id === 'string') {
            if (ids.has(e.id)) idCount.set(e.id, (idCount.get(e.id) ?? 0) + 1);
          } else if (texts.size > 0) {
            const text = printable(e);
            if (text === null) return unprintable();
            if (texts.has(text)) textCount.set(text, (textCount.get(text) ?? 0) + 1);
          }
        }
      }
      const reportedIds = new Set();
      const reportedTexts = new Set();
      for (let i = 0; i < list.length;) {
        const e = list[i];
        let text = null;
        let hit = false;
        if (isObj(e)) {
          if (typeof e.id === 'string') {
            hit = ids.has(e.id);
            if (hit) foundIds.add(e.id);
          } else if (texts.size > 0) {
            text = printable(e);
            if (text === null) return unprintable();
            hit = texts.has(text);
            if (hit) foundTexts.add(text);
          }
        }
        const view = hit ? itemView(e) : null;
        if (view !== null && rule.held(view, now)) skipped.push(stringId(e));
        if (view === null || !rule.remove(view, now)) {
          i++;
          continue;
        }
        if (rule.repeats && ((text === null ? idCount.get(e.id) : textCount.get(text)) ?? 0) > 1) {
          const reported = text === null ? reportedIds : reportedTexts;
          const key = text === null ? e.id : text;
          if (!reported.has(key)) {
            reported.add(key);
            shared.push(stringId(e));
          }
          i++;
          continue;
        }
        const place = placeOf(list, i);
        const json = printable(e);
        if (json === null) return unprintable();
        removed.push({ id: stringId(e), json, before: place.before, after: place.after, index: i });
        list.splice(i, 1);
      }
      for (const r of removed) r.size = list.length; // v1.4.3 (B38), as in deleteItems
      const missing = [...ids].filter((id) => !foundIds.has(id));
      for (let n = 0; n < texts.size - foundTexts.size + unresolved; n++) missing.push(null);
      Object.assign(extras, { removed, skipped, missing });
      if (rule.repeats) extras.shared = shared;
      return removed.length > 0 ? list : null;
    });
  }

  /** Classic's Clear completed (§4.6, §5): completed tasks only, by `clearable`; an event or an unknown kind is never cleared. */
  function clearCompleted(opts) {
    return clearWith('clearCompleted', opts, { held: (view) => view.clearHeld, remove: (view) => view.clearable, repeats: false });
  }

  /**
   * v1.4.0's "Clear past & dismissed events": the twin of `clearCompleted`, same targets and result (so `undoRemoval` is its Undo). In the lock,
   * on the fresh list and one `Date.now()`: an event that is `isPastEvent` (dismissed or over, so one that went over since the click goes too)
   * is removed; a past event holding inline data is kept and reported in `skipped`; a task, an unknown kind, and an event another tab restored
   * or moved to a later date since the click stay; a target that matches more than one fresh entry is removed from none and reported in
   * `shared` (never in `skipped`, which holds the inline-held ones only). Stamps nothing; the files of removed items are queued by the write path (`freedFiles`, 24 h).
   */
  function clearPastEvents(opts) {
    return clearWith('clearPastEvents', opts, {
      held: (view, now) => view.holdsInline && isPastEvent(view, now),
      remove: (view, now) => !view.holdsInline && isPastEvent(view, now),
      repeats: true,
    });
  }

  /**
   * v1.4.3 (bulk actions): the `ids` of every bulk operation: an array of 1 or more distinct non-empty strings, else a TypeError naming the
   * function and `ids` (never a value). Returns the set.
   */
  function checkBulkIds(fnName, ids) {
    if (!Array.isArray(ids) || ids.length === 0) throw fail(fnName, 'ids must be a non-empty array');
    const set = new Set();
    for (const id of ids) {
      if (typeof id !== 'string' || id === '') throw fail(fnName, 'ids must hold non-empty strings');
      if (set.has(id)) throw fail(fnName, 'ids must be distinct');
      set.add(id);
    }
    return set;
  }

  /** How many object entries of `list` hold each of the ids in `set` as their string id. */
  function bulkCounts(list, set) {
    const counts = new Map();
    for (const e of list) if (isObj(e) && typeof e.id === 'string' && set.has(e.id)) counts.set(e.id, (counts.get(e.id) ?? 0) + 1);
    return counts;
  }

  /**
   * v1.4.3 (item 1): bulk Complete and Set color, ONE write. `patch` is exactly `{ completed: true }` or `{ color: <string> }`. In the lock, on
   * the fresh list and one `Date.now()`, each id lands in exactly one class (in this order): `missing` (no object entry holds it), `shared` (more
   * than one does: both untouched), `skipped` (it holds inline data: never touched, so the inline guard never refuses the whole write), `events`
   * (a `completed` patch on an item whose view is an event), `unchanged` (the patch changes nothing), else written: `updatedAt` stamped, and
   * `completedAt` when `completed` flips (`changeItem`, as `updateItem`). Result extras: `results` (`{ status: 'written', id, before, after }`, the
   * shape `undoUpdates` reads, in list order), `unchanged`, `skipped`, `events`, `shared`, `missing` (ids; their lengths add up to `ids.length`),
   * also on a `noop`.
   */
  async function updateItems(ids, patch) {
    const set = checkBulkIds('updateItems', ids);
    const names = isObj(patch) ? Object.keys(patch) : [];
    const completing = names.length === 1 && names[0] === 'completed' && patch.completed === true;
    const coloring = names.length === 1 && names[0] === 'color' && typeof patch.color === 'string';
    if (!completing && !coloring) throw fail('updateItems', 'patch must be { completed: true } or { color: a string }');
    try {
      patchItem({}, patch); // a value patchItem refuses is a caller's mistake, found before the lock
    } catch (err) {
      throw renamed('updateItems', err);
    }
    const effective = completing ? { completed: true } : { color: patch.color };
    return saveTasks((list, ctx, extras) => {
      const now = Date.now();
      const counts = bulkCounts(list, set);
      const results = [];
      const unchanged = [];
      const skipped = [];
      const events = [];
      const shared = [];
      const writes = [];
      const sharedSeen = new Set();
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (!isObj(e) || typeof e.id !== 'string' || !set.has(e.id)) continue;
        if (counts.get(e.id) > 1) {
          if (!sharedSeen.has(e.id)) {
            sharedSeen.add(e.id);
            shared.push(e.id);
          }
          continue;
        }
        if (holdsInlineData(e)) {
          skipped.push(e.id);
          continue;
        }
        if (completing && itemView(e).kind === 'event') {
          events.push(e.id);
          continue;
        }
        let changed;
        try {
          changed = changeItem(e, effective, { remove: [], removeAttachmentIds: [], restore: {} }, { nowOf: () => now, newId: false });
        } catch (err) {
          throw renamed('updateItems', err);
        }
        if (changed === null) return unprintable();
        if (changed.unchanged === true) {
          unchanged.push(e.id);
          continue;
        }
        writes.push([i, changed.out]);
        results.push({ status: 'written', id: e.id, before: changed.before, after: changed.after });
      }
      const missing = [...set].filter((id) => !counts.has(id));
      Object.assign(extras, { results, unchanged, skipped, events, shared, missing });
      if (results.length === 0) return null;
      for (const [i, out] of writes) list[i] = out;
      return list;
    });
  }

  /**
   * v1.4.3 (item 2): bulk Move to the top or the bottom of the WHOLE stored list, ONE write. `place` is exactly `{ top: true }` or `{ bottom: true }`.
   * Classes in the lock (one `Date.now()`), in this order: `missing`, `shared`, `skipped` (inline: never moved), `inactive` (completed, or
   * `isPastEvent`: `moveItem` has no liveness rule, the UI's facts decide, so a stale selection would move an item another tab completed). The
   * rest are moved in list order exactly as one edge move each: top from the last to the first (each spliced to index 0), bottom from the first to
   * the last (each to the last index), so the selection stands at the edge in its own list order. Each step pushes `{ status: 'written', id, from:
   * placeOf, edge, index, size }` into `results` in processing order (the shape and order `undoMoves` replays in reverse). The same objects in a
   * new order: nothing stamped (§4.3); a selection already standing at the edge is a `noop` that still carries its extras.
   * Result extras: `results`, `skipped`, `inactive`, `shared`, `missing`.
   */
  async function moveItems(ids, place) {
    const set = checkBulkIds('moveItems', ids);
    if (!isObj(place) || Object.keys(place).length !== 1 || (place.top !== true && place.bottom !== true)) {
      throw fail('moveItems', 'place must be { top: true } or { bottom: true }');
    }
    const edge = place.top === true ? 'top' : 'bottom';
    return saveTasks((list, ctx, extras) => {
      const now = Date.now();
      const counts = bulkCounts(list, set);
      const movable = [];
      const skipped = [];
      const inactive = [];
      const shared = [];
      const sharedSeen = new Set();
      for (const e of list) {
        if (!isObj(e) || typeof e.id !== 'string' || !set.has(e.id)) continue;
        if (counts.get(e.id) > 1) {
          if (!sharedSeen.has(e.id)) {
            sharedSeen.add(e.id);
            shared.push(e.id);
          }
          continue;
        }
        if (holdsInlineData(e)) {
          skipped.push(e.id);
          continue;
        }
        const view = itemView(e);
        if (view.completed || isPastEvent(view, now)) {
          inactive.push(e.id);
          continue;
        }
        movable.push(e);
      }
      const results = [];
      const order = edge === 'top' ? movable.slice().reverse() : movable;
      for (const e of order) {
        const at = list.indexOf(e);
        const to = edge === 'top' ? 0 : list.length - 1;
        results.push({ status: 'written', id: e.id, from: placeOf(list, at), edge, index: at, size: list.length });
        if (to !== at) {
          list.splice(at, 1);
          list.splice(to, 0, e);
        }
      }
      const missing = [...set].filter((id) => !counts.has(id));
      Object.assign(extras, { results, skipped, inactive, shared, missing });
      return results.length > 0 ? list : null;
    });
  }

  /**
   * v1.4.3 (item 3): bulk Delete, ONE write: `clearWith`'s body with a rule of its own (an item that holds inline data is kept and reported in
   * `skipped`; a target that matches more than one fresh entry is removed from none and reported in `shared`). `removed` is read from the FRESH
   * items in the lock, in list order, and is `undoRemoval`'s input; the files freed are queued by the write path (24 h). Stamps nothing. Not
   * `deleteItems` (the caller's order, no repeated-id check, the `confirmedInline` path). `clearWith` itself is unchanged, so its result is
   * post-processed: it asks `held` before the repeats check and reports an inline twin pair as `skipped` twice with no `shared`, and a mixed pair
   * in both, so an id that is in `shared` or repeated in `skipped` is reported once in `shared` and not in `skipped`, and `skipped` is
   * deduplicated: each id lands in exactly one of `removed`, `skipped`, `shared`, `missing`.
   */
  async function removeItems(ids) {
    checkBulkIds('removeItems', ids);
    const res = await clearWith('removeItems', { targets: ids }, { held: (view) => view.holdsInline, remove: (view) => !view.holdsInline, repeats: true });
    if (!Array.isArray(res.skipped) || !Array.isArray(res.shared)) return res;
    const seen = new Map();
    for (const id of res.skipped) seen.set(id, (seen.get(id) ?? 0) + 1);
    const shared = [...new Set([...res.shared, ...[...seen].filter(([, n]) => n > 1).map(([id]) => id)])];
    const skipped = [...seen.keys()].filter((id) => !shared.includes(id));
    return { ...res, skipped, shared };
  }

  /**
   * The inline-data move's one write (v1.2.4, §4.4 "Inline files are never lost"): the compare-and-swap patch (`casPatch`) of one item, in the
   * lock, for the files the caller has already put. `job` is `casPatch`'s (`icon`, `attachments`) plus `item`, the item as the move read it.
   * The store, not the caller, applies `casPatch`, to the item the lock just read: the inline guard's exception is safe only for an item built
   * here from the fresh one. Waits for the lock with no deadline (`wait: 'background'`). Every outcome carries `used` and `unused`, the job's
   * file ids that the written list references and the rest: `unused` lists every id unless a `hw.tasks` write landed (a write that landed is
   * reported as `written` even when the call ends in a failure afterwards, so the caller never deletes a record a stored list references).
   */
  async function moveInlineItem(job) {
    let ids;
    try {
      ids = jobFileIds(job);
    } catch (err) {
      throw renamed('moveInlineItem', err);
    }
    if (!isObj(job.item)) throw fail('moveInlineItem', 'job.item must be an object');
    const jobItem = job.item;
    let landed = null;
    const out = await pipeline('background', { tasksWrite: true }, async (held) => {
      const movedRef = { pair: null };
      const result = await patchTasksInLock(held, (list, ctx, extras) => {
        const at = findAt(list, jobItem);
        if (at === null) return unprintable();
        if (at < 0) return early('missing');
        const from = list[at];
        let next = casPatch(from, job);
        if (next === null) return null;
        if (typeof next.id !== 'string') next = patchItem(next, { id: newTaskId() });
        list[at] = next;
        movedRef.pair = { from, to: next };
        const referenced = new Set(taskFileIds(list));
        extras.id = next.id;
        extras.used = ids.filter((id) => referenced.has(id));
        extras.unused = ids.filter((id) => !referenced.has(id));
        return list;
      }, { movedRef });
      if (result.status === 'written') landed = result;
      return result;
    }, { wait: 'background' });
    if (landed !== null) return landed;
    return { ...out, used: [], unused: ids };
  }

  /**
   * Counts the promise of a move as `'background'` work and makes `state().inline.moving` true until it settles (v1.2.4: the UI says "Moving
   * files..." while it runs). Returns the same promise.
   */
  function trackInlineMove(promise) {
    if (promise === null || typeof promise !== 'object' || typeof promise.then !== 'function') throw fail('trackInlineMove', 'promise must be a promise');
    movingCount++;
    refreshInline();
    const done = () => {
      movingCount--;
      refreshInline();
    };
    promise.then(done, done);
    return track(promise, 'background');
  }

  /** The backups in IndexedDB (§4.9; no lock, it only reads): `backups.js`'s `listBackups`, or an incomplete empty listing when there is no file store. */
  async function listBackupsOp() {
    if (files === null) return { complete: false, backups: [], unreadable: [] };
    try {
      return await listBackups(env());
    } catch (err) {
      if (err instanceof ReadOnlyError) throw err;
      return { complete: false, backups: [], unreadable: [] };
    }
  }

  /**
   * Deletes one backup (§4.9: "Deleting backups stays possible in read-only mode"): in the lock, `backups.js`'s `deleteBackup` (the ids only that
   * backup held are queued before its record goes, then `mp.protectedFiles` is recomputed). Allowed in every read-only state but
   * `'schema-newer'` (a build that a newer schema has outrun may not know every holder of the newer one: also a value stored after the load, read
   * again in the lock); refused `files` when the file store is
   * not available. It reads no task list, so the foreign-pending state does not stop it.
   */
  async function deleteBackupOp(id) {
    if (typeof id !== 'string' || !id.startsWith('b_')) throw fail('deleteBackup', 'id must be a b_ key');
    return filesPipeline({ tasksWrite: false, needsFiles: true, backupDelete: true }, (held) => deleteBackupIn(held, env(), id));
  }

  /** The pipeline of the calls that lead to a file's deletion: `work(held)` runs after a second look at `hw.schema`, and its result gets a `ctx`. */
  async function filesPipeline(gateOptions, work) {
    return pipeline('save', gateOptions, async (held) => {
      if (isDead(held)) return { status: 'failed', cause: deadCause(), ctx: {} };
      // D31 (§4.5, §4.9): a newer `hw.schema` stored after the load refuses too: read again here, in the lock, in one synchronous step.
      const schema = schemaNewerNow();
      if (schema === 'newer') {
        enterSchemaNewer();
        return refusedFor('read-only', { why: 'schema-newer' });
      }
      if (schema === 'failed') return { status: 'failed', cause: 'unavailable', ctx: {} };
      let res;
      try {
        res = await work(held);
      } catch (err) {
        if (err instanceof ReadOnlyError) throw err;
        return { status: 'failed', cause: causeOf(err), error: err, ctx: {} };
      }
      return { ...res, ctx: {} };
    });
  }

  /**
   * The look and the press of "Clean up unused files" (v1.7.3, cleanup.js): `findUnusedFiles` records the stored files nothing uses,
   * `deleteUnusedFiles(scannedAt)` queues those of the look with that date for deletion 24 h later. Results as `findUnused` and `queueUnused`
   * give them, with a `ctx`, or the pipeline's. A store that is read-only, waits for an old-tab answer or has no file store refuses both.
   */
  async function findUnusedFiles() {
    return filesPipeline({ tasksWrite: true, needsFiles: true }, (held) => findUnused(held, env()));
  }

  async function deleteUnusedFiles(scannedAt) {
    if (!Number.isSafeInteger(scannedAt)) throw fail('deleteUnusedFiles', 'scannedAt must be a safe integer');
    return filesPipeline({ tasksWrite: true, needsFiles: true }, (held) => queueUnused(held, env(), { scannedAt }));
  }

  /** The files that wait for deletion and the recorded look (cleanup.js' `cleanupInfo`): no lock, it only reads, and it never rejects for storage. */
  async function cleanupInfo() {
    return readCleanupInfo(env());
  }

  /** The `daily` check's failure on the tick (§4.9: a persistent notice, shown once per load): `{ kind: 'prerelease' | 'daily', cause }`. */
  function noteBackupFailure(failure) {
    if (!isObj(failure) || !['prerelease', 'daily'].includes(failure.kind)) throw fail('noteBackupFailure', 'kind must be prerelease or daily');
    if (!['full', 'timeout', 'unavailable'].includes(failure.cause)) throw fail('noteBackupFailure', 'cause must be full, timeout or unavailable');
    noteFailure(failure.kind, failure.cause);
  }

  // ---------------------------------------------------------------------------------------------------------------------------------
  // Groups (item 15)
  // ---------------------------------------------------------------------------------------------------------------------------------

  /** The state of a group key as the lock just read it; `'change'` and `'state'` when it moved. */
  function noteGroup(key, raw, verdictState) {
    const g = groupInfo[key];
    if (g.raw === raw && g.state === verdictState) return;
    groupInfo[key] = { raw, state: verdictState };
    mark();
    emitChange(key);
  }

  const holdersOf = (key) => (key === KEYS.tiles ? tilesHolders : key === KEYS.settings ? settingsHolders : null);
  const sameIds = (a, b) => a.length === b.length && a.every((id, i) => id === b[i]);

  /** The recompute of `mp.protectedFiles` after a file holder changed (in-lock; its failure is a result field, never the action's). */
  async function recomputeAfter(held) {
    try {
      return await recomputeProtected(held, env());
    } catch (err) {
      if (err instanceof ReadOnlyError) throw err;
      return { status: 'failed', cause: causeOf(err) };
    }
  }

  /** Item 15 in the lock (`mutateKey` and `tx.patchKey`). */
  async function keyInLock(held, key, apply) {
    const ctx = {};
    if (isDead(held)) return { status: 'failed', cause: deadCause(), ctx };
    let raw;
    try {
      raw = local.get(key);
    } catch (error) {
      return { status: 'failed', cause: 'unavailable', error, ctx };
    }
    const verdict = readVerdict(key, raw);
    noteGroup(key, raw, verdict.state);
    if (verdict.state === 'unreadable') return refusedFor('malformed', { key });
    const out = apply(verdict.value, ctx);
    if (out === null || out === undefined) return { status: 'noop', ctx };
    const isThemes = key === KEYS.themes;
    if (isThemes ? !Array.isArray(out) : !isObj(out)) throw fail('mutateKey', `apply must return ${isThemes ? 'an array' : 'an object'} or null`);
    let next;
    try {
      next = JSON.stringify(out);
    } catch (error) {
      writeFailed('stringify', key);
      return { status: 'failed', cause: 'stringify', error, ctx };
    }
    if (next === raw || ((raw === null || raw === '') && next === (isThemes ? '[]' : '{}'))) return { status: 'noop', ctx };
    const holders = holdersOf(key);
    const oldIds = holders === null ? [] : holders(raw).ids;
    const newIds = holders === null ? [] : holders(next).ids;
    const write = () => {
      try {
        local.set(key, next);
        return { ok: true };
      } catch (error) {
        if (error instanceof ReadOnlyError) throw error;
        return { ok: false, cause: causeOf(error), error };
      }
    };
    let written;
    if (holders === null) {
      written = write();
    } else {
      const protectedWrite = withProtection(held, env(), newIds, write);
      if (protectedWrite.status === 'failed') {
        writeFailed(protectedWrite.cause, KEYS.protectedFiles);
        return { status: 'failed', cause: 'protect', stage: 'protect', error: protectedWrite.error, ctx };
      }
      written = protectedWrite.result;
    }
    if (!written.ok) {
      writeFailed(written.cause, key);
      return { status: 'failed', cause: written.cause, error: written.error, ctx };
    }
    noteGroup(key, next, 'ok');
    const result = { status: 'written', ctx };
    const freed = oldIds.filter((id) => !newIds.includes(id));
    if (freed.length > 0) result.queue = queueFileDeletes(held, env(), freed);
    scheduleShadow();
    if (holders !== null && !sameIds(oldIds, newIds)) result.recompute = await recomputeAfter(held);
    return result;
  }

  async function mutateKey(key, apply, opts = {}) {
    if (!GROUP_KEYS.includes(key)) throw fail('mutateKey', 'key must be a group key');
    if (typeof apply !== 'function') throw fail('mutateKey', 'apply must be a function');
    checkOptionsObject('mutateKey', opts);
    if (opts.name !== undefined && typeof opts.name !== 'string') throw fail('mutateKey', 'options.name must be a string');
    return pipeline('save', { tasksWrite: false }, (held) => keyInLock(held, key, apply));
  }

  /** `resetGroup` in the lock (item 15): a `prerestore` backup of the malformed key, then, in one synchronous step, its removal. */
  async function resetInLock(held, key) {
    const ctx = {};
    if (isDead(held)) return { status: 'failed', cause: deadCause(), ctx };
    if (loadStepsPending) {
      // A store that loaded 'unreadable' has not run v1.2.4's backups hook (roadmap 4.9: before v2 first writes anything): as `run` does,
      // the hook first; a refusal writes nothing (D3-4).
      const hook = await runBackupsHook(held);
      if (hook.closed) return { status: 'failed', cause: deadCause(), ctx };
      if (hook.newer) {
        enterSchemaNewer();
        return refusedFor('read-only', { why: 'schema-newer' });
      }
      if (hook.readFailed) return { status: 'failed', cause: 'unavailable', ctx };
      if (hook.ok !== true) return refusedFor('first-load', hook.notice === undefined ? {} : { notice: hook.notice });
    }
    let raw;
    try {
      raw = local.get(key);
    } catch (error) {
      return { status: 'failed', cause: 'unavailable', error, ctx };
    }
    const state = readVerdict(key, raw).state;
    noteGroup(key, raw, state);
    if (state !== 'unreadable') return refusedFor('not-malformed', { key });
    if (files === null) return { status: 'failed', cause: 'unavailable', stage: 'backup', ctx };
    let res;
    try {
      res = await createBackup(held, env(), { kind: 'prerestore', app, build });
    } catch (err) {
      if (err instanceof ReadOnlyError) throw err;
      res = { status: 'failed', cause: 'unavailable' };
    }
    if (isDead(held)) return { status: 'failed', cause: deadCause(), stage: 'backup', ctx };
    if (res.status !== 'written') return { status: 'failed', stage: 'backup', cause: res.cause ?? 'unavailable', ctx };
    let now;
    try {
      now = local.get(key);
    } catch (error) {
      return { status: 'failed', cause: 'unavailable', error, ctx };
    }
    if (now !== raw) return refusedFor('changed', { key, backupId: res.id });
    try {
      local.remove(key);
    } catch (error) {
      if (error instanceof ReadOnlyError) throw error;
      writeFailed(causeOf(error), key);
      return { status: 'failed', cause: causeOf(error), error, ctx };
    }
    noteGroup(key, null, 'absent');
    const result = { status: 'written', backupId: res.id, ctx };
    scheduleShadow();
    if (holdersOf(key) !== null) {
      const ids = scanFileIds(raw);
      if (ids.length > 0) result.queue = queueFileDeletes(held, env(), ids);
      result.recompute = await recomputeAfter(held);
    }
    return result;
  }

  async function resetGroup(key) {
    if (!GROUP_KEYS.includes(key)) throw fail('resetGroup', 'key must be a group key');
    return pipeline('save', { tasksWrite: false, resetGroup: true }, (held) => resetInLock(held, key));
  }

  // ---------------------------------------------------------------------------------------------------------------------------------
  // run (item 21)
  // ---------------------------------------------------------------------------------------------------------------------------------

  /** `tx.replaceTasks` (item 21): the whole list in one synchronous step, over an unreadable list or a consistent read. */
  function replaceInLock(held, st, list) {
    if (!Array.isArray(list)) throw fail('replaceTasks', 'list must be an array');
    if (isDead(held)) return { status: 'failed', cause: deadCause(), ctx: {} };
    const R = readNow();
    if (R === null) return { status: 'failed', cause: 'unavailable', ctx: {} };
    if (!R.unreadable && !consistentRead(R)) return refusedFor('changed');
    let raw;
    try {
      raw = JSON.stringify(list);
    } catch (error) {
      writeFailed('stringify', KEYS.tasks);
      return { status: 'failed', cause: 'stringify', error, ctx: {} };
    }
    const candidates = R.unreadable ? scanFileIds(R.raw) : taskFileIds(R.list);
    const freed = freedFiles(candidates, list);
    const written = writeTasks(raw);
    if (!written.ok) {
      writeFailed(written.cause, KEYS.tasks);
      return { status: 'failed', cause: written.cause, error: written.error, ctx: {} };
    }
    let stored = list;
    try {
      stored = parseJSON(raw);
    } catch {
      stored = list;
    }
    batch(() => {
      setMemory(raw, stored, R.marker);
      if (readOnly === 'unreadable' && !loadStepsPending) leaveReadOnly();
      emitChange('tasks');
    });
    st.replaced = true;
    const result = { status: 'written', ctx: {} };
    if (freed.length > 0) result.queue = queueFileDeletes(held, env(), freed);
    scheduleShadow();
    return result;
  }

  /**
   * `tx.setActiveTheme` in the lock (v1.2.5, item 6): the active theme's one write, in one synchronous step: the raw value read, equal to the
   * wanted one -> noop, else set or remove, then the shadow and a `change`. A theme id is only ever written on a user's choice (a restore, its Undo).
   */
  function setActiveThemeInLock(held, id) {
    const ctx = {};
    if (isDead(held)) return { status: 'failed', cause: deadCause(), ctx };
    let before;
    try {
      before = local.get(KEYS.activeTheme);
    } catch (error) {
      return { status: 'failed', cause: 'unavailable', error, ctx };
    }
    if (before === id) return { status: 'noop', ctx };
    try {
      if (id === null) local.remove(KEYS.activeTheme);
      else local.set(KEYS.activeTheme, id);
    } catch (error) {
      if (error instanceof ReadOnlyError) throw error;
      writeFailed(causeOf(error), KEYS.activeTheme);
      return { status: 'failed', cause: causeOf(error), error, ctx };
    }
    scheduleShadow();
    emitChange('activeTheme');
    return { status: 'written', before, ctx };
  }

  /**
   * `tx.markSeen` in the lock (v1.3.3, item 2): the two seen keys, in one synchronous step: both read, `mp.welcomed` planned as `'1'` when asked and
   * not already exactly `'1'`, `mp.lastSeenVersion` planned when the stored value is not a version or is below `version` (it only moves up, §2.7), then
   * `mp.welcomed` written first and `mp.lastSeenVersion` second; a failed write stops there and names what was written before it. No shadow and no
   * `change` event: neither key is shown by the store or restored from a backup.
   */
  function markSeenInLock(held, { welcomed, version }) {
    const ctx = {};
    if (isDead(held)) return { status: 'failed', cause: deadCause(), ctx };
    let storedWelcomed;
    let storedVersion;
    try {
      storedWelcomed = local.get(KEYS.welcomed);
      storedVersion = local.get(KEYS.lastSeenVersion);
    } catch (error) {
      return { status: 'failed', cause: 'unavailable', error, ctx };
    }
    const plan = [];
    if (welcomed === true && storedWelcomed !== '1') plan.push([KEYS.welcomed, '1']);
    if (version !== undefined && (!isVersion(storedVersion) || compareVersions(storedVersion, version) < 0)) plan.push([KEYS.lastSeenVersion, version]);
    if (plan.length === 0) return { status: 'noop', ctx };
    const wrote = [];
    for (const [key, value] of plan) {
      try {
        local.set(key, value);
      } catch (error) {
        if (error instanceof ReadOnlyError) throw error;
        writeFailed(causeOf(error), key);
        return { status: 'failed', cause: causeOf(error), error, wrote, ctx };
      }
      wrote.push(key);
    }
    return { status: 'written', wrote, ctx };
  }

  function makeTx(held, st) {
    const dead = () => ({ status: 'failed', cause: deadCause(), ctx: {} });
    return Object.freeze({
      held,
      env: env(),
      readTasks() {
        const raw = local.get(KEYS.tasks);
        const seal = local.get(KEYS.seal);
        return { raw, seal, verdict: readVerdict(KEYS.tasks, raw) };
      },
      async patchTasks(apply, opts = {}) {
        if (typeof apply !== 'function') throw fail('patchTasks', 'apply must be a function');
        checkOptionsObject('patchTasks', opts);
        const { confirmedInline = [] } = opts;
        checkConfirmed('patchTasks', confirmedInline);
        if (isDead(held)) return dead();
        return patchTasksInLock(held, (list, ctx) => apply(list, ctx), { confirmedInline });
      },
      replaceTasks: (list) => replaceInLock(held, st, list),
      async patchKey(key, apply) {
        if (!GROUP_KEYS.includes(key)) throw fail('patchKey', 'key must be a group key');
        if (typeof apply !== 'function') throw fail('patchKey', 'apply must be a function');
        if (isDead(held)) return dead();
        return keyInLock(held, key, apply);
      },
      setActiveTheme(id, opts = {}) {
        checkOptionsObject('setActiveTheme', opts);
        const { restore = false } = opts;
        if (typeof restore !== 'boolean') throw fail('setActiveTheme', 'options.restore must be a boolean');
        // a value v2 chooses is 1 to 200 characters; the Undo's `restore` path puts back whatever string it read from storage
        const valid = id === null || (typeof id === 'string' && (restore || (id.length >= 1 && id.length <= 200)));
        if (!valid) throw fail('setActiveTheme', 'id must be null or a string of 1 to 200 characters');
        return setActiveThemeInLock(held, id);
      },
      markSeen(opts) {
        if (opts === null || typeof opts !== 'object' || Array.isArray(opts)) throw fail('markSeen', 'options must be an object');
        const { welcomed, version } = opts;
        if (welcomed !== undefined && welcomed !== true) throw fail('markSeen', 'options.welcomed must be true or absent');
        if (version !== undefined && !isVersion(version)) throw fail('markSeen', 'options.version must be a version');
        if (welcomed === undefined && version === undefined) throw fail('markSeen', 'options.welcomed or options.version is required');
        return markSeenInLock(held, { welcomed, version });
      },
    });
  }

  /** The in-lock part of `run`: item 6's steps for a store still waiting for them, the read loop, then `fn(tx)`. */
  async function runInLock(held, fn, allowUnreadable, st) {
    if (allowUnreadable && loadStepsPending) {
      const R0 = readNow();
      if (R0 === null) return { status: 'failed', cause: 'unavailable', ctx: {} };
      if (R0.unreadable) {
        const hook = await runBackupsHook(held);
        if (hook.closed) return { status: 'failed', cause: 'closed', ctx: {} };
        if (hook.newer) {
          enterSchemaNewer();
          return refusedFor('read-only', { why: 'schema-newer' });
        }
        if (hook.readFailed) return { status: 'failed', cause: 'unavailable', ctx: {} };
        if (hook.ok !== true) return refusedFor('first-load', hook.notice === undefined ? {} : { notice: hook.notice });
      } else {
        // the list became readable while the run waited: the whole sequence, hooks included
        const seq = await runLoadSequence(held);
        st.rest = true;
        if (seq === 'closed') return { status: 'failed', cause: 'closed', ctx: {} };
        if (seq === 'read-only') return refusedFor('read-only', { why: readOnly });
      }
    }
    const loop = await readLoop(held, { allowUnreadable });
    if (loop.result !== undefined) return loop.result;
    const value = await fn(makeTx(held, st));
    if (st.replaced && loadStepsPending && !isDead(held)) {
      // item 6: the rest of the load, in this lock, before the run resolves (the seal step finds its own sealed write)
      await runLoadSequence(held, { skipBackups: true });
      st.rest = true;
    }
    return value;
  }

  async function run(name, fn, opts = {}) {
    if (typeof name !== 'string') throw fail('run', 'name must be a string');
    if (typeof fn !== 'function') throw fail('run', 'fn must be a function');
    checkOptionsObject('run', opts);
    const { kind = 'save', needsFiles = false, allowUnreadable = false, wait = 'deadline', counted = true } = opts;
    checkKind('run', kind);
    // `counted: false` (fix loop 2, FX5-18): the caller already counts the whole call with `track(promise, kind)` (v1.2.5's import, restore and
    // Undo, whose call also covers the work before the lock and the clean-ups after it), so the pipeline doesn't count it a second time.
    if (typeof counted !== 'boolean') throw fail('run', 'options.counted must be a boolean');
    if (wait !== 'deadline' && wait !== 'background') throw fail('run', "options.wait must be 'deadline' or 'background'");
    if (typeof needsFiles !== 'boolean' || typeof allowUnreadable !== 'boolean') throw fail('run', 'needsFiles and allowUnreadable must be booleans');
    const st = { replaced: false, rest: false };
    try {
      return await pipeline(kind, { tasksWrite: true, needsFiles, allowUnreadable }, (held) => runInLock(held, fn, allowUnreadable, st), { wait, counted });
    } finally {
      if (st.rest) afterSequence();
    }
  }

  // ---------------------------------------------------------------------------------------------------------------------------------
  // resolveForeign (item 10)
  // ---------------------------------------------------------------------------------------------------------------------------------

  function resolveForeign(answer) {
    if (answer !== 'putBack' && answer !== 'keep') return Promise.reject(fail('resolveForeign', "answer must be 'putBack' or 'keep'"));
    const early = gate({ tasksWrite: true, resolving: true });
    if (early !== null) return Promise.resolve(early);
    if (pending === null) return Promise.resolve(refusedFor('not-pending'));
    if (answer === 'putBack' && pending.previous === null) return Promise.resolve(refusedFor('no-memory'));
    return pipeline('save', { tasksWrite: true, resolving: true }, (held) => resolveInLock(held, answer));
  }

  function resolveInLock(held, answer) {
    if (isDead(held)) return { status: 'failed', cause: 'closed', ctx: {} };
    const p = pending;
    if (p === null) return { status: 'noop', ctx: {} }; // another 1.1+ tab's write resolved the question while this call waited
    const R = readNow();
    if (R === null) return { status: 'failed', cause: 'unavailable', ctx: {} };
    if (R.unreadable) {
      // The unreadable rule wins: nothing is written over it, whatever the answer.
      batch(() => {
        clearPending();
        enterReadOnly('unreadable');
      });
      return refusedFor('unreadable');
    }
    if (resolvesPending(R, p)) {
      resolvePendingBy(R);
      return { status: 'noop', adopted: true, ctx: {} };
    }
    if (answer === 'putBack') {
      const previous = p.previous;
      const raw = previous.raw === null || previous.raw === '' ? '[]' : previous.raw;
      const freed = freedFiles(taskFileIds(R.list), previous.list);
      const written = writeTasks(raw);
      if (!written.ok) {
        writeFailed(written.cause, KEYS.tasks);
        return { status: 'failed', cause: written.cause, error: written.error, ctx: {} };
      }
      let list = previous.list;
      if (raw === '[]') list = [];
      batch(() => {
        setMemory(raw, list, R.marker);
        clearPending();
        emitChange('tasks');
      });
      const result = { status: 'written', ctx: {} };
      if (freed.length > 0) result.queue = queueFileDeletes(held, env(), freed);
      scheduleShadow();
      return result;
    }
    // Keep: the marker first (as classic's Keep, D30), then the seal of the stored list; a sealed or empty list is only adopted.
    let marker = R.marker;
    if (R.ss === 'missing' || R.ss === 'mismatch') {
      const at = String(Date.now());
      if (attempt(() => local.set(KEYS.sealBroken, at))) marker = at;
      else markerHoldUntil = Date.now() + DELETE_DELAY_MS;
      try {
        local.set(KEYS.seal, sealOf(R.raw));
      } catch (error) {
        if (error instanceof ReadOnlyError) throw error;
        writeFailed(causeOf(error), KEYS.seal);
        return { status: 'failed', cause: causeOf(error), error, ctx: {} };
      }
    }
    batch(() => {
      adoptRead(R, marker);
      clearPending();
    });
    scheduleShadow();
    return { status: 'written', ctx: {} };
  }

  // ---------------------------------------------------------------------------------------------------------------------------------
  // The shadow and maintenance (item 19)
  // ---------------------------------------------------------------------------------------------------------------------------------

  let shadowTimer = null;

  function scheduleShadow() {
    if (closed) return;
    if (shadowTimer !== null) clearTimeout(shadowTimer);
    shadowTimer = setTimeout(runShadow, SHADOW_DEBOUNCE_MS);
  }

  async function runShadow() {
    shadowTimer = null;
    if (closed) return;
    const end = begin('background');
    try {
      await requestBackground((held) => shadowInLock(held));
    } catch (err) {
      if (!(err instanceof StaleReadError) && !closed) throwLater(err);
    } finally {
      end();
    }
  }

  async function shadowInLock(held) {
    if (isDead(held) || phase !== 'ready' || pending !== null || filesState !== 'available' || decisions.size > 0) return;
    const R = readNow();
    if (R === null || memory === null || R.unreadable || !R.sealed || R.raw !== memory.raw) return;
    if (isNonEmpty(R.marker) && R.handled !== R.marker) return; // an unhandled marker: the next load turns the shadow into the foreign copy
    if (Date.now() < markerHoldUntil) return; // a Keep whose marker write failed: the held copy is the pre-incident one (D3-2)
    let res;
    try {
      res = await createBackup(held, env(), { kind: 'shadow', app, build, overrides: { [KEYS.tasks]: R.raw, [KEYS.seal]: R.seal } });
    } catch (err) {
      if (err instanceof ReadOnlyError) throw err;
      res = { status: 'failed', cause: 'unavailable' };
    }
    if (res.status === 'written') removeNotice('backup-failed:shadow');
    else if (!isDead(held)) setNotice('backup-failed:shadow', 'backup-failed', { kind: 'shadow', cause: res.cause ?? 'unavailable' });
  }

  async function maintain() {
    if (closed || phase !== 'ready' || filesState !== 'available') return null;
    const end = begin('background');
    try {
      const o = { mayContinue: () => !closed && decisions.size === 0 && pending === null && Date.now() >= markerHoldUntil };
      if (mode === 'real') o.mode = 'real';
      else o.mode = 'preview';
      if (options.locks !== undefined) o.locks = options.locks;
      return await runFileMaintenance(env(), o);
    } catch (err) {
      if (err instanceof StaleReadError) return { status: 'failed', cause: 'stale' };
      throw err;
    } finally {
      end();
    }
  }

  // ---------------------------------------------------------------------------------------------------------------------------------
  // The rest of the surface
  // ---------------------------------------------------------------------------------------------------------------------------------

  function group(key) {
    if (!GROUP_KEYS.includes(key)) throw fail('group', 'key must be a group key');
    const g = groupInfo[key];
    return Object.freeze({ raw: g.raw, state: g.state });
  }

  function on(name, fn) {
    if (name !== 'change' && name !== 'state') throw fail('on', "name must be 'change' or 'state'");
    return bus.on(name, fn);
  }

  function rawExport({ now = Date.now() } = {}) {
    return rawExportOf((k) => local.get(k), now);
  }

  function dismissNotice(id) {
    if (typeof id !== 'string') throw fail('dismissNotice', 'id must be a string');
    removeNotice(id);
  }

  function reportInlineFailure(cause) {
    if (!INLINE_CAUSE_ORDER.includes(cause)) throw fail('reportInlineFailure', 'cause must be full, unavailable or unreadable');
    if (reportedCauses.has(cause)) return;
    reportedCauses.add(cause);
    refreshInline();
  }

  /** This tab knows that another build is deployed (v1.7.0). Set once and for good, in any phase but `closed`; nothing is written. */
  function markOutdated() {
    if (outdated || closed) return;
    outdated = true;
    mark();
  }

  function close() {
    if (closed) return closePromise;
    closed = true;
    for (const fn of onClose) fn();
    if (shadowTimer !== null) clearTimeout(shadowTimer);
    if (checkTimer !== null) clearTimeout(checkTimer);
    for (const w of [...waiters]) {
      w.ac.abort();
      endWaiter(w);
    }
    for (const ac of aborts) ac.abort();
    for (const entry of [...lockWaits]) {
      clearTimeout(entry.timer);
      lockWaits.delete(entry);
      entry.resolve(false);
    }
    batch(() => {
      phase = 'closed';
      mark();
    });
    closePromise = idle().then(() => {
      if (files !== null) files.close();
    });
    return closePromise;
  }
  let closePromise = null;

  return Object.freeze({
    load,
    state,
    tasks,
    itemJSON,
    group,
    fileStore: () => files,
    on,
    mutateTasks,
    addItem,
    duplicateItem,
    updateItem,
    rescheduleItem,
    deleteItems,
    reinsertItems,
    moveItem,
    swapItems,
    clearCompleted,
    clearPastEvents,
    updateItems,
    moveItems,
    removeItems,
    mutateKey,
    resetGroup,
    run,
    resolveForeign,
    rawExport,
    dismissNotice,
    resync,
    maintain,
    reportInlineFailure,
    moveInlineItem,
    trackInlineMove,
    listBackups: listBackupsOp,
    deleteBackup: deleteBackupOp,
    noteBackupFailure,
    findUnusedFiles,
    deleteUnusedFiles,
    cleanupInfo,
    markOutdated,
    track,
    pending: pendingCounts,
    idle,
    close,
  });
}
