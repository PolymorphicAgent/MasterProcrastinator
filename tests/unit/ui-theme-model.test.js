// tests/unit/ui-theme-model.test.js (v1.6.0, item 5): src/ui/settings/theme-model.js, what Settings › Appearance says about themes. Pure: no DOM.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): a group losing or repeating a variable;
// `themeText` saying a done Undo, offering no Undo after a delete or after a refused Undo, or offering one for `exists`; a cause or a reason shown
// raw; a name not cut; `shadowText` with x and y swapped, a direction's word flipped, a zero offset said, or a custom shadow worded as the picker's;
// `themesBlocked` ignoring the read-only `why`, or the malformed themes group, or blocking for another group.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { KEYS } from '../../src/core/schema.js';
import { THEME_VARS } from '../../src/core/themeschema.js';
import { shadowAt } from '../../src/theme/draft.js';
import { causeText } from '../../src/ui/data-model.js';
import { readOnlyText, WORDS } from '../../src/ui/list-model.js';
import {
  FORCED_ID, REASON_ID, THEME_ACTIONS, THEME_GROUPS, THEME_WORDS, shadowText, themeText, themesBlocked,
} from '../../src/ui/settings/theme-model.js';

const HEX = '#000000';

describe('the groups and the words', () => {
  test("F3's three color groups hold the eleven variables once each, with its labels", () => {
    assert.deepEqual(THEME_GROUPS.map((g) => [g.label, g.fields.map((f) => f.label)]), [
      ['Surfaces', ['Background', 'Surface', 'Surface 2', 'Border']],
      ['Text', ['Text', 'Muted', 'Links']],
      ['Brand', ['Primary', 'Primary 500 (hover)', 'Accent', 'Ring']],
    ]);
    assert.deepEqual(THEME_GROUPS.flatMap((g) => g.fields.map((f) => f.name)).sort(), [...THEME_VARS].sort());
    assert.equal(THEME_WORDS.effects, 'Effects');
    assert.ok(Object.isFrozen(THEME_GROUPS) && Object.isFrozen(THEME_GROUPS[0].fields) && Object.isFrozen(THEME_WORDS));
    assert.equal(REASON_ID, 'mp-themes-reason');
  });

  test("the brief's sentences, with the name as text", () => {
    assert.equal(THEME_WORDS.title, 'Theme editor');
    assert.equal(THEME_WORDS.hintPreset('Midnight'), 'Editing a copy of “Midnight”. Changes show on the whole page; save to keep them.');
    assert.equal(THEME_WORDS.hintCustom('Sea'), 'Editing “Sea”. Changes show on the whole page. Save replaces it; give it a new name to save a copy.');
    assert.equal(THEME_WORDS.customName('Midnight'), 'Custom Midnight');
    assert.equal(THEME_WORDS.emptyName('Custom Midnight'), 'Left empty, it is saved as “Custom Midnight”.');
    assert.equal(THEME_WORDS.save, 'Save as custom theme');
    assert.equal(THEME_WORDS.importTheme, 'Import theme…');
    assert.equal(THEME_WORDS.replaceTitle('Sea'), 'Replace “Sea”?');
    assert.equal(THEME_WORDS.replaceText, "Its colors, particles and shadow become the ones in the editor. This can't be undone.");
    assert.equal(THEME_WORDS.replaceChanged, 'It was changed elsewhere meanwhile, and that change is replaced too.');
    assert.equal(THEME_WORDS.replaceUnreadable(3), "3 of its values can't be read here and are replaced by the ones shown.");
    assert.equal(THEME_WORDS.replaceUnreadable(1), "1 of its values can't be read here and is replaced by the one shown.");
    assert.equal(THEME_WORDS.notActive('Sea'), '“Sea” was saved, but couldn\'t be made the active theme.');
    assert.equal(THEME_WORDS.remove('Sea'), 'Delete the theme “Sea”');
    assert.equal(THEME_WORDS.unreadable, "Your saved themes can't be read, so none can be saved. Export or reset them from the notice under the toolbar.");
  });

  test('the sentences while the browser forces its dark colors (v1.6.1): the note, its two second sentences and the editor\'s hint', () => {
    assert.equal(FORCED_ID, 'mp-themes-forced');
    assert.equal(THEME_WORDS.forced, "Your browser is forcing dark colors on this page, so light themes can't show, nor can changes to one in the editor.");
    assert.equal(THEME_WORDS.forcedKept('Soft Light', 'Midnight'), ' The page shows “Midnight” in place of “Soft Light” until that stops.');
    assert.equal(THEME_WORDS.forcedPick, ' A light theme you pick shows when that stops.');
    assert.equal(THEME_WORDS.hintForced('Soft Light', false),
      "Editing a copy of “Soft Light”. With a light background, its changes can't show while your browser forces dark colors; save to keep them.");
    assert.equal(THEME_WORDS.hintForced('Mine', true),
      "Editing “Mine”. With a light background, its changes can't show while your browser forces dark colors. Save replaces it; give it a new name to save a copy.");
    const hostile = `<img src=x>\u202e${'n'.repeat(100)}`;
    const cut = `“<img src=x>${'n'.repeat(69)}…”`;
    assert.equal(THEME_WORDS.forcedKept(hostile, hostile), ` The page shows ${cut} in place of ${cut} until that stops.`);
    for (const custom of [true, false]) assert.ok(THEME_WORDS.hintForced(hostile, custom).includes(cut), String(custom));
  });

  test('a long or hostile name is cut and cleaned', () => {
    assert.equal(THEME_WORDS.saved(`a\u202eb${'n'.repeat(100)}`), `Saved “ab${'n'.repeat(78)}…”.`);
    assert.equal(THEME_WORDS.saved('<img src=x>'), 'Saved “<img src=x>”.');
  });
});

