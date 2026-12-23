// tests/unit/ui-select-mode.test.js (v1.4.3, Part 4b; the brief's "ui-select-mode.test.js" item): src/ui/select-mode.js in Node, with no browser. The module runs over a small fake
// page (the bar's ids, a card with a selection box), a fake list (the selection API of list.js over the REAL store's fresh views, so the ids, the counts and the classes are
// the store's) and the real store of tests/helpers/store-world.js, so each action's call, result, toast and Undo are the real ones. The menu, the question and the toast are the
// module's seams (`options.menu`, `options.ask`, `options.toast`): a recorded call each, the toast's `closed` a promise the test settles. `mock.timers` drives the clock.
//
// Cases: the required functions; on, off and toggle (the body class, the bar, the pressed state, the page listeners and the observer); the bar's count, note and reasons per
// state; Complete, Move, Set color and Delete (the call, when the ids are read, the toast, the Undo, clear or keep); an emptied selection; the in-flight flag; the Undo
// guard; `--bulk-room`; the focus when leaving; destroy.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): the reason toast always shown (the guard rows); the ids
// read at the menu's open (the menu-prune rows); the flag released only on success (the rejection row) or not at all (the second-click rows); the ids of Delete not read again
// after the question; `confirmedInline` passed; Complete or Delete not clearing the selection, Move or Set color clearing it; the Undo from a snapshot; the observer or the
// page listeners left on after leaving; the focus rules.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { FakeEl } from '../helpers/fake-ui-dom.js';
import { finish, item, settle, storeWorld } from '../helpers/store-world.js';
import { sealedLocal } from '../helpers/seal.js';
import { isPastEvent } from '../../src/core/schema.js';
import { createSelectMode } from '../../src/ui/select-mode.js';
import { WORDS } from '../../src/ui/list-model.js';
import { SWATCHES } from '../../src/theme/presets.js';

const NOW = new Date(2026, 11, 19, 10, 0, 0).getTime();
const stores = [];
beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW }));
afterEach(async () => {
  try {
    await finish(Promise.all(stores.splice(0).map((s) => s.close())), 120000);
  } catch {
    // nothing more to wait for
  }
  mock.timers.reset();
});

// ---------- the fake page ----------

class El extends FakeEl {
  constructor(doc, tag) {
    super(doc, tag);
    this.classSet = new Set();
    this.classList = {
      toggle: (c, force) => {
        const on = force === undefined ? !this.classSet.has(c) : force;
        if (on) this.classSet.add(c);
        else this.classSet.delete(c);
        return on;
      },
      contains: (c) => this.classSet.has(c),
    };
    this.style = { map: new Map(), setProperty(k, v) { this.map.set(k, v); }, removeProperty(k) { this.map.delete(k); } };
    this.rectHeight = 0;
    this.focused = 0;
  }

  getBoundingClientRect() { return { height: this.rectHeight }; }
  focus() { super.focus(); this.focused += 1; }
  closest(selector) {
    for (let n = this; n !== null; n = n.parent) {
      if (selector === 'li' && n.tagName === 'LI') return n;
      if (selector === '.selbox' && n.className.split(' ').includes('selbox')) return n;
    }
    return null;
  }
}

class FakeObserver {
  static instances = [];

  constructor(fn) { this.fn = fn; this.observed = []; this.disconnected = false; FakeObserver.instances.push(this); }
  observe(el) { this.observed.push(el); }
  disconnect() { this.disconnected = true; }
}

function makePage({ observer = true } = {}) {
  FakeObserver.instances = [];
  const docListeners = new Map();
  const doc = {
    activeElement: null,
    defaultView: observer ? { ResizeObserver: FakeObserver } : {},
    createElement: (tag) => new El(doc, tag),
    getElementById: (id) => doc.body.byId(id),
    addEventListener(type, fn) { docListeners.set(type, [...(docListeners.get(type) ?? []), fn]); },
    removeEventListener(type, fn) { docListeners.set(type, (docListeners.get(type) ?? []).filter((f) => f !== fn)); },
    docListeners,
  };
  doc.body = new El(doc, 'body');
  doc.documentElement = new El(doc, 'html');
  const make = (tag, id, text = '') => {
    const e = new El(doc, tag);
    e.id = id;
    if (text !== '') e.textContent = text;
    return e;
  };
  const bar = make('section', 'bulk-bar');
  bar.hidden = true;
  const count = make('span', 'bulk-count');
  const b = new El(doc, 'b');
  b.textContent = '0';
  count.append(b, ' selected');
  const note = make('span', 'bulk-note', WORDS.bulkEventsNote);
  note.hidden = true;
  const buttons = {};
  for (const [id, text] of [['bulk-complete', WORDS.bulkComplete], ['bulk-move', WORDS.bulkMove], ['bulk-color', WORDS.bulkColor], ['bulk-delete', WORDS.bulkDelete], ['bulk-cancel', WORDS.bulkCancel]]) {
    buttons[id] = make('button', id, text);
  }
  bar.append(count, buttons['bulk-complete'], buttons['bulk-move'], buttons['bulk-color'], buttons['bulk-delete'], note, buttons['bulk-cancel']);
  const selectButton = make('button', 'select-button', WORDS.selectButton);
  // one card: li[data-key] > label.selbox > input
  const li = new El(doc, 'li');
  li.setAttribute('data-key', 't_a');
  const label = new El(doc, 'label');
  label.className = 'selbox';
  const box = new El(doc, 'input');
  label.append(box);
  li.append(label);
  doc.body.append(selectButton, bar, li);
  return { doc, bar, count: b, note, buttons, selectButton, box, li, docListeners, observers: FakeObserver.instances };
}

// ---------- the fake list over the real store's views ----------

