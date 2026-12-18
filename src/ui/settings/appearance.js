// Settings > Appearance (roadmap section 7 v1.3.3; the brief's item 14): the theme tiles, F3's preset grid. Text only: a name, a description
// and a note are put in the page with `textContent`, the four swatch colors with `style.setProperty` (a color the engine already validated).
//
//   const a = buildAppearance(document, { theme });   a.element (append it to the panel), a.dispose()
//
// A click on a tile runs `theme.pick(id)` (the engine applies at once and stores through the store); a `failed` result shows THEME_NOT_SAVED as an
// error toast. The tiles follow `theme.onApply`: when nothing about the list of themes changed (the ids, the names, the swatches), only each tile's
// `aria-pressed` is updated in place, so the focus and a screen reader's place stay; when the list changed the tiles are rebuilt, and the focus moves
// only if it was on a tile the rebuild removed (to the new tile with the same id, else to the first). `dispose()` ends the subscription.

import { THEME_NOT_SAVED, swatchesOf } from '../../theme/engine.js';
import { showToast } from '../toasts.js';

export const EDITOR_NOTE_BEFORE = 'Editing a theme, and importing or exporting one: coming in 1.6; until then, use ';
export const EDITOR_NOTE_LINK = 'the classic version';
export const EDITOR_NOTE_AFTER = '.';
export const CUSTOM_BADGE_TEXT = '✦ Custom';

function fail(what) {
  return new TypeError(`buildAppearance: ${what}`);
}

/** What a rebuild depends on: each theme's id, name and swatches. */
const signatureOf = (list) => list.map((t) => [t.id, t.name, ...swatchesOf(t)].join('\u0001')).join('\u0002');

export function buildAppearance(doc, options) {
  if (doc === null || typeof doc !== 'object' || typeof doc.createElement !== 'function') throw fail('doc must be a document');
  if (options === null || typeof options !== 'object') throw fail('options must be an object');
  const { theme } = options;
  if (theme === null || typeof theme !== 'object' || typeof theme.themes !== 'function' || typeof theme.current !== 'function'
    || typeof theme.pick !== 'function' || typeof theme.onApply !== 'function') {
    throw fail('theme must be a theme engine');
  }

  const element = doc.createElement('div');
  element.className = 'appearance';
  const themesTitle = doc.createElement('h3');
  themesTitle.className = 'sec-title';
  themesTitle.textContent = 'Themes';
  const grid = doc.createElement('div');
  grid.className = 'presets';
  const editorTitle = doc.createElement('h3');
  editorTitle.className = 'sec-title';
  editorTitle.textContent = 'Theme editor';
  const note = doc.createElement('p');
  note.className = 'hint-line';
  const link = doc.createElement('a');
  link.href = 'v1/';
  link.textContent = EDITOR_NOTE_LINK;
  note.append(EDITOR_NOTE_BEFORE, link, EDITOR_NOTE_AFTER);
  element.append(themesTitle, grid, editorTitle, note);

  /** id -> tile button, for the tiles now in the grid. */
  let tiles = new Map();
  let signature = null;
  let disposed = false;

  function onClick(id) {
    let result;
    try {
      result = theme.pick(id);
    } catch {
      return; // the theme went away (another tab) between the draw and the click: the next apply rebuilds the tiles
    }
    result.then((res) => {
      if (res.status === 'failed') showToast(doc, { text: THEME_NOT_SAVED, kind: 'error' });
    });
  }

  function makeTile(t) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'theme-tile';
    b.setAttribute('data-theme-id', t.id);
    b.setAttribute('aria-pressed', 'false');
    const sw = doc.createElement('span');
    sw.className = 'sw4';
    for (const color of swatchesOf(t)) {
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

  function paintPressed() {
    const active = theme.current().theme.id;
    for (const [id, b] of tiles) b.setAttribute('aria-pressed', id === active ? 'true' : 'false');
  }

  function update() {
    if (disposed) return;
    const { presets, customs } = theme.themes();
    const list = [...presets, ...customs];
    const next = signatureOf(list);
    if (next !== signature) {
      const focusedId = [...tiles].find(([, b]) => b === doc.activeElement)?.[0] ?? null;
      const rebuilt = new Map();
      for (const t of list) rebuilt.set(t.id, makeTile(t));
      tiles = rebuilt;
      signature = next;
      grid.replaceChildren(...tiles.values());
      if (focusedId !== null) (tiles.get(focusedId) ?? tiles.values().next().value)?.focus();
    }
    paintPressed();
  }

  update();
  const unsubscribe = theme.onApply(update);

  return Object.freeze({
    element,
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribe();
    },
  });
}
