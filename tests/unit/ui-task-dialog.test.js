// tests/unit/ui-task-dialog.test.js (v1.3.7, Part 3; the brief's "ui-task-dialog.test.js" item): src/ui/dialog-task.js in Node, through its seams: a recording `save`, a
// fake `dialogs` (`openDialog` and `topDialog`: it records the options and the busy state, and drives `onAction` and the keys of the elements the module registers
// handlers on) and a fake `cache` (a blob cache over the records the dialog gives it). The fake document below is written for this file (a tree with the members the
// dialog, card.js' `showFile` and `filePill` and toasts.js use, a color input that expands `#abc`, a date input that drops an invalid date, events that bubble).
// Focus, Esc and the real `<dialog>` stay in the e2e specs.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): no in-flight flag; no flag on the question; the target
// sent as `{ index }`; the scope never closed; Enter on any input saves; (fix1) Save as new with `removeIds: []`; the icon input not reset after a pick; the in-flight guard
// dropped from a stored row's ✕; only the clicked row marked for a shared file id; no focus move after a staged row's ✕; `close` not forgetting the dialog at once.
// v1.4.2 (`insert`): the caller's place object sent; no copy at open or at send; `top` kept beside the place; the insert-with-a-view check dropped; the event heading left plain; the 50 cap off by
// one; position 0 or a non-safe integer allowed; a non-string id allowed.
// v1.4.4 (tiles and defaults): a default applied before the snapshot; `colorTouched` not set by a default or a tile; no wait for a running tile call; `fromDefault`
// ignored, or not ended by a tile pick or by Upload; a pick thrown away when the default's pending file read finds no record; no retry without the default; no
// silent drop of a default with no picture; the stored icon's tile staged; the chosen file not replaced
// by the tile's; the replacement without the same-file check; two tile calls at once; a tile control live in flight; no focus on the restored tile, or the focus
// pulled back; no redraw on `mp.tiles`; the subscription kept after the close; Remove icon leaving the focus on a hidden button.
// v1.8.2 (the reminders): the hint fixed to one sentence; the defaults applied before the snapshot (not sent), to an Edit, or while locked or leaving.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { listView } from '../../src/core/schema.js';
import { openTaskDialog, taskDialogState } from '../../src/ui/dialog-task.js';
import { WORDS } from '../../src/ui/list-model.js';
import { TASK_WORDS as W, leadLabel } from '../../src/ui/task-model.js';
import { TILE_WORDS } from '../../src/ui/tile-model.js';
import { fakeReminders } from '../helpers/fake-reminders.js';
import { SWATCHES } from '../../src/theme/presets.js';
import { showToast } from '../../src/ui/toasts.js';
import { saveColorTile } from '../../src/core/tiles.js';
import { finish, item, settle, storeWorld } from '../helpers/store-world.js';
import { sealedLocal } from '../helpers/seal.js';

// ---------- a fake document ----------

const INSPECT = Symbol.for('nodejs.util.inspect.custom');
const hidden = (o, name, value) => Object.defineProperty(o, name, { value, writable: true, enumerable: false, configurable: true });

class Text {
  [INSPECT]() { return `#text(${this.data})`; }

  constructor(doc, data) {
    hidden(this, 'ownerDocument', doc);
    this.nodeType = 3;
    this.data = String(data);
    hidden(this, 'parentNode', null);
  }

  get textContent() { return this.data; }
}

class El {
  [INSPECT]() { return `<${this.tagName.toLowerCase()}${this.classes.length ? `.${this.classes.join('.')}` : ''}>`; }

  constructor(doc, tag) {
    hidden(this, 'ownerDocument', doc);
    this.nodeType = 1;
    this.tagName = tag.toUpperCase();
    this.nodes = [];
    hidden(this, 'parentNode', null);
    this.attrs = new Map();
    hidden(this, 'listeners', new Map());
    this.classes = [];
    this.hidden = false;
    this.id = '';
    this.type = '';
    this.title = '';
    this.src = '';
    this.files = null;
    this.clicks = 0;
    this.raw = '';
    this.readOnly = false;
    this.disabled = false;
    // v1.4.4: a color tile takes its color through `style.setProperty` (usercolor.js)
    const custom = new Map();
    hidden(this, 'style', { map: custom, setProperty: (k, v) => custom.set(k, String(v)), removeProperty: (k) => custom.delete(k) });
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

  get value() { return this.raw; }

  set value(v) {
    let x = String(v);
    if (this.type === 'color') {
      if (/^#[0-9a-f]{3}$/i.test(x)) x = `#${[...x.slice(1)].map((c) => c + c).join('')}`;
      x = /^#[0-9a-f]{6}$/i.test(x) ? x.toLowerCase() : '#000000';
    } else if (this.type === 'date') {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(x);
      const d = m === null ? null : new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
      x = d !== null && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? x : '';
    } else if (this.type === 'time') {
      // a browser keeps `HH:MM` and `HH:MM:SS(.fff)` and drops anything else (probe 2 of the v1.4.0 brief)
      const m = /^(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(x);
      x = m !== null && +m[1] < 24 && +m[2] < 60 ? x : '';
    } else if (this.type === 'file') {
      this.files = [];
      x = '';
    }
    this.raw = x;
  }

  get className() { return this.classes.join(' '); }
  set className(v) { this.classes = String(v).split(/\s+/).filter(Boolean); }
  get children() { return this.nodes.filter((n) => n.nodeType === 1); }
  get textContent() { return this.nodes.map((n) => n.textContent).join(''); }

  set textContent(v) {
    this.nodes.forEach((n) => { n.parentNode = null; });
    this.nodes = String(v) === '' ? [] : [Object.assign(new Text(this.ownerDocument, v), { parentNode: this })];
  }

  get isConnected() {
    let n = this;
    while (n.parentNode !== null) n = n.parentNode;
    return n === this.ownerDocument.html;
  }

  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  removeAttribute(k) { this.attrs.delete(k); }
  hasAttribute(k) { return this.attrs.has(k); }

  adopt(items) {
    return items.map((i) => (typeof i === 'string' ? new Text(this.ownerDocument, i) : i));
  }

  detach(node) {
    if (node.parentNode !== null) node.parentNode.nodes = node.parentNode.nodes.filter((n) => n !== node);
    node.parentNode = null;
  }

  append(...items) {
    for (const n of this.adopt(items)) {
      this.detach(n);
      n.parentNode = this;
      this.nodes.push(n);
    }
  }

  insertBefore(node, ref) {
    this.detach(node);
    node.parentNode = this;
    const at = ref === null ? this.nodes.length : this.nodes.indexOf(ref);
    this.nodes.splice(at < 0 ? this.nodes.length : at, 0, node);
    return node;
  }

  replaceWith(node) {
    const p = this.parentNode;
    const at = p.nodes.indexOf(this);
    this.detach(node);
    p.nodes.splice(at, 1, node);
    node.parentNode = p;
    this.parentNode = null;
  }

  remove() { if (this.parentNode !== null) this.detach(this); }

  contains(el) {
    for (let n = el; n !== null && n !== undefined; n = n.parentNode) if (n === this) return true;
    return false;
  }

  closest() { return null; }
  matches() { return false; }
  focus() { this.ownerDocument.activeElement = this; }
  addEventListener(type, fn) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); }
  removeEventListener(type, fn) { this.listeners.set(type, (this.listeners.get(type) ?? []).filter((f) => f !== fn)); }

  fire(type, props = {}) {
    const ev = {
      type, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, stopped: false, ...props,
    };
    for (let n = this; n !== null && !ev.stopped; n = n.parentNode) for (const fn of [...(n.listeners.get(type) ?? [])]) fn(ev);
    return ev;
  }

  click() {
    if (this.type === 'file') this.clicks += 1;
    return this.fire('click');
  }

  key(key, props = {}) { return this.fire('keydown', { key, ...props }); }

  find(pred, out = []) {
    for (const c of this.children) { if (pred(c)) out.push(c); c.find(pred, out); }
    return out;
  }

  byClass(name) { return this.find((n) => n.classList.contains(name)); }

  querySelector(sel) {
    if (sel.startsWith('.')) return this.byClass(sel.slice(1))[0] ?? null;
    return null;
  }
}

function fakeDoc() {
  const doc = { listeners: new Map(), activeElement: null };
  doc.createElement = (tag) => new El(doc, tag);
  doc.createTextNode = (t) => new Text(doc, t);
  doc.addEventListener = (type, fn) => { doc.listeners.set(type, [...(doc.listeners.get(type) ?? []), fn]); };
  doc.removeEventListener = (type, fn) => { doc.listeners.set(type, (doc.listeners.get(type) ?? []).filter((f) => f !== fn)); };
  doc.defaultView = {};
  doc.getElementById = (id) => doc.html.find((n) => n.id === id)[0] ?? null;
  doc.html = new El(doc, 'html');
  doc.body = new El(doc, 'body');
  doc.html.append(doc.body);
  const toasts = new El(doc, 'div');
  toasts.id = 'toasts';
  doc.body.append(toasts);
  doc.activeElement = doc.body;
  doc.toastTexts = () => toasts.byClass('toast-text').map((n) => n.textContent);
  return doc;
}

// ---------- the seams ----------

let fakeHeadings = 0;
/** A fake `dialogs`: every dialog it opens is a record with the options, the busy history and a result the test can read. */
function fakeDialogs(doc) {
  const stack = [];
  const opened = [];
  const api = {
    opened,
    openDialog(d, opts) {
      const element = new El(d, 'dialog');
      // dialogs.js: the heading the dialog names with aria-labelledby (the task dialog changes its text with the pressed kind)
      const heading = new El(d, 'h2');
      heading.id = `fake-dlg-title-${++fakeHeadings}`;
      heading.textContent = opts.title;
      element.setAttribute('aria-labelledby', heading.id);
      element.append(heading);
      const body = new El(d, 'div');
      body.className = 'dlg-body';
      element.append(body);
      for (const c of Array.isArray(opts.content) ? opts.content : [opts.content]) body.append(c);
      const bar = new El(d, 'div');
      bar.className = 'dlg-actions';
      const buttons = new Map();
      for (const a of opts.actions) {
        const b = new El(d, 'button');
        b.className = a.kind === 'primary' ? 'primary-btn' : '';
        b.textContent = a.label;
        buttons.set(a.value, b);
        bar.append(b);
      }
      element.append(bar);
      doc.body.append(element);
      let settle;
      const result = new Promise((resolve) => { settle = resolve; });
      const rec = {
        opts, element, buttons, busy: false, busyLog: [], closed: null, handle: null,
      };
      const handle = Object.freeze({
        element,
        body,
        result,
        setBusy(on) {
          if (typeof on !== 'boolean') throw new TypeError('setBusy: on must be a boolean');
          rec.busy = on;
          rec.busyLog.push(on);
        },
        close(value = 'dismiss') {
          if (rec.closed !== null) return;
          rec.closed = value;
          stack.splice(stack.indexOf(rec), 1);
          element.remove();
          settle(value);
        },
      });
      rec.handle = handle;
      // what a click on an action does (dialogs.js): nothing while busy; `closes: false` calls onAction, else closes with the value
      rec.click = (value) => {
        if (rec.busy || rec.closed !== null) return undefined;
        const a = opts.actions.find((x) => x.value === value);
        if (a.closes === false) return opts.onAction(value, handle);
        handle.close(value);
        return undefined;
      };
      // ✕ and Esc: a dismiss unless busy
      rec.dismiss = () => { if (!rec.busy && rec.closed === null) handle.close('dismiss'); };
      stack.push(rec);
      opened.push(rec);
      return handle;
    },
    topDialog: () => (stack.length === 0 ? null : stack[stack.length - 1].element),
  };
  return api;
}

/** A fake blob cache: `scope.file(id)` reads the record through `readRecord` and answers a handle whose display and download are labelled with the id. */
function fakeCache() {
  const c = {
    scopes: [],
    asked: [],
    displays: [],
    make({ readRecord, raster }) {
      c.raster = raster;
      return {
        scope() {
          const sc = {
            closed: false,
            file(id) {
              c.asked.push(id);
              if (sc.closed) return Promise.resolve(null);
              return Promise.resolve(readRecord(id)).then((rec) => {
                if (rec === undefined || rec === null) return null;
                return Object.freeze({
                  id,
                  name: rec.name,
                  display: async (o = {}) => { c.displays.push({ id, rasterize: o.rasterize === true }); return `blob:display-${id}`; },
                  downloadURL: () => `blob:download-${id}`,
                  markBroken() {},
                });
              });
            },
            close() { sc.closed = true; },
          };
          c.scopes.push(sc);
          return sc;
        },
      };
    },
  };
  return c;
}

const READY = Object.freeze({ phase: 'ready', readOnly: null, files: 'available', busy: false, inline: Object.freeze({ count: 0, causes: [], moving: false }), pendingForeign: null });

/**
 * A scriptable store: views of a raw list, `itemJSON`, a state, and a file store over `records`. v1.4.4: `group` answers the raw strings of `groups`,
 * `on` keeps the `change` listeners (`emit` calls them); the dialog's tile writes are tested over the real store (`realWorld` below), so `mutateKey`
 * and `run` only fail loudly here.
 */
function fakeStore(list, { state = READY, records = {}, groups = {} } = {}) {
  const listeners = new Set();
  const s = {
    list,
    st: state,
    records,
    groups,
    listeners,
    tasks: () => ({ views: listView(s.list) }),
    state: () => s.st,
    group: (key) => ({ raw: s.groups[key] ?? null, state: 'ok' }),
    on: (name, fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    emit: (what) => { for (const fn of [...listeners]) fn({ what }); },
    mutateKey: () => { throw new Error('fakeStore has no writes'); },
    run: () => { throw new Error('fakeStore has no writes'); },
    track: (p) => p,
    itemJSON: (i) => (s.list[i] !== undefined && s.list[i] !== null && typeof s.list[i] === 'object' ? JSON.stringify(s.list[i]) : null),
    fileStore: () => (s.st.files === 'available' ? { get: async (id) => s.records[id] } : null),
  };
  return s;
}

const raw = (id, extra = {}) => ({ id, title: `Task ${id}`, due: '', description: '', iconId: null, attachments: [], completed: false, createdAt: 1, updatedAt: 1, completedAt: null, ...extra });

const flush = () => new Promise((r) => setImmediate(r));
async function microtasks(n = 12) {
  for (let i = 0; i < n; i++) await Promise.resolve();
}

beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }));
afterEach(async () => {
  // a dialog a test left open is closed, so the next test starts with none
  if (last !== null) for (const rec of last.dialogs.opened) if (rec.closed === null) rec.handle.close('cleanup');
  await microtasks();
  // toasts.js keeps the last toast: end it in this mock session, or a later session's `clearTimeout` of the old handle cancels a new timer
  if (last !== null) showToast(last.doc, { text: 'end', timeoutMs: Infinity }).close();
  last = null;
  mock.timers.reset();
});
let last = null;

/**
 * Open a dialog over a fake world. `scripts.save` is what the recording `save` answers (a function of the request, or a result); the default is a written
 * result with the id of the item (`t_new` for a new one).
 */
function open({ list = [raw('a')], view, reason = null, state, records = {}, groups, save, kind, today, insert, reminders } = {}) {
  const doc = fakeDoc();
  const store = fakeStore(list, { state, records, groups });
  const dialogs = fakeDialogs(doc);
  const cache = fakeCache();
  const saves = [];
  const reports = [];
  const gates = [];
  const saveFn = async (st, request) => {
    saves.push(request);
    if (save === undefined) return { status: 'written', id: request.mode === 'new' ? 't_new' : 'a', json: '{}', ctx: {}, fileIds: [] };
    const out = typeof save === 'function' ? save(request, gates) : save;
    return out;
  };
  const views = store.tasks().views;
  const v = view === undefined ? views[0] : view;
  const handle = openTaskDialog(doc, {
    store, raster: { svg() {}, bitmap() {} }, report: (...args) => reports.push(args), view: v, reason, kind, today, insert, reminders, save: saveFn, dialogs: { openDialog: dialogs.openDialog, topDialog: dialogs.topDialog }, cache: cache.make,
  });
  const rec = dialogs.opened[0];
  const fx = {
    doc, store, dialogs, cache, saves, reports, gates, handle, rec, element: handle.element,
    inputs: (type) => handle.element.find((n) => n.tagName === 'INPUT' && n.type === type),
    get title() { return handle.element.find((n) => n.tagName === 'INPUT' && n.type === 'text')[0]; },
    get date() { return handle.element.find((n) => n.tagName === 'INPUT' && n.type === 'date')[0]; },
    get location() { return handle.element.find((n) => n.tagName === 'INPUT' && n.type === 'text')[1]; },
    get start() { return handle.element.find((n) => n.tagName === 'INPUT' && n.type === 'time')[0]; },
    get end() { return handle.element.find((n) => n.tagName === 'INPUT' && n.type === 'time')[1]; },
    get heading() { return handle.element.find((n) => n.tagName === 'H2')[0]; },
    kindBtn: (name) => handle.element.byClass('seg')[0].children.find((b) => b.textContent === name),
    dateError: () => handle.element.find((n) => n.id.startsWith('task-date-error-'))[0],
    timeError: () => handle.element.find((n) => n.id.startsWith('task-time-error-'))[0],
    get color() { return handle.element.find((n) => n.tagName === 'INPUT' && n.type === 'color')[0]; },
    get desc() { return handle.element.find((n) => n.tagName === 'TEXTAREA')[0]; },
    btn: (label) => handle.element.find((n) => n.tagName === 'BUTTON' && n.textContent === label)[0] ?? null,
    btnByLabel: (label) => handle.element.find((n) => n.tagName === 'BUTTON' && n.getAttribute('aria-label') === label)[0] ?? null,
    iconInput: () => handle.element.find((n) => n.tagName === 'INPUT' && n.type === 'file' && n.getAttribute('accept') === null && n.accept === 'image/*')[0],
    filesInput: () => handle.element.find((n) => n.tagName === 'INPUT' && n.type === 'file' && n.multiple === true)[0],
    rows: () => handle.element.byClass('task-files')[0].children,
    errorP: () => handle.element.byClass('task-error')[0],
    save: () => rec.click('save'),
  };
  last = fx;
  return fx;
}

const file = (name, type = 'text/plain', body = 'x') => new File([body], name, { type });
const pick = (input, files) => { input.files = files; input.fire('change'); };

// ---------- the tests ----------

describe('opening: one dialog at a time, the three modes, the options checked', () => {
  test('a second open returns the first; taskDialogState says which mode and whether a save is running', async () => {
    const a = open();
    assert.deepEqual({ ...taskDialogState() }, { open: 'edit', saving: false });
    assert.equal(a.dialogs.opened.length, 1);
    const again = openTaskDialog(a.doc, {
      store: a.store, raster: {}, report() {}, view: null, save: async () => ({}), dialogs: { openDialog: a.dialogs.openDialog, topDialog: a.dialogs.topDialog }, cache: a.cache.make,
    });
    assert.equal(again, a.handle, 'the first dialog is returned');
    assert.equal(a.dialogs.opened.length, 1, 'no second dialog was made');
    a.handle.close('x');
    await microtasks();
    assert.deepEqual({ ...taskDialogState() }, { open: null, saving: false });
  });

  test('close forgets the dialog in the same synchronous step: an open right after it is a new dialog, and the old result settling later does not close the new one\'s record', async () => {
    const f = open();
    assert.equal(taskDialogState().open, 'edit');
    f.handle.close('saved');
    assert.equal(taskDialogState().open, null, 'no microtask needed');
    const g = open({ view: null });
    assert.notEqual(g.handle, f.handle, 'a new handle, not the closing one');
    assert.equal(taskDialogState().open, 'new');
    await microtasks();
    assert.equal(taskDialogState().open, 'new', 'the first result settling later leaves the second\'s state alone');
    assert.equal(openTaskDialog(g.doc, { store: g.store, raster: {}, report() {} }), g.handle, 'and it is the one open dialog');
  });

  test('New: the title New task, the note, Cancel and Save (primary, closes false), the title field first; Edit: Edit task', async () => {
    const n = open({ view: null });
    assert.equal(n.rec.opts.title, W.newTitle);
    assert.equal(n.rec.opts.note, W.note);
    assert.equal(n.rec.opts.className, 'mp-task');
    assert.equal(n.rec.opts.initialFocus, 'first');
    assert.deepEqual(n.rec.opts.actions.map((a) => [a.label, a.value, a.kind, a.closes]), [[W.cancel, 'cancel', undefined, undefined], [W.save, 'save', 'primary', false]]);
    assert.equal(n.title.value, '');
    assert.equal(taskDialogState().open, 'new');
    n.handle.close('x');
    await microtasks();
    const e = open();
    assert.equal(e.rec.opts.title, W.editTitle);
    assert.equal(e.title.value, 'Task a');
  });

  test('every argument is checked first, with a message that names the function and holds no value', () => {
    const base = { store: fakeStore([]), raster: {}, report() {} };
    const doc = fakeDoc();
    for (const [opts, re] of [
      [{ ...base, store: {} }, /store must be a store/], [{ ...base, raster: 3 }, /raster must be a rasterizer/], [{ ...base, report: null }, /report must be a function/],
      [{ ...base, view: 5 }, /view must be an item view or null/], [{ ...base, reason: 5 }, /reason must be a string or null/], [{ ...base, reason: 'why' }, /reason needs a view/],
      [{ ...base, save: 1 }, /save must be a function/], [{ ...base, dialogs: {} }, /dialogs must have/], [{ ...base, cache: 1 }, /cache must be a function/],
    ]) {
      assert.throws(() => openTaskDialog(doc, opts), (e) => e instanceof TypeError && /^openTaskDialog: /.test(e.message) && re.test(e.message));
    }
    assert.equal(taskDialogState().open, null);
  });
});