describe('themeText', () => {
  const t = (action, result, name) => themeText(action, result, name);
  const info = (text, undo = false) => ({ text, kind: 'info', undo });
  const error = (text, undo = false) => ({ text, kind: 'error', undo });

  test('the successes: saved, imported with and without replaced values, removed with Undo, gone, and a done Undo says nothing', () => {
    assert.deepEqual(t('save', { status: 'saved', id: 'x', name: 'Sea' }), info('Saved “Sea”.'));
    assert.deepEqual(t('import', { status: 'imported', id: 'x', name: 'Sea', replaced: 0 }), info('Imported “Sea”.'));
    assert.deepEqual(t('import', { status: 'imported', id: 'x', name: 'Sea', replaced: 1 }), info("Imported “Sea”. 1 value that was missing or couldn't be read was replaced or left out."));
    assert.deepEqual(t('import', { status: 'imported', id: 'x', name: 'Sea', replaced: 4 }), info("Imported “Sea”. 4 values that were missing or couldn't be read were replaced or left out."));
    assert.deepEqual(t('remove', { status: 'removed', removed: { id: 'x', name: 'Sea', entries: [] } }, 'Old name'), info('Deleted the theme “Sea”.', true));
    assert.deepEqual(t('remove', { status: 'gone', id: 'x' }, 'Sea'), info('“Sea” was already deleted.'));
    assert.equal(t('restore', { status: 'restored', id: 'x' }), null);
    assert.ok(Object.isFrozen(t('save', { status: 'saved', name: 'Sea' })));
  });

  test('exists: a save says the name was taken; an Undo says the theme is back and offers no Undo', () => {
    assert.deepEqual(t('save', { status: 'exists', name: 'Sea' }), error('“Sea” wasn\'t saved: a theme with that name is already there.'));
    assert.deepEqual(t('restore', { status: 'exists', id: 'x' }), info('Nothing to undo: the theme is already back.'));
  });

  test('a failure says its cause in words, a refused or failed Undo offers Undo again', () => {
    for (const cause of ['full', 'lock-wait', 'stale', 'closed', 'unexpected']) {
      const clause = causeText(cause);
      assert.deepEqual(t('save', { status: 'failed', cause }), error(`The theme wasn't saved: ${clause}.`), cause);
      assert.deepEqual(t('remove', { status: 'failed', cause }), error(`The theme wasn't deleted: ${clause}.`), cause);
      assert.deepEqual(t('restore', { status: 'failed', cause }), error(`The theme wasn't brought back: ${clause}.`, true), cause);
      assert.deepEqual(t('import', { status: 'failed', cause }), error(`Nothing was imported: ${clause}.`), cause);
    }
  });

  test('a refusal says why in words, for every reason, and a refused Undo offers Undo again', () => {
    const refused = (reason, extra = {}) => ({ status: 'refused', reason, ...extra });
    for (const why of ['unreadable', 'schema-newer', 'first-load']) {
      assert.deepEqual(t('save', refused('read-only', { why })), error(readOnlyText(why)), why);
      assert.deepEqual(t('restore', refused('read-only', { why })), error(readOnlyText(why), true), why);
    }
    for (const action of THEME_ACTIONS) assert.equal(t(action, refused('malformed')).text, THEME_WORDS.unreadable, action);
    assert.equal(t('save', refused('size')).text, "The theme wasn't saved: your saved themes would be too large for the browser.");
    assert.equal(t('import', refused('size')).text, 'Nothing was imported: your saved themes would be too large for the browser.');
    assert.equal(t('import', refused('too-large')).text, THEME_WORDS.fileTooLarge);
    assert.equal(t('import', refused('not-json')).text, THEME_WORDS.notTheme);
    assert.equal(t('import', refused('not-theme')).text, THEME_WORDS.notTheme);
    assert.equal(t('import', refused('full-export')).text, 'This is an export of your tasks, not a theme file. Import it in Settings › Data.');
    assert.equal(t('import', refused('newer')).text, THEME_WORDS.newer);
    assert.equal(t('remove', refused('closed')).text, WORDS.reload);
    assert.equal(t('remove', refused('not-loaded')).text, WORDS.reload);
    for (const action of THEME_ACTIONS) {
      const other = t(action, refused('zzz-new', { cause: 'zzz-cause' }));
      assert.equal(other.kind, 'error');
      assert.doesNotMatch(other.text, /zzz/, 'no raw reason or cause');
    }
  });

  test('a bad argument is a TypeError naming themeText, never a value', () => {
    assert.throws(() => themeText('secret', { status: 'saved' }), (e) => e instanceof TypeError && /^themeText: action/.test(e.message) && !e.message.includes('secret'));
    assert.throws(() => themeText('save', null), /themeText: result/);
    assert.throws(() => themeText('save', { status: 3 }), /themeText: result/);
  });
});

