// src/core/io.js (v1.2.5, roadmap §4.13, §4.9 "Restore", §4.4, §4.8, §4.11, §4.12, §5, §7 v1.2.5): the new app's export, import,
// restore and the Undo of each, built on v1.2.3's store (`run`, `tx`), v1.2.2's backups and file store and v1.2.4's `putPlan` and
// `cleanUp`. No UI: the words, the preview's layout, the Undo toast and Ctrl+S are v1.3.8's.
//
// What the whole module will hold, in the order of the file:
//   1. The pure part (items 7 to 13 of the v1.2.5 brief; this section): constants and helpers (`exportFileName`, `canonicalJSON`,
//      `storedTypeOf`, `digestOf`, `headOf`, `blobToDataURL`, `readBlobText`, `exportHold`), `recognizeFile` (the accepted shapes of
//      an export file), `prepareImport` (classic's import rules, with v2's differences), the descriptors and `sameContent` (identical
//      content, §4.13), `mergeList` and `replaceList` (the tasks outcome of a Merge and of a Replace), the group outcomes
//      (`importThemes`, `importTiles`, `importDefaults`, `importSettings`, `userParticleMax`, and the restore's four), and
//      `exportItems` (what an export writes for an item, the rules of classic's `buildExportTasks`). These are functions of their
//      arguments: they reach no storage and no store, only the blobs they are given (digests and blob reads are async).
//   2. The actions (items 14 to 21, appended by the later parts): `createIO({ store, local, app, build, ... })` with `exportData`,
//      `exportBackup`, `backupSummary`, `previewImport`, `applyImport`, `previewRestore`, `applyRestore` and `undo`. Every write
//      there runs inside `store.run` (never the lock itself), through `tx`, `createBackup`, `protectFiles` and `putPlan`/`cleanUp`.
//
// What it must never do: log, call `alert`, `confirm` or `prompt`, touch `document` or `window`, reach `localStorage` or
// `indexedDB` (the adapters do) or the browser's storage estimate (`storage.js` does), write a storage key itself (it writes
// only through `tx`, `createBackup`, `protectFiles` and the file store through `putPlan` and `cleanUp`), take the lock itself, read a backup's blob
// outside `exportBackup`, `backupSummary` and `previewRestore`, put a stored value or a file's content into an error, a result's
// `reason` or a count (results carry statuses, reasons, causes, counts, ids and field names), recurse over data (canonical forms
// and walks use an explicit stack: a stored value may be nested deep), spread a stored array into a call's arguments, copy a
// field with `Object.assign` (a key named `__proto__` stays data: `Object.defineProperty`), or write an item through
// `patchItem` where the copy rule is what is needed (an import's file items, conflict copies and theme copies are built key by
// key: `patchItem` can't drop an export marker or an invalid `iconId`). A caller's mistake is a `TypeError` that names the
// function and the argument; a file that can't be read, a stored value that makes the code throw and a storage failure are
// results. The clock and `crypto` are the globals, looked up at call time.
//
// The seam to the later parts: a *prepared item* (`prepareImport`'s `items`) is a frozen record `{ id, updatedAt, entries, icon,
// attachments, files, hasMarker, plain }` (see `prepareImport`); `ids = { fileId(file), taskId() }` gives the record id of one file
// of the import (the same id for the same file object) and a new task id; `known = { items, records }` holds the descriptors the
// preview computed (`items`: a `Map` from a local item object to `{ icon, attachments }`; `records`: a `Map` from a file id to its
// record descriptor, or `null` for a missing record).

import { fileKind, isSafeImageKind } from './blobs.js';
import { putDeadlineMs } from './db.js';
import { isFileId, newTaskId as defaultNewTaskId, randomBase36 } from './ids.js';
import { dataURLToBlob } from './inline.js';
import {
  ITEM_FIELDS, SETTINGS_FIELDS, clampSetting, holdsInlineData, isInlineAttachment, isObj, parseJSON, patchSettings, patchTiles, seedSettings,
  settingsView, tilesView,
} from './schema.js';
import { PRESET_THEME_IDS, cleanImportedTheme } from './themeschema.js';
import { localDate } from './time.js';

// ---------- Constants and small helpers (item 7) ----------

export const EXPORT_FORMAT = 'master-procrastinator';
export const EXPORT_VERSION = 2;
export const IMPORTED_SUFFIX = ' (imported)';
/** The projected size limit of `hw.tasks`, in UTF-16 code units of its string (`string.length`): the unit of the browsers' quota. */
export const TASKS_SIZE_LIMIT = 4500000;

const isNonEmptyString = (v) => typeof v === 'string' && v !== '';
const importString = (v, fallback) => (isNonEmptyString(v) ? v : fallback);
const isBlob = (v) => typeof Blob !== 'undefined' && v instanceof Blob;
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);

function defineData(obj, key, value) {
  Object.defineProperty(obj, key, { value, writable: true, enumerable: true, configurable: true });
}

function namedError(name, message) {
  const e = new Error(message);
  e.name = name;
  return e;
}

function fail(fnName, what) {
  return new TypeError(`${fnName}: ${what}`);
}

/** `todo-list-YYYY-MM-DD.json` by the local date of `now` (the user's day is the one a file is looked for by). */
export function exportFileName(now = Date.now()) {
  if (!isFiniteNumber(now)) throw fail('exportFileName', 'now must be a finite number');
  return `todo-list-${localDate(now)}.json`;
}

/**
 * A JSON text of `value` with object keys sorted by UTF-16 code units at every depth and array order kept, for comparisons only.
 * Built with an explicit stack (a value nested 100,000 deep is fine); like `JSON.stringify`, a key whose value is `undefined`, a
 * function or a symbol is left out, such an array entry is `null`, and a number that is not finite is `null`.
 */
export function canonicalJSON(value) {
  const out = [];
  const stack = [{ v: value }];
  const omitted = (v) => v === undefined || typeof v === 'function' || typeof v === 'symbol';
  while (stack.length > 0) {
    const top = stack.pop();
    if (Object.hasOwn(top, 'lit')) {
      out.push(top.lit);
      continue;
    }
    const v = top.v;
    if (v === null || typeof v !== 'object') {
      if (omitted(v)) out.push('null');
      else if (typeof v === 'bigint') out.push(JSON.stringify(String(v)));
      else out.push(JSON.stringify(v));
      continue;
    }
    if (Array.isArray(v)) {
      stack.push({ lit: ']' });
      for (let i = v.length - 1; i >= 0; i--) {
        stack.push({ v: v[i] });
        if (i > 0) stack.push({ lit: ',' });
      }
      stack.push({ lit: '[' });
      continue;
    }
    const keys = Object.keys(v).filter((k) => !omitted(v[k])).sort();
    stack.push({ lit: '}' });
    for (let i = keys.length - 1; i >= 0; i--) {
      stack.push({ v: v[keys[i]] });
      stack.push({ lit: `${JSON.stringify(keys[i])}:` });
      if (i > 0) stack.push({ lit: ',' });
    }
    stack.push({ lit: '{' });
  }
  return out.join('');
}

/**
 * The type a file of the import is stored with (§4.13): the sniffed type for a PNG, JPEG, GIF, WebP, AVIF or PDF, `text/plain`
 * for plain text, else `application/octet-stream`. `label` is the type the file claims, `head` its first 32 bytes.
 */
export function storedTypeOf(label, head) {
  const kind = fileKind(label, head);
  if (isSafeImageKind(kind) || kind === 'application/pdf') return kind;
  if (kind === 'text/plain') return 'text/plain';
  return 'application/octet-stream';
}

/** The lowercase hex SHA-256 of a blob's bytes. Rejects with `NotSupportedError` (never a `TypeError`) when `crypto.subtle` is missing. */
export async function digestOf(blob) {
  if (blob === null || typeof blob !== 'object' || typeof blob.arrayBuffer !== 'function') throw fail('digestOf', 'blob must be a Blob');
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle || typeof subtle.digest !== 'function') throw namedError('NotSupportedError', 'SHA-256 is not available');
  const bytes = new Uint8Array(await subtle.digest('SHA-256', await blob.arrayBuffer()));
  let hex = '';
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
  return hex;
}