describe('saving: the changed fields, the target, the in-flight flag', () => {
  test('an edit sends only the changed fields: the title trimmed, an untouched #abc color and an invalid stored due are never sent', async () => {
    const f = open({ list: [raw('a', { color: '#abc', due: '2026-02-30', description: 'old' })] });
    assert.equal(f.color.value, '#aabbcc', 'the snapshot is the controls\' read-back');
    assert.equal(f.date.value, '');
    f.desc.value = 'new text';
    await f.save();
    assert.equal(f.saves.length, 1);
    assert.deepEqual(f.saves[0], { mode: 'edit', target: 'a', fields: { description: 'new text' }, removeIds: [], files: { icon: null, attachments: [] } });
    f.title.value = '  Task a  ';
    assert.equal(f.rec.closed, 'saved');
  });

  test('a title that differs only by spaces is not a change; nothing changed and nothing staged closes with no save and no toast', async () => {
    const f = open();
    f.title.value = '  Task a ';
    await f.save();
    assert.equal(f.saves.length, 0);
    assert.equal(f.rec.closed, 'unchanged');
    assert.equal(f.reports.length, 0);
    assert.deepEqual(f.doc.toastTexts(), []);
  });

  test('an untouched color is not sent for a task without one; a changed one is', async () => {
    const f = open();
    assert.equal(f.color.value, SWATCHES[0].value);
    f.title.value = 'Renamed';
    await f.save();
    assert.deepEqual(Object.keys(f.saves[0].fields), ['title']);
    const g = open({ list: [raw('a')] });
    g.color.value = '#ff0000';
    await g.save();
    assert.deepEqual(g.saves[0].fields, { color: '#ff0000' });
  });

  test('New sends the fields that differ from the empty snapshot, no color for an untouched one, and the top place { top: true } (the store puts it at index 0 of the fresh list)', async () => {
    const f = open({ view: null, list: [raw('a'), raw('b')] });
    f.title.value = ' Buy milk ';
    await f.save();
    assert.equal(f.saves.length, 1);
    assert.deepEqual(f.saves[0], { mode: 'new', from: null, fields: { title: 'Buy milk' }, removeIds: [], files: { icon: null, attachments: [] }, place: { top: true } });
    assert.equal(f.rec.closed, 'saved');
    assert.equal(f.reports.length, 1);
    assert.equal(f.reports[0][1], 'add');
  });

  test('an empty and a blank title say so in p.task-error with aria-invalid and the focus on the title; nothing is written; typing clears it', async () => {
    const f = open({ view: null });
    f.title.value = '   ';
    await f.save();
    assert.equal(f.saves.length, 0);
    assert.equal(f.errorP().textContent, W.titleNeeded);
    assert.equal(f.errorP().hidden, false);
    assert.equal(f.errorP().getAttribute('role'), 'alert');
    assert.equal(f.title.getAttribute('aria-invalid'), 'true');
    assert.equal(f.doc.activeElement, f.title);
    assert.equal(f.rec.busy, false);
    f.title.value = 'x';
    f.title.fire('input');
    assert.equal(f.errorP().hidden, true);
    assert.equal(f.title.getAttribute('aria-invalid'), null);
  });

  test('(B10) two Saves in one tick make one save call; busy is on during the attempt, Save says Saving…, and both go back after an error', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const f = open({ save: async () => { await gate; return { status: 'failed', cause: 'full', ctx: {}, fileIds: [] }; } });
    f.title.value = 'Changed';
    const first = f.save();
    const second = f.rec.click('save'); // the dialog's own click handling: busy, so nothing
    f.element.key('Enter', { ctrlKey: true });
    f.title.key('Enter');
    assert.equal(f.saves.length, 1, 'one call');
    assert.deepEqual(f.rec.busyLog, [true]);
    assert.equal(f.rec.buttons.get('save').textContent, W.saving);
    assert.deepEqual({ ...taskDialogState() }, { open: 'edit', saving: true });
    assert.equal(await second, undefined);
    release();
    await first;
    assert.deepEqual(f.rec.busyLog, [true, false], 'busy goes off after an error');
    assert.equal(f.rec.buttons.get('save').textContent, W.save);
    assert.equal(taskDialogState().saving, false);
    assert.equal(f.rec.closed, null, 'the draft stays');
    assert.equal(f.title.value, 'Changed');
    assert.deepEqual(f.doc.toastTexts(), [WORDS.full]);
  });

  test('the flag is the dialog\'s own: a Save called twice in one synchronous step calls save once even without the buttons\' busy handling', async () => {
    const f = open();
    f.title.value = 'Changed';
    const a = f.rec.opts.onAction('save', f.handle);
    const b = f.rec.opts.onAction('save', f.handle);
    await Promise.all([a, b]);
    assert.equal(f.saves.length, 1);
  });

  test('a target is the string id; an item without an id sends { json } (the JSON of the source), never an index', async () => {
    const f = open();
    f.title.value = 'T';
    await f.save();
    assert.equal(f.saves[0].target, 'a');
    const noId = { title: 'No id', due: '', description: '', completed: false };
    const g = open({ list: [raw('z'), noId] });
    const v = g.store.tasks().views[1];
    g.handle.close('x');
    await microtasks();
    const h = open({ list: [raw('z'), noId], view: v });
    h.title.value = 'Renamed';
    await h.save();
    assert.deepEqual(h.saves[0].target, { json: JSON.stringify(noId) });
    assert.equal(Object.hasOwn(h.saves[0], 'index'), false);
    assert.equal(JSON.stringify(h.saves[0]).includes('"index"'), false);
  });

  test('an id that two items hold sends { id, json } (the JSON of the first, as opened); an id that one item holds sends the id alone', async () => {
    const f = open({ list: [raw('t_x', { title: 'one' }), raw('t_x', { title: 'two' }), raw('t_o')] });
    f.title.value = 'T';
    await f.save();
    assert.deepEqual(f.saves[0].target, { id: 't_x', json: JSON.stringify(raw('t_x', { title: 'one' })) });
    const g = open({ list: [raw('t_x', { title: 'one' }), raw('t_o')] });
    g.title.value = 'T';
    await g.save();
    assert.equal(g.saves[0].target, 't_x');
  });

  test('a written edit closes with saved and reports Saved with an Undo of undoUpdates; the title is the fresh view\'s', async () => {
    const f = open({ save: { status: 'written', id: 'a', ctx: {}, fileIds: [] } });
    f.title.value = 'Changed';
    await f.save();
    assert.equal(f.rec.closed, 'saved');
    assert.equal(f.reports.length, 1);
    const [result, action, title, undo] = f.reports[0];
    assert.equal(result.status, 'written');
    assert.equal(action, 'edit');
    assert.equal(title, 'Task a', 'the fresh view\'s title (the store here still holds the old one)');
    assert.equal(undo.name, 'undoUpdates');
    assert.equal(typeof undo.fn, 'function');
  });

  test('a noop closes with no report; a refusal is its error toast in the dialog with the draft kept; a rejection is WORDS.failed and thrown again from a timer', async () => {
    const f = open({ save: { status: 'noop', ctx: {}, fileIds: [] } });
    f.title.value = 'x';
    await f.save();
    assert.equal(f.rec.closed, 'unchanged');
    assert.equal(f.reports.length, 0);

    const g = open({ save: { status: 'refused', reason: 'read-only', why: 'schema-newer', ctx: {}, fileIds: [] } });
    g.title.value = 'x';
    await g.save();
    assert.equal(g.rec.closed, null);
    assert.equal(g.doc.toastTexts().length, 1);
    assert.notEqual(g.doc.toastTexts()[0], WORDS.failed);
    assert.deepEqual(g.rec.busyLog, [true, false]);
    g.handle.close('x');
    await microtasks();

    const boom = new Error('planted');
    const h = open({ save: () => { throw boom; } });
    h.title.value = 'x';
    await h.save();
    assert.equal(h.rec.closed, null);
    assert.deepEqual(h.doc.toastTexts(), [WORDS.failed]);
    assert.deepEqual(h.rec.busyLog, [true, false]);
    assert.throws(() => mock.timers.tick(1), (e) => e === boom);
  });

  test('a file failure (stage files, full) is fileFull, and a refusal because files are down is filesDown', async () => {
    const f = open({ save: { status: 'failed', cause: 'full', stage: 'files', ctx: {}, fileIds: ['f_x'] } });
    f.title.value = 'x';
    await f.save();
    assert.deepEqual(f.doc.toastTexts(), [WORDS.fileFull]);
    f.handle.close('x');
    await microtasks();
    const g = open({ save: { status: 'refused', reason: 'files', ctx: {}, fileIds: [] } });
    g.title.value = 'x';
    await g.save();
    assert.deepEqual(g.doc.toastTexts(), [WORDS.filesDown]);
  });
});

describe('the keys', () => {
  test('Enter in the title or the date saves; with isComposing, keyCode 229, repeat, Ctrl or while another dialog is on top it does not; Enter elsewhere saves nothing', async () => {
    const f = open();
    f.title.value = 'Changed';
    f.title.key('Enter', { isComposing: true });
    f.title.key('Enter', { keyCode: 229 });
    f.title.key('Enter', { repeat: true });
    f.color.key('Enter');
    f.desc.key('Enter');
    f.rec.buttons.get('cancel').key('Enter');
    await microtasks();
    assert.equal(f.saves.length, 0, 'none of these saves');
    f.handle.close('x');
    await microtasks();

    const h = open();
    h.title.value = 'Changed';
    const ev = h.title.key('Enter');
    assert.equal(ev.defaultPrevented, true);
    await microtasks();
    assert.equal(h.saves.length, 1);
    h.handle.close('x');
    await microtasks();
    const i = open({ list: [raw('a', { due: '2026-12-01' })] });
    i.date.value = '2026-12-02';
    i.date.key('Enter');
    await microtasks();
    assert.equal(i.saves.length, 1);
    assert.deepEqual(i.saves[0].fields, { due: '2026-12-02' });
  });

  test('Enter while another dialog is on top saves nothing', async () => {
    const doc = fakeDoc();
    const store = fakeStore([raw('a')]);
    const dialogs = fakeDialogs(doc);
    const saves = [];
    const other = new El(doc, 'dialog');
    openTaskDialog(doc, {
      store, raster: {}, report() {}, view: store.tasks().views[0], save: async (s, r) => { saves.push(r); return { status: 'written', id: 'a', ctx: {}, fileIds: [] }; },
      dialogs: { openDialog: dialogs.openDialog, topDialog: () => other }, cache: fakeCache().make,
    });
    const rec = dialogs.opened[0];
    const title = rec.element.find((n) => n.tagName === 'INPUT' && n.type === 'text')[0];
    title.value = 'Changed';
    title.key('Enter');
    rec.element.key('Enter', { ctrlKey: true });
    await microtasks();
    assert.equal(saves.length, 0);
    last = null;
    rec.handle.close('x');
    await microtasks();
  });

  test('Ctrl+Enter and Cmd+Enter save from any field of the dialog, with the same guards', async () => {
    const f = open();
    f.title.value = 'Changed';
    f.desc.fire('keydown', { key: 'Enter', ctrlKey: true, isComposing: true });
    f.desc.fire('keydown', { key: 'Enter', ctrlKey: true, repeat: true });
    f.desc.fire('keydown', { key: 'a', ctrlKey: true });
    await microtasks();
    assert.equal(f.saves.length, 0);
    const ev = f.desc.fire('keydown', { key: 'Enter', ctrlKey: true });
    assert.equal(ev.defaultPrevented, true);
    await microtasks();
    assert.equal(f.saves.length, 1);
    f.handle.close('x');
    await microtasks();
    const g = open();
    g.title.value = 'Changed';
    g.rec.buttons.get('cancel').fire('keydown', { key: 'Enter', metaKey: true });
    await microtasks();
    assert.equal(g.saves.length, 1);
  });
});

describe('fix1 look and words (U7-1 to U7-5)', () => {
  test('the title error sits in the grid right under the Title field, and the title is described by it while it shows (and not after)', async () => {
    const f = open({ view: null });
    const grid = f.element.byClass('fgrid')[0];
    const kids = grid.children;
    assert.equal(kids[0].tagName, 'LABEL');
    assert.equal(kids[1], f.errorP(), 'the error is the second child: right under the Title');
    assert.equal(kids[1].classList.contains('span2'), true);
    assert.equal(f.errorP().id !== '', true);
    assert.equal(f.title.getAttribute('aria-describedby'), null);
    await f.save();
    assert.equal(f.title.getAttribute('aria-describedby'), f.errorP().id);
    assert.equal(f.title.getAttribute('aria-invalid'), 'true');
    f.title.value = 'x';
    f.title.fire('input');
    assert.equal(f.title.getAttribute('aria-describedby'), null);
    assert.equal(f.title.getAttribute('aria-invalid'), null);
  });

  test('an item without a color shows "Theme color" until the user picks one; any pick, even the shown purple, is written; an untouched color is never written', async () => {
    const note = (f) => f.element.byClass('task-color-note')[0];
    const f = open({ view: null });
    assert.equal(note(f).textContent, W.themeColor);
    assert.equal(note(f).hidden, false);
    assert.equal(f.color.getAttribute('aria-describedby'), note(f).id);
    f.title.value = 'T';
    await f.save();
    assert.equal(Object.hasOwn(f.saves[0].fields, 'color'), false, 'untouched: no color');
    f.handle.close('x');
    await microtasks();
    // a deliberate pick of the very color the input shows
    const g = open({ view: null });
    g.title.value = 'T';
    const shown = g.color.value;
    g.color.value = shown;
    g.color.fire('input');
    assert.equal(note(g).hidden, true, 'a pick ends the caption');
    assert.equal(g.color.getAttribute('aria-describedby'), null);
    await g.save();
    assert.equal(g.saves[0].fields.color, shown, 'written although equal to the shown value');
    g.handle.close('x');
    await microtasks();
    // an edit of a task with no color: the same
    const h = open({ list: [raw('a')] });
    assert.equal(note(h).hidden, false);
    h.color.value = h.color.value;
    h.color.fire('change');
    await h.save();
    assert.deepEqual({ ...h.saves[0].fields }, { color: h.color.value });
    h.handle.close('x');
    await microtasks();
    // a task that has a color: no caption, and touching it back to the same value writes nothing
    const k = open({ list: [raw('a', { color: '#112233' })] });
    assert.equal(note(k).hidden, true);
    k.color.fire('input');
    await k.save();
    assert.equal(k.saves.length, 0, 'nothing changed: closed with no save');
    assert.equal(k.rec.closed, 'unchanged');
  });

  test('Save as new carries a color the user picked for an item without one', async () => {
    const { f } = await (async () => {
      const g = open({ list: [raw('a')], save: (req) => (g?.saves.length === 1 ? { status: 'missing', fileIds: [] } : { status: 'written', id: 't_new', json: '{}', ctx: {}, fileIds: [] }) });
      g.title.value = 'Draft';
      g.color.fire('input');
      await g.save();
      return { f: g };
    })();
    await f.dialogs.opened[1].click('new');
    assert.equal(f.saves[1].mode, 'new');
    assert.equal(f.saves[1].fields.color, f.color.value);
  });

  test('while file storage is down the reason is on the page (the hint is shown); with files up it is hidden', async () => {
    const down = open({ list: [raw('a')], state: { ...READY, files: 'unavailable' } });
    // Changes on purpose in v1.4.1: Remind me has its own `p.hint-line`, so the files' hint is found by its id
    const hint = down.element.find((n) => n.id.startsWith('task-files-hint-'))[0];
    assert.equal(hint.hidden, false);
    assert.equal(hint.textContent, WORDS.filesDown);
    assert.equal(down.btn(W.addFiles).getAttribute('aria-describedby'), hint.id);
    down.handle.close('x');
    await microtasks();
    const up = open({ list: [raw('a')] });
    assert.equal(up.element.find((n) => n.id.startsWith('task-files-hint-'))[0].hidden, true);
  });

  test('view mode has no Markdown hint beside the description (the field can\'t be typed in)', () => {
    const f = open({ reason: WORDS.inline });
    assert.equal(f.element.textContent.includes(W.markdown), false);
    f.handle.close('x');
    const g = open({});
    assert.equal(g.element.textContent.includes(W.markdown), true);
  });
});

describe('view mode', () => {
  test('every reason opens View task read-only: the reason first, describedby, no Save, no file buttons, a Close action, an empty note, no key saves', async () => {
    const f = open({ list: [raw('a', { iconId: 'f_icon1', attachments: [{ id: 'f_att1', name: 'doc.txt', type: 'text/plain' }] })], reason: WORDS.repeatedEdit, records: { f_icon1: { id: 'f_icon1', name: 'i.png' }, f_att1: { id: 'f_att1', name: 'doc.txt' } } });
    assert.equal(f.rec.opts.title, W.viewTitle);
    assert.equal(f.rec.opts.note, '');
    assert.equal(f.rec.opts.initialFocus, 'title');
    assert.deepEqual(f.rec.opts.actions.map((a) => [a.label, a.value]), [[W.close, 'close']]);
    const p = f.element.byClass('task-reason')[0];
    assert.equal(p.textContent, WORDS.repeatedEdit);
    assert.equal(f.element.getAttribute('aria-describedby'), p.id);
    assert.equal(f.title.readOnly, true);
    assert.equal(f.date.readOnly, true);
    assert.equal(f.desc.readOnly, true);
    assert.equal(f.color.disabled, true);
    for (const label of [W.upload, W.removeIcon, W.keepIcon, W.addFiles, '✕', '↶']) assert.equal(f.btn(label), null, label);
    assert.equal(f.inputs('file').length, 0);
    assert.equal(f.rec.buttons.has('save'), false);
    assert.equal(taskDialogState().open, 'view');
    f.title.value = 'typed';
    f.title.key('Enter');
    f.element.key('Enter', { ctrlKey: true });
    await microtasks();
    assert.equal(f.saves.length, 0);
    await f.rec.opts.onAction('save', f.handle);
    assert.equal(f.saves.length, 0, 'a forced save action does nothing');
    const rows = f.rows();
    assert.equal(rows.length, 1);
    await microtasks();
    const pill = rows[0].children[0];
    assert.equal(pill.tagName, 'A', 'a stored attachment is a download pill');
    assert.equal(pill.href, 'blob:download-f_att1');
    assert.equal(pill.download, 'doc.txt');
    assert.equal(rows[0].children.length, 1, 'no ✕ in a read-only dialog');
  });

  test('an inline entry shows its name only, an inline icon shows the placeholder, and no data URL reaches the page', async () => {
    const dataURL = 'data:text/plain;base64,SEVMTE8=';
    const f = open({
      list: [raw('a', { iconDataURL: 'data:image/png;base64,AAAA', attachments: [{ name: 'inl.txt', type: 'text/plain', dataURL }] })], reason: WORDS.inline,
    });
    await microtasks();
    const row = f.rows()[0];
    assert.equal(row.children[0].tagName, 'SPAN');
    assert.equal(row.children[0].textContent, 'inl.txt');
    const everything = f.element.find(() => true);
    for (const n of everything) {
      for (const [k, v] of n.attrs) assert.equal(v.includes('data:'), false, `${n.tagName} ${k}`);
      assert.equal(String(n.src).includes('data:'), false);
    }
    assert.equal(f.element.byClass('task-icon')[0].src, 'img/placeholder.png');
    assert.equal(f.element.byClass('task-icon-caption')[0].textContent, W.iconNotShown, 'the placeholder is not the task\'s icon: the caption says so');
    assert.equal(f.element.textContent.includes('SEVMTE8'), false);
  });
});

