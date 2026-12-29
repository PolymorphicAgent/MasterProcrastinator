// The Settings UI of v1.3.3 (the brief's items 11 to 16) in Node, over a small fake document: no browser, no server.
//
//   - `tabStep` over every key and edge; `createTabs` (roles, roving tabindex, hidden panels, activation follows the focus, `onSelect`, the media
//     query's orientation, and after `destroy()` a media change touches nothing);
//   - `buildAppearance` over a fake theme engine (the tiles, `aria-pressed` in place while the list is unchanged, a rebuild and the focus rule when it
//     changes, a click calls `pick`, and after `dispose()` an apply touches nothing), and (v1.6.0, item 8) over a fake store of the themes list:
//     the × of a custom tile, Delete and Backspace, the Undo, the blocked state and its reason line;
//   - `buildAbout` (the head row, the notes `details`, the preview and real texts, the failed fetch) and `runFirstLoad` (every outcome that does not
//     open a dialog: the plan's reasons, the silent raise, `unavailable`, `busy`, `error`);
//   - the exported texts are the brief's; `swatchesOf` with missing colors.
// The dialogs themselves, the focus and the layout are in the e2e specs (settings.spec.js, firstload.spec.js).
// v1.3.4 adds `buildParticles` (the Background particles section) over a fake particle control with the members of src/fx/control.js: its markup in
// order, the texts, each control's change (`save: false` on `input` after the debounce, under `mock.timers`), `parseMax`, `bubbleLeft`,
// `formatCount`, the state kept in line, the disabled state with the note, `dispose()`, and `openSettings`'s `particles` argument.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): `tabStep` not wrapping (the table
// fails), Appearance's `dispose()` not unsubscribing (the dispose case fails), and, in v1.3.4, the particles section's `dispose` not
// unsubscribing, and `parseMax` accepting 0.
// v1.4.3 (item 9): General's second switch, "Search in the toolbar", over a fake toolbar Search control (`fakeCreated`'s shape): `search` is a required option checked right
// after `created`; the switch's markup, name and hint, its value at open and from `onChange`, a write only through `search.change` on a user's change, a `failed` result toasting
// SEARCH_NOT_SAVED, the listener ending at close; the two switches independent. Mutations (shown failing in a scratch copy, never committed): the switch writing through
// `created.change`; the switch writing at build; a `failed` result toasting CREATED_NOT_SAVED; `search` not disposed at close; `search` not checked; GENERAL_TEXT unchanged.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { REPO_ROOT } from '../helpers/paths.js';
import { PRESETS, SWATCHES, presetById } from '../../src/theme/presets.js';
import { THEME_NOT_SAVED, swatchesOf } from '../../src/theme/engine.js';
import { TEXT_DEADLINE_MS, forgetFetched } from '../../src/ui/project-md.js';
import { NARROW_QUERY, createTabs, tabStep } from '../../src/ui/tabs.js';
import { CUSTOM_BADGE_TEXT, buildAppearance } from '../../src/ui/settings/appearance.js';
import { FORCED_ID, REASON_ID, THEME_WORDS } from '../../src/ui/settings/theme-model.js';
import { customThemesOf } from '../../src/theme/engine.js';
import { KEYS } from '../../src/core/schema.js';
import { WORDS, readOnlyText } from '../../src/ui/list-model.js';
import {
  AMOUNT_LABEL, MAX_LABEL, PARTICLES_HINT, PARTICLES_TITLE, PARTICLES_UNAVAILABLE, RESET_LABEL, SWITCH_HINT, SWITCH_LABEL, bubbleLeft, buildParticles,
  formatCount, parseMax,
} from '../../src/ui/settings/particles.js';
import { PARTICLES_NOT_SAVED } from '../../src/fx/control.js';
import {
  ABOUT_FAILED_TEXT, ABOUT_PREVIEW_NOTE, ALWAYS_CLASSIC_FAILED, ALWAYS_CLASSIC_HINT, ALWAYS_CLASSIC_TEXT, CLASSIC_LINK_TEXT, CLASSIC_REMINDER_WORDS, CLASSIC_TEXT_PREVIEW, CLASSIC_TEXT_REAL,
  buildAbout,
} from '../../src/ui/settings/about.js';
import {
  CREATED_SWITCH_HINT, CREATED_SWITCH_LABEL, DATA_FOCUS, GENERAL_TEXT, SEARCH_SWITCH_HINT, SEARCH_SWITCH_LABEL, SETTINGS_TABS, openSettings,
} from '../../src/ui/settings/dialog.js';
import { CREATED_NOT_SAVED, SEARCH_NOT_SAVED } from '../../src/ui/sort.js';
import { WELCOME_TEXT, runFirstLoad } from '../../src/ui/firstload.js';
import { TILE_WORDS } from '../../src/ui/tile-model.js';
import { TASK_WORDS } from '../../src/ui/task-model.js';
import { REMINDER_WORDS } from '../../src/ui/reminders-model.js';
import { fakeReminders } from '../helpers/fake-reminders.js';
import { FakeEl as UiEl, createFakeUiDom } from '../helpers/fake-ui-dom.js';
import { finish, settle as runFor, storeWorld } from '../helpers/store-world.js';
import { sealedLocal } from '../helpers/seal.js';

// The tile rows (v1.4.4) turn on two behaviours of a browser that the shared fake lacks: `insertBefore` exists, and an element that is removed loses the focus.
const detach = UiEl.prototype.remove;
UiEl.prototype.remove = function remove() {
  const doc = this.ownerDocument;
  if (doc.activeElement !== null && this.contains(doc.activeElement)) doc.activeElement = doc.body;
  detach.call(this);
};
UiEl.prototype.replaceWith = function replaceWith(...items) {
  const { parent } = this;
  for (const item of items) item.parent = parent;
  parent.nodes.splice(parent.nodes.indexOf(this), 1, ...items);
  this.parent = null;
};
UiEl.prototype.insertBefore = function insertBefore(child, ref) {
  if (child.parent !== null) child.remove();
  child.parent = this;
  this.nodes.splice(ref === null ? this.nodes.length : this.nodes.indexOf(ref), 0, child);
};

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
  removeAttribute(k) { this.attrs.delete(k); }
  remove() { this.removed = true; }
  contains() { return false; }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  append(...items) { for (const i of items) { if (typeof i !== 'string') i.parentNode = this; this.nodes.push(i); } }
  replaceChildren(...items) { this.nodes = []; this.append(...items); }
  replaceWith(...items) {
    const parent = this.parentNode;
    for (const i of items) i.parentNode = parent;
    parent.nodes.splice(parent.nodes.indexOf(this), 1, ...items);
  }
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
    createElementNS: (ns, tag) => new FakeEl(doc, tag), // v1.6.0: the editor's shadow picker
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

/**
 * A fake local adapter for About's version choice: `get`, `set`, `remove`, `onChange` over one map, and a log of every call. `emit(key)` is another
 * page's change (a `storage` event). `failSet` and `failRemove` make the call throw (a full quota, a SecurityError).
 */
function fakeChoice(initial, { failSet = false, failRemove = false, failGet = false } = {}) {
  const values = new Map(initial === undefined ? [] : [['mp.classic', initial]]);
  const log = [];
  const listeners = new Set();
  return {
    values,
    log,
    listeners,
    get: (k) => { log.push(['get', k]); if (failGet) throw new Error('denied'); return values.has(k) ? values.get(k) : null; },
    set: (k, v) => { log.push(['set', k, v]); if (failSet) throw new Error('quota'); values.set(k, v); },
    remove: (k) => { log.push(['remove', k]); if (failRemove) throw new Error('denied'); values.delete(k); },
    onChange: (fn) => { log.push(['onChange']); listeners.add(fn); return () => { log.push(['off']); listeners.delete(fn); }; },
    emit(key, value) {
      if (value === undefined) values.delete(key);
      else values.set(key, value);
      for (const fn of [...listeners]) fn({ key, oldValue: null, newValue: value ?? null });
    },
  };
}

const BUILD = '0123456789abcdef';

/**
 * A fake of About's `updates` ({ state, onChange, reload, store }): `say(verdict)` moves the check and calls its listeners, `mark()` sets the store's flag and
 * emits `state`, `reload()` counts its calls and resolves with what `answer(result)` gives.
 */
