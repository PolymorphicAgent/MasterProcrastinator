// src/theme/library.js (v1.6.0, item 4; roadmap sections 4.4 and 4.7): the UI's one writer of the custom themes (`hw.mp_custom_themes_v1`), a
// list that `/v1/` tabs share, over a store passed in. No DOM.
//
//   saveTheme(store, { draft, name, target, expect })   a new theme, or the overwrite of one that the user was asked about
//   removeTheme(store, id), restoreTheme(store, removed)   the delete and its Undo
//   importTheme(store, text)                             the theme of an `mp-theme` file, added under a new id
//   themeFile(draft, name, now)                          `{ name, text }` of an `mp-theme` file; it writes nothing
//
// Each write is one `store.mutateKey`: it patches, by id, the list as it is in the lock at that moment, and gives every other entry back as
// read, the ones that are not themes included. It never works from the engine's list. A key that can't be read is never written (the store
// refuses it as `malformed`). An overwrite needs `expect`, the JSON text of the entry the question was about: when it is absent or no longer
// what is stored, nothing is written and the result is `exists`, with the entry as it is now, so a user always answers about the very entry
// that is replaced. A stored theme has all eleven variables as `#rrggbb` and four particle numbers, so classic can open, edit and save it.
//
// What each resolves, frozen: `saved`, `exists`, `removed`, `gone`, `restored`, `imported`, `refused` (with `reason`, and `why` of a read-only
// page) or `failed` (with `cause`). A `noop` of the store is never passed on: it means both "nothing to do" and "the same text". Only a
// caller's mistake throws, a TypeError that names the function and the argument, never a value.
//
// It must never: name a browser storage API, write another key (a save's pick is the engine's), log, touch the DOM, or take an id from a file.

import { GROUP_SIZE_LIMIT, IMPORTED_SUFFIX, newThemeId, recognizeFile } from '../core/io.js';
import { KEYS, parseJSON } from '../core/schema.js';
import { THEME_VARS, cleanImportedTheme, isParticleValue, isThemeShadow, themeView } from '../core/themeschema.js';
import { PARTICLE_FIELDS, draftOf } from './draft.js';
import { customThemesOf } from './engine.js';
import { PRESETS, presetById } from './presets.js';

/** The longest name of a stored theme, in UTF-16 code units (`cleanImportedTheme` renames a longer one). */
export const THEME_NAME_MAX = 200;
/** The largest theme file that is read: compare it with `file.size` (bytes) before reading. A text is never longer than its bytes. */
export const THEME_FILE_MAX = 65536;

const THEME_FILE_TYPE = 'mp-theme';
const THEME_FILE_VERSION = 1;
const SLUG_MAX = 40;
const HEX6_RE = /^#[0-9a-f]{6}$/;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = (fn, what) => new TypeError(`${fn}: ${what}`);
const refused = (reason) => ({ status: 'refused', reason });

function checkStore(fn, store) {
  if (!isObject(store) || typeof store.mutateKey !== 'function') throw fail(fn, 'store must be a store');
}

/** The draft's values in a copy of its own, or a TypeError: nothing but the eleven colors, the four numbers and a valid shadow is stored. */
function checkDraft(fn, draft) {
  if (!isObject(draft) || !isObject(draft.vars) || !isObject(draft.particles)) throw fail(fn, 'draft must be a draft');
  const vars = {};
  for (const name of THEME_VARS) {
    if (typeof draft.vars[name] !== 'string' || !HEX6_RE.test(draft.vars[name])) throw fail(fn, `draft.vars must hold ${name} as #rrggbb`);
    vars[name] = draft.vars[name];
  }
  const particles = {};
  for (const field of PARTICLE_FIELDS) {
    if (!isParticleValue(field, draft.particles[field]) || (field === 'h' && draft.particles.h === 360)) throw fail(fn, `draft.particles must hold a valid ${field}`);
    particles[field] = draft.particles[field];
  }
  if (draft.shadow !== null && !isThemeShadow(draft.shadow)) throw fail(fn, 'draft.shadow must be a theme shadow or null');
  return { vars, particles, shadow: draft.shadow };
}