describe('the rows come from the model: no stored string reaches text, an attribute or an id', () => {
  test('a reference whose name is an object and whose id is "javascript:x" shows the default name and (unavailable); no data- attribute or text holds the source\'s JSON', async () => {
    const f = open({ list: [raw('a', { attachments: [{ id: 'javascript:x', name: { toString: 'x' }, type: 5 }] })] });
    await microtasks();
    const row = f.rows()[0];
    assert.equal(row.children[0].textContent, `${WORDS.fileName} ${WORDS.unavailable}`);
    assert.equal(row.children[0].tagName, 'SPAN', 'no link');
    const remove = f.btnByLabel(W.removeFile(WORDS.fileName));
    assert.notEqual(remove, null);
    const json = f.store.itemJSON(0);
    for (const n of f.element.find(() => true)) {
      for (const [k, v] of n.attrs) {
        assert.equal(k.startsWith('data-'), false, k);
        assert.equal(v.includes('javascript:x'), false, `${k} holds the stored id`);
        assert.equal(v.includes(json), false);
      }
      assert.equal(n.textContent.includes('javascript:x') && n.children.length === 0, false);
    }
    // the removal still names the stored id in the request, and only there
    remove.click();
    f.title.value = 'x';
    await f.save();
    assert.deepEqual(f.saves[0].removeIds, ['javascript:x']);
  });

  test('ids of the dialog come from a counter: two dialogs never share one, and none holds a stored string', async () => {
    const f = open({ list: [raw('t_secret')], reason: 'why' });
    const ids = f.element.find((n) => n.id !== '').map((n) => n.id);
    assert.ok(ids.length >= 3);
    for (const id of ids) assert.equal(id.includes('secret'), false);
    f.handle.close('x');
    await microtasks();
    const g = open({ list: [raw('t_secret')], reason: 'why' });
    const ids2 = g.element.find((n) => n.id !== '').map((n) => n.id);
    assert.equal(ids2.some((id) => ids.includes(id)), false);
  });
});

describe('icon and attachments: staged until Save', () => {
  const records = {
    f_icon1: { id: 'f_icon1', name: 'icon.png', type: 'image/png' },
    f_one1: { id: 'f_one1', name: 'one.txt', type: 'text/plain' },
    f_two2: { id: 'f_two2', name: 'two.txt', type: 'text/plain' },
  };
  const world = () => [raw('a', { iconId: 'f_icon1', attachments: [{ id: 'f_one1', name: 'one.txt', type: 'text/plain' }, { id: 'f_two2', name: 'two.txt', type: 'text/plain' }] })];

  test('the stored icon is shown rasterized with Current icon; Remove icon becomes Keep icon and back; Upload stages a file that replaces it and un-stages a removal', async () => {
    const f = open({ list: world(), records });
    await microtasks();
    const img = f.element.byClass('task-icon')[0];
    assert.equal(img.src, 'blob:display-f_icon1');
    assert.deepEqual(f.cache.displays.filter((d) => d.id === 'f_icon1').map((d) => d.rasterize), [true]);
    const cap = f.element.byClass('task-icon-caption')[0];
    assert.equal(cap.textContent, W.currentIcon);
    f.btn(W.removeIcon).click();
    assert.equal(cap.textContent, W.noIcon);
    assert.equal(img.src, 'img/placeholder.png');
    assert.notEqual(f.btn(W.keepIcon), null);
    f.btn(W.upload).click();
    assert.equal(f.iconInput().clicks, 1, 'Upload… opens the hidden chooser');
    const pic = file('new.svg', 'image/svg+xml');
    pick(f.iconInput(), [pic]);
    await microtasks();
    assert.equal(cap.textContent, 'new.svg', 'the staged name');
    assert.equal(f.btn(W.removeIcon) !== null && f.btn(W.keepIcon) === null, true, 'staging un-stages the removal');
    assert.equal(img.src.startsWith('blob:display-f_'), true);
    f.title.value = 'x';
    await f.save();
    assert.equal(f.saves[0].files.icon, pic);
    assert.equal(f.saves[0].fields.iconId, undefined);
  });

  test('the icon chooser input is reset after a pick, so the same file can be picked twice (a browser fires no change for an identical selection)', async () => {
    const f = open({ list: [raw('a')] });
    await microtasks();
    const pic = file('same.png', 'image/png');
    pick(f.iconInput(), [pic]);
    assert.equal(f.iconInput().files.length, 0, 'reset right after the pick');
    assert.equal(f.element.byClass('task-icon-caption')[0].textContent, 'same.png');
    f.btn(W.removeIcon).click(); // drops the staged file
    assert.equal(f.element.byClass('task-icon-caption')[0].textContent, W.noIcon);
    pick(f.iconInput(), [pic]);
    assert.equal(f.iconInput().files.length, 0);
    assert.equal(f.element.byClass('task-icon-caption')[0].textContent, 'same.png', 'the same file staged again');
    f.title.value = 'x';
    await f.save();
    assert.equal(f.saves[0].files.icon, pic);
  });

  test('a removal ✕ on a stored row is refused while an attempt runs: the row and the request keep the state the attempt has', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const ref = (id, name) => ({ id, name, type: 'text/plain' });
    const f = open({
      list: [raw('a', { attachments: [ref('f_one1', 'one.txt'), ref('f_two2', 'two.txt')] })],
      records: { f_one1: { id: 'f_one1', name: 'one.txt' }, f_two2: { id: 'f_two2', name: 'two.txt' } },
      save: async () => { await gate; return { status: 'failed', cause: 'full', ctx: {}, fileIds: [] }; },
    });
    await microtasks();
    f.btnByLabel(W.removeFile('one.txt')).click();
    f.title.value = 'x';
    const attempt = f.save();
    assert.deepEqual(f.saves[0].removeIds, ['f_one1']);
    f.btnByLabel(W.removeFile('two.txt')).click(); // busy: refused
    f.btnByLabel(W.keepFile('one.txt')).click(); // busy: refused
    const rows = f.rows();
    assert.deepEqual(rows.map((r) => r.classList.contains('removing')), [true, false], 'the rows show what the request has');
    release();
    await attempt;
    f.btnByLabel(W.removeFile('two.txt')).click(); // free again
    assert.deepEqual(rows.map((r) => r.classList.contains('removing')), [true, true]);
  });

  test('Remove icon on a staged file only drops it (the stored icon is back); Keep icon takes a removal back; a removal is sent as \'remove\'', async () => {
    const f = open({ list: world(), records });
    await microtasks();
    pick(f.iconInput(), [file('a.png', 'image/png')]);
    f.btn(W.removeIcon).click();
    assert.equal(f.element.byClass('task-icon-caption')[0].textContent, W.currentIcon, 'the stored icon again');
    f.btn(W.removeIcon).click();
    f.btn(W.keepIcon).click();
    f.title.value = 'x';
    await f.save();
    assert.equal(f.saves[0].files.icon, null, 'kept: nothing sent');
    f.handle.close('x');
    await microtasks();
    const g = open({ list: world(), records });
    g.btn(W.removeIcon).click();
    g.desc.value = 'd';
    await g.save();
    assert.equal(g.saves[0].files.icon, 'remove');
  });

  test('a task without an icon has no Remove icon; No icon is the caption and the placeholder the picture', async () => {
    const f = open({ list: [raw('a')] });
    assert.equal(f.element.byClass('task-icon-caption')[0].textContent, W.noIcon);
    assert.equal(f.btn(W.removeIcon).hidden, true);
    pick(f.iconInput(), [file('a.png', 'image/png')]);
    assert.equal(f.btn(W.removeIcon).hidden, false);
  });

  test('a stored attachment row is a download pill with ✕; a removal is marked (class removing, the words removed on Save, ↶ and Keep) and sent by id; Keep takes it back', async () => {
    const f = open({ list: world(), records });
    await microtasks();
    const rows = f.rows();
    assert.equal(rows.length, 2);
    assert.equal(rows[0].children[0].href, 'blob:download-f_one1');
    assert.equal(rows[0].children[0].download, 'one.txt');
    const x = f.btnByLabel(W.removeFile('one.txt'));
    assert.equal(x.textContent, '✕');
    x.click();
    assert.equal(rows[0].classList.contains('removing'), true);
    assert.equal(rows[0].byClass('task-file-note')[0].textContent, W.removedOnSave);
    assert.equal(rows[0].byClass('task-file-note')[0].hidden, false);
    assert.equal(x.textContent, '↶');
    assert.equal(x.getAttribute('aria-label'), W.keepFile('one.txt'));
    f.btnByLabel(W.removeFile('two.txt')).click();
    x.click();
    assert.equal(rows[0].classList.contains('removing'), false);
    f.title.value = 'x';
    await f.save();
    assert.deepEqual(f.saves[0].removeIds, ['f_two2'], 'only the marked row, by id');
  });

  test('✕ on a staged row moves the focus to the next row\'s button, else the previous row\'s, else Add files…', async () => {
    const f = open({ list: [raw('a')] });
    await microtasks();
    pick(f.filesInput(), [file('a.txt'), file('b.txt'), file('c.txt')]);
    f.btnByLabel(W.removeFile('b.txt')).click();
    assert.equal(f.doc.activeElement, f.btnByLabel(W.removeFile('c.txt')), 'the next row');
    f.btnByLabel(W.removeFile('c.txt')).click();
    assert.equal(f.doc.activeElement, f.btnByLabel(W.removeFile('a.txt')), 'no next row: the previous');
    f.btnByLabel(W.removeFile('a.txt')).click();
    assert.equal(f.doc.activeElement, f.btn(W.addFiles), 'no row left: Add files…');
    // beside a stored row the focus goes to that row's button
    f.handle.close('x');
    await microtasks();
    const g = open({ list: [raw('a', { attachments: [{ id: 'f_one1', name: 'one.txt', type: 'text/plain' }] })], records: { f_one1: { id: 'f_one1', name: 'one.txt' } } });
    await microtasks();
    pick(g.filesInput(), [file('n.txt')]);
    g.btnByLabel(W.removeFile('n.txt')).click();
    assert.equal(g.doc.activeElement, g.btnByLabel(W.removeFile('one.txt')));
  });

  test('rows that share a file id show one state: marking one marks every row with that id (the store removes every reference with it), keeping one keeps them all', async () => {
    const ref = (id, name) => ({ id, name, type: 'text/plain' });
    const f = open({
      list: [raw('a', { attachments: [ref('f_dup1', 'one.txt'), ref('f_dup1', 'copy.txt'), ref('f_solo', 'solo.txt')] })],
      records: { f_dup1: { id: 'f_dup1', name: 'one.txt' }, f_solo: { id: 'f_solo', name: 'solo.txt' } },
    });
    await microtasks();
    const rows = f.rows();
    const marked = () => rows.map((r) => r.classList.contains('removing'));
    f.btnByLabel(W.removeFile('one.txt')).click();
    assert.deepEqual(marked(), [true, true, false], 'both rows of the shared id, not the other file');
    assert.equal(rows[1].byClass('task-file-note')[0].hidden, false, 'the note shows on the second row too');
    assert.equal(f.btnByLabel(W.keepFile('copy.txt')).textContent, '↶');
    f.btnByLabel(W.keepFile('copy.txt')).click();
    assert.deepEqual(marked(), [false, false, false], 'Keep on the other row takes both back');
    assert.equal(rows[0].byClass('task-file-note')[0].hidden, true);
    f.btnByLabel(W.removeFile('copy.txt')).click();
    assert.deepEqual(marked(), [true, true, false]);
    f.title.value = 'x';
    await f.save();
    assert.deepEqual(f.saves[0].removeIds, ['f_dup1'], 'the id is sent once');
  });

  test('Add files… stages the picked files in order with name, size and new; ✕ drops one; the chooser input is reset; the request holds the files, never a preview key', async () => {
    const f = open({ list: world(), records });
    await microtasks();
    f.btn(W.addFiles).click();
    assert.equal(f.filesInput().clicks, 1);
    const a = file('a.txt', 'text/plain', 'x'.repeat(2048));
    const b = file('b.bin', '', 'yy');
    pick(f.filesInput(), [a, b]);
    assert.equal(f.filesInput().files.length, 0, 'the input is reset so the same file can be chosen again');
    const rows = f.rows();
    assert.equal(rows.length, 4);
    assert.equal(rows[2].byClass('task-file-name')[0].textContent, 'a.txt');
    assert.equal(rows[2].byClass('task-file-size')[0].textContent, '2 KB');
    assert.equal(rows[2].byClass('task-file-badge')[0].textContent, W.newBadge);
    assert.equal(rows[3].byClass('task-file-size')[0].textContent, '2 B');
    assert.equal(rows[2].find((n) => n.tagName === 'A').length, 0, 'a staged file has no link');
    f.btnByLabel(W.removeFile('b.bin')).click();
    assert.equal(f.rows().length, 3);
    pick(f.filesInput(), [file('c.txt')]);
    f.title.value = 'x';
    const keys = f.cache.asked.filter((id) => !(id in records));
    assert.equal(keys.length, 3, 'a preview key per staged file');
    await f.save();
    const request = f.saves[0];
    assert.equal(request.files.attachments.length, 2);
    assert.equal(request.files.attachments[0], a);
    assert.equal(request.files.attachments[1].name, 'c.txt');
    const text = JSON.stringify(request);
    for (const key of keys) assert.equal(text.includes(key), false, 'no preview key in the request');
  });

  test('while file storage is down Upload… and Add files… are aria-disabled with the words, a forced click opens no chooser, and a removal still saves', async () => {
    const down = { ...READY, files: 'unavailable' };
    const f = open({ list: world(), state: down, records });
    for (const label of [W.upload, W.addFiles]) {
      const b = f.btn(label);
      assert.equal(b.getAttribute('aria-disabled'), 'true');
      assert.equal(b.title, WORDS.filesDown);
      const hint = f.element.find((n) => n.id === b.getAttribute('aria-describedby'))[0];
      assert.equal(hint.textContent, WORDS.filesDown);
      b.click();
    }
    assert.equal(f.iconInput().clicks + f.filesInput().clicks, 0);
    assert.notEqual(f.btnByLabel(W.removeFile('one.txt')), null, 'rows are removable');
    assert.equal(f.rows()[0].children[0].tagName, 'SPAN', 'without file storage the pill is (unavailable)');
    f.btnByLabel(W.removeFile('one.txt')).click();
    await f.save();
    assert.deepEqual(f.saves[0].removeIds, ['f_one1']);
  });

  test('the dialog\'s scope closes when its result settles, in every way it can settle, and not before', async () => {
    const f = open({ list: world(), records });
    await microtasks();
    assert.equal(f.cache.scopes.length, 1);
    assert.equal(f.cache.scopes[0].closed, false);
    f.title.value = 'x';
    await f.save();
    await microtasks();
    assert.equal(f.cache.scopes[0].closed, true, 'closed after a written save');
    const g = open({ list: world(), records });
    g.rec.buttons.get('cancel').fire('click');
    g.rec.click('cancel');
    await microtasks();
    assert.equal(g.cache.scopes[0].closed, true, 'closed after Cancel');
    const h = open({ list: world(), records });
    h.rec.dismiss();
    await microtasks();
    assert.equal(h.cache.scopes[0].closed, true, 'closed after Esc');
  });
});

describe('the question: a task another tab deleted', () => {
  const missing = { status: 'missing', ctx: {}, fileIds: ['f_dead1'] };

  async function toQuestion(extra = {}) {
    const f = open({ list: [raw('a', { createdAt: 5, unknownThing: { keep: true } })], save: (req, gates) => (f?.saves.length === 1 ? missing : extra.second?.(req, gates) ?? { status: 'written', id: 't_new', json: '{}', ctx: {}, fileIds: [] }), ...extra.open });
    f.title.value = 'Draft title';
    if (extra.stage !== undefined) extra.stage(f);
    const staged = file('keep.txt');
    pick(f.filesInput(), [staged]);
    await f.save();
    return { f, staged, question: f.dialogs.opened[1] };
  }

  test('missing clears the flag and busy first, then asks: Save as new (primary, closes false) and Discard (danger); the draft is kept', async () => {
    const { f, question } = await toQuestion();
    assert.deepEqual(f.rec.busyLog, [true, false], 'busy was turned off before the question');
    assert.equal(f.rec.buttons.get('save').textContent, W.save);
    assert.deepEqual({ ...taskDialogState() }, { open: 'edit', saving: false });
    assert.equal(question.opts.title, W.questionTitle);
    assert.equal(question.opts.content, W.questionText);
    assert.deepEqual(question.opts.actions.map((a) => [a.label, a.value, a.kind, a.closes]), [[W.saveAsNew, 'new', 'primary', false], [W.discard, 'discard', 'danger', undefined]]);
    assert.equal(f.title.value, 'Draft title');
  });

  test('Discard closes both and calls nothing more; Esc or ✕ on the question return to the draft (Save works), and a second Save asks again', async () => {
    const { f, question } = await toQuestion({ second: () => ({ status: 'missing', fileIds: [] }) });
    question.dismiss();
    await microtasks();
    assert.equal(question.closed, 'dismiss');
    assert.equal(f.rec.closed, null, 'back to the draft');
    assert.equal(taskDialogState().open, 'edit');
    await f.save();
    assert.equal(f.saves.length, 2);
    const second = f.dialogs.opened[2];
    assert.notEqual(second, undefined, 'the question again');
    second.click('discard');
    await microtasks();
    assert.equal(f.rec.closed, 'discarded');
    assert.equal(f.saves.length, 2, 'Discard calls no save');
    assert.equal(f.reports.length, 0);
  });

  test('Save as new sends from (the source\'s JSON), the changed fields, the staged files, the removals and the top place; written closes both and reports Added with undoAdd', async () => {
    const { f, staged } = await toQuestion();
    f.store.list = [raw('n1'), raw('n2')];
    const question = f.dialogs.opened[1];
    await question.click('new');
    assert.equal(f.saves.length, 2);
    const req = f.saves[1];
    assert.equal(req.mode, 'new');
    assert.equal(req.from, JSON.stringify({ ...raw('a', { createdAt: 5, unknownThing: { keep: true } }) }));
    assert.deepEqual(req.fields, { title: 'Draft title' });
    assert.deepEqual(req.files, { icon: null, attachments: [staged] });
    assert.deepEqual(req.place, { top: true });
    assert.equal(question.closed, 'saved');
    assert.equal(f.rec.closed, 'saved');
    assert.equal(f.reports.length, 1);
    assert.equal(f.reports[0][1], 'add');
    assert.equal(f.reports[0][3].name, 'undoAdd');
  });

  test('Save as new sends the stored attachments marked ✕ in removeIds (and the unmarked one is not named)', async () => {
    const ref = (id, name) => ({ id, name, type: 'text/plain' });
    const { f } = await toQuestion({
      open: {
        list: [raw('a', { attachments: [ref('f_gone1', 'gone.txt'), ref('f_keep1', 'keep.txt')] })],
        records: { f_gone1: { id: 'f_gone1', name: 'gone.txt' }, f_keep1: { id: 'f_keep1', name: 'keep.txt' } },
      },
      stage: (g) => g.btnByLabel(W.removeFile('gone.txt')).click(),
    });
    await f.dialogs.opened[1].click('new');
    assert.deepEqual(f.saves[0].removeIds, ['f_gone1'], 'the first attempt named it');
    assert.deepEqual(f.saves[1].removeIds, ['f_gone1'], 'and so does Save as new');
  });

  test('(DS2) Save as new is one Save attempt: two clicks in one tick make one save call, and Discard, ✕ and Esc do nothing until it has a result', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const { f } = await toQuestion({ second: async () => { await gate; return { status: 'written', id: 't_new', json: '{}', ctx: {}, fileIds: [] }; } });
    const question = f.dialogs.opened[1];
    const first = question.click('new');
    const second = question.click('new');
    const third = question.opts.onAction('new', question.handle); // past the buttons' own busy handling: the dialog's flag alone refuses it
    question.click('discard');
    question.dismiss();
    f.rec.dismiss();
    f.element.key('Enter', { ctrlKey: true });
    await microtasks();
    assert.equal(f.saves.length, 2, 'one call for the two clicks');
    assert.equal(second, undefined);
    assert.equal(question.busy, true);
    assert.equal(f.rec.busy, true, 'the task dialog is busy too');
    assert.equal(question.closed, null);
    assert.equal(f.rec.closed, null);
    assert.deepEqual({ ...taskDialogState() }, { open: 'edit', saving: true });
    release();
    await Promise.all([first, third]);
    assert.equal(f.rec.closed, 'saved');
    assert.equal(f.reports.length, 1);
  });

  test('a Save as new that fails or rejects closes the question and shows its text in the task dialog, the draft kept, the flag off and both busy states off', async () => {
    const { f } = await toQuestion({ second: () => ({ status: 'failed', cause: 'full', ctx: {}, fileIds: [] }) });
    const question = f.dialogs.opened[1];
    await question.click('new');
    assert.equal(question.closed, 'failed');
    assert.equal(f.rec.closed, null);
    assert.deepEqual(f.doc.toastTexts(), [WORDS.full]);
    assert.deepEqual(f.rec.busyLog, [true, false, true, false]);
    assert.deepEqual(question.busyLog, [true]);
    assert.equal(taskDialogState().saving, false);
    assert.equal(f.title.value, 'Draft title');
    await f.save();
    assert.equal(f.saves.length, 3, 'a new attempt is possible');
    const boom = new Error('planted');
    f.handle.close('x');
    await microtasks();
    const g = await toQuestion({ second: () => { throw boom; } });
    await g.question.click('new');
    assert.equal(g.question.closed, 'failed');
    assert.deepEqual(g.f.doc.toastTexts(), [WORDS.failed]);
    assert.equal(g.f.rec.closed, null);
    assert.throws(() => mock.timers.tick(1), (e) => e === boom);
  });

  test('a missing result for an id-less item is the same question, and the first request was { json }', async () => {
    const noId = { title: 'No id', due: '', description: '', completed: false };
    const doc = fakeDoc();
    const store = fakeStore([noId]);
    const dialogs = fakeDialogs(doc);
    const saves = [];
    openTaskDialog(doc, {
      store, raster: {}, report() {}, view: store.tasks().views[0], save: async (s, r) => { saves.push(r); return { status: 'missing', fileIds: [] }; },
      dialogs: { openDialog: dialogs.openDialog, topDialog: dialogs.topDialog }, cache: fakeCache().make,
    });
    const rec = dialogs.opened[0];
    rec.element.find((n) => n.tagName === 'INPUT' && n.type === 'text')[0].value = 'Renamed';
    await rec.click('save');
    assert.deepEqual(saves[0].target, { json: JSON.stringify(noId) });
    assert.equal(dialogs.opened.length, 2);
    last = null;
    dialogs.opened[1].handle.close('x');
    rec.handle.close('x');
    await microtasks();
  });
});

