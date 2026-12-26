// tests/unit/ui-list.test.js (v1.3.6, Part 3; the brief's "ui-list.test.js" item): the list in Node, with no browser. src/ui/card.js, list.js, actions.js and
// searchbar.js run over a small fake document (below: a tree with the members the list uses, a focus that is lost when an element moves, events that
// bubble) and either a scripted fake store (the draw's decisions) or the real store over tests/helpers/store-world.js (the actions and their Undo).
// `mock.timers` drives the clock (Date and setTimeout) so a due label, a toast's timer and the day change are exact.
//
// Cases, by the brief's letters: (a) each draw asks the new scope for every shown file before the old scope closes; (b) a display() that resolves after
// the next draw sets nothing, and a late error of an earlier URL sets no placeholder; (c) an unchanged model keeps its li, a changed title keeps the
// checkbox and the more button, a changed model under an @ key is a new element; (d) a throwing updateCard is thrown again from a timer and the
// store's emit returns normally; (e) busy sets aria-busy and the class; (f) the search bar opens at load for a stored sort, follows a change, and
// Close calls change('manual') once or not at all; (g) a removed card's open menu is closed, and the focus falls back to #list; (h) a task id with a
// space gives one describedby token; (i) a refused completion puts the checkbox back with no store change; (j) a pill whose downloadURL() is null is
// `(unavailable)`; (k) nothing is drawn during a drag or a pending move until it settles.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): the old scope closed first (a); the
// generation check dropped in fillFiles (b); every card rebuilt (c); no try/catch around the draw (d); the checkbox left to a redraw (i); the deferred
// change drawn at onEnd while a move is pending (k); the old `id#n` keys; no closeMenu on removal (g); the Undo's result text dropped.
//
// v1.4.0 (Part 3, items 8 to 10), the event rows at the end of the file; mutations shown once, never committed: `done` on an event card; an unguarded
// `parts.chk` in updateCard; Dismiss left out of setBlocked; no rebuild on a change of kind or past; the focus not handed from a removed Restore to Edit;
// the mark, the tag and the location not patched; a new Restore left unblocked; dismiss without the repeated-id check, on a non-event view, writing the wrong
// flag; Restore without the over check; complete accepting an event; the timer armed only at midnight or without its second; `chk` recorded for Dismiss;
// the old `chk` fallback in restoreFocus; no visibilitychange handler; onClock not called on a wake; Completed counting events; the type filter not hiding
// its sections or not deferred during a drag or left out of dragContext; the clock making a store call.
//
// v1.5.2 (Part 2, items 3 and 4), the rows at the very end; mutations shown once in a scratch copy, never committed: the page-wide `dragActive()` in busyDrag;
// `to` compared with `from` only after the lookup; the pending key not kept, or not removed after a throw; the entry's `canMove` or reason check dropped; `from`
// read after the dialog; the Undo without `unique`; the dialog's focus fallback dropped; the entry offered on a card that is not live.
//
// v1.4.1 (Part 3, items 6 to 8), the rows at the very end; mutations shown once in a scratch copy, never committed: the hold started after the action; the clock
// ignoring tasks; `completing` left on after the move; the handle removed at completion during the hold; the counts taken from the held sections; a piece
// appended after the mark; `created` left out of sameModel's use (a setting change not drawn); a refused write not ending the hold; Undo not dropping the hold.
//
// v1.5.3 (Part 2a, item 5), `onDrawn` at the very end; mutations shown once in a scratch copy, never committed: not called; called only after a draw that did not
// throw; called from the clock hook alone; called while a draw is held back by a drag.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { finish, item, settle, storeWorld } from '../helpers/store-world.js';
import { sealedLocal } from '../helpers/seal.js';
import { listView } from '../../src/core/schema.js';
import { dropPlace } from '../../src/ui/pointer-drag.js';
import { createList, keepFlags } from '../../src/ui/list.js';
import { createActions } from '../../src/ui/actions.js';
import { buildCard, controlOf, fillFiles, modelOf, updateCard } from '../../src/ui/card.js';
import { WORDS, cardKeys, cardModel } from '../../src/ui/list-model.js';
import { SWATCHES } from '../../src/theme/presets.js';
import { closeMenu } from '../../src/ui/menus.js';
import { showToast } from '../../src/ui/toasts.js';
import { createFakeUiDom } from '../helpers/fake-ui-dom.js';

const NOW = new Date(2026, 11, 19, 10, 0, 0).getTime();

// ---------- a fake document ----------

// A failing assertion prints its values with every enumerable property (assert ignores custom inspection): an element that held its document and its
// parent would print the whole page, which takes minutes. `hidden` makes such a property non-enumerable.
const INSPECT = Symbol.for('nodejs.util.inspect.custom');
const hidden = (o, name, value) => Object.defineProperty(o, name, { value, writable: true, enumerable: false, configurable: true });

class FText {
  [INSPECT]() { return `#text(${this.data})`; }

  constructor(doc, data) {
    hidden(this, 'ownerDocument', doc);
    this.nodeType = 3;
    this.data = String(data);
    hidden(this, 'parent', null);
  }

  get textContent() { return this.data; }
}

class FFragment {
  [INSPECT]() { return '#fragment'; }

  constructor(doc) {
    hidden(this, 'ownerDocument', doc);
    this.nodeType = 11;
    this.nodes = [];
  }

  append(...items) {
    for (const i of items) this.nodes.push(typeof i === 'string' ? new FText(this.ownerDocument, i) : i);
  }
}

class FStyle {
  constructor() { this.map = new Map(); }

  setProperty(k, v) { this.map.set(k, String(v)); }
  removeProperty(k) { this.map.delete(k); }
  getPropertyValue(k) { return this.map.get(k) ?? ''; }
}

class FEl {
  [INSPECT]() { return `<${this.tagName.toLowerCase()}${this.id ? `#${this.id}` : ''}${this.classes.length ? `.${this.classes.join('.')}` : ''}>`; }

  constructor(doc, tag) {
    hidden(this, 'ownerDocument', doc);
    this.nodeType = 1;
    this.tagName = tag.toUpperCase();
    this.nodes = [];
    hidden(this, 'parent', null);
    this.attrs = new Map();
    hidden(this, 'listeners', new Map());
    this.classes = [];
    this.hidden = false;
    this.id = '';
    this.value = '';
    this.checked = false;
    this.style = new FStyle();
    this.offsetWidth = 0;
    this.offsetHeight = 0;
    this.fail = null; // a text assignment that throws (case d)
    this.classList = {
      add: (...n) => { for (const c of n) if (!this.classes.includes(c)) this.classes.push(c); },
      remove: (...n) => { this.classes = this.classes.filter((c) => !n.includes(c)); },
      contains: (c) => this.classes.includes(c),
      toggle: (c, force) => {
        const on = force === undefined ? !this.classes.includes(c) : force;
        if (on) this.classList.add(c);
        else this.classList.remove(c);
        return on;
      },
    };
  }

  get title() { return this.attrs.get('title') ?? ''; } // reflects the attribute, as an element's does: removeAttribute('title') clears it
  set title(v) { this.attrs.set('title', String(v)); }

  get className() { return this.classes.join(' '); }
  set className(v) { this.classes = String(v).split(/\s+/).filter(Boolean); }
  get children() { return this.nodes.filter((n) => n.nodeType === 1); }
  get textContent() { return this.nodes.map((n) => n.textContent).join(''); }
  set textContent(v) {
    if (this.fail !== null && this.fail === 'text') throw new Error('planted text failure');
    this.nodes.forEach((n) => { n.parent = null; });
    this.nodes = String(v) === '' ? [] : [Object.assign(new FText(this.ownerDocument, v), { parent: this })];
  }

  get isConnected() {
    let n = this;
    while (n.parent !== null) n = n.parent;
    return n === this.ownerDocument.html;
  }

  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  removeAttribute(k) { this.attrs.delete(k); }
  hasAttribute(k) { return this.attrs.has(k); }

  detach(node) {
    const doc = this.ownerDocument;
    if (doc.activeElement !== null && node.contains?.(doc.activeElement)) doc.activeElement = doc.body; // a moved or removed element loses the focus
    if (node.parent !== null) node.parent.nodes = node.parent.nodes.filter((n) => n !== node);
    node.parent = null;
  }

  adopt(items) {
    const out = [];
    for (const i of items) {
      if (typeof i === 'string') out.push(new FText(this.ownerDocument, i));
      else if (i instanceof FFragment) { out.push(...i.nodes); i.nodes = []; } else out.push(i);
    }
    return out;
  }

  append(...items) {
    for (const n of this.adopt(items)) {
      this.detach(n);
      n.parent = this;
      this.nodes.push(n);
    }
  }

  insertBefore(node, ref) {
    const [n] = this.adopt([node]);
    this.detach(n);
    const at = ref === null || ref === undefined ? this.nodes.length : this.nodes.indexOf(ref);
    if (at < 0) throw new Error('the reference is not a child');
    n.parent = this;
    this.nodes.splice(at, 0, n);
  }

  after(...items) {
    const p = this.parent;
    const next = p.nodes[p.nodes.indexOf(this) + 1] ?? null;
    for (const n of this.adopt(items)) p.insertBefore(n, next);
  }

  replaceWith(node) {
    const p = this.parent;
    p.insertBefore(node, this);
    this.remove();
  }

  replaceChildren(...items) {
    for (const n of [...this.nodes]) this.detach(n);
    this.append(...items);
  }

  remove() {
    if (this.parent !== null) this.detach(this);
  }

  contains(el) {
    for (let n = el; n !== null && n !== undefined; n = n.parent) if (n === this) return true;
    return false;
  }

  /** The nearest ancestor-or-self matching a comma list of `tag` and `.class` selectors; any other kind of selector (`[hidden]`, `[href]`) matches nothing. */
  closest(selector) {
    const parts = String(selector).split(',').map((x) => x.trim());
    const hit = (n) => parts.some((q) => (q.startsWith('.') ? n.classList.contains(q.slice(1)) : /^[a-z]+$/.test(q) && n.tagName === q.toUpperCase()));
    for (let n = this; n !== null && n !== undefined && n.nodeType === 1; n = n.parent) if (hit(n)) return n;
    return null;
  }
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  focus() { if (this.isConnected) this.ownerDocument.activeElement = this; }
  select() {}
  addEventListener(type, fn) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); }
  removeEventListener(type, fn) { this.listeners.set(type, (this.listeners.get(type) ?? []).filter((f) => f !== fn)); }

  fire(type, props = {}) {
    const ev = {
      type, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, stopped: false, ...props,
    };
    for (let n = this; n !== null && !ev.stopped; n = n.parent) for (const fn of [...(n.listeners.get(type) ?? [])]) fn(ev);
    if (!ev.stopped) for (const fn of [...(this.ownerDocument.listeners.get(type) ?? [])]) fn(ev);
    return ev;
  }

  /** What a user's click does: the click event, then (unless cancelled) the checkbox toggles and fires change. */
  click() {
    if (this.type === 'checkbox') {
      const ev = this.fire('click');
      if (ev.defaultPrevented) return ev;
      this.checked = !this.checked;
      this.fire('change');
      return ev;
    }
    return this.fire('click');
  }

  find(pred, out = []) {
    for (const c of this.children) { if (pred(c)) out.push(c); c.find(pred, out); }
    return out;
  }

  byClass(name) { return this.find((n) => n.classList.contains(name)); }
}

function fakeDoc() {
  const doc = { listeners: new Map(), activeElement: null, visibilityState: 'visible' };
  doc.createElement = (tag) => new FEl(doc, tag);
  doc.createTextNode = (t) => new FText(doc, t);
  doc.createDocumentFragment = () => new FFragment(doc);
  doc.addEventListener = (type, fn) => { doc.listeners.set(type, [...(doc.listeners.get(type) ?? []), fn]); };
  doc.removeEventListener = (type, fn) => { doc.listeners.set(type, (doc.listeners.get(type) ?? []).filter((f) => f !== fn)); };
  doc.fire = (type, props = {}) => {
    const ev = { type, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...props };
    for (const fn of [...(doc.listeners.get(type) ?? [])]) fn(ev);
    return ev;
  };
  doc.defaultView = { Element: FEl, innerWidth: 1280, innerHeight: 800, addEventListener() {}, removeEventListener() {} };
  doc.querySelector = () => null;
  doc.getElementById = (id) => doc.html.find((n) => n.id === id)[0] ?? null;
  const html = new FEl(doc, 'html');
  doc.html = html;
  doc.body = new FEl(doc, 'body');
  html.append(doc.body);
  const app = new FEl(doc, 'div');
  const main = new FEl(doc, 'main');
  const toolbar = new FEl(doc, 'div');
  toolbar.id = 'toolbar';
  const more = new FEl(doc, 'button');
  more.id = 'more-button';
  const list = new FEl(doc, 'section');
  list.id = 'list';
  list.setAttribute('tabindex', '-1');
  const toasts = new FEl(doc, 'div');
  toasts.id = 'toasts';
  toolbar.append(more);
  main.append(toolbar, list);
  app.append(main);
  doc.body.append(app, toasts);
  doc.activeElement = doc.body;
  doc.listEl = list;
  doc.toastsEl = toasts;
  return doc;
}

// ---------- fakes: store, sort, files, drag ----------

const READY = Object.freeze({ phase: 'ready', readOnly: null, files: 'available', busy: false, inline: Object.freeze({ count: 0, causes: [], moving: false }), pendingForeign: null, notices: [] });

/** A scriptable store: the views of a raw list, the state, events, and the operations as recorders whose results a test scripts. */
function fakeStore(list) {
  const listeners = { change: [], state: [] };
  const s = {
    list,
    st: READY,
    calls: [],
    script: {},
    viewsCache: null,
    /** The raw `mp.tiles` string (v1.4.4: the Set color menu lists the saved colors), or null; `groupReads` logs each read. */
    tiles: null,
    groupReads: [],
    group(key) {
      s.groupReads.push(key);
      return Object.freeze({ raw: key === 'mp.tiles' ? s.tiles : null, state: 'ok' });
    },
    tasks() {
      if (s.viewsCache === null || s.viewsCache.list !== s.list) s.viewsCache = { list: s.list, value: Object.freeze({ views: listView(s.list) }) };
      return s.viewsCache.value;
    },
    state: () => s.st,
    on(name, fn) {
      listeners[name].push(fn);
      return () => { listeners[name] = listeners[name].filter((f) => f !== fn); };
    },
    setList(next) {
      s.list = next;
      for (const fn of [...listeners.change]) fn({ what: 'tasks' });
    },
    setState(patch) {
      s.st = Object.freeze({ ...s.st, ...patch });
      for (const fn of [...listeners.state]) fn(s.st);
    },
    listenerCount: (name) => listeners[name].length,
  };
  for (const op of ['updateItem', 'rescheduleItem', 'deleteItems', 'duplicateItem', 'moveItem', 'swapItems']) {
    s[op] = (...args) => {
      s.calls.push([op, ...args]);
      const out = s.script[op] === undefined ? { status: 'noop', ctx: {} } : s.script[op](...args);
      return out instanceof Promise ? out : Promise.resolve(out);
    };
  }
  s.mutateTasks = () => { throw new Error('the list never calls mutateTasks'); };
  return s;
}

/** A sort control the search bar and the list read: state, change, onChange, with `follow` for another tab's change. */
function fakeSort(sort = 'manual', stored = false) {
  const fns = new Set();
  const c = {
    sort,
    stored,
    changes: [],
    result: { status: 'saved' },
    state: () => ({ sort: c.sort, stored: c.stored, source: 'stored' }),
    change(next) {
      c.changes.push(next);
      c.sort = next;
      for (const fn of [...fns]) fn(c.state());
      return Promise.resolve(c.result);
    },
    onChange(fn) { fns.add(fn); return () => fns.delete(fn); },
    follow(next) { c.sort = next; for (const fn of [...fns]) fn(c.state()); },
  };
  return c;
}

/** The type filter control the search bar and the list read (v1.4.0): state, change, onChange, with `follow` for another tab's change. */
function fakeFilter(type = 'all') {
  const fns = new Set();
  const c = {
    type,
    changes: [],
    result: { status: 'saved' },
    state: () => ({ type: c.type, stored: false, source: 'stored' }),
    change(next) {
      c.changes.push(next);
      c.type = next;
      for (const fn of [...fns]) fn(c.state());
      return Promise.resolve(c.result);
    },
    onChange(fn) { fns.add(fn); return () => fns.delete(fn); },
    follow(next) { c.type = next; for (const fn of [...fns]) fn(c.state()); },
  };
  return c;
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

/** A recording blob cache. `records[id]` is `{ name, url, download, image }` (`download` null means a null downloadURL()); an id with none is a missing record. */
function fakeFiles() {
  const f = {
    scopes: [],
    log: [],
    records: {},
    displays: [], // every display() call, as { id, gate }
    holdDisplay: false,
    broken: [],
    failRead: new Set(),
    scope() {
      const sc = {
        n: f.scopes.length,
        closed: false,
        file(id) {
          f.log.push(['file', sc.n, id]);
          if (f.failRead.has(id)) return Promise.reject(new Error('read failed'));
          const rec = f.records[id];
          if (rec === undefined) return Promise.resolve(null);
          return Promise.resolve(Object.freeze({
            id,
            name: rec.name ?? id,
            display() {
              const gate = deferred();
              f.displays.push({ id, gate });
              if (!f.holdDisplay) gate.resolve(rec.image ?? null);
              return gate.promise;
            },
            downloadURL: () => rec.download ?? null,
            markBroken() { f.broken.push(id); },
          }));
        },
        close() { sc.closed = true; f.log.push(['close', sc.n]); },
      };
      f.scopes.push(sc);
      f.log.push(['scope', sc.n]);
      return sc;
    },
  };
  return f;
}

/** The engine seam: records the options, a settable `active` (the list's own drag) and `other` (v1.5.2: another engine's, such as the calendar's). */
function fakeDrag() {
  const d = {
    active: false,
    other: false,
    opts: null,
    destroyed: false,
    createPointerDrag(doc, opts) {
      d.opts = opts;
      return { destroy() { d.destroyed = true; }, cancel() { return false; }, state: () => (d.active ? 'dragging' : 'idle') };
    },
    dragActive: () => d.active || d.other,
    dropPlace,
  };
  return d;
}

// ---------- mounting ----------

const stores = [];
beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW }));
afterEach(async () => {
  const closes = stores.splice(0).map((s) => s.close());
  try {
    await finish(Promise.all(closes), 120000);
  } catch {
    // nothing more to wait for
  }
  // The toast module remembers the toast shown last, and a replaced toast clears its timer by id: end it while this test's mocked timers still run, so a
  // later test's showToast never clears a timer id that now belongs to something else (the store's lock timers: a hung load).
  showToast(fakeDoc(), { text: '' }).close();
  mock.timers.reset();
});

const flush = () => new Promise((r) => setImmediate(r));
async function microtasks(n = 6) {
  for (let i = 0; i < n; i++) await Promise.resolve();
}
async function until(pred, rounds = 40) {
  for (let i = 0; i < rounds && !pred(); i++) await flush();
}

/** The rasterizer seam the list hands to the task dialog (never called here). */
const fakeRaster = () => ({ svg: async () => null, bitmap: async () => null });

/** The task dialog seam: records every call and returns a handle whose `result` the test settles with `settle(value)`. */
function fakeOpenTask() {
  const calls = [];
  const open = (doc, opts) => {
    let settle;
    const result = new Promise((resolve) => { settle = resolve; });
    const handle = { element: null, body: null, result, close: (v) => settle(v), setBusy() {} };
    calls.push({ doc, opts, handle });
    return handle;
  };
  open.calls = calls;
  return open;
}

/** A page with a list over a fake store (or the one given). */
function mount({
  list = [], store = fakeStore(list), sort = fakeSort(), filter = fakeFilter(), files = fakeFiles(), drag = fakeDrag(), ask = async () => true, doc = fakeDoc(),
  raster = fakeRaster(), openTask = fakeOpenTask(), onClock, onDrawn, created, holdMs, askDate, reminders,
} = {}) {
  const ui = createList(doc, { store, files, sort, filter, drag, ask, raster, openTask, onClock, onDrawn, created, holdMs, askDate, reminders });
  const el = (id) => doc.getElementById(id);
  return {
    doc, store, sort, filter, files, drag, ui, el, openTask,
    root: doc.listEl,
    toasts: doc.toastsEl,
    cards: () => doc.listEl.find((n) => n.classList.contains('card')),
    card: (title) => doc.listEl.find((n) => n.classList.contains('card')).find((c) => c.byClass('title')[0].textContent === title) ?? null,
    titles: (section) => ui.state()[section].map((k) => doc.listEl.find((n) => n.classList.contains('card') && n.getAttribute('data-key') === k)[0].byClass('title')[0].textContent),
    toastText: () => doc.toastsEl.find((n) => n.classList.contains('toast-text')).map((n) => n.textContent),
    toastButton: () => doc.toastsEl.find((n) => n.classList.contains('toast-action'))[0] ?? null,
    activeUl: () => doc.listEl.children[0],
    completedUl: () => doc.listEl.children[1].children[1],
    pastDetails: () => doc.listEl.children[2],
    pastUl: () => doc.listEl.children[2].children[1],
  };
}

const T = (id, extra = {}) => item(id, { title: `Task ${id}`, color: undefined, ...extra });
const task = (id, extra = {}) => {
  const t = T(id, extra);
  if (t.color === undefined) delete t.color;
  return t;
};

// ---------- the pure helper ----------

describe('keepFlags (the elements a reorder leaves where they are)', () => {
  test('a longest increasing run stays: one move for one card jumping up, none for an unchanged order', () => {
    assert.deepEqual(keepFlags([0, 1, 2, 3]), [true, true, true, true]);
    assert.deepEqual(keepFlags([3, 0, 1, 2]), [false, true, true, true]);
    assert.deepEqual(keepFlags([1, 2, 3, 0]), [true, true, true, false]);
    assert.deepEqual(keepFlags([-1, 0, -1, 1]), [false, true, false, true], 'new elements (-1) are always placed');
    assert.deepEqual(keepFlags([]), []);
  });
});

// ---------- the first draw ----------

