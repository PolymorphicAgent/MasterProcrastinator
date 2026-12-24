// src/ui/settings/theme-model.js (v1.6.0, item 5; roadmap section 7 v1.6.0, F3's editor): everything Settings › Appearance says about themes, and
// the decisions that need no DOM. Pure: it has no DOM, no storage, no clock, logs nothing and never writes. A theme's name is text: the surfaces
// put these strings in the page with `textContent` or as attribute values, and a name is cut as `data-model.js`' `cutName` cuts it.
//
//   THEME_WORDS, THEME_GROUPS          every sentence (a later version changes one here and in no other place); F3's groups and labels
//   themeText(action, result, name)    the toast of a result of theme/library.js: frozen { text, kind: 'info' | 'error', undo } or null; `name`
//                                      is the theme's, for the one result that doesn't hold it (`gone`)
//   shadowText(shadow)                 a draft's shadow in words (item 7)
//   themesBlocked(state)               over `store.state()`: why Save, Import and × can't work, or null
//   REASON_ID                          the id of the visible line that shows that reason, for the controls that point at it
//   FORCED_ID                          the id of the note about the browser's forced dark colors (v1.6.1), for the light themes' tiles
//
// It must never: show a raw status, reason, cause or key, or put a stored value in an error (a TypeError names the function and the argument).

import { KEYS } from '../../core/schema.js';
import { isPickerShadow } from '../../theme/draft.js';
import { causeText, cutName } from '../data-model.js';
import { WORDS, readOnlyText } from '../list-model.js';

const fail = (fn, what) => new TypeError(`${fn}: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object';

export const REASON_ID = 'mp-themes-reason';
export const FORCED_ID = 'mp-themes-forced';

const quoted = (name) => `“${cutName(name)}”`;

/** F3's three groups of color inputs; the fourth, Effects, holds the particles and the shadow. */
export const THEME_GROUPS = Object.freeze([
  ['Surfaces', [['--bg', 'Background'], ['--surface', 'Surface'], ['--surface-2', 'Surface 2'], ['--border', 'Border']]],
  ['Text', [['--text', 'Text'], ['--muted', 'Muted'], ['--link', 'Links']]],
  ['Brand', [['--primary', 'Primary'], ['--primary-500', 'Primary 500 (hover)'], ['--accent', 'Accent'], ['--ring', 'Ring']]],
].map(([label, fields]) => Object.freeze({ label, fields: Object.freeze(fields.map(([name, text]) => Object.freeze({ name, label: text }))) })));

export const THEME_WORDS = Object.freeze({
  // the note while the browser forces its dark colors (v1.6.1): what the page shows, never what is stored; `forced`, then one of the two
  forced: 'Your browser is forcing dark colors on this page, so light themes can\'t show, nor can changes to one in the editor.',
  forcedKept: (name, shown) => ` The page shows ${quoted(shown)} in place of ${quoted(name)} until that stops.`,
  forcedPick: ' A light theme you pick shows when that stops.',
  // the editor
  title: 'Theme editor',
  hintPreset: (name) => `Editing a copy of ${quoted(name)}. Changes show on the whole page; save to keep them.`,
  hintCustom: (name) => `Editing ${quoted(name)}. Changes show on the whole page. Save replaces it; give it a new name to save a copy.`,
  /** The editor's hint for a light draft while the browser forces its dark colors. */
  hintForced: (name, custom) => (custom
    ? `Editing ${quoted(name)}. With a light background, its changes can't show while your browser forces dark colors. Save replaces it; give it a new name to save a copy.`
    : `Editing a copy of ${quoted(name)}. With a light background, its changes can't show while your browser forces dark colors; save to keep them.`),
  effects: 'Effects',
  particleColor: 'Particle color',
  particleOpacity: 'Particle opacity',
  shadowDirection: 'Shadow direction',
  shadowColor: 'Shadow color',
  defaultShadow: 'Default shadow',
  customShadow: 'Custom shadow, kept until you move the dot',
  // the sample card
  sampleTitle: 'Preview',
  sampleCard: 'A card sitting on this surface',
  sampleMuted: 'Muted text and',
  sampleLink: 'a link',
  samplePrimary: 'Primary button',
  sampleButton: 'Default button',
  // the name and the buttons
  nameLabel: 'Theme name',
  customName: (name) => `Custom ${name}`,
  emptyName: (name) => `Left empty, it is saved as ${quoted(name)}.`,
  save: 'Save as custom theme',
  reset: 'Reset',
  importTheme: 'Import theme…',
  exportTheme: 'Export theme',
  // the question before an overwrite
  replaceTitle: (name) => `Replace ${quoted(name)}?`,
  replaceText: 'Its colors, particles and shadow become the ones in the editor. This can\'t be undone.',
  replaceChanged: 'It was changed elsewhere meanwhile, and that change is replaced too.',
  replaceUnreadable: (n) => (n === 1
    ? '1 of its values can\'t be read here and is replaced by the one shown.'
    : `${n} of its values can't be read here and are replaced by the ones shown.`),
  replace: 'Replace',
  cancel: 'Cancel',
  // the toasts
  saved: (name) => `Saved ${quoted(name)}.`,
  notSavedExists: (name) => `${quoted(name)} wasn't saved: a theme with that name is already there.`,
  notActive: (name) => `${quoted(name)} was saved, but couldn't be made the active theme.`,
  remove: (name) => `Delete the theme ${quoted(name)}`,
  deleted: (name) => `Deleted the theme ${quoted(name)}.`,
  alreadyBack: 'Nothing to undo: the theme is already back.',
  alreadyDeleted: (name) => `${quoted(name)} was already deleted.`,
  imported: (name, replaced) => {
    const lead = `Imported ${quoted(name)}.`;
    if (!(replaced > 0)) return lead;
    return `${lead} ${replaced === 1 ? '1 value that was missing or couldn\'t be read was' : `${replaced} values that were missing or couldn't be read were`} replaced or left out.`;
  },
  // why a control can't work, and why a file is refused
  unreadable: 'Your saved themes can\'t be read, so none can be saved. Export or reset them from the notice under the toolbar.',
  fileTooLarge: 'This file is too large to be a theme.',
  notTheme: 'This file isn\'t a theme file.',
  fullExport: 'This is an export of your tasks, not a theme file. Import it in Settings › Data.',
  newer: 'This theme file was made by a newer version of the app. Reload to update, then try again.',
});