function fakeList(store) {
  const s = { on: false, ids: new Set(), listeners: new Set(), gate: null, calls: [], query: '', sort: 'manual', type: 'all', focusResult: true };
  const notify = () => { for (const fn of [...s.listeners]) fn(); };
  const list = {
    s,
    setSelecting(on) {
      s.calls.push(['setSelecting', on]);
      const changed = s.on !== on || s.ids.size > 0;
      s.on = on;
      s.ids.clear();
      if (changed) notify();
    },
    selecting: () => s.on,
    selection() {
      if (!s.on) return Object.freeze({ on: false, ids: Object.freeze([]), tasks: 0, events: 0, inline: 0, live: 0 });
      const ids = [];
      let events = 0;
      let inline = 0;
      let live = 0;
      for (const v of store.tasks().views) {
        if (typeof v.id !== 'string' || !s.ids.has(v.id)) continue;
        ids.push(v.id);
        if (v.kind === 'event') events += 1;
        if (v.holdsInline === true) inline += 1;
        if (v.completed !== true && !isPastEvent(v, Date.now())) live += 1;
      }
      return Object.freeze({ on: true, ids: Object.freeze(ids), tasks: ids.length - events, events, inline, live });
    },
    clearSelection() {
      s.calls.push(['clearSelection']);
      const changed = s.ids.size > 0;
      s.ids.clear();
      if (changed) notify();
    },
    onSelection(fn) { s.listeners.add(fn); return () => s.listeners.delete(fn); },
    setReasonGate(fn) { s.gate = fn; },
    focusCardControl(id) { s.calls.push(['focus', id]); return s.focusResult; },
    state: () => ({ query: s.query, sort: s.sort, type: s.type }),
    /** Test helpers: select or deselect ids as a click would. */
    pick(...ids) { for (const id of ids) s.ids.add(id); notify(); },
    drop(...ids) { for (const id of ids) s.ids.delete(id); notify(); },
  };
  return list;
}

// ---------- the seams ----------

function seams() {
  const toasts = [];
  const menus = [];
  const asks = [];
  return {
    toasts,
    menus,
    asks,
    toast(opts) {
      let resolve;
      const closed = new Promise((r) => { resolve = r; });
      const rec = { opts, closed, close: (why = 'timeout') => resolve(why) };
      toasts.at(-1)?.close('replaced'); // toasts.js shows one at a time: a new toast ends the old one
      toasts.push(rec);
      return { element: null, close: () => resolve('closed'), closed };
    },
    menu(anchor, items, opts) {
      const handle = { element: {}, close() {} };
      menus.push({ anchor, items, opts, handle });
      return handle;
    },
    ask(opts) {
      let resolve;
      const result = new Promise((r) => { resolve = r; });
      asks.push({ opts, answer: (v) => resolve(v) });
      return result;
    },
  };
}

// ---------- the world ----------

const task = (id, extra = {}) => item(id, { title: id, color: undefined, ...extra });
const event = (id, extra = {}) => item(id, { title: id, kind: 'event', due: '2026-12-19', dueTime: '', endTime: '', ...extra });
const inlineTask = (id) => item(id, { title: id, attachments: [{ name: 'old.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,aGk=' }] });

/** The mixed list of the brief: tasks Alpha..., one completed, one event, one inline. */
const MIXED = () => [
  task('t_a'), task('t_x', { completed: true, completedAt: 1_799_000_100_000 }), task('t_b'), event('t_ev'), task('t_c', { color: '#60a5fa' }), task('t_d'), inlineTask('t_i'),
];

async function mount(list = MIXED(), { observer = true, over = {} } = {}) {
  const w = storeWorld({ initial: sealedLocal(JSON.stringify(list)), files: [] });
  const t = w.tab('A');
  stores.push(t.store);
  await finish(t.store.load(), 400);
  await t.store.idle();
  const calls = { updateItems: [], moveItems: [], removeItems: [] };
  const wrap = (name) => (...args) => {
    calls[name].push(args);
    return (over[name] ?? t.store[name])(...args);
  };
  const store = {
    ...t.store, updateItems: wrap('updateItems'), moveItems: wrap('moveItems'), removeItems: wrap('removeItems'),
    ...(over.state === undefined ? {} : { state: over.state }), ...(over.mutateTasks === undefined ? {} : { mutateTasks: over.mutateTasks }),
  };
  const handlers = [];
  store.on = (type, fn) => {
    handlers.push([type, fn]);
    return () => { const at = handlers.findIndex((h) => h[1] === fn); if (at >= 0) handlers.splice(at, 1); };
  };
  const emit = (type) => { for (const [ty, fn] of [...handlers]) if (ty === type) fn({}); };
  const page = makePage({ observer });
  const lst = fakeList(store);
  const sm = seams();
  const pressed = [];
  const shell = { setSelectPressed: (on) => pressed.push(on) };
  const menuHandles = [];
  const select = createSelectMode(page.doc, {
    store, list: lst, shell, onSelectMenu: (h) => menuHandles.push(h), toast: sm.toast, menu: sm.menu, ask: sm.ask,
  });
  const stored = () => JSON.parse(w.read('hw.tasks'));
  const press = async (button) => {
    button.click();
    await settle(50);
  };
  return { w, t, store, calls, page, list: lst, sm, pressed, menuHandles, select, stored, press, emit, handlers };
}

const reasonNode = (page, name) => page.doc.getElementById(`bulk-reason-${name}`);
const toastTexts = (m) => m.sm.toasts.map((x) => x.opts.text);
const chooseItem = (menu, label) => {
  const it = menu.items.find((i) => i.label === label);
  assert.ok(it, `menu item ${label}`);
  it.onSelect();
};

// ---------- the required pieces ----------

