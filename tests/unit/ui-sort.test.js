// tests/unit/ui-sort.test.js (v1.3.6, items 10 and 11): src/ui/sort.js and src/ui/searchbar.js in Node. A fake `local` (a map with `get` and
// `onChange`, whose `set` and `remove` must never be called), a fake store whose `mutateKey` runs the apply over the fake `local` the way the
// real one does in the lock (a `malformed` refusal over an unreadable key, a `noop` for null, a write otherwise, after an optional gate), and a
// small fake document for the bar. Nothing here reads real storage.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   - `change` writing `hw.sort` (a second `mutateKey` of that key, or a write to it)
//   - `change` not checking its argument (the TypeError case)
//   - `refresh` or an event writing (the nothing-written cases)
//   - an event during a save applied at once (the in-flight case)
//   - the bar hidden at load for a stored non-manual sort (B27)
//   - Close not returning the sort to manual, or calling `change` when it is already manual
//   - a followed change to a non-manual sort not opening the bar, or focusing something
// v1.4.0 (item 11), the type filter (`createFilterControl`, the bar's type select):
//   - a write at creation, at a refresh or on an event (the filter control's nothing-written case)
//   - Close leaving the type on Events
//   - the bar hidden at load for a stored `events`
// v1.4.1 (item 8), `createCreatedControl`: a write at creation, at a refresh or on an event; `change` accepting a non-boolean; a write when the shown value is
//   unchanged; the patch dropping another field; a failed save putting the page back; a stored non-boolean treated as on; an event during a save applied at once.
// v1.4.3 (item 8), `createToolbarSearchControl` (the same rows over `toolbarSearch`; shown failing in a scratch copy, never committed): a write at creation, at a refresh
//   or on an event; `change` accepting a non-boolean; the mutateKey name `showCreated` instead of `toolbarSearch`; the patch of `showCreated` instead of `toolbarSearch`
//   (the independence row); a write when the shown value is unchanged; a failed save putting the page back; an event during a save applied at once.
//   The bar's opener (`open(focus, { from })`): Close always going to ⋯; Close going to a hidden or disconnected opener; the opener kept after Close or after a later
//   open without `from`; a `from` that is not an element accepted.
// v1.5.0 (item 2), `createViewControl` (shown failing in a scratch copy, never committed): a write at creation; a write when the shown view is unchanged; the
//   mutateKey name `filterType` instead of `view`; `change` accepting an unknown view; the field `calendarMode` dropped.
// v1.5.1 (item 1), `createCalendarModeControl` (shown failing in a scratch copy, never committed): an unknown stored value written at creation; a write when the
//   shown mode is unchanged; the mutateKey name `view` instead of `calendarMode`; `change` accepting an unknown mode; the field `view` dropped; a failed save
//   putting the page back.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, mock, test } from 'node:test';
import { FILTER_TYPES, KEYS, readVerdict } from '../../src/core/schema.js';
import { SORT_OPTIONS, TYPE_OPTIONS, createSearchBar } from '../../src/ui/searchbar.js';
import {
  CREATED_NOT_SAVED, FILTER_NOT_SAVED, MODE_NOT_SAVED, SEARCH_NOT_SAVED, SORT_NOT_SAVED, VIEW_NOT_SAVED, createCalendarModeControl, createCreatedControl,
  createFilterControl, createSortControl, createToolbarSearchControl, createViewControl,
} from '../../src/ui/sort.js';

// ---------- fakes ----------

function fakeLocal(initial = {}) {
  const data = new Map(Object.entries(initial));
  const reads = [];
  const writes = [];
  const listeners = new Set(); // the real adapter takes any number (the sort's and the filter's)
  const local = {
    get: (key) => {
      reads.push(key);
      if (local.throwOn === key) throw new Error('read failed');
      return data.has(key) ? data.get(key) : null;
    },
    set: (key) => { writes.push(key); throw new Error('the control must never write storage itself'); },
    remove: (key) => { writes.push(key); throw new Error('the control must never write storage itself'); },
    onChange: (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    throwOn: null,
  };
  return { local, data, reads, writes, emit: (e) => { for (const fn of [...listeners]) fn(e); } };
}

/** The store's `mutateKey` over the fake local. `store.gate` (a promise) holds the next calls before their apply; `store.force` replaces the result. */
function fakeStore(world) {
  const store = {
    calls: [],
    gate: null,
    force: null,
    mutateKey: async (key, apply, opts) => {
      store.calls.push({ key, opts });
      const g = store.gate;
      if (g !== null) await g;
      if (store.force !== null) {
        const f = store.force;
        if (f instanceof Error) throw f;
        return typeof f === 'function' ? f() : f;
      }
      const raw = world.local.get(key);
      const verdict = readVerdict(key, raw);
      if (verdict.state === 'unreadable') return { status: 'refused', reason: 'malformed', ctx: {} };
      const out = apply(verdict.value, {});
      if (out === null || out === undefined) return { status: 'noop', ctx: {} };
      const next = JSON.stringify(out);
      if (next === raw) return { status: 'noop', ctx: {} };
      world.data.set(key, next);
      return { status: 'written', ctx: {} };
    },
  };
  return store;
}

function make(initial = {}, { connect = true } = {}) {
  const world = fakeLocal(initial);
  const control = createSortControl({ local: world.local });
  const store = fakeStore(world);
  if (connect) control.connect(store);
  const heard = [];
  control.onChange((s) => heard.push(s));
  return { world, control, store, heard };
}

const settingsOf = (world) => JSON.parse(world.data.get(KEYS.settings));
const gate = () => { let release; const p = new Promise((r) => { release = r; }); return { p, release }; };
const flush = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };

// ---------- the sort control ----------

describe('createSortControl: arguments', () => {
  test('a missing or non-object options, or a local without get and onChange, is a TypeError naming the function', () => {
    assert.throws(() => createSortControl(), (e) => e instanceof TypeError && /^createSortControl: options/.test(e.message));
    assert.throws(() => createSortControl(null), TypeError);
    assert.throws(() => createSortControl({}), (e) => e instanceof TypeError && /createSortControl: local/.test(e.message));
    assert.throws(() => createSortControl({ local: { get() {} } }), (e) => e instanceof TypeError && /local/.test(e.message));
  });

  test('connect needs a store with mutateKey; onChange needs a function; change takes one of the four sorts and says so without the value', () => {
    const { control } = make();
    assert.throws(() => control.connect({}), (e) => e instanceof TypeError && /^connect:/.test(e.message));
    assert.throws(() => control.onChange(1), (e) => e instanceof TypeError && /^onChange:/.test(e.message));
    for (const bad of ['', 'Title', 'due', 'toString', '__proto__', null, undefined, 3, {}]) {
      assert.throws(() => control.change(bad), (e) => e instanceof TypeError && /^change: sort must be one of/.test(e.message) && !e.message.includes('toString') && !e.message.includes('__proto__'));
    }
    assert.equal(control.state().sort, 'manual', 'a bad change changes nothing');
  });
});

describe('createSortControl: reading', () => {
  test('nothing stored and no hw.sort: manual, not stored; the result is frozen', () => {
    const { control } = make();
    assert.deepEqual({ ...control.state() }, { sort: 'manual', stored: false, source: 'stored' });
    assert.ok(Object.isFrozen(control.state()));
    assert.ok(Object.isFrozen(control));
  });

  test('hw.sort seeds the sort while mp.settings holds none; the stored sort wins over it', () => {
    assert.deepEqual({ ...make({ 'hw.sort': 'dueAsc' }).control.state() }, { sort: 'dueAsc', stored: false, source: 'stored' });
    assert.deepEqual({ ...make({ 'hw.sort': 'dueAsc', 'mp.settings': '{"sort":"title"}' }).control.state() }, { sort: 'title', stored: true, source: 'stored' });
    assert.equal(make({ 'hw.sort': 'nope' }).control.state().sort, 'manual', 'an unknown classic sort is the default');
    assert.deepEqual({ ...make({ 'hw.sort': 'dueDesc', 'mp.settings': '{"sort":"bogus"}' }).control.state() }, { sort: 'dueDesc', stored: false, source: 'stored' });
  });

  test('an unreadable mp.settings or a throwing read counts as absent (seeded), never a throw', () => {
    assert.equal(make({ 'hw.sort': 'title', 'mp.settings': '{nope' }).control.state().sort, 'title');
    const world = fakeLocal({ 'hw.sort': 'title' });
    world.local.throwOn = 'hw.sort';
    assert.equal(createSortControl({ local: world.local }).state().sort, 'manual');
  });

  test('nothing is written at creation, at refresh or on an event of any key', () => {
    const { world, control, store } = make({ 'hw.sort': 'dueAsc' });
    control.refresh();
    world.emit({ key: 'hw.sort' });
    world.emit({ key: KEYS.settings });
    world.emit({ key: null });
    world.emit({});
    world.emit(null);
    assert.deepEqual(world.writes, []);
    assert.deepEqual(store.calls, []);
    assert.equal([...world.data.keys()].join(), 'hw.sort');
  });

  test('a change of hw.sort moves the sort until the first own change; after it the stored sort wins', async () => {
    const { world, control, heard } = make({ 'hw.sort': 'dueAsc' });
    world.data.set('hw.sort', 'title');
    world.emit({ key: 'hw.sort' });
    assert.equal(control.state().sort, 'title');
    assert.equal(heard.length, 1);
    assert.deepEqual({ ...heard[0] }, { sort: 'title', stored: false, source: 'stored' });
    assert.deepEqual(await control.change('dueDesc'), { status: 'saved' });
    world.data.set('hw.sort', 'dueAsc');
    world.emit({ key: 'hw.sort' });
    assert.equal(control.state().sort, 'dueDesc');
    assert.equal(control.state().stored, true);
  });

  test('another tab storing mp.settings, and a key-less event, are followed; an unrelated key is not even read', () => {
    const { world, control } = make();
    world.data.set(KEYS.settings, '{"sort":"title"}');
    world.emit({ key: KEYS.settings });
    assert.equal(control.state().sort, 'title');
    world.data.set(KEYS.settings, '{"sort":"dueDesc"}');
    world.emit({ key: null });
    assert.equal(control.state().sort, 'dueDesc');
    const before = world.reads.length;
    world.data.set(KEYS.settings, '{"sort":"manual"}');
    world.emit({ key: 'hw.tasks' });
    assert.equal(world.reads.length, before);
    assert.equal(control.state().sort, 'dueDesc');
  });

  test('the listeners hear only of a shown change, can unsubscribe, and a throwing one is rethrown from a timer, not into the event', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const { world, control, heard } = make();
      world.emit({ key: 'hw.sort' });
      assert.equal(heard.length, 0, 'nothing changed');
      const off = control.onChange(() => { throw new Error('listener failed'); });
      world.data.set('hw.sort', 'title');
      world.emit({ key: 'hw.sort' });
      assert.equal(heard.length, 1, 'the next listener still hears');
      assert.throws(() => mock.timers.tick(1), /listener failed/);
      off();
      world.data.set('hw.sort', 'dueAsc');
      world.emit({ key: 'hw.sort' });
      assert.equal(heard.length, 2);
    } finally {
      mock.timers.reset();
    }
  });
});

