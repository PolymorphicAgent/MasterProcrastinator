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
//      `exportBackup`, `exportPreviewCopy` (v1.3.8), `backupSummary`, `previewImport`, `applyImport`, `previewRestore`, `applyRestore` and `undo`. Every write
//      there runs inside `store.run` (never the lock itself), through `tx`, `createBackup`, `protectFiles` and `putPlan`/`cleanUp`.
//
// What it must never do: log, call `alert`, `confirm` or `prompt`, touch `document` or `window`, reach `localStorage` or
// `indexedDB` (the adapters do) or the browser's storage estimate (`storage.js` does), write a storage key itself (it writes
// only through `tx`, `createBackup`, `protectFiles` and the file store through `putPlan` and `cleanUp`), take the lock itself, read a backup's blob
// outside `exportBackup`, `backupSummary` and `previewRestore` (and the preview copy's own keys and files, which `exportPreviewCopy` reads through the copy it is given), put a stored value or a file's content into an error, a result's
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

// The `isHeld(tx.held)` checks after an await in the actions are defensive: `withTasksLock` keeps its token live until the callback returns,
// so inside `store.run` they cannot be false today. What really ends a hold early is `store.close()`, which makes `tx.*` answer a failed
// result with `cause: 'closed'` (core-io-import's and core-io-restore's FX5-14 cases); the checks stay so that a future token that can die
// inside its callback finds every write guarded.
import { ReadOnlyError, isHeld } from './adapters.js';
import { createBackup } from './backups.js';
import { fileKind, isSafeImageKind } from './blobs.js';
import { putDeadlineMs } from './db.js';
import { isBackupId, isFileId, newFileId as defaultNewFileId, newTaskId as defaultNewTaskId, parseBackupId, randomBase36 } from './ids.js';
import { casPatch, cleanUp, dataURLToBlob, planItem, putPlan } from './inline.js';
import { backupCause } from './migrate.js';
import { protectFiles, scanFileIds, taskFileIds } from './refs.js';
import {
  ITEM_FIELDS, KEYS, SETTINGS_FIELDS, clampSetting, holdsInlineData, isInlineAttachment, isObj, parseJSON, patchItem, patchSettings, patchTiles,
  particlesOf, readVerdict, settingsView, tilesView,
} from './schema.js';
import { isVersion } from './semver.js';
import { createStorageInfo } from './storage.js';
import { rawExportOf } from './store.js';
import { PRESET_THEME_IDS, cleanImportedTheme } from './themeschema.js';
import { localDate } from './time.js';

// ---------- Constants and small helpers (item 7) ----------

export const EXPORT_FORMAT = 'master-procrastinator';
export const EXPORT_VERSION = 2;
export const IMPORTED_SUFFIX = ' (imported)';
/** The projected size limit of `hw.tasks`, in UTF-16 code units of its string (`string.length`): the unit of the browsers' quota. */
export const TASKS_SIZE_LIMIT = 4500000;
/**
 * The size limit of one group key's next value (`hw.mp_custom_themes_v1`, `mp.tiles`, `mp.settings`), in UTF-16 code units of its string
 * (512 KiB): a file's theme keeps its unknown fields as parsed, so without a bound one import could fill the quota that `hw.tasks` needs
 * (fix loop 1, FX5-9). A value that can't be printed counts as over it.
 */
export const GROUP_SIZE_LIMIT = 524288;

/**
 * A count of the work the indexed and bounded parts of an import do (parent ruling on a v1.2.5 test, v1.3.0 fix loop 1, FX0-2): a unit test
 * asserts on these, never on the wall clock, which fails on a busy machine. Nothing in the module reads it. `alignTables` and `alignCells`
 * are the tables of the attachment alignment actually computed (`strictTable`, and the weighted table of `alignPairs`) and their cells,
 * `themeKeys` the theme keys `importThemes` made (`cleanKey`, `cleanKeyWithoutId`), `fileKeys` the file keys the tile and task-file
 * indexes made. `resetWork()` zeroes it.
 */
export const WORK = { alignTables: 0, alignCells: 0, themeKeys: 0, fileKeys: 0 };
export function resetWork() {
  WORK.alignTables = 0;
  WORK.alignCells = 0;
  WORK.themeKeys = 0;
  WORK.fileKeys = 0;
}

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
    const iconKeys = new Set(); // the files made so far, by digest and stored type (fix loop 2, FX5-17: no scan of `icons`)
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
        const key = fileKey(file);
        if (!iconKeys.has(key)) { iconKeys.add(key); icons.push(file); }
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

/**
 * `d` with the record's first 32 bytes as a non-enumerable `head` (a descriptor's shape stays `{ name, type, sha }`): `markerMatches`
 * compares a marker's type with the entry's under the record's own bytes, since a label and its stored type name one file.
 */
function withHead(d, head) {
  if (head !== undefined) Object.defineProperty(d, 'head', { value: head, enumerable: false });
  return d;
}

/** The descriptor of a stored record `{ name, type, blob }`: its stored type and digest; `{ unreadable: true }` when its bytes can't be read. */
export async function describeRecord(rec) {
  try {
    const head = await headOf(rec.blob);
    const label = isNonEmptyString(rec.type) ? rec.type : rec.blob.type;
    const d = { name: isNonEmptyString(rec.name) ? rec.name : '', type: storedTypeOf(label, head), sha: await digestOf(rec.blob) };
    return withHead(d, head);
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
      else attachments.push(withHead({ ...d, name: d.name || 'file', entry: { name: a.name, type: a.type } }, d.head));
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

/** The identity of a file by its digest and stored type (`sha` and `type` are strings for a file made by `makeFile` and a readable record). */
const fileKey = (f) => {
  WORK.fileKeys++;
  return `${f.sha}\u0000${f.type}`;
};
const entryOf = (d) => d.entry || { name: d.name, type: d.type };
/**
 * Does an imported marker stand for this local descriptor's entry? The names are equal, and the types are equal or name one stored type
 * under the local record's own bytes (fix loop 1, FX5-4): classic keeps a file's label (`application/msword`) and v2's import stores the
 * sniffed type (`application/octet-stream`), so the marker of one profile must match the same file in the other.
 */
const markerMatches = (marker, local) => {
  const e = entryOf(local);
  if (valueKey(e.name) !== valueKey(marker.name)) return false;
  if (valueKey(e.type) === valueKey(marker.type)) return true;
  return local.head instanceof Uint8Array && typeof e.type === 'string' && typeof marker.type === 'string'
    && storedTypeOf(marker.type, local.head) === storedTypeOf(e.type, local.head);
};
const sameFile = (a, b) => a.sha !== undefined && a.sha === b.sha && a.name === b.name && a.type === b.type;

function sameIcon(imp, loc) {
  const nothing = loc === null || loc === undefined || loc.missing === true;
  if (imp === null) return nothing;
  if (imp.unreadable) return false;
  // A marker carries no file: against nothing in its place it is nothing too (importing the same file twice adds nothing, §4.13).
  if (imp.omitted) return loc === null || loc === undefined || !loc.unreadable;
  if (loc === null || loc === undefined || loc.missing || loc.omitted || loc.unreadable) return false;
  return sameFile(imp, loc);
}

// The attachments are compared as an alignment of the two lists (fix loop 1, FX5-2): each imported entry is paired with a local one or
// stands for nothing, in order, and so is each local one.
//   - an imported file pairs with a local file equal to it (name, stored type, digest), never stands for nothing;
//   - an imported marker pairs with a local entry of its name and type (`markerMatches`), or stands for nothing (item 9 drops it: its first
//     import stored no file for it);
//   - a local `missing` entry pairs with a marker of its name and type, or stands for nothing (a files-on export leaves it out);
//   - a local marker (bytes that can't be read) pairs with a marker of its name and type only; an `unreadable` entry on either side pairs
//     with nothing and makes the lists differ.
// The lists are the same when an alignment pairs or skips every entry. Tables of the two lists' sizes are bounded (`ALIGN_CELL_LIMIT`): past
// it the lists count as different content and a marker keeps no local file by alignment (`keptMarkers` falls back to places).
// One decision (a preview's `mergeList`, an apply's) shares one budget of table cells across every comparison it makes (fix loop 2, FX5-16):
// past `ALIGN_BUDGET_CELLS` a comparison counts as different content and a marker keeps the local entry of its own place when its name and
// stored type match, exactly as past `ALIGN_CELL_LIMIT`. A conflict copy is the safe answer; nothing merges silently and no file is dropped.
const ALIGN_CELL_LIMIT = 1000000;
export const ALIGN_BUDGET_CELLS = 4000000;
/** Takes one table of imp x loc from a decision's budget (`null`: no budget, the per-table limit only); false when it is spent. */
function spendCells(budget, imp, loc) {
  if (budget === null) return true;
  const cells = (imp.length + 1) * (loc.length + 1);
  if (cells > budget.left) return false;
  budget.left -= cells;
  return true;
}
const standsForNothing = (I) => I.omitted === true && I.unreadable !== true;
const pairable = (I, L) => {
  if (I.unreadable || L.unreadable) return false;
  if (I.omitted === true) return markerMatches(I, L);
  return L.missing !== true && L.omitted !== true && sameFile(I, L);
};

/** The strict table: `ok[i * (m + 1) + j]` says that `imp[i..]` and `loc[j..]` align (every entry paired or standing for nothing). */
function strictTable(imp, loc) {
  const n = imp.length;
  const m = loc.length;
  const w = m + 1;
  WORK.alignTables++;
  WORK.alignCells += (n + 1) * w;
  const ok = new Uint8Array((n + 1) * w);
  ok[n * w + m] = 1;
  for (let i = n; i >= 0; i--) {
    for (let j = m; j >= 0; j--) {
      if (i === n && j === m) continue;
      let v = 0;
      if (i < n && j < m && ok[(i + 1) * w + j + 1] === 1 && pairable(imp[i], loc[j])) v = 1;
      else if (i < n && ok[(i + 1) * w + j] === 1 && standsForNothing(imp[i])) v = 1;
      else if (j < m && ok[i * w + j + 1] === 1 && loc[j].missing === true) v = 1;
      ok[i * w + j] = v;
    }
  }
  return ok;
}

const tooBig = (imp, loc) => (imp.length + 1) * (loc.length + 1) > ALIGN_CELL_LIMIT;

function sameAttachments(imp, loc, budget = null) {
  let files = 0;
  let present = 0;
  for (const I of imp) {
    if (I.unreadable) return false;
    if (I.omitted !== true) files++;
  }
  for (const L of loc) {
    if (L.unreadable) return false;
    if (L.missing !== true) present++;
  }
  if (files > loc.length || present > imp.length) return false; // every imported file and every present local entry needs a partner
  if (tooBig(imp, loc) || !spendCells(budget, imp, loc)) return false;
  return strictTable(imp, loc)[0] === 1;
}

/**
 * The pairs of the alignment of imported attachment descriptors `imp` with local ones `loc`, as a `Map` from an imported index to a local
 * index: the strict alignment when the lists are the same content, else the one that keeps the most local files for the markers (an
 * imported marker keeps its local file when the item is replaced by a newer one whose other entries differ). The fallback scores marker
 * pairs only (fix loop 2, FX5-15) and in lexicographic order (FX5-19): a marker paired with a local entry whose record is present weighs
 * n + 1 (n the imported entries), with a missing entry 1, so no number of dangling pairs outweighs one present pair and a dangling
 * reference never wins a marker over a present file of the same name and type; file pairs weigh 0 and are not made. `null` past
 * `ALIGN_CELL_LIMIT` or the decision's `budget`.
 */
function alignPairs(imp, loc, budget = null) {
  if (tooBig(imp, loc) || !spendCells(budget, imp, loc)) return null;
  const n = imp.length;
  const m = loc.length;
  const w = m + 1;
  const pairs = new Map();
  const strict = strictTable(imp, loc);
  if (strict[0] === 1) {
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && strict[(i + 1) * w + j + 1] === 1 && pairable(imp[i], loc[j])) { pairs.set(i, j); i++; j++; }
      else if (i < n && strict[(i + 1) * w + j] === 1 && standsForNothing(imp[i])) i++;
      else j++;
    }
    return pairs;
  }
  if (!spendCells(budget, imp, loc)) return null;
  // The weight of pairing imp[i] with loc[j]: 0 (not made) for a file or an unpairable entry. The order is lexicographic (FX5-19): one
  // pair with a present entry (n + 1, n the imported entries) outweighs any number of pairs with missing ones (1 each, at most n in all).
  const weight = (i, j) => (imp[i].omitted === true && pairable(imp[i], loc[j]) ? (loc[j].missing === true ? 1 : n + 1) : 0);
  WORK.alignTables++;
  WORK.alignCells += (n + 1) * w;
  const best = new Int32Array((n + 1) * w);
  for (let i = n; i >= 0; i--) {
    for (let j = m; j >= 0; j--) {
      if (i === n || j === m) continue;
      let v = Math.max(best[(i + 1) * w + j], best[i * w + j + 1]);
      const wt = weight(i, j);
      if (wt > 0) v = Math.max(v, best[(i + 1) * w + j + 1] + wt);
      best[i * w + j] = v;
    }
  }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    const wt = weight(i, j);
    if (wt > 0 && best[i * w + j] === best[(i + 1) * w + j + 1] + wt) { pairs.set(i, j); i++; j++; }
    else if (best[i * w + j] === best[(i + 1) * w + j]) i++;
    else j++;
  }
  return pairs;
}