describe('createSelectMode: what it requires', () => {
  // Changes on purpose in v1.4.4: the Set color menu reads the saved colors, so the store needs `group` too.
  test('a store without updateItems, moveItems, removeItems, state, on or group is a TypeError naming it', async () => {
    const m = await mount();
    m.select.destroy();
    for (const name of ['updateItems', 'moveItems', 'removeItems', 'state', 'on', 'group']) {
      const store = { ...m.store, [name]: undefined };
      assert.throws(() => createSelectMode(m.page.doc, { store, list: m.list, shell: { setSelectPressed() {} } }),
        (e) => e instanceof TypeError && e.message === `createSelectMode: store must have ${name}`, name);
    }
  });

  test('a list without one of the selection functions, a shell without setSelectPressed and a bad doc or option are TypeErrors', async () => {
    const m = await mount();
    m.select.destroy();
    const ok = { store: m.store, list: m.list, shell: { setSelectPressed() {} } };
    for (const name of ['setSelecting', 'selecting', 'selection', 'clearSelection', 'onSelection', 'setReasonGate', 'focusCardControl', 'state']) {
      assert.throws(() => createSelectMode(m.page.doc, { ...ok, list: { ...m.list, [name]: undefined } }), new RegExp(`^TypeError: createSelectMode: list must have ${name}$`), name);
    }
    assert.throws(() => createSelectMode(m.page.doc, { ...ok, shell: {} }), /^TypeError: createSelectMode: shell must have setSelectPressed$/);
    assert.throws(() => createSelectMode(null, ok), /^TypeError: createSelectMode: doc must be a document$/);
    assert.throws(() => createSelectMode(m.page.doc, { ...ok, onSelectMenu: 3 }), /onSelectMenu must be a function/);
    assert.throws(() => createSelectMode(m.page.doc, { ...ok, ask: 3 }), /ask must be a function/);
  });

  test('a page without one of the bar\'s ids is a TypeError naming it', async () => {
    for (const id of ['bulk-bar', 'bulk-count', 'bulk-complete', 'bulk-move', 'bulk-color', 'bulk-delete', 'bulk-note', 'bulk-cancel', 'select-button']) {
      const m = await mount();
      m.select.destroy();
      m.page.doc.body.byId(id).remove();
      assert.throws(() => createSelectMode(m.page.doc, { store: m.store, list: m.list, shell: { setSelectPressed() {} } }),
        (e) => e instanceof TypeError && e.message === `createSelectMode: the page has no #${id}`, id);
      await finish(m.t.store.close(), 400);
      stores.pop();
    }
  });
});

// ---------- on, off, toggle ----------

describe('select mode: on, off and toggle', () => {
  test('on turns the list\'s mode on: the body class, the bar, the pressed state; off turns every one back; toggle flips', async () => {
    const m = await mount();
    assert.equal(m.select.selecting(), false);
    assert.equal(m.page.bar.hidden, true);
    m.select.on();
    assert.deepEqual(m.list.s.calls.at(-1), ['setSelecting', true]);
    assert.equal(m.page.doc.body.classList.contains('selecting'), true);
    assert.equal(m.page.bar.hidden, false);
    assert.deepEqual(m.pressed, [true]);
    assert.equal(m.select.selecting(), true);
    m.select.off();
    assert.equal(m.page.doc.body.classList.contains('selecting'), false);
    assert.equal(m.page.bar.hidden, true);
    assert.deepEqual(m.pressed, [true, false]);
    m.select.toggle();
    assert.equal(m.select.selecting(), true);
    m.select.toggle();
    assert.equal(m.select.selecting(), false);
    assert.deepEqual(m.pressed, [true, false, true, false]);
  });

  test('on while on and off while off do nothing; Cancel leaves; nothing is written', async () => {
    const m = await mount();
    const before = m.w.read('hw.tasks');
    m.select.off();
    assert.equal(m.list.s.calls.length, 0, 'off while off');
    m.select.on();
    m.select.on();
    assert.equal(m.list.s.calls.filter((c) => c[0] === 'setSelecting').length, 1, 'on while on');
    await m.press(m.page.buttons['bulk-cancel']);
    assert.equal(m.select.selecting(), false);
    assert.equal(m.w.read('hw.tasks'), before);
    assert.deepEqual(m.calls, { updateItems: [], moveItems: [], removeItems: [] });
  });

  test('the page listeners (input, change, click) and the observer exist only while select mode is on', async () => {
    const m = await mount();
    const names = ['input', 'change', 'click'];
    for (const n of names) assert.equal((m.page.docListeners.get(n) ?? []).length, 0, n);
    assert.equal(m.page.observers.length, 0);
    m.select.on();
    for (const n of names) assert.equal(m.page.docListeners.get(n).length, 1, n);
    assert.equal(m.page.observers.length, 1);
    assert.deepEqual(m.page.observers[0].observed, [m.page.bar]);
    m.select.off();
    for (const n of names) assert.equal(m.page.docListeners.get(n).length, 0, `${n} removed`);
    assert.equal(m.page.observers[0].disconnected, true);
  });
});

// ---------- the bar ----------