// ---------- events (v1.4.0, item 12) ----------

const evRaw = (id, extra = {}) => raw(id, { kind: 'event', due: '2026-12-19', dueTime: '14:00', endTime: '16:00', location: 'Room 4', ...extra });
const ancestors = (node) => { const out = []; for (let n = node.parentNode; n !== null; n = n.parentNode) out.push(n); return out; };
/** The controls a Tab visits, in document order, by their accessible name. */
function tabOrder(f) {
  const label = (n) => {
    if (n.tagName === 'BUTTON') return n.getAttribute('aria-label') ?? n.textContent;
    if (n.getAttribute('aria-label') !== null) return n.getAttribute('aria-label');
    if (n.tagName === 'TEXTAREA') return 'description';
    const l = ancestors(n).find((a) => a.tagName === 'LABEL');
    if (l !== undefined && l.classList.contains('rem-opt')) return l.textContent; // a preset's checkbox is named by its label
    return n.getAttribute('aria-label') ?? (l === undefined ? n.type : l.children[0].textContent);
  };
  const shown = (n) => !n.hidden && !ancestors(n).some((a) => a.hidden) && !(n.type === 'file');
  return f.element.find((n) => ['INPUT', 'TEXTAREA', 'BUTTON', 'SELECT'].includes(n.tagName) && shown(n)).map(label);
}

describe('events: the segment', () => {
  test('the segment is a group named Item type with two type="button" toggles, right after the Title and its error; Title is the first control', () => {
    const f = open({ view: null });
    const grid = f.element.byClass('fgrid')[0];
    const seg = f.element.byClass('seg')[0];
    assert.equal(seg.getAttribute('role'), 'group');
    assert.equal(seg.getAttribute('aria-label'), W.kindGroup);
    assert.deepEqual(seg.children.map((b) => [b.tagName, b.type, b.textContent, b.getAttribute('aria-pressed')]), [['BUTTON', 'button', W.kindTask, 'true'], ['BUTTON', 'button', W.kindEvent, 'false']]);
    const at = grid.children.indexOf(seg);
    assert.equal(grid.children[at - 1].classList.contains('task-error'), true, 'right after the title error');
    assert.equal(grid.children[at - 2].children[1], f.title, 'which is right after the Title field');
    assert.equal(f.rec.opts.initialFocus, 'first');
    assert.equal(tabOrder(f)[0], W.title);
  });

  test('Task is pressed for a task and for an unknown kind, Event for an event', () => {
    for (const [extra, task, ev] of [[{}, 'true', 'false'], [{ kind: 'note' }, 'true', 'false'], [{ kind: 'event' }, 'false', 'true']]) {
      const f = open({ list: [raw('a', extra)] });
      assert.deepEqual([f.kindBtn(W.kindTask).getAttribute('aria-pressed'), f.kindBtn(W.kindEvent).getAttribute('aria-pressed')], [task, ev]);
      assert.equal(f.element.getAttribute('data-kind'), extra.kind === 'event' ? 'event' : 'task');
      f.handle.close('x');
    }
  });

  test('a click presses a kind; data-kind, the date caption, the colour name and aria-required follow; the other kind\'s controls are hidden, never cleared', () => {
    const f = open({ view: null });
    const dateCaption = () => f.date.parentNode.children[0].textContent;
    assert.equal(f.element.getAttribute('data-kind'), 'task');
    assert.equal(f.location.parentNode.hidden, true);
    // Changes on purpose in v1.4.1: the time row is both kinds' (a task's is `Due time (optional)`, with no `to` and no end input)
    assert.equal(f.start.parentNode.parentNode.hidden, false, 'the time row is a task\'s too');
    assert.equal(f.end.hidden, true, 'the end input is the event\'s');
    assert.equal(f.element.byClass('task-only')[0].hidden, false);
    assert.equal(f.color.getAttribute('aria-label'), W.taskColor);
    assert.equal(f.date.getAttribute('aria-required'), null);
    assert.equal(dateCaption(), W.due);
    f.location.value = 'Room 9';
    f.start.value = '09:00';
    f.kindBtn(W.kindEvent).click();
    assert.equal(f.element.getAttribute('data-kind'), 'event');
    assert.equal(f.kindBtn(W.kindEvent).getAttribute('aria-pressed'), 'true');
    assert.equal(f.kindBtn(W.kindTask).getAttribute('aria-pressed'), 'false');
    assert.equal(f.location.parentNode.hidden, false);
    assert.equal(f.start.parentNode.parentNode.hidden, false);
    assert.equal(f.end.hidden, false);
    assert.equal(f.element.byClass('task-only')[0].hidden, true);
    assert.equal(f.color.getAttribute('aria-label'), W.eventColor);
    assert.equal(f.date.getAttribute('aria-required'), 'true');
    assert.equal(dateCaption(), W.eventDate);
    assert.equal(f.location.value, 'Room 9', 'nothing was cleared');
    f.kindBtn(W.kindTask).click();
    assert.equal(f.location.parentNode.hidden, true);
    assert.equal(f.location.value, 'Room 9');
    assert.equal(f.start.value, '09:00');
    assert.equal(f.date.getAttribute('aria-required'), null);
  });

  test('the dialog\'s heading and its title option follow the pressed kind, in every mode', () => {
    const n = open({ view: null });
    assert.equal(n.rec.opts.title, W.newTitle);
    assert.equal(n.heading.textContent, W.newTitle);
    n.kindBtn(W.kindEvent).click();
    assert.equal(n.heading.textContent, W.newEventTitle);
    n.kindBtn(W.kindTask).click();
    assert.equal(n.heading.textContent, W.newTitle);
    n.handle.close('x');
    const e = open({ list: [evRaw('a')] });
    assert.equal(e.rec.opts.title, W.editEventTitle);
    assert.equal(e.heading.textContent, W.editEventTitle);
    e.kindBtn(W.kindTask).click();
    assert.equal(e.heading.textContent, W.editTitle);
    e.handle.close('x');
    const v = open({ list: [evRaw('a')], reason: 'no' });
    assert.equal(v.rec.opts.title, W.viewEventTitle);
    const vt = (v.handle.close('x'), open({ list: [raw('a')], reason: 'no' }));
    assert.equal(vt.rec.opts.title, W.viewTitle);
  });

  test('in view mode both toggles are disabled with the view\'s reason; Location and both times are read-only like Title and the date; clicking changes nothing', () => {
    const f = open({ list: [evRaw('a')], reason: 'Not here.' });
    for (const name of [W.kindTask, W.kindEvent]) {
      assert.equal(f.kindBtn(name).disabled, true);
      assert.equal(f.kindBtn(name).title, 'Not here.');
    }
    assert.deepEqual([f.title, f.location, f.date, f.start, f.end].map((c) => c.readOnly), [true, true, true, true, true]);
    f.kindBtn(W.kindTask).click();
    assert.equal(f.element.getAttribute('data-kind'), 'event', 'no listener in view mode');
    assert.equal(f.kindBtn(W.kindEvent).getAttribute('aria-pressed'), 'true');
  });

  // Changes on purpose in v1.4.1 (item 9): Remind me (the presets, the ×s, the amount, the unit, ＋ Add) sits between the time row and Color
  // Changes on purpose in v1.4.4 (item 9): + Save current follows Color (and, for a task, the Icon field's, before Upload…)
  test('the tab order of an event is Title, Task, Event, Location, date, start, end, the presets, the ×s, amount, unit, ＋ Add, Color, then the description and the files', () => {
    const f = open({ list: [evRaw('a')] });
    const order = tabOrder(f);
    assert.deepEqual(order.slice(0, 7), [W.title, W.kindTask, W.kindEvent, W.location, W.eventDate, W.startTime, W.endTime]);
    assert.deepEqual(order.slice(7, 12), [leadLabel(1440), leadLabel(60), W.customAmount, W.customUnit, W.addLead], 'the presets, then the custom row (no chips)');
    assert.deepEqual(order.slice(12), [W.eventColor, TILE_WORDS.saveCurrentColor, 'description', W.addFiles, W.cancel, W.save], 'then Color, the description, the files and the buttons (the icon controls are hidden)');
    assert.equal(order.includes(W.upload), false, 'the Icon field is hidden for an event');
  });

  test('the tab order of a task is Title, Task, Event, date, Due time, the presets, the ×s, amount, unit, ＋ Add, Color, Upload…, (Remove icon), Description, Add files…, Cancel, Save', () => {
    const f = open({ list: [raw('a', { due: '2026-12-19', dueTime: '14:00', reminders: [5, 60, 1440, 2880], iconId: 'f_ic' })], records: { f_ic: { id: 'f_ic', blob: new Blob(['x']), name: 'i.png', type: 'image/png' } } });
    assert.deepEqual(tabOrder(f), [
      W.title, W.kindTask, W.kindEvent, W.due, W.dueTimeLabel, leadLabel(1440), leadLabel(60), W.removeLead(leadLabel(5)), W.removeLead(leadLabel(2880)), W.customAmount, W.customUnit, W.addLead,
      W.taskColor, TILE_WORDS.saveCurrentColor, TILE_WORDS.saveCurrentIcon, W.upload, W.removeIcon, 'description', W.addFiles, W.cancel, W.save,
    ]);
  });

  test('the time row is a group named by its caption (Starts at for an event, Due time (optional) for a task), after the date and its error; each error p is a sibling, outside every label', () => {
    const f = open({ view: null });
    const grid = f.element.byClass('fgrid')[0];
    const group = f.start.parentNode.parentNode;
    assert.equal(group.getAttribute('role'), 'group');
    const caption = f.element.find((n) => n.id === group.getAttribute('aria-labelledby'))[0];
    // Changes on purpose in v1.4.1: a task's time row is `Due time (optional)` with one input named `Due time`; `to` and the end input are the event's
    assert.equal(caption.textContent, W.dueTimeCaption);
    assert.equal(f.start.getAttribute('aria-label'), W.dueTimeLabel);
    const to = group.find((n) => n.tagName === 'SPAN' && n.textContent === W.to);
    assert.equal(to.length, 1);
    assert.deepEqual([to[0].hidden, f.end.hidden], [true, true]);
    f.kindBtn(W.kindEvent).click();
    assert.equal(caption.textContent, W.startsAt);
    assert.equal(f.start.getAttribute('aria-label'), W.startTime);
    assert.equal(f.end.getAttribute('aria-label'), W.endTime);
    assert.deepEqual([to[0].hidden, f.end.hidden], [false, false]);
    f.kindBtn(W.kindTask).click();
    assert.equal(caption.textContent, W.dueTimeCaption);
    const kids = grid.children;
    const date = kids.findIndex((k) => k.children.includes(f.date));
    assert.equal(kids[date + 1], f.dateError());
    assert.equal(kids[date + 2], group);
    assert.equal(kids[date + 3], f.timeError());
    assert.equal(kids[date + 4], f.element.find((n) => n.id.startsWith('task-rem-label-'))[0].parentNode, 'Remind me is right after the time\'s error');
    for (const p of [f.errorP(), f.dateError(), f.timeError()]) {
      assert.equal(ancestors(p).some((a) => a.tagName === 'LABEL'), false, 'never inside a label');
      assert.equal(p.getAttribute('role'), 'alert');
      assert.equal(p.hidden, true);
    }
  });
});

describe('events: opening New from ＋ Event', () => {
  test('kind event and today open New with Event pressed, the heading New event and the date set; no time is prefilled', () => {
    const f = open({ view: null, kind: 'event', today: '2026-12-19' });
    assert.equal(f.rec.opts.title, W.newEventTitle);
    assert.equal(f.heading.textContent, W.newEventTitle);
    assert.equal(f.kindBtn(W.kindEvent).getAttribute('aria-pressed'), 'true');
    assert.equal(f.element.getAttribute('data-kind'), 'event');
    assert.equal(f.date.value, '2026-12-19');
    assert.deepEqual([f.start.value, f.end.value, f.location.value], ['', '', '']);
    assert.equal(taskDialogState().open, 'new');
  });

  test('the snapshot is taken before the prefill: Save sends kind, title and due and nothing else (no empty optional field)', async () => {
    const f = open({ view: null, kind: 'event', today: '2026-12-19' });
    f.title.value = ' Team sync ';
    await f.save();
    assert.equal(f.saves.length, 1);
    assert.deepEqual(f.saves[0], {
      mode: 'new', from: null, fields: { title: 'Team sync', kind: 'event', due: '2026-12-19' }, removeIds: [], files: { icon: null, attachments: [] }, place: { top: true },
    });
    assert.equal(f.rec.closed, 'saved');
    assert.equal(f.reports[0][1], 'add');
  });

  test('a new event with everything sends the times as HH:MM and the location trimmed', async () => {
    const f = open({ view: null, kind: 'event', today: '2026-12-19' });
    f.title.value = 'Dinner';
    f.location.value = '  The Diner ';
    f.start.value = '18:00';
    f.end.value = '19:30:15'; // a value with seconds is cut to HH:MM
    await f.save();
    assert.deepEqual(f.saves[0].fields, { title: 'Dinner', kind: 'event', due: '2026-12-19', dueTime: '18:00', endTime: '19:30', location: 'The Diner' });
  });

  // Changes on purpose in v1.4.1: the one time input is `dueTime` for both kinds, so the start typed while Event was pressed is the task's due time; the location and the end stay unsent
  test('a New dialog with no kind is a task: no kind and no event field is sent; a task switched to Event and back sends only the shared time', async () => {
    const f = open({ view: null });
    assert.equal(f.element.getAttribute('data-kind'), 'task');
    f.title.value = 'Plain';
    f.kindBtn(W.kindEvent).click();
    f.location.value = 'Nowhere';
    f.start.value = '10:00';
    f.end.value = '11:00';
    f.kindBtn(W.kindTask).click();
    f.date.value = '2026-12-19';
    await f.save();
    assert.deepEqual(f.saves[0].fields, { title: 'Plain', due: '2026-12-19', dueTime: '10:00' });
  });

  test('kind with a view, an unknown kind or a non-string today is a TypeError that names the function and no value', () => {
    const base = { store: fakeStore([raw('a')]), raster: {}, report() {} };
    const doc = fakeDoc();
    const v = base.store.tasks().views[0];
    for (const [opts, re] of [[{ ...base, kind: 'note' }, /kind must be task or event/], [{ ...base, kind: 'event', view: v }, /kind needs a New dialog/], [{ ...base, today: 5 }, /today must be a date string/]]) {
      assert.throws(() => openTaskDialog(doc, opts), (e) => e instanceof TypeError && /^openTaskDialog: /.test(e.message) && re.test(e.message));
    }
    assert.equal(taskDialogState().open, null);
  });
});

describe('events: the Save errors', () => {
  test('an event with no date says so under the date: no save, aria-invalid, aria-describedby, the focus on the date; typing in the date clears it', async () => {
    const f = open({ view: null, kind: 'event', today: '2026-12-19' });
    f.title.value = 'Team sync';
    f.date.value = '';
    await f.save();
    assert.equal(f.saves.length, 0);
    assert.equal(f.dateError().textContent, W.dateNeeded);
    assert.equal(f.dateError().hidden, false);
    assert.equal(f.date.getAttribute('aria-invalid'), 'true');
    assert.equal(f.date.getAttribute('aria-describedby'), f.dateError().id);
    assert.equal(f.doc.activeElement, f.date);
    assert.equal(f.rec.busy, false);
    assert.equal(f.errorP().hidden, true, 'the title was fine');
    f.date.value = '2026-12-20';
    f.date.fire('input');
    assert.equal(f.dateError().hidden, true);
    assert.equal(f.date.getAttribute('aria-invalid'), null);
    assert.equal(f.date.getAttribute('aria-describedby'), null);
    await f.save();
    assert.equal(f.saves.length, 1);
  });

  test('a new end with no start says Add a start time under the time row: no save, the focus on the start, either time input clears it', async () => {
    const f = open({ view: null, kind: 'event', today: '2026-12-19' });
    f.title.value = 'Team sync';
    f.end.value = '16:00';
    await f.save();
    assert.equal(f.saves.length, 0);
    assert.equal(f.timeError().textContent, W.startNeeded);
    assert.equal(f.timeError().hidden, false);
    assert.equal(f.start.getAttribute('aria-invalid'), 'true');
    assert.equal(f.start.getAttribute('aria-describedby'), f.timeError().id);
    assert.equal(f.doc.activeElement, f.start);
    f.end.value = '';
    f.end.fire('input');
    assert.equal(f.timeError().hidden, true);
    assert.equal(f.start.getAttribute('aria-invalid'), null);
    await f.save();
    assert.equal(f.saves.length, 1);
  });

  test('the title and date errors show together and the focus goes to the title; the title wording follows the kind', async () => {
    const f = open({ view: null, kind: 'event', today: '2026-12-19' });
    f.date.value = '';
    f.title.value = '  ';
    await f.save();
    assert.equal(f.saves.length, 0);
    assert.equal(f.errorP().textContent, W.eventTitleNeeded);
    assert.equal(f.dateError().textContent, W.dateNeeded);
    assert.equal(f.title.getAttribute('aria-invalid'), 'true');
    assert.equal(f.date.getAttribute('aria-invalid'), 'true');
    assert.equal(f.doc.activeElement, f.title);
    f.title.value = 'x';
    f.title.fire('input');
    assert.equal(f.errorP().hidden, true);
    assert.equal(f.dateError().hidden, false, 'each is cleared by its own control only');
  });

  test('switching the kind clears the errors that belong to the other kind; a task never asks for a date or a start', async () => {
    const f = open({ view: null, kind: 'event', today: '2026-12-19' });
    f.title.value = '';
    f.date.value = '';
    await f.save();
    assert.equal(f.dateError().hidden, false);
    f.kindBtn(W.kindTask).click();
    assert.deepEqual([f.errorP().hidden, f.dateError().hidden, f.timeError().hidden], [true, true, true]);
    assert.equal(f.date.getAttribute('aria-invalid'), null);
    f.title.value = 'A task';
    await f.save();
    assert.deepEqual(f.saves[0].fields, { title: 'A task' });
  });

  test('an undated stored event can be saved only with a date or as a task (D12); a stored end-only event saves a title edit and keeps its end', async () => {
    const f = open({ list: [evRaw('a', { due: '', dueTime: '09:30', endTime: '' })] });
    f.title.value = 'Renamed';
    await f.save();
    assert.equal(f.saves.length, 0, 'no date');
    assert.equal(f.dateError().textContent, W.dateNeeded);
    f.date.value = '2026-12-24';
    f.date.fire('input');
    await f.save();
    assert.deepEqual(f.saves[0].fields, { title: 'Renamed', due: '2026-12-24' });
    f.handle.close('x');
    await microtasks();
    const g = open({ list: [evRaw('a', { due: '', dueTime: '09:30', endTime: '' })] });
    g.kindBtn(W.kindTask).click();
    await g.save();
    assert.deepEqual(g.saves[0].fields, { kind: 'task' });
    g.handle.close('x');
    await microtasks();
    const h = open({ list: [evRaw('a', { dueTime: '', endTime: '09:00' })] });
    h.title.value = 'Only the title';
    await h.save();
    assert.equal(h.timeError().hidden, true, 'an untouched end with no start is not asked about');
    assert.deepEqual(h.saves[0].fields, { title: 'Only the title' });
    h.handle.close('x');
    await microtasks();
    const i = open({ list: [evRaw('a', { dueTime: '', endTime: '09:00' })] });
    i.end.value = '10:00';
    await i.save();
    assert.equal(i.saves.length, 0, 'a changed end with no start asks');
    assert.equal(i.timeError().textContent, W.startNeeded);
  });
});

