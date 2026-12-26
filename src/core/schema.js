// src/core/schema.js (v1.2.1, roadmap §4.2, §4.4, §4.5): the data rules every later v2 module reads and writes through.
//
// What it is: `parseJSON` (a plain JSON.parse, then an iterative walk that drops the three reserved keys at every
// depth), the key names and the "unreadable" verdict per read-modify-write key (`KEYS`, `KEY_RULES`, `readVerdict`),
// item views and patches (`itemView`, `listView`, `patchItem`), the `mp.settings` schema (`SETTINGS_FIELDS`,
// `settingsView`, `patchSettings`, `clampSetting`, `seedSettings`) and `mp.tiles` (`tilesView`, `patchTiles`), and
// classic's inline-data rules (`inlineIconOf`, `isInlineAttachment`, `holdsInlineData`) word for word, and (v1.2.3) the
// list-position helpers (`findItemIndex`, `moveInList`, classic's rules; `placeOf`, `insertAt`, the record of a removal), and
// (v1.4.4) the saved tiles and defaults (`hex6`, `tilePatch`, `defaultColorPatch`, `defaultIconPatch`).
//
// A view is what the screen shows: frozen, display-ready, never written to storage. A patch function copies the raw
// value it is given (every key, in order, unknown fields and unknown values byte for byte), sets only the fields the
// patch names, and writes only valid values: that is the only way v2 builds a value to write, so a view is never
// written back: every view is branded in a module-private WeakSet, and a patch function refuses one as its `raw`
// ("<fn>: raw is a view"). A value read earlier from storage or a file goes back as it was through `patchItem`'s
// `restore`.
//
// What it must never do: touch the DOM, storage, the network or the console; recurse over data (a stored list may be
// nested 100,000 deep); look a name up in a table without `Object.hasOwn` (a key of `constructor` or `__proto__` must
// give the named TypeError, never a value from Object.prototype); put a stored value in a message of its own (below); use
// Object.assign (a key named `__proto__` must stay data); write a field named `__proto__`, `constructor` or `prototype`.
// Classic keeps such keys as data; v2 drops them wherever data is parsed (§4.2, SEC-14).
//
// Error messages: it never puts a stored value in an error message of its own (a TypeError it throws). The one
// exception is not its own: `parseJSON` passes on JSON.parse's SyntaxError (and `readVerdict` carries it as `error`),
// whose message may quote a piece of the stored text; so a caller never logs `verdict.error.message`, only the key and
// the error's name (§4.4).

import { isFileId } from './ids.js';
import { eventEndInstant } from './time.js';

// ---------- Parsing ----------

export const DROPPED_KEYS = Object.freeze(['__proto__', 'constructor', 'prototype']);
const DROPPED = new Set(DROPPED_KEYS);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export { isObject as isObj };

/** Set an own data property by definition, so a key named `__proto__` never changes a prototype. */
function defineData(obj, key, value) {
  Object.defineProperty(obj, key, { value, writable: true, enumerable: true, configurable: true });
}

/** Delete every own property named in DROPPED_KEYS from `root` and from every object under it, with an explicit stack. */
function dropReservedKeys(root) {
  if (root === null || typeof root !== 'object') return root;
  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        const child = node[i];
        if (child !== null && typeof child === 'object') stack.push(child);
      }
    } else {
      for (const key of Object.keys(node)) {
        if (DROPPED.has(key)) {
          delete node[key];
          continue;
        }
        const child = node[key];
        if (child !== null && typeof child === 'object') stack.push(child);
      }
    }
  }
  return root;
}

/**
 * JSON.parse(text) with no reviver (a reviver recurses and throws RangeError at about 5,000 levels, where a plain parse
 * reads 200,000, and classic reads every string a plain parse reads), then every reserved key deleted at every depth.
 * Throws JSON.parse's SyntaxError for bad JSON and a TypeError for a non-string.
 */
export function parseJSON(text) {
  if (typeof text !== 'string') throw new TypeError('parseJSON: text must be a string');
  return dropReservedKeys(JSON.parse(text));
}

// ---------- Keys and the verdict (§4.4, "Unreadable data") ----------

export const KEYS = Object.freeze({
  tasks: 'hw.tasks',
  seal: 'hw.tasksSeal',
  sealBroken: 'hw.tasksSealBroken',
  themes: 'hw.mp_custom_themes_v1',
  activeTheme: 'hw.mp_active_theme_v1',
  settings: 'mp.settings',
  tiles: 'mp.tiles',
  pendingDeletes: 'mp.pendingDeletes',
  protectedFiles: 'mp.protectedFiles',
  cleanupCandidates: 'mp.cleanupCandidates',
  schema: 'hw.schema',
  classic: 'mp.classic',
  sealBrokenHandled: 'mp.sealBrokenHandled',
  lastBackupBuild: 'mp.lastBackupBuild',
  lastBackupVersion: 'mp.lastBackupVersion',
  lastRollOff: 'mp.lastRollOff',
  welcomed: 'mp.welcomed',
  lastSeenVersion: 'mp.lastSeenVersion',
  // v1.8.2, written by core/reminders.js only; no KEY_RULES row: neither is a list or a group of the store, neither is exported
  reminders: 'mp.reminders',
  remindersDevice: 'mp.reminders.device',
});

const row = (type, emptyString, onUnreadable) => Object.freeze({ type, emptyString, onUnreadable });

/** One row per read-modify-write key: the expected top-level type, what '' counts as, and the store's rule on unreadable. */
export const KEY_RULES = Object.freeze({
  'hw.tasks': row('array', 'empty', 'refuse'),
  'hw.mp_custom_themes_v1': row('array', 'empty', 'refuse'),
  'mp.settings': row('object', 'empty', 'refuse'),
  'mp.tiles': row('object', 'empty', 'refuse'),
  'mp.pendingDeletes': row('array', 'empty', 'replace'),
  'mp.protectedFiles': row('array', 'unreadable', 'recompute'),
});

const emptyOf = (type) => (type === 'array' ? [] : {});
const hasType = (type, value) => (type === 'array' ? Array.isArray(value) : isObject(value));

/**
 * What a stored string is, for one read-modify-write key: { key, raw, state, value, error? } with `state` absent, empty,
 * ok or unreadable. Only the top-level type is judged (the views judge what is inside).
 */
export function readVerdict(key, raw) {
  if (typeof key !== 'string' || !Object.hasOwn(KEY_RULES, key)) throw new TypeError('readVerdict: key is not a read-modify-write key');
  if (raw === undefined) raw = null;
  if (raw !== null && typeof raw !== 'string') throw new TypeError(`readVerdict: raw must be a string or null (${key})`);
  const rule = KEY_RULES[key];
  const make = (state, value, error) => {
    const verdict = { key, raw, state, value };
    if (error !== undefined) verdict.error = error;
    return Object.freeze(verdict);
  };
  if (raw === null) return make('absent', emptyOf(rule.type));
  if (raw === '') return rule.emptyString === 'empty' ? make('empty', emptyOf(rule.type)) : make('unreadable', null);
  let value;
  try {
    value = parseJSON(raw);
  } catch (error) {
    return make('unreadable', null, error);
  }
  if (!hasType(rule.type, value)) return make('unreadable', null);
  return make('ok', value);
}

// ---------- Classic's inline-data rules, word for word (js/store.js) ----------

