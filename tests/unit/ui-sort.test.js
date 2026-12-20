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

import assert from 'node:assert/strict';
import { describe, mock, test } from 'node:test';
import { KEYS, readVerdict } from '../../src/core/schema.js';
import { SORT_OPTIONS, createSearchBar } from '../../src/ui/searchbar.js';
import { SORT_NOT_SAVED, createSortControl } from '../../src/ui/sort.js';

// ---------- fakes ----------

function fakeLocal(initial = {}) {
  const data = new Map(Object.entries(initial));
  const reads = [];
  const writes = [];
  let listener = null;
  const local = {
    get: (key) => {
      reads.push(key);
      if (local.throwOn === key) throw new Error('read failed');
      return data.has(key) ? data.get(key) : null;
    },
    set: (key) => { writes.push(key); throw new Error('the control must never write storage itself'); },
    remove: (key) => { writes.push(key); throw new Error('the control must never write storage itself'); },
    onChange: (fn) => { listener = fn; return () => { listener = null; }; },
    throwOn: null,
  };
  return { local, data, reads, writes, emit: (e) => listener?.(e) };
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
function makeBar(sort = 'manual') {
  const doc = fakeDoc();
  const fns = new Set();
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
  const bar = createSearchBar(doc, { sort: c, onQuery: (q) => queries.push(q) });
  const el = {};
  for (const e of doc.root.all((n) => n.id !== '')) el[e.id] = e;
  return { doc, c, bar, queries, el };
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
    assert.match(problem(() => createSearchBar(null, { sort: okSort, onQuery() {} })), /^createSearchBar: doc/);
    assert.match(problem(() => createSearchBar(doc, null)), /^createSearchBar: options/);
    assert.match(problem(() => createSearchBar(doc, { onQuery() {} })), /^createSearchBar: sort/);
    assert.match(problem(() => createSearchBar(doc, { sort: { state() {}, change() {} }, onQuery() {} })), /^createSearchBar: sort/);
    assert.match(problem(() => createSearchBar(doc, { sort: okSort })), /^createSearchBar: onQuery/);
    assert.match(problem(() => createSearchBar(doc, { sort: { ...okSort, state: () => ({ sort: 'secret-value' }) }, onQuery() {} })), /^createSearchBar: sort\.state/);
    assert.ok(!problem(() => createSearchBar(doc, { sort: { ...okSort, state: () => ({ sort: 'secret-value' }) }, onQuery() {} })).includes('secret-value'));
    const noToolbar = { ...doc, getElementById: () => null };
    assert.match(problem(() => createSearchBar(noToolbar, { sort: okSort, onQuery() {} })), /^createSearchBar: the page has no #toolbar/);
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
    assert.deepEqual(el['search-bar'].children.map((n) => n.id), ['search-input', 'sort-select', 'search-close']);
    assert.deepEqual({ ...bar.state() }, { open: false, query: '', sort: 'manual' });
    assert.ok(Object.isFrozen(bar));
  });

  test('the field, the select and Close carry F3 names and the four options in order', () => {
    const { el } = makeBar();
    const input = el['search-input'];
    assert.equal(input.tagName, 'INPUT');
    assert.equal(input.type, 'search');
    assert.equal(input.getAttribute('aria-label'), 'Search tasks');
    assert.equal(input.getAttribute('placeholder'), 'Search tasks\u2026');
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
      assert.deepEqual({ ...bar.state() }, { open: true, query: '', sort });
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
    assert.deepEqual({ ...bar.state() }, { open: false, query: '', sort: 'manual' });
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
    const bar = createSearchBar(doc, { sort: control, onQuery() {} });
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
    const bar = createSearchBar(doc, { sort: control, onQuery() {} });
    assert.equal(bar.state().open, false);
    world.data.set('hw.sort', 'title');
    world.emit({ key: 'hw.sort' });
    assert.equal(bar.state().open, true);
    assert.equal(bar.state().sort, 'title');
    assert.deepEqual(doc.focusLog, []);
  });
});