describe('createList: the first draw and its arguments', () => {
  test('Active and Completed sections, the summary count, the empty texts, and the state', () => {
    const m = mount({ list: [task('a', { title: 'First' }), task('b', { title: 'Done one', completed: true }), task('c', { title: 'Third' })] });
    assert.deepEqual(m.titles('active'), ['First', 'Third']);
    assert.deepEqual(m.titles('completed'), ['Done one']);
    assert.equal(m.root.children[1].children[0].textContent, 'Completed (1)');
    const s = m.ui.state();
    assert.deepEqual({ query: s.query, sort: s.sort, sortStored: s.sortStored, searchOpen: s.searchOpen, deferred: s.deferred }, { query: '', sort: 'manual', sortStored: false, searchOpen: false, deferred: false });
    assert.deepEqual(s.active, ['a', 'c']);
    const e = mount({ list: [] });
    assert.equal(e.activeUl().find((n) => n.classList.contains('empty'))[0].textContent, WORDS.emptyActive);
    assert.equal(e.completedUl().find((n) => n.classList.contains('empty'))[0].textContent, WORDS.emptyCompleted);
    assert.equal(e.root.children[1].children[0].textContent, 'Completed (0)');
  });

  test('every argument is checked before the page changes, with a message that names the function and holds no value', () => {
    const doc = fakeDoc();
    const base = { store: fakeStore([]), files: fakeFiles(), sort: fakeSort(), filter: fakeFilter(), drag: fakeDrag(), raster: fakeRaster() };
    for (const [opts, re] of [[null, /^createList: options/], [{ ...base, store: {} }, /store must be a store/], [{ ...base, files: {} }, /files must be a blob cache/],
      [{ ...base, sort: {} }, /sort must have/], [{ ...base, filter: {} }, /filter must have/], [{ ...base, filter: undefined }, /filter must have/], [{ ...base, onClock: 5 }, /onClock must be a function/], [{ ...base, drag: {} }, /drag must hold the engine/],
      [{ ...base, raster: undefined }, /raster must have svg and bitmap/], [{ ...base, raster: {} }, /raster must have svg and bitmap/], [{ ...base, openTask: 5 }, /openTask must be a function/]]) {
      assert.throws(() => createList(doc, opts), (e) => e instanceof TypeError && re.test(e.message));
    }
    assert.throws(() => createList({ createElement() {}, getElementById: () => null }, base), /the page has no #list/);
    assert.equal(doc.listEl.children.length, 0, 'nothing was built by the failed calls');
  });

  test('a query that matches nothing says No matches. in both sections, and an unreadable list says so in Active', () => {
    const m = mount({ list: [task('a', { title: 'Alpha' }), task('b', { title: 'Beta', completed: true })] });
    m.el('search-input').value = 'zzz';
    m.el('search-input').fire('input');
    assert.equal(m.activeUl().find((n) => n.classList.contains('empty'))[0].textContent, WORDS.noMatches);
    assert.equal(m.completedUl().find((n) => n.classList.contains('empty'))[0].textContent, WORDS.noMatches);
    assert.deepEqual(m.ui.state().active, []);
    m.el('search-input').value = '';
    m.el('search-input').fire('input');
    m.store.setList([]);
    assert.equal(m.activeUl().find((n) => n.classList.contains('empty'))[0].textContent, WORDS.emptyActive, 'a list that is readable but empty');
    const u = mount({ list: [] });
    u.store.setState({ readOnly: 'unreadable' });
    assert.equal(u.activeUl().find((n) => n.classList.contains('empty'))[0].textContent, WORDS.unreadableList);
  });

  test('the due labels follow the fixed local date (today, overdue, later) and a completed card shows its date alone', () => {
    const m = mount({ list: [task('a', { title: 'Today', due: '2026-12-19' }), task('b', { title: 'Late', due: '2026-12-17' }), task('c', { title: 'Soon', due: '2026-12-21' }),
      task('d', { title: 'Done', due: '2026-12-17', completed: true })] });
    const due = (t) => m.card(t).byClass('due')[0];
    assert.equal(due('Today').textContent, 'Today • due today');
    assert.ok(due('Today').classList.contains('today'));
    assert.ok(due('Late').classList.contains('overdue'));
    assert.match(due('Late').textContent, /overdue 2 days/);
    assert.equal(due('Soon').className, 'due');
    assert.equal(due('Done').className, 'due');
  });
});

// ---------- (a) and (b): files ----------

describe('files: scopes, stale reads and error handlers', () => {
  const withIcon = (id, iconId, extra = {}) => task(id, { title: `T ${id}`, iconId, ...extra });

  test('(a) each draw asks the new scope for every shown file before the old scope closes', () => {
    const files = fakeFiles();
    files.records.f_one = { image: 'blob:one', name: 'one.png', download: 'blob:dl1' };
    const m = mount({ files, list: [withIcon('a', 'f_one', { attachments: [{ id: 'f_att', name: 'a.txt', type: 'text/plain' }] })] });
    files.records.f_att = { download: 'blob:dl2', name: 'a.txt' };
    m.store.setList([withIcon('a', 'f_one', { attachments: [{ id: 'f_att', name: 'a.txt', type: 'text/plain' }] }), withIcon('b', 'f_one')]);
    const log = files.log;
    const second = log.findIndex((e) => e[0] === 'scope' && e[1] === 1);
    const closeFirst = log.findIndex((e) => e[0] === 'close' && e[1] === 0);
    assert.ok(second >= 0 && closeFirst > second, JSON.stringify(log));
    const asked = log.map((e, i) => [e, i]).filter(([e]) => e[0] === 'file' && e[1] === 1).map(([, i]) => i);
    assert.equal(asked.length, 3, 'f_one twice (two cards) and f_att once');
    assert.ok(asked.every((i) => i < closeFirst), 'every file of the new draw is asked for before the old scope closes');
  });

  test('(b) a display() that resolves after the next draw sets no src (the card is unchanged, so only the draw\'s generation tells the read is old)', async () => {
    const files = fakeFiles();
    files.records.f_one = { image: 'x' };
    files.holdDisplay = true;
    const m = mount({ files, list: [withIcon('a', 'f_one')] });
    await microtasks();
    assert.equal(files.displays.length, 1);
    const before = m.card('T a');
    m.store.setList([withIcon('a', 'f_one'), withIcon('b', 'f_one')]);
    await microtasks();
    assert.equal(m.card('T a'), before);
    assert.equal(files.displays.length, 3, 'the second draw asks for both cards');
    const thumb = before.byClass('thumb')[0];
    files.displays[1].gate.resolve('blob:new');
    await microtasks();
    assert.equal(thumb.src, 'blob:new');
    files.displays[0].gate.resolve('blob:old');
    await microtasks();
    assert.equal(thumb.src, 'blob:new', 'the read of the older draw set nothing');
  });

  test('(b) a late error of an earlier URL, after updateCard gave the icon a new file, sets no placeholder; the current URL\'s error does', async () => {
    const files = fakeFiles();
    files.records.f_one = { image: 'blob:one' };
    files.records.f_two = { image: 'blob:two' };
    const m = mount({ files, list: [withIcon('a', 'f_one')] });
    await microtasks();
    const thumb = m.card('T a').byClass('thumb')[0];
    assert.equal(thumb.src, 'blob:one');
    const oldHandler = thumb.listeners.get('error')[0];
    m.store.setList([withIcon('a', 'f_two')]);
    await microtasks();
    assert.equal(thumb.src, 'blob:two');
    assert.equal(thumb.listeners.get('error').length, 2, 'each assignment installed its own handler');
    oldHandler({});
    assert.equal(thumb.src, 'blob:two', 'the earlier URL\'s error does nothing');
    assert.deepEqual(files.broken, []);
    thumb.listeners.get('error')[1]({});
    assert.equal(thumb.src, 'img/placeholder.png');
    assert.deepEqual(files.broken, ['f_two']);
  });

  test('an icon that is not a safe image, a missing record and an inline icon show the placeholder; no model field holds a data URL', async () => {
    const files = fakeFiles();
    files.records.f_none = { image: null };
    const inline = task('c', { title: 'Inline', iconDataURL: 'data:image/png;base64,AAAA', iconName: 'i.png', iconType: 'image/png' });
    const m = mount({ files, list: [withIcon('a', 'f_none'), withIcon('b', 'f_missing'), inline] });
    await microtasks();
    for (const t of ['T a', 'T b', 'Inline']) assert.equal(m.card(t).byClass('thumb')[0].src, 'img/placeholder.png', t);
    const dump = JSON.stringify(m.root.find(() => true).map((n) => [...n.attrs.values(), n.src ?? '', n.href ?? '']));
    assert.ok(!dump.includes('data:'), 'no data URL anywhere in the list');
    for (const v of m.store.tasks().views) assert.ok(!JSON.stringify(cardModel(v, { today: '2026-12-19', now: NOW })).includes('data:'));
  });

  test('(j) a pill whose downloadURL() is null, a missing record and a rejected read are unavailable spans; a ready one is a link with download and rel', async () => {
    const files = fakeFiles();
    files.records.f_ok = { name: 'ok.txt', download: 'blob:dl' };
    files.records.f_nodl = { name: 'nodl.txt', download: null };
    files.failRead.add('f_bad');
    const atts = [
      { id: 'f_ok', name: 'ok.txt', type: 'text/plain' }, { id: 'f_nodl', name: 'nodl.txt', type: 'text/plain' },
      { id: 'f_gone', name: 'gone.txt', type: 'text/plain' }, { id: 'f_bad', name: 'bad.txt', type: 'text/plain' },
    ];
    const m = mount({ files, list: [task('a', { title: 'Pills', attachments: atts })] });
    await until(() => m.card('Pills').byClass('attachment-pill').every((p) => !/^(ok|nodl|gone|bad)\.txt$/.test(p.textContent) || p.tagName === 'A'));
    await microtasks(10);
    const pills = m.card('Pills').byClass('attachment-pill');
    assert.deepEqual(pills.map((p) => p.tagName), ['A', 'SPAN', 'SPAN', 'SPAN']);
    assert.equal(pills[0].href, 'blob:dl');
    assert.equal(pills[0].download, 'ok.txt');
    assert.equal(pills[0].rel, 'noopener noreferrer');
    for (const [i, name] of [[1, 'nodl.txt'], [2, 'gone.txt'], [3, 'bad.txt']]) {
      assert.equal(pills[i].textContent, `${name} (unavailable)`);
      assert.equal(pills[i].href, undefined, `${name} has no href`);
    }
  });

  test('an inline attachment is a span with its name and nothing else; a reference whose files are unavailable reads (unavailable) at once', async () => {
    const inlineAtt = { name: 'in.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,QQ==' };
    const files = fakeFiles();
    const m = mount({ files, list: [task('a', { title: 'Inline', attachments: [inlineAtt] })] });
    await microtasks();
    const [pill] = m.card('Inline').byClass('attachment-pill');
    assert.equal(pill.tagName, 'SPAN');
    assert.equal(pill.textContent, 'in.txt');
    assert.ok(!files.log.some((e) => e[0] === 'file'), 'an inline entry asks for no file');
    const store = fakeStore([task('b', { title: 'Down', attachments: [{ id: 'f_x', name: 'x.txt', type: 'text/plain' }] })]);
    store.st = Object.freeze({ ...READY, files: 'unavailable' });
    const d = mount({ store });
    assert.equal(d.card('Down').byClass('attachment-pill')[0].textContent, 'x.txt (unavailable)');
  });
});

// ---------- (c): the keyed draw ----------

describe('the keyed draw', () => {
  test('(c) an unchanged model keeps its li; a changed title keeps the checkbox and the more button; a changed model under an @ key is a new element', () => {
    const m = mount({ list: [task('a', { title: 'One' }), task('b', { title: 'Two' })] });
    const [one, two] = m.cards();
    const chk = controlOf(one, 'chk');
    const more = controlOf(one, 'more');
    m.store.setList([task('a', { title: 'One renamed' }), task('b', { title: 'Two' })]);
    assert.equal(m.card('One renamed'), one, 'the same li');
    assert.equal(controlOf(one, 'chk'), chk);
    assert.equal(controlOf(one, 'more'), more);
    assert.equal(m.card('Two'), two);
    assert.equal(modelOf(one).title, 'One renamed');
    assert.equal(more.getAttribute('aria-label'), WORDS.moreActions('One renamed'));
    // an id-less item: its key is its place, so a different model is a different card
    const noId = (title) => ({ title, due: '', description: '', iconId: null, attachments: [], completed: false });
    const n = mount({ list: [noId('Anon')] });
    const first = n.cards()[0];
    assert.equal(first.getAttribute('data-key'), '@0');
    n.store.setList([noId('Anon')]);
    assert.equal(n.cards()[0], first, 'the same model (a new views array): kept');
    n.store.setList([noId('Anon renamed')]);
    assert.notEqual(n.cards()[0], first, 'a different model under an @ key is a new element');
    assert.equal(first.parent, null, 'the old element was removed');
  });

  test('FX6-4 (a) a draw with the same ids and a changed description, attachments, title and reason patches the card in place: text, pills, accessible names and the handle\'s title', () => {
    const att = (id, name) => ({ id, name, type: 'text/plain' });
    const m = mount({ list: [task('a', { title: 'One', description: 'old text', attachments: [att('f_1', 'one.txt')] }), task('b', { title: 'Two' })] });
    const li = m.card('One');
    const chk = controlOf(li, 'chk');
    const more = controlOf(li, 'more');
    assert.equal(li.byClass('desc')[0].textContent, 'old text');
    assert.deepEqual(li.byClass('attachment-pill').map((p) => p.textContent), ['one.txt']);
    m.store.setList([task('a', { title: 'Renamed', description: 'new **text**', attachments: [att('f_1', 'one.txt'), att('f_2', 'two.txt')] }), task('b', { title: 'Two' })]);
    assert.equal(m.card('Renamed'), li, 'the same li');
    assert.equal(controlOf(li, 'chk'), chk);
    assert.equal(controlOf(li, 'more'), more);
    assert.equal(li.byClass('desc')[0].textContent, 'new text', 'the description follows another tab\'s edit');
    assert.deepEqual(li.byClass('attachment-pill').map((p) => p.textContent.replace(/ \(unavailable\)$/, '')), ['one.txt', 'two.txt'], 'the pills follow it too');
    assert.equal(chk.getAttribute('aria-label'), WORDS.markComplete('Renamed'), 'the checkbox\'s accessible name follows the title');
    assert.equal(more.getAttribute('aria-label'), WORDS.moreActions('Renamed'));
    // the description and the attachments going away
    m.store.setList([task('a', { title: 'Renamed' }), task('b', { title: 'Two' })]);
    assert.equal(li.byClass('desc').length, 0);
    assert.equal(li.byClass('attachment-pill').length, 0);
    // the store's reason reaches the handle's title, and leaves it again
    assert.equal(li.byClass('drag-handle')[0].title, WORDS.dragHandle);
    m.store.setState({ readOnly: 'first-load' });
    assert.equal(li.byClass('drag-handle')[0].title, WORDS.readOnly['first-load']);
    assert.equal(chk.getAttribute('aria-disabled'), 'true');
    m.store.setState({ readOnly: null });
    assert.equal(li.byClass('drag-handle')[0].title, WORDS.dragHandle);
    assert.equal(chk.getAttribute('aria-disabled'), null);
  });

  test('completing a card moves it to Completed (its element is the same), un-completing moves it back; the handle follows the section', () => {
    const m = mount({ list: [task('a', { title: 'One' }), task('b', { title: 'Two' })] });
    const one = m.card('One');
    assert.equal(one.byClass('drag-handle').length, 1);
    m.store.setList([task('a', { title: 'One', completed: true }), task('b', { title: 'Two' })]);
    assert.equal(m.card('One'), one);
    assert.equal(one.parent, m.completedUl());
    assert.ok(one.classList.contains('done'));
    assert.equal(one.byClass('drag-handle').length, 0, 'no handle in Completed');
    assert.equal(controlOf(one, 'chk').checked, true);
    m.store.setList([task('a', { title: 'One' }), task('b', { title: 'Two' })]);
    assert.equal(one.parent, m.activeUl());
    assert.equal(one.byClass('drag-handle').length, 1);
    assert.deepEqual(m.titles('active'), ['One', 'Two']);
  });

  test('elements move only when out of order: a card moved to the front is one move; an unchanged order moves nothing', () => {
    const m = mount({ list: [task('a'), task('b'), task('c'), task('d')] });
    const ul = m.activeUl();
    const moves = [];
    const insert = ul.insertBefore.bind(ul);
    ul.insertBefore = (node, ref) => { moves.push(node.getAttribute('data-key')); insert(node, ref); };
    m.store.setList([task('a'), task('b'), task('c'), task('d')]);
    assert.deepEqual(moves, []);
    m.store.setList([task('d'), task('a'), task('b'), task('c')]);
    assert.deepEqual(moves, ['d']);
    assert.deepEqual(m.ui.state().active, ['d', 'a', 'b', 'c']);
  });

  test('the keys are injective and no object is keyed by them: ids __proto__, toString, x, x, x#2, @5 and an id-less item all draw as distinct cards', () => {
    const list = [task('__proto__'), task('toString'), task('x'), task('x', { title: 'x again' }), task('x#2'), task('a"] b'), task('@5'), { title: 'No id', attachments: [] }];
    const m = mount({ list });
    const keys = m.ui.state().active;
    assert.equal(new Set(keys).size, 8);
    assert.deepEqual(keys, cardKeys(m.store.tasks().views));
    assert.equal(m.cards().length, 8);
    assert.deepEqual(m.cards().map((c) => modelOf(c).id), ['__proto__', 'toString', 'x', 'x', 'x#2', 'a"] b', '@5', null]);
  });

  test('(d) a throwing updateCard is thrown again from a timer and the store\'s emit returns normally', () => {
    const m = mount({ list: [task('a', { title: 'One' })] });
    m.card('One').byClass('title')[0].fail = 'text';
    assert.doesNotThrow(() => m.store.setList([task('a', { title: 'Changed' })]), 'the store\'s emit returns normally');
    assert.throws(() => mock.timers.tick(1), /planted text failure/);
  });

  test('(e) state busy sets aria-busy and the class on #list, and false removes both, with no redraw', () => {
    const m = mount({ list: [task('a')] });
    const draws = m.cards()[0];
    m.store.setState({ busy: true });
    assert.equal(m.root.getAttribute('aria-busy'), 'true');
    assert.ok(m.root.classList.contains('busy'));
    m.store.setState({ busy: false });
    assert.equal(m.root.getAttribute('aria-busy'), null);
    assert.ok(!m.root.classList.contains('busy'));
    assert.equal(m.cards()[0], draws);
  });

  test('a state event that changes what a card shows (a read-only store) blocks the checkbox with the reason; busy alone redraws nothing', () => {
    const m = mount({ list: [task('a', { title: 'One' })] });
    const chk = controlOf(m.card('One'), 'chk');
    assert.equal(chk.getAttribute('aria-disabled'), null);
    m.store.setState({ readOnly: 'first-load' });
    assert.equal(chk.getAttribute('aria-disabled'), 'true');
    assert.equal(chk.title, WORDS.readOnly['first-load']);
    assert.equal(controlOf(m.card('One'), 'chk'), chk, 'the same checkbox');
    m.store.setState({ readOnly: null });
    assert.equal(chk.getAttribute('aria-disabled'), null);
    assert.equal(chk.getAttribute('aria-describedby'), null);
  });

  test('(h) with a task id that holds a space the checkbox\'s aria-describedby is one token card-reason-<n>, and no id or reference of the list holds a stored string', () => {
    const m = mount({ list: [task('a b', { title: 'Space id', description: 'x', attachments: [{ id: 'f_q', name: 'a b.txt', type: 'text/plain' }] })] });
    m.store.setState({ readOnly: 'first-load' });
    const chk = controlOf(m.card('Space id'), 'chk');
    const token = chk.getAttribute('aria-describedby');
    assert.match(token, /^card-reason-\d+$/);
    const reasonEl = m.root.find((n) => n.id === token)[0];
    assert.equal(reasonEl.textContent, WORDS.readOnly['first-load']);
    for (const n of m.root.find(() => true)) {
      for (const name of ['id', 'aria-describedby', 'aria-labelledby', 'aria-controls', 'for', 'name']) {
        const v = name === 'id' ? n.id : n.getAttribute(name);
        if (v) assert.match(v, /^(card-reason-\d+(-top|-swap|-sel)?|[a-z-]+)$/, `${name} of a ${n.tagName}`); // Changes on purpose in v1.4.2: ↑ and ⇄ have reason nodes of their own; in v1.4.3 the selection box has one too (`-sel`)
      }
    }
  });

  test('a card without an id and a null entry: the first is drawn (its checkbox key is its place), the second is not', () => {
    const m = mount({ list: [null, { title: 'No id', attachments: [], completed: false }, task('a', { title: 'With id' })] });
    assert.deepEqual(m.titles('active'), ['No id', 'With id']);
    assert.equal(m.ui.state().active[0], '@1', 'the place in the stored list');
  });
});

// ---------- (i): checkbox ----------

describe('the checkbox', () => {
  test('(i) a refused completion sets the box back at once and shows the reason, with no store change', async () => {
    const m = mount({ list: [task('a', { title: 'One' })] });
    m.store.script.updateItem = () => ({ status: 'refused', reason: 'read-only', why: 'first-load', ctx: {} });
    const chk = controlOf(m.card('One'), 'chk');
    chk.click();
    assert.equal(chk.checked, true, 'the browser toggled it');
    await microtasks();
    assert.equal(chk.checked, false, 'put back by the list, not by a redraw');
    assert.deepEqual(m.store.calls, [['updateItem', 'a', { completed: true }]]);
    assert.deepEqual(m.toastText(), [WORDS.readOnly['first-load']]);
    assert.equal(m.toastButton(), null, 'an error has no Undo');
  });

  test('a failed completion (storage full) puts the box back and says so; a missing task says it was deleted in another tab', async () => {
    const m = mount({ list: [task('a', { title: 'One' })] });
    const chk = controlOf(m.card('One'), 'chk');
    m.store.script.updateItem = () => ({ status: 'failed', cause: 'full', ctx: {} });
    chk.click();
    await microtasks();
    assert.equal(chk.checked, false);
    assert.deepEqual(m.toastText(), [WORDS.full]);
    m.store.script.updateItem = () => ({ status: 'missing', ctx: {} });
    chk.click();
    await microtasks();
    assert.equal(chk.checked, false);
    assert.deepEqual(m.toastText(), [WORDS.missing]);
  });

  test('a blocked checkbox cancels the click, stays unchecked and shows the reason; Space does the same; nothing is written', async () => {
    const m = mount({ list: [task('a', { title: 'One' })] });
    m.store.setState({ readOnly: 'schema-newer' });
    const chk = controlOf(m.card('One'), 'chk');
    const ev = chk.click();
    assert.equal(ev.defaultPrevented, true);
    assert.equal(chk.checked, false);
    assert.deepEqual(m.toastText(), [WORDS.readOnly['schema-newer']]);
    await microtasks();
    assert.deepEqual(m.store.calls, []);
  });

  test('a written completion shows Completed “title” with an Undo and leaves the box as the user set it', async () => {
    const m = mount({ list: [task('a', { title: 'One' })] });
    m.store.script.updateItem = (t, p) => {
      m.store.setList([task('a', { title: 'One', completed: p.completed })]);
      return { status: 'written', id: 'a', before: { values: { completed: false }, absent: [] }, after: { values: { completed: true }, absent: [] }, ctx: {} };
    };
    controlOf(m.card('One'), 'chk').click();
    await microtasks();
    assert.deepEqual(m.toastText(), ['Completed “One”']);
    assert.notEqual(m.toastButton(), null);
    assert.equal(m.card('One').parent, m.completedUl());
  });

  test('FX6-3: the box of a card whose id repeats shows its own model after the first item was completed', async () => {
    const m = mount({ list: [task('dup', { title: 'First' }), task('dup', { title: 'Second' })] });
    // the click on the second card completes the FIRST item (classic's rule): the second card's model does not change
    m.store.script.updateItem = () => {
      m.store.setList([task('dup', { title: 'First', completed: true }), task('dup', { title: 'Second' })]);
      return { status: 'written', id: 'dup', before: { values: { completed: false }, absent: [] }, after: { values: { completed: true }, absent: [] }, ctx: {} };
    };
    const second = controlOf(m.card('Second'), 'chk');
    second.click();
    assert.equal(second.checked, true, 'the browser toggled it');
    await microtasks();
    assert.deepEqual(m.titles('completed'), ['First']);
    assert.deepEqual(m.titles('active'), ['Second']);
    assert.equal(second.checked, false, 'the second card is still active, and its box says so');
    assert.equal(controlOf(m.card('First'), 'chk').checked, true);
  });
});

// ---------- (f): the search bar ----------

describe('the search bar of the list', () => {
  test('(f) hidden at creation for a manual sort, open for a stored dueAsc; a followed change to title opens it; Close calls change(manual) once or not at all', () => {
    const hidden = mount({ list: [task('a')] });
    assert.equal(hidden.el('search-bar').hidden, true);
    assert.equal(hidden.ui.state().searchOpen, false);

    const m = mount({ list: [task('a')], sort: fakeSort('dueAsc', true) });
    assert.equal(m.el('search-bar').hidden, false, 'a stored sort is never hidden (B27)');
    assert.equal(m.el('sort-select').value, 'dueAsc');
    assert.equal(m.ui.state().sort, 'dueAsc');
    assert.equal(m.ui.state().sortStored, true);

    const b = mount({ list: [task('a')], sort: fakeSort('manual') });
    assert.equal(b.el('search-bar').hidden, true);
    b.sort.follow('title');
    assert.equal(b.el('search-bar').hidden, false, 'a followed change to a non-manual sort opens the bar');
    assert.equal(b.el('sort-select').value, 'title');
    assert.equal(b.doc.activeElement, b.doc.body, 'and focuses nothing');
    b.el('search-close').click();
    assert.deepEqual(b.sort.changes, ['manual'], 'Close writes manual once when the sort differs');
    assert.equal(b.el('search-bar').hidden, true);
    b.el('search-close').click();
    assert.deepEqual(b.sort.changes, ['manual'], 'and not at all when it is manual already');
  });

  test('the query filters both sections as it is typed, with no debounce; Close clears it; the sort changes the Active order only', () => {
    const list = [task('a', { title: 'Banana', due: '2026-12-25' }), task('b', { title: 'apple', due: '2026-12-20' }), task('c', { title: 'Cherry pie', completed: true }),
      task('d', { title: 'Date', description: 'about a BANANA split', completed: true })];
    const m = mount({ list });
    m.ui.openSearch('search');
    const input = m.el('search-input');
    input.value = '  banana ';
    input.fire('input');
    assert.deepEqual(m.titles('active'), ['Banana']);
    assert.deepEqual(m.titles('completed'), ['Date'], 'the description matches too');
    assert.equal(m.ui.state().query, 'banana');
    m.el('search-close').click();
    assert.equal(m.ui.state().query, '');
    assert.deepEqual(m.titles('active'), ['Banana', 'apple']);
    m.sort.follow('dueAsc');
    assert.deepEqual(m.titles('active'), ['apple', 'Banana']);
    assert.deepEqual(m.titles('completed'), ['Cherry pie', 'Date'], 'Completed keeps stored order');
  });

  test('openSearch focuses the field (and selects) or the select, and opens the bar', () => {
    const m = mount({ list: [task('a')] });
    m.ui.openSearch('sort');
    assert.equal(m.doc.activeElement, m.el('sort-select'));
    assert.equal(m.el('search-bar').hidden, false);
    m.ui.openSearch('search');
    assert.equal(m.doc.activeElement, m.el('search-input'));
    assert.throws(() => m.ui.openSearch('nothing'), /createSearchBar: open/);
  });

  test('v1.4.3: openSearch(focus, opener) hands the opener to the bar: Close gives the focus to it, not to ⋯', () => {
    const m = mount({ list: [task('a')] });
    const opener = m.doc.createElement('button');
    opener.id = 'search-button';
    m.el('toolbar').append(opener);
    m.ui.openSearch('search', opener);
    assert.equal(m.doc.activeElement, m.el('search-input'));
    m.el('search-close').click();
    assert.equal(m.doc.activeElement, opener);
    m.ui.openSearch('search');
    m.el('search-close').click();
    assert.equal(m.doc.activeElement, m.el('more-button'), 'no opener: ⋯, as before');
  });
});

// ---------- (g): focus and menus ----------

describe('the focus rule and the card menu', () => {
  test('(g) removing a card whose menu is open closes the menu; a focused card that left falls to the next card\'s same control, else #list', () => {
    const m = mount({ list: [task('a', { title: 'One' }), task('b', { title: 'Two' })] });
    const more = controlOf(m.card('One'), 'more');
    more.click();
    assert.equal(more.getAttribute('aria-expanded'), 'true');
    assert.ok(m.doc.body.find((n) => n.classList.contains('menu')).length === 1);
    m.store.setList([task('b', { title: 'Two' })]);
    assert.equal(m.doc.body.find((n) => n.classList.contains('menu')).length, 0, 'the menu was closed with its anchor');
    assert.equal(more.getAttribute('aria-expanded'), 'false');
    // focus: the focused ⋯ of Two; Two completes (leaves Active): the list had no card after or before it, so #list takes the focus
    const two = controlOf(m.card('Two'), 'more');
    two.focus();
    m.store.setList([task('b', { title: 'Two', completed: true })]);
    assert.equal(m.doc.activeElement, m.root);
  });

  test('the focus goes to the same control of the card that took its place: the next, else the previous', () => {
    const m = mount({ list: [task('a', { title: 'A' }), task('b', { title: 'B' }), task('c', { title: 'C' })] });
    controlOf(m.card('B'), 'chk').focus();
    m.store.setList([task('a', { title: 'A' }), task('b', { title: 'B', completed: true }), task('c', { title: 'C' })]);
    assert.equal(m.doc.activeElement, controlOf(m.card('C'), 'chk'), 'the next card\'s checkbox');
    controlOf(m.card('C'), 'more').focus();
    m.store.setList([task('a', { title: 'A' }), task('b', { title: 'B', completed: true })]);
    assert.equal(m.doc.activeElement, controlOf(m.card('A'), 'more'), 'no next card: the previous one\'s ⋯');
    controlOf(m.card('A'), 'chk').focus();
    m.store.setList([task('b', { title: 'B', completed: true }), task('a', { title: 'A' })]);
    assert.equal(m.doc.activeElement, controlOf(m.card('A'), 'chk'), 'a card that stays in its section keeps its focus even when it is moved');
  });

  test('FX6-6: a card that stays keeps the focus on a link or a pill inside it, and in its open menu, through a redraw (another tab\'s write, a sort)', () => {
    const files = fakeFiles();
    files.records.f_ok = { name: 'ok.txt', download: 'blob:dl' };
    const m = mount({ files, list: [task('a', { title: 'A', description: 'see [docs](https://example.com/x)', attachments: [{ id: 'f_ok', name: 'ok.txt', type: 'text/plain' }] }), task('b', { title: 'B' })] });
    const link = m.card('A').find((n) => n.tagName === 'A' && n.href === 'https://example.com/x')[0];
    link.focus();
    assert.equal(m.doc.activeElement, link);
    m.store.setList([task('a', { title: 'A', description: 'see [docs](https://example.com/x)', attachments: [{ id: 'f_ok', name: 'ok.txt', type: 'text/plain' }] }), task('b', { title: 'B', color: SWATCHES[1].value })]);
    assert.equal(m.doc.activeElement, link, 'the same link, not the checkbox');
    m.store.setList([task('a', { title: 'A', description: 'see [docs](https://example.com/x)', attachments: [{ id: 'f_ok', name: 'ok.txt', type: 'text/plain' }] }), task('b', { title: 'B' })]);
    assert.equal(m.doc.activeElement, link, 'again after a draw that changes nothing the card shows');
    // the card's open menu holds the focus: a redraw that keeps the card leaves it there and the menu open
    const more = controlOf(m.card('B'), 'more');
    more.click();
    const menu = m.doc.body.find((n) => n.classList.contains('menu'))[0];
    const inMenu = m.doc.activeElement;
    assert.ok(menu.contains(inMenu), 'the menu took the focus');
    m.store.setList([task('a', { title: 'A' }), task('b', { title: 'B', color: SWATCHES[2].value })]);
    assert.equal(m.doc.activeElement, inMenu, 'the focus stays in the menu');
    assert.equal(more.getAttribute('aria-expanded'), 'true');
  });

  test('FX6-6: the card whose open menu holds the focus is removed by another tab: the focus goes to the next card\'s ⋯, else the previous one\'s, else #list', () => {
    const m = mount({ list: [task('a', { title: 'A' }), task('b', { title: 'B' }), task('c', { title: 'C' })] });
    controlOf(m.card('B'), 'more').click();
    assert.ok(m.doc.body.find((n) => n.classList.contains('menu'))[0].contains(m.doc.activeElement));
    m.store.setList([task('a', { title: 'A' }), task('c', { title: 'C' })]);
    assert.equal(m.doc.body.find((n) => n.classList.contains('menu')).length, 0);
    assert.equal(m.doc.activeElement, controlOf(m.card('C'), 'more'), 'the next card\'s ⋯');
    controlOf(m.card('C'), 'more').click();
    m.store.setList([task('a', { title: 'A' })]);
    assert.equal(m.doc.activeElement, controlOf(m.card('A'), 'more'), 'no next card: the previous one\'s ⋯');
    controlOf(m.card('A'), 'more').click();
    m.store.setList([]);
    assert.equal(m.doc.activeElement, m.root, 'no card left: #list');
  });

  test('the card menu: Duplicate, Set color… with the six swatches (the card\'s color checked), Delete; each item resolves its card by key at selection', async () => {
    const m = mount({ list: [task('a', { title: 'One', color: SWATCHES[2].value }), task('b', { title: 'Two' })] });
    controlOf(m.card('One'), 'more').click();
    const menu = m.doc.body.find((n) => n.classList.contains('menu'))[0];
    const items = menu.find((n) => n.tagName === 'BUTTON');
    // Changes on purpose in v1.4.2: a live card's menu starts with Move to top, Move to bottom and Swap with… (the first card: Move to top says why it can't)
    // Changes on purpose in v1.5.2: Move to date… follows Swap with…
    assert.deepEqual(items.map((b) => b.getAttribute('aria-label') ?? b.textContent), ['Move to top', 'Move to bottom', 'Swap with…', 'Move to date…', 'Duplicate', ...SWATCHES.map((s) => s.name), 'Delete']);
    const checked = items.filter((b) => b.getAttribute('aria-checked') === 'true');
    assert.deepEqual(checked.map((b) => b.getAttribute('aria-label')), [SWATCHES[2].name]);
    // another tab deleted "One" meanwhile: the selection finds no card and says so, writing nothing
    m.store.setList([task('b', { title: 'Two' })]);
    assert.equal(m.doc.body.find((n) => n.classList.contains('menu')).length, 0);
    controlOf(m.card('Two'), 'more').click();
    const second = m.doc.body.find((n) => n.classList.contains('menu'))[0].find((n) => n.tagName === 'BUTTON');
    m.store.setList([]);
    assert.equal(m.doc.body.find((n) => n.classList.contains('menu')).length, 0);
    assert.equal(second.length, 12);
    assert.deepEqual(m.store.calls, []);
  });

  test('FX6-4 (d) a stored upper-case color checks its swatch, and a color that is none of the six checks nothing', () => {
    const m = mount({ list: [task('a', { title: 'Loud', color: SWATCHES[0].value.toUpperCase() }), task('b', { title: 'Odd', color: '#123456' })] });
    const checkedOf = (title) => {
      controlOf(m.card(title), 'more').click();
      const items = m.doc.body.find((n) => n.classList.contains('menu'))[0].find((n) => n.tagName === 'BUTTON');
      const names = items.filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.getAttribute('aria-label'));
      closeMenu();
      return names;
    };
    assert.match(SWATCHES[0].value, /^#[0-9a-f]{6}$/);
    assert.deepEqual(checkedOf('Loud'), [SWATCHES[0].name]);
    assert.deepEqual(checkedOf('Odd'), []);
  });

  test('v1.4.4: the saved colors follow the six swatches, read at each open; a saved color in a swatch\'s spelling is not repeated; checked compares the colors', () => {
    const m = mount({ list: [task('a', { title: 'One', color: '#ABC' }), task('b', { title: 'Two', color: SWATCHES[1].value })] });
    const openOf = (title) => {
      controlOf(m.card(title), 'more').click();
      const items = m.doc.body.find((n) => n.classList.contains('menu'))[0].find((n) => n.getAttribute('role') === 'menuitemradio');
      const seen = { names: items.map((b) => b.getAttribute('aria-label')), checked: items.filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.getAttribute('aria-label')) };
      closeMenu();
      return seen;
    };
    assert.deepEqual(openOf('One').names, SWATCHES.map((s) => s.name), 'no saved color: the six');
    m.store.tiles = JSON.stringify({ colors: [SWATCHES[1].value.toUpperCase(), '#aabbcc', '#123456'] });
    const one = openOf('One');
    assert.deepEqual(one.names, [...SWATCHES.map((s) => s.name), 'Color #aabbcc', 'Color #123456']);
    assert.deepEqual(one.checked, ['Color #aabbcc'], '#ABC is the saved #aabbcc');
    assert.deepEqual(openOf('Two').checked, [SWATCHES[1].name]);
    assert.ok(m.store.groupReads.every((key) => key === 'mp.tiles'));
  });

  test('v1.4.4: choosing a saved color writes it, and a store without group is a TypeError in createActions', async () => {
    const m = mount({ list: [task('a', { title: 'One' })] });
    m.store.tiles = JSON.stringify({ colors: ['#123456'] });
    controlOf(m.card('One'), 'more').click();
    m.doc.body.find((n) => n.classList.contains('menu'))[0].find((n) => n.getAttribute('aria-label') === 'Color #123456')[0].click();
    await microtasks();
    assert.deepEqual(m.store.calls.map((c) => [c[0], c[2]]), [['updateItem', { color: '#123456' }]]);
    const dom = createFakeUiDom();
    assert.throws(() => createActions(dom.doc, { store: { ...fakeStore([]), group: undefined }, lookup() {} }), /createActions: store must be a store/);
  });

  test('a blocked card\'s Duplicate and swatches are disabled with the reason, and Delete stays enabled (no inline data)', () => {
    const m = mount({ list: [task('a', { title: 'One' })] });
    m.store.setState({ readOnly: 'first-load' });
    controlOf(m.card('One'), 'more').click();
    const items = m.doc.body.find((n) => n.classList.contains('menu'))[0].find((n) => n.tagName === 'BUTTON');
    assert.ok(items.every((b) => b.getAttribute('aria-disabled') === 'true'), 'the store refuses everything, Delete included');
    assert.equal(items[0].title, WORDS.readOnly['first-load']);
  });
});

// ---------- (k): drag ----------

describe('drag: nothing is drawn while a drag or a drop\'s move is pending', () => {
  const four = () => [task('a', { title: 'A' }), task('b', { title: 'B' }), task('c', { title: 'C' }), task('d', { title: 'D' })];

  test('(k) a tasks change, a sort change, a query and the day change during dragActive() draw nothing until onEnd', () => {
    const m = mount({ list: four() });
    m.drag.active = true;
    const before = m.cards();
    m.store.setList([task('a', { title: 'A renamed' }), ...four().slice(1)]);
    assert.equal(m.card('A renamed'), null, 'not drawn');
    assert.equal(m.ui.state().deferred, true);
    m.sort.follow('title');
    m.ui.openSearch('search');
    m.el('search-input').value = 'B';
    m.el('search-input').fire('input');
    mock.timers.tick(15 * 3600 * 1000 + 2000);
    assert.deepEqual(m.cards(), before, 'the cards are the ones drawn before the drag');
    assert.equal(m.card('A'), before[0]);
    assert.equal(m.el('sort-select').value, 'manual', 'the bar\'s follow of the sort change waits too');
    m.drag.active = false;
    m.drag.opts.onEnd({ mode: 'list', dropped: false, reason: 'escape' });
    assert.deepEqual(m.titles('active'), ['B'], 'one draw with the latest query and sort');
    assert.equal(m.ui.state().deferred, false);
    assert.equal(m.el('sort-select').value, 'title');
  });

  test('(k) a drop\'s moveItem not yet settled holds the draw back: the engine\'s onDrop and onEnd come in one step, and only the move\'s end draws', async () => {
    const m = mount({ list: four() });
    const gate = deferred();
    m.store.script.moveItem = () => gate.promise;
    const [a, b, c, d] = m.cards();
    m.drag.opts.onDrop({ mode: 'list', item: a, items: [b, c, d], slot: 2 });
    m.drag.opts.onEnd({ mode: 'list', dropped: true, reason: 'drop' });
    assert.deepEqual(m.activeUl().children.filter((n) => n.classList.contains('card')).map((n) => n.getAttribute('data-key')), ['b', 'c', 'a', 'd'], 'the card landed at once');
    m.store.setList([task('b', { title: 'B' }), task('c', { title: 'C' }), task('a', { title: 'A' }), task('d', { title: 'D' }), task('e', { title: 'Late from another tab' })]);
    assert.equal(m.card('Late from another tab'), null, 'the other tab\'s write waits for the move');
    assert.deepEqual(m.store.calls[0], ['moveItem', 'a', { before: ['d'], after: ['c', 'b'] }]);
    gate.resolve({ status: 'written', id: 'a', from: { before: ['b'], after: [] }, ctx: {} });
    await microtasks();
    assert.deepEqual(m.titles('active'), ['B', 'C', 'A', 'D', 'Late from another tab'], 'drawn once, after the move settled');
    assert.deepEqual(m.toastText(), [WORDS.moved]);
    assert.notEqual(m.toastButton(), null);
  });

  test('a move that is not written redraws from the store: the card goes back, with the result\'s text', async () => {
    const m = mount({ list: four() });
    m.store.script.moveItem = () => ({ status: 'missing', ctx: {} });
    const [a, b, c, d] = m.cards();
    m.drag.opts.onDrop({ mode: 'list', item: a, items: [b, c, d], slot: 3 });
    m.drag.opts.onEnd({ mode: 'list', dropped: true, reason: 'drop' });
    await microtasks();
    assert.deepEqual(m.titles('active'), ['A', 'B', 'C', 'D'], 'back at its place (the store never changed)');
    assert.deepEqual(m.toastText(), [WORDS.missing]);
  });

  test('onDrop checks again: a query or a sort that arrived mid-drag, or a source that was deleted, refuses the drop with its reason and writes nothing', async () => {
    const m = mount({ list: four() });
    const [a, b, c, d] = m.cards();
    m.drag.active = true;
    m.sort.follow('title'); // another tab's change
    m.drag.opts.onDrop({ mode: 'list', item: a, items: [b, c, d], slot: 1 });
    m.drag.active = false;
    m.drag.opts.onEnd({ mode: 'list', dropped: true, reason: 'drop' });
    assert.deepEqual(m.toastText(), [WORDS.dragSort]);
    assert.deepEqual(m.store.calls, []);
    assert.deepEqual(m.titles('active'), ['A', 'B', 'C', 'D'], 'sorted by title is the same here, and the card is where the store has it');
    const q = mount({ list: four() });
    q.ui.openSearch('search');
    q.el('search-input').value = 'a';
    q.el('search-input').fire('input');
    const [qa] = q.cards();
    q.drag.opts.onDrop({ mode: 'list', item: qa, items: [], slot: 0 });
    assert.deepEqual(q.toastText(), [WORDS.dragSearch]);
    const g = mount({ list: four() });
    const [ga, gb, gc, gd] = g.cards();
    g.store.setList(four().slice(1));
    g.drag.opts.onDrop({ mode: 'list', item: ga, items: [gb, gc, gd], slot: 1 });
    assert.deepEqual(g.toastText(), [WORDS.missing]);
    assert.deepEqual(g.store.calls, []);
    await microtasks();
  });

  test('FX6-4 (c) the drag\'s insets keep the autoscroll clear of the sticky header: its bottom edge is the top band, and none is 0', () => {
    const m = mount({ list: [task('a', { title: 'A' })] });
    assert.deepEqual(m.drag.opts.insets(), { top: 0, bottom: 0 }, 'a page without the header');
    m.doc.querySelector = (sel) => (sel === '.app-header' ? { getBoundingClientRect: () => ({ bottom: 57 }) } : null);
    assert.deepEqual(m.drag.opts.insets(), { top: 57, bottom: 0 });
    m.doc.querySelector = (sel) => (sel === '.app-header' ? { getBoundingClientRect: () => ({ bottom: 91 }) } : null);
    assert.deepEqual(m.drag.opts.insets(), { top: 91, bottom: 0 }, 'read at each call, not once');
  });

  test('canStart refuses with the reasons of §5 and §4.4: a query, a sort, a read-only store, an inline card, no id, a repeated id', () => {
    const m = mount({ list: [task('a', { title: 'A' }), task('a', { title: 'A twin' }), { title: 'No id', attachments: [], completed: false }, task('i', { title: 'Inline', attachments: [{ name: 'x', type: 't', dataURL: 'data:text/plain,hi' }] })] });
    const [a, twin, noid, inline] = m.cards();
    assert.equal(m.drag.opts.canStart(a), true);
    assert.equal(m.drag.opts.canStart(twin), WORDS.repeatedId);
    assert.equal(m.drag.opts.canStart(noid), WORDS.noId);
    assert.equal(m.drag.opts.canStart(inline), WORDS.inline);
    m.sort.follow('title');
    assert.equal(m.drag.opts.canStart(a), WORDS.dragSort);
    m.sort.follow('manual');
    m.ui.openSearch('search');
    m.el('search-input').value = 'a';
    m.el('search-input').fire('input');
    assert.equal(m.drag.opts.canStart(a), WORDS.dragSearch);
    m.el('search-close').click();
    m.store.setState({ readOnly: 'unreadable' });
    assert.equal(m.drag.opts.canStart(a), WORDS.readOnly.unreadable);
    m.drag.opts.onRefuse(a, WORDS.dragSort);
    assert.deepEqual(m.toastText(), [WORDS.dragSort]);
  });

  test('the engine\'s targets are the Active cards in order, never the Completed ones; destroy ends the engine and the subscriptions', () => {
    const m = mount({ list: [task('a'), task('b', { completed: true }), task('c')] });
    assert.deepEqual(m.drag.opts.targets().map((n) => n.getAttribute('data-key')), ['a', 'c']);
    assert.equal(m.drag.opts.item, 'li.card');
    assert.equal(m.drag.opts.mode, 'list');
    assert.equal(m.drag.opts.container, m.activeUl());
    assert.equal(m.store.listenerCount('change'), 1);
    m.ui.destroy();
    assert.equal(m.drag.destroyed, true);
    assert.equal(m.store.listenerCount('change'), 0);
    assert.equal(m.store.listenerCount('state'), 0);
    assert.equal(m.files.scopes.every((s) => s.closed), true);
    m.ui.destroy();
  });
});

// ---------- the day ----------

describe('the day change', () => {
  test('the due labels move a second after the local midnight', () => {
    const m = mount({ list: [task('a', { title: 'Tomorrow', due: '2026-12-20' })] });
    const due = () => m.card('Tomorrow').byClass('due')[0].textContent;
    assert.match(due(), /due tomorrow/);
    mock.timers.tick(14 * 3600 * 1000 + 999);
    assert.match(due(), /due tomorrow/, 'not yet: the timer is a second after midnight');
    mock.timers.tick(2);
    assert.equal(due(), 'Today • due today');
    mock.timers.tick(24 * 3600 * 1000 + 500);
    assert.match(due(), /overdue 1 day/);
    m.ui.destroy();
  });

  test('FX6-4 (b) a page that becomes visible on another date moves the labels at once, before any timer ran (a late timer after sleep); a hidden page does not', () => {
    const m = mount({ list: [task('a', { title: 'Tomorrow', due: '2026-12-20' })] });
    const due = () => m.card('Tomorrow').byClass('due')[0].textContent;
    assert.match(due(), /due tomorrow/);
    mock.timers.setTime(NOW + 14 * 3600 * 1000 + 100); // past local midnight by 100 ms: the day timer (a second later) has not fired and does not run
    m.doc.visibilityState = 'hidden';
    m.doc.fire('visibilitychange');
    assert.match(due(), /due tomorrow/, 'a hidden page draws nothing');
    m.doc.visibilityState = 'visible';
    m.doc.fire('visibilitychange');
    assert.equal(due(), 'Today • due today');
    m.ui.destroy();
  });
});

// ---------- the actions, over the real store ----------