/** The first 32 bytes of a blob, as a `Uint8Array`. */
export async function headOf(blob) {
  if (blob === null || typeof blob !== 'object' || typeof blob.slice !== 'function') throw fail('headOf', 'blob must be a Blob');
  return new Uint8Array(await blob.slice(0, 32).arrayBuffer());
}

/** `promise`, or a rejection named `TimeoutError` after `ms` (the timer is cleared when the promise settles; a late answer is ignored). */
function withDeadline(promise, ms, message) {
  return new Promise((resolve, reject) => {
    let timer = setTimeout(() => {
      timer = null;
      reject(namedError('TimeoutError', message));
    }, ms);
    const done = (fn, value) => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      fn(value);
    };
    Promise.resolve(promise).then((v) => done(resolve, v), (e) => done(reject, e));
  });
}

const BASE64_CHUNK = 32766; // a multiple of 3: no chunk but the last ends in '='

/**
 * What `FileReader.readAsDataURL` gives (Node has no `FileReader`): `data:<type>;base64,<bytes>`, an empty type as
 * `application/octet-stream`. The deadline defaults to `putDeadlineMs(blob.size)`; passing it rejects with a `TimeoutError`; a
 * rejection of `arrayBuffer()` passes through with its own name.
 */
export async function blobToDataURL(blob, { deadlineMs } = {}) {
  if (blob === null || typeof blob !== 'object' || typeof blob.arrayBuffer !== 'function') throw fail('blobToDataURL', 'blob must be a Blob');
  const limit = deadlineMs === undefined ? putDeadlineMs(blob.size) : deadlineMs;
  if (!isFiniteNumber(limit) || limit < 0) throw fail('blobToDataURL', 'deadlineMs must be a non-negative number');
  const bytes = new Uint8Array(await withDeadline(blob.arrayBuffer(), limit, 'Reading a file timed out'));
  const parts = [];
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK) parts.push(btoa(String.fromCharCode.apply(null, bytes.subarray(i, i + BASE64_CHUNK))));
  return `data:${blob.type || 'application/octet-stream'};base64,${parts.join('')}`;
}

/** `blob.text()` under the same deadline rule as `blobToDataURL`. */
export async function readBlobText(blob, { deadlineMs } = {}) {
  if (blob === null || typeof blob !== 'object' || typeof blob.text !== 'function') throw fail('readBlobText', 'blob must be a Blob');
  const limit = deadlineMs === undefined ? putDeadlineMs(blob.size) : deadlineMs;
  if (!isFiniteNumber(limit) || limit < 0) throw fail('readBlobText', 'deadlineMs must be a non-negative number');
  return withDeadline(blob.text(), limit, 'Reading a file timed out');
}

// ---------- The export from parts (classic's newExportHold, js/store.js, ported word for word) ----------

/** The attempts that `parts` makes with a new nonce before it gives up (a nonce that a user's text holds makes a count mismatch). */
const EXPORT_HOLD_TRIES = 8;

/** A random nonce for the export's tokens: base 36, a letter first (a token never looks like a number) and `_` last. */
function newExportNonce() {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const bytes = new Uint32Array(3);
  crypto.getRandomValues(bytes);
  return letters[bytes[0] % 26] + bytes[1].toString(36) + bytes[2].toString(36) + '_';
}

/**
 * Holds the data URLs of an export outside the export's text. `hold(dataURL)` takes a stored file's data URL right after its encode,
 * makes a Blob of its JSON text and returns a sentinel whose `toJSON()` gives a token (the nonce and the part's index); a value that
 * isn't a string is returned as it is. `parts(root)` runs one `JSON.stringify(root, null, 2)`: with no sentinel it returns that
 * string alone; otherwise it cuts the text at the quoted tokens and puts each part's Blob in the token's place, so the array makes the
 * same bytes as one stringify of the tree with the data URLs in place. It accepts a text only when the nonce occurs in it exactly as
 * often as `toJSON` was called and every index was used once; else it stringifies again with a new nonce, and it throws after
 * `EXPORT_HOLD_TRIES`.
 * @param {function(): string} [makeNonce]
 */
export function exportHold(makeNonce) {
  const blobs = [];
  let nonce = '';
  let used = [];
  return {
    hold(dataURL) {
      if (typeof dataURL !== 'string') return dataURL;
      const index = blobs.length;
      blobs.push(new Blob([JSON.stringify(dataURL)]));
      return { toJSON() { used.push(index); return nonce + index; } };
    },
    parts(root) {
      if (!blobs.length) return [JSON.stringify(root, null, 2)];
      for (let attempt = 0; attempt < EXPORT_HOLD_TRIES; attempt++) {
        nonce = String((makeNonce || newExportNonce)());
        if (!nonce) continue;
        used = [];
        const text = JSON.stringify(root, null, 2);
        const seen = [];
        const pieces = [];
        let at = 0;
        let count = 0;
        for (let i = text.indexOf(nonce); i >= 0; i = text.indexOf(nonce, i + 1)) count++;
        if (count !== used.length || used.length !== blobs.length) continue;
        const token = new RegExp('"' + nonce.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\d+)"', 'g');
        let m;
        while ((m = token.exec(text)) !== null) {
          const index = Number(m[1]);
          seen.push(index);
          if (m.index > at) pieces.push(text.slice(at, m.index));
          pieces.push(blobs[index]);
          at = m.index + m[0].length;
        }
        if (seen.length !== blobs.length || ![...seen].sort((x, y) => x - y).every((index, i) => index === i)) continue;
        if (at < text.length) pieces.push(text.slice(at));
        return pieces;
      }
      throw new Error('the export could not be put together');
    },
  };
}

// ---------- Recognizing a file (item 8) ----------

/**
 * `{ ok: true, shape: 'v1' | 'v2', data }` or `{ ok: false, reason }` (§4.13: every export shape ever made and nothing else): the
 * reasons are `'not-json'`, `'unknown-format'`, `'mp-backup'`, `'mp-theme'`, `'raw-export'` and `'newer-version'`. The text is
 * parsed with `parseJSON` only, so no reserved key reaches a prototype; nothing of an `mp-backup`'s `keys` is ever read here.
 */
export function recognizeFile(text) {
  if (typeof text !== 'string') throw fail('recognizeFile', 'text must be a string');
  let data;
  try {
    data = parseJSON(text);
  } catch {
    return { ok: false, reason: 'not-json' };
  }
  if (!isObj(data)) return { ok: false, reason: 'unknown-format' };
  if (data.format === 'mp-backup') return { ok: false, reason: 'mp-backup' };
  if (data.type === 'mp-theme') return { ok: false, reason: 'mp-theme' };
  if (data.rawExport === 1) return { ok: false, reason: 'raw-export' };
  if (data.format === EXPORT_FORMAT) {
    if (data.version === EXPORT_VERSION && Array.isArray(data.tasks)) return { ok: true, shape: 'v2', data };
    if (Number.isSafeInteger(data.version) && data.version > EXPORT_VERSION) return { ok: false, reason: 'newer-version' };
    return { ok: false, reason: 'unknown-format' };
  }
  if (!Object.hasOwn(data, 'format') && data.version === 1 && Array.isArray(data.tasks)) return { ok: true, shape: 'v1', data };
  return { ok: false, reason: 'unknown-format' };
}

// ---------- Preparing an import (item 9; classic's rules of js/triggers.js with v2's differences) ----------

const SLOT_ICON = Symbol('iconId');
const SLOT_ICON_MARKER = Symbol('iconOmitted');
const SLOT_ATTACHMENTS = Symbol('attachments');
const FRESH_IDS = new WeakSet();

/** Is this prepared item one whose id was made new (absent, empty, not a string, or repeated in its file)? Never a key, never written. */
export function isFreshId(prepared) {
  return FRESH_IDS.has(prepared);
}

