// src/core/previewcopy.js (v1.3.8, roadmap §4.10 "After the switch-over"): the lifecycle of the preview's copy, `mpPreview`, seen from REAL
// mode: whether it exists (without ever creating it), the 30 days it is kept from the first real-mode load that finds it, its deletion,
// and its export. The one module that makes real mode touch `mpPreview`; it is active in real mode only (a preview-mode `adapters` is a
// TypeError), and the page builds it once, in main.js.
//
// What it holds:
//   - createPreviewCopy({ adapters, copyAdapter, files, io, now }): `adapters` the real-mode adapters (their `locks`), `copyAdapter` adapters.js'
//     `createPreviewCopyAdapter` result, `files()` the store's file store (or null), `io` a createIO result (`exportPreviewCopy`), `now` the
//     clock (default `Date.now`, looked up at each call). A frozen `{ status, refresh, remove, exportCopy }`:
//       status()     a memoised promise (one check per page until `refresh()`) of `{ state: 'none' }`, `{ state: 'present', deleteAfter }`
//                    (`deleteAfter` null when its write failed), `{ state: 'deleted' }` (deleted by this very check) or `{ state: 'unknown',
//                    cause }`. The check never creates the database. A copy with no date, an unreadable one, or one later than
//                    now + 30 days (a clock that was wrong, or another build) gets now + 30 days; one that is due is deleted, unless a
//                    preview tab holds `mp.preview` (then it stays, `present`). It never rejects, and closes every handle it opened.
//       refresh()    forgets the memo and checks again.
//       remove()     `{ status: 'deleted' }`, `{ status: 'refused', reason: 'held' }` (an open preview page holds `mp.preview`) or `{ status:
//                    'failed', cause: 'timeout' | 'unavailable' }`; the deletion runs inside `mp.preview`, taken with `ifAvailable`.
//       exportCopy() `io.exportPreviewCopy` over a fresh handle, closed in a `finally`; `{ status: 'refused', reason: 'gone' }` when the
//                    copy no longer exists, `{ status: 'failed', cause }` for any rejection. It never rejects and writes nothing.
//
// It writes one record (`preview.deleteAfter`, through db.js) and deletes one database (through the adapter, in the lock). It never
// logs, never puts a stored value or an id into a result, and touches no DOM and no browser storage API by name: the adapters do.

import { LOCK_PREVIEW } from './adapters.js';
import { openPreviewCopy } from './db.js';

export const PREVIEW_COPY_KEEP_MS = 30 * 86400000;

function fail(fnName, what) {
  return new TypeError(`${fnName}: ${what}`);
}

const isFn = (v) => typeof v === 'function';

function causeOf(err) {
  const name = err !== null && typeof err === 'object' ? err.name : undefined;
  if (name === 'QuotaExceededError') return 'full';
  if (name === 'TimeoutError') return 'timeout';
  return 'unavailable';
}

const NONE = Object.freeze({ state: 'none' });
const DELETED = Object.freeze({ state: 'deleted' });

export function createPreviewCopy(options) {
  if (options === null || typeof options !== 'object') throw fail('createPreviewCopy', 'options must be an object');
  const { adapters, copyAdapter, files, io, now } = options;
  if (adapters === null || typeof adapters !== 'object' || adapters.mode !== 'real') {
    throw fail('createPreviewCopy', "adapters.mode must be 'real': the copy's lifecycle never runs in preview mode");
  }
  if (adapters.locks === null || typeof adapters.locks !== 'object' || !isFn(adapters.locks.request)) throw fail('createPreviewCopy', 'adapters.locks must be a lock helper');
  if (copyAdapter === null || typeof copyAdapter !== 'object' || !['exists', 'open', 'remove'].every((n) => isFn(copyAdapter[n]))) {
    throw fail('createPreviewCopy', 'copyAdapter must be a preview copy adapter');
  }
  if (!isFn(files)) throw fail('createPreviewCopy', 'files must be a function');
  if (io === null || typeof io !== 'object' || !isFn(io.exportPreviewCopy)) throw fail('createPreviewCopy', 'io must be a createIO result');
  if (now !== undefined && !isFn(now)) throw fail('createPreviewCopy', 'now must be a function');
  const clock = () => (now === undefined ? Date.now() : now());

  let memo = null;

  // The deletion, inside `mp.preview` taken only if available (an open preview page holds it for its whole life).
  async function removeIn() {
    try {
      return await adapters.locks.request(LOCK_PREVIEW, { ifAvailable: true }, async (lock) => {
        if (lock === null) return { status: 'refused', reason: 'held' };
        await copyAdapter.remove();
        return { status: 'deleted' };
      });
    } catch (err) {
      return { status: 'failed', cause: err !== null && typeof err === 'object' && err.name === 'TimeoutError' ? 'timeout' : 'unavailable' };
    }
  }

  async function remove() {
    const result = await removeIn();
    if (result.status === 'deleted') memo = Promise.resolve(NONE);
    return result;
  }

  async function check() {
    try {
      if (!(await copyAdapter.exists())) return NONE;
      const copy = await openPreviewCopy(copyAdapter, { files: files() });
      if (copy === null) return NONE;
      let open = true;
      const close = () => {
        if (!open) return;
        open = false;
        copy.close();
      };
      let date;
      try {
        date = await copy.deleteAfter();
        const t = clock();
        if (date === null || date > t + PREVIEW_COPY_KEEP_MS) {
          // The 30 days start on the first real-mode load that finds the copy, and never grow.
          try {
            await copy.setDeleteAfter(t + PREVIEW_COPY_KEEP_MS);
            date = t + PREVIEW_COPY_KEEP_MS;
          } catch {
            date = null;
          }
          return { state: 'present', deleteAfter: date };
        }
        if (t < date) return { state: 'present', deleteAfter: date };
      } finally {
        close();
      }
      // Due: the handle is closed above, so the deletion is not blocked by this page's own connection.
      const result = await removeIn();
      if (result.status === 'deleted') return DELETED;
      if (result.status === 'refused') return { state: 'present', deleteAfter: date };
      return { state: 'unknown', cause: result.cause };
    } catch (err) {
      return { state: 'unknown', cause: causeOf(err) };
    }
  }

  function status() {
    if (memo === null) memo = check();
    return memo;
  }

  function refresh() {
    memo = null;
    return status();
  }

  async function exportCopy() {
    try {
      if (!(await copyAdapter.exists())) return { status: 'refused', reason: 'gone' };
      const copy = await openPreviewCopy(copyAdapter, { files: files() });
      if (copy === null) return { status: 'refused', reason: 'gone' };
      try {
        return await io.exportPreviewCopy(copy);
      } finally {
        copy.close();
      }
    } catch (err) {
      return { status: 'failed', cause: causeOf(err) };
    }
  }

  return Object.freeze({ status, refresh, remove, exportCopy });
}