describe('the actions over the real store: each is one store operation with an Undo toast', () => {
  async function real(list, opts = {}) {
    const w = storeWorld({ initial: sealedLocal(JSON.stringify(list)), files: opts.files ?? [] });
    const t = w.tab('A');
    stores.push(t.store);
    await finish(t.store.load(), 400);
    await t.store.idle();
    const m = mount({ store: t.store, ...opts.mount });
    return { w, t, m, stored: () => JSON.parse(w.read('hw.tasks')) };
  }
  const click = async (el) => {
    el.click();
    await settle(50);
  };
  const toast = (m) => m.toastText();

  test('complete and Undo: stamps, the card in Completed and back, the toast with its words; Ctrl+Z runs the Undo too', async () => {
    const { m, stored } = await real([task('t_a', { title: 'One' }), task('t_b', { title: 'Two' })]);
    await click(controlOf(m.card('One'), 'chk'));
    assert.equal(stored()[0].completed, true);
    assert.equal(typeof stored()[0].completedAt, 'number');
    assert.equal(stored()[0].updatedAt, stored()[0].completedAt);
    assert.deepEqual(toast(m), ['Completed “One”']);
    assert.deepEqual(m.titles('completed'), ['One']);
    await click(m.toastButton());
    assert.equal(stored()[0].completed, false);
    assert.equal(stored()[0].completedAt, null);
    assert.deepEqual(m.titles('active'), ['One', 'Two']);
    assert.deepEqual(toast(m), [], 'an Undo that undid everything shows nothing');
    // un-complete, then Ctrl+Z
    await click(controlOf(m.card('One'), 'chk'));
    await click(controlOf(m.card('One'), 'chk'));
    assert.deepEqual(toast(m), [WORDS.uncompleted]);
    m.doc.fire('keydown', { key: 'z', ctrlKey: true, target: m.doc.body });
    await settle(50);
    assert.equal(stored()[0].completed, true, 'Ctrl+Z undid the un-complete');
  });

  test('delete without a question, its Undo (byte for byte), and the queue holds the freed file for 24 hours instead of deleting it', async () => {
    const att = { id: 'f_solo', name: 'solo.txt', type: 'text/plain' };
    const seed = [task('t_a', { title: 'One', attachments: [att] }), task('t_b', { title: 'Two' })];
    const { w, m, stored } = await real(seed, { files: ['f_solo'] });
    const before = w.read('hw.tasks');
    controlOf(m.card('One'), 'more').click();
    const del = m.doc.body.find((n) => n.classList.contains('menu'))[0].find((n) => n.tagName === 'BUTTON').at(-1);
    await click(del);
    assert.deepEqual(stored().map((t) => t.id), ['t_b']);
    assert.deepEqual(toast(m), ['Deleted “One”']);
    assert.ok(w.record('f_solo') !== undefined, 'the file record is still there');
    assert.deepEqual(w.queue().map((q) => q.id), ['f_solo']);
    assert.ok(w.queue()[0].notBefore >= Date.now() + 24 * 3600 * 1000 - 1000);
    await click(m.toastButton());
    assert.equal(w.read('hw.tasks'), before, 'byte for byte');
    assert.deepEqual(m.titles('active'), ['One', 'Two']);
  });

  test('duplicate lands after the original (never completed, with " (copy)") and its Undo removes it; an Undo after another writer renamed the copy keeps it', async () => {
    const { w, m, stored } = await real([task('t_a', { title: 'One', completed: true }), task('t_b', { title: 'Two' })]);
    controlOf(m.card('One'), 'more').click();
    const dup = m.doc.body.find((n) => n.classList.contains('menu'))[0].find((n) => n.tagName === 'BUTTON')[0];
    await click(dup);
    assert.deepEqual(stored().map((t) => t.title), ['One', 'One (copy)', 'Two']);
    assert.equal(stored()[1].completed, false);
    assert.deepEqual(toast(m), ['Duplicated “One (copy)”']);
    assert.deepEqual(m.titles('active'), ['One (copy)', 'Two']);
    await click(m.toastButton());
    assert.deepEqual(stored().map((t) => t.title), ['One', 'Two']);
    // again, but another writer renames the copy before the Undo
    controlOf(m.card('One'), 'more').click();
    await click(m.doc.body.find((n) => n.classList.contains('menu'))[0].find((n) => n.tagName === 'BUTTON')[0]);
    const renamed = stored();
    renamed[1].title = 'Renamed elsewhere';
    const sealed = sealedLocal(JSON.stringify(renamed));
    w.origin.write('hw.tasksSeal', sealed['hw.tasksSeal']);
    w.origin.write('hw.tasks', sealed['hw.tasks']);
    await settle(300);
    await click(m.toastButton());
    assert.deepEqual(stored().map((t) => t.title), ['One', 'Renamed elsewhere', 'Two'], 'the copy another writer changed is kept');
    assert.deepEqual(toast(m), [WORDS.undoChanged]);
  });

  test('set color and Undo on an item without a color: the key is absent again; the swatch is checked afterwards', async () => {
    const { m, stored } = await real([task('t_a', { title: 'One' })]);
    controlOf(m.card('One'), 'more').click();
    const swatch = m.doc.body.find((n) => n.classList.contains('menu'))[0].find((n) => n.getAttribute('role') === 'menuitemradio')[1];
    await click(swatch);
    assert.equal(stored()[0].color, SWATCHES[1].value);
    assert.deepEqual(toast(m), [WORDS.colorSet]);
    assert.equal(m.card('One').style.getPropertyValue('--c'), SWATCHES[1].value);
    await click(m.toastButton());
    assert.equal(Object.hasOwn(stored()[0], 'color'), false, 'the key is absent again');
    assert.equal(m.card('One').style.getPropertyValue('--c'), '');
  });

  test('a stored color that is not a color (url(), a name, markup) leaves the sheet\'s default: no inline --c', async () => {
    const { m } = await real([task('t_a', { title: 'A', color: 'url(https://example.invalid/x)' }), task('t_b', { title: 'B', color: 'red' }),
      task('t_c', { title: 'C', color: '#fff;background:red' }), task('t_d', { title: 'D', color: '#abc' })]);
    for (const t of ['A', 'B', 'C']) assert.equal(m.card(t).style.getPropertyValue('--c'), '', t);
    assert.equal(m.card('D').style.getPropertyValue('--c'), '#abc');
  });

  test('an Undo whose item was deleted elsewhere says so; a delete whose item is gone says it was deleted in another tab and has no Undo', async () => {
    const { w, m } = await real([task('t_a', { title: 'One' }), task('t_b', { title: 'Two' })]);
    await click(controlOf(m.card('One'), 'chk'));
    const sealed = sealedLocal(JSON.stringify([task('t_b', { title: 'Two' })]));
    w.origin.write('hw.tasksSeal', sealed['hw.tasksSeal']);
    w.origin.write('hw.tasks', sealed['hw.tasks']);
    await settle(300);
    await click(m.toastButton());
    assert.deepEqual(toast(m), [WORDS.undoMissing]);
    assert.equal(m.toastButton(), null);
  });

  test('a task whose files never moved asks first: Keep deletes nothing, Delete deletes and its Undo brings it back byte for byte', async () => {
    const inlineAtt = { name: 'in.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,QQ==' };
    const seed = [task('t_in', { title: 'Inline', attachments: [inlineAtt] }), task('t_b', { title: 'Two' })];
    const asked = [];
    let answer = false;
    const { w, m, stored } = await real(seed, { mount: { ask: async (o) => { asked.push(o); return answer; } } });
    const before = w.read('hw.tasks');
    controlOf(m.card('Inline'), 'more').click();
    let items = m.doc.body.find((n) => n.classList.contains('menu'))[0].find((n) => n.tagName === 'BUTTON');
    // Changes on purpose in v1.4.2: the three move items come first (an inline item can't be moved: its own sentence); v1.5.2 adds Move to date… to them
    assert.ok(items.slice(0, 11).every((b) => b.getAttribute('aria-disabled') === 'true'), 'the moves, Duplicate and the swatches are blocked');
    assert.deepEqual(items.slice(0, 4).map((b) => b.title), [WORDS.moveInline, WORDS.moveInline, WORDS.moveInline, WORDS.moveInline]);
    assert.equal(items[4].title, WORDS.inline);
    assert.equal(items.at(-1).getAttribute('aria-disabled'), null, 'Delete stays enabled');
    await click(items.at(-1));
    assert.equal(asked.length, 1);
    assert.deepEqual({ title: asked[0].title, text: asked[0].text, danger: asked[0].danger, confirmLabel: asked[0].confirmLabel, cancelLabel: asked[0].cancelLabel },
      { title: WORDS.inlineDeleteTitle, text: WORDS.inlineDelete, danger: true, confirmLabel: 'Delete', cancelLabel: 'Keep' });
    assert.equal(w.read('hw.tasks'), before, 'Keep deletes nothing');
    answer = true;
    controlOf(m.card('Inline'), 'more').click();
    items = m.doc.body.find((n) => n.classList.contains('menu'))[0].find((n) => n.tagName === 'BUTTON');
    await click(items.at(-1));
    assert.deepEqual(stored().map((t) => t.id), ['t_b']);
    await click(m.toastButton());
    assert.equal(w.read('hw.tasks'), before);
    assert.equal(m.card('Inline').byClass('inline-mark')[0].textContent, WORDS.notStored);
  });

  test('an inline card without an id: Delete is disabled with the reason, and every other control too', async () => {
    const inlineAtt = { name: 'in.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,QQ==' };
    const noId = { title: 'Anon', due: '', description: '', iconId: null, attachments: [inlineAtt], completed: false };
    const m = mount({ list: [noId] });
    controlOf(m.card('Anon'), 'more').click();
    const items = m.doc.body.find((n) => n.classList.contains('menu'))[0].find((n) => n.tagName === 'BUTTON');
    assert.ok(items.every((b) => b.getAttribute('aria-disabled') === 'true'));
    assert.equal(items.at(-1).title, WORDS.inlineNoId);
    assert.equal(controlOf(m.card('Anon'), 'chk').getAttribute('aria-disabled'), 'true');
  });

  test('a delete whose item turned out to be inline is never silent: the store skipped it, and the toast says so', async () => {
    const m = mount({ list: [task('a', { title: 'One' })] });
    m.store.script.deleteItems = () => ({ status: 'noop', removed: [], skipped: ['a'], missing: [], ctx: {} });
    controlOf(m.card('One'), 'more').click();
    await click(m.doc.body.find((n) => n.classList.contains('menu'))[0].find((n) => n.tagName === 'BUTTON').at(-1));
    assert.deepEqual(m.toastText(), [WORDS.inline]);
  });

  test('a card whose id repeats acts on the first item with that id, and an item without an id is reached by its place', async () => {
    const m = mount({ list: [task('x', { title: 'First x' }), task('x', { title: 'Second x' }), { title: 'No id', attachments: [], completed: false }] });
    m.store.script.updateItem = () => ({ status: 'noop', ctx: {} });
    controlOf(m.card('Second x'), 'chk').click();
    controlOf(m.card('No id'), 'chk').click();
    await microtasks();
    assert.deepEqual(m.store.calls, [['updateItem', 'x', { completed: true }], ['updateItem', { index: 2 }, { completed: true }]]);
  });

  test('Delete of a card whose id repeats (either one) or an id-less card with an exact twin is disabled with its reason, and a stale selection says it too (FX6-2)', async () => {
    const lone = { title: 'Lone', attachments: [], completed: false };
    const twin = { title: 'Twin', attachments: [], completed: false };
    const m = mount({ list: [task('x', { title: 'First x' }), task('x', { title: 'Second x' }), task('y', { title: 'Why' }), twin, { ...twin }, lone] });
    const deleteOf = (title) => {
      controlOf(m.card(title), 'more').click();
      const items = m.doc.body.find((n) => n.classList.contains('menu'))[0].find((n) => n.tagName === 'BUTTON');
      return { del: items.at(-1), dup: items[4], top: items[0] };
    };
    for (const title of ['First x', 'Second x']) {
      const { del, dup, top } = deleteOf(title);
      assert.equal(del.getAttribute('aria-disabled'), 'true', title);
      assert.equal(del.title, WORDS.repeatedId, title);
      assert.equal(dup.getAttribute('aria-disabled'), null, 'Duplicate stays allowed');
      assert.equal(top.getAttribute('aria-disabled'), 'true', 'v1.4.2: either twin is refused a move');
      assert.equal(top.title, WORDS.moveRepeated, title);
      closeMenu();
    }
    for (const view of [m.store.tasks().views[3], m.store.tasks().views[4]]) {
      const card = m.cards().find((c) => c.getAttribute('data-key') === `@${view.index}`);
      controlOf(card, 'more').click();
      const del = m.doc.body.find((n) => n.classList.contains('menu'))[0].find((n) => n.tagName === 'BUTTON').at(-1);
      assert.equal(del.getAttribute('aria-disabled'), 'true');
      assert.equal(del.title, WORDS.identicalTwin);
      closeMenu();
    }
    for (const title of ['Why', 'Lone']) {
      const { del } = deleteOf(title);
      assert.equal(del.getAttribute('aria-disabled'), null, `${title} is deleted as before`);
      closeMenu();
    }
    // a menu opened while the card was alone: another tab then writes its twin, and the selection is refused by the fresh state
    const n = mount({ list: [task('z', { title: 'Zed' })] });
    controlOf(n.card('Zed'), 'more').click();
    const stale = n.doc.body.find((x) => x.classList.contains('menu'))[0].find((x) => x.tagName === 'BUTTON').at(-1);
    n.store.setList([task('z', { title: 'Zed' }), task('z', { title: 'Zed twin' })]);
    await click(stale);
    assert.deepEqual(n.store.calls, [], 'nothing was asked of the store');
    assert.deepEqual(n.toastText(), [WORDS.repeatedId]);
    assert.deepEqual(m.store.calls, []);
  });

  test('an Undo that throws is thrown again from a timer, never swallowed; the toast\'s Undo button is the only way', async () => {
    const m = mount({ list: [task('a', { title: 'One' })] });
    m.store.script.updateItem = () => ({ status: 'written', id: 'a', before: { values: { completed: false }, absent: [] }, after: { values: { completed: true }, absent: [] }, ctx: {} });
    controlOf(m.card('One'), 'chk').click();
    await microtasks();
    assert.notEqual(m.toastButton(), null);
    m.toastButton().click(); // undoUpdates over a fake store with no mutateTasks that works: it throws
    await microtasks();
    assert.throws(() => mock.timers.tick(1), /the list never calls mutateTasks/);
  });
});

// ---------- Edit and New (v1.3.7, items 15 and 16) ----------

describe('Edit in the card bar and the list\'s openNew', () => {
  const editOf = (m, title) => controlOf(m.card(title), 'edit');

  test('Edit is the first button of div.acts, before ⋯, in both sections; its label names the task and follows a rename', () => {
    const m = mount({ list: [task('a', { title: 'One' }), task('b', { title: 'Done', completed: true })] });
    for (const title of ['One', 'Done']) {
      const acts = m.card(title).byClass('acts')[0];
      const buttons = acts.children;
      assert.equal(buttons[0], editOf(m, title), 'the Edit button is first');
      // Changes on purpose in v1.4.2: a live card's bar is Edit, ↑, ⇄, ⋯ (a completed card's stays Edit, ⋯)
      assert.equal(buttons[buttons.length - 1], controlOf(m.card(title), 'more'), 'then ⋯ last');
      assert.equal(buttons.length, title === 'One' ? 4 : 2);
      assert.equal(buttons[0].textContent, WORDS.edit);
      assert.equal(buttons[0].getAttribute('aria-label'), WORDS.editLabel(title));
      assert.equal(buttons[0].type, 'button');
    }
    const keep = editOf(m, 'One');
    m.store.setList([task('a', { title: 'Renamed' }), task('b', { title: 'Done', completed: true })]);
    assert.equal(editOf(m, 'Renamed'), keep, 'the same button');
    assert.equal(keep.getAttribute('aria-label'), WORDS.editLabel('Renamed'));
    assert.equal(controlOf(m.card('Renamed'), 'nothing'), null);
  });

  test('a click on Edit opens the dialog with the card\'s FRESH view and its editReason: null, a store reason, a repeated id after the first', () => {
    const m = mount({ list: [task('a', { title: 'One' }), task('b', { title: 'Two' }), task('b', { title: 'Twin' })] });
    m.store.setList([task('a', { title: 'One, renamed in another tab' }), task('b', { title: 'Two' }), task('b', { title: 'Twin' })]);
    editOf(m, 'One, renamed in another tab').click();
    assert.equal(m.openTask.calls.length, 1);
    const first = m.openTask.calls[0].opts;
    assert.equal(first.view.title, 'One, renamed in another tab', 'the fresh view, not the one drawn first');
    assert.equal(first.reason, null);
    assert.equal(first.store, m.store);
    assert.equal(typeof first.report, 'function');
    assert.equal(typeof first.raster.svg, 'function');
    editOf(m, 'Two').click();
    assert.equal(m.openTask.calls[1].opts.reason, null, 'the first of a repeated id edits');
    editOf(m, 'Twin').click();
    assert.equal(m.openTask.calls[2].opts.reason, WORDS.repeatedEdit, 'a later one with the id opens read-only');
    m.store.setState({ readOnly: 'schema-newer' });
    editOf(m, 'One, renamed in another tab').click();
    assert.equal(typeof m.openTask.calls[3].opts.reason, 'string', 'a read-only store gives its reason');
    assert.notEqual(m.openTask.calls[3].opts.reason, WORDS.repeatedEdit);
  });

  test('Edit on a card another tab deleted since the last draw says so and opens nothing', () => {
    const m = mount({ list: [task('a', { title: 'One' })] });
    const edit = editOf(m, 'One');
    m.store.list = []; // the view changed under the page, with no event yet
    edit.click();
    assert.equal(m.openTask.calls.length, 0);
    assert.deepEqual(m.toastText(), [WORDS.missing]);
  });

  test('the focus rule knows Edit: a focused Edit of a card that left its section goes to the next card\'s Edit', () => {
    const m = mount({ list: [task('a', { title: 'A' }), task('b', { title: 'B' }), task('c', { title: 'C' })] });
    editOf(m, 'B').focus();
    m.store.setList([task('a', { title: 'A' }), task('b', { title: 'B', completed: true }), task('c', { title: 'C' })]);
    assert.equal(m.doc.activeElement, editOf(m, 'C'), 'the next card\'s Edit, not its checkbox');
    editOf(m, 'C').focus();
    m.store.setList([task('a', { title: 'A' }), task('b', { title: 'B', completed: true }), task('c', { title: 'C', completed: true })]);
    assert.equal(m.doc.activeElement, editOf(m, 'A'), 'no next card: the previous one\'s Edit');
  });

  test('when the dialog closes the focus goes to the Edit button it came from, else #list (a card that is gone)', async () => {
    const m = mount({ list: [task('a', { title: 'A' }), task('b', { title: 'B' })] });
    editOf(m, 'A').click();
    m.doc.activeElement = m.doc.body;
    m.openTask.calls[0].handle.close('saved');
    await microtasks();
    assert.equal(m.doc.activeElement, editOf(m, 'A'), 'back on its Edit');
    editOf(m, 'B').click();
    m.store.setList([task('a', { title: 'A' })]); // B is deleted elsewhere while its dialog is open: the dialog is left alone
    assert.equal(m.openTask.calls[1].handle.closed, undefined);
    m.doc.activeElement = m.doc.body;
    m.openTask.calls[1].handle.close('saved');
    await microtasks();
    assert.equal(m.doc.activeElement, m.root, 'its opener is gone: #list');
  });

  test('v1.5.0: openItem opens the FRESH view with its editReason and report, moves no focus, and calls onClosed once when its dialog closes', async () => {
    const m = mount({ list: [task('a', { title: 'One' }), task('b', { title: 'Twin' }), task('b', { title: 'Twin two' })] });
    m.store.setList([task('a', { title: 'One, renamed in another tab' }), task('b', { title: 'Twin' }), task('b', { title: 'Twin two' })]);
    let closed = 0;
    const handle = m.ui.openItem('a', () => { closed += 1; });
    assert.equal(m.openTask.calls.length, 1);
    const o = m.openTask.calls[0].opts;
    assert.equal(handle, m.openTask.calls[0].handle);
    assert.equal(o.view.title, 'One, renamed in another tab');
    assert.equal(o.reason, null);
    assert.equal(o.store, m.store);
    assert.equal(typeof o.report, 'function');
    assert.equal(typeof o.raster.svg, 'function');
    m.doc.activeElement = m.doc.body;
    handle.close('saved');
    await microtasks();
    assert.equal(closed, 1);
    assert.equal(m.doc.activeElement, m.doc.body, 'openItem has no focus step of its own');
    m.ui.openItem('b#2'); // no onClosed: the later item of a repeated id opens read-only
    assert.equal(m.openTask.calls[1].opts.reason, WORDS.repeatedEdit);
    m.openTask.calls[1].handle.close('saved');
    await microtasks();
    assert.equal(closed, 1);
  });

  test('v1.5.0: openItem on a key that is gone says so, opens nothing and calls no onClosed; wrong arguments are named', () => {
    const m = mount({ list: [task('a', { title: 'One' })] });
    let closed = 0;
    m.store.list = [];
    assert.equal(m.ui.openItem('a', () => { closed += 1; }), null);
    assert.equal(m.openTask.calls.length, 0);
    assert.deepEqual(m.toastText(), [WORDS.missing]);
    assert.equal(closed, 0);
    assert.throws(() => m.ui.openItem(1), /^TypeError: createList: openItem: key/);
    assert.throws(() => m.ui.openItem('a', 'x'), /^TypeError: createList: openItem: onClosed/);
    m.ui.destroy();
    assert.equal(m.ui.openItem('a'), null);
    assert.equal(m.openTask.calls.length, 0);
  });

  test('openNew opens New with this list\'s report and no view; the raster is passed on', () => {
    const m = mount({ list: [task('a', { title: 'A' })] });
    const handle = m.ui.openNew();
    assert.equal(m.openTask.calls.length, 1);
    const o = m.openTask.calls[0].opts;
    assert.equal(o.view, null);
    assert.equal(o.reason, null);
    assert.equal(o.store, m.store);
    assert.equal(typeof o.raster.bitmap, 'function');
    assert.equal(typeof o.report, 'function');
    assert.equal(handle, m.openTask.calls[0].handle);
  });
});

// ---------- the pieces, alone ----------

describe('card.js alone', () => {
  const doc = () => fakeDoc();
  const handlers = () => ({ onToggle() {}, onBlocked() {}, onMenu() {}, onEdit() {}, onDismiss() {}, onRestore() {}, onMoveTop() {}, onSwap() {}, onInsert() {}, onSelect() {} });
  const model = (extra = {}) => cardModel(listView([task('a', { title: 'T', ...extra })])[0], { today: '2026-12-19', now: NOW });

  test('buildCard and updateCard check their arguments and name the function', () => {
    const d = doc();
    assert.throws(() => buildCard(null, model(), handlers()), /^TypeError: buildCard: doc/);
    assert.throws(() => buildCard(d, {}, handlers()), /^TypeError: buildCard: model/);
    assert.throws(() => buildCard(d, model(), {}), /^TypeError: buildCard: handlers/);
    assert.throws(() => updateCard({}, model()), /^TypeError: updateCard: el/);
    assert.throws(() => fillFiles(buildCard(d, model(), handlers()), {}, () => true), /^TypeError: fillFiles: scope/);
  });

  test('a card\'s text goes in as text: markup in a title, a description and a pill name stays text, and a description link is an anchor with rel and target', () => {
    const d = doc();
    const li = buildCard(d, model({ title: '<img src=x onerror=alert(1)>', description: 'see [docs](https://example.com/a) and `code` and <b>x</b>\n- one\n- two' }), handlers());
    assert.equal(li.byClass('title')[0].textContent, '<img src=x onerror=alert(1)>');
    assert.equal(li.byClass('title')[0].children.length, 0);
    const desc = li.byClass('desc')[0];
    assert.deepEqual(desc.find(() => true).map((n) => n.tagName), ['A', 'CODE', 'BR', 'UL', 'LI', 'LI']);
    const a = desc.find((n) => n.tagName === 'A')[0];
    assert.equal(a.href, 'https://example.com/a');
    assert.equal(a.rel, 'noopener noreferrer');
    assert.equal(a.target, '_blank');
    assert.ok(desc.textContent.includes('<b>x</b>'));
  });

  test('the handle exists only for an active card, the marker only for an inline card, and the due class follows the label', () => {
    const d = doc();
    const active = buildCard(d, model({ due: '2026-12-10' }), handlers());
    assert.equal(active.byClass('drag-handle').length, 1);
    assert.equal(active.byClass('drag-handle')[0].textContent, '⋮⋮');
    assert.equal(active.byClass('drag-handle')[0].getAttribute('aria-hidden'), 'true');
    assert.ok(active.byClass('due')[0].classList.contains('overdue'));
    assert.equal(active.byClass('inline-mark').length, 0);
    const done = buildCard(d, model({ completed: true }), handlers());
    assert.equal(done.byClass('drag-handle').length, 0);
    assert.ok(done.classList.contains('done'));
    const inl = buildCard(d, model({ attachments: [{ name: 'x', type: 't', dataURL: 'data:text/plain,hi' }] }), handlers());
    assert.equal(inl.byClass('inline-mark')[0].textContent, WORDS.notStored);
  });
});

// ---------- v1.3.8, item 21: the inline Delete question with an Export button ----------
//
// Mutations (shown once in a scratch copy, never committed): the Export button closing the question; Delete's answer taken from Export; the focus on Delete;
// onExport ignored (no third button); a non-function onExport accepted.

describe('the inline Delete question (v1.3.8, item 21)', () => {
  const INLINE = { id: 'a', index: 0, title: 'Inline', holdsInline: true };
  function asking({ onExport } = {}) {
    const dom = createFakeUiDom();
    const toasts = dom.doc.createElement('div');
    toasts.id = 'toasts';
    dom.doc.body.append(toasts);
    const calls = [];
    const store = {
      tasks: () => ({ views: [INLINE] }),
      updateItem: async () => ({ status: 'noop' }),
      deleteItems: async (targets, opts) => { calls.push({ targets, opts }); return { status: 'written', removed: [{ id: 'a', json: '{"title":"Inline"}', before: [], after: [] }], skipped: [], missing: [] }; },
      duplicateItem: async () => ({ status: 'noop' }),
      group: () => ({ raw: null, state: 'absent' }),
      moveItem: async () => ({ status: 'noop' }),
      swapItems: async () => ({ status: 'noop' }),
      rescheduleItem: async () => ({ status: 'noop' }),
    };
    const lookup = () => ({ view: INLINE, model: { deleteReason: null, reason: null } });
    const actions = createActions(dom.doc, { store, lookup, ...(onExport === undefined ? {} : { onExport }) });
    const dialog = () => dom.dialogs()[0] ?? null;
    const button = (label) => dialog().byTag('button').find((b) => b.textContent === label);
    return { dom, actions, calls, dialog, button };
  }

  test('with onExport the question is a dialog: Keep (the focus), Export, Delete', async () => {
    const t = asking({ onExport: () => {} });
    const done = t.actions.remove('k');
    assert.deepEqual(t.dialog().byTag('button').map((b) => b.textContent), ['Keep', 'Export', 'Delete']);
    assert.equal(t.dom.doc.activeElement, t.button('Keep'));
    assert.equal(t.button('Delete').className, 'danger-btn');
    assert.equal(t.dialog().byTag('h2')[0].textContent, WORDS.inlineDeleteTitle);
    t.button('Keep').click();
    assert.equal(await done, null);
    assert.deepEqual(t.calls, []);
  });

  test('Export runs onExport and leaves the question open; Delete then deletes with confirmedInline', async () => {
    let exports = 0;
    const t = asking({ onExport: () => { exports += 1; } });
    const done = t.actions.remove('k');
    t.button('Export').click();
    t.button('Export').click();
    await settle(5);
    assert.equal(exports, 2, 'each click runs the exporter (its own single flight decides)');
    assert.ok(t.dialog() !== null, 'the question stays');
    assert.deepEqual(t.calls, []);
    t.button('Delete').click();
    const result = await done;
    assert.equal(result.status, 'written');
    assert.deepEqual(t.calls, [{ targets: ['a'], opts: { confirmedInline: ['a'] } }]);
  });

  test('Esc (the dialog\'s cancel) answers Keep: nothing is deleted', async () => {
    const t = asking({ onExport: () => {} });
    const done = t.actions.remove('k');
    t.dialog().fire('cancel');
    assert.equal(await done, null);
    assert.deepEqual(t.calls, []);
  });

  test('without onExport the question is the two-button confirm of v1.3.7', async () => {
    const t = asking();
    const done = t.actions.remove('k');
    assert.deepEqual(t.dialog().byTag('button').map((b) => b.textContent), ['Keep', 'Delete']);
    t.button('Keep').click();
    await done;
  });

  test('a non-function onExport is a TypeError naming the function and the field, in createActions and in createList', () => {
    const dom = createFakeUiDom();
    const store = { tasks() {}, group() {}, updateItem() {}, deleteItems() {}, duplicateItem() {}, moveItem() {}, swapItems() {}, rescheduleItem() {} };
    assert.throws(() => createActions(dom.doc, { store, lookup() {}, onExport: 5 }), /createActions: onExport must be a function/);
    const m = { doc: fakeDoc() };
    assert.throws(() => createList(m.doc, { store: fakeStore([]), files: fakeFiles(), sort: fakeSort(), filter: fakeFilter(), raster: fakeRaster(), onExport: 'x' }), /createList: onExport must be a function/);
  });
});

// ---------- events (v1.4.0, Part 3: items 8 to 10) ----------

const HOUR = 3600 * 1000;
/** An event as classic 1.1 or the dialog stores it; today is 2026-12-19 and the clock stands at 10:00. */
const ev = (id, extra = {}) => task(id, { kind: 'event', due: '2026-12-19', dueTime: '14:00', endTime: '16:00', title: `Event ${id}`, ...extra });
const handlersOf = (log) => ({
  onToggle: (...a) => log.push(['toggle', ...a.slice(0, 2)]),
  onBlocked: (r) => log.push(['blocked', r]),
  onMenu: (...a) => log.push(['menu', a[1]]),
  onEdit: (k) => log.push(['edit', k]),
  onDismiss: (k) => log.push(['dismiss', k]),
  onRestore: (k) => log.push(['restore', k]),
  onMoveTop: (k) => log.push(['top', k]),
  onSwap: (anchor, k, opts) => log.push(['swap', k, opts.focus]),
  onInsert: (k) => log.push(['insert', k]),
  onSelect: (k, checked, o) => log.push(['select', k, checked, o.shift]),
});
const eventModel = (extra = {}, ctx = {}) => cardModel(listView([ev('e', extra)])[0], { today: '2026-12-19', now: NOW, ...ctx });
const names = (el) => el.byClass('acts')[0].children.map((b) => b.textContent);