describe('events: what an edit sends', () => {
  test('Edit event sends only the changed fields; an unchanged event closes with no save', async () => {
    const f = open({ list: [evRaw('a')] });
    assert.deepEqual([f.title.value, f.location.value, f.date.value, f.start.value, f.end.value], ['Task a', 'Room 4', '2026-12-19', '14:00', '16:00']);
    await f.save();
    assert.equal(f.saves.length, 0);
    assert.equal(f.rec.closed, 'unchanged');
    const g = open({ list: [evRaw('a')] });
    g.location.value = ' Room 5 ';
    g.end.value = '17:00';
    await g.save();
    assert.deepEqual(g.saves[0].fields, { endTime: '17:00', location: 'Room 5' });
    assert.equal(g.saves[0].target, 'a');
  });

  test('an untouched stored 9:30 (invalid) shows empty and is never sent; a location that only differs by spaces is not a change', async () => {
    const f = open({ list: [evRaw('a', { dueTime: '9:30', endTime: '', location: ' Hall ' })] });
    assert.equal(f.start.value, '');
    f.title.value = 'Renamed';
    await f.save();
    assert.deepEqual(f.saves[0].fields, { title: 'Renamed' });
  });

  test('event to task sends only { kind: task } and keeps location and times stored; the controls keep their values, and switching back shows them', async () => {
    const f = open({ list: [evRaw('a')] });
    f.location.value = 'Changed place';
    f.start.value = '08:00';
    f.kindBtn(W.kindTask).click();
    await f.save();
    // Changes on purpose in v1.4.1: the start shown as the task's `Due time` is sent when it changed; `location` stays hidden and unsent
    assert.deepEqual(f.saves[0].fields, { kind: 'task', dueTime: '08:00' }, 'the hidden event fields are never written');
    assert.equal(f.start.getAttribute('aria-label'), W.dueTimeLabel);
    f.handle.close('x');
    await microtasks();
    const h = open({ list: [evRaw('a')] });
    h.location.value = 'Changed place';
    h.end.value = '18:00';
    h.kindBtn(W.kindTask).click();
    await h.save();
    assert.deepEqual(h.saves[0].fields, { kind: 'task' }, 'an untouched time and the hidden end and location send nothing');
    h.handle.close('x');
    await microtasks();
    const g = open({ list: [evRaw('a')] });
    g.kindBtn(W.kindTask).click();
    g.kindBtn(W.kindEvent).click();
    assert.equal(g.location.value, 'Room 4');
    assert.equal(g.location.parentNode.hidden, false);
    await g.save();
    assert.equal(g.saves.length, 0, 'Task and back to Event is no change');
  });

  test('task to event sends kind; a task with no date needs one; a completed task becomes a dismissed event with `completed` untouched', async () => {
    const f = open({ list: [raw('a', { completed: true, completedAt: 5 })] });
    f.kindBtn(W.kindEvent).click();
    await f.save();
    assert.equal(f.saves.length, 0, 'an event needs a date');
    assert.equal(f.dateError().textContent, W.dateNeeded);
    f.date.value = '2026-12-24';
    await f.save();
    assert.deepEqual(f.saves[0].fields, { kind: 'event', due: '2026-12-24' });
    assert.equal('completed' in f.saves[0].fields, false);
    assert.equal('remove' in f.saves[0], false);
  });

  test('a kind: note item: its segment shows Task and a title edit keeps the kind (none sent), also after Event and then Task', async () => {
    const f = open({ list: [raw('a', { kind: 'note' })] });
    assert.equal(f.kindBtn(W.kindTask).getAttribute('aria-pressed'), 'true');
    f.title.value = 'Edited note';
    f.kindBtn(W.kindEvent).click();
    f.kindBtn(W.kindTask).click();
    await f.save();
    assert.deepEqual(f.saves[0].fields, { title: 'Edited note' });
  });

  test('Edit event: an icon of the stored item is neither shown nor written; a staged icon change waits while Event is pressed and is written once Task is', async () => {
    const f = open({ list: [evRaw('a', { iconId: 'f_1' })], records: { f_1: { id: 'f_1', blob: new Blob(['x']), name: 'i.png', type: 'image/png' } } });
    assert.equal(f.element.byClass('task-only')[0].hidden, true);
    f.title.value = 'Renamed';
    await f.save();
    assert.deepEqual(f.saves[0].files, { icon: null, attachments: [] });
    assert.equal('iconId' in f.saves[0].fields, false);
    f.handle.close('x');
    await microtasks();
    const g = open({ list: [evRaw('a')] });
    pick(g.iconInput(), [file('p.png', 'image/png')]);
    await g.save();
    assert.equal(g.saves.length, 0, 'a staged icon alone is not a save for an event (hidden)');
    assert.equal(g.rec.closed, 'unchanged');
    g.handle.close('x');
    await microtasks();
    const h = open({ list: [evRaw('a')] });
    pick(h.iconInput(), [file('p.png', 'image/png')]);
    h.kindBtn(W.kindTask).click();
    await h.save();
    assert.equal(h.saves[0].files.icon.name, 'p.png');
    assert.deepEqual(h.saves[0].fields, { kind: 'task' });
  });
});

describe('events: the keys', () => {
  test('Enter in Location, the date and both time inputs saves; in the description it does not; Ctrl+Enter saves from anywhere', async () => {
    for (const control of ['location', 'date', 'start', 'end']) {
      const f = open({ list: [evRaw('a')] });
      f.title.value = `By ${control}`;
      const ev = f[control].key('Enter');
      assert.equal(ev.defaultPrevented, true, control);
      await microtasks();
      assert.equal(f.saves.length, 1, control);
      f.handle.close('x');
      await microtasks();
    }
    const g = open({ list: [evRaw('a')] });
    g.title.value = 'Not by the description';
    g.desc.key('Enter');
    await microtasks();
    assert.equal(g.saves.length, 0);
    g.desc.key('Enter', { ctrlKey: true });
    await microtasks();
    assert.equal(g.saves.length, 1);
  });

  test('Enter while composing, repeating or in view mode does nothing in the new inputs', async () => {
    const f = open({ list: [evRaw('a')] });
    f.title.value = 'x';
    f.location.key('Enter', { isComposing: true });
    f.start.key('Enter', { repeat: true });
    f.end.key('Enter', { keyCode: 229 });
    await microtasks();
    assert.equal(f.saves.length, 0);
    f.handle.close('x');
    await microtasks();
    const v = open({ list: [evRaw('a')], reason: 'no' });
    v.location.key('Enter');
    await microtasks();
    assert.equal(v.saves.length, 0);
  });
});

// ---------- the due time and Remind me (v1.4.1, item 9) ----------
//
// Mutations these rows must fail on (shown once in a scratch copy, never committed; the progress Log names them): the box rebuilt on a add (the identity rows); a refused preset
// check left checked; the amount's Enter saving; `taskTimeError` on every save; the lead list sent whenever it is read (an untouched one); the × focus left on a removed
// button; a refused amount without `aria-invalid`; the preset change honoured while a Save runs; a stored list sorted or cleaned in the dialog.

/** The parts of the Remind me field of a dialog. */
function remUI(f) {
  const group = f.element.find((n) => n.id.startsWith('task-rem-label-'))[0].parentNode;
  const box = group.byClass('rem-box')[0];
  return {
    group,
    box,
    presets: box.children.filter((c) => c.tagName === 'LABEL').map((l) => l.children[0]),
    presetLabels: box.children.filter((c) => c.tagName === 'LABEL'),
    chips: () => box.children.filter((c) => c.tagName === 'SPAN' && c.classList.contains('on')),
    xs: () => box.children.filter((c) => c.tagName === 'SPAN' && c.classList.contains('on')).map((c) => c.children[0]),
    custom: box.byClass('rem-custom')[0],
    amount: group.find((n) => n.tagName === 'INPUT' && n.type === 'number')[0],
    unit: group.find((n) => n.tagName === 'SELECT')[0],
    add: group.find((n) => n.tagName === 'BUTTON' && n.textContent === W.addLead)[0],
    note: group.byClass('rem-note')[0],
    hint: group.byClass('hint-line')[0],
  };
}
const check = (cb, on) => { cb.checked = on; cb.fire('change'); };
const tryLead = (r, amount, unit = 'minutes') => { r.amount.value = amount; r.unit.value = unit; r.add.click(); };

describe('Remind me: the field', () => {
  test('a group named Remind me (pick any number) and described by the hint, after the time row and its error, for a task and an event', () => {
    for (const view of [raw('a'), evRaw('a')]) {
      const f = open({ list: [view] });
      const r = remUI(f);
      const caption = f.element.find((n) => n.id === r.group.getAttribute('aria-labelledby'))[0];
      assert.equal(caption.textContent, `${W.remindMe} ${W.remindHint}`);
      assert.equal(r.group.getAttribute('role'), 'group');
      assert.equal(r.group.classList.contains('span2'), true);
      assert.equal(r.group.getAttribute('aria-describedby'), r.hint.id);
      assert.equal(r.hint.textContent, W.remindLocked); // Changes on purpose in v1.8.2: no engine here, so the locked sentence
      assert.equal(r.group.hidden, false);
      const kids = f.element.byClass('fgrid')[0].children;
      assert.equal(kids[kids.indexOf(f.timeError()) + 1], r.group, 'right after #task-time-error');
      f.handle.close('x');
    }
  });

  test('two presets (1 day, 1 hour) as checkboxes in labels, a chip with a type="button" × per other lead time in ascending order, then the custom row', () => {
    const f = open({ list: [raw('a', { due: '2026-12-19', reminders: [5, 60, 2880, 90] })] });
    const r = remUI(f);
    assert.deepEqual(r.presetLabels.map((l) => [l.className, l.textContent, l.children[0].type]), [['rem-opt', '1 day before', 'checkbox'], ['rem-opt', '1 hour before', 'checkbox']]);
    assert.deepEqual(r.presets.map((c) => c.checked), [false, true], '1 hour is stored, 1 day is not');
    assert.deepEqual(r.chips().map((c) => c.className), ['rem-opt on', 'rem-opt on', 'rem-opt on']);
    assert.deepEqual(r.chips().map((c) => c.nodes[0].data), ['5 minutes before', '90 minutes before', '2 days before'], 'ascending, 60 is the preset');
    assert.deepEqual(r.xs().map((x) => [x.tagName, x.type, x.textContent, x.getAttribute('aria-label')]), [
      ['BUTTON', 'button', '×', 'Remove reminder: 5 minutes before'], ['BUTTON', 'button', '×', 'Remove reminder: 90 minutes before'], ['BUTTON', 'button', '×', 'Remove reminder: 2 days before'],
    ]);
    assert.deepEqual(r.box.children.map((c) => c.className), ['rem-opt', 'rem-opt', 'rem-opt on', 'rem-opt on', 'rem-opt on', 'rem-custom']);
    assert.deepEqual(r.custom.children.map((c) => c.tagName), ['SPAN', 'INPUT', 'SELECT', 'BUTTON']);
    assert.equal(r.custom.children[0].textContent, W.customLead);
    assert.deepEqual([r.amount.type, r.amount.getAttribute('min'), r.amount.getAttribute('step'), r.amount.value, r.amount.getAttribute('aria-label')], ['number', '1', '1', '30', W.customAmount]);
    assert.equal(r.unit.getAttribute('aria-label'), W.customUnit);
    assert.deepEqual(r.unit.children.map((o) => [o.value, o.textContent]), [['minutes', W.unitMinutes], ['hours', W.unitHours], ['days', W.unitDays]]);
    assert.equal(r.unit.value, 'minutes', 'minutes first');
    assert.deepEqual([r.add.type, r.add.textContent], ['button', W.addLead]);
    assert.deepEqual([r.note.getAttribute('role'), r.note.textContent], ['status', '']);
  });

  test('a stored 0 shows as a chip named At the time, a stored list of more than 10 shows in full, and an untouched stored list is never sent (a [1440, 60, 60] shows cleaned)', async () => {
    const f = open({ list: [raw('a', { due: '2026-12-19', reminders: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] })] });
    const r = remUI(f);
    assert.equal(r.chips().length, 12);
    assert.equal(r.xs()[0].getAttribute('aria-label'), 'Remove reminder: At the time');
    f.title.value = 'Renamed';
    await f.save();
    assert.deepEqual(f.saves[0].fields, { title: 'Renamed' });
    f.handle.close('x');
    await microtasks();
    const g = open({ list: [raw('a', { due: '2026-12-19', reminders: [1440, 60, 60] })] });
    assert.deepEqual(remUI(g).presets.map((c) => c.checked), [true, true]);
    assert.equal(remUI(g).chips().length, 0);
    g.title.value = 'Renamed';
    await g.save();
    assert.deepEqual(g.saves[0].fields, { title: 'Renamed' }, 'the cleaned list is not the stored one, and neither is sent');
  });

  test('FX11-5: a stored list of 20,000 lead times opens with one chip each, in ascending order, and the work is counted, not timed: the elements the array methods scan while it opens stay linear (the earlier code sorted the chip keys per entry: about n squared)', () => {
    const n = 20000;
    const many = Array.from({ length: n }, (_, i) => i * 7);
    // every element an Array.prototype scan method is given while the dialog opens (a method's `length` is an upper bound of its work; no clock is read, so a loaded machine cannot fail it; `indexOf` is left out: the fake DOM's insertBefore uses it, and a browser's does not)
    const names = ['sort', 'filter', 'includes', 'find', 'findIndex', 'some', 'every', 'slice', 'map', 'forEach', 'reduce'];
    const originals = names.map((k) => [k, Array.prototype[k]]);
    let scanned = 0;
    for (const [k, fn] of originals) {
      Object.defineProperty(Array.prototype, k, { value: function counted(...args) { scanned += this.length; return fn.apply(this, args); }, writable: true, configurable: true });
    }
    let f;
    try {
      f = open({ list: [raw('a', { due: '2026-12-19', reminders: many })] });
    } finally {
      for (const [k, fn] of originals) Object.defineProperty(Array.prototype, k, { value: fn, writable: true, configurable: true });
    }
    assert.ok(scanned <= 100 * n, `opening scanned ${scanned} array elements for ${n} entries (a linear pass is a few n; a per-entry scan is n squared, ${n * n / 2})`);
    const r = remUI(f);
    const chips = r.chips();
    const expected = many.filter((m) => m !== 60 && m !== 1440);
    assert.equal(chips.length, expected.length);
    assert.deepEqual([chips[0].nodes[0].data, chips[1].nodes[0].data, chips.at(-1).nodes[0].data], [leadLabel(0), leadLabel(7), leadLabel(expected.at(-1))]);
    assert.deepEqual(r.box.children.slice(0, 2).map((c) => c.className), ['rem-opt', 'rem-opt'], 'the presets first');
    assert.equal(r.box.children.at(-1).className, 'rem-custom', 'the custom row last');
    assert.deepEqual(r.presets.map((c) => c.checked), [false, false], '1 day (1440) is not a multiple of 7 here; 60 is not either');
    f.handle.close('x');
  });

  test('in view mode the presets are disabled, the chips have no ×, and the custom row is hidden', () => {
    const f = open({ list: [raw('a', { due: '2026-12-19', reminders: [5, 60] })], reason: 'Not here.' });
    const r = remUI(f);
    assert.deepEqual(r.presets.map((c) => [c.disabled, c.checked]), [[true, false], [true, true]]);
    assert.equal(r.chips().length, 1);
    assert.deepEqual(r.xs(), [undefined], 'a chip with no button');
    assert.equal(r.custom.hidden, true);
    assert.equal(tabOrder(f).includes(W.addLead), false);
    assert.equal(tabOrder(f).some((n) => /^Remove reminder/.test(n)), false);
  });
});

describe('Remind me: the lead list and what Save sends', () => {
  test('a New dialog left untouched sends neither dueTime nor reminders; a title only sends the title', async () => {
    const f = open({ view: null });
    f.title.value = 'Just a title';
    await f.save();
    assert.deepEqual(f.saves[0].fields, { title: 'Just a title' });
  });

  test('DD1: a New task with a date, a time, 1 day and a custom 30 minutes sends due, dueTime and reminders [30, 1440]', async () => {
    const f = open({ view: null });
    const r = remUI(f);
    f.title.value = 'Dated';
    f.date.value = '2026-12-19';
    f.start.value = '14:00';
    check(r.presets[0], true);
    tryLead(r, '30');
    assert.deepEqual(r.chips().map((c) => c.nodes[0].data), ['30 minutes before']);
    await f.save();
    assert.deepEqual(f.saves[0].fields, { title: 'Dated', due: '2026-12-19', dueTime: '14:00', reminders: [30, 1440] });
    assert.equal(f.saves[0].mode, 'new');
  });

  test('a preset check adds and an uncheck removes; a chip\'s × removes it; the list is sent as a new ascending list and clearing it sends [] (never a removal)', async () => {
    const f = open({ list: [raw('a', { due: '2026-12-19', reminders: [5, 60] })] });
    const r = remUI(f);
    check(r.presets[0], true);
    check(r.presets[1], false);
    r.xs()[0].click();
    assert.equal(r.chips().length, 0);
    check(r.presets[0], false);
    await f.save();
    assert.deepEqual(f.saves[0].fields, { reminders: [] }, 'cleared is [], never remove');
    f.handle.close('x');
    await microtasks();
    const g = open({ list: [raw('a', { due: '2026-12-19', reminders: [5, 60] })] });
    const q = remUI(g);
    q.xs()[0].click();
    await g.save();
    assert.deepEqual(g.saves[0].fields, { reminders: [60] });
    assert.equal(g.rec.closed, 'saved');
    assert.equal(g.reports[0][1], 'edit', 'a save whose only change is the list is a normal edit with Undo');
    assert.equal(g.reports[0][3].name, 'undoUpdates');
  });

  test('the same list put back (a preset checked and unchecked) is no change: nothing is sent and the dialog closes unchanged', async () => {
    const f = open({ list: [raw('a', { due: '2026-12-19', reminders: [60] })] });
    const r = remUI(f);
    check(r.presets[0], true);
    check(r.presets[0], false);
    await f.save();
    assert.equal(f.saves.length, 0);
    assert.equal(f.rec.closed, 'unchanged');
  });

  test('chips are inserted at their place and removed, and the box is never rebuilt: the labels, the checkboxes and a chip already there are the same elements after an add and a remove', () => {
    const f = open({ list: [raw('a', { due: '2026-12-19', reminders: [90] })] });
    const r = remUI(f);
    const before = { labels: [...r.presetLabels], boxes: [...r.presets], chip: r.chips()[0], custom: r.custom, amount: r.amount, add: r.add };
    tryLead(r, '2', 'hours');
    tryLead(r, '10');
    tryLead(r, '3', 'days');
    assert.deepEqual(r.chips().map((c) => c.nodes[0].data), ['10 minutes before', '90 minutes before', '2 hours before', '3 days before'], 'each at its place');
    assert.equal(r.chips()[1], before.chip, 'the chip that was there');
    r.xs()[2].click();
    assert.deepEqual(r.chips().map((c) => c.nodes[0].data), ['10 minutes before', '90 minutes before', '3 days before']);
    assert.deepEqual(r.presetLabels, before.labels);
    assert.deepEqual(r.presets, before.boxes);
    assert.equal(r.chips()[1], before.chip);
    for (const [name, node] of [['the custom row', before.custom], ['the amount', before.amount], ['Add', before.add]]) assert.equal(node.isConnected, true, name);
    assert.equal(r.box.children.at(-1), before.custom, 'the custom row stays last');
  });

  test('a custom value equal to an unchecked preset checks it (24 hours is 1 day); 90 minutes is a chip named for the largest unit', () => {
    const f = open({ view: null });
    const r = remUI(f);
    tryLead(r, '24', 'hours');
    assert.deepEqual(r.presets.map((c) => c.checked), [true, false]);
    assert.equal(r.chips().length, 0, 'no chip for a preset');
    assert.equal(r.note.textContent, '');
    tryLead(r, '90');
    assert.equal(r.xs()[0].getAttribute('aria-label'), 'Remove reminder: 90 minutes before');
  });
});