describe('shadowText', () => {
  test('the default shadow for none', () => {
    assert.equal(shadowText(null), 'Default shadow');
  });

  test("a shadow of the picker is said in pixels: down or up, then right or left, then the blur; no offset is 'centered'", () => {
    assert.equal(shadowText(shadowAt(90, 120, HEX)), '4 px down, 2 px left, blur 14 px');
    assert.equal(shadowText(shadowAt(130, 70, HEX)), '6 px up, 6 px right, blur 16 px');
    assert.equal(shadowText(shadowAt(100, 100, HEX)), 'centered, blur 12 px');
    assert.equal(shadowText(shadowAt(100, 80, HEX)), '4 px up, blur 14 px');
    assert.equal(shadowText(shadowAt(130, 100, HEX)), '6 px right, blur 15 px');
    assert.equal(shadowText('-0px -0px 12px #00000044'), 'centered, blur 12 px');
    assert.equal(shadowText('0 4px 14px #00000044'), '4 px down, blur 14 px');
  });

  test("any other shadow is 'custom'", () => {
    for (const shadow of ['inset 0 4px 14px #000', '0 4px 14px 2px #000', '0 2px 4px #000', '0 4px 30px #000', '1.5px 4px 14px #000', '2px 4px #000']) {
      assert.equal(shadowText(shadow), 'Custom shadow, kept until you move the dot', shadow);
    }
  });
});

describe('themesBlocked', () => {
  const state = (extra = {}) => ({ readOnly: null, groups: { [KEYS.themes]: 'ok', [KEYS.settings]: 'ok', [KEYS.tiles]: 'ok' }, ...extra });

  test('null when the page is writable and the themes can be read; a malformed settings or tiles key blocks nothing', () => {
    assert.equal(themesBlocked(state()), null);
    assert.equal(themesBlocked(state({ groups: { [KEYS.settings]: 'malformed', [KEYS.tiles]: 'malformed' } })), null);
    assert.equal(themesBlocked({ readOnly: null }), null);
  });

  test('read-only says its why; a malformed themes key says so; read-only comes first', () => {
    for (const why of ['unreadable', 'schema-newer', 'first-load']) assert.equal(themesBlocked(state({ readOnly: why })), readOnlyText(why), why);
    const malformed = { [KEYS.themes]: 'malformed' };
    assert.equal(themesBlocked(state({ groups: malformed })), THEME_WORDS.unreadable);
    assert.equal(themesBlocked(state({ groups: malformed, readOnly: 'first-load' })), readOnlyText('first-load'));
    assert.throws(() => themesBlocked(null), /themesBlocked: state/);
  });
});