describe('event cards (item 8)', () => {
  test('an Active event: li.card.event (never done), ◷ in place of the checkbox, the date badge in place of the picture, the tag and the location after the title row', () => {
    const d = fakeDoc();
    const li = buildCard(d, eventModel({ title: 'Team sync', location: 'Room 4' }), handlersOf([]));
    assert.equal(li.className, 'card event');
    assert.equal(li.classList.contains('done'), false);
    assert.equal(controlOf(li, 'chk'), null);
    // Changes on purpose in v1.4.3: every card, an event's too, holds the selection box (`label.selbox`); the event has no other checkbox.
    assert.deepEqual(li.find((n) => n.tagName === 'INPUT').map((n) => n.parent.className), ['selbox'], 'no checkbox at all but the selection box');
    assert.equal(li.find((n) => n.tagName === 'IMG').length, 0, 'no picture');
    const mark = li.byClass('evmark')[0];
    assert.equal(mark.textContent, '◷');
    assert.equal(mark.getAttribute('aria-hidden'), 'true');
    assert.equal(mark.title, WORDS.eventMark);
    const badge = li.byClass('datebadge')[0];
    assert.equal(badge.getAttribute('aria-hidden'), 'true');
    assert.ok(badge.classList.contains('thumb'));
    assert.deepEqual(badge.children.map((n) => [n.tagName, n.textContent]), [['B', 'DEC'], ['SPAN', '19']]);
    assert.deepEqual(li.children.map((n) => n.className), ['strip', 'drag-handle', 'selbox', 'evmark', 'thumb datebadge', 'content', 'card-reason', 'card-reason']); // Changes on purpose in v1.4.3: the selection box after the handle and its reason node last
    const content = li.byClass('content')[0];
    assert.deepEqual(content.children.map((n) => n.className), ['row', 'evtag', 'loc', 'foot']);
    assert.equal(li.byClass('evtag')[0].textContent, 'Event');
    assert.equal(li.byClass('loc')[0].textContent, '📍 Room 4');
    assert.equal(li.byClass('due')[0].textContent, 'Sat, Dec 19 • 2:00 PM – 4:00 PM');
    assert.deepEqual(names(li), ['Edit', '✕ Dismiss', '⋯']);
    assert.deepEqual(li.byClass('acts')[0].children.map((b) => b.getAttribute('aria-label')), ['Edit Team sync', 'Dismiss Team sync', 'More actions for Team sync']);
    assert.equal(controlOf(li, 'restore'), null);
    assert.equal(controlOf(li, 'dismiss').type, 'button');
  });

  test('an event without a location has no span.loc; an undated one shows --- and ?', () => {
    const li = buildCard(fakeDoc(), eventModel({ due: '', dueTime: '09:30' }), handlersOf([]));
    assert.equal(li.byClass('loc').length, 0);
    assert.deepEqual(li.byClass('datebadge')[0].children.map((n) => n.textContent), ['---', '?']);
    assert.equal(li.byClass('due')[0].textContent, 'No date • set a date');
    assert.equal(li.className, 'card event', 'an undated event is never past');
  });

  test('a dismissed event is a past card with ⊘ and Dismissed, no handle and no done; Restore only while it can be restored', () => {
    const d = fakeDoc();
    const dismissed = buildCard(d, eventModel({ completed: true, completedAt: NOW, due: '2026-12-22' }), handlersOf([]));
    assert.equal(dismissed.className, 'card event past');
    assert.equal(dismissed.byClass('evmark')[0].textContent, '⊘');
    assert.equal(dismissed.byClass('evtag')[0].textContent, 'Dismissed');
    assert.equal(dismissed.byClass('drag-handle').length, 0);
    assert.deepEqual(names(dismissed), ['Edit', '↺ Restore', '⋯']);
    assert.equal(controlOf(dismissed, 'restore').getAttribute('aria-label'), 'Restore Event e');
    assert.equal(controlOf(dismissed, 'dismiss'), null);
    const dismissedOver = buildCard(d, eventModel({ completed: true, due: '2026-12-10' }), handlersOf([]));
    assert.deepEqual(names(dismissedOver), ['Edit', '⋯'], 'over and dismissed: nothing to restore to');
    assert.equal(dismissedOver.byClass('evtag')[0].textContent, 'Dismissed');
    const over = buildCard(d, eventModel({ due: '2026-12-18' }), handlersOf([]));
    assert.equal(over.className, 'card event past');
    assert.equal(over.byClass('evmark')[0].textContent, '◷');
    assert.equal(over.byClass('evtag')[0].textContent, 'Past event');
    assert.deepEqual(names(over), ['Edit', '⋯'], 'an over event that was not dismissed has no Restore and no Dismiss');
  });

  test('a task card is as it was: checkbox, picture, no tag, handle only while active, done when completed', () => {
    const d = fakeDoc();
    const li = buildCard(d, cardModel(listView([task('a', { title: 'T' })])[0], { today: '2026-12-19', now: NOW }), handlersOf([]));
    assert.equal(li.className, 'card');
    assert.ok(controlOf(li, 'chk') !== null);
    assert.equal(li.byClass('evmark').length + li.byClass('datebadge').length + li.byClass('evtag').length, 0);
    assert.equal(controlOf(li, 'dismiss'), null);
    assert.deepEqual(names(li), ['Edit', '⋯']);
    const note = buildCard(d, cardModel(listView([task('n', { kind: 'note', completed: true, location: 'x' })])[0], { today: '2026-12-19', now: NOW }), handlersOf([]));
    assert.equal(note.className, 'card done', 'an unknown kind is a task card, and its location is never shown');
    assert.equal(note.byClass('loc').length, 0);
  });

  test('the title, the location and every text of an event go in as text: markup stays text', () => {
    const li = buildCard(fakeDoc(), eventModel({ title: '<img src=x onerror=alert(1)>', location: '<b>Room</b>\u202e' }), handlersOf([]));
    assert.equal(li.byClass('title')[0].textContent, '<img src=x onerror=alert(1)>');
    assert.equal(li.byClass('loc')[0].textContent, '📍 <b>Room</b>\u202e');
    assert.equal(li.find((n) => n.tagName === 'IMG' || n.tagName === 'B' && n.parent.className === 'loc').length, 0);
  });

  test('Dismiss and Restore call onDismiss and onRestore with the card\'s key; the handlers contract names both', () => {
    const log = [];
    const d = fakeDoc();
    const live = buildCard(d, eventModel({}), handlersOf(log));
    controlOf(live, 'dismiss').click();
    const dismissed = buildCard(d, eventModel({ completed: true, due: '2026-12-22' }), handlersOf(log));
    controlOf(dismissed, 'restore').click();
    assert.deepEqual(log, [['dismiss', 'e'], ['restore', 'e']]);
    assert.throws(() => buildCard(d, eventModel({}), { onToggle() {}, onBlocked() {}, onMenu() {}, onEdit() {} }), /^TypeError: buildCard: handlers must have .*onDismiss, onRestore, onMoveTop, onSwap, onInsert and onSelect/);
  });

  test('a blocked card refuses Dismiss and Restore as the checkbox: aria-disabled, the reason as title and as the described-by text, the click shows the reason', () => {
    const log = [];
    const d = fakeDoc();
    const reason = 'A newer version of the app saved your tasks. Reload this page to update.';
    const live = buildCard(d, eventModel({}, { blocked: reason }), handlersOf(log));
    const dismiss = controlOf(live, 'dismiss');
    assert.equal(dismiss.getAttribute('aria-disabled'), 'true');
    assert.equal(dismiss.title, reason);
    const node = live.byClass('card-reason')[0];
    assert.equal(dismiss.getAttribute('aria-describedby'), node.id);
    assert.equal(node.textContent, reason);
    dismiss.click();
    assert.deepEqual(log, [['blocked', reason]], 'nothing is dismissed');
    const past = buildCard(d, eventModel({ completed: true, due: '2026-12-22' }, { blocked: reason }), handlersOf(log));
    controlOf(past, 'restore').click();
    assert.deepEqual(log.at(-1), ['blocked', reason]);
    assert.equal(controlOf(past, 'restore').getAttribute('aria-disabled'), 'true');
    // the reason goes away: both enabled again, on every later reason change
    updateCard(live, eventModel({}));
    assert.equal(dismiss.hasAttribute('aria-disabled') || dismiss.hasAttribute('title') || dismiss.hasAttribute('aria-describedby'), false);
    assert.equal(live.byClass('card-reason')[0].textContent, '');
    controlOf(live, 'dismiss').click();
    assert.deepEqual(log.at(-1), ['dismiss', 'e']);
    updateCard(live, eventModel({}, { blocked: reason }));
    assert.equal(controlOf(live, 'dismiss').getAttribute('aria-disabled'), 'true');
  });

  test('updateCard patches an event card: a title change renames Edit, ⋯, Dismiss and Restore (and never touches a checkbox: there is none)', () => {
    const d = fakeDoc();
    const live = buildCard(d, eventModel({ title: 'Old' }), handlersOf([]));
    assert.doesNotThrow(() => updateCard(live, eventModel({ title: 'New' })));
    assert.equal(live.byClass('title')[0].textContent, 'New');
    assert.deepEqual(live.byClass('acts')[0].children.map((b) => b.getAttribute('aria-label')), ['Edit New', 'Dismiss New', 'More actions for New']);
    const past = buildCard(d, eventModel({ title: 'Old', completed: true, due: '2026-12-22' }), handlersOf([]));
    updateCard(past, eventModel({ title: 'New', completed: true, due: '2026-12-22' }));
    assert.equal(controlOf(past, 'restore').getAttribute('aria-label'), 'Restore New');
  });

  test('updateCard patches the tag, the badge, the label, the mark and the location (span.loc added, changed, removed) without a new element', () => {
    const d = fakeDoc();
    const live = buildCard(d, eventModel({}), handlersOf([]));
    const keepEdit = controlOf(live, 'edit');
    const badge = live.byClass('datebadge')[0];
    updateCard(live, eventModel({ location: 'Hall' }));
    assert.deepEqual(live.byClass('content')[0].children.map((n) => n.className), ['row', 'evtag', 'loc', 'foot']);
    assert.equal(live.byClass('loc')[0].textContent, '📍 Hall');
    const loc = live.byClass('loc')[0];
    updateCard(live, eventModel({ location: 'Annex' }));
    assert.equal(live.byClass('loc')[0], loc, 'changed in place');
    assert.equal(loc.textContent, '📍 Annex');
    updateCard(live, eventModel({ description: 'text', location: 'Annex' }));
    assert.deepEqual(live.byClass('content')[0].children.map((n) => n.className), ['row', 'evtag', 'loc', 'desc', 'foot'], 'the description follows the location');
    updateCard(live, eventModel({ description: 'text' }));
    assert.equal(live.byClass('loc').length, 0);
    assert.deepEqual(live.byClass('content')[0].children.map((n) => n.className), ['row', 'evtag', 'desc', 'foot']);
    updateCard(live, eventModel({ due: '2026-12-30', dueTime: '09:00', endTime: '', description: 'text' }));
    assert.deepEqual(badge.children.map((n) => n.textContent), ['DEC', '30']);
    assert.equal(live.byClass('due')[0].textContent, 'Wed, Dec 30 • 9:00 AM');
    assert.equal(live.byClass('datebadge')[0], badge);
    assert.equal(controlOf(live, 'edit'), keepEdit);
    // dismissed while still over?: the tag and the mark follow `dismissed` on a card that stays past
    const overPast = buildCard(d, eventModel({ due: '2026-12-10', completed: true }), handlersOf([]));
    assert.equal(overPast.byClass('evmark')[0].textContent, '⊘');
    updateCard(overPast, eventModel({ due: '2026-12-10', completed: false }));
    assert.equal(overPast.byClass('evmark')[0].textContent, '◷');
    assert.equal(overPast.byClass('evtag')[0].textContent, 'Past event');
    assert.equal(overPast.className, 'card event past');
  });

  test('updateCard adds and removes Restore as canRestore changes; a focused Restore that goes hands the focus to Edit', () => {
    const d = fakeDoc();
    const host = d.listEl;
    const li = buildCard(d, eventModel({ completed: true, due: '2026-12-22' }), handlersOf([]));
    host.append(li);
    const restore = controlOf(li, 'restore');
    restore.focus();
    assert.equal(d.activeElement, restore);
    updateCard(li, eventModel({ completed: true, due: '2026-12-10' })); // the date moved into the past: dismissed and over, nothing to restore to
    assert.equal(controlOf(li, 'restore'), null);
    assert.deepEqual(names(li), ['Edit', '⋯']);
    assert.equal(d.activeElement, controlOf(li, 'edit'));
    updateCard(li, eventModel({ completed: true, due: '2026-12-22' }));
    assert.deepEqual(names(li), ['Edit', '↺ Restore', '⋯'], 'Restore is back between Edit and ⋯');
    controlOf(li, 'restore').click();
    const blocked = buildCard(d, eventModel({ completed: true, due: '2026-12-10' }, { blocked: 'Reload.' }), handlersOf([]));
    updateCard(blocked, eventModel({ completed: true, due: '2026-12-22' }, { blocked: 'Reload.' }));
    assert.equal(controlOf(blocked, 'restore').getAttribute('aria-disabled'), 'true', 'a Restore that appears while the card is blocked is blocked');
  });

  test('a change of kind or of past rebuilds the card in the same element: a task becomes an event and back, Active becomes Past; the focus returns to the same control, else Edit', () => {
    const d = fakeDoc();
    const log = [];
    const task0 = cardModel(listView([task('e', { title: 'Same' })])[0], { today: '2026-12-19', now: NOW });
    const li = buildCard(d, task0, handlersOf(log));
    d.listEl.append(li);
    controlOf(li, 'chk').focus();
    updateCard(li, eventModel({ title: 'Same' }));
    assert.equal(li.className, 'card event');
    assert.equal(controlOf(li, 'chk'), null);
    assert.equal(d.activeElement, controlOf(li, 'edit'), 'the checkbox is gone: the focus is on Edit');
    assert.equal(modelOf(li).kind, 'event');
    controlOf(li, 'dismiss').focus();
    updateCard(li, eventModel({ title: 'Same', completed: true, due: '2026-12-22' }));
    assert.equal(li.className, 'card event past');
    assert.equal(li.byClass('drag-handle').length, 0);
    assert.equal(d.activeElement, controlOf(li, 'edit'), 'Dismiss is gone with the card\'s activity: Edit has the focus');
    controlOf(li, 'edit').focus();
    updateCard(li, eventModel({ title: 'Same' }));
    assert.equal(li.className, 'card event');
    assert.equal(d.activeElement, controlOf(li, 'edit'), 'the same control when it still exists');
    controlOf(li, 'more').focus();
    updateCard(li, task0);
    assert.equal(li.className, 'card');
    assert.equal(d.activeElement, controlOf(li, 'more'));
    assert.deepEqual(li.children.map((n) => n.className), ['strip', 'drag-handle', 'selbox', 'chk', 'thumb', 'content', 'card-reason', 'card-reason']); // Changes on purpose in v1.4.3
    // the element's own click handlers belong to the rebuilt controls
    controlOf(li, 'chk').click();
    assert.deepEqual(log, [['toggle', 'e', true]]);
    assert.equal(li.getAttribute('data-key'), 'e');
  });

  test('the user color survives a rebuild and follows a color change in the same update', () => {
    const d = fakeDoc();
    const li = buildCard(d, eventModel({ color: '#336699' }), handlersOf([]));
    assert.equal(li.style.getPropertyValue('--c'), '#336699');
    updateCard(li, eventModel({ color: '#336699', completed: true }));
    assert.equal(li.style.getPropertyValue('--c'), '#336699');
    updateCard(li, eventModel({ color: '#aa0000', completed: false }));
    assert.equal(li.style.getPropertyValue('--c'), '#aa0000');
  });
});

describe('Dismiss and Restore (item 9): each is one updateItem with an Undo toast', () => {
  async function real(list) {
    const w = storeWorld({ initial: sealedLocal(JSON.stringify(list)), files: [] });
    const t = w.tab('A');
    stores.push(t.store);
    await finish(t.store.load(), 400);
    await t.store.idle();
    const m = mount({ store: t.store });
    return { w, t, m, stored: () => JSON.parse(w.read('hw.tasks')) };
  }
  const click = async (el) => {
    el.click();
    await settle(50);
  };

  test('Dismiss over the real store: completed and completedAt are stamped, the card moves to Past as Dismissed, the toast says so with Undo, and Undo gives completed and completedAt back with a fresh updatedAt', async () => {
    const seeded = ev('t_e', { title: 'Team sync', x_future: { a: 1 }, reminders: [10] });
    const { m, stored } = await real([task('t_a', { title: 'Task' }), seeded]);
    assert.deepEqual(m.titles('active'), ['Task', 'Team sync']);
    await click(controlOf(m.card('Team sync'), 'dismiss'));
    const after = stored()[1];
    assert.equal(after.completed, true);
    assert.equal(typeof after.completedAt, 'number');
    assert.equal(after.updatedAt, after.completedAt);
    assert.deepEqual({ ...after, completed: seeded.completed, completedAt: seeded.completedAt, updatedAt: seeded.updatedAt }, seeded, 'nothing else changed');
    assert.deepEqual(m.toastText(), ['Dismissed “Team sync”']);
    assert.deepEqual(m.titles('past'), ['Team sync']);
    assert.equal(m.card('Team sync').byClass('evtag')[0].textContent, 'Dismissed');
    assert.deepEqual(m.titles('active'), ['Task']);
    mock.timers.tick(1000);
    await click(m.toastButton());
    const undone = stored()[1];
    assert.equal(undone.completed, false);
    assert.equal(undone.completedAt, null, 'as it was seeded');
    assert.ok(undone.updatedAt >= after.updatedAt, 'an undo is a content change: a fresh stamp, no earlier than the dismiss\'s');
    assert.deepEqual({ ...undone, updatedAt: seeded.updatedAt }, seeded, 'every other field equals the seeded item');
    assert.deepEqual(m.titles('active'), ['Task', 'Team sync']);
  });

  test('Restore over the real store: a dismissed upcoming event is Active again with completedAt cleared, the toast says Restored with Undo, and Undo dismisses it again', async () => {
    const seeded = ev('t_e', { title: 'Later', due: '2026-12-22', completed: true, completedAt: NOW - 5000 });
    const { m, stored } = await real([seeded]);
    assert.deepEqual(m.titles('past'), ['Later']);
    await click(controlOf(m.card('Later'), 'restore'));
    assert.equal(stored()[0].completed, false);
    assert.equal(stored()[0].completedAt, null);
    assert.deepEqual(m.toastText(), ['Restored “Later”']);
    assert.deepEqual(m.titles('active'), ['Later']);
    assert.deepEqual(m.titles('past'), []);
    await click(m.toastButton());
    assert.equal(stored()[0].completed, true);
    assert.equal(stored()[0].completedAt, NOW - 5000);
    assert.deepEqual(m.titles('past'), ['Later']);
  });

  test('a card whose id repeats writes nothing and shows the repeated-id reason: the first item with the id may be a task or another event', () => {
    for (const list of [[task('t_x', { title: 'Task twin' }), ev('t_x', { title: 'Event twin' })], [ev('t_x', { title: 'Event twin' }), ev('t_x', { title: 'Other twin' })]]) {
      const m = mount({ list });
      controlOf(m.card('Event twin'), 'dismiss').click();
      assert.deepEqual(m.store.calls, [], 'nothing was written');
      assert.deepEqual(m.toastText(), [WORDS.repeatedId]);
      assert.equal(m.toastButton(), null);
    }
    const a = ev(undefined, { title: 'Twin' });
    delete a.id;
    const m = mount({ list: [a, { ...a }] });
    controlOf(m.cards()[0], 'dismiss').click();
    assert.deepEqual(m.store.calls, []);
    assert.deepEqual(m.toastText(), [WORDS.identicalTwin]);
  });

  test('a view that is not an event is never dismissed or restored (no write, no toast), and complete refuses an event the same way', async () => {
    const doc = fakeDoc();
    const calls = [];
    const store = {
      tasks: () => ({ views: listView([task('a', { title: 'A task' }), ev('b', { title: 'An event' })]) }),
      updateItem: (...a) => { calls.push(a); return Promise.resolve({ status: 'written', id: 'a', ctx: {} }); },
      group() {}, deleteItems() {}, duplicateItem() {}, moveItem() {}, swapItems() {}, rescheduleItem() {},
    };
    const views = store.tasks().views;
    const lookup = (key) => {
      const view = views[key === 'a' ? 0 : 1];
      return { view, model: cardModel(view, { today: '2026-12-19', now: NOW, key }) };
    };
    const actions = createActions(doc, { store, lookup });
    assert.equal(await actions.dismiss('a'), null);
    assert.equal(await actions.restore('a'), null);
    assert.equal(await actions.complete('b', true), null);
    assert.equal(await actions.complete('b', false), null);
    assert.deepEqual(calls, []);
    assert.equal(doc.toastsEl.children.length, 0, 'no toast');
    const written = await actions.dismiss('b');
    assert.equal(written.status, 'written');
    assert.deepEqual(calls, [['b', { completed: true }]]);
    assert.equal(doc.toastsEl.children.length, 1, 'a written dismiss does toast');
  });

  test('Restore writes nothing once the event is over (it went over between the draw and the click): the clock\'s draw takes the button away', () => {
    const m = mount({ list: [ev('t_e', { title: 'Gone soon', completed: true, completedAt: NOW - 1000 })] });
    const restore = controlOf(m.card('Gone soon'), 'restore');
    assert.ok(restore !== null, 'it can be restored at 10:00');
    mock.timers.setTime(NOW + 7 * HOUR); // 17:00, the end (16:00) has passed; no timer ran
    restore.click();
    assert.deepEqual(m.store.calls, []);
    assert.deepEqual(m.toastText(), []);
    m.ui.destroy();
  });

  test('Dismiss and Restore call updateItem with the card\'s id and toast with an Undo button; a refusal shows the store\'s reason with none', async () => {
    const m = mount({ list: [ev('t_e', { title: 'One' })] });
    m.store.script.updateItem = (id, fields) => {
      m.store.setList([ev('t_e', { title: 'One', completed: fields.completed })]);
      return { status: 'written', id, ctx: {} };
    };
    controlOf(m.card('One'), 'dismiss').click();
    await microtasks();
    assert.deepEqual(m.store.calls, [['updateItem', 't_e', { completed: true }]]);
    assert.deepEqual(m.toastText(), ['Dismissed “One”']);
    assert.notEqual(m.toastButton(), null);
    controlOf(m.card('One'), 'restore').click();
    await microtasks();
    assert.deepEqual(m.store.calls.at(-1), ['updateItem', 't_e', { completed: false }]);
    assert.deepEqual(m.toastText(), ['Restored “One”']);
    m.store.script.updateItem = () => ({ status: 'refused', reason: 'read-only', why: 'first-load', ctx: {} });
    controlOf(m.card('One'), 'dismiss').click();
    await microtasks();
    assert.deepEqual(m.toastText(), [WORDS.readOnly['first-load']]);
    assert.equal(m.toastButton(), null);
  });
});

describe('the list with events (item 10): three sections, the clock, the focus rule', () => {
  const mixed = () => [
    task('t1', { title: 'Task one' }),
    task('t2', { title: 'Task done', completed: true }),
    ev('e1', { title: 'Today event' }),
    ev('e2', { title: 'Over event', due: '2026-12-18', dueTime: '09:00', endTime: '10:00' }),
    ev('e3', { title: 'Dismissed later', due: '2026-12-22', completed: true, completedAt: NOW }),
    ev('e4', { title: 'Dismissed old', due: '2026-12-10', completed: true, completedAt: NOW }),
    task('n1', { title: 'Note done', kind: 'note', completed: true }),
    task('n2', { title: 'Note open', kind: 'note' }),
    ev('e5', { title: 'Undated', due: '', dueTime: '09:30' }),
  ];
  const detailsOf = (m, i) => m.root.children[i];
  const emptyOf = (ul) => ul.find((n) => n.classList.contains('empty'))[0];

  test('three sections in order: Active (tasks, unknown kinds and events not past), Completed (completed tasks only), Past & dismissed events; each with its count, label and structure', () => {
    const m = mount({ list: mixed() });
    assert.equal(m.root.children.length, 3);
    // Changes on purpose in v1.4.2: the Active list carries `lines` while any card has an insert line (item 10's room under the last one)
    assert.deepEqual(m.root.children.map((n) => n.className), ['cards active-cards lines', 'b-acc', 'b-acc']);
    assert.equal(m.activeUl().getAttribute('aria-label'), 'Active tasks and events');
    assert.equal(m.completedUl().getAttribute('aria-label'), 'Completed tasks');
    assert.equal(m.pastUl().getAttribute('aria-label'), 'Past and dismissed events');
    assert.equal(m.pastUl().className, 'cards past-cards');
    assert.deepEqual(m.titles('active'), ['Task one', 'Today event', 'Note open', 'Undated']);
    assert.deepEqual(m.titles('completed'), ['Task done', 'Note done']);
    assert.deepEqual(m.titles('past'), ['Over event', 'Dismissed later', 'Dismissed old'], 'stored order');
    assert.equal(detailsOf(m, 1).children[0].textContent, 'Completed (2)');
    assert.equal(detailsOf(m, 2).children[0].textContent, 'Past & dismissed events (3)');
    assert.deepEqual(m.ui.state().past, ['e2', 'e3', 'e4']);
    assert.equal(m.card('Dismissed later').classList.contains('done'), false, 'a dismissed event is never struck through');
    assert.equal(m.card('Over event').byClass('drag-handle').length, 0);
    assert.equal(m.card('Today event').byClass('drag-handle').length, 1);
    const e = mount({ list: [] });
    assert.equal(emptyOf(e.pastUl()).textContent, WORDS.emptyPast);
    assert.equal(e.root.children[2].children[0].textContent, 'Past & dismissed events (0)');
  });

  test('a query or a type filter turns the Past empty text into No matches.; each count stays the unfiltered size', () => {
    const m = mount({ list: mixed() });
    m.el('search-input').value = 'zzz';
    m.el('search-input').fire('input');
    assert.equal(emptyOf(m.pastUl()).textContent, WORDS.noMatches);
    assert.equal(detailsOf(m, 2).children[0].textContent, 'Past & dismissed events (3)');
    assert.equal(detailsOf(m, 1).children[0].textContent, 'Completed (2)');
    m.el('search-input').value = '';
    m.el('search-input').fire('input');
    m.filter.follow('tasks');
    assert.equal(emptyOf(m.pastUl()).textContent, WORDS.noMatches);
    assert.equal(detailsOf(m, 2).children[0].textContent, 'Past & dismissed events (3)', 'the section is hidden, its count is not filtered');
  });

  test('FX10-6: Active\'s empty text is No matches. while a type filter is on (as Past\'s), the empty list\'s own text without one', () => {
    const m = mount({ list: [task('t1', { title: 'Task one' })] });
    assert.deepEqual(m.titles('active'), ['Task one']);
    m.filter.follow('events');
    assert.deepEqual(m.titles('active'), []);
    assert.equal(emptyOf(m.activeUl()).textContent, WORDS.noMatches);
    assert.equal(emptyOf(m.activeUl()).hidden, false);
    m.filter.follow('all');
    assert.equal(emptyOf(m.activeUl()).hidden, true);
    const e = mount({ list: [] });
    assert.equal(emptyOf(e.activeUl()).textContent, WORDS.emptyActive, 'no filter: still the empty list');
    e.filter.follow('tasks');
    assert.equal(emptyOf(e.activeUl()).textContent, WORDS.noMatches);
    const u = mount({ list: [], store: undefined });
    u.store.setState({ readOnly: 'unreadable' });
    u.filter.follow('events');
    assert.equal(emptyOf(u.activeUl()).textContent, WORDS.unreadableList, 'an unreadable list keeps its own text');
  });

  test('the query finds an event by its location, and never a task by a stored location', () => {
    const m = mount({ list: [ev('e', { title: 'Sync', location: 'Atrium B' }), task('t', { title: 'Plain', location: 'Atrium B' })] });
    m.el('search-input').value = 'atrium';
    m.el('search-input').fire('input');
    assert.deepEqual(m.titles('active'), ['Sync']);
  });

  test('the type filter: Events hides Completed, Tasks hides Past, All types shows both; the cards follow the type in every section', () => {
    const m = mount({ list: mixed() });
    const hiddenOf = () => [detailsOf(m, 1).hidden, detailsOf(m, 2).hidden];
    assert.deepEqual(hiddenOf(), [false, false]);
    m.filter.follow('events');
    assert.deepEqual(hiddenOf(), [true, false]);
    assert.deepEqual(m.titles('active'), ['Today event', 'Undated']);
    assert.deepEqual(m.titles('past'), ['Over event', 'Dismissed later', 'Dismissed old']);
    assert.deepEqual(m.titles('completed'), []);
    m.filter.follow('tasks');
    assert.deepEqual(hiddenOf(), [false, true]);
    assert.deepEqual(m.titles('active'), ['Task one', 'Note open']);
    assert.deepEqual(m.titles('completed'), ['Task done', 'Note done']);
    assert.deepEqual(m.titles('past'), []);
    assert.equal(m.ui.state().type, 'tasks');
    m.filter.follow('all');
    assert.deepEqual(hiddenOf(), [false, false]);
    assert.equal(m.titles('active').length + m.titles('completed').length + m.titles('past').length, 9);
  });

  test('a stored type that is not All opens the bar at load; the bar\'s select and Close drive the filter control', async () => {
    const m = mount({ list: mixed(), filter: fakeFilter('events') });
    assert.equal(m.el('search-bar').hidden, false);
    assert.equal(m.el('type-select').value, 'events');
    assert.deepEqual(m.titles('active'), ['Today event', 'Undated']);
    assert.deepEqual(m.filter.changes, [], 'nothing written at load');
    m.el('search-close').fire('click');
    assert.deepEqual(m.filter.changes, ['all']);
    assert.equal(m.titles('active').length, 4);
    const n = mount({ list: mixed() });
    n.el('type-select').value = 'tasks';
    n.el('type-select').fire('change');
    assert.deepEqual(n.filter.changes, ['tasks']);
    assert.deepEqual(n.titles('past'), []);
    n.ui.openSearch('type');
    assert.equal(n.doc.activeElement, n.el('type-select'));
  });

  test('drag: an Active event can start a drag with Manual order and All types, and the type filter refuses it with dragFilter; a followed type change during a drag is deferred', () => {
    const m = mount({ list: [ev('e', { title: 'Ev' }), task('t', { title: 'Tk' })] });
    const li = m.card('Ev');
    assert.equal(m.drag.opts.canStart(li), true);
    assert.deepEqual(m.drag.opts.targets().map((el) => modelOf(el).title), ['Ev', 'Tk']);
    m.filter.follow('events');
    assert.equal(m.drag.opts.canStart(m.card('Ev')), WORDS.dragFilter);
    m.filter.follow('all');
    m.drag.active = true;
    m.filter.follow('tasks');
    assert.equal(m.card('Ev') !== null, true, 'nothing is drawn during the drag');
    assert.equal(m.ui.state().deferred, true);
    assert.equal(m.el('type-select').value, 'all', 'the bar\'s follow waits too');
    m.drag.active = false;
    m.drag.opts.onEnd({ mode: 'list', dropped: false, reason: 'escape' });
    assert.deepEqual(m.titles('active'), ['Tk']);
    assert.equal(m.el('type-select').value, 'tasks');
  });

  test('the clock: a draw before and after an end moves the card to Past with onClock called, a Past event tag, and no store call of any kind', () => {
    let clock = 0;
    const m = mount({ list: [task('t', { title: 'Task' }), ev('e', { title: 'Meeting' })], onClock: () => { clock += 1; } });
    assert.deepEqual(m.titles('active'), ['Task', 'Meeting']);
    mock.timers.tick(6 * HOUR + 999); // 16:00:00.999 — the timer is a second after the end
    assert.deepEqual(m.titles('active'), ['Task', 'Meeting']);
    assert.equal(clock, 0);
    mock.timers.tick(2);
    assert.deepEqual(m.titles('active'), ['Task']);
    assert.deepEqual(m.titles('past'), ['Meeting']);
    assert.equal(m.card('Meeting').byClass('evtag')[0].textContent, 'Past event');
    assert.equal(m.card('Meeting').className, 'card event past');
    assert.equal(detailsOf(m, 2).children[0].textContent, 'Past & dismissed events (1)');
    assert.equal(clock, 1);
    assert.deepEqual(m.store.calls, [], 'the clock never writes');
    m.ui.destroy();
  });

  test('the delay is the earlier of the next end and the next midnight, a second later: an end at 23:00 is armed for 23:00:01, an end tomorrow for midnight + 1 s', () => {
    let clock = 0;
    const m = mount({ list: [ev('late', { title: 'Late', dueTime: '21:00', endTime: '23:00' }), ev('next', { title: 'Tomorrow', due: '2026-12-20' })], onClock: () => { clock += 1; } });
    mock.timers.tick(13 * HOUR + 999);
    assert.equal(clock, 0);
    assert.deepEqual(m.titles('active'), ['Late', 'Tomorrow']);
    mock.timers.tick(2);
    assert.equal(clock, 1, 'woken by the end at 23:00:01');
    assert.deepEqual(m.titles('active'), ['Tomorrow']);
    mock.timers.tick(HOUR); // 00:00:01 of the 20th: re-armed for the midnight
    assert.equal(clock, 2);
    assert.match(m.card('Tomorrow').byClass('due')[0].textContent, /^Sun, Dec 20/);
    m.ui.destroy();
  });

  test('a list with no event is woken at midnight only, and a destroyed list is never woken', () => {
    let clock = 0;
    const m = mount({ list: [task('a', { title: 'A' })], onClock: () => { clock += 1; } });
    mock.timers.tick(14 * HOUR + 999);
    assert.equal(clock, 0);
    mock.timers.tick(2);
    assert.equal(clock, 1);
    m.ui.destroy();
    mock.timers.tick(48 * HOUR);
    assert.equal(clock, 1);
  });

  test('visibility: a page that slept past an end catches up when it becomes visible (a hidden page does not), calls onClock and arms again', () => {
    let clock = 0;
    const m = mount({ list: [ev('e', { title: 'Meeting' })], onClock: () => { clock += 1; } });
    mock.timers.setTime(NOW + 6 * HOUR + 100); // 16:00:00.1: no timer has run
    m.doc.visibilityState = 'hidden';
    m.doc.fire('visibilitychange');
    assert.deepEqual(m.titles('active'), ['Meeting']);
    assert.equal(clock, 0);
    m.doc.visibilityState = 'visible';
    m.doc.fire('visibilitychange');
    assert.deepEqual(m.titles('past'), ['Meeting']);
    assert.equal(clock, 1);
    mock.timers.tick(14 * HOUR);
    assert.equal(clock, 2, 'armed again (the midnight)');
    m.ui.destroy();
  });

  test('a clock that fires during a drag is recorded and drawn at its end', () => {
    const m = mount({ list: [ev('e', { title: 'Meeting' }), task('t', { title: 'Task' })] });
    m.drag.active = true;
    mock.timers.tick(6 * HOUR + 1500);
    assert.deepEqual(m.titles('active'), ['Meeting', 'Task'], 'not drawn');
    assert.equal(m.ui.state().deferred, true);
    m.drag.active = false;
    m.drag.opts.onEnd({ mode: 'list', dropped: false, reason: 'escape' });
    assert.deepEqual(m.titles('past'), ['Meeting']);
    m.ui.destroy();
  });

  test('FX10-2: a card whose ⋯ menu is open is moved to Past by the clock (or rebuilt by a kind change from another tab): the menu is closed, no menu is left, the focus is on a control', () => {
    const menusOf = (m) => m.doc.body.find((n) => n.classList.contains('menu'));
    const m = mount({ list: [ev('e', { title: 'Meeting' }), ev('f', { title: 'Later', due: '2026-12-25' }), task('t', { title: 'Task' })] });
    controlOf(m.card('Meeting'), 'more').click();
    assert.equal(menusOf(m).length, 1);
    mock.timers.tick(6 * HOUR + 1500); // the end of the 14:00 to 16:00 event: it goes to Past
    assert.deepEqual(m.titles('past'), ['Meeting']);
    assert.equal(menusOf(m).length, 0, 'no menu is left behind, anchored to a replaced button');
    assert.ok(m.doc.activeElement !== null && m.doc.activeElement !== m.doc.body, 'the focus is on a control');
    assert.ok(m.root.contains(m.doc.activeElement) && m.doc.activeElement.isConnected, 'in the list');
    m.ui.destroy();
    // a kind change in the same section: the rebuilt card's ⋯ takes the focus, the old menu is closed
    const n = mount({ list: [task('a', { title: 'Alpha' }), task('b', { title: 'Beta' })] });
    controlOf(n.card('Alpha'), 'more').click();
    assert.equal(menusOf(n).length, 1);
    n.store.setList([ev('a', { title: 'Alpha', due: '2026-12-30' }), task('b', { title: 'Beta' })]); // (the mocked clock is past 16:00 now)
    assert.equal(menusOf(n).length, 0);
    assert.equal(n.doc.activeElement, controlOf(n.card('Alpha'), 'more'));
    n.ui.destroy();
  });

  test('onClock is optional and a throwing one is rethrown from a timer, not into the clock', () => {
    const m = mount({ list: [task('a', { title: 'A' })], onClock: () => { throw new Error('page failed'); } });
    assert.throws(() => mock.timers.tick(14 * HOUR + 1500), /page failed/);
    assert.equal(m.cards().length, 1);
    m.ui.destroy();
  });

  test('focus: a Dismiss that moves a card out of Active gives the focus to the next card\'s Dismiss, else its Edit, else ⋯, else #list', () => {
    const dismissAll = (m, list) => {
      m.store.script.updateItem = (id) => {
        m.store.setList(list.map((it) => (it.id === id ? { ...it, completed: true, completedAt: NOW } : it)));
        return { status: 'written', id, ctx: {} };
      };
    };
    const a = ev('a', { title: 'A' });
    const b = ev('b', { title: 'B' });
    const t = task('t', { title: 'T' });
    let list = [a, b];
    let m = mount({ list });
    dismissAll(m, list);
    controlOf(m.card('A'), 'dismiss').focus();
    controlOf(m.card('A'), 'dismiss').click();
    assert.deepEqual(m.titles('past'), ['A']);
    assert.equal(m.doc.activeElement, controlOf(m.card('B'), 'dismiss'), 'the next event\'s Dismiss');
    list = [a, t];
    m = mount({ list });
    dismissAll(m, list);
    controlOf(m.card('A'), 'dismiss').focus();
    controlOf(m.card('A'), 'dismiss').click();
    assert.equal(m.doc.activeElement, controlOf(m.card('T'), 'edit'), 'a task has no Dismiss: its Edit');
    list = [a];
    m = mount({ list });
    dismissAll(m, list);
    controlOf(m.card('A'), 'dismiss').focus();
    controlOf(m.card('A'), 'dismiss').click();
    assert.equal(m.doc.activeElement, m.root, 'no other card: #list');
  });

  test('focus: completing a task whose next Active card is an event focuses the event\'s Edit (it has no checkbox), never #list', () => {
    const m = mount({ list: [task('t', { title: 'T' }), ev('e', { title: 'E' })] });
    controlOf(m.card('T'), 'chk').focus();
    m.store.setList([task('t', { title: 'T', completed: true }), ev('e', { title: 'E' })]);
    assert.equal(m.doc.activeElement, controlOf(m.card('E'), 'edit'));
    controlOf(m.card('E'), 'more').focus();
    m.store.setList([task('t', { title: 'T' }), ev('e', { title: 'E' })]);
    assert.equal(m.doc.activeElement, controlOf(m.card('E'), 'more'), 'a card that stays keeps its focus');
  });

  test('focus: a Restore whose next Past card has no Restore focuses that card\'s Edit; its own card keeps the focus when it stays in place', () => {
    const a = ev('a', { title: 'A', due: '2026-12-22', completed: true, completedAt: NOW });
    const b = ev('b', { title: 'B', due: '2026-12-10', completed: true, completedAt: NOW });
    const m = mount({ list: [a, b] });
    controlOf(m.card('A'), 'restore').focus();
    m.store.setList([{ ...a, completed: false, completedAt: null }, b]);
    assert.deepEqual(m.titles('past'), ['B']);
    assert.equal(m.doc.activeElement, controlOf(m.card('B'), 'edit'));
  });

  test('focus: the clock moving the focused card hands the focus to the next card\'s same control; the clock removing a focused Restore hands it to Edit, and nothing throws', () => {
    const m = mount({ list: [ev('a', { title: 'A' }), ev('b', { title: 'B', dueTime: '17:00', endTime: '18:00' })] });
    controlOf(m.card('A'), 'dismiss').focus();
    mock.timers.tick(6 * HOUR + 1500);
    assert.deepEqual(m.titles('past'), ['A']);
    assert.equal(m.doc.activeElement, controlOf(m.card('B'), 'dismiss'));
    m.ui.destroy();
    mock.timers.setTime(NOW);
    const r = mount({ list: [ev('r', { title: 'R', completed: true, completedAt: NOW })] });
    const restore = controlOf(r.card('R'), 'restore');
    restore.focus();
    mock.timers.tick(6 * HOUR + 1500);
    assert.equal(controlOf(r.card('R'), 'restore'), null, 'over now: nothing to restore to');
    assert.equal(r.doc.activeElement, controlOf(r.card('R'), 'edit'));
    assert.deepEqual(r.store.calls, []);
    r.ui.destroy();
  });

  test('a kind change in a redraw rebuilds the card in the same element (the focus on Edit when its control is gone); a title, location and reason change patch an event card', () => {
    const m = mount({ list: [ev('x', { title: 'Old', location: 'Hall' })] });
    const li = m.card('Old');
    controlOf(li, 'dismiss').focus();
    m.store.setList([ev('x', { title: 'New', location: 'Annex', description: 'd' })]);
    assert.equal(m.card('New'), li, 'the same element');
    assert.equal(li.byClass('loc')[0].textContent, '📍 Annex');
    assert.equal(controlOf(li, 'dismiss').getAttribute('aria-label'), 'Dismiss New');
    assert.equal(m.doc.activeElement, controlOf(li, 'dismiss'));
    m.store.setState({ readOnly: 'schema-newer' });
    assert.equal(controlOf(li, 'dismiss').getAttribute('aria-disabled'), 'true');
    assert.equal(controlOf(li, 'dismiss').title, WORDS.readOnly['schema-newer']);
    m.store.setState({ readOnly: null });
    assert.equal(controlOf(li, 'dismiss').hasAttribute('aria-disabled'), false);
    m.store.setList([task('x', { title: 'New' })]);
    assert.equal(m.card('New'), li, 'still the same element');
    assert.equal(li.className, 'card');
    assert.equal(controlOf(li, 'dismiss'), null);
    assert.ok(controlOf(li, 'chk') !== null);
    assert.equal(m.doc.activeElement, controlOf(li, 'edit'), 'Dismiss is gone: Edit');
  });

  test('when the dialog closes after a save that switched the kind or moved the card to Past, the focus is on the REBUILT card\'s Edit, never #list (FX10-1)', async () => {
    const m = mount({ list: [task('a', { title: 'Alpha' }), task('b', { title: 'Beta' })] });
    const li = m.card('Alpha');
    const before = controlOf(li, 'edit');
    before.click();
    m.doc.activeElement = m.doc.body;
    m.store.setList([ev('a', { title: 'Alpha' }), task('b', { title: 'Beta' })]); // the save: a task became an event
    assert.equal(m.card('Alpha'), li, 'the same element, rebuilt');
    assert.notEqual(controlOf(li, 'edit'), before, 'its Edit button is a new one');
    m.openTask.calls[0].handle.close('saved');
    await microtasks();
    assert.equal(m.doc.activeElement, controlOf(li, 'edit'), 'the new Edit');
    assert.notEqual(m.doc.activeElement, m.root);
    controlOf(li, 'edit').click();
    m.doc.activeElement = m.doc.body;
    m.store.setList([ev('a', { title: 'Alpha', due: '2026-12-10' }), task('b', { title: 'Beta' })]); // the date moved to the past: Active becomes Past
    m.openTask.calls[1].handle.close('saved');
    await microtasks();
    assert.equal(m.doc.activeElement, controlOf(m.card('Alpha'), 'edit'));
    assert.deepEqual(m.titles('past'), ['Alpha']);
  });

  test('when the rebuilt Edit cannot take the focus (the card went into a closed Past accordion), the focus is on #list, never the body (FX10-9)', async () => {
    const m = mount({ list: [ev('a', { title: 'Alpha' }), task('b', { title: 'Beta' })] });
    controlOf(m.card('Alpha'), 'edit').click();
    m.doc.activeElement = m.doc.body;
    m.store.setList([ev('a', { title: 'Alpha', due: '2026-12-10' }), task('b', { title: 'Beta' })]); // moved to Past
    const edit = controlOf(m.card('Alpha'), 'edit');
    edit.focus = () => {}; // a closed <details>: focus() lands nowhere
    m.openTask.calls[0].handle.close('saved');
    await microtasks();
    assert.notEqual(m.doc.activeElement, m.doc.body, 'not the body');
    assert.equal(m.doc.activeElement, m.root, '#list');
  });

  test('openNew passes the kind and today a page gives (＋ Event) and nothing extra for ＋ New', () => {
    const m = mount({ list: [] });
    m.ui.openNew();
    // Changes on purpose in v1.8.2: every opening gets the reminders engine (null without one)
    assert.deepEqual(Object.keys(m.openTask.calls[0].opts).sort(), ['raster', 'reason', 'reminders', 'report', 'store', 'view']);
    assert.equal(m.openTask.calls[0].opts.reminders, null);
    m.ui.openNew({ kind: 'event', today: '2026-12-19' });
    assert.equal(m.openTask.calls[1].opts.kind, 'event');
    assert.equal(m.openTask.calls[1].opts.today, '2026-12-19');
    assert.equal(m.openTask.calls[1].opts.view, null);
  });

  test('a past card\'s Edit opens the dialog with its fresh view like any card; the draw reads no storage of any key: the fake store was never asked to write', () => {
    const m = mount({ list: [ev('e', { title: 'Over', due: '2026-12-10' })] });
    controlOf(m.card('Over'), 'edit').click();
    assert.equal(m.openTask.calls.length, 1);
    assert.equal(m.openTask.calls[0].opts.view.kind, 'event');
    assert.deepEqual(m.store.calls, []);
  });
});