export const LEGACY_INLINE = Object.freeze(['iconDataURL', 'iconName', 'iconType']);

/** An item with a stored icon holds no inline icon, whatever iconDataURL it still has. */
export const inlineIconOf = (raw) => (raw.iconId ? '' : raw.iconDataURL || '');

/** An attachment entry that is inline data: an object with a truthy dataURL and a falsy id. */
export const isInlineAttachment = (a) => isObject(a) && !!a.dataURL && !a.id;

/** An item that still holds inline data (read-only until the data moves, §4.4). */
export function holdsInlineData(raw) {
  return !!inlineIconOf(raw) || (Array.isArray(raw.attachments) && raw.attachments.some(isInlineAttachment));
}

// ---------- Items (§4.2) ----------

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

const isString = (v) => typeof v === 'string';
const isNonEmptyString = (v) => typeof v === 'string' && v !== '';
const isHexColor = (v) => typeof v === 'string' && HEX_COLOR_RE.test(v);
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);

/** The 6-digit lower-case form of a 3- or 6-digit hex color (v1.4.4): two colors are the same color when their `hex6` are equal. */
export function hex6(color) {
  if (!isHexColor(color)) throw new TypeError('hex6: color must be a 3- or 6-digit hex color');
  const digits = color.slice(1).toLowerCase();
  return `#${digits.length === 3 ? [...digits].map((c) => c + c).join('') : digits}`;
}

function isRealDate(text) {
  const m = DATE_RE.exec(text);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1) return false;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return day <= days;
}

/** The reminders of a stored value (an array): the valid entries, de-duplicated, ascending. */
export function cleanReminders(v) {
  const entries = v.filter((n) => Number.isSafeInteger(n) && n >= 0);
  return [...new Set(entries)].sort((a, b) => a - b);
}

function remindersValid(v) {
  if (!Array.isArray(v)) return false;
  for (let i = 0; i < v.length; i++) {
    if (!Number.isSafeInteger(v[i]) || v[i] < 0) return false;
    if (i > 0 && v[i] <= v[i - 1]) return false;
  }
  return true;
}

const field = (valid, fallback) => Object.freeze({ valid, default: fallback });

/** The item fields: each row holds the write rule `valid(value)` and the `default` a view shows for an absent or invalid value. */
export const ITEM_FIELDS = Object.freeze({
  id: field(isNonEmptyString, null),
  kind: field((v) => v === 'task' || v === 'event', 'task'),
  title: field(isString, ''),
  description: field(isString, ''),
  location: field(isString, ''),
  color: field(isHexColor, null),
  iconId: field((v) => v === null || isFileId(v), null),
  attachments: field(Array.isArray, Object.freeze([])),
  due: field((v) => v === '' || (typeof v === 'string' && isRealDate(v)), ''),
  dueTime: field((v) => v === '' || (typeof v === 'string' && TIME_RE.test(v)), ''),
  endTime: field((v) => v === '' || (typeof v === 'string' && TIME_RE.test(v)), ''),
  reminders: field(remindersValid, Object.freeze([])),
  importedFrom: field(isNonEmptyString, null),
  completed: field((v) => typeof v === 'boolean', false),
  completedAt: field((v) => v === null || isFiniteNumber(v), null),
  createdAt: field((v) => v === null || isFiniteNumber(v), null),
  updatedAt: field(isFiniteNumber, null),
});

/** The names `patchItem`'s `remove` may name: the legacy inline keys and the optional fields (own-name lookup, a Set). */
export const REMOVABLE_FIELDS = Object.freeze([...LEGACY_INLINE, 'kind', 'dueTime', 'endTime', 'location', 'reminders', 'importedFrom', 'completedAt', 'color']);
const REMOVABLE = new Set(REMOVABLE_FIELDS);

/**
 * Every view that `itemView`, `settingsView` and `tilesView` return is in this set, so a patch function can refuse one
 * as its `raw` (a view is never written). Module-private: nothing else can add to it.
 */
const VIEWS = new WeakSet();

/**
 * Freeze a view and brand it. A view is frozen part by part, by the code that builds each part: never by a walk over
 * its values, because a stored value (an inline attachment's `dataURL` may be any JSON value) can be nested 100,000
 * deep and must be neither recursed over nor frozen (it is shown as stored, and it belongs to the raw item).
 */
function sealView(view) {
  VIEWS.add(view);
  return Object.freeze(view);
}

/**
 * The attachments of an item as the view shows them, and whether anything in them is "unknown". Classic's classes: a
 * non-object is kept and not shown; inline (a truthy dataURL and a falsy id); a reference (an object that isn't inline
 * and has a truthy id: shown when the id is a non-empty string); empty (neither: classic drops it on the next write).
 */
function attachmentsOf(raw) {
  const shown = [];
  let unknown = false;
  if (!Array.isArray(raw.attachments)) return { shown: Object.freeze(shown), unknown: Object.hasOwn(raw, 'attachments') };
  raw.attachments.forEach((entry, at) => {
    if (!isObject(entry)) { unknown = true; return; }
    if (isInlineAttachment(entry)) {
      if (!isString(entry.name) || !isString(entry.type)) unknown = true;
      shown.push(Object.freeze({ at, inline: true, dataURL: entry.dataURL, name: isString(entry.name) ? entry.name : '', type: isString(entry.type) ? entry.type : '' }));
    } else if (entry.id) {
      if (!isNonEmptyString(entry.id)) { unknown = true; return; }
      const fileId = isFileId(entry.id);
      if (!fileId || !isString(entry.name) || !isString(entry.type)) unknown = true;
      shown.push(Object.freeze({ at, id: entry.id, name: isString(entry.name) ? entry.name : '', type: isString(entry.type) ? entry.type : '', fileId }));
    } else {
      unknown = true; // an empty entry: not shown
    }
  });
  return { shown: Object.freeze(shown), unknown };
}

/**
 * The view of one stored item, or null for an entry that isn't an object (it stays in storage, isn't shown, isn't
 * counted). A frozen object (its parts frozen one by one; a stored value is never walked or frozen): every field of ITEM_FIELDS (the stored value when valid, else the default), `unknown` (the
 * sorted names of the fields that are present with an invalid value), `index`, `attachments`, `inlineIcon`,
 * `holdsInline`, `undated`, `clearable` and `clearHeld`.
 */
export function itemView(raw, index = null) {
  if (!isObject(raw)) return null;
  const unknown = [];
  const view = {};
  for (const name of Object.keys(ITEM_FIELDS)) {
    const rule = ITEM_FIELDS[name];
    const present = Object.hasOwn(raw, name);
    const value = present ? raw[name] : undefined;
    if (name === 'attachments') continue;
    if (name === 'iconId' && value === '') { view[name] = rule.default; continue; }
    if (name === 'reminders') {
      if (present && Array.isArray(value)) {
        const cleaned = cleanReminders(value);
        view[name] = Object.freeze(cleaned);
        if (cleaned.length !== value.length || !remindersValid(value)) unknown.push(name);
      } else {
        view[name] = Object.freeze([]);
        if (present) unknown.push(name);
      }
      continue;
    }
    if (name === 'completed') {
      view[name] = !!value;
      if (present && !rule.valid(value)) unknown.push(name);
      continue;
    }
    if (present && rule.valid(value)) view[name] = value;
    else {
      view[name] = rule.default;
      if (present) unknown.push(name);
    }
  }
  const att = attachmentsOf(raw);
  if (att.unknown) unknown.push('attachments');
  view.attachments = att.shown;
  // completedAt is meaningful only when the item is completed (§4.2)
  if (!view.completed) view.completedAt = null;
  const inlineIcon = inlineIconOf(raw);
  view.unknown = Object.freeze(unknown.sort());
  view.index = index;
  view.inlineIcon = typeof inlineIcon === 'string' ? inlineIcon : '';
  view.holdsInline = holdsInlineData(raw);
  view.undated = view.kind === 'event' && view.due === '';
  const clearBase = raw.completed === true && (raw.kind === undefined || raw.kind === 'task');
  view.clearable = clearBase && !view.holdsInline;
  view.clearHeld = clearBase && view.holdsInline;
  return sealView(view);
}