/** At most `max` code units of `text`, never half of a surrogate pair, without a space at its end. */
function cut(text, max) {
  if (text.length <= max) return text;
  const end = /[\ud800-\udbff]/.test(text[max - 1]) ? max - 1 : max;
  return text.slice(0, end).trimEnd();
}

// ---------- The one way to the key ----------

/**
 * One read-modify-write of the themes key. `apply(list)` gets the fresh list and answers `{ result, next }`: what happened, and the list to
 * store (absent when nothing is written). Resolves `result` when the store wrote it, or had nothing to write; else the store's refusal or failure.
 */
async function change(store, name, apply) {
  let answer = null;
  let res;
  try {
    res = await store.mutateKey(KEYS.themes, (list) => {
      answer = apply(list);
      return answer.next ?? null;
    }, { name });
  } catch (error) {
    return Object.freeze({ status: 'failed', cause: 'unexpected', error });
  }
  if ((res.status === 'written' || res.status === 'noop') && answer !== null) return Object.freeze(answer.result);
  const { ctx, ...rest } = res;
  return Object.freeze(rest.status === 'refused' || rest.status === 'failed' ? rest : { status: 'failed', cause: 'unexpected' });
}

const hasId = (entry, id) => isObject(entry) && entry.id === id;

/** The list with `entry` at its end, or a refusal when that takes the key's text over the limit (a list that can't be printed is over it). */
function append(list, entry, result) {
  const next = [...list, entry];
  let length = Infinity;
  try {
    length = JSON.stringify(next).length;
  } catch {
    // too deep to print
  }
  return length > GROUP_SIZE_LIMIT ? { result: refused('size') } : { result, next };
}

/** An entry as the engine shows it, whatever its id. */
const shownOf = (entry) => customThemesOf([{ ...entry, id: 'shown' }])[0];

/** How many of an entry's known values (the variables, the four numbers, or either as a whole) can't be read here. */
function unreadableOf(entry) {
  const known = new Set(['vars', 'particles', ...THEME_VARS.map((n) => `vars.${n}`), ...PARTICLE_FIELDS.map((f) => `particles.${f}`)]);
  return themeView(entry).skipped.filter((n) => known.has(n)).length;
}

// ---------- Save ----------

/** The place of the entry a save would replace: the first with the id `target`, else the first shown one with this name; -1 for none. */
function placeOf(list, target, name) {
  const byId = (id) => list.findIndex((entry) => hasId(entry, id));
  const at = target === null ? -1 : byId(target);
  if (at >= 0) return at;
  const named = customThemesOf(list).find((theme) => theme.name.trim() === name);
  return named === undefined ? -1 : byId(named.id);
}

/** The stored entry with the draft's look: every other field, and every variable and particle field it doesn't know, stay. */
function overwritten(fresh, { vars, particles, shadow }) {
  const next = {
    ...fresh,
    vars: { ...(isObject(fresh.vars) ? fresh.vars : {}), ...vars },
    particles: { ...(isObject(fresh.particles) ? fresh.particles : {}), ...particles },
  };
  if (shadow !== null) next.shadow = shadow;
  else if (isThemeShadow(fresh.shadow)) delete next.shadow;
  return next;
}

/**
 * Save `draft` as the custom theme `name` (trimmed, at most 200 characters). `target` is the id of the custom theme being edited while its name
 * is kept, else null. Resolves `{ status: 'saved', id, name }`; or, when a stored theme would be replaced and `expect` is not its JSON text of
 * now, `{ status: 'exists', id, name, look, seen, changed, unreadable }` with nothing written: its name, its look as a draft, its JSON text (the
 * `expect` of the call that replaces it, with `id` as its `target`), whether an `expect` was given and didn't match, and how many of its known
 * values can't be read here and would be replaced. `refused` with the reason `size` when a new theme doesn't fit.
 */
