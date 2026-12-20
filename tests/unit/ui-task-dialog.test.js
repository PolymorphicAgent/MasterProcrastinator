// tests/unit/ui-task-dialog.test.js (v1.3.7, Part 3; the brief's "ui-task-dialog.test.js" item): src/ui/dialog-task.js in Node, through its seams: a recording `save`, a
// fake `dialogs` (`openDialog` and `topDialog`: it records the options and the busy state, and drives `onAction` and the keys of the elements the module registers
// handlers on) and a fake `cache` (a blob cache over the records the dialog gives it). The fake document below is written for this file (a tree with the members the
// dialog, card.js' `showFile` and `filePill` and toasts.js use, a color input that expands `#abc`, a date input that drops an invalid date, events that bubble).
// Focus, Esc and the real `<dialog>` stay in the e2e specs.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): no in-flight flag; no flag on the question; the target
// sent as `{ index }`; the scope never closed; Enter on any input saves; (fix1) Save as new with `removeIds: []`; the icon input not reset after a pick; the in-flight guard
// dropped from a stored row's ✕; only the clicked row marked for a shared file id; no focus move after a staged row's ✕; `close` not forgetting the dialog at once.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { listView } from '../../src/core/schema.js';
import { openTaskDialog, taskDialogState } from '../../src/ui/dialog-task.js';
import { WORDS } from '../../src/ui/list-model.js';
import { TASK_WORDS as W } from '../../src/ui/task-model.js';
import { SWATCHES } from '../../src/theme/presets.js';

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

/** A fake `dialogs`: every dialog it opens is a record with the options, the busy history and a result the test can read. */
function fakeDialogs(doc) {
  const stack = [];
  const opened = [];
  const api = {
    opened,
    openDialog(d, opts) {
      const element = new El(d, 'dialog');
      const body = new El(d, 'div');
      body.className = 'dlg-body';
      element.append(body);
      for (const c of Array.isArray(opts.content) ? opts.content : [opts.content]) body.append(c);
      const bar = new El(d, 'div');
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

/** A scriptable store: views of a raw list, `itemJSON`, a state, and a file store over `records`. */
function fakeStore(list, { state = READY, records = {} } = {}) {
  const s = {
    list,
    st: state,
    records,
    tasks: () => ({ views: listView(s.list) }),
    state: () => s.st,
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
  last = null;
  await microtasks();
  mock.timers.reset();
});
let last = null;

/**
 * Open a dialog over a fake world. `scripts.save` is what the recording `save` answers (a function of the request, or a result); the default is a written
 * result with the id of the item (`t_new` for a new one).
 */
function open({ list = [raw('a')], view, reason = null, state, records = {}, save } = {}) {
  const doc = fakeDoc();
  const store = fakeStore(list, { state, records });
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
    store, raster: { svg() {}, bitmap() {} }, report: (...args) => reports.push(args), view: v, reason, save: saveFn, dialogs: { openDialog: dialogs.openDialog, topDialog: dialogs.topDialog }, cache: cache.make,
  });
  const rec = dialogs.opened[0];
  const fx = {
    doc, store, dialogs, cache, saves, reports, gates, handle, rec, element: handle.element,
    inputs: (type) => handle.element.find((n) => n.tagName === 'INPUT' && n.type === type),
    get title() { return handle.element.find((n) => n.tagName === 'INPUT' && n.type === 'text')[0]; },
    get date() { return handle.element.find((n) => n.tagName === 'INPUT' && n.type === 'date')[0]; },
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
    const hint = down.element.byClass('hint-line')[0];
    assert.equal(hint.hidden, false);
    assert.equal(hint.textContent, WORDS.filesDown);
    assert.equal(down.btn(W.addFiles).getAttribute('aria-describedby'), hint.id);
    down.handle.close('x');
    await microtasks();
    const up = open({ list: [raw('a')] });
    assert.equal(up.element.byClass('hint-line')[0].hidden, true);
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