/** The views of the object entries of a stored list, in order, each with its position in the list as `index`. */
export function listView(list) {
  if (!Array.isArray(list)) throw new TypeError('listView: list must be an array');
  const out = [];
  list.forEach((entry, index) => {
    const view = itemView(entry, index);
    if (view !== null) out.push(view);
  });
  return Object.freeze(out);
}

// ---------- The copy rule and the patch helpers ----------

/** A new object with every own enumerable key of `raw` in order, the reserved keys left out. */
function copyOf(raw) {
  const out = {};
  for (const key of Object.keys(raw)) {
    if (DROPPED.has(key)) continue;
    defineData(out, key, raw[key]);
  }
  return out;
}

/** A value as it was read, for `restore`: a primitive as it is, an object as a clone without the reserved keys. */
function restoredValue(fn, name, value) {
  if (value === null || typeof value !== 'object') {
    if (value === undefined || typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') {
      throw new TypeError(`${fn}: restore.${name} is not a JSON value`);
    }
    return value;
  }
  return parseJSON(JSON.stringify(value));
}

function checkObjectArg(fn, name, value) {
  if (!isObject(value)) throw new TypeError(`${fn}: ${name} must be an object`);
}

/** `raw` of a patch function: an object that is not a view (a view is never written, so a patch never starts from one). */
function checkRawArg(fn, raw) {
  checkObjectArg(fn, 'raw', raw);
  if (VIEWS.has(raw)) throw new TypeError(`${fn}: raw is a view`);
}

function keysOf(obj) {
  return Object.keys(obj);
}

/**
 * The attachments a patch writes, as classic's normalizeAttachments writes them: a non-object as it is, an object with
 * a truthy dataURL as it is, an object with a truthy id as exactly { id, name, type } (a member that is undefined left
 * out), an empty entry left out.
 */
function normalizeAttachments(entries) {
  const out = [];
  for (const a of entries) {
    if (!isObject(a)) out.push(a);
    else if (a.dataURL) out.push(a);
    else if (a.id) {
      const ref = {};
      defineData(ref, 'id', a.id);
      if (a.name !== undefined) defineData(ref, 'name', a.name);
      if (a.type !== undefined) defineData(ref, 'type', a.type);
      out.push(ref);
    }
  }
  return out;
}

function isNewReference(e) {
  return isObject(e) && isNonEmptyString(e.id) && !Object.hasOwn(e, 'dataURL')
    && (e.name === undefined || isString(e.name)) && (e.type === undefined || isString(e.type));
}

/**
 * The attachments array that `patchItem` writes for a patch `attachments`, after the guards (3 and 4). Linear in the
 * list: the raw entries are indexed once (a Map from each entry, by identity for an object and by value for a
 * primitive, to the queue of its positions in the raw list), so a patch entry takes the first unmatched equal raw entry
 * as it always did, and the removed ids are a Set.
 */
function patchedAttachments(raw, entries, removeAttachmentIds, dropInline) {
  if (!Array.isArray(entries)) throw new TypeError('patchItem: patch.attachments must be an array');
  const rawEntries = Array.isArray(raw.attachments) ? raw.attachments : [];
  const matched = new Array(rawEntries.length).fill(false);
  const queues = new Map(); // entry -> { at: [positions, ascending], next: how many are taken }
  rawEntries.forEach((entry, i) => {
    if (entry !== entry) return; // NaN is never equal to anything under ===, as before
    const queue = queues.get(entry);
    if (queue === undefined) queues.set(entry, { at: [i], next: 0 });
    else queue.at.push(i);
  });
  for (const e of entries) {
    const queue = queues.get(e);
    if (queue !== undefined && queue.next < queue.at.length) { matched[queue.at[queue.next++]] = true; continue; }
    if (!isNewReference(e)) throw new TypeError('patchItem: patch.attachments has an entry that is neither one of the item\'s own nor a new reference');
  }
  const removed = new Set(removeAttachmentIds);
  rawEntries.forEach((entry, i) => {
    if (matched[i]) return;
    if (isInlineAttachment(entry)) {
      if (!dropInline) throw new TypeError('patchItem: patch.attachments would drop inline data (the inline move only)');
    } else if (!isObject(entry)) {
      throw new TypeError('patchItem: patch.attachments would drop an entry that is not an object');
    } else if (entry.id) {
      if (typeof entry.id !== 'string' || !removed.has(entry.id)) throw new TypeError('patchItem: patch.attachments would drop a reference not named in removeAttachmentIds');
    }
    // an empty entry may be left out unnamed
  });
  return normalizeAttachments(entries);
}

/**
 * A new raw item from `raw` and a patch (the only way v2 builds an item to write). `raw` is an item read from storage,
 * or an item of a parsed file; its keys are copied in order, the reserved keys left out, unknown fields and unknown
 * values byte for byte. `patch` sets fields of ITEM_FIELDS with valid values; `restore` writes values read earlier
 * from storage or a file as they were (no validity check); `remove` deletes legacy inline keys and optional fields only;
 * the guards of §4.4 refuse to lose inline data or an attachment reference unseen. It stamps nothing.
 */
