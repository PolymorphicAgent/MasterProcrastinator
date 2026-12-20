// src/core/preview.js (v1.3.1, roadmap §4.10): the pure pieces of the preview mode, the copy of the real profile that a preview page
// works on instead of the real storage.
//
// What it holds:
//   - modeOf(content): the page's mode from the `mp-mode` meta element's content. `'real'` only for that exact string; anything else is
//     `'preview'`, the mode that can't touch real data (the safety default, as a function Node can test: main.js runs on import).
//   - isCopiedKey and copyEntriesOf: which keys of the page's local key-value storage the copy takes (`hw.*`, `noFirstVisit`, `lastLoadedVersion`) and the
//     copy itself, read through a (read-only) local adapter, byte for byte.
//   - copyFromKv: the copy read back from the preview database's `kv` records (`files.kv.entries()`), with its date.
//   - createMemoryStorage: a Storage-like object over a Map, seeded from the copy, that the preview's store uses as its local storage
//     (through createLocalAdapter), with the quota rule of the real one and a hook for every write.
//   - createCopyWriter: the write-back, the memory storage's changes written to `kv` in one transaction per flush.
//
// It is pure: no DOM, no clock of its own (the caller passes any date), and storage only through what it is given, so a unit test drives
// it in Node. Timers are the globals setTimeout and clearTimeout, looked up at call time (`mock.timers` drives them). It never logs, and
// it puts no key's value into an error.

export const PREVIEW_META_PREFIX = 'preview.';
export const COPIED_AT_KEY = 'preview.copiedAt';
/** v1.3.8 (§4.10): the kv meta key of the day real mode deletes the preview copy (ms since the epoch, a decimal string). `copyFromKv` skips it. */
export const DELETE_AFTER_KEY = 'preview.deleteAfter';
export const COPY_QUOTA = 5242880;
export const WRITE_DELAY_MS = 500;
export const WRITE_MAX_DELAY_MS = 2000;
export const WRITE_RETRY_MS = 5000;

function fail(fnName, what) {
  return new TypeError(`${fnName}: ${what}`);
}

// An error thrown by a callback is reported from a timer, so it is still a page error and the caller's own step goes on.
function throwLater(err) {
  setTimeout(() => {
    throw err;
  }, 0);
}

/** `'real'` only for the exact string `'real'` (no trim, no case folding); everything else, of any type, is `'preview'`. */
export function modeOf(content) {
  return content === 'real' ? 'real' : 'preview';
}

/** A key the copy takes (§4.10): `hw.` followed by anything, `noFirstVisit` and `lastLoadedVersion`. */
export function isCopiedKey(key) {
  return typeof key === 'string' && (key.startsWith('hw.') || key === 'noFirstVisit' || key === 'lastLoadedVersion');
}

const isMetaKey = (key) => key.startsWith(PREVIEW_META_PREFIX);

/**
 * The copy of the real profile: every copied key of `local` (a local adapter, the read-only real one in practice) with its string
 * value, byte for byte, as a frozen array of frozen `[key, value]` pairs sorted by key. Every value is read in one synchronous step.
 * A key whose value is `null` (removed meanwhile) is left out. An error of the adapter propagates.
 */
export function copyEntriesOf(local) {
  if (local === null || typeof local !== 'object' || typeof local.keys !== 'function' || typeof local.get !== 'function') {
    throw fail('copyEntriesOf', 'local must be a local adapter');
  }
  const out = [];
  for (const key of local.keys()) {
    if (!isCopiedKey(key)) continue;
    const value = local.get(key);
    if (value === null || value === undefined) continue;
    out.push(Object.freeze([key, value]));
  }
  out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return Object.freeze(out);
}

const COPIED_AT_RE = /^(0|[1-9][0-9]{0,15})$/;

/** The date of `preview.deleteAfter` as a safe non-negative integer, or `null` for anything that is not such a decimal string. */
export function deleteAfterOf(value) {
  return typeof value === 'string' && COPIED_AT_RE.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
}

/**
 * The copy as the preview database holds it. `entries` is what `files.kv.entries()` returns (`{ key, value }` records). Gives a frozen
 * `{ copiedAt, entries }`: `copiedAt` the number of the `preview.copiedAt` record when it is a decimal safe integer, else `null` (no
 * copy exists); `entries` the other records, meta keys left out, as `[key, value]` pairs sorted by key. A key that is not a copied key
 * (one the preview's store wrote, `mp.settings`) is kept: the copy is whatever the preview wrote.
 */