describe('createSortControl: change', () => {
  test('writes only sort of mp.settings through mutateKey named sort; hw.sort is never written; other and unknown fields are kept', async () => {
    const { world, control, store } = make({ 'hw.sort': 'dueAsc', [KEYS.settings]: '{"x":{"a":1},"lastDarkTheme":"midnight"}' });
    const res = await control.change('title');
    assert.deepEqual(res, { status: 'saved' });
    assert.deepEqual(store.calls.map((c) => [c.key, c.opts]), [[KEYS.settings, { name: 'sort' }]]);
    assert.deepEqual(settingsOf(world), { x: { a: 1 }, lastDarkTheme: 'midnight', sort: 'title' });
    assert.equal(world.data.get('hw.sort'), 'dueAsc');
    assert.deepEqual(world.writes, []);
    assert.deepEqual({ ...control.state() }, { sort: 'title', stored: true, source: 'stored' });
  });

  test('the first change writes sort over an absent key; the same sort again is unchanged; the seeded sort is unchanged too (nothing to write)', async () => {
    const a = make();
    assert.deepEqual(await a.control.change('dueAsc'), { status: 'saved' });
    assert.deepEqual(settingsOf(a.world), { sort: 'dueAsc' });
    assert.deepEqual(await a.control.change('dueAsc'), { status: 'unchanged' });
    const b = make({ 'hw.sort': 'dueAsc' });
    assert.deepEqual(await b.control.change('dueAsc'), { status: 'unchanged' });
    assert.equal(b.world.data.has(KEYS.settings), false, 'a seeded sort is not written by choosing it again');
  });

  test('the page shows the new sort at once (source page), the listeners hear it, and the saved result re-reads storage', async () => {
    const { control, store, heard } = make();
    const g = gate();
    store.gate = g.p;
    const p = control.change('title');
    assert.deepEqual({ ...control.state() }, { sort: 'title', stored: false, source: 'page' });
    assert.deepEqual(heard.map((s) => [s.sort, s.source]), [['title', 'page']]);
    g.release();
    assert.deepEqual(await p, { status: 'saved' });
    assert.deepEqual({ ...control.state() }, { sort: 'title', stored: true, source: 'stored' });
    assert.deepEqual(heard.map((s) => [s.sort, s.source]), [['title', 'page'], ['title', 'stored']]);
  });

  test('not connected: page-only, nothing written, the page still shows the choice', async () => {
    const { world, control } = make({}, { connect: false });
    assert.deepEqual(await control.change('dueDesc'), { status: 'page-only' });
    assert.equal(control.state().sort, 'dueDesc');
    assert.equal(world.data.size, 0);
  });

  test('every store result maps to a status, and a throw or an odd shape is failed unexpected: never a rejection', async () => {
    const table = [
      [{ status: 'written' }, { status: 'saved' }],
      [{ status: 'noop' }, { status: 'unchanged' }],
      [{ status: 'refused', reason: 'read-only' }, { status: 'failed', cause: 'read-only' }],
      [{ status: 'refused', reason: 'malformed' }, { status: 'failed', cause: 'malformed' }],
      [{ status: 'failed', cause: 'full' }, { status: 'failed', cause: 'full' }],
      [{ status: 'failed', cause: 'lock-wait' }, { status: 'failed', cause: 'lock-wait' }],
      [{ status: 'refused' }, { status: 'failed', cause: 'unexpected' }],
      [{ status: 'failed' }, { status: 'failed', cause: 'unexpected' }],
      [{ status: 'what' }, { status: 'failed', cause: 'unexpected' }],
      [() => null, { status: 'failed', cause: 'unexpected' }],
      [() => { throw new Error('boom'); }, { status: 'failed', cause: 'unexpected' }],
      [new Error('rejected'), { status: 'failed', cause: 'unexpected' }],
    ];
    for (const [force, want] of table) {
      const { control, store } = make();
      store.force = force;
      assert.deepEqual(await control.change('title'), want, JSON.stringify(force));
    }
  });

  test('a failed save leaves the page value shown; an unreadable mp.settings is refused malformed and nothing is written', async () => {
    const { world, control, store } = make({ [KEYS.settings]: '{nope' });
    assert.deepEqual(await control.change('title'), { status: 'failed', cause: 'malformed' });
    assert.equal(control.state().sort, 'title');
    assert.equal(world.data.get(KEYS.settings), '{nope');
    store.force = { status: 'failed', cause: 'full' };
    assert.deepEqual(await control.change('dueAsc'), { status: 'failed', cause: 'full' });
    assert.equal(control.state().sort, 'dueAsc');
  });

  test('hw.sort is read inside the apply (fresh): a classic change between the call and the lock is what the patch compares with', async () => {
    const { world, control, store } = make({ 'hw.sort': 'dueAsc' });
    const g = gate();
    store.gate = g.p;
    const p = control.change('title');
    world.data.set('hw.sort', 'title'); // classic changes its sort while the write waits for the lock
    g.release();
    // title equals the seeded sort now: nothing to write
    assert.deepEqual(await p, { status: 'unchanged' });
    assert.equal(world.data.has(KEYS.settings), false);
  });

  test('an event during a save is applied when the save settles, so the select never jumps back', async () => {
    const { world, control, store, heard } = make();
    const g = gate();
    store.gate = g.p;
    const p = control.change('title');
    world.data.set('hw.sort', 'dueDesc');
    world.emit({ key: 'hw.sort' });
    assert.equal(control.state().sort, 'title', 'the event is held while the save waits');
    assert.equal(heard.length, 1);
    store.force = { status: 'failed', cause: 'lock-wait' };
    g.release();
    assert.deepEqual(await p, { status: 'failed', cause: 'lock-wait' });
    assert.equal(control.state().sort, 'dueDesc', 'the held event is applied after the save, even a failed one');
    assert.equal(control.state().source, 'stored');
  });

  test('a failed save with no event meanwhile does not re-read: the page value stays', async () => {
    const { world, control, store } = make({ 'hw.sort': 'dueAsc' });
    store.force = { status: 'failed', cause: 'full' };
    await control.change('title');
    world.data.set('hw.sort', 'dueDesc'); // changed without an event: not seen by a failed save
    assert.equal(control.state().sort, 'title');
  });

  test('two saves in flight: the re-read waits for the last one', async () => {
    const { control, store } = make();
    const g = gate();
    store.gate = g.p;
    const a = control.change('title');
    const b = control.change('dueAsc');
    g.release();
    const [ra, rb] = await Promise.all([a, b]);
    assert.equal(ra.status, 'saved');
    assert.equal(rb.status, 'saved');
    assert.deepEqual({ ...control.state() }, { sort: 'dueAsc', stored: true, source: 'stored' });
  });
});

// ---------- a fake document for the bar ----------

class FakeEl {
  constructor(doc, tag) {
    this.ownerDocument = doc;
    this.tagName = tag.toUpperCase();
    this.nodes = [];
    this.attrs = new Map();
    this.listeners = new Map();
    this.className = '';
    this.id = '';
    this.hidden = false;
    this.value = '';
    this.type = '';
    this.parent = null;
    this.selectedCount = 0;
  }

  get children() { return this.nodes.filter((n) => typeof n !== 'string'); }
  get textContent() { return this.nodes.length === 0 ? (this.own ?? '') : this.nodes.map((n) => (typeof n === 'string' ? n : n.textContent)).join(''); }
  set textContent(v) { this.own = String(v); this.nodes = []; }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  append(...items) { for (const i of items) { if (typeof i !== 'string') i.parent = this; this.nodes.push(i); } }
  remove() { if (this.parent) this.parent.nodes = this.parent.nodes.filter((n) => n !== this); this.parent = null; }
  after(el) { const i = this.parent.nodes.indexOf(this); el.parent = this.parent; this.parent.nodes.splice(i + 1, 0, el); }
  contains(el) { for (let n = el; n; n = n.parent) if (n === this) return true; return false; }
  addEventListener(type, fn) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); }
  focus() { this.ownerDocument.activeElement = this; this.ownerDocument.focusLog.push(this.id || this.tagName); }
  select() { this.selectedCount += 1; }
  fire(type) { for (const fn of this.listeners.get(type) ?? []) fn({ type }); }
  all(pred, out = []) {
    for (const n of this.children) { if (pred(n)) out.push(n); n.all(pred, out); }
    return out;
  }
}

function fakeDoc() {
  const doc = { activeElement: null, focusLog: [] };
  doc.createElement = (tag) => new FakeEl(doc, tag);
  doc.defaultView = {};
  const root = new FakeEl(doc, 'main');
  const toolbar = new FakeEl(doc, 'div');
  toolbar.id = 'toolbar';
  const more = new FakeEl(doc, 'button');
  more.id = 'more-button';
  const status = new FakeEl(doc, 'p');
  status.id = 'app-status';
  const host = new FakeEl(doc, 'div');
  host.id = 'toasts';
  root.append(toolbar, status);
  toolbar.append(more);
  const byId = { toolbar, 'more-button': more, toasts: host };
  doc.getElementById = (id) => byId[id] ?? null;
  doc.root = root;
  doc.host = host;
  return doc;
}