export function patchItem(raw, patch, options = {}) {
  checkRawArg('patchItem', raw);
  checkObjectArg('patchItem', 'patch', patch);
  checkObjectArg('patchItem', 'options', options);
  const { remove = [], restore = {}, removeAttachmentIds = [], dropInline = false } = options;
  checkObjectArg('patchItem', 'restore', restore);
  if (!Array.isArray(remove)) throw new TypeError('patchItem: remove must be an array');
  if (!Array.isArray(removeAttachmentIds)) throw new TypeError('patchItem: removeAttachmentIds must be an array');
  if (typeof dropInline !== 'boolean') throw new TypeError('patchItem: dropInline must be a boolean');

  const patchKeys = keysOf(patch);
  for (const key of patchKeys) {
    if (!Object.hasOwn(ITEM_FIELDS, key)) throw new TypeError(`patchItem: patch.${key} is not an item field`);
    if (key !== 'attachments' && !ITEM_FIELDS[key].valid(patch[key])) throw new TypeError(`patchItem: patch.${key} is not a valid value`);
  }
  const restoreKeys = keysOf(restore);
  for (const key of restoreKeys) {
    if (!Object.hasOwn(ITEM_FIELDS, key) || key === 'id' || key === 'attachments') throw new TypeError(`patchItem: restore.${key} cannot be restored`);
    if (Object.hasOwn(patch, key)) throw new TypeError(`patchItem: restore.${key} is also in patch`);
  }
  for (const name of remove) {
    if (typeof name !== 'string' || !REMOVABLE.has(name)) throw new TypeError('patchItem: remove names a field that may not be removed');
    if (Object.hasOwn(patch, name) || Object.hasOwn(restore, name)) throw new TypeError(`patchItem: remove.${name} is also in patch or restore`);
  }

  const out = copyOf(raw);
  for (const key of patchKeys) {
    if (key === 'attachments') defineData(out, key, patchedAttachments(raw, patch[key], removeAttachmentIds, dropInline));
    else defineData(out, key, patch[key]);
  }
  for (const key of restoreKeys) defineData(out, key, restoredValue('patchItem', key, restore[key]));

  // the icon rule: a new stored icon never stays beside a leftover inline icon
  if (isFileId(out.iconId) && out.iconId !== raw.iconId) {
    for (const name of LEGACY_INLINE) delete out[name];
  }
  for (const name of remove) delete out[name];

  // guard 1: an inline icon is dropped only once iconId is a file id
  if (remove.some((name) => LEGACY_INLINE.includes(name)) && inlineIconOf(raw) && !isFileId(out.iconId)) {
    throw new TypeError('patchItem: remove would drop an inline icon that has no stored icon');
  }
  // guard 2: clearing iconId must clear the leftover too (or the old icon would come back as inline data)
  if (!out.iconId && out.iconDataURL && raw.iconId) {
    throw new TypeError('patchItem: iconId cleared but iconDataURL left beside it');
  }
  return out;
}

// ---------- List positions (v1.2.3, classic's rules; roadmap §4.4) ----------

/** How many neighbour ids `placeOf` records on each side of an item. */
export const PLACE_IDS_MAX = 50;

function checkListArg(fn, list) {
  if (!Array.isArray(list)) throw new TypeError(`${fn}: list must be an array`);
}

function checkPlaceArg(fn, place) {
  checkObjectArg(fn, 'place', place);
  for (const side of ['before', 'after']) {
    if (Object.hasOwn(place, side) && place[side] !== undefined && !Array.isArray(place[side])) {
      throw new TypeError(`${fn}: place.${side} must be an array`);
    }
  }
}

/**
 * Classic's `findTaskIndex`, word for word: a string finds the first object entry whose `id` is that string; an object
 * with a string `id` the first object entry with that id; an object without one the first object entry whose
 * JSON.stringify equals the target's. Non-object entries never match. -1 when none. Pure; reads and writes nothing.
 */
export function findItemIndex(list, target) {
  checkListArg('findItemIndex', list);
  if (typeof target === 'string') return list.findIndex((e) => isObject(e) && e.id === target);
  if (!isObject(target)) return -1;
  if (typeof target.id === 'string') return list.findIndex((e) => isObject(e) && e.id === target.id);
  const text = JSON.stringify(target);
  return list.findIndex((e) => isObject(e) && JSON.stringify(e) === text);
}

/**
 * Classic's `moveTaskInList`, word for word, on a freshly read list (it splices `list` in place). `before` are the ids
 * after the drop place, nearest first; `after` the ones before it, nearest first. The item goes before the first of
 * `before` that the list still has; only when `before` is empty, after the first of `after` that it has; else to the
 * end (so a non-empty `before` whose ids are all gone sends it to the end). A target that is gone does nothing.
 * Returns the index it was moved to, or -1.
 */
export function moveInList(list, target, place = {}) {
  checkListArg('moveInList', list);
  checkPlaceArg('moveInList', place);
  const { before = [], after = [] } = place;
  const from = findItemIndex(list, target);
  if (from < 0) return -1;
  const [moved] = list.splice(from, 1);
  let to = list.length;
  if (before.length) {
    for (const ref of before) {
      const i = findItemIndex(list, ref);
      if (i >= 0) { to = i; break; }
    }
  } else {
    for (const ref of after) {
      const i = findItemIndex(list, ref);
      if (i >= 0) { to = i + 1; break; }
    }
  }
  list.splice(to, 0, moved);
  return to;
}

/**
 * Where the item at `index` sits, for an undo: `before` the string ids of the object entries after it, nearest first;
 * `after` those of the object entries before it, nearest first; each cut to the nearest PLACE_IDS_MAX. Non-object
 * entries and objects without a string id are skipped. `index` is an integer from 0 to the list's length.
 */
export function placeOf(list, index) {
  checkListArg('placeOf', list);
  if (!Number.isInteger(index) || index < 0 || index > list.length) throw new TypeError('placeOf: index must be an integer within the list');
  const before = [];
  for (let i = index + 1; i < list.length && before.length < PLACE_IDS_MAX; i++) {
    const e = list[i];
    if (isObject(e) && typeof e.id === 'string') before.push(e.id);
  }
  const after = [];
  for (let i = index - 1; i >= 0 && after.length < PLACE_IDS_MAX; i--) {
    const e = list[i];
    if (isObject(e) && typeof e.id === 'string') after.push(e.id);
  }
  return { before, after };
}

/**
 * Put `item` into `list` (in place) by its recorded place: before the first of `before` that the list still has, else
 * after the first of `after` that it has (whether or not `before` is empty: unlike `moveInList`), else at the end.
 * Returns the index.
 */
export function insertAt(list, item, place = {}) {
  checkListArg('insertAt', list);
  if (!isObject(item)) throw new TypeError('insertAt: item must be an object');
  checkPlaceArg('insertAt', place);
  const { before = [], after = [] } = place;
  let to = list.length;
  let found = false;
  for (const ref of before) {
    const i = findItemIndex(list, ref);
    if (i >= 0) { to = i; found = true; break; }
  }
  if (!found) {
    for (const ref of after) {
      const i = findItemIndex(list, ref);
      if (i >= 0) { to = i + 1; break; }
    }
  }
  list.splice(to, 0, item);
  return to;
}

// ---------- mp.settings (§4.5) ----------

const PARTICLE_CAP = 1000000;
const PARTICLE_DEFAULT_COUNT = 5000;
const PARTICLE_DEFAULT_MAX = 10000;

/** The particle limits (§4.5, D28): the cap of Amount and Max, and the defaults of Amount and of Max. */
export const PARTICLE_LIMITS = Object.freeze({ cap: PARTICLE_CAP, count: PARTICLE_DEFAULT_COUNT, max: PARTICLE_DEFAULT_MAX });

/** Classic's three particle keys (§4.12), by the member names of the "classic raws" objects. */
export const PARTICLE_SEED_KEYS = Object.freeze({ particles: 'hw.particles', particlesCount: 'hw.particlesCount', particlesMax: 'hw.particlesMax' });
/** The four sorts (§4.5, §5): `mp.settings`' `sort` is one of them. v1.3.6 freezes and exports the list `SETTINGS_FIELDS.sort` and `seedSettings` use. */
export const SORTS = Object.freeze(['manual', 'dueAsc', 'dueDesc', 'title']);
/** The classic key `sortOf` seeds the sort from (§4.5, §4.12): the new app reads it and never writes it. */
export const SORT_SEED_KEY = 'hw.sort';