export function copyFromKv(entries) {
  if (!Array.isArray(entries)) throw fail('copyFromKv', 'entries must be an array');
  let copiedAt = null;
  const out = [];
  for (const record of entries) {
    if (record === null || typeof record !== 'object' || typeof record.key !== 'string' || typeof record.value !== 'string') {
      throw fail('copyFromKv', 'every entry must be a { key, value } record of strings');
    }
    if (record.key === COPIED_AT_KEY) {
      if (COPIED_AT_RE.test(record.value) && Number.isSafeInteger(Number(record.value))) copiedAt = Number(record.value);
      continue;
    }
    if (isMetaKey(record.key)) continue;
    out.push(Object.freeze([record.key, record.value]));
  }
  out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return Object.freeze({ copiedAt, entries: Object.freeze(out) });
}

function quotaError() {
  return new DOMException('The quota has been exceeded.', 'QuotaExceededError');
}

/**
 * A Storage-like object over a Map, seeded from `entries` (`[key, value]` pairs): getItem, setItem, removeItem, key and length, the
 * members createLocalAdapter uses. Keys and values are coerced with String() as a browser's storage does. A key that starts with
 * PREVIEW_META_PREFIX is refused by setItem and removeItem (and in the seed) with a TypeError: the copy never holds or removes a meta key.
 *
 * Quota (the real one's rule, so the preview never builds a value the real app could not store): setItem throws a QuotaExceededError
 * DOMException, changing nothing, when the new total of key and value lengths (UTF-16 code units) would be above `quota` AND above
 * the current total. So the seed is always accepted and a write that shrinks the total always lands.
 *
 * `onWrite(key)` runs after every setItem or removeItem that didn't throw, even when the value is unchanged; an error it throws is
 * thrown again from a timer, never out of the write. `key(i)` follows insertion order.
 */
export function createMemoryStorage(entries, { quota = COPY_QUOTA, onWrite } = {}) {
  if (!Array.isArray(entries)) throw fail('createMemoryStorage', 'entries must be an array');
  if (typeof quota !== 'number' || !(quota >= 0)) throw fail('createMemoryStorage', 'quota must be a non-negative number');
  if (onWrite !== undefined && typeof onWrite !== 'function') throw fail('createMemoryStorage', 'onWrite must be a function');
  const map = new Map();
  let total = 0;
  let keyList = null; // the keys in insertion order, rebuilt after a change
  for (const pair of entries) {
    if (!Array.isArray(pair) || typeof pair[0] !== 'string' || typeof pair[1] !== 'string') {
      throw fail('createMemoryStorage', 'every entry must be a [key, value] pair of strings');
    }
    if (isMetaKey(pair[0])) throw fail('createMemoryStorage', 'the copy never holds a meta key');
    if (map.has(pair[0])) total -= pair[0].length + map.get(pair[0]).length;
    map.set(pair[0], pair[1]);
    total += pair[0].length + pair[1].length;
  }

  const wrote = (key) => {
    if (onWrite === undefined) return;
    try {
      onWrite(key);
    } catch (err) {
      throwLater(err);
    }
  };

  return Object.freeze({
    getItem(key) {
      const k = String(key);
      return map.has(k) ? map.get(k) : null;
    },
    setItem(key, value) {
      const k = String(key);
      const v = String(value);
      if (isMetaKey(k)) throw fail('memoryStorage.setItem', 'a meta key is never stored in the copy');
      const old = map.has(k) ? k.length + map.get(k).length : 0;
      const next = total - old + k.length + v.length;
      if (next > quota && next > total) throw quotaError();
      if (!map.has(k)) keyList = null;
      map.set(k, v);
      total = next;
      wrote(k);
    },
    removeItem(key) {
      const k = String(key);
      if (isMetaKey(k)) throw fail('memoryStorage.removeItem', 'a meta key is never removed from the copy');
      if (map.has(k)) {
        total -= k.length + map.get(k).length;
        map.delete(k);
        keyList = null;
      }
      wrote(k);
    },
    key(index) {
      if (keyList === null) keyList = [...map.keys()];
      const i = Number(index);
      return Number.isInteger(i) && i >= 0 && i < keyList.length ? keyList[i] : null;
    },
    get length() {
      return map.size;
    },
  });
}

function causeOf(err) {
  const name = err !== null && typeof err === 'object' ? err.name : undefined;
  if (name === 'QuotaExceededError') return 'full';
  if (name === 'TimeoutError') return 'timeout';
  return 'unavailable';
}