/** The bar over a fake sort control (a plain recorder: the bar reads only state, change and onChange). */
function makeBar(sort = 'manual', type = 'all') {
  const doc = fakeDoc();
  const fns = new Set();
  const tfns = new Set();
  const f = {
    type,
    changes: [],
    result: { status: 'saved' },
    state: () => ({ type: f.type, stored: false, source: 'stored' }),
    change(t) { f.changes.push(t); f.type = t; for (const fn of [...tfns]) fn(f.state()); return Promise.resolve(f.result); },
    onChange(fn) { tfns.add(fn); return () => tfns.delete(fn); },
    follow(t) { f.type = t; for (const fn of [...tfns]) fn(f.state()); },
  };
  const c = {
    sort,
    changes: [],
    result: { status: 'saved' },
    state: () => ({ sort: c.sort, stored: false, source: 'stored' }),
    change(s) { c.changes.push(s); c.sort = s; for (const fn of [...fns]) fn(c.state()); return Promise.resolve(c.result); },
    onChange(fn) { fns.add(fn); return () => fns.delete(fn); },
    follow(s) { c.sort = s; for (const fn of [...fns]) fn(c.state()); },
  };
  const queries = [];
  const bar = createSearchBar(doc, { sort: c, filter: f, onQuery: (q) => queries.push(q) });
  const el = {};
  for (const e of doc.root.all((n) => n.id !== '')) el[e.id] = e;
  return { doc, c, f, bar, queries, el };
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

// ---------- the search bar ----------

describe('createSearchBar: arguments', () => {
  test('every argument is checked before the DOM is touched, with a message naming the function and no value', () => {
    const doc = fakeDoc();
    const okSort = { state: () => ({ sort: 'manual' }), change() {}, onChange() {} };
    const okFilter = { state: () => ({ type: 'all' }), change() {}, onChange() {} };
    assert.match(problem(() => createSearchBar(null, { sort: okSort, filter: okFilter, onQuery() {} })), /^createSearchBar: doc/);
    assert.match(problem(() => createSearchBar(doc, null)), /^createSearchBar: options/);
    assert.match(problem(() => createSearchBar(doc, { filter: okFilter, onQuery() {} })), /^createSearchBar: sort/);
    assert.match(problem(() => createSearchBar(doc, { sort: { state() {}, change() {} }, filter: okFilter, onQuery() {} })), /^createSearchBar: sort/);
    assert.match(problem(() => createSearchBar(doc, { sort: okSort, onQuery() {} })), /^createSearchBar: filter/);
    assert.match(problem(() => createSearchBar(doc, { sort: okSort, filter: { state() {}, change() {} }, onQuery() {} })), /^createSearchBar: filter/);
    assert.match(problem(() => createSearchBar(doc, { sort: okSort, filter: okFilter })), /^createSearchBar: onQuery/);
    assert.match(problem(() => createSearchBar(doc, { sort: { ...okSort, state: () => ({ sort: 'secret-value' }) }, filter: okFilter, onQuery() {} })), /^createSearchBar: sort\.state/);
    assert.ok(!problem(() => createSearchBar(doc, { sort: { ...okSort, state: () => ({ sort: 'secret-value' }) }, filter: okFilter, onQuery() {} })).includes('secret-value'));
    assert.match(problem(() => createSearchBar(doc, { sort: okSort, filter: { ...okFilter, state: () => ({ type: 'secret-value' }) }, onQuery() {} })), /^createSearchBar: filter\.state/);
    assert.ok(!problem(() => createSearchBar(doc, { sort: okSort, filter: { ...okFilter, state: () => ({ type: 'secret-value' }) }, onQuery() {} })).includes('secret-value'));
    const noToolbar = { ...doc, getElementById: () => null };
    assert.match(problem(() => createSearchBar(noToolbar, { sort: okSort, filter: okFilter, onQuery() {} })), /^createSearchBar: the page has no #toolbar/);
    assert.equal(doc.root.children.length, 2, 'nothing was inserted by the failed calls');
  });
});

describe('createSearchBar: the markup', () => {
  test('div#search-bar.searchbar role=search comes right after #toolbar, hidden at load for manual order', () => {
    const { doc, el, bar } = makeBar('manual');
    assert.deepEqual(doc.root.children.map((n) => n.id), ['toolbar', 'search-bar', 'app-status']);
    assert.equal(el['search-bar'].tagName, 'DIV');
    assert.equal(el['search-bar'].className, 'searchbar');
    assert.equal(el['search-bar'].getAttribute('role'), 'search');
    assert.equal(el['search-bar'].hidden, true);
    assert.deepEqual(el['search-bar'].children.map((n) => n.id), ['search-input', 'type-select', 'sort-select', 'search-close']);
    assert.deepEqual({ ...bar.state() }, { open: false, query: '', type: 'all', sort: 'manual' });
    assert.ok(Object.isFrozen(bar));
  });

  test('the field, the select and Close carry F3 names and the four options in order', () => {
    const { el } = makeBar();
    const input = el['search-input'];
    assert.equal(input.tagName, 'INPUT');
    assert.equal(input.type, 'search');
    assert.equal(input.getAttribute('aria-label'), 'Search tasks');
    // Changes on purpose in v1.4.0: the placeholder says events too; the spoken name stays `Search tasks` (nine locators and the menu item name it).
    assert.equal(input.getAttribute('placeholder'), 'Search tasks and events\u2026');
    const select = el['sort-select'];
    assert.equal(select.tagName, 'SELECT');
    assert.equal(select.className, 'mp-select');
    assert.equal(select.getAttribute('aria-label'), 'Sort');
    assert.deepEqual(select.children.map((o) => [o.value, o.textContent]), [
      ['manual', 'Manual order'], ['dueAsc', 'Due date, soonest first'], ['dueDesc', 'Due date, latest first'], ['title', 'Title A\u2013Z'],
    ]);
    assert.deepEqual(SORT_OPTIONS.map((o) => o.value), ['manual', 'dueAsc', 'dueDesc', 'title']);
    const close = el['search-close'];
    assert.equal(close.tagName, 'BUTTON');
    assert.equal(close.type, 'button');
    assert.equal(close.className, 'ghost-btn small');
    assert.equal(close.textContent, 'Close');
  });
});

describe('createSearchBar: open at load (B27)', () => {
  test('a stored or seeded sort that is not manual opens the bar with the select showing it and focuses nothing', () => {
    for (const sort of ['dueAsc', 'dueDesc', 'title']) {
      const { doc, el, bar } = makeBar(sort);
      assert.equal(el['search-bar'].hidden, false, sort);
      assert.equal(el['sort-select'].value, sort);
      assert.deepEqual({ ...bar.state() }, { open: true, query: '', type: 'all', sort });
      assert.deepEqual(doc.focusLog, []);
    }
  });
});

describe('createSearchBar: the query', () => {
  test('every input event calls onQuery at once with the trimmed text, no debounce; whitespace is an empty query', () => {
    const { el, queries, bar } = makeBar();
    const input = el['search-input'];
    for (const [typed, want] of [['b', 'b'], ['bu', 'bu'], ['  buy milk  ', 'buy milk'], ['   ', ''], ['(', '(']]) {
      input.value = typed;
      input.fire('input');
      assert.equal(queries.at(-1), want);
      assert.equal(bar.state().query, want);
    }
    assert.equal(queries.length, 5);
  });
});

describe('createSearchBar: open', () => {
  test('open("search") shows the bar, focuses the field and selects its text; open("sort") focuses the select; both leave the sort alone', () => {
    const { doc, el, bar, c } = makeBar();
    bar.open('search');
    assert.equal(el['search-bar'].hidden, false);
    assert.equal(bar.state().open, true);
    assert.equal(doc.activeElement, el['search-input']);
    assert.equal(el['search-input'].selectedCount, 1);
    bar.open('sort');
    assert.equal(doc.activeElement, el['sort-select']);
    bar.open();
    assert.equal(doc.activeElement, el['search-input'], 'the default focus is the field');
    assert.deepEqual(c.changes, []);
  });

  test('a bad focus is a TypeError and opens nothing', () => {
    const { el, bar } = makeBar();
    assert.match(problem(() => bar.open('menu')), /^createSearchBar: open: focus/);
    assert.equal(el['search-bar'].hidden, true);
  });
});

describe('createSearchBar: the sort select', () => {
  test('a choice in the select calls change with the value and nothing else; a failed result shows SORT_NOT_SAVED as an error toast, a good one none', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const { doc, el, c } = makeBar();
      for (const status of ['saved', 'unchanged', 'page-only']) {
        c.result = { status };
        el['sort-select'].value = 'title';
        el['sort-select'].fire('change');
        await flush();
      }
      assert.deepEqual(c.changes, ['title', 'title', 'title']);
      assert.equal(doc.host.children.length, 0, 'no toast for a good result');
      c.result = { status: 'failed', cause: 'full' };
      el['sort-select'].value = 'dueDesc';
      el['sort-select'].fire('change');
      await flush();
      assert.equal(doc.host.children.length, 1);
      assert.equal(doc.host.children[0].className, 'toast toast-error');
      assert.equal(doc.host.children[0].textContent, SORT_NOT_SAVED);
      mock.timers.tick(10000);
    } finally {
      mock.timers.reset();
    }
  });

  test('a throw of the control is rethrown from a timer, not into the event', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const { el, c } = makeBar();
      c.change = () => { throw new TypeError('change: boom'); };
      el['sort-select'].value = 'title';
      el['sort-select'].fire('change');
      assert.throws(() => mock.timers.tick(1), /change: boom/);
    } finally {
      mock.timers.reset();
    }
  });

  test('the select follows the control at all times (B27), the bar open or closed', () => {
    const { el, c } = makeBar('manual');
    c.follow('dueAsc');
    assert.equal(el['sort-select'].value, 'dueAsc');
    c.follow('manual');
    assert.equal(el['sort-select'].value, 'manual');
  });
});

describe('createSearchBar: a followed change', () => {
  test('to a non-manual sort while hidden opens the bar and focuses nothing', () => {
    const { doc, el, bar, c } = makeBar('manual');
    c.follow('title');
    assert.equal(el['search-bar'].hidden, false);
    assert.equal(el['sort-select'].value, 'title');
    assert.equal(bar.state().open, true);
    assert.deepEqual(doc.focusLog, []);
  });

  test('to manual leaves the bar as it is, open or closed', () => {
    const open = makeBar('dueAsc');
    open.c.follow('manual');
    assert.equal(open.el['search-bar'].hidden, false, 'an open bar stays open');
    const closed = makeBar('manual');
    closed.c.follow('manual');
    assert.equal(closed.el['search-bar'].hidden, true);
  });
});