const isBoolean = (v) => typeof v === 'boolean';
const inRangeInt = (v) => Number.isSafeInteger(v) && v >= 0 && v <= PARTICLE_CAP;
const themeId = (v) => v === null || (typeof v === 'string' && v.length >= 1 && v.length <= 200);
const clampInt = (v) => Math.min(Math.max(v, 0), PARTICLE_CAP);

const setting = (valid, fallback, clamp) => Object.freeze({ valid, default: fallback, clamp });

/**
 * The `mp.settings` fields: a row per top-level field and one per particle field (`particles.on`, `particles.count`,
 * `particles.max`). `valid` is the write rule, `default` what a view shows, `clamp` the integer fields' range rule.
 */
export const SETTINGS_FIELDS = Object.freeze({
  view: setting((v) => v === 'list' || v === 'calendar', 'list'),
  calendarMode: setting((v) => v === 'month' || v === 'week', 'month'),
  showCreated: setting(isBoolean, false),
  defaultColor: setting((v) => v === null || isHexColor(v), null),
  defaultIconId: setting((v) => v === null || isFileId(v), null),
  particles: setting(isObject, Object.freeze({})),
  'particles.on': setting(isBoolean, true),
  'particles.count': setting(inRangeInt, PARTICLE_DEFAULT_COUNT, clampInt),
  'particles.max': setting(inRangeInt, null, clampInt), // the default is the larger of 10,000 and the count
  lastLightTheme: setting(themeId, null),
  lastDarkTheme: setting(themeId, null),
  sort: setting((v) => SORTS.includes(v), 'manual'),
  filterType: setting((v) => v === 'all' || v === 'tasks' || v === 'events', 'all'),
  toolbarSearch: setting(isBoolean, false),
  includeAttachments: setting(isBoolean, true),
});

const isTopLevelSetting = (name) => typeof name === 'string' && Object.hasOwn(SETTINGS_FIELDS, name) && !name.includes('.');
const TOP_LEVEL_SETTINGS = Object.keys(SETTINGS_FIELDS).filter(isTopLevelSetting);
const PARTICLE_FIELDS = Object.keys(SETTINGS_FIELDS).filter((n) => n.startsWith('particles.'));

/**
 * The view of `mp.settings`: a frozen object with every field (the stored value when valid, else the default),
 * `particles` as { on, count, max } (an integer out of range is clamped for display, not listed; a wrong type is
 * replaced by the default and listed), and `unknown`, sorted (a particle field is named `particles.count`).
 */
export function settingsView(raw) {
  if (!isObject(raw)) throw new TypeError('settingsView: raw must be an object');
  const unknown = [];
  const view = {};
  for (const name of TOP_LEVEL_SETTINGS) {
    if (name === 'particles') continue;
    const rule = SETTINGS_FIELDS[name];
    const present = Object.hasOwn(raw, name);
    if (present && rule.valid(raw[name])) view[name] = raw[name];
    else {
      view[name] = rule.default;
      if (present) unknown.push(name);
    }
  }
  const hasParticles = Object.hasOwn(raw, 'particles');
  if (hasParticles && !isObject(raw.particles)) unknown.push('particles');
  const p = hasParticles && isObject(raw.particles) ? raw.particles : {};
  const has = (name) => Object.hasOwn(p, name);
  let on = SETTINGS_FIELDS['particles.on'].default;
  if (has('on') && isBoolean(p.on)) on = p.on;
  else if (has('on')) unknown.push('particles.on');
  let count = PARTICLE_DEFAULT_COUNT;
  if (has('count') && Number.isSafeInteger(p.count)) count = clampInt(p.count);
  else if (has('count')) unknown.push('particles.count');
  let max = Math.min(Math.max(PARTICLE_DEFAULT_MAX, count), PARTICLE_CAP);
  if (has('max') && Number.isSafeInteger(p.max)) max = clampInt(p.max);
  else if (has('max')) unknown.push('particles.max');
  view.particles = Object.freeze({ on, count: Math.min(count, max), max });
  view.unknown = Object.freeze(unknown.sort());
  return sealView(view);
}

/**
 * A new raw `mp.settings` from `raw` and a patch: the copy rule of `patchItem`. Every patch field is a top-level field
 * of SETTINGS_FIELDS with a valid value; `patch.particles` is an object of particle fields, merged into `raw.particles`
 * when that is an object (its unknown fields kept), else into `{}`.
 */
export function patchSettings(raw, patch) {
  checkRawArg('patchSettings', raw);
  checkObjectArg('patchSettings', 'patch', patch);
  const keys = keysOf(patch);
  for (const key of keys) {
    if (!isTopLevelSetting(key)) throw new TypeError(`patchSettings: patch.${key} is not a settings field`);
    if (!SETTINGS_FIELDS[key].valid(patch[key])) throw new TypeError(`patchSettings: patch.${key} is not a valid value`);
  }
  if (Object.hasOwn(patch, 'particles')) {
    for (const key of keysOf(patch.particles)) {
      const full = `particles.${key}`;
      if (!Object.hasOwn(SETTINGS_FIELDS, full) || !PARTICLE_FIELDS.includes(full)) throw new TypeError(`patchSettings: patch.particles.${key} is not a particle field`);
      if (!SETTINGS_FIELDS[full].valid(patch.particles[key])) throw new TypeError(`patchSettings: patch.particles.${key} is not a valid value`);
    }
  }
  const out = copyOf(raw);
  for (const key of keys) {
    if (key === 'particles') {
      const merged = isObject(raw.particles) ? copyOf(raw.particles) : {};
      for (const sub of keysOf(patch.particles)) defineData(merged, sub, patch.particles[sub]);
      defineData(out, key, merged);
    } else {
      defineData(out, key, patch[key]);
    }
  }
  return out;
}

/**
 * The value made valid for import (§4.13): a valid value as it is, a safe integer of an integer field clamped into its
 * range, anything else `undefined` (not importable). `field` is a leaf name: a top-level field or `particles.on`,
 * `particles.count`, `particles.max`; `particles` itself and any other name is a TypeError.
 */
export function clampSetting(field, value) {
  if (typeof field !== 'string' || !Object.hasOwn(SETTINGS_FIELDS, field) || field === 'particles') {
    throw new TypeError('clampSetting: field is not a settings leaf field');
  }
  const rule = SETTINGS_FIELDS[field];
  if (rule.clamp) return Number.isSafeInteger(value) ? rule.clamp(value) : undefined;
  return rule.valid(value) ? value : undefined;
}

/**
 * §4.5's seeding from classic's keys: the raw strings (or null) of `hw.sort`, `hw.particles`, `hw.particlesCount` and
 * `hw.particlesMax`. `sort` is the stored value if it is one of the four, else 'manual'; `on` unless `particles` is
 * '0'; `count` and `max` by classic's `particleSettingsOf`.
 */
export function seedSettings(raws) {
  checkObjectArg('seedSettings', 'argument', raws);
  const { sort, particles, particlesCount, particlesMax } = raws;
  const isWhole = (v) => typeof v === 'string' && /^[0-9]+$/.test(v);
  const count = isWhole(particlesCount) ? Math.min(Number(particlesCount), PARTICLE_CAP) : PARTICLE_DEFAULT_COUNT;
  const max = isWhole(particlesMax) ? Math.min(Number(particlesMax), PARTICLE_CAP) : Math.min(Math.max(PARTICLE_DEFAULT_MAX, count), PARTICLE_CAP);
  return {
    sort: typeof sort === 'string' && SORTS.includes(sort) ? sort : 'manual',
    particles: { on: particles !== '0', count: Math.min(count, max), max },
  };
}