/** The keys that don't count for identical content (item 10): the item's id and stamp, its origin, and its files. */
const NOT_PLAIN = new Set(['id', 'updatedAt', 'importedFrom', 'iconId', 'iconDataURL', 'iconName', 'iconType', 'iconOmitted', 'attachments']);

/** The plain part of an item (item 10): every own key except those of `NOT_PLAIN`, as `canonicalJSON`, so key order never counts. */
export function plainPartOf(item) {
  const plain = {};
  for (const key of Object.keys(item)) if (!NOT_PLAIN.has(key)) defineData(plain, key, item[key]);
  return canonicalJSON(plain);
}

async function makeFile(blob, name, label, slot) {
  const head = await headOf(blob);
  const type = storedTypeOf(label, head);
  const stored = new Blob([blob], { type });
  const sha = await digestOf(stored);
  return Object.freeze({ slot, blob: stored, name, type, sha });
}

/**
 * The content of an import file made ready to write: `{ ok: true, items, invalid, markers, tiles, defaults, themes, settings }` or
 * `{ ok: false, reason: 'unreadable-file', at }` (`at`: the sorted indexes, in `data.tasks`, of the entries with a file that doesn't
 * decode or an item that can't be printed; nothing is put). No storage is read: `recordExists` is a `Set` of the file ids whose
 * record exists locally. A digest that can't run rejects with `NotSupportedError`.
 *
 * `items` are the **prepared items**, frozen: `{ id, updatedAt, entries, icon, attachments, files, hasMarker, plain }`. `entries` is
 * the item's own keys in order as `[key, value]` pairs, with `iconDataURL`, `iconName`, `iconType` and `iconOmitted` gone and the
 * places of `iconId` and `attachments` held by a slot symbol (the written value depends on the record ids). `icon` is `null`, `{
 * type: 'file', file }`, `{ type: 'ref', id }` (a kept bare `iconId`) or `{ type: 'marker' }`; `attachments` the places of the
 * written list and of the markers: `{ type: 'file', file }`, `{ type: 'ref', ref: { id, name, type } }` or `{ type: 'marker', name,
 * type }` (a marker is written only through `mergeList`'s marker rule). `files` are the unique files the item uses, each `{ slot,
 * blob, name, type, sha }` (the stored type; one object for files of one import with the same sha, type and name). `markers` of the
 * result counts the file items that held a marker.
 */
export async function prepareImport(data, { recordExists, newTaskId = defaultNewTaskId } = {}) {
  if (!isObj(data) || !Array.isArray(data.tasks)) throw fail('prepareImport', 'data must be an export file with a tasks array');
  if (!(recordExists instanceof Set)) throw fail('prepareImport', 'recordExists must be a Set');
  if (typeof newTaskId !== 'function') throw fail('prepareImport', 'newTaskId must be a function');
  const bad = new Set();
  const drafts = [];
  const seenIds = new Set();
  let invalid = 0;
  let markers = 0;
  for (let index = 0; index < data.tasks.length; index++) {
    const entry = data.tasks[index];
    if (!isObj(entry)) { invalid++; continue; }
    const draft = { index, entry, icon: null, iconRaw: null, attachments: [], entries: [], id: '', fresh: false };
    // The icon: a string `iconDataURL` wins over `iconId`.
    if (isNonEmptyString(entry.iconDataURL)) {
      try {
        const blob = dataURLToBlob(entry.iconDataURL);
        draft.iconRaw = { blob, name: importString(entry.iconName, 'icon'), label: importString(entry.iconType, blob.type) };
      } catch {
        bad.add(index);
      }
    } else if (Object.hasOwn(entry, 'iconId') && entry.iconId !== null) {
      if (isFileId(entry.iconId) && recordExists.has(entry.iconId)) draft.icon = { type: 'ref', id: entry.iconId };
    }
    // The attachments.
    let marked = entry.iconOmitted === true;
    if (Array.isArray(entry.attachments)) {
      for (const a of entry.attachments) {
        if (!isObj(a)) continue;
        if (a.omitted === true) marked = true;
        if (isNonEmptyString(a.dataURL)) {
          try {
            const blob = dataURLToBlob(a.dataURL);
            draft.attachments.push({ type: 'file', raw: { blob, name: importString(a.name, 'file'), label: importString(a.type, blob.type) } });
          } catch {
            bad.add(index);
          }
        } else if (isFileId(a.id) && recordExists.has(a.id)) {
          draft.attachments.push({ type: 'ref', ref: { id: a.id, name: importString(a.name, 'file'), type: importString(a.type, '') } });
        } else if (a.omitted === true) {
          draft.attachments.push({ type: 'marker', name: a.name, type: a.type });
        }
      }
    }
    if (marked) markers++;
    // The id.
    if (isNonEmptyString(entry.id) && !seenIds.has(entry.id)) {
      draft.id = entry.id;
    } else {
      draft.id = newTaskId();
      draft.fresh = true;
    }
    if (isNonEmptyString(entry.id)) seenIds.add(entry.id);
    if (draft.iconRaw === null && draft.icon === null && entry.iconOmitted === true) draft.icon = { type: 'marker' };
    // The entries, key by key, in the file's order.
    let hasIdKey = false;
    let hasIconKey = false;
    let hasAttachmentsKey = false;
    for (const key of Object.keys(entry)) {
      if (key === 'id') { hasIdKey = true; draft.entries.push(['id', draft.id]); continue; }
      if (key === 'iconId') {
        hasIconKey = true;
        if (draft.iconRaw !== null) draft.entries.push([key, SLOT_ICON]);
        else if (draft.icon !== null && draft.icon.type === 'ref') draft.entries.push([key, entry.iconId]);
        else if (entry.iconId === null) draft.entries.push([key, null]);
        continue;
      }
      if (key === 'iconDataURL' || key === 'iconName' || key === 'iconType') continue;
      if (key === 'iconOmitted') {
        if (draft.icon !== null && draft.icon.type === 'marker') draft.entries.push(['iconId', SLOT_ICON_MARKER]);
        continue;
      }
      if (key === 'attachments') { hasAttachmentsKey = true; draft.entries.push([key, SLOT_ATTACHMENTS]); continue; }
      draft.entries.push([key, entry[key]]);
    }
    // (classic's order of the appended keys: the icon's id, the attachments, then the id)
    if (draft.iconRaw !== null && !hasIconKey) draft.entries.push(['iconId', SLOT_ICON]);
    if (!hasAttachmentsKey) draft.entries.push(['attachments', SLOT_ATTACHMENTS]);
    if (!hasIdKey) draft.entries.push(['id', draft.id]);
    // An item that can't be printed (a field nested deeper than JSON.stringify goes) is unreadable: no later stringify of a list may throw.
    try {
      const probe = {};
      for (const [key, value] of draft.entries) defineData(probe, key, typeof value === 'symbol' ? null : value);
      JSON.stringify(probe);
    } catch {
      bad.add(index);
    }
    drafts.push(draft);
  }
  if (bad.size > 0) return { ok: false, reason: 'unreadable-file', at: [...bad].sort((a, b) => a - b) };

  // Every file of the import: head, stored type, re-wrapped Blob, digest; files with one sha, type and name are one record.
  const filesByKey = new Map();
  const fileOf = async (raw, slot) => {
    const made = await makeFile(raw.blob, raw.name, raw.label, slot);
    const key = `${made.sha}\n${made.type}\n${made.name}`;
    if (!filesByKey.has(key)) filesByKey.set(key, made);
    return filesByKey.get(key);
  };
  const items = [];
  for (const draft of drafts) {
    const files = [];
    const remember = (f) => { if (!files.includes(f)) files.push(f); return f; };
    let icon = draft.icon;
    if (draft.iconRaw !== null) icon = { type: 'file', file: remember(await fileOf(draft.iconRaw, 'icon')) };
    const attachments = [];
    for (const a of draft.attachments) {
      if (a.type === 'file') attachments.push({ type: 'file', file: remember(await fileOf(a.raw, 'attachment')) });
      else attachments.push(a);
    }
    const stamp = draft.entry.updatedAt;
    const prepared = Object.freeze({
      id: draft.id,
      updatedAt: stamp,
      entries: Object.freeze(draft.entries),
      icon: icon === null ? null : Object.freeze(icon),
      attachments: Object.freeze(attachments),
      files: Object.freeze(files),
      hasMarker: (icon !== null && icon.type === 'marker') || attachments.some((a) => a.type === 'marker'),
      plain: plainPartOf(Object.fromEntries(draft.entries.filter(([key]) => !NOT_PLAIN.has(key)))),
    });
    if (draft.fresh) FRESH_IDS.add(prepared);
    items.push(prepared);
  }

  // The v2 members: absent or of the wrong type means "not in the file" (null).
  let tiles = null;
  if (isObj(data.tiles)) {
    const colors = [];
    const lower = new Set();
    if (Array.isArray(data.tiles.colors)) {
      for (const c of data.tiles.colors) {
        if (!ITEM_FIELDS.color.valid(c) || lower.has(c.toLowerCase())) continue;
        lower.add(c.toLowerCase());
        colors.push(c);
      }
    }
    const icons = [];
    let tileInvalid = 0;
    if (Array.isArray(data.tiles.icons)) {
      for (const u of data.tiles.icons) {
        let file = null;
        if (typeof u === 'string') {
          try {
            const blob = dataURLToBlob(u);
            file = await makeFile(blob, 'icon', blob.type, 'tile');
          } catch (err) {
            if (err && err.name === 'NotSupportedError') throw err;
          }
        }
        if (file === null) { tileInvalid++; continue; }
        if (!icons.some((f) => f.sha === file.sha && f.type === file.type)) icons.push(file);
      }
    }
    tiles = { colors, icons, invalid: tileInvalid };
  }
  let defaults = null;
  if (isObj(data.defaults)) {
    let icon = null;
    if (typeof data.defaults.icon === 'string') {
      try {
        const blob = dataURLToBlob(data.defaults.icon);
        icon = await makeFile(blob, 'icon', blob.type, 'tile');
      } catch (err) {
        if (err && err.name === 'NotSupportedError') throw err;
      }
    }
    defaults = { color: ITEM_FIELDS.color.valid(data.defaults.color) ? data.defaults.color : null, icon };
  }
  let themes = null;
  if (Array.isArray(data.themes)) {
    const list = [];
    let themeInvalid = 0;
    for (const raw of data.themes) {
      const cleaned = cleanImportedTheme(raw);
      let printable = cleaned !== null;
      if (printable) {
        try { JSON.stringify(cleaned); } catch { printable = false; }
      }
      if (printable) list.push(cleaned);
      else themeInvalid++;
    }
    themes = { list, invalid: themeInvalid };
  }
  const settings = isObj(data.settings) ? data.settings : null;
  return { ok: true, items, invalid, markers, tiles, defaults, themes, settings };
}