describe('Remind me: the refusals', () => {
  test('24 hours over a checked 1 day says so in rem-note (no aria-invalid); 1.5, 1e3, empty and 0 are the amount refusal with aria-invalid and aria-describedby on the amount; 366 days is far', () => {
    const f = open({ list: [raw('a', { due: '2026-12-19', reminders: [1440] })] });
    const r = remUI(f);
    tryLead(r, '24', 'hours');
    assert.equal(r.note.textContent, W.leadDuplicate('1 day before'));
    assert.equal(r.amount.getAttribute('aria-invalid'), null);
    for (const bad of ['1.5', '1e3', '', '0', '-2', 'abc']) {
      tryLead(r, bad);
      assert.equal(r.note.textContent, W.leadAmount, bad);
      assert.equal(r.amount.getAttribute('aria-invalid'), 'true', bad);
      assert.equal(r.amount.getAttribute('aria-describedby'), r.note.id, bad);
    }
    tryLead(r, '366', 'days');
    assert.equal(r.note.textContent, W.leadFar);
    assert.equal(r.amount.getAttribute('aria-invalid'), 'true');
    assert.deepEqual(r.presets.map((c) => c.checked), [true, false], 'nothing was added');
    assert.equal(r.chips().length, 0);
    tryLead(r, '365', 'days');
    assert.equal(r.note.textContent, '', 'the next change clears the sentence');
    assert.equal(r.amount.getAttribute('aria-invalid'), null);
    assert.equal(r.amount.getAttribute('aria-describedby'), null);
    assert.equal(r.xs().length, 1, '365 days is the longest');
  });

  test('a refusal is cleared by the next change: another add, a preset, a ×, the amount typed in, the unit changed', () => {
    const f = open({ list: [raw('a', { due: '2026-12-19', reminders: [5] })] });
    const r = remUI(f);
    const refuse = () => tryLead(r, 'x');
    refuse();
    assert.equal(r.note.textContent, W.leadAmount);
    check(r.presets[0], true);
    assert.equal(r.note.textContent, '');
    refuse();
    r.xs()[0].click();
    assert.equal(r.note.textContent, '');
    refuse();
    r.amount.fire('input');
    assert.deepEqual([r.note.textContent, r.amount.getAttribute('aria-invalid')], ['', null]);
    refuse();
    r.unit.value = 'days';
    r.unit.fire('change');
    assert.equal(r.note.textContent, '');
  });

  test('the 11th lead time is refused (An item can have up to 10 reminders); a preset check on a stored list of 10 is unchecked again with the sentence, so the screen shows only what Save writes', async () => {
    const ten = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const f = open({ list: [raw('a', { due: '2026-12-19', reminders: ten })] });
    const r = remUI(f);
    tryLead(r, '11');
    assert.equal(r.note.textContent, W.leadTooMany);
    assert.equal(r.amount.getAttribute('aria-invalid'), null);
    check(r.presets[1], true);
    assert.equal(r.presets[1].checked, false, 'the refused check is undone');
    assert.equal(r.note.textContent, W.leadTooMany);
    assert.equal(r.chips().length, 10);
    f.title.value = 'T';
    await f.save();
    assert.deepEqual(f.saves[0].fields, { title: 'T' }, 'nothing of the list is sent');
    f.handle.close('x');
    await microtasks();
    // the stored list can be shortened, and then a preset can be added again
    const g = open({ list: [raw('a', { due: '2026-12-19', reminders: ten })] });
    const q = remUI(g);
    q.xs()[0].click();
    check(q.presets[1], true);
    assert.equal(q.presets[1].checked, true);
    assert.equal(q.note.textContent, '');
    await g.save();
    assert.deepEqual(g.saves[0].fields, { reminders: [2, 3, 4, 5, 6, 7, 8, 9, 10, 60] });
  });

  test('while a Save runs a preset change is undone and the controls take nothing; the request already sent holds the list it read', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const f = open({ list: [raw('a', { due: '2026-12-19', reminders: [5, 60] })], save: async () => { await gate; return { status: 'failed', cause: 'full', ctx: {}, fileIds: [] }; } });
    const r = remUI(f);
    f.title.value = 'Changed';
    const first = f.save();
    check(r.presets[1], false);
    assert.equal(r.presets[1].checked, true, 'put back');
    check(r.presets[0], true);
    assert.equal(r.presets[0].checked, false);
    r.xs()[0].click();
    tryLead(r, '10');
    assert.equal(r.chips().length, 1, 'no chip removed or added');
    release();
    await first;
    assert.equal(f.saves[0].fields.reminders, undefined);
  });
});

describe('Remind me: the keys and the focus', () => {
  test('after a × the focus goes to the next ×, else the amount input', () => {
    const f = open({ list: [raw('a', { due: '2026-12-19', reminders: [5, 10, 15] })] });
    const r = remUI(f);
    const [x5, x10, x15] = r.xs();
    x10.focus();
    x10.click();
    assert.equal(f.doc.activeElement, x15, 'the next ×');
    assert.equal(r.chips().length, 2);
    x15.click();
    assert.equal(f.doc.activeElement, r.amount, 'no next ×: the amount');
    x5.click();
    assert.equal(f.doc.activeElement, r.amount);
    assert.equal(r.chips().length, 0);
  });

  test('after ＋ Add, Enter and a preset change the focus stays on the control used', () => {
    const f = open({ view: null });
    const r = remUI(f);
    r.add.focus();
    r.add.click();
    assert.equal(f.doc.activeElement, r.add);
    r.amount.focus();
    r.amount.value = '15';
    r.amount.key('Enter');
    assert.equal(f.doc.activeElement, r.amount);
    r.amount.key('Enter'); // a repeat of 15: duplicate, still in the amount
    assert.equal(f.doc.activeElement, r.amount);
    r.presets[1].focus();
    check(r.presets[1], true);
    assert.equal(f.doc.activeElement, r.presets[1]);
    assert.deepEqual(r.chips().map((c) => c.nodes[0].data), ['15 minutes before', '30 minutes before'], 'the Add click added the shown 30, Enter the 15');
  });

  test('Enter in the amount adds and never saves, and prevents the default; composing, repeating, Ctrl and a dialog on top do nothing; Ctrl+Enter saves from there', async () => {
    const f = open({ view: null });
    const r = remUI(f);
    f.title.value = 'Typed';
    r.amount.value = '15';
    const ev = r.amount.key('Enter');
    assert.equal(ev.defaultPrevented, true);
    await microtasks();
    assert.equal(f.saves.length, 0, 'Enter in the amount saves nothing');
    assert.equal(r.chips().length, 1);
    r.amount.value = '20';
    r.amount.key('Enter', { isComposing: true });
    r.amount.key('Enter', { keyCode: 229 });
    r.amount.key('Enter', { repeat: true });
    assert.equal(r.chips().length, 1, 'nothing added');
    r.amount.key('Enter', { ctrlKey: true });
    await microtasks();
    assert.equal(f.saves.length, 1, 'Ctrl+Enter saves');
    assert.deepEqual(f.saves[0].fields, { title: 'Typed', reminders: [15] }, 'the typed 20 was not added and is not saved');
  });

  test('Enter in the amount of a dialog that is not on top adds nothing', async () => {
    const f = open({ view: null });
    const r = remUI(f);
    f.dialogs.openDialog(f.doc, { title: 'Other', content: 'x', actions: [{ label: 'OK', value: 'ok' }] });
    r.amount.key('Enter');
    assert.equal(r.chips().length, 0);
    for (const rec of f.dialogs.opened.slice(1)) rec.handle.close('x');
  });
});

describe('the due time: a task\'s time needs a date', () => {
  test('a new time with no date is refused under the time row: aria-invalid on the time input, the focus on it, nothing saved; a date or emptying the time clears it', async () => {
    const f = open({ view: null });
    f.title.value = 'Timed';
    f.start.value = '09:30';
    await f.save();
    assert.equal(f.saves.length, 0);
    assert.equal(f.timeError().textContent, W.timeNeedsDate);
    assert.equal(f.timeError().hidden, false);
    assert.equal(f.timeError().getAttribute('role'), 'alert');
    assert.equal(f.start.getAttribute('aria-invalid'), 'true');
    assert.equal(f.start.getAttribute('aria-describedby'), f.timeError().id);
    assert.equal(f.doc.activeElement, f.start);
    assert.equal(f.rec.busy, false);
    f.date.value = '2026-12-19';
    f.date.fire('input');
    assert.equal(f.timeError().hidden, true, 'a date fixes it');
    assert.equal(f.start.getAttribute('aria-invalid'), null);
    await f.save();
    assert.deepEqual(f.saves[0].fields, { title: 'Timed', due: '2026-12-19', dueTime: '09:30' });
    f.handle.close('x');
    await microtasks();
    const g = open({ view: null });
    g.title.value = 'Timed';
    g.start.value = '09:30';
    await g.save();
    g.start.value = '';
    g.start.fire('input');
    assert.equal(g.timeError().hidden, true, 'the time input clears it');
  });

  test('the focus order of the errors is title, date, time', async () => {
    const f = open({ view: null });
    f.start.value = '09:30';
    await f.save();
    assert.equal(f.errorP().hidden, false);
    assert.equal(f.timeError().hidden, false);
    assert.equal(f.doc.activeElement, f.title, 'the title first, both errors shown');
    f.title.value = 'T';
    f.kindBtn(W.kindEvent).click();
    f.start.value = '';
    f.end.value = '10:00';
    await f.save();
    assert.equal(f.dateError().hidden, false);
    assert.equal(f.doc.activeElement, f.date, 'an event with no date is asked for it first');
    f.date.value = '2026-12-19';
    await f.save();
    assert.equal(f.dateError().hidden, true);
    assert.equal(f.timeError().textContent, W.startNeeded, 'an event\'s time error is its own');
    assert.equal(f.doc.activeElement, f.start);
  });

  test('a time classic left on a date it cleared never blocks a title edit and is kept; changing it, or clearing it, is a save', async () => {
    const f = open({ list: [raw('a', { due: '', dueTime: '09:30' })] });
    assert.equal(f.start.value, '09:30');
    f.title.value = 'Renamed';
    await f.save();
    assert.deepEqual(f.saves[0].fields, { title: 'Renamed' }, 'dueTime is kept, not sent');
    f.handle.close('x');
    await microtasks();
    const g = open({ list: [raw('a', { due: '', dueTime: '09:30' })] });
    g.start.value = '10:00';
    await g.save();
    assert.equal(g.saves.length, 0, 'a changed time with no date is the error');
    assert.equal(g.timeError().textContent, W.timeNeedsDate);
    g.start.value = '';
    await g.save();
    assert.deepEqual(g.saves[0].fields, { dueTime: '' }, 'emptying the time writes the empty string, never a removal');
  });

  test('a timed task: the time is sent only when changed; clearing it sends \'\'; an invalid stored 9:30 shows empty and is untouched', async () => {
    const f = open({ list: [raw('a', { due: '2026-12-19', dueTime: '14:00' })] });
    assert.equal(f.start.value, '14:00');
    f.title.value = 'T';
    await f.save();
    assert.deepEqual(f.saves[0].fields, { title: 'T' });
    f.handle.close('x');
    await microtasks();
    const g = open({ list: [raw('a', { due: '2026-12-19', dueTime: '14:00' })] });
    g.start.value = '';
    await g.save();
    assert.deepEqual(g.saves[0].fields, { dueTime: '' });
    g.handle.close('x');
    await microtasks();
    const h = open({ list: [raw('a', { due: '2026-12-21', dueTime: '9:30' })] });
    assert.equal(h.start.value, '');
    h.title.value = 'T';
    await h.save();
    assert.deepEqual(h.saves[0].fields, { title: 'T' });
  });

  test('a time row for a task has the readOnly time in view mode, and no end input is shown', () => {
    const f = open({ list: [raw('a', { due: '2026-12-19', dueTime: '14:00' })], reason: 'Not here.' });
    assert.deepEqual([f.start.readOnly, f.end.readOnly, f.end.hidden], [true, true, true]);
    assert.equal(f.start.getAttribute('aria-label'), W.dueTimeLabel);
  });
});

describe('v1.4.2: insert, the dialog opened from an insert line', () => {
  const place = () => ({ before: ['t_b', 't_c'], after: ['t_a'] });

  test('the heading names the position and follows the pressed kind, in the title option and the heading; Event at open names the event', () => {
    const n = open({ view: null, insert: { place: place(), position: 3 } });
    assert.equal(n.rec.opts.title, W.newAtTitle(3));
    assert.equal(n.rec.opts.title, 'New task at position 3');
    assert.equal(n.heading.textContent, 'New task at position 3');
    n.kindBtn(W.kindEvent).click();
    assert.equal(n.heading.textContent, 'New event at position 3');
    n.kindBtn(W.kindTask).click();
    assert.equal(n.heading.textContent, 'New task at position 3');
    assert.equal(taskDialogState().open, 'new');
    n.handle.close('x');
    const e = open({ view: null, kind: 'event', today: '2026-12-19', insert: { place: place(), position: 2 } });
    assert.equal(e.rec.opts.title, W.newEventAtTitle(2));
    assert.equal(e.heading.textContent, 'New event at position 2');
  });

  test('without insert the headings are the plain ones, and an edit never names a position', () => {
    const n = open({ view: null });
    assert.equal(n.heading.textContent, W.newTitle);
    n.kindBtn(W.kindEvent).click();
    assert.equal(n.heading.textContent, W.newEventTitle);
    n.handle.close('x');
    const e = open();
    assert.equal(e.heading.textContent, W.editTitle);
  });

  test('Save sends the insert line\'s place (a copy: before and after, no top) in place of { top: true }; the caller\'s object is never sent, kept or changed', async () => {
    const given = place();
    const insert = { place: given, position: 2 };
    const f = open({ view: null, insert });
    given.before.push('t_late'); // changed after the open: the dialog holds its own copy
    given.after.length = 0;
    f.title.value = 'Delta';
    await f.save();
    assert.equal(f.saves.length, 1);
    assert.deepEqual(f.saves[0], {
      mode: 'new', from: null, fields: { title: 'Delta' }, removeIds: [], files: { icon: null, attachments: [] }, place: { before: ['t_b', 't_c'], after: ['t_a'] },
    });
    assert.notEqual(f.saves[0].place, given);
    assert.notEqual(f.saves[0].place, insert.place);
    assert.deepEqual(given, { before: ['t_b', 't_c', 't_late'], after: [] }, 'the caller\'s object is as the caller left it');
    assert.equal(f.rec.closed, 'saved');
    assert.equal(f.reports[0][1], 'add');
  });

  test('a sent place that the save mutates does not reach the dialog\'s own copy (a failed save then a second Save sends the original)', async () => {
    let calls = 0;
    const seen = [];
    const f = open({
      view: null, insert: { place: place(), position: 2 },
      save: (request) => { calls++; seen.push(JSON.stringify(request.place)); request.place.before.length = 0; return calls === 1 ? { status: 'failed', cause: 'x', error: undefined } : { status: 'written', id: 't_new', json: '{}', ctx: {}, fileIds: [] }; },
    });
    f.title.value = 'Delta';
    await f.save();
    assert.equal(f.rec.closed, null, 'the dialog stays open after the failure');
    await f.save();
    assert.deepEqual(seen, [JSON.stringify(place()), JSON.stringify(place())], 'each attempt was sent the original place');
  });

  test('a New dialog with no insert still sends { top: true }, an Event too', async () => {
    const f = open({ view: null });
    f.title.value = 'Plain';
    await f.save();
    assert.deepEqual(f.saves[0].place, { top: true });
  });

  test('insert with a view (Edit or View) is a TypeError that names the function; nothing is drawn', () => {
    const base = { store: fakeStore([raw('a')]), raster: {}, report() {} };
    const doc = fakeDoc();
    const v = base.store.tasks().views[0];
    const insert = { place: place(), position: 2 };
    for (const opts of [{ ...base, view: v, insert }, { ...base, view: v, reason: 'why', insert }]) {
      assert.throws(() => openTaskDialog(doc, opts), (e) => e instanceof TypeError && /^openTaskDialog: insert needs a New dialog$/.test(e.message));
    }
    assert.equal(taskDialogState().open, null);
  });

  test('a bad insert is a TypeError naming the function and the field, never the value, checked before anything is drawn', () => {
    const base = { store: fakeStore([raw('a')]), raster: {}, report() {} };
    const dialogs = fakeDialogs(fakeDoc());
    const doc = fakeDoc();
    const withDialogs = { ...base, dialogs: { openDialog: dialogs.openDialog, topDialog: dialogs.topDialog } };
    const ids = (n) => Array.from({ length: n }, (_, i) => `t_${i}`);
    for (const [insert, re] of [
      [null, /insert must be an object/], [5, /insert must be an object/], [{}, /insert\.place must be an object/], [{ position: 2 }, /insert\.place must be an object/],
      [{ place: null, position: 2 }, /insert\.place must be an object/], [{ place: [], position: 2 }, /insert\.place\.before must be an array of strings/],
      [{ place: { after: [] }, position: 2 }, /insert\.place\.before must be an array of strings/], [{ place: { before: [] }, position: 2 }, /insert\.place\.after must be an array of strings/],
      [{ place: { before: 'x', after: [] }, position: 2 }, /insert\.place\.before must be an array of strings/], [{ place: { before: [], after: [7] }, position: 2 }, /insert\.place\.after must be an array of strings/],
      [{ place: { before: [null], after: [] }, position: 2 }, /insert\.place\.before must be an array of strings/],
      [{ place: { before: ids(51), after: [] }, position: 2 }, /insert\.place\.before holds too many ids/], [{ place: { before: [], after: ids(51) }, position: 2 }, /insert\.place\.after holds too many ids/],
      [{ place: place() }, /insert\.position must be a positive integer/], [{ place: place(), position: 0 }, /insert\.position must be a positive integer/],
      [{ place: place(), position: -1 }, /insert\.position must be a positive integer/], [{ place: place(), position: 1.5 }, /insert\.position must be a positive integer/],
      [{ place: place(), position: '2' }, /insert\.position must be a positive integer/], [{ place: place(), position: Number.MAX_SAFE_INTEGER + 1 }, /insert\.position must be a positive integer/],
      [{ place: place(), position: NaN }, /insert\.position must be a positive integer/],
    ]) {
      assert.throws(() => openTaskDialog(doc, { ...withDialogs, insert }), (e) => e instanceof TypeError && /^openTaskDialog: /.test(e.message) && re.test(e.message) && !e.message.includes('t_0'), String(re));
    }
    assert.equal(dialogs.opened.length, 0, 'nothing was drawn');
    assert.equal(taskDialogState().open, null);
    // the edges that are fine: exactly 50 ids, position 1, the largest safe integer, empty lists
    for (const insert of [{ place: { before: ids(50), after: ids(50) }, position: 1 }, { place: { before: [], after: [] }, position: Number.MAX_SAFE_INTEGER }]) {
      const ok = open({ view: null, insert });
      assert.equal(taskDialogState().open, 'new');
      ok.handle.close('x');
    }
  });
});

// ---------- v1.4.4: the saved tiles and the defaults (items 9 and 10) ----------
//
// Two worlds: the fake store above for what only the dialog decides (a recording `save`, the raw `mp.settings` and `mp.tiles`), and the real store over
// the fakes of tests/helpers/store-world.js, with the real `saveTask` and core/tiles.js, for what a tile call writes. The store's timers and the fakes'
// delays run on `mock.timers`.

const ICON = 'f_icon0000001';
const ICON2 = 'f_icon0000002';
const ICON3 = 'f_icon0000003';
const DEFAULT = 'f_dflt0000001';
const PURPLE = SWATCHES[0].value;
const rec = (id, name = `${id}.png`) => [id, { id, name, type: 'image/png' }];
const RECORDS = Object.fromEntries([rec(ICON), rec(ICON2), rec(ICON3), rec(DEFAULT, 'def.png')]);
const TILES = JSON.stringify({ colors: ['#ff0000', PURPLE], icons: [ICON, ICON2] });

/** The row of a fake dialog named `label`, and its tiles and ×. */
const rowOf = (f, label) => f.element.find((n) => n.getAttribute('role') === 'group' && n.getAttribute('aria-label') === label)[0] ?? null;
const colorRowOf = (f) => rowOf(f, TILE_WORDS.savedColors);
const iconRowOf = (f) => rowOf(f, TILE_WORDS.savedIcons);
const tilesOf = (row) => row.byClass('tile');
const crossesOf = (row) => row.byClass('tx');
const pressedOf = (row) => tilesOf(row).map((t) => t.getAttribute('aria-pressed'));
const saveColorBtn = (f) => f.btnByLabel(TILE_WORDS.saveCurrentColor);
const saveIconBtn = (f) => f.btnByLabel(TILE_WORDS.saveCurrentIcon);
const useTheme = (f) => f.btn(TILE_WORDS.useTheme);
const captionOf = (f) => f.element.byClass('task-icon-caption')[0].textContent;
const noteOf = (f) => f.element.byClass('task-color-note')[0];
const tilesHintOf = (f) => f.element.find((n) => n.textContent === TILE_WORDS.hint)[0];
const byId = (f, id) => f.element.find((n) => n.id === id)[0];
const settingsOf = (extra) => ({ 'mp.settings': JSON.stringify(extra), 'mp.tiles': TILES });
const withTiles = (opts = {}) => open({ records: RECORDS, groups: { 'mp.tiles': TILES }, ...opts });
const newWithDefaults = (extra = { defaultColor: '#00ff00', defaultIconId: DEFAULT }, opts = {}) => open({ view: null, records: RECORDS, groups: settingsOf(extra), ...opts });

