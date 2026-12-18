// The Settings UI of v1.3.3 (the brief's items 11 to 16) in Node, over a small fake document: no browser, no server.
//
//   - `tabStep` over every key and edge; `createTabs` (roles, roving tabindex, hidden panels, activation follows the focus, `onSelect`, the media
//     query's orientation, and after `destroy()` a media change touches nothing);
//   - `buildAppearance` over a fake theme engine (the tiles, `aria-pressed` in place while the list is unchanged, a rebuild and the focus rule when it
//     changes, a click calls `pick`, and after `dispose()` an apply touches nothing);
//   - `buildAbout` (the head row, the notes `details`, the preview and real texts, the failed fetch) and `runFirstLoad` (every outcome that does not
//     open a dialog: the plan's reasons, the silent raise, `unavailable`, `busy`, `error`);
//   - the exported texts are the brief's; `swatchesOf` with missing colors.
// The dialogs themselves, the focus and the layout are in the e2e specs (settings.spec.js, firstload.spec.js).
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): `tabStep` not wrapping (the table
// fails), and Appearance's `dispose()` not unsubscribing (the dispose case fails).

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { PRESETS, presetById } from '../../src/theme/presets.js';
import { THEME_NOT_SAVED, swatchesOf } from '../../src/theme/engine.js';
import { forgetFetched } from '../../src/ui/project-md.js';
import { NARROW_QUERY, createTabs, tabStep } from '../../src/ui/tabs.js';
import {
  CUSTOM_BADGE_TEXT, EDITOR_NOTE_AFTER, EDITOR_NOTE_BEFORE, EDITOR_NOTE_LINK, buildAppearance,
} from '../../src/ui/settings/appearance.js';
import {
  ABOUT_FAILED_TEXT, ABOUT_PREVIEW_NOTE, CLASSIC_LINK_TEXT, CLASSIC_TEXT_PREVIEW, CLASSIC_TEXT_REAL, buildAbout,
} from '../../src/ui/settings/about.js';
import {
  DATA_TEXT_AFTER, DATA_TEXT_BEFORE, DATA_TEXT_LINK, GENERAL_TEXT, NOTIFICATIONS_TEXT, SETTINGS_TABS, openSettings,
} from '../../src/ui/settings/dialog.js';
import { WELCOME_TEXT, runFirstLoad } from '../../src/ui/firstload.js';

// ---------- a fake document ----------

class FakeStyle {
  constructor() { this.map = new Map(); }
  setProperty(name, value) { this.map.set(name, value); }
}

class FakeEl {
  constructor(doc, tag) {
    this.ownerDocument = doc;
    this.tagName = tag.toUpperCase();
    this.nodes = [];
    this.attrs = new Map();
    this.listeners = new Map();
    this.style = new FakeStyle();
    this.className = '';
    this.id = '';
    this.hidden = false;
    this.tabIndex = -1;
    this.innerHTML = '';
    this.isConnected = true;
  }

  get children() { return this.nodes.filter((n) => typeof n !== 'string'); }
  get textContent() { return this.nodes.length === 0 ? (this.own ?? '') : this.nodes.map((n) => (typeof n === 'string' ? n : n.textContent)).join(''); }
  set textContent(v) { this.own = String(v); this.nodes = []; }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  append(...items) { this.nodes.push(...items); }
  replaceChildren(...items) { this.nodes = [...items]; }
  addEventListener(type, fn) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); }
  focus() { this.ownerDocument.activeElement = this; }
  fire(type, event = {}) {
    const ev = event;
    ev.prevented = false;
    if (typeof ev.preventDefault !== 'function') ev.preventDefault = function preventDefault() { this.prevented = true; };
    for (const fn of this.listeners.get(type) ?? []) fn(ev);
    return ev;
  }
  all(pred, out = []) {
    for (const n of this.children) { if (pred(n)) out.push(n); n.all(pred, out); }
    return out;
  }

  byClass(name) { return this.all((n) => n.className.split(' ').includes(name)); }
  querySelectorAll() { return []; }
}

class FakeMedia {
  constructor(matches) { this.matches = matches; this.fns = new Set(); }
  addEventListener(type, fn) { if (type === 'change') this.fns.add(fn); }
  removeEventListener(type, fn) { if (type === 'change') this.fns.delete(fn); }
  set(matches) { this.matches = matches; for (const fn of [...this.fns]) fn({ matches }); }
}

function fakeDoc({ narrow = false, menuOpen = false } = {}) {
  const media = new FakeMedia(narrow);
  const queries = [];
  const doc = {
    activeElement: null,
    baseURI: 'http://localhost/real.html',
    defaultView: { matchMedia: (q) => { queries.push(q); return media; } },
    createElement: (tag) => new FakeEl(doc, tag),
    querySelector: (sel) => (sel === '.menu[role="menu"]' && menuOpen ? new FakeEl(doc, 'div') : null),
    media,
    queries,
  };
  return doc;
}

function problem(fn) {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof TypeError, `a TypeError, got ${e?.name}: ${e?.message}`);
    return e.message;
  }
  return assert.fail('expected a TypeError');
}

