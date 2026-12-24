// Settings > Appearance (roadmap section 7 v1.3.3; the brief's item 14, and v1.6.0's item 8): the theme tiles, F3's preset grid, the delete of a
// custom theme, and under "Theme editor" the editor of theme-editor.js. Text only: a name and a description are put in the page with `textContent`, the four swatch colors with `style.setProperty` (a
// color the engine already validated).
//
//   const a = buildAppearance(document, { theme, store });   a.element (append it to the panel), a.dispose()
//
// A click on a tile runs `theme.pick(id)` (the engine applies at once and stores through the store); a `failed` result shows THEME_NOT_SAVED as an
// error toast. The tiles follow `theme.onApply`: when nothing about the list of themes changed (the ids, the names, the swatches), only each tile's
// `aria-pressed` is updated in place, so the focus and a screen reader's place stay; when the list changed the tiles are rebuilt, and the focus moves
// only if it was on a tile or its × that the rebuild removed or replaced: to the tile with the same id, else to the tile now at that place, else the
// last. `dispose()` ends the subscriptions and the editor's preview.
//
// A custom theme's tile is `span.tw.theme-tw` > `button.theme-tile` + `button.tx` (×, one Tab stop per tile; Delete or Backspace on the tile does
// the same), as the saved tiles of tiles.js. Deleting asks nothing and offers Undo, which works after Settings closed (`theme/library.js` does the
// writes; the active theme key is never touched, so both apps show Midnight until Undo or another pick). While `themesBlocked` gives a reason, the
// one line under the tiles (`REASON_ID`) shows it, and every × is `aria-disabled` with it: ×, Delete and Backspace only say why. A click on a tile
// still picks.
//
// While the browser forces its dark colors (`theme.forced()`, v1.6.1) a note over the tiles says so and what the page shows, every light theme's tile
// is described by it, and the swatches are the corrected ones (a change of forcing is then a change of the list: the tiles are rebuilt, and the
// focus stays on its tile). A tile's click still picks.

import { THEME_NOT_SAVED, swatchesOf } from '../../theme/engine.js';
import { removeTheme, restoreTheme } from '../../theme/library.js';
import { WORDS } from '../list-model.js';
import { showToast } from '../toasts.js';
import { createThemeEditor } from './theme-editor.js';
import { FORCED_ID, REASON_ID, THEME_WORDS, themeText, themesBlocked } from './theme-model.js';

export const CUSTOM_BADGE_TEXT = '✦ Custom';

function fail(what) {
  return new TypeError(`buildAppearance: ${what}`);
}

/** What a rebuild depends on: each theme's id, name and swatches. */
const signatureOf = (list, forced) => list.map((t) => [t.id, t.name, ...swatchesOf(t, forced)].join('\u0001')).join('\u0002');

const throwLater = (error) => setTimeout(() => { throw error; }, 0);