export async function saveTheme(store, { draft, name, target = null, expect } = {}) {
  checkStore('saveTheme', store);
  const look = checkDraft('saveTheme', draft);
  if (typeof name !== 'string' || name.trim() === '') throw fail('saveTheme', 'name must be a text that is not blank');
  if (target !== null && (typeof target !== 'string' || presetById(target) !== undefined)) throw fail('saveTheme', 'target must be the id of a custom theme or null');
  if (expect !== undefined && typeof expect !== 'string') throw fail('saveTheme', 'expect must be the seen text of an exists result');
  const title = cut(name.trim(), THEME_NAME_MAX);
  return change(store, 'saveTheme', (list) => {
    const at = placeOf(list, target, title);
    if (at < 0) {
      const id = newThemeId();
      const entry = { id, name: title, description: 'Custom theme', isPreset: false, vars: look.vars, particles: look.particles };
      if (look.shadow !== null) entry.shadow = look.shadow;
      return append(list, entry, { status: 'saved', id, name: title });
    }
    const fresh = list[at];
    const shown = shownOf(fresh);
    const seen = JSON.stringify(fresh);
    if (seen !== expect) {
      return {
        result: {
          status: 'exists', id: fresh.id, name: shown.name, look: draftOf(shown), seen, changed: expect !== undefined, unreadable: unreadableOf(fresh),
        },
      };
    }
    const next = [...list];
    next[at] = overwritten(fresh, look);
    return { result: { status: 'saved', id: fresh.id, name: shown.name }, next };
  });
}

// ---------- Delete and its Undo ----------

/**
 * Take every entry with this id out of the list. Resolves `{ status: 'removed', removed }`, where `removed` (`{ id, name, entries }`, the
 * entries as they were stored, each with its place) is what `restoreTheme` puts back and the only copy of them; or `{ status: 'gone', id }`.
 */
export async function removeTheme(store, id) {
  checkStore('removeTheme', store);
  if (typeof id !== 'string' || presetById(id) !== undefined) throw fail('removeTheme', 'id must be the id of a custom theme');
  return change(store, 'removeTheme', (list) => {
    const entries = list.map((entry, index) => ({ index, entry })).filter(({ entry }) => hasId(entry, id));
    if (entries.length === 0) return { result: { status: 'gone', id } };
    const removed = Object.freeze({ id, name: shownOf(entries[0].entry).name, entries: Object.freeze(entries.map(Object.freeze)) });
    return { result: { status: 'removed', removed }, next: list.filter((entry) => !hasId(entry, id)) };
  });
}

/**
 * The Undo of `removeTheme`: put its entries back at their places (at most the end), and move nothing else. Resolves `{ status: 'restored', id }`,
 * or `{ status: 'exists', id }` with nothing written when an entry holds the id again. A refused or failed one can be tried again.
 */
export async function restoreTheme(store, removed) {
  checkStore('restoreTheme', store);
  if (!isObject(removed) || typeof removed.id !== 'string' || !Array.isArray(removed.entries) || removed.entries.length === 0
    || !removed.entries.every((e) => isObject(e) && Number.isSafeInteger(e.index) && e.index >= 0 && hasId(e.entry, removed.id))) {
    throw fail('restoreTheme', 'removed must be what removeTheme gave');
  }
  return change(store, 'restoreTheme', (list) => {
    if (list.some((entry) => hasId(entry, removed.id))) return { result: { status: 'exists', id: removed.id } };
    const next = [...list];
    for (const { index, entry } of removed.entries) next.splice(index, 0, entry);
    return { result: { status: 'restored', id: removed.id }, next };
  });
}

// ---------- Import ----------

/** `{ theme }` of an `mp-theme` file's text, or `{ reason }`: `too-large`, `not-json`, `newer`, `full-export` (of the whole app) or `not-theme`. */
function themeOfFile(text) {
  if (text.length > THEME_FILE_MAX) return { reason: 'too-large' };
  let data;
  try {
    data = parseJSON(text);
  } catch {
    return { reason: 'not-json' };
  }
  if (!isObject(data) || data.type !== THEME_FILE_TYPE) return { reason: recognizeFile(text).ok ? 'full-export' : 'not-theme' };
  if (typeof data.version === 'number' && data.version > THEME_FILE_VERSION) return { reason: 'newer' };
  return isObject(data.theme) ? { theme: data.theme } : { reason: 'not-theme' };
}