// ---------- tabStep and createTabs ----------

describe('tabStep', () => {
  test('every key over a table: both arrow pairs wrap, Home and End, any other key null, no tabs null', () => {
    const table = [
      ['ArrowDown', 5, 0, 1], ['ArrowDown', 5, 4, 0], ['ArrowRight', 5, 1, 2], ['ArrowRight', 5, 4, 0], ['ArrowDown', 5, -1, 0],
      ['ArrowUp', 5, 3, 2], ['ArrowUp', 5, 0, 4], ['ArrowLeft', 5, 2, 1], ['ArrowLeft', 5, 0, 4], ['ArrowUp', 5, -1, 4],
      ['Home', 5, 3, 0], ['End', 5, 1, 4], ['Home', 5, -1, 0], ['End', 5, -1, 4],
      ['ArrowDown', 1, 0, 0], ['ArrowUp', 1, 0, 0], ['Home', 1, 0, 0], ['End', 1, 0, 0],
      ['Enter', 5, 1, null], [' ', 5, 1, null], ['Tab', 5, 1, null], ['a', 5, 1, null], ['arrowdown', 5, 1, null], ['PageDown', 5, 1, null],
      ['ArrowDown', 0, -1, null], ['Home', 0, -1, null],
    ];
    for (const [key, count, index, want] of table) assert.equal(tabStep(count, index, key), want, `${key} ${count} ${index}`);
  });

  test('a bad count, index or key is a TypeError naming tabStep', () => {
    assert.match(problem(() => tabStep(-1, 0, 'Home')), /tabStep: count/);
    assert.match(problem(() => tabStep(1.5, 0, 'Home')), /tabStep: count/);
    assert.match(problem(() => tabStep(2, -2, 'Home')), /tabStep: index/);
    assert.match(problem(() => tabStep(2, 'x', 'Home')), /tabStep: index/);
    assert.match(problem(() => tabStep(2, 0, 7)), /tabStep: key/);
  });
});