/**
 * The sort the page shows (v1.3.6, §4.5 "Sort: `hw.sort`"; B27). `raw` is a parsed `mp.settings` object (`{}` for an absent, empty or
 * unreadable key), `classicSort` the raw string of `hw.sort` or null (anything but a string counts as absent). A `raw.sort` that is one of
 * `SORTS` is the user's (`stored: true`); every other case is seeded by `seedSettings`' rule, read each time (`stored: false`). Returns a
 * frozen `{ sort, stored }`. Nothing is read or written.
 */
export function sortOf(raw, classicSort) {
  checkObjectArg('sortOf', 'raw', raw);
  if (Object.hasOwn(raw, 'sort') && typeof raw.sort === 'string' && SORTS.includes(raw.sort)) return Object.freeze({ sort: raw.sort, stored: true });
  return Object.freeze({ sort: seedSettings({ sort: classicSort }).sort, stored: false });
}

/**
 * The new raw `mp.settings` for choosing `sort`, or `null` when it is the sort the page already shows (stored or seeded). Every other
 * field of `raw` is kept (`patchSettings`' copy rule). A `sort` that is not one of `SORTS` is a TypeError.
 */
export function sortPatch(raw, classicSort, sort) {
  checkRawArg('sortPatch', raw);
  if (typeof sort !== 'string' || !SORTS.includes(sort)) throw new TypeError('sortPatch: sort must be one of the four sorts');
  if (sortOf(raw, classicSort).sort === sort) return null;
  return patchSettings(raw, { sort });
}

/** The three values of the type filter (§4.5, v1.4.0). */
export const FILTER_TYPES = Object.freeze(['all', 'tasks', 'events']);

/**
 * The type filter the page shows (v1.4.0, §4.5 "filterType"). `raw` is a parsed `mp.settings` object (`{}` for an absent, empty or
 * unreadable key). A `raw.filterType` that is one of `FILTER_TYPES` is the user's (`stored: true`); anything else, an unknown stored
 * value included, shows `'all'` (`stored: false`) and is never written back. Returns a frozen `{ type, stored }`. Nothing is written.
 */
export function filterTypeOf(raw) {
  checkObjectArg('filterTypeOf', 'raw', raw);
  if (Object.hasOwn(raw, 'filterType') && typeof raw.filterType === 'string' && FILTER_TYPES.includes(raw.filterType)) {
    return Object.freeze({ type: raw.filterType, stored: true });
  }
  return Object.freeze({ type: 'all', stored: false });
}

/**
 * The new raw `mp.settings` for choosing the type filter `type`, or `null` when it is what `filterTypeOf` already shows. Every other
 * field of `raw` is kept (`patchSettings`' copy rule). A `type` outside `FILTER_TYPES` is a TypeError.
 */
export function filterTypePatch(raw, type) {
  checkRawArg('filterTypePatch', raw);
  if (typeof type !== 'string' || !FILTER_TYPES.includes(type)) throw new TypeError('filterTypePatch: type must be one of the three types');
  if (filterTypeOf(raw).type === type) return null;
  return patchSettings(raw, { filterType: type });
}

/** The two views of the toolbar's List | Calendar (§4.5 "view", v1.5.0). */
export const VIEW_CHOICES = Object.freeze(['list', 'calendar']);

/**
 * The view the page shows (v1.5.0, §4.5 "view"; the field exists since v1.2). `raw` is a parsed `mp.settings` object (`{}` for an absent,
 * empty or unreadable key). A `raw.view` that is one of `VIEW_CHOICES` is the user's (`stored: true`); anything else, an unknown stored
 * value included, shows `'list'` (`stored: false`) and is never written back. Returns a frozen `{ view, stored }`. Nothing is written.
 */
export function viewOf(raw) {
  checkObjectArg('viewOf', 'raw', raw);
  if (Object.hasOwn(raw, 'view') && typeof raw.view === 'string' && VIEW_CHOICES.includes(raw.view)) {
    return Object.freeze({ view: raw.view, stored: true });
  }
  return Object.freeze({ view: 'list', stored: false });
}

/**
 * The new raw `mp.settings` for showing `view`, or `null` when it is what `viewOf` already shows. Every other field of `raw` is kept
 * (`patchSettings`' copy rule; `calendarMode` among them). A `view` outside `VIEW_CHOICES` is a TypeError.
 */
export function viewPatch(raw, view) {
  checkRawArg('viewPatch', raw);
  if (typeof view !== 'string' || !VIEW_CHOICES.includes(view)) throw new TypeError('viewPatch: view must be one of the two views');
  if (viewOf(raw).view === view) return null;
  return patchSettings(raw, { view });
}

/** The two ranges of the calendar's Month | Week (§4.5 "calendarMode", v1.5.1). */
export const CALENDAR_MODES = Object.freeze(['month', 'week']);

/**
 * The calendar range the page shows (v1.5.1, §4.5 "calendarMode"; the field exists since v1.2). `raw` is a parsed `mp.settings` object (`{}`
 * for an absent, empty or unreadable key). A `raw.calendarMode` that is one of `CALENDAR_MODES` is the user's (`stored: true`); anything else,
 * an unknown stored value included, shows `'month'` (`stored: false`) and is never written back. Returns a frozen `{ mode, stored }`. Nothing
 * is written.
 */
export function calendarModeOf(raw) {
  checkObjectArg('calendarModeOf', 'raw', raw);
  if (Object.hasOwn(raw, 'calendarMode') && typeof raw.calendarMode === 'string' && CALENDAR_MODES.includes(raw.calendarMode)) {
    return Object.freeze({ mode: raw.calendarMode, stored: true });
  }
  return Object.freeze({ mode: 'month', stored: false });
}

/**
 * The new raw `mp.settings` for showing `mode`, or `null` when it is what `calendarModeOf` already shows. Every other field of `raw` is kept
 * (`patchSettings`' copy rule; `view` among them). A `mode` outside `CALENDAR_MODES` is a TypeError.
 */
export function calendarModePatch(raw, mode) {
  checkRawArg('calendarModePatch', raw);
  if (typeof mode !== 'string' || !CALENDAR_MODES.includes(mode)) throw new TypeError('calendarModePatch: mode must be one of the two modes');
  if (calendarModeOf(raw).mode === mode) return null;
  return patchSettings(raw, { calendarMode: mode });
}

/**
 * Whether the page shows each card's created date (v1.4.1, §4.5 "showCreated"). `raw` is a parsed `mp.settings` object (`{}` for an
 * absent, empty or unreadable key). A `raw.showCreated` that is a boolean is the user's (`stored: true`); anything else shows off
 * (`stored: false`) and is never written back. There is no classic seed. Returns a frozen `{ on, stored }`. Nothing is written.
 */
export function showCreatedOf(raw) {
  checkObjectArg('showCreatedOf', 'raw', raw);
  if (Object.hasOwn(raw, 'showCreated') && typeof raw.showCreated === 'boolean') {
    return Object.freeze({ on: raw.showCreated, stored: true });
  }
  return Object.freeze({ on: false, stored: false });
}