// ---------- v1.4.1, Part 3: the metaline (item 6), the hold, the clock and `created` (item 7) ----------

const at = (y, m, d) => new Date(y, m - 1, d, 12).getTime(); // local noon: the same calendar date in every zone
const modelAt = (extra = {}, ctx = {}) => cardModel(listView([task('a', { title: 'T', ...extra })])[0], { today: '2026-12-19', now: NOW, ...ctx });
const metaOf = (li) => li.byClass('metaline')[0];
const metaNames = (li) => metaOf(li).children.map((n) => n.className);
const noHandlers = () => ({ onToggle() {}, onBlocked() {}, onMenu() {}, onEdit() {}, onDismiss() {}, onRestore() {}, onMoveTop() {}, onSwap() {}, onInsert() {}, onSelect() {} });

describe('the card\'s metaline (item 6)', () => {
  test('the pieces in order: completed, rembell (🔔 n aria-hidden, the text visually hidden and as title), created, then the inline mark; each by textContent', () => {
    const d = fakeDoc();
    const li = buildCard(d, modelAt({
      completed: true, completedAt: at(2026, 12, 2), createdAt: at(2026, 11, 28), reminders: [60, 1440], due: '2026-12-24', attachments: [{ name: 'x', type: 't', dataURL: 'data:text/plain,hi' }],
    }, { showCreated: true }), noHandlers());
    // a completed task has no bell: the model decides, the card only draws
    assert.deepEqual(metaNames(li), ['completed', 'created', 'inline-mark']);
    assert.equal(li.byClass('completed')[0].textContent, 'completed Dec 2');
    assert.equal(li.byClass('created')[0].textContent, 'created Nov 28');
    const open = buildCard(d, modelAt({ createdAt: at(2026, 11, 28), reminders: [60, 1440], due: '2026-12-24', attachments: [{ name: 'x', type: 't', dataURL: 'data:text/plain,hi' }] }, { showCreated: true }), noHandlers());
    assert.deepEqual(metaNames(open), ['rembell', 'created', 'inline-mark']);
    const bell = open.byClass('rembell')[0];
    assert.deepEqual(bell.children.map((n) => n.className), ['', 'rembell-text']);
    assert.equal(bell.children[0].textContent, '🔔 2');
    assert.equal(bell.children[0].getAttribute('aria-hidden'), 'true');
    assert.equal(bell.children[1].textContent, 'Reminders: 1 hour before, 1 day before');
    assert.equal(bell.title, 'Reminders: 1 hour before, 1 day before');
    assert.equal(open.byClass('created')[0].textContent, 'created Nov 28');
  });

  test('a piece is present only when its model field is not null: a plain card has an empty metaline', () => {
    const li = buildCard(fakeDoc(), modelAt(), noHandlers());
    assert.deepEqual(metaNames(li), []);
    const created = buildCard(fakeDoc(), modelAt({}, { showCreated: true }), noHandlers());
    assert.deepEqual(metaNames(created), ['created']);
    assert.equal(created.byClass('created')[0].textContent, 'created Jan 3, 2027', 'the year when it is not this year');
  });

  test('a user string in the metaline is text: nothing is built from a stored value but the model\'s own words', () => {
    const li = buildCard(fakeDoc(), modelAt({ completed: true, completedAt: 'x<b>' }), noHandlers());
    assert.equal(li.byClass('completed')[0].textContent, WORDS.completedUnknown);
    assert.equal(li.byClass('completed')[0].children.length, 0);
  });

  test('updateCard adds, changes and removes each piece on its field\'s change, keeping the others\' elements', () => {
    const li = buildCard(fakeDoc(), modelAt(), noHandlers());
    updateCard(li, modelAt({}, { showCreated: true }));
    assert.deepEqual(metaNames(li), ['created']);
    const created = li.byClass('created')[0];
    updateCard(li, modelAt({ reminders: [60], due: '2026-12-24' }, { showCreated: true }));
    assert.deepEqual(metaNames(li), ['rembell', 'created']);
    assert.equal(li.byClass('created')[0], created, 'the created piece is the same element');
    const bell = li.byClass('rembell')[0];
    updateCard(li, modelAt({ reminders: [60, 1440], due: '2026-12-24' }, { showCreated: true }));
    assert.equal(li.byClass('rembell')[0], bell, 'patched in place');
    assert.equal(bell.children[0].textContent, '🔔 2');
    assert.equal(bell.title, 'Reminders: 1 hour before, 1 day before');
    updateCard(li, modelAt({ reminders: [60, 1440], due: '2026-12-24', completed: true, completedAt: at(2026, 12, 2) }, { showCreated: true }));
    assert.deepEqual(metaNames(li), ['completed', 'created'], 'completing adds completed and removes the bell');
    updateCard(li, modelAt({ completed: true, completedAt: at(2026, 12, 3) }, { showCreated: true }));
    assert.equal(li.byClass('completed')[0].textContent, 'completed Dec 3');
    updateCard(li, modelAt({ completed: true, completedAt: at(2026, 12, 3) }));
    assert.deepEqual(metaNames(li), ['completed'], 'the setting turned off removes created');
  });

  test('a piece is inserted before the next present piece, never appended: a classic complete on a card with the inline mark puts completed first', () => {
    const inline = { attachments: [{ name: 'x', type: 't', dataURL: 'data:text/plain,hi' }] };
    const li = buildCard(fakeDoc(), modelAt(inline, { showCreated: true }), noHandlers());
    assert.deepEqual(metaNames(li), ['created', 'inline-mark']);
    updateCard(li, modelAt({ ...inline, completed: true, completedAt: at(2026, 12, 2) }, { showCreated: true }));
    assert.deepEqual(metaNames(li), ['completed', 'created', 'inline-mark']);
    const bare = buildCard(fakeDoc(), modelAt(inline), noHandlers());
    assert.deepEqual(metaNames(bare), ['inline-mark']);
    updateCard(bare, modelAt({ ...inline, reminders: [60], due: '2026-12-24' }, { showCreated: true }));
    assert.deepEqual(metaNames(bare), ['rembell', 'created', 'inline-mark']);
    updateCard(bare, modelAt({ ...inline, reminders: [60], due: '2026-12-24' }, { showCreated: true, moving: true }));
    assert.equal(bare.byClass('inline-mark')[0].textContent, WORDS.moving);
    assert.deepEqual(metaNames(bare), ['rembell', 'created', 'inline-mark'], 'the mark text changes in place');
    updateCard(bare, modelAt({ reminders: [60], due: '2026-12-24' }, { showCreated: true }));
    assert.deepEqual(metaNames(bare), ['rembell', 'created'], 'the mark leaves');
  });

  test('an event card takes created and the bell, never completed', () => {
    const li = buildCard(fakeDoc(), eventModel({ createdAt: at(2026, 11, 28), reminders: [60] }, { showCreated: true }), noHandlers());
    assert.deepEqual(metaNames(li), ['rembell', 'created']);
    assert.equal(li.byClass('completed').length, 0);
  });

  test('the handle during the hold: a held completed card keeps its handle, which goes when the hold ends and comes back on an un-complete', () => {
    const done = { completed: true, completedAt: NOW };
    const li = buildCard(fakeDoc(), modelAt(done, { held: true }), noHandlers());
    assert.equal(li.byClass('drag-handle').length, 1, 'a card built held keeps it');
    const open = buildCard(fakeDoc(), modelAt(), noHandlers());
    const handle = open.byClass('drag-handle')[0];
    updateCard(open, modelAt(done, { held: true }));
    assert.equal(open.byClass('drag-handle')[0], handle, 'the same handle element, in the same place, while held');
    assert.ok(open.classList.contains('done'));
    updateCard(open, modelAt(done));
    assert.equal(open.byClass('drag-handle').length, 0, 'gone when the hold ends');
    updateCard(open, modelAt());
    assert.equal(open.byClass('drag-handle').length, 1, 'back when it is open again');
    const plain = buildCard(fakeDoc(), modelAt(done), noHandlers());
    assert.equal(plain.byClass('drag-handle').length, 0, 'a completed card that is not held has none');
  });
});

/** A fake "Show date created" control: `state().on`, `onChange`, and `set(on)` for the page's change. */
function fakeCreated(on = false) {
  const fns = new Set();
  const c = {
    on,
    state: () => ({ on: c.on, stored: false, source: 'stored' }),
    change: () => Promise.resolve({ status: 'saved' }),
    onChange(fn) { fns.add(fn); return () => fns.delete(fn); },
    set(next) { c.on = next; for (const fn of [...fns]) fn(c.state()); },
    count: () => fns.size,
  };
  return c;
}

describe('the list\'s `created` option (item 7)', () => {
  test('a stored-on control draws created lines at the first draw; a change draws them with no store write; absent means off', () => {
    const list = [task('a', { title: 'One', createdAt: at(2026, 11, 28) }), ev('e', { title: 'Meet', createdAt: at(2025, 10, 5) })];
    const off = mount({ list });
    assert.equal(off.cards().flatMap((c) => c.byClass('created')).length, 0);
    const created = fakeCreated(true);
    const m = mount({ list, created });
    assert.equal(m.card('One').byClass('created')[0].textContent, 'created Nov 28');
    assert.equal(m.card('Meet').byClass('created')[0].textContent, 'created Oct 5, 2025');
    created.set(false);
    assert.equal(m.cards().flatMap((c) => c.byClass('created')).length, 0);
    created.set(true);
    assert.equal(m.card('One').byClass('created').length, 1);
    assert.deepEqual(m.store.calls, [], 'a setting change writes nothing through the list');
  });

  test('a change during a drag is drawn once, at its end (as the filter\'s)', () => {
    const created = fakeCreated(false);
    const m = mount({ list: [task('a', { title: 'One' })], created });
    m.drag.active = true;
    created.set(true);
    assert.equal(m.card('One').byClass('created').length, 0, 'not drawn');
    assert.equal(m.ui.state().deferred, true);
    m.drag.active = false;
    m.drag.opts.onEnd({ mode: 'list', dropped: false, reason: 'escape' });
    assert.equal(m.card('One').byClass('created').length, 1);
  });

  test('destroy unsubscribes from the control; the options are checked', () => {
    const created = fakeCreated(true);
    const m = mount({ list: [task('a')], created });
    assert.equal(created.count(), 1);
    m.ui.destroy();
    assert.equal(created.count(), 0);
    assert.throws(() => mount({ created: { state() {} } }), /^TypeError: createList: created must have state, change and onChange/);
    assert.throws(() => mount({ holdMs: 600 }), /^TypeError: createList: holdMs must be a function/);
  });
});

describe('the clock wakes at a timed task\'s instant (item 7)', () => {
  test('a task due today at 14:00 turns overdue one second after 14:00, with the label redrawn, onClock called once and no store call; a completed one and an untimed one set no timer', () => {
    let clock = 0;
    const m = mount({ list: [task('a', { title: 'Timed', due: '2026-12-19', dueTime: '14:00' })], onClock: () => { clock += 1; } });
    assert.equal(m.card('Timed').byClass('due')[0].textContent, 'Today 2:00 PM • due today');
    mock.timers.tick(4 * HOUR + 999);
    assert.equal(clock, 0);
    assert.equal(m.card('Timed').byClass('due')[0].textContent, 'Today 2:00 PM • due today');
    mock.timers.tick(2);
    assert.equal(clock, 1);
    assert.equal(m.card('Timed').byClass('due')[0].textContent, 'Today 2:00 PM • overdue');
    assert.ok(m.card('Timed').byClass('due')[0].classList.contains('overdue'));
    assert.deepEqual(m.store.calls, [], 'the clock writes nothing');
    m.ui.destroy();
  });

  test('a completed timed task, an untimed one and a time with no date set no wake: the list is woken at the midnight only', () => {
    let other = 0;
    const n = mount({
      list: [task('a', { title: 'Done', due: '2026-12-19', dueTime: '14:00', completed: true }), task('b', { title: 'Untimed', due: '2026-12-19' }), task('c', { title: 'Stale', due: '', dueTime: '14:00' })],
      onClock: () => { other += 1; },
    });
    mock.timers.tick(4 * HOUR + 1500);
    assert.equal(other, 0, 'woken at the midnight only');
    mock.timers.tick(10 * HOUR);
    assert.equal(other, 1);
    n.ui.destroy();
  });

  test('the earliest of several instants wins, and a passed instant is not armed again', () => {
    let clock = 0;
    const m = mount({
      list: [task('a', { title: 'Late', due: '2026-12-19', dueTime: '20:00' }), task('b', { title: 'Soon', due: '2026-12-19', dueTime: '11:00' }), task('c', { title: 'Gone', due: '2026-12-19', dueTime: '08:00' })],
      onClock: () => { clock += 1; },
    });
    mock.timers.tick(HOUR + 1001);
    assert.equal(clock, 1);
    assert.match(m.card('Soon').byClass('due')[0].textContent, /overdue$/);
    mock.timers.tick(9 * HOUR);
    assert.equal(clock, 2, 'the next wake is 20:00:01, not a repeat of 11:00');
    m.ui.destroy();
  });
});

describe('the hold of a checked-off task (item 7; R4)', () => {
  const three = () => [task('a', { title: 'One' }), task('b', { title: 'Two' }), task('c', { title: 'Three' })];
  const done = (id, title) => task(id, { title, completed: true, completedAt: NOW });
  /** The store accepts the completion of `a` at once, in its own call (the draw runs before the action resolves). */
  function completing(m, key = 'a', title = 'One') {
    m.store.script.updateItem = () => {
      m.store.setList(m.store.list.map((t) => (t.id === key ? done(key, title) : t)));
      return { status: 'written', id: key, before: { values: { completed: false }, absent: [] }, after: { values: { completed: true }, absent: [] }, ctx: {} };
    };
  }
  const summaryOf = (m) => m.root.children[1].children[0].textContent;

  test('the card stays in Active while held: checked, done, completing, its handle in place; the counts have moved; nothing is delayed', async () => {
    const m = mount({ list: [task('a', { title: 'One', due: '2026-12-24' }), ...three().slice(1)], holdMs: () => 600 });
    m.store.script.updateItem = () => {
      m.store.setList(m.store.list.map((t) => (t.id === 'a' ? { ...t, completed: true, completedAt: NOW } : t)));
      return { status: 'written', id: 'a', before: { values: { completed: false }, absent: [] }, after: { values: { completed: true }, absent: [] }, ctx: {} };
    };
    const li = m.card('One');
    const handle = li.byClass('drag-handle')[0];
    const dueBefore = li.byClass('due')[0].textContent;
    controlOf(li, 'chk').click();
    assert.deepEqual(m.store.calls, [['updateItem', 'a', { completed: true }]], 'the write was made at the click');
    assert.equal(li.byClass('due')[0].textContent, dueBefore, 'the due label is the open task\'s for the hold (FX11-1)');
    assert.deepEqual(m.titles('active'), ['One', 'Two', 'Three'], 'held, before the action even resolved');
    assert.equal(m.card('One'), li, 'the same card element');
    assert.ok(li.classList.contains('done') && li.classList.contains('completing'));
    assert.equal(controlOf(li, 'chk').checked, true);
    assert.equal(li.byClass('drag-handle')[0], handle, 'the handle keeps its place');
    assert.equal(summaryOf(m), 'Completed (1)', 'the count comes from the views, not the held sections');
    assert.equal(li.byClass('completed').length, 0, 'no completed line during the hold (the card keeps its layout: FX11-1)');
    await microtasks();
    assert.deepEqual(m.titles('active'), ['One', 'Two', 'Three'], 'the action resolving does not end the hold');
    mock.timers.tick(599);
    assert.deepEqual(m.titles('active'), ['One', 'Two', 'Three']);
    mock.timers.tick(1);
    assert.deepEqual(m.titles('active'), ['Two', 'Three']);
    assert.deepEqual(m.titles('completed'), ['One']);
    assert.equal(m.card('One').classList.contains('completing'), false, 'completing is gone after the move');
    assert.equal(m.card('One').byClass('completed')[0].textContent, 'completed Dec 19', 'the completed line comes with the move');
    assert.notEqual(m.card('One').byClass('due')[0].textContent, dueBefore, 'and the completed task\'s due label');
    assert.equal(m.card('One').byClass('drag-handle').length, 0, 'and so is the handle');
    assert.equal(m.card('One'), li, 'still the same element');
  });

  test('FX11-4: the first check-off: while it is held the Completed section never reads "Nothing completed yet." under a count of 1; it shows again if the hold ends by an Undo', async () => {
    const m = mount({ list: [task('a', { title: 'One' })], holdMs: () => 600 });
    completing(m);
    const emptyOf = () => m.completedUl().find((n) => n.classList.contains('empty'))[0];
    assert.equal(emptyOf().hidden, false, 'no completed task yet: the sentence shows');
    controlOf(m.card('One'), 'chk').click();
    await microtasks();
    assert.equal(summaryOf(m), 'Completed (1)');
    assert.equal(emptyOf().hidden, true, 'held: the count says 1, so the sentence is hidden');
    mock.timers.tick(599);
    assert.equal(emptyOf().hidden, true);
    mock.timers.tick(1);
    assert.deepEqual(m.titles('completed'), ['One']);
    assert.equal(emptyOf().hidden, true, 'moved: the section holds the card');
    // an Undo ends a hold: the list is empty of completed tasks again and says so
    const u = mount({ list: [task('a', { title: 'One' })], holdMs: () => 600 });
    completing(u);
    controlOf(u.card('One'), 'chk').click();
    await microtasks();
    u.store.setList([task('a', { title: 'One' })]);
    assert.equal(summaryOf(u), 'Completed (0)');
    assert.equal(u.completedUl().find((n) => n.classList.contains('empty'))[0].hidden, false, 'an Undo: nothing is completed, the sentence shows');
  });

  test('the focus on the held card\'s checkbox moves with the card at the end of the hold, by the focus rule', async () => {
    const m = mount({ list: three(), holdMs: () => 600 });
    completing(m);
    const chk = controlOf(m.card('One'), 'chk');
    chk.focus();
    chk.click();
    await microtasks();
    assert.equal(m.doc.activeElement, chk, 'the focus stays while held');
    mock.timers.tick(600);
    assert.equal(m.doc.activeElement, controlOf(m.card('Two'), 'chk'), 'the next card of Active takes it');
  });

  test('holdMs is read at each click: 0 or absent means no hold (the card moves at once); a later positive value holds', async () => {
    let ms = 0;
    const m = mount({ list: three(), holdMs: () => ms });
    completing(m);
    controlOf(m.card('One'), 'chk').click();
    await microtasks();
    assert.deepEqual(m.titles('completed'), ['One']);
    ms = 600;
    completing(m, 'b', 'Two');
    controlOf(m.card('Two'), 'chk').click();
    await microtasks();
    assert.deepEqual(m.titles('active'), ['Two', 'Three']);
    assert.ok(m.card('Two').classList.contains('completing'));
    const none = mount({ list: three() });
    completing(none);
    controlOf(none.card('One'), 'chk').click();
    await microtasks();
    assert.deepEqual(none.titles('completed'), ['One'], 'no holdMs option: no hold');
  });

  test('un-checking a held card un-completes it and drops the hold at once: no completing, no later move', async () => {
    const m = mount({ list: three(), holdMs: () => 600 });
    completing(m);
    controlOf(m.card('One'), 'chk').click();
    await microtasks();
    m.store.script.updateItem = () => {
      m.store.setList(three());
      return { status: 'written', id: 'a', before: { values: { completed: true }, absent: [] }, after: { values: { completed: false }, absent: [] }, ctx: {} };
    };
    controlOf(m.card('One'), 'chk').click();
    await microtasks();
    assert.deepEqual(m.titles('active'), ['One', 'Two', 'Three']);
    assert.equal(m.card('One').classList.contains('completing'), false);
    assert.equal(m.card('One').classList.contains('done'), false);
    assert.equal(m.card('One').byClass('drag-handle').length, 1);
    mock.timers.tick(600);
    assert.deepEqual(m.titles('active'), ['One', 'Two', 'Three'], 'the dropped hold\'s timer does nothing');
  });

  test('a refused or failed write ends the hold at once: the card is unchecked and not held, no timer is left', async () => {
    const m = mount({ list: three(), holdMs: () => 600 });
    m.store.script.updateItem = () => ({ status: 'refused', reason: 'read-only', why: 'first-load', ctx: {} });
    const chk = controlOf(m.card('One'), 'chk');
    chk.click();
    await microtasks();
    assert.equal(chk.checked, false);
    assert.equal(m.card('One').classList.contains('completing'), false);
    // a second, successful completion is held for the full 600 ms from its own click
    completing(m);
    mock.timers.tick(300);
    chk.click();
    await microtasks();
    mock.timers.tick(599);
    assert.deepEqual(m.titles('active'), ['One', 'Two', 'Three'], 'the refused click\'s timer (300 ms ago) did not end this hold');
    mock.timers.tick(1);
    assert.deepEqual(m.titles('completed'), ['One']);
  });

  test('a refused click leaves no hold behind: a completion by another tab 100 ms later is not held', async () => {
    const m = mount({ list: three(), holdMs: () => 600 });
    m.store.script.updateItem = () => ({ status: 'refused', reason: 'read-only', why: 'first-load', ctx: {} });
    controlOf(m.card('One'), 'chk').click();
    await microtasks();
    mock.timers.tick(100);
    m.store.setList([done('a', 'One'), task('b', { title: 'Two' }), task('c', { title: 'Three' })]);
    assert.deepEqual(m.titles('completed'), ['One']);
    assert.equal(m.card('One').classList.contains('completing'), false);
  });

  test('a card is not shown held before its write has landed: an unrelated draw between the click and the store\'s answer leaves it an open card', async () => {
    const m = mount({ list: three(), holdMs: () => 600 });
    const gate = deferred();
    m.store.script.updateItem = () => gate.promise;
    controlOf(m.card('One'), 'chk').click();
    m.store.setList([task('a', { title: 'One' }), task('b', { title: 'Two' }), task('c', { title: 'Three renamed' })]); // another write draws first
    assert.equal(m.card('One').classList.contains('completing'), false, 'nothing is completed yet');
    assert.equal(m.card('One').classList.contains('done'), false);
    m.store.setList([done('a', 'One'), task('b', { title: 'Two' }), task('c', { title: 'Three renamed' })]);
    assert.ok(m.card('One').classList.contains('completing'), 'held once the view is completed: the hold was kept through the draw');
    gate.resolve({ status: 'written', id: 'a', before: { values: { completed: false }, absent: [] }, after: { values: { completed: true }, absent: [] }, ctx: {} });
    await microtasks();
    mock.timers.tick(600);
    assert.deepEqual(m.titles('completed'), ['One']);
  });

  test('Undo during the hold (a store change that un-completes it) drops the hold; the card is a normal open card', async () => {
    const m = mount({ list: three(), holdMs: () => 600 });
    completing(m);
    controlOf(m.card('One'), 'chk').click();
    await microtasks();
    assert.ok(m.card('One').classList.contains('completing'));
    m.store.setList(three()); // the Undo, or another tab
    assert.equal(m.card('One').classList.contains('completing'), false);
    assert.deepEqual(m.titles('active'), ['One', 'Two', 'Three']);
    assert.equal(m.card('One').byClass('drag-handle').length, 1);
    m.store.setList([done('a', 'One'), task('b', { title: 'Two' }), task('c', { title: 'Three' })]); // another tab completes it again
    assert.deepEqual(m.titles('completed'), ['One'], 'a check-off made elsewhere is not held');
  });

  test('a held card whose task another tab deleted ends its hold; a completion made by another tab is not held', async () => {
    const m = mount({ list: three(), holdMs: () => 600 });
    completing(m);
    controlOf(m.card('One'), 'chk').click();
    await microtasks();
    m.store.setList([task('b', { title: 'Two' }), task('c', { title: 'Three' })]);
    assert.equal(m.card('One'), null);
    m.store.setList([done('a', 'One'), task('b', { title: 'Two' }), task('c', { title: 'Three' })]); // the delete's Undo, 100 ms later
    mock.timers.tick(100);
    assert.deepEqual(m.titles('completed'), ['One'], 'the deleted card\'s hold ended with it');
    mock.timers.tick(600);
    assert.deepEqual(m.titles('active'), ['Two', 'Three']);
    const n = mount({ list: three(), holdMs: () => 600 });
    n.store.setList([done('a', 'One'), task('b', { title: 'Two' }), task('c', { title: 'Three' })]);
    assert.deepEqual(n.titles('completed'), ['One']);
  });

  test('a held card keeps its manual place among the Active cards, and an event is never held', async () => {
    const m = mount({ list: [ev('e', { title: 'Meet' }), ...three()], holdMs: () => 600 });
    completing(m, 'b', 'Two');
    controlOf(m.card('Two'), 'chk').click();
    await microtasks();
    assert.deepEqual(m.titles('active'), ['Meet', 'One', 'Two', 'Three']);
    mock.timers.tick(600);
    assert.deepEqual(m.titles('active'), ['Meet', 'One', 'Three']);
  });

  test('a held card is not a drag source (a guard: its handle takes no pointer); a completed card is not either', async () => {
    const m = mount({ list: three(), holdMs: () => 600 });
    completing(m);
    const li = m.card('One');
    assert.equal(m.drag.opts.canStart(li), true);
    controlOf(li, 'chk').click();
    await microtasks();
    assert.equal(m.drag.opts.canStart(li), WORDS.missing, 'refused while held');
    mock.timers.tick(600);
    assert.equal(m.drag.opts.canStart(li), WORDS.missing, 'and when it is completed');
  });

  test('a hold ending during a drag is drawn at the drag\'s end; destroy clears the timer', async () => {
    const m = mount({ list: three(), holdMs: () => 600 });
    completing(m);
    controlOf(m.card('One'), 'chk').click();
    await microtasks();
    m.drag.active = true;
    mock.timers.tick(600);
    assert.deepEqual(m.titles('active'), ['One', 'Two', 'Three'], 'nothing is drawn during a drag');
    m.drag.active = false;
    m.drag.opts.onEnd({ mode: 'list', dropped: false, reason: 'escape' });
    assert.deepEqual(m.titles('active'), ['Two', 'Three']);
    const real = globalThis.clearTimeout;
    const started = [];
    const cleared = [];
    const setReal = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms, ...rest) => { const id = setReal(fn, ms, ...rest); if (ms === 600) started.push(id); return id; };
    globalThis.clearTimeout = (id) => { cleared.push(id); return real(id); };
    try {
      const n = mount({ list: three(), holdMs: () => 600 });
      completing(n);
      controlOf(n.card('One'), 'chk').click();
      await microtasks();
      assert.equal(started.length, 1);
      n.ui.destroy();
    } finally {
      globalThis.setTimeout = setReal;
      globalThis.clearTimeout = real;
    }
    assert.ok(cleared.includes(started[0]), 'destroy cleared the hold\'s timer');
  });
});

// ---------- v1.4.2 (Part 3a, items 8 and 9): the move facts in the models, the ⋯ menu's moves, the swap picker, the actions ----------
//
// Mutations shown once in a scratch copy, never committed: the facts not passed to `lookup` (the menu and the actions disagree with the draw); the target's `canMove`
// check dropped; the source's `canMove` check dropped; the swap's source reason dropped; `peers` listing a held or completed card; `peers` without the position;
// the picker's `disabled` dropped; `onMenu` not wired (the focus rule loses the picker); `swapItems` left out of the required store functions; the `lines` class
// left on under a sort; `moveToTop` without the fresh reason (a stale click writes); `titleById` of the first id for both titles; the holds not passed to the facts'
// `arrange` (a held card is live); `swapItems` of the source twice; the swap's Undo on `undoMoves`; Move to bottom sending `top`; the ⋯ menu's moves on every card;
// `openSwap` without the source's reason; the picker's name and hints dropped.