function fakeAbout() {
  const listeners = new Set();
  const storeListeners = new Set();
  const statusListeners = new Set();
  let last = null;
  let outdated = false;
  let status = '';
  const u = {
    reloads: 0,
    listeners,
    storeListeners,
    statusListeners,
    state: () => ({ last, failures: 0 }),
    onChange: (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    reload: () => { u.reloads += 1; return new Promise(() => {}); },
    status: () => status,
    onStatus: (fn) => { statusListeners.add(fn); return () => { statusListeners.delete(fn); }; },
    store: {
      state: () => ({ outdated }),
      on: (type, fn) => { assert.equal(type, 'state'); storeListeners.add(fn); return () => { storeListeners.delete(fn); }; },
    },
    say(verdict, at = new Date(2026, 11, 24, 14, 3).getTime()) {
      last = { at, verdict };
      for (const fn of [...listeners]) fn({ last, failures: 0 });
    },
    mark() {
      outdated = true;
      for (const fn of [...storeListeners]) fn({ outdated });
    },
    /** The prompt's status text moves (v1.7.1): a step of a running Reload, why it failed, or ''. */
    step(text) {
      status = text;
      for (const fn of [...statusListeners]) fn(text);
    },
  };
  return u;
}
/** The options every real-mode About needs since v1.7.0 (item 8). */
// v1.8.2: real mode also takes the reminders engine (the Notifications tab).
// Changes on purpose in v2.0.0: Settings takes `feedback` (the form of the Feedback tab) in either mode; About has no Send feedback button and no `onFeedback`.
/** A fake of the page's feedback form as Settings uses it: `tab(panel, host)` records what the tab is asked to do, with the panel and `setBusy` it was given. */
function fakeFeedback() {
  const made = { calls: [], panel: null, host: null };
  made.tab = (panel, host) => {
    Object.assign(made, { panel, host });
    made.calls.push('tab');
    return { show: () => made.calls.push('show'), hide: () => made.calls.push('hide'), dispose: () => made.calls.push('dispose') };
  };
  return made;
}
const about = (updates = fakeAbout()) => ({ build: BUILD, updates, reminders: fakeReminders(), feedback: fakeFeedback() });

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

  test('v2.0.0: held, the selected tab stays: a click, a key and select() change nothing and the others are aria-disabled; released, all works again', () => {
    const { doc, tabs, seen, buttons } = make();
    buttons[1].fire('click');
    tabs.hold(true);
    assert.deepEqual(buttons.map((b) => b.getAttribute('aria-disabled')), ['true', null, 'true']);
    buttons[2].fire('click');
    tabs.select('one');
    doc.activeElement = buttons[1];
    assert.equal(buttons[1].fire('keydown', { key: 'ArrowRight' }).prevented, true, 'the arrow does not scroll the list either');
    assert.equal(tabs.selected(), 'two');
    assert.equal(doc.activeElement, buttons[1], 'the focus did not move to a tab that was not selected');
    assert.deepEqual(Object.values(tabs.panels).map((p) => p.hidden), [true, false, true]);
    assert.deepEqual(seen, ['two']);
    tabs.hold(false);
    assert.deepEqual(buttons.map((b) => b.getAttribute('aria-disabled')), [null, null, null]);
    tabs.select('one');
    assert.deepEqual(seen, ['two', 'one']);
    assert.match(problem(() => tabs.hold('yes')), /hold: on/);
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

/** A store of the themes list for the tiles: `state()`, `on`, and a `mutateKey` that applies to `list` and then tells the `change` listeners. */
function themeStore(list = [], state = {}) {
  const subs = { state: new Set(), change: new Set() };
  const st = { readOnly: null, groups: {}, ...state };
  const s = {
    list,
    writes: 0,
    /** A result to give instead of writing (a failure or a refusal), and a promise a write waits for. */
    give: null,
    hold: null,
    state: () => st,
    on(name, fn) {
      subs[name].add(fn);
      return () => subs[name].delete(fn);
    },
    listeners: (name) => subs[name].size,
    async mutateKey(key, apply) {
      assert.equal(key, KEYS.themes);
      await s.hold;
      if (s.give !== null) return { ...s.give, ctx: {} };
      const next = apply(structuredClone(s.list));
      if (next === null || next === undefined) return { status: 'noop', ctx: {} };
      s.list = next;
      s.writes += 1;
      for (const fn of [...subs.change]) fn({ what: key });
      return { status: 'written', ctx: {} };
    },
    setState(patch) {
      Object.assign(st, patch);
      for (const fn of [...subs.state]) fn(st);
    },
  };
  return s;
}

function fakeEngine({ customs = [], active = 'midnight' } = {}) {
  const fns = new Set();
  const e = {
    /** Does the browser force its dark colors, and the dark theme of the editor's draft when one is on the page. */
    forcing: false,
    draft: null,
    list: customs,
    active,
    picks: [],
    pickResult: { status: 'saved' },
    themes: () => ({ presets: PRESETS, customs: e.list }),
    current: () => ({ theme: presetById(e.active) ?? e.list.find((t) => t.id === e.active), source: 'stored' }),
    forced: () => e.forcing,
    shown: () => {
      if (e.draft !== null) return e.draft;
      const { theme } = e.current();
      return e.forcing && theme.mode === 'light' ? presetById('midnight') : theme;
    },
    onApply(fn) { fns.add(fn); return () => fns.delete(fn); },
    pick(id) { e.picks.push(id); return Promise.resolve(e.pickResult); },
    previews: [],
    preview(values) { e.previews.push(values); },
    apply() { for (const fn of [...fns]) fn(e.current()); },
    refresh() { e.apply(); },
    listeners: () => fns.size,
  };
  return e;
}

const customTheme = (id, name, bg = '#112233') => ({
  id, name, mode: 'dark', vars: { '--bg': bg }, onPrimary: undefined, tokens: {}, custom: true, particles: { h: 220, s: 0.9, l: 0.1, opacity: 0.22 },
});

describe('buildAppearance', () => {
  const tilesOf = (a) => a.element.byClass('theme-tile');

  // Changes on purpose in v1.6.0: the Theme editor's note and heading are gone (the editor comes under the tiles), a custom tile is in a span with its ×,
  // and a reason line follows the grid, then "Theme editor" over the editor (theme-editor.js' own tests are ui-theme-editor.test.js).
  test('the structure: Themes, the ten presets in order with their descriptions, the custom tiles with the badge and ×, the hidden reason line, the editor', () => {
    const doc = fakeDoc();
    const engine = fakeEngine({ customs: [customTheme('th1', 'Mine')] });
    const a = buildAppearance(doc, { theme: engine, store: themeStore() });
    const [t1, note, grid, reason, t2, editor] = a.element.children;
    assert.equal(a.element.children.length, 6);
    // Changes on purpose in v1.6.1: the note about forced dark colors, hidden and empty without them
    assert.deepEqual([note.tagName, note.className, note.id, note.hidden, note.textContent], ['P', 'hint-line', FORCED_ID, true, '']);
    assert.deepEqual([t2.tagName, t2.className, t2.textContent], ['H3', 'sec-title', 'Theme editor']);
    assert.equal(editor.className, 'theme-editor');
    assert.equal(t1.tagName, 'H3');
    assert.equal(t1.className, 'sec-title');
    assert.equal(t1.textContent, 'Themes');
    assert.equal(grid.className, 'presets');
    assert.equal(reason.className, 'hint-line');
    assert.equal(reason.id, REASON_ID);
    assert.equal(reason.hidden, true);
    assert.equal(reason.textContent, '');
    assert.deepEqual(grid.children.map((c) => c.tagName), [...PRESETS.map(() => 'BUTTON'), 'SPAN']);
    const [tile, cross] = grid.children[10].children;
    assert.equal(grid.children[10].className, 'tw theme-tw');
    assert.equal(tile.className, 'theme-tile');
    assert.deepEqual([cross.tagName, cross.type, cross.className, cross.textContent], ['BUTTON', 'button', 'tx', '×']);
    assert.equal(cross.getAttribute('aria-label'), 'Delete the theme “Mine”');
    assert.equal(cross.getAttribute('tabindex'), '-1');
    assert.equal(cross.getAttribute('aria-disabled'), null);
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
    const a = buildAppearance(doc, { theme: engine, store: themeStore() });
    assert.deepEqual(tilesOf(a).map((b) => b.getAttribute('aria-pressed')), [...PRESETS.map(() => 'false'), 'true']);
    assert.equal(tilesOf(a)[10].children[1].textContent, '<img src=x onerror=1>');
    assert.equal(tilesOf(a)[10].innerHTML, '');
    const e2 = fakeEngine({ active: 'midnight' });
    const b = buildAppearance(doc, { theme: e2, store: themeStore() });
    assert.deepEqual(tilesOf(b).map((t) => t.getAttribute('aria-pressed')), ['true', ...PRESETS.slice(1).map(() => 'false')]);
  });

  test('an apply with the same list changes aria-pressed in place: the same elements, no rebuild', () => {
    const doc = fakeDoc();
    const engine = fakeEngine({ customs: [customTheme('th1', 'Mine')] });
    const a = buildAppearance(doc, { theme: engine, store: themeStore() });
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

  // Changes on purpose in v1.6.0: a removed tile's focus goes to the tile now at its place, else the last (it was the first).
  test('a changed list rebuilds the tiles; the focus moves only if it was on a removed tile: to the same id, else the tile at that place, else the last', () => {
    const doc = fakeDoc();
    const engine = fakeEngine({ customs: [customTheme('th1', 'One'), customTheme('th2', 'Two')] });
    const a = buildAppearance(doc, { theme: engine, store: themeStore() });
    const first = tilesOf(a);
    // a tile that stays (by id) and was focused: the new element with that id gets the focus
    first[4].focus();
    engine.list = [customTheme('th1', 'One'), customTheme('th2', 'Two'), customTheme('th3', 'Three')];
    engine.apply();
    const second = tilesOf(a);
    assert.equal(second.length, 13);
    assert.notEqual(second[4], first[4]);
    assert.equal(doc.activeElement, second[4]);
    // a removed tile that had the focus, with no tile at its place now: the last tile
    second[11].focus();
    engine.list = [customTheme('th1', 'One')];
    engine.apply();
    const third = tilesOf(a);
    assert.equal(third.length, 11);
    assert.equal(doc.activeElement, third[10]);
    // with a tile at its place now: that one
    third[10].focus();
    engine.list = [customTheme('th2', 'Two'), customTheme('th3', 'Three')];
    engine.apply();
    assert.equal(doc.activeElement, tilesOf(a)[10]);
    assert.equal(doc.activeElement.getAttribute('data-theme-id'), 'th2');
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
    const a = buildAppearance(doc, { theme: engine, store: themeStore() });
    engine.list = [customTheme('th1', 'New')];
    engine.apply();
    assert.equal(tilesOf(a)[10].children[1].textContent, 'New');
    a.dispose();
  });

  test('a click on a tile runs pick with its id', async () => {
    const doc = fakeDoc();
    const engine = fakeEngine({ customs: [customTheme('th1', 'Mine')] });
    const a = buildAppearance(doc, { theme: engine, store: themeStore() });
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
    const a = buildAppearance(doc, { theme: engine, store: themeStore() });
    assert.doesNotThrow(() => tilesOf(a)[0].fire('click'));
    a.dispose();
  });

  test('after dispose() an apply touches nothing, and the subscription is gone', () => {
    const doc = fakeDoc();
    const engine = fakeEngine();
    const a = buildAppearance(doc, { theme: engine, store: themeStore() });
    assert.equal(engine.listeners(), 2, 'the tiles and the editor');
    const before = tilesOf(a);
    a.dispose();
    assert.equal(engine.listeners(), 0);
    assert.deepEqual(engine.previews, [null], 'the editor ends its preview');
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
    assert.match(problem(() => buildAppearance(doc, { theme: {}, store: themeStore() })), /buildAppearance: theme/);
    const noRefresh = { ...fakeEngine(), refresh: undefined };
    assert.match(problem(() => buildAppearance(doc, { theme: noRefresh, store: themeStore() })), /buildAppearance: theme/);
    for (const name of ['forced', 'shown']) {
      assert.match(problem(() => buildAppearance(doc, { theme: { ...fakeEngine(), [name]: undefined }, store: themeStore() })), /buildAppearance: theme/, name);
    }
    assert.match(problem(() => buildAppearance(doc, { theme: fakeEngine() })), /buildAppearance: store/);
    assert.match(problem(() => buildAppearance(doc, { theme: fakeEngine(), store: { state() {}, on() {} } })), /buildAppearance: store/);
  });
});

// ---------- Appearance while the browser forces its dark colors (v1.6.1) ----------

const NOTE = "Your browser is forcing dark colors on this page, so light themes can't show, nor can changes to one in the editor.";
const PICK = `${NOTE} A light theme you pick shows when that stops.`;
const kept = (name, shown = 'Midnight') => `${NOTE} The page shows “${shown}” in place of “${name}” until that stops.`;

describe('buildAppearance: forced dark colors', () => {
  function forcedPage({ customs = [customTheme('th1', 'Mine'), { ...customTheme('th2', 'Pale', '#ffffff'), mode: 'light' }], active = 'midnight', forcing = false } = {}) {
    const w = createFakeUiDom({ live: true });
    const host = w.doc.createElement('div');
    host.id = 'toasts';
    w.doc.body.append(host);
    const engine = fakeEngine({ customs, active });
    engine.forcing = forcing;
    const a = buildAppearance(w.doc, { theme: engine, store: themeStore() });
    w.doc.body.append(a.element);
    const tiles = () => a.element.byClass('theme-tile');
    return {
      ...w, a, engine, host, tiles,
      note: () => a.element.find((n) => n.id === FORCED_ID)[0],
      tile: (id) => tiles().find((t) => t.getAttribute('data-theme-id') === id),
      described: () => tiles().filter((t) => t.getAttribute('aria-describedby') !== null).map((t) => [t.getAttribute('data-theme-id'), t.getAttribute('aria-describedby')]),
      swatches: (id) => tiles().find((t) => t.getAttribute('data-theme-id') === id).byClass('sw4')[0].children.map((s) => s.style.map.get('background-color')),
      set(changes) { Object.assign(engine, changes); engine.apply(); },
    };
  }
  const shownNote = (p) => [p.note().hidden, p.note().textContent];

  test('the note: hidden without forcing; with a dark current theme what a light pick does, with a light one what the page shows; it follows every apply', () => {
    const p = forcedPage();
    assert.deepEqual(shownNote(p), [true, '']);
    p.set({ forcing: true });
    assert.deepEqual(shownNote(p), [false, PICK]);
    p.set({ active: 'soft-light' });
    assert.deepEqual(shownNote(p), [false, kept('Soft Light')]);
    p.set({ active: 'th2' });
    assert.deepEqual(shownNote(p), [false, kept('Pale')]);
    // a dark draft of the editor over a light theme is on the page: no theme is named in its place
    p.set({ draft: { id: 'preview', name: 'Untitled theme', mode: 'dark', vars: {} } });
    assert.deepEqual(shownNote(p), [false, PICK]);
    p.set({ draft: null, forcing: false });
    assert.deepEqual(shownNote(p), [true, '']);
    assert.equal(p.note().getAttribute('aria-live'), null);
    assert.equal(p.note().getAttribute('role'), null);
    p.a.dispose();
  });

  test('forced at the build: the note is there, a name is text and a long one wraps', () => {
    const p = forcedPage({ customs: [{ ...customTheme('th2', '<b>x</b>', '#ffffff'), mode: 'light' }], active: 'th2', forcing: true });
    assert.deepEqual(shownNote(p), [false, kept('<b>x</b>')]);
    assert.equal(p.note().children.length, 0);
    assert.equal(p.note().style.map.get('overflow-wrap'), 'anywhere');
    assert.deepEqual(p.described().map(([id]) => id), ['soft-light', 'arctic-frost', 'th2']);
    p.a.dispose();
  });

  test('while forcing every light theme\'s tile is described by the note, and no other; over a flip both ways', () => {
    const p = forcedPage();
    assert.deepEqual(p.described(), []);
    p.set({ forcing: true });
    assert.deepEqual(p.described(), [['soft-light', FORCED_ID], ['arctic-frost', FORCED_ID], ['th2', FORCED_ID]]);
    const before = p.tiles();
    p.set({ active: 'soft-light' });
    p.tiles().forEach((t, i) => assert.equal(t, before[i], 'an apply with the same list rebuilds nothing'));
    assert.equal(p.described().length, 3);
    p.set({ forcing: false });
    assert.deepEqual(p.described(), []);
    p.a.dispose();
  });

  test('the swatches are the corrected ones while forcing, and the chosen ones again after', () => {
    const p = forcedPage();
    const own = p.swatches('soft-light');
    p.set({ forcing: true });
    assert.deepEqual(p.swatches('soft-light'), swatchesOf(presetById('soft-light'), true));
    assert.equal(p.swatches('th2')[0], '#cdcdcd');
    p.set({ forcing: false });
    assert.deepEqual(p.swatches('soft-light'), own);
    assert.equal(p.swatches('th2')[0], '#ffffff');
    p.a.dispose();
  });

  test('a flip keeps the focus on its tile, and does not scroll to it', () => {
    const p = forcedPage();
    for (const forcing of [true, false]) {
      const old = p.tile('cyberpunk');
      old.focus();
      p.set({ forcing });
      assert.notEqual(p.tile('cyberpunk'), old, 'the tiles are rebuilt');
      assert.equal(p.doc.activeElement, p.tile('cyberpunk'), String(forcing));
      assert.deepEqual(p.tile('cyberpunk').focusOptions, { preventScroll: true }, String(forcing));
    }
    p.a.dispose();
  });

  test('a light theme picked while forcing that can\'t be stored: the toast says so, the note what the page shows', async () => {
    const p = forcedPage({ forcing: true });
    p.engine.pick = (id) => {
      p.set({ active: id });
      return Promise.resolve({ status: 'failed', cause: 'full' });
    };
    p.tile('soft-light').click();
    await flushed();
    assert.equal(p.host.byClass('toast-text')[0].textContent, THEME_NOT_SAVED);
    assert.deepEqual(shownNote(p), [false, kept('Soft Light')]);
    assert.equal(p.tile('soft-light').getAttribute('aria-pressed'), 'true');
    p.a.dispose();
  });
});

// ---------- Appearance: the delete of a custom theme (v1.6.0, item 8) ----------

// v1.7.3: the Data tab's store in real mode also answers for the stored files
const storedFiles = () => ({
  cleanupInfo: async () => ({ waiting: { count: 0, bytes: 0, after: null }, found: null, reason: null }),
  findUnusedFiles: async () => ({ status: 'noop', count: 0 }),
  deleteUnusedFiles: async () => ({ status: 'noop', kept: 0, gone: 0 }),
});

const entry = (id, name) => ({ id, name, description: 'Custom theme', isPreset: false, vars: { '--bg': '#112233' }, particles: { h: 0, s: 0, l: 0.5, opacity: 0.2 } });

/** The engine over a `themeStore`, wired as src/main.js wires the real one: after a write of the themes key it reads the list again and paints. */
function storeEngine(store, active) {
  let customs = customThemesOf(store.list);
  const fns = new Set();
  const e = {
    active,
    picks: [],
    refreshes: 0,
    themes: () => ({ presets: PRESETS, customs }),
    current: () => ({ theme: presetById(e.active) ?? customs.find((t) => t.id === e.active) ?? presetById('midnight') }),
    forced: () => false,
    shown: () => e.current().theme,
    onApply(fn) { fns.add(fn); return () => fns.delete(fn); },
    pick(id) { e.picks.push(id); return Promise.resolve({ status: 'saved' }); },
    preview() {},
    refresh() {
      e.refreshes += 1;
      customs = customThemesOf(store.list);
      for (const fn of [...fns]) fn(e.current());
    },
    listeners: () => fns.size,
  };
  store.on('change', () => e.refresh());
  return e;
}

/** A live fake page with a toast host, the Appearance section in it, over a themes list. */
function appearancePage(list = [entry('th1', 'One'), entry('th2', 'Two')], { state = {}, active = 'midnight' } = {}) {
  const w = createFakeUiDom({ live: true });
  const host = w.doc.createElement('div');
  host.id = 'toasts';
  w.doc.body.append(host);
  const store = themeStore(list, state);
  const engine = storeEngine(store, active);
  const a = buildAppearance(w.doc, { theme: engine, store });
  w.doc.body.append(a.element);
  const tile = (id) => a.element.find((n) => n.getAttribute('data-theme-id') === id)[0] ?? null;
  const reason = () => a.element.find((n) => n.id === REASON_ID)[0];
  return {
    ...w,
    a,
    store,
    engine,
    tile,
    cross: (id) => tile(id).parent.byClass('tx')[0],
    reason,
    ids: () => a.element.byClass('theme-tile').map((b) => b.getAttribute('data-theme-id')).slice(PRESETS.length),
    toast: () => {
      const t = host.byClass('toast')[0];
      if (t === undefined) return null;
      const button = t.byClass('toast-action')[0];
      return { text: t.byClass('toast-text')[0].textContent, error: t.className.includes('toast-error'), undo: button?.textContent ?? null };
    },
    /** Click the toast's Undo. */
    undo: () => host.byClass('toast-action')[0].click(),
  };
}

const flushed = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

describe('buildAppearance: the delete of a custom theme', () => {
  beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }));
  afterEach(() => mock.timers.reset());

  test('× deletes that theme with no question, says so with Undo, and the other entries stay as they are', async () => {
    const odd = { note: 'not a theme' };
    const p = appearancePage([null, entry('th1', 'One'), odd, entry('th2', 'Two')]);
    p.cross('th1').click();
    await flushed();
    assert.deepEqual(p.store.list, [null, odd, entry('th2', 'Two')]);
    assert.deepEqual(p.ids(), ['th2']);
    assert.deepEqual(p.toast(), { text: 'Deleted the theme “One”.', error: false, undo: WORDS.undo });
    assert.equal(p.dialogs().length, 0, 'no question');
    p.undo();
    await flushed();
    assert.deepEqual(p.store.list, [null, entry('th1', 'One'), odd, entry('th2', 'Two')]);
    assert.deepEqual(p.ids(), ['th1', 'th2']);
    assert.equal(p.toast(), null, 'a done Undo says nothing');
    p.a.dispose();
  });

  test('the focus on a × counts as on its tile: after the delete it is on the tile now at that place, and after the Undo on the tile that is back', async () => {
    const p = appearancePage();
    p.cross('th1').focus();
    p.cross('th1').click();
    await flushed();
    assert.equal(p.doc.activeElement, p.tile('th2'));
    p.undo();
    await flushed();
    assert.equal(p.doc.activeElement, p.tile('th1'));
    p.a.dispose();
  });

  test('deleting the last custom theme moves the focus to the last tile', async () => {
    const p = appearancePage([entry('th1', 'One')]);
    p.tile('th1').focus();
    p.tile('th1').fire('keydown', { key: 'Delete' });
    await flushed();
    assert.equal(p.doc.activeElement, p.tile(PRESETS.at(-1).id));
    assert.equal(p.tile(PRESETS.at(-1).id).focusOptions, undefined, 'a focus that moves to another tile scrolls it into view');
    p.a.dispose();
  });

  test('Delete and Backspace on a custom tile delete it once: not for a held key or with Ctrl, Alt or Meta; another key and a preset do nothing', async () => {
    const p = appearancePage([entry('th1', 'One'), entry('th2', 'Two'), entry('th3', 'Three')]);
    for (const e of [{ key: 'Delete', repeat: true }, { key: 'Delete', ctrlKey: true }, { key: 'Backspace', altKey: true }, { key: 'Delete', metaKey: true }]) {
      assert.equal(p.tile('th1').fire('keydown', { ...e }).defaultPrevented, true, JSON.stringify(e));
    }
    assert.equal(p.tile('th1').fire('keydown', { key: 'Enter' }).defaultPrevented, false);
    assert.equal(p.tile('midnight').fire('keydown', { key: 'Delete' }).defaultPrevented, false);
    await flushed();
    assert.equal(p.store.writes, 0);
    assert.equal(p.tile('th1').fire('keydown', { key: 'Delete' }).defaultPrevented, true);
    await flushed();
    assert.equal(p.tile('th2').fire('keydown', { key: 'Backspace' }).defaultPrevented, true);
    await flushed();
    assert.deepEqual(p.ids(), ['th3']);
    assert.equal(p.store.writes, 2);
    p.a.dispose();
  });

  test('one delete at a time: a second press while the first is being written does nothing', async () => {
    const p = appearancePage();
    let release;
    p.store.hold = new Promise((r) => { release = r; });
    p.cross('th1').click();
    p.cross('th2').click();
    release();
    await flushed();
    assert.deepEqual(p.ids(), ['th2']);
    assert.equal(p.store.writes, 1);
    p.cross('th2').click();
    await flushed();
    assert.deepEqual(p.ids(), []);
    p.a.dispose();
  });

  test('deleting the active theme picks nothing: the engine falls back, and the Undo brings the theme back', async () => {
    const p = appearancePage(undefined, { active: 'th1' });
    assert.equal(p.tile('th1').getAttribute('aria-pressed'), 'true');
    p.cross('th1').click();
    await flushed();
    assert.equal(p.tile('midnight').getAttribute('aria-pressed'), 'true');
    p.undo();
    await flushed();
    assert.equal(p.tile('th1').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(p.engine.picks, []);
    p.a.dispose();
  });

  test('a theme another tab deleted first: it says so with no Undo, and the tiles are drawn again', async () => {
    const p = appearancePage();
    p.store.list = [entry('th2', 'Two')]; // no event reached this page
    p.cross('th1').click();
    await flushed();
    assert.deepEqual(p.toast(), { text: '“One” was already deleted.', error: false, undo: null });
    assert.ok(p.engine.refreshes >= 1);
    assert.deepEqual(p.ids(), ['th2']);
    assert.equal(p.store.writes, 0);
    p.a.dispose();
  });

  test('a failed delete says why, with no Undo', async () => {
    const p = appearancePage();
    p.store.give = { status: 'failed', cause: 'full' };
    p.cross('th1').click();
    await flushed();
    assert.deepEqual(p.toast(), { text: "The theme wasn't deleted: storage is full.", error: true, undo: null });
    assert.deepEqual(p.ids(), ['th1', 'th2']);
    p.a.dispose();
  });

  test('an Undo that fails or is refused says why and offers Undo again over the same entries', async () => {
    const p = appearancePage();
    p.cross('th1').click();
    await flushed();
    p.store.give = { status: 'failed', cause: 'full' };
    p.undo();
    await flushed();
    assert.deepEqual(p.toast(), { text: "The theme wasn't brought back: storage is full.", error: true, undo: WORDS.undo });
    p.store.give = { status: 'refused', reason: 'read-only', why: 'first-load' };
    p.undo();
    await flushed();
    assert.deepEqual(p.toast(), { text: readOnlyText('first-load'), error: true, undo: WORDS.undo });
    p.store.give = null;
    p.undo();
    await flushed();
    assert.deepEqual(p.store.list, [entry('th1', 'One'), entry('th2', 'Two')]);
    assert.equal(p.toast(), null);
    p.a.dispose();
  });

  test('an Undo when the theme is back already says so, with no Undo, and writes nothing', async () => {
    const p = appearancePage();
    p.cross('th1').click();
    await flushed();
    p.store.list = [...p.store.list, entry('th1', 'One again')];
    p.undo();
    await flushed();
    assert.deepEqual(p.toast(), { text: 'Nothing to undo: the theme is already back.', error: false, undo: null });
    assert.equal(p.store.writes, 1);
    p.a.dispose();
  });

  test('the tile that is back takes the focus only when the focus is on nothing, on the body or in the grid', async () => {
    for (const where of ['outside', 'body', 'null', 'preset']) {
      const p = appearancePage();
      p.cross('th1').click();
      await flushed();
      const outside = p.doc.createElement('input');
      p.doc.body.append(outside);
      p.doc.activeElement = { outside, body: p.doc.body, null: null, preset: p.tile('midnight') }[where];
      p.undo();
      await flushed();
      // the toast's end leaves the focus where it was (it wasn't in the toast)
      assert.equal(p.doc.activeElement, where === 'outside' ? outside : p.tile('th1'), where);
      p.a.dispose();
    }
  });

  test('Undo works after dispose (Settings closed) and moves no focus', async () => {
    const p = appearancePage();
    p.cross('th1').click();
    await flushed();
    p.a.dispose();
    assert.equal(p.engine.listeners(), 0);
    assert.equal(p.store.listeners('state'), 0);
    p.doc.activeElement = p.doc.body;
    p.undo();
    await flushed();
    assert.deepEqual(p.store.list, [entry('th1', 'One'), entry('th2', 'Two')]);
    assert.equal(p.doc.activeElement, p.doc.body);
  });

  for (const [what, state, sentence] of [
    ['a read-only page', { readOnly: 'schema-newer' }, readOnlyText('schema-newer')],
    ['themes that can\'t be read', { groups: { [KEYS.themes]: 'malformed' } }, THEME_WORDS.unreadable],
  ]) {
    test(`${what}: the reason line shows, × is aria-disabled with it, ×, Delete and Backspace only say why, and a tile still picks`, async () => {
      const p = appearancePage(undefined, { state });
      assert.equal(p.reason().hidden, false);
      assert.equal(p.reason().textContent, sentence);
      const cross = p.cross('th1');
      assert.equal(cross.getAttribute('aria-disabled'), 'true');
      assert.equal(cross.getAttribute('title'), sentence);
      assert.equal(cross.getAttribute('aria-describedby'), REASON_ID);
      for (const press of [() => cross.click(), () => p.tile('th1').fire('keydown', { key: 'Delete' }), () => p.tile('th1').fire('keydown', { key: 'Backspace' })]) {
        p.doc.getElementById('toasts').replaceChildren();
        press();
        await flushed();
        assert.deepEqual(p.toast(), { text: sentence, error: false, undo: null });
      }
      assert.equal(p.store.writes, 0);
      assert.deepEqual(p.ids(), ['th1', 'th2']);
      p.tile('th1').click();
      assert.deepEqual(p.engine.picks, ['th1']);
      p.a.dispose();
    });
  }

  test('the blocked state follows the store\'s state without a rebuild, and the delete works again', async () => {
    const p = appearancePage();
    const tile = p.tile('th1');
    const cross = p.cross('th1');
    p.store.setState({ groups: { [KEYS.themes]: 'malformed' } });
    assert.equal(p.reason().hidden, false);
    assert.equal(cross.getAttribute('aria-disabled'), 'true');
    p.store.setState({ groups: { [KEYS.themes]: 'ok' } });
    assert.equal(p.reason().hidden, true);
    assert.equal(p.reason().textContent, '');
    for (const name of ['aria-disabled', 'aria-describedby', 'title']) assert.equal(cross.getAttribute(name), null, name);
    assert.equal(p.tile('th1'), tile, 'no rebuild');
    assert.equal(p.cross('th1'), cross);
    // a tile built while blocked is blocked too
    p.store.setState({ readOnly: 'first-load' });
    p.store.list = [entry('th1', 'One'), entry('th2', 'Two'), entry('th3', 'Three')];
    p.engine.refresh();
    assert.equal(p.cross('th3').getAttribute('aria-disabled'), 'true');
    p.store.setState({ readOnly: null });
    cross.click(); // the old × is out of the page
    p.cross('th1').click();
    await flushed();
    assert.deepEqual(p.ids(), ['th2', 'th3']);
    p.a.dispose();
  });
});

// ---------- Background particles ----------

/** A fake particle control with the members of src/fx/control.js: `state()`, `change(change, opts)`, `onChange(fn)`. */
function fakeControl(values = {}) {
  const fns = new Set();
  const c = {
    v: { on: true, count: 5000, max: 10000, available: true, reason: null, source: 'stored', ...values },
    changes: [],
    result: { status: 'saved' },
    state: () => ({ ...c.v }),
    change(change, opts) { c.changes.push(opts === undefined ? [change] : [change, opts]); return Promise.resolve(c.result); },
    onChange(fn) { fns.add(fn); return () => fns.delete(fn); },
    set(patch) { Object.assign(c.v, patch); for (const fn of [...fns]) fn(c.state()); },
    listeners: () => fns.size,
  };
  return c;
}

/**
 * A fake "Show date created" control with the members of src/ui/sort.js's `createCreatedControl` that Settings uses (v1.4.1): `state()`, `change(on)` (it shows
 * the user's value at once, as the real one does, then resolves `result`), `onChange(fn)`. `set(on)` is another tab's change; `changes` logs every `change`.
 */
function fakeCreated(on = false) {
  const fns = new Set();
  const c = {
    on,
    changes: [],
    result: { status: 'saved' },
    state: () => ({ on: c.on, stored: true, source: 'stored' }),
    change(value) { c.changes.push(value); c.set(value); return Promise.resolve(c.result); },
    onChange(fn) { fns.add(fn); return () => fns.delete(fn); },
    set(value) { c.on = value; for (const fn of [...fns]) fn(c.state()); },
    listeners: () => fns.size,
  };
  return c;
}

/** General's `defaults` (v1.4.4) with nothing stored: a store that only reads and a blob cache with no picture. */
function fakeDefaults() {
  const state = { phase: 'ready', readOnly: null, files: 'available', groups: {}, pendingForeign: null, notices: [] };
  return {
    store: { state: () => state, group: () => ({ raw: null, state: 'absent' }), on: () => () => {}, mutateKey: async () => ({ status: 'noop' }), run: async () => ({ status: 'noop' }) },
    files: { scope: () => ({ file: async () => null, close() {} }) },
  };
}

describe('buildParticles', () => {
  const ids = (a) => {
    const out = {};
    for (const el of a.element.all((n) => n.id !== '')) out[el.id] = el;
    return out;
  };
  const make = (values, docExtra = {}) => {
    const doc = { ...fakeDoc(), ...docExtra };
    doc.createElement = (tag) => new FakeEl(doc, tag);
    const control = fakeControl(values);
    const a = buildParticles(doc, { particles: control });
    return { doc, control, a, el: ids(a) };
  };

  test('the markup in order: title, switch, Amount with its bubble and ends, Max and Reset, the hint and the hidden note', () => {
    const { a, el } = make();
    assert.equal(a.element.tagName, 'DIV');
    assert.equal(a.element.className, 'particle-settings');
    const [title, sw, sl, row, hint, note] = a.element.children;
    assert.equal(a.element.children.length, 6);
    assert.equal(title.tagName, 'H3');
    assert.equal(title.className, 'sec-title');
    assert.equal(title.textContent, PARTICLES_TITLE);

    assert.equal(sw.tagName, 'LABEL');
    assert.equal(sw.className, 'switch');
    assert.deepEqual(sw.children.map((c) => c.tagName), ['SPAN', 'INPUT']);
    assert.deepEqual(sw.children[0].children.map((c) => [c.tagName, c.id, c.textContent]), [['B', 'particles-on-label', SWITCH_LABEL], ['SMALL', 'particles-on-hint', SWITCH_HINT]]);
    const toggle = sw.children[1];
    assert.equal(toggle, el['particles-on']);
    assert.equal(toggle.type, 'checkbox');
    assert.equal(toggle.getAttribute('role'), 'switch');
    assert.equal(toggle.getAttribute('aria-labelledby'), 'particles-on-label');
    assert.equal(toggle.getAttribute('aria-describedby'), 'particles-on-hint');

    assert.equal(sl.className, 'sl');
    const [label, slw, slinfo] = sl.children;
    assert.equal(label.tagName, 'LABEL');
    assert.equal(label.className, 'flabel');
    assert.equal(label.getAttribute('for'), 'particles-amount');
    assert.equal(label.textContent, AMOUNT_LABEL);
    assert.equal(slw.className, 'slw');
    const [range, bubble] = slw.children;
    assert.equal(range, el['particles-amount']);
    assert.equal(range.type, 'range');
    assert.equal(range.getAttribute('min'), '0');
    assert.equal(range.getAttribute('step'), '1');
    assert.equal(range.getAttribute('max'), '10000');
    assert.equal(range.value, '5000');
    assert.equal(range.getAttribute('aria-valuetext'), '5,000');
    assert.equal(bubble.tagName, 'OUTPUT');
    assert.equal(bubble.className, 'slv');
    assert.equal(bubble.getAttribute('for'), 'particles-amount');
    assert.equal(bubble.getAttribute('aria-hidden'), 'true');
    assert.equal(bubble.textContent, '5,000');
    assert.equal(bubble.style.map.get('left'), bubbleLeft(5000, 0, 10000));
    assert.equal(slinfo.className, 'slinfo');
    assert.equal(slinfo.getAttribute('aria-hidden'), 'true');
    assert.deepEqual(slinfo.children.map((c) => [c.tagName, c.textContent]), [['SPAN', '0'], ['SPAN', '10,000']]);

    assert.equal(row.className, 'particle-row');
    const [field, reset] = row.children;
    assert.equal(field.tagName, 'LABEL');
    assert.equal(field.className, 'field');
    assert.deepEqual(field.children.map((c) => c.tagName), ['SPAN', 'INPUT']);
    assert.equal(field.children[0].textContent, MAX_LABEL);
    const max = field.children[1];
    assert.equal(max, el['particles-max']);
    assert.equal(max.type, 'number');
    assert.deepEqual(['min', 'max', 'step', 'inputmode'].map((k) => max.getAttribute(k)), ['1', '1000000', '1', 'numeric']);
    assert.equal(max.value, '10000');
    assert.equal(reset, el['particles-reset']);
    assert.equal(reset.tagName, 'BUTTON');
    assert.equal(reset.type, 'button');
    assert.equal(reset.className, 'small');
    assert.equal(reset.textContent, RESET_LABEL);

    assert.equal(hint.tagName, 'P');
    assert.equal(hint.className, 'hint-line');
    assert.equal(hint.textContent, PARTICLES_HINT);
    assert.equal(note.className, 'hint-line particles-off');
    assert.equal(note.id, 'particles-unavailable');
    assert.equal(note.textContent, PARTICLES_UNAVAILABLE);
    assert.equal(note.hidden, true);
    assert.equal(toggle.checked, true);
    a.dispose();
  });

  test('the texts are the brief\'s', () => {
    assert.equal(PARTICLES_TITLE, 'Background particles');
    assert.equal(SWITCH_LABEL, 'Particles');
    assert.equal(SWITCH_HINT, 'The original three.js field. With reduced motion it stands still.');
    assert.equal(AMOUNT_LABEL, 'Amount');
    assert.equal(MAX_LABEL, 'Max');
    assert.equal(RESET_LABEL, 'Reset to 5,000');
    assert.equal(PARTICLES_HINT, 'Amount goes from 0 to Max. Lowering Max lowers Amount with it.');
    assert.equal(PARTICLES_UNAVAILABLE, "WebGL isn't available in this browser, so the particle background is off.");
    assert.equal(PARTICLES_NOT_SAVED, "Couldn't save the particle settings, so they apply to this page only.");
  });

  test('the shown values are the control\'s: off, a 20,000 Amount of a 20,000 Max', () => {
    const { a, el } = make({ on: false, count: 20000, max: 20000 });
    assert.equal(el['particles-on'].checked, false);
    assert.equal(el['particles-amount'].getAttribute('max'), '20000');
    assert.equal(el['particles-amount'].value, '20000');
    assert.equal(el['particles-amount'].getAttribute('aria-valuetext'), '20,000');
    assert.equal(a.element.byClass('slv')[0].textContent, '20,000');
    assert.equal(a.element.byClass('slinfo')[0].children[1].textContent, '20,000');
    assert.equal(el['particles-max'].value, '20000');
    a.dispose();
  });

  test('the switch runs change({ on }) with the box\'s state', () => {
    const { control, a, el } = make();
    el['particles-on'].checked = false;
    el['particles-on'].fire('change');
    el['particles-on'].checked = true;
    el['particles-on'].fire('change');
    assert.deepEqual(control.changes, [[{ on: false }], [{ on: true }]]);
    a.dispose();
  });

  test('Amount: an input moves the bubble, its place and aria-valuetext at once and changes the page 150 ms after the last one, with save: false', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const { control, a, el } = make();
      const range = el['particles-amount'];
      const bubble = a.element.byClass('slv')[0];
      range.value = '2500';
      range.fire('input');
      assert.equal(bubble.textContent, '2,500');
      assert.equal(bubble.style.map.get('left'), bubbleLeft(2500, 0, 10000));
      assert.equal(range.getAttribute('aria-valuetext'), '2,500');
      assert.deepEqual(control.changes, [], 'nothing before the wait');
      mock.timers.tick(100);
      range.value = '6000';
      range.fire('input');
      assert.equal(bubble.textContent, '6,000');
      assert.equal(bubble.style.map.get('left'), bubbleLeft(6000, 0, 10000));
      mock.timers.tick(100);
      assert.deepEqual(control.changes, [], 'the second input restarted the wait');
      mock.timers.tick(50);
      assert.deepEqual(control.changes, [[{ count: 6000 }, { save: false }]]);
      mock.timers.tick(1000);
      assert.equal(control.changes.length, 1);
      a.dispose();
    } finally {
      mock.timers.reset();
    }
  });

  test('Amount: a change (a release, a key step) clears the wait and changes and stores at once', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const { control, a, el } = make();
      const range = el['particles-amount'];
      range.value = '3000';
      range.fire('input');
      range.fire('change');
      assert.deepEqual(control.changes, [[{ count: 3000 }]], 'no opts: it stores');
      mock.timers.tick(1000);
      assert.equal(control.changes.length, 1, 'the debounce was cleared');
      a.dispose();
    } finally {
      mock.timers.reset();
    }
  });

  test('the range follows the control but not while a pointer is down on it; the release and a change catch it up', () => {
    const { control, a, el } = make();
    const range = el['particles-amount'];
    const bubble = a.element.byClass('slv')[0];
    range.fire('pointerdown');
    control.set({ count: 100, max: 9000 });
    assert.equal(range.value, '5000');
    assert.equal(range.getAttribute('max'), '10000');
    assert.equal(bubble.textContent, '5,000');
    range.fire('pointerup');
    assert.equal(range.value, '100');
    assert.equal(range.getAttribute('max'), '9000');
    assert.equal(bubble.textContent, '100');
    assert.equal(range.getAttribute('aria-valuetext'), '100');
    range.fire('pointerdown');
    control.set({ count: 7 });
    assert.equal(range.value, '100');
    range.fire('pointercancel');
    assert.equal(range.value, '7', 'a cancel catches up too');
    // a change ends the hold as well: the control's own notification (its change applies at once) is then shown
    range.fire('pointerdown');
    range.fire('change');
    control.set({ count: 9 });
    assert.equal(range.value, '9');
    a.dispose();
  });

  test('a release at the value the drag started from (no change event) saves it: the page-only live value is put back to what is stored', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const { control, a, el } = make();
      const range = el['particles-amount'];
      range.fire('pointerdown');
      range.value = '2500';
      range.fire('input');
      mock.timers.tick(150);
      assert.deepEqual(control.changes, [[{ count: 2500 }, { save: false }]], 'the live apply');
      control.set({ count: 2500, source: 'page' });
      range.value = '5000'; // back at the start value: the browser fires no change event for it
      range.fire('input');
      range.fire('pointerup');
      assert.deepEqual(control.changes.at(-1), [{ count: 5000 }], 'the released value is sent with save on');
      mock.timers.tick(1000);
      assert.equal(control.changes.length, 2, 'the pending live apply was cleared: it would have sent the stale 2500 with save: false');
      a.dispose();
    } finally {
      mock.timers.reset();
    }
  });

  test('a release at a new value sends it once: the change event of the same release saves nothing more, and a later change does', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const { control, a, el } = make();
      const range = el['particles-amount'];
      const record = control.change;
      control.change = (c, opts) => {
        control.v.count = c.count; // the real control shows a change at once
        return record(c, opts);
      };
      range.fire('pointerdown');
      range.value = '3000';
      range.fire('input');
      range.fire('pointerup');
      range.fire('change');
      assert.deepEqual(control.changes, [[{ count: 3000 }]], 'one save for the release');
      mock.timers.tick(1000);
      assert.equal(control.changes.length, 1);
      // a key step later is a new change, even to the value the release saved
      range.value = '3001';
      range.fire('input');
      range.fire('change');
      range.value = '3000';
      range.fire('input');
      range.fire('change');
      assert.deepEqual(control.changes, [[{ count: 3000 }], [{ count: 3001 }], [{ count: 3000 }]]);
      a.dispose();
    } finally {
      mock.timers.reset();
    }
  });

  test('a press that never moved the thumb saves nothing, even if another tab changed the value meanwhile; a release at the shown, stored value saves nothing', () => {
    const { control, a, el } = make();
    const range = el['particles-amount'];
    range.fire('pointerdown');
    control.set({ count: 100 });
    range.fire('pointerup');
    assert.deepEqual(control.changes, []);
    assert.equal(range.value, '100');
    range.fire('pointerdown');
    range.value = '100';
    range.fire('input');
    range.fire('pointerup');
    assert.deepEqual(control.changes, [], 'moved, but at the value shown and stored: sync only');
    a.dispose();
  });

  test('onChange keeps the controls in line: the switch, the range\'s max and value, the bubble, the end label and Max (unless it has the focus)', () => {
    const { doc, control, a, el } = make();
    control.set({ on: false, count: 1234, max: 3000 });
    assert.equal(el['particles-on'].checked, false);
    assert.equal(el['particles-amount'].getAttribute('max'), '3000');
    assert.equal(el['particles-amount'].value, '1234');
    assert.equal(a.element.byClass('slv')[0].textContent, '1,234');
    assert.equal(a.element.byClass('slv')[0].style.map.get('left'), bubbleLeft(1234, 0, 3000));
    assert.equal(a.element.byClass('slinfo')[0].children[1].textContent, '3,000');
    assert.equal(el['particles-max'].value, '3000');
    el['particles-max'].focus();
    el['particles-max'].value = '40';
    control.set({ max: 5000 });
    assert.equal(el['particles-max'].value, '40', 'a field with the focus is not overwritten');
    assert.equal(a.element.byClass('slinfo')[0].children[1].textContent, '5,000');
    doc.activeElement = null;
    control.set({ max: 6000 });
    assert.equal(el['particles-max'].value, '6000');
    a.dispose();
  });

  test('Max: a change or Enter with an integer of at least 1 shows it and changes; the rest puts the current Max back and writes nothing', () => {
    const { control, a, el } = make({ max: 10000 });
    const max = el['particles-max'];
    const type = (text, valueAsNumber, how = 'change') => {
      max.value = text;
      max.valueAsNumber = valueAsNumber;
      if (how === 'change') max.fire('change');
      else max.fire('keydown', { key: how });
    };
    type('3000', 3000);
    assert.deepEqual(control.changes, [[{ max: 3000 }]]);
    assert.equal(max.value, '3000');
    control.set({ max: 3000 });
    type('20000', 20000, 'Enter');
    assert.deepEqual(control.changes, [[{ max: 3000 }], [{ max: 20000 }]]);
    control.set({ max: 20000 });
    type('20000', 20000);
    type('20000', 20000, 'Enter');
    assert.equal(control.changes.length, 2, 'Enter then the change event it brings: one change, and the same Max is none');
    for (const [text, n] of [['', NaN], ['0', 0], ['-4', -4], ['2.5', 2.5], ['abc', NaN]]) {
      type(text, n);
      assert.equal(max.value, '20000', `"${text}" put back`);
      type(text, n, 'Enter');
      assert.equal(max.value, '20000', `"${text}" + Enter put back`);
    }
    assert.equal(control.changes.length, 2, 'nothing was changed by a bad entry');
    type('5000000', 5000000);
    assert.equal(max.value, '1000000');
    assert.deepEqual(control.changes[2], [{ max: 1000000 }]);
    type('a', 1, 'a');
    assert.equal(control.changes.length, 3, 'another key does nothing');
    a.dispose();
  });

  test('Reset runs change({ reset: true })', () => {
    const { control, a, el } = make();
    el['particles-reset'].fire('click');
    assert.deepEqual(control.changes, [[{ reset: true }]]);
    a.dispose();
  });

  test('a failed result shows PARTICLES_NOT_SAVED as an error toast; a saved one, an unchanged one and a page-only one show none', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const host = new FakeEl(null, 'div');
      const { control, a, el } = make(undefined, { getElementById: (id) => (id === 'toasts' ? host : null) });
      for (const status of ['saved', 'unchanged', 'page-only']) {
        control.result = { status };
        el['particles-reset'].fire('click');
        await Promise.resolve();
        await Promise.resolve();
      }
      assert.equal(host.children.length, 0, 'no toast for a good result');
      control.result = { status: 'failed', cause: 'read-only' };
      el['particles-on'].fire('change');
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(host.children.length, 1);
      assert.equal(host.children[0].className, 'toast toast-error');
      assert.equal(host.children[0].textContent, PARTICLES_NOT_SAVED);
      mock.timers.tick(10000);
      a.dispose();
    } finally {
      mock.timers.reset();
    }
  });

  test('unavailable: the four controls disabled, the note shown and named by each aria-describedby (the switch\'s hint first), the values still shown', () => {
    const { control, a, el } = make({ available: false, reason: 'webgl' });
    const note = el['particles-unavailable'];
    assert.equal(note.hidden, false);
    for (const id of ['particles-on', 'particles-amount', 'particles-max', 'particles-reset']) assert.equal(el[id].disabled, true, id);
    assert.equal(el['particles-on'].getAttribute('aria-describedby'), 'particles-on-hint particles-unavailable');
    for (const id of ['particles-amount', 'particles-max', 'particles-reset']) assert.equal(el[id].getAttribute('aria-describedby'), 'particles-unavailable', id);
    assert.equal(el['particles-on'].checked, true, 'the setting is still the user\'s');
    assert.equal(el['particles-amount'].value, '5000');
    assert.equal(el['particles-max'].value, '10000');
    // available is the default of a control that says nothing, and a state that says true enables
    control.set({ available: true });
    assert.equal(note.hidden, true);
    for (const id of ['particles-on', 'particles-amount', 'particles-max', 'particles-reset']) assert.equal(el[id].disabled, false, id);
    assert.equal(el['particles-on'].getAttribute('aria-describedby'), 'particles-on-hint');
    assert.equal(el['particles-amount'].getAttribute('aria-describedby'), null);
    a.dispose();
    const { a: b, el: e2 } = make({ available: undefined });
    assert.equal(e2['particles-on'].disabled, false);
    b.dispose();
  });

  test('dispose() ends the subscription and the pending wait, a second dispose is fine, and a later state change touches nothing', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const { control, a, el } = make();
      assert.equal(control.listeners(), 1);
      el['particles-amount'].value = '800';
      el['particles-amount'].fire('input');
      a.dispose();
      assert.equal(control.listeners(), 0);
      mock.timers.tick(1000);
      assert.deepEqual(control.changes, [], 'the pending live change never ran');
      control.set({ on: false, count: 1, max: 2 });
      assert.equal(el['particles-on'].checked, true);
      assert.equal(el['particles-amount'].value, '800');
      a.dispose();
    } finally {
      mock.timers.reset();
    }
  });

  test('parseMax: an integer of at least 1, capped at 1,000,000; anything else is null', () => {
    const input = (valueAsNumber) => ({ valueAsNumber });
    for (const [n, want] of [[NaN, null], [0, null], [-4, null], [-1, null], [2.5, null], [0.5, null], [1, 1], [10, 10], [1000000, 1000000], [5000000, 1000000], [Infinity, null], [-Infinity, null]]) {
      assert.equal(parseMax(input(n)), want, String(n));
    }
    assert.equal(parseMax({ valueAsNumber: '5' }), null);
    assert.match(problem(() => parseMax(null)), /parseMax: input/);
  });

  test('bubbleLeft: classic\'s and F3\'s calc(P% + (8 - P * 0.16)px) with P = 0 for an empty range', () => {
    assert.equal(bubbleLeft(0, 0, 10000), 'calc(0% + 8px)');
    assert.equal(bubbleLeft(5000, 0, 10000), 'calc(50% + 0px)');
    assert.equal(bubbleLeft(10000, 0, 10000), 'calc(100% + -8px)');
    assert.equal(bubbleLeft(2500, 0, 10000), 'calc(25% + 4px)');
    assert.equal(bubbleLeft(5, 5, 5), 'calc(0% + 8px)');
    assert.equal(bubbleLeft(0, 0, 0), 'calc(0% + 8px)');
    assert.equal(bubbleLeft(3, 10, 4), 'calc(0% + 8px)');
    assert.equal(bubbleLeft(15, 10, 20), 'calc(50% + 0px)');
    assert.match(problem(() => bubbleLeft(NaN, 0, 1)), /bubbleLeft: value/);
  });

  test('formatCount: F3\'s fixed English grouping', () => {
    assert.equal(formatCount(0), '0');
    assert.equal(formatCount(999), '999');
    assert.equal(formatCount(5000), '5,000');
    assert.equal(formatCount(1000000), '1,000,000');
    assert.match(problem(() => formatCount('5')), /formatCount: n/);
  });

  test('a bad argument is a TypeError naming buildParticles, before any DOM step', () => {
    const doc = fakeDoc();
    let made = 0;
    const counting = { ...doc, createElement: (tag) => { made += 1; return new FakeEl(doc, tag); } };
    const good = fakeControl();
    assert.match(problem(() => buildParticles(null, { particles: good })), /buildParticles: doc/);
    assert.match(problem(() => buildParticles(counting, null)), /buildParticles: options/);
    assert.match(problem(() => buildParticles(counting, {})), /buildParticles: particles/);
    assert.match(problem(() => buildParticles(counting, { particles: { state() {}, change() {} } })), /buildParticles: particles/);
    assert.match(problem(() => buildParticles(counting, { particles: { state() {}, onChange() {} } })), /buildParticles: particles/);
    assert.match(problem(() => buildParticles(counting, { particles: { change() {}, onChange() {} } })), /buildParticles: particles/);
    assert.equal(made, 0);
  });
});