// ---------- Descriptors and identical content (item 10) ----------
//
// A descriptor says what an export of a file would carry for one place: a file `{ name, type, sha }` (the type is the stored one; a
// local file descriptor also holds `entry: { name, type }`, the item's own entry), a marker `{ omitted: true, name, type }` (an icon's
// has neither), a stored reference whose record is missing `{ missing: true, name, type }`, or `{ unreadable: true }` (an inline file
// that doesn't decode: equal to nothing). A record descriptor is `{ name, type, sha }` (`name` '' when the record has none) or
// `{ unreadable: true }`; a missing record is `null`.

const valueKey = (v) => (v === undefined ? 'u' : canonicalJSON(v));

/** The descriptor of a stored record `{ name, type, blob }`: its stored type and digest; `{ unreadable: true }` when its bytes can't be read. */
export async function describeRecord(rec) {
  try {
    const head = await headOf(rec.blob);
    const label = isNonEmptyString(rec.type) ? rec.type : rec.blob.type;
    return { name: isNonEmptyString(rec.name) ? rec.name : '', type: storedTypeOf(label, head), sha: await digestOf(rec.blob) };
  } catch (err) {
    if (err && err.name === 'NotSupportedError') throw err;
    return { unreadable: true };
  }
}

/** A record descriptor by id through `readRecord(id)` (a record, or nothing), cached in `cache` (a `Map`); a rejected read rejects. */
export function recordDescriptor(id, readRecord, cache) {
  if (!cache.has(id)) {
    cache.set(id, (async () => {
      const rec = await readRecord(id);
      if (!rec || !isBlob(rec.blob)) return null;
      return describeRecord(rec);
    })());
  }
  return cache.get(id);
}

async function inlineDescriptor(dataURL, name, label, fallbackName) {
  try {
    const blob = dataURLToBlob(dataURL);
    const file = await makeFile(blob, importString(name, fallbackName), importString(label, blob.type), 'inline');
    return { name: file.name, type: file.type, sha: file.sha };
  } catch (err) {
    if (err && err.name === 'NotSupportedError') throw err;
    return { unreadable: true };
  }
}

/**
 * What an export of a local item would write for its files (item 10), as `{ icon, attachments }` of descriptors: a stored reference
 * through `readRecord` (cached in `cache`), an inline file by its decoded data URL, a missing record or an id that isn't a file id as
 * `missing`, a record whose bytes can't be read as a marker with the item's own name and type. A non-object attachment and an
 * object with neither a `dataURL` nor an `id` have no place. A rejected `readRecord` rejects.
 */
export async function describeLocalFiles(item, readRecord, cache = new Map()) {
  if (!isObj(item)) throw fail('describeLocalFiles', 'item must be an object');
  if (typeof readRecord !== 'function') throw fail('describeLocalFiles', 'readRecord must be a function');
  let icon = null;
  if (isNonEmptyString(item.iconId)) {
    if (!isFileId(item.iconId)) {
      icon = { missing: true };
    } else {
      const d = await recordDescriptor(item.iconId, readRecord, cache);
      if (d === null) icon = { missing: true };
      else if (d.unreadable) icon = { omitted: true };
      else icon = { ...d, name: d.name || 'icon' };
    }
  } else if (isNonEmptyString(item.iconDataURL)) {
    icon = await inlineDescriptor(item.iconDataURL, item.iconName, item.iconType, 'icon');
  }
  const attachments = [];
  for (const a of (Array.isArray(item.attachments) ? item.attachments : [])) {
    if (!isObj(a)) continue;
    if (isInlineAttachment(a)) {
      const d = await inlineDescriptor(a.dataURL, a.name, a.type, 'file');
      attachments.push(d.unreadable ? d : { ...d, entry: { name: a.name, type: a.type } });
    } else if (a.id) {
      if (!isFileId(a.id)) { attachments.push({ missing: true, name: a.name, type: a.type }); continue; }
      const d = await recordDescriptor(a.id, readRecord, cache);
      if (d === null) attachments.push({ missing: true, name: a.name, type: a.type });
      else if (d.unreadable) attachments.push({ omitted: true, name: a.name, type: a.type });
      else attachments.push({ ...d, name: d.name || 'file', entry: { name: a.name, type: a.type } });
    }
  }
  return { icon, attachments };
}

/**
 * The content of a prepared item for comparison: `{ plain, icon, attachments }`. A kept reference takes the descriptor of the local
 * record (`records`, a `Map` from a file id to a record descriptor); one the map lacks is unreadable (equal to nothing). Its markers
 * stay markers (never written).
 */
export function preparedContent(prepared, records) {
  const fileDesc = (f) => ({ name: f.name, type: f.type, sha: f.sha });
  const refDesc = (id, fallback) => {
    const d = records.get(id);
    if (!d || d.unreadable) return { unreadable: true };
    return { name: d.name || fallback, type: d.type, sha: d.sha };
  };
  let icon = null;
  if (prepared.icon !== null) {
    if (prepared.icon.type === 'file') icon = fileDesc(prepared.icon.file);
    else if (prepared.icon.type === 'ref') icon = refDesc(prepared.icon.id, 'icon');
    else icon = { omitted: true };
  }
  const attachments = prepared.attachments.map((a) => {
    if (a.type === 'file') return fileDesc(a.file);
    if (a.type === 'ref') return refDesc(a.ref.id, 'file');
    return { omitted: true, name: a.name, type: a.type };
  });
  return { plain: prepared.plain, icon, attachments };
}