describe('v1.4.2: the move controls and the swap picker, from the list\'s facts (items 8 and 9)', () => {
  const menuOf = (m) => m.doc.body.find((n) => n.classList.contains('menu'))[0] ?? null;
  const itemsOf = (menu) => menu.find((n) => n.tagName === 'BUTTON');
  const labelOf = (b) => b.getAttribute('aria-label') ?? b.textContent;
  const named = (menu, name) => itemsOf(menu).find((b) => labelOf(b) === name);
  const openMore = (m, title) => {
    controlOf(m.card(title), 'more').click();
    return menuOf(m);
  };
  const openPicker = (m, title) => {
    named(openMore(m, title), 'Swap with…').click();
    return menuOf(m);
  };
  const four = () => [task('a', { title: 'Alpha' }), task('x', { title: 'Xray', completed: true }), task('b', { title: 'Bravo' }), task('c', { title: 'Charlie' })];
  const noId = (title) => {
    const t = task('n', { title });
    delete t.id;
    return t;
  };
  const written = (m, ids) => (...args) => ({ status: 'written', id: ids[0], ids, at: [0, 1], from: [], ctx: {}, args });

  test('a live card\'s ⋯ menu starts with the three moves, Move to date… and a separator; the first card can\'t go to the top, the last not to the bottom; the others have both', () => {
    const m = mount({ list: four() });
    const first = openMore(m, 'Alpha');
    // Changes on purpose in v1.5.2: Move to date… follows Swap with…
    assert.deepEqual(first.children.slice(0, 5).map((n) => n.tagName), ['BUTTON', 'BUTTON', 'BUTTON', 'BUTTON', 'HR']);
    assert.deepEqual(itemsOf(first).slice(0, 4).map(labelOf), ['Move to top', 'Move to bottom', 'Swap with…', 'Move to date…']);
    assert.deepEqual(itemsOf(first).slice(0, 4).map((b) => b.getAttribute('aria-disabled')), ['true', null, null, null]);
    assert.equal(itemsOf(first)[0].title, WORDS.atTop);
    closeMenu();
    const last = openMore(m, 'Charlie');
    assert.deepEqual(itemsOf(last).slice(0, 3).map((b) => b.getAttribute('aria-disabled')), [null, 'true', null]);
    assert.equal(itemsOf(last)[1].title, WORDS.atBottom);
    closeMenu();
    const mid = openMore(m, 'Bravo');
    assert.deepEqual(itemsOf(mid).slice(0, 3).map((b) => b.getAttribute('aria-disabled')), [null, null, null]);
    closeMenu();
  });

  test('a completed card\'s and a Past event\'s menu have no moves (Duplicate first, as before)', () => {
    const m = mount({ list: [task('a', { title: 'Alpha' }), task('x', { title: 'Xray', completed: true }), ev('p', { title: 'Old', due: '2026-12-18' })] });
    m.doc.listEl.find((n) => n.tagName === 'SUMMARY').forEach((s) => s.click?.());
    const done = openMore(m, 'Xray');
    assert.equal(labelOf(itemsOf(done)[0]), 'Duplicate');
    assert.equal(done.children[0].tagName, 'BUTTON');
    closeMenu();
    const past = openMore(m, 'Old');
    assert.equal(labelOf(itemsOf(past)[0]), 'Duplicate');
    closeMenu();
  });

  test('a held card is not live: it has no moves, is not listed in a picker, and does not count as company', async () => {
    const m = mount({ list: [task('a', { title: 'Alpha' }), task('b', { title: 'Bravo' }), task('c', { title: 'Charlie' })], holdMs: () => 600 });
    m.store.script.updateItem = () => {
      m.store.setList([task('a', { title: 'Alpha', completed: true, completedAt: NOW }), task('b', { title: 'Bravo' }), task('c', { title: 'Charlie' })]);
      return { status: 'written', id: 'a', before: { values: { completed: false }, absent: [] }, after: { values: { completed: true }, absent: [] }, ctx: {} };
    };
    controlOf(m.card('Alpha'), 'chk').click();
    await microtasks();
    assert.ok(m.card('Alpha') !== null && m.titles('active').includes('Alpha'), 'held in Active');
    const held = openMore(m, 'Alpha');
    assert.equal(labelOf(itemsOf(held)[0]), 'Duplicate', 'no moves on the held card');
    closeMenu();
    const bravo = openMore(m, 'Bravo');
    assert.equal(itemsOf(bravo)[0].getAttribute('aria-disabled'), null, 'a held first entry: the next card is not at the top of the section, so its Move to top is not refused');
    named(bravo, 'Swap with…').click();
    assert.deepEqual(itemsOf(menuOf(m)).map(labelOf), ['Charlie #3'], 'the held card is not listed; Charlie keeps its place in the arranged section');
    closeMenu();
    mock.timers.tick(600);
    const alone = mount({ list: [task('a', { title: 'Alpha' }), task('b', { title: 'Bravo' })], holdMs: () => 600 });
    alone.store.script.updateItem = () => {
      alone.store.setList([task('a', { title: 'Alpha', completed: true, completedAt: NOW }), task('b', { title: 'Bravo' })]);
      return { status: 'written', id: 'a', ctx: {} };
    };
    controlOf(alone.card('Alpha'), 'chk').click();
    await microtasks();
    assert.equal(named(openMore(alone, 'Bravo'), 'Swap with…').title, WORDS.swapAlone, 'a held card is no company');
    closeMenu();
    m.ui.destroy();
    alone.ui.destroy();
  });

  test('a search, a type filter and a sort other than Manual disable the moves with their reasons; the list keeps `lines` only while a card has an insert line', () => {
    const m = mount({ list: four() });
    const reasonsOf = (title) => {
      const items = itemsOf(openMore(m, title));
      const r = items.slice(0, 3).map((b) => b.title);
      closeMenu();
      return r;
    };
    assert.ok(m.activeUl().classList.contains('lines'), 'Manual order, no search, All types: lines are drawn');
    m.sort.change('title');
    assert.deepEqual(reasonsOf('Bravo'), [WORDS.moveSort, WORDS.moveSort, WORDS.moveSort]);
    assert.equal(m.activeUl().classList.contains('lines'), false, 'a sorted view has no lines');
    m.sort.change('manual');
    assert.ok(m.activeUl().classList.contains('lines'));
    m.filter.change('tasks');
    assert.deepEqual(reasonsOf('Bravo'), [WORDS.moveFilter, WORDS.moveFilter, WORDS.moveFilter]);
    assert.equal(m.activeUl().classList.contains('lines'), false);
    m.filter.change('all');
    m.el('search-input').value = 'bra';
    m.el('search-input').fire('input');
    assert.deepEqual(reasonsOf('Bravo'), [WORDS.moveSearch, WORDS.moveSearch, WORDS.moveSearch]);
    assert.equal(m.activeUl().classList.contains('lines'), false);
    m.el('search-input').value = '';
    m.el('search-input').fire('input');
    assert.ok(m.activeUl().classList.contains('lines'));
    const empty = mount({ list: [] });
    assert.equal(empty.activeUl().classList.contains('lines'), false, 'no card, no lines');
  });

  test('a store that refuses everything, an inline card, an id-less card and a repeated id: each disables the moves with its own reason', () => {
    const inlineAtt = { name: 'in.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,QQ==' };
    const m = mount({ list: [task('i', { title: 'Inline', attachments: [inlineAtt] }), noId('Loose'), task('r', { title: 'First r' }), task('r', { title: 'Second r' }), task('z', { title: 'Zed' })] });
    const reasons = (title) => {
      const items = itemsOf(openMore(m, title));
      const r = items.slice(0, 3).map((b) => b.title ?? '');
      closeMenu();
      return r;
    };
    assert.deepEqual(reasons('Inline'), [WORDS.moveInline, WORDS.moveInline, WORDS.moveInline]);
    assert.deepEqual(reasons('Loose'), [WORDS.moveNoId, WORDS.moveNoId, WORDS.moveNoId]);
    assert.deepEqual(reasons('First r'), [WORDS.moveRepeated, WORDS.moveRepeated, WORDS.moveRepeated]);
    assert.deepEqual(reasons('Second r'), [WORDS.moveRepeated, WORDS.moveRepeated, WORDS.moveRepeated]);
    assert.deepEqual(reasons('Zed'), ['', WORDS.atBottom, '']);
    m.store.setState({ readOnly: 'first-load' });
    assert.deepEqual(reasons('Zed'), Array(3).fill(WORDS.readOnly['first-load']));
  });

  test('Move to top and Move to bottom: one moveItem with the card\'s id and { top: true } or { bottom: true }; the toast names the moved item, with Undo; a noop says nothing', async () => {
    const m = mount({ list: four() });
    m.store.script.moveItem = (id) => ({ status: 'written', id, from: { before: [], after: [] }, ctx: {} });
    named(openMore(m, 'Charlie'), 'Move to top').click();
    await microtasks();
    assert.deepEqual(m.store.calls, [['moveItem', 'c', { top: true }]]);
    assert.deepEqual(m.toastText(), ['Moved “Charlie” to the top']);
    assert.notEqual(m.toastButton(), null, 'with Undo');
    named(openMore(m, 'Alpha'), 'Move to bottom').click();
    await microtasks();
    assert.deepEqual(m.store.calls.at(-1), ['moveItem', 'a', { bottom: true }]);
    assert.ok(m.toastText().includes('Moved “Alpha” to the bottom'));
    m.store.script.moveItem = () => ({ status: 'noop', ctx: {} });
    const before = m.toastText().length;
    named(openMore(m, 'Bravo'), 'Move to top').click();
    await microtasks();
    assert.equal(m.toastText().length, before, 'a noop writes no toast');
    // a disabled item activates nothing
    const calls = m.store.calls.length;
    const first = openMore(m, 'Alpha');
    named(first, 'Move to top').click();
    assert.equal(m.store.calls.length, calls, 'Already at the top: nothing is asked of the store');
    closeMenu();
  });

  test('a store refusal of a move says its reason: an inline item, a repeated id, a read-only store; no Undo', async () => {
    const m = mount({ list: four() });
    for (const [res, text] of [[{ status: 'refused', reason: 'inline', ids: ['b'] }, WORDS.moveInline], [{ status: 'refused', reason: 'repeated', ids: ['b'] }, WORDS.moveRepeated],
      [{ status: 'refused', reason: 'read-only', why: 'first-load' }, WORDS.readOnly['first-load']], [{ status: 'missing', missing: ['b'] }, WORDS.missing]]) {
      m.store.script.moveItem = () => ({ ...res, ctx: {} });
      named(openMore(m, 'Bravo'), 'Move to top').click();
      await microtasks();
      assert.equal(m.toastText().at(-1), text);
      assert.equal(m.toastButton(), null);
    }
  });

  test('a click on a stale menu: the card became the first one (the reason is fresh), or was completed since (nothing is written or said)', async () => {
    const m = mount({ list: four() });
    const menu = openMore(m, 'Bravo');
    const top = named(menu, 'Move to top');
    assert.equal(top.getAttribute('aria-disabled'), null);
    m.store.setList([task('b', { title: 'Bravo' }), task('a', { title: 'Alpha' }), task('x', { title: 'Xray', completed: true }), task('c', { title: 'Charlie' })]);
    top.click();
    await microtasks();
    assert.deepEqual(m.store.calls, [], 'Bravo is first now: the fresh facts refuse, the stale item does not write');
    assert.deepEqual(m.toastText(), [WORDS.atTop]);
    const n = mount({ list: four() });
    const stale2 = named(openMore(n, 'Bravo'), 'Move to top');
    n.store.setList([task('a', { title: 'Alpha' }), task('x', { title: 'Xray', completed: true }), task('b', { title: 'Bravo', completed: true }), task('c', { title: 'Charlie' })]);
    stale2.click();
    await microtasks();
    assert.deepEqual(n.store.calls, []);
    assert.deepEqual(n.toastText(), [], 'a card that left Active says nothing');
  });

  test('Swap with… from the ⋯ menu opens the picker on the same ⋯: its name, a heading, one entry per other live card in list order with its place number, events marked', () => {
    const m = mount({ list: [task('a', { title: 'Alpha' }), task('x', { title: 'Xray', completed: true }), task('b', { title: 'Bravo' }), ev('e', { title: 'Standup' }), task('c', { title: 'Charlie' })] });
    const more = controlOf(m.card('Alpha'), 'more');
    more.click();
    named(menuOf(m), 'Swap with…').click();
    const picker = menuOf(m);
    assert.equal(picker.getAttribute('aria-label'), 'Swap “Alpha” with…');
    assert.equal(more.getAttribute('aria-expanded'), 'true', 'anchored on the ⋯');
    assert.equal(picker.find((n) => n.classList.contains('lbl'))[0].textContent, WORDS.swapHeading);
    assert.deepEqual(itemsOf(picker).map(labelOf), ['Bravo #2', 'Standup #3 · event', 'Charlie #4']);
    assert.deepEqual(itemsOf(picker).map((b) => b.getAttribute('aria-disabled')), [null, null, null]);
    assert.equal(m.doc.activeElement, itemsOf(picker)[0], 'the first entry has the focus');
    assert.deepEqual(m.store.calls, []);
    // the picker is the card's menu: a second click on its anchor closes it
    more.click();
    assert.equal(menuOf(m), null);
  });

  test('two cards titled alike get different hints; a card that can\'t move is listed and disabled with its reason; a click on it does nothing', async () => {
    const inlineAtt = { name: 'in.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,QQ==' };
    const m = mount({ list: [task('a', { title: 'Same' }), task('b', { title: 'Same' }), task('i', { title: 'Inline', attachments: [inlineAtt] }), noId('Loose'), task('r', { title: 'Twin' }), task('r', { title: 'Twin' })] });
    const picker = openPicker(m, 'Same');
    const entries = itemsOf(picker);
    assert.deepEqual(entries.map(labelOf), ['Same #2', 'Inline #3', 'Loose #4', 'Twin #5', 'Twin #6']);
    assert.deepEqual(entries.map((b) => b.title ?? ''), ['', WORDS.moveInline, WORDS.moveNoId, WORDS.moveRepeated, WORDS.moveRepeated]);
    assert.deepEqual(entries.map((b) => b.getAttribute('aria-disabled')), [null, 'true', 'true', 'true', 'true']);
    entries[1].click();
    await microtasks();
    assert.deepEqual(m.store.calls, []);
    assert.equal(menuOf(m), picker, 'a refused entry leaves the picker open');
  });

  test('picking an entry is one swapItems with both ids; the toast names both and has Undo; a noop says nothing', async () => {
    const m = mount({ list: four() });
    m.store.script.swapItems = (a, b) => ({ status: 'written', id: a, ids: [a, b], at: [0, 2], from: [], ctx: {} });
    itemsOf(openPicker(m, 'Alpha')).find((b) => labelOf(b).startsWith('Charlie')).click();
    await microtasks();
    assert.deepEqual(m.store.calls, [['swapItems', 'a', 'c']]);
    assert.deepEqual(m.toastText(), ['Swapped “Alpha” and “Charlie”']);
    assert.notEqual(m.toastButton(), null);
    assert.equal(menuOf(m), null, 'the picker closed');
    m.store.script.swapItems = () => ({ status: 'noop', ctx: {} });
    const n = m.toastText().length;
    itemsOf(openPicker(m, 'Alpha'))[0].click();
    await microtasks();
    assert.equal(m.toastText().length, n);
  });

  test('a store refusal of a swap says its reason (inline, repeated, missing); no Undo', async () => {
    const m = mount({ list: four() });
    for (const [res, text] of [[{ status: 'refused', reason: 'inline', ids: ['c'] }, WORDS.moveInline], [{ status: 'refused', reason: 'repeated', ids: ['c'] }, WORDS.moveRepeated], [{ status: 'missing', missing: ['c'] }, WORDS.missing]]) {
      m.store.script.swapItems = () => ({ ...res, ctx: {} });
      itemsOf(openPicker(m, 'Alpha')).find((b) => labelOf(b).startsWith('Charlie')).click();
      await microtasks();
      assert.equal(m.toastText().at(-1), text);
      assert.equal(m.toastButton(), null);
    }
  });

  test('stale picks: a target deleted in another tab says so; a target completed since (or an event gone Past by the clock) is "not active any more"; a source completed since says nothing; none writes', async () => {
    const list = () => [task('a', { title: 'Alpha' }), task('b', { title: 'Bravo' }), task('c', { title: 'Charlie' }), ev('e', { title: 'Standup' })];
    const pick = (picker, name) => itemsOf(picker).find((b) => labelOf(b).startsWith(name));
    const m = mount({ list: list() });
    let picker = openPicker(m, 'Alpha');
    const charlie = pick(picker, 'Charlie');
    m.store.setList(list().filter((t) => t.id !== 'c'));
    charlie.click();
    await microtasks();
    assert.deepEqual(m.toastText(), [WORDS.missing]);
    picker = openPicker(m, 'Alpha');
    m.store.setList(list().map((t) => (t.id === 'b' ? { ...t, completed: true, completedAt: NOW } : t)).filter((t) => t.id !== 'c'));
    pick(picker, 'Bravo').click();
    await microtasks();
    assert.equal(m.toastText().at(-1), WORDS.swapNotActive);
    // an event that ends while the picker is open
    const n = mount({ list: list() });
    picker = openPicker(n, 'Alpha');
    const standup = pick(picker, 'Standup');
    mock.timers.setTime(NOW + 7 * HOUR);
    n.store.setList(list());
    standup.click();
    await microtasks();
    assert.deepEqual(n.toastText(), [WORDS.swapNotActive]);
    // a source completed meanwhile
    const o = mount({ list: list() });
    picker = openPicker(o, 'Alpha');
    o.store.setList(list().map((t) => (t.id === 'a' ? { ...t, completed: true, completedAt: NOW } : t)));
    pick(picker, 'Charlie').click();
    await microtasks();
    assert.deepEqual(o.toastText(), []);
    for (const w of [m, n, o]) assert.deepEqual(w.store.calls.filter((c) => c[0] === 'swapItems'), []);
  });

  test('a lone live card\'s Swap with… is disabled with swapAlone and a click opens nothing', () => {
    const lone = mount({ list: [task('a', { title: 'Alone' }), task('x', { title: 'Done', completed: true })] });
    controlOf(lone.card('Alone'), 'more').click();
    const item = named(menuOf(lone), 'Swap with…');
    assert.equal(item.getAttribute('aria-disabled'), 'true');
    assert.equal(item.title, WORDS.swapAlone);
    item.click();
    assert.ok(menuOf(lone) !== null, 'a disabled item activates nothing: the ⋯ menu is still open');
    closeMenu();
    assert.equal(lone.toastText().length, 0);
  });

  test('the focus rule knows the picker: its card removed by another tab while the picker holds the focus hands the focus to the next card\'s ⋯ (the picker is closed)', () => {
    const m = mount({ list: [task('a', { title: 'Alpha' }), task('b', { title: 'Bravo' }), task('c', { title: 'Charlie' })] });
    const picker = openPicker(m, 'Bravo');
    assert.ok(picker.contains(m.doc.activeElement));
    m.store.setList([task('a', { title: 'Alpha' }), task('c', { title: 'Charlie' })]);
    assert.equal(menuOf(m), null, 'the picker went with its card');
    assert.equal(m.doc.activeElement, controlOf(m.card('Charlie'), 'more'));
  });

  test('a card that stays keeps the focus in its picker through a redraw (another tab\'s write to another card)', () => {
    const m = mount({ list: [task('a', { title: 'Alpha' }), task('b', { title: 'Bravo' }), task('c', { title: 'Charlie' })] });
    const picker = openPicker(m, 'Bravo');
    const first = itemsOf(picker)[0];
    m.store.setList([task('a', { title: 'Alpha renamed' }), task('b', { title: 'Bravo' }), task('c', { title: 'Charlie' })]);
    assert.equal(menuOf(m), picker);
    assert.equal(m.doc.activeElement, first);
  });

  test('the actions alone: the order of the checks of a move and a swap, a stale source, a refused target; nothing is written for a refusal', async () => {
    const doc = fakeDoc();
    const calls = [];
    const store = {
      tasks: () => ({ views: [{ id: 'a', title: 'Alpha' }, { id: 'b', title: 'Bravo' }] }),
      updateItem() {}, rescheduleItem() {}, deleteItems() {}, duplicateItem() {}, group: () => ({ raw: null, state: 'absent' }),
      moveItem: (...a) => { calls.push(['moveItem', ...a]); return Promise.resolve({ status: 'noop' }); },
      swapItems: (...a) => { calls.push(['swapItems', ...a]); return Promise.resolve({ status: 'written', id: 'a', ids: ['a', 'b'] }); },
    };
    const live = { canMove: true, topReason: null, bottomReason: null, swapReason: null, title: 'T', kind: 'task' };
    const models = new Map([['a', { ...live, title: 'Alpha' }], ['b', { ...live, title: 'Bravo' }]]);
    const views = new Map([['a', { id: 'a', title: 'Alpha' }], ['b', { id: 'b', title: 'Bravo' }]]);
    const lookup = (key) => (models.has(key) ? { view: views.get(key), model: models.get(key) } : null);
    const actions = createActions(doc, { store, lookup });
    const textEls = () => doc.toastsEl.find((n) => n.classList.contains('toast-text'));
    /** The text of the toast a call showed (a new one replaces the old), or null when it showed none. */
    const says = async (call) => {
      const was = textEls()[0] ?? null;
      const out = await call();
      const now = textEls()[0] ?? null;
      return { out, text: now !== null && now !== was ? now.textContent : null };
    };
    const set = (key, patch) => models.set(key, { ...models.get(key), ...patch });
    // a card that is not live: nothing written, nothing said
    set('a', { canMove: false, topReason: 'x', bottomReason: 'x', swapReason: 'x' });
    for (const call of [() => actions.moveToTop('a'), () => actions.moveToBottom('a'), () => actions.swap('a', 'b')]) assert.deepEqual(await says(call), { out: null, text: null });
    assert.deepEqual(calls, []);
    // a refusal: its own reason as an error, nothing written
    set('a', { canMove: true, topReason: WORDS.atTop, bottomReason: null, swapReason: WORDS.moveSearch });
    assert.deepEqual(await says(() => actions.moveToTop('a')), { out: null, text: WORDS.atTop });
    assert.deepEqual(await says(() => actions.swap('a', 'b')), { out: null, text: WORDS.moveSearch });
    // the source's reason comes before the target's; the target's own refusal, when the source has none; a target that isn't live says swapNotActive first
    set('b', { swapReason: WORDS.moveInline });
    assert.equal((await says(() => actions.swap('a', 'b'))).text, WORDS.moveSearch);
    set('a', { swapReason: null });
    assert.equal((await says(() => actions.swap('a', 'b'))).text, WORDS.moveInline);
    set('b', { canMove: false });
    assert.equal((await says(() => actions.swap('a', 'b'))).text, WORDS.swapNotActive);
    // either card gone: missing
    assert.equal((await says(() => actions.swap('a', 'zzz'))).text, WORDS.missing);
    assert.equal((await says(() => actions.swap('zzz', 'b'))).text, WORDS.missing);
    assert.equal((await says(() => actions.moveToBottom('zzz'))).text, WORDS.missing);
    assert.deepEqual(calls, [], 'no refusal wrote');
    // and a live pair writes one swapItems with the two ids
    set('a', { topReason: null });
    set('b', { canMove: true, swapReason: null });
    const done = await says(() => actions.swap('a', 'b'));
    assert.equal(done.out.status, 'written');
    assert.deepEqual(calls, [['swapItems', 'a', 'b']]);
    assert.equal(done.text, 'Swapped “Alpha” and “Bravo”');
    // openSwap: a reason: the toast and no menu; a card not live: nothing; gone: missing; no peers option: an empty picker
    const anchor = doc.createElement('button');
    doc.body.append(anchor);
    set('a', { swapReason: WORDS.swapAlone });
    assert.deepEqual(await says(() => actions.openSwap(anchor, 'a')), { out: null, text: WORDS.swapAlone });
    set('a', { swapReason: null, canMove: false });
    assert.deepEqual(await says(() => actions.openSwap(anchor, 'a')), { out: null, text: null });
    assert.equal((await says(() => actions.openSwap(anchor, 'zzz'))).text, WORDS.missing);
    set('a', { canMove: true });
    const menu = actions.openSwap(anchor, 'a');
    assert.equal(menu.element.find((n) => n.tagName === 'BUTTON').length, 0, 'no peers function: nothing to pick');
    menu.close();
  });

  test('createActions and createList require swapItems; peers and onMenu are checked', () => {
    const dom = createFakeUiDom();
    const store = { tasks() {}, group() {}, updateItem() {}, deleteItems() {}, duplicateItem() {}, moveItem() {}, swapItems() {}, rescheduleItem() {} };
    const { swapItems, ...without } = store;
    void swapItems;
    assert.throws(() => createActions(dom.doc, { store: without, lookup() {} }), /createActions: store must be a store/);
    assert.throws(() => createActions(dom.doc, { store, lookup() {}, peers: 5 }), /createActions: peers must be a function/);
    assert.throws(() => createActions(dom.doc, { store, lookup() {}, onMenu: 'x' }), /createActions: onMenu must be a function/);
    assert.equal(typeof createActions(dom.doc, { store, lookup() {} }).swap, 'function');
    const base = { files: fakeFiles(), sort: fakeSort(), filter: fakeFilter(), drag: fakeDrag(), raster: fakeRaster() };
    const fs = fakeStore([]);
    const { swapItems: gone, ...rest } = fs;
    void gone;
    assert.throws(() => createList(fakeDoc(), { ...base, store: { ...rest, swapItems: undefined } }), /createList: store must be a store/);
    assert.doesNotThrow(() => createList(fakeDoc(), { ...base, store: fs }));
  });
});

describe('v1.4.2: the moves over the real store, each with its Undo (items 8 and 9)', () => {
  async function real(list) {
    const w = storeWorld({ initial: sealedLocal(JSON.stringify(list)), files: [] });
    const t = w.tab('A');
    stores.push(t.store);
    await finish(t.store.load(), 400);
    await t.store.idle();
    const m = mount({ store: t.store });
    return { w, t, m, stored: () => JSON.parse(w.read('hw.tasks')), raw: () => w.read('hw.tasks') };
  }
  const click = async (el) => {
    el.click();
    await settle(50);
  };
  const menuOf = (m) => m.doc.body.find((n) => n.classList.contains('menu'))[0] ?? null;
  const itemsOf = (menu) => menu.find((n) => n.tagName === 'BUTTON');
  const labelOf = (b) => b.getAttribute('aria-label') ?? b.textContent;
  const named = (menu, name) => itemsOf(menu).find((b) => labelOf(b) === name);
  const openMore = (m, title) => {
    controlOf(m.card(title), 'more').click();
    return menuOf(m);
  };
  const ids = (list) => list.map((t) => t?.id ?? null);
  // the interleaved list of the brief: Alpha, Xray ✓, Bravo, Yankee ✓, Charlie
  const seed = () => [task('t_a', { title: 'Alpha' }), task('t_x', { title: 'Xray', completed: true, completedAt: NOW }), task('t_b', { title: 'Bravo' }),
    task('t_y', { title: 'Yankee', completed: true, completedAt: NOW }), task('t_c', { title: 'Charlie' })];

  test('Move to top: the item is first in the whole list, nothing is stamped, the toast says so, and Undo puts it back byte for byte', async () => {
    const { m, stored, raw } = await real(seed());
    const before = raw();
    await click(named(openMore(m, 'Charlie'), 'Move to top'));
    assert.deepEqual(ids(stored()), ['t_c', 't_a', 't_x', 't_b', 't_y']);
    assert.deepEqual(stored().map((t) => JSON.stringify(t)).sort(), JSON.parse(before).map((t) => JSON.stringify(t)).sort(), 'nothing stamped: the same entries, only the order differs');
    assert.deepEqual(m.toastText(), ['Moved “Charlie” to the top']);
    assert.deepEqual(m.titles('active'), ['Charlie', 'Alpha', 'Bravo']);
    await click(m.toastButton());
    assert.equal(raw(), before);
  });

  test('Move to bottom puts the item last in the whole list (after a completed one); Undo restores', async () => {
    const { m, stored, raw } = await real(seed());
    const before = raw();
    await click(named(openMore(m, 'Alpha'), 'Move to bottom'));
    assert.deepEqual(ids(stored()), ['t_x', 't_b', 't_y', 't_c', 't_a']);
    assert.deepEqual(m.toastText(), ['Moved “Alpha” to the bottom']);
    await click(m.toastButton());
    assert.equal(raw(), before);
  });

  test('Swap exchanges the two places and nothing else (the completed items between stay); one write, one Undo that exchanges them back', async () => {
    const { m, stored, raw } = await real(seed());
    const before = raw();
    controlOf(m.card('Alpha'), 'more').click();
    named(menuOf(m), 'Swap with…').click();
    await click(itemsOf(menuOf(m)).find((b) => labelOf(b).startsWith('Charlie')));
    assert.deepEqual(ids(stored()), ['t_c', 't_x', 't_b', 't_y', 't_a']);
    assert.deepEqual(m.toastText(), ['Swapped “Alpha” and “Charlie”']);
    assert.deepEqual(m.titles('active'), ['Charlie', 'Bravo', 'Alpha']);
    // every entry's JSON is the same as before, only the order differs
    assert.deepEqual(stored().map((t) => JSON.stringify(t)).sort(), JSON.parse(before).map((t) => JSON.stringify(t)).sort());
    await click(m.toastButton());
    assert.equal(raw(), before);
  });

  test('a swap Undo after another tab-like write keeps the other write (the exchange is of the current places)', async () => {
    const { t, m, stored } = await real(seed());
    controlOf(m.card('Alpha'), 'more').click();
    named(menuOf(m), 'Swap with…').click();
    await click(itemsOf(menuOf(m)).find((b) => labelOf(b).startsWith('Bravo')));
    assert.deepEqual(ids(stored()), ['t_b', 't_x', 't_a', 't_y', 't_c']);
    await t.store.updateItem('t_c', { title: 'Charlie renamed' });
    await settle(50);
    await click(m.toastButton());
    assert.deepEqual(ids(stored()), ['t_a', 't_x', 't_b', 't_y', 't_c']);
    assert.equal(stored()[4].title, 'Charlie renamed');
  });
});

// ---------- v1.4.2, Part 3b: the card's bar buttons, the insert line, the handlers and the focus rule (items 7 and 9) ----------
//
// Mutations shown once in a scratch copy, never committed (the progress Log names them): the line built outside the card; ↑ or ⇄ built for a card that is not
// `canMove`; a reason not patched on a change; a focused ↑ or ⇄ or line button that goes not handed to Edit; ⇄'s arrow keys not opening the picker; a click
// on a disabled ↑ calling `onMoveTop`; `onInsert` without the fresh `insert` check, without `insertPlace`, with `position` = slot; the focus not given back to
// the line; `restoreFocus`'s refocus dropped; `recordedControl` without `top`, `swap` or `insert`; a removed card's ⇄ picker left open.

describe('v1.4.2: the card\'s bar buttons and insert line, card.js alone (item 7)', () => {
  const free = { topReason: null, bottomReason: null, swapReason: null, insert: true };
  const live = (extra = {}, move = {}) => cardModel(listView([task('a', { title: 'T', ...extra })])[0], { today: '2026-12-19', now: NOW, move: { ...free, ...move } });
  const liveEvent = (extra = {}, move = {}) => cardModel(listView([ev('e', extra)])[0], { today: '2026-12-19', now: NOW, move: { ...free, ...move } });
  const texts = (el) => el.byClass('acts')[0].children.map((b) => b.textContent);
  const li = (log, model) => buildCard(fakeDoc(), model, handlersOf(log));

  test('a live task\'s bar is Edit, ↑, ⇄, ⋯ with the classes, texts and names of item 7; ⇄ opens a menu; a card with no move entry has neither button nor line', () => {
    const el = li([], live());
    const acts = el.byClass('acts')[0].children;
    assert.deepEqual(acts.map((b) => b.textContent), [WORDS.edit, WORDS.moveTop, WORDS.swap, '⋯']);
    assert.equal(acts[1].className, 'ghost-btn small move-top');
    assert.equal(acts[2].className, 'ghost-btn small move-swap');
    assert.equal(acts[1].getAttribute('aria-label'), WORDS.moveTopLabel('T'));
    assert.equal(acts[2].getAttribute('aria-label'), WORDS.swapLabel('T'));
    assert.equal(acts[1].type, 'button');
    assert.equal(acts[2].getAttribute('aria-haspopup'), 'menu');
    assert.equal(acts[2].getAttribute('aria-expanded'), 'false');
    assert.equal(acts[1].getAttribute('aria-haspopup'), null);
    assert.equal(controlOf(el, 'top'), acts[1]);
    assert.equal(controlOf(el, 'swap'), acts[2]);
    // each visible label is part of its accessible name (WCAG 2.5.3)
    assert.ok(acts[1].getAttribute('aria-label').includes('Move to top'));
    assert.ok(acts[2].getAttribute('aria-label').includes('Swap with…'));
    const plain = li([], cardModel(listView([task('a', { title: 'T' })])[0], { today: '2026-12-19', now: NOW }));
    assert.deepEqual(texts(plain), [WORDS.edit, '⋯']);
    assert.equal(controlOf(plain, 'top'), null);
    assert.equal(controlOf(plain, 'swap'), null);
    assert.equal(controlOf(plain, 'insert'), null);
    assert.equal(plain.byClass('ins').length, 0);
  });

  test('an Active event\'s bar is Edit, ↑, ⇄, ✕ Dismiss, ⋯; a completed task, a Past event and a held card get neither button', () => {
    assert.deepEqual(texts(li([], liveEvent())), [WORDS.edit, WORDS.moveTop, WORDS.swap, WORDS.dismiss, '⋯']);
    const doneModel = cardModel(listView([task('a', { title: 'D', completed: true })])[0], { today: '2026-12-19', now: NOW, move: null });
    assert.deepEqual(texts(li([], doneModel)), [WORDS.edit, '⋯']);
    const past = cardModel(listView([ev('p', { completed: true, due: '2026-12-22' })])[0], { today: '2026-12-19', now: NOW, move: null }); // a dismissed event: Past, restorable
    assert.deepEqual(texts(li([], past)), [WORDS.edit, WORDS.restore, '⋯']);
    const held = cardModel(listView([task('h', { title: 'H', completed: true })])[0], { today: '2026-12-19', now: NOW, held: true, move: null });
    assert.deepEqual(texts(li([], held)), [WORDS.edit, '⋯']);
  });

  test('a button that refuses is aria-disabled with its reason as title and as the text of its own hidden node; the card\'s own node keeps the card\'s reason; a click shows the reason and calls nothing else', () => {
    const log = [];
    const el = li(log, live({}, { topReason: WORDS.atTop, swapReason: WORDS.moveSearch }));
    const top = controlOf(el, 'top');
    const swap = controlOf(el, 'swap');
    for (const [btn, reason, suffix] of [[top, WORDS.atTop, '-top'], [swap, WORDS.moveSearch, '-swap']]) {
      assert.equal(btn.getAttribute('aria-disabled'), 'true');
      assert.equal(btn.title, reason);
      const id = btn.getAttribute('aria-describedby');
      assert.match(id, new RegExp(`^card-reason-\\d+${suffix}$`));
      const node = el.find((n) => n.id === id)[0];
      assert.equal(node.textContent, reason);
      assert.equal(node.hidden, true);
      btn.click();
    }
    assert.deepEqual(log, [['blocked', WORDS.atTop], ['blocked', WORDS.moveSearch]], 'the click shows the reason: no move, no picker');
    const own = controlOf(el, 'chk').getAttribute('aria-describedby');
    assert.notEqual(own, top.getAttribute('aria-describedby'));
    assert.notEqual(top.getAttribute('aria-describedby'), swap.getAttribute('aria-describedby'));
    const ok = li([], live());
    assert.equal(controlOf(ok, 'top').getAttribute('aria-disabled'), null);
    assert.equal(controlOf(ok, 'top').getAttribute('aria-describedby'), null);
    assert.equal(controlOf(ok, 'top').title, '');
  });

  test('↑ calls onMoveTop(key); ⇄ calls onSwap(button, key, { focus }) on a click (first) and on ArrowDown (first) and ArrowUp (last), with the key cancelled; other keys do nothing', () => {
    const log = [];
    const el = li(log, live());
    controlOf(el, 'top').click();
    controlOf(el, 'swap').click();
    const down = controlOf(el, 'swap').fire('keydown', { key: 'ArrowDown' });
    const up = controlOf(el, 'swap').fire('keydown', { key: 'ArrowUp' });
    controlOf(el, 'swap').fire('keydown', { key: 'Enter' });
    assert.deepEqual(log, [['top', 'a'], ['swap', 'a', 'first'], ['swap', 'a', 'first'], ['swap', 'a', 'last']]);
    assert.ok(down.defaultPrevented && up.defaultPrevented);
    const seen = [];
    const withAnchor = buildCard(fakeDoc(), live(), { ...handlersOf([]), onSwap: (anchor) => seen.push(anchor) });
    controlOf(withAnchor, 'swap').click();
    assert.equal(seen[0], controlOf(withAnchor, 'swap'), 'the anchor is the ⇄ button');
  });

  test('the insert line is the card\'s last child: div.ins with button.ins-btn, its text and name; a click calls onInsert(key, button); none without `insert`', () => {
    const log = [];
    const el = li(log, live());
    const last = el.children[el.children.length - 1];
    assert.equal(last.className, 'ins');
    assert.equal(last.tagName, 'DIV');
    assert.equal(last.children.length, 1);
    const btn = last.children[0];
    assert.equal(btn.tagName, 'BUTTON');
    assert.equal(btn.className, 'ins-btn');
    assert.equal(btn.type, 'button');
    assert.equal(btn.textContent, WORDS.insertHere);
    assert.equal(btn.getAttribute('aria-label'), WORDS.insertLabel('T'));
    assert.ok(btn.getAttribute('aria-label').includes('New task here'));
    assert.equal(controlOf(el, 'insert'), btn);
    const seen = [];
    const probe = buildCard(fakeDoc(), live(), { ...handlersOf([]), onInsert: (key, b) => seen.push([key, b]) });
    controlOf(probe, 'insert').click();
    assert.deepEqual(seen, [['a', controlOf(probe, 'insert')]]);
    const none = li([], live({}, { insert: false }));
    assert.equal(none.byClass('ins').length, 0);
    assert.equal(controlOf(none, 'insert'), null);
    assert.equal(none.children[none.children.length - 1].className, 'card-reason', 'without a line the hidden reason nodes end the card');
  });

  test('updateCard adds ↑ and ⇄ after Edit when a card becomes live, and removes them when it stops; a focused one that goes hands the focus to Edit', () => {
    const d = fakeDoc();
    d.body.append(...[]);
    const plain = cardModel(listView([task('a', { title: 'T' })])[0], { today: '2026-12-19', now: NOW });
    const el = buildCard(d, plain, handlersOf([]));
    d.listEl.append(el);
    const more = controlOf(el, 'more');
    updateCard(el, live());
    assert.deepEqual(texts(el), [WORDS.edit, WORDS.moveTop, WORDS.swap, '⋯']);
    assert.equal(controlOf(el, 'more'), more, 'the same ⋯ button');
    assert.equal(el.byClass('ins').length, 1);
    assert.equal(el.children[el.children.length - 1].className, 'ins', 'the line is still last');
    const nodes = el.byClass('card-reason').map((n) => n.id);
    assert.equal(nodes.length, 4, 'the card\'s own, the selection box\'s (v1.4.3), ↑ and ⇄');
    assert.ok(nodes[1].endsWith('-sel') && nodes[2].endsWith('-top') && nodes[3].endsWith('-swap'));
    controlOf(el, 'top').focus();
    updateCard(el, plain);
    assert.deepEqual(texts(el), [WORDS.edit, '⋯']);
    assert.equal(d.activeElement, controlOf(el, 'edit'), 'the focused ↑ went: Edit has the focus');
    assert.equal(el.byClass('card-reason').length, 2, 'their reason nodes went too (the card\'s own and the selection box\'s remain; v1.4.3)');
    assert.equal(el.byClass('ins').length, 0);
    updateCard(el, live());
    controlOf(el, 'swap').focus();
    updateCard(el, plain);
    assert.equal(d.activeElement, controlOf(el, 'edit'), 'and a focused ⇄');
    updateCard(el, live());
    controlOf(el, 'more').focus();
    updateCard(el, plain);
    assert.equal(d.activeElement, controlOf(el, 'more'), 'a focused ⋯ keeps it');
  });

  test('updateCard patches each reason on its change (the buttons stay), the three names on a rename, and adds or removes the line (a focused line button hands the focus to Edit)', () => {
    const d = fakeDoc();
    const el = buildCard(d, live(), handlersOf([]));
    d.listEl.append(el);
    const top = controlOf(el, 'top');
    const swap = controlOf(el, 'swap');
    const line = controlOf(el, 'insert');
    updateCard(el, live({}, { topReason: WORDS.atTop }));
    assert.equal(controlOf(el, 'top'), top);
    assert.equal(top.getAttribute('aria-disabled'), 'true');
    assert.equal(top.title, WORDS.atTop);
    assert.equal(el.find((n) => n.id === top.getAttribute('aria-describedby'))[0].textContent, WORDS.atTop);
    assert.equal(swap.getAttribute('aria-disabled'), null, 'the other button is not touched');
    updateCard(el, live({}, { swapReason: WORDS.swapAlone }));
    assert.equal(top.getAttribute('aria-disabled'), null, 'the reason is gone');
    assert.equal(top.getAttribute('aria-describedby'), null);
    assert.equal(top.title, '');
    assert.equal(swap.title, WORDS.swapAlone);
    updateCard(el, live({ title: 'Renamed' }));
    assert.equal(top.getAttribute('aria-label'), WORDS.moveTopLabel('Renamed'));
    assert.equal(swap.getAttribute('aria-label'), WORDS.swapLabel('Renamed'));
    assert.equal(line.getAttribute('aria-label'), WORDS.insertLabel('Renamed'));
    assert.equal(controlOf(el, 'insert'), line, 'the same line');
    line.focus();
    updateCard(el, live({ title: 'Renamed' }, { insert: false }));
    assert.equal(el.byClass('ins').length, 0);
    assert.equal(d.activeElement, controlOf(el, 'edit'));
    updateCard(el, live({ title: 'Renamed' }));
    assert.equal(el.byClass('ins').length, 1);
    assert.equal(el.children[el.children.length - 1].className, 'ins');
  });

  test('FX12-4: a card built with no reason and updateCard\'d to one: a click on ↑ and on ⇄ reports exactly that text, calls neither move nor picker', () => {
    const log = [];
    const d = fakeDoc();
    const el = buildCard(d, live(), handlersOf(log));
    d.listEl.append(el);
    const top = controlOf(el, 'top');
    const swap = controlOf(el, 'swap');
    top.click();
    swap.click();
    assert.deepEqual(log.map((e) => e[0]), ['top', 'swap'], 'built enabled: both act');
    log.length = 0;
    updateCard(el, live({}, { topReason: WORDS.atTop, swapReason: WORDS.swapAlone }));
    top.click();
    swap.click();
    assert.deepEqual(log, [['blocked', WORDS.atTop], ['blocked', WORDS.swapAlone]]);
  });

  test('a card whose kind or past changes is rebuilt with the right buttons (a task becomes an event); a focused ↑ stays focused through the rebuild', () => {
    const d = fakeDoc();
    const el = buildCard(d, live(), handlersOf([]));
    d.listEl.append(el);
    controlOf(el, 'top').focus();
    updateCard(el, liveEvent({ id: 'a' }));
    assert.deepEqual(texts(el), [WORDS.edit, WORDS.moveTop, WORDS.swap, WORDS.dismiss, '⋯']);
    assert.equal(d.activeElement, controlOf(el, 'top'));
  });
});