describe('createSearchBar: Close', () => {
  test('clears the query (onQuery with the empty text), returns a non-manual sort to manual through the control, and hides the bar', () => {
    const { el, bar, c, queries } = makeBar('dueAsc');
    el['search-input'].value = 'milk';
    el['search-input'].fire('input');
    el['search-close'].fire('click');
    assert.equal(queries.at(-1), '');
    assert.equal(el['search-input'].value, '');
    assert.deepEqual(c.changes, ['manual']);
    assert.equal(el['sort-select'].value, 'manual');
    assert.equal(el['search-bar'].hidden, true);
    assert.deepEqual({ ...bar.state() }, { open: false, query: '', type: 'all', sort: 'manual' });
  });

  test('with the sort already manual it calls change not at all, and with no query it calls onQuery not at all', () => {
    const { el, bar, c, queries } = makeBar('manual');
    bar.open('search');
    el['search-close'].fire('click');
    assert.deepEqual(c.changes, []);
    assert.deepEqual(queries, []);
    assert.equal(el['search-bar'].hidden, true);
    // a second Close does the same
    bar.close();
    assert.deepEqual(c.changes, []);
  });

  test('a failed save of the return to manual shows the toast', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const { doc, el, c } = makeBar('title');
      c.result = { status: 'failed', cause: 'full' };
      el['search-close'].fire('click');
      await flush();
      assert.equal(doc.host.children.length, 1);
      assert.equal(doc.host.children[0].textContent, SORT_NOT_SAVED);
      mock.timers.tick(10000);
    } finally {
      mock.timers.reset();
    }
  });

  test('the focus goes to the toolbar\u2019s \u22ef button when it was inside the bar, and is left alone when it was elsewhere', () => {
    const a = makeBar('dueAsc');
    a.el['search-close'].focus();
    a.doc.focusLog.length = 0;
    a.el['search-close'].fire('click');
    assert.deepEqual(a.doc.focusLog, ['more-button']);
    const b = makeBar('dueAsc');
    b.doc.activeElement = b.el['more-button'];
    b.el['search-close'].fire('click');
    assert.deepEqual(b.doc.focusLog, []);
  });

  test('v1.4.3: an open with from (the Search button) gets the focus back on Close; an open without it, a hidden opener and an opener out of the page fall back to ⋯', () => {
    const search = (doc) => {
      const b = doc.createElement('button');
      b.id = 'search-button';
      doc.root.children[0].append(b);
      return b;
    };
    const a = makeBar('manual');
    const from = search(a.doc);
    a.bar.open('search', { from });
    assert.equal(a.doc.activeElement, a.el['search-input']);
    a.doc.focusLog.length = 0;
    a.el['search-close'].fire('click');
    assert.deepEqual(a.doc.focusLog, ['search-button'], 'the opener, not ⋯');
    // the opener is forgotten by Close: an open from the menu (no from) goes to ⋯
    a.bar.open('search');
    a.doc.focusLog.length = 0;
    a.el['search-close'].fire('click');
    assert.deepEqual(a.doc.focusLog, ['more-button']);
    // a bar opened by a followed change (no open call) after a Close that used an opener does not go back to that opener
    const f = makeBar('manual');
    f.bar.open('search', { from: search(f.doc) });
    f.el['search-close'].fire('click');
    f.c.follow('title');
    assert.equal(f.el['search-bar'].hidden, false);
    f.el['search-close'].focus();
    f.doc.focusLog.length = 0;
    f.el['search-close'].fire('click');
    assert.deepEqual(f.doc.focusLog, ['more-button'], 'the opener was forgotten at the first Close');
    // a later open without from replaces the remembered opener
    const b = makeBar('manual');
    b.bar.open('search', { from: search(b.doc) });
    b.bar.open('sort');
    b.doc.focusLog.length = 0;
    b.el['search-close'].fire('click');
    assert.deepEqual(b.doc.focusLog, ['more-button']);
    // the Search button switched off meanwhile (hidden): ⋯
    const c = makeBar('manual');
    const hiddenFrom = search(c.doc);
    c.bar.open('search', { from: hiddenFrom });
    hiddenFrom.hidden = true;
    c.doc.focusLog.length = 0;
    c.el['search-close'].fire('click');
    assert.deepEqual(c.doc.focusLog, ['more-button']);
    // out of the page (isConnected false): ⋯
    const d = makeBar('manual');
    const gone = search(d.doc);
    gone.isConnected = false;
    d.bar.open('search', { from: gone });
    d.doc.focusLog.length = 0;
    d.el['search-close'].fire('click');
    assert.deepEqual(d.doc.focusLog, ['more-button']);
  });

  test('v1.4.3: the opener gets the focus only when it was inside the bar; a bad from or options is a TypeError and opens nothing', () => {
    const { doc, el, bar } = makeBar('manual');
    const from = doc.createElement('button');
    from.id = 'search-button';
    doc.root.children[0].append(from);
    bar.open('search', { from });
    doc.activeElement = el['more-button'];
    doc.focusLog.length = 0;
    el['search-close'].fire('click');
    assert.deepEqual(doc.focusLog, [], 'the focus was elsewhere: left alone');
    for (const bad of [{ from: 'x' }, { from: {} }, { from: 3 }]) assert.match(problem(() => bar.open('search', bad)), /^createSearchBar: open: from/);
    assert.match(problem(() => bar.open('search', null)), /^createSearchBar: open: options/);
    assert.match(problem(() => bar.open('search', 'x')), /^createSearchBar: open: options/);
    assert.equal(el['search-bar'].hidden, true, 'the failed calls opened nothing');
    bar.open('search', { from: null });
    bar.open('search', {});
  });

  test('after Close the bar opens again with open()', () => {
    const { el, bar } = makeBar('dueAsc');
    bar.close();
    bar.open('search');
    assert.equal(el['search-bar'].hidden, false);
    assert.equal(bar.state().open, true);
  });
});

// ---------- the two together over the real control ----------

describe('the bar over the real sort control', () => {
  test('a stored sort opens the bar at load; Close writes manual once through the store; nothing was written before', async () => {
    const world = fakeLocal({ [KEYS.settings]: '{"sort":"dueAsc"}' });
    const control = createSortControl({ local: world.local });
    const store = fakeStore(world);
    control.connect(store);
    const doc = fakeDoc();
    const bar = createSearchBar(doc, { sort: control, filter: createFilterControl({ local: world.local }), onQuery() {} });
    assert.equal(bar.state().open, true);
    assert.equal(bar.state().sort, 'dueAsc');
    assert.deepEqual(store.calls, []);
    bar.close();
    await flush();
    assert.deepEqual(store.calls.map((c) => c.key), [KEYS.settings]);
    assert.deepEqual(settingsOf(world), { sort: 'manual' });
    assert.equal(control.state().sort, 'manual');
    assert.equal(bar.state().sort, 'manual');
    assert.equal(world.data.get('hw.sort'), undefined);
  });

  test('a classic hw.sort change while the bar is hidden opens it with the sort selected', () => {
    const world = fakeLocal();
    const control = createSortControl({ local: world.local });
    const doc = fakeDoc();
    const bar = createSearchBar(doc, { sort: control, filter: createFilterControl({ local: world.local }), onQuery() {} });
    assert.equal(bar.state().open, false);
    world.data.set('hw.sort', 'title');
    world.emit({ key: 'hw.sort' });
    assert.equal(bar.state().open, true);
    assert.equal(bar.state().sort, 'title');
    assert.deepEqual(doc.focusLog, []);
  });
});

// ---------- the type filter (v1.4.0, item 11) ----------

const filterMake = (initial = {}, { connect = true } = {}) => {
  const world = fakeLocal(initial);
  const control = createFilterControl({ local: world.local });
  const store = fakeStore(world);
  if (connect) control.connect(store);
  const heard = [];
  control.onChange((s) => heard.push(s));
  return { world, control, store, heard };
};

describe('createFilterControl: arguments', () => {
  test('a missing options or a local without get and onChange is a TypeError naming the function; connect, onChange and change check theirs', () => {
    assert.throws(() => createFilterControl(), (e) => e instanceof TypeError && /^createFilterControl: options/.test(e.message));
    assert.throws(() => createFilterControl({}), (e) => e instanceof TypeError && /createFilterControl: local/.test(e.message));
    const { control } = filterMake();
    assert.throws(() => control.connect({}), (e) => e instanceof TypeError && /^connect:/.test(e.message));
    assert.throws(() => control.onChange(1), (e) => e instanceof TypeError && /^onChange:/.test(e.message));
    for (const bad of ['', 'Events', 'event', 'toString', '__proto__', null, undefined, 3, {}]) {
      assert.throws(() => control.change(bad), (e) => e instanceof TypeError && /^change: type must be one of/.test(e.message) && !e.message.includes('toString') && !e.message.includes('__proto__'));
    }
    assert.equal(control.state().type, 'all', 'a bad change changes nothing');
  });
});

describe('createFilterControl: reading', () => {
  test('nothing stored: all, not stored, frozen; a stored type is shown; an unknown stored value shows all and is not stored', () => {
    const a = filterMake();
    assert.deepEqual({ ...a.control.state() }, { type: 'all', stored: false, source: 'stored' });
    assert.ok(Object.isFrozen(a.control.state()) && Object.isFrozen(a.control));
    for (const t of FILTER_TYPES) {
      assert.deepEqual({ ...filterMake({ [KEYS.settings]: JSON.stringify({ filterType: t }) }).control.state() }, { type: t, stored: true, source: 'stored' });
    }
    assert.deepEqual({ ...filterMake({ [KEYS.settings]: '{"filterType":"bogus"}' }).control.state() }, { type: 'all', stored: false, source: 'stored' });
    assert.deepEqual({ ...filterMake({ [KEYS.settings]: '{nope' }).control.state() }, { type: 'all', stored: false, source: 'stored' }, 'an unreadable key counts as absent');
  });

  test('nothing is written at creation, at refresh or on an event of any key (and no hw.sort seed is read)', () => {
    const { world, control, store } = filterMake({ [KEYS.settings]: '{"filterType":"events"}', 'hw.sort': 'dueAsc' });
    control.refresh();
    for (const e of [{ key: KEYS.settings }, { key: 'hw.sort' }, { key: null }, {}, null]) world.emit(e);
    assert.deepEqual(world.writes, []);
    assert.deepEqual(store.calls, []);
    assert.equal(world.reads.includes('hw.sort'), false, 'the filter has no classic seed');
    assert.equal(JSON.parse(world.data.get(KEYS.settings)).filterType, 'events');
  });

  test('another tab storing mp.settings, and a key-less event, are followed; an unrelated key is not even read; the listeners hear only a shown change', () => {
    const { world, control, heard } = filterMake();
    world.data.set(KEYS.settings, '{"filterType":"events"}');
    world.emit({ key: KEYS.settings });
    assert.equal(control.state().type, 'events');
    assert.equal(heard.length, 1);
    world.emit({ key: KEYS.settings });
    assert.equal(heard.length, 1, 'nothing changed');
    world.data.set(KEYS.settings, '{"filterType":"tasks"}');
    world.emit({ key: null });
    assert.equal(control.state().type, 'tasks');
    const before = world.reads.length;
    world.data.set(KEYS.settings, '{"filterType":"all"}');
    world.emit({ key: 'hw.tasks' });
    assert.equal(world.reads.length, before);
    assert.equal(control.state().type, 'tasks');
  });
});

