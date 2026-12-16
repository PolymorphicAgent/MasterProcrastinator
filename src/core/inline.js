// src/core/inline.js (v1.2.4, roadmap §4.4 "Inline files are never lost", §4.12's inline-files and `attachments[]` rows, §7 v1.2.4):
// v2's move of inline data (an item's `iconDataURL` and the `dataURL` of an attachment entry with no `id`) into the file
// store, the way classic 1.1's `moveInlineFiles` (js/utils.js) does it.
//
// What it holds:
//   - The pure part (items 4 to 6 of the v1.2.4 brief): `dataURLToBlob` (classic's decoder of js/store.js, word for word),
//     `planItem` (the files of one inline item, decoded first, in classic's order), `casPatch` (classic's compare-and-swap
//     for one item, on the item as freshly read) and `jobFileIds`. All three are pure: no storage, no file store, no clock,
//     no randomness (a file id is chosen by the caller before any put, §4.4).
//   - The move itself (`moveInlineFiles`, `putPlan`, `cleanUp`) is added to this file after the pure part: puts outside the
//     lock, then one compare-and-swap patch per item inside it, through the store's `moveInlineItem`.
//
// It implements classic's own rules, so classic is the oracle: tests/unit/core-inline.test.js runs `dataURLToBlob` and the
// patch `casPatch` builds against classic's `dataURLToBlob` and `patchTaskItem` in a vm.
//
// It must never: write a storage key (every `hw.tasks` write is the store's), take the lock itself (only `moveInlineItem` of the
// store does), stamp an item (§4.3: the move is not a content change), log, call `alert`, `confirm` or `prompt`, touch `document`
// or `window`, or put a stored value in an error message. A caller's mistake is a TypeError that names the function and the
// argument; a stored value that can't be decoded is a result (`{ ok: false, cause: 'unreadable' }`), never a throw.

import { isFileId } from './ids.js';
import { LEGACY_INLINE, inlineIconOf, isInlineAttachment, isObj, patchItem } from './schema.js';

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
