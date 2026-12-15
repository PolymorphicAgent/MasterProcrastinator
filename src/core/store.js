// src/core/store.js (v1.2.3, part 3a; roadmap §3, §4.4, §4.9, §4.11, §4.12): v2's store, the one module through which the new app reads
// and writes `hw.tasks` (with its seal `hw.tasksSeal`), the marker `hw.tasksSealBroken` and `mp.sealBrokenHandled`, and, from part 3b,
// the three group keys, under the `mp.tasks` lock.
//
// What it holds (this part, items 4 to 11, 14, 17, 18, 19 and 20 of the brief):
//   - `createStore(options)` and the store it returns: `load`, `state`, `tasks`, `group`, `fileStore`, `on`, `mutateTasks`,
//     `resolveForeign`, `rawExport`, `dismissNotice`, `resync`, `maintain`, `reportInlineFailure`, `track`, `pending`, `idle`, `close`.
//   - The load (§4.4 "Nothing writes before the load has finished", §4.9 "Order on load", B23): `hw.tasks` is read before IndexedDB is
//     opened (5 s), then, in one `mp.tasks` hold, the v1.2.4 hooks, the marker turned into one `foreign` backup, the seal's checks, the
//     `shadow`, the migration hook. A failed or slow open never empties the shown list.
//   - The seal: written first, the old seal put back when the list write fails (classic's `restoreSeal`), checked on load, on every
//     `storage` event and inside every read-modify-write. v2 tells another 1.1+ tab's write from old code by the pair of events and by a
//     new marker (the brief's item 9), keeps a `foreign` backup of the previous state before adopting (item 10), and where no backup
//     can be written it doesn't adopt: `pendingForeign` and `resolveForeign` ("Put back" or "Keep", D30).
//   - The pipeline (item 11): the gate, the wait with `busy` after 1 s and the 20 s lock-wait failure, the fresh-read guard's
//     `StaleReadError` as a `stale` failure; `mutateTasks` (item 12's read loop, the freed files, writes only on change).
//   - "Export raw data" (`rawExportOf`), the debounced `shadow` and `maintain`, the pending counts and `idle()`.
//
// Every lock request passes `local: options.local` (the fresh-read guard of adapters.js). Inside the lock nothing is awaited but file-store
// calls and the functions of refs.js and backups.js (all with deadlines), the load's hooks and the 250 ms re-read; every read, patch and
// write of a key happens in one synchronous step after the last await before it, and `isHeld` is checked after every await.
//
// It must never: write a key outside the ones above or `mp.lockGen` (adapters.js does), touch `localStorage` or `indexedDB` itself (only
// through the adapters it is given), log, alert, confirm or prompt, touch the DOM, put a stored value into an error or a notice (notices
// hold ids, counts, causes and times only), write before the load has finished or over an unreadable list, adopt an old tab's list without
// a `foreign` backup or the pending state, or report a failed write as a success. The clock and the timers are the globals `Date.now()`,
// `setTimeout` and `clearTimeout`, looked up at call time.