export function buildAppearance(doc, options) {
  if (doc === null || typeof doc !== 'object' || typeof doc.createElement !== 'function') throw fail('doc must be a document');
  if (options === null || typeof options !== 'object') throw fail('options must be an object');
  const { theme, store } = options;
  if (theme === null || typeof theme !== 'object' || ['themes', 'current', 'shown', 'forced', 'pick', 'preview', 'onApply', 'refresh'].some((m) => typeof theme[m] !== 'function')) {
    throw fail('theme must be a theme engine');
  }
  if (store === null || typeof store !== 'object' || ['state', 'on', 'mutateKey'].some((m) => typeof store[m] !== 'function')) {
    throw fail('store must be a store');
  }

  const element = doc.createElement('div');
  element.className = 'appearance';
  const themesTitle = doc.createElement('h3');
  themesTitle.className = 'sec-title';
  themesTitle.textContent = 'Themes';
  const note = doc.createElement('p');
  note.className = 'hint-line';
  note.id = FORCED_ID;
  note.hidden = true;
  // a theme's name is any string: one long word wraps here and never widens the panel
  note.style.setProperty('overflow-wrap', 'anywhere');
  const grid = doc.createElement('div');
  grid.className = 'presets';
  const reasonLine = doc.createElement('p');
  reasonLine.className = 'hint-line';
  reasonLine.id = REASON_ID;
  reasonLine.hidden = true;
  const editorTitle = doc.createElement('h3');
  editorTitle.className = 'sec-title';
  editorTitle.textContent = THEME_WORDS.title;
  const editor = createThemeEditor(doc, { theme, store });
  element.append(themesTitle, note, grid, reasonLine, editorTitle, editor.element);

  /** id -> { root, tile, x }: a preset's root is its tile and it has no ×. */
  let entries = new Map();
  /** The ids, in the order of the grid. */
  let order = [];
  let signature = null;
  /** Why × can't work now, or null. */
  let blocked = null;
  let removing = false;
  let disposed = false;

  const say = (text, kind = 'info', action = null) => showToast(doc, { text, kind, action });
  function sayResult(action, result, name, undo) {
    const t = themeText(action, result, name);
    if (t !== null) say(t.text, t.kind, t.undo ? { label: WORDS.undo, run: undo, undo: true } : null);
  }

  // ---------- the delete and its Undo ----------

  /** The tile that is back takes the focus only when the user hasn't moved on: it is on nothing, on the body or in the grid. */
  function focusBack(id) {
    const at = doc.activeElement;
    if (at === null || at === doc.body || grid.contains(at)) entries.get(id)?.tile.focus();
  }

  async function undoRemove(removed) {
    try {
      const result = await restoreTheme(store, removed);
      if (result.status === 'restored') focusBack(removed.id);
      sayResult('restore', result, removed.name, () => { undoRemove(removed); });
    } catch (error) {
      say(WORDS.failed, 'error');
      throwLater(error);
    }
  }

  async function remove(id, name) {
    const reason = themesBlocked(store.state());
    if (reason !== null) {
      say(reason);
      return;
    }
    if (removing) return;
    removing = true;
    try {
      const result = await removeTheme(store, id);
      if (result.status === 'gone') theme.refresh(); // another tab was first: draw the list as it is
      sayResult('remove', result, name, () => { undoRemove(result.removed); });
    } catch (error) {
      say(WORDS.failed, 'error');
      throwLater(error);
    } finally {
      removing = false;
    }
  }

  // ---------- the tiles ----------

  function onClick(id) {
    let result;
    try {
      result = theme.pick(id);
    } catch {
      return; // the theme went away (another tab) between the draw and the click: the next apply rebuilds the tiles
    }
    result.then((res) => {
      if (res.status === 'failed') say(THEME_NOT_SAVED, 'error');
    });
  }

  function makeTile(t, forced) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'theme-tile';
    b.setAttribute('data-theme-id', t.id);
    b.setAttribute('aria-pressed', 'false');
    const sw = doc.createElement('span');
    sw.className = 'sw4';
    for (const color of swatchesOf(t, forced)) {
      const i = doc.createElement('i');
      i.style.setProperty('background-color', color);
      sw.append(i);
    }
    const name = doc.createElement('b');
    name.textContent = t.name;
    const tick = doc.createElement('span');
    tick.className = 'tick';
    tick.setAttribute('aria-hidden', 'true');
    tick.textContent = '✓';
    const small = doc.createElement('small');
    if (t.custom === true) {
      const badge = doc.createElement('span');
      badge.className = 'cbadge';
      badge.textContent = CUSTOM_BADGE_TEXT;
      small.append(badge);
    } else {
      small.textContent = t.description;
    }
    b.append(sw, name, tick, small);
    b.addEventListener('click', () => onClick(t.id));
    return b;
  }

  /** A grid entry: a preset's tile as it is, a custom theme's in its `span.tw` with the ×. */
  function makeEntry(t, forced) {
    const tile = makeTile(t, forced);
    if (t.custom !== true) return { root: tile, tile, x: null };
    const root = doc.createElement('span');
    root.className = 'tw theme-tw';
    const x = doc.createElement('button');
    x.type = 'button';
    x.className = 'tx';
    x.setAttribute('tabindex', '-1');
    x.setAttribute('aria-label', THEME_WORDS.remove(t.name));
    x.textContent = '×';
    x.addEventListener('click', () => { remove(t.id, t.name); });
    tile.addEventListener('keydown', (e) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      e.preventDefault();
      e.stopPropagation();
      // one press deletes one theme: the focus moves to the next tile, so a held key would delete them all and only the last would have an Undo
      if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) remove(t.id, t.name);
    });
    root.append(tile, x);
    return { root, tile, x };
  }

  /** The blocked mark of a ×. */
  function markCross(x) {
    if (x === null) return;
    if (blocked === null) {
      for (const name of ['aria-disabled', 'aria-describedby', 'title']) x.removeAttribute(name);
    } else {
      x.setAttribute('aria-disabled', 'true');
      x.setAttribute('aria-describedby', REASON_ID);
      x.setAttribute('title', blocked);
    }
  }

  function drawBlocked() {
    if (disposed) return;
    blocked = themesBlocked(store.state());
    reasonLine.textContent = blocked ?? '';
    reasonLine.hidden = blocked === null;
    for (const { x } of entries.values()) markCross(x);
  }

  function paintPressed() {
    const active = theme.current().theme.id;
    for (const [id, { tile }] of entries) tile.setAttribute('aria-pressed', id === active ? 'true' : 'false');
  }

  /** The note and the light tiles' description of it, in place. The second sentence says what the page shows. */
  function paintForced(list, forced) {
    let text = '';
    if (forced) {
      const cur = theme.current().theme;
      const shown = theme.shown();
      // a dark draft of the editor may be on show in place of a light theme: it is no listed theme, so no name would be right for it
      const inPlace = cur.mode === 'light' && list.includes(shown);
      text = THEME_WORDS.forced + (inPlace ? THEME_WORDS.forcedKept(cur.name, shown.name) : THEME_WORDS.forcedPick);
    }
    note.textContent = text;
    note.hidden = !forced;
    for (const t of list) {
      const { tile } = entries.get(t.id);
      if (forced && t.mode === 'light') tile.setAttribute('aria-describedby', FORCED_ID);
      else tile.removeAttribute('aria-describedby');
    }
  }

  function update() {
    if (disposed) return;
    const { presets, customs } = theme.themes();
    const list = [...presets, ...customs];
    const forced = theme.forced();
    const next = signatureOf(list, forced);
    if (next !== signature) {
      // the place of the tile that holds the focus, on itself or on its ×, read before anything moves
      const focused = doc.activeElement;
      const at = order.findIndex((id) => {
        const { tile, x } = entries.get(id);
        return tile === focused || (x !== null && x === focused);
      });
      const had = at < 0 ? null : order[at];
      entries = new Map(list.map((t) => [t.id, makeEntry(t, forced)]));
      order = list.map((t) => t.id);
      signature = next;
      for (const { x } of entries.values()) markCross(x);
      grid.replaceChildren(...order.map((id) => entries.get(id).root));
      if (had !== null) {
        // the same tile again: the panel stays where the user scrolled it (a flip of forced dark rebuilds with no action of theirs)
        const again = entries.get(had);
        if (again !== undefined) again.tile.focus({ preventScroll: true });
        else entries.get(order[Math.min(at, order.length - 1)]).tile.focus();
      }
    }
    paintPressed();
    paintForced(list, forced);
  }

  drawBlocked();
  update();
  const offs = [theme.onApply(update), store.on('state', drawBlocked)];

  return Object.freeze({
    element,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const off of offs) off();
      editor.dispose();
    },
  });
}
