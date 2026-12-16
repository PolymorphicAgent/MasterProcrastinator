// src/core/inline.js (v1.2.4, roadmap §4.4 "Inline files are never lost", §4.12's inline-files and `attachments[]` rows, §7 v1.2.4):
// v2's move of inline data (an item's `iconDataURL` and the `dataURL` of an attachment entry with no `id`) into the file
// store, the way classic 1.1's `moveInlineFiles` (js/utils.js) does it.
//
// What it holds:
//   - The pure part (items 4 to 6 of the v1.2.4 brief): `dataURLToBlob` (classic's decoder of js/store.js, word for word),
//     `planItem` (the files of one inline item, decoded first, in classic's order), `casPatch` (classic's compare-and-swap
//     for one item, on the item as freshly read) and `jobFileIds`. All three are pure: no storage, no file store, no clock,
//     no randomness (a file id is chosen by the caller before any put, §4.4).
//   - The move itself (`moveInlineFiles`, `putPlan`, `cleanUp`; item 18) comes after the pure part: the ids chosen, the puts outside
//     the lock, then one compare-and-swap patch per item inside it, through the store's `moveInlineItem`, and the clean-up of every
//     record that no stored list references.
//
// It implements classic's own rules, so classic is the oracle: tests/unit/core-inline.test.js runs `dataURLToBlob` and the
// patch `casPatch` builds against classic's `dataURLToBlob` and `patchTaskItem` in a vm.
//
// It must never: write a storage key (every `hw.tasks` write is the store's), take the lock itself (only `moveInlineItem` of the
// store does), stamp an item (§4.3: the move is not a content change), log, call `alert`, `confirm` or `prompt`, touch `document`
// or `window`, or put a stored value in an error message. A caller's mistake is a TypeError that names the function and the
// argument; a stored value that can't be decoded is a result (`{ ok: false, cause: 'unreadable' }`), never a throw.

import { ReadOnlyError } from './adapters.js';
import { isFileId, newFileId } from './ids.js';
import { LEGACY_INLINE, holdsInlineData, inlineIconOf, isInlineAttachment, isObj, parseJSON, patchItem } from './schema.js';

const isNonEmptyString = (v) => typeof v === 'string' && v !== '';

// ---------- The decoder (classic's dataURLToBlob, js/store.js, word for word) ----------

/**
 * Classic's `dataURLToBlob`: everything after the first comma is the data; base64 (the header contains `base64`) goes
 * through `atob`, else the data is percent-decoded byte by byte (`%XX` is that byte, any other character its UTF-8 bytes; a
 * bad escape throws); the type is the header's `:(.*?);` group, else `application/octet-stream`. A string with no comma, a
 * bad escape, bad base64 or a value that isn't a string (its `.indexOf` fails) throws: to the move that item is "unreadable".
 */
export function dataURLToBlob(dataURL) {
  const comma = dataURL.indexOf(',');
  if (comma < 0) throw new Error('Invalid data URL: no comma');
  const header = dataURL.slice(0, comma);
  const data = dataURL.slice(comma + 1);
  const isBase64 = header.indexOf('base64') !== -1;
  const mime = (header.match(/:(.*?);/) || [, 'application/octet-stream'])[1];
  let bytes;
  if (isBase64) {
    const byteString = atob(data);
    bytes = new Uint8Array(byteString.length);
    for (let i = 0; i < byteString.length; i++) bytes[i] = byteString.charCodeAt(i);
  } else {
    const out = [];
    const encoder = new TextEncoder();
    for (let i = 0; i < data.length;) {
      if (data[i] === '%') {
        const hex = data.slice(i + 1, i + 3);
        if (!/^[0-9a-fA-F]{2}$/.test(hex)) throw new Error('Invalid percent escape in a data URL');
        out.push(parseInt(hex, 16));
        i += 3;
      } else {
        const cp = data.codePointAt(i);
        for (const b of encoder.encode(String.fromCodePoint(cp))) out.push(b);
        i += cp > 0xffff ? 2 : 1;
      }
    }
    bytes = Uint8Array.from(out);
  }
  return new Blob([bytes], { type: mime });
}