describe('the bar: the count, the note and each button\'s reason', () => {
  test('nothing selected: the count is 0, the note hidden, all four buttons aria-disabled with selectFirst as title and description', async () => {
    const m = await mount();
    m.select.on();
    assert.equal(m.page.count.textContent, '0');
    assert.equal(m.page.note.hidden, true);
    for (const [id, name] of [['bulk-complete', 'complete'], ['bulk-move', 'move'], ['bulk-color', 'color'], ['bulk-delete', 'delete']]) {
      const b = m.page.buttons[id];
      assert.equal(b.getAttribute('aria-disabled'), 'true', id);
      assert.equal(b.getAttribute('title'), WORDS.selectFirst, id);
      assert.equal(b.getAttribute('aria-describedby'), `bulk-reason-${name}`, id);
      assert.equal(reasonNode(m.page, name).textContent, WORDS.selectFirst, id);
      assert.equal(reasonNode(m.page, name).hidden, true);
    }
    assert.equal(m.page.buttons['bulk-cancel'].getAttribute('aria-disabled'), null);
  });

  test('tasks selected: the count follows, every button is enabled with no title, Complete describes nothing (no events)', async () => {
    const m = await mount();
    m.select.on();
    m.list.pick('t_a', 't_b');
    assert.equal(m.page.count.textContent, '2');
    for (const id of ['bulk-complete', 'bulk-move', 'bulk-color', 'bulk-delete']) {
      const b = m.page.buttons[id];
      assert.equal(b.getAttribute('aria-disabled'), null, id);
      assert.equal(b.getAttribute('title'), null, id);
      assert.equal(b.getAttribute('aria-describedby'), null, id);
    }
    assert.equal(m.page.note.hidden, true);
  });

  test('an event and a task selected: the note shows and Complete is described by it; only an event: no note, Complete says bulkOnlyEvents, the others work', async () => {
    const m = await mount();
    m.select.on();
    m.list.pick('t_a', 't_ev');
    assert.equal(m.page.note.hidden, false);
    assert.equal(m.page.buttons['bulk-complete'].getAttribute('aria-disabled'), null);
    assert.equal(m.page.buttons['bulk-complete'].getAttribute('aria-describedby'), 'bulk-note');
    m.list.drop('t_a');
    assert.equal(m.page.note.hidden, true);
    assert.equal(m.page.buttons['bulk-complete'].getAttribute('aria-disabled'), 'true');
    assert.equal(m.page.buttons['bulk-complete'].getAttribute('title'), WORDS.bulkOnlyEvents);
    for (const id of ['bulk-move', 'bulk-color', 'bulk-delete']) assert.equal(m.page.buttons[id].getAttribute('aria-disabled'), null, id);
  });

  test('only completed items: Move says bulkNoneActive; only the inline item: Delete says bulkOnlyInline; a query, a type and a sort each give Move its reason', async () => {
    const m = await mount();
    m.select.on();
    m.list.pick('t_x');
    assert.equal(m.page.buttons['bulk-move'].getAttribute('title'), WORDS.bulkNoneActive);
    m.list.drop('t_x');
    m.list.pick('t_i');
    assert.equal(m.page.buttons['bulk-delete'].getAttribute('title'), WORDS.bulkOnlyInline);
    assert.equal(m.page.buttons['bulk-delete'].getAttribute('aria-describedby'), 'bulk-reason-delete');
    m.list.pick('t_a');
    assert.equal(m.page.buttons['bulk-delete'].getAttribute('aria-disabled'), null, 'one more item: Delete works');
    assert.equal(m.page.buttons['bulk-delete'].getAttribute('title'), null, 'the title is removed again');
    m.list.s.query = 'a';
    m.select.refresh();
    assert.equal(m.page.buttons['bulk-move'].getAttribute('title'), WORDS.moveSearch);
    m.list.s.query = '';
    m.list.s.type = 'tasks';
    m.select.refresh();
    assert.equal(m.page.buttons['bulk-move'].getAttribute('title'), WORDS.moveFilter);
    m.list.s.type = 'all';
    m.list.s.sort = 'title';
    m.select.refresh();
    assert.equal(m.page.buttons['bulk-move'].getAttribute('title'), WORDS.moveSort);
    m.list.s.sort = 'manual';
    m.select.refresh();
    assert.equal(m.page.buttons['bulk-move'].getAttribute('aria-disabled'), null);
  });

  test('a store that refuses every write puts its reason on all four buttons, first', async () => {
    const m = await mount(MIXED(), { over: { state: () => ({ phase: 'ready', readOnly: 'quota', inline: { moving: false } }) } });
    m.select.on();
    m.list.pick('t_a');
    const reasons = ['bulk-complete', 'bulk-move', 'bulk-color', 'bulk-delete'].map((id) => m.page.buttons[id].getAttribute('title'));
    assert.equal(new Set(reasons).size, 1);
    assert.notEqual(reasons[0], null);
    assert.notEqual(reasons[0], WORDS.selectFirst);
    for (const id of ['bulk-complete', 'bulk-move', 'bulk-color', 'bulk-delete']) assert.equal(m.page.buttons[id].getAttribute('aria-disabled'), 'true', id);
  });

  test('a click on a disabled button shows its reason as an error toast and writes nothing; a click on Move\'s opens no menu', async () => {
    const m = await mount();
    m.select.on();
    for (const id of ['bulk-complete', 'bulk-move', 'bulk-color', 'bulk-delete']) await m.press(m.page.buttons[id]);
    assert.deepEqual(toastTexts(m), [WORDS.selectFirst, WORDS.selectFirst, WORDS.selectFirst, WORDS.selectFirst]);
    assert.ok(m.sm.toasts.every((x) => x.opts.kind === 'error' && !x.opts.action));
    assert.equal(m.sm.menus.length, 0);
    assert.equal(m.sm.asks.length, 0);
    assert.deepEqual(m.calls, { updateItems: [], moveItems: [], removeItems: [] });
  });

  test('the bar follows the store\'s state and change events: a store that turns read-only puts its reason on the buttons; both subscriptions are removed at destroy', async () => {
    let state = { phase: 'ready', readOnly: null, inline: { moving: false } };
    const m = await mount(MIXED(), { over: { state: () => state } });
    m.select.on();
    m.list.pick('t_a');
    assert.equal(m.page.buttons['bulk-complete'].getAttribute('aria-disabled'), null);
    state = { phase: 'ready', readOnly: 'quota', inline: { moving: false } };
    m.emit('state');
    assert.equal(m.page.buttons['bulk-complete'].getAttribute('aria-disabled'), 'true');
    state = { phase: 'ready', readOnly: null, inline: { moving: false } };
    m.emit('change');
    assert.equal(m.page.buttons['bulk-complete'].getAttribute('aria-disabled'), null);
    assert.deepEqual(m.handlers.map((h) => h[0]).sort(), ['change', 'state']);
    m.select.destroy();
    assert.equal(m.handlers.length, 0);
  });

  test('the bar follows what the page does after a click or an input (a drawn bar one timer later)', async () => {
    const m = await mount();
    m.select.on();
    m.list.pick('t_a');
    m.list.s.query = 'a';
    assert.equal(m.page.buttons['bulk-move'].getAttribute('aria-disabled'), null, 'not drawn yet');
    for (const fn of m.page.docListeners.get('input')) fn({});
    for (const fn of m.page.docListeners.get('input')) fn({});
    await settle(5);
    assert.equal(m.page.buttons['bulk-move'].getAttribute('title'), WORDS.moveSearch);
  });
});

// ---------- Complete ----------