describe('createTabs', () => {
  const TABS = [{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }, { id: 'three', label: 'Three' }];
  const make = (extra = {}, docOpts = {}) => {
    const doc = fakeDoc(docOpts);
    const seen = [];
    const tabs = createTabs(doc, { label: 'Things', tabs: TABS, onSelect: (id) => seen.push(id), ...extra });
    const buttons = tabs.tablist.children;
    return { doc, tabs, seen, buttons };
  };

  test('the structure: a tablist, a tab and a panel each with their ids, aria and the roving tabindex', () => {
    const { tabs, buttons } = make();
    assert.equal(tabs.tablist.className, 'stabs');
    assert.equal(tabs.tablist.getAttribute('role'), 'tablist');
    assert.equal(tabs.tablist.getAttribute('aria-label'), 'Things');
    assert.deepEqual(buttons.map((b) => b.id), ['settings-tab-one', 'settings-tab-two', 'settings-tab-three']);
    assert.deepEqual(buttons.map((b) => b.getAttribute('role')), ['tab', 'tab', 'tab']);
    assert.deepEqual(buttons.map((b) => b.type), ['button', 'button', 'button']);
    assert.deepEqual(buttons.map((b) => b.getAttribute('aria-controls')), ['settings-panel-one', 'settings-panel-two', 'settings-panel-three']);
    assert.deepEqual(buttons.map((b) => b.getAttribute('aria-selected')), ['true', 'false', 'false']);
    assert.deepEqual(buttons.map((b) => b.tabIndex), [0, -1, -1]);
    assert.deepEqual(buttons.map((b) => b.textContent), ['One', 'Two', 'Three']);
    assert.deepEqual(Object.keys(tabs.panels), ['one', 'two', 'three']);
    for (const id of ['one', 'two', 'three']) {
      const p = tabs.panels[id];
      assert.equal(p.className, 'spanel');
      assert.equal(p.id, `settings-panel-${id}`);
      assert.equal(p.getAttribute('role'), 'tabpanel');
      assert.equal(p.getAttribute('aria-labelledby'), `settings-tab-${id}`);
      assert.equal(p.tabIndex, 0);
    }
    assert.deepEqual(Object.values(tabs.panels).map((p) => p.hidden), [false, true, true]);
    assert.equal(tabs.selected(), 'one');
  });

  test('`selected` starts on another tab, and onSelect does not run for the first selection', () => {
    const { tabs, seen, buttons } = make({ selected: 'three' });
    assert.equal(tabs.selected(), 'three');
    assert.deepEqual(buttons.map((b) => b.getAttribute('aria-selected')), ['false', 'false', 'true']);
    assert.deepEqual(seen, []);
  });

  test('a click and select() change the tab, move aria-selected, tabindex and hidden, and run onSelect once per change', () => {
    const { tabs, seen, buttons } = make();
    buttons[1].fire('click');
    assert.equal(tabs.selected(), 'two');
    assert.deepEqual(buttons.map((b) => [b.getAttribute('aria-selected'), b.tabIndex]), [['false', -1], ['true', 0], ['false', -1]]);
    assert.deepEqual(Object.values(tabs.panels).map((p) => p.hidden), [true, false, true]);
    tabs.select('two');
    assert.deepEqual(seen, ['two'], 'the same tab is no change');
    tabs.select('three');
    assert.deepEqual(seen, ['two', 'three']);
  });

  test('activation follows the focus: every key of tabStep selects and focuses, both arrow pairs, and the key is cancelled', () => {
    const { doc, tabs, seen, buttons } = make();
    const press = (el, key) => el.fire('keydown', { key });
    assert.equal(press(buttons[0], 'ArrowDown').prevented, true);
    assert.equal(tabs.selected(), 'two');
    assert.equal(doc.activeElement, buttons[1]);
    press(buttons[1], 'ArrowRight');
    assert.equal(tabs.selected(), 'three');
    press(buttons[2], 'ArrowRight');
    assert.equal(tabs.selected(), 'one');
    press(buttons[0], 'ArrowLeft');
    assert.equal(tabs.selected(), 'three');
    press(buttons[2], 'ArrowUp');
    assert.equal(tabs.selected(), 'two');
    press(buttons[1], 'End');
    assert.equal(tabs.selected(), 'three');
    press(buttons[2], 'Home');
    assert.equal(tabs.selected(), 'one');
    assert.equal(doc.activeElement, buttons[0]);
    assert.deepEqual(seen, ['two', 'three', 'one', 'three', 'two', 'three', 'one']);
  });

  test('another key, or a key with Ctrl, Alt or Meta, does nothing and is not cancelled', () => {
    const { tabs, seen, buttons } = make();
    for (const e of [{ key: 'Enter' }, { key: ' ' }, { key: 'Tab' }, { key: 'ArrowDown', ctrlKey: true }, { key: 'ArrowDown', altKey: true }, { key: 'Home', metaKey: true }]) {
      assert.equal(buttons[0].fire('keydown', { ...e }).prevented, false, JSON.stringify(e));
    }
    assert.equal(tabs.selected(), 'one');
    assert.deepEqual(seen, []);
  });

  test('aria-orientation is vertical, horizontal while the 640 px query matches, and follows it', () => {
    const wide = make();
    assert.equal(wide.tabs.tablist.getAttribute('aria-orientation'), 'vertical');
    assert.deepEqual(wide.doc.queries, [NARROW_QUERY]);
    assert.equal(NARROW_QUERY, '(max-width: 640px)');
    wide.doc.media.set(true);
    assert.equal(wide.tabs.tablist.getAttribute('aria-orientation'), 'horizontal');
    wide.doc.media.set(false);
    assert.equal(wide.tabs.tablist.getAttribute('aria-orientation'), 'vertical');
    const narrow = make({}, { narrow: true });
    assert.equal(narrow.tabs.tablist.getAttribute('aria-orientation'), 'horizontal');
  });

  test('after destroy() a media change touches nothing, and a second destroy() is fine', () => {
    const { doc, tabs } = make();
    assert.equal(doc.media.fns.size, 1);
    tabs.destroy();
    assert.equal(doc.media.fns.size, 0);
    doc.media.set(true);
    assert.equal(tabs.tablist.getAttribute('aria-orientation'), 'vertical');
    tabs.destroy();
  });

  test('a bad argument is a TypeError naming createTabs and the field, never a value', () => {
    const doc = fakeDoc();
    const base = { label: 'L', tabs: TABS };
    assert.match(problem(() => createTabs(null, base)), /createTabs: doc/);
    assert.match(problem(() => createTabs(doc, null)), /createTabs: options/);
    assert.match(problem(() => createTabs(doc, { ...base, label: '' })), /createTabs: label/);
    assert.match(problem(() => createTabs(doc, { ...base, tabs: [] })), /createTabs: tabs/);
    assert.match(problem(() => createTabs(doc, { ...base, tabs: [{ id: 'A b', label: 'x' }] })), /createTabs: tabs\[0\]\.id/);
    assert.match(problem(() => createTabs(doc, { ...base, tabs: [{ id: 'a', label: 'x' }, { id: 'a', label: 'y' }] })), /tabs\[1\]\.id must be unique/);
    assert.match(problem(() => createTabs(doc, { ...base, tabs: [{ id: 'a', label: '' }] })), /tabs\[0\]\.label/);
    assert.match(problem(() => createTabs(doc, { ...base, selected: 'SECRET' })), /createTabs: selected/);
    assert.doesNotMatch(problem(() => createTabs(doc, { ...base, selected: 'SECRET' })), /SECRET/);
    assert.match(problem(() => createTabs(doc, { ...base, onSelect: 3 })), /createTabs: onSelect/);
    const { tabs } = make();
    assert.match(problem(() => tabs.select('nope')), /select: id/);
  });
});

// ---------- Appearance ----------