// ---------- The plan of one item ----------

/**
 * The files of one inline item, decoded: `{ ok: true, plan }` with one entry `{ slot, dataURL, blob, name, type }` per inline
 * file, the icon first (when `inlineIconOf(item)`), then each inline attachment in its order; or `{ ok: false, cause:
 * 'unreadable' }` when a decode throws (nothing after it is decoded). Everything is decoded before anything is put, as
 * classic's move does, so an item that can't be read leaves nothing behind.
 *
 * Names and types: a name is the stored one when it is a non-empty string, else `'icon'` (the icon) or `'file'` (an
 * attachment); a type is the stored one when it is a non-empty string, else the decoded blob's. Classic writes
 * `task.iconName || 'icon'` and `a.name || 'file'`, which keeps a truthy non-string (a number): v2 takes only strings,
 * because `putFile` and `patchItem`'s new-reference rule require them (no classic version wrote a non-string name or type).
 */
export function planItem(item) {
  if (!isObj(item)) throw new TypeError('planItem: item must be an object');
  const plan = [];
  try {
    if (inlineIconOf(item)) {
      const blob = dataURLToBlob(item.iconDataURL);
      plan.push({
        slot: 'icon',
        dataURL: item.iconDataURL,
        blob,
        name: isNonEmptyString(item.iconName) ? item.iconName : 'icon',
        type: isNonEmptyString(item.iconType) ? item.iconType : blob.type,
      });
    }
    for (const a of (Array.isArray(item.attachments) ? item.attachments : [])) {
      if (!isInlineAttachment(a)) continue;
      const blob = dataURLToBlob(a.dataURL);
      plan.push({
        slot: 'attachment',
        dataURL: a.dataURL,
        blob,
        name: isNonEmptyString(a.name) ? a.name : 'file',
        type: isNonEmptyString(a.type) ? a.type : blob.type,
      });
    }
  } catch {
    return { ok: false, cause: 'unreadable' };
  }
  return { ok: true, plan };
}

// ---------- The compare-and-swap of one item ----------

/** Checks a job (`{ icon, attachments }`, extra members such as the store's `item` are ignored) and returns its file ids, icon first. */
function checkedJobIds(fn, job) {
  if (!isObj(job)) throw new TypeError(`${fn}: job must be an object`);
  const { icon, attachments } = job;
  const ids = [];
  if (icon !== null) {
    if (!isObj(icon) || typeof icon.dataURL !== 'string' || !isFileId(icon.id)) {
      throw new TypeError(`${fn}: job.icon must be null or { dataURL: string, id: a file id }`);
    }
    ids.push(icon.id);
  }
  if (!Array.isArray(attachments)) throw new TypeError(`${fn}: job.attachments must be an array`);
  for (const entry of attachments) {
    const ref = isObj(entry) ? entry.ref : null;
    if (!isObj(entry) || typeof entry.dataURL !== 'string' || !isObj(ref) || !isFileId(ref.id) || typeof ref.name !== 'string' || typeof ref.type !== 'string') {
      throw new TypeError(`${fn}: job.attachments entries must be { dataURL: string, ref: { id: a file id, name: string, type: string } }`);
    }
    ids.push(ref.id);
  }
  if (ids.length === 0) throw new TypeError(`${fn}: job names no file`);
  if (new Set(ids).size !== ids.length) throw new TypeError(`${fn}: job file ids must be unique`);
  return ids;
}

/** The file ids a job names: the icon's, then each attachment's, in order. A TypeError for a job `casPatch` would refuse. */
export function jobFileIds(job) {
  return checkedJobIds('jobFileIds', job);
}

