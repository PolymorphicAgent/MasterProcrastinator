// src/ui/tiles.js (v1.4.4, item 7; roadmap §7, F3's `.tiles`): the one row of saved tiles, for the task dialog and Settings › General. It draws what
// it is given and asks its caller for everything else: it holds no store, writes nothing and never draws ahead of a write.
//
//   createTileRow(doc, { kind, label, handleOf, onPick, onRemove, onBlocked, fallback, none }) -> { element, draw(state), focusValue(value), dispose }
//
// `kind` is 'color' or 'icon'; `label` the name of the group; `handleOf(id)` gives a file handle (or null) for an icon; `onPick(value)` and
// `onRemove(value)` take the hex color or the file id (`onPick(null)` is the None tile); `onBlocked(reason)` toasts why a control can't act;
// `fallback()` moves the focus when the row has no tile left to take it; `none` true puts a `None` tile first.
//
// `state` is { values, pressed, loose, blocked }: `values` the saved hex colors or file ids in order, `pressed` the pressed one (null: none, which is
// the None tile when there is one), `loose` a value that is not saved (a last tile with no ×; null or absent: no such tile) and `blocked` null or
// { reason, describedBy }, under which every pick, × and Delete is `aria-disabled` and only says why.
//
// The markup: `div.tiles[role=group]`, per tile `span.tw` > `button.tile[aria-pressed]` and, for a saved value, `button.tx` (×, `tabindex="-1"`: one Tab stop
// per tile, and Delete or Backspace on the tile does the same). `draw` patches by value and never rebuilds a tile, so a focused one keeps the focus;
// when the focused tile (or its ×) goes, or turns into the loose one, the focus moves to the tile now at its place, else the last one, else `fallback()`.
//
// It must never: hold a URL or set one (an icon goes through card.js' `showFile`), put a stored string in an attribute but a hex color and a file's name,
// use an HTML sink, set a `style` string or log. A color reaches the page only through `applyUserColor`.

import { applyUserColor } from '../theme/usercolor.js';
import { showFile } from './card.js';
import { TILE_WORDS, usableName } from './tile-model.js';