function fakeEngine({ customs = [], active = 'midnight' } = {}) {
  const fns = new Set();
  const e = {
    list: customs,
    active,
    picks: [],
    pickResult: { status: 'saved' },
    themes: () => ({ presets: PRESETS, customs: e.list }),
    current: () => ({ theme: presetById(e.active) ?? e.list.find((t) => t.id === e.active), source: 'stored' }),
    onApply(fn) { fns.add(fn); return () => fns.delete(fn); },
    pick(id) { e.picks.push(id); return Promise.resolve(e.pickResult); },
    apply() { for (const fn of [...fns]) fn(e.current()); },
    listeners: () => fns.size,
  };
  return e;
}

const customTheme = (id, name, bg = '#112233') => ({ id, name, mode: 'dark', vars: { '--bg': bg }, onPrimary: undefined, tokens: {}, custom: true });

describe('buildAppearance', () => {
  const tilesOf = (a) => a.element.byClass('theme-tile');

  test('the structure: Themes, the ten presets in order with their descriptions, the custom tiles with the badge, the Theme editor note with its link', () => {
    const doc = fakeDoc();
    const engine = fakeEngine({ customs: [customTheme('th1', 'Mine')] });
    const a = buildAppearance(doc, { theme: engine });
    const [t1, grid, t2, note] = a.element.children;
    assert.equal(t1.tagName, 'H3');
    assert.equal(t1.className, 'sec-title');
    assert.equal(t1.textContent, 'Themes');
    assert.equal(grid.className, 'presets');
    assert.equal(t2.textContent, 'Theme editor');
    assert.equal(note.className, 'hint-line');
    assert.equal(note.textContent, 'Editing a theme, and importing or exporting one: coming in 1.6; until then, use the classic version.');
    assert.equal(note.children[0].href, 'v1/');
    const tiles = tilesOf(a);
    assert.equal(tiles.length, 11);
    assert.deepEqual(tiles.slice(0, 10).map((b) => b.getAttribute('data-theme-id')), PRESETS.map((p) => p.id));
    assert.equal(tiles[10].getAttribute('data-theme-id'), 'th1');
    for (const [i, b] of tiles.slice(0, 10).entries()) {
      assert.equal(b.type, 'button');
      assert.deepEqual(b.children.map((c) => c.tagName), ['SPAN', 'B', 'SPAN', 'SMALL']);
      assert.equal(b.children[1].textContent, PRESETS[i].name);
      assert.equal(b.children[3].textContent, PRESETS[i].description);
      assert.equal(b.children[2].className, 'tick');
      assert.equal(b.children[2].getAttribute('aria-hidden'), 'true');
      assert.equal(b.children[2].textContent, '✓');
      assert.equal(b.children[0].className, 'sw4');
      assert.deepEqual(b.children[0].children.map((s) => s.style.map.get('background-color')), swatchesOf(PRESETS[i]));
    }
    assert.equal(tiles[10].children[1].textContent, 'Mine');
    assert.equal(tiles[10].children[3].children[0].className, 'cbadge');
    assert.equal(tiles[10].children[3].textContent, CUSTOM_BADGE_TEXT);
    assert.equal(tiles[10].children[0].children[0].style.map.get('background-color'), '#112233');
    a.dispose();
  });

  test('aria-pressed is true on the effective theme only (Midnight for a fallback), and a name is text, never markup', () => {
    const doc = fakeDoc();
    const evil = customTheme('th1', '<img src=x onerror=1>');
    const engine = fakeEngine({ customs: [evil], active: 'th1' });
    const a = buildAppearance(doc, { theme: engine });
    assert.deepEqual(tilesOf(a).map((b) => b.getAttribute('aria-pressed')), [...PRESETS.map(() => 'false'), 'true']);
    assert.equal(tilesOf(a)[10].children[1].textContent, '<img src=x onerror=1>');
    assert.equal(tilesOf(a)[10].innerHTML, '');
    const e2 = fakeEngine({ active: 'midnight' });
    const b = buildAppearance(doc, { theme: e2 });
    assert.deepEqual(tilesOf(b).map((t) => t.getAttribute('aria-pressed')), ['true', ...PRESETS.slice(1).map(() => 'false')]);
  });

  test('an apply with the same list changes aria-pressed in place: the same elements, no rebuild', () => {
    const doc = fakeDoc();
    const engine = fakeEngine({ customs: [customTheme('th1', 'Mine')] });
    const a = buildAppearance(doc, { theme: engine });
    const before = tilesOf(a);
    before[3].focus();
    engine.active = 'cyberpunk';
    engine.apply();
    const after = tilesOf(a);
    assert.equal(after.length, before.length);
    after.forEach((b, i) => assert.equal(b, before[i], `tile ${i} is the same element`));
    assert.deepEqual(after.map((b) => b.getAttribute('aria-pressed')), PRESETS.map((p) => (p.id === 'cyberpunk' ? 'true' : 'false')).concat('false'));
    assert.equal(doc.activeElement, before[3], 'the focus stays');
    a.dispose();
  });

  test('a changed list rebuilds the tiles; the focus moves only if it was on a removed tile: to the same id, else the first', () => {
    const doc = fakeDoc();
    const engine = fakeEngine({ customs: [customTheme('th1', 'One'), customTheme('th2', 'Two')] });
    const a = buildAppearance(doc, { theme: engine });
    const first = tilesOf(a);
    // a tile that stays (by id) and was focused: the new element with that id gets the focus
    first[4].focus();
    engine.list = [customTheme('th1', 'One'), customTheme('th2', 'Two'), customTheme('th3', 'Three')];
    engine.apply();
    const second = tilesOf(a);
    assert.equal(second.length, 13);
    assert.notEqual(second[4], first[4]);
    assert.equal(doc.activeElement, second[4]);
    // a removed tile that had the focus: the first tile
    second[11].focus();
    engine.list = [customTheme('th1', 'One')];
    engine.apply();
    const third = tilesOf(a);
    assert.equal(third.length, 11);
    assert.equal(doc.activeElement, third[0]);
    // the focus on something outside the tiles stays there
    const outside = new FakeEl(doc, 'input');
    outside.focus();
    engine.list = [];
    engine.apply();
    assert.equal(doc.activeElement, outside);
    a.dispose();
  });

  test('a renamed custom theme (same id) rebuilds, so the name is not stale', () => {
    const doc = fakeDoc();
    const engine = fakeEngine({ customs: [customTheme('th1', 'Old')] });
    const a = buildAppearance(doc, { theme: engine });
    engine.list = [customTheme('th1', 'New')];
    engine.apply();
    assert.equal(tilesOf(a)[10].children[1].textContent, 'New');
    a.dispose();
  });

  test('a click on a tile runs pick with its id', async () => {
    const doc = fakeDoc();
    const engine = fakeEngine({ customs: [customTheme('th1', 'Mine')] });
    const a = buildAppearance(doc, { theme: engine });
    tilesOf(a)[5].fire('click');
    tilesOf(a)[10].fire('click');
    assert.deepEqual(engine.picks, [PRESETS[5].id, 'th1']);
    await Promise.resolve();
    a.dispose();
  });

  test('a pick that throws (the theme went away) is swallowed: the next apply rebuilds the tiles', () => {
    const doc = fakeDoc();
    const engine = fakeEngine();
    engine.pick = () => { throw new TypeError('gone'); };
    const a = buildAppearance(doc, { theme: engine });
    assert.doesNotThrow(() => tilesOf(a)[0].fire('click'));
    a.dispose();
  });

  test('after dispose() an apply touches nothing, and the subscription is gone', () => {
    const doc = fakeDoc();
    const engine = fakeEngine();
    const a = buildAppearance(doc, { theme: engine });
    assert.equal(engine.listeners(), 1);
    const before = tilesOf(a);
    a.dispose();
    assert.equal(engine.listeners(), 0);
    engine.active = 'cyberpunk';
    engine.list = [customTheme('th9', 'Late')];
    engine.apply();
    assert.equal(tilesOf(a).length, 10);
    tilesOf(a).forEach((b, i) => assert.equal(b, before[i]));
    assert.equal(tilesOf(a)[0].getAttribute('aria-pressed'), 'true', 'no repaint after dispose');
    a.dispose();
  });

  test('a bad argument is a TypeError naming buildAppearance', () => {
    const doc = fakeDoc();
    assert.match(problem(() => buildAppearance(null, { theme: fakeEngine() })), /buildAppearance: doc/);
    assert.match(problem(() => buildAppearance(doc, null)), /buildAppearance: options/);
    assert.match(problem(() => buildAppearance(doc, { theme: {} })), /buildAppearance: theme/);
  });
});