/**
 * Classic's compare-and-swap for one job (`moveInlineFiles`' `apply` in js/utils.js), on the freshly read item `cur`: a new raw
 * item, or `null` when nothing matched (another tab moved the item first, or changed what the move read).
 *
 *   - The icon is patched (`iconId` set, the three legacy keys removed) only while `inlineIconOf(cur)` is truthy and
 *     `cur.iconDataURL` is still the string the move read ("an iconId set meanwhile wins", R8).
 *   - The attachments: a queue holds the job's entries in order; each entry of `cur.attachments` that is inline and whose
 *     `dataURL` equals (`===`) that of an entry in the queue takes the first such queue entry and is replaced by its `ref`;
 *     every other entry stays as the same object. `attachments` is set only when at least one entry matched, so two entries
 *     with the same bytes both match in order, and an entry another tab added or changed stays inline and untouched.
 *
 * It stamps nothing (§4.3), and gives an item with no string `id` none (the store's `moveInlineItem` does, as classic's
 * `patchTaskItem` does on every patch). The other reference entries come out normalized, as `patchItem` writes them.
 */
export function casPatch(cur, job) {
  checkedJobIds('casPatch', job);
  if (!isObj(cur)) throw new TypeError('casPatch: cur must be an object');
  const patch = {};
  let remove = [];
  if (job.icon !== null && inlineIconOf(cur) && cur.iconDataURL === job.icon.dataURL) {
    patch.iconId = job.icon.id;
    remove = [...LEGACY_INLINE];
  }
  let dropInline = false;
  if (job.attachments.length > 0 && Array.isArray(cur.attachments)) {
    const queue = job.attachments.slice();
    let matched = 0;
    const next = [];
    for (const a of cur.attachments) {
      if (!isInlineAttachment(a)) { next.push(a); continue; }
      const k = queue.findIndex((x) => x.dataURL === a.dataURL);
      if (k < 0) { next.push(a); continue; }
      const [m] = queue.splice(k, 1);
      matched++;
      next.push(m.ref);
    }
    if (matched > 0) {
      patch.attachments = next;
      dropInline = true;
    }
  }
  if (Object.keys(patch).length === 0) return null;
  return patchItem(cur, patch, { remove, dropInline });
}

// ---------- The move (item 18) ----------

const nameOf = (err) => (err !== null && typeof err === 'object' ? err.name : undefined);

/** Classic's `fileCauseOf`: `'full'` for a quota error, else `'unavailable'` (a `TimeoutError` too). */
const putCauseOf = (err) => (nameOf(err) === 'QuotaExceededError' ? 'full' : 'unavailable');

function checkFiles(fn, files) {
  if (!isObj(files) || typeof files.putFile !== 'function' || typeof files.delete !== 'function') {
    throw new TypeError(`${fn}: files must be a file store`);
  }
}

/**
 * Starts the clean-up delete of each id (`files.delete(id, { cleanup: true })`: no deadline, never aborted) and returns their promises,
 * which never reject: each resolves `true` when the delete ended well and `false` when it failed (counted, never logged). Nothing here
 * waits; the caller awaits them outside the lock, if at all.
 */
export function cleanUp(files, ids) {
  checkFiles('cleanUp', files);
  if (!Array.isArray(ids)) throw new TypeError('cleanUp: ids must be an array');
  return ids.map((id) => {
    let started;
    try {
      started = Promise.resolve(files.delete(id, { cleanup: true }));
    } catch {
      return Promise.resolve(false);
    }
    return started.then(() => true, () => false);
  });
}

/**
 * Steps 5 and 6 of the move for one item: the puts of `plan`'s files under `ids` (chosen by the caller before any put), one after another,
 * icon first, each with `db.js`'s own deadline, outside the lock. `{ ok: true }` when every put succeeded; `{ ok: false, cause, error,
 * cleanups }` when one rejected (`cause` `'full'` or `'unavailable'`; the clean-ups of the ids already put and of the failed id are started,
 * unless the error carries a `cleanup` of its own, which joins them); `{ ok: false, cause: null, ended: true, cleanups }` when `mayContinue()`
 * (optional, called before each put) returned false, the ids already put cleaned up. A `TypeError` or `ReadOnlyError` from a put (a wiring
 * bug) is thrown after its clean-ups have started. `cleanups` is the array of clean-up promises (see `cleanUp`); `options.collect`, an
 * array, also receives each one as it starts, for a caller that must wait for them when this function throws.
 */