describe('openSettings and the particles section', () => {
  test('openSettings without a particle control is the named TypeError, after the other arguments', () => {
    const doc = fakeDoc();
    const base = { theme: fakeEngine(), version: '1.3.4', mode: 'real', created: fakeCreated(), search: fakeCreated() };
    assert.equal(problem(() => openSettings(doc, base)), 'openSettings: particles must be a particle control');
    assert.equal(problem(() => openSettings(doc, { ...base, particles: {} })), 'openSettings: particles must be a particle control');
    assert.equal(problem(() => openSettings(doc, { ...base, particles: { state() {}, change() {} } })), 'openSettings: particles must be a particle control');
    assert.match(problem(() => openSettings(doc, { ...base, mode: 'other' })), /openSettings: mode/);
  });

  // v1.3.8 (item 12): `data` is required and checked after `particles`; `tab` and `focus` are checked before the page is touched.
  test('data, tab and focus are checked as the other options, before the page is touched', () => {
    const doc = fakeDoc();
    const base = { theme: fakeEngine(), version: '1.3.8', mode: 'real', particles: fakeControl(), created: fakeCreated(), search: fakeCreated() };
    assert.equal(problem(() => openSettings(doc, base)), "openSettings: data must be the Data tab's surfaces");
    assert.equal(problem(() => openSettings(doc, { ...base, data: null })), "openSettings: data must be the Data tab's surfaces");
    assert.equal(problem(() => openSettings(doc, { ...base, data: {}, tab: 'nope' })), 'openSettings: tab must be the id of a tab');
    assert.equal(problem(() => openSettings(doc, { ...base, data: {}, focus: 'about' })), 'openSettings: focus must be storage, export, import or backups');
    assert.deepEqual(DATA_FOCUS, ['storage', 'export', 'import', 'backups']);
  });

  // The dialog itself needs a real DOM (the e2e settings spec reads the panel); this pins the one place its source puts the two sections and
  // the one place it ends the particle subscription.
  test('the source appends .appearance then .particle-settings to the Appearance panel in one call, and disposes the section when the dialog closes', () => {
    const src = fs.readFileSync(path.join(REPO_ROOT, 'src', 'ui', 'settings', 'dialog.js'), 'utf8');
    assert.match(src, /panels\.appearance\.append\(appearance\.element, particleSection\.element\)/);
    assert.match(src, /d\.result\.then\(\(\) => \{[\s\S]*particleSection\.dispose\(\)/);
  });
});

// ---------- v1.4.1 (item 11): General's "Show date created" switch ----------

describe('openSettings and the created control (v1.4.1, item 11)', () => {
  const surfaces = () => ({
    store: { state: () => ({ phase: 'ready', readOnly: null, files: 'available', groups: {}, pendingForeign: null, notices: [] }), tasks: () => ({ raw: '[]', views: [] }), group: () => ({ raw: null, state: 'absent' }), on: () => () => {}, mutateKey: async () => ({ status: 'noop' }), clearCompleted: async () => ({ status: 'noop', removed: [], skipped: [] }), clearPastEvents: async () => ({ status: 'noop', removed: [], skipped: [] }), listBackups: async () => ({ complete: true, backups: [], unreadable: [] }), deleteBackup: async () => ({ status: 'missing' }), ...storedFiles() },
    io: { backupSummary: async () => ({ status: 'ok', count: 0, tasks: 'ok' }), exportBackup: async () => ({ status: 'refused', reason: 'files' }) },
    exporter: { run: async () => {}, running: () => false, onChange: () => () => {} },
    storage: { estimate: async () => ({ status: 'unavailable', cause: 'missing' }), persisted: async () => ({ status: 'unavailable', cause: 'missing' }), persist: async () => ({ status: 'unavailable', cause: 'missing' }) },
    copy: null,
  });
  const options = (created, extra = {}) => ({ theme: fakeEngine(), version: '1.4.1', mode: 'real', local: fakeChoice(), particles: fakeControl(), data: surfaces(), created, search: fakeCreated(), defaults: fakeDefaults(), tab: 'general', ...about(), ...extra });
  const switchOf = (w) => w.doc.getElementById('settings-panel-general').byClass('switch')[0];
  const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

  test('created is required, checked after data, tab and focus and before the page is touched, with its own message', () => {
    const w = createFakeUiDom();
    const base = { theme: fakeEngine(), version: '1.4.1', mode: 'real', local: fakeChoice(), particles: fakeControl(), search: fakeCreated() };
    const msg = 'openSettings: created must be a created control';
    assert.equal(problem(() => openSettings(w.doc, { ...base, data: surfaces() })), msg);
    assert.equal(problem(() => openSettings(w.doc, { ...base, data: surfaces(), created: null })), msg);
    assert.equal(problem(() => openSettings(w.doc, { ...base, data: surfaces(), created: {} })), msg);
    for (const missing of ['state', 'change', 'onChange']) {
      const c = fakeCreated();
      delete c[missing];
      assert.equal(problem(() => openSettings(w.doc, { ...base, data: surfaces(), created: c })), msg, missing);
    }
    // data, tab and focus come first, so their messages are unchanged for a call that also lacks `created`
    assert.equal(problem(() => openSettings(w.doc, base)), "openSettings: data must be the Data tab's surfaces");
    assert.equal(problem(() => openSettings(w.doc, { ...base, data: {}, tab: 'nope' })), 'openSettings: tab must be the id of a tab');
    assert.equal(problem(() => openSettings(w.doc, { ...base, data: {}, focus: 'about' })), 'openSettings: focus must be storage, export, import or backups');
    assert.deepEqual(w.dialogs(), [], 'no dialog was made by any of them');
  });

  test('General holds the switch: label.switch > span(b#-label, small#-hint) and an input role=switch named and described by them, then the text', async () => {
    const w = createFakeUiDom();
    const created = fakeCreated(false);
    const d = openSettings(w.doc, options(created));
    const label = switchOf(w);
    assert.equal(label.tagName, 'LABEL');
    const input = label.byTag('input')[0];
    const b = label.byTag('b')[0];
    const small = label.byTag('small')[0];
    assert.equal(b.textContent, CREATED_SWITCH_LABEL);
    assert.equal(small.textContent, CREATED_SWITCH_HINT);
    assert.equal(input.type, 'checkbox');
    assert.equal(input.getAttribute('role'), 'switch');
    assert.equal(input.getAttribute('aria-labelledby'), b.id);
    assert.equal(input.getAttribute('aria-describedby'), small.id);
    assert.notEqual(b.id, '');
    assert.notEqual(small.id, '');
    assert.equal(input.checked, false);
    const panel = w.doc.getElementById('settings-panel-general');
    // Changes on purpose in v1.4.3: General holds two switches (Show date created, then Search in the toolbar), then the text.
    // Changes on purpose in v1.4.4: between them the default color and icon, and the note about them.
    assert.deepEqual(panel.children.map((n) => n.className), ['switch', 'switch', 'field defaults-group', 'field defaults-group', 'hint-line', 'hint-line'],
      'the two switches, the two defaults, the note, then the shortcuts');
    assert.equal(panel.children[4].textContent, TILE_WORDS.defaultNote);
    assert.equal(panel.children[5].textContent, GENERAL_TEXT);
    assert.deepEqual(created.changes, [], 'nothing is written by opening');
    d.close();
    await d.result;
  });

  test('the switch shows created.state().on at open (on and off), never its own checked', async () => {
    for (const on of [true, false]) {
      const w = createFakeUiDom();
      const d = openSettings(w.doc, options(fakeCreated(on)));
      assert.equal(switchOf(w).byTag('input')[0].checked, on);
      d.close();
      await d.result;
    }
  });

  test('a user change goes through created.change with the checked value, and a saved or unchanged result shows no toast', async () => {
    const w = createFakeUiDom();
    const created = fakeCreated(false);
    const d = openSettings(w.doc, options(created));
    d.element.querySelector = (sel) => (sel === '.toast-host' ? d.element.byClass('toast-host')[0] : null);
    const input = switchOf(w).byTag('input')[0];
    input.checked = true;
    input.fire('change');
    await settle();
    created.result = { status: 'unchanged' };
    input.checked = false;
    input.fire('change');
    await settle();
    assert.deepEqual(created.changes, [true, false]);
    assert.equal(d.element.byClass('toast').length, 0);
    d.close();
    await d.result;
  });

  test('another tab\'s change shows while the dialog is open; after it closes the listener is gone', async () => {
    const w = createFakeUiDom();
    const created = fakeCreated(false);
    const d = openSettings(w.doc, options(created));
    const input = switchOf(w).byTag('input')[0];
    assert.equal(created.listeners(), 1);
    created.set(true);
    assert.equal(input.checked, true, 'it follows');
    created.set(false);
    assert.equal(input.checked, false);
    d.close();
    await d.result;
    assert.equal(created.listeners(), 0);
    assert.deepEqual(created.changes, [], 'following wrote nothing');
  });

  test('a failed save toasts CREATED_NOT_SAVED and leaves the switch on the page\'s value (the user\'s), as the particle switch does', async () => {
    const w = createFakeUiDom();
    const created = fakeCreated(false);
    created.result = { status: 'failed', cause: 'read-only' };
    const d = openSettings(w.doc, options(created));
    try {
      // the fake dialog's querySelector finds nothing: give showToast the toast host the real dialog holds
      d.element.querySelector = (sel) => (sel === '.toast-host' ? d.element.byClass('toast-host')[0] : null);
      const input = switchOf(w).byTag('input')[0];
      input.checked = true;
      input.fire('change');
      await settle();
      assert.equal(input.checked, true, 'the switch is not put back');
      assert.equal(created.state().on, true, 'the page keeps the value');
      const toasts = d.element.byClass('toast-error');
      assert.equal(toasts.length, 1);
      assert.equal(toasts[0].textContent, CREATED_NOT_SAVED);
    } finally {
      d.close();
      await d.result;
    }
  });

  test('a TypeError of the control is rethrown from a timer (never swallowed) and the switch shows the control again', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const w = createFakeUiDom();
      const created = fakeCreated(false);
      created.change = () => { throw new TypeError('createCreatedControl: change: on must be a boolean'); };
      const d = openSettings(w.doc, options(created));
      const input = switchOf(w).byTag('input')[0];
      input.checked = true;
      input.fire('change');
      assert.equal(input.checked, false);
      assert.throws(() => mock.timers.tick(0), /on must be a boolean/);
      d.close();
      await d.result;
    } finally {
      mock.timers.reset();
    }
  });
});