const entryOf = (d) => d.entry || { name: d.name, type: d.type };
const markerMatches = (marker, local) => {
  const e = entryOf(local);
  return valueKey(e.name) === valueKey(marker.name) && valueKey(e.type) === valueKey(marker.type);
};
const sameFile = (a, b) => a.sha !== undefined && a.sha === b.sha && a.name === b.name && a.type === b.type;

function sameIcon(imp, loc) {
  const nothing = loc === null || loc === undefined || loc.missing === true;
  if (imp === null) return nothing;
  if (imp.unreadable) return false;
  if (imp.omitted) return loc !== null && loc !== undefined && !loc.unreadable;
  if (loc === null || loc === undefined || loc.missing || loc.omitted || loc.unreadable) return false;
  return sameFile(imp, loc);
}

function sameAttachments(imp, loc) {
  let i = 0;
  let j = 0;
  while (i < imp.length || j < loc.length) {
    const L = loc[j];
    const I = imp[i];
    if (L !== undefined && L.missing === true) {
      if (I !== undefined && I.omitted === true && markerMatches(I, L)) { i++; j++; continue; }
      j++; // a missing record stands for nothing: a files-on export leaves it out
      continue;
    }
    if (I === undefined || L === undefined) return false;
    if (I.unreadable || L.unreadable) return false;
    if (I.omitted) {
      if (!markerMatches(I, L)) return false;
    } else if (L.omitted || !sameFile(I, L)) {
      return false;
    }
    i++;
    j++;
  }
  return true;
}

/**
 * Identical content (§4.13): `a` the imported side and `b` the local side, each `{ plain, icon, attachments }`. Equal plain parts and
 * equal file parts, where a marker of the imported side equals any local descriptor in its place whose item entry has the same
 * name and type (an `iconOmitted` equals any local stored icon, a missing one included, never "no icon"), and a local `missing`
 * descriptor equals a marker in its place by that rule or else stands for nothing; then the lists have the same length.
 */
export function sameContent(a, b) {
  if (!a || !b || typeof a.plain !== 'string' || typeof b.plain !== 'string') return false;
  if (a.plain !== b.plain) return false;
  if (a.icon === undefined || b.icon === undefined || !Array.isArray(a.attachments) || !Array.isArray(b.attachments)) return false;
  return sameIcon(a.icon, b.icon) && sameAttachments(a.attachments, b.attachments);
}

// ---------- The tasks outcome (item 11) ----------

function checkIds(fn, ids) {
  if (!isObj(ids) || typeof ids.fileId !== 'function' || typeof ids.taskId !== 'function') throw fail(fn, 'ids must be { fileId, taskId } functions');
}

function checkKnown(fn, known) {
  if (!isObj(known) || !(known.items instanceof Map) || !(known.records instanceof Map)) throw fail(fn, 'known must be { items, records } maps');
}

/** The item a prepared item writes, in the file's key order. `local` (a local item or null) lets a marker slot keep its local file. */
function writtenItem(prepared, ids, local, tally) {
  const out = {};
  let markerAttachments = null;
  for (const [key, value] of prepared.entries) {
    if (value === SLOT_ICON) {
      defineData(out, key, ids.fileId(prepared.icon.file));
    } else if (value === SLOT_ICON_MARKER) {
      if (local !== null && isFileId(local.iconId)) {
        defineData(out, 'iconId', local.iconId);
        if (tally) tally.filesKept++;
      } else if (tally) {
        tally.filesDropped++;
      }
    } else if (value === SLOT_ATTACHMENTS) {
      const placed = markerAttachments === null ? localPlaces(local) : markerAttachments;
      markerAttachments = placed;
      const list = [];
      prepared.attachments.forEach((a, place) => {
        if (a.type === 'file') {
          list.push({ id: ids.fileId(a.file), name: a.file.name, type: a.file.type });
        } else if (a.type === 'ref') {
          list.push({ id: a.ref.id, name: a.ref.name, type: a.ref.type });
        } else {
          const l = placed[place];
          if (l !== undefined && !isInlineAttachment(l) && isFileId(l.id) && valueKey(l.name) === valueKey(a.name) && valueKey(l.type) === valueKey(a.type)) {
            list.push({ id: l.id, name: importString(l.name, 'file'), type: importString(l.type, '') });
            if (tally) tally.filesKept++;
          } else if (tally) {
            tally.filesDropped++;
          }
        }
      });
      defineData(out, key, list);
    } else {
      defineData(out, key, value);
    }
  }
  return out;
}

/** The places of a local item's attachments as a files-off export writes them: each object entry with inline data or a truthy id. */
function localPlaces(local) {
  if (local === null || !Array.isArray(local.attachments)) return [];
  return local.attachments.filter((a) => isObj(a) && (isInlineAttachment(a) || a.id));
}

const stampOf = (v) => (isFiniteNumber(v) ? v : null);

function jsonOf(item) {
  return JSON.stringify(item);
}

/**
 * A Merge, by id (§4.13), on the local list as just read. `local` is the parsed list (non-objects and id-less items stay in place and
 * are never matched), `prepared` the prepared items, `known` the descriptors the preview computed (a local item whose files aren't in
 * `known.items` counts as different content). Returns `{ list, inserted, replaced, counts, needs }`; every local entry the outcome
 * doesn't replace or remove is the same object in `list`. See the brief's item 11 for each case.
 */
export function mergeList(local, prepared, known, ids) {
  if (!Array.isArray(local)) throw fail('mergeList', 'local must be an array');
  if (!Array.isArray(prepared)) throw fail('mergeList', 'prepared must be an array');
  checkKnown('mergeList', known);
  checkIds('mergeList', ids);
  const out = local.slice();
  const originals = local.filter(isObj);
  const byId = new Map();
  for (const item of originals) if (typeof item.id === 'string' && !byId.has(item.id)) byId.set(item.id, item);
  let byPlain = null;
  const plainIndex = () => {
    if (byPlain === null) {
      byPlain = new Map();
      for (const item of originals) {
        const p = plainPartOf(item);
        if (!byPlain.has(p)) byPlain.set(p, []);
        byPlain.get(p).push(item);
      }
    }
    return byPlain;
  };
  const localContent = (item) => {
    const files = known.items.get(item);
    return files ? { plain: plainPartOf(item), icon: files.icon, attachments: files.attachments } : null;
  };
  const contentMatches = (content, item) => {
    const c = localContent(item);
    return c !== null && sameContent(content, c);
  };
  const anyLocalMatches = (content) => (plainIndex().get(content.plain) || []).some((item) => contentMatches(content, item));
  const insertAt = (completed) => {
    if (completed) return out.length;
    for (let i = out.length - 1; i >= 0; i--) if (isObj(out[i]) && !out[i].completed) return i + 1;
    return 0;
  };
  const counts = { new: 0, updated: 0, conflicts: 0, unchanged: 0, keptNewer: 0, skippedInline: 0, filesKept: 0, filesDropped: 0 };
  const inserted = [];
  const replaced = [];
  const needs = [];
  for (const P of prepared) {
    const F = preparedContent(P, known.records);
    const insert = (item, kind) => {
      out.splice(insertAt(!!item.completed), 0, item);
      inserted.push({ id: item.id, json: jsonOf(item) });
      counts[kind]++;
      needs.push(P);
    };
    if (isFreshId(P)) {
      if (anyLocalMatches(F)) { counts.unchanged++; continue; }
      insert(writtenItem(P, ids, null, null), 'new');
      continue;
    }
    const X = byId.get(P.id);
    if (X === undefined) {
      insert(writtenItem(P, ids, null, null), 'new');
      continue;
    }
    if (holdsInlineData(X)) {
      if (contentMatches(F, X)) counts.unchanged++;
      else counts.skippedInline++;
      continue;
    }
    if (contentMatches(F, X)) { counts.unchanged++; continue; }
    const fu = stampOf(P.updatedAt);
    const xu = stampOf(X.updatedAt);
    if (fu !== null && xu !== null && fu > xu) {
      const tally = { filesKept: 0, filesDropped: 0 };
      const item = writtenItem(P, ids, X, tally);
      out[out.indexOf(X)] = item;
      replaced.push({ id: X.id, before: jsonOf(X), after: jsonOf(item) });
      counts.updated++;
      counts.filesKept += tally.filesKept;
      counts.filesDropped += tally.filesDropped;
      needs.push(P);
      continue;
    }
    if (fu !== null && xu !== null && xu > fu) { counts.keptNewer++; continue; }
    // Equal stamps, or one side without a usable stamp: a conflict copy, unless one already exists locally.
    const fileTitle = P.entries.find(([k]) => k === 'title');
    const title = (fileTitle !== undefined && typeof fileTitle[1] === 'string' ? fileTitle[1] : '') + IMPORTED_SUFFIX;
    const copyPlain = plainPartOf({ ...Object.fromEntries(P.entries.filter(([k]) => !NOT_PLAIN.has(k))), title });
    if (anyLocalMatches({ plain: copyPlain, icon: F.icon, attachments: F.attachments })) { counts.unchanged++; continue; }
    const tally = { filesKept: 0, filesDropped: 0 };
    const base = writtenItem(P, ids, X, tally);
    const copy = {};
    for (const key of Object.keys(base)) {
      if (key === 'id') defineData(copy, key, ids.taskId());
      else if (key === 'importedFrom') defineData(copy, key, P.id);
      else if (key === 'title') defineData(copy, key, title);
      else defineData(copy, key, base[key]);
    }
    if (!Object.hasOwn(copy, 'importedFrom')) defineData(copy, 'importedFrom', P.id);
    if (!Object.hasOwn(copy, 'title')) defineData(copy, 'title', title);
    counts.filesKept += tally.filesKept;
    counts.filesDropped += tally.filesDropped;
    insert(copy, 'conflicts');
  }
  return { list: out, inserted, replaced, counts, needs };
}