export async function putPlan(files, plan, ids, options = {}) {
  checkFiles('putPlan', files);
  if (!Array.isArray(plan)) throw new TypeError('putPlan: plan must be an array');
  if (!Array.isArray(ids) || ids.length !== plan.length || !ids.every(isFileId) || new Set(ids).size !== ids.length) {
    throw new TypeError('putPlan: ids must be unique file ids, one per plan entry');
  }
  if (!isObj(options)) throw new TypeError('putPlan: options must be an object');
  const { mayContinue, collect } = options;
  if (mayContinue !== undefined && typeof mayContinue !== 'function') throw new TypeError('putPlan: options.mayContinue must be a function');
  if (collect !== undefined && !Array.isArray(collect)) throw new TypeError('putPlan: options.collect must be an array');
  const started = [];
  const startCleanups = (list) => {
    const ps = cleanUp(files, list);
    started.push(...ps);
    if (collect !== undefined) collect.push(...ps);
    return ps;
  };
  const put = [];
  for (let i = 0; i < plan.length; i++) {
    if (mayContinue !== undefined && !mayContinue()) {
      startCleanups(put);
      return { ok: false, cause: null, ended: true, cleanups: started };
    }
    const entry = plan[i];
    try {
      await files.putFile({ id: ids[i], blob: entry.blob, name: entry.name, type: entry.type });
    } catch (error) {
      const own = isObj(error) && error.cleanup !== undefined ? error.cleanup : undefined;
      startCleanups(own === undefined ? [...put, ids[i]] : put);
      if (own !== undefined) {
        const joined = Promise.resolve(own).then((v) => v === true, () => false);
        started.push(joined);
        if (collect !== undefined) collect.push(joined);
      }
      if (error instanceof TypeError || error instanceof ReadOnlyError) throw error;
      return { ok: false, cause: putCauseOf(error), error, cleanups: started };
    }
    put.push(ids[i]);
  }
  return { ok: true };
}

const runs = new WeakMap();

/** The items of a store's shown list that hold inline data, as fresh parses, in list order. */
function inlineItemsOf(store) {
  let list;
  try {
    const raw = store.tasks().raw;
    list = raw === null || raw === '' ? [] : parseJSON(raw);
  } catch {
    return [];
  }
  return Array.isArray(list) ? list.filter((it) => isObj(it) && holdsInlineData(it)) : [];
}

const printable = (value) => {
  try {
    return JSON.stringify(value);
  } catch {
    return null;
  }
};

/** The job `moveInlineItem` takes, from an item and its plan with the ids chosen for it. */
function jobOfPlan(item, plan, ids) {
  let icon = null;
  const attachments = [];
  plan.forEach((entry, i) => {
    if (entry.slot === 'icon') icon = { dataURL: entry.dataURL, id: ids[i] };
    else attachments.push({ dataURL: entry.dataURL, ref: { id: ids[i], name: entry.name, type: entry.type } });
  });
  return { item, icon, attachments };
}

/**
 * Moves the inline data of every loaded item that holds some into the file store (§4.4 "Inline files are never lost"), the way classic's
 * `moveInlineFiles` does, but per item: each item's files are decoded first, their ids chosen, then put one after another outside the
 * lock (each with its own deadline), and only then does the store's `moveInlineItem` patch the item in the lock (a compare-and-swap on
 * the freshly read item; the one lock hold and write of that item). A put that fails leaves the item byte for byte as it was and leaves no
 * record of it behind; the first put that passes its deadline ends the move, and every item not yet tried counts as failed (so a dead disk
 * costs one deadline, not one per item). The records a patch did not use, a lost compare-and-swap's included, are deleted at once;
 * nothing is deleted for an item whose `moveInlineItem` rejected (whether its write landed is unknown). Only a store that is `'ready'`
 * with its file store available runs; a call that is skipped or finds nothing is not a run, so the boot may call again. One run per
 * store: a call while one is going returns its promise, and a call after it returns its summary.
 *
 * Resolves a frozen `{ status: 'done' | 'ended', moved, failed, lost, cleanups }` (item ids, `{ id, cause }` for the failed, counts for the
 * clean-ups), `{ status: 'skipped', reason: 'not-ready' | 'files' }` or `{ status: 'none' }`; rejects with a caller's mistake or with
 * the error `moveInlineItem` rejected with, once the clean-ups already started have settled. `options.newId` chooses a file id (a test's).
 */