describe('✓ Complete', () => {
  test('one updateItems call with the ids read at the click, then the toast with its Undo; the selection is cleared after a written result', async () => {
    const m = await mount();
    m.select.on();
    m.list.pick('t_a', 't_b', 't_ev', 't_x', 't_i');
    await m.press(m.page.buttons['bulk-complete']);
    assert.equal(m.calls.updateItems.length, 1);
    assert.deepEqual(m.calls.updateItems[0], [['t_a', 't_x', 't_b', 't_ev', 't_i'], { completed: true }]);
    const t = m.sm.toasts.at(-1);
    assert.equal(t.opts.text, '2 completed, 1 skipped: files not in storage yet, 1 event left alone, 1 already completed');
    assert.equal(t.opts.kind, 'info');
    assert.equal(t.opts.action.label, WORDS.undo);
    assert.equal(t.opts.action.undo, true);
    const s = m.stored();
    for (const id of ['t_a', 't_b']) {
      const it = s.find((x) => x.id === id);
      assert.equal(it.completed, true, id);
      assert.equal(typeof it.completedAt, 'number', id);
      assert.equal(it.updatedAt, it.completedAt, id);
    }
    assert.equal(s.find((x) => x.id === 't_ev').completed, false, 'the event is left alone');
    assert.equal(s.find((x) => x.id === 't_i').completed, false, 'the inline item is left alone');
    assert.deepEqual(m.list.s.calls.at(-1), ['clearSelection']);
    assert.deepEqual(m.list.selection().ids, []);
  });

  test('the Undo restores the stored list but updatedAt, from the store\'s own results; its own toast says nothing when everything came back', async () => {
    const m = await mount();
    const before = m.stored();
    m.select.on();
    m.list.pick('t_a', 't_b');
    await m.press(m.page.buttons['bulk-complete']);
    m.sm.toasts.at(-1).opts.action.run();
    await settle(50);
    const strip = (list) => list.map((x) => ({ ...x, updatedAt: 0 }));
    assert.deepEqual(strip(m.stored()), strip(before));
    assert.equal(m.sm.toasts.length, 1, 'an Undo that undid everything shows nothing');
  });

  test('an Undo of an item another tab deleted since says so (bulkUndoNone, an error) and does not claim a success', async () => {
    let real;
    // the other tab's delete happens just before the Undo's own write
    const m = await mount(MIXED(), { over: { mutateTasks: async (apply, opts) => { await real((list) => list.filter((x) => x.id !== 't_a'), { name: 'other tab' }); return real(apply, opts); } } });
    real = m.t.store.mutateTasks;
    m.select.on();
    m.list.pick('t_a');
    await m.press(m.page.buttons['bulk-complete']);
    m.sm.toasts[0].opts.action.run();
    await settle(50);
    assert.equal(m.sm.toasts.length, 2);
    assert.equal(m.sm.toasts[1].opts.text, WORDS.bulkUndoNone);
    assert.equal(m.sm.toasts[1].opts.kind, 'error');
    assert.equal(m.stored().some((x) => x.id === 't_a'), false, 'nothing was put back');
  });

  test('a result that wrote nothing (already completed) keeps the selection and offers no Undo', async () => {
    const m = await mount();
    m.select.on();
    m.list.pick('t_x');
    await m.press(m.page.buttons['bulk-complete']);
    assert.equal(m.sm.toasts.at(-1).opts.text, '1 already completed');
    assert.equal(m.sm.toasts.at(-1).opts.action, null);
    assert.deepEqual(m.list.selection().ids, ['t_x']);
    assert.equal(m.list.s.calls.some((c) => c[0] === 'clearSelection'), false);
  });
});

// ---------- Move ----------

