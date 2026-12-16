// src/core/storage.js (v1.2.5, roadmap §7 v1.2.5 and v1.3.8, owner decision S1): the storage readout of the Data tab, over
// `navigator.storage`: how much the origin uses (`estimate`), whether the browser has promised not to evict it (`persisted`)
// and a request for that promise (`persist`).
//
// What it is: `createStorageInfo({ storage })` gives a frozen `{ estimate, persisted, persist }`; each call is a promise of
// `{ status: 'ok', ... }` or `{ status: 'unavailable', cause }` with `cause` `'missing'` (no object, or no such function),
// `'timeout'` (no answer within `STORAGE_DEADLINE_MS`: some Safari storage calls never settle, as §4.4 says of IndexedDB's
// open, and a readout must not hang the Data tab) or `'error'` (it threw or rejected, or its answer is not the shape the
// spec gives). `storage` is the object to use: `undefined` means `globalThis.navigator?.storage`, looked up when
// `createStorageInfo` is called; `null` means none.
//
// What it must never do: be the only reach to `navigator.storage` of anything but this file (`core-greps.test.js`); throw or
// reject for a browser's failure (a result); call `persist()` by itself (only a user's request asks for it); keep a result
// (nothing is cached) or a timer beyond the call that started it (cleared when the call settles; a late answer is ignored);
// log, or touch the DOM, `localStorage` or IndexedDB. The timer is the global `setTimeout`, looked up at call time.

export const STORAGE_DEADLINE_MS = 5000;

const unavailable = (cause) => Object.freeze({ status: 'unavailable', cause });

const isNonNegativeNumber = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;

function readEstimate(answer) {
  if (answer === null || typeof answer !== 'object') return unavailable('error');
  const { usage, quota } = answer;
  if (!isNonNegativeNumber(usage) || !isNonNegativeNumber(quota)) return unavailable('error');
  return Object.freeze({ status: 'ok', usage, quota });
}

function readBoolean(answer) {
  if (typeof answer !== 'boolean') return unavailable('error');
  return Object.freeze({ status: 'ok', persisted: answer });
}

/** Call `storage[name]()` once under the deadline; `read` turns its answer into a result. Never rejects. */
function call(storage, name, read) {
  let fn;
  try {
    fn = storage === null ? undefined : storage[name];
  } catch {
    return Promise.resolve(unavailable('error'));
  }
  if (typeof fn !== 'function') return Promise.resolve(unavailable('missing'));
  return new Promise((resolve) => {
    let done = false;
    let timer = null;
    const finish = (compute) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      let result;
      try {
        result = compute();
      } catch {
        result = unavailable('error');
      }
      resolve(result);
    };
    timer = setTimeout(() => finish(() => unavailable('timeout')), STORAGE_DEADLINE_MS);
    try {
      Promise.resolve(fn.call(storage)).then(
        (answer) => finish(() => read(answer)),
        () => finish(() => unavailable('error')),
      );
    } catch {
      finish(() => unavailable('error'));
    }
  });
}

export function createStorageInfo(options = {}) {
  if (options === null || typeof options !== 'object') throw new TypeError('createStorageInfo: options must be an object');
  let { storage } = options;
  if (storage === undefined) storage = globalThis.navigator?.storage ?? null;
  if (storage !== null && typeof storage !== 'object') throw new TypeError('createStorageInfo: storage must be an object or null');
  return Object.freeze({
    estimate: () => call(storage, 'estimate', readEstimate),
    persisted: () => call(storage, 'persisted', readBoolean),
    persist: () => call(storage, 'persist', readBoolean),
  });
}
