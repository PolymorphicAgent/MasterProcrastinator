// Unit tests of src/ui/tile-model.js (v1.4.4, item 6): the words, the tiles and defaults a surface shows, the Set color menus' list and the toast of
// a tile call. Pure, in Node. Groups have the shape of `store.group(key)`.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): colors not expanded to six digits or
// repeats kept; an unreadable key throwing or giving its text; `colorStored` judged by the valid color; a saved swatch listed twice in another
// spelling; `iconTile` keeping the fallback name `file`; a removal without Undo, or a default's removal worded as an icon's; `already` for a removal
// that found nothing; `defaultNotRestored` left out; an Undo's `file-gone` worded as `iconGone`; `files` worded as the dialog's file failure; a
// `setDefault` that says something when written.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { SWATCHES } from '../../src/theme/presets.js';
import { WORDS } from '../../src/ui/list-model.js';
import { TILE_ACTIONS, TILE_WORDS, colorChoices, defaultsShown, tileText, tilesShown } from '../../src/ui/tile-model.js';

const group = (raw, state = 'ok') => Object.freeze({ raw, state });
const stored = (value) => group(JSON.stringify(value));

describe('the words', () => {
  test('every sentence is the brief\'s exact string', () => {
    const plain = {
      saveCurrent: '+ Save current',
      saveCurrentColor: 'Save current color',
      saveCurrentIcon: 'Save current icon',
      savedColors: 'Saved colors',
      savedIcons: 'Saved icons',
      looseIcon: 'Current default icon, not saved as a tile',
      looseIconGone: 'Current default icon, picture not available',
      savedIconCaption: 'Saved icon',
      defaultIconCaption: 'Default icon',
      hint: 'Hover or focus a saved tile and press × (or Delete) to remove it.',
      colorSaved: 'Color saved as a reusable tile',
      iconSaved: 'Icon saved as a reusable tile',
      already: 'Already saved',
      colorRemoved: 'Removed saved color',
      iconRemoved: 'Removed saved icon',
      defaultRemoved: 'Removed saved icon. New tasks have no default icon now.',
      defaultNotRestored: "The icon is back, but it couldn't be set as the default again.",
      chooseIcon: 'Choose an icon first.',
      iconsDown: "File storage isn't available right now, so saved icons can't be used or changed.",
      tileGone: "This saved icon's file can't be read. Remove the tile and save the icon again.",
      defaultGone: "The default icon's file can't be read. Choose another icon or None.",
      undoGone: "Couldn't bring the icon back: its file is no longer stored.",
      unknown: "This list holds entries this version doesn't know, so it can't be changed here.",
      unreadable: "Your saved tiles and settings can't be read. See the notice under the toolbar.",
      defaultColor: 'Default task color',
      defaultIcon: 'Default icon',
      useTheme: 'Use theme color',
      noneIcon: 'None',
      defaultNote: 'New tasks start with these. Events take the color only.',
    };
    const texts = Object.fromEntries(Object.entries(TILE_WORDS).filter(([, v]) => typeof v === 'string'));
    assert.deepEqual(texts, plain);
    assert.equal(Object.isFrozen(TILE_WORDS), true);
  });

  test('the names of the tiles: the color, the place, the file\'s name only when it is one', () => {
    assert.equal(TILE_WORDS.colorTile('#aabbcc'), 'Saved color #aabbcc. Press Delete to remove');
    assert.equal(TILE_WORDS.removeColor('#aabbcc'), 'Remove saved color #aabbcc');
    assert.equal(TILE_WORDS.menuColor('#aabbcc'), 'Color #aabbcc');
    assert.equal(TILE_WORDS.iconTile(2, 'cat.png'), 'Saved icon 2: cat.png. Press Delete to remove');
    assert.equal(TILE_WORDS.removeIcon(2, 'cat.png'), 'Remove saved icon 2: cat.png');
    for (const none of ['', 'file', undefined, null]) {
      assert.equal(TILE_WORDS.iconTile(3, none), 'Saved icon 3. Press Delete to remove', String(none));
      assert.equal(TILE_WORDS.removeIcon(3, none), 'Remove saved icon 3', String(none));
    }
    assert.equal(TILE_WORDS.iconTileGone(4), 'Saved icon 4, picture not available. Press Delete to remove');
  });
});