describe('Move ▾', () => {
  test('the menu: heading and label with the count, To top and To bottom of Active; onSelectMenu gets the handle; the bar\'s button is the anchor', async () => {
    const m = await mount();
    m.select.on();
    m.list.pick('t_b', 't_d');
    await m.press(m.page.buttons['bulk-move']);
    assert.equal(m.sm.menus.length, 1);
    const menu = m.sm.menus[0];
    assert.equal(menu.anchor, m.page.buttons['bulk-move']);
    assert.deepEqual(menu.items.map((i) => i.heading ?? i.label), [WORDS.bulkMoveMenu(2), WORDS.bulkToTop, WORDS.bulkToBottom]);
    assert.equal(menu.opts.label, WORDS.bulkMoveMenu(2));
    assert.equal(menu.opts.focus, 'first');
    assert.deepEqual(m.menuHandles, [menu.handle]);
    assert.deepEqual(m.calls.moveItems, [], 'nothing is sent at the open');
  });

  test('To top: one moveItems call, the selection in list order at the start, nothing stamped; the Undo restores byte for byte; the selection is kept', async () => {
    const m = await mount();
    const before = m.w.read('hw.tasks');
    m.select.on();
    m.list.pick('t_d', 't_b');
    await m.press(m.page.buttons['bulk-move']);
    chooseItem(m.sm.menus[0], WORDS.bulkToTop);
    await settle(50);
    assert.deepEqual(m.calls.moveItems, [[['t_b', 't_d'], { top: true }]]);
    assert.deepEqual(m.stored().map((x) => x.id).slice(0, 2), ['t_b', 't_d']);
    assert.ok(m.stored().every((x) => x.updatedAt === 1_799_000_000_000 || x.id === 't_x'), 'nothing stamped');
    const t = m.sm.toasts.at(-1);
    assert.equal(t.opts.text, '2 moved to the top');
    assert.ok(t.opts.action);
    assert.deepEqual(m.list.selection().ids, ['t_b', 't_d'], 'Move keeps the selection');
    assert.equal(m.list.s.calls.some((c) => c[0] === 'clearSelection'), false);
    t.opts.action.run();
    await settle(50);
    assert.equal(m.w.read('hw.tasks'), before);
  });

  test('To bottom puts them last; a second To top of items already there says "Already at the top." with no Undo', async () => {
    const m = await mount();
    m.select.on();
    m.list.pick('t_a', 't_b');
    await m.press(m.page.buttons['bulk-move']);
    chooseItem(m.sm.menus[0], WORDS.bulkToBottom);
    await settle(50);
    assert.deepEqual(m.stored().map((x) => x.id).slice(-2), ['t_a', 't_b']);
    assert.equal(m.sm.toasts.at(-1).opts.text, '2 moved to the bottom');
    await m.press(m.page.buttons['bulk-move']);
    chooseItem(m.sm.menus[1], WORDS.bulkToBottom);
    await settle(50);
    assert.equal(m.sm.toasts.at(-1).opts.text, WORDS.atBottom);
    assert.equal(m.sm.toasts.at(-1).opts.action, null);
  });

  test('a completed item in the selection counts as not active and stays where it is', async () => {
    const m = await mount();
    m.select.on();
    m.list.pick('t_b', 't_x');
    await m.press(m.page.buttons['bulk-move']);
    chooseItem(m.sm.menus[0], WORDS.bulkToTop);
    await settle(50);
    assert.equal(m.sm.toasts.at(-1).opts.text, '1 moved to the top, 1 not active');
    assert.equal(m.stored()[0].id, 't_b');
  });

  test('a fact that changed under the open menu (the sort) is checked again at the choice: its reason is shown and nothing is sent', async () => {
    const m = await mount();
    m.select.on();
    m.list.pick('t_a');
    await m.press(m.page.buttons['bulk-move']);
    m.list.s.sort = 'title';
    chooseItem(m.sm.menus[0], WORDS.bulkToTop);
    await settle(50);
    assert.deepEqual(m.calls.moveItems, []);
    assert.equal(m.sm.toasts.at(-1).opts.text, WORDS.moveSort);
    assert.equal(m.sm.toasts.at(-1).opts.kind, 'error');
  });

  test('the ids are read at the menu\'s CHOICE: a prune between the open and the choice is what the store gets; an emptied selection sends nothing', async () => {
    const m = await mount();
    m.select.on();
    m.list.pick('t_b', 't_d');
    await m.press(m.page.buttons['bulk-move']);
    m.list.drop('t_b'); // a draw pruned it under the open menu
    chooseItem(m.sm.menus[0], WORDS.bulkToTop);
    await settle(50);
    assert.deepEqual(m.calls.moveItems, [[['t_d'], { top: true }]]);
    // now empty: another open, then everything pruned before the choice
    m.list.pick('t_a');
    await m.press(m.page.buttons['bulk-move']);
    m.list.drop('t_d', 't_a');
    chooseItem(m.sm.menus[1], WORDS.bulkToBottom);
    await settle(50);
    assert.equal(m.calls.moveItems.length, 1, 'no second call');
    assert.equal(m.sm.toasts.at(-1).opts.text, WORDS.bulkNoneLeft);
    assert.equal(m.sm.toasts.at(-1).opts.action, null);
    // the flag was released: the next action works
    m.list.pick('t_b');
    await m.press(m.page.buttons['bulk-color']);
    chooseItem(m.sm.menus.at(-1), SWATCHES[0].name);
    await settle(50);
    assert.equal(m.calls.updateItems.length, 1);
  });
});

// ---------- Set color ----------

describe('● Set color ▾', () => {
  test('the menu holds the six swatches with the count in its heading; a choice is one updateItems call with the ids read then; the selection is kept; the Undo restores', async () => {
    const m = await mount();
    const before = m.w.read('hw.tasks');
    m.select.on();
    m.list.pick('t_a', 't_ev', 't_i');
    await m.press(m.page.buttons['bulk-color']);
    const menu = m.sm.menus[0];
    assert.equal(menu.anchor, m.page.buttons['bulk-color']);
    assert.equal(menu.items[0].heading, WORDS.bulkColorMenu(3));
    const sw = menu.items.slice(1);
    assert.deepEqual(sw.map((i) => i.swatch), SWATCHES.map((s) => s.value));
    assert.deepEqual(sw.map((i) => i.label), SWATCHES.map((s) => s.name));
    assert.equal(m.calls.updateItems.length, 0, 'nothing is sent at the open');
    m.list.drop('t_i'); // pruned under the menu
    sw[0].onSelect();
    await settle(50);
    assert.deepEqual(m.calls.updateItems, [[['t_a', 't_ev'], { color: SWATCHES[0].value }]]);
    assert.equal(m.sm.toasts.at(-1).opts.text, 'Color set for 2 items');
    assert.deepEqual(m.list.selection().ids, ['t_a', 't_ev'], 'Set color keeps the selection');
    assert.equal(m.stored().find((x) => x.id === 't_ev').color, SWATCHES[0].value, 'an event is coloured too');
    m.sm.toasts.at(-1).opts.action.run();
    await settle(50);
    const strip = (list) => list.map((x) => ({ ...x, updatedAt: 0 }));
    assert.deepEqual(strip(JSON.parse(m.w.read('hw.tasks'))), strip(JSON.parse(before)));
  });

  test('v1.4.4: the saved colors follow the six, read at each open; a choice writes the saved color; a swatch saved again is not repeated', async () => {
    const m = await mount();
    m.select.on();
    m.list.pick('t_a');
    const openColors = async () => {
      await m.press(m.page.buttons['bulk-color']);
      return m.sm.menus.at(-1).items.slice(1);
    };
    assert.equal((await openColors()).length, 6, 'no saved color: the six');
    m.w.set('mp.tiles', JSON.stringify({ colors: [SWATCHES[0].value.toUpperCase(), '#abc', '#123456'] }));
    await settle(50);
    const items = await openColors();
    assert.deepEqual(items.map((i) => i.swatch), [...SWATCHES.map((s) => s.value), '#aabbcc', '#123456']);
    assert.deepEqual(items.map((i) => i.label), [...SWATCHES.map((s) => s.name), 'Color #aabbcc', 'Color #123456']);
    items.at(-1).onSelect();
    await settle(50);
    assert.deepEqual(m.calls.updateItems, [[['t_a'], { color: '#123456' }]]);
    assert.equal(m.stored().find((x) => x.id === 't_a').color, '#123456');
  });

  test('the same colour again counts "already that color" and has no Undo', async () => {
    const m = await mount();
    m.select.on();
    m.list.pick('t_c');
    await m.press(m.page.buttons['bulk-color']);
    m.sm.menus[0].items.find((i) => i.swatch === '#60a5fa').onSelect();
    await settle(50);
    assert.equal(m.sm.toasts.at(-1).opts.text, '1 already that color');
    assert.equal(m.sm.toasts.at(-1).opts.action, null);
  });
});