const typeError = (what) => new TypeError(`createTileRow: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object';
const isText = (v) => typeof v === 'string';
const KINDS = Object.freeze(['color', 'icon']);
const NONE = 'none';
const keyOf = (value) => (value === null ? NONE : `v ${value}`);

function checkState(state) {
  if (!isObj(state) || !Array.isArray(state.values) || !state.values.every(isText)) throw typeError('state.values must be an array of strings');
  if (state.pressed !== null && !isText(state.pressed)) throw typeError('state.pressed must be a string or null');
  if (state.loose !== undefined && state.loose !== null && !isText(state.loose)) throw typeError('state.loose must be a string or null');
  const { blocked } = state;
  if (blocked !== undefined && blocked !== null && !(isObj(blocked) && isText(blocked.reason))) throw typeError('state.blocked must be { reason, describedBy } or null');
}

/** Set an attribute, or remove it for a value that is not a string. */
function attr(el, name, value) {
  if (isText(value)) el.setAttribute(name, value);
  else el.removeAttribute(name);
}

export function createTileRow(doc, options = {}) {
  if (!isObj(doc) || typeof doc.createElement !== 'function') throw typeError('doc must be a document');
  if (!isObj(options)) throw typeError('options must be an object');
  const { kind, label, handleOf, onPick, onRemove, onBlocked, fallback, none = false } = options;
  if (!KINDS.includes(kind)) throw typeError("kind must be 'color' or 'icon'");
  if (!isText(label)) throw typeError('label must be a string');
  if (kind === 'icon' && typeof handleOf !== 'function') throw typeError('handleOf must be a function');
  for (const [name, fn] of Object.entries({ onPick, onRemove, onBlocked, fallback })) if (typeof fn !== 'function') throw typeError(`${name} must be a function`);

  const element = doc.createElement('div');
  element.className = 'tiles';
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', label);
  element.hidden = true;

  /** key -> { key, value, wrap, tile, x, img, check, name, gone, loose, place } */
  const entries = new Map();
  let order = [];
  let blocked = null;
  let disposed = false;

  const live = (entry) => !disposed && entries.get(entry.key) === entry;

  function button(className) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = className;
    return b;
  }

  /** The names, titles and blocked marks of a tile and its ×. */
  function describe(entry) {
    const { tile, x, value, place, gone } = entry;
    const reason = blocked === null ? null : blocked.reason;
    const name = usableName(entry.name) ? entry.name : null;
    if (value !== null) {
      let text;
      if (kind === 'color') text = TILE_WORDS.colorTile(value);
      else if (entry.loose) text = gone ? TILE_WORDS.looseIconGone : TILE_WORDS.looseIcon;
      else text = gone ? TILE_WORDS.iconTileGone(place) : TILE_WORDS.iconTile(place, entry.name);
      tile.setAttribute('aria-label', text);
    }
    attr(tile, 'title', reason ?? name);
    if (x !== null) {
      x.setAttribute('aria-label', kind === 'color' ? TILE_WORDS.removeColor(value) : TILE_WORDS.removeIcon(place, gone ? '' : entry.name));
      attr(x, 'title', reason);
    }
    for (const control of x === null ? [tile] : [tile, x]) {
      attr(control, 'aria-disabled', blocked === null ? null : 'true');
      attr(control, 'aria-describedby', blocked === null ? null : blocked.describedBy);
    }
  }

  function remove(entry) {
    if (blocked !== null) onBlocked(blocked.reason);
    else onRemove(entry.value);
  }

  function load(entry) {
    showFile(entry.img, null);
    new Promise((resolve) => { resolve(handleOf(entry.value)); }).then((h) => h, () => null).then((handle) => {
      if (!live(entry)) return;
      if (handle === null || handle === undefined) {
        entry.gone = true;
        describe(entry);
        return;
      }
      entry.name = isText(handle.name) ? handle.name : '';
      describe(entry);
      showFile(entry.img, handle, { rasterize: true, isCurrent: () => live(entry) });
    });
  }

  function create(value) {
    const wrap = doc.createElement('span');
    wrap.className = 'tw';
    const tile = button(value === null ? 'tile tile-none' : kind === 'color' ? 'tile sw' : 'tile');
    const entry = { key: keyOf(value), value, wrap, tile, x: null, img: null, check: null, name: '', gone: false, loose: false, place: 0 };
    wrap.append(tile);
    entries.set(entry.key, entry);
    tile.addEventListener('click', () => {
      if (disposed) return;
      if (blocked !== null) onBlocked(blocked.reason);
      else if (entry.gone) onBlocked(entry.loose ? TILE_WORDS.defaultGone : TILE_WORDS.tileGone);
      else onPick(entry.value);
    });
    tile.addEventListener('keydown', (e) => {
      if (disposed || entry.x === null || (e.key !== 'Delete' && e.key !== 'Backspace')) return;
      e.preventDefault();
      e.stopPropagation();
      // one press removes one tile: the focus moves to the next one, so a held key would empty the row and only the last would have an Undo
      if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) remove(entry);
    });
    if (value === null) tile.textContent = TILE_WORDS.noneIcon;
    else if (kind === 'color') applyUserColor(tile, value);
    else {
      entry.img = doc.createElement('img');
      entry.img.alt = '';
      tile.append(entry.img);
      load(entry);
    }
    return entry;
  }

  /** The × of a saved value (none for the None tile and the loose one). */
  function setCross(entry) {
    const wanted = entry.value !== null && !entry.loose;
    if (wanted && entry.x === null) {
      const x = button('tx');
      x.setAttribute('tabindex', '-1');
      x.textContent = '×';
      x.addEventListener('click', () => {
        if (!disposed) remove(entry);
      });
      entry.x = x;
      entry.wrap.append(x);
    } else if (!wanted && entry.x !== null) {
      entry.x.remove();
      entry.x = null;
    }
  }

  /** The pressed state, and the ✓ of a pressed color (the state is never by color alone). */
  function setPressed(entry, pressed) {
    entry.tile.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    if (kind !== 'color' || entry.value === null) return;
    if (pressed && entry.check === null) {
      entry.check = doc.createElement('span');
      entry.check.setAttribute('aria-hidden', 'true');
      entry.check.textContent = '✓';
      entry.tile.append(entry.check);
    } else if (!pressed && entry.check !== null) {
      entry.check.remove();
      entry.check = null;
    }
  }

  function draw(state) {
    checkState(state);
    if (disposed) return;
    const values = [...new Set(state.values)];
    const loose = isText(state.loose) && !values.includes(state.loose) ? state.loose : null;
    const wanted = [...(none === true ? [null] : []), ...values, ...(loose === null ? [] : [loose])];
    const keys = wanted.map(keyOf);

    // what holds the focus now: its place in the row, read before anything moves or goes
    const focused = doc.activeElement;
    const at = order.findIndex((key) => {
      const entry = entries.get(key);
      return entry.tile === focused || (entry.x !== null && entry.x === focused);
    });
    const had = at < 0 ? null : order[at];
    const wasLoose = had !== null && entries.get(had).loose;

    for (const [key, entry] of entries) {
      if (keys.includes(key)) continue;
      entry.wrap.remove();
      entries.delete(key);
    }
    blocked = state.blocked ?? null;
    wanted.forEach((value, i) => {
      const entry = entries.get(keys[i]) ?? create(value);
      entry.loose = loose !== null && value === loose;
      entry.place = i + (none === true ? 0 : 1);
      setCross(entry);
      setPressed(entry, value === state.pressed);
      describe(entry);
      if (element.children[i] !== entry.wrap) element.insertBefore(entry.wrap, element.children[i] ?? null);
    });
    order = keys;
    element.hidden = keys.length === 0;

    if (at < 0) return;
    // a tile that has just turned loose was removed (General draws between a removal's two writes): it counts as gone, not as moved to the end
    const kept = entries.get(had);
    if (kept !== undefined && (wasLoose || !kept.loose)) {
      if (doc.activeElement !== focused) (focused === kept.x || focused === kept.tile ? focused : kept.tile).focus();
      return;
    }
    if (keys.length > 0) entries.get(keys[Math.min(at, keys.length - 1)]).tile.focus();
    else fallback();
  }

  function focusValue(value) {
    const entry = disposed ? undefined : entries.get(keyOf(value));
    if (entry === undefined) return false;
    entry.tile.focus();
    return doc.activeElement === entry.tile;
  }

  function dispose() {
    disposed = true;
  }

  return Object.freeze({ element, draw, focusValue, dispose });
}