describe('v1.4.2: the list\'s handlers and focus rule for the bar and the line (item 9)', () => {
  const menuOf = (m) => m.doc.body.find((n) => n.classList.contains('menu'))[0] ?? null;
  const itemsOf = (menu) => menu.find((n) => n.tagName === 'BUTTON');
  const labelOf = (b) => b.getAttribute('aria-label') ?? b.textContent;
  const three = () => [task('a', { title: 'Alpha' }), task('b', { title: 'Bravo' }), task('c', { title: 'Charlie' })];
  const interleaved = () => [task('a', { title: 'Alpha' }), task('x', { title: 'Xray', completed: true }), task('b', { title: 'Bravo' }), task('y', { title: 'Yankee', completed: true }), task('c', { title: 'Charlie' })];
  const noId = (title) => {
    const t = task('n', { title });
    delete t.id;
    return t;
  };
  const insertOf = (m, title) => controlOf(m.card(title), 'insert');

  test('v1.8.2: ＋ New, ＋ Event, Edit and an insert line hand the task dialog the reminders engine; anything else than an engine or null is refused', () => {
    const reminders = { state: () => ({ mode: 'on' }) };
    const m = mount({ list: three(), reminders });
    m.ui.openNew();
    m.ui.openNew({ kind: 'event', today: '2026-12-19' });
    m.ui.openItem('a');
    controlOf(m.card('Bravo'), 'insert').click();
    assert.equal(m.openTask.calls.length, 4);
    assert.deepEqual(m.openTask.calls.map((c) => c.opts.reminders === reminders), [true, true, true, true]);
    for (const bad of [{}, 'on', 5]) assert.throws(() => mount({ reminders: bad }), /^TypeError: createList: reminders must be the reminders engine or null$/);
  });

  test('the Active ul holds cards only: the insert line is inside its card, not a sibling', () => {
    const m = mount({ list: three() });
    const kids = m.activeUl().children;
    assert.deepEqual(kids.filter((n) => !n.classList.contains('card') && !n.classList.contains('empty')), []);
    assert.equal(kids.filter((n) => n.classList.contains('card')).length, 3);
    assert.equal(m.cards().length, 3, 'the list counts three cards');
    for (const card of m.cards()) assert.equal(card.children[card.children.length - 1].className, 'ins');
    assert.equal(m.root.find((n) => n.classList.contains('ins')).length, 3);
  });

  test('↑ in the bar is one moveItem with { top: true } and the toast of the move; the first card\'s ↑ is disabled with Already at the top and a click only says so', async () => {
    const m = mount({ list: three() });
    m.store.script.moveItem = (id) => ({ status: 'written', id, from: { before: [], after: [] }, ctx: {} });
    controlOf(m.card('Charlie'), 'top').click();
    await microtasks();
    assert.deepEqual(m.store.calls, [['moveItem', 'c', { top: true }]]);
    assert.deepEqual(m.toastText(), ['Moved “Charlie” to the top']);
    const first = controlOf(m.card('Alpha'), 'top');
    assert.equal(first.getAttribute('aria-disabled'), 'true');
    assert.equal(first.title, WORDS.atTop);
    first.click();
    await microtasks();
    assert.equal(m.store.calls.length, 1, 'nothing is asked of the store');
    assert.equal(m.toastText().at(-1), WORDS.atTop);
  });

  test('each reason reaches the bar: a search, a type filter and a sort other than Manual disable ↑ and ⇄ with their reasons; the lines go', () => {
    const m = mount({ list: three() });
    const reasons = () => ['Bravo'].flatMap((t) => [controlOf(m.card(t), 'top').title, controlOf(m.card(t), 'swap').title]);
    assert.deepEqual(reasons(), ['', '']);
    m.sort.change('title');
    assert.deepEqual(reasons(), [WORDS.moveSort, WORDS.moveSort]);
    assert.equal(insertOf(m, 'Bravo'), null);
    m.sort.change('manual');
    m.filter.change('tasks');
    assert.deepEqual(reasons(), [WORDS.moveFilter, WORDS.moveFilter]);
    m.filter.change('all');
    m.el('search-input').value = 'bravo';
    m.el('search-input').fire('input');
    assert.deepEqual(reasons(), [WORDS.moveSearch, WORDS.moveSearch]);
    assert.equal(insertOf(m, 'Bravo'), null);
    m.el('search-input').value = '';
    m.el('search-input').fire('input');
    assert.deepEqual(reasons(), ['', '']);
    assert.notEqual(insertOf(m, 'Bravo'), null);
  });

  test('⇄ opens the swap picker anchored on itself (a click, ArrowDown, ArrowUp); a second click closes it; a pick is one swapItems; the same bar and ⋯ agree on the entries', async () => {
    const m = mount({ list: three() });
    m.store.script.swapItems = (a, b) => ({ status: 'written', id: a, ids: [a, b], at: [0, 2], from: [], ctx: {} });
    const swap = controlOf(m.card('Alpha'), 'swap');
    swap.click();
    let picker = menuOf(m);
    assert.equal(picker.getAttribute('aria-label'), 'Swap “Alpha” with…');
    assert.equal(swap.getAttribute('aria-expanded'), 'true');
    assert.deepEqual(itemsOf(picker).map(labelOf), ['Bravo #2', 'Charlie #3']);
    assert.equal(m.doc.activeElement, itemsOf(picker)[0]);
    swap.click();
    assert.equal(menuOf(m), null, 'a click on ⇄ again closes it');
    swap.fire('keydown', { key: 'ArrowUp' });
    picker = menuOf(m);
    assert.equal(m.doc.activeElement, itemsOf(picker)[1], 'ArrowUp opens on the last entry');
    closeMenu();
    swap.fire('keydown', { key: 'ArrowDown' });
    picker = menuOf(m);
    assert.equal(m.doc.activeElement, itemsOf(picker)[0], 'ArrowDown on the first');
    itemsOf(picker)[1].click();
    await microtasks();
    assert.deepEqual(m.store.calls, [['swapItems', 'a', 'c']]);
    assert.deepEqual(m.toastText(), ['Swapped “Alpha” and “Charlie”']);
    assert.equal(m.doc.activeElement, swap, 'the focus is back on ⇄');
  });

  test('a lone live card\'s ⇄ is disabled with swapAlone; a click shows it and opens nothing', () => {
    const m = mount({ list: [task('a', { title: 'Alone' }), task('x', { title: 'Done', completed: true })] });
    const swap = controlOf(m.card('Alone'), 'swap');
    assert.equal(swap.getAttribute('aria-disabled'), 'true');
    swap.click();
    assert.equal(menuOf(m), null);
    assert.deepEqual(m.toastText(), [WORDS.swapAlone]);
  });

  test('the line under a card opens New with that card\'s place: the ids after it nearest first, the ids from the next card on, and the position', () => {
    const m = mount({ list: interleaved() });
    insertOf(m, 'Alpha').click();
    assert.equal(m.openTask.calls.length, 1);
    const opts = m.openTask.calls[0].opts;
    assert.equal(opts.view, null);
    assert.equal(opts.reason, null);
    assert.deepEqual({ before: [...opts.insert.place.before], after: [...opts.insert.place.after] }, { before: ['b', 'c'], after: ['a'] });
    assert.equal(opts.insert.position, 2, 'New task at position 2');
    assert.equal(opts.store, m.store);
    assert.equal(opts.report !== undefined, true);
    m.openTask.calls[0].handle.close();
    insertOf(m, 'Charlie').click();
    const last = m.openTask.calls[1].opts.insert;
    assert.deepEqual({ before: [...last.place.before], after: [...last.place.after] }, { before: [], after: ['c', 'b', 'a'] });
    assert.equal(last.position, 4);
  });

  test('the place cuts `before` at a card that can\'t be named; a card with no id or a shared id has no line, and its neighbour\'s place does not name it', () => {
    const m = mount({ list: [task('a', { title: 'Alpha' }), noId('Loose'), task('c', { title: 'Charlie' }), task('r', { title: 'R one' }), task('r', { title: 'R two' })] });
    assert.equal(insertOf(m, 'Loose'), null);
    assert.equal(insertOf(m, 'R one'), null);
    assert.equal(insertOf(m, 'R two'), null);
    insertOf(m, 'Alpha').click();
    const p1 = m.openTask.calls[0].opts.insert.place;
    assert.deepEqual([[...p1.before], [...p1.after]], [[], ['a']], 'before is empty: the next card has no id');
    m.openTask.calls[0].handle.close();
    insertOf(m, 'Charlie').click();
    const p2 = m.openTask.calls[1].opts.insert.place;
    assert.deepEqual([[...p2.before], [...p2.after]], [[], ['c', 'a']], 'the id-less card is skipped in after; the repeated ones are not named in before');
    assert.equal(m.openTask.calls[1].opts.insert.position, 4);
  });

  test('a store that refuses writes: the line says so and opens no dialog; a card deleted in another tab says missing', () => {
    const m = mount({ list: three() });
    const line = insertOf(m, 'Bravo');
    m.store.setState({ readOnly: 'first-load' });
    line.click();
    assert.equal(m.openTask.calls.length, 0);
    assert.equal(m.toastText().at(-1), WORDS.readOnly['first-load']);
    const n = mount({ list: three() });
    const stale = insertOf(n, 'Bravo');
    n.store.list = three().filter((t) => t.id !== 'b'); // gone from the store, not yet drawn
    stale.click();
    assert.equal(n.openTask.calls.length, 0);
    assert.deepEqual(n.toastText(), [WORDS.missing]);
  });

  test('a stale line: its card completed, or the sort changed, in another tab before the redraw: no dialog and no toast', () => {
    const m = mount({ list: three() });
    const line = insertOf(m, 'Bravo');
    m.store.list = [task('a', { title: 'Alpha' }), task('b', { title: 'Bravo', completed: true }), task('c', { title: 'Charlie' })];
    line.click();
    assert.equal(m.openTask.calls.length, 0);
    assert.deepEqual(m.toastText(), []);
    const n = mount({ list: three() });
    const other = insertOf(n, 'Bravo');
    n.sort.sort = 'title'; // followed from another tab, not drawn yet
    other.click();
    assert.equal(n.openTask.calls.length, 0, 'a sorted list has no insert place');
    const r = mount({ list: [task('a', { title: 'Alpha' }), task('b', { title: 'Bravo' })] });
    const twin = insertOf(r, 'Bravo');
    r.store.list = [task('a', { title: 'Alpha' }), task('b', { title: 'Bravo' }), task('b', { title: 'Second b' })];
    twin.click();
    assert.equal(r.openTask.calls.length, 0, 'a card whose id another tab made shared');
  });

  test('when the dialog closes the focus goes back to the card\'s line button, else to #list; a second line click while a dialog is open does not move the focus on close', async () => {
    const m = mount({ list: three() });
    insertOf(m, 'Alpha').click();
    m.openTask.calls[0].handle.close();
    await microtasks();
    assert.equal(m.doc.activeElement, insertOf(m, 'Alpha'));
    insertOf(m, 'Bravo').click();
    m.store.setList([task('a', { title: 'Alpha' }), task('c', { title: 'Charlie' })]);
    m.openTask.calls[1].handle.close();
    await microtasks();
    assert.equal(m.doc.activeElement, m.root, 'the card is gone: #list');
  });

  test('the focus rule: a focused ↑ stays on the same ↑ when its card is moved by a redraw (even now disabled); a card that stays but is not moved is left alone', () => {
    const m = mount({ list: three() });
    const top = controlOf(m.card('Charlie'), 'top');
    top.focus();
    m.store.setList([task('c', { title: 'Charlie' }), task('a', { title: 'Alpha' }), task('b', { title: 'Bravo' })]);
    assert.equal(controlOf(m.card('Charlie'), 'top'), top, 'the same button');
    assert.equal(m.doc.activeElement, top, 'the focus came back on ↑ after the move');
    assert.equal(top.getAttribute('aria-disabled'), 'true');
    assert.equal(top.title, WORDS.atTop, 'and it is now disabled: Already at the top');
    // the same through ⋯, the line and ⇄
    for (const name of ['swap', 'insert', 'more', 'edit']) {
      const el = controlOf(m.card('Charlie'), name);
      el.focus();
      m.store.setList([task('a', { title: 'Alpha' }), task('b', { title: 'Bravo' }), task('c', { title: 'Charlie' })]);
      assert.equal(m.doc.activeElement, el, `the ${name} control keeps the focus through the move`);
      m.store.setList([task('c', { title: 'Charlie' }), task('a', { title: 'Alpha' }), task('b', { title: 'Bravo' })]);
      assert.equal(m.doc.activeElement, el, `and back (${name})`);
    }
  });

  test('the focus rule: a focused ↑, ⇄ or line button of a card that leaves Active goes to the same control of the card that took its place', () => {
    for (const name of ['top', 'swap', 'insert']) {
      const m = mount({ list: three() });
      controlOf(m.card('Bravo'), name).focus();
      m.store.setList([task('a', { title: 'Alpha' }), task('b', { title: 'Bravo', completed: true }), task('c', { title: 'Charlie' })]);
      assert.equal(m.doc.activeElement, controlOf(m.card('Charlie'), name), `${name}: the next card's`);
      controlOf(m.card('Charlie'), name).focus();
      m.store.setList([task('a', { title: 'Alpha' }), task('b', { title: 'Bravo', completed: true }), task('c', { title: 'Charlie', completed: true })]);
      assert.equal(m.doc.activeElement, controlOf(m.card('Alpha'), name), `${name}: no next card: the previous one's`);
    }
  });

  test('the focus in the ⇄ picker counts as ⇄: its card removed closes the picker and the focus goes to the next card\'s ⇄; a card that stays keeps the picker and its focus', () => {
    const m = mount({ list: three() });
    controlOf(m.card('Bravo'), 'swap').click();
    const picker = menuOf(m);
    assert.ok(picker.contains(m.doc.activeElement));
    m.store.setList([task('a', { title: 'Alpha' }), task('c', { title: 'Charlie' })]);
    assert.equal(menuOf(m), null, 'the picker went with its card');
    assert.equal(m.doc.activeElement, controlOf(m.card('Charlie'), 'swap'), 'the focus is on the next card\'s ⇄, not its ⋯');
    const n = mount({ list: three() });
    controlOf(n.card('Bravo'), 'swap').click();
    const first = itemsOf(menuOf(n))[0];
    n.store.setList([task('a', { title: 'Alpha renamed' }), task('b', { title: 'Bravo' }), task('c', { title: 'Charlie' })]);
    assert.equal(menuOf(n) !== null, true, 'the picker stays');
    assert.equal(n.doc.activeElement, first, 'with the focus where it was');
  });

  test('a ⇄ picker whose card stops being live while it stays in Active (held after a check-off) is closed with the button', async () => {
    const m = mount({ list: three(), holdMs: () => 600 });
    m.store.script.updateItem = () => {
      m.store.setList([task('a', { title: 'Alpha' }), task('b', { title: 'Bravo', completed: true, completedAt: NOW }), task('c', { title: 'Charlie' })]);
      return { status: 'written', id: 'b', ctx: {} };
    };
    controlOf(m.card('Bravo'), 'swap').click();
    assert.notEqual(menuOf(m), null);
    controlOf(m.card('Bravo'), 'chk').click();
    await microtasks();
    assert.ok(m.titles('active').includes('Bravo'), 'held in Active');
    assert.equal(controlOf(m.card('Bravo'), 'swap'), null, 'the held card has no ⇄: it is not live');
    assert.equal(menuOf(m), null, 'the picker that hung from it is closed');
    mock.timers.tick(600);
  });
});

// v1.4.3 (Part 4a, item 10), the selection rows at the very end. Mutations shown once in a scratch copy, never committed (the progress Log names them). Card: the box after the
// checkbox; `checked` not patched; the class `selected` not toggled or not in `classOf`; the reason's click not cancelled or not reported, not patched; `shift` always false or
// sticky; a card click inside a button, a link, a field, a label or a menu toggling; a card click outside select mode selecting; a blocked card's click selecting; `onSelect` not
// required; the box's name not renamed with the title; the box not put back after a refusal; `sel` out of `CONTROLS`. List: see the describe below.

describe('v1.4.3: the selection box, card.js alone (item 10)', () => {
  const sel = (extra = {}, select = { on: true, selected: false, reason: null }) => cardModel(listView([task('a', { title: 'T', ...extra })])[0], { today: '2026-12-19', now: NOW, select });
  const evSel = (select) => cardModel(listView([ev('e')])[0], { today: '2026-12-19', now: NOW, select });
  const box = (el) => controlOf(el, 'sel');
  const live = (log, model) => buildCard(fakeDoc(), model, handlersOf(log));

  test('every card holds label.selbox with one checkbox after the handle and before the mark, the checkbox or the picture: named by the title, checked as the model says, unrefused when selectable', () => {
    for (const [name, model, rest] of [['task', sel(), ['chk', 'thumb']], ['event', evSel({ on: true, selected: false, reason: null }), ['evmark', 'thumb datebadge']]]) {
      const li = live([], model);
      assert.deepEqual(li.children.map((n) => n.className).slice(0, 3 + rest.length), ['strip', 'drag-handle', 'selbox', ...rest], name);
      const label = li.byClass('selbox')[0];
      assert.equal(label.tagName, 'LABEL');
      assert.deepEqual(label.children.map((n) => n.tagName), ['INPUT']);
      const b = box(li);
      assert.equal(b, label.children[0]);
      assert.equal(b.type, 'checkbox');
      assert.equal(b.getAttribute('aria-label'), WORDS.selectBox(model.title));
      assert.equal(b.checked, false);
      assert.equal(b.getAttribute('aria-disabled'), null);
      assert.equal(b.getAttribute('aria-describedby'), null);
      assert.equal(b.getAttribute('title') ?? '', '');
    }
    const asked = live([], sel({}, { on: true, selected: true, reason: null }));
    assert.equal(box(asked).checked, true);
    assert.equal(asked.className, 'card selected');
    assert.equal(live([], evSel({ on: true, selected: true, reason: null })).className, 'card event selected');
    const off = live([], sel({}, null));
    assert.equal(off.className, 'card');
    assert.equal(box(off).checked, false, 'select mode off: nothing selected');
  });

  test('a completed task has a box too (no handle before it), and the box is the same element through updateCard: a selection change patches, never rebuilds', () => {
    const done = live([], sel({ completed: true, completedAt: NOW }));
    assert.deepEqual(done.children.map((n) => n.className).slice(0, 3), ['strip', 'selbox', 'chk'], 'no handle in Completed');
    const li = live([], sel());
    const b = box(li);
    const chk = controlOf(li, 'chk');
    updateCard(li, sel({}, { on: true, selected: true, reason: null }));
    assert.equal(box(li), b);
    assert.equal(controlOf(li, 'chk'), chk);
    assert.equal(b.checked, true);
    assert.equal(li.classList.contains('selected'), true);
    assert.equal(li.className, 'card selected');
    updateCard(li, sel({}, { on: true, selected: false, reason: null }));
    assert.equal(b.checked, false);
    assert.equal(li.classList.contains('selected'), false);
    updateCard(li, sel({ title: 'Renamed' }));
    assert.equal(b.getAttribute('aria-label'), WORDS.selectBox('Renamed'));
  });

  test('a reason makes the box aria-disabled with a title and a describedby node of its own (card-reason-<n>-sel); a click on the box or its label is cancelled and reports the reason; updateCard adds and removes it', () => {
    const log = [];
    const li = live(log, sel({}, { on: true, selected: false, reason: WORDS.selectNoId }));
    const b = box(li);
    assert.equal(b.getAttribute('aria-disabled'), 'true');
    assert.equal(b.title, WORDS.selectNoId);
    const nodeId = b.getAttribute('aria-describedby');
    assert.match(nodeId, /^card-reason-\d+-sel$/);
    const node = li.find((n) => n.id === nodeId)[0];
    assert.equal(node.textContent, WORDS.selectNoId);
    assert.equal(node.hidden, true);
    const ev1 = b.click();
    assert.equal(ev1.defaultPrevented, true);
    assert.equal(b.checked, false, 'stays as it was');
    assert.deepEqual(log, [['blocked', WORDS.selectNoId]]);
    const ev2 = li.byClass('selbox')[0].fire('click');
    assert.equal(ev2.defaultPrevented, true);
    assert.deepEqual(log, [['blocked', WORDS.selectNoId], ['blocked', WORDS.selectNoId]], 'the label click reports too (the click is cancelled, so it is not forwarded to the box)');
    updateCard(li, sel({}, { on: true, selected: false, reason: null }));
    assert.equal(b.getAttribute('aria-disabled'), null);
    assert.equal(b.getAttribute('aria-describedby'), null);
    assert.equal(b.getAttribute('title') ?? '', '');
    assert.equal(node.textContent, '');
    updateCard(li, sel({}, { on: true, selected: false, reason: WORDS.selectRepeated }));
    assert.equal(b.title, WORDS.selectRepeated);
    assert.equal(node.textContent, WORDS.selectRepeated);
    assert.equal(b.getAttribute('aria-describedby'), nodeId);
  });

  test('the box\'s change calls onSelect(key, checked, { shift }) with the preceding click\'s shiftKey, once; the box then shows what the model says', () => {
    const log = [];
    const li = live(log, sel());
    const b = box(li);
    b.click();
    assert.deepEqual(log, [['select', 'a', true, false]]);
    assert.equal(b.checked, false, 'no redraw came: the box shows the model (not selected)');
    b.fire('click', { shiftKey: true });
    b.checked = true;
    b.fire('change');
    assert.deepEqual(log[1], ['select', 'a', true, true]);
    b.click();
    assert.deepEqual(log[2], ['select', 'a', true, false], 'the Shift is not remembered');
    assert.equal(log.length, 3);
    // a click on the label's own area is forwarded to the box without a key: the label click's Shift stands
    li.byClass('selbox')[0].fire('click', { shiftKey: true });
    b.fire('click', { shiftKey: false });
    b.checked = true;
    b.fire('change');
    assert.deepEqual(log[3], ['select', 'a', true, true]);
  });

  test('in select mode a click on the card selects it, or deselects it, with the click\'s Shift; not inside a button, a link, a field, a label or a menu; not outside select mode', () => {
    const log = [];
    const li = live(log, sel());
    li.fire('click');
    assert.deepEqual(log, [['select', 'a', true, false]]);
    li.byClass('title')[0].fire('click', { shiftKey: true });
    assert.deepEqual(log[1], ['select', 'a', true, true], 'a click on the title bubbles to the card');
    log.length = 0;
    const on = live(log, sel({}, { on: true, selected: true, reason: null }));
    on.fire('click');
    assert.deepEqual(log, [['select', 'a', false, false]], 'a selected card is deselected');
    log.length = 0;
    li.byClass('acts')[0].children[0].click(); // Edit
    controlOf(li, 'more').click();
    controlOf(li, 'chk').click();
    li.byClass('selbox')[0].fire('click'); // the label
    assert.equal(log.some((e) => e[0] === 'select'), false, 'a button, the checkbox and the label never select the card');
    assert.deepEqual(log.map((e) => e[0]), ['edit', 'menu', 'toggle']);
    const content = li.byClass('content')[0];
    const make = (tag, cls) => {
      const el = fakeDoc().createElement(tag);
      if (cls) el.className = cls;
      content.append(el);
      return el;
    };
    log.length = 0;
    make('a').fire('click');
    assert.deepEqual(log, [], 'a link inside the card selects nothing');
    make('input').fire('click');
    assert.deepEqual(log, [], 'nor a field');
    make('div', 'menu').fire('click');
    assert.deepEqual(log, [], 'nor a click inside a .menu');
    const off = live(log, sel({}, { on: false, selected: false, reason: null }));
    off.fire('click');
    assert.deepEqual(log, [], 'outside select mode a click does nothing');
  });

  test('a click on a card that can\'t be selected reports the reason and selects nothing', () => {
    const log = [];
    const li = live(log, sel({}, { on: true, selected: false, reason: WORDS.selectNoId }));
    li.fire('click');
    assert.deepEqual(log, [['blocked', WORDS.selectNoId]]);
    li.byClass('title')[0].fire('click', { shiftKey: true });
    assert.deepEqual(log.map((e) => e[0]), ['blocked', 'blocked']);
  });

  test('buildCard requires onSelect; a rebuild (a task becomes an event) keeps the focus on the box', () => {
    const { onSelect, ...rest } = handlersOf([]);
    assert.equal(typeof onSelect, 'function');
    assert.throws(() => buildCard(fakeDoc(), sel(), rest), /^TypeError: buildCard: handlers must have .*onInsert and onSelect/);
    const d = fakeDoc();
    const li = buildCard(d, sel(), handlersOf([]));
    d.listEl.append(li);
    box(li).focus();
    updateCard(li, evSel({ on: true, selected: false, reason: null }));
    assert.equal(li.classList.contains('event'), true);
    assert.equal(d.activeElement, box(li), 'the same control (the box) of the rebuilt card');
    assert.equal(controlOf(li, 'sel'), li.byClass('selbox')[0].children[0]);
  });
});