describe('tilesShown', () => {
  test('colors as six lower-case digits without repeats, icons as stored', () => {
    const shown = tilesShown(stored({ colors: ['#ABC', '#aabbcc', '#112233', 'red'], icons: ['f_b', 'f_a', 'x'] }));
    assert.deepEqual([...shown.colors], ['#aabbcc', '#112233']);
    assert.deepEqual([...shown.icons], ['f_b', 'f_a']);
    assert.equal(Object.isFrozen(shown) && Object.isFrozen(shown.colors) && Object.isFrozen(shown.icons), true);
  });

  test('both empty for no key, an empty object, fields that are no lists and an unreadable key', () => {
    for (const g of [group(null, 'absent'), group('{}'), group('{"colors":"#abc","icons":{}}'), group('[', 'unreadable'), group('[]', 'unreadable'), group('', 'unreadable')]) {
      const shown = tilesShown(g);
      assert.deepEqual([[...shown.colors], [...shown.icons]], [[], []], String(g.raw));
    }
  });

  test('a caller\'s mistake is a TypeError that names the function', () => {
    for (const bad of [undefined, null, {}, { raw: 5 }]) assert.throws(() => tilesShown(bad), { name: 'TypeError', message: /^tilesShown: / });
    assert.throws(() => defaultsShown(null), { name: 'TypeError', message: /^defaultsShown: / });
  });
});

describe('defaultsShown', () => {
  const shown = (value) => ({ ...defaultsShown(stored(value)) });
  const NONE = { color: null, iconId: null, colorStored: false };

  test('the valid fields, the color as six digits', () => {
    assert.deepEqual(shown({ defaultColor: '#ABC', defaultIconId: 'f_a1' }), { color: '#aabbcc', iconId: 'f_a1', colorStored: true });
  });

  test('none: no key, absent fields, null fields, an unreadable key', () => {
    assert.deepEqual(shown({}), NONE);
    assert.deepEqual(shown({ defaultColor: null, defaultIconId: null }), NONE);
    assert.deepEqual({ ...defaultsShown(group(null, 'absent')) }, NONE);
    assert.deepEqual({ ...defaultsShown(group('nope', 'unreadable')) }, NONE);
    assert.equal(Object.isFrozen(defaultsShown(group(null))), true);
  });

  test('a refused value shows as none, and colorStored says a color is there to clear', () => {
    assert.deepEqual(shown({ defaultColor: 'red', defaultIconId: 'x' }), { color: null, iconId: null, colorStored: true });
    assert.deepEqual(shown({ defaultColor: 7 }), { color: null, iconId: null, colorStored: true });
  });
});

describe('colorChoices', () => {
  const six = SWATCHES.map((s) => ({ value: s.value, label: s.name }));

  test('the six swatches, then nothing with no saved color', () => {
    for (const g of [group(null, 'absent'), group('x', 'unreadable'), stored({ colors: [] })]) {
      assert.deepEqual(colorChoices(g).map((c) => ({ ...c })), six);
    }
  });

  test('then each saved color that is not a swatch, in order, named by its value; a swatch in another spelling is not listed twice', () => {
    const list = colorChoices(stored({ colors: ['#ABC', SWATCHES[0].value.toUpperCase().replace('#', '#'), '#112233', '#aabbcc'] }));
    assert.deepEqual(list.map((c) => ({ ...c })), [...six, { value: '#aabbcc', label: 'Color #aabbcc' }, { value: '#112233', label: 'Color #112233' }]);
    assert.equal(Object.isFrozen(list) && list.every((c) => Object.isFrozen(c)), true);
  });
});

