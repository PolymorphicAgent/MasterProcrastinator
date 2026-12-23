// src/ui/tile-model.js (v1.4.4, item 6; roadmap §4.5, §7): everything the saved tiles and defaults decide that needs no DOM. Pure: it imports
// `schema.js`, `ids.js`, the theme presets' `SWATCHES` and `list-model.js`' `errorTextOf` only, has no DOM, no storage, no clock, logs nothing
// and never writes. Every stored string stays a string here: the caller puts it in the page with `textContent` or as an attribute value.
//
//   TILE_WORDS                    every sentence of the feature (the exact strings; tests import them instead of copying)
//   usableName(name)              a file's name worth saying: not empty, and not `blobs.js`' fallback `file` for a record without one
//   tilesShown(group)             over `store.group(KEYS.tiles)`: frozen { colors, icons }, colors as `hex6` without repeats; both empty for an
//                                 unreadable key
//   defaultsShown(group)          over `store.group(KEYS.settings)`: frozen { color, iconId, colorStored }; `color` as `hex6` or null, `iconId` a file
//                                 id or null, `colorStored` true when the raw `defaultColor` is there and not null (a refused value too)
//   colorChoices(group)           over the tiles group: the six `SWATCHES` as { value, label }, then each saved color that is not one of them
//   TILE_ACTIONS, tileText(action, result)   the toast of a tile call's result: frozen { text, kind: 'info' | 'error', undo } or null
//
// It must never: show a view as a value to write, or put a stored value in an error message (a TypeError names the function and the argument).

import { isFileId } from '../core/ids.js';
import { ITEM_FIELDS, KEYS, hex6, readVerdict, tilesView } from '../core/schema.js';
import { SWATCHES } from '../theme/presets.js';
import { errorTextOf } from './list-model.js';