import { OPEN_TIMEOUT_MS, ReadOnlyError, StaleReadError, isHeld, sealOf, withTasksLock } from './adapters.js';
import { copyBackup, createBackup, listBackups } from './backups.js';
import { createBus } from './bus.js';
import { openFileStore } from './db.js';
import { DELETE_DELAY_MS, freedFiles, queueFileDeletes, runFileMaintenance, taskFileIds } from './refs.js';
import { KEYS, holdsInlineData, isObj, listView, parseJSON, readVerdict } from './schema.js';
import { isVersion } from './semver.js';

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

  const groupInfo = Object.fromEntries(GROUP_KEYS.map((k) => [k, { raw: null, state: 'absent' }]));
  const reportedCauses = new Set();
  let inlineCount = 0;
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
        groups: Object.freeze(Object.fromEntries(GROUP_KEYS.map((k) => [k, groupInfo[k].state === 'unreadable' ? 'malformed' : 'ok']))),
        inline: Object.freeze({ count: inlineCount, causes: Object.freeze(inlineCauseList()) }),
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
    if (count > 0) setNotice('inline', 'inline', { count, causes: inlineCauseList() });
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

  const env = () => ({ local, files });
  const waiters = new Set();
  const aborts = new Set();
  const lockWaits = new Set();

  function lockOptions(lockLocal, signal) {
    const o = { mode, local: lockLocal };
    if (options.locks !== undefined) o.locks = options.locks;
    if (signal !== undefined) o.signal = signal;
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
   * lock is waiting too), and ends at the grant for the load.
   */
  function makeWaiter({ deadline }) {
    const w = { on: false, ac: new AbortController(), busyTimer: null, deadlineTimer: null, granted: false, timedOut: false, keepBusy: deadline };
    w.busyTimer = setTimeout(() => {
      w.on = true;
      refreshBusy();
    }, BUSY_AFTER_MS);
    w.deadlineTimer = setTimeout(() => {
      if (deadline) {
        w.timedOut = true;
        w.ac.abort();
      } else {
        setNotice('lock-wait', 'lock-wait', { since: Date.now() });
      }
    }, LOCK_WAIT_MS);
    waiters.add(w);
    return w;
  }

  function startWaiter(w) {
    w.granted = true;
    clearTimeout(w.deadlineTimer);
    w.deadlineTimer = null;
    removeNotice('lock-wait');
    if (!w.keepBusy) endWaiter(w);
  }

  function endWaiter(w) {
    clearTimeout(w.busyTimer);
    clearTimeout(w.deadlineTimer);
    w.busyTimer = null;
    w.deadlineTimer = null;
    waiters.delete(w);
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
      batch(() => {
        if (R.ss !== 'none' && R.ss !== 'ok') resealOf(R);
        adoptRead(R);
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

  /** What a fresh read calls for, with no lock: `nothing`, `look`, `adopt`, `resolve-pending`, `rest-of-load` or `decide`. */
  function classify(R) {
    if (pending !== null) {
      const resolves = R.raw !== pending.rawR && !R.unreadable && R.sealed
        && !isSuspect(R, memory === null ? null : memory.raw, pending.markerRef);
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
      if (attempt(() => local.remove(KEYS.sealBroken))) {
        cleared = true;
        attempt(() => local.remove(KEYS.sealBrokenHandled));
      }
    }
    if (cleared) ctx.baseline = null;
    return { ran: awaited, cleared };
  }

  /**
   * Steps 5.1 to 5.7 of item 6, in the load's lock; also run again when a store that loaded 'unreadable' gets a readable list. Every
   * condition is checked again, so a second run is safe. Resolves `'ready'`, `'read-only'` or `'closed'`.
   */
  async function runLoadSequence(held) {
    const ctx = { fromLoad: true, baseline: null, loadMarker: null, copyDone: null };
    const unreadableNow = () => {
      loadStepsPending = true;
      enterReadOnly('unreadable');
      return 'read-only';
    };
    // 5.1 the backups hook (v1.2.4's pre2, prerelease, daily)
    if (typeof hooks.backups === 'function') {
      let res;
      try {
        res = await hooks.backups(held, env());
      } catch (err) {
        if (err instanceof ReadOnlyError) throw err;
        res = { ok: false };
      }
      if (isDead(held)) return 'closed';
      if (res === null || typeof res !== 'object' || res.ok !== true) {
        loadStepsPending = false;
        enterReadOnly('first-load', res !== null && typeof res === 'object' ? res.notice : undefined);
        return 'read-only';
      }
      if (Array.isArray(res.failures)) {
        for (const f of res.failures) {
          if (isObj(f) && isNonEmpty(f.kind)) setNotice(`backup-failed:${f.kind}`, 'backup-failed', { kind: f.kind, cause: f.cause });
        }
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
    if (checked !== null && pending === null && !isNonEmpty(read.marker) && filesState === 'available') {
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
      .then(() => {
        restRunning = false;
        end();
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
  function gate({ tasksWrite = true, needsFiles = false, allowUnreadable = false, resetGroup = false, resolving = false } = {}) {
    if (closed) return { status: 'refused', reason: 'closed', ctx: {} };
    if (phase === 'new' || phase === 'loading') return { status: 'refused', reason: 'not-loaded', ctx: {} };
    if (phase === 'read-only') {
      const exempt = (readOnly === 'unreadable' && allowUnreadable) || (resetGroup && readOnly !== 'schema-newer' && readOnly !== 'first-load');
      if (!exempt) return { status: 'refused', reason: 'read-only', why: readOnly, ctx: {} };
    }
    if (tasksWrite && pending !== null && !resolving) return { status: 'refused', reason: 'foreign-pending', ctx: {} };
    if (needsFiles && filesState !== 'available') return { status: 'refused', reason: 'files', cause: filesCause, ctx: {} };
    return null;
  }

  /**
   * The lock, the busy state and the deadline around `work(held)` (item 11). `kind` is the counted kind. Resolves a refusal, `work`'s result,
   * or a `failed` result (`lock-wait`, `stale`, `closed`); an error `work` throws rejects with it.
   */
  async function pipeline(kind, gateOptions, work) {
    const end = begin(kind);
    try {
      const refusal = gate(gateOptions);
      if (refusal !== null) return refusal;
      const w = makeWaiter({ deadline: true });
      try {
        return await withTasksLock(async (held) => {
          startWaiter(w);
          if (closed) return { status: 'failed', cause: 'closed', ctx: {} };
          const again = gate({ ...gateOptions, resolving: gateOptions.resolving === true });
          if (again !== null) return again;
          return work(held);
        }, lockOptions(local, w.ac.signal));
      } catch (err) {
        if (!w.granted) {
          if (err instanceof StaleReadError) return { status: 'failed', cause: 'stale', ctx: {} };
          if (w.ac.signal.aborted) return { status: 'failed', cause: 'lock-wait', ctx: {} };
        }
        throw err;
      } finally {
        endWaiter(w);
      }
    } finally {
      end();
    }
  }

  const refusedFor = (reason, extra = {}) => ({ status: 'refused', reason, ...extra, ctx: {} });

  /**
   * Item 12 in the lock: the read loop, then `apply` on the fresh list, the string, the freed files and the write. (Part 3b adds the inline
   * guard between `apply` and the string.)
   */
  async function patchTasksInLock(held, apply) {
    const ctx = {};
    for (let rounds = 0; ; rounds++) {
      if (isDead(held)) return { status: 'failed', cause: 'closed', ctx };
      const R = readNow();
      if (R === null) return { status: 'failed', cause: 'unavailable', ctx };
      if (memory === null) return refusedFor('not-loaded');
      const consistent = !R.unreadable && (
        (R.ss === 'ok' && !isSuspect(R, memory.raw, lastMarker))
        || (R.ss === 'none' && !hasObjectItem(memory.list))
        || (R.ss === 'missing' && R.raw === memory.raw)
      );
      if (consistent) return applyAndWrite(held, R, apply, ctx);
      if (rounds >= 3) return { status: 'failed', cause: 'unstable', ctx };
      const out = await decisionRun(held, { fromLoad: false, wait: true });
      if (out.ended === 'closed') return { status: 'failed', cause: 'closed', ctx };
      if (out.ended === 'unstable') return { status: 'failed', cause: 'unstable', ctx };
      if (out.ended === 'failed') return { status: 'failed', cause: out.cause, ctx };
      if (out.ended === 'pending') return refusedFor('foreign-pending');
      if (out.ended === 'read-only' || phase === 'read-only') return refusedFor('read-only', { why: readOnly });
    }
  }

  /** The synchronous part of item 12: `apply`, the string, the freed files, the write, the memory. */
  function applyAndWrite(held, R, apply, ctx) {
    const list = R.list;
    const candidates = taskFileIds(list);
    const out = apply(list, ctx);
    if (out === null || out === undefined) return { status: 'noop', ctx };
    if (!Array.isArray(out)) throw fail('mutateTasks', 'apply must return an array or null');
    let raw;
    try {
      raw = JSON.stringify(out);
    } catch (error) {
      writeFailed('stringify', KEYS.tasks);
      return { status: 'failed', cause: 'stringify', error, ctx };
    }
    if (raw === R.raw || (out.length === 0 && R.ss === 'none')) return { status: 'noop', ctx };
    const freed = freedFiles(candidates, out);
    const written = writeTasks(raw);
    if (!written.ok) {
      writeFailed(written.cause, KEYS.tasks);
      return { status: 'failed', cause: written.cause, error: written.error, ctx };
    }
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
    const result = { status: 'written', ctx };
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
    return pipeline('save', { tasksWrite: true, needsFiles }, (held) => patchTasksInLock(held, apply));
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
    if (R.raw !== p.rawR && R.sealed && !isSuspect(R, memory === null ? null : memory.raw, p.markerRef)) {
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
    group,
    fileStore: () => files,
    on,
    mutateTasks,
    resolveForeign,
    rawExport,
    dismissNotice,
    resync,
    maintain,
    reportInlineFailure,
    track,
    pending: pendingCounts,
    idle,
    close,
  });
}