/**
 * Identical content (§4.13): `a` the imported side and `b` the local side, each `{ plain, icon, attachments }`. Equal plain parts and
 * equal file parts, where a marker of the imported side equals any local descriptor in its place whose item entry has the same
 * name and type (an `iconOmitted` equals any local stored icon, a missing one included, and nothing in its place: a marker carries no
 * file), and a local `missing` descriptor equals a marker in its place by that rule or else stands for nothing; a marker that matches
 * nothing in its place is skipped, as item 9 drops it. The attachment lists are compared as an alignment (see `sameAttachments`), so
 * a marker, a file and a missing entry may be skipped whatever their neighbours are.
 */
export function sameContent(a, b, budget = null) {
  if (!a || !b || typeof a.plain !== 'string' || typeof b.plain !== 'string') return false;
  if (a.plain !== b.plain) return false;
  if (a.icon === undefined || b.icon === undefined || !Array.isArray(a.attachments) || !Array.isArray(b.attachments)) return false;
  return sameIcon(a.icon, b.icon) && sameAttachments(a.attachments, b.attachments, budget);
}

// ---------- The tasks outcome (item 11) ----------

function checkIds(fn, ids) {
  if (!isObj(ids) || typeof ids.fileId !== 'function' || typeof ids.taskId !== 'function') throw fail(fn, 'ids must be { fileId, taskId } functions');
}

function checkKnown(fn, known) {
  if (!isObj(known) || !(known.items instanceof Map) || !(known.records instanceof Map)) throw fail(fn, 'known must be { items, records } maps');
}

/**
 * The item a prepared item writes, in the file's key order. `local` (a local item or null) lets a marker slot keep its local file;
 * `kept` is a function giving, for an attachment marker's place, the local entry the alignment of item 10 paired it with (`keptMarkers`).
 */