const fail = (fn, what) => new TypeError(`${fn}: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object';
const isColor = ITEM_FIELDS.color.valid;

/** A file's name worth saying: not empty, and not `blobs.js`' fallback for a record without one. */
export const usableName = (name) => typeof name === 'string' && name !== '' && name !== 'file';
const named = (lead, name) => (usableName(name) ? `${lead}: ${name}` : lead);

/** Every sentence of the saved tiles and defaults. A later version changes a sentence here and in no other place. */
export const TILE_WORDS = Object.freeze({
  // the rows
  saveCurrent: '+ Save current',
  saveCurrentColor: 'Save current color',
  saveCurrentIcon: 'Save current icon',
  savedColors: 'Saved colors',
  savedIcons: 'Saved icons',
  // the names of the tiles and their × (`n` is the tile's place, `c` the color, `name` the file's name)
  colorTile: (c) => `Saved color ${c}. Press Delete to remove`,
  iconTile: (n, name) => `${named(`Saved icon ${n}`, name)}. Press Delete to remove`,
  iconTileGone: (n) => `Saved icon ${n}, picture not available. Press Delete to remove`,
  looseIcon: 'Current default icon, not saved as a tile',
  looseIconGone: 'Current default icon, picture not available',
  removeColor: (c) => `Remove saved color ${c}`,
  removeIcon: (n, name) => named(`Remove saved icon ${n}`, name),
  menuColor: (c) => `Color ${c}`,
  // the captions and the hint
  savedIconCaption: 'Saved icon',
  defaultIconCaption: 'Default icon',
  hint: 'Hover or focus a saved tile and press × (or Delete) to remove it.',
  // toasts
  colorSaved: 'Color saved as a reusable tile',
  iconSaved: 'Icon saved as a reusable tile',
  already: 'Already saved',
  colorRemoved: 'Removed saved color',
  iconRemoved: 'Removed saved icon',
  defaultRemoved: 'Removed saved icon. New tasks have no default icon now.',
  defaultNotRestored: "The icon is back, but it couldn't be set as the default again.",
  // reasons and failures
  chooseIcon: 'Choose an icon first.',
  iconsDown: "File storage isn't available right now, so saved icons can't be used or changed.",
  tileGone: "This saved icon's file can't be read. Remove the tile and save the icon again.",
  defaultGone: "The default icon's file can't be read. Choose another icon or None.", // General's loose tile: it has no × to remove
  undoGone: "Couldn't bring the icon back: its file is no longer stored.",
  unknown: "This list holds entries this version doesn't know, so it can't be changed here.",
  unreadable: "Your saved tiles and settings can't be read. See the notice under the toolbar.",
  // Settings › General
  defaultColor: 'Default task color',
  defaultIcon: 'Default icon',
  useTheme: 'Use theme color',
  noneIcon: 'None',
  defaultNote: 'New tasks start with these. Events take the color only.',
});

/** The parsed value of a group of the store, or null when its key is unreadable. */
function valueOf(fn, group, key) {
  if (!isObj(group) || !(group.raw === null || typeof group.raw === 'string')) throw fail(fn, 'group must be a group of the store');
  const verdict = readVerdict(key, group.raw);
  return verdict.state === 'unreadable' ? null : verdict.value;
}

/** The saved tiles a row shows: frozen { colors, icons }. */
export function tilesShown(group) {
  const raw = valueOf('tilesShown', group, KEYS.tiles);
  const view = raw === null ? null : tilesView(raw);
  return Object.freeze({
    colors: Object.freeze(view === null ? [] : [...new Set(view.colors.map(hex6))]),
    icons: Object.freeze(view === null ? [] : [...view.icons]),
  });
}

/** The defaults a new task starts with: frozen { color, iconId, colorStored }. */
export function defaultsShown(group) {
  const raw = valueOf('defaultsShown', group, KEYS.settings) ?? {};
  const color = Object.hasOwn(raw, 'defaultColor') ? raw.defaultColor : null;
  const iconId = Object.hasOwn(raw, 'defaultIconId') ? raw.defaultIconId : null;
  return Object.freeze({
    color: isColor(color) ? hex6(color) : null,
    iconId: isFileId(iconId) ? iconId : null,
    colorStored: color !== null,
  });
}

/** The colors the Set color menus list: the swatches, then the saved colors that are not among them. */
export function colorChoices(group) {
  const swatches = SWATCHES.map((s) => Object.freeze({ value: s.value, label: s.name }));
  const taken = new Set(SWATCHES.map((s) => hex6(s.value)));
  const saved = tilesShown(group).colors.filter((c) => !taken.has(c)).map((c) => Object.freeze({ value: c, label: TILE_WORDS.menuColor(c) }));
  return Object.freeze([...swatches, ...saved]);
}

export const TILE_ACTIONS = Object.freeze(['saveColor', 'saveIcon', 'removeColor', 'removeIcon', 'undoRemove', 'setDefault']);

const said = (text, kind = 'info', undo = false) => Object.freeze({ text, kind, undo });

/** The refusals the tiles say in their own words; null for every other result (`errorTextOf` says those). */
function ownRefusal(action, result) {
  if (result.status !== 'refused') return null;
  switch (result.reason) {
    case 'unknown-entries': return TILE_WORDS.unknown;
    case 'malformed': return TILE_WORDS.unreadable;
    case 'files': return TILE_WORDS.iconsDown;
    case 'file-gone': return action === 'undoRemove' ? TILE_WORDS.undoGone : null;
    default: return null;
  }
}

/**
 * The toast of a tile call's result, frozen { text, kind, undo } (`undo`: the toast carries an Undo), or null for no toast. `action` is one of
 * `TILE_ACTIONS`. A refusal or a failure is an error. A save says what was saved, or `already` for one that is there; a removal that was written
 * says what was removed, with Undo. A new default says nothing, and so does a done Undo, except one that couldn't set the default again.
 */
export function tileText(action, result) {
  if (!TILE_ACTIONS.includes(action)) throw fail('tileText', 'action must be one of TILE_ACTIONS');
  if (!isObj(result) || typeof result.status !== 'string') throw fail('tileText', 'result must be a tile result');
  const bad = ownRefusal(action, result) ?? errorTextOf(result, action);
  if (bad !== null) return said(bad, 'error');
  if (action === 'undoRemove') return result.defaultRestored === false ? said(TILE_WORDS.defaultNotRestored, 'error') : null;
  if (result.status === 'noop') return (action === 'saveColor' || action === 'saveIcon') && result.why === 'present' ? said(TILE_WORDS.already) : null;
  if (result.status !== 'written') return null;
  switch (action) {
    case 'saveColor': return said(TILE_WORDS.colorSaved);
    case 'saveIcon': return said(TILE_WORDS.iconSaved);
    case 'removeColor': return said(TILE_WORDS.colorRemoved, 'info', true);
    case 'removeIcon': return said(result.removed?.wasDefault === true ? TILE_WORDS.defaultRemoved : TILE_WORDS.iconRemoved, 'info', true);
    default: return null; // setDefault
  }
}