describe('swatchesOf', () => {
  test('the four colors of a tile; a missing one is taken from the mode\'s preset', () => {
    assert.deepEqual(swatchesOf(presetById('midnight')), ['#0b1220', '#151f32', '#6d28d9', '#6ee7b7']);
    const dark = { mode: 'dark', vars: { '--primary': '#123456' } };
    assert.deepEqual(swatchesOf(dark), [presetById('midnight').vars['--bg'], presetById('midnight').vars['--surface'], '#123456', presetById('midnight').vars['--accent']]);
    const light = { mode: 'light', vars: {} };
    assert.deepEqual(swatchesOf(light), ['--bg', '--surface', '--primary', '--accent'].map((k) => presetById('soft-light').vars[k]));
  });
});

// ---------- the texts ----------

describe('the exported texts are the brief\'s', () => {
  test('theme, About, Classic, the D16 note and the panels', () => {
    assert.equal(THEME_NOT_SAVED, "Couldn't save this theme, so it applies to this page only.");
    assert.equal(ABOUT_FAILED_TEXT, "About couldn't be loaded. Reload the page to try again.");
    assert.equal(ABOUT_PREVIEW_NOTE, 'This is the preview: it works on a copy of your tasks.');
    assert.equal(CLASSIC_TEXT_REAL, 'The classic version stays at /v1/. Both versions use the same tasks on this device.');
    assert.equal(CLASSIC_TEXT_PREVIEW, 'The classic version stays at /v1/ and shows your real tasks. This preview works on a copy of them, and its changes never reach them.');
    assert.equal(CLASSIC_LINK_TEXT, 'Open classic version');
    assert.equal(`${EDITOR_NOTE_BEFORE}${EDITOR_NOTE_LINK}${EDITOR_NOTE_AFTER}`, 'Editing a theme, and importing or exporting one: coming in 1.6; until then, use the classic version.');
    assert.equal(GENERAL_TEXT, 'More settings arrive in later versions: the date a task was created, a default color and icon, and where the search and sort tools live.');
    assert.equal(NOTIFICATIONS_TEXT, 'Reminders need a reminder server. They arrive in version 1.8.');
    assert.equal(`${DATA_TEXT_BEFORE}${DATA_TEXT_LINK}${DATA_TEXT_AFTER}`, 'Export, import, backups and storage arrive in a later version. Until then, use the classic version.');
    assert.deepEqual(SETTINGS_TABS.map((t) => [t.id, t.label]), [['general', 'General'], ['appearance', 'Appearance'], ['notifications', 'Notifications'], ['data', 'Data'], ['about', 'About']]);
    assert.equal(WELCOME_TEXT.title, 'Welcome to the new look');
    assert.equal(WELCOME_TEXT.first, 'Master Procrastinator has a new look. Your tasks, themes and settings are all here: this version uses the same data on this device.');
    assert.equal(WELCOME_TEXT.second, 'It is still being built, so a few things you know from the classic version arrive over the next updates.');
    assert.equal(`${WELCOME_TEXT.thirdBefore}${WELCOME_TEXT.thirdLink}${WELCOME_TEXT.thirdAfter}`, 'The classic version stays at /v1/, and you can switch back any time.');
  });

  test('openSettings checks its arguments before it touches the page', () => {
    const doc = fakeDoc();
    assert.match(problem(() => openSettings(null, { theme: {}, version: '1.3.3', mode: 'real' })), /openSettings: doc/);
    assert.match(problem(() => openSettings(doc, null)), /openSettings: options/);
    assert.match(problem(() => openSettings(doc, { theme: null, version: '1.3.3', mode: 'real' })), /openSettings: theme/);
    assert.match(problem(() => openSettings(doc, { theme: {}, version: 3, mode: 'real' })), /openSettings: version/);
    assert.match(problem(() => openSettings(doc, { theme: {}, version: '1.3.3', mode: 'other' })), /openSettings: mode/);
  });
});