describe('createFilterControl: change', () => {
  test('writes only filterType of mp.settings through mutateKey named filterType; other and unknown fields (the sort too) are kept; hw.sort is never touched', async () => {
    const { world, control, store } = filterMake({ [KEYS.settings]: '{"x":{"a":1},"sort":"title"}', 'hw.sort': 'dueAsc' });
    assert.deepEqual(await control.change('events'), { status: 'saved' });
    assert.deepEqual(store.calls.map((c) => [c.key, c.opts]), [[KEYS.settings, { name: 'filterType' }]]);
    assert.deepEqual(JSON.parse(world.data.get(KEYS.settings)), { x: { a: 1 }, sort: 'title', filterType: 'events' });
    assert.equal(world.data.get('hw.sort'), 'dueAsc');
    assert.deepEqual(world.writes, []);
    assert.deepEqual({ ...control.state() }, { type: 'events', stored: true, source: 'stored' });
  });

  test('what is shown is unchanged: all over an absent key writes nothing; the same stored type again is unchanged; a stored unknown value is overwritten only by a pick', async () => {
    const a = filterMake();
    assert.deepEqual(await a.control.change('all'), { status: 'unchanged' });
    assert.equal(a.world.data.has(KEYS.settings), false);
    assert.deepEqual(await a.control.change('tasks'), { status: 'saved' });
    assert.deepEqual(await a.control.change('tasks'), { status: 'unchanged' });
    const b = filterMake({ [KEYS.settings]: '{"filterType":"bogus"}' });
    assert.deepEqual(await b.control.change('all'), { status: 'unchanged' }, 'an unknown value shows all, so choosing all is not a write');
    assert.equal(JSON.parse(b.world.data.get(KEYS.settings)).filterType, 'bogus');
  });

  test('the page shows the new type at once (source page), the listeners hear it, and the saved result re-reads storage', async () => {
    const { control, store, heard } = filterMake();
    const g = gate();
    store.gate = g.p;
    const p = control.change('events');
    assert.deepEqual({ ...control.state() }, { type: 'events', stored: false, source: 'page' });
    assert.deepEqual(heard.map((s) => [s.type, s.source]), [['events', 'page']]);
    g.release();
    assert.deepEqual(await p, { status: 'saved' });
    assert.deepEqual({ ...control.state() }, { type: 'events', stored: true, source: 'stored' });
  });

  test('not connected: page-only, nothing written, the page still shows the choice', async () => {
    const { world, control } = filterMake({}, { connect: false });
    assert.deepEqual(await control.change('tasks'), { status: 'page-only' });
    assert.equal(control.state().type, 'tasks');
    assert.equal(world.data.size, 0);
  });

  test('every store result maps to a status, a throw or an odd shape is failed unexpected, and an unreadable mp.settings is refused malformed with nothing written', async () => {
    const table = [
      [{ status: 'written' }, { status: 'saved' }],
      [{ status: 'noop' }, { status: 'unchanged' }],
      [{ status: 'refused', reason: 'read-only' }, { status: 'failed', cause: 'read-only' }],
      [{ status: 'failed', cause: 'full' }, { status: 'failed', cause: 'full' }],
      [{ status: 'failed' }, { status: 'failed', cause: 'unexpected' }],
      [() => null, { status: 'failed', cause: 'unexpected' }],
      [() => { throw new Error('boom'); }, { status: 'failed', cause: 'unexpected' }],
      [new Error('rejected'), { status: 'failed', cause: 'unexpected' }],
    ];
    for (const [force, want] of table) {
      const { control, store } = filterMake();
      store.force = force;
      assert.deepEqual(await control.change('events'), want, String(force));
    }
    const { world, control } = filterMake({ [KEYS.settings]: '{nope' });
    assert.deepEqual(await control.change('events'), { status: 'failed', cause: 'malformed' });
    assert.equal(world.data.get(KEYS.settings), '{nope');
    assert.equal(control.state().type, 'events', 'a failed save leaves the page value shown');
  });

  test('an event during a save is applied when the save settles, so the select never jumps back', async () => {
    const { world, control, store } = filterMake();
    const g = gate();
    store.gate = g.p;
    const p = control.change('events');
    world.data.set(KEYS.settings, '{"filterType":"tasks"}');
    world.emit({ key: KEYS.settings });
    assert.equal(control.state().type, 'events', 'the event is held while the save waits');
    store.force = { status: 'failed', cause: 'lock-wait' };
    g.release();
    await p;
    assert.equal(control.state().type, 'tasks');
    assert.equal(control.state().source, 'stored');
  });
});

describe('createSearchBar: the type select', () => {
  test('F3\'s #typeSel: aria-label Filter by type, All types / Tasks / Events, between the field and the sort select', () => {
    const { el } = makeBar();
    const select = el['type-select'];
    assert.equal(select.tagName, 'SELECT');
    assert.equal(select.className, 'mp-select');
    assert.equal(select.getAttribute('aria-label'), 'Filter by type');
    assert.deepEqual(select.children.map((o) => [o.value, o.textContent]), [['all', 'All types'], ['tasks', 'Tasks'], ['events', 'Events']]);
    assert.deepEqual(TYPE_OPTIONS.map((o) => o.value), FILTER_TYPES);
    assert.equal(el['search-input'].getAttribute('aria-label'), 'Search tasks', 'the spoken name of the field is unchanged');
  });

  test('a choice calls filter.change with the value and nothing else; a failed result shows FILTER_NOT_SAVED, a good one no toast; sort is untouched', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const { doc, el, c, f } = makeBar();
      for (const status of ['saved', 'unchanged', 'page-only']) {
        f.result = { status };
        el['type-select'].value = 'events';
        el['type-select'].fire('change');
        await flush();
      }
      assert.deepEqual(f.changes, ['events', 'events', 'events']);
      assert.deepEqual(c.changes, []);
      assert.equal(doc.host.children.length, 0);
      f.result = { status: 'failed', cause: 'full' };
      el['type-select'].value = 'tasks';
      el['type-select'].fire('change');
      await flush();
      assert.equal(doc.host.children.length, 1);
      assert.equal(doc.host.children[0].textContent, FILTER_NOT_SAVED);
      mock.timers.tick(10000);
    } finally {
      mock.timers.reset();
    }
  });

  test('open("type") shows the bar and focuses the type select, leaving the filter alone', () => {
    const { doc, el, bar, f } = makeBar();
    bar.open('type');
    assert.equal(el['search-bar'].hidden, false);
    assert.equal(doc.activeElement, el['type-select']);
    assert.deepEqual(f.changes, []);
  });

  test('a stored type that is not all opens the bar at load (a stored Events never hides tasks silently) and focuses nothing', () => {
    for (const type of ['tasks', 'events']) {
      const { doc, el, bar } = makeBar('manual', type);
      assert.equal(el['search-bar'].hidden, false, type);
      assert.equal(el['type-select'].value, type);
      assert.deepEqual({ ...bar.state() }, { open: true, query: '', type, sort: 'manual' });
      assert.deepEqual(doc.focusLog, []);
    }
  });

  test('a followed change to a non-all type while hidden opens the bar and focuses nothing; back to all leaves it as it is; the select follows at all times', () => {
    const { doc, el, bar, f } = makeBar();
    f.follow('events');
    assert.equal(el['search-bar'].hidden, false);
    assert.equal(el['type-select'].value, 'events');
    assert.deepEqual(doc.focusLog, []);
    f.follow('all');
    assert.equal(el['type-select'].value, 'all');
    assert.equal(bar.state().open, true, 'an open bar stays open');
    const closed = makeBar();
    closed.f.follow('all');
    assert.equal(closed.el['search-bar'].hidden, true);
  });

  test('Close returns the type to All types through the control, in addition to the query and the sort, and only when it differs', () => {
    const { el, bar, f, c, queries } = makeBar('dueAsc', 'events');
    el['search-input'].value = 'room';
    el['search-input'].fire('input');
    el['search-close'].fire('click');
    assert.deepEqual(f.changes, ['all']);
    assert.deepEqual(c.changes, ['manual']);
    assert.equal(queries.at(-1), '');
    assert.equal(el['type-select'].value, 'all');
    assert.deepEqual({ ...bar.state() }, { open: false, query: '', type: 'all', sort: 'manual' });
    const again = makeBar('manual', 'all');
    again.bar.open('search');
    again.el['search-close'].fire('click');
    assert.deepEqual(again.f.changes, [], 'already all: no change call');
  });

  test('a failed save of the return to All types shows the filter toast', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const { doc, el, f } = makeBar('manual', 'events');
      f.result = { status: 'failed', cause: 'full' };
      el['search-close'].fire('click');
      await flush();
      assert.equal(doc.host.children.length, 1);
      assert.equal(doc.host.children[0].textContent, FILTER_NOT_SAVED);
      mock.timers.tick(10000);
    } finally {
      mock.timers.reset();
    }
  });

  test('over the real controls: a stored events opens the bar at load with nothing written; Close writes all once through the store', async () => {
    const world = fakeLocal({ [KEYS.settings]: '{"filterType":"events"}' });
    const sort = createSortControl({ local: world.local });
    const filter = createFilterControl({ local: world.local });
    const store = fakeStore(world);
    sort.connect(store);
    filter.connect(store);
    const doc = fakeDoc();
    const bar = createSearchBar(doc, { sort, filter, onQuery() {} });
    assert.equal(bar.state().open, true);
    assert.equal(bar.state().type, 'events');
    assert.deepEqual(store.calls, [], 'nothing was written at load');
    bar.close();
    await flush();
    assert.deepEqual(store.calls.map((c) => [c.key, c.opts.name]), [[KEYS.settings, 'filterType']]);
    assert.equal(JSON.parse(world.data.get(KEYS.settings)).filterType, 'all');
    assert.equal(bar.state().type, 'all');
  });
});