describe('tileText', () => {
  const text = (action, result) => {
    const t = tileText(action, result);
    if (t === null) return null;
    assert.equal(Object.isFrozen(t), true);
    return [t.text, t.kind, t.undo];
  };
  const removed = (wasDefault) => ({ status: 'written', removed: { value: 'f_a', index: 0, wasDefault } });

  test('the actions, and a caller\'s mistake', () => {
    assert.deepEqual([...TILE_ACTIONS], ['saveColor', 'saveIcon', 'removeColor', 'removeIcon', 'undoRemove', 'setDefault']);
    assert.throws(() => tileText('save', { status: 'written' }), { name: 'TypeError', message: /^tileText: action/ });
    for (const bad of [undefined, null, {}, { status: 1 }]) assert.throws(() => tileText('saveColor', bad), { name: 'TypeError', message: /^tileText: result/ });
  });

  test('a written result: what was saved; a removal has Undo; a new default and a done Undo say nothing', () => {
    assert.deepEqual(text('saveColor', { status: 'written' }), [TILE_WORDS.colorSaved, 'info', false]);
    assert.deepEqual(text('saveIcon', { status: 'written', id: 'f_a' }), [TILE_WORDS.iconSaved, 'info', false]);
    assert.deepEqual(text('removeColor', { status: 'written', removed: { value: '#aabbcc', index: 0 } }), [TILE_WORDS.colorRemoved, 'info', true]);
    assert.deepEqual(text('removeIcon', removed(false)), [TILE_WORDS.iconRemoved, 'info', true]);
    assert.deepEqual(text('removeIcon', removed(true)), [TILE_WORDS.defaultRemoved, 'info', true]);
    assert.equal(text('setDefault', { status: 'written' }), null);
    for (const defaultRestored of [true, null]) assert.equal(text('undoRemove', { status: 'written', defaultRestored }), null);
    assert.equal(text('undoRemove', { status: 'written' }), null, "a color's Undo has no defaultRestored");
  });

  test('a noop: Already saved for a save only', () => {
    for (const action of ['saveColor', 'saveIcon']) assert.deepEqual(text(action, { status: 'noop', why: 'present' }), [TILE_WORDS.already, 'info', false]);
    for (const action of ['removeColor', 'removeIcon']) assert.equal(text(action, { status: 'noop', why: 'absent' }), null);
    assert.equal(text('undoRemove', { status: 'noop', why: 'present', defaultRestored: null }), null);
    assert.equal(text('setDefault', { status: 'noop' }), null);
    assert.equal(text('saveColor', { status: 'noop' }), null, 'Already saved needs why present');
  });

  test('an Undo that could not set the default again says so, after a written or a noop result', () => {
    for (const status of ['written', 'noop']) {
      assert.deepEqual(text('undoRemove', { status, defaultRestored: false }), [TILE_WORDS.defaultNotRestored, 'error', false], status);
    }
  });

  test('a refusal or a failure is an error with no Undo, on every action', () => {
    const rows = [
      [{ status: 'refused', reason: 'unknown-entries' }, TILE_WORDS.unknown],
      [{ status: 'refused', reason: 'malformed', key: 'mp.tiles' }, TILE_WORDS.unreadable],
      [{ status: 'refused', reason: 'files', cause: 'unavailable' }, TILE_WORDS.iconsDown],
      [{ status: 'refused', reason: 'read-only', why: 'schema-newer' }, WORDS.readOnly['schema-newer']],
      [{ status: 'refused', reason: 'foreign-pending' }, WORDS.foreign],
      [{ status: 'refused', reason: 'closed' }, WORDS.reload],
      [{ status: 'failed', cause: 'full' }, WORDS.full],
      [{ status: 'failed', cause: 'lock-wait' }, WORDS.lockWait],
      [{ status: 'failed', cause: 'unavailable' }, WORDS.failed],
      [{ status: 'failed', cause: 'full', stage: 'files' }, WORDS.fileFull],
      [{ status: 'failed', cause: 'timeout', stage: 'look' }, WORDS.iconNotRead],
    ];
    for (const action of TILE_ACTIONS) {
      for (const [result, expected] of rows) assert.deepEqual(text(action, result), [expected, 'error', false], `${action} ${JSON.stringify(result)}`);
    }
  });

  test('a file that is gone: an Undo says the icon could not come back, the others that it is no longer stored', () => {
    const gone = { status: 'refused', reason: 'file-gone', ids: ['f_a'], defaultRestored: null };
    assert.deepEqual(text('undoRemove', gone), [TILE_WORDS.undoGone, 'error', false]);
    for (const action of ['saveIcon', 'setDefault']) assert.deepEqual(text(action, gone), [WORDS.iconGone, 'error', false], action);
  });
});