// ---------- Delete ----------

describe('Delete', () => {
  test('it asks first with the count less the inline ones, Keep focused, danger; Keep writes nothing', async () => {
    const m = await mount();
    m.select.on();
    m.list.pick('t_a', 't_b', 't_i');
    m.page.buttons['bulk-delete'].click();
    await settle(5);
    assert.equal(m.sm.asks.length, 1);
    assert.deepEqual(m.sm.asks[0].opts, {
      title: WORDS.bulkDeleteTitle(2), text: WORDS.bulkDeleteText(1), confirmLabel: WORDS.bulkDeleteConfirm, cancelLabel: WORDS.bulkDeleteCancel, danger: true,
    });
    assert.equal(m.sm.asks[0].opts.title, 'Delete 2 selected items?');
    m.sm.asks[0].answer(false);
    await settle(50);
    assert.deepEqual(m.calls.removeItems, []);
    assert.equal(m.stored().length, 7);
    assert.deepEqual(m.list.selection().ids, ['t_a', 't_b', 't_i'], 'Keep leaves the selection');
    assert.equal(m.sm.toasts.length, 0);
  });

  test('yes: one removeItems call with ids only (no confirmedInline), the inline item stays, the toast counts it, the selection is cleared, the Undo brings the items back byte for byte', async () => {
    const m = await mount();
    const before = m.w.read('hw.tasks');
    m.select.on();
    m.list.pick('t_a', 't_b', 't_i');
    m.page.buttons['bulk-delete'].click();
    await settle(5);
    m.sm.asks[0].answer(true);
    await settle(50);
    assert.equal(m.calls.removeItems.length, 1);
    assert.deepEqual(m.calls.removeItems[0], [['t_a', 't_b', 't_i']], 'ids only: nothing else reaches the store');
    assert.deepEqual(m.stored().map((x) => x.id), ['t_x', 't_ev', 't_c', 't_d', 't_i']);
    const t = m.sm.toasts.at(-1);
    assert.equal(t.opts.text, '2 deleted, 1 skipped: files not in storage yet');
    assert.ok(t.opts.action);
    assert.deepEqual(m.list.s.calls.at(-1), ['clearSelection']);
    t.opts.action.run();
    await settle(50);
    assert.equal(m.w.read('hw.tasks'), before);
  });

  test('the ids are read AGAIN after the question: a prune during it is what the store gets; an emptied selection sends nothing and says bulkNoneLeft', async () => {
    const m = await mount();
    m.select.on();
    m.list.pick('t_a', 't_b');
    m.page.buttons['bulk-delete'].click();
    await settle(5);
    m.list.drop('t_b'); // pruned while the question was open
    m.sm.asks[0].answer(true);
    await settle(50);
    assert.deepEqual(m.calls.removeItems, [[['t_a']]]);
    m.list.pick('t_c');
    m.page.buttons['bulk-delete'].click();
    await settle(5);
    m.list.drop('t_c');
    m.sm.asks[1].answer(true);
    await settle(50);
    assert.equal(m.calls.removeItems.length, 1, 'no store call for an empty selection');
    assert.equal(m.sm.toasts.at(-1).opts.text, WORDS.bulkNoneLeft);
    assert.equal(m.sm.toasts.at(-1).opts.action, null);
  });

  test('with only the inline item selected Delete is disabled and a click asks nothing', async () => {
    const m = await mount();
    m.select.on();
    m.list.pick('t_i');
    await m.press(m.page.buttons['bulk-delete']);
    assert.equal(m.sm.asks.length, 0);
    assert.equal(m.sm.toasts.at(-1).opts.text, WORDS.bulkOnlyInline);
  });
});

// ---------- the in-flight flag ----------

describe('one action at a time', () => {
  test('a second click on ✓ Complete while the first runs does nothing; a menu button is the same', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const m = await mount(MIXED(), { over: { updateItems: async () => { await gate; return { status: 'noop', results: [], unchanged: [], skipped: [], events: [], shared: [], missing: [] }; } } });
    m.select.on();
    m.list.pick('t_a');
    m.page.buttons['bulk-complete'].click();
    m.page.buttons['bulk-complete'].click();
    m.page.buttons['bulk-move'].click();
    await settle(10);
    assert.equal(m.calls.updateItems.length, 1);
    assert.equal(m.sm.menus.length, 0, 'no menu while an action runs');
    release();
    await settle(50);
    m.page.buttons['bulk-complete'].click();
    await settle(50);
    assert.equal(m.calls.updateItems.length, 2, 'released after it ended');
  });

  test('a store call that rejects is thrown again from a timer and the flag is released (a second click works)', async () => {
    let first = true;
    const m = await mount(MIXED(), { over: { updateItems: async () => { if (first) { first = false; throw new Error('planted'); } return { status: 'noop', results: [] }; } } });
    m.select.on();
    m.list.pick('t_a');
    // an error thrown again from a timer would be a page error: catch what the timers throw, to see it
    const thrown = [];
    const real = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms, ...args) => real(() => { try { fn(...args); } catch (e) { thrown.push(e); } }, ms, ...args);
    try {
      m.page.buttons['bulk-complete'].click();
      await settle(10);
      assert.equal(thrown.length, 1);
      assert.equal(thrown[0].message, 'planted');
      await settle(50);
      m.page.buttons['bulk-complete'].click();
      await settle(50);
    } finally {
      globalThis.setTimeout = real;
    }
    assert.equal(m.calls.updateItems.length, 2);
  });
});

// ---------- the Undo guard ----------