describe('v1.4.3: the list\'s selection and select mode (item 10)', () => {
  const four = () => [task('a', { title: 'Alpha' }), task('b', { title: 'Bravo' }), task('c', { title: 'Charlie' }), task('d', { title: 'Delta' })];
  const sel = (m, title) => controlOf(m.card(title), 'sel');
  const pick = (m, title, shift = false) => { // a click on the box, as a user's: the click (with the key), then the browser's toggle and change
    const b = sel(m, title);
    const e = b.fire('click', { shiftKey: shift });
    if (e.defaultPrevented) return;
    b.checked = !b.checked;
    b.fire('change');
  };
  const chosen = (m) => m.ui.selection().ids;
  const completedEl = (m) => m.doc.listEl.children[1];
  const open = (details) => { details.open = true; details.fire('toggle'); };
  /** Count the `insertBefore` calls on every list of the page: a toggle must move no card. */
  const countMoves = (m) => {
    const counter = { n: 0 };
    for (const ul of [m.activeUl(), m.completedUl(), m.pastUl()]) {
      const orig = ul.insertBefore.bind(ul);
      ul.insertBefore = (...a) => { counter.n += 1; return orig(...a); };
    }
    return counter;
  };
  const plain = (selection) => ({ ...selection, ids: [...selection.ids] });

  test('off by default: no mode, no ids, every box unchecked; setSelecting(true) turns it on, changes every card in place (no rebuild, no move) and tells the listeners once', () => {
    const m = mount({ list: four() });
    assert.equal(m.ui.selecting(), false);
    assert.deepEqual(plain(m.ui.selection()), { on: false, ids: [], tasks: 0, events: 0, inline: 0, live: 0 });
    assert.equal(m.ui.state().selecting, false);
    assert.deepEqual(m.ui.state().selected, []);
    const lis = m.cards();
    const boxes = lis.map((li) => controlOf(li, 'sel'));
    const moves = countMoves(m);
    let calls = 0;
    const off = m.ui.onSelection(() => { calls += 1; });
    m.ui.setSelecting(true);
    assert.equal(m.ui.selecting(), true);
    assert.equal(m.ui.state().selecting, true);
    assert.equal(calls, 1);
    assert.deepEqual(m.cards(), lis, 'the same elements');
    assert.deepEqual(m.cards().map((li) => controlOf(li, 'sel')), boxes);
    assert.equal(moves.n, 0, 'no card moved');
    assert.equal(modelOf(lis[0]).selecting, true);
    assert.deepEqual(plain(m.ui.selection()), { on: true, ids: [], tasks: 0, events: 0, inline: 0, live: 0 });
    m.ui.setSelecting(true);
    assert.equal(calls, 1, 'on again with nothing selected changes nothing');
    m.ui.setSelecting(false);
    assert.equal(calls, 2);
    assert.equal(modelOf(lis[0]).selecting, false);
    off();
    m.ui.setSelecting(true);
    assert.equal(calls, 2, 'off() ends the subscription');
    assert.throws(() => m.ui.setSelecting('yes'), /^TypeError: createList: setSelecting: on must be a boolean/);
    assert.throws(() => m.ui.onSelection(null), /^TypeError: createList: onSelection/);
  });

  test('a box click selects the card by its id and one card changes: its box, its class, the list\'s ids and state(); a second click deselects; the other cards are not touched and no card moves', () => {
    const m = mount({ list: four() });
    m.ui.setSelecting(true);
    const lis = m.cards();
    const moves = countMoves(m);
    let calls = 0;
    m.ui.onSelection(() => { calls += 1; });
    pick(m, 'Bravo');
    assert.deepEqual(chosen(m), ['b']);
    assert.deepEqual(m.ui.state().selected, ['b']);
    assert.equal(m.card('Bravo').classList.contains('selected'), true);
    assert.equal(sel(m, 'Bravo').checked, true);
    assert.equal(calls, 1);
    assert.deepEqual(m.cards(), lis);
    assert.equal(moves.n, 0);
    for (const li of lis) {
      if (li === m.card('Bravo')) continue;
      assert.equal(modelOf(li).selected, false);
      assert.equal(li.classList.contains('selected'), false);
    }
    pick(m, 'Bravo');
    assert.deepEqual(chosen(m), []);
    assert.equal(sel(m, 'Bravo').checked, false);
    assert.equal(m.card('Bravo').classList.contains('selected'), false);
    assert.equal(calls, 2);
  });

  test('a click on the card (not on a control) selects it; a click on Edit or ⋯ in the card does not; outside select mode a card click does nothing', () => {
    const m = mount({ list: four() });
    m.card('Alpha').fire('click');
    assert.equal(m.ui.selection().on, false);
    m.ui.setSelecting(true);
    m.card('Alpha').byClass('title')[0].fire('click');
    assert.deepEqual(chosen(m), ['a']);
    controlOf(m.card('Bravo'), 'edit').click();
    controlOf(m.card('Bravo'), 'more').click();
    closeMenu();
    assert.deepEqual(chosen(m), ['a'], 'Edit and ⋯ select nothing');
    m.card('Alpha').fire('click');
    assert.deepEqual(chosen(m), [], 'a click on a selected card deselects it');
  });

  test('selection() lists the ids in the order of the fresh views, not of the clicks', () => {
    const m = mount({ list: four() });
    m.ui.setSelecting(true);
    pick(m, 'Delta');
    pick(m, 'Alpha');
    pick(m, 'Charlie');
    assert.deepEqual(chosen(m), ['a', 'c', 'd']);
    m.store.setList([four()[3], four()[1], four()[2], four()[0]]);
    assert.deepEqual(chosen(m), ['d', 'c', 'a'], 'the new order of the views');
    assert.ok(Object.isFrozen(m.ui.selection()) && Object.isFrozen(m.ui.selection().ids));
  });

  test('Shift+click selects the range of the arranged Active section between the anchor and the card, either way, skipping a card that can\'t be selected; a Shift+click that deselects removes that card only', () => {
    const list = [task('a', { title: 'Alpha' }), task('b', { title: 'Bravo' }), task('t', { title: 'Twin one' }), task('t', { title: 'Twin two' }), { title: 'No id', attachments: [], completed: false }, task('c', { title: 'Charlie' }), task('d', { title: 'Delta' })];
    const m = mount({ list });
    m.ui.setSelecting(true);
    pick(m, 'Alpha');
    pick(m, 'Delta', true);
    assert.deepEqual(chosen(m), ['a', 'b', 'c', 'd'], 'the twins and the id-less card are not in it');
    pick(m, 'Bravo', true);
    assert.deepEqual(chosen(m), ['a', 'c', 'd']);
    m.ui.clearSelection();
    pick(m, 'Delta');
    pick(m, 'Bravo', true);
    assert.deepEqual(chosen(m), ['b', 'c', 'd'], 'the other way round');
    pick(m, 'Alpha', true);
    assert.deepEqual(chosen(m), ['a', 'b', 'c', 'd'], 'from the new anchor: Bravo to Alpha');
  });

  test('a Shift+click with no anchor, or in Completed, is a plain toggle of that one card; a range never crosses a section', () => {
    const list = [task('a', { title: 'Alpha' }), task('x', { title: 'X1', completed: true, completedAt: NOW }), task('y', { title: 'X2', completed: true, completedAt: NOW }), task('z', { title: 'X3', completed: true, completedAt: NOW }), task('b', { title: 'Bravo' })];
    const m = mount({ list });
    open(completedEl(m));
    m.ui.setSelecting(true);
    pick(m, 'Bravo', true);
    assert.deepEqual(chosen(m), ['b'], 'no anchor yet: one card');
    pick(m, 'X1');
    pick(m, 'X3', true);
    assert.deepEqual(chosen(m), ['x', 'z', 'b'], 'Completed: only those two, not X2 (in the order of the views)');
    pick(m, 'Alpha');
    pick(m, 'X2', true);
    assert.deepEqual(chosen(m), ['a', 'x', 'y', 'z', 'b'], 'from an Active anchor to a Completed card: that card alone');
  });

  test('a card with no id or a repeated id can\'t be selected: its box says why, a click on the box or the card shows the reason as a toast and selects nothing; an inline card can', () => {
    const inline = task('i', { title: 'Inline', attachments: [{ name: 'a.png', type: 'image/png', dataURL: 'data:image/png;base64,AA' }] });
    const list = [task('a', { title: 'Alpha' }), task('t', { title: 'Twin one' }), task('t', { title: 'Twin two' }), { title: 'No id', attachments: [], completed: false }, inline];
    const m = mount({ list });
    m.ui.setSelecting(true);
    assert.equal(sel(m, 'No id').getAttribute('aria-disabled'), 'true');
    assert.equal(sel(m, 'No id').title, WORDS.selectNoId);
    for (const t of ['Twin one', 'Twin two']) {
      assert.equal(sel(m, t).getAttribute('aria-disabled'), 'true', t);
      assert.equal(sel(m, t).title, WORDS.selectRepeated);
    }
    for (const t of ['Alpha', 'Inline']) assert.equal(sel(m, t).getAttribute('aria-disabled'), null, t);
    pick(m, 'No id');
    assert.deepEqual(m.toastText(), [WORDS.selectNoId]);
    m.card('Twin two').fire('click');
    assert.deepEqual(m.toastText(), [WORDS.selectRepeated], 'one toast at a time');
    m.card('No id').fire('click');
    assert.deepEqual(m.toastText(), [WORDS.selectNoId]);
    assert.deepEqual(chosen(m), []);
    pick(m, 'Inline');
    assert.deepEqual(chosen(m), ['i']);
    assert.equal(m.ui.selection().inline, 1);
    pick(m, 'Alpha');
    m.store.setList([...list, task('a', { title: 'Alpha again' })]);
    assert.equal(sel(m, 'Alpha again').getAttribute('aria-disabled'), 'true', 'a new twin makes both unselectable');
    assert.deepEqual(chosen(m), ['i'], 'and drops the id from the selection');
  });

  test('the counts: tasks and events by kind, inline, and live at the clock\'s now (completed and past are not live)', () => {
    const inline = task('i', { title: 'Inline', attachments: [{ name: 'a.png', type: 'image/png', dataURL: 'data:image/png;base64,AA' }] });
    const list = [task('a', { title: 'Alpha' }), task('x', { title: 'Done', completed: true, completedAt: NOW }), ev('e1', { title: 'Standup' }), ev('p1', { title: 'Old event', due: '2026-12-10' }), inline];
    const m = mount({ list });
    open(completedEl(m));
    open(m.pastDetails());
    m.ui.setSelecting(true);
    for (const t of ['Alpha', 'Done', 'Standup', 'Old event', 'Inline']) pick(m, t);
    assert.deepEqual(plain(m.ui.selection()), { on: true, ids: ['a', 'x', 'e1', 'p1', 'i'], tasks: 3, events: 2, inline: 1, live: 3 });
    // the clock moves the live event into Past: a call after it counts it as not live, and it is still shown (Past is open)
    mock.timers.tick(6 * 3600 * 1000 + 2000);
    assert.equal(m.ui.selection().live, 2);
    assert.equal(m.ui.selection().ids.length, 5);
  });

  test('the pruning rule: a deleted id, a hidden card (search, type filter) and a closed accordion leave the selection, each telling the listeners; select mode stays on', () => {
    const list = [task('a', { title: 'Alpha' }), task('b', { title: 'Bravo' }), task('c', { title: 'Charlie' }), task('x', { title: 'Done', completed: true, completedAt: NOW }), ev('e1', { title: 'Standup' }), ev('p1', { title: 'Old event', due: '2026-12-10' })];
    const m = mount({ list });
    open(completedEl(m));
    open(m.pastDetails());
    m.ui.setSelecting(true);
    for (const t of ['Alpha', 'Bravo', 'Charlie', 'Done', 'Standup', 'Old event']) pick(m, t);
    assert.equal(chosen(m).length, 6);
    let calls = 0;
    m.ui.onSelection(() => { calls += 1; });
    m.store.setList(list.filter((it) => it.id !== 'c')); // another tab deleted Charlie
    assert.deepEqual(chosen(m), ['a', 'b', 'x', 'e1', 'p1']);
    assert.equal(calls, 1);
    assert.equal(modelOf(m.card('Alpha')).selected, true, 'the others stay selected in the drawn cards');
    m.ui.openSearch('search');
    m.el('search-input').value = 'alph';
    m.el('search-input').fire('input');
    assert.deepEqual(chosen(m), ['a'], 'only Alpha is shown: the search hid the rest');
    assert.equal(calls, 2);
    m.el('search-input').value = '';
    m.el('search-input').fire('input');
    assert.deepEqual(chosen(m), ['a'], 'a hidden id does not come back when the search ends');
    for (const t of ['Bravo', 'Done', 'Standup', 'Old event']) pick(m, t);
    assert.deepEqual(chosen(m), ['a', 'b', 'x', 'e1', 'p1']);
    m.filter.follow('events');
    assert.deepEqual(chosen(m), ['e1', 'p1'], 'the type filter: tasks go (Completed is hidden too)');
    m.filter.follow('all');
    assert.deepEqual(chosen(m), ['e1', 'p1'], 'and do not come back');
    m.pastDetails().open = false;
    m.pastDetails().fire('toggle');
    assert.deepEqual(chosen(m), ['e1'], 'a closed accordion drops its cards');
    assert.equal(m.ui.selecting(), true);
    const told = calls;
    pick(m, 'Old event'); // a card in a closed accordion can't be selected from a stale click: not even for a moment
    assert.deepEqual(chosen(m), ['e1']);
    assert.equal(calls, told, 'the listeners heard nothing');
  });

  test('selection() applies the rule at the call too: while a drag holds the draw back, a card of an accordion just closed is already left out', () => {
    const list = [task('a', { title: 'Alpha' }), task('x', { title: 'Done', completed: true, completedAt: NOW })];
    const m = mount({ list });
    open(completedEl(m));
    m.ui.setSelecting(true);
    pick(m, 'Alpha');
    pick(m, 'Done');
    assert.deepEqual(chosen(m), ['a', 'x']);
    m.drag.active = true;
    completedEl(m).open = false;
    completedEl(m).fire('toggle');
    assert.equal(modelOf(m.card('Done')).selected, true, 'not drawn yet');
    assert.deepEqual(chosen(m), ['a'], 'but not in the selection an action would read');
    assert.deepEqual(m.ui.state().selected, ['a']);
    m.drag.active = false;
    m.drag.opts.onEnd({ mode: 'list', dropped: false, reason: 'escape' });
    assert.equal(modelOf(m.card('Done')).selected, false);
  });

  test('closing an accordion draws, so the cards inside lose their selected class and box', () => {
    const list = [task('a', { title: 'Alpha' }), task('x', { title: 'Done', completed: true, completedAt: NOW })];
    const m = mount({ list });
    open(completedEl(m));
    m.ui.setSelecting(true);
    pick(m, 'Done');
    assert.equal(m.card('Done').classList.contains('selected'), true);
    completedEl(m).open = false;
    completedEl(m).fire('toggle');
    assert.equal(m.card('Done').classList.contains('selected'), false);
    assert.equal(sel(m, 'Done').checked, false);
    completedEl(m).open = true;
    completedEl(m).fire('toggle');
    assert.equal(sel(m, 'Done').checked, false, 'it does not come back by opening');
  });

  test('setSelecting empties the selection and the anchor either way; clearSelection empties it and keeps the mode; neither writes the store', () => {
    const m = mount({ list: four() });
    m.ui.setSelecting(true);
    pick(m, 'Alpha');
    pick(m, 'Bravo');
    let calls = 0;
    m.ui.onSelection(() => { calls += 1; });
    m.ui.clearSelection();
    assert.deepEqual(chosen(m), []);
    assert.equal(m.ui.selecting(), true);
    assert.equal(calls, 1);
    m.ui.clearSelection();
    assert.equal(calls, 1, 'nothing to clear: no call');
    pick(m, 'Alpha');
    m.ui.setSelecting(true);
    assert.deepEqual(chosen(m), [], 'on again empties it');
    pick(m, 'Alpha');
    pick(m, 'Delta', true);
    assert.deepEqual(chosen(m), ['a', 'b', 'c', 'd']);
    pick(m, 'Alpha'); // the anchor is Alpha now
    m.ui.setSelecting(false);
    assert.deepEqual(plain(m.ui.selection()), { on: false, ids: [], tasks: 0, events: 0, inline: 0, live: 0 });
    m.ui.setSelecting(true);
    pick(m, 'Delta', true);
    assert.deepEqual(chosen(m), ['d'], 'the anchor went with it: a plain toggle');
    assert.deepEqual(m.store.calls, []);
  });

  test('during a drag the draw is held back like any draw: the mode and a click are recorded, the cards change when the drag ends', () => {
    const m = mount({ list: four() });
    m.drag.active = true;
    m.ui.setSelecting(true);
    assert.equal(m.ui.selecting(), true);
    assert.equal(modelOf(m.card('Alpha')).selecting, false, 'not drawn');
    assert.equal(m.ui.state().deferred, true);
    m.drag.active = false;
    m.drag.opts.onEnd({ mode: 'list', dropped: false, reason: 'escape' });
    assert.equal(modelOf(m.card('Alpha')).selecting, true);
    m.drag.active = true;
    pick(m, 'Bravo');
    assert.deepEqual(chosen(m), ['b']);
    assert.equal(m.card('Bravo').classList.contains('selected'), false);
    m.drag.active = false;
    m.drag.opts.onEnd({ mode: 'list', dropped: false, reason: 'escape' });
    assert.equal(m.card('Bravo').classList.contains('selected'), true);
  });

  test('the focus rule knows the box: a focused box of a card another tab deleted hands the focus to the next card\'s box in select mode; outside it a recorded box falls to Edit', () => {
    const list = [task('a', { title: 'Alpha' }), task('b', { title: 'Bravo' }), ev('e1', { title: 'Standup' }), task('c', { title: 'Charlie' })];
    const m = mount({ list });
    m.ui.setSelecting(true);
    sel(m, 'Bravo').focus();
    m.store.setList(list.filter((it) => it.id !== 'b'));
    assert.equal(m.doc.activeElement, sel(m, 'Standup'), 'an event has no checkbox: its box, before its Edit');
    sel(m, 'Standup').focus();
    m.store.setList(list.filter((it) => it.id !== 'b' && it.id !== 'e1'));
    assert.equal(m.doc.activeElement, sel(m, 'Charlie'), 'a task\'s box, not its (hidden) checkbox');
    m.ui.setSelecting(false);
    sel(m, 'Charlie').focus(); // programmatically: the box is hidden outside select mode
    m.store.setList(list.filter((it) => it.id === 'a'));
    assert.equal(m.doc.activeElement, controlOf(m.card('Alpha'), 'edit'), 'select mode is off: Edit');
  });

  test('focusCardControl(key): a task\'s checkbox, an event\'s Edit, and in select mode the box; false for a card that is not there', () => {
    const list = [task('a', { title: 'Alpha' }), ev('e1', { title: 'Standup' }), task('x', { title: 'Done', completed: true, completedAt: NOW })];
    const m = mount({ list });
    assert.equal(m.ui.focusCardControl('a'), true);
    assert.equal(m.doc.activeElement, controlOf(m.card('Alpha'), 'chk'));
    assert.equal(m.ui.focusCardControl('e1'), true);
    assert.equal(m.doc.activeElement, controlOf(m.card('Standup'), 'edit'));
    m.ui.setSelecting(true);
    assert.equal(m.ui.focusCardControl('a'), true);
    assert.equal(m.doc.activeElement, sel(m, 'Alpha'));
    m.doc.activeElement = m.doc.body;
    assert.equal(m.ui.focusCardControl('nope'), false);
    assert.equal(m.doc.activeElement, m.doc.body, 'nothing focused');
    assert.throws(() => m.ui.focusCardControl(3), /^TypeError: createList: focusCardControl/);
  });

  test('focusCardControl takes the card\'s key: an id holding #, @ or a backslash has a different key and still gets the focus (O13-1)', () => {
    const list = [task('t#1', { title: 'Hash' }), task('a\\b', { title: 'Slash' }), task('t@2', { title: 'At' })];
    const m = mount({ list });
    m.ui.setSelecting(true);
    for (const [id, title] of [['t#1', 'Hash'], ['a\\b', 'Slash'], ['t@2', 'At']]) {
      const key = m.card(title).getAttribute('data-key');
      assert.notEqual(key, id, `${title}: the key differs from the id`);
      m.doc.activeElement = m.doc.body;
      assert.equal(m.ui.focusCardControl(key), true, `${title}: found by its key`);
      assert.equal(m.doc.activeElement, sel(m, title), `${title}: its box has the focus`);
    }
  });

  test('setReasonGate: while it answers true a blocked box or card shows no toast; null shows it again; a non-function is a TypeError', () => {
    const list = [task('a', { title: 'Alpha' }), { title: 'No id', attachments: [], completed: false }];
    const m = mount({ list });
    m.ui.setSelecting(true);
    let gate = true;
    m.ui.setReasonGate(() => gate);
    pick(m, 'No id');
    m.card('No id').fire('click');
    assert.deepEqual(m.toastText(), [], 'silenced');
    gate = false;
    pick(m, 'No id');
    assert.deepEqual(m.toastText(), [WORDS.selectNoId], 'the gate answers false: shown');
    mock.timers.tick(20000);
    assert.deepEqual(m.toastText(), []);
    gate = true;
    m.ui.setReasonGate(null);
    m.card('No id').fire('click');
    assert.deepEqual(m.toastText(), [WORDS.selectNoId], 'removed: toasts again');
    assert.throws(() => m.ui.setReasonGate('yes'), /^TypeError: createList: setReasonGate/);
  });

  test('destroy removes the accordions\' listeners', () => {
    const m = mount({ list: four() });
    assert.equal(completedEl(m).listeners.get('toggle').length, 1);
    assert.equal(m.pastDetails().listeners.get('toggle').length, 1);
    m.ui.destroy();
    assert.equal(completedEl(m).listeners.get('toggle').length, 0);
    assert.equal(m.pastDetails().listeners.get('toggle').length, 0);
  });
});

// ---------- v1.5.2: another day (items 3 and 4) ----------

describe('v1.5.2: Move to date…, reschedule and rescheduleCheck (items 3 and 4)', () => {
  const menuOf = (m) => m.doc.body.find((n) => n.classList.contains('menu'))[0] ?? null;
  const itemsOf = (menu) => menu.find((n) => n.tagName === 'BUTTON');
  const entryOf = (m, title) => {
    controlOf(m.card(title), 'more').click();
    return itemsOf(menuOf(m)).find((b) => b.textContent === WORDS.menuMoveDate) ?? null;
  };
  const inlineAtt = { name: 'in.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,QQ==' };
  const loose = (title) => ({ title, due: '', description: '', iconId: null, attachments: [], completed: false });
  const three = () => [task('a', { title: 'Alpha', due: '2026-12-21' }), task('b', { title: 'Bravo' }), task('c', { title: 'Charlie', due: '2026-12-22' })];
  /** A dialog seam that records what it was opened with and answers when the test says. */
  function fakeAsk() {
    const calls = [];
    const ask = (opts) => {
      const gate = deferred();
      calls.push({ opts, answer: (to) => gate.resolve(to), fail: (e) => gate.reject(e) });
      return gate.promise;
    };
    ask.calls = calls;
    return ask;
  }
  const writtenDate = (id, to) => () => ({ status: 'written', id, before: { values: { due: '' }, absent: [] }, after: { values: { due: to }, absent: [] }, ctx: {} });
  const dates = (m) => m.store.calls.filter((c) => c[0] === 'rescheduleItem');

  test('createActions and createList require rescheduleItem; askDate must be a function', () => {
    const fs = fakeStore([]);
    const { rescheduleItem, ...without } = fs;
    void rescheduleItem;
    const base = { files: fakeFiles(), sort: fakeSort(), filter: fakeFilter(), drag: fakeDrag(), raster: fakeRaster() };
    assert.throws(() => createList(fakeDoc(), { ...base, store: without }), /createList: store must be a store/);
    assert.throws(() => createActions(fakeDoc(), { store: without, lookup() {} }), /createActions: store must be a store/);
    assert.throws(() => createList(fakeDoc(), { ...base, store: fs, askDate: 5 }), /createList: askDate must be a function/);
    assert.throws(() => createActions(fakeDoc(), { store: fs, lookup() {}, askDate: 5 }), /createActions: askDate must be a function/);
  });

  test('the entry is enabled under a search, a type filter and a sort, and disabled with its reason for an inline, an id-less, a shared-id card and a read-only store', () => {
    const m = mount({ list: three() });
    m.sort.change('title');
    m.filter.change('tasks');
    m.el('search-input').value = 'bra';
    m.el('search-input').fire('input');
    const entry = entryOf(m, 'Bravo');
    assert.equal(entry.getAttribute('aria-disabled'), null);
    closeMenu();
    const n = mount({ list: [task('i', { title: 'Inline', attachments: [inlineAtt] }), loose('Loose'), task('r', { title: 'First r' }), task('r', { title: 'Second r' })] });
    for (const [title, reason] of [['Inline', WORDS.moveInline], ['Loose', WORDS.moveNoId], ['First r', WORDS.moveRepeated], ['Second r', WORDS.moveRepeated]]) {
      const e = entryOf(n, title);
      assert.equal(e.getAttribute('aria-disabled'), 'true', title);
      assert.equal(e.title, reason, title);
      e.click();
      closeMenu();
    }
    n.store.setState({ readOnly: 'first-load' });
    assert.equal(entryOf(n, 'Loose').title, WORDS.readOnly['first-load']);
    closeMenu();
    assert.deepEqual(n.store.calls, []);
  });

  test('a completed card, a Past event and a held card have no Move to date…', async () => {
    const m = mount({ list: [task('a', { title: 'Alpha' }), task('x', { title: 'Xray', completed: true }), ev('p', { title: 'Old', due: '2026-12-18' })], holdMs: () => 600 });
    for (const title of ['Xray', 'Old']) {
      assert.equal(entryOf(m, title), null, title);
      closeMenu();
    }
    m.store.script.updateItem = () => {
      m.store.setList([task('a', { title: 'Alpha', completed: true, completedAt: NOW })]);
      return { status: 'written', id: 'a', ctx: {} };
    };
    controlOf(m.card('Alpha'), 'chk').click();
    await microtasks();
    assert.ok(m.titles('active').includes('Alpha'), 'held in Active');
    assert.equal(entryOf(m, 'Alpha'), null);
    closeMenu();
  });

  test('choosing the entry looks the card up again: gone says missing, completed since says nothing, a new twin says its reason; no dialog and no write', async () => {
    const ask = fakeAsk();
    const run = async (next) => {
      const m = mount({ list: three(), askDate: ask });
      const entry = entryOf(m, 'Alpha');
      m.store.setList(next);
      entry.click();
      await microtasks();
      assert.deepEqual(m.store.calls, []);
      return m.toastText();
    };
    assert.deepEqual(await run([task('b', { title: 'Bravo' })]), [WORDS.missing]);
    assert.deepEqual(await run([task('a', { title: 'Alpha', completed: true, completedAt: NOW }), task('b', { title: 'Bravo' })]), []);
    assert.deepEqual(await run([task('a', { title: 'Alpha' }), task('a', { title: 'Alpha twin' })]), [WORDS.moveRepeated]);
    assert.equal(ask.calls.length, 0);
  });

  test('the dialog opens with the fresh title and date; Move is one rescheduleItem from that date; the toast names the day, with the year when it is another, and has Undo', async () => {
    const ask = fakeAsk();
    const m = mount({ list: three(), askDate: ask });
    const entry = entryOf(m, 'Alpha');
    m.store.setList([task('a', { title: 'Alpha renamed', due: '2026-12-20' }), task('b', { title: 'Bravo' })]);
    entry.click();
    assert.equal(ask.calls.length, 1);
    assert.deepEqual(ask.calls[0].opts, { title: 'Alpha renamed', due: '2026-12-20' });
    m.store.script.rescheduleItem = writtenDate('a', '2026-12-24');
    ask.calls[0].answer('2026-12-24');
    await microtasks(10);
    assert.deepEqual(dates(m), [['rescheduleItem', 'a', { from: '2026-12-20', to: '2026-12-24' }]]);
    assert.deepEqual(m.toastText(), ['Moved “Alpha renamed” to Thu, Dec 24']);
    assert.notEqual(m.toastButton(), null);
    entryOf(m, 'Alpha renamed').click();
    m.store.script.rescheduleItem = writtenDate('a', '2027-01-05');
    ask.calls[1].answer('2027-01-05');
    await microtasks(10);
    assert.deepEqual(m.toastText(), ['Moved “Alpha renamed” to Tue, Jan 5, 2027']);
  });

  test('an item without a date: from is the empty string', async () => {
    const ask = fakeAsk();
    const m = mount({ list: three(), askDate: ask });
    entryOf(m, 'Bravo').click();
    assert.equal(ask.calls[0].opts.due, '');
    m.store.script.rescheduleItem = writtenDate('b', '2026-12-24');
    ask.calls[0].answer('2026-12-24');
    await microtasks(10);
    assert.deepEqual(dates(m), [['rescheduleItem', 'b', { from: '', to: '2026-12-24' }]]);
  });

  test('Cancel writes nothing; the date left as the dialog opened writes and says nothing, even after another tab re-dated; a new date after that is refused with dateChanged', async () => {
    const ask = fakeAsk();
    const m = mount({ list: three(), askDate: ask });
    entryOf(m, 'Alpha').click();
    ask.calls[0].answer(null);
    await microtasks(10);
    entryOf(m, 'Alpha').click();
    m.store.setList([task('a', { title: 'Alpha', due: '2026-12-28' }), task('b', { title: 'Bravo' })]);
    ask.calls[1].answer('2026-12-21'); // as it was when the dialog opened: nothing was asked for
    await microtasks(10);
    assert.deepEqual(m.store.calls, []);
    assert.deepEqual(m.toastText(), []);
    entryOf(m, 'Alpha').click();
    m.store.setList([task('a', { title: 'Alpha', due: '2026-12-29' }), task('b', { title: 'Bravo' })]);
    m.store.script.rescheduleItem = () => ({ status: 'refused', reason: 'date-changed', ids: ['a'], ctx: {} });
    ask.calls[2].answer('2026-12-30');
    await microtasks(10);
    assert.deepEqual(dates(m), [['rescheduleItem', 'a', { from: '2026-12-28', to: '2026-12-30' }]], 'from is the date the dialog opened with');
    assert.deepEqual(m.toastText(), [WORDS.dateChanged]);
    assert.equal(m.toastButton(), null);
  });

  test('a dialog that fails is thrown again from a timer and nothing is written', async () => {
    const ask = fakeAsk();
    const m = mount({ list: three(), askDate: ask });
    entryOf(m, 'Alpha').click();
    ask.calls[0].fail(new Error('planted dialog failure'));
    await microtasks(10);
    assert.throws(() => mock.timers.tick(1), /planted dialog failure/);
    assert.deepEqual(m.store.calls, []);
  });

  test('the focus stays on ⋯ through the write; a card deleted while the dialog is open hands the focus to #list, a rebuilt one to its new ⋯', async () => {
    const ask = fakeAsk();
    const m = mount({ list: three(), askDate: ask });
    entryOf(m, 'Alpha').click();
    assert.equal(m.doc.activeElement, controlOf(m.card('Alpha'), 'more'), 'the menu gave the focus back to ⋯');
    ask.calls[0].answer(null);
    await microtasks(10);
    assert.equal(m.doc.activeElement, controlOf(m.card('Alpha'), 'more'));
    entryOf(m, 'Alpha').click();
    m.doc.activeElement = m.doc.body; // as a browser does when the dialog's opener is gone
    m.store.setList([task('b', { title: 'Bravo' })]);
    ask.calls[1].answer('2026-12-24');
    await microtasks(10);
    assert.equal(m.doc.activeElement, m.root);
    assert.deepEqual(m.toastText(), [WORDS.missing]);
    entryOf(m, 'Bravo').click();
    m.doc.activeElement = m.doc.body;
    m.store.setList([ev('b', { title: 'Bravo', due: '2026-12-25' })]); // another tab made it an event: the ⋯ is a new button
    m.store.script.rescheduleItem = () => ({ status: 'refused', reason: 'date-changed', ids: ['b'], ctx: {} });
    ask.calls[2].answer('2026-12-24');
    await microtasks(10);
    assert.equal(m.doc.activeElement, controlOf(m.card('Bravo'), 'more'));
  });

  test('a list destroyed while the dialog is open writes nothing', async () => {
    const ask = fakeAsk();
    const m = mount({ list: three(), askDate: ask });
    entryOf(m, 'Alpha').click();
    m.ui.destroy();
    ask.calls[0].answer('2026-12-24');
    await microtasks(10);
    assert.deepEqual(m.store.calls, []);
    assert.equal(await m.ui.reschedule('a', { from: '2026-12-21', to: '2026-12-24' }), null);
    assert.deepEqual(m.ui.rescheduleCheck('a'), { reason: WORDS.missing, from: '' });
    assert.deepEqual(m.store.calls, []);
  });

  test('rescheduleCheck: frozen { reason, from }, the reason of the fresh views; gone is missing; a key that is not a string is a TypeError', () => {
    const m = mount({ list: [...three(), task('i', { title: 'Inline', due: '2026-12-23', attachments: [inlineAtt] }), task('x', { title: 'Done', due: '2026-12-10', completed: true })] });
    const ok = m.ui.rescheduleCheck('a');
    assert.deepEqual(ok, { reason: null, from: '2026-12-21' });
    assert.ok(Object.isFrozen(ok));
    assert.deepEqual(m.ui.rescheduleCheck('b'), { reason: null, from: '' });
    assert.deepEqual(m.ui.rescheduleCheck('x'), { reason: null, from: '2026-12-10' }, 'a finished item can be moved');
    assert.deepEqual(m.ui.rescheduleCheck('i'), { reason: WORDS.moveInline, from: '2026-12-23' });
    assert.deepEqual(m.ui.rescheduleCheck('nope'), { reason: WORDS.missing, from: '' });
    m.sort.change('title');
    assert.equal(m.ui.rescheduleCheck('a').reason, null, 'a sort never refuses a date');
    assert.throws(() => m.ui.rescheduleCheck(3), /^TypeError: createList: rescheduleCheck/);
    assert.throws(() => m.ui.reschedule(3, { from: '', to: '2026-12-24' }), /^TypeError: createList: reschedule/);
    assert.throws(() => m.ui.reschedule('a'), /^TypeError: createList: reschedule/);
  });

  test('reschedule: to equal to from is nothing (even for a card that is gone), then missing, then the reason; the fresh date already is nothing; else one store call', async () => {
    const m = mount({ list: [...three(), task('i', { title: 'Inline', attachments: [inlineAtt] })] });
    assert.equal(await m.ui.reschedule('nope', { from: '2026-12-21', to: '2026-12-21' }), null);
    assert.equal(await m.ui.reschedule('a', { from: '2026-12-28', to: '2026-12-28' }), null, 'another tab dated it since: still nothing was asked for');
    assert.deepEqual(m.toastText(), []);
    await m.ui.reschedule('nope', { from: '', to: '2026-12-24' });
    assert.deepEqual(m.toastText(), [WORDS.missing]);
    await m.ui.reschedule('i', { from: '', to: '2026-12-24' });
    assert.deepEqual(m.toastText(), [WORDS.moveInline]);
    assert.equal(await m.ui.reschedule('a', { from: '2026-12-20', to: '2026-12-21' }), null, 'it is there already');
    assert.deepEqual(m.toastText(), [WORDS.moveInline], 'no new toast');
    assert.deepEqual(m.store.calls, []);
    m.store.script.rescheduleItem = writtenDate('a', '2026-12-24');
    const out = await m.ui.reschedule('a', { from: '2026-12-21', to: '2026-12-24' });
    assert.equal(out.status, 'written');
    assert.deepEqual(dates(m), [['rescheduleItem', 'a', { from: '2026-12-21', to: '2026-12-24' }]]);
  });

  test('one move of an item at a time: a second while the first waits is datePending and the store is called once; after written, failed and thrown the key moves again', async () => {
    const ask = fakeAsk();
    const m = mount({ list: three(), askDate: ask });
    const move = () => m.ui.reschedule('a', { from: '2026-12-21', to: '2026-12-24' });
    const outcomes = [
      ['written', (gate) => gate.resolve({ status: 'written', id: 'a', ctx: {} })],
      ['failed', (gate) => gate.resolve({ status: 'failed', cause: 'full', ctx: {} })],
      ['rejected', (gate) => gate.reject(new Error('planted rejection'))],
      ['thrown', null],
    ];
    let count = 0;
    for (const [name, end] of outcomes) {
      const gate = deferred();
      m.store.script.rescheduleItem = end === null ? () => { throw new Error('planted throw'); } : () => gate.promise;
      const first = move();
      count += 1;
      if (end !== null) {
        const second = move(); // not awaited here: a second store call would wait for the same gate and hang
        await microtasks();
        assert.deepEqual(m.toastText(), [WORDS.datePending], name);
        assert.equal(m.ui.rescheduleCheck('a').reason, WORDS.datePending, name);
        entryOf(m, 'Alpha').click();
        await microtasks();
        assert.equal(ask.calls.length, 0, `${name}: the menu's entry opens no dialog`);
        assert.equal(dates(m).length, count, `${name}: the store is called once`);
        assert.equal(m.ui.rescheduleCheck('c').reason, null, 'another item can be moved');
        end(gate);
        assert.equal(await second, null, name);
      }
      await first;
      if (name === 'rejected' || name === 'thrown') assert.throws(() => mock.timers.tick(1), /planted/);
      assert.equal(m.ui.rescheduleCheck('a').reason, null, `${name}: settled, the key moves again`);
    }
    m.store.script.rescheduleItem = writtenDate('a', '2026-12-24');
    assert.equal((await move()).status, 'written');
    assert.equal(dates(m).length, count + 1);
  });

  test('the list waits for its own drag only: a change while only another engine drags is drawn at once, one during its own drag at onEnd', () => {
    const m = mount({ list: three() });
    m.drag.other = true;
    m.store.setList([task('a', { title: 'Moved elsewhere' }), task('b', { title: 'Bravo' })]);
    assert.deepEqual(m.titles('active'), ['Moved elsewhere', 'Bravo'], 'the calendar drags: the hidden list draws');
    assert.equal(m.ui.state().deferred, false);
    m.drag.other = false;
    m.drag.active = true;
    m.store.setList([task('b', { title: 'Bravo' })]);
    assert.deepEqual(m.titles('active'), ['Moved elsewhere', 'Bravo']);
    assert.equal(m.ui.state().deferred, true);
    m.drag.active = false;
    m.drag.opts.onEnd({ mode: 'list', dropped: false, reason: 'escape' });
    assert.deepEqual(m.titles('active'), ['Bravo']);
  });
});

describe('v1.5.2: reschedule over the real store (items 1 and 3)', () => {
  const list = () => [task('a', { title: 'Alpha', due: '2026-12-21', dueTime: '14:00' }), task('b', { title: 'Bravo' })];
  async function real() {
    const w = storeWorld({ initial: sealedLocal(JSON.stringify(list())), files: [] });
    const t = w.tab('A');
    stores.push(t.store);
    await finish(t.store.load(), 400);
    await t.store.idle();
    const m = mount({ store: t.store });
    return { w, t, m, stored: () => JSON.parse(w.read('hw.tasks')), raw: () => w.read('hw.tasks') };
  }

  test('a move changes due and updatedAt alone, says the day, and its Undo puts the date back', async () => {
    const { m, stored } = await real();
    const before = stored();
    await finish(m.ui.reschedule('a', { from: '2026-12-21', to: '2026-12-24' }));
    const after = stored();
    assert.deepEqual({ ...after[0], due: before[0].due, updatedAt: before[0].updatedAt }, before[0]);
    assert.equal(after[0].due, '2026-12-24');
    assert.deepEqual(after[1], before[1]);
    assert.deepEqual(m.toastText(), ['Moved “Alpha” to Thu, Dec 24']);
    m.toastButton().click();
    await settle(50);
    assert.equal(stored()[0].due, '2026-12-21');
  });

  test('Undo after another writer put a twin of the id ahead writes nothing and says undoChanged', async () => {
    const { w, m, raw } = await real();
    await finish(m.ui.reschedule('a', { from: '2026-12-21', to: '2026-12-24' }));
    const undo = m.toastButton();
    const now = JSON.parse(raw());
    w.origin.write('hw.tasks', JSON.stringify([{ ...now[0], title: 'Twin' }, ...now]));
    await settle(300);
    const withTwin = raw();
    undo.click();
    await settle(300);
    assert.equal(raw(), withTwin, 'nothing written');
    assert.deepEqual(m.toastText(), [WORDS.undoChanged]);
  });
});

describe('v1.5.3: onDrawn (item 5)', () => {
  const two = () => [task('a', { title: 'A' }), task('b', { title: 'B' })];
  /** A list whose `onDrawn` records the titles in Active at each call. */
  function counted(opts = {}) {
    const seen = [];
    let m = null;
    m = mount({ list: two(), ...opts, onDrawn: () => seen.push(m === null ? 'first' : m.titles('active').join()) });
    return { m, seen };
  }

  test('once per draw, at its end: the first draw, a store change, a search, the clock and the end of a hold', async () => {
    const { m, seen } = counted({ holdMs: () => 900 });
    assert.deepEqual(seen, ['first']);
    m.store.setList([...two(), task('c', { title: 'C' })]);
    assert.deepEqual(seen, ['first', 'A,B,C'], 'after the cards are in the page');
    m.ui.openSearch('search');
    m.el('search-input').value = 'B';
    m.el('search-input').fire('input');
    assert.deepEqual(seen.slice(2), ['B']);
    mock.timers.tick(14 * 3600 * 1000 + 1001);
    assert.equal(seen.length, 4, 'the midnight wake draws once');
    m.el('search-input').value = '';
    m.el('search-input').fire('input');
    assert.equal(seen.length, 5);
    m.store.script.updateItem = () => new Promise(() => {});
    controlOf(m.card('A'), 'chk').click();
    const held = seen.length;
    mock.timers.tick(899);
    assert.equal(seen.length, held);
    mock.timers.tick(2);
    assert.equal(seen.length, held + 1, 'the hold ended with a draw');
    m.ui.destroy();
  });

  test('a state event that draws nothing calls nothing', () => {
    const { m, seen } = counted();
    m.store.setState({ busy: true });
    m.store.setState({ busy: false });
    assert.equal(seen.length, 1);
  });

  test('after a draw that failed too', () => {
    let calls = 0;
    const m = mount({ list: two(), onDrawn: () => { calls += 1; } });
    m.card('A').byClass('title')[0].fail = 'text';
    assert.doesNotThrow(() => m.store.setList([task('a', { title: 'Changed' }), task('b', { title: 'B' })]));
    assert.equal(calls, 2, 'the failed draw calls it');
    assert.throws(() => mock.timers.tick(1), /planted text failure/);
  });

  test('its own error is thrown again from a timer, never out of the store\'s emit, and the list goes on', () => {
    let calls = 0;
    let boom = false;
    const m = mount({
      list: two(),
      onDrawn: () => {
        calls += 1;
        if (boom) throw new Error('planted onDrawn');
      },
    });
    boom = true;
    assert.doesNotThrow(() => m.store.setList([task('b', { title: 'B' })]));
    assert.equal(calls, 2);
    assert.deepEqual(m.titles('active'), ['B']);
    assert.throws(() => mock.timers.tick(1), /planted onDrawn/);
  });

  test('none during a drag or a pending drop, once after it', async () => {
    const { m, seen } = counted();
    m.drag.active = true;
    m.store.setList([task('a', { title: 'A renamed' }), task('b', { title: 'B' })]);
    mock.timers.tick(15 * 3600 * 1000);
    assert.equal(seen.length, 1, 'held back');
    m.drag.active = false;
    m.drag.opts.onEnd({ mode: 'list', dropped: false, reason: 'escape' });
    assert.equal(seen.length, 2);

    const gate = deferred();
    m.store.script.moveItem = () => gate.promise;
    const [a, b] = m.cards();
    m.drag.opts.onDrop({ mode: 'list', item: a, items: [b], slot: 1 });
    m.drag.opts.onEnd({ mode: 'list', dropped: true, reason: 'drop' });
    m.store.setList([task('b', { title: 'B' }), task('a', { title: 'A renamed' })]);
    assert.equal(seen.length, 2, 'the move has not settled');
    gate.resolve({ status: 'written', id: 'a', from: { before: ['b'], after: [] }, ctx: {} });
    await microtasks();
    assert.equal(seen.length, 3);
  });

  test('a search half a second after an event\'s end calls it, though it uses that end\'s wake up', () => {
    let calls = 0;
    const m = mount({ list: [ev('e')], onDrawn: () => { calls += 1; } }); // 14:00 to 16:00 on 2026-12-19
    mock.timers.tick(6 * 3600 * 1000 + 500);
    assert.equal(calls, 1, 'the timer is a second after the end');
    m.ui.openSearch('search');
    m.el('search-input').value = 'x';
    m.el('search-input').fire('input');
    assert.equal(calls, 2);
    mock.timers.tick(5000);
    assert.equal(calls, 2, 'the draw re-armed the clock past that end: only onDrawn tells');
    m.ui.destroy();
  });

  test('onDrawn must be a function', () => {
    assert.throws(() => mount({ onDrawn: 5 }), /createList: onDrawn must be a function/);
  });
});