/**
 * The new raw `mp.settings` for turning the created date `on` or off, or `null` when it is what `showCreatedOf` already shows. Built from
 * the raw object, never from `settingsView` (a first write must not store the seeded sort or particle values, §4.5); every other field of
 * `raw` is kept (`patchSettings`' copy rule). A non-boolean `on` is a TypeError.
 */
export function showCreatedPatch(raw, on) {
  checkRawArg('showCreatedPatch', raw);
  if (typeof on !== 'boolean') throw new TypeError('showCreatedPatch: on must be a boolean');
  if (showCreatedOf(raw).on === on) return null;
  return patchSettings(raw, { showCreated: on });
}

/**
 * Whether the page shows the toolbar's Search button (v1.4.3, §4.5 "toolbarSearch"; the field exists since v1.2). `raw` is a parsed
 * `mp.settings` object (`{}` for an absent, empty or unreadable key). A `raw.toolbarSearch` that is a boolean is the user's (`stored: true`);
 * anything else shows off (`stored: false`) and is never written back. There is no classic seed. Returns a frozen `{ on, stored }`. Nothing
 * is written.
 */
export function toolbarSearchOf(raw) {
  checkObjectArg('toolbarSearchOf', 'raw', raw);
  if (Object.hasOwn(raw, 'toolbarSearch') && typeof raw.toolbarSearch === 'boolean') {
    return Object.freeze({ on: raw.toolbarSearch, stored: true });
  }
  return Object.freeze({ on: false, stored: false });
}

/**
 * The new raw `mp.settings` for turning the toolbar's Search button `on` or off, or `null` when it is what `toolbarSearchOf` already shows.
 * Built from the raw object, never from `settingsView` (a first write must not store the seeded sort or particle values, §4.5); every other
 * field of `raw` is kept (`patchSettings`' copy rule). A non-boolean `on` is a TypeError.
 */
export function toolbarSearchPatch(raw, on) {
  checkRawArg('toolbarSearchPatch', raw);
  if (typeof on !== 'boolean') throw new TypeError('toolbarSearchPatch: on must be a boolean');
  if (toolbarSearchOf(raw).on === on) return null;
  return patchSettings(raw, { toolbarSearch: on });
}

/**
 * The new raw `mp.settings` for the default task color `color` (`null`: none), or `null` when there is nothing to write (v1.4.4, §4.5):
 * the RAW field already holds that color (the same by `hex6`), or `null` is asked and the field is absent or exactly `null`. So a stored
 * value the schema refuses (a hand edit) is replaced by the user's pick, `null` included. Built from the raw object, never from
 * `settingsView`; a color is written as `hex6`; every other field of `raw` is kept.
 */
export function defaultColorPatch(raw, color) {
  checkRawArg('defaultColorPatch', raw);
  if (color !== null && !isHexColor(color)) throw new TypeError('defaultColorPatch: color must be a hex color or null');
  const stored = Object.hasOwn(raw, 'defaultColor') ? raw.defaultColor : undefined;
  if (color === null) return stored === undefined || stored === null ? null : patchSettings(raw, { defaultColor: null });
  const value = hex6(color);
  if (isHexColor(stored) && hex6(stored) === value) return null;
  return patchSettings(raw, { defaultColor: value });
}

/**
 * The new raw `mp.settings` for the default icon `id` (`null`: none), or `null` when there is nothing to write: `defaultColorPatch`'s twin
 * over `defaultIconId`. A stored value that is not a file id makes `settingsHolders` incomplete (which stops every file delete) until it
 * is replaced here.
 */
export function defaultIconPatch(raw, id) {
  checkRawArg('defaultIconPatch', raw);
  if (id !== null && !isFileId(id)) throw new TypeError('defaultIconPatch: id must be a file id or null');
  const stored = Object.hasOwn(raw, 'defaultIconId') ? raw.defaultIconId : undefined;
  if (stored === id || (id === null && stored === undefined)) return null;
  return patchSettings(raw, { defaultIconId: id });
}

function checkEventArgs(fn, view, now) {
  if (!isObject(view)) throw new TypeError(`${fn}: view must be an object`);
  if (typeof now !== 'number' || !Number.isFinite(now)) throw new TypeError(`${fn}: now must be a finite number`);
}

/**
 * v1.4.0, the brief's item 2: an event that is over: `view.kind === 'event'`, it has an end (`eventEndInstant` of its own date and
 * times) and `now` (ms, passed by the caller; this module never reads the clock) is at or after it. An undated event has no end
 * and is never over. A task, or an item of an unknown kind (its view says `'task'`), is never over.
 */
export function isEventOver(view, now) {
  checkEventArgs('isEventOver', view, now);
  if (view.kind !== 'event') return false;
  const end = eventEndInstant(view.due, view.dueTime, view.endTime);
  return end !== null && now >= end;
}

/**
 * The one "past" rule (v1.4.0): an event that is dismissed (`view.completed === true`, either app wrote it) or over. The list, the
 * counts, Settings › Data, the store's Clear and the clock all use it; nothing else decides "past".
 */
export function isPastEvent(view, now) {
  checkEventArgs('isPastEvent', view, now);
  return view.kind === 'event' && (view.completed === true || isEventOver(view, now));
}

const wholeNumberString = (v) => typeof v === 'string' && /^[0-9]+$/.test(v);

/**
 * The particle values the page shows, per field (v1.3.4). `raw` is a parsed `mp.settings` object (`{}` for an absent, empty
 * or unreadable key), `classicRaws` the raw strings of classic's `hw.particles`, `hw.particlesCount` and `hw.particlesMax`
 * (anything but a string counts as absent). A field `mp.settings.particles` holds with a valid type (`on` a boolean, `count`
 * and `max` safe integers, clamped into 0..1,000,000) is the user's; every other field is seeded from classic's keys by
 * `seedSettings`' rule, read each time. Returns a frozen `{ on, count, max, stored }`, `stored.x` saying whether `x` was a
 * stored field. Nothing is written.
 */
export function particlesOf(raw, classicRaws) {
  checkObjectArg('particlesOf', 'raw', raw);
  checkObjectArg('particlesOf', 'classicRaws', classicRaws);
  const p = Object.hasOwn(raw, 'particles') && isObject(raw.particles) ? raw.particles : {};
  const own = (name) => (Object.hasOwn(p, name) ? p[name] : undefined);
  const raws = {};
  for (const name of Object.keys(PARTICLE_SEED_KEYS)) raws[name] = Object.hasOwn(classicRaws, name) ? classicRaws[name] : undefined;
  const storedOn = isBoolean(own('on'));
  const storedCount = Number.isSafeInteger(own('count'));
  const storedMax = Number.isSafeInteger(own('max'));
  const on = storedOn ? p.on : raws.particles !== '0';
  let count0 = PARTICLE_DEFAULT_COUNT;
  if (storedCount) count0 = clampInt(p.count);
  else if (wholeNumberString(raws.particlesCount)) count0 = Math.min(Number(raws.particlesCount), PARTICLE_CAP);
  let max = Math.min(Math.max(PARTICLE_DEFAULT_MAX, count0), PARTICLE_CAP);
  if (storedMax) max = clampInt(p.max);
  else if (wholeNumberString(raws.particlesMax)) max = Math.min(Number(raws.particlesMax), PARTICLE_CAP);
  return Object.freeze({ on, count: Math.min(count0, max), max, stored: Object.freeze({ on: storedOn, count: storedCount, max: storedMax }) });
}