describe('the Undo guard: one toast at a time', () => {
  test('while the bulk Undo toast is open, a click on a disabled button shows no toast and the list\'s reason gate is on; after it closes the reason shows again', async () => {
    const m = await mount();
    m.select.on();
    m.list.pick('t_a');
    assert.equal(m.list.s.gate(), false, 'no toast yet');
    await m.press(m.page.buttons['bulk-complete']); // clears the selection: every button is disabled now
    assert.equal(m.page.buttons['bulk-delete'].getAttribute('aria-disabled'), 'true');
    assert.equal(m.list.s.gate(), true);
    const shown = m.sm.toasts.length;
    for (const id of ['bulk-complete', 'bulk-move', 'bulk-color', 'bulk-delete']) await m.press(m.page.buttons[id]);
    assert.equal(m.sm.toasts.length, shown, 'no toast at all');
    assert.equal(m.page.buttons['bulk-delete'].getAttribute('title'), WORDS.selectFirst, 'the reason stays in title and description');
    assert.equal(m.sm.asks.length + m.sm.menus.length, 0);
    m.sm.toasts.at(-1).close('timeout');
    await settle(5);
    assert.equal(m.list.s.gate(), false);
    await m.press(m.page.buttons['bulk-delete']);
    assert.equal(m.sm.toasts.at(-1).opts.text, WORDS.selectFirst);
    assert.equal(m.sm.toasts.at(-1).opts.kind, 'error');
  });

  test('a real action replaces it: a Move after a Complete shows its own toast; a result with no Undo clears the guard', async () => {
    const m = await mount();
    m.select.on();
    m.list.pick('t_a', 't_b');
    await m.press(m.page.buttons['bulk-complete']);
    assert.equal(m.list.s.gate(), true);
    m.list.pick('t_x'); // completed now (and t_a, t_b): only t_x is selected, Complete says it is already done
    await m.press(m.page.buttons['bulk-complete']);
    assert.equal(m.sm.toasts.at(-1).opts.text, '1 already completed', 'a real action is not refused by the guard');
    assert.equal(m.list.s.gate(), false, 'its toast has no Undo');
  });

  test('a double-click on Complete writes once and the first Undo is still offered', async () => {
    const m = await mount();
    m.select.on();
    m.list.pick('t_a');
    m.page.buttons['bulk-complete'].click();
    m.page.buttons['bulk-complete'].click();
    await settle(50);
    assert.equal(m.calls.updateItems.length, 1);
    assert.equal(m.sm.toasts.length, 1);
    assert.ok(m.sm.toasts[0].opts.action);
    assert.equal(m.list.s.gate(), true);
  });
});

// ---------- the bar's room ----------

describe('--bulk-room', () => {
  test('set from the observed height (+32 px) at entry, at each draw and at the observer\'s callback; removed when leaving; nothing for a bar of no height', async () => {
    const m = await mount();
    const props = m.page.doc.documentElement.style.map;
    m.page.bar.rectHeight = 0;
    m.select.on();
    assert.equal(props.has('--bulk-room'), false, 'a bar with no height sets nothing');
    m.page.bar.rectHeight = 80.2;
    m.list.pick('t_a');
    assert.equal(props.get('--bulk-room'), '113px');
    m.page.bar.rectHeight = 120;
    m.page.observers[0].fn([]);
    assert.equal(props.get('--bulk-room'), '152px');
    m.select.off();
    assert.equal(props.has('--bulk-room'), false);
  });

  test('a page without ResizeObserver still works', async () => {
    const m = await mount(MIXED(), { observer: false });
    m.select.on();
    m.list.pick('t_a');
    assert.equal(m.page.count.textContent, '1');
    m.select.off();
  });
});

// ---------- leaving ----------

describe('leaving select mode gives the focus back', () => {
  test('from a card\'s box to that card\'s control through list.focusCardControl, after the mode turned off', async () => {
    const m = await mount();
    m.select.on();
    m.page.box.focus();
    m.select.off();
    const calls = m.list.s.calls;
    assert.deepEqual(calls.slice(-2), [['setSelecting', false], ['focus', 't_a']]);
  });

  test('the card is handed over by its key as the card holds it, not by an id: a key with an escape (`t\\#1`, `a\\\\b`) arrives unchanged (O13-1)', async () => {
    for (const key of ['t\\#1', 'a\\\\b', 't@2', '@3']) {
      const m = await mount();
      m.page.li.setAttribute('data-key', key);
      m.select.on();
      m.page.box.focus();
      m.select.off();
      assert.deepEqual(m.list.s.calls.slice(-2), [['setSelecting', false], ['focus', key]], key);
    }
  });

  test('from inside the bar (Cancel, Esc there) to ☑ Select', async () => {
    const m = await mount();
    m.select.on();
    m.page.buttons['bulk-cancel'].focus();
    m.page.buttons['bulk-cancel'].click();
    assert.equal(m.page.doc.activeElement, m.page.selectButton);
    assert.equal(m.page.selectButton.focused, 1);
    assert.equal(m.list.s.calls.some((c) => c[0] === 'focus'), false);
  });

  test('from anywhere else the focus stays where it is (☑ Select itself, the page)', async () => {
    const m = await mount();
    m.select.on();
    m.page.selectButton.focus();
    const n = m.page.selectButton.focused;
    m.select.off();
    assert.equal(m.page.selectButton.focused, n, 'no second focus call');
    assert.equal(m.list.s.calls.some((c) => c[0] === 'focus'), false);
  });
});

// ---------- destroy ----------

describe('destroy', () => {
  test('removes the buttons\' listeners, the subscriptions, the reason gate and the page listeners; later calls do nothing', async () => {
    const m = await mount();
    m.select.on();
    m.list.pick('t_a');
    m.select.destroy();
    m.select.destroy();
    assert.equal(m.list.s.listeners.size, 0);
    assert.equal(m.list.s.gate, null);
    for (const n of ['input', 'change', 'click']) assert.equal(m.page.docListeners.get(n).length, 0, n);
    m.page.buttons['bulk-complete'].click();
    await settle(50);
    assert.equal(m.calls.updateItems.length, 0);
    m.select.on();
    assert.equal(m.list.s.calls.filter((c) => c[0] === 'setSelecting' && c[1] === true).length, 1, 'on() after destroy does nothing');
  });
});