/**
 * A Replace (§4.13): the prepared items in file order, then every local object item that holds inline data, kept, in its order; a
 * prepared item whose id equals a kept item's id is left out. `local` may be `null` (an unreadable or absent list: nothing is kept).
 */
export function replaceList(local, prepared, ids) {
  if (local !== null && !Array.isArray(local)) throw fail('replaceList', 'local must be an array or null');
  if (!Array.isArray(prepared)) throw fail('replaceList', 'prepared must be an array');
  checkIds('replaceList', ids);
  const kept = (local || []).filter((item) => isObj(item) && holdsInlineData(item));
  const keptIds = new Set(kept.map((item) => item.id).filter((id) => typeof id === 'string'));
  const list = [];
  let skippedInline = 0;
  for (const P of prepared) {
    if (keptIds.has(P.id)) { skippedInline++; continue; }
    list.push(writtenItem(P, ids, null, null));
  }
  const written = list.length;
  for (const item of kept) list.push(item);
  return { list, keptInline: kept.length, skippedInline, counts: { written, keptInline: kept.length, skippedInline } };
}

/** The unique files of some prepared items, in order (one object per file of the import). */
export function filesOfPrepared(prepared) {
  const files = [];
  for (const P of prepared) for (const f of P.files) if (!files.includes(f)) files.push(f);
  return files;
}

// ---------- The group outcomes (item 12) ----------

/** `newThemeId()`'s default: classic's format. */
export function newThemeId() {
  return `custom_${Date.now()}_${randomBase36(6)}`;
}

const withoutId = (theme) => {
  const copy = {};
  for (const key of Object.keys(theme)) if (key !== 'id') defineData(copy, key, theme[key]);
  return copy;
};
const cleanKey = (theme) => {
  const cleaned = cleanImportedTheme(theme);
  return cleaned === null ? null : canonicalJSON(cleaned);
};
const cleanKeyWithoutId = (theme) => {
  const cleaned = cleanImportedTheme(theme);
  return cleaned === null ? null : canonicalJSON(withoutId(cleaned));
};

/**
 * Themes of a file into the stored ones (§4.13). `local` is the parsed stored array (non-objects stay in place), `themes` the cleaned
 * file themes. Returns `{ value, counts: { added, copies, unchanged } }`; `value` is the next array, or `null` when nothing is added.
 */
export function importThemes(local, themes, { newThemeId: makeId = newThemeId } = {}) {
  if (!Array.isArray(local)) throw fail('importThemes', 'local must be an array');
  if (!Array.isArray(themes)) throw fail('importThemes', 'themes must be an array');
  const list = local.slice();
  const counts = { added: 0, copies: 0, unchanged: 0 };
  let changed = false;
  for (const T of themes) {
    const key = cleanKey(T);
    const same = list.find((t) => isObj(t) && t.id === T.id);
    let toAdd = null;
    let kind = 'added';
    if (same !== undefined) {
      if (cleanKey(same) === key) { counts.unchanged++; continue; }
      kind = 'copies';
    } else if (PRESET_THEME_IDS.includes(T.id)) {
      kind = 'copies';
    }
    if (kind === 'copies') {
      toAdd = {};
      for (const k of Object.keys(T)) {
        if (k === 'id') defineData(toAdd, k, makeId());
        else if (k === 'name') defineData(toAdd, k, (typeof T.name === 'string' ? T.name : 'Imported theme') + IMPORTED_SUFFIX);
        else defineData(toAdd, k, T[k]);
      }
    } else {
      toAdd = T;
    }
    const sameApartFromId = cleanKeyWithoutId(toAdd);
    if (list.some((t) => isObj(t) && cleanKeyWithoutId(t) === sameApartFromId)) { counts.unchanged++; continue; }
    list.push(toAdd);
    counts[kind]++;
    changed = true;
  }
  return { value: changed ? list : null, counts };
}

const lower = (s) => s.toLowerCase();

/** The union of two tile fields: `[kept view entries..., additions...]`, and whether the field may be patched at all. */
function tileFieldPlan(localTiles, name) {
  const view = tilesView(localTiles);
  return { entries: view[name], taken: !view.unknown.includes(name) };
}

/**
 * Tiles of a file into the stored `mp.tiles` (§4.13: the union). `tiles` is `prepareImport`'s `tiles`, `known.records` the local tile
 * icons' descriptors, `taskFiles` the files the tasks outcome writes (a new icon with the same sha and stored type reuses that
 * record). Returns `{ value, files, counts: { colorsAdded, iconsAdded }, kept }`: `value` the next `mp.tiles` (through `patchTiles`)
 * or `null`, `files` the files to put, `kept` the fields left as stored because the schema refuses an entry of theirs.
 */
export function importTiles(localTiles, tiles, known, ids, taskFiles = []) {
  if (!isObj(localTiles)) throw fail('importTiles', 'localTiles must be an object');
  if (!isObj(tiles)) throw fail('importTiles', 'tiles must be an object');
  checkKnown('importTiles', known);
  checkIds('importTiles', ids);
  const files = [];
  const patch = {};
  const kept = [];
  const counts = { colorsAdded: 0, iconsAdded: 0 };
  const colorPlan = tileFieldPlan(localTiles, 'colors');
  const addedColors = [];
  const have = new Set(colorPlan.entries.map(lower));
  for (const c of tiles.colors) if (!have.has(lower(c))) { have.add(lower(c)); addedColors.push(c); }
  if (addedColors.length > 0) {
    if (colorPlan.taken) { patch.colors = [...colorPlan.entries, ...addedColors]; counts.colorsAdded = addedColors.length; } else kept.push('colors');
  }
  const iconPlan = tileFieldPlan(localTiles, 'icons');
  const addedIcons = [];
  const present = iconPlan.entries.map((id) => known.records.get(id)).filter((d) => d && !d.unreadable);
  const writes = [];
  for (const file of tiles.icons) {
    if (present.some((d) => d.sha === file.sha && d.type === file.type)) continue;
    if (writes.some((f) => f.sha === file.sha && f.type === file.type)) continue;
    const reuse = taskFiles.find((f) => f.sha === file.sha && f.type === file.type);
    writes.push(reuse || file);
    addedIcons.push({ file, reuse });
  }
  if (addedIcons.length > 0) {
    if (iconPlan.taken) {
      const next = [...iconPlan.entries];
      for (const { file, reuse } of addedIcons) {
        next.push(ids.fileId(reuse || file));
        if (!reuse) files.push(file);
      }
      patch.icons = next;
      counts.iconsAdded = addedIcons.length;
    } else {
      kept.push('icons');
    }
  }
  const value = Object.keys(patch).length > 0 ? patchTiles(localTiles, patch) : null;
  return { value, files: value === null ? [] : files, counts, kept };
}