// ---------- About ----------

describe('buildAbout', () => {
  const realFetch = globalThis.fetch;
  const ABOUT = '# Master Procrastinator\nIntro.\n\n## The new version\nText [classic](v1/).\n\n## Found a bug\n[Open an issue on GitHub](https://github.com/x/y/issues)\n';
  const NOTES = '# Version 1.3\n\nIntro.\n\n## Themes\n- ten\n';
  let calls;
  const stub = (table) => {
    globalThis.fetch = async (url) => {
      calls.push(url);
      const body = table[url];
      return { status: body === undefined ? 500 : 200, text: async () => body ?? '' };
    };
  };
  beforeEach(() => { calls = []; forgetFetched(); });
  afterEach(() => { globalThis.fetch = realFetch; });

  test('the head row, the notes of the current minor, ABOUT, then the Classic version block', async () => {
    stub({ 'src/ABOUT.md': ABOUT, 'version-readmes/1.3.md': NOTES });
    const root = await buildAbout(fakeDoc(), { version: '1.3.3', mode: 'real' });
    assert.equal(root.className, 'about');
    const [head, details, md, title, classic] = root.children;
    assert.equal(head.className, 'about-head');
    const [img, who] = head.children;
    assert.equal(img.src, 'img/1920.png');
    assert.equal(img.alt, '');
    assert.equal(img.width, 56);
    assert.equal(img.height, 56);
    assert.equal(who.children[0].textContent, 'Master Procrastinator');
    assert.equal(who.children[1].className, 'pill');
    assert.equal(who.children[1].textContent, 'v1.3.3');
    assert.equal(who.children[2].textContent, 'Runs in your browser · open source');
    assert.equal(details.tagName, 'DETAILS');
    assert.equal(details.className, 'whatsnew');
    assert.equal(details.open, true);
    assert.equal(details.children[0].tagName, 'SUMMARY');
    assert.equal(details.children[0].textContent, "What's new in 1.3");
    assert.equal(details.children[1].className, 'md-doc');
    assert.match(details.children[1].innerHTML, /<h3>Themes<\/h3>/);
    assert.doesNotMatch(details.children[1].innerHTML, /Version 1\.3/);
    assert.equal(md.className, 'md-doc');
    assert.match(md.innerHTML, /<h3>The new version<\/h3>/);
    assert.equal(title.tagName, 'H3');
    assert.equal(title.className, 'sec-title');
    assert.equal(title.textContent, 'Classic version');
    assert.equal(classic.className, 'classic');
    assert.equal(classic.children[0].textContent, CLASSIC_TEXT_REAL);
    assert.equal(classic.children[1].className, 'button-link');
    assert.equal(classic.children[1].href, 'v1/');
    assert.equal(classic.children[1].textContent, 'Open classic version');
    assert.equal(root.children.length, 5);
    assert.deepEqual(calls.sort(), ['src/ABOUT.md', 'version-readmes/1.3.md']);
  });

  test('preview mode adds the preview note right after the head row and says the preview texts, never the real one', async () => {
    stub({ 'src/ABOUT.md': ABOUT, 'version-readmes/1.3.md': NOTES });
    const root = await buildAbout(fakeDoc(), { version: '1.3.3', mode: 'preview' });
    assert.equal(root.children[1].className, 'hint-line');
    assert.equal(root.children[1].textContent, ABOUT_PREVIEW_NOTE);
    const classic = root.byClass('classic')[0];
    assert.equal(classic.children[0].textContent, CLASSIC_TEXT_PREVIEW);
    const real = await buildAbout(fakeDoc(), { version: '1.3.3', mode: 'real' });
    assert.equal(real.byClass('hint-line').filter((p) => p.textContent === ABOUT_PREVIEW_NOTE).length, 0);
  });

  test('a minor with no notes file shows no details and fetches no notes', async () => {
    stub({ 'src/ABOUT.md': ABOUT });
    const root = await buildAbout(fakeDoc(), { version: '1.4.0', mode: 'real' });
    assert.equal(root.all((n) => n.tagName === 'DETAILS').length, 0);
    assert.deepEqual(calls, ['src/ABOUT.md']);
    assert.equal(root.children[0].children[1].children[1].textContent, 'v1.4.0');
  });

  test('a failed ABOUT fetch, a failed notes fetch and a text with a problem give the failed text and never reject', async () => {
    stub({ 'version-readmes/1.3.md': NOTES });
    let root = await buildAbout(fakeDoc(), { version: '1.3.3', mode: 'real' });
    assert.equal(root.tagName, 'P');
    assert.equal(root.className, 'hint-line');
    assert.equal(root.textContent, ABOUT_FAILED_TEXT);
    forgetFetched();
    stub({ 'src/ABOUT.md': ABOUT });
    root = await buildAbout(fakeDoc(), { version: '1.3.3', mode: 'real' });
    assert.equal(root.textContent, ABOUT_FAILED_TEXT);
    forgetFetched();
    stub({ 'src/ABOUT.md': 'x <script>alert(1)</script>', 'version-readmes/1.3.md': NOTES });
    root = await buildAbout(fakeDoc(), { version: '1.3.3', mode: 'real' });
    assert.equal(root.textContent, ABOUT_FAILED_TEXT);
  });

  test('a failure is not remembered: a second call, with the files back, builds the panel', async () => {
    stub({});
    assert.equal((await buildAbout(fakeDoc(), { version: '1.3.3', mode: 'real' })).textContent, ABOUT_FAILED_TEXT);
    stub({ 'src/ABOUT.md': ABOUT, 'version-readmes/1.3.md': NOTES });
    assert.equal((await buildAbout(fakeDoc(), { version: '1.3.3', mode: 'real' })).className, 'about');
  });

  test('a bad argument is a TypeError naming buildAbout (a rejection, never the failed text)', async () => {
    await assert.rejects(buildAbout(null, { version: '1.3.3', mode: 'real' }), /buildAbout: doc/);
    await assert.rejects(buildAbout(fakeDoc(), { version: 'x', mode: 'real' }), TypeError);
    await assert.rejects(buildAbout(fakeDoc(), { version: '1.3.3', mode: 'other' }), /buildAbout: mode/);
  });
});