// ---------- "Show date created" (v1.4.1, item 8) ----------

const createdMake = (initial = {}, { connect = true } = {}) => {
  const world = fakeLocal(initial);
  const control = createCreatedControl({ local: world.local });
  const store = fakeStore(world);
  if (connect) control.connect(store);
  const heard = [];
  control.onChange((s) => heard.push(s));
  return { world, control, store, heard };
};

describe('createCreatedControl: arguments', () => {
  test('a missing options or a local without get and onChange is a TypeError naming the function; connect, onChange and change check theirs', () => {
    assert.throws(() => createCreatedControl(), (e) => e instanceof TypeError && /^createCreatedControl: options/.test(e.message));
    assert.throws(() => createCreatedControl({}), (e) => e instanceof TypeError && /createCreatedControl: local/.test(e.message));
    const { control } = createdMake();
    assert.throws(() => control.connect({}), (e) => e instanceof TypeError && /^connect:/.test(e.message));
    assert.throws(() => control.onChange(1), (e) => e instanceof TypeError && /^onChange:/.test(e.message));
    for (const bad of ['true', 'yes', 1, 0, null, undefined, {}, []]) {
      assert.throws(() => control.change(bad), (e) => e instanceof TypeError && /^change: on must be a boolean/.test(e.message));
    }
    assert.equal(control.state().on, false, 'a bad change changes nothing');
  });
});

describe('createCreatedControl: reading', () => {
  test('nothing stored: off, not stored, frozen; a stored boolean is shown; a stored non-boolean shows off and is not stored', () => {
    const a = createdMake();
    assert.deepEqual({ ...a.control.state() }, { on: false, stored: false, source: 'stored' });
    assert.ok(Object.isFrozen(a.control.state()) && Object.isFrozen(a.control));
    assert.deepEqual({ ...createdMake({ [KEYS.settings]: '{"showCreated":true}' }).control.state() }, { on: true, stored: true, source: 'stored' });
    assert.deepEqual({ ...createdMake({ [KEYS.settings]: '{"showCreated":false}' }).control.state() }, { on: false, stored: true, source: 'stored' });
    for (const bad of ['"yes"', '1', '0', 'null', '[]', '{}', '"true"']) {
      assert.deepEqual({ ...createdMake({ [KEYS.settings]: `{"showCreated":${bad}}` }).control.state() }, { on: false, stored: false, source: 'stored' }, bad);
    }
    assert.deepEqual({ ...createdMake({ [KEYS.settings]: '{nope' }).control.state() }, { on: false, stored: false, source: 'stored' }, 'an unreadable key counts as absent');
  });

  test('every showCreated case of v2-perm-settings.json: a boolean shows, anything else is off with stored false', () => {
    const file = JSON.parse(readFileSync(new URL('../fixtures/v2-perm-settings.json', import.meta.url), 'utf8'));
    const cases = file.cases.filter((c) => typeof c.name === 'string' && c.name.startsWith('showCreated:'));
    assert.ok(cases.length >= 3, 'the fixture holds showCreated cases');
    for (const c of cases) {
      const raw = c.value;
      const state = createdMake({ [KEYS.settings]: JSON.stringify(raw) }).control.state();
      const boolean = typeof raw.showCreated === 'boolean';
      assert.deepEqual({ on: state.on, stored: state.stored }, { on: boolean ? raw.showCreated : false, stored: boolean }, c.name);
    }
  });

  test('nothing is written at creation, at refresh or on an event of any key (and no hw.sort seed is read)', () => {
    const { world, control, store } = createdMake({ [KEYS.settings]: '{"showCreated":true}', 'hw.sort': 'dueAsc' });
    control.refresh();
    for (const e of [{ key: KEYS.settings }, { key: 'hw.sort' }, { key: null }, {}, null]) world.emit(e);
    assert.deepEqual(world.writes, []);
    assert.deepEqual(store.calls, []);
    assert.equal(world.reads.includes('hw.sort'), false, 'no classic seed');
    assert.equal(JSON.parse(world.data.get(KEYS.settings)).showCreated, true);
  });

  test('another tab storing mp.settings is followed; an unrelated key is not even read; the listeners hear only a shown change', () => {
    const { world, control, heard } = createdMake();
    world.data.set(KEYS.settings, '{"showCreated":true}');
    world.emit({ key: KEYS.settings });
    assert.equal(control.state().on, true);
    assert.equal(heard.length, 1);
    world.emit({ key: KEYS.settings });
    assert.equal(heard.length, 1, 'nothing changed');
    const before = world.reads.length;
    world.data.set(KEYS.settings, '{"showCreated":false}');
    world.emit({ key: 'hw.tasks' });
    assert.equal(world.reads.length, before);
    assert.equal(control.state().on, true);
  });
});