/** A settings patch as `patchSettings` takes it: top-level fields, and `particles` for the particle fields. */
function emptyPatch() {
  return { patch: {}, particles: {} };
}
function patchOf(acc) {
  const patch = { ...acc.patch };
  if (Object.keys(acc.particles).length > 0) patch.particles = { ...acc.particles };
  return Object.keys(patch).length > 0 ? patch : null;
}
function setField(acc, field, value) {
  if (field.startsWith('particles.')) defineData(acc.particles, field.slice('particles.'.length), value);
  else defineData(acc.patch, field, value);
}

/** The merge of settings patches (a field of a later patch wins): one patch for one `patchSettings`, or `null` when all are `null`. */
export function combineSettingsPatches(...patches) {
  const acc = emptyPatch();
  for (const p of patches) {
    if (p === null || p === undefined) continue;
    for (const key of Object.keys(p)) {
      if (key === 'particles') for (const sub of Object.keys(p.particles)) defineData(acc.particles, sub, p.particles[sub]);
      else defineData(acc.patch, key, p[key]);
    }
  }
  return patchOf(acc);
}

/** `patchSettings(localSettings, patch)`, or `null` for no patch. */
export function settingsAfter(localSettings, patch) {
  return patch === null ? null : patchSettings(localSettings, patch);
}

/**
 * The default color and icon of a file (the tiles box). `defaults` is `prepareImport`'s `defaults`; `reusable` the files of this
 * import that get a record (task files written, new tile icons): the default icon reuses the one with its sha and stored type, else
 * it is a file to put. Returns `{ patch, value, files, changes }` (`changes` names `'defaultColor'` and `'defaultIconId'`).
 */
export function importDefaults(localSettings, defaults, known, ids, reusable = []) {
  if (!isObj(localSettings)) throw fail('importDefaults', 'localSettings must be an object');
  if (!isObj(defaults)) throw fail('importDefaults', 'defaults must be an object');
  checkKnown('importDefaults', known);
  checkIds('importDefaults', ids);
  const view = settingsView(localSettings);
  const acc = emptyPatch();
  const changes = [];
  const files = [];
  if (defaults.color !== null && (view.defaultColor === null || lower(view.defaultColor) !== lower(defaults.color))) {
    setField(acc, 'defaultColor', defaults.color);
    changes.push('defaultColor');
  }
  if (defaults.icon !== null) {
    const current = view.defaultIconId === null ? undefined : known.records.get(view.defaultIconId);
    if (!(current && !current.unreadable && current.sha === defaults.icon.sha && current.type === defaults.icon.type)) {
      const reuse = reusable.find((f) => f.sha === defaults.icon.sha && f.type === defaults.icon.type);
      if (!reuse) files.push(defaults.icon);
      setField(acc, 'defaultIconId', ids.fileId(reuse || defaults.icon));
      changes.push('defaultIconId');
    }
  }
  const patch = patchOf(acc);
  return { patch, value: settingsAfter(localSettings, patch), files, changes };
}

/**
 * The user's own particle max: the stored `mp.settings`' `particles.max` when `particles` is an object and `max` a safe integer
 * (clamped), else the value §4.5's seeding gives from classic's four keys (`classicRaws`: the raw strings, or `null`, of `hw.sort`,
 * `hw.particles`, `hw.particlesCount` and `hw.particlesMax`).
 */
export function userParticleMax(localSettings, classicRaws = {}) {
  if (!isObj(localSettings)) throw fail('userParticleMax', 'localSettings must be an object');
  const p = localSettings.particles;
  if (isObj(p) && Number.isSafeInteger(p.max)) return clampSetting('particles.max', p.max);
  return seedSettings(classicRaws).particles.max;
}

const SETTINGS_LEAVES = Object.keys(SETTINGS_FIELDS).filter((n) => n !== 'particles' && n !== 'defaultColor' && n !== 'defaultIconId');
const fileHas = (settings, field) => {
  if (field.startsWith('particles.')) return isObj(settings.particles) && Object.hasOwn(settings.particles, field.slice('particles.'.length));
  return Object.hasOwn(settings, field);
};
const fileValue = (settings, field) => (field.startsWith('particles.') ? settings.particles[field.slice('particles.'.length)] : settings[field]);
const viewValue = (view, field) => (field.startsWith('particles.') ? view.particles[field.slice('particles.'.length)] : view[field]);

/**
 * The settings box (§4.13): every leaf field of `SETTINGS_FIELDS` but the two defaults and `particles` itself that the file holds,
 * through `clampSetting`; an unusable value is listed in `invalid`, a `particles.max` above `userMax` in `ignored`, a
 * `particles.count` above the max that results is clamped to it, and a value equal to the stored one is no change. Unknown fields of
 * the file are never imported. Returns `{ patch, value, changes: [{ field, value }], ignored, invalid }`.
 */
export function importSettings(localSettings, settings, userMax) {
  if (!isObj(localSettings)) throw fail('importSettings', 'localSettings must be an object');
  if (!isObj(settings)) throw fail('importSettings', 'settings must be an object');
  if (!Number.isSafeInteger(userMax) || userMax < 0) throw fail('importSettings', 'userMax must be a non-negative integer');
  const view = settingsView(localSettings);
  const changes = [];
  const ignored = [];
  const invalid = [];
  let takenMax = null;
  if (fileHas(settings, 'particles.max')) {
    const v = clampSetting('particles.max', fileValue(settings, 'particles.max'));
    if (v === undefined) invalid.push('particles.max');
    else if (v > userMax) ignored.push('particles.max');
    else takenMax = v;
  }
  const resultMax = takenMax === null ? userMax : takenMax;
  const acc = emptyPatch();
  for (const field of SETTINGS_LEAVES) {
    if (!fileHas(settings, field)) continue;
    let v;
    if (field === 'particles.max') {
      if (takenMax === null) continue;
      v = takenMax;
    } else {
      v = clampSetting(field, fileValue(settings, field));
      if (v === undefined) { invalid.push(field); continue; }
      if (field === 'particles.count' && v > resultMax) v = resultMax;
    }
    if (v === viewValue(view, field)) continue;
    setField(acc, field, v);
    changes.push({ field, value: v });
  }
  const patch = patchOf(acc);
  return { patch, value: settingsAfter(localSettings, patch), changes, ignored, invalid };
}

// ----- the restore's four (item 20: the profile's own stored data, no cleaning, no clamping) -----

/** Themes of a backup into the stored ones: by id, the backup's wins; one with no local id is appended. `{ value, counts: { replaced, added, unchanged } }`. */
export function restoreThemes(local, backupThemes) {
  if (!Array.isArray(local)) throw fail('restoreThemes', 'local must be an array');
  if (!Array.isArray(backupThemes)) throw fail('restoreThemes', 'backupThemes must be an array');
  const list = local.slice();
  const counts = { replaced: 0, added: 0, unchanged: 0 };
  let changed = false;
  for (const T of backupThemes) {
    if (!isObj(T) || !isNonEmptyString(T.id)) continue;
    const at = list.findIndex((t) => isObj(t) && t.id === T.id);
    if (at < 0) { list.push(T); counts.added++; changed = true; continue; }
    if (canonicalJSON(list[at]) === canonicalJSON(T)) { counts.unchanged++; continue; }
    list[at] = T;
    counts.replaced++;
    changed = true;
  }
  return { value: changed ? list : null, counts };
}