describe('openSettings and the toolbar Search control (v1.4.3, item 9)', () => {
  const surfaces = () => ({
    store: { state: () => ({ phase: 'ready', readOnly: null, files: 'available', groups: {}, pendingForeign: null, notices: [] }), tasks: () => ({ raw: '[]', views: [] }), group: () => ({ raw: null, state: 'absent' }), on: () => () => {}, mutateKey: async () => ({ status: 'noop' }), clearCompleted: async () => ({ status: 'noop', removed: [], skipped: [] }), clearPastEvents: async () => ({ status: 'noop', removed: [], skipped: [] }), listBackups: async () => ({ complete: true, backups: [], unreadable: [] }), deleteBackup: async () => ({ status: 'missing' }), ...storedFiles() },
    io: { backupSummary: async () => ({ status: 'ok', count: 0, tasks: 'ok' }), exportBackup: async () => ({ status: 'refused', reason: 'files' }) },
    exporter: { run: async () => {}, running: () => false, onChange: () => () => {} },
    storage: { estimate: async () => ({ status: 'unavailable', cause: 'missing' }), persisted: async () => ({ status: 'unavailable', cause: 'missing' }), persist: async () => ({ status: 'unavailable', cause: 'missing' }) },
    copy: null,
  });
  const options = (search, created = fakeCreated(), extra = {}) => ({ theme: fakeEngine(), version: '1.4.3', mode: 'real', local: fakeChoice(), particles: fakeControl(), data: surfaces(), created, search, defaults: fakeDefaults(), tab: 'general', ...about(), ...extra });
  const switches = (w) => w.doc.getElementById('settings-panel-general').byClass('switch');
  const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

  test('search is required, checked right after created and before the page is touched, with its own message', () => {
    const w = createFakeUiDom();
    const base = { theme: fakeEngine(), version: '1.4.3', mode: 'real', local: fakeChoice(), particles: fakeControl(), data: surfaces(), created: fakeCreated() };
    const msg = 'openSettings: search must be a toolbar search control';
    assert.equal(problem(() => openSettings(w.doc, base)), msg);
    assert.equal(problem(() => openSettings(w.doc, { ...base, search: null })), msg);
    assert.equal(problem(() => openSettings(w.doc, { ...base, search: {} })), msg);
    for (const missing of ['state', 'change', 'onChange']) {
      const c = fakeCreated();
      delete c[missing];
      assert.equal(problem(() => openSettings(w.doc, { ...base, search: c })), msg, missing);
    }
    // created comes first: a call that lacks both reports created
    assert.equal(problem(() => openSettings(w.doc, { ...base, created: undefined })), 'openSettings: created must be a created control');
    assert.deepEqual(w.dialogs(), [], 'no dialog was made by any of them');
  });

  test('General holds the second switch: the same markup as the first, named "Search in the toolbar" with its hint, after the created switch and before the text', async () => {
    const w = createFakeUiDom();
    const search = fakeCreated(false);
    const d = openSettings(w.doc, options(search));
    const [first, second] = switches(w);
    assert.equal(first.byTag('b')[0].textContent, CREATED_SWITCH_LABEL, 'the created switch stays first');
    const input = second.byTag('input')[0];
    const b = second.byTag('b')[0];
    const small = second.byTag('small')[0];
    assert.equal(second.tagName, 'LABEL');
    assert.equal(b.textContent, SEARCH_SWITCH_LABEL);
    assert.equal(small.textContent, SEARCH_SWITCH_HINT);
    assert.equal(input.type, 'checkbox');
    assert.equal(input.getAttribute('role'), 'switch');
    assert.equal(input.getAttribute('aria-labelledby'), b.id);
    assert.equal(input.getAttribute('aria-describedby'), small.id);
    assert.notEqual(b.id, first.byTag('b')[0].id, 'its ids are its own');
    assert.equal(input.checked, false);
    assert.equal(w.doc.getElementById('settings-panel-general').byTag('form').length, 0, 'no <form> (B11)');
    assert.deepEqual(search.changes, [], 'nothing is written by opening');
    d.close();
    await d.result;
  });

  test('the switch shows search.state().on at open (on and off), never its own checked, and the created switch is independent of it', async () => {
    for (const [onSearch, onCreated] of [[true, false], [false, true], [true, true], [false, false]]) {
      const w = createFakeUiDom();
      const d = openSettings(w.doc, options(fakeCreated(onSearch), fakeCreated(onCreated)));
      const [first, second] = switches(w);
      assert.equal(second.byTag('input')[0].checked, onSearch);
      assert.equal(first.byTag('input')[0].checked, onCreated);
      d.close();
      await d.result;
    }
  });

  test('a user change goes through search.change (and never created.change) with the checked value; a saved or unchanged result shows no toast', async () => {
    const w = createFakeUiDom();
    const search = fakeCreated(false);
    const created = fakeCreated(false);
    const d = openSettings(w.doc, options(search, created));
    d.element.querySelector = (sel) => (sel === '.toast-host' ? d.element.byClass('toast-host')[0] : null);
    const input = switches(w)[1].byTag('input')[0];
    input.checked = true;
    input.fire('change');
    await settle();
    search.result = { status: 'unchanged' };
    input.checked = false;
    input.fire('change');
    await settle();
    assert.deepEqual(search.changes, [true, false]);
    assert.deepEqual(created.changes, [], 'the other control is not touched');
    assert.equal(d.element.byClass('toast').length, 0);
    d.close();
    await d.result;
  });

  test("another tab's change shows while the dialog is open; after it closes the listener is gone and following wrote nothing", async () => {
    const w = createFakeUiDom();
    const search = fakeCreated(false);
    const d = openSettings(w.doc, options(search));
    const input = switches(w)[1].byTag('input')[0];
    assert.equal(search.listeners(), 1);
    search.set(true);
    assert.equal(input.checked, true, 'it follows');
    search.set(false);
    assert.equal(input.checked, false);
    d.close();
    await d.result;
    assert.equal(search.listeners(), 0);
    assert.deepEqual(search.changes, []);
  });

  test("a failed save toasts SEARCH_NOT_SAVED (not the other sentence) and leaves the switch on the page's value", async () => {
    const w = createFakeUiDom();
    const search = fakeCreated(false);
    search.result = { status: 'failed', cause: 'read-only' };
    const d = openSettings(w.doc, options(search));
    try {
      d.element.querySelector = (sel) => (sel === '.toast-host' ? d.element.byClass('toast-host')[0] : null);
      const input = switches(w)[1].byTag('input')[0];
      input.checked = true;
      input.fire('change');
      await settle();
      assert.equal(input.checked, true, 'the switch is not put back');
      assert.equal(search.state().on, true, 'the page keeps the value');
      const toasts = d.element.byClass('toast-error');
      assert.equal(toasts.length, 1);
      assert.equal(toasts[0].textContent, SEARCH_NOT_SAVED);
    } finally {
      d.close();
      await d.result;
    }
  });

  test("a TypeError of the control is rethrown from a timer (never swallowed) and the switch shows the control's value again", async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const w = createFakeUiDom();
      const search = fakeCreated(false);
      search.change = () => { throw new TypeError('createToolbarSearchControl: change: on must be a boolean'); };
      const d = openSettings(w.doc, options(search));
      const input = switches(w)[1].byTag('input')[0];
      input.checked = true;
      input.fire('change');
      assert.equal(input.checked, false);
      assert.throws(() => mock.timers.tick(0), /on must be a boolean/);
      d.close();
      await d.result;
    } finally {
      mock.timers.reset();
    }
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
  // Changes on purpose in v1.6.0: the D16 note and its three exports are gone (item 8).
  test('theme, About, Classic and the panels', () => {
    assert.equal(THEME_NOT_SAVED, "Couldn't save this theme, so it applies to this page only.");
    // Changes on purpose in v1.7.0 (item 8): only the two texts can be missing, and reopening Settings retries.
    assert.equal(ABOUT_FAILED_TEXT, "The rest of About couldn't be loaded. Open Settings again to retry.");
    assert.equal(ABOUT_PREVIEW_NOTE, 'This is the preview: it works on a copy of your tasks.');
    assert.equal(CLASSIC_TEXT_REAL, 'The classic version stays at /v1/. Both versions use the same tasks on this device.');
    assert.equal(CLASSIC_TEXT_PREVIEW, 'The classic version stays at /v1/ and shows your real tasks. This preview works on a copy of them, and its changes never reach them.');
    assert.equal(CLASSIC_LINK_TEXT, 'Open classic version');
    // Changes on purpose in v1.4.1: the date a task was created is now a setting (General's switch), so the text no longer promises it.
    // Changes on purpose in v1.4.3: the toolbar Search is a setting too (General's second switch), so the text promises only a default color and icon.
    // Changes on purpose in v1.4.4: both defaults are there, so General's last line is F3's shortcuts.
    assert.equal(GENERAL_TEXT, 'Shortcuts: N new task · Ctrl+S export all tasks · Esc close');
    assert.equal(SEARCH_SWITCH_LABEL, 'Search in the toolbar');
    const model = fs.readFileSync(path.join(REPO_ROOT, 'src', 'ui', 'data-model.js'), 'utf8');
    assert.ok(model.includes(`  toolbarSearch: '${SEARCH_SWITCH_LABEL}',`), 'the import preview names the setting the same way (data-model.js)');
    assert.equal(SEARCH_SWITCH_HINT, 'A 🔍 Search button in the toolbar. Search, filter and sort stay in the ⋯ menu too.');
    assert.equal(SEARCH_NOT_SAVED, "Couldn't save “Search in the toolbar”, so it shows on this page only.");
    assert.equal(CREATED_SWITCH_LABEL, 'Show date created on cards');
    assert.equal(CREATED_SWITCH_HINT, 'A small “created Nov 28” line on each card.');
    assert.equal(CREATED_NOT_SAVED, 'Couldn\'t save “Show date created”, so it shows on this page only.');
    // Changes on purpose in v1.8.2: the Notifications tab is built (notifications.js); only preview mode keeps one line.
    assert.equal(REMINDER_WORDS.preview, 'Reminders aren’t available in the preview.');
    // Changes on purpose in v1.3.8: the Data tab's placeholder text and its pin are gone (the panel is settings/data.js: ui-data.test.js).
    // Changes on purpose in v2.0.0: the Feedback tab stands before About.
    assert.deepEqual(SETTINGS_TABS.map((t) => [t.id, t.label]), [['general', 'General'], ['appearance', 'Appearance'], ['notifications', 'Notifications'], ['data', 'Data'], ['feedback', 'Feedback'], ['about', 'About']]);
    assert.equal(WELCOME_TEXT.title, 'Welcome to the new look');
    assert.equal(WELCOME_TEXT.first, 'Master Procrastinator has a new look. Your tasks, themes and settings are all here: this version uses the same data on this device.');
    assert.equal(WELCOME_TEXT.second, 'The guide is in Settings ⚙️ › About.'); // Changes on purpose in v2.0.0: it said the app is still being built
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

// ---------- openSettings over the fake dialog surface (v1.3.8, item 12) ----------

describe('openSettings with the Data tab', () => {
  const dataSurfaces = () => {
    const subs = { n: 0, off: 0 };
    const st = { phase: 'ready', readOnly: null, files: 'available', groups: {}, pendingForeign: null, notices: [] };
    return {
      subs,
      data: {
        store: {
          state: () => st,
          tasks: () => ({ raw: '[]', views: [] }),
          group: () => ({ raw: null, state: 'absent' }),
          on: () => { subs.n += 1; return () => { subs.off += 1; }; },
          mutateKey: async () => ({ status: 'noop' }),
          clearCompleted: async () => ({ status: 'noop', removed: [], skipped: [] }), clearPastEvents: async () => ({ status: 'noop', removed: [], skipped: [] }),
          listBackups: async () => ({ complete: true, backups: [], unreadable: [] }),
          deleteBackup: async () => ({ status: 'missing' }), ...storedFiles(),
        },
        io: { backupSummary: async () => ({ status: 'ok', count: 0, tasks: 'ok' }), exportBackup: async () => ({ status: 'refused', reason: 'files' }) },
        exporter: { run: async () => {}, running: () => false, onChange: () => () => {} },
        storage: { estimate: async () => ({ status: 'unavailable', cause: 'missing' }), persisted: async () => ({ status: 'unavailable', cause: 'missing' }), persist: async () => ({ status: 'unavailable', cause: 'missing' }) },
        copy: null,
      },
    };
  };
  const open = (w, extra = {}, s = dataSurfaces()) => openSettings(w.doc, { theme: fakeEngine(), version: '1.3.8', mode: 'real', local: fakeChoice(), particles: fakeControl(), created: fakeCreated(), search: fakeCreated(), defaults: fakeDefaults(), data: s.data, ...about(), ...extra });
  const hiddenPanels = (w) => Object.fromEntries(SETTINGS_TABS.map((t) => [t.id, w.doc.getElementById(`settings-panel-${t.id}`).hidden]));

  test('the Data panel is the built tab; tab and focus select Data and focus the section heading; lastTab follows; close disposes it', async () => {
    const w = createFakeUiDom();
    const s = dataSurfaces();
    const d = open(w, { tab: 'data', focus: 'backups' }, s);
    assert.equal(hiddenPanels(w).data, false);
    assert.equal(hiddenPanels(w).general, true);
    assert.equal(w.doc.activeElement.id, 'data-backups');
    assert.equal(w.doc.getElementById('settings-panel-data').byClass('data-panel').length, 1);
    // Changes on purpose in v1.7.3: in real mode the Stored files section takes a second `change` listener
    assert.equal(s.subs.n, 3, 'the Data tab subscribed to the store');
    d.close();
    await d.result;
    assert.equal(s.subs.off, 3, 'its dispose joined the teardown');
    // lastTab followed: the next plain open starts on Data
    const again = open(w);
    assert.equal(hiddenPanels(w).data, false);
    again.close();
    await again.result;
  });

  test('Appearance gets the store of `defaults`: its reason line follows that store\'s state (v1.6.0)', async () => {
    const w = createFakeUiDom();
    const defaults = { store: themeStore([], { readOnly: 'first-load' }), files: fakeDefaults().files };
    defaults.store.group = () => ({ raw: null, state: 'absent' });
    defaults.store.run = async () => ({ status: 'noop' });
    const d = open(w, { tab: 'appearance', defaults });
    const line = () => w.doc.getElementById(REASON_ID);
    assert.equal(line().textContent, readOnlyText('first-load'));
    defaults.store.setState({ readOnly: null });
    assert.equal(line().hidden, true);
    d.close();
    await d.result;
  });

  test('`focus` alone implies the Data tab; no deep link focuses the selected tab', async () => {
    const w = createFakeUiDom();
    const d = open(w, { tab: 'general' });
    assert.equal(w.doc.activeElement.id, 'settings-tab-general');
    d.close();
    await d.result;
    const e = open(w, { focus: 'storage' });
    assert.equal(hiddenPanels(w).data, false);
    assert.equal(w.doc.activeElement.id, 'data-storage');
    e.close();
    await e.result;
  });

  test('a second openSettings while one is open returns it, selects the tab and moves the focus (the defence)', async () => {
    const w = createFakeUiDom();
    const d = open(w, { tab: 'general' });
    const second = open(w, { tab: 'data', focus: 'backups' });
    assert.equal(second, d, 'the open one');
    assert.equal(w.doc.body.byTag('dialog').length, 1);
    assert.equal(hiddenPanels(w).data, false);
    assert.equal(hiddenPanels(w).general, true);
    assert.equal(w.doc.activeElement.id, 'data-backups');
    open(w, { focus: 'export' });
    assert.equal(w.doc.activeElement.id, 'data-export');
    open(w, { tab: 'appearance' });
    assert.equal(hiddenPanels(w).appearance, false);
    open(w);
    assert.equal(hiddenPanels(w).appearance, false, 'no deep link changes nothing');
    d.close();
    await d.result;
    const next = open(w);
    assert.equal(hiddenPanels(w).appearance, false, 'lastTab followed the deep link of the open dialog');
    next.close();
    await next.result;
  });
});

describe('openSettings and About\'s version choice (v1.3.9, item 12)', () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    forgetFetched();
    globalThis.fetch = async (url) => ({ status: 200, text: async () => (url === 'ABOUT.md' ? '# T\n\ntext\n' : '# Version 1.3\n\n## A\n- x\n') });
  });
  afterEach(() => { globalThis.fetch = realFetch; });
  const surfaces = () => ({
    store: { state: () => ({ phase: 'ready', readOnly: null, files: 'available', groups: {}, pendingForeign: null, notices: [] }), tasks: () => ({ raw: '[]', views: [] }), group: () => ({ raw: null, state: 'absent' }), on: () => () => {}, mutateKey: async () => ({ status: 'noop' }), clearCompleted: async () => ({ status: 'noop', removed: [], skipped: [] }), clearPastEvents: async () => ({ status: 'noop', removed: [], skipped: [] }), listBackups: async () => ({ complete: true, backups: [], unreadable: [] }), deleteBackup: async () => ({ status: 'missing' }), ...storedFiles() },
    io: { backupSummary: async () => ({ status: 'ok', count: 0, tasks: 'ok' }), exportBackup: async () => ({ status: 'refused', reason: 'files' }) },
    exporter: { run: async () => {}, running: () => false, onChange: () => () => {} },
    storage: { estimate: async () => ({ status: 'unavailable', cause: 'missing' }), persisted: async () => ({ status: 'unavailable', cause: 'missing' }), persist: async () => ({ status: 'unavailable', cause: 'missing' }) },
    copy: null,
  });
  const base = (extra = {}) => ({ theme: fakeEngine(), version: '1.3.9', mode: 'real', particles: fakeControl(), created: fakeCreated(), search: fakeCreated(), defaults: fakeDefaults(), data: surfaces(), ...about(), ...extra });
  const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };

  test('the local passed to openSettings is the one About\'s switch reads and writes, once About is selected', async () => {
    const w = createFakeUiDom();
    w.doc.baseURI = 'http://localhost/real.html'; // project-md.js resolves links against it
    const local = fakeChoice('1');
    const d = openSettings(w.doc, base({ local, tab: 'about' }));
    await settle();
    const panel = w.doc.getElementById('settings-panel-about');
    const input = panel.byClass('switch')[0].byTag('input')[0];
    assert.equal(input.checked, true);
    input.checked = false;
    input.fire('change');
    assert.deepEqual(local.log.filter((c) => c[0] === 'remove'), [['remove', 'mp.classic']]);
    d.close();
    await d.result;
  });

  test('with a read-only store state the switch is not disabled, and it still writes (the store never gates it)', async () => {
    const w = createFakeUiDom();
    w.doc.baseURI = 'http://localhost/real.html'; // project-md.js resolves links against it
    const local = fakeChoice();
    const data = surfaces();
    const state = { phase: 'readonly', readOnly: 'unreadable', files: 'available', groups: {}, pendingForeign: null, notices: [] };
    data.store.state = () => state;
    const d = openSettings(w.doc, base({ local, data, tab: 'about' }));
    await settle();
    const input = w.doc.getElementById('settings-panel-about').byClass('switch')[0].byTag('input')[0];
    assert.equal(data.store.state().readOnly, 'unreadable', 'the store is read-only');
    assert.ok(!input.disabled, 'the switch is not disabled');
    assert.notEqual(input.getAttribute('aria-disabled'), 'true');
    input.checked = true;
    input.fire('change');
    assert.equal(local.values.get('mp.classic'), '1');
    d.close();
    await d.result;
  });

  test('the onChange listener is gone after the dialog closes, and the page-wide write count stays zero until the user changes it', async () => {
    const w = createFakeUiDom();
    w.doc.baseURI = 'http://localhost/real.html'; // project-md.js resolves links against it
    const local = fakeChoice();
    const d = openSettings(w.doc, base({ local, tab: 'about' }));
    await settle();
    assert.equal(local.listeners.size, 1);
    assert.deepEqual(local.log.filter((c) => c[0] === 'set' || c[0] === 'remove'), []);
    d.close();
    await d.result;
    assert.equal(local.listeners.size, 0);
    assert.equal(local.log.filter((c) => c[0] === 'off').length, 1);
  });

  test('v1.7.0: build and updates are checked in real mode and reach About, whose subscriptions end with the dialog', async () => {
    const w = createFakeUiDom();
    w.doc.baseURI = 'http://localhost/real.html';
    const local = fakeChoice();
    assert.equal(problem(() => openSettings(w.doc, base({ local, build: undefined }))), 'openSettings: build must be a string');
    assert.equal(problem(() => openSettings(w.doc, base({ local, updates: null }))), 'openSettings: updates must be the update check in real mode');
    assert.equal(problem(() => openSettings(w.doc, base({ local, updates: {} }))), 'openSettings: updates must be the update check in real mode');
    const u = fakeAbout();
    const d = openSettings(w.doc, base({ local, tab: 'about', updates: u }));
    await settle();
    const panel = w.doc.getElementById('settings-panel-about');
    assert.equal(panel.byClass('hint-line').filter((p) => p.textContent === `Build ${BUILD}`).length, 1);
    u.mark();
    assert.equal(panel.byClass('about-update')[0].children[0].textContent, 'A new version is available.');
    assert.equal(u.listeners.size, 1);
    d.close();
    await d.result;
    assert.equal(u.listeners.size + u.storeListeners.size + u.statusListeners.size, 0);
  });

  test('v2.0.0: feedback is checked in both modes; the tab is shown while it is selected, hidden when it is left and disposed with the dialog', async () => {
    const w = createFakeUiDom();
    w.doc.baseURI = 'http://localhost/real.html';
    const wrong = 'openSettings: feedback must be the feedback form';
    for (const feedback of [undefined, null, 'x', {}, { tab: 1 }]) {
      assert.equal(problem(() => openSettings(w.doc, base({ local: fakeChoice(), feedback }))), wrong);
      assert.equal(problem(() => openSettings(w.doc, base({ mode: 'preview', feedback }))), wrong);
    }
    const feedback = fakeFeedback();
    const d = openSettings(w.doc, base({ local: fakeChoice(), tab: 'general', feedback }));
    const tab = (id) => w.doc.getElementById(`settings-tab-${id}`);
    assert.deepEqual(feedback.calls, ['tab'], 'built with the dialog, shown only when selected');
    assert.equal(feedback.panel.id, 'settings-panel-feedback');
    tab('feedback').click();
    assert.equal(feedback.calls.at(-1), 'show');
    tab('about').click();
    assert.equal(feedback.calls.at(-1), 'hide');
    // an open Settings switches to it, as to any deep link
    openSettings(w.doc, base({ local: fakeChoice(), tab: 'feedback', feedback }));
    assert.equal(feedback.calls.at(-1), 'show');
    assert.equal(feedback.calls.filter((c) => c === 'tab').length, 1);
    d.close();
    await d.result;
    assert.equal(feedback.calls.at(-1), 'dispose');

    // opened on the tab (and then the last one selected): shown at once, with no change of tab
    const again = fakeFeedback();
    const second = openSettings(w.doc, base({ local: fakeChoice(), tab: 'feedback', feedback: again }));
    assert.deepEqual(again.calls, ['tab', 'show']);
    second.close();
    await second.result;
  });

  test('v2.0.0: the tab\'s setBusy makes Settings wait: Done, ✕, Esc and the tab switch, with no aria-busy on the dialog', async () => {
    const w = createFakeUiDom();
    w.doc.baseURI = 'http://localhost/real.html';
    const feedback = fakeFeedback();
    const d = openSettings(w.doc, base({ local: fakeChoice(), tab: 'feedback', feedback }));
    const buttons = () => d.element.byTag('button');
    const done = buttons().find((b) => b.textContent === 'Done');
    const cross = buttons().find((b) => b.getAttribute('aria-label') === 'Close');
    const data = w.doc.getElementById('settings-tab-data');
    feedback.host.setBusy(true);
    assert.equal(d.element.getAttribute('aria-busy'), null, 'the Sending… line must be read out');
    assert.deepEqual([done, cross, data].map((b) => b.getAttribute('aria-disabled')), ['true', 'true', 'true']);
    done.click();
    cross.click();
    d.element.fire('cancel');
    data.click();
    assert.equal(d.element.open, true);
    assert.equal(w.doc.getElementById('settings-panel-feedback').hidden, false);
    assert.equal(feedback.calls.at(-1), 'show', 'never hidden while busy');
    feedback.host.setBusy(false);
    assert.deepEqual([done, cross, data].map((b) => b.getAttribute('aria-disabled')), [null, null, null]);
    done.click();
    await d.result;
    assert.equal(feedback.calls.at(-1), 'dispose');
  });

  test('v1.7.0: About is in its panel without waiting for the texts', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const realFetch = globalThis.fetch;
    t.after(() => { globalThis.fetch = realFetch; });
    forgetFetched();
    globalThis.fetch = (url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')));
    });
    const w = createFakeUiDom();
    w.doc.baseURI = 'http://localhost/real.html';
    const d = openSettings(w.doc, base({ local: fakeChoice(), tab: 'about' }));
    const panel = w.doc.getElementById('settings-panel-about');
    assert.equal(panel.byClass('pill')[0].textContent, 'v1.3.9');
    assert.equal(panel.byClass('about-update').length, 1);
    assert.equal(panel.byClass('hint-line').filter((p) => p.textContent === `Build ${BUILD}`).length, 1);
    assert.equal(panel.byClass('md-doc').length, 0);
    d.close();
    await d.result;
    t.mock.timers.tick(TEXT_DEADLINE_MS);
  });

  test('a dialog closed before About was ever built builds no switch and subscribes to nothing', async () => {
    const w = createFakeUiDom();
    w.doc.baseURI = 'http://localhost/real.html'; // project-md.js resolves links against it
    const local = fakeChoice();
    const d = openSettings(w.doc, base({ local, tab: 'general' }));
    d.close();
    await d.result;
    await settle();
    assert.deepEqual(local.log, []);
  });

  test('real mode without a local adapter is a TypeError naming local (not an unhandled rejection later); preview mode needs none', async () => {
    const w = createFakeUiDom();
    w.doc.baseURI = 'http://localhost/real.html'; // project-md.js resolves links against it
    assert.equal(problem(() => openSettings(w.doc, base())), 'openSettings: local must be the local adapter in real mode');
    assert.equal(problem(() => openSettings(w.doc, base({ local: {} }))), 'openSettings: local must be the local adapter in real mode');
    const d = openSettings(w.doc, base({ mode: 'preview', tab: 'about' }));
    await settle();
    assert.equal(w.doc.getElementById('settings-panel-about').byClass('switch').length, 0);
    d.close();
    await d.result;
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
    stub({ 'ABOUT.md': ABOUT, 'version-readmes/1.3.md': NOTES });
    const root = await buildAbout(fakeDoc(), { version: '1.3.3', mode: 'real', local: fakeChoice(), ...about() });
    assert.equal(root.className, 'about');
    const [head, details, md, title, classic] = root.children;
    assert.equal(head.className, 'about-head');
    const [img, who] = head.children;
    assert.equal(img.src, 'img/logo-140.png'); // changes on purpose in v1.7.0 (item 7)
    assert.equal(img.srcset, 'img/logo-140.png 2x, img/logo-280.png 4x');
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
    assert.equal(classic.children[1].className, 'switch', 'the version choice sits after the sentence');
    // Changes on purpose in v1.8.2: between the switch and the link stands the switch's status line (empty here)
    assert.equal(classic.children[2].className, 'hint-line classic-note');
    assert.equal(classic.children[2].textContent, '');
    assert.equal(classic.children[3].className, 'button-link');
    assert.equal(classic.children[3].href, 'v1/');
    assert.equal(classic.children[3].textContent, 'Open classic version');
    assert.equal(classic.children.length, 4);
    assert.equal(root.children.length, 5); // Changes on purpose in v2.0.0: the Classic block is the last; Send feedback has its own tab
    assert.deepEqual(calls.sort(), ['ABOUT.md', 'version-readmes/1.3.md']);
  });

  test('preview mode adds the preview note right after the head row and says the preview texts, never the real one', async () => {
    stub({ 'ABOUT.md': ABOUT, 'version-readmes/1.3.md': NOTES });
    const root = await buildAbout(fakeDoc(), { version: '1.3.3', mode: 'preview', build: BUILD });
    assert.equal(root.children[1].className, 'hint-line');
    assert.equal(root.children[1].textContent, ABOUT_PREVIEW_NOTE);
    const classic = root.byClass('classic')[0];
    assert.equal(classic.children[0].textContent, CLASSIC_TEXT_PREVIEW);
    const real = await buildAbout(fakeDoc(), { version: '1.3.3', mode: 'real', local: fakeChoice(), ...about() });
    assert.equal(real.byClass('hint-line').filter((p) => p.textContent === ABOUT_PREVIEW_NOTE).length, 0);
  });

  // Changes on purpose in v1.4.0: 1.4 has a notes file now, so the minor with none is 1.5 (it was 1.4)
  // Changes on purpose in v1.5.0: 1.5 has notes now, so the minor without a file is 1.6 (it was 1.5).
  // Changes on purpose in v1.6.0: 1.6 gets notes in this version, so the minor without a file is 1.7 (it was 1.6).
  // Changes on purpose in v1.7.0: 1.7 gets notes in this version, so the minor without a file is 1.8 (it was 1.7).
  // Changes on purpose in v1.8.2: 1.8 gets notes in this version, so the minor without a file is 1.9 (it was 1.8).
  // Changes on purpose in v1.9.0: 1.9 gets notes, so it is 1.10 now.
  test('a minor with no notes file shows no details and fetches no notes', async () => {
    stub({ 'ABOUT.md': ABOUT });
    const root = await buildAbout(fakeDoc(), { version: '1.10.0', mode: 'real', local: fakeChoice(), ...about() });
    assert.equal(root.all((n) => n.tagName === 'DETAILS').length, 0);
    assert.deepEqual(calls, ['ABOUT.md']);
    assert.equal(root.children[0].children[1].children[1].textContent, 'v1.10.0');
  });

  // Changes on purpose in v1.7.0 (item 8): a failed fetch replaces only the two texts; the head, the build, the update line and the Classic block stay.
  /** The panel after a fetch or a render failed: the head with its lines, the one sentence, the Classic version block. */
  function assertFailed(root) {
    assert.equal(root.className, 'about');
    assert.deepEqual(root.children.map((c) => c.className), ['about-head', 'hint-line', 'sec-title', 'classic']); // Changes on purpose in v2.0.0: no Send feedback row
    assert.equal(root.children[1].textContent, ABOUT_FAILED_TEXT);
    const who = root.children[0].children[1];
    assert.deepEqual(who.children.map((c) => c.className), ['', 'pill', 'hint-line', 'hint-line', 'about-update']);
    assert.equal(who.children[0].textContent, 'Master Procrastinator');
    assert.equal(who.children[1].textContent, 'v1.3.3');
    assert.equal(who.children[3].textContent, `Build ${BUILD}`);
    assert.deepEqual(root.children[3].children.map((c) => c.tagName), ['P', 'LABEL', 'DIV', 'A']); // Changes on purpose in v1.8.2: the status line
    assert.equal(root.byClass('md-doc').length, 0);
  }
  const realAbout = () => buildAbout(fakeDoc(), { version: '1.3.3', mode: 'real', local: fakeChoice(), ...about() });

  test('a failed ABOUT fetch, a failed notes fetch, a text with a problem and no network replace the two texts by one line and never reject', async () => {
    stub({ 'version-readmes/1.3.md': NOTES });
    assertFailed(await realAbout());
    forgetFetched();
    stub({ 'ABOUT.md': ABOUT });
    assertFailed(await realAbout());
    forgetFetched();
    stub({ 'ABOUT.md': 'x <script>alert(1)</script>', 'version-readmes/1.3.md': NOTES });
    assertFailed(await realAbout());
    forgetFetched();
    globalThis.fetch = async () => { throw new TypeError('offline'); };
    assertFailed(await realAbout());
  });

  test('a failure is not remembered: a second call, with the files back, builds the texts', async () => {
    stub({});
    assertFailed(await realAbout());
    stub({ 'ABOUT.md': ABOUT, 'version-readmes/1.3.md': NOTES });
    const root = await realAbout();
    assert.equal(root.byClass('md-doc').length, 2);
    assert.equal(root.byClass('hint-line').filter((p) => p.textContent === ABOUT_FAILED_TEXT).length, 0);
  });

  // ---------- v2.0.0: Send feedback left About for a tab of its own ----------

  test('About holds no Send feedback, in either mode', async () => {
    stub({ 'ABOUT.md': ABOUT, 'version-readmes/1.3.md': NOTES });
    const real = await buildAbout(fakeDoc(), { version: '1.3.3', mode: 'real', local: fakeChoice(), ...about() });
    const preview = await buildAbout(fakeDoc(), { version: '1.3.3', mode: 'preview', build: BUILD });
    for (const root of [real, preview]) {
      assert.equal(root.all((n) => n.tagName === 'BUTTON' && n.textContent === 'Send feedback').length, 0);
      assert.equal(root.byClass('row-inline').length, 0);
    }
  });

  // ---------- v1.7.0, item 8: the build and the update check ----------

  /** A fetch that answers nothing, ever: as a browser's, it ends only when the deadline aborts it. */
  const hang = () => {
    globalThis.fetch = (url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')));
    });
  };

  test('About does not wait for its texts: with requests that never answer the panel has the head, the build, the update line, Reload and Classic at once', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    hang();
    const u = fakeAbout();
    u.mark();
    const placed = [];
    let ended = false;
    const built = buildAbout(fakeDoc(), { version: '1.3.3', mode: 'real', local: fakeChoice(), ...about(u), place: (root) => placed.push(root) });
    built.then(() => { ended = true; });
    assert.equal(placed.length, 1, 'placed in the same step as the call');
    const [root] = placed;
    assert.deepEqual(root.children.map((c) => c.className), ['about-head', 'about-texts', 'sec-title', 'classic']);
    assert.equal(root.children[1].hidden, true, 'the placeholder takes no room');
    const who = root.children[0].children[1];
    assert.equal(who.children[1].textContent, 'v1.3.3');
    assert.equal(who.children[3].textContent, `Build ${BUILD}`);
    const [line, button] = root.byClass('about-update')[0].children;
    assert.equal(line.textContent, 'A new version is available.');
    assert.equal(button.hidden, false);
    assert.deepEqual(root.children[3].children.map((c) => c.tagName), ['P', 'LABEL', 'DIV', 'A']); // Changes on purpose in v1.8.2: the status line
    button.fire('click');
    assert.equal(u.reloads, 1, 'Reload works while the texts are awaited');
    for (let i = 0; i < 20; i++) await null;
    assert.equal(ended, false);
    t.mock.timers.tick(TEXT_DEADLINE_MS);
    assert.equal(await built, root);
    assert.deepEqual(root.children.map((c) => c.className), ['about-head', 'hint-line', 'sec-title', 'classic']);
    assert.equal(root.children[1].textContent, ABOUT_FAILED_TEXT);
  });

  test('the texts take the placeholder\'s place when they arrive, in the root that was placed; `place` must be a function', async () => {
    stub({ 'ABOUT.md': ABOUT, 'version-readmes/1.3.md': NOTES });
    const placed = [];
    const options = { version: '1.3.3', mode: 'real', local: fakeChoice(), ...about() };
    const root = await buildAbout(fakeDoc(), { ...options, place: (r) => placed.push(r) });
    assert.deepEqual(placed, [root]);
    assert.deepEqual(root.children.map((c) => c.className), ['about-head', 'whatsnew', 'md-doc', 'sec-title', 'classic']);
    await assert.rejects(buildAbout(fakeDoc(), { ...options, place: 'panel' }), { name: 'TypeError', message: 'buildAbout: place must be a function' });
  });

  /** A built real-mode About with its update line and Reload button. */
  async function aboutOf(updates, extra = {}) {
    stub({ 'ABOUT.md': ABOUT, 'version-readmes/1.3.md': NOTES });
    const root = await buildAbout(fakeDoc(), { version: '1.3.3', mode: 'real', local: fakeChoice(), ...about(updates), ...extra });
    const box = root.byClass('about-update')[0];
    const [line, button] = box.children;
    return { root, box, line, button, text: () => line.textContent };
  }

  test('the build stands under the head\'s line, and the update line under it, not a live region', async () => {
    const a = await aboutOf(fakeAbout());
    const who = a.root.children[0].children[1];
    assert.equal(who.children[2].textContent, 'Runs in your browser · open source');
    assert.equal(who.children[3].textContent, `Build ${BUILD}`);
    assert.equal(who.children[4], a.box);
    assert.equal(a.text(), 'Not checked for updates yet.');
    assert.equal(a.button.hidden, true);
    assert.equal(a.button.type, 'button');
    assert.equal(a.button.textContent, 'Reload');
    for (const e of [a.line, a.box]) {
      assert.equal(e.getAttribute('aria-live'), null);
      assert.equal(e.getAttribute('role'), null);
    }
  });

  // Changes on purpose in v1.7.1 (item 5): what it says are the prompt's status texts.
  test('Reload answers a screen reader: a status that is there from the start and holds only the steps of a Reload', async () => {
    const u = fakeAbout();
    const a = await aboutOf(u);
    const status = a.box.children[2];
    assert.equal(status.className, 'about-answer');
    assert.equal(status.getAttribute('role'), 'status');
    assert.equal(status.textContent, '');
    u.say('different');
    u.mark();
    assert.equal(status.textContent, '', 'a check is not an answer');
    a.button.fire('click');
    assert.equal(status.textContent, '', 'the prompt says it, not the press');
    for (const text of ['Getting the new version…', 'Reloading when your changes are saved…', "This device is offline. Reload when it's connected again.", '']) {
      u.step(text);
      assert.equal(status.textContent, text);
    }
  });

  test('preview mode shows the build only', async () => {
    stub({ 'ABOUT.md': ABOUT, 'version-readmes/1.3.md': NOTES });
    const u = fakeAbout();
    const root = await buildAbout(fakeDoc(), { version: '1.3.3', mode: 'preview', ...about(u) }); // an update check given all the same is not used
    assert.equal(root.byClass('hint-line').filter((p) => p.textContent === `Build ${BUILD}`).length, 1);
    assert.equal(root.byClass('about-update').length, 0);
    assert.equal(u.listeners.size + u.storeListeners.size, 0);
  });

  test('the line follows the checks and the store while it is open; Reload shows once the tab is outdated', async () => {
    const u = fakeAbout();
    const a = await aboutOf(u);
    const when = 'Dec 24, 2026, 14:03';
    u.say('same');
    assert.equal(a.text(), `Up to date. Last check: ${when}.`);
    u.say('failed');
    assert.equal(a.text(), `The last check for updates failed: ${when}.`);
    u.say('offline');
    assert.equal(a.text(), `This device was offline at the last check for updates: ${when}.`);
    assert.equal(a.button.hidden, true);
    u.mark(); // the store's `state` alone redraws it
    assert.equal(a.text(), `A new version is available. Last check: ${when}.`);
    assert.equal(a.button.hidden, false);
    u.say('same');
    assert.equal(a.text(), `A new version is available. Last check: ${when}.`);
  });

  test('its subscriptions end with the signal, and an aborted one makes none', async () => {
    const u = fakeAbout();
    const closing = new AbortController();
    const a = await aboutOf(u, { signal: closing.signal });
    assert.equal(u.listeners.size, 1);
    assert.equal(u.storeListeners.size, 1);
    assert.equal(u.statusListeners.size, 1);
    closing.abort();
    assert.equal(u.listeners.size, 0);
    assert.equal(u.storeListeners.size, 0);
    assert.equal(u.statusListeners.size, 0);
    u.say('same');
    assert.equal(a.text(), 'Not checked for updates yet.');
    const late = fakeAbout();
    await aboutOf(late, { signal: closing.signal });
    assert.equal(late.listeners.size + late.storeListeners.size + late.statusListeners.size, 0);
  });

  // Changes on purpose in v1.7.1 (item 5): the line shows each step of the prompt's Reload, and a press while one runs is passed on, so Reload is never disabled.
  test('Reload: the line follows each step and the failure; a press while it runs is passed on', async () => {
    const u = fakeAbout();
    const a = await aboutOf(u);
    u.say('different');
    u.mark();
    const available = a.text();
    a.button.fire('click');
    assert.equal(u.reloads, 1);
    u.step('Getting the new version…');
    assert.equal(a.text(), 'Getting the new version…');
    assert.equal(a.button.getAttribute('aria-disabled'), null);
    a.button.fire('click');
    assert.equal(u.reloads, 2, 'pressed again: Settings is no longer waited for');
    u.say('failed');
    assert.equal(a.text(), 'Getting the new version…', 'a check during it leaves it');
    u.step("The new version couldn't be downloaded. The app will keep trying.");
    assert.equal(a.text(), "The new version couldn't be downloaded. The app will keep trying.");
    assert.equal(a.button.hidden, false);
    u.step('');
    assert.equal(a.text(), available.replace(/^.*Last/, 'A new version is available. Last'));
  });

  test('an About opened while a Reload runs, or after one failed, shows its text at once', async () => {
    const u = fakeAbout();
    u.mark();
    u.step('Reloading when the import is finished…');
    const a = await aboutOf(u);
    assert.equal(a.text(), 'Reloading when the import is finished…');
    assert.equal(a.box.children[2].textContent, 'Reloading when the import is finished…');
  });

  // ---------- v1.3.9, item 12: "Always open classic" ----------

  const switchOf = (root) => root.byClass('switch')[0];
  const inputOf = (root) => switchOf(root).all((n) => n.tagName === 'INPUT')[0];
  const built = async (local, extra = {}, doc = fakeDoc()) => {
    stub({ 'ABOUT.md': ABOUT, 'version-readmes/1.3.md': NOTES });
    return buildAbout(doc, { version: '1.3.9', mode: 'real', local, toast: () => {}, ...about(), ...extra });
  };

  test('the texts are the brief\'s', () => {
    assert.equal(ALWAYS_CLASSIC_TEXT, 'Always open classic');
    assert.equal(ALWAYS_CLASSIC_HINT, 'From your next visit, this browser opens the classic version. Its "Try the new version →" link turns this off.');
    assert.equal(ALWAYS_CLASSIC_FAILED, "Couldn't save this choice. Your storage may be full.");
  });

  test('the switch\'s markup: label.switch with the name and the description, a role="switch" checkbox named and described by them, before the link', async () => {
    const root = await built(fakeChoice());
    const classic = root.byClass('classic')[0];
    assert.deepEqual(classic.children.map((c) => c.tagName), ['P', 'LABEL', 'DIV', 'A']); // Changes on purpose in v1.8.2: the status line
    const label = switchOf(root);
    assert.equal(label.tagName, 'LABEL');
    const input = inputOf(root);
    assert.equal(input.type, 'checkbox');
    assert.equal(input.getAttribute('role'), 'switch');
    const name = label.all((n) => n.tagName === 'B')[0];
    const hint = label.all((n) => n.tagName === 'SMALL')[0];
    assert.equal(name.textContent, ALWAYS_CLASSIC_TEXT);
    assert.equal(hint.textContent, ALWAYS_CLASSIC_HINT);
    assert.equal(input.getAttribute('aria-labelledby'), name.id);
    assert.equal(input.getAttribute('aria-describedby'), hint.id);
    assert.notEqual(name.id, '');
    assert.notEqual(name.id, hint.id);
  });

  test('on exactly for "1": off for absent, "true", "0", "", " 1" and "2"; a throwing read is off', async () => {
    assert.equal(inputOf(await built(fakeChoice('1'))).checked, true);
    for (const v of [undefined, 'true', '0', '', ' 1', '2', '1 ']) assert.equal(inputOf(await built(fakeChoice(v))).checked, false, JSON.stringify(v));
    assert.equal(inputOf(await built(fakeChoice('1', { failGet: true }))).checked, false);
  });

  test('building writes nothing: reads of mp.classic and one subscription only', async () => {
    const local = fakeChoice('1');
    await built(local);
    assert.deepEqual(local.log.filter((c) => c[0] === 'set' || c[0] === 'remove'), []);
    assert.deepEqual(local.log.filter((c) => c[0] === 'get').map((c) => c[1]), ['mp.classic']);
    assert.equal(local.log.filter((c) => c[0] === 'onChange').length, 1);
  });

  test('turning it on is one set(mp.classic, "1") and nothing else; turning it off is one remove(mp.classic) and nothing else', async () => {
    const local = fakeChoice();
    const root = await built(local);
    const input = inputOf(root);
    local.log.length = 0;
    input.checked = true;
    input.fire('change');
    assert.deepEqual(local.log, [['set', 'mp.classic', '1']]);
    assert.equal(input.checked, true);
    assert.equal(local.values.get('mp.classic'), '1');
    local.log.length = 0;
    input.checked = false;
    input.fire('change');
    assert.deepEqual(local.log, [['remove', 'mp.classic']]);
    assert.equal(input.checked, false);
    assert.equal(local.values.has('mp.classic'), false);
  });

  test('a throwing set puts the checkbox back off and toasts the sentence as an error; a throwing remove puts it back on', async () => {
    const toasts = [];
    const doc = fakeDoc();
    let local = fakeChoice(undefined, { failSet: true });
    let root = await built(local, { toast: (d, o) => toasts.push([d, o]) }, doc);
    let input = inputOf(root);
    input.checked = true;
    input.fire('change');
    assert.equal(input.checked, false);
    assert.deepEqual(toasts, [[doc, { text: ALWAYS_CLASSIC_FAILED, kind: 'error' }]]);
    forgetFetched();
    toasts.length = 0;
    local = fakeChoice('1', { failRemove: true });
    root = await built(local, { toast: (d, o) => toasts.push([d, o]) }, doc);
    input = inputOf(root);
    input.checked = false;
    input.fire('change');
    assert.equal(input.checked, true);
    assert.equal(toasts.length, 1);
    assert.equal(toasts[0][1].text, ALWAYS_CLASSIC_FAILED);
  });

  test('a change from another page (a storage event for the key, or a clear) flips the switch while the panel lives; other keys do nothing', async () => {
    const local = fakeChoice();
    const input = inputOf(await built(local));
    local.emit('mp.classic', '1');
    assert.equal(input.checked, true);
    local.emit('mp.classic', undefined);
    assert.equal(input.checked, false);
    local.emit('mp.classic', 'true');
    assert.equal(input.checked, false, 'only "1" is on');
    local.emit('mp.classic', '1');
    local.log.length = 0;
    local.emit('mp.settings', '{}');
    assert.equal(input.checked, true);
    assert.deepEqual(local.log.filter((c) => c[0] === 'get'), [], 'another key is not even read');
    local.values.delete('mp.classic');
    for (const fn of [...local.listeners]) fn({ key: null, oldValue: null, newValue: null }); // storage.clear() in another page
    assert.equal(input.checked, false);
  });

  test('the listener is removed when the signal aborts (the dialog closed), and one that is aborted before the panel is built never subscribes', async () => {
    const local = fakeChoice();
    const ac = new AbortController();
    const input = inputOf(await built(local, { signal: ac.signal }));
    assert.equal(local.listeners.size, 1);
    ac.abort();
    assert.equal(local.listeners.size, 0);
    assert.equal(local.log.filter((c) => c[0] === 'off').length, 1);
    local.emit('mp.classic', '1');
    assert.equal(input.checked, false, 'nothing follows after the close');
    forgetFetched();
    const late = fakeChoice();
    const gone = new AbortController();
    gone.abort();
    await built(late, { signal: gone.signal });
    assert.equal(late.log.filter((c) => c[0] === 'onChange').length, 0);
    assert.equal(late.listeners.size, 0);
  });

  test('a successful set writes \'1\' to the key, and the switch never touches location (no navigation)', async () => {
    const local = fakeChoice();
    const doc = fakeDoc();
    doc.defaultView.location = new Proxy({}, { get() { throw new Error('the switch touched location'); }, set() { throw new Error('the switch touched location'); } });
    const input = inputOf(await built(local, {}, doc));
    input.checked = true;
    input.fire('change');
    assert.equal(local.values.get('mp.classic'), '1');
  });

  test('preview mode shows no switch, needs no local and never reads the key', async () => {
    stub({ 'ABOUT.md': ABOUT, 'version-readmes/1.3.md': NOTES });
    const root = await buildAbout(fakeDoc(), { version: '1.3.3', mode: 'preview', build: BUILD });
    assert.equal(root.byClass('switch').length, 0);
    assert.deepEqual(root.byClass('classic')[0].children.map((c) => c.tagName), ['P', 'A']);
    forgetFetched();
    const local = fakeChoice('1');
    const again = await buildAbout(fakeDoc(), { version: '1.3.3', mode: 'preview', local, build: BUILD });
    assert.equal(again.byClass('switch').length, 0);
    assert.deepEqual(local.log, []);
  });

  test('real mode without a usable local is a TypeError naming local, before anything is fetched', async () => {
    stub({ 'ABOUT.md': ABOUT, 'version-readmes/1.3.md': NOTES });
    await assert.rejects(buildAbout(fakeDoc(), { version: '1.3.3', mode: 'real', ...about() }), { name: 'TypeError', message: /buildAbout: local/ });
    await assert.rejects(buildAbout(fakeDoc(), { version: '1.3.3', mode: 'real', local: null, ...about() }), /buildAbout: local/);
    await assert.rejects(buildAbout(fakeDoc(), { version: '1.3.3', mode: 'real', local: { get() {}, set() {}, remove() {} }, ...about() }), /buildAbout: local/);
    assert.deepEqual(calls, []);
  });

  test('a bad argument is a TypeError naming buildAbout (a rejection, never the failed text)', async () => {
    await assert.rejects(buildAbout(null, { version: '1.3.3', mode: 'real', local: fakeChoice() }), /buildAbout: doc/);
    await assert.rejects(buildAbout(fakeDoc(), { version: 'x', mode: 'real', local: fakeChoice(), ...about() }), TypeError);
    await assert.rejects(buildAbout(fakeDoc(), { version: '1.3.3', mode: 'other', ...about() }), /buildAbout: mode/);
    // v1.7.0: the build in both modes, the update check's members in real mode
    const real = { version: '1.3.3', mode: 'real', local: fakeChoice() };
    await assert.rejects(buildAbout(fakeDoc(), { ...real, updates: fakeAbout() }), /buildAbout: build/);
    await assert.rejects(buildAbout(fakeDoc(), { version: '1.3.3', mode: 'preview' }), /buildAbout: build/);
    const u = fakeAbout();
    for (const updates of [undefined, null, {}, { ...u, state: 1 }, { ...u, onChange: undefined }, { ...u, reload: undefined }, { ...u, status: '' }, { ...u, onStatus: undefined }, { ...u, store: undefined }, { ...u, store: { state: u.store.state } }]) {
      await assert.rejects(buildAbout(fakeDoc(), { ...real, build: BUILD, updates }), /buildAbout: updates/);
    }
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
    assert.deepEqual(calls.filter((c) => c[0] === 'fetch').map((c) => c[1]), ['ABOUT.md', 'version-readmes/1.3.md']);
  });

  test('a menu open when the dialog would open: busy, nothing marked, and the dialog never opens (the fetches ran first)', async () => {
    globalThis.fetch = async (url) => { calls.push(['fetch', url]); return { status: 200, text: async () => (url === 'ABOUT.md' ? '# T\n\ntext\n' : '# Version 1.3\n\n## A\n- x\n') }; };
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

// ---------- v1.4.4 (item 11): General's default color and icon ----------
//
// Over the real store (tests/helpers/store-world.js) and core/tiles.js, so a write is judged by what the storage holds. Mutations these cases must fail on (shown
// once in a scratch copy, never committed; the progress Log names them): a write on the color's `input`; a write at build; the input not set back after a failed
// write; None not calling its setter; no focus move when Use theme color hides; a focus move when the focus was elsewhere; no `loose` tile; the icon row not
// blocked with file storage down; a second removal while one runs; no focus after Undo; no redraw on `change` or on `state`; the scope or a subscription left open; a redraw resetting the color
// of an open picker.

describe("openSettings and General's defaults (v1.4.4, item 11)", () => {
  const stores = [];
  const dialogs = [];
  beforeEach(() => {
    mock.timers.reset();
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_800_000_000_000 });
  });
  afterEach(async () => {
    for (const d of dialogs.splice(0)) d.close(); // a failed case must not hand its open dialog to the next one
    await runFor(10_000); // the last toast ends in the session that made it
    const closes = stores.splice(0).map((s) => s.close());
    await finish(Promise.all(closes), 120_000);
  });

  const surfaces = () => ({
    store: { state: () => ({ phase: 'ready', readOnly: null, files: 'available', groups: {}, pendingForeign: null, notices: [] }), tasks: () => ({ raw: '[]', views: [] }), group: () => ({ raw: null, state: 'absent' }), on: () => () => {}, mutateKey: async () => ({ status: 'noop' }), clearCompleted: async () => ({ status: 'noop', removed: [], skipped: [] }), clearPastEvents: async () => ({ status: 'noop', removed: [], skipped: [] }), listBackups: async () => ({ complete: true, backups: [], unreadable: [] }), deleteBackup: async () => ({ status: 'missing' }), ...storedFiles() },
    io: { backupSummary: async () => ({ status: 'ok', count: 0, tasks: 'ok' }), exportBackup: async () => ({ status: 'refused', reason: 'files' }) },
    exporter: { run: async () => {}, running: () => false, onChange: () => () => {} },
    storage: { estimate: async () => ({ status: 'unavailable', cause: 'missing' }), persisted: async () => ({ status: 'unavailable', cause: 'missing' }), persist: async () => ({ status: 'unavailable', cause: 'missing' }) },
    copy: null,
  });
  const drive = async () => { for (let i = 0; i < 4; i++) await runFor(300); };
  // an element is compared by identity, with a message: `assert.equal` would inspect the whole tree to say why, which takes minutes
  const focusIs = (doc, el, message) => assert.ok(doc.activeElement === el, `${message ?? 'the focus'}: it is on ${doc.activeElement?.tagName} "${doc.activeElement?.getAttribute('aria-label') ?? doc.activeElement?.textContent}"`);

  /**
   * The Settings dialog on General over a real store of tab A (tab B is another tab). `over` replaces members of the store the dialog gets; `gone` are file ids with
   * no picture. `calls` counts the writes asked of the store, `subs` its live subscriptions, `scopes` the blob cache's scopes.
   */
  async function world({ tiles = null, settings = null, files = [], over = {}, gone = [] } = {}) {
    const initial = { ...sealedLocal('[]') };
    if (tiles !== null) initial['mp.tiles'] = JSON.stringify(tiles);
    if (settings !== null) initial['mp.settings'] = JSON.stringify(settings);
    const w = storeWorld({ initial, files });
    const tab = w.tab('A');
    stores.push(tab.store);
    await finish(tab.store.load(), 400);
    await tab.store.idle();
    const calls = [];
    const subs = { live: 0 };
    const store = {
      ...tab.store,
      mutateKey: (...a) => { calls.push('mutateKey'); return tab.store.mutateKey(...a); },
      run: (...a) => { calls.push(a[0]); return tab.store.run(...a); },
      on: (name, fn) => {
        const off = tab.store.on(name, fn);
        subs.live += 1;
        return () => { subs.live -= 1; off(); };
      },
      ...over,
    };
    const scopes = { made: 0, closed: 0 };
    const cache = {
      scope: () => {
        scopes.made += 1;
        return {
          file: async (id) => (gone.includes(id) || !files.includes(id) ? null : { name: `${id}.png`, display: async () => `blob:${id}`, markBroken() {} }),
          close: () => { scopes.closed += 1; },
        };
      },
    };
    const ui = createFakeUiDom();
    const d = openSettings(ui.doc, {
      theme: fakeEngine(), version: '1.4.4', mode: 'real', local: fakeChoice(), particles: fakeControl(), data: surfaces(), created: fakeCreated(),
      search: fakeCreated(), defaults: { store, files: cache }, tab: 'general', ...about(),
    });
    dialogs.push(d);
    d.element.querySelector = (sel) => (sel === '.toast-host' ? d.element.byClass('toast-host')[0] : null);
    await drive();
    const panel = ui.doc.getElementById('settings-panel-general');
    const [colorGroup, iconGroup] = panel.byClass('defaults-group');
    const [colorRow, iconRow] = panel.byClass('tiles');
    const g = {
      w, ui, d, doc: ui.doc, panel, store, real: tab.store, calls, subs, scopes, colorGroup, iconGroup, colorRow, iconRow,
      color: colorGroup.byTag('input')[0],
      note: colorGroup.byClass('task-color-note')[0],
      useTheme: colorGroup.byTag('button').find((b) => b.textContent === TILE_WORDS.useTheme),
      iconsHint: iconGroup.byClass('hint-line')[0],
      tiles: (row) => row.byClass('tile'),
      pressed: (row) => row.byClass('tile').map((t) => t.getAttribute('aria-pressed')),
      labels: (row) => row.byClass('tile').map((t) => t.getAttribute('aria-label')),
      toasts: () => d.element.byClass('toast').map((t) => t.byClass('toast-text')[0].textContent),
      undo: () => d.element.byClass('toast-action')[0],
      press: (el, key) => el.fire('keydown', { key, repeat: false, ctrlKey: false, metaKey: false, altKey: false, stopPropagation() {} }),
      settings: () => JSON.parse(w.read('mp.settings') ?? 'null'),
      tilesKey: () => JSON.parse(w.read('mp.tiles') ?? 'null'),
      choose: (value) => { g.color.value = value; g.color.fire('change'); },
    };
    return g;
  }

  test('defaults is required, checked after search and before the page is touched, with its own message', () => {
    const ui = createFakeUiDom();
    const base = {
      theme: fakeEngine(), version: '1.4.4', mode: 'real', local: fakeChoice(), particles: fakeControl(), data: surfaces(), created: fakeCreated(), search: fakeCreated(),
    };
    const msg = 'openSettings: defaults must be { store, files }';
    const good = fakeDefaults();
    for (const defaults of [undefined, null, {}, { store: good.store }, { files: good.files }, { store: good.store, files: {} }]) {
      assert.equal(problem(() => openSettings(ui.doc, { ...base, defaults })), msg);
    }
    for (const missing of ['state', 'group', 'on', 'mutateKey', 'run']) {
      assert.equal(problem(() => openSettings(ui.doc, { ...base, defaults: { ...good, store: { ...good.store, [missing]: undefined } } })), msg, missing);
    }
    assert.equal(problem(() => openSettings(ui.doc, { ...base, search: undefined })), 'openSettings: search must be a toolbar search control');
    assert.equal(ui.dialogs().length, 0, 'no dialog was made');
  });

  test('two named groups with nothing stored: the first swatch and "Theme color", no Use theme color, None pressed; opening writes nothing', async () => {
    const g = await world();
    for (const [group, label] of [[g.colorGroup, TILE_WORDS.defaultColor], [g.iconGroup, TILE_WORDS.defaultIcon]]) {
      assert.equal(group.getAttribute('role'), 'group');
      assert.equal(g.panel.byId(group.getAttribute('aria-labelledby')).textContent, label);
    }
    assert.equal(g.color.type, 'color');
    assert.equal(g.color.getAttribute('aria-label'), TILE_WORDS.defaultColor);
    assert.equal(g.color.value, SWATCHES[0].value);
    assert.equal(g.note.textContent, TASK_WORDS.themeColor);
    assert.equal(g.note.hidden, false);
    assert.equal(g.color.getAttribute('aria-describedby'), g.note.id);
    assert.equal(g.useTheme.hidden, true);
    assert.equal(g.colorRow.hidden, true, 'no saved color');
    assert.deepEqual(g.tiles(g.iconRow).map((t) => [t.textContent, t.getAttribute('aria-pressed')]), [[TILE_WORDS.noneIcon, 'true']]);
    assert.equal(g.iconsHint.hidden, true);
    assert.equal(g.panel.byTag('form').length, 0, 'no <form> (B11)');
    assert.deepEqual(g.calls, []);
    assert.equal(g.w.read('mp.settings'), null);
    assert.equal(g.w.read('mp.tiles'), null);
    g.d.close();
    await drive();
  });

  test('a stored default shows: the color and its pressed tile, the icon\'s tile; a value the schema refuses shows "Theme color" with Use theme color', async () => {
    const g = await world({ tiles: { colors: ['#112233', '#445566'], icons: ['f_a', 'f_b'] }, settings: { defaultColor: '#445566', defaultIconId: 'f_b' }, files: ['f_a', 'f_b'] });
    assert.equal(g.color.value, '#445566');
    assert.equal(g.note.hidden, true);
    assert.equal(g.color.getAttribute('aria-describedby'), null);
    assert.equal(g.useTheme.hidden, false);
    assert.deepEqual(g.pressed(g.colorRow), ['false', 'true']);
    assert.deepEqual(g.pressed(g.iconRow), ['false', 'false', 'true'], 'None, f_a, f_b');
    assert.deepEqual(g.iconRow.byTag('img').map((i) => i.src), ['blob:f_a', 'blob:f_b']);
    g.d.close();
    await drive();
    const bad = await world({ settings: { defaultColor: 'red', defaultIconId: 'x' } });
    assert.equal(bad.note.hidden, false);
    assert.equal(bad.useTheme.hidden, false, 'the way to replace a refused value');
    assert.deepEqual(bad.pressed(bad.iconRow), ['true']);
    assert.deepEqual(bad.calls, []);
    bad.d.close();
    await drive();
  });

  test('the color is written on change only, never on input, and the input shows what was stored', async () => {
    const g = await world();
    g.color.value = '#101010';
    g.color.fire('input');
    await drive();
    assert.deepEqual(g.calls, []);
    g.choose('#abcdef');
    await drive();
    assert.deepEqual(g.settings(), { defaultColor: '#abcdef' });
    assert.equal(g.color.value, '#abcdef');
    assert.equal(g.note.hidden, true);
    assert.equal(g.useTheme.hidden, false);
    assert.deepEqual(g.toasts(), [], 'a new default says nothing');
    g.d.close();
    await drive();
  });

  test('a change to a value that is not a color is ignored: nothing written, no error, the stored default shown (WebKit on Windows gave one)', async () => {
    const g = await world({ settings: { defaultColor: '#112233' } });
    for (const bad of ['', 'red', '#12', 'rgb(1,2,3)']) {
      g.choose(bad);
      await drive();
      assert.equal(g.settings().defaultColor, '#112233', JSON.stringify(bad));
      assert.equal(g.color.value, '#112233', 'the input shows what is stored');
    }
    assert.deepEqual(g.toasts(), []);
    g.d.close();
    await drive();
  });

  test('a redraw while the color picker is open leaves the picked color, and the change that follows writes it', async () => {
    const fns = { state: [], change: [] };
    const g = await world({ settings: { defaultColor: '#112233' }, over: { on: (name, fn) => { fns[name].push(fn); return () => {}; } } });
    g.color.value = '#ff0000';
    g.color.fire('input'); // the picker is still open: no `change` yet
    for (const fn of fns.state) fn(g.real.state());
    for (const fn of fns.change) fn({ what: 'mp.tiles' });
    for (const fn of fns.change) fn({ what: 'mp.settings' });
    assert.equal(g.color.value, '#ff0000');
    g.color.fire('change');
    await drive();
    assert.deepEqual(g.settings(), { defaultColor: '#ff0000' });
    assert.equal(g.color.value, '#ff0000');
    g.d.close();
    await drive();
  });

  test('a saved color tile is a pick of the default, a saved icon tile too, and None clears the icon', async () => {
    const g = await world({ tiles: { colors: ['#112233'], icons: ['f_a'] }, files: ['f_a'] });
    g.tiles(g.colorRow)[0].click();
    await drive();
    assert.equal(g.settings().defaultColor, '#112233');
    assert.deepEqual(g.pressed(g.colorRow), ['true']);
    g.tiles(g.iconRow)[1].click();
    await drive();
    assert.equal(g.settings().defaultIconId, 'f_a');
    assert.deepEqual(g.pressed(g.iconRow), ['false', 'true']);
    g.tiles(g.iconRow)[0].click();
    await drive();
    assert.equal(g.settings().defaultIconId, null);
    assert.deepEqual(g.pressed(g.iconRow), ['true', 'false']);
    g.d.close();
    await drive();
  });

  test('None over a stored value the schema refuses writes null, though None is the pressed tile; over nothing it writes nothing', async () => {
    const g = await world({ settings: { defaultIconId: 'x' } });
    assert.deepEqual(g.pressed(g.iconRow), ['true']);
    g.tiles(g.iconRow)[0].click();
    await drive();
    assert.deepEqual(g.settings(), { defaultIconId: null });
    g.d.close();
    await drive();
    const empty = await world();
    empty.tiles(empty.iconRow)[0].click();
    await drive();
    assert.equal(empty.w.read('mp.settings'), null);
    empty.d.close();
    await drive();
  });

  test('a failed write toasts and the control shows the old value again', async () => {
    const g = await world({ settings: { defaultColor: '#112233' }, over: { mutateKey: async () => ({ status: 'failed', cause: 'quota' }) } });
    g.choose('#abcdef');
    await drive();
    assert.equal(g.color.value, '#112233');
    assert.equal(g.toasts().length, 1);
    assert.equal(g.d.element.byClass('toast-error').length, 1);
    g.d.close();
    await drive();
  });

  test('Use theme color clears the default, hides, and hands the focus it held to the color input; a focus elsewhere stays', async () => {
    const g = await world({ settings: { defaultColor: '#112233' } });
    g.useTheme.focus();
    g.useTheme.click();
    await drive();
    assert.equal(g.settings().defaultColor, null);
    assert.equal(g.useTheme.hidden, true);
    assert.equal(g.note.hidden, false);
    assert.equal(g.color.value, SWATCHES[0].value);
    focusIs(g.doc, g.color);
    g.d.close();
    await drive();
    const other = await world({ settings: { defaultColor: '#112233' } });
    const elsewhere = other.doc.getElementById('settings-tab-general');
    elsewhere.focus();
    other.useTheme.click();
    await drive();
    assert.equal(other.useTheme.hidden, true);
    focusIs(other.doc, elsewhere, 'a focus elsewhere stays');
    other.d.close();
    await drive();
  });

  test('a default icon that is no saved tile is the last tile, without a ×', async () => {
    const g = await world({ tiles: { icons: ['f_a'] }, settings: { defaultIconId: 'f_b' }, files: ['f_a', 'f_b'] });
    assert.equal(g.tiles(g.iconRow).length, 3);
    assert.equal(g.labels(g.iconRow)[2], TILE_WORDS.looseIcon);
    assert.deepEqual(g.pressed(g.iconRow), ['false', 'false', 'true']);
    assert.equal(g.iconRow.byClass('tx').length, 1, 'only the saved tile has one');
    g.tiles(g.iconRow)[0].click();
    await drive();
    assert.equal(g.tiles(g.iconRow).length, 2, 'no longer the default, no longer shown');
    g.d.close();
    await drive();
  });

  test('removing a saved color from General leaves the default color; Delete of the last one moves the focus to the color input; Undo focuses the tile again', async () => {
    const g = await world({ tiles: { colors: ['#112233'] }, settings: { defaultColor: '#112233' } });
    g.tiles(g.colorRow)[0].focus();
    g.press(g.tiles(g.colorRow)[0], 'Delete');
    await drive();
    assert.deepEqual(g.tilesKey(), { colors: [] });
    assert.equal(g.settings().defaultColor, '#112233');
    focusIs(g.doc, g.color, 'the fallback of an emptied row');
    assert.deepEqual(g.toasts(), [TILE_WORDS.colorRemoved]);
    g.undo().click();
    await drive();
    assert.deepEqual(g.tilesKey(), { colors: ['#112233'] });
    focusIs(g.doc, g.tiles(g.colorRow)[0], 'the restored tile');
    g.d.close();
    await drive();
  });

  test('removing the default icon\'s tile clears the default and says so; Undo brings both back and focuses the tile; a user who moved on is not pulled back', async () => {
    const g = await world({ tiles: { icons: ['f_a', 'f_b'] }, settings: { defaultIconId: 'f_a' }, files: ['f_a', 'f_b'] });
    g.iconRow.byClass('tx')[0].focus();
    g.iconRow.byClass('tx')[0].click();
    await drive();
    assert.deepEqual(g.tilesKey(), { icons: ['f_b'] });
    assert.equal(g.settings().defaultIconId, null);
    assert.deepEqual(g.toasts(), [TILE_WORDS.defaultRemoved]);
    assert.deepEqual(g.pressed(g.iconRow), ['true', 'false']);
    g.undo().click();
    await drive();
    assert.deepEqual(g.tilesKey(), { icons: ['f_a', 'f_b'] });
    assert.equal(g.settings().defaultIconId, 'f_a');
    focusIs(g.doc, g.tiles(g.iconRow)[1], 'the restored tile');
    // again, and this time the focus goes to another control before Undo
    g.iconRow.byClass('tx')[0].click();
    await drive();
    const elsewhere = g.doc.getElementById('settings-tab-general');
    const undo = g.undo();
    elsewhere.focus();
    undo.click();
    await drive();
    assert.deepEqual(g.tilesKey(), { icons: ['f_a', 'f_b'] });
    focusIs(g.doc, elsewhere, 'not pulled back');
    g.d.close();
    await drive();
  });

  test('Delete on the default icon\'s tile, the first of three, focuses the tile now at its place, not the end of the row; the next Delete removes that one', async () => {
    const g = await world({ tiles: { icons: ['f_a', 'f_b', 'f_c'] }, settings: { defaultIconId: 'f_a' }, files: ['f_a', 'f_b', 'f_c'] });
    g.tiles(g.iconRow)[1].focus();
    g.press(g.tiles(g.iconRow)[1], 'Delete');
    await drive();
    assert.deepEqual(g.tilesKey(), { icons: ['f_b', 'f_c'] });
    focusIs(g.doc, g.tiles(g.iconRow)[1], 'the tile now at the removed place');
    g.press(g.doc.activeElement, 'Delete');
    await drive();
    assert.deepEqual(g.tilesKey(), { icons: ['f_c'] });
    g.d.close();
    await drive();
  });

  test('one removal at a time: a second × while the first runs removes nothing, a pick stays live', async () => {
    const g = await world({ tiles: { colors: ['#112233', '#445566'] } });
    g.colorRow.byClass('tx')[0].click();
    g.colorRow.byClass('tx')[1].click();
    g.tiles(g.colorRow)[1].click();
    await drive();
    assert.deepEqual(g.tilesKey(), { colors: ['#445566'] });
    assert.equal(g.settings().defaultColor, '#445566');
    g.colorRow.byClass('tx')[0].click();
    await drive();
    assert.deepEqual(g.tilesKey(), { colors: [] }, 'the next one works');
    g.d.close();
    await drive();
  });

  test('the rows follow another tab\'s tiles and defaults', async () => {
    // both keys already hold a value, so another tab's write raises only `change` (a first write moves the state too)
    const g = await world({ tiles: { colors: ['#000000'] }, settings: { defaultColor: '#000000' }, files: ['f_a'] });
    g.w.set('mp.tiles', JSON.stringify({ colors: ['#112233'], icons: ['f_a'] }));
    await drive();
    assert.deepEqual(g.labels(g.colorRow), [TILE_WORDS.colorTile('#112233')]);
    assert.equal(g.tiles(g.iconRow).length, 2);
    g.w.set('mp.settings', JSON.stringify({ defaultColor: '#112233', defaultIconId: 'f_a' }));
    await drive();
    assert.equal(g.color.value, '#112233');
    assert.deepEqual(g.pressed(g.iconRow), ['false', 'true']);
    g.d.close();
    await drive();
  });

  test('the rows follow the store\'s change alone, for the tiles and for the settings', async () => {
    const changes = [];
    const g = await world({ files: ['f_a'], over: { on: (name, fn) => { if (name === 'change') changes.push(fn); return () => {}; } } });
    const stored = new Map();
    g.store.group = (key) => Object.freeze({ raw: stored.get(key) ?? null, state: 'ok' });
    stored.set('mp.tiles', JSON.stringify({ colors: ['#112233'] }));
    for (const fn of changes) fn({ what: 'mp.tiles' });
    assert.equal(g.tiles(g.colorRow).length, 1);
    stored.set('mp.settings', JSON.stringify({ defaultColor: '#112233' }));
    for (const fn of changes) fn({ what: 'mp.settings' });
    assert.equal(g.color.value, '#112233');
    assert.deepEqual(g.pressed(g.colorRow), ['true']);
    g.d.close();
    await drive();
  });

  test('file storage down (a state change): None and every icon tile are blocked with a visible reason, and write nothing; the colors still work', async () => {
    let down = false;
    const fns = [];
    const g = await world({ tiles: { colors: ['#112233'], icons: ['f_a'] }, files: ['f_a'] });
    const real = g.real;
    g.d.close();
    await drive();
    const store = {
      ...real,
      state: () => (down ? { ...real.state(), files: 'unavailable' } : real.state()),
      on: (name, fn) => { if (name === 'state') fns.push(fn); return real.on(name, fn); },
    };
    const calls = [];
    const ui = createFakeUiDom();
    const d = openSettings(ui.doc, {
      theme: fakeEngine(), version: '1.4.4', mode: 'real', local: fakeChoice(), particles: fakeControl(), data: surfaces(), created: fakeCreated(), search: fakeCreated(),
      defaults: { store: { ...store, run: (...a) => { calls.push(a[0]); return real.run(...a); } }, files: { scope: () => ({ file: async () => null, close() {} }) } }, tab: 'general', ...about(),
    });
    dialogs.push(d);
    d.element.querySelector = (sel) => (sel === '.toast-host' ? d.element.byClass('toast-host')[0] : null);
    const panel = ui.doc.getElementById('settings-panel-general');
    const [colorRow, iconRow] = panel.byClass('tiles');
    const hintLine = panel.byClass('defaults-group')[1].byClass('hint-line')[0];
    assert.equal(hintLine.hidden, true);
    down = true;
    for (const fn of fns) fn(store.state());
    assert.equal(hintLine.hidden, false);
    assert.equal(hintLine.textContent, TILE_WORDS.iconsDown);
    for (const control of [...iconRow.byClass('tile'), ...iconRow.byClass('tx')]) {
      assert.equal(control.getAttribute('aria-disabled'), 'true');
      assert.equal(control.getAttribute('aria-describedby'), hintLine.id);
    }
    assert.equal(colorRow.byClass('tile')[0].getAttribute('aria-disabled'), null);
    const before = [g.w.read('mp.tiles'), g.w.read('mp.settings')];
    iconRow.byClass('tile')[0].click();
    iconRow.byClass('tx')[0].click();
    await drive();
    assert.deepEqual(calls, []);
    assert.deepEqual([g.w.read('mp.tiles'), g.w.read('mp.settings')], before);
    assert.deepEqual(d.element.byClass('toast').map((t) => t.byClass('toast-text')[0].textContent), [TILE_WORDS.iconsDown]);
    colorRow.byClass('tile')[0].click();
    await drive();
    assert.equal(g.settings().defaultColor, '#112233');
    d.close();
    await drive();
  });

  test('the teardown: the pictures\' scope is closed, both subscriptions end, and a later change draws nothing', async () => {
    const g = await world({ tiles: { icons: ['f_a'] }, files: ['f_a'] });
    // Changes on purpose in v1.6.0: four live subscriptions, Appearance's two `state` ones (its tiles and its editor) among them (it was General's two).
    assert.deepEqual([g.scopes.made, g.scopes.closed, g.subs.live], [1, 0, 4]);
    g.d.close();
    await drive();
    assert.deepEqual([g.scopes.made, g.scopes.closed, g.subs.live], [1, 1, 0]);
    g.w.set('mp.tiles', JSON.stringify({ colors: ['#112233'] }));
    await drive();
    assert.equal(g.tiles(g.colorRow).length, 0);
  });
});