/**
 * The write-back of the copy. `read(key)` gives a key's current value or `null` (the memory storage's getItem); `write({ puts, deletes })`
 * returns a promise (`files.kv.write`); `onState(state)` (optional) runs on every change of `state()`.
 *
 * `note(key)` marks the key dirty and arms the timer: `delayMs` after the latest note, but never later than `maxDelayMs` after the first
 * note of a batch. A flush takes the dirty set, and in ONE synchronous step reads each key's current value (a string is a put, `null` a
 * delete) and calls `write`, when no write is in flight: so a `flush()` from a `pagehide` handler has created its transaction when the
 * handler returns. Only one write is in flight; a flush that starts meanwhile waits for it, then checks `stopped`, then writes what is
 * dirty by then. A failed write puts its keys back in the dirty set, records `cause` ('full', 'timeout', else 'unavailable') and arms a
 * retry `retryMs` later; a write that lands clears the cause. `flush()` resolves `{ status: 'written' | 'idle' | 'failed' | 'stopped',
 * cause? }` and never rejects. `stop()` cancels every timer and makes later notes and flushes do nothing (a flush already waiting for
 * the write in flight resolves 'stopped' too); the write in flight finishes, and `stop()`'s promise settles, never rejecting, when it has.
 */
export function createCopyWriter({
  read, write, delayMs = WRITE_DELAY_MS, maxDelayMs = WRITE_MAX_DELAY_MS, retryMs = WRITE_RETRY_MS, onState,
} = {}) {
  if (typeof read !== 'function') throw fail('createCopyWriter', 'read must be a function');
  if (typeof write !== 'function') throw fail('createCopyWriter', 'write must be a function');
  if (onState !== undefined && typeof onState !== 'function') throw fail('createCopyWriter', 'onState must be a function');
  for (const [name, ms] of [['delayMs', delayMs], ['maxDelayMs', maxDelayMs], ['retryMs', retryMs]]) {
    if (typeof ms !== 'number' || !(ms >= 0)) throw fail('createCopyWriter', `${name} must be a non-negative number`);
  }

  const dirty = new Set();
  let delayTimer = null;
  let maxTimer = null;
  let retryTimer = null;
  let inflight = null; // a promise that never rejects: the settled write
  let failed = null;
  let stopped = false;
  let lastState = '';

  const state = () => Object.freeze({ dirty: dirty.size, writing: inflight !== null, failed });

  function emit() {
    const s = state();
    const sig = `${s.dirty}|${s.writing}|${s.failed}`;
    if (sig === lastState) return;
    lastState = sig;
    if (onState === undefined) return;
    try {
      onState(s);
    } catch (err) {
      throwLater(err);
    }
  }

  function clearTimers() {
    if (delayTimer !== null) clearTimeout(delayTimer);
    if (maxTimer !== null) clearTimeout(maxTimer);
    if (retryTimer !== null) clearTimeout(retryTimer);
    delayTimer = null;
    maxTimer = null;
    retryTimer = null;
  }

  function onTimer() {
    clearTimers();
    flush(); // never rejects
  }

  function note(key) {
    if (stopped) return;
    dirty.add(key);
    if (delayTimer !== null) clearTimeout(delayTimer);
    delayTimer = setTimeout(onTimer, delayMs);
    if (maxTimer === null) maxTimer = setTimeout(onTimer, maxDelayMs);
    emit();
  }

  async function flush() {
    if (stopped) return { status: 'stopped' };
    while (inflight !== null) await inflight; // the write settles inside `inflight`, which never rejects
    if (stopped) return { status: 'stopped' }; // a stop() while this flush waited
    clearTimers();
    if (dirty.size === 0) return { status: 'idle' };
    // One synchronous step from here to the call of `write`.
    const keys = [...dirty];
    dirty.clear();
    const puts = [];
    const deletes = [];
    let pending;
    try {
      for (const key of keys) {
        const value = read(key);
        if (typeof value === 'string') puts.push([key, value]);
        else deletes.push(key);
      }
      pending = Promise.resolve(write({ puts, deletes }));
    } catch (err) {
      pending = Promise.reject(err);
    }
    const settled = pending.then(
      () => {
        inflight = null;
        failed = null;
        emit();
        return { status: 'written' };
      },
      (err) => {
        inflight = null;
        for (const key of keys) dirty.add(key);
        failed = causeOf(err);
        if (!stopped) retryTimer = setTimeout(onTimer, retryMs);
        emit();
        return { status: 'failed', cause: failed };
      },
    );
    inflight = settled;
    emit();
    return settled;
  }

  function stop() {
    stopped = true;
    clearTimers();
    const last = inflight;
    return last === null ? Promise.resolve() : last.then(() => undefined);
  }

  return Object.freeze({ note, flush, state, stop });
}