// ---------- the first-load run: every outcome that opens no dialog ----------

describe('runFirstLoad', () => {
  const realFetch = globalThis.fetch;
  const realSetTimeout = globalThis.setTimeout;
  let calls;
  let timers;
  beforeEach(() => {
    calls = [];
    timers = [];
    forgetFetched();
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    globalThis.setTimeout = realSetTimeout;
  });

  const fakeStore = ({ phase = 'ready', readOnly = null, pendingForeign = null, views = [], mark = { status: 'written' }, throwTasks = false } = {}) => ({
    state: () => ({ phase, readOnly, pendingForeign }),
    tasks: () => { if (throwTasks) throw new Error('boom'); return { views }; },
    run: async (name, fn, opts) => {
      const tx = { markSeen: (m) => { calls.push(['markSeen', m]); return mark; } };
      calls.push(['run', name, opts]);
      return fn(tx);
    },
  });
  const fakeLocal = (values = {}) => ({ get: (k) => (Object.hasOwn(values, k) ? values[k] : null) });
  const go = (opts) => runFirstLoad(fakeDoc(opts.doc), { mode: 'real', version: '1.3.3', local: fakeLocal(), store: fakeStore(), ...opts });

  test('preview mode: nothing shown, nothing marked, the store is not asked', async () => {
    const r = await go({ mode: 'preview' });
    assert.deepEqual(r, { shown: null, why: 'preview', saved: null });
    assert.deepEqual(calls, []);
  });

  test('a read-only store, a store pending a foreign decision and a store not yet ready: nothing shown, nothing marked', async () => {
    for (const store of [fakeStore({ readOnly: 'first-load' }), fakeStore({ pendingForeign: { source: 'x', cause: 'y' } }), fakeStore({ phase: 'loading' })]) {
      const r = await go({ store });
      assert.deepEqual(r, { shown: null, why: 'read-only', saved: null });
    }
    assert.deepEqual(calls, []);
  });

  test('a rollback and a seen version: nothing shown, nothing marked', async () => {
    assert.deepEqual(await go({ local: fakeLocal({ 'mp.lastSeenVersion': '99.0.0' }) }), { shown: null, why: 'rollback', saved: null });
    assert.deepEqual(await go({ local: fakeLocal({ 'mp.lastSeenVersion': '1.3.3' }) }), { shown: null, why: 'seen', saved: null });
    assert.deepEqual(calls, []);
  });

  test('a silent raise (a patch of a seen minor, or welcomed with no version): markSeen runs at once in the background, no dialog', async () => {
    const r = await go({ local: fakeLocal({ 'mp.lastSeenVersion': '1.3.0' }) });
    assert.deepEqual(r, { shown: null, why: 'patch', saved: true });
    assert.deepEqual(calls[0], ['run', 'seen', { kind: 'background', wait: 'background' }]);
    assert.deepEqual(calls[1], ['markSeen', { version: '1.3.3' }]);
    calls.length = 0;
    const s = await go({ local: fakeLocal({ 'mp.welcomed': '1' }) });
    assert.deepEqual(s, { shown: null, why: 'silent', saved: true });
    assert.deepEqual(calls[1], ['markSeen', { version: '1.3.3' }]);
  });

  test('saved is true for written and noop, false for a refusal or a failure', async () => {
    const local = fakeLocal({ 'mp.lastSeenVersion': '1.3.0' });
    assert.equal((await go({ local, store: fakeStore({ mark: { status: 'noop' } }) })).saved, true);
    assert.equal((await go({ local, store: fakeStore({ mark: { status: 'refused', reason: 'read-only' } }) })).saved, false);
    assert.equal((await go({ local, store: fakeStore({ mark: { status: 'failed', cause: 'full' } }) })).saved, false);
  });

  test('a failed fetch of the files: unavailable, nothing marked (About, and What\'s new)', async () => {
    globalThis.fetch = async (url) => { calls.push(['fetch', url]); return { status: 500, text: async () => '' }; };
    const about = await go({});
    assert.deepEqual(about, { shown: null, why: 'unavailable', saved: null });
    const whatsnew = await go({ local: fakeLocal({ 'mp.welcomed': '1', 'mp.lastSeenVersion': '1.2.5' }) });
    assert.deepEqual(whatsnew, { shown: null, why: 'unavailable', saved: null });
    assert.deepEqual(calls.filter((c) => c[0] === 'run'), []);
    assert.deepEqual(calls.filter((c) => c[0] === 'fetch').map((c) => c[1]), ['src/ABOUT.md', 'version-readmes/1.3.md']);
  });

  test('a menu open when the dialog would open: busy, nothing marked, and the dialog never opens (the fetches ran first)', async () => {
    globalThis.fetch = async (url) => { calls.push(['fetch', url]); return { status: 200, text: async () => (url === 'src/ABOUT.md' ? '# T\n\ntext\n' : '# Version 1.3\n\n## A\n- x\n') }; };
    const about = await go({ doc: { menuOpen: true } });
    assert.deepEqual(about, { shown: null, why: 'busy', saved: null });
    const whatsnew = await go({ doc: { menuOpen: true }, local: fakeLocal({ 'mp.welcomed': '1', 'mp.lastSeenVersion': '1.2.5' }) });
    assert.deepEqual(whatsnew, { shown: null, why: 'busy', saved: null });
    assert.deepEqual(calls.filter((c) => c[0] !== 'fetch'), []);
    assert.ok(calls.filter((c) => c[0] === 'fetch').length >= 2);
  });

  test('an unexpected error resolves error and is thrown again from a timer (so it is still a page error)', async () => {
    globalThis.setTimeout = (fn) => { timers.push(fn); return 0; };
    const r = await go({ store: fakeStore({ throwTasks: true }) });
    assert.deepEqual(r, { shown: null, why: 'error', saved: null });
    assert.equal(timers.length, 1);
    assert.throws(timers[0], /boom/);
  });

  test('a throwing read counts as absent; noFirstVisit "" is not returning', async () => {
    const throwing = { get: () => { throw new Error('denied'); } };
    globalThis.fetch = async () => ({ status: 500, text: async () => '' });
    assert.equal((await go({ local: throwing })).why, 'unavailable', 'absent keys, no tasks: first visit (About), whose file failed');
    assert.equal((await go({ local: fakeLocal({ noFirstVisit: '' }) })).why, 'unavailable');
  });

  test('a bad argument is a TypeError that does not reject: it is an error result and a timer throw', async () => {
    globalThis.setTimeout = (fn) => { timers.push(fn); return 0; };
    assert.deepEqual(await runFirstLoad(fakeDoc(), { mode: 'real', version: '1.3.3', local: fakeLocal(), store: null }), { shown: null, why: 'error', saved: null });
    assert.throws(timers[0], { name: 'TypeError', message: /runFirstLoad: store/ });
  });
});