// ---------- v1.8.2 (item 4): the Notifications tab inside Settings ----------

describe('openSettings and the Notifications tab (v1.8.2, item 4)', () => {
  const surfaces = () => ({
    store: { state: () => ({ phase: 'ready', readOnly: null, files: 'available', groups: {}, pendingForeign: null, notices: [] }), tasks: () => ({ raw: '[]', views: [] }), group: () => ({ raw: null, state: 'absent' }), on: () => () => {}, mutateKey: async () => ({ status: 'noop' }), clearCompleted: async () => ({ status: 'noop', removed: [], skipped: [] }), clearPastEvents: async () => ({ status: 'noop', removed: [], skipped: [] }), listBackups: async () => ({ complete: true, backups: [], unreadable: [] }), deleteBackup: async () => ({ status: 'missing' }), ...storedFiles() },
    io: { backupSummary: async () => ({ status: 'ok', count: 0, tasks: 'ok' }), exportBackup: async () => ({ status: 'refused', reason: 'files' }) },
    exporter: { run: async () => {}, running: () => false, onChange: () => () => {} },
    storage: { estimate: async () => ({ status: 'unavailable', cause: 'missing' }), persisted: async () => ({ status: 'unavailable', cause: 'missing' }), persist: async () => ({ status: 'unavailable', cause: 'missing' }) },
    copy: null,
  });
  const base = (extra = {}) => ({ theme: fakeEngine(), version: '1.8.2', mode: 'real', local: fakeChoice(), particles: fakeControl(), created: fakeCreated(), search: fakeCreated(), defaults: fakeDefaults(), data: surfaces(), ...about(), tab: 'general', ...extra });
  const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };
  const panelOf = (w) => w.doc.getElementById('settings-panel-notifications');
  const tabOf = (w) => w.doc.getElementById('settings-tab-notifications');

  test('the engine is required in real mode, after updates and before the page is touched', () => {
    const w = createFakeUiDom();
    const msg = 'openSettings: reminders must be the reminders engine in real mode';
    for (const reminders of [null, undefined, {}, { state() {} }]) assert.equal(problem(() => openSettings(w.doc, base({ reminders }))), msg);
    assert.equal(w.dialogs().length, 0);
    assert.equal(problem(() => openSettings(w.doc, base({ reminders: null, updates: null }))), 'openSettings: updates must be the update check in real mode');
  });

  test('preview mode shows one line, whatever it is given, and no engine is asked', async () => {
    const w = createFakeUiDom();
    const reminders = fakeReminders({ mode: 'on', topic: 'a-topic_of_16_chars' });
    const d = openSettings(w.doc, base({ mode: 'preview', reminders, tab: 'notifications' }));
    await settle();
    assert.equal(panelOf(w).textContent, REMINDER_WORDS.preview);
    assert.deepEqual(reminders.calls, []);
    assert.equal(reminders.listeners.size, 0);
    d.close();
    await d.result;
  });

  test('status and devices are asked when the tab is selected, not before; close ends the listener', async () => {
    const w = createFakeUiDom();
    const reminders = fakeReminders({ mode: 'on', topic: 'a-topic_of_16_chars' });
    const d = openSettings(w.doc, base({ reminders }));
    await settle();
    assert.deepEqual(reminders.calls, [], 'the General tab is shown: nothing is asked');
    assert.equal(panelOf(w).byClass('notify').length, 1);
    tabOf(w).click();
    await settle();
    assert.deepEqual(reminders.calls.map((c) => c[0]).sort(), ['devices', 'status']);
    assert.equal(reminders.listeners.size, 1);
    d.close();
    await d.result;
    assert.equal(reminders.listeners.size, 0);
  });

  test('a deep link to the tab (the toast\'s Open Settings) asks at once; leaving it for another tab stops the asking', async (t) => {
    let at = 1_800_000_000_000;
    t.mock.method(Date, 'now', () => at);
    const w = createFakeUiDom();
    const reminders = fakeReminders({ mode: 'on', topic: 'a-topic_of_16_chars' });
    const d = openSettings(w.doc, base({ reminders, tab: 'notifications' }));
    await settle();
    assert.equal(reminders.named('status').length, 1);
    assert.equal(panelOf(w).hidden, false);
    w.doc.getElementById('settings-tab-general').click();
    at += 3_600_000; // long past the minute between two asks
    reminders.set({ running: true });
    reminders.set({ running: false });
    await settle();
    assert.equal(reminders.named('status').length, 1, 'a send that landed while another tab is shown asks nothing');
    d.close();
    await d.result;
  });
});