// ---------- the toasts of the results ----------

export const THEME_ACTIONS = Object.freeze(['save', 'remove', 'restore', 'import']);
const LEAD = Object.freeze({
  save: 'The theme wasn\'t saved', remove: 'The theme wasn\'t deleted', restore: 'The theme wasn\'t brought back', import: 'Nothing was imported',
});

/** An Undo that is refused or fails carries Undo again: the removed entries it holds are the only copy. */
const said = (text, kind = 'info', undo = false) => Object.freeze({ text, kind, undo });

function refusalOf(action, result) {
  switch (result.reason) {
    case 'malformed': return THEME_WORDS.unreadable;
    case 'read-only': return readOnlyText(result.why);
    case 'size': return `${LEAD[action]}: your saved themes would be too large for the browser.`;
    case 'too-large': return THEME_WORDS.fileTooLarge;
    case 'not-json':
    case 'not-theme': return THEME_WORDS.notTheme;
    case 'full-export': return THEME_WORDS.fullExport;
    case 'newer': return THEME_WORDS.newer;
    case 'closed':
    case 'not-loaded': return WORDS.reload;
    default: return `${LEAD[action]}: ${causeText(result.cause)}.`;
  }
}

/**
 * The toast of a result of theme/library.js, frozen { text, kind, undo } (`undo`: the toast carries an Undo), or null for no toast. `action` is
 * one of `THEME_ACTIONS`; a done Undo says nothing.
 */
export function themeText(action, result, name = '') {
  if (!THEME_ACTIONS.includes(action)) throw fail('themeText', 'action must be one of THEME_ACTIONS');
  if (!isObj(result) || typeof result.status !== 'string') throw fail('themeText', 'result must be a result');
  const again = action === 'restore';
  switch (result.status) {
    case 'saved': return said(THEME_WORDS.saved(result.name));
    case 'imported': return said(THEME_WORDS.imported(result.name, result.replaced));
    case 'removed': return said(THEME_WORDS.deleted(result.removed.name), 'info', true);
    case 'gone': return said(THEME_WORDS.alreadyDeleted(name));
    case 'restored': return null;
    case 'exists': return action === 'restore' ? said(THEME_WORDS.alreadyBack) : said(THEME_WORDS.notSavedExists(result.name), 'error');
    case 'refused': return said(refusalOf(action, result), 'error', again);
    default: return said(`${LEAD[action]}: ${causeText(result.cause)}.`, 'error', again);
  }
}

// ---------- the shadow, and why a control can't work ----------

/** A draft's shadow (`null`, or a theme shadow) in words: the default one, the picker's offsets and blur, or a custom one. */
export function shadowText(shadow) {
  if (shadow === null) return THEME_WORDS.defaultShadow;
  if (!isPickerShadow(shadow)) return THEME_WORDS.customShadow;
  const [x, y, blur] = shadow.split(' ').map((part) => parseFloat(part));
  const moves = [];
  if (y !== 0) moves.push(`${Math.abs(y)} px ${y > 0 ? 'down' : 'up'}`);
  if (x !== 0) moves.push(`${Math.abs(x)} px ${x > 0 ? 'right' : 'left'}`);
  return `${moves.length === 0 ? 'centered' : moves.join(', ')}, blur ${blur} px`;
}

/** Why Save, Import and × can't work: the page is read-only, or the saved themes can't be read; else null. */
export function themesBlocked(state) {
  if (!isObj(state)) throw fail('themesBlocked', 'state must be an object');
  if (state.readOnly !== null && state.readOnly !== undefined) return readOnlyText(state.readOnly);
  return isObj(state.groups) && state.groups[KEYS.themes] === 'malformed' ? THEME_WORDS.unreadable : null;
}