/** Tiles of a backup into the stored ones: each backup entry the local ones lack (colors by lowercase, icons by value). `{ value, counts, kept }`. */
export function restoreTiles(localTiles, backupTiles) {
  if (!isObj(localTiles)) throw fail('restoreTiles', 'localTiles must be an object');
  if (!isObj(backupTiles)) throw fail('restoreTiles', 'backupTiles must be an object');
  const theirs = tilesView(backupTiles);
  const patch = {};
  const kept = [];
  const counts = { colorsAdded: 0, iconsAdded: 0 };
  const colors = tileFieldPlan(localTiles, 'colors');
  const haveColors = new Set(colors.entries.map(lower));
  const addColors = theirs.colors.filter((c) => !haveColors.has(lower(c)));
  if (addColors.length > 0) {
    if (colors.taken) { patch.colors = [...colors.entries, ...addColors]; counts.colorsAdded = addColors.length; } else kept.push('colors');
  }
  const icons = tileFieldPlan(localTiles, 'icons');
  const addIcons = theirs.icons.filter((id) => !icons.entries.includes(id));
  if (addIcons.length > 0) {
    if (icons.taken) { patch.icons = [...icons.entries, ...addIcons]; counts.iconsAdded = addIcons.length; } else kept.push('icons');
  }
  return { value: Object.keys(patch).length > 0 ? patchTiles(localTiles, patch) : null, counts, kept };
}

/** The two defaults of a backup's `mp.settings` (each present and valid: `null` included) over the local ones. `{ patch, value, changes }`. */
export function restoreDefaults(localSettings, backupSettings) {
  if (!isObj(localSettings)) throw fail('restoreDefaults', 'localSettings must be an object');
  if (!isObj(backupSettings)) throw fail('restoreDefaults', 'backupSettings must be an object');
  const view = settingsView(localSettings);
  const acc = emptyPatch();
  const changes = [];
  for (const field of ['defaultColor', 'defaultIconId']) {
    if (!Object.hasOwn(backupSettings, field) || !SETTINGS_FIELDS[field].valid(backupSettings[field])) continue;
    if (backupSettings[field] === view[field]) continue;
    setField(acc, field, backupSettings[field]);
    changes.push(field);
  }
  const patch = patchOf(acc);
  return { patch, value: settingsAfter(localSettings, patch), changes };
}

/** The other fields of a backup's `mp.settings` (each present and valid by `SETTINGS_FIELDS`; the particle fields one by one) over the local ones. `{ patch, value, changes }`. */
export function restoreSettings(localSettings, backupSettings) {
  if (!isObj(localSettings)) throw fail('restoreSettings', 'localSettings must be an object');
  if (!isObj(backupSettings)) throw fail('restoreSettings', 'backupSettings must be an object');
  const view = settingsView(localSettings);
  const acc = emptyPatch();
  const changes = [];
  for (const field of SETTINGS_LEAVES) {
    if (!fileHas(backupSettings, field)) continue;
    const v = fileValue(backupSettings, field);
    if (!SETTINGS_FIELDS[field].valid(v)) continue;
    if (v === viewValue(view, field)) continue;
    setField(acc, field, v);
    changes.push({ field, value: v });
  }
  const patch = patchOf(acc);
  return { patch, value: settingsAfter(localSettings, patch), changes };
}

// ---------- What an export writes for an item (item 13; the rules of classic's `buildExportTasks`) ----------

/** A failure to read a stored file while exporting (a record read, or an encode, that rejected or passed its deadline): file storage is down. */
export function exportFilesDownError(cause) {
  const e = namedError('ExportFilesDown', 'file storage could not be read for the export');
  e.cause = cause;
  return e;
}

/** Is this error `exportFilesDownError`'s? */
export function isFilesDown(err) {
  return err !== null && typeof err === 'object' && err.name === 'ExportFilesDown';
}

/** A record with a blob for the export, or `null` (a missing record, or an id that isn't a file id: only a file id is read); a failed read throws `ExportFilesDown`. */
async function exportRecord(id, readFile) {
  if (!isFileId(id)) return null;
  let rec;
  try {
    rec = await readFile(id);
  } catch (err) {
    throw exportFilesDownError(err);
  }
  return rec && isBlob(rec.blob) ? rec : null;
}

/** The data URL of a record's blob, or `null` when its bytes can't be read; a `TimeoutError` or `AbortError` is `ExportFilesDown`. */
export async function exportDataURL(blob) {
  try {
    return await blobToDataURL(blob);
  } catch (err) {
    if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) throw exportFilesDownError(err);
    if (err && err.name === 'TypeError') throw err;
    return null;
  }
}

/**
 * The items as an export file holds them: `{ tasks, unreadable }`. For each object item (non-objects are left out) a copy of every
 * own key in order, a stored `iconOmitted` deleted; a stored icon and attachments are read through `readFile(id)` (a record or
 * nothing) unless `includeAttachments` is false or `withoutFiles` is true, which write the markers instead (inline data always passes
 * through as stored). `hold` (an `exportHold`) takes each data URL, so the export's text is made from parts. A file whose bytes
 * can't be read is left out with a marker and its name goes to `unreadable`; a read or an encode that rejects or passes its
 * deadline throws `ExportFilesDown` (see `isFilesDown`).
 */
export async function exportItems(items, readFile, { includeAttachments = true, withoutFiles = false, hold = null } = {}) {
  if (!Array.isArray(items)) throw fail('exportItems', 'items must be an array');
  if (typeof readFile !== 'function') throw fail('exportItems', 'readFile must be a function');
  if (typeof includeAttachments !== 'boolean') throw fail('exportItems', 'includeAttachments must be a boolean');
  if (typeof withoutFiles !== 'boolean') throw fail('exportItems', 'withoutFiles must be a boolean');
  const down = !includeAttachments || withoutFiles;
  const held = (url) => (hold ? hold.hold(url) : url);
  const unreadable = [];
  const tasks = [];
  for (const t of items) {
    if (!isObj(t)) continue;
    const tcopy = {};
    for (const key of Object.keys(t)) if (key !== 'iconOmitted') defineData(tcopy, key, t[key]);
    if (isNonEmptyString(t.iconId)) {
      if (down) {
        omitIcon(tcopy);
      } else {
        const rec = await exportRecord(t.iconId, readFile);
        if (rec) {
          const url = await exportDataURL(rec.blob);
          if (url === null) {
            omitIcon(tcopy);
            unreadable.push(importString(rec.name, importString(t.iconName, 'file')));
          } else {
            defineData(tcopy, 'iconDataURL', held(url));
            defineData(tcopy, 'iconName', rec.name);
            defineData(tcopy, 'iconType', rec.type);
          }
        }
      }
    }
    const written = [];
    for (const a of (Array.isArray(t.attachments) ? t.attachments : [])) {
      if (!isObj(a)) continue;
      if (a.dataURL && !a.id) { written.push(a); continue; }
      if (!a.id) continue;
      if (down) { written.push({ name: a.name, type: a.type, omitted: true }); continue; }
      const rec = await exportRecord(a.id, readFile);
      if (rec) {
        const url = await exportDataURL(rec.blob);
        if (url === null) {
          written.push({ name: a.name, type: a.type, omitted: true });
          unreadable.push(importString(rec.name, importString(a.name, 'file')));
        } else {
          written.push({ name: rec.name, type: rec.type, dataURL: held(url) });
        }
      }
    }
    defineData(tcopy, 'attachments', written);
    tasks.push(tcopy);
  }
  return { tasks, unreadable };
}

/** An icon that the export leaves out: the marker, and no reference or inline field of it. */
function omitIcon(tcopy) {
  for (const k of ['iconId', 'iconDataURL', 'iconName', 'iconType']) delete tcopy[k];
  defineData(tcopy, 'iconOmitted', true);
}