const isCount = (v) => Number.isSafeInteger(v) && v >= 0 && v <= PARTICLE_CAP;

/**
 * The particle values after a change, pure. `values` is `{ on, count, max }`; `change` has exactly one own key: `on` (a
 * boolean), `count` (a safe integer 0..1,000,000, kept at or below Max), `max` (a safe integer 1..1,000,000, which lowers
 * `count` with it) or `reset` (exactly `true`: `count` to the smaller of 5,000 and Max). Returns a frozen `{ on, count, max }`.
 */
export function nextParticles(values, change) {
  checkObjectArg('nextParticles', 'values', values);
  const bad = () => new TypeError('nextParticles: change is not a valid particle change');
  if (!isObject(change)) throw bad();
  const keys = Object.keys(change);
  if (keys.length !== 1) throw bad();
  const key = keys[0];
  const v = change[key];
  const { on, count, max } = values;
  if (key === 'on' && isBoolean(v)) return Object.freeze({ on: v, count, max });
  if (key === 'count' && isCount(v)) return Object.freeze({ on, count: Math.min(v, max), max });
  if (key === 'max' && isCount(v) && v >= 1) return Object.freeze({ on, count: Math.min(count, v), max: v });
  if (key === 'reset' && v === true) return Object.freeze({ on, count: Math.min(PARTICLE_DEFAULT_COUNT, max), max });
  throw bad();
}

/**
 * The new raw `mp.settings` of a particle change, or `null` when nothing would change. The patch writes exactly what the page
 * shows: every field that is not stored (the snapshot of classic's keys), every stored field whose stored value differs from the
 * shown one, and every field the change moved. Unknown fields of `particles` and every other field of `raw` are kept.
 */
export function particlesPatch(raw, classicRaws, change) {
  checkRawArg('particlesPatch', raw);
  const cur = particlesOf(raw, classicRaws);
  const next = nextParticles(cur, change);
  if (next.on === cur.on && next.count === cur.count && next.max === cur.max) return null;
  const p = Object.hasOwn(raw, 'particles') && isObject(raw.particles) ? raw.particles : {};
  const fields = {};
  for (const name of ['on', 'count', 'max']) {
    if (!cur.stored[name] || p[name] !== cur[name] || next[name] !== cur[name]) fields[name] = next[name];
  }
  return patchSettings(raw, { particles: fields });
}

// ---------- mp.tiles (§4.5) ----------

/** The valid, de-duplicated entries of `list` (first-seen order), and whether it lost any. */
function validEntries(list, valid) {
  const seen = new Set();
  const out = [];
  for (const e of list) {
    if (valid(e) && !seen.has(e)) { seen.add(e); out.push(e); }
  }
  return out;
}

/** The view of `mp.tiles` ({ colors, icons }): frozen { colors, icons, unknown }. */
export function tilesView(raw) {
  if (!isObject(raw)) throw new TypeError('tilesView: raw must be an object');
  const unknown = [];
  const view = {};
  for (const [name, valid] of [['colors', isHexColor], ['icons', isFileId]]) {
    const present = Object.hasOwn(raw, name);
    if (present && Array.isArray(raw[name])) {
      view[name] = Object.freeze(validEntries(raw[name], valid));
      if (view[name].length !== raw[name].length) unknown.push(name);
    } else {
      view[name] = Object.freeze([]);
      if (present) unknown.push(name);
    }
  }
  view.unknown = Object.freeze(unknown.sort());
  return sealView(view);
}

/** A new raw `mp.tiles` from `raw` and a patch of `colors` and `icons` (arrays of valid, distinct entries): the copy rule. */
export function patchTiles(raw, patch) {
  checkRawArg('patchTiles', raw);
  checkObjectArg('patchTiles', 'patch', patch);
  const keys = keysOf(patch);
  for (const key of keys) {
    const valid = key === 'colors' ? isHexColor : key === 'icons' ? isFileId : null;
    if (valid === null) throw new TypeError(`patchTiles: patch.${key} is not a tiles field`);
    const list = patch[key];
    if (!Array.isArray(list) || !list.every(valid)) throw new TypeError(`patchTiles: patch.${key} must be an array of valid entries`);
    if (new Set(list).size !== list.length) throw new TypeError(`patchTiles: patch.${key} has a duplicate entry`);
  }
  const out = copyOf(raw);
  for (const key of keys) defineData(out, key, patch[key].slice());
  return out;
}

const TILE_OPS = Object.freeze(['add', 'index', 'remove']);

/**
 * One change to a tile field of a raw `mp.tiles` (v1.4.4, §4.5). `name` is 'colors' or 'icons'; `op` is `{ add: value }`,
 * `{ add: value, index }` (an integer of 0 or more, cut to the length) or `{ remove: value }`. Returns a frozen `{ next, why, index }`:
 * `next` the new raw through `patchTiles`, or `null` with `why` 'present', 'absent' or 'unknown'; `index` where the value went, was
 * removed from or already is (-1 for 'absent' and 'unknown'). Colors are matched by `hex6` and added as `hex6`; a remove takes every
 * entry of the same color out. A field with an entry the schema refuses is never rewritten ('unknown'): `patchTiles` takes whole arrays,
 * so the refused entry would be lost. The other field still works.
 */
export function tilePatch(raw, name, op) {
  checkRawArg('tilePatch', raw);
  if (name !== 'colors' && name !== 'icons') throw new TypeError("tilePatch: name must be 'colors' or 'icons'");
  checkObjectArg('tilePatch', 'op', op);
  const keys = keysOf(op);
  const adding = Object.hasOwn(op, 'add');
  const removing = Object.hasOwn(op, 'remove');
  if (adding === removing || keys.some((k) => !TILE_OPS.includes(k)) || (removing && keys.length !== 1)) {
    throw new TypeError('tilePatch: op must be { add }, { add, index } or { remove }');
  }
  const colors = name === 'colors';
  const value = adding ? op.add : op.remove;
  if (!(colors ? isHexColor(value) : isFileId(value))) {
    throw new TypeError(`tilePatch: op.${adding ? 'add' : 'remove'} must be ${colors ? 'a hex color' : 'a file id'}`);
  }
  const hasIndex = Object.hasOwn(op, 'index');
  if (hasIndex && !(Number.isSafeInteger(op.index) && op.index >= 0)) throw new TypeError('tilePatch: op.index must be an integer of 0 or more');
  const done = (next, why, index) => Object.freeze({ next, why, index });
  if (tilesView(raw).unknown.includes(name)) return done(null, 'unknown', -1);
  const list = Object.hasOwn(raw, name) ? raw[name] : [];
  const wanted = colors ? hex6(value) : value;
  const same = colors ? (entry) => hex6(entry) === wanted : (entry) => entry === wanted;
  const at = list.findIndex(same);
  if (removing) {
    if (at < 0) return done(null, 'absent', -1);
    return done(patchTiles(raw, { [name]: list.filter((entry) => !same(entry)) }), null, at);
  }
  if (at >= 0) return done(null, 'present', at);
  const to = hasIndex ? Math.min(op.index, list.length) : list.length;
  const next = list.slice();
  next.splice(to, 0, wanted);
  return done(patchTiles(raw, { [name]: next }), null, to);
}