function writtenItem(prepared, ids, local, tally, kept = null) {
  const out = {};
  let keptEntries = null;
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
      const list = [];
      prepared.attachments.forEach((a, place) => {
        if (a.type === 'file') {
          list.push({ id: ids.fileId(a.file), name: a.file.name, type: a.file.type });
        } else if (a.type === 'ref') {
          list.push({ id: a.ref.id, name: a.ref.name, type: a.ref.type });
        } else {
          if (keptEntries === null) keptEntries = kept === null ? new Map() : kept();
          const l = keptEntries.get(place);
          if (l !== undefined && !isInlineAttachment(l) && isFileId(l.id)) {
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

/**
 * The local entries the attachment markers of a prepared item stand for, as a `Map` from a marker's place to the local attachment entry:
 * the alignment of item 10 between the item's content `F` and the local item `X`'s descriptors (`known.items`; an item the preview didn't
 * describe is aligned by the names and types of its own entries, where no file can be equal). Past `ALIGN_CELL_LIMIT` a marker takes the
 * local entry of its own place if that entry's name and type match.
 */
function keptMarkers(F, X, known, budget = null) {
  const places = localPlaces(X);
  const described = known.items.get(X);
  const descs = described && described.attachments.length === places.length
    ? described.attachments
    : places.map((a) => ({ entry: { name: a.name, type: a.type }, name: a.name, type: a.type }));
  let pairs = alignPairs(F.attachments, descs, budget);
  if (pairs === null) {
    pairs = new Map();
    F.attachments.forEach((d, i) => { if (i < descs.length && d.omitted === true && markerMatches(d, descs[i])) pairs.set(i, i); });
  }
  const kept = new Map();
  for (const [i, j] of pairs) if (F.attachments[i].omitted === true) kept.set(i, places[j]);
  return kept;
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
  const budget = { left: ALIGN_BUDGET_CELLS }; // one for this whole decision (FX5-16)
  const localContent = (item) => {
    const files = known.items.get(item);
    return files ? { plain: plainPartOf(item), icon: files.icon, attachments: files.attachments } : null;
  };
  const contentMatches = (content, item) => {
    const c = localContent(item);
    return c !== null && sameContent(content, c, budget);
  };
  const anyLocalMatches = (content) => (plainIndex().get(content.plain) || []).some((item) => contentMatches(content, item));
  const insertAt = (completed) => {
    if (completed) return out.length;
    for (let i = out.length - 1; i >= 0; i--) if (isObj(out[i]) && !out[i].completed) return i + 1;
    return 0;
  };
  const counts = { new: 0, updated: 0, conflicts: 0, unchanged: 0, keptNewer: 0, skippedInline: 0, skippedUnprintable: 0, filesKept: 0, filesDropped: 0 };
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
      // A local item nested deeper than JSON.stringify goes can't be put back by an Undo: it is kept in place, never replaced (fix loop 1, FX5-3).
      const before = printable(X);
      if (before === null) { counts.skippedUnprintable++; continue; }
      const tally = { filesKept: 0, filesDropped: 0 };
      const item = writtenItem(P, ids, X, tally, () => keptMarkers(F, X, known, budget));
      out[out.indexOf(X)] = item;
      replaced.push({ id: X.id, before, after: jsonOf(item) });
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
    const base = writtenItem(P, ids, X, tally, () => keptMarkers(F, X, known, budget));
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
  WORK.themeKeys++;
  const cleaned = cleanImportedTheme(theme);
  return cleaned === null ? null : canonicalJSON(cleaned);
};
const cleanKeyWithoutId = (theme) => {
  WORK.themeKeys++;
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
  // The list is indexed once and the index follows every push (fix loop 1, FX5-8): the first theme of an id, the key of every theme apart
  // from its id, and the key of a theme as it is (made when a file theme meets its first local one of the id). No scan of the list.
  const firstOfId = new Map();
  const apartKeys = new Set();
  const keyOfLocal = new Map();
  const index = (t, apartKey) => {
    if (!firstOfId.has(t.id)) firstOfId.set(t.id, t);
    apartKeys.add(apartKey);
  };
  for (const t of list) if (isObj(t)) index(t, cleanKeyWithoutId(t));
  const localKey = (t) => {
    if (!keyOfLocal.has(t)) keyOfLocal.set(t, cleanKey(t));
    return keyOfLocal.get(t);
  };
  for (const T of themes) {
    const key = cleanKey(T);
    const same = firstOfId.get(T.id);
    let toAdd = null;
    let kind = 'added';
    if (same !== undefined) {
      if (localKey(same) === key) { counts.unchanged++; continue; }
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
    if (apartKeys.has(sameApartFromId)) { counts.unchanged++; continue; }
    list.push(toAdd);
    index(toAdd, sameApartFromId);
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
  // The three scans are indexed once (fix loop 2, FX5-17): the local tile icons' files, the files this loop writes, the first task file of a key.
  const presentKeys = new Set();
  for (const id of iconPlan.entries) {
    const d = known.records.get(id);
    if (d && !d.unreadable) presentKeys.add(fileKey(d));
  }
  const writeKeys = new Set();
  const taskFileOf = new Map();
  for (const f of taskFiles) if (!taskFileOf.has(fileKey(f))) taskFileOf.set(fileKey(f), f);
  for (const file of tiles.icons) {
    const key = fileKey(file);
    if (presentKeys.has(key) || writeKeys.has(key)) continue;
    const reuse = taskFileOf.get(key);
    writeKeys.add(key);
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
 * The user's own particle max, the Max that Settings shows (`particlesOf`, v1.3.4): the stored `mp.settings`' `particles.max` when
 * `particles` is an object and `max` a safe integer (clamped), else the value §4.5's seeding gives from classic's keys
 * (`classicRaws`: the raw strings, or `null`, of `hw.particles`, `hw.particlesCount` and `hw.particlesMax`).
 */
export function userParticleMax(localSettings, classicRaws = {}) {
  if (!isObj(localSettings)) throw fail('userParticleMax', 'localSettings must be an object');
  return particlesOf(localSettings, classicRaws).max;
}

const SETTINGS_LEAVES = Object.keys(SETTINGS_FIELDS).filter((n) => n !== 'particles' && n !== 'defaultColor' && n !== 'defaultIconId');
const fileHas = (settings, field) => {
  if (field.startsWith('particles.')) return isObj(settings.particles) && Object.hasOwn(settings.particles, field.slice('particles.'.length));
  return Object.hasOwn(settings, field);
};
const fileValue = (settings, field) => (field.startsWith('particles.') ? settings.particles[field.slice('particles.'.length)] : settings[field]);
const viewValue = (view, field) => (field.startsWith('particles.') ? view.particles[field.slice('particles.'.length)] : view[field]);

/**
 * The particle fields a settings patch writes when any particle leaf changes (v1.3.8, D4-2): the whole snapshot of what the page shows,
 * as `particlesPatch` writes it: every field that is not stored (the seed of classic's keys), every stored field whose stored value
 * differs from the shown one, and every field the change moved. `cur` is `particlesOf`'s view, `moved` the changed leaves by name.
 */
function particleSnapshot(localSettings, cur, moved, clampCount) {
  const p = isObj(localSettings.particles) ? localSettings.particles : {};
  const next = { on: cur.on, count: cur.count, max: cur.max };
  for (const name of Object.keys(moved)) next[name] = moved[name];
  if (clampCount && next.count > next.max) next.count = next.max;
  const fields = {};
  for (const name of ['on', 'count', 'max']) {
    if (!cur.stored[name] || p[name] !== cur[name] || next[name] !== cur[name]) fields[name] = next[name];
  }
  return fields;
}

/**
 * The settings box (§4.13): every leaf field of `SETTINGS_FIELDS` but the two defaults and `particles` itself that the file holds,
 * through `clampSetting`; an unusable value is listed in `invalid`, a `particles.max` above `userMax` in `ignored`, a
 * `particles.count` above the max that results is clamped to it, and a value equal to the one the page shows is no change. The
 * particle leaves are compared with `particlesOf(localSettings, classicRaws)` (v1.3.8, D4-2: what Settings shows, classic's keys
 * seeding what `mp.settings` doesn't store), and when any changes the patch carries the whole particle snapshot, as `particlesPatch` does.
 * Unknown fields of the file are never imported. Returns `{ patch, value, changes: [{ field, value }], ignored, invalid }`.
 */
export function importSettings(localSettings, settings, userMax, classicRaws = {}) {
  if (!isObj(localSettings)) throw fail('importSettings', 'localSettings must be an object');
  if (!isObj(settings)) throw fail('importSettings', 'settings must be an object');
  if (!Number.isSafeInteger(userMax) || userMax < 0) throw fail('importSettings', 'userMax must be a non-negative integer');
  if (!isObj(classicRaws)) throw fail('importSettings', 'classicRaws must be an object');
  const view = settingsView(localSettings);
  const cur = particlesOf(localSettings, classicRaws);
  const changes = [];
  const ignored = [];
  const invalid = [];
  const moved = {};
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
    const isParticle = field.startsWith('particles.');
    if (v === (isParticle ? cur[field.slice('particles.'.length)] : viewValue(view, field))) continue;
    if (isParticle) moved[field.slice('particles.'.length)] = v;
    else setField(acc, field, v);
    changes.push({ field, value: v });
  }
  if (Object.keys(moved).length > 0) {
    const fields = particleSnapshot(localSettings, cur, moved, true);
    for (const name of Object.keys(fields)) setField(acc, `particles.${name}`, fields[name]);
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

/**
 * The other fields of a backup's `mp.settings` (each present and valid by `SETTINGS_FIELDS`; the particle fields one by one) over the local
 * ones. The particle leaves are compared with what the page shows, `particlesOf(localSettings, classicRaws)`, and when any changes the patch
 * carries the whole particle snapshot (v1.3.8, D4-2). `{ patch, value, changes }`.
 */
export function restoreSettings(localSettings, backupSettings, classicRaws = {}) {
  if (!isObj(localSettings)) throw fail('restoreSettings', 'localSettings must be an object');
  if (!isObj(backupSettings)) throw fail('restoreSettings', 'backupSettings must be an object');
  if (!isObj(classicRaws)) throw fail('restoreSettings', 'classicRaws must be an object');
  const view = settingsView(localSettings);
  const cur = particlesOf(localSettings, classicRaws);
  const acc = emptyPatch();
  const changes = [];
  const moved = {};
  for (const field of SETTINGS_LEAVES) {
    if (!fileHas(backupSettings, field)) continue;
    const v = fileValue(backupSettings, field);
    if (!SETTINGS_FIELDS[field].valid(v)) continue;
    const isParticle = field.startsWith('particles.');
    if (v === (isParticle ? cur[field.slice('particles.'.length)] : viewValue(view, field))) continue;
    if (isParticle) moved[field.slice('particles.'.length)] = v;
    else setField(acc, field, v);
    changes.push({ field, value: v });
  }
  if (Object.keys(moved).length > 0) {
    const fields = particleSnapshot(localSettings, cur, moved, false);
    for (const name of Object.keys(fields)) setField(acc, `particles.${name}`, fields[name]);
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

// =====================================================================================================================================
// The actions (items 14 to 21 of the brief): `createIO` and what it holds. Everything below reaches the store through `store.run`'s
// `tx`, the file store the store gives it, `createBackup`, `protectFiles` and `putPlan`/`cleanUp`; it never takes the lock itself.
// =====================================================================================================================================

/** `full` for a quota error, `timeout` for a deadline, `unavailable` for anything else (what a rejected file-store call is called). */
function causeOfError(err) {
  const name = err !== null && typeof err === 'object' ? err.name : undefined;
  if (name === 'QuotaExceededError') return 'full';
  if (name === 'TimeoutError') return 'timeout';
  return 'unavailable';
}

/** `{ status: 'refused', reason: 'not-loaded' | 'closed' }` for a store that can't be asked yet or any more, else `null`. */
function phaseRefusal(store) {
  const phase = store.state().phase;
  if (phase === 'closed') return { status: 'refused', reason: 'closed' };
  if (phase === 'new' || phase === 'loading') return { status: 'refused', reason: 'not-loaded' };
  return null;
}

function printable(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return null;
  }
}

const countObjects = (list) => list.filter(isObj).length;

/**
 * The list the store shows, for a preview: `{ readable, list }`. It is unreadable when the store is read-only `'unreadable'` (a store
 * loaded over an unreadable list shows `raw === null`, one that became unreadable while open shows its last list: both are unreadable
 * here), and then `list` is `null`; otherwise the parse of `store.tasks().raw` (`null` or `''` is `[]`).
 */
function shownList(store) {
  if (store.state().readOnly === 'unreadable') return { readable: false, list: null };
  const verdict = readVerdict(KEYS.tasks, store.tasks().raw);
  if (verdict.state === 'unreadable') return { readable: false, list: null };
  return { readable: true, list: verdict.value };
}

/** `{ state: 'ok' | 'absent' | 'empty' | 'malformed', value, raw }` of a group key's raw string (`value` is `null` for a malformed key). */
function sideOf(key, raw) {
  const verdict = readVerdict(key, raw === undefined ? null : raw);
  if (verdict.state === 'unreadable') return { state: 'malformed', value: null, raw };
  return { state: verdict.state, value: verdict.value, raw };
}
const storeSide = (store, key) => sideOf(key, store.group(key).raw);

const CLASSIC_KEYS = Object.freeze({ sort: 'hw.sort', particles: 'hw.particles', particlesCount: 'hw.particlesCount', particlesMax: 'hw.particlesMax' });

/**
 * The raw strings (or `null`) of classic's four keys that seed the settings (item 12's user's max). A read that throws counts as `null`
 * (the preview's rule), or, with `strict`, throws on (the apply's: it fails `unavailable` with nothing written, since a max read as
 * the default could let a file's max above the user's own be imported; fix loop 1, FX5-6).
 */
function classicRawsOf(get, strict = false) {
  const out = {};
  for (const name of Object.keys(CLASSIC_KEYS)) {
    let v = null;
    try {
      v = get(CLASSIC_KEYS[name]);
    } catch (err) {
      if (strict) throw err;
      v = null;
    }
    out[name] = typeof v === 'string' ? v : null;
  }
  return out;
}

// ---------- Building an export file (items 15 and 16) ----------

/** A copy of the stored settings without the two defaults (they travel in the file's `defaults`). */
function settingsWithoutDefaults(value) {
  const out = {};
  for (const key of Object.keys(value)) if (key !== 'defaultColor' && key !== 'defaultIconId') defineData(out, key, value[key]);
  return out;
}

/** Whether a list, the tiles or the default icon reference a stored file (what an export with files would have to read). */
function referencesFiles(list, tilesSide, settingsSide) {
  for (const t of list) {
    if (!isObj(t)) continue;
    if (isNonEmptyString(t.iconId)) return true;
    if (Array.isArray(t.attachments) && t.attachments.some((a) => isObj(a) && a.id)) return true;
  }
  if (tilesSide.state !== 'malformed' && tilesView(tilesSide.value).icons.length > 0) return true;
  if (settingsSide.state !== 'malformed' && settingsView(settingsSide.value).defaultIconId !== null) return true;
  return false;
}

/** One stored file as data: the record's data URL held in `hold`, or `null` (a missing record); an unreadable one is named in `unreadable`. */
async function exportOneFile(id, readFile, hold, unreadable) {
  const rec = await exportRecord(id, readFile);
  if (rec === null) return null;
  const url = await exportDataURL(rec.blob);
  if (url === null) {
    unreadable.push(importString(rec.name, 'icon'));
    return null;
  }
  return hold.hold(url);
}

/**
 * The text of an export v2 (item 15) as a `Blob`: `{ format, version, app, exportedAt, tasks, tiles, defaults, themes, settings }`, in that
 * key order, 2-space JSON made from parts. `list` is the parsed list, `themes`, `tiles` and `settings` the three group sides (`{ state,
 * value }`); a malformed group's member is left out and its key named in `skipped`. `useFiles` reads the stored files (with
 * `includeAttachments` true); otherwise the markers are written. A read that is down throws `ExportFilesDown` (`isFilesDown`).
 */
async function buildExportFile({ app, now, list, themes, tiles, settings, files, includeAttachments, useFiles }) {
  const hold = exportHold();
  const readFile = (id) => files.get(id);
  const filesOn = includeAttachments && useFiles;
  const { tasks, unreadable } = await exportItems(list, readFile, { includeAttachments, withoutFiles: !useFiles, hold });
  const root = {};
  defineData(root, 'format', EXPORT_FORMAT);
  defineData(root, 'version', EXPORT_VERSION);
  defineData(root, 'app', app);
  defineData(root, 'exportedAt', new Date(now).toISOString());
  defineData(root, 'tasks', tasks);
  const skipped = [];
  if (tiles.state !== 'malformed') {
    const view = tilesView(tiles.value);
    const icons = [];
    if (filesOn) {
      for (const id of view.icons) {
        const held = await exportOneFile(id, readFile, hold, unreadable);
        if (held !== null) icons.push(held);
      }
    }
    defineData(root, 'tiles', { colors: [...view.colors], icons });
  }
  if (settings.state !== 'malformed') {
    const view = settingsView(settings.value);
    let icon = null;
    if (filesOn && view.defaultIconId !== null) icon = await exportOneFile(view.defaultIconId, readFile, hold, unreadable);
    defineData(root, 'defaults', { color: view.defaultColor, icon });
  }
  if (themes.state !== 'malformed') defineData(root, 'themes', themes.value.filter(isObj));
  if (settings.state !== 'malformed') defineData(root, 'settings', settingsWithoutDefaults(settings.value));
  if (themes.state === 'malformed') skipped.push(KEYS.themes);
  if (settings.state === 'malformed') skipped.push(KEYS.settings);
  if (tiles.state === 'malformed') skipped.push(KEYS.tiles);
  const blob = new Blob(hold.parts(root), { type: 'application/json' });
  return { blob, unreadable, skipped };
}

/** Item 15 (`exportData`) past the argument checks. */
async function exportDataIn(ctx, { includeAttachments, withoutFiles, now }) {
  const { store } = ctx;
  const refusal = phaseRefusal(store);
  if (refusal !== null) return refusal;
  const raw = store.tasks().raw;
  if (store.state().readOnly === 'unreadable' && raw === null) return { status: 'refused', reason: 'unreadable' };
  const verdict = readVerdict(KEYS.tasks, raw);
  if (verdict.state === 'unreadable') return { status: 'refused', reason: 'unreadable' };
  const list = verdict.value;
  const themes = storeSide(store, KEYS.themes);
  const tiles = storeSide(store, KEYS.tiles);
  const settings = storeSide(store, KEYS.settings);
  const include = includeAttachments === undefined ? settingsView(settings.state === 'malformed' ? {} : settings.value).includeAttachments : includeAttachments;
  const files = store.fileStore();
  const needsFiles = include && referencesFiles(list, tiles, settings);
  const inputs = { app: ctx.app, now, list, themes, tiles, settings, files, includeAttachments: include };
  if (needsFiles && files === null && !withoutFiles) return { status: 'refused', reason: 'files' };
  let useFiles = include && files !== null;
  let built = null;
  for (;;) {
    try {
      built = await buildExportFile({ ...inputs, useFiles });
      break;
    } catch (err) {
      if (isFilesDown(err) && useFiles) {
        if (!withoutFiles) return { status: 'refused', reason: 'files' };
        useFiles = false;
        continue;
      }
      return { status: 'failed', cause: 'unavailable' };
    }
  }
  return {
    status: 'ok', name: exportFileName(now), blob: built.blob, unreadable: built.unreadable, withoutFiles: include && !useFiles && needsFiles, skipped: built.skipped,
  };
}

// ---------- Reading a backup's blob (items 16, 19: the only readers of one) ----------

/** `{ rec, keys }` (the backup's string-valued keys) or `{ out }`, the result to return (`files`, `missing`, `unreadable-backup`, a failure). */
async function readBackup(ctx, id) {
  const files = ctx.store.fileStore();
  if (files === null) return { out: { status: 'refused', reason: 'files' } };
  let rec;
  try {
    rec = await files.get(id);
  } catch (err) {
    return { out: { status: 'failed', cause: causeOfError(err) } };
  }
  if (rec === null || typeof rec !== 'object' || !isBlob(rec.blob)) return { out: { status: 'refused', reason: 'missing' } };
  let text;
  try {
    text = await readBlobText(rec.blob);
  } catch (err) {
    return { out: { status: 'failed', cause: causeOfError(err) } };
  }
  let doc;
  try {
    doc = parseJSON(text);
  } catch {
    return { out: { status: 'refused', reason: 'unreadable-backup' } };
  }
  if (!isObj(doc) || doc.format !== 'mp-backup' || doc.version !== 1 || !isObj(doc.keys)) return { out: { status: 'refused', reason: 'unreadable-backup' } };
  const keys = {};
  for (const key of Object.keys(doc.keys)) if (typeof doc.keys[key] === 'string') defineData(keys, key, doc.keys[key]);
  return { rec, keys };
}

const BACKUP_NAME_RE = /^todo-backup-[a-z0-9]+-\d{4}-\d{2}-\d{2}\.json$/;

/**
 * The export of a set of stored keys, shared by `exportBackup` (a backup's keys) and `exportPreviewCopy` (the preview copy's): the
 * standard export v2 of `keys`' tasks, themes, tiles and settings with the files `files.get` gives, or §4.12's raw export when `keys`'
 * `hw.tasks` does not parse. `name` is the standard file's name. No new format: a `failed` result carries `unavailable`.
 */
async function exportKeysIn(ctx, keys, files, name, now) {
  const verdict = readVerdict(KEYS.tasks, keys[KEYS.tasks] ?? null);
  if (verdict.state === 'unreadable') {
    // A way out (§4.4): the unreadable `hw.tasks` leaves the browser as §4.12's frozen raw export.
    const raw = rawExportOf((key) => (typeof keys[key] === 'string' ? keys[key] : null), now);
    if (raw === null) return { status: 'failed', cause: 'unavailable' };
    return { status: 'ok', raw: true, name: raw.name, blob: new Blob([raw.text], { type: 'application/json' }) };
  }
  try {
    const built = await buildExportFile({
      app: ctx.app,
      now,
      list: verdict.value,
      themes: sideOf(KEYS.themes, keys[KEYS.themes] ?? null),
      tiles: sideOf(KEYS.tiles, keys[KEYS.tiles] ?? null),
      settings: sideOf(KEYS.settings, keys[KEYS.settings] ?? null),
      files,
      includeAttachments: true,
      useFiles: true,
    });
    return { status: 'ok', raw: false, name, blob: built.blob, unreadable: built.unreadable, withoutFiles: false, skipped: built.skipped };
  } catch {
    return { status: 'failed', cause: 'unavailable' };
  }
}

/** Item 16 (`exportBackup`) past the argument check. */
async function exportBackupIn(ctx, id) {
  const refusal = phaseRefusal(ctx.store);
  if (refusal !== null) return refusal;
  const read = await readBackup(ctx, id);
  if (read.out !== undefined) return read.out;
  const { rec, keys } = read;
  const now = Date.now();
  const parsed = parseBackupId(id);
  const name = typeof rec.name === 'string' && BACKUP_NAME_RE.test(rec.name) ? rec.name : `todo-backup-${parsed.kind}-${localDate(parsed.createdAt)}.json`;
  return exportKeysIn(ctx, keys, ctx.store.fileStore(), name, now);
}

/**
 * v1.3.8 (item 3): the export of the preview copy, seen from real mode (`copy` is db.js's `openPreviewCopy` result). Exactly
 * `exportBackup`'s path over the copy's stored keys, its files read through `copy.get` (the copy's own, then the real store's): the
 * copy's `hw.tasks` and three groups; `todo-preview-copy-YYYY-MM-DD.json`, or §4.12's raw export when its `hw.tasks` does not parse.
 * Writes nothing. `failed` carries a cause; a bad `copy` is a TypeError.
 */
async function exportPreviewCopyIn(ctx, copy) {
  const now = Date.now();
  let entries;
  try {
    entries = await copy.entries();
  } catch (err) {
    return { status: 'failed', cause: causeOfError(err) };
  }
  const keys = {};
  for (const pair of entries) if (Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'string') defineData(keys, pair[0], pair[1]);
  return exportKeysIn(ctx, keys, { get: (fileId) => copy.get(fileId) }, `todo-preview-copy-${localDate(now)}.json`, now);
}

/** Item 16's `backupSummary` past the argument check: the item count of a backup, no file record read, nothing written. */
async function backupSummaryIn(ctx, id) {
  const read = await readBackup(ctx, id);
  if (read.out !== undefined) return read.out;
  const verdict = readVerdict(KEYS.tasks, read.keys[KEYS.tasks] ?? null);
  if (verdict.state === 'unreadable') return { status: 'ok', count: null, tasks: 'unreadable' };
  return { status: 'ok', count: countObjects(verdict.value), tasks: 'ok' };
}

// ---------- Ids of one decision ----------

/** The preview's ids: one distinct placeholder of a real id's length per file object, a counter for task and theme ids. */
function placeholderIds() {
  const map = new Map();
  let f = 0;
  let t = 0;
  let th = 0;
  return {
    fileId(file) {
      if (!map.has(file)) map.set(file, `f_${String(++f).padStart(12, '0')}`);
      return map.get(file);
    },
    taskId: () => `t_${String(++t).padStart(12, '0')}`,
    newThemeId: () => `custom_0_${String(++th).padStart(6, '0')}`,
    map,
  };
}

/** The apply's ids: one fresh file id per file object (chosen on first asking, before any put), and the maker's task and theme ids. */
function chosenIds(ctx) {
  const map = new Map();
  const used = new Set();
  return {
    fileId(file) {
      if (!map.has(file)) {
        let id;
        do id = ctx.ids.newFileId(); while (used.has(id));
        used.add(id);
        map.set(file, id);
      }
      return map.get(file);
    },
    taskId: () => ctx.ids.newTaskId(),
    newThemeId: () => ctx.ids.newThemeId(),
    map,
  };
}

// ---------- The decisions (shared by the preview and the apply) ----------

/** The plain part of the conflict copy of a prepared item (as `mergeList` makes it): the file's keys with the suffixed title. */
function copyPlainOf(P) {
  const fileTitle = P.entries.find(([k]) => k === 'title');
  const title = (fileTitle !== undefined && typeof fileTitle[1] === 'string' ? fileTitle[1] : '') + IMPORTED_SUFFIX;
  return plainPartOf({ ...Object.fromEntries(P.entries.filter(([k]) => !NOT_PLAIN.has(k))), title });
}

/** The bare file ids of an export file's items that item 9 would keep if their records exist: `iconId`s and attachment ids, no data URL beside. */
function bareIdsOf(data) {
  const ids = [];
  const seen = new Set();
  const add = (id) => {
    if (!seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  };
  for (const entry of data.tasks) {
    if (!isObj(entry)) continue;
    if (!isNonEmptyString(entry.iconDataURL) && isFileId(entry.iconId)) add(entry.iconId);
    if (Array.isArray(entry.attachments)) {
      for (const a of entry.attachments) if (isObj(a) && !isNonEmptyString(a.dataURL) && isFileId(a.id)) add(a.id);
    }
  }
  return ids;
}

/** The file ids a plan keeps as bare references (item 9: the prepared items' `ref` entries). */
function keptIdsOf(items) {
  const ids = [];
  const seen = new Set();
  const add = (id) => {
    if (!seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  };
  for (const P of items) {
    if (P.icon !== null && P.icon.type === 'ref') add(P.icon.id);
    for (const a of P.attachments) if (a.type === 'ref') add(a.ref.id);
  }
  return ids;
}

/**
 * The descriptors (item 10) the comparisons may need, read now: local items whose plain part equals a prepared item's or its conflict
 * copy's, the plan's kept references, the local tile icons and the default icon. `{ items: Map(item JSON -> { icon, attachments }), records:
 * Map(file id -> record descriptor | null) }`. A rejected read rejects; bytes that can't be read are marker descriptors.
 */
async function describeLocal(files, prep, list, tilesSide, settingsSide, keptIds) {
  const cache = new Map();
  const readRecord = (id) => files.get(id);
  const wanted = new Set();
  for (const P of prep.items) {
    wanted.add(P.plain);
    wanted.add(copyPlainOf(P));
  }
  // (a local item with a prepared item's id is described too: a marker of the file item keeps the local file it stands for, by alignment)
  const preparedIds = new Set(prep.items.filter((P) => !isFreshId(P)).map((P) => P.id));
  const items = new Map();
  for (const X of list ?? []) {
    if (!isObj(X) || !(wanted.has(plainPartOf(X)) || (typeof X.id === 'string' && preparedIds.has(X.id)))) continue;
    const json = printable(X);
    if (json === null || items.has(json)) continue;
    items.set(json, await describeLocalFiles(X, readRecord, cache));
  }
  const wantedIds = new Set(keptIds);
  if (tilesSide.state !== 'malformed') for (const id of tilesView(tilesSide.value).icons) wantedIds.add(id);
  if (settingsSide.state !== 'malformed') {
    const icon = settingsView(settingsSide.value).defaultIconId;
    if (icon !== null) wantedIds.add(icon);
  }
  for (const id of wantedIds) await recordDescriptor(id, readRecord, cache);
  const records = new Map();
  for (const [id, pending] of cache) records.set(id, await pending);
  return { items, records };
}

/** The descriptors of a freshly read list's items, found by each item's JSON in what the plan described; an item the plan lacks is different. */
function knownFor(known, list) {
  const items = new Map();
  for (const X of list ?? []) {
    if (!isObj(X)) continue;
    const json = printable(X);
    if (json !== null && known.items.has(json)) items.set(X, known.items.get(json));
  }
  return { items, records: known.records };
}

/** The tasks outcome of a mode on a list (`null` when it is unreadable): `{ mode, list, counts, needs, ... }`. */
function decideTasks(prep, known, mode, list, ids) {
  if (mode === 'merge') {
    const out = mergeList(list, prep.items, knownFor(known, list), ids);
    return { mode, list: out.list, counts: out.counts, needs: out.needs, inserted: out.inserted, replaced: out.replaced, changed: out.inserted.length > 0 || out.replaced.length > 0 };
  }
  const out = replaceList(list, prep.items, ids);
  const keptIds = new Set((list ?? []).filter((x) => isObj(x) && holdsInlineData(x) && typeof x.id === 'string').map((x) => x.id));
  const needs = prep.items.filter((P) => !keptIds.has(P.id));
  return { mode, list: out.list, counts: out.counts, needs, keptInline: out.keptInline, skippedInline: out.skippedInline, changed: true };
}

/** The outcomes of the three groups (themes; tiles and the defaults; settings) of the ticked boxes, each on the side it is given. */
function decideGroups(prep, known, boxes, side, ids, taskFiles, userMax, classicRaws = {}) {
  const out = { themes: null, tiles: null, defaults: null, settings: null, settingsPatch: null, settingsValue: null, files: [] };
  if (boxes.themes && prep.themes !== null && side.themes.state !== 'malformed') {
    out.themes = importThemes(side.themes.value, prep.themes.list, { newThemeId: ids.newThemeId });
  }
  if (boxes.tiles && prep.tiles !== null && side.tiles.state !== 'malformed') {
    out.tiles = importTiles(side.tiles.value, prep.tiles, known, ids, taskFiles);
  }
  const settingsOk = side.settings.state !== 'malformed';
  if (boxes.tiles && prep.defaults !== null && settingsOk) {
    const reusable = out.tiles === null ? taskFiles : [...taskFiles, ...out.tiles.files];
    out.defaults = importDefaults(side.settings.value, prep.defaults, known, ids, reusable);
  }
  if (boxes.settings && prep.settings !== null && settingsOk) out.settings = importSettings(side.settings.value, prep.settings, userMax, classicRaws);
  const patch = combineSettingsPatches(out.defaults === null ? null : out.defaults.patch, out.settings === null ? null : out.settings.patch);
  out.settingsPatch = patch;
  out.settingsValue = patch === null ? null : settingsAfter(side.settings.value, patch);
  const seen = new Set();
  for (const f of [...(out.tiles === null ? [] : out.tiles.files), ...(out.defaults === null ? [] : out.defaults.files)]) {
    if (!seen.has(f)) {
      seen.add(f);
      out.files.push(f);
    }
  }
  return out;
}

const uniqueFiles = (...lists) => {
  const seen = new Set();
  const out = [];
  for (const list of lists) {
    for (const f of list) {
      if (!seen.has(f)) {
        seen.add(f);
        out.push(f);
      }
    }
  }
  return out;
};
const bytesOf = (files) => files.reduce((n, f) => n + f.blob.size, 0);

/** The size guard of item 17 step 7 for one mode: `{ tasksOk, filesOk }` (an unprintable list is not ok; an unavailable estimate skips the file check). */
function sizeGuard(list, files, estimate) {
  const text = list === null ? '' : printable(list);
  const tasksOk = text !== null && text.length <= TASKS_SIZE_LIMIT;
  const filesOk = estimate.status !== 'ok' || bytesOf(files) <= estimate.quota - estimate.usage;
  return { tasksOk, filesOk };
}

/**
 * The size guard of the group keys (fix loop 1, FX5-9): `{ themes, tiles, settings }` booleans, each true when the group's next value is
 * `null` (nothing is written) or prints within `GROUP_SIZE_LIMIT`. `values` holds the next value of each key (`null` for none).
 */
function groupSizeGuard(values) {
  const ok = (value) => {
    if (value === null || value === undefined) return true;
    const text = printable(value);
    return text !== null && text.length <= GROUP_SIZE_LIMIT;
  };
  return { themes: ok(values.themes), tiles: ok(values.tiles), settings: ok(values.settings) };
}

/** The first group of a guard that is over the limit, in the order the groups are written, or `null`. */
const overLimitGroup = (guard) => ['themes', 'tiles', 'settings'].find((name) => !guard[name]) ?? null;

/** The next values of the import's group keys, for `groupSizeGuard`. */
const importGroupValues = (groups) => ({
  themes: groups.themes === null ? null : groups.themes.value,
  tiles: groups.tiles === null ? null : groups.tiles.value,
  settings: groups.settingsValue,
});

function freezeDeep(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const key of Object.keys(value)) freezeDeep(value[key]);
  return Object.freeze(value);
}

// ---------- previewImport (item 17) ----------

/** The group part of a preview (item 17): the outcomes of every group as if its box were ticked. */
function groupsPreview(prep, side, out) {
  const themes = {
    inFile: prep.themes !== null,
    state: side.themes.state,
    added: out.themes === null ? 0 : out.themes.counts.added,
    copies: out.themes === null ? 0 : out.themes.counts.copies,
    unchanged: out.themes === null ? 0 : out.themes.counts.unchanged,
    invalid: prep.themes === null ? 0 : prep.themes.invalid,
  };
  const tiles = {
    inFile: prep.tiles !== null || prep.defaults !== null,
    state: side.tiles.state,
    colorsAdded: out.tiles === null ? 0 : out.tiles.counts.colorsAdded,
    iconsAdded: out.tiles === null ? 0 : out.tiles.counts.iconsAdded,
    invalid: prep.tiles === null ? 0 : prep.tiles.invalid,
    kept: out.tiles === null ? [] : out.tiles.kept,
    defaults: out.defaults === null ? [] : out.defaults.changes,
  };
  const settings = {
    inFile: prep.settings !== null,
    state: side.settings.state,
    changes: out.settings === null ? [] : out.settings.changes,
    ignored: out.settings === null ? [] : out.settings.ignored,
    invalid: out.settings === null ? [] : out.settings.invalid,
  };
  return { themes, tiles, settings };
}

async function previewImportIn(ctx, text) {
  const { store } = ctx;
  if (typeof text !== 'string') throw fail('previewImport', 'text must be a string');
  const refusal = phaseRefusal(store);
  if (refusal !== null) return refusal;
  const st = store.state();
  const files = store.fileStore();
  if (st.files !== 'available' || files === null) return { status: 'refused', reason: 'files', cause: st.filesCause };
  const recognized = recognizeFile(text);
  if (!recognized.ok) return { status: 'refused', reason: recognized.reason };
  const { data, shape } = recognized;
  const recordExists = new Set();
  for (const id of bareIdsOf(data)) {
    try {
      const rec = await files.get(id);
      if (rec !== null && typeof rec === 'object' && isBlob(rec.blob)) recordExists.add(id);
    } catch (err) {
      return { status: 'failed', cause: causeOfError(err) };
    }
  }
  let prep;
  try {
    prep = await prepareImport(data, { recordExists, newTaskId: ctx.ids.newTaskId });
  } catch (err) {
    if (err instanceof TypeError) throw err;
    return { status: 'failed', cause: 'unavailable' };
  }
  if (!prep.ok) return { status: 'refused', reason: prep.reason, at: prep.at };
  const keptIds = keptIdsOf(prep.items);
  const local = shownList(store);
  const side = { themes: storeSide(store, KEYS.themes), tiles: storeSide(store, KEYS.tiles), settings: storeSide(store, KEYS.settings) };
  const classicRaws = classicRawsOf((k) => ctx.local.get(k));
  let known;
  try {
    known = await describeLocal(store.fileStore(), prep, local.list, side.tiles, side.settings, keptIds);
  } catch (err) {
    if (err instanceof TypeError) throw err;
    return { status: 'failed', cause: causeOfError(err) };
  }
  const estimate = await ctx.storage().estimate();
  const ids = placeholderIds();
  const all = { themes: true, tiles: true, settings: true };
  const userMax = userParticleMax(side.settings.state === 'malformed' ? {} : side.settings.value, classicRaws);
  const merge = local.readable ? decideTasks(prep, known, 'merge', local.list, ids) : null;
  const replace = decideTasks(prep, known, 'replace', local.list, ids);
  const groupsOf = (tasks) => decideGroups(prep, known, all, side, ids, tasks === null ? [] : filesOfPrepared(tasks.needs), userMax, classicRaws);
  const mergeGroups = merge === null ? null : groupsOf(merge);
  const replaceGroups = groupsOf(replace);
  const modePreview = (tasks, groups) => {
    const taskFiles = filesOfPrepared(tasks.needs);
    const all2 = uniqueFiles(taskFiles, groups.files);
    const guard = sizeGuard(tasks.list, all2, estimate);
    const groupsOk = groupSizeGuard(importGroupValues(groups));
    // (`sizeOk` is what an apply with every box ticked would pass; `groupsOk` says which group key is over `GROUP_SIZE_LIMIT`)
    return { files: { count: all2.length, bytes: bytesOf(all2) }, sizeOk: guard.tasksOk && guard.filesOk && overLimitGroup(groupsOk) === null, groupsOk };
  };
  const mergePart = merge === null ? null : { counts: merge.counts, ...modePreview(merge, mergeGroups) };
  const replaceMode = modePreview(replace, replaceGroups);
  const replacePart = { count: replace.counts.written, keptInline: replace.keptInline, skippedInline: replace.skippedInline, ...replaceMode };
  const preview = freezeDeep({
    shape,
    app: shape === 'v2' && typeof data.app === 'string' ? data.app : null,
    exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : null,
    markers: prep.markers,
    invalid: prep.invalid,
    merge: mergePart,
    replace: replacePart,
    local: { readable: local.readable, count: local.list === null ? 0 : countObjects(local.list) },
    groups: groupsPreview(prep, side, merge === null ? replaceGroups : mergeGroups),
  });
  const plan = Object.freeze({ kind: 'import', shape, prepared: prep, keptIds: Object.freeze(keptIds), known });
  ctx.plans.add(plan);
  return { status: 'ok', plan, preview };
}

// ---------- applyImport (item 18) ----------

/** The raw strings of a ticked group's keys that the file holds a member for (item 18 step 3), by group. */
function groupKeysOf(prep, boxes) {
  const keys = [];
  if (boxes.themes && prep.themes !== null) keys.push({ group: 'themes', key: KEYS.themes });
  if (boxes.tiles && prep.tiles !== null) keys.push({ group: 'tiles', key: KEYS.tiles });
  if (boxes.tiles && prep.defaults !== null) keys.push({ group: 'tiles', key: KEYS.settings });
  if (boxes.settings && prep.settings !== null) keys.push({ group: 'settings', key: KEYS.settings });
  return keys;
}

const failedResult = (stage, cause, extra = {}) => ({ status: 'failed', stage, cause, ...extra });

/** What a group write left, for the result and the Undo: the store's result of `tx.patchKey` and the string the apply recorded. */
function groupRecord(res, c, key, group, before) {
  if (res.status === 'written' && typeof c.written === 'string') return { key, group, before, written: c.written };
  return null;
}

/** One group's `patchKey` in the apply's step 7: `{ res, rec }`; a throw that isn't a wiring bug (a `ReadOnlyError`) is a failed write. */
async function writeGroup(tx, key, group, apply) {
  let before = null;
  let res;
  try {
    before = tx.env.local.get(key);
    res = await tx.patchKey(key, (value, ctx2) => {
      const out = apply(value, ctx2);
      if (out === null || out === undefined) return null;
      const written = printable(out);
      if (written === null) return null;
      ctx2.written = written;
      return out;
    });
  } catch (err) {
    if (err instanceof ReadOnlyError) throw err;
    return { res: { status: 'failed', cause: 'unavailable' }, rec: null, c: {} };
  }
  const c = res.ctx === undefined ? {} : res.ctx;
  return { res, rec: groupRecord(res, c, key, group, before), c };
}

const groupStatus = (res) => (res.status === 'refused' ? 'failed' : res.status);
const groupCause = (res) => (res.status === 'refused' ? res.reason : res.cause);

async function importInLock(ctx, tx, plan, mode, boxes, estimate, cleanups) {
  const files = tx.env.files;
  const localAdapter = tx.env.local;
  const prep = plan.prepared;
  const known = plan.known;

  // Step 3: one synchronous step: the list, every ticked group's key (and its verdict) and classic's four keys.
  const wanted = groupKeysOf(prep, boxes);
  const side = {
    themes: { state: 'skip', value: null }, tiles: { state: 'skip', value: null }, settings: { state: 'skip', value: null },
  };
  let R;
  let classicRaws = null;
  try {
    R = tx.readTasks();
    for (const { group, key } of wanted) {
      const s = sideOf(key, localAdapter.get(key));
      if (s.state === 'malformed') return { status: 'refused', reason: 'malformed', key };
      side[key === KEYS.settings ? 'settings' : group] = s;
    }
    if (boxes.settings && prep.settings !== null) classicRaws = classicRawsOf((k) => localAdapter.get(k), true);
  } catch (err) {
    if (err instanceof ReadOnlyError) throw err;
    return { status: 'failed', cause: 'unavailable' };
  }
  const readable = R.verdict.state !== 'unreadable';
  if (mode === 'merge' && !readable) return { status: 'refused', reason: 'read-only', why: 'unreadable' };
  const settingsValueNow = side.settings.state === 'skip' ? {} : side.settings.value;
  // a group side that was not read is only ever used by the outcomes of a ticked group whose key was read
  for (const name of ['themes', 'tiles', 'settings']) {
    if (side[name].state === 'skip') side[name] = { state: 'ok', value: name === 'themes' ? [] : {} };
  }
  const userMax = classicRaws === null ? 0 : userParticleMax(settingsValueNow, classicRaws);
  const ids = chosenIds(ctx);
  const list = readable ? R.verdict.value : null;
  const tasks = decideTasks(prep, known, mode, list, ids);
  const taskFiles = filesOfPrepared(tasks.needs);
  const groups = decideGroups(prep, known, boxes, side, ids, taskFiles, userMax, classicRaws ?? {});
  const putFiles = uniqueFiles(taskFiles, groups.files);
  let tasksChanged = tasks.changed;
  if (mode === 'replace') {
    if (!readable) tasksChanged = true;
    else if (tasks.list.length === 0 && (R.raw === null || R.raw === '')) tasksChanged = false;
    else tasksChanged = printable(tasks.list) !== R.raw;
  }
  const groupsChanged = groups.themes !== null && groups.themes.value !== null
    || groups.tiles !== null && groups.tiles.value !== null
    || groups.settingsValue !== null;
  if (!tasksChanged && !groupsChanged) return { status: 'noop', counts: tasks.counts };
  if (tasksChanged) {
    const guard = sizeGuard(tasks.list, [], estimate);
    if (!guard.tasksOk) return { status: 'refused', reason: 'size', what: 'tasks' };
  }
  if (!sizeGuard(null, putFiles, estimate).filesOk) return { status: 'refused', reason: 'size', what: 'files' };
  const overGroup = overLimitGroup(groupSizeGuard(importGroupValues(groups)));
  if (overGroup !== null) return { status: 'refused', reason: 'size', what: overGroup };

  // The kept references are protected, then checked again, before the backup.
  if (plan.keptIds.length > 0) {
    const protectedNow = protectFiles(tx.held, tx.env, plan.keptIds);
    if (protectedNow.status === 'failed') return { status: 'failed', cause: 'protect' };
    const missing = [];
    for (const id of plan.keptIds) {
      let rec;
      try {
        rec = await files.get(id);
      } catch (err) {
        return { status: 'failed', cause: causeOfError(err) };
      }
      if (!isHeld(tx.held)) return { status: 'failed', cause: 'lock' };
      if (rec === null || rec === undefined || typeof rec !== 'object' || !isBlob(rec.blob)) missing.push(id);
    }
    if (missing.length > 0) return { status: 'refused', reason: 'stale-plan', ids: missing };
  }

  // Step 4: the preimport backup (the hard gate).
  const backup = await createBackup(tx.held, tx.env, { kind: 'preimport', app: ctx.app, build: ctx.build });
  if (backup.status !== 'written') return failedResult('backup', backupCause(backup));
  const backupId = backup.id;
  if (!isHeld(tx.held)) return failedResult('backup', 'lock', { backupId });

  // Step 5: the puts, every id chosen before the first one.
  const putIds = putFiles.map((f) => ids.fileId(f));
  if (putFiles.length > 0) {
    const put = await putPlan(files, putFiles.map((f) => ({ blob: f.blob, name: f.name, type: f.type })), putIds, {
      mayContinue: () => isHeld(tx.held),
      collect: cleanups,
    });
    if (!put.ok) return failedResult('put', put.cause === null ? 'lock' : put.cause, { backupId });
    if (!isHeld(tx.held)) {
      cleanups.push(...cleanUp(files, putIds));
      return failedResult('put', 'lock', { backupId });
    }
  }
  const dropPuts = () => cleanups.push(...cleanUp(files, putIds));

  // Step 6: the commit.
  const undo = { tasks: null, keys: [] };
  let tasksResult = { status: 'noop', counts: tasks.counts };
  let writtenList = null;
  let skippedChanged = 0;
  if (!tasksChanged) {
    // nothing to write for the list (only groups change)
  } else if (mode === 'merge') {
    const putSet = new Set(putFiles);
    const res = await tx.patchTasks((current, c) => {
      let items = prep.items;
      for (;;) {
        const lacking = new Set();
        const idsNow = {
          taskId: ids.taskId,
          fileId: (file) => {
            if (!putSet.has(file)) {
              lacking.add(file);
              return 'f_0';
            }
            return ids.fileId(file);
          },
        };
        const out = mergeList(current, items, knownFor(known, current), idsNow);
        if (lacking.size === 0) {
          c.merge = out;
          c.skippedChanged = skippedChanged;
          return out.inserted.length > 0 || out.replaced.length > 0 ? out.list : null;
        }
        const before = items.length;
        items = items.filter((P) => !P.files.some((f) => lacking.has(f)));
        skippedChanged += before - items.length;
      }
    });
    if (res.status === 'refused' || res.status === 'failed') {
      dropPuts();
      const { ctx: dropped, ...rest } = res;
      return { ...rest, status: res.status, stage: 'commit', backupId };
    }
    if (!isHeld(tx.held)) {
      dropPuts();
      return failedResult('commit', 'lock', { backupId });
    }
    const merged = res.ctx.merge;
    if (res.status === 'written') {
      writtenList = merged.list;
      undo.tasks = { type: 'merge', inserted: merged.inserted, replaced: merged.replaced };
      tasksResult = { status: 'written', counts: { ...merged.counts, skippedChanged } };
      if (res.queue !== undefined) tasksResult.queue = res.queue;
    } else {
      tasksResult = { status: 'noop', counts: merged === undefined ? tasks.counts : { ...merged.counts, skippedChanged } };
    }
  } else {
    if (readable) {
      const settle = await tx.patchTasks(() => null);
      if (settle.status === 'refused' || settle.status === 'failed') {
        dropPuts();
        const { ctx: dropped, ...rest } = settle;
        return { ...rest, status: settle.status, stage: 'commit', backupId };
      }
      if (!isHeld(tx.held)) {
        dropPuts();
        return failedResult('commit', 'lock', { backupId });
      }
    }
    let R2;
    try {
      R2 = tx.readTasks();
    } catch (err) {
      if (err instanceof ReadOnlyError) throw err;
      dropPuts();
      return failedResult('commit', 'unavailable', { backupId });
    }
    if (R2.raw !== R.raw) {
      dropPuts();
      return { status: 'refused', reason: 'changed', stage: 'commit', backupId };
    }
    const rep = replaceList(R2.verdict.state === 'unreadable' ? null : R2.verdict.value, prep.items, ids);
    const res = tx.replaceTasks(rep.list);
    if (res.status === 'refused' || res.status === 'failed') {
      dropPuts();
      const { ctx: dropped, ...rest } = res;
      return { ...rest, status: res.status, stage: 'commit', backupId };
    }
    writtenList = rep.list;
    undo.tasks = { type: 'replace', before: R2.raw };
    tasksResult = { status: 'written', counts: { ...rep.counts } };
    if (res.queue !== undefined) tasksResult.queue = res.queue;
  }

  // Step 7: the groups, in §4.4's order (themes, mp.tiles, mp.settings); each is independent of the others.
  const failed = [];
  const putSet2 = new Set(putFiles);
  const putIdOf = (file) => (putSet2.has(file) ? ids.map.get(file) : undefined);
  const groupResults = {
    themes: { status: boxes.themes ? (prep.themes === null ? 'not-in-file' : 'noop') : 'off' },
    tiles: { status: boxes.tiles ? (prep.tiles === null && prep.defaults === null ? 'not-in-file' : 'noop') : 'off' },
    settings: { status: boxes.settings ? (prep.settings === null ? 'not-in-file' : 'noop') : 'off' },
  };
  const noteGroup = (name, key, written) => {
    const g = groupResults[name];
    if (written.res.status === 'written') {
      if (g.status !== 'failed') g.status = 'written';
      if (written.rec !== null) undo.keys.push(written.rec);
    } else if (written.res.status === 'failed' || written.res.status === 'refused') {
      g.status = 'failed';
      if (g.cause === undefined) g.cause = groupCause(written.res);
      failed.push({ group: name, key, cause: groupCause(written.res) });
    }
  };
  const idsFor = (c) => ({
    taskId: ids.taskId,
    newThemeId: ids.newThemeId,
    fileId(file) {
      const id = putIdOf(file);
      if (id === undefined) {
        c.missing = true;
        return `f_${String(c.dummy = (c.dummy ?? 0) + 1).padStart(12, '0')}`;
      }
      return id;
    },
  });
  const checkAlive = () => isHeld(tx.held);
  let tilesWritten = [];
  if (groups.themes !== null && groups.themes.value !== null) {
    const w = await writeGroup(tx, KEYS.themes, 'themes', (value) => importThemes(value, prep.themes.list, { newThemeId: ids.newThemeId }).value);
    noteGroup('themes', KEYS.themes, w);
    if (!checkAlive()) return lateResult();
  }
  if (groups.tiles !== null && groups.tiles.value !== null) {
    const w = await writeGroup(tx, KEYS.tiles, 'tiles', (value, c2) => {
      const idsG = idsFor(c2);
      const o = importTiles(value, prep.tiles, known, idsG, taskFiles);
      if (c2.missing === true) return null;
      c2.kept = o.kept;
      tilesWritten = o.files;
      return o.value;
    });
    noteGroup('tiles', KEYS.tiles, w);
    if (w.c.kept !== undefined && w.c.kept.length > 0) groupResults.tiles.kept = w.c.kept;
    if (!checkAlive()) return lateResult();
  } else if (groups.tiles !== null && groups.tiles.kept.length > 0) {
    groupResults.tiles.kept = groups.tiles.kept;
  }
  if (groups.settingsPatch !== null) {
    const w = await writeGroup(tx, KEYS.settings, 'settings', (value, c2) => {
      const idsG = idsFor(c2);
      const reusable = [...taskFiles, ...tilesWritten];
      const d = boxes.tiles && prep.defaults !== null ? importDefaults(value, prep.defaults, known, idsG, reusable) : null;
      const sOut = boxes.settings && prep.settings !== null ? importSettings(value, prep.settings, userParticleMax(value, classicRaws ?? {}), classicRaws ?? {}) : null;
      if (c2.missing === true) return null;
      const patch = combineSettingsPatches(d === null ? null : d.patch, sOut === null ? null : sOut.patch);
      return settingsAfter(value, patch);
    });
    const viaTiles = boxes.tiles && prep.defaults !== null && groups.defaults !== null && groups.defaults.patch !== null;
    const viaSettings = boxes.settings && prep.settings !== null && groups.settings !== null && groups.settings.patch !== null;
    // one write serves both boxes; its record is kept once (for the Undo)
    if (viaSettings) noteGroup('settings', KEYS.settings, w);
    if (viaTiles) noteGroup('tiles', KEYS.settings, viaSettings ? { res: w.res, rec: null } : w);
    if (!checkAlive()) return lateResult();
  }
  /** Starts the clean-up of the records this call put that nothing it wrote references (the list it wrote, a group it wrote). */
  function dropUnreferencedPuts() {
    const referenced = new Set();
    if (writtenList !== null) for (const id of scanFileIds(printable(writtenList))) referenced.add(id);
    for (const rec of undo.keys) for (const id of scanFileIds(rec.written)) referenced.add(id);
    const unused = putIds.filter((id) => !referenced.has(id));
    if (unused.length > 0) cleanups.push(...cleanUp(files, unused));
  }
  // Defensive (never reached today: a token is live for the whole callback, and a closed store answers `closed` through `tx.*` instead):
  // when the lock is gone after a write, the list that was written may reference puts, so only the records it doesn't reference go.
  function lateResult() {
    dropUnreferencedPuts();
    return failedResult('commit', 'lock', { backupId });
  }

  // Step 8: the records this call put that nothing it wrote references go, at once, in the lock, never awaited there.
  dropUnreferencedPuts();

  // Step 9: the result.
  const anyWritten = tasksResult.status === 'written' || undo.keys.length > 0;
  let status;
  if (failed.length === 0) status = anyWritten ? 'written' : 'noop';
  else status = anyWritten ? 'partial' : 'failed';
  const result = { status, mode, backupId, tasks: tasksResult, groups: groupResults, failed };
  if (status === 'failed') result.stage = 'commit';
  if (anyWritten) result.undo = makeRecord(ctx, { kind: 'import', mode, backupId, tasks: undo.tasks, keys: undo.keys, activeTheme: null });
  return result;
}

/** An undo record: frozen and branded; its fields are the values the action read in its own hold (item 21). */
function makeRecord(ctx, fields) {
  const record = Object.freeze({ ...fields, tasks: fields.tasks === null ? null : Object.freeze(fields.tasks), keys: Object.freeze(fields.keys.map((k) => Object.freeze(k))) });
  ctx.records.add(record);
  return record;
}

async function applyImportIn(ctx, plan, mode, boxes) {
  const cleanups = [];
  let result;
  let settled = [];
  try {
    const estimate = await ctx.storage().estimate();
    result = await ctx.store.run('import', (tx) => importInLock(ctx, tx, plan, mode, boxes, estimate, cleanups), {
      kind: 'import', needsFiles: true, allowUnreadable: mode === 'replace', counted: false,
    });
  } finally {
    // (a clean-up promise never rejects)
    settled = await Promise.all(cleanups);
  }
  return { ...result, cleanups: { started: settled.length, failed: settled.filter((ok) => !ok).length } };
}

// ---------- undo (item 21) ----------

/** The tasks part of an Undo after a Merge: the inverse patches in one `patchTasks` (item 21). */
async function undoMergedTasks(tx, t, now, kept) {
  const res = await tx.patchTasks((list, c) => {
    const out = list.slice();
    const keptHere = [];
    let touched = false;
    const firstWith = (id) => list.find((x) => isObj(x) && x.id === id);
    for (const ins of t.inserted) {
      const X = firstWith(ins.id);
      if (X === undefined) { keptHere.push({ id: ins.id, why: 'gone' }); continue; }
      if (printable(X) !== ins.json) { keptHere.push({ id: ins.id, why: 'changed' }); continue; }
      out.splice(out.indexOf(X), 1);
      touched = true;
    }
    for (const rep of t.replaced) {
      const X = firstWith(rep.id);
      if (X === undefined) { keptHere.push({ id: rep.id, why: 'gone' }); continue; }
      if (printable(X) !== rep.after) { keptHere.push({ id: rep.id, why: 'changed' }); continue; }
      try {
        out[out.indexOf(X)] = patchItem(parseJSON(rep.before), { updatedAt: now });
        touched = true;
      } catch {
        keptHere.push({ id: rep.id, why: 'changed' });
      }
    }
    c.kept = keptHere;
    return touched ? out : null;
  });
  if (res.ctx !== undefined && Array.isArray(res.ctx.kept)) for (const k of res.ctx.kept) kept.push(k);
  if (res.status === 'refused') return { status: 'failed', cause: res.reason };
  const part = { status: res.status };
  if (res.cause !== undefined) part.cause = res.cause;
  if (res.queue !== undefined) part.queue = res.queue;
  return part;
}

/** The tasks part of an Undo after a Replace or a restore: the list as it was, in one `replaceTasks` after the read loop (item 21). */
async function undoReplacedTasks(tx, t) {
  const verdict = readVerdict(KEYS.tasks, t.before);
  if (verdict.state === 'unreadable') return { status: 'skipped', reason: 'unreadable' };
  const settle = await tx.patchTasks(() => null);
  if (settle.status === 'refused') return { status: 'failed', cause: settle.reason };
  if (settle.status === 'failed') return { status: 'failed', cause: settle.cause };
  if (!isHeld(tx.held)) return { status: 'failed', cause: 'lock' };
  let current;
  try {
    current = tx.readTasks();
  } catch (err) {
    if (err instanceof ReadOnlyError) throw err;
    return { status: 'failed', cause: 'unavailable' };
  }
  if (current.raw === t.before || ((current.raw === null || current.raw === '') && verdict.value.length === 0 && (t.before === null || t.before === ''))) return { status: 'noop' };
  const res = tx.replaceTasks(verdict.value);
  if (res.status === 'refused') return { status: 'failed', cause: res.reason };
  const part = { status: res.status };
  if (res.cause !== undefined) part.cause = res.cause;
  if (res.queue !== undefined) part.queue = res.queue;
  return part;
}

/**
 * Item 21 in the lock: the tasks (inverse patches after a Merge, the string before after a Replace or a restore), the active theme and
 * each group key the action wrote, in reverse order, each by compare-and-swap on the raw string it wrote. Shared by an import's record and
 * a restore's (`undoRestoreIn` calls it): `{ status, tasks, groups, kept }`.
 */
async function undoRecordIn(ctx, record, tx) {
  const now = Date.now();
  const kept = [];
  let tasks = { status: 'noop' };
  if (record.tasks !== null) {
    tasks = record.tasks.type === 'merge' ? await undoMergedTasks(tx, record.tasks, now, kept) : await undoReplacedTasks(tx, record.tasks);
    if (!isHeld(tx.held)) return { status: tasks.status === 'written' ? 'partial' : 'failed', tasks, groups: {}, kept };
  }
  const groups = {};
  if (record.activeTheme !== null) {
    const t = record.activeTheme;
    let part;
    try {
      if (tx.env.local.get(KEYS.activeTheme) !== t.written) {
        part = { status: 'noop' };
        kept.push({ group: 'activeTheme', key: KEYS.activeTheme, why: 'changed' });
      } else {
        const res = tx.setActiveTheme(t.before, { restore: true });
        part = { status: res.status };
        if (res.cause !== undefined) part.cause = res.cause;
      }
    } catch (err) {
      if (err instanceof ReadOnlyError) throw err;
      part = { status: 'failed', cause: 'unavailable' };
    }
    groups.activeTheme = part;
  }
  for (const k of [...record.keys].reverse()) {
    let res;
    try {
      res = await tx.patchKey(k.key, (value, c2) => {
        if (tx.env.local.get(k.key) !== k.written) return null;
        const before = readVerdict(k.key, k.before);
        if (before.state === 'unreadable') return null;
        c2.restoredAs = before.state === 'ok' ? 'value' : 'empty';
        return before.value;
      });
    } catch (err) {
      if (err instanceof ReadOnlyError) throw err;
      res = { status: 'failed', cause: 'unavailable', ctx: {} };
    }
    const c = res.ctx === undefined ? {} : res.ctx;
    const part = {};
    if (res.status === 'written') {
      part.status = 'written';
      part.restoredAs = c.restoredAs;
    } else if (res.status === 'noop' || (res.status === 'refused' && res.reason === 'malformed')) {
      part.status = 'noop';
      kept.push({ group: k.group, key: k.key, why: 'changed' });
    } else {
      part.status = 'failed';
      part.cause = res.status === 'refused' ? res.reason : res.cause;
    }
    groups[k.group] = part;
    if (!isHeld(tx.held)) break;
  }
  const parts = [tasks, ...Object.values(groups)];
  const anyWritten = parts.some((p) => p.status === 'written');
  const anyFailed = parts.some((p) => p.status === 'failed');
  let status = 'noop';
  if (anyFailed) status = anyWritten ? 'partial' : 'failed';
  else if (anyWritten) status = 'written';
  return { status, tasks, groups, kept };
}

/** The Undo of an import's record (item 21): `undoRecordIn` over the record the import kept. */
function undoImportIn(ctx, record, tx) {
  return undoRecordIn(ctx, record, tx);
}

async function undoIn(ctx, record) {
  if (ctx.spent.has(record)) return { status: 'refused', reason: 'done' };
  const res = await ctx.store.run('undo', (tx) => (record.kind === 'restore' ? undoRestoreIn(ctx, record, tx) : undoImportIn(ctx, record, tx)), {
    kind: record.kind, needsFiles: false, counted: false,
  });
  if (res.status === 'written' || res.status === 'partial') ctx.spent.add(record);
  return res;
}

// ---------- Restore (items 19 and 20; the seam's three functions) ----------

/** A backup group key's side: `usable` for the empty value or a value of the key's type (an absent or unreadable key contributes nothing). */
function backupSide(keys, key) {
  const s = sideOf(key, keys[key] ?? null);
  return { state: s.state, usable: s.state === 'ok' || s.state === 'empty', malformed: s.state === 'malformed', value: s.state === 'malformed' ? null : s.value };
}

/** The file ids an item references (a file-id `iconId`, each attachment `id` that is a file id), for the missing-files list. */
function refsOfItem(item) {
  const ids = [];
  if (isFileId(item.iconId)) ids.push(item.iconId);
  if (Array.isArray(item.attachments)) for (const a of item.attachments) if (isObj(a) && isFileId(a.id)) ids.push(a.id);
  return ids;
}

/** §4.9: the backup's active theme comes back only when it is a string of 1 to 200 characters naming a preset or a theme of `themes`. */
function activeThemeToRestore(raw, themes) {
  if (typeof raw !== 'string' || raw.length < 1 || raw.length > 200) return null;
  if (PRESET_THEME_IDS.includes(raw)) return raw;
  if (Array.isArray(themes) && themes.some((t) => isObj(t) && t.id === raw)) return raw;
  return null;
}

/** The counts of item 19 by content: local items the backup lacks or holds differently, backup items no local item has. */
function changeCounts(localList, backupList) {
  const byId = new Map();
  const backupJson = new Set();
  for (const x of backupList) {
    if (!isObj(x)) continue;
    const json = printable(x);
    if (json !== null) backupJson.add(json);
    if (typeof x.id === 'string' && !byId.has(x.id)) byId.set(x.id, json);
  }
  const localIds = new Set();
  const localJson = new Set();
  let changedSince = 0;
  for (const x of localList ?? []) {
    if (!isObj(x)) continue;
    const json = printable(x);
    if (json !== null) localJson.add(json);
    if (typeof x.id === 'string') {
      localIds.add(x.id);
      if (!byId.has(x.id) || byId.get(x.id) !== json) changedSince++;
    } else if (json === null || !backupJson.has(json)) {
      changedSince++;
    }
  }
  let comeBack = 0;
  for (const x of backupList) {
    if (!isObj(x)) continue;
    if (typeof x.id === 'string' ? !localIds.has(x.id) : !localJson.has(printable(x))) comeBack++;
  }
  return { changedSince, comeBack };
}

/** The tasks outcome of a restore on a list (`null`: unreadable): which backup entries are written, which moves they need, the kept local inline items. */
function decideRestoreTasks(plan, list) {
  const kept = (list ?? []).filter((x) => isObj(x) && holdsInlineData(x));
  const keptIds = new Set(kept.map((x) => x.id).filter((id) => typeof id === 'string'));
  const indexes = [];
  let skippedInline = 0;
  plan.items.forEach((entry, i) => {
    if (isObj(entry) && typeof entry.id === 'string' && keptIds.has(entry.id)) skippedInline++;
    else indexes.push(i);
  });
  const moves = indexes.filter((i) => {
    const p = plan.inlinePlans.get(i);
    return p !== undefined && p.ok && p.plan.length > 0;
  });
  return { kept, indexes, moves, skippedInline, counts: { written: indexes.length, keptInline: kept.length, skippedInline } };
}

/** The list a restore writes: the backup's entries that are not left out (a moved item as `casPatch` made it), then the kept local inline items. */
function restoreListOf(plan, tasks, patched) {
  const out = tasks.indexes.map((i) => (patched.has(i) ? patched.get(i) : plan.items[i]));
  for (const item of tasks.kept) out.push(item);
  return out;
}

/** The outcomes of the three groups of the ticked boxes on the local sides given (a side that is `malformed` is never touched). */
function decideRestoreGroups(plan, side, boxes, classicRaws = {}) {
  const b = plan.groups;
  const out = { themes: null, activeTheme: null, tiles: null, defaults: null, settings: null, settingsPatch: null };
  if (boxes.themes && b.themes.usable && side.themes.state !== 'malformed') {
    out.themes = restoreThemes(side.themes.value, b.themes.value);
    out.activeTheme = activeThemeToRestore(b.activeTheme, out.themes.value === null ? side.themes.value : out.themes.value);
  }
  if (boxes.tiles && b.tiles.usable && side.tiles.state !== 'malformed') out.tiles = restoreTiles(side.tiles.value, b.tiles.value);
  const settingsOk = side.settings.state !== 'malformed';
  if (boxes.tiles && b.settings.usable && settingsOk) out.defaults = restoreDefaults(side.settings.value, b.settings.value);
  if (boxes.settings && b.settings.usable && settingsOk) out.settings = restoreSettings(side.settings.value, b.settings.value, classicRaws);
  out.settingsPatch = combineSettingsPatches(out.defaults === null ? null : out.defaults.patch, out.settings === null ? null : out.settings.patch);
  return out;
}

/** The next values of the restore's group keys, for `groupSizeGuard` (`mp.settings` as `restoreInLock`'s write makes it). */
function restoreGroupValues(groups, settingsNow) {
  return {
    themes: groups.themes === null ? null : groups.themes.value,
    tiles: groups.tiles === null ? null : groups.tiles.value,
    settings: groups.settingsPatch === null ? null : settingsAfter(settingsNow, groups.settingsPatch),
  };
}

/** Item 19 (`previewRestore`) past the argument check. */
async function previewRestoreIn(ctx, id) {
  const { store } = ctx;
  const refusal = phaseRefusal(store);
  if (refusal !== null) return refusal;
  const st = store.state();
  const files = store.fileStore();
  if (st.files !== 'available' || files === null) return { status: 'refused', reason: 'files', cause: st.filesCause };
  const read = await readBackup(ctx, id);
  if (read.out !== undefined) return read.out;
  const { rec, keys } = read;
  const verdict = readVerdict(KEYS.tasks, keys[KEYS.tasks] ?? null);
  if (verdict.state === 'unreadable') return { status: 'refused', reason: 'unreadable-backup' };
  const items = verdict.value;
  const parsed = parseBackupId(id);
  const backup = {
    id,
    kind: typeof rec.kind === 'string' ? rec.kind : parsed.kind,
    createdAt: isFiniteNumber(rec.createdAt) ? rec.createdAt : parsed.createdAt,
    app: typeof rec.app === 'string' ? rec.app : null,
  };
  const groups = {
    themes: backupSide(keys, KEYS.themes),
    tiles: backupSide(keys, KEYS.tiles),
    settings: backupSide(keys, KEYS.settings),
    activeTheme: typeof keys[KEYS.activeTheme] === 'string' ? keys[KEYS.activeTheme] : null,
  };
  const inlinePlans = new Map();
  items.forEach((entry, i) => {
    if (isObj(entry) && holdsInlineData(entry)) inlinePlans.set(i, planItem(entry));
  });
  const plan = Object.freeze({ kind: 'restore', backupId: id, backup, items, inlinePlans, groups });
  const local = shownList(store);
  const side = { themes: storeSide(store, KEYS.themes), tiles: storeSide(store, KEYS.tiles), settings: storeSide(store, KEYS.settings) };
  const tasks = decideRestoreTasks(plan, local.list);
  let inline = 0;
  let inlineKept = 0;
  for (const i of tasks.indexes) {
    const p = inlinePlans.get(i);
    if (p === undefined) continue;
    if (tasks.moves.includes(i)) inline++;
    else inlineKept++;
  }
  const exists = new Map();
  const missingFiles = [];
  for (const i of tasks.indexes) {
    const entry = items[i];
    if (!isObj(entry)) continue;
    let count = 0;
    for (const fid of refsOfItem(entry)) {
      if (!exists.has(fid)) {
        try {
          const r = await files.get(fid);
          exists.set(fid, r !== null && r !== undefined && typeof r === 'object' && isBlob(r.blob));
        } catch (err) {
          return { status: 'failed', cause: causeOfError(err) };
        }
      }
      if (!exists.get(fid)) count++;
    }
    if (count > 0) missingFiles.push({ index: i, id: typeof entry.id === 'string' ? entry.id : null, count });
  }
  const out = decideRestoreGroups(plan, side, { themes: true, tiles: true, settings: true }, classicRawsOf((k) => ctx.local.get(k)));
  const sizeOk = groupSizeGuard(restoreGroupValues(out, side.settings.state === 'malformed' ? {} : side.settings.value));
  const preview = freezeDeep({
    backup,
    tasks: {
      count: countObjects(items), ...changeCounts(local.list, items), inline, inlineKept, keptInline: tasks.kept.length, skippedInline: tasks.skippedInline, missingFiles,
    },
    local: { readable: local.readable },
    groups: {
      themes: {
        inBackup: groups.themes.usable,
        malformed: groups.themes.malformed,
        state: side.themes.state,
        replaced: out.themes === null ? 0 : out.themes.counts.replaced,
        added: out.themes === null ? 0 : out.themes.counts.added,
        activeTheme: out.activeTheme !== null,
        sizeOk: sizeOk.themes,
      },
      tiles: {
        inBackup: groups.tiles.usable || groups.settings.usable,
        malformed: groups.tiles.malformed || groups.settings.malformed,
        state: side.tiles.state,
        colorsAdded: out.tiles === null ? 0 : out.tiles.counts.colorsAdded,
        iconsAdded: out.tiles === null ? 0 : out.tiles.counts.iconsAdded,
        kept: out.tiles === null ? [] : out.tiles.kept,
        defaults: out.defaults === null ? [] : out.defaults.changes,
        sizeOk: sizeOk.tiles,
      },
      settings: {
        inBackup: groups.settings.usable,
        malformed: groups.settings.malformed,
        state: side.settings.state,
        changes: out.settings === null ? [] : out.settings.changes,
        sizeOk: sizeOk.settings,
      },
    },
  });
  ctx.plans.add(plan);
  return { status: 'ok', plan, preview };
}

/** The job `casPatch` takes for one item's plan, with the ids chosen for its files. */
function jobOfRestorePlan(entries, ids) {
  let icon = null;
  const attachments = [];
  entries.forEach((entry, i) => {
    if (entry.slot === 'icon') icon = { dataURL: entry.dataURL, id: ids[i] };
    else attachments.push({ dataURL: entry.dataURL, ref: { id: ids[i], name: entry.name, type: entry.type } });
  });
  return { icon, attachments };
}

/** Item 20 in the lock: the steps of `importInLock` for a restore (Replace's commit, the inline move for its puts, the three groups). */
async function restoreInLock(ctx, tx, plan, boxes, cleanups) {
  const files = tx.env.files;
  const localAdapter = tx.env.local;
  const b = plan.groups;

  // Step 3: one synchronous step: the list, the active theme's key and every ticked group's key whose group the backup holds.
  const wanted = [];
  if (boxes.themes && b.themes.usable) wanted.push({ group: 'themes', key: KEYS.themes });
  if (boxes.tiles && b.tiles.usable) wanted.push({ group: 'tiles', key: KEYS.tiles });
  if (boxes.tiles && b.settings.usable) wanted.push({ group: 'tiles', key: KEYS.settings });
  if (boxes.settings && b.settings.usable) wanted.push({ group: 'settings', key: KEYS.settings });
  const side = {
    themes: { state: 'skip', value: null }, tiles: { state: 'skip', value: null }, settings: { state: 'skip', value: null },
  };
  let R;
  let activeNow = null;
  let classicRaws = null;
  try {
    R = tx.readTasks();
    for (const { group, key } of wanted) {
      const s = sideOf(key, localAdapter.get(key));
      if (s.state === 'malformed') return { status: 'refused', reason: 'malformed', key };
      side[key === KEYS.settings ? 'settings' : group] = s;
    }
    if (boxes.themes && b.themes.usable) activeNow = localAdapter.get(KEYS.activeTheme);
    if (boxes.settings && b.settings.usable) classicRaws = classicRawsOf((k) => localAdapter.get(k), true);
  } catch (err) {
    if (err instanceof ReadOnlyError) throw err;
    return { status: 'failed', cause: 'unavailable' };
  }
  const readable = R.verdict.state !== 'unreadable';
  for (const name of ['themes', 'tiles', 'settings']) {
    if (side[name].state === 'skip') side[name] = { state: 'ok', value: name === 'themes' ? [] : {} };
  }
  const tasks = decideRestoreTasks(plan, readable ? R.verdict.value : null);
  const groups = decideRestoreGroups(plan, side, boxes, classicRaws ?? {});
  let tasksChanged;
  if (tasks.moves.length > 0 || !readable) {
    tasksChanged = true;
  } else {
    const would = restoreListOf(plan, tasks, new Map());
    tasksChanged = would.length === 0 && (R.raw === null || R.raw === '') ? false : printable(would) !== R.raw;
  }
  const activeChanged = groups.activeTheme !== null && activeNow !== groups.activeTheme;
  const groupsChanged = groups.themes !== null && groups.themes.value !== null
    || activeChanged
    || groups.tiles !== null && groups.tiles.value !== null
    || groups.settingsPatch !== null;
  if (!tasksChanged && !groupsChanged) return { status: 'noop', counts: tasks.counts };
  // The size guard of the group keys (fix loop 1, FX5-9): each next value is printed here, in the hold, before anything is written.
  const overGroup = overLimitGroup(groupSizeGuard(restoreGroupValues(groups, side.settings.value)));
  if (overGroup !== null) return { status: 'refused', reason: 'size', what: overGroup };

  // Step 4: the prerestore backup (the hard gate).
  // `keep`: the prerestore's own retention (the newest 3) must never roll off the record this call restores (fix loop 1, FX5-1).
  const backup = await createBackup(tx.held, tx.env, { kind: 'prerestore', app: ctx.app, build: ctx.build, keep: [plan.backupId] });
  if (backup.status !== 'written') return failedResult('backup', backupCause(backup));
  const backupId = backup.id;
  if (!isHeld(tx.held)) return failedResult('backup', 'lock', { backupId });

  // Step 5: the inline move's puts, every id chosen (and every moved item built) before the first put.
  const patched = new Map();
  const putIds = [];
  const putEntries = [];
  const used = new Set();
  for (const i of tasks.moves) {
    const entries = plan.inlinePlans.get(i).plan;
    const ids = entries.map(() => {
      let id;
      do id = ctx.ids.newFileId(); while (used.has(id));
      used.add(id);
      return id;
    });
    let next = null;
    try {
      next = casPatch(plan.items[i], jobOfRestorePlan(entries, ids));
    } catch {
      next = null;
    }
    if (next === null) continue; // the item comes back inline as it is
    patched.set(i, next);
    entries.forEach((e, k) => {
      putEntries.push({ blob: e.blob, name: e.name, type: e.type });
      putIds.push(ids[k]);
    });
  }
  if (putIds.length > 0) {
    const put = await putPlan(files, putEntries, putIds, { mayContinue: () => isHeld(tx.held), collect: cleanups });
    if (!put.ok) return failedResult('put', put.cause === null ? 'lock' : put.cause, { backupId });
    if (!isHeld(tx.held)) {
      cleanups.push(...cleanUp(files, putIds));
      return failedResult('put', 'lock', { backupId });
    }
  }
  const dropPuts = () => cleanups.push(...cleanUp(files, putIds));

  // Step 6: the commit (Replace's: the read loop, then one synchronous step that refuses a list that changed since step 3).
  const undo = { tasks: null, keys: [], activeTheme: null };
  let tasksResult = { status: 'noop', counts: tasks.counts };
  let writtenList = null;
  if (tasksChanged) {
    if (readable) {
      const settle = await tx.patchTasks(() => null);
      if (settle.status === 'refused' || settle.status === 'failed') {
        dropPuts();
        const { ctx: dropped, ...rest } = settle;
        return { ...rest, status: settle.status, stage: 'commit', backupId };
      }
      if (!isHeld(tx.held)) {
        dropPuts();
        return failedResult('commit', 'lock', { backupId });
      }
    }
    let R2;
    try {
      R2 = tx.readTasks();
    } catch (err) {
      if (err instanceof ReadOnlyError) throw err;
      dropPuts();
      return failedResult('commit', 'unavailable', { backupId });
    }
    if (R2.raw !== R.raw) {
      dropPuts();
      return { status: 'refused', reason: 'changed', stage: 'commit', backupId };
    }
    const list = restoreListOf(plan, decideRestoreTasks(plan, R2.verdict.state === 'unreadable' ? null : R2.verdict.value), patched);
    const res = tx.replaceTasks(list);
    if (res.status === 'refused' || res.status === 'failed') {
      dropPuts();
      const { ctx: dropped, ...rest } = res;
      return { ...rest, status: res.status, stage: 'commit', backupId };
    }
    writtenList = list;
    undo.tasks = { type: 'replace', before: R2.raw };
    tasksResult = { status: 'written', counts: { ...tasks.counts } };
    if (res.queue !== undefined) tasksResult.queue = res.queue;
  }

  // Step 7: the groups, in §4.4's order (themes, the active theme, mp.tiles, mp.settings), each independent of the others.
  const failed = [];
  const groupResults = {
    themes: { status: boxes.themes ? (b.themes.usable ? 'noop' : 'not-in-backup') : 'off' },
    tiles: { status: boxes.tiles ? (b.tiles.usable || b.settings.usable ? 'noop' : 'not-in-backup') : 'off' },
    settings: { status: boxes.settings ? (b.settings.usable ? 'noop' : 'not-in-backup') : 'off' },
  };
  const noteGroup = (name, key, written) => {
    const g = groupResults[name];
    if (written.res.status === 'written') {
      if (g.status !== 'failed') g.status = 'written';
      if (written.rec !== null) undo.keys.push(written.rec);
    } else if (written.res.status === 'failed' || written.res.status === 'refused') {
      g.status = 'failed';
      if (g.cause === undefined) g.cause = groupCause(written.res);
      failed.push({ group: name, key, cause: groupCause(written.res) });
    }
  };
  // Defensive (never reached today, see `importInLock`): a list this call wrote may reference its puts, so only the unreferenced ones go.
  const lateResult = () => {
    const referenced = new Set();
    if (writtenList !== null) for (const id of scanFileIds(printable(writtenList))) referenced.add(id);
    const unused = putIds.filter((id) => !referenced.has(id));
    if (unused.length > 0) cleanups.push(...cleanUp(files, unused));
    return failedResult('commit', 'lock', { backupId });
  };
  if (groups.themes !== null && groups.themes.value !== null) {
    const w = await writeGroup(tx, KEYS.themes, 'themes', (value) => restoreThemes(value, b.themes.value).value);
    noteGroup('themes', KEYS.themes, w);
    if (!isHeld(tx.held)) return lateResult();
  }
  if (boxes.themes && b.themes.usable) {
    // §4.9: the active theme comes back only if that theme exists (checked on the themes as they now stand)
    let X = null;
    try {
      const now = readVerdict(KEYS.themes, localAdapter.get(KEYS.themes));
      X = activeThemeToRestore(b.activeTheme, now.state === 'unreadable' ? [] : now.value);
    } catch (err) {
      if (err instanceof ReadOnlyError) throw err;
      X = null;
    }
    groupResults.themes.activeTheme = 'not-restored';
    if (X !== null) {
      let res;
      try {
        res = tx.setActiveTheme(X);
      } catch (err) {
        if (err instanceof ReadOnlyError) throw err;
        res = { status: 'failed', cause: 'unavailable' };
      }
      if (res.status === 'written') {
        groupResults.themes.activeTheme = 'written';
        if (groupResults.themes.status !== 'failed') groupResults.themes.status = 'written';
        undo.activeTheme = Object.freeze({ written: X, before: res.before });
      } else if (res.status === 'noop') {
        groupResults.themes.activeTheme = 'noop';
      } else {
        groupResults.themes.activeTheme = 'failed';
        groupResults.themes.status = 'failed';
        if (groupResults.themes.cause === undefined) groupResults.themes.cause = res.cause;
        failed.push({ group: 'themes', key: KEYS.activeTheme, cause: res.cause });
      }
    }
  }
  if (groups.tiles !== null && groups.tiles.value !== null) {
    const w = await writeGroup(tx, KEYS.tiles, 'tiles', (value, c2) => {
      const o = restoreTiles(value, b.tiles.value);
      c2.kept = o.kept;
      return o.value;
    });
    noteGroup('tiles', KEYS.tiles, w);
    if (w.c.kept !== undefined && w.c.kept.length > 0) groupResults.tiles.kept = w.c.kept;
    if (!isHeld(tx.held)) return lateResult();
  } else if (groups.tiles !== null && groups.tiles.kept.length > 0) {
    groupResults.tiles.kept = groups.tiles.kept;
  }
  if (groups.settingsPatch !== null) {
    const w = await writeGroup(tx, KEYS.settings, 'settings', (value) => {
      const d = boxes.tiles && b.settings.usable ? restoreDefaults(value, b.settings.value) : null;
      const s = boxes.settings && b.settings.usable ? restoreSettings(value, b.settings.value, classicRaws ?? {}) : null;
      return settingsAfter(value, combineSettingsPatches(d === null ? null : d.patch, s === null ? null : s.patch));
    });
    const viaTiles = boxes.tiles && groups.defaults !== null && groups.defaults.patch !== null;
    const viaSettings = boxes.settings && groups.settings !== null && groups.settings.patch !== null;
    // one write serves both boxes; its record is kept once (for the Undo)
    if (viaSettings) noteGroup('settings', KEYS.settings, w);
    if (viaTiles) noteGroup('tiles', KEYS.settings, viaSettings ? { res: w.res, rec: null } : w);
    if (!isHeld(tx.held)) return lateResult();
  }

  // Step 8: the moved files' records that the written list doesn't reference go, at once, in the lock, never awaited there.
  const referenced = new Set();
  if (writtenList !== null) for (const id of scanFileIds(printable(writtenList))) referenced.add(id);
  const unused = putIds.filter((id) => !referenced.has(id));
  if (unused.length > 0) cleanups.push(...cleanUp(files, unused));

  // Step 9: the result.
  const anyWritten = tasksResult.status === 'written' || undo.keys.length > 0 || undo.activeTheme !== null;
  let status;
  if (failed.length === 0) status = anyWritten ? 'written' : 'noop';
  else status = anyWritten ? 'partial' : 'failed';
  const result = { status, mode: 'restore', backupId, tasks: tasksResult, groups: groupResults, failed };
  if (status === 'failed') result.stage = 'commit';
  if (anyWritten) result.undo = makeRecord(ctx, { kind: 'restore', mode: 'restore', backupId, tasks: undo.tasks, keys: undo.keys, activeTheme: undo.activeTheme });
  return result;
}

/** Item 20 (`applyRestore`) past the argument checks. */
async function applyRestoreIn(ctx, plan, boxes) {
  const cleanups = [];
  let result;
  let settled = [];
  try {
    result = await ctx.store.run('restore', (tx) => restoreInLock(ctx, tx, plan, boxes, cleanups), {
      kind: 'restore', needsFiles: true, allowUnreadable: true, counted: false,
    });
  } finally {
    // (a clean-up promise never rejects)
    settled = await Promise.all(cleanups);
  }
  return { ...result, cleanups: { started: settled.length, failed: settled.filter((ok) => !ok).length } };
}

/** The Undo of a restore's record (item 21): the same body as an import's (`undoRecordIn`: the list before, the active theme and each group by compare-and-swap). */
function undoRestoreIn(ctx, record, tx) {
  return undoRecordIn(ctx, record, tx);
}

// ---------- createIO (item 14) ----------

const isFn = (v) => typeof v === 'function';

/**
 * `createIO({ store, local, app, build, storage, newFileId, newTaskId, newThemeId })` (item 14): the actions for one store, a frozen `{
 * exportData, exportBackup, exportPreviewCopy, backupSummary, previewImport, applyImport, previewRestore, applyRestore, undo }`. `store` has `run`,
 * `track`, `tasks`, `group`, `state` and `fileStore`; `local` is the adapter the store was made over (only its `get`, for a
 * preview's four classic keys); `app` is a version and `build` a non-empty string (both the store's own); `storage` is a
 * `createStorageInfo()` result (made at the first use by default); the three id makers default to `ids.js`'s and item 12's.
 */
export function createIO(options) {
  if (!isObj(options)) throw fail('createIO', 'options must be an object');
  const { store, local, app, build, storage, newFileId = defaultNewFileId, newTaskId = defaultNewTaskId, newThemeId: makeThemeId = newThemeId } = options;
  if (!isObj(store) || !['run', 'track', 'tasks', 'group', 'state', 'fileStore'].every((n) => isFn(store[n]))) throw fail('createIO', 'options.store must be a store');
  if (!isObj(local) || !isFn(local.get)) throw fail('createIO', 'options.local must be a local adapter');
  if (typeof app !== 'string' || !isVersion(app)) throw fail('createIO', 'options.app must be a version');
  if (!isNonEmptyString(build)) throw fail('createIO', 'options.build must be a non-empty string');
  if (storage !== undefined && !(isObj(storage) && isFn(storage.estimate))) throw fail('createIO', 'options.storage must be a createStorageInfo result');
  for (const [name, fn] of [['newFileId', newFileId], ['newTaskId', newTaskId], ['newThemeId', makeThemeId]]) {
    if (!isFn(fn)) throw fail('createIO', `options.${name} must be a function`);
  }
  let storageInfo = storage;
  const ctx = {
    store,
    local,
    app,
    build,
    ids: { newFileId, newTaskId, newThemeId: makeThemeId },
    plans: new WeakSet(),
    records: new WeakSet(),
    spent: new WeakSet(),
    storage() {
      if (storageInfo === undefined) storageInfo = createStorageInfo();
      return storageInfo;
    },
  };
  const checkPlan = (fnName, plan, kind) => {
    if (!isObj(plan) || !ctx.plans.has(plan) || plan.kind !== kind) throw fail(fnName, `plan must be a plan from this io's preview${kind === 'import' ? 'Import' : 'Restore'}`);
  };
  const checkOptions = (fnName, opts) => {
    if (!isObj(opts)) throw fail(fnName, 'options must be an object');
  };
  const checkBoxes = (fnName, boxes) => {
    for (const [name, v] of Object.entries(boxes)) if (typeof v !== 'boolean') throw fail(fnName, `options.${name} must be a boolean`);
  };
  return Object.freeze({
    async exportData(opts = {}) {
      checkOptions('exportData', opts);
      const { includeAttachments, withoutFiles = false, now = Date.now() } = opts;
      if (includeAttachments !== undefined && typeof includeAttachments !== 'boolean') throw fail('exportData', 'options.includeAttachments must be a boolean');
      if (typeof withoutFiles !== 'boolean') throw fail('exportData', 'options.withoutFiles must be a boolean');
      if (!isFiniteNumber(now)) throw fail('exportData', 'options.now must be a finite number');
      return store.track(exportDataIn(ctx, { includeAttachments, withoutFiles, now }), 'export');
    },
    async exportBackup(id) {
      if (!isBackupId(id)) throw fail('exportBackup', 'id must be a backup id');
      return store.track(exportBackupIn(ctx, id), 'export');
    },
    async exportPreviewCopy(copy) {
      if (!isObj(copy) || !isFn(copy.entries) || !isFn(copy.get)) throw fail('exportPreviewCopy', 'copy must be a preview copy');
      return store.track(exportPreviewCopyIn(ctx, copy), 'export');
    },
    async backupSummary(id) {
      if (!isBackupId(id)) throw fail('backupSummary', 'id must be a backup id');
      return backupSummaryIn(ctx, id);
    },
    async previewImport(text) {
      if (typeof text !== 'string') throw fail('previewImport', 'text must be a string');
      return previewImportIn(ctx, text);
    },
    async applyImport(plan, opts = {}) {
      checkPlan('applyImport', plan, 'import');
      checkOptions('applyImport', opts);
      const { mode, tiles = true, themes = true, settings = false } = opts;
      if (mode !== 'merge' && mode !== 'replace') throw fail('applyImport', "options.mode must be 'merge' or 'replace'");
      checkBoxes('applyImport', { tiles, themes, settings });
      return store.track(applyImportIn(ctx, plan, mode, { themes, tiles, settings }), 'import');
    },
    async previewRestore(id) {
      if (!isBackupId(id)) throw fail('previewRestore', 'id must be a backup id');
      return previewRestoreIn(ctx, id);
    },
    async applyRestore(plan, opts = {}) {
      checkPlan('applyRestore', plan, 'restore');
      checkOptions('applyRestore', opts);
      const { themes = false, tiles = false, settings = false } = opts;
      checkBoxes('applyRestore', { themes, tiles, settings });
      return store.track((async () => applyRestoreIn(ctx, plan, { themes, tiles, settings }))(), 'restore');
    },
    async undo(record) {
      if (!isObj(record) || !ctx.records.has(record)) throw fail('undo', 'record must be an undo record from this io');
      return store.track(undoIn(ctx, record), record.kind);
    },
  });
}