export function moveInlineFiles(store, options = {}) {
  if (!isObj(store) || ['state', 'tasks', 'fileStore', 'moveInlineItem', 'trackInlineMove', 'reportInlineFailure'].some((n) => typeof store[n] !== 'function')) {
    return Promise.reject(new TypeError('moveInlineFiles: store must be a store'));
  }
  if (!isObj(options)) return Promise.reject(new TypeError('moveInlineFiles: options must be an object'));
  const { newId = newFileId } = options;
  if (typeof newId !== 'function') return Promise.reject(new TypeError('moveInlineFiles: options.newId must be a function'));
  if (runs.has(store)) return runs.get(store);
  const st = store.state();
  if (st.phase !== 'ready') return Promise.resolve(Object.freeze({ status: 'skipped', reason: 'not-ready' }));
  const files = store.fileStore();
  if (st.files !== 'available' || files === null) return Promise.resolve(Object.freeze({ status: 'skipped', reason: 'files' }));
  const items = inlineItemsOf(store);
  if (items.length === 0) return Promise.resolve(Object.freeze({ status: 'none' }));
  // the run starts a microtask later, so the store counts it before it does any work (a `close()` can never overtake its registration)
  const promise = store.trackInlineMove(Promise.resolve().then(() => runMove(store, files, items, newId)));
  runs.set(store, promise);
  return promise;
}

async function runMove(store, files, items, newId) {
  const moved = [];
  const failed = [];
  const lost = [];
  const cleanups = [];
  let end = null; // null while the move goes on; `{ cause }` once it has ended (cause null: no cause to report)
  let rejection = null;
  const cleanUpIds = (ids) => {
    cleanups.push(...cleanUp(files, ids));
  };
  for (const item of items) {
    const id = typeof item.id === 'string' ? item.id : null;
    if (end !== null) {
      if (end.cause !== null) store.reportInlineFailure(end.cause);
      failed.push({ id, cause: end.cause });
      continue;
    }
    if (id === null && printable(item) === null) {
      store.reportInlineFailure('unreadable');
      failed.push({ id, cause: 'unreadable' });
      continue;
    }
    const planned = planItem(item);
    if (!planned.ok) {
      store.reportInlineFailure('unreadable');
      failed.push({ id, cause: 'unreadable' });
      continue;
    }
    const { plan } = planned;
    if (plan.length === 0) {
      lost.push(id);
      continue;
    }
    const ids = plan.map(() => newId());
    let put;
    try {
      put = await putPlan(files, plan, ids, { mayContinue: () => store.state().phase !== 'closed', collect: cleanups });
    } catch (error) {
      rejection = { error };
      end = { cause: null };
      break;
    }
    if (!put.ok) {
      if (put.ended === true) {
        end = { cause: null };
        failed.push({ id, cause: null });
      } else {
        store.reportInlineFailure(put.cause);
        failed.push({ id, cause: put.cause });
        if (nameOf(put.error) === 'TimeoutError') end = { cause: 'unavailable' };
      }
      continue;
    }
    let res;
    try {
      res = await store.moveInlineItem(jobOfPlan(item, plan, ids));
    } catch (error) {
      rejection = { error };
      end = { cause: null };
      break;
    }
    cleanUpIds(res.unused);
    if (res.status === 'written') {
      if (res.used.length > 0) moved.push(res.id);
      else lost.push(res.id ?? id);
    } else if (res.status === 'noop' || res.status === 'missing') {
      lost.push(id);
    } else if (res.status === 'failed' && (res.cause === 'full' || res.cause === 'unavailable')) {
      store.reportInlineFailure(res.cause);
      failed.push({ id, cause: res.cause });
      end = { cause: res.cause };
    } else {
      failed.push({ id, cause: null });
      end = { cause: null };
    }
  }
  const settled = await Promise.all(cleanups);
  if (rejection !== null) throw rejection.error;
  return Object.freeze({
    status: end === null ? 'done' : 'ended',
    moved,
    failed,
    lost,
    cleanups: Object.freeze({ started: settled.length, failed: settled.filter((ok) => !ok).length }),
  });
}