/**
 * The entry a file's theme becomes, under the id `id`, and how many of its values were replaced or left out. It is what `cleanImportedTheme`
 * keeps (unknown fields included), with the look of the theme that keeps would show: the eleven variables as `#rrggbb` and the four numbers.
 */
function importedEntry(theme, id) {
  const { id: ignored, ...fields } = theme;
  // a text field drops CR and LF: a name that kept one could not be typed again, so Save would add a copy
  if (typeof fields.name === 'string') fields.name = fields.name.replace(/[\r\n]+/g, ' ').trim();
  const clean = cleanImportedTheme({ id, ...fields });
  const view = themeView({ id, ...fields });
  const look = draftOf(shownOf(fields));
  const lost = [
    ...THEME_VARS.filter((name) => !Object.hasOwn(view.vars, name)),
    ...PARTICLE_FIELDS.filter((field) => !Object.hasOwn(view.particles, field)),
    ...(isObject(fields.vars) ? Object.keys(fields.vars) : []).filter((name) => !THEME_VARS.includes(name) && !Object.hasOwn(clean.vars, name)),
    ...view.skipped.filter((name) => name === 'shadow'),
  ];
  const entry = {
    ...clean, description: 'Imported theme', vars: { ...clean.vars, ...look.vars }, particles: { ...clean.particles, ...look.particles },
  };
  return { entry, replaced: lost.length };
}

/** `name`, or the first of `name (imported)`, `name (imported 2)` and on that is free, shortened to fit. */
function freeName(name, taken) {
  if (!taken.has(name)) return name;
  for (let n = 1; ; n += 1) {
    const suffix = n === 1 ? IMPORTED_SUFFIX : IMPORTED_SUFFIX.replace(')', ` ${n})`);
    const candidate = cut(name, THEME_NAME_MAX - suffix.length) + suffix;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * Add the theme of an `mp-theme` file (classic's, or `themeFile`'s) to the list, under a new id, never the file's own. Resolves
 * `{ status: 'imported', id, name, replaced }`, `replaced` the number of values that were missing or invalid and so replaced or left out; or
 * `refused` with a reason of `themeOfFile` or `size`. The text is hostile: only validated values are stored.
 */
export async function importTheme(store, text) {
  checkStore('importTheme', store);
  if (typeof text !== 'string') throw fail('importTheme', 'text must be a string');
  const file = themeOfFile(text);
  if (file.reason !== undefined) return Object.freeze(refused(file.reason));
  const id = newThemeId();
  const { entry, replaced } = importedEntry(file.theme, id);
  return change(store, 'importTheme', (list) => {
    const taken = new Set([...PRESETS, ...customThemesOf(list)].map((theme) => theme.name.trim()));
    const name = freeName(entry.name, taken);
    return append(list, { ...entry, name }, { status: 'imported', id, name, replaced });
  });
}

// ---------- Export ----------

/** The `mp-theme` file of a draft: classic's format, plus the shadow when there is one (classic's import ignores it). */
export function themeFile(draft, name, now = Date.now()) {
  const { vars, particles, shadow } = checkDraft('themeFile', draft);
  if (typeof name !== 'string') throw fail('themeFile', 'name must be a string');
  if (!Number.isFinite(now)) throw fail('themeFile', 'now must be a finite number');
  const theme = { name: name.trim() === '' ? 'Exported Theme' : name.trim(), vars, particles };
  if (shadow !== null) theme.shadow = shadow;
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-/, '').slice(0, SLUG_MAX).replace(/-$/, '');
  return Object.freeze({
    name: `theme-${slug === '' ? 'custom' : slug}.json`,
    text: JSON.stringify({ version: THEME_FILE_VERSION, type: THEME_FILE_TYPE, exportedAt: new Date(now).toISOString(), theme }, null, 2),
  });
}