describe('v1.4.4: the tile rows of the dialog', () => {
  test('New and Edit have both rows with + Save current, the Color field spans the row; View has none', async () => {
    for (const view of [null, undefined]) {
      const f = withTiles({ view });
      await microtasks();
      assert.equal(tilesOf(colorRowOf(f)).length, 2);
      assert.equal(tilesOf(iconRowOf(f)).length, 2);
      assert.equal(saveColorBtn(f).textContent, TILE_WORDS.saveCurrent);
      assert.equal(saveIconBtn(f).textContent, TILE_WORDS.saveCurrent);
      assert.equal(f.color.parentNode.parentNode.classList.contains('span2'), true);
      f.handle.close('x');
      await microtasks();
    }
    const v = withTiles({ reason: WORDS.inline });
    await microtasks();
    assert.equal(v.element.byClass('tiles').length, 0);
    assert.equal(v.element.byClass('tile').length, 0);
    assert.equal(saveColorBtn(v), null);
    assert.equal(tilesHintOf(v), undefined);
    assert.equal(v.color.parentNode.parentNode.classList.contains('span2'), false);
    assert.equal(v.store.listeners.size, 0, 'View follows nothing');
  });

  test('a color tile sets the input, counts as a pick (even the shown value) and hides the note; no tile is pressed while the note shows', async () => {
    const f = withTiles({ view: null });
    assert.deepEqual(pressedOf(colorRowOf(f)), ['false', 'false'], 'the input shows the placeholder color: its tile is not pressed');
    tilesOf(colorRowOf(f))[1].click();
    assert.equal(noteOf(f).hidden, true);
    assert.equal(f.color.value, PURPLE);
    assert.deepEqual(pressedOf(colorRowOf(f)), ['false', 'true']);
    f.title.value = 'T';
    await f.save();
    assert.equal(f.saves[0].fields.color, PURPLE, 'written although it equals the shown value');
  });

  test('the pressed tile follows the input, on a typed pick too', async () => {
    const f = withTiles({ list: [raw('a', { color: '#abcdef' })] });
    assert.deepEqual(pressedOf(colorRowOf(f)), ['false', 'false']);
    f.color.value = '#ff0000';
    f.color.fire('input');
    assert.deepEqual(pressedOf(colorRowOf(f)), ['true', 'false']);
    f.handle.close('x');
    const g = withTiles({ list: [raw('a', { color: '#f00' })] });
    assert.deepEqual(pressedOf(colorRowOf(g)), ['true', 'false'], 'the same color in another spelling');
  });

  test('an icon tile stages the stored file: its caption, its picture and pressed state, and Save sends { id }', async () => {
    const f = withTiles({ list: [raw('a')] });
    await microtasks();
    assert.equal(captionOf(f), W.noIcon);
    tilesOf(iconRowOf(f))[1].click();
    await microtasks();
    assert.equal(captionOf(f), TILE_WORDS.savedIconCaption);
    assert.deepEqual(pressedOf(iconRowOf(f)), ['false', 'true']);
    assert.equal(f.element.byClass('task-icon')[0].src, `blob:display-${ICON2}`);
    assert.equal(f.btn(W.removeIcon).hidden, false);
    await f.save();
    assert.deepEqual(f.saves[0].files.icon, { id: ICON2 });
    assert.deepEqual(f.saves[0].fields, {}, 'Edit with only a tile picked writes');
  });

  test('the stored icon\'s own tile takes a change back; the pressed tile is the current icon\'s, none for a chosen file', async () => {
    const f = withTiles({ list: [raw('a', { iconId: ICON })] });
    assert.deepEqual(pressedOf(iconRowOf(f)), ['true', 'false']);
    tilesOf(iconRowOf(f))[1].click();
    assert.deepEqual(pressedOf(iconRowOf(f)), ['false', 'true']);
    tilesOf(iconRowOf(f))[0].click();
    assert.equal(captionOf(f), W.currentIcon);
    assert.deepEqual(pressedOf(iconRowOf(f)), ['true', 'false']);
    await f.save();
    assert.equal(f.saves.length, 0, 'nothing to write');
    f.handle.close('x');
    const g = withTiles({ list: [raw('a', { iconId: ICON })] });
    pick(g.iconInput(), [file('a.png', 'image/png')]);
    assert.deepEqual(pressedOf(iconRowOf(g)), ['false', 'false']);
    g.btn(W.removeIcon).click(); // drops the file
    g.btn(W.removeIcon).click(); // removes the stored icon
    assert.deepEqual(pressedOf(iconRowOf(g)), ['false', 'false']);
    tilesOf(iconRowOf(g))[0].click(); // its own tile: the removal is taken back
    await g.save();
    assert.equal(g.saves.length, 0);
  });

  test('Remove icon on a picked tile only drops it, and when it hides itself while it holds the focus, the focus goes to Upload…', async () => {
    const f = withTiles({ list: [raw('a')] });
    tilesOf(iconRowOf(f))[0].click();
    const remove = f.btn(W.removeIcon);
    remove.focus();
    remove.click();
    assert.equal(captionOf(f), W.noIcon);
    assert.equal(remove.hidden, true);
    assert.equal(f.doc.activeElement, f.btn(W.upload));
    f.handle.close('x');
    const g = withTiles({ list: [raw('a', { iconId: ICON })] });
    tilesOf(iconRowOf(g))[1].click();
    const back = g.btn(W.removeIcon);
    back.focus();
    back.click();
    assert.equal(captionOf(g), W.currentIcon, 'the stored icon again');
    assert.equal(g.doc.activeElement, back, 'the button stays, and so does the focus');
  });

  test('the hint has its own row after the Icon field and shows while a visible row holds a tile', async () => {
    const f = withTiles({ view: null });
    const grid = f.element.byClass('fgrid')[0].children;
    assert.equal(grid.indexOf(tilesHintOf(f)), grid.findIndex((n) => n.classList.contains('task-only')) + 1);
    assert.equal(tilesHintOf(f).hidden, false);
    f.handle.close('x');
    const g = open({ view: null });
    assert.equal(tilesHintOf(g).hidden, true, 'no tile');
    g.handle.close('x');
    const h = open({ view: null, records: RECORDS, groups: { 'mp.tiles': JSON.stringify({ icons: [ICON] }) } });
    assert.equal(tilesHintOf(h).hidden, false);
    h.kindBtn(W.kindEvent).click();
    assert.equal(tilesHintOf(h).hidden, true, 'an event shows no Icon field');
    h.kindBtn(W.kindTask).click();
    assert.equal(tilesHintOf(h).hidden, false);
  });

  test('with file storage down the icon tiles, their × and + Save current are blocked with the visible reason; the colors are not', async () => {
    const f = withTiles({ list: [raw('a', { iconId: ICON })], state: { ...READY, files: 'unavailable' } });
    await microtasks();
    const hint = byId(f, saveIconBtn(f).getAttribute('aria-describedby'));
    assert.equal(hint.textContent, TILE_WORDS.iconsDown);
    assert.equal(hint.hidden, false);
    assert.equal(hint.classList.contains('hint-line'), true);
    for (const b of [...tilesOf(iconRowOf(f)), ...crossesOf(iconRowOf(f)), saveIconBtn(f)]) assert.equal(b.getAttribute('aria-disabled'), 'true');
    for (const b of [...tilesOf(colorRowOf(f)), ...crossesOf(colorRowOf(f)), saveColorBtn(f)]) assert.equal(b.getAttribute('aria-disabled'), null);
    saveIconBtn(f).click();
    assert.deepEqual(f.doc.toastTexts(), [TILE_WORDS.iconsDown]);
    tilesOf(iconRowOf(f))[0].click();
    crossesOf(iconRowOf(f))[0].click();
    assert.deepEqual(f.doc.toastTexts(), [TILE_WORDS.iconsDown], 'the fake store would fail on a write');
    f.handle.close('x');
    const up = withTiles({ list: [raw('a', { iconId: ICON })] });
    assert.equal(up.element.find((n) => n.textContent === TILE_WORDS.iconsDown)[0].hidden, true);
  });

  test('with no current icon + Save current is blocked, described by the caption, and says Choose an icon first.', async () => {
    const f = withTiles({ list: [raw('a')] });
    const b = saveIconBtn(f);
    assert.equal(b.getAttribute('aria-disabled'), 'true');
    assert.equal(b.getAttribute('title'), TILE_WORDS.chooseIcon);
    assert.equal(byId(f, b.getAttribute('aria-describedby')), f.element.byClass('task-icon-caption')[0]);
    b.click();
    assert.deepEqual(f.doc.toastTexts(), [TILE_WORDS.chooseIcon]);
    tilesOf(iconRowOf(f))[0].click();
    assert.equal(b.getAttribute('aria-disabled'), null);
    assert.equal(b.getAttribute('title'), null);
    assert.equal(b.getAttribute('aria-describedby'), null);
  });

  test('Enter on a tile saves nothing; Ctrl+Enter on one still saves', async () => {
    const f = withTiles({ list: [raw('a')] });
    f.title.value = 'T';
    const tile = tilesOf(colorRowOf(f))[0];
    assert.equal(tile.key('Enter').defaultPrevented, false, 'the browser clicks the tile');
    await microtasks();
    assert.equal(f.saves.length, 0);
    tile.key('Enter', { ctrlKey: true });
    await microtasks();
    assert.equal(f.saves.length, 1);
  });

  test('the rows follow the store\'s change for mp.tiles only, and the dialog stops listening when it closes', async () => {
    const f = withTiles({ view: null });
    f.store.groups['mp.tiles'] = JSON.stringify({ colors: ['#010101'] });
    f.store.emit('tasks');
    assert.equal(tilesOf(colorRowOf(f)).length, 2);
    f.store.emit('mp.tiles');
    assert.deepEqual(tilesOf(colorRowOf(f)).map((t) => t.getAttribute('aria-label')), [TILE_WORDS.colorTile('#010101')]);
    f.handle.close('x');
    await microtasks();
    assert.equal(f.store.listeners.size, 0);
  });

  test('while a Save is in flight a pick, a removal, + Save current and Use theme color do nothing', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const f = newWithDefaults({ defaultColor: '#00ff00' }, { save: async () => { await gate; return { status: 'failed', cause: 'full', ctx: {}, fileIds: [] }; } });
    f.title.value = 'T';
    const attempt = f.save();
    tilesOf(colorRowOf(f))[0].click();
    tilesOf(iconRowOf(f))[0].click();
    useTheme(f).click();
    crossesOf(colorRowOf(f))[0].click();
    crossesOf(iconRowOf(f))[0].click();
    saveColorBtn(f).click();
    saveIconBtn(f).click();
    await microtasks();
    assert.equal(f.color.value, '#00ff00');
    assert.equal(captionOf(f), W.noIcon);
    assert.deepEqual(f.doc.toastTexts(), []);
    release();
    await attempt;
    assert.deepEqual(f.doc.toastTexts(), [WORDS.full]);
    f.handle.close('x');
    await microtasks();
    // a blocked control says nothing either while the Save runs
    let free;
    const held = new Promise((r) => { free = r; });
    const g = withTiles({ view: null, state: { ...READY, files: 'unavailable' }, save: async () => { await held; return { status: 'noop', ctx: {}, fileIds: [] }; } });
    g.title.value = 'T';
    const second = g.save();
    tilesOf(iconRowOf(g))[0].click();
    crossesOf(iconRowOf(g))[0].click();
    saveIconBtn(g).click();
    assert.deepEqual(g.doc.toastTexts(), []);
    free();
    await second;
  });
});

describe('v1.4.4: the defaults of a New', () => {
  test('the color and the icon are applied after the snapshot and sent; the captions and the pressed tile say which', async () => {
    const f = newWithDefaults();
    await microtasks();
    assert.equal(f.color.value, '#00ff00');
    assert.equal(noteOf(f).hidden, true);
    assert.equal(captionOf(f), TILE_WORDS.defaultIconCaption);
    assert.equal(f.element.byClass('task-icon')[0].src, `blob:display-${DEFAULT}`);
    f.title.value = 'T';
    await f.save();
    assert.equal(f.saves[0].fields.color, '#00ff00');
    assert.deepEqual(f.saves[0].files.icon, { id: DEFAULT });
  });

  test('a default equal to the shown purple is still sent; every New takes them (an insert line too)', async () => {
    for (const opts of [{}, { insert: { place: { before: [], after: ['a'] }, position: 1 } }]) {
      const f = newWithDefaults({ defaultColor: PURPLE }, opts);
      f.title.value = 'T';
      await f.save();
      assert.equal(f.saves[0].fields.color, PURPLE);
      f.handle.close('x');
      await microtasks();
    }
  });

  test('an event takes the color only; Event to Task writes the waiting icon', async () => {
    const f = newWithDefaults(undefined, { kind: 'event', today: '2026-12-19' });
    f.title.value = 'T';
    await f.save();
    assert.equal(f.saves[0].fields.color, '#00ff00');
    assert.equal(f.saves[0].files.icon, null);
    f.handle.close('x');
    await microtasks();
    const g = newWithDefaults(undefined, { kind: 'event', today: '2026-12-19' });
    g.title.value = 'T';
    g.kindBtn(W.kindTask).click();
    await g.save();
    assert.deepEqual(g.saves[0].files.icon, { id: DEFAULT });
  });

  test('Edit, View and Save as new get no default', async () => {
    const f = open({ list: [raw('a')], records: RECORDS, groups: settingsOf({ defaultColor: '#00ff00', defaultIconId: DEFAULT }), save: (req) => (req.mode === 'edit' ? { status: 'missing', fileIds: [] } : { status: 'written', id: 't_new', ctx: {}, fileIds: [] }) });
    assert.equal(f.color.value, PURPLE);
    assert.equal(captionOf(f), W.noIcon);
    assert.equal(useTheme(f), null);
    f.title.value = 'T';
    await f.save();
    await f.dialogs.opened[1].click('new');
    assert.equal(Object.hasOwn(f.saves[1].fields, 'color'), false);
    assert.equal(f.saves[1].files.icon, null);
  });

  test('Remove icon leaves the default icon out of this one task', async () => {
    const f = newWithDefaults();
    f.btn(W.removeIcon).click();
    f.title.value = 'T';
    await f.save();
    assert.equal(f.saves[0].files.icon, null);
    assert.equal(f.saves.length, 1);
  });

  test('a default icon that can\'t be shown is left out without a word: file storage down, or no record', async () => {
    const down = newWithDefaults(undefined, { state: { ...READY, files: 'unavailable' } });
    down.title.value = 'T';
    await down.save();
    assert.equal(down.saves[0].files.icon, null);
    down.handle.close('x');
    await microtasks();
    const gone = newWithDefaults(undefined, { records: {} });
    await microtasks();
    assert.equal(captionOf(gone), W.noIcon);
    assert.deepEqual(gone.doc.toastTexts(), []);
    gone.title.value = 'T';
    await gone.save();
    assert.equal(gone.saves[0].files.icon, null);
    assert.equal(gone.saves.length, 1);
  });

  const refusals = [
    ['file-gone', { status: 'refused', reason: 'file-gone', ids: [DEFAULT] }, WORDS.iconGone],
    ['files', { status: 'refused', reason: 'files' }, WORDS.filesDown],
    ['a failed look', { status: 'failed', cause: 'unknown', stage: 'look' }, WORDS.iconNotRead],
  ];
  const answers = (first, second = { status: 'written', id: 't_new' }) => {
    let calls = 0;
    return () => ({ ctx: {}, fileIds: [], ...(calls++ === 0 ? first : second) });
  };

  test('a save the untouched default makes fail is sent once more without it, with no word', async () => {
    for (const [label, result] of refusals) {
      const f = newWithDefaults(undefined, { save: answers(result) });
      f.title.value = 'T';
      await f.save();
      assert.equal(f.saves.length, 2, label);
      assert.deepEqual(f.saves[0].files.icon, { id: DEFAULT });
      assert.equal(f.saves[1].files.icon, null);
      assert.deepEqual({ ...f.saves[1].fields }, { ...f.saves[0].fields });
      assert.deepEqual(f.doc.toastTexts(), [], label);
      assert.equal(f.rec.closed, 'saved');
    }
  });

  test('the second try keeps the other staged files, and its result is handled as usual', async () => {
    const f = newWithDefaults(undefined, { save: answers(refusals[0][1], { status: 'failed', cause: 'full' }) });
    const att = file('a.txt');
    pick(f.filesInput(), [att]);
    f.title.value = 'T';
    await f.save();
    assert.deepEqual(f.saves[1].files.attachments, [att]);
    assert.deepEqual(f.doc.toastTexts(), [WORDS.full]);
    assert.equal(f.rec.closed, null);
  });

  test('a picked icon is never dropped this way: the refusal is said, and after file-gone the next Save works without it', async () => {
    for (const [label, result, words] of refusals) {
      const f = newWithDefaults(undefined, { save: answers(result) });
      tilesOf(iconRowOf(f))[0].click();
      f.title.value = 'T';
      await f.save();
      assert.equal(f.saves.length, 1, label);
      assert.deepEqual(f.doc.toastTexts(), [words], label);
      assert.equal(f.rec.closed, null);
      const gone = result.reason === 'file-gone';
      assert.equal(captionOf(f), gone ? W.noIcon : TILE_WORDS.savedIconCaption, label);
      await f.save();
      assert.deepEqual(f.saves[1].files.icon, gone ? null : { id: ICON }, label);
      f.handle.close('x');
      await microtasks();
    }
  });

  test('a tile picked while the default\'s file is still being read stays when the read finds no record', async () => {
    let release;
    const read = new Promise((resolve) => { release = resolve; });
    const f = newWithDefaults({ defaultIconId: DEFAULT }, { records: { ...RECORDS, [DEFAULT]: read } });
    await microtasks();
    tilesOf(iconRowOf(f))[0].click();
    release(undefined);
    await microtasks();
    assert.equal(captionOf(f), TILE_WORDS.savedIconCaption);
    f.title.value = 'T';
    await f.save();
    assert.deepEqual(f.saves[0].files.icon, { id: ICON });
  });

  test('a picture uploaded over the default is never dropped: a `files` refusal is said, the dialog stays and keeps it', async () => {
    const f = newWithDefaults(undefined, { save: answers(refusals[1][1]) });
    await microtasks();
    const mine = file('mine.png', 'image/png');
    pick(f.iconInput(), [mine]);
    f.title.value = 'T';
    await f.save();
    assert.equal(f.saves.length, 1, 'no second try without it, so nothing is written');
    assert.equal(f.saves[0].files.icon, mine);
    assert.deepEqual(f.doc.toastTexts(), [WORDS.filesDown]);
    assert.equal(f.rec.closed, null);
    assert.equal(captionOf(f), 'mine.png');
  });

  test('a picked tile whose file is gone: Edit brings back the stored icon; Save as new drops it too', async () => {
    const f = withTiles({ list: [raw('a', { iconId: ICON })], save: (req) => (req.mode === 'edit' ? { status: 'missing', fileIds: [] } : { status: 'refused', reason: 'file-gone', ids: [ICON2], ctx: {}, fileIds: [] }) });
    tilesOf(iconRowOf(f))[1].click();
    await f.save();
    await f.dialogs.opened[1].click('new');
    assert.deepEqual(f.saves[1].files.icon, { id: ICON2 });
    assert.equal(captionOf(f), W.currentIcon);
    assert.deepEqual(f.doc.toastTexts(), [WORDS.iconGone]);
  });

  test('a picked tile ends the default: the same tile picked by hand is not left out', async () => {
    const f = newWithDefaults({ defaultIconId: ICON }, { save: answers(refusals[0][1]) });
    tilesOf(iconRowOf(f))[0].click();
    assert.equal(captionOf(f), TILE_WORDS.savedIconCaption);
    f.title.value = 'T';
    await f.save();
    assert.equal(f.saves.length, 1);
  });

  test('Use theme color: only in a New that opened with a default color and while a color counts as picked; it sends none', async () => {
    const plain = open({ view: null, groups: { 'mp.tiles': TILES } });
    tilesOf(colorRowOf(plain))[0].click();
    assert.equal(useTheme(plain), null);
    plain.handle.close('x');
    await microtasks();
    const f = newWithDefaults({ defaultColor: '#00ff00' });
    const b = useTheme(f);
    assert.equal(b.hidden, false);
    b.focus();
    b.click();
    assert.equal(f.color.value, PURPLE, 'the snapshot\'s color, not the default');
    assert.equal(noteOf(f).hidden, false);
    assert.equal(b.hidden, true);
    assert.equal(f.doc.activeElement, f.color);
    f.title.value = 'T';
    await f.save();
    assert.equal(Object.hasOwn(f.saves[0].fields, 'color'), false);
    f.handle.close('x');
    await microtasks();
    const g = newWithDefaults({ defaultColor: '#00ff00' });
    useTheme(g).click();
    tilesOf(colorRowOf(g))[0].click();
    assert.equal(useTheme(g).hidden, false, 'a color picked again');
  });
});