describe('createCreatedControl: change', () => {
  test('writes only showCreated of mp.settings through mutateKey named showCreated; every other field is kept', async () => {
    const { world, control, store } = createdMake({ [KEYS.settings]: '{"x":{"a":1},"sort":"title","particles":{"on":false}}', 'hw.sort': 'dueAsc' });
    assert.deepEqual(await control.change(true), { status: 'saved' });
    assert.deepEqual(store.calls.map((c) => [c.key, c.opts]), [[KEYS.settings, { name: 'showCreated' }]]);
    assert.deepEqual(settingsOf(world), { x: { a: 1 }, sort: 'title', particles: { on: false }, showCreated: true });
    assert.equal(world.data.get('hw.sort'), 'dueAsc');
    assert.deepEqual(world.writes, []);
    assert.deepEqual({ ...control.state() }, { on: true, stored: true, source: 'stored' });
  });

  test('a first write adds only showCreated: no seeded sort or particle value is stored', async () => {
    const { world, control } = createdMake({ 'hw.sort': 'dueDesc', 'hw.particles': 'false' });
    await control.change(true);
    assert.deepEqual(settingsOf(world), { showCreated: true });
  });

  test('what is shown is unchanged: off over an absent key writes nothing; the same stored value again is unchanged; a stored non-boolean is overwritten only by turning it on', async () => {
    const a = createdMake();
    assert.deepEqual(await a.control.change(false), { status: 'unchanged' });
    assert.equal(a.world.data.has(KEYS.settings), false);
    assert.deepEqual(await a.control.change(true), { status: 'saved' });
    assert.deepEqual(await a.control.change(true), { status: 'unchanged' });
    assert.deepEqual(await a.control.change(false), { status: 'saved' });
    const b = createdMake({ [KEYS.settings]: '{"showCreated":"yes"}' });
    assert.deepEqual(await b.control.change(false), { status: 'unchanged' }, 'a non-boolean shows off, so off is not a write');
    assert.equal(settingsOf(b.world).showCreated, 'yes');
  });

  test('the page shows the new value at once (source page), the listeners hear it, and the saved result re-reads storage', async () => {
    const { control, store, heard } = createdMake();
    const g = gate();
    store.gate = g.p;
    const p = control.change(true);
    assert.deepEqual({ ...control.state() }, { on: true, stored: false, source: 'page' });
    assert.deepEqual(heard.map((s) => [s.on, s.source]), [[true, 'page']]);
    g.release();
    assert.deepEqual(await p, { status: 'saved' });
    assert.deepEqual({ ...control.state() }, { on: true, stored: true, source: 'stored' });
  });

  test('not connected: page-only, nothing written, the page still shows the choice', async () => {
    const { world, control } = createdMake({}, { connect: false });
    assert.deepEqual(await control.change(true), { status: 'page-only' });
    assert.equal(control.state().on, true);
    assert.equal(world.data.size, 0);
  });

  test('every store result maps to a status; a failed save leaves the page value shown, and an unreadable mp.settings is refused malformed with nothing written', async () => {
    const table = [
      [{ status: 'written' }, { status: 'saved' }],
      [{ status: 'noop' }, { status: 'unchanged' }],
      [{ status: 'refused', reason: 'read-only' }, { status: 'failed', cause: 'read-only' }],
      [{ status: 'failed', cause: 'full' }, { status: 'failed', cause: 'full' }],
      [() => null, { status: 'failed', cause: 'unexpected' }],
      [new Error('rejected'), { status: 'failed', cause: 'unexpected' }],
    ];
    for (const [force, want] of table) {
      const { control, store } = createdMake();
      store.force = force;
      assert.deepEqual(await control.change(true), want, String(force));
    }
    const { world, control } = createdMake({ [KEYS.settings]: '{nope' });
    assert.deepEqual(await control.change(true), { status: 'failed', cause: 'malformed' });
    assert.equal(world.data.get(KEYS.settings), '{nope');
    assert.equal(control.state().on, true, 'a failed save leaves the page value shown');
  });

  test('an event during a save is applied when the save settles, so the switch never jumps back', async () => {
    const { world, control, store } = createdMake();
    const g = gate();
    store.gate = g.p;
    const p = control.change(true);
    world.data.set(KEYS.settings, '{"showCreated":false}');
    world.emit({ key: KEYS.settings });
    assert.equal(control.state().on, true, 'the event is held while the save waits');
    store.force = { status: 'failed', cause: 'lock-wait' };
    g.release();
    await p;
    assert.equal(control.state().on, false);
    assert.equal(control.state().source, 'stored');
  });

  test('FX11-2: two quick changes and the store\'s same-tab change after write 1 lands: refreshFromStore waits for the saves, the page keeps the last pick, and a failed write 2 keeps it', async () => {
    const world = fakeLocal();
    const control = createCreatedControl({ local: world.local });
    const gates = [gate(), gate()];
    const results = [{ status: 'written' }, { status: 'failed', cause: 'lock-wait' }];
    let n = 0;
    control.connect({
      mutateKey: async () => {
        const i = n; n += 1;
        await gates[i].p;
        if (i === 0) world.data.set(KEYS.settings, '{"showCreated":true}'); // write 1 lands in storage
        return results[i];
      },
    });
    const heard = [];
    control.onChange((s) => heard.push(s.on));
    const p1 = control.change(true);
    const p2 = control.change(false);
    assert.equal(control.state().on, false, 'the page shows the last pick at once');
    gates[0].release();
    await p1;
    control.refreshFromStore(); // the store\'s `change` of write 1, while write 2 is still in flight
    assert.equal(control.state().on, false, 'write 1 landing does not put its value back');
    assert.deepEqual(heard, [true, false], 'the listeners never heard the stored true');
    gates[1].release();
    assert.deepEqual(await p2, { status: 'failed', cause: 'lock-wait' });
    assert.equal(control.state().on, false, 'a failed write 2 keeps the page value, not the stored true');
    assert.deepEqual(heard, [true, false]);
    // idle: the call reads storage (an import in this tab)
    control.refreshFromStore();
    assert.deepEqual({ ...control.state() }, { on: true, stored: true, source: 'stored' });
  });

  test('FX11-2: main.js\' same-tab mp.settings hook goes through refreshFromStore, never refresh() raw', () => {
    const main = readFileSync(new URL('../../src/main.js', import.meta.url), 'utf8');
    // Changes on purpose in v1.4.3: the hook is one loop over the two setting controls that are not the sort and the filter (Show date created, toolbar Search).
    assert.match(main, /for \(const control of \[S\.created, S\.search\]\) \{[\s\S]*?control\.refreshFromStore\(\)/);
    assert.equal(/S\.(created|search)\.refresh\(\)/.test(main), false, 'only lookAgain\'s optional-chained calls (a bf-cache return is no save) may call refresh');
    assert.match(main, /S\.search\?\.refresh\(\)/, 'lookAgain re-reads the Search setting too');
  });

  test('CREATED_NOT_SAVED is the sentence of the brief', () => {
    assert.equal(CREATED_NOT_SAVED, "Couldn't save “Show date created”, so it shows on this page only.");
  });
});

// ---------- the toolbar Search setting (v1.4.3, item 8) ----------

const searchMake = (initial = {}, { connect = true } = {}) => {
  const world = fakeLocal(initial);
  const control = createToolbarSearchControl({ local: world.local });
  const store = fakeStore(world);
  if (connect) control.connect(store);
  const heard = [];
  control.onChange((s) => heard.push(s));
  return { world, control, store, heard };
};

describe('createToolbarSearchControl: arguments and reading', () => {
  test('a missing options or a local without get and onChange is a TypeError naming the function; change checks its boolean', () => {
    assert.throws(() => createToolbarSearchControl(), (e) => e instanceof TypeError && /^createToolbarSearchControl: options/.test(e.message));
    assert.throws(() => createToolbarSearchControl({}), (e) => e instanceof TypeError && /createToolbarSearchControl: local/.test(e.message));
    const { control } = searchMake();
    for (const bad of ['true', 'yes', 1, 0, null, undefined, {}, []]) {
      assert.throws(() => control.change(bad), (e) => e instanceof TypeError && /^change: on must be a boolean/.test(e.message));
    }
    assert.equal(control.state().on, false, 'a bad change changes nothing');
  });

  test('nothing stored: off, not stored, frozen; a stored boolean is shown; a stored non-boolean shows off and is not stored; showCreated is another field', () => {
    const a = searchMake();
    assert.deepEqual({ ...a.control.state() }, { on: false, stored: false, source: 'stored' });
    assert.ok(Object.isFrozen(a.control.state()) && Object.isFrozen(a.control));
    assert.deepEqual({ ...searchMake({ [KEYS.settings]: '{"toolbarSearch":true}' }).control.state() }, { on: true, stored: true, source: 'stored' });
    assert.deepEqual({ ...searchMake({ [KEYS.settings]: '{"toolbarSearch":false}' }).control.state() }, { on: false, stored: true, source: 'stored' });
    for (const bad of ['"yes"', '1', '0', 'null', '[]', '{}', '"true"']) {
      assert.deepEqual({ ...searchMake({ [KEYS.settings]: `{"toolbarSearch":${bad}}` }).control.state() }, { on: false, stored: false, source: 'stored' }, bad);
    }
    assert.deepEqual({ ...searchMake({ [KEYS.settings]: '{"showCreated":true}' }).control.state() }, { on: false, stored: false, source: 'stored' });
    assert.deepEqual({ ...searchMake({ [KEYS.settings]: '{nope' }).control.state() }, { on: false, stored: false, source: 'stored' }, 'an unreadable key counts as absent');
  });

  test('every toolbarSearch case of v2-perm-settings.json: a boolean shows, anything else is off with stored false', () => {
    const file = JSON.parse(readFileSync(new URL('../fixtures/v2-perm-settings.json', import.meta.url), 'utf8'));
    const cases = file.cases.filter((c) => typeof c.name === 'string' && c.name.startsWith('toolbarSearch:'));
    assert.ok(cases.length >= 1, 'the fixture holds toolbarSearch cases');
    for (const c of cases) {
      const raw = c.value;
      const state = searchMake({ [KEYS.settings]: JSON.stringify(raw) }).control.state();
      const boolean = typeof raw.toolbarSearch === 'boolean';
      assert.deepEqual({ on: state.on, stored: state.stored }, { on: boolean ? raw.toolbarSearch : false, stored: boolean }, c.name);
    }
  });

  test('nothing is written at creation, at refresh or on an event of any key', () => {
    const { world, control, store } = searchMake({ [KEYS.settings]: '{"toolbarSearch":true}', 'hw.sort': 'dueAsc' });
    control.refresh();
    control.refreshFromStore();
    for (const e of [{ key: KEYS.settings }, { key: 'hw.sort' }, { key: null }, {}, null]) world.emit(e);
    assert.deepEqual(world.writes, []);
    assert.deepEqual(store.calls, []);
    assert.equal(JSON.parse(world.data.get(KEYS.settings)).toolbarSearch, true);
  });

  test('another tab storing mp.settings is followed; an unrelated key is not even read; the listeners hear only a shown change', () => {
    const { world, control, heard } = searchMake();
    world.data.set(KEYS.settings, '{"toolbarSearch":true}');
    world.emit({ key: KEYS.settings });
    assert.equal(control.state().on, true);
    assert.equal(heard.length, 1);
    world.emit({ key: KEYS.settings });
    assert.equal(heard.length, 1, 'nothing changed');
    const before = world.reads.length;
    world.data.set(KEYS.settings, '{"toolbarSearch":false}');
    world.emit({ key: 'hw.tasks' });
    assert.equal(world.reads.length, before);
    assert.equal(control.state().on, true);
  });
});

describe('createToolbarSearchControl: change', () => {
  test('writes only toolbarSearch of mp.settings through mutateKey named toolbarSearch; every other field (showCreated too) is kept', async () => {
    const { world, control, store } = searchMake({ [KEYS.settings]: '{"x":{"a":1},"sort":"title","showCreated":true,"particles":{"on":false}}', 'hw.sort': 'dueAsc' });
    assert.deepEqual(await control.change(true), { status: 'saved' });
    assert.deepEqual(store.calls.map((c) => [c.key, c.opts]), [[KEYS.settings, { name: 'toolbarSearch' }]]);
    assert.deepEqual(settingsOf(world), { x: { a: 1 }, sort: 'title', showCreated: true, particles: { on: false }, toolbarSearch: true });
    assert.equal(world.data.get('hw.sort'), 'dueAsc');
    assert.deepEqual(world.writes, []);
    assert.deepEqual({ ...control.state() }, { on: true, stored: true, source: 'stored' });
  });

  test('a first write adds only toolbarSearch: no seeded sort or particle value is stored', async () => {
    const { world, control } = searchMake({ 'hw.sort': 'dueDesc', 'hw.particles': 'false' });
    await control.change(true);
    assert.deepEqual(settingsOf(world), { toolbarSearch: true });
  });

  test('what is shown is unchanged: off over an absent key writes nothing; the same stored value again is unchanged; a stored non-boolean is overwritten only by turning it on', async () => {
    const a = searchMake();
    assert.deepEqual(await a.control.change(false), { status: 'unchanged' });
    assert.equal(a.world.data.has(KEYS.settings), false);
    assert.deepEqual(await a.control.change(true), { status: 'saved' });
    assert.deepEqual(await a.control.change(true), { status: 'unchanged' });
    assert.deepEqual(await a.control.change(false), { status: 'saved' });
    const b = searchMake({ [KEYS.settings]: '{"toolbarSearch":"yes"}' });
    assert.deepEqual(await b.control.change(false), { status: 'unchanged' }, 'a non-boolean shows off, so off is not a write');
    assert.equal(settingsOf(b.world).toolbarSearch, 'yes');
  });

  test('the page shows the new value at once (source page), the listeners hear it, and the saved result re-reads storage', async () => {
    const { control, store, heard } = searchMake();
    const g = gate();
    store.gate = g.p;
    const p = control.change(true);
    assert.deepEqual({ ...control.state() }, { on: true, stored: false, source: 'page' });
    assert.deepEqual(heard.map((s) => [s.on, s.source]), [[true, 'page']]);
    g.release();
    assert.deepEqual(await p, { status: 'saved' });
    assert.deepEqual({ ...control.state() }, { on: true, stored: true, source: 'stored' });
  });

  test('not connected: page-only, nothing written, the page still shows the choice', async () => {
    const { world, control } = searchMake({}, { connect: false });
    assert.deepEqual(await control.change(true), { status: 'page-only' });
    assert.equal(control.state().on, true);
    assert.equal(world.data.size, 0);
  });

  test('every store result maps to a status; a failed save leaves the page value shown, and an unreadable mp.settings is refused malformed with nothing written', async () => {
    const table = [
      [{ status: 'written' }, { status: 'saved' }],
      [{ status: 'noop' }, { status: 'unchanged' }],
      [{ status: 'refused', reason: 'read-only' }, { status: 'failed', cause: 'read-only' }],
      [{ status: 'failed', cause: 'full' }, { status: 'failed', cause: 'full' }],
      [() => null, { status: 'failed', cause: 'unexpected' }],
      [new Error('rejected'), { status: 'failed', cause: 'unexpected' }],
    ];
    for (const [force, want] of table) {
      const { control, store } = searchMake();
      store.force = force;
      assert.deepEqual(await control.change(true), want, String(force));
    }
    const { world, control } = searchMake({ [KEYS.settings]: '{nope' });
    assert.deepEqual(await control.change(true), { status: 'failed', cause: 'malformed' });
    assert.equal(world.data.get(KEYS.settings), '{nope');
    assert.equal(control.state().on, true, 'a failed save leaves the page value shown');
  });

  test('an event during a save is applied when the save settles, so the switch never jumps back', async () => {
    const { world, control, store } = searchMake();
    const g = gate();
    store.gate = g.p;
    const p = control.change(true);
    world.data.set(KEYS.settings, '{"toolbarSearch":false}');
    world.emit({ key: KEYS.settings });
    assert.equal(control.state().on, true, 'the event is held while the save waits');
    store.force = { status: 'failed', cause: 'lock-wait' };
    g.release();
    await p;
    assert.equal(control.state().on, false);
    assert.equal(control.state().source, 'stored');
  });

  test('refreshFromStore waits while a save is in flight (the store\'s change of its own write must not put an earlier pick back) and reads storage when idle', async () => {
    const world = fakeLocal();
    const control = createToolbarSearchControl({ local: world.local });
    const g = gate();
    control.connect({
      mutateKey: async () => {
        await g.p;
        world.data.set(KEYS.settings, '{"toolbarSearch":true}');
        return { status: 'written' };
      },
    });
    const p = control.change(true);
    world.data.set(KEYS.settings, '{"toolbarSearch":false}'); // an older value read while the save waits
    control.refreshFromStore();
    assert.equal(control.state().on, true, 'in flight: nothing is read');
    g.release();
    await p;
    world.data.set(KEYS.settings, '{"toolbarSearch":false}'); // an import in this tab
    control.refreshFromStore();
    assert.equal(control.state().on, false);
  });

  test('SEARCH_NOT_SAVED names the switch and says the change applies to this page only', () => {
    assert.equal(SEARCH_NOT_SAVED, "Couldn't save “Search in the toolbar”, so it shows on this page only.");
  });
});

// ---------- the view (v1.5.0, item 2) ----------

const viewMake = (initial = {}, { connect = true } = {}) => {
  const world = fakeLocal(initial);
  const control = createViewControl({ local: world.local });
  const store = fakeStore(world);
  if (connect) control.connect(store);
  const heard = [];
  control.onChange((s) => heard.push(s));
  return { world, control, store, heard };
};

describe('createViewControl', () => {
  test('a missing options or local is a TypeError naming the function; change takes list or calendar and never names the value', () => {
    assert.throws(() => createViewControl(), (e) => e instanceof TypeError && /^createViewControl: options/.test(e.message));
    assert.throws(() => createViewControl({}), (e) => e instanceof TypeError && /createViewControl: local/.test(e.message));
    const { control } = viewMake();
    for (const bad of ['', 'week', 'List', 'bogus-view', null, undefined, 3, {}, ['list']]) {
      assert.throws(() => control.change(bad), (e) => e instanceof TypeError && /^change: view must be one of list, calendar/.test(e.message) && !e.message.includes('bogus'));
    }
    assert.equal(control.state().view, 'list', 'a bad change changes nothing');
  });

  test('nothing stored shows the list (not stored), a stored view is shown, an unknown one shows the list and stays as it is', () => {
    const a = viewMake();
    assert.deepEqual({ ...a.control.state() }, { view: 'list', stored: false, source: 'stored' });
    assert.ok(Object.isFrozen(a.control.state()) && Object.isFrozen(a.control));
    assert.deepEqual({ ...viewMake({ [KEYS.settings]: '{"view":"calendar"}' }).control.state() }, { view: 'calendar', stored: true, source: 'stored' });
    const b = viewMake({ [KEYS.settings]: '{"view":"agenda","calendarMode":"week"}' });
    assert.deepEqual({ ...b.control.state() }, { view: 'list', stored: false, source: 'stored' });
    assert.equal(b.world.data.get(KEYS.settings), '{"view":"agenda","calendarMode":"week"}');
    assert.equal(viewMake({ [KEYS.settings]: '{nope' }).control.state().view, 'list', 'an unreadable key counts as absent');
  });

  test('nothing is written at creation, at refresh or on an event of any key', () => {
    const { world, control, store } = viewMake({ [KEYS.settings]: '{"view":"calendar"}' });
    control.refresh();
    control.refreshFromStore();
    for (const e of [{ key: KEYS.settings }, { key: 'hw.tasks' }, { key: null }, {}, null]) world.emit(e);
    assert.deepEqual(world.writes, []);
    assert.deepEqual(store.calls, []);
  });

  test('a choice writes only view through mutateKey named view, keeping calendarMode and every other field; the shown view writes nothing', async () => {
    const { world, control, store, heard } = viewMake({ [KEYS.settings]: '{"calendarMode":"week","x":{"a":1},"sort":"title"}' });
    assert.deepEqual(await control.change('list'), { status: 'unchanged' });
    assert.deepEqual(await control.change('calendar'), { status: 'saved' });
    assert.deepEqual(store.calls.map((c) => [c.key, c.opts]).at(-1), [KEYS.settings, { name: 'view' }]);
    assert.deepEqual(settingsOf(world), { calendarMode: 'week', x: { a: 1 }, sort: 'title', view: 'calendar' });
    assert.deepEqual({ ...control.state() }, { view: 'calendar', stored: true, source: 'stored' });
    assert.deepEqual([heard.at(-1).view, heard.at(-1).source], ['calendar', 'stored'], 'the listeners hear the saved view');
    assert.deepEqual(await control.change('calendar'), { status: 'unchanged' });
    assert.deepEqual(world.writes, []);
  });

  test('another tab\'s view is followed by the control; a failed save keeps the page\'s view; not connected is page-only', async () => {
    const a = viewMake();
    a.world.data.set(KEYS.settings, '{"view":"calendar"}');
    a.world.emit({ key: KEYS.settings });
    assert.equal(a.control.state().view, 'calendar');
    const b = viewMake();
    b.store.force = { status: 'failed', cause: 'full' };
    assert.deepEqual(await b.control.change('calendar'), { status: 'failed', cause: 'full' });
    assert.equal(b.control.state().view, 'calendar');
    const c = viewMake({}, { connect: false });
    assert.deepEqual(await c.control.change('calendar'), { status: 'page-only' });
    assert.equal(c.world.data.size, 0);
  });

  test('VIEW_NOT_SAVED is the sentence of the brief', () => {
    assert.equal(VIEW_NOT_SAVED, "Couldn't save the view, so it applies to this page only.");
  });
});

// ---------- Month | Week (v1.5.1, item 1) ----------

const modeMake = (initial = {}, { connect = true } = {}) => {
  const world = fakeLocal(initial);
  const control = createCalendarModeControl({ local: world.local });
  const store = fakeStore(world);
  if (connect) control.connect(store);
  const heard = [];
  control.onChange((s) => heard.push(s));
  return { world, control, store, heard };
};

describe('createCalendarModeControl', () => {
  test('a missing options or local is a TypeError naming the function; change takes month or week and never names the value', () => {
    assert.throws(() => createCalendarModeControl(), (e) => e instanceof TypeError && /^createCalendarModeControl: options/.test(e.message));
    assert.throws(() => createCalendarModeControl({}), (e) => e instanceof TypeError && /createCalendarModeControl: local/.test(e.message));
    const { control } = modeMake();
    for (const bad of ['', 'year', 'Week', 'bogus-mode', null, undefined, 3, {}, ['week']]) {
      assert.throws(() => control.change(bad), (e) => e instanceof TypeError && /^change: mode must be one of month, week/.test(e.message) && !e.message.includes('bogus'));
    }
    assert.equal(control.state().mode, 'month', 'a bad change changes nothing');
  });

  test('nothing stored shows the month (not stored), a stored mode is shown, an unknown one shows the month and is not written at creation', () => {
    const a = modeMake();
    assert.deepEqual({ ...a.control.state() }, { mode: 'month', stored: false, source: 'stored' });
    assert.ok(Object.isFrozen(a.control.state()) && Object.isFrozen(a.control));
    assert.deepEqual({ ...modeMake({ [KEYS.settings]: '{"calendarMode":"week"}' }).control.state() }, { mode: 'week', stored: true, source: 'stored' });
    const b = modeMake({ [KEYS.settings]: '{"calendarMode":"year","view":"calendar"}' });
    assert.deepEqual({ ...b.control.state() }, { mode: 'month', stored: false, source: 'stored' });
    assert.equal(b.world.data.get(KEYS.settings), '{"calendarMode":"year","view":"calendar"}');
    assert.deepEqual(b.world.writes, []);
    assert.deepEqual(b.store.calls, []);
    assert.equal(modeMake({ [KEYS.settings]: '{nope' }).control.state().mode, 'month', 'an unreadable key counts as absent');
  });

  test('nothing is written at creation, at refresh or on an event of any key', () => {
    const { world, control, store } = modeMake({ [KEYS.settings]: '{"calendarMode":"week"}' });
    control.refresh();
    control.refreshFromStore();
    for (const e of [{ key: KEYS.settings }, { key: 'hw.tasks' }, { key: null }, {}, null]) world.emit(e);
    assert.deepEqual(world.writes, []);
    assert.deepEqual(store.calls, []);
  });

  test('a choice writes only calendarMode through mutateKey named calendarMode, keeping view and every other field; the shown mode writes nothing', async () => {
    const { world, control, store, heard } = modeMake({ [KEYS.settings]: '{"view":"calendar","x":{"a":1},"sort":"title"}' });
    assert.deepEqual(await control.change('month'), { status: 'unchanged' });
    assert.deepEqual(await control.change('week'), { status: 'saved' });
    assert.deepEqual(store.calls.map((c) => [c.key, c.opts]).at(-1), [KEYS.settings, { name: 'calendarMode' }]);
    assert.deepEqual(settingsOf(world), { view: 'calendar', x: { a: 1 }, sort: 'title', calendarMode: 'week' });
    assert.deepEqual({ ...control.state() }, { mode: 'week', stored: true, source: 'stored' });
    assert.deepEqual([heard.at(-1).mode, heard.at(-1).source], ['week', 'stored'], 'the listeners hear the saved mode');
    assert.deepEqual(await control.change('week'), { status: 'unchanged' });
    assert.deepEqual(world.writes, []);
  });

  test('another tab\'s mode is followed by the control; a failed save keeps the page\'s mode; not connected is page-only', async () => {
    const a = modeMake();
    a.world.data.set(KEYS.settings, '{"calendarMode":"week"}');
    a.world.emit({ key: KEYS.settings });
    assert.equal(a.control.state().mode, 'week');
    const b = modeMake();
    b.store.force = { status: 'failed', cause: 'full' };
    assert.deepEqual(await b.control.change('week'), { status: 'failed', cause: 'full' });
    assert.equal(b.control.state().mode, 'week');
    const c = modeMake({}, { connect: false });
    assert.deepEqual(await c.control.change('week'), { status: 'page-only' });
    assert.equal(c.world.data.size, 0);
  });

  test('MODE_NOT_SAVED is the sentence of the brief', () => {
    assert.equal(MODE_NOT_SAVED, "Couldn't save Month or Week, so it applies to this page only.");
  });
});