// ---------- v1.8.2, item 6: "Always open classic" and the reminders ----------
// Mutations these cases must fail on (shown once in a scratch copy, never committed; the progress Log names them): the remembered state asked instead of a fresh
// read; a paused and unconfirmed browser not asked; the choice written while the pause is under way, after a Resume elsewhere or after a failure; Keep asking the
// server; Cancel writing; the line kept once it is untrue, or gone while it is true; a leaving browser asked the question; the subscription kept after the close.

describe('About\'s "Always open classic" with reminders (v1.8.2, item 6)', () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    forgetFetched();
    globalThis.fetch = async () => ({ status: 200, text: async () => '# T\n\ntext\n' });
  });
  afterEach(() => { globalThis.fetch = realFetch; });
  const C = CLASSIC_REMINDER_WORDS;
  const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };

  /** About in a fake page over a fake engine in `state`: press() is a user's press of the switch. */
  async function about6(state, { choice, failSet = false } = {}) {
    const w = createFakeUiDom();
    w.doc.baseURI = 'http://localhost/real.html';
    const local = fakeChoice(choice, { failSet });
    const reminders = fakeReminders(state);
    const toasts = [];
    const closing = new AbortController();
    const root = await buildAbout(w.doc, {
      version: '1.8.2', mode: 'real', build: BUILD, updates: fakeAbout(), local, reminders, signal: closing.signal, toast: (d, o) => toasts.push(o),
    });
    w.doc.body.append(root);
    const input = root.byClass('switch')[0].byTag('input')[0];
    const line = root.byClass('classic-note')[0];
    const press = () => { input.checked = !input.checked; input.fire('change'); };
    const writes = () => local.log.filter((c) => c[0] === 'set' || c[0] === 'remove');
    const dialog = () => w.dialogs()[0] ?? null;
    const button = (label) => dialog().byTag('button').find((b) => b.textContent === label);
    const answer = async (label) => { button(label).click(); await settle(); };
    return { w, local, reminders, toasts, closing, root, input, line, press, writes, dialog, button, answer };
  }
  const assertAtOnce = (f) => {
    assert.equal(f.dialog(), null, 'no question');
    assert.deepEqual(f.reminders.calls, [], 'no request');
    assert.equal(f.line.textContent, '');
  };

  test('the words are the brief\'s', () => {
    assert.deepEqual([C.question, C.pause, C.keep, C.cancel, C.pausing], ['Reminders update only while the new version is open. Pause them?', 'Pause', 'Keep them running', 'Cancel', 'Pausing…']);
    assert.equal(C.pausedUnconfirmed, 'Reminders are paused here, but the server hasn\'t confirmed it yet.');
    assert.equal(C.offUnconfirmed, 'Reminders are off here, but the server hasn\'t confirmed it yet.');
    assert.deepEqual([C.whenOnline, C.again], ['Turn this on again when you\'re online.', 'Try again in a moment.']);
    assert.equal(C.storage, 'Couldn\'t pause reminders. Try again in a moment; your storage may be full.');
    assert.equal(C.resumed, 'Reminders were resumed in another tab.');
  });

  test('the line is a role="status" element, there and empty from the start', async () => {
    const f = await about6({ mode: 'on' });
    assert.equal(f.line.getAttribute('role'), 'status');
    assert.equal(f.line.textContent, '');
  });

  test('locked, or paused and quiet: written at once, no question, no request', async () => {
    for (const state of [{ mode: 'locked' }, { mode: 'paused', quiet: true }]) {
      const f = await about6(state);
      f.press();
      assert.deepEqual(f.writes(), [['set', 'mp.classic', '1']], state.mode);
      assert.equal(f.input.checked, true);
      assertAtOnce(f);
    }
  });

  test('turning it off is as before in every mode: one remove, nothing read of the reminders, no question, no request', async () => {
    for (const mode of ['on', 'paused', 'leaving', 'unknown', 'locked']) {
      const f = await about6({ mode }, { choice: '1' });
      let reads = 0;
      const { fresh } = f.reminders;
      f.reminders.fresh = () => { reads += 1; return fresh(); };
      f.press();
      assert.deepEqual(f.writes(), [['remove', 'mp.classic']], mode);
      assert.equal(f.input.checked, false);
      assert.equal(reads, 0);
      assertAtOnce(f);
    }
  });

  test('the mode is read fresh at the press, never taken from what the page remembers', async () => {
    const f = await about6({ mode: 'locked' });
    f.reminders.fresh = () => ({ ...f.reminders.state(), mode: 'on' }); // another tab unlocked and no event has come yet
    f.press();
    assert.deepEqual(f.writes(), []);
    assert.notEqual(f.dialog(), null);
    await f.answer(C.cancel);
  });

  test('unknown: it stays off with the failure toast', async () => {
    const f = await about6({ mode: 'unknown' });
    f.press();
    assert.equal(f.input.checked, false);
    assert.deepEqual(f.writes(), []);
    assert.deepEqual(f.toasts, [{ text: ALWAYS_CLASSIC_FAILED, kind: 'error' }]);
    assertAtOnce(f);
  });

  test('on, or paused and not quiet: the box goes back off and the question is asked, Cancel focused; nothing is written or sent yet', async () => {
    for (const state of [{ mode: 'on' }, { mode: 'paused', waiting: true }, { mode: 'paused', running: true }]) {
      const f = await about6(state);
      f.press();
      assert.equal(f.input.checked, false, 'the box went back off');
      assert.deepEqual(f.writes(), []);
      assert.deepEqual(f.reminders.calls, []);
      const d = f.dialog();
      assert.equal(d.byTag('p')[0].textContent, C.question);
      assert.deepEqual(d.byClass('dlg-actions')[0].byTag('button').map((b) => b.textContent), [C.pause, C.keep, C.cancel]);
      assert.equal(f.w.doc.activeElement, f.button(C.cancel), 'the first focus');
      await f.answer(C.cancel);
      assert.equal(f.dialog(), null);
      assert.deepEqual(f.writes(), []);
      assert.deepEqual(f.reminders.calls, []);
      assert.equal(f.input.checked, false);
    }
  });

  test('Esc is Cancel; Keep them running writes at once without a request', async () => {
    const f = await about6({ mode: 'on' });
    f.press();
    f.dialog().fire('cancel');
    await settle();
    assert.equal(f.dialog(), null);
    assert.deepEqual(f.writes(), []);
    f.press();
    await f.answer(C.keep);
    assert.deepEqual(f.writes(), [['set', 'mp.classic', '1']]);
    assert.equal(f.input.checked, true);
    assertAtOnce(f);
  });

  test('a write that fails after Keep leaves the box off and toasts', async () => {
    const f = await about6({ mode: 'on' }, { failSet: true });
    f.press();
    await f.answer(C.keep);
    assert.equal(f.input.checked, false);
    assert.deepEqual(f.toasts, [{ text: ALWAYS_CLASSIC_FAILED, kind: 'error' }]);
  });

  test('Pause: the dialog waits, busy, and writes only once the server confirmed and the mode is still paused', async () => {
    const f = await about6({ mode: 'on' });
    let done;
    f.reminders.answers.pause = () => new Promise((resolve) => { done = resolve; });
    f.press();
    await f.answer(C.pause);
    assert.equal(f.reminders.named('pause').length, 1);
    assert.equal(f.dialog().getAttribute('aria-busy'), 'true');
    assert.deepEqual(f.writes(), [], 'nothing is written while the server has not said it');
    f.dialog().fire('cancel');
    assert.notEqual(f.dialog(), null, 'Esc does nothing while it waits');
    f.reminders.set({ mode: 'paused', quiet: true });
    done({ status: 'ok' });
    await settle();
    assert.equal(f.dialog(), null);
    assert.deepEqual(f.writes(), [['set', 'mp.classic', '1']]);
    assert.equal(f.input.checked, true);
    assert.equal(f.line.textContent, '');
  });

  test('Pause, and another tab resumed meanwhile: not written, the box off, the line says so until the mode changes; also when the press failed', async () => {
    for (const answer of [{ status: 'ok' }, { status: 'failed', cause: 'failed' }]) {
      const f = await about6({ mode: 'on' });
      f.reminders.answers.pause = () => { f.reminders.set({ mode: 'on' }); return answer; };
      f.press();
      await f.answer(C.pause);
      assert.equal(f.dialog(), null);
      assert.deepEqual(f.writes(), []);
      assert.equal(f.input.checked, false);
      assert.equal(f.line.textContent, C.resumed);
      f.reminders.set({ mode: 'paused', waiting: true });
      assert.equal(f.line.textContent, '');
    }
  });

  test('Pause that failed: paused here but unconfirmed, the second sentence by the cause; the line goes when the empty schedule lands, and then a press turns it on', async () => {
    for (const [cause, second] of [['offline', C.whenOnline], ['failed', C.again]]) {
      const f = await about6({ mode: 'on' });
      f.reminders.answers.pause = () => { f.reminders.set({ mode: 'paused', waiting: true }); return { status: 'failed', cause }; };
      f.press();
      await f.answer(C.pause);
      assert.equal(f.dialog(), null);
      assert.deepEqual(f.writes(), []);
      assert.equal(f.input.checked, false);
      assert.equal(f.line.textContent, `${C.pausedUnconfirmed} ${second}`);
      f.reminders.set({ running: true, waiting: false });
      assert.equal(f.line.textContent, `${C.pausedUnconfirmed} ${second}`, 'still under way');
      f.reminders.set({ running: false, quiet: true });
      assert.equal(f.line.textContent, '');
      f.press();
      assert.deepEqual(f.writes(), [['set', 'mp.classic', '1']], 'no question now');
      assert.equal(f.dialog(), null);
    }
  });

  test('a Pause answered late, after the empty schedule had landed: no line that would be untrue', async () => {
    const f = await about6({ mode: 'on' });
    f.reminders.answers.pause = () => { f.reminders.set({ mode: 'paused', quiet: true }); return { status: 'failed', cause: 'failed' }; };
    f.press();
    await f.answer(C.pause);
    assert.equal(f.line.textContent, '');
    assert.deepEqual(f.writes(), []);
  });

  test('Pause that could not write its flag: the storage sentence, nothing written; the next press clears it', async () => {
    const f = await about6({ mode: 'on' });
    f.reminders.answers.pause = { status: 'failed', cause: 'storage' };
    f.press();
    await f.answer(C.pause);
    assert.equal(f.line.textContent, C.storage);
    assert.deepEqual(f.writes(), []);
    f.reminders.set({ waiting: true });
    assert.equal(f.line.textContent, C.storage);
    f.press();
    assert.equal(f.line.textContent, '');
    await f.answer(C.cancel);
  });

  test('leaving: no question; the DELETE is tried once more while the switch is busy, then it turns on', async () => {
    const f = await about6({ mode: 'leaving' });
    let done;
    f.reminders.answers.turnOff = () => new Promise((resolve) => { done = resolve; });
    f.press();
    assert.equal(f.dialog(), null);
    assert.equal(f.input.checked, false);
    assert.equal(f.input.getAttribute('aria-disabled'), 'true');
    assert.equal(f.input.getAttribute('aria-busy'), 'true');
    f.press();
    assert.equal(f.input.checked, false, 'a press while busy does nothing');
    assert.equal(f.reminders.named('turnOff').length, 1);
    assert.deepEqual(f.writes(), []);
    f.reminders.set({ mode: 'locked' });
    done({ status: 'ok' });
    await settle();
    assert.equal(f.input.getAttribute('aria-disabled'), null);
    assert.equal(f.input.getAttribute('aria-busy'), null);
    assert.deepEqual(f.writes(), [['set', 'mp.classic', '1']]);
    assert.equal(f.input.checked, true);
  });

  test('leaving that stays unconfirmed: off, with its two sentences; the line goes once the device is deleted', async () => {
    for (const [cause, second] of [['offline', C.whenOnline], ['failed', C.again], ['storage', C.again]]) {
      const f = await about6({ mode: 'leaving' });
      f.reminders.answers.turnOff = { status: 'failed', cause };
      f.press();
      await settle();
      assert.deepEqual(f.writes(), []);
      assert.equal(f.input.checked, false);
      assert.equal(f.line.textContent, `${C.offUnconfirmed} ${second}`);
      f.reminders.set({ mode: 'locked' });
      assert.equal(f.line.textContent, '');
    }
  });

  test('the engine\'s listener ends with the dialog; an engine without what the switch needs is a TypeError', async () => {
    const f = await about6({ mode: 'on' });
    assert.equal(f.reminders.listeners.size, 1);
    f.closing.abort();
    assert.equal(f.reminders.listeners.size, 0);
    for (const missing of ['state', 'fresh', 'onChange', 'pause', 'turnOff']) {
      const bad = { ...fakeReminders(), [missing]: undefined };
      await assert.rejects(buildAbout(createFakeUiDom().doc, { version: '1.8.2', mode: 'real', build: BUILD, updates: fakeAbout(), local: fakeChoice(), reminders: bad }),
        /^TypeError: buildAbout: reminders must be the reminders engine in real mode$/, missing);
    }
  });

  test('openSettings refuses an engine that lacks what About needs, before anything opens', () => {
    const w = createFakeUiDom();
    const reminders = { ...fakeReminders(), fresh: undefined };
    assert.equal(problem(() => openSettings(w.doc, {
      theme: fakeEngine(), version: '1.8.2', mode: 'real', local: fakeChoice(), particles: fakeControl(), created: fakeCreated(), search: fakeCreated(), defaults: fakeDefaults(),
      data: {}, build: BUILD, updates: fakeAbout(), reminders,
    })), 'openSettings: reminders must be the reminders engine in real mode');
    assert.equal(w.dialogs().length, 0);
  });
});