describe('v1.4.4: a tile call over the real store', () => {
  const stores = [];
  beforeEach(() => {
    mock.timers.reset();
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_800_000_000_000 });
  });
  afterEach(async () => {
    const closes = stores.splice(0).map((s) => s.close());
    await finish(Promise.all(closes), 120_000);
  });

  async function realWorld({ list = [item('t_a')], tiles = null, settings = null, files = [] } = {}) {
    const initial = { ...sealedLocal(JSON.stringify(list)) };
    if (tiles !== null) initial['mp.tiles'] = JSON.stringify(tiles);
    if (settings !== null) initial['mp.settings'] = JSON.stringify(settings);
    const w = storeWorld({ initial, files });
    const tab = w.tab('A');
    stores.push(tab.store);
    await finish(tab.store.load(), 400);
    await tab.store.idle();
    return { w, store: tab.store };
  }

  /** The dialog over the real store and the real `saveTask`; `view` an index of the list, or null for New. */
  function openOn(store, { view = null, kind, today } = {}) {
    const doc = fakeDoc();
    const dialogs = fakeDialogs(doc);
    const cache = fakeCache();
    const reports = [];
    const handle = openTaskDialog(doc, {
      store, raster: { svg() {}, bitmap() {} }, report: (...a) => reports.push(a), view: view === null ? null : store.tasks().views[view], kind, today,
      dialogs: { openDialog: dialogs.openDialog, topDialog: dialogs.topDialog }, cache: cache.make,
    });
    const f = {
      doc, store, dialogs, reports, handle, rec: dialogs.opened[0], element: handle.element,
      get title() { return handle.element.find((n) => n.tagName === 'INPUT' && n.type === 'text')[0]; },
      get color() { return handle.element.find((n) => n.tagName === 'INPUT' && n.type === 'color')[0]; },
      btn: (label) => handle.element.find((n) => n.tagName === 'BUTTON' && n.textContent === label)[0] ?? null,
      btnByLabel: (label) => handle.element.find((n) => n.tagName === 'BUTTON' && n.getAttribute('aria-label') === label)[0] ?? null,
      iconInput: () => handle.element.find((n) => n.tagName === 'INPUT' && n.accept === 'image/*')[0],
      toasts: () => doc.getElementById('toasts'),
      undo: () => doc.getElementById('toasts').byClass('toast-action')[0],
      save: () => dialogs.opened[0].click('save'),
    };
    last = f;
    return f;
  }

  const json = (w, key) => JSON.parse(w.read(key) ?? 'null');
  const fileKeys = (w) => w.records().map(([k]) => k).filter((k) => k.startsWith('f_')).sort();
  const listOf = (w) => json(w, 'hw.tasks');
  const lastPuts = (w) => w.fake.log.filter((e) => e.ops?.includes('put') && (e.keys ?? []).some((k) => typeof k === 'string' && k.startsWith('f_'))).length;
  const step = () => settle(200);
  /** Drive a call to its end in short steps, so that the toast it ends with is still on the page. */
  const drive = async (promise) => {
    let done = false;
    promise.then(() => { done = true; }, () => { done = true; });
    for (let i = 0; i < 300 && !done; i++) await settle(500);
    assert.equal(done, true, 'the call ended');
  };
  const picture = () => new File(['png'], 'cat.png', { type: 'image/png' });
  const holdPuts = (afterMs) => ({ op, key }) => (op === 'put' && typeof key === 'string' && key.startsWith('f_') ? { kind: 'late', afterMs } : undefined);

  test('+ Save current writes the shown color at once, says so, and Already saved after; Cancel keeps the tile', async () => {
    const { w, store } = await realWorld();
    const f = openOn(store);
    f.color.value = '#123456';
    f.color.fire('input');
    saveColorBtn(f).click();
    await step();
    assert.deepEqual(json(w, 'mp.tiles'), { colors: ['#123456'] });
    assert.deepEqual(f.doc.toastTexts(), [TILE_WORDS.colorSaved]);
    assert.deepEqual(pressedOf(colorRowOf(f)), ['true']);
    saveColorBtn(f).click();
    await step();
    assert.deepEqual(f.doc.toastTexts(), [TILE_WORDS.already]);
    f.rec.click('cancel');
    assert.deepEqual(json(w, 'mp.tiles'), { colors: ['#123456'] });
    assert.deepEqual(listOf(w).map((t) => t.id), ['t_a']);
  });

  test('+ Save current on a chosen picture stages the tile\'s file in its place, so Save puts one record', async () => {
    const { w, store } = await realWorld();
    const f = openOn(store);
    pick(f.iconInput(), [picture()]);
    saveIconBtn(f).click();
    await step();
    const [id] = json(w, 'mp.tiles').icons;
    assert.deepEqual(f.doc.toastTexts(), [TILE_WORDS.iconSaved]);
    assert.equal(captionOf(f), TILE_WORDS.savedIconCaption);
    assert.deepEqual(pressedOf(iconRowOf(f)), ['true']);
    f.title.value = 'T';
    await finish(f.save(), 1000);
    assert.equal(listOf(w)[0].iconId, id);
    assert.deepEqual(fileKeys(w), [id]);
  });

  test('a picture chosen while + Save current runs stays the chosen one', async () => {
    const { w, store } = await realWorld();
    const f = openOn(store);
    pick(f.iconInput(), [picture()]);
    w.fake.onRequest = holdPuts(500);
    saveIconBtn(f).click();
    await settle(50);
    w.fake.onRequest = null;
    pick(f.iconInput(), [new File(['x'], 'dog.png', { type: 'image/png' })]);
    await settle(1000);
    assert.equal(captionOf(f), 'dog.png');
    assert.equal(json(w, 'mp.tiles').icons.length, 1);
  });

  test('a Save pressed while a tile call runs is busy at once, waits, and puts no second copy', async () => {
    const { w, store } = await realWorld();
    const f = openOn(store);
    pick(f.iconInput(), [picture()]);
    w.fake.onRequest = holdPuts(1000);
    saveIconBtn(f).click();
    await settle(50);
    w.fake.onRequest = null;
    f.title.value = 'T';
    const saving = f.save();
    assert.deepEqual(f.rec.busyLog, [true]);
    assert.equal(taskDialogState().saving, true);
    await settle(100);
    assert.equal(listOf(w).length, 1, 'nothing is written before the tile call is done');
    await finish(saving, 2000);
    const [id] = json(w, 'mp.tiles').icons;
    assert.equal(listOf(w)[0].iconId, id);
    assert.deepEqual(fileKeys(w), [id]);
    assert.equal(f.rec.closed, 'saved');
  });

  test('a Save that waited and then finds a bad field gives the dialog back', async () => {
    const { w, store } = await realWorld();
    const f = openOn(store);
    pick(f.iconInput(), [picture()]);
    w.fake.onRequest = holdPuts(500);
    saveIconBtn(f).click();
    await settle(50);
    w.fake.onRequest = null;
    const saving = f.save();
    await finish(saving, 2000);
    assert.deepEqual(f.rec.busyLog, [true, false]);
    assert.equal(taskDialogState().saving, false);
    assert.equal(f.doc.activeElement, f.title);
    assert.equal(f.rec.closed, null);
  });

  test('after a failed tile call the waiting Save goes on with the chosen picture', async () => {
    const { w, store } = await realWorld();
    const f = openOn(store);
    pick(f.iconInput(), [picture()]);
    w.origin.failWrites((e) => e.key === 'mp.tiles');
    w.fake.onRequest = holdPuts(500);
    saveIconBtn(f).click();
    await settle(50);
    w.fake.onRequest = null;
    f.title.value = 'T';
    await drive(f.save());
    assert.equal(json(w, 'mp.tiles'), null);
    assert.equal(listOf(w).length, 2);
    assert.deepEqual(fileKeys(w), [listOf(w)[0].iconId]);
  });

  test('one tile call at a time: a second + Save current and a removal are ignored while one runs; a pick stays live', async () => {
    const { w, store } = await realWorld({ tiles: { colors: ['#111111'] } });
    const f = openOn(store);
    pick(f.iconInput(), [picture()]);
    w.fake.onRequest = holdPuts(500);
    saveIconBtn(f).click();
    await settle(50);
    w.fake.onRequest = null;
    saveIconBtn(f).click();
    saveColorBtn(f).click();
    crossesOf(colorRowOf(f))[0].click();
    tilesOf(colorRowOf(f))[0].click();
    assert.equal(f.color.value, '#111111');
    await settle(1000);
    assert.deepEqual(json(w, 'mp.tiles').colors, ['#111111']);
    assert.equal(json(w, 'mp.tiles').icons.length, 1);
    assert.equal(lastPuts(w), 1);
    crossesOf(colorRowOf(f))[0].click();
    await step();
    assert.deepEqual(json(w, 'mp.tiles').colors, [], 'the next call runs');
  });

  test('Delete removes with an Undo; the focus goes to the next tile and back to the restored one', async () => {
    const { w, store } = await realWorld({ tiles: { icons: [ICON, ICON2, ICON3] }, files: [ICON, ICON2, ICON3] });
    const f = openOn(store);
    await step();
    const row = iconRowOf(f);
    tilesOf(row)[1].focus();
    tilesOf(row)[1].key('Delete');
    await step();
    assert.deepEqual(json(w, 'mp.tiles').icons, [ICON, ICON3]);
    assert.deepEqual(f.doc.toastTexts(), [TILE_WORDS.iconRemoved]);
    assert.equal(f.doc.activeElement, tilesOf(row)[1], 'the tile now at its place');
    f.undo().click();
    await step();
    assert.deepEqual(json(w, 'mp.tiles').icons, [ICON, ICON2, ICON3]);
    assert.equal(f.doc.activeElement, tilesOf(row)[1], 'the restored tile');
  });

  test('the last tile goes to + Save current, and Undo focuses the tile from there; a user who moved on is not pulled back', async () => {
    const { w, store } = await realWorld({ tiles: { colors: ['#111111'] } });
    const f = openOn(store);
    const row = colorRowOf(f);
    tilesOf(row)[0].focus();
    tilesOf(row)[0].key('Delete');
    await step();
    assert.equal(f.doc.activeElement, saveColorBtn(f));
    f.undo().click();
    await step();
    assert.equal(f.doc.activeElement, tilesOf(row)[0]);
    tilesOf(row)[0].key('Delete');
    await step();
    f.title.focus();
    f.undo().click();
    await step();
    assert.deepEqual(json(w, 'mp.tiles').colors, ['#111111']);
    assert.equal(f.doc.activeElement, f.title);
    tilesOf(row)[0].focus();
    crossesOf(row)[0].click();
    await step();
    f.doc.activeElement = f.doc.body;
    f.undo().click();
    await step();
    assert.equal(f.doc.activeElement, tilesOf(row)[0], 'on nothing');
  });

  test('removing the default\'s tile says the default is gone, and Undo brings both back', async () => {
    const { w, store } = await realWorld({ tiles: { icons: [ICON] }, settings: { defaultIconId: ICON }, files: [ICON] });
    const f = openOn(store, { view: 0 });
    crossesOf(iconRowOf(f))[0].click();
    await step();
    assert.deepEqual(f.doc.toastTexts(), [TILE_WORDS.defaultRemoved]);
    f.undo().click();
    await step();
    assert.deepEqual(json(w, 'mp.settings'), { defaultIconId: ICON });
    assert.deepEqual(json(w, 'mp.tiles').icons, [ICON]);
  });

  test('a tile another tab saves shows in the open dialog', async () => {
    const { w, store } = await realWorld();
    const b = w.tab('B');
    stores.push(b.store);
    await finish(b.store.load(), 400);
    const f = openOn(store);
    assert.equal(tilesOf(colorRowOf(f)).length, 0);
    await finish(saveColorTile(b.store, '#abcdef'), 1000);
    await step();
    assert.deepEqual(tilesOf(colorRowOf(f)).map((t) => t.getAttribute('aria-label')), [TILE_WORDS.colorTile('#abcdef')]);
  });

  test('a file read that fails after the open: a New with the untouched default is written without an icon and with no word; a picked icon is said and kept', async () => {
    for (const [label, rule] of [['rejects', { kind: 'error', name: 'UnknownError' }], ['times out', { kind: 'never' }]]) {
      const { w, store } = await realWorld({ tiles: { icons: [ICON] }, settings: { defaultIconId: ICON }, files: [ICON] });
      const f = openOn(store);
      await step();
      assert.equal(captionOf(f), TILE_WORDS.defaultIconCaption, label);
      w.fake.onRequest = ({ op }) => (op === 'get' ? rule : undefined);
      f.title.value = 'T';
      await drive(f.save());
      assert.equal(f.rec.closed, 'saved', label);
      assert.equal(listOf(w)[0].iconId, null, label);
      assert.deepEqual(f.doc.toastTexts(), [], label);

      w.fake.onRequest = null;
      const g = openOn(store);
      await step();
      tilesOf(iconRowOf(g))[0].click();
      w.fake.onRequest = ({ op }) => (op === 'get' ? rule : undefined);
      g.title.value = 'U';
      await drive(g.save());
      assert.equal(g.rec.closed, null, label);
      assert.deepEqual(g.doc.toastTexts(), [WORDS.iconNotRead], label);
      assert.equal(captionOf(g), TILE_WORDS.savedIconCaption, label);
      w.fake.onRequest = null;
      await drive(g.save());
      assert.equal(listOf(w)[0].iconId, ICON, label);
      g.handle.close('x');
    }
  });
});

// ---------- v1.8.2: the reminders (item 5): the line under Remind me, and the default lead times ----------

describe('v1.8.2: the reminders in the task dialog', () => {
  const DEFAULTS = Object.freeze([60, 4320]);
  const engine = (mode, defaults = DEFAULTS) => fakeReminders({ mode, defaults });
  const checked = (r) => r.presets.map((cb) => cb.checked === true);

  async function closeIt(f) {
    f.handle.close('x');
    await microtasks();
  }

  test('the line under Remind me says what becomes of the lead times in the mode at the opening, for New, Edit and View', async () => {
    const want = { locked: W.remindLocked, leaving: W.remindLocked, unknown: W.remindLocked, paused: W.remindPaused, on: W.remindOn };
    for (const [mode, text] of Object.entries(want)) {
      for (const opts of [{ view: null }, {}, { reason: 'Not here.' }]) {
        const reminders = engine(mode);
        const f = open({ ...opts, reminders });
        assert.equal(remUI(f).hint.textContent, text, mode);
        assert.equal(remUI(f).group.getAttribute('aria-describedby'), remUI(f).hint.id);
        // read once, at the opening: a later change of the mode leaves the dialog alone
        reminders.set({ mode: mode === 'on' ? 'locked' : 'on' });
        assert.equal(remUI(f).hint.textContent, text);
        assert.deepEqual(reminders.calls, [], 'the dialog only reads: no press');
        assert.equal(reminders.listeners.size, 0);
        await closeIt(f);
      }
    }
    const none = open({ view: null, reminders: null });
    assert.equal(remUI(none).hint.textContent, W.remindLocked, 'no engine (the preview)');
  });

  test('a New starts with the default lead times while on or paused: task, event, an insert line, without a date too; a Save sends them', async () => {
    for (const mode of ['on', 'paused']) {
      for (const opts of [{}, { kind: 'event', today: '2026-12-19' }, { insert: { place: { before: [], after: ['a'] }, position: 1 } }]) {
        const f = open({ view: null, reminders: engine(mode), ...opts });
        const r = remUI(f);
        assert.deepEqual(checked(r), [false, true], `${mode}: the 1 hour preset`);
        assert.equal(r.chips().length, 1, '3 days as a chip');
        f.title.value = 'T';
        await f.save();
        assert.deepEqual(f.saves[0].fields.reminders, [60, 4320]);
        if (opts.kind === undefined) assert.equal(Object.hasOwn(f.saves[0].fields, 'due'), false, 'no date needed');
        await closeIt(f);
      }
    }
  });

  test('the default lead times are the dialog\'s to change: unchecked and removed they are not sent', async () => {
    const f = open({ view: null, reminders: engine('on') });
    const r = remUI(f);
    check(r.presets[1], false);
    r.xs()[0].click();
    f.title.value = 'T';
    await f.save();
    assert.equal(Object.hasOwn(f.saves[0].fields, 'reminders'), false);
    assert.equal(remUI(f).chips().length, 0);
  });

  test('no default lead times while locked, leaving or unknown, without an engine, or when there are none', async () => {
    for (const reminders of [engine('locked'), engine('leaving'), engine('unknown'), null, engine('on', Object.freeze([])), engine('paused', Object.freeze([]))]) {
      const f = open({ view: null, reminders });
      assert.deepEqual(checked(remUI(f)), [false, false]);
      assert.equal(remUI(f).chips().length, 0);
      f.title.value = 'T';
      await f.save();
      assert.equal(Object.hasOwn(f.saves[0].fields, 'reminders'), false);
      await closeIt(f);
    }
  });

  test('never for Edit, View or Save as new', async () => {
    const view = open({ reason: 'Not here.', reminders: engine('on') });
    assert.equal(remUI(view).chips().length, 0);
    assert.deepEqual(checked(remUI(view)), [false, false]);
    await closeIt(view);
    const f = open({ list: [raw('a')], reminders: engine('on'), save: (req) => (req.mode === 'edit' ? { status: 'missing', fileIds: [] } : { status: 'written', id: 't_new', ctx: {}, fileIds: [] }) });
    assert.deepEqual(checked(remUI(f)), [false, false], 'an Edit shows the item\'s own list');
    f.title.value = 'T2';
    await f.save();
    assert.equal(Object.hasOwn(f.saves[0].fields, 'reminders'), false);
    await f.dialogs.opened[1].click('new');
    assert.equal(Object.hasOwn(f.saves[1].fields, 'reminders'), false, 'Save as new');
  });

  test('reminders is the engine or null', () => {
    for (const reminders of [{}, 'on', 5, { state: 'on' }]) {
      assert.throws(() => open({ view: null, reminders }), /^TypeError: openTaskDialog: reminders must be the reminders engine or null$/);
    }
  });
});

// v2.0.0 (O16): the Edit and View dialogs say when the item was made, first in the foot that never scrolls (R1-1a-1)
describe('the Created line', () => {
  const NOW = new Date(2026, 11, 19, 10).getTime();
  const NOV = new Date(2026, 10, 28, 12).getTime();
  beforeEach(() => {
    mock.timers.reset();
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW });
  });
  const lineOf = (f) => f.element.byClass('task-created');
  const firstOfFoot = (f) => f.element.byClass('dlg-actions')[0].children[0];

  test('Edit: first in the foot, for a task and an event, from createdAt and not the clock', async () => {
    for (const extra of [{}, { kind: 'event', due: '2026-12-21' }]) {
      const f = open({ list: [raw('a', { createdAt: NOV, ...extra })] });
      assert.equal(lineOf(f).length, 1);
      assert.equal(lineOf(f)[0].tagName, 'P');
      assert.equal(lineOf(f)[0].textContent, 'Created Nov 28');
      assert.equal(firstOfFoot(f), lineOf(f)[0]);
      f.handle.close('x');
      await microtasks();
    }
  });

  test('View (read-only): the same line, with the year when it is not this one', () => {
    const f = open({ list: [raw('a', { createdAt: new Date(2025, 10, 28, 12).getTime() })], reason: 'read-only' });
    assert.equal(lineOf(f)[0].textContent, 'Created Nov 28, 2025');
    assert.equal(firstOfFoot(f), lineOf(f)[0]);
  });

  test('none in New, and none for an item without a usable createdAt', async () => {
    for (const options of [{ view: null }, { list: [raw('a', { createdAt: null })] }, { list: [raw('a', { createdAt: 'yesterday' })] }]) {
      const f = open(options);
      assert.equal(lineOf(f).length, 0, JSON.stringify(options));
      f.handle.close('x');
      await microtasks();
    }
  });
});
