// tests/unit/ui-calendar-month.test.js (v1.5.0, item 5; v1.5.1, items 3 and 4; v1.5.2, item 6): src/ui/calendar/month.js and week.js in Node, over
// tests/helpers/fake-ui-dom.js in its live mode (a moved or removed element drops the focus, events bubble, writes to the page are counted, the media query can
// change), a scripted fake store, a fake Month | Week control, a fake `reschedule` and a fake drag engine that runs the callbacks in the real engine's order (the
// fake window has no `Element`, so the real one can't be made here). `mock.timers` drives Date.
//
// Mutations this file must fail on, each shown once in a scratch copy, never committed (the progress Log names the run): a draw while hidden; the draw without
// its comparison; the comparison without `narrow` or `unreadable`; no focus rule; a focus rule without the other places; an `@` chip updated in place; chips
// rebuilt at every change; a picked day kept over a month change; `chosen` kept when it is today's month; a color set with `setProperty`; the listeners kept by
// `destroy`; a chip picking its day. The week's (v1.5.1): the `drawnMonth` guard kept for both modes; the strip built as a grid too; a day's list without its name;
// the first day's year passed to the day names; the week's rows kept at the place `day`; a press of the shown mode saved or drawn; a save at creation or
// navigation; a toast per failure; the days rebuilt at every draw; the week's Monday held from creation; an offset held in place of the chosen week; a chosen week
// kept when it is this week; a step taken from today's week, not from the one in the page; the week's Today resetting the month's place; the grid's header left
// Sunday first; the narrow flag compared in the week. v1.5.2's (the drag): no `li` class; the classes on the button; a grip on every chip; the targets of the grid
// only; `canStart` always true; a drop's `from` read at the drop; the same day moved; a draw during a drag; no draw after it; a draw at every end; navigation, a
// mode press, `hide`, a picked day or `destroy` leaving the drag on; no focus at the start, or one that scrolls; the chip moved by the drop itself; busy set only
// by a draw, or not at creation; a grip that opens nothing; the hint on a read-only store, or out of the draw's signature. v1.5.3's (openWeek): the draw or the
// step while hidden; the step inside `draw`, after its early return; the step at every show(); the outline out of the signature; an end of the outline missing
// (‹ Today ›, Month | Week, the shown mode's button, hide); no `change` from Week when the control says month, or one at every open; this week chosen, not
// followed; a drag left on; no focus, or one that scrolls; no scrolls, or in the other order; a heading without `tabindex`.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { createFakeUiDom } from '../helpers/fake-ui-dom.js';
import { REPO_ROOT } from '../helpers/paths.js';
import { listView } from '../../src/core/schema.js';
import { NARROW_QUERY, createMonth } from '../../src/ui/calendar/month.js';
import { CALENDAR_WORDS } from '../../src/ui/calendar/model.js';
import { createWeek } from '../../src/ui/calendar/week.js';
import { WORDS } from '../../src/ui/list-model.js';
import { MODE_NOT_SAVED } from '../../src/ui/sort.js';

const settle = () => new Promise((resolve) => setImmediate(resolve));
const at = (y, m, d, h = 10, min = 0) => new Date(y, m - 1, d, h, min, 0).getTime();
const NOW = at(2026, 12, 19); // a Saturday

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW }));
afterEach(() => mock.timers.reset());

// ---------- the world ----------

const task = (id, extra = {}) => ({ id, title: `Task ${id}`, due: '2026-12-21', completed: false, attachments: [], ...extra });
const event = (id, extra = {}) => ({ id, title: `Event ${id}`, kind: 'event', due: '2026-12-21', completed: false, attachments: [], ...extra });

/** tasks(), state(), on(): the three things the month may ask a store for. */
function fakeStore(list, readOnly = null) {
  const listeners = { change: [], state: [] };
  const s = {
    list,
    readOnly,
    busy: false,
    more: {}, // further fields of state(): phase, pendingForeign
    reads: 0, // calls of tasks(): one per draw
    used: new Set(),
    cache: null,
    emit(name, value) { for (const fn of [...listeners[name]]) fn(value); },
    set(next) { s.list = next; s.emit('change', { what: 'tasks' }); },
    block(why) { s.readOnly = why; s.emit('state', { readOnly: why }); },
    wait(busy) { s.busy = busy; s.emit('state', { busy }); },
    listenerCount: () => listeners.change.length + listeners.state.length,
  };
  const api = {
    tasks() {
      s.reads += 1;
      if (s.cache === null || s.cache.list !== s.list) s.cache = { list: s.list, views: listView(s.list) };
      return s.cache;
    },
    state: () => ({ readOnly: s.readOnly, busy: s.busy, ...s.more }),
    on(name, fn) {
      listeners[name].push(fn);
      return () => { listeners[name] = listeners[name].filter((f) => f !== fn); };
    },
  };
  s.store = new Proxy(api, { get(target, key) { s.used.add(key); return target[key]; } });
  return s;
}

/** The Month | Week control: state() and change(mode); `calls` collects the modes changed to, `result` is what change() resolves. */
function fakeControl(mode = 'month', result = { status: 'saved' }) {
  let state = Object.freeze({ mode, stored: true, source: 'stored' });
  const calls = [];
  return {
    calls,
    state: () => state,
    change(next) {
      calls.push(next);
      state = Object.freeze({ mode: next, stored: true, source: 'stored' });
      return Promise.resolve(result);
    },
  };
}

/** The list's two: check(key) gives { reason, from } as set here, move(key, change) records. */
function fakeReschedule() {
  const r = { checks: [], moves: [], reason: null, from: '2026-12-21' };
  r.check = (key) => {
    r.checks.push(key);
    return Object.freeze({ reason: r.reason, from: r.from });
  };
  r.move = (key, change) => {
    r.moves.push([key, change]);
    return Promise.resolve(null);
  };
  return r;
}

/** The engine's seam: the options createMonth gave it, and the calls of a drag in the engine's order (canStart, then onStart or onRefuse; onDrop, then onEnd). */
function fakeDrag() {
  const d = { options: null, made: 0, cancelled: 0, destroyed: false, phase: 'idle', item: null };
  const finish = (drop, reason) => {
    d.phase = 'idle';
    if (drop !== null) d.options.onDrop(drop);
    d.options.onEnd(Object.freeze({ mode: 'cells', item: d.item, dropped: drop !== null, reason }));
  };
  d.createPointerDrag = (doc, options) => {
    d.made += 1;
    d.options = options;
    return Object.freeze({
      state: () => d.phase,
      cancel() {
        if (d.phase !== 'dragging') return false;
        d.cancelled += 1;
        finish(null, 'cancel');
        return true;
      },
      destroy() {
        if (d.phase === 'dragging') finish(null, 'destroyed');
        d.destroyed = true;
      },
    });
  };
  /** A press on `li` that passed the threshold: what canStart said. */
  d.start = (li) => {
    const verdict = d.options.canStart(li);
    if (verdict !== true) {
      d.options.onRefuse(li, verdict);
      return verdict;
    }
    d.item = li;
    d.phase = 'dragging';
    d.options.onStart(Object.freeze({ mode: 'cells', item: li }));
    return true;
  };
  d.drop = (cell) => finish(Object.freeze({ mode: 'cells', item: d.item, cell, index: d.options.targets().indexOf(cell) }), 'drop');
  d.end = (reason = 'escape') => finish(null, reason);
  return d;
}

function mount({ list = [], narrow = false, readOnly = null, show = true, mode = 'month', result, busy = false } = {}) {
  const w = createFakeUiDom({ live: true, narrow });
  const root = w.doc.createElement('section');
  root.id = 'calendar';
  w.doc.body.append(root);
  const toasts = w.doc.createElement('div');
  toasts.id = 'toasts';
  w.doc.body.append(toasts);
  const s = fakeStore(list, readOnly);
  s.busy = busy;
  const reschedule = fakeReschedule();
  const drag = fakeDrag();
  const opened = [];
  const openItem = (key, onClosed) => { opened.push({ key, onClosed }); return {}; };
  const control = fakeControl(mode, result);
  const built = []; // the tag of every element the calendar builds, in the page or not
  const make = w.doc.createElement;
  w.doc.createElement = (tag) => { built.push(tag); return make(tag); };
  const month = createMonth(w.doc, { store: s.store, openItem, control, reschedule, media: w.media, drag });
  if (show) month.show();
  const one = (name) => root.byClass(name)[0] ?? null;
  const all = (name) => root.byClass(name);
  const cell = (date) => root.find((n) => n.tagName === 'TD' && n.getAttribute('data-date') === date)[0] ?? null;
  const chip = (title, scope = root) => scope.find((n) => n.tagName === 'BUTTON' && n.byClass('ctt')[0]?.textContent === title)[0] ?? null;
  const dayChip = (title) => chip(title, one('cal-grid'));
  const navs = () => one('cal-nav').children;
  const modeButton = (text) => one('seg').children.find((b) => b.textContent === text);
  const days = () => one('week').children;
  const day = (date) => days().find((li) => li.getAttribute('data-date') === date) ?? null;
  const row = (title) => chip(title, one('week'));
  return {
    ...w, root, s, month, control, reschedule, drag, opened, built, one, all, cell, chip, dayChip, navs, days, day, row,
    monthButton: () => modeButton('Month'),
    weekButton: () => modeButton('Week'),
    dayOf: (node) => node.closest('.wday')?.getAttribute('data-date') ?? null,
    toastTexts: () => toasts.byClass('toast-text').map((el) => el.text()),
    title: () => one('cal-title'),
    focused: () => w.doc.activeElement,
    prev: () => navs()[0].click(),
    today: () => navs()[1].click(),
    next: () => navs()[2].click(),
    pressed: () => all('day').filter((b) => b.getAttribute('aria-pressed') === 'true'),
    dayButton: (date) => cell(date).byClass('day')[0] ?? null,
  };
}

const names = (el) => el.byClass('ctt').map((n) => n.textContent);
const everything = (el) => el.find(() => true);

// ---------- the fake itself ----------

test('the live fake: a moved or removed element drops the focus, events bubble, writes in the page are counted, the media changes', () => {
  const w = createFakeUiDom({ live: true });
  const [a, b, c] = ['div', 'div', 'button'].map((t) => w.doc.createElement(t));
  a.append(c);
  assert.equal(w.changes(), 0, 'out of the page nothing counts');
  w.doc.body.append(a, b);
  c.focus();
  assert.equal(w.doc.activeElement, c);
  const before = w.changes();
  b.append(c);
  assert.equal(w.doc.activeElement, w.doc.body, 'a move drops the focus');
  assert.ok(w.changes() > before);
  c.focus();
  c.remove();
  assert.equal(w.doc.activeElement, w.doc.body);
  c.focus();
  assert.equal(w.doc.activeElement, w.doc.body, 'out of the page it takes no focus');
  const seen = [];
  a.addEventListener('click', (e) => seen.push(e.target));
  const span = w.doc.createElement('span');
  a.append(span);
  span.click();
  assert.deepEqual(seen, [span]);
  assert.equal(span.closest('div'), a);
  w.media.addEventListener('change', (e) => seen.push(e.matches));
  w.media.set(true);
  assert.equal(seen.at(-1), true);
  assert.equal(w.media.matches, true);
});

// ---------- drawing ----------

describe('createMonth', () => {
  test('draws only while shown: nothing before show(), nothing after hide(), everything again at the next show()', () => {
    const m = mount({ list: [task('a')], show: false });
    assert.equal(m.root.byTag('td').length, 0);
    m.s.set([task('a'), task('b')]);
    m.month.refresh();
    assert.equal(m.root.byTag('td').length, 0);
    m.month.show();
    assert.equal(m.title().textContent, 'December 2026');
    assert.equal(m.root.byTag('td').length, 35);
    assert.deepEqual(names(m.cell('2026-12-21')), ['Task a', 'Task b']);
    m.month.hide();
    m.s.set([task('c')]);
    m.month.refresh();
    m.media.set(true);
    assert.deepEqual(names(m.cell('2026-12-21')), ['Task a', 'Task b']);
    assert.equal(m.root.byClass('day').length, 0);
    m.month.show();
    assert.deepEqual(names(m.cell('2026-12-21')), ['Task c']);
  });

  test('the roles and names: the title, the table, the weekday headers, each day\'s full name and today', () => {
    const m = mount({ list: [task('a', { due: '2026-12-19' }), task('b', { due: '2026-12-19' })] });
    assert.equal(m.title().tagName, 'H3');
    assert.equal(m.title().getAttribute('aria-live'), 'polite');
    assert.equal(m.title().getAttribute('tabindex'), '-1');
    const table = m.one('cal-grid');
    assert.equal(table.tagName, 'TABLE');
    assert.equal(table.getAttribute('aria-labelledby'), m.title().id);
    assert.equal(table.getAttribute('role'), null);
    const th = table.byTag('th');
    // Changes on purpose in v1.5.1: weeks start on Monday
    assert.deepEqual(th.map((n) => n.textContent), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    assert.deepEqual(th.map((n) => n.getAttribute('aria-label')), ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']);
    const byNumber = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    for (const tr of table.byTag('tbody')[0].children) {
      const ofColumns = tr.children.map((td) => byNumber[new Date(`${td.getAttribute('data-date')}T00:00:00Z`).getUTCDay()]);
      assert.deepEqual(ofColumns, th.map((n) => n.getAttribute('aria-label')), 'each column is named by the weekday of its dates');
    }
    assert.ok(th.every((n) => n.getAttribute('scope') === 'col'));
    assert.deepEqual(m.one('cal-nav').children.map((b) => [b.textContent, b.getAttribute('aria-label'), b.type]), [
      ['‹', 'Previous month', 'button'], ['Today', null, 'button'], ['›', 'Next month', 'button'],
    ]);
    const today = m.cell('2026-12-19');
    assert.equal(today.getAttribute('aria-current'), 'date');
    assert.ok(today.classList.contains('today'));
    assert.equal(m.root.find((n) => n.getAttribute('aria-current') !== null).length, 1);
    const spoken = (date) => m.cell(date).byClass('vh').find((n) => n.parent === m.cell(date)).textContent;
    assert.equal(spoken('2026-12-19'), 'Saturday, December 19, today, 2 items');
    assert.equal(spoken('2026-11-30'), 'Monday, November 30, no items');
    assert.equal(spoken('2026-12-30'), 'Wednesday, December 30, no items');
    assert.equal(spoken('2027-01-01'), 'Friday, January 1, 2027, no items');
    const dn = m.cell('2026-11-30').byClass('dn')[0];
    assert.deepEqual([dn.textContent, dn.getAttribute('aria-hidden')], ['30', 'true']);
    assert.ok(m.cell('2026-11-30').classList.contains('out'));
    assert.ok(!m.cell('2026-12-30').classList.contains('out'));
    assert.equal(m.cell('2026-12-30').byTag('ul').length, 0, 'a day with nothing has no empty list');
  });

  test('a chip: the mark, the time, the title, the states, the classes, the tip, and the order in its day', () => {
    const m = mount({
      list: [
        task('allday', { title: 'Date only' }),
        task('late', { title: 'Late', due: '2026-12-18' }),
        task('done', { title: 'Done', completed: true }),
        event('over', { title: 'Over', due: '2026-12-19', dueTime: '08:00', endTime: '09:00' }),
        event('next', { title: 'Standup', dueTime: '13:00' }),
      ],
    });
    assert.deepEqual(names(m.cell('2026-12-21')), ['Standup', 'Date only', 'Done']);
    const standup = m.dayChip('Standup');
    assert.equal(standup.tagName, 'BUTTON');
    assert.equal(standup.type, 'button');
    assert.equal(standup.className, 'chip ev');
    assert.deepEqual(standup.children.map((n) => [n.className, n.textContent]), [['mark', '◷ '], ['ct', '1pm '], ['ctt', 'Standup'], ['vh', ', event']]);
    assert.equal(standup.children[0].getAttribute('aria-hidden'), 'true');
    assert.equal(standup.title, 'Standup • Mon, Dec 21 • 1:00 PM');
    assert.equal(standup.parent.tagName, 'LI');
    assert.equal(standup.parent.parent.className, 'chips');
    assert.equal(m.dayChip('Date only').className, 'chip');
    assert.deepEqual(m.dayChip('Date only').children.map((n) => n.className), ['ctt']);
    assert.equal(m.dayChip('Done').className, 'chip done');
    assert.equal(m.dayChip('Done').byClass('vh')[0].textContent, ', completed');
    assert.equal(m.dayChip('Over').className, 'chip ev done');
    assert.equal(m.dayChip('Over').byClass('vh')[0].textContent, ', event, over');
    assert.equal(m.dayChip('Late').className, 'chip od');
    assert.equal(m.dayChip('Late').byClass('vh')[0].textContent, ', overdue');
  });

  test('the notes: the overdue one before the undated one, after the grid, each a labelled list; absent when empty', () => {
    const m = mount({ list: [task('late', { title: 'Late', due: '2026-12-01' }), task('none', { title: 'Whenever', due: '' })] });
    const sections = m.root.children.map((n) => n.className);
    // Changes on purpose in v1.5.2: the hint is last
    assert.deepEqual(sections, ['cal-head', 'cal-grid', 'cal-note overdue', 'cal-note undated', 'cal-hint']);
    for (const [kind, text, title] of [['overdue', '1 overdue:', 'Late'], ['undated', 'No date:', 'Whenever']]) {
      const box = m.root.children.find((n) => n.className === `cal-note ${kind}`);
      const [label, list] = box.children;
      assert.equal(label.textContent, text);
      assert.equal(list.tagName, 'UL');
      assert.equal(list.getAttribute('aria-labelledby'), label.id);
      assert.notEqual(label.id, '');
      assert.deepEqual(names(list), [title]);
      assert.equal(list.byTag('button')[0].classList.contains('chip'), true);
    }
    m.s.set([task('a')]);
    assert.deepEqual(m.root.children.map((n) => n.className), ['cal-head', 'cal-grid', 'cal-hint']);
  });

  test('text is text and no attribute holds a key or an id', () => {
    const hostile = '<img src=x onerror=alert(1)>';
    const m = mount({ list: [task('secret-id', { title: hostile }), task('secret-undated', { title: 'U', due: '' })], narrow: true });
    m.dayButton('2026-12-21').click();
    assert.equal(m.dayChip(hostile).byClass('ctt')[0].textContent, hostile);
    assert.equal(m.root.byTag('img').length, 0);
    assert.equal(m.one('agenda').byClass('ctt')[0].textContent, hostile);
    for (const el of [m.root, ...everything(m.root)]) {
      for (const [name, value] of el.attrs) assert.ok(!value.includes('secret'), `${name} of ${el.tagName} holds an id`);
      assert.ok(!el.id.includes('secret') && !el.className.includes('secret'));
      assert.equal(el.getAttribute('style'), null);
    }
    const dates = m.root.find((n) => n.getAttribute('data-date') !== null);
    assert.ok(dates.every((n) => /^\d{4}-\d{2}-\d{2}$/.test(n.getAttribute('data-date'))));
  });

  test('a color goes on only through applyUserColor, and leaves with it', () => {
    const list = (color) => [task('a', { title: 'A', color })];
    const m = mount({ list: list('#ff0000') });
    const chip = m.dayChip('A');
    assert.equal(chip.style.map.get('--c'), '#ff0000');
    assert.ok(chip.style.map.has('--on-c'));
    m.s.set(list('url(evil)'));
    assert.equal(m.dayChip('A'), chip);
    assert.equal(chip.style.map.size, 0);
    const source = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/calendar/month.js'), 'utf8').replace(/^\s*(\/\/|\/?\*).*$/gm, '');
    assert.doesNotMatch(source, /setProperty|\.style\b|--on-c|cssText/);
    assert.match(source, /applyUserColor\(entry\.btn, chip\.color\)/);
  });

  test('a draw with an equal model touches no node', () => {
    const list = () => [task('a', { due: '2026-12-18' }), event('e'), task('u', { due: '' })];
    for (const mode of ['month', 'week']) {
      for (const narrow of [false, true]) {
        mock.timers.setTime(NOW);
        const m = mount({ list: list(), narrow, mode });
        const before = m.changes();
        m.s.set(list());
        m.s.block(null);
        m.month.refresh();
        m.month.show();
        m.media.set(narrow);
        if (mode === 'week') m.media.set(!narrow); // the strip is the same at every width
        (mode === 'week' ? m.weekButton() : m.monthButton()).click();
        mock.timers.setTime(NOW + 60_000);
        m.month.refresh();
        assert.equal(m.changes(), before, `${mode}, narrow ${narrow}`);
      }
    }
  });

  test('a kept chip is the same element; an unchanged one is not rewritten; a chip that moves days is the same element', () => {
    const m = mount({ list: [task('a', { title: 'A' }), task('b', { title: 'B' })] });
    const [a, b] = [m.dayChip('A'), m.dayChip('B')];
    const inside = b.children[0];
    m.s.set([task('a', { title: 'A2' }), task('b', { title: 'B' })]);
    assert.equal(m.dayChip('A2'), a);
    assert.equal(m.dayChip('B'), b);
    assert.equal(b.children[0], inside, 'B\'s own text was not replaced');
    m.s.set([task('a', { title: 'A2', due: '2026-12-23' }), task('b', { title: 'B' })]);
    assert.equal(m.dayChip('A2'), a);
    assert.equal(a.closest('td').getAttribute('data-date'), '2026-12-23');
    assert.deepEqual(names(m.cell('2026-12-21')), ['B']);
    m.s.set([]);
    assert.equal(a.isConnected, false);
    assert.equal(m.root.byClass('chip').length, 0);
  });

  test('the focus: kept through a move, to the chip of the same key in another place, to the title when the item is gone', () => {
    const m = mount({ list: [task('a', { title: 'A' }), task('b', { title: 'B' })] });
    const a = m.dayChip('A');
    a.focus();
    m.s.set([task('a', { title: 'A', due: '2026-12-23' }), task('b', { title: 'B' })]);
    assert.equal(m.focused(), a, 'moved to another day');
    m.s.set([task('z', { title: 'Z', due: '2026-12-23', dueTime: '07:00' }), task('a', { title: 'A', due: '2026-12-23' })]);
    assert.equal(m.focused(), a, 'moved down in its own day');
    m.s.set([task('a', { title: 'A', due: '' })]);
    assert.equal(m.focused(), m.chip('A', m.one('undated')), 'its date was cleared: the undated note\'s chip');
    m.s.set([]);
    assert.equal(m.focused(), m.title());
  });

  test('a focused overdue chip stays with its own place; when the note goes, its day chip', () => {
    const late = (due) => [task('a', { title: 'A', due })];
    const m = mount({ list: late('2026-12-18') });
    const note = m.chip('A', m.one('overdue'));
    note.focus();
    m.s.set(late('2026-12-17'));
    assert.equal(m.focused(), note);
    m.s.set(late('2026-12-28'));
    assert.equal(m.focused(), m.dayChip('A'));
  });

  test('the focus stays on a navigation button and outside the calendar through a draw', () => {
    const m = mount({ list: [task('a')] });
    const next = m.one('cal-nav').children[2];
    next.focus();
    m.next();
    assert.equal(m.focused(), next);
    const outside = m.doc.createElement('button');
    m.doc.body.append(outside);
    outside.focus();
    assert.equal(m.title().textContent, 'January 2027');
    m.s.set([task('a'), task('b', { title: 'B', due: '2027-01-05' })]); // a change the shown month draws
    assert.notEqual(m.dayChip('B'), null, 'the draw happened');
    assert.equal(m.focused(), outside);
  });

  // ---------- the dialog ----------

  test('a click on a chip calls openItem with its key; when the dialog closes the focus goes back to it, to its new day, or to the title', () => {
    const m = mount({ list: [task('a', { title: 'A' }), task('b#', { title: 'B', due: '2026-12-18' })] });
    const a = m.dayChip('A');
    a.click();
    assert.equal(m.opened.length, 1);
    assert.equal(m.opened[0].key, 'a');
    m.doc.activeElement = m.doc.body;
    m.opened[0].onClosed();
    assert.equal(m.focused(), a, 'Cancel');
    a.click();
    m.doc.activeElement = m.doc.body; // the dialog holds the focus while the save draws
    m.s.set([task('a', { title: 'A', due: '2026-12-28' }), task('b#', { title: 'B', due: '2026-12-18' })]);
    assert.equal(m.focused(), m.doc.body, 'a draw leaves a focus that is elsewhere');
    m.opened[1].onClosed();
    assert.equal(m.focused(), a, 'saved on another day');
    assert.equal(a.closest('td').getAttribute('data-date'), '2026-12-28');
    const overdue = m.chip('B', m.one('overdue'));
    overdue.click();
    assert.equal(m.opened[2].key, 'b\\#');
    m.opened[2].onClosed();
    assert.equal(m.focused(), overdue, 'the chip of the same place, not the day chip');
    a.click();
    m.s.set([task('b#', { title: 'B', due: '2026-12-18' })]);
    m.opened[3].onClosed();
    assert.equal(m.focused(), m.title(), 'deleted');
    m.month.hide();
    m.doc.activeElement = m.doc.body;
    m.opened[3].onClosed();
    assert.equal(m.focused(), m.doc.body, 'a hidden calendar takes no focus');
  });

  test('an id-less item removed elsewhere while its chip has the focus: the chip is replaced, not updated, and the title takes the focus', () => {
    const anon = (title) => ({ title, due: '2026-12-21', completed: false, attachments: [] });
    const m = mount({ list: [anon('First'), anon('Second')] });
    const first = m.dayChip('First');
    first.focus();
    first.click();
    m.s.set([anon('Second')]);
    const now = m.dayChip('Second');
    assert.notEqual(now, first, 'another item\'s chip is a new element');
    assert.equal(first.isConnected, false);
    assert.equal(m.focused(), m.title());
    m.doc.activeElement = m.doc.body;
    m.opened[0].onClosed();
    assert.equal(m.focused(), m.title(), 'the dialog of the removed item does not focus the other one');
    now.focus();
    m.s.set([anon('Second'), task('x', { title: 'X' })]);
    assert.equal(m.focused(), now, 'an unchanged id-less chip is kept');
    now.click();
    m.opened[1].onClosed();
    assert.equal(m.focused(), now);
  });

  // ---------- narrow ----------

  test('narrow: every day is a button, today is current on the button, the agenda follows the picked day; wide has neither', () => {
    const list = [task('t', { title: 'Today task', due: '2026-12-19' }), event('e', { title: 'Party', dueTime: '18:00', endTime: '20:00' })];
    const m = mount({ list, narrow: true });
    assert.equal(m.all('day').length, 35);
    assert.ok(m.all('day').every((b) => b.tagName === 'BUTTON' && b.type === 'button'));
    const today = m.dayButton('2026-12-19');
    assert.equal(today.getAttribute('aria-current'), 'date');
    assert.equal(m.cell('2026-12-19').getAttribute('aria-current'), null);
    assert.deepEqual(today.children.map((n) => n.className), ['dn', 'vh']);
    assert.deepEqual(m.pressed(), [today]);
    assert.ok(m.cell('2026-12-19').classList.contains('sel'));
    assert.deepEqual(m.root.children.map((n) => n.className), ['cal-head', 'cal-grid', 'day-agenda', 'cal-hint']);
    const heading = m.one('day-agenda').children[0];
    assert.deepEqual([heading.tagName, heading.textContent, heading.getAttribute('aria-label')], ['H4', 'Sat, Dec 19', 'Saturday, December 19, today, 1 item']);
    assert.deepEqual(names(m.one('agenda')), ['Today task']);

    m.dayButton('2026-12-21').click();
    assert.equal(m.month.state().picked, '2026-12-21');
    assert.deepEqual(m.pressed(), [m.dayButton('2026-12-21')]);
    assert.ok(m.cell('2026-12-21').classList.contains('sel') && !m.cell('2026-12-19').classList.contains('sel'));
    const row = m.one('agenda').byClass('wev')[0];
    assert.equal(row.tagName, 'BUTTON');
    assert.equal(row.parent.tagName, 'LI');
    assert.equal(row.className, 'wev ev');
    assert.deepEqual(row.children.map((n) => [n.tagName, n.textContent]), [['SMALL', '◷ 6pm–8pm'], ['SPAN', 'Party'], ['SPAN', ', event']]);
    row.click();
    assert.equal(m.opened.at(-1).key, 'e');

    m.cell('2026-12-23').click(); // the empty part of a cell
    assert.equal(m.month.state().picked, '2026-12-23');
    assert.equal(m.one('wnone').textContent, 'free');
    assert.equal(m.one('agenda'), null);
    m.dayChip('Party').children[1].click(); // a chip opens its item and picks nothing
    assert.equal(m.month.state().picked, '2026-12-23');
    assert.equal(m.opened.at(-1).key, 'e');
    m.cell('2026-12-19').byClass('chips')[0].click(); // between the chips of a day
    assert.equal(m.month.state().picked, '2026-12-19');
    m.cell('2026-12-23').byClass('dn')[0].click(); // the day number
    assert.equal(m.month.state().picked, '2026-12-23');

    m.media.set(false);
    assert.equal(m.all('day').length, 0);
    assert.equal(m.one('day-agenda'), null);
    assert.equal(m.cell('2026-12-19').getAttribute('aria-current'), 'date');
    assert.equal(m.root.find((n) => n.getAttribute('aria-current') !== null).length, 1);
    assert.equal(m.all('sel').length, 0);
    assert.equal(m.cell('2026-12-19').byClass('dn')[0].parent, m.cell('2026-12-19'));
    m.cell('2026-12-28').click();
    assert.equal(m.month.state().picked, '2026-12-23', 'wide: a tap picks nothing');
  });

  test('the media query alone redraws, and the default is the 640 px one', () => {
    const m = mount({ list: [task('a', { due: '2026-12-21' })] });
    assert.equal(m.one('day-agenda'), null);
    m.media.set(true);
    assert.notEqual(m.one('day-agenda'), null);
    assert.equal(NARROW_QUERY, '(max-width: 640px)');
    const w = createFakeUiDom({ live: true, narrow: true });
    const root = w.doc.createElement('section');
    root.id = 'calendar';
    w.doc.body.append(root);
    const asked = [];
    w.doc.defaultView.matchMedia = (q) => { asked.push(q); return w.media; };
    const { createPointerDrag } = fakeDrag();
    createMonth(w.doc, { store: fakeStore([]).store, openItem: () => null, control: fakeControl(), reschedule: fakeReschedule(), drag: { createPointerDrag } }).show();
    assert.deepEqual(asked, [NARROW_QUERY]);
    assert.notEqual(root.byClass('day-agenda')[0], undefined);
  });

  test('narrow focus: a day button keeps it through a draw; an agenda row goes to the day chip, a day button to the title, when the page turns wide', () => {
    const m = mount({ list: [task('a', { title: 'A', due: '2026-12-19' })], narrow: true });
    const button = m.dayButton('2026-12-21');
    button.focus();
    button.click();
    assert.equal(m.focused(), button);
    m.s.set([task('a', { title: 'A', due: '2026-12-21' })]);
    assert.equal(m.focused(), button);
    m.chip('A', m.one('agenda')).focus();
    m.media.set(false);
    assert.equal(m.focused(), m.dayChip('A'));
    m.media.set(true);
    m.dayButton('2026-12-21').focus();
    m.media.set(false);
    assert.equal(m.focused(), m.title());
  });

  test('a day button that the clock moves to another row keeps the focus, by its date; one whose date leaves the grid gives it to the title', () => {
    mock.timers.setTime(at(2026, 12, 31));
    const m = mount({ narrow: true });
    const kept = m.dayButton('2026-12-30'); // in the last row of December, in the first of January
    kept.focus();
    mock.timers.setTime(at(2027, 1, 1));
    m.month.refresh();
    assert.equal(m.title().textContent, 'January 2027');
    assert.equal(m.dayButton('2026-12-30'), kept);
    assert.equal(m.focused(), kept);
    m.dayButton('2027-01-20').focus();
    mock.timers.setTime(at(2027, 3, 1));
    m.month.refresh();
    assert.equal(m.focused(), m.title());
  });

  // ---------- unreadable ----------

  test('a list that turns unreadable keeps its chips without the sentence; an unreadable list with no items has the sentence instead of the grid', () => {
    const m = mount({ list: [task('a', { title: 'A' })] });
    const chip = m.dayChip('A');
    chip.focus();
    m.s.block('unreadable');
    assert.equal(m.dayChip('A'), chip);
    assert.equal(m.focused(), chip);
    assert.equal(m.one('cal-empty'), null);
    m.s.block(null);
    assert.equal(m.dayChip('A'), chip);

    const n = mount({ readOnly: 'unreadable', narrow: true });
    assert.deepEqual(n.root.children.map((c) => c.className), ['cal-head', 'cal-empty']);
    assert.equal(n.one('cal-empty').textContent, WORDS.unreadableList);
    assert.equal(n.title().textContent, 'December 2026');
    n.s.block(null);
    assert.deepEqual(n.root.children.map((c) => c.className), ['cal-head', 'cal-grid', 'day-agenda', 'cal-hint']);
    n.s.block('unreadable');
    assert.equal(n.one('cal-empty').textContent, WORDS.unreadableList);
    assert.equal(n.one('cal-grid'), null);

    const other = mount({ readOnly: 'schema-newer' });
    assert.equal(other.one('cal-empty'), null);
    assert.equal(other.root.byTag('td').length, 35);
  });

  // ---------- the month and the clock ----------

  test('‹ Today › move the month, drop the picked day and follow again in today\'s month; hide and show keep both', () => {
    const m = mount({ narrow: true });
    // Changes on purpose in v1.5.3: state() gives the outlined day
    assert.deepEqual(m.month.state(), { shown: true, following: true, month: { year: 2026, month: 12 }, picked: null, mode: 'month', week: null, highlight: null });
    m.dayButton('2026-12-23').click();
    m.next();
    assert.equal(m.title().textContent, 'January 2027');
    assert.deepEqual(m.month.state(), { shown: true, following: false, month: { year: 2027, month: 1 }, picked: null, mode: 'month', week: null, highlight: null });
    assert.equal(m.pressed()[0], m.dayButton('2027-01-01'));
    m.dayButton('2027-01-05').click();
    m.month.hide();
    m.month.show();
    assert.equal(m.title().textContent, 'January 2027');
    assert.equal(m.month.state().picked, '2027-01-05');
    m.prev();
    assert.equal(m.title().textContent, 'December 2026');
    assert.equal(m.month.state().following, true);
    assert.equal(m.month.state().picked, null);
    m.prev();
    m.prev();
    assert.equal(m.title().textContent, 'October 2026');
    m.dayButton('2026-10-07').click();
    m.today();
    assert.equal(m.title().textContent, 'December 2026');
    assert.deepEqual([m.month.state().following, m.month.state().picked], [true, null]);
    m.dayButton('2026-12-23').click();
    m.today();
    assert.equal(m.month.state().picked, null);
  });

  test('a following page moves on at the month\'s end and drops the picked day', () => {
    mock.timers.setTime(at(2026, 1, 31));
    const m = mount({ narrow: true });
    m.dayButton('2026-01-15').click();
    assert.equal(m.month.state().picked, '2026-01-15');
    mock.timers.setTime(at(2026, 2, 1, 0, 0));
    m.month.refresh();
    assert.equal(m.title().textContent, 'February 2026');
    assert.equal(m.month.state().picked, null);
    assert.deepEqual(m.pressed(), [m.dayButton('2026-02-01')]);
  });

  test('a chosen month that becomes today\'s month is followed again', () => {
    mock.timers.setTime(at(2026, 12, 31));
    const m = mount();
    m.next();
    assert.equal(m.month.state().following, false);
    mock.timers.setTime(at(2027, 1, 1));
    m.month.refresh();
    assert.equal(m.title().textContent, 'January 2027');
    assert.equal(m.month.state().following, true);
    assert.equal(m.cell('2027-01-01').getAttribute('aria-current'), 'date');
    mock.timers.setTime(at(2027, 2, 1));
    m.month.refresh();
    assert.equal(m.title().textContent, 'February 2027');
  });

  test('a press after a month\'s end that no draw has seen yet steps from the grid by the day of the press', () => {
    mock.timers.setTime(at(2026, 12, 31, 23, 59));
    const m = mount();
    m.next();
    assert.equal(m.title().textContent, 'January 2027');
    mock.timers.setTime(at(2027, 1, 1, 0, 0)); // no refresh: the list's clock has not woken
    m.prev();
    assert.equal(m.title().textContent, 'December 2026');
    assert.equal(m.month.state().following, false);
  });

  test('a draw never throws: the error comes from a timer, and the next draw is done again', () => {
    const m = mount({ list: [task('a', { title: 'A' })] });
    const real = Object.getOwnPropertyDescriptor(m.s, 'list').value;
    m.s.list = null; // listView refuses it
    m.s.cache = null;
    assert.doesNotThrow(() => m.month.refresh());
    assert.throws(() => mock.timers.tick(1));
    m.s.list = real;
    m.s.set(real);
    assert.deepEqual(names(m.cell('2026-12-21')), ['A']);
  });

  // ---------- storage, arguments, destroy ----------

  test('it asks the store for tasks, state and on only, and its source names no storage', () => {
    const m = mount({ list: [task('a'), task('u', { due: '' })], narrow: true });
    m.next();
    m.today();
    m.dayButton('2026-12-21').click();
    m.dayChip('Task a').click();
    m.opened[0].onClosed();
    m.month.hide();
    m.month.show();
    m.weekButton().click();
    m.next();
    m.row('Task a')?.click();
    m.month.destroy();
    assert.deepEqual([...m.s.used].sort(), ['on', 'state', 'tasks']);
    const source = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/calendar/month.js'), 'utf8');
    assert.doesNotMatch(source, /setInterval|localStorage|mutate|updateItem|rescheduleItem/);
    assert.equal(source.match(/setTimeout/g).length, 1, 'the rethrow of a failed draw');
    const week = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/calendar/week.js'), 'utf8').replace(/^\s*(\/\/|\/?\*).*$/gm, '');
    assert.doesNotMatch(week, /setTimeout|setInterval|localStorage|mutate|updateItem|rescheduleItem|addEventListener|Date\b|\.focus\(|innerHTML|\bstore\b/);
  });

  test('every argument is checked, with a message that names the function', () => {
    const w = createFakeUiDom({ live: true });
    const s = fakeStore([]);
    const openItem = () => null;
    assert.throws(() => createMonth(null, { store: s.store, openItem }), /^TypeError: createMonth: doc/);
    assert.throws(() => createMonth(w.doc, null), /^TypeError: createMonth: options/);
    assert.throws(() => createMonth(w.doc, { store: {}, openItem }), /^TypeError: createMonth: store/);
    assert.throws(() => createMonth(w.doc, { store: s.store }), /^TypeError: createMonth: openItem/);
    assert.throws(() => createMonth(w.doc, { store: s.store, openItem }), /^TypeError: createMonth: control/);
    assert.throws(() => createMonth(w.doc, { store: s.store, openItem, control: { state: () => ({}) } }), /^TypeError: createMonth: control/);
    const control = fakeControl();
    for (const reschedule of [undefined, null, {}, { check: () => null }, { move: () => null }]) {
      assert.throws(() => createMonth(w.doc, { store: s.store, openItem, control, reschedule }), /^TypeError: createMonth: reschedule/);
    }
    const reschedule = fakeReschedule();
    assert.throws(() => createMonth(w.doc, { store: s.store, openItem, control, reschedule, media: {} }), /^TypeError: createMonth: media/);
    for (const drag of [{}, { createPointerDrag: 1 }, 'engine']) {
      assert.throws(() => createMonth(w.doc, { store: s.store, openItem, control, reschedule, drag }), /^TypeError: createMonth: drag/);
    }
    assert.throws(() => createMonth(w.doc, { store: s.store, openItem, control, reschedule }), /^TypeError: createMonth: the page has no #calendar/);
    const good = { el: () => null, chipItems: () => [], setChildren: () => {} };
    assert.throws(() => createWeek(null), /^TypeError: createWeek: options/);
    for (const name of Object.keys(good)) assert.throws(() => createWeek({ ...good, [name]: null }), new RegExp(`^TypeError: createWeek: ${name}`), name);
  });

  test('destroy ends the subscriptions and listeners; later calls and presses do nothing', () => {
    const m = mount({ list: [task('a', { title: 'A' })] });
    assert.ok(Object.isFrozen(m.month));
    // Changes on purpose in v1.5.3: openWeek
    assert.deepEqual(Object.keys(m.month), ['show', 'hide', 'refresh', 'openWeek', 'state', 'destroy']);
    assert.ok(Object.isFrozen(m.month.state()));
    assert.equal(m.s.listenerCount(), 2);
    assert.equal(m.media.listenerCount(), 1);
    assert.equal(m.drag.destroyed, false);
    m.month.destroy();
    assert.equal(m.drag.destroyed, true, 'the engine goes with it');
    assert.equal(m.s.listenerCount(), 0);
    assert.equal(m.media.listenerCount(), 0);
    const before = m.changes();
    m.month.show();
    m.month.refresh();
    m.next();
    m.weekButton().click();
    m.dayChip('A').click();
    assert.equal(m.changes(), before);
    assert.equal(m.opened.length, 0);
    assert.deepEqual(m.control.calls, []);
    assert.equal(m.month.state().shown, false);
    m.month.destroy();
    m.month.hide();
  });
});

// ---------- the week (v1.5.1) ----------

describe('the week', () => {
  const titles = (li) => names(li);
  const spoken = (li) => li.byTag('h4')[0].getAttribute('aria-label');

  test('a page that opens in Week never builds the grid, and its ‹ Today › move the week before any month was drawn', () => {
    const m = mount({ list: [task('a', { title: 'A' })], mode: 'week' });
    assert.equal(m.root.byTag('td').length, 0);
    assert.equal(m.one('cal-grid'), null);
    // Changes on purpose in v1.5.1: weeks start on Monday (the clock is at a Saturday)
    // Changes on purpose in v1.5.3: state() gives the outlined day
    assert.deepEqual(m.month.state(), { shown: true, following: true, month: null, picked: null, mode: 'week', week: '2026-12-14', highlight: null });
    assert.equal(m.title().textContent, 'Dec 14 – Dec 20');
    m.next();
    assert.equal(m.title().textContent, 'Dec 21 – Dec 27');
    assert.equal(m.month.state().week, '2026-12-21');
    m.next();
    assert.equal(m.title().textContent, 'Dec 28 – Jan 3, 2027');
    m.prev();
    m.prev();
    m.prev();
    assert.equal(m.title().textContent, 'Dec 7 – Dec 13');
    assert.equal(m.month.state().week, '2026-12-07');
    m.today();
    assert.equal(m.title().textContent, 'Dec 14 – Dec 20');
    assert.equal(m.month.state().week, '2026-12-14');
    m.media.set(true);
    m.month.refresh();
    assert.equal(m.root.byTag('td').length, 0);
    assert.equal(m.one('day-agenda'), null);
    assert.equal(m.month.state().month, null);
    assert.equal(m.navs().length, 3);
    assert.ok(!m.built.includes('td'), 'no cell of the grid was ever built');
    m.monthButton().click();
    assert.ok(m.built.includes('td'), 'the month builds them when it is first drawn');
  });

  test('the head, the week and its days: the DOM, the roles and the names, today marked where it falls', () => {
    const m = mount({
      mode: 'week',
      list: [
        task('a', { title: 'A', due: '2026-12-19' }),
        task('b', { title: 'B', due: '2026-12-20' }),
        event('e', { title: 'Party', due: '2026-12-20', dueTime: '18:00', endTime: '20:00', color: '#ff0000' }),
        task('late', { title: 'Late', due: '2026-12-01' }),
        task('u', { title: 'U', due: '' }),
      ],
    });
    // Changes on purpose in v1.5.2: the hint is last
    assert.deepEqual(m.root.children.map((n) => n.className), ['cal-head', 'week', 'cal-note overdue', 'cal-note undated', 'cal-hint']);
    const head = m.one('cal-head');
    assert.deepEqual(head.children.map((n) => [n.tagName, n.className]), [['H3', 'cal-title'], ['DIV', 'seg'], ['DIV', 'cal-nav']]);
    const seg = m.one('seg');
    assert.deepEqual([seg.getAttribute('role'), seg.getAttribute('aria-label')], ['group', 'Calendar range']);
    assert.deepEqual(seg.children.map((b) => [b.tagName, b.type, b.textContent, b.getAttribute('aria-pressed')]), [
      ['BUTTON', 'button', 'Month', 'false'], ['BUTTON', 'button', 'Week', 'true'],
    ]);
    assert.deepEqual(m.navs().map((b) => [b.textContent, b.getAttribute('aria-label'), b.type]), [
      ['‹', 'Previous week', 'button'], ['Today', null, 'button'], ['›', 'Next week', 'button'],
    ]);

    const week = m.one('week');
    assert.equal(week.tagName, 'UL');
    assert.equal(week.getAttribute('aria-labelledby'), m.title().id);
    const days = m.days();
    // Changes on purpose in v1.5.1: weeks start on Monday
    assert.deepEqual(days.map((li) => li.getAttribute('data-date')), [14, 15, 16, 17, 18, 19, 20].map((d) => `2026-12-${d}`));
    assert.ok(days.every((li) => li.tagName === 'LI'));
    assert.deepEqual(days.map((li) => li.className), ['wday', 'wday', 'wday', 'wday', 'wday', 'wday today', 'wday']);
    assert.deepEqual(days.map((li) => li.getAttribute('aria-current')), [null, null, null, null, null, 'date', null]);
    assert.deepEqual(days.map((li) => li.byTag('h4')[0].textContent), ['Mon 14', 'Tue 15', 'Wed 16', 'Thu 17', 'Fri 18', 'Sat 19 · today', 'Sun 20']);
    assert.equal(spoken(m.day('2026-12-19')), 'Saturday, December 19, today, 1 item');
    assert.equal(spoken(m.day('2026-12-14')), 'Monday, December 14, no items');
    assert.equal(spoken(m.day('2026-12-20')), 'Sunday, December 20, 2 items');
    for (const li of days) {
      const [h4, second] = li.children;
      assert.equal(li.children.length, 2);
      assert.equal(h4.tagName, 'H4');
      if (second.tagName === 'UL') {
        assert.equal(second.className, 'agenda');
        assert.equal(second.getAttribute('aria-label'), spoken(li), 'a row reached by Tab is announced with its day');
      } else {
        assert.deepEqual([second.tagName, second.className, second.textContent], ['P', 'wnone', 'free']);
      }
    }
    assert.equal(m.day('2026-12-14').byClass('agenda').length, 0);

    assert.deepEqual(titles(m.day('2026-12-20')), ['Party', 'B']);
    const party = m.row('Party');
    assert.deepEqual([party.tagName, party.type, party.className], ['BUTTON', 'button', 'wev ev']);
    assert.equal(party.parent.tagName, 'LI');
    assert.equal(party.parent.parent.className, 'agenda');
    assert.deepEqual(party.children.map((n) => [n.tagName, n.textContent]), [['SMALL', '◷ 6pm–8pm'], ['SPAN', 'Party'], ['SPAN', ', event']]);
    assert.equal(party.style.map.get('--c'), '#ff0000');
    assert.equal(party.title, 'Party • Sun, Dec 20 • 6:00 PM – 8:00 PM');
    assert.deepEqual(m.row('B').children.map((n) => [n.tagName, n.textContent]), [['SMALL', 'all day'], ['SPAN', 'B']]);
    party.click();
    assert.equal(m.opened.at(-1).key, 'e');
    assert.equal(m.root.find((n) => n.getAttribute('aria-current') !== null).length, 1);
  });

  test('text is text in the week and no attribute holds a key or an id', () => {
    const hostile = '<img src=x onerror=alert(1)>';
    const m = mount({ mode: 'week', list: [task('secret-id', { title: hostile, due: '2026-12-15' }), task('secret-undated', { title: 'U', due: '' })] });
    assert.equal(m.row(hostile).byClass('ctt')[0].textContent, hostile);
    assert.equal(m.root.byTag('img').length, 0);
    for (const el of [m.root, ...everything(m.root)]) {
      for (const [name, value] of el.attrs) assert.ok(!value.includes('secret'), `${name} of ${el.tagName} holds an id`);
      assert.ok(!el.id.includes('secret') && !el.className.includes('secret'));
      assert.equal(el.getAttribute('style'), null);
    }
  });

  test('a day of another year than today\'s says its year, on both sides of a year\'s edge', () => {
    // Changes on purpose in v1.5.1: weeks start on Monday
    const m = mount({ mode: 'week' });
    m.next();
    m.next(); // Dec 28 to Jan 3, seen from 2026
    assert.equal(spoken(m.day('2026-12-31')), 'Thursday, December 31, no items');
    assert.equal(spoken(m.day('2027-01-01')), 'Friday, January 1, 2027, no items');
    mock.timers.setTime(at(2027, 1, 1));
    m.today(); // the same week, seen from 2027
    assert.equal(m.title().textContent, 'Dec 28 – Jan 3');
    assert.equal(spoken(m.day('2026-12-31')), 'Thursday, December 31, 2026, no items');
    assert.equal(spoken(m.day('2027-01-01')), 'Friday, January 1, today, no items');
    m.prev(); // Dec 21 to 27, seen from 2027
    assert.equal(m.title().textContent, 'Dec 21 – Dec 27, 2026');
    assert.equal(spoken(m.day('2026-12-27')), 'Sunday, December 27, 2026, no items');
  });

  // ---------- the switch ----------

  test('a switch of mode keeps the head\'s nodes and the focus, and never mixes chips and rows', () => {
    const list = [task('a', { title: 'A', due: '2026-12-20' }), task('late', { title: 'Late', due: '2026-12-01' }), task('u', { title: 'U', due: '' })];
    for (const narrow of [false, true]) {
      const m = mount({ list, narrow });
      if (narrow) m.dayButton('2026-12-20').click();
      const head = m.one('cal-head');
      const parts = head.children;
      const buttons = [...m.one('seg').children, ...m.navs()];
      m.weekButton().focus();
      m.weekButton().click();
      assert.equal(m.focused(), m.weekButton());
      assert.equal(m.one('cal-head'), head);
      assert.ok(head.children.every((n, i) => n === parts[i]));
      assert.ok([...m.one('seg').children, ...m.navs()].every((n, i) => n === buttons[i]), 'no button of the head is rebuilt');
      assert.deepEqual(m.one('seg').children.map((b) => b.getAttribute('aria-pressed')), ['false', 'true']);
      assert.deepEqual(m.navs().map((b) => b.getAttribute('aria-label')), ['Previous week', null, 'Next week']);
      assert.equal(m.title().textContent, 'Dec 14 – Dec 20'); // Changes on purpose in v1.5.1: weeks start on Monday
      assert.deepEqual(m.root.children.map((n) => n.className), ['cal-head', 'week', 'cal-note overdue', 'cal-note undated', 'cal-hint']);
      const rows = m.one('week').byTag('button');
      assert.equal(rows.length, 1);
      assert.ok(rows.every((b) => b.className === 'wev'), rows.map((b) => b.className).join());
      assert.equal(m.one('week').byClass('chip').length, 0);
      for (const note of m.all('cal-note')) assert.ok(note.byTag('button').every((b) => b.classList.contains('chip')));
      assert.deepEqual(names(m.root).sort(), ['A', 'Late', 'U'], 'nothing of the month stays in the page');

      m.monthButton().focus();
      m.monthButton().click();
      assert.equal(m.focused(), m.monthButton());
      assert.equal(m.one('week'), null);
      assert.equal(m.title().textContent, 'December 2026');
      assert.deepEqual(m.navs().map((b) => b.getAttribute('aria-label')), ['Previous month', null, 'Next month']);
      assert.deepEqual(m.one('seg').children.map((b) => b.getAttribute('aria-pressed')), ['true', 'false']);
      assert.equal(m.one('cal-grid').byClass('wev').length, 0);
      assert.equal(m.dayChip('A').className, 'chip');
      if (narrow) {
        assert.equal(m.month.state().picked, '2026-12-20', 'the picked day stays over a switch');
        assert.equal(m.one('agenda').byClass('wev')[0].className, 'wev');
      }
    }
  });

  test('a chip that has the focus at a switch gives it to the same item\'s row, and back', () => {
    const m = mount({ list: [task('a', { title: 'A', due: '2026-12-20' }), task('b', { title: 'B', due: '2026-12-20' })] });
    m.dayChip('B').focus();
    m.weekButton().click(); // a browser that doesn't focus a pressed button
    assert.equal(m.focused(), m.row('B'));
    m.monthButton().click();
    assert.equal(m.focused(), m.dayChip('B'));
  });

  test('one change() per press of the other mode; none for the shown one, a draw, navigation or creation', () => {
    for (const mode of ['month', 'week']) {
      const m = mount({ list: [task('a')], mode });
      m.s.set([task('a'), task('b')]);
      m.month.refresh();
      m.next();
      m.prev();
      m.today();
      m.media.set(true);
      m.month.hide();
      m.month.show();
      (mode === 'week' ? m.weekButton() : m.monthButton()).click();
      assert.deepEqual(m.control.calls, [], mode);
      assert.equal(m.month.state().mode, mode);
    }
    const m = mount();
    m.weekButton().click();
    m.weekButton().click();
    assert.deepEqual(m.control.calls, ['week']);
    m.next();
    m.month.refresh();
    m.monthButton().click();
    assert.deepEqual(m.control.calls, ['week', 'month']);
  });

  test('a write that fails says so once per page, and the mode stays', async () => {
    const m = mount({ result: { status: 'failed', cause: 'quota' } });
    m.weekButton().click();
    await settle();
    assert.deepEqual(m.toastTexts(), [MODE_NOT_SAVED]);
    assert.equal(m.month.state().mode, 'week');
    assert.notEqual(m.one('week'), null);
    mock.timers.tick(60_000); // the toast has gone
    m.monthButton().click();
    await settle();
    m.weekButton().click();
    await settle();
    assert.deepEqual(m.toastTexts(), []);
    assert.deepEqual(m.control.calls, ['week', 'month', 'week']);
    assert.equal(m.month.state().mode, 'week');

    for (const status of ['saved', 'unchanged', 'page-only']) {
      const n = mount({ result: { status } });
      n.weekButton().click();
      await settle();
      assert.deepEqual(n.toastTexts(), [], status);
    }
  });

  // ---------- the focus ----------

  test('a re-dated row keeps its element and focus over days; one that leaves the week gives it to its note\'s chip, else the title', () => {
    // Changes on purpose in v1.5.1: weeks start on Monday
    const list = (due) => [task('a', { title: 'A', due }), task('b', { title: 'B' })];
    const m = mount({ mode: 'week', list: list('2026-12-20') });
    const a = m.row('A');
    a.focus();
    m.s.set(list('2026-12-15'));
    assert.equal(m.row('A'), a);
    assert.equal(m.dayOf(a), '2026-12-15');
    assert.equal(m.days()[1].byClass('agenda')[0].getAttribute('aria-label'), 'Tuesday, December 15, 1 item', 'the day\'s list was built while it was empty');
    assert.equal(m.focused(), a);
    m.s.set(list('2026-12-19'));
    assert.equal(m.dayOf(a), '2026-12-19');
    assert.equal(m.focused(), a);
    m.s.set([task('z', { title: 'Z', due: '2026-12-19', dueTime: '07:00' }), task('a', { title: 'A', due: '2026-12-19' })]);
    assert.equal(m.focused(), a, 'moved down in its own day');

    m.s.set(list('2027-02-01'));
    assert.equal(m.row('A'), null);
    assert.equal(m.focused(), m.title());
    m.s.set(list('2026-12-20'));
    m.row('A').focus();
    m.s.set(list(''));
    assert.equal(m.focused(), m.chip('A', m.one('undated')));
    m.s.set(list('2026-12-20'));
    assert.equal(m.focused(), m.row('A'), 'and back from the note');
    m.s.set(list('2026-12-01'));
    assert.equal(m.focused(), m.chip('A', m.one('overdue')));
  });

  test('the dialog of a row: the focus goes back to it, to its new day, or to the title', () => {
    const list = (due) => [task('a', { title: 'A', due })];
    // Changes on purpose in v1.5.1: weeks start on Monday
    const m = mount({ mode: 'week', list: list('2026-12-20') });
    const a = m.row('A');
    a.click();
    m.doc.activeElement = m.doc.body;
    m.opened[0].onClosed();
    assert.equal(m.focused(), a);
    a.click();
    m.doc.activeElement = m.doc.body;
    m.s.set(list('2026-12-16'));
    m.opened[1].onClosed();
    assert.equal(m.focused(), a);
    assert.equal(m.dayOf(a), '2026-12-16');
    a.click();
    m.s.set([]);
    m.opened[2].onClosed();
    assert.equal(m.focused(), m.title());
  });

  // ---------- the clock and the places ----------

  // Changes on purpose in v1.5.1: weeks start on Monday, and the page holds the chosen week's Monday or follows this week
  test('a midnight inside the week keeps its seven days and moves today\'s mark; Sunday\'s midnight moves a following page on', () => {
    mock.timers.setTime(at(2026, 12, 19, 23, 59)); // Saturday
    const m = mount({ mode: 'week', list: [task('a', { title: 'A', due: '2026-12-20' })] });
    const before = m.days();
    const a = m.row('A');
    a.focus();
    mock.timers.setTime(at(2026, 12, 20, 0, 0));
    m.month.refresh();
    assert.equal(m.title().textContent, 'Dec 14 – Dec 20');
    assert.ok(m.days().length === 7 && m.days().every((li, i) => li === before[i]), 'the seven days are the same elements');
    assert.deepEqual(m.days().map((li) => li.getAttribute('aria-current')), [null, null, null, null, null, null, 'date']);
    assert.equal(m.days()[6].byTag('h4')[0].textContent, 'Sun 20 · today');
    assert.equal(spoken(m.days()[6]), 'Sunday, December 20, today, 1 item');
    assert.equal(m.days()[6].byClass('agenda')[0].getAttribute('aria-label'), 'Sunday, December 20, today, 1 item', 'the list\'s name is redrawn with the heading\'s');
    assert.equal(m.focused(), a);

    mock.timers.setTime(at(2026, 12, 21, 0, 0)); // Monday
    m.month.refresh();
    assert.equal(m.title().textContent, 'Dec 21 – Dec 27');
    assert.equal(m.month.state().week, '2026-12-21');
    assert.equal(m.days()[0].byTag('h4')[0].textContent, 'Mon 21 · today');
    assert.equal(m.row('A'), null, 'Sunday\'s item is in the week before');
    assert.equal(m.focused(), m.chip('A', m.one('overdue')));
  });

  test('a chosen week stays over a new week, and is followed again once it is this week', () => {
    mock.timers.setTime(at(2026, 12, 19, 23, 59));
    const m = mount({ mode: 'week', list: [task('late', { title: 'Late', due: '2026-12-01' })] });
    m.next();
    m.next();
    const expect = (title, monday, today) => {
      assert.equal(m.title().textContent, title);
      assert.equal(m.month.state().week, monday);
      assert.deepEqual(m.days().filter((li) => li.getAttribute('aria-current') === 'date').map((li) => li.getAttribute('data-date')), today, title);
      assert.equal(m.one('overdue') !== null, today.length === 1, `${title}: the overdue note`);
    };
    expect('Dec 28 – Jan 3, 2027', '2026-12-28', []);
    mock.timers.setTime(at(2026, 12, 21, 0, 0));
    m.month.refresh();
    expect('Dec 28 – Jan 3, 2027', '2026-12-28', []);
    mock.timers.setTime(at(2026, 12, 28, 0, 0));
    m.month.refresh();
    expect('Dec 28 – Jan 3, 2027', '2026-12-28', ['2026-12-28']); // it is this week now
    mock.timers.setTime(at(2027, 1, 4, 0, 0));
    m.month.refresh();
    expect('Jan 4 – Jan 10', '2027-01-04', ['2027-01-04']); // so the page follows again
  });

  test('a press after a Sunday\'s midnight that no draw has seen steps from the week in the page', () => {
    mock.timers.setTime(at(2026, 12, 20, 23, 59));
    const m = mount({ mode: 'week' });
    assert.equal(m.title().textContent, 'Dec 14 – Dec 20');
    mock.timers.setTime(at(2026, 12, 21, 0, 0)); // no refresh: the list's clock has not woken
    m.next();
    assert.equal(m.title().textContent, 'Dec 21 – Dec 27', 'one week after the one in the page, which is this week by now');
    mock.timers.setTime(at(2026, 12, 28, 0, 0));
    m.month.refresh();
    assert.equal(m.title().textContent, 'Dec 28 – Jan 3, 2027', 'and the page follows');
    mock.timers.setTime(at(2027, 1, 4, 0, 0)); // again with no draw
    m.prev();
    assert.equal(m.title().textContent, 'Dec 21 – Dec 27, 2026');
    assert.equal(m.month.state().week, '2026-12-21');
  });

  test('Month and Week each keep their own place, over a switch and over hide and show; Today resets only the shown one', () => {
    const m = mount({ narrow: true });
    m.next();
    m.next();
    m.dayButton('2027-02-10').click();
    m.weekButton().click();
    assert.equal(m.title().textContent, 'Dec 14 – Dec 20', 'the week has its own place'); // Changes on purpose in v1.5.1: weeks start on Monday
    m.next();
    m.today();
    m.next();
    m.monthButton().click();
    assert.equal(m.title().textContent, 'February 2027');
    assert.equal(m.month.state().picked, '2027-02-10');
    m.today();
    assert.equal(m.title().textContent, 'December 2026');
    m.weekButton().click();
    assert.equal(m.month.state().week, '2026-12-21', 'the month\'s Today leaves the week');
    m.month.hide();
    m.month.show();
    assert.equal(m.title().textContent, 'Dec 21 – Dec 27');
    m.monthButton().click();
    m.next();
    m.weekButton().click();
    m.today();
    m.monthButton().click();
    assert.equal(m.title().textContent, 'January 2027', 'the week\'s Today leaves the month');
  });

  test('a following month moves on while Week is shown, and is drawn so at the switch', () => {
    mock.timers.setTime(at(2026, 12, 31));
    const m = mount();
    m.weekButton().click();
    mock.timers.setTime(at(2027, 1, 1));
    m.month.refresh();
    m.monthButton().click();
    assert.equal(m.title().textContent, 'January 2027');
    assert.equal(m.month.state().following, true);
  });

  // ---------- unreadable ----------

  test('an unreadable list with no items has the sentence instead of the week; one with items keeps them', () => {
    const m = mount({ mode: 'week', readOnly: 'unreadable' });
    assert.deepEqual(m.root.children.map((c) => c.className), ['cal-head', 'cal-empty']);
    assert.equal(m.one('cal-empty').textContent, WORDS.unreadableList);
    assert.equal(m.title().textContent, 'Dec 14 – Dec 20'); // Changes on purpose in v1.5.1: weeks start on Monday
    m.next();
    assert.equal(m.title().textContent, 'Dec 21 – Dec 27');
    assert.equal(m.one('week'), null);
    m.s.block(null);
    assert.deepEqual(m.root.children.map((c) => c.className), ['cal-head', 'week', 'cal-hint']);

    const n = mount({ mode: 'week', list: [task('a', { title: 'A' })] });
    const a = n.row('A');
    n.s.block('unreadable');
    assert.equal(n.row('A'), a);
    assert.equal(n.one('cal-empty'), null);
  });
});

// ---------- openWeek (v1.5.3): the rail's way into a week ----------

describe('openWeek', () => {
  // today is Sat, Dec 19; Wed, Dec 23 is in the next week
  const list = () => [task('a', { title: 'A', due: '2026-12-23' }), task('b', { title: 'B', due: '2026-12-19' })];
  const hl = (m) => m.root.byClass('hl').map((li) => li.getAttribute('data-date'));
  const h4 = (m, date) => m.day(date).byTag('h4')[0];
  const kinds = (m) => m.scrolls.map((s) => s[0]);
  /** The scrolls of one step: to the page's top, then the day into view. */
  const assertStep = (m, date, from = 0) => {
    assert.deepEqual(kinds(m).slice(from), ['scrollTo', 'scrollIntoView']);
    assert.deepEqual(m.scrolls[from].slice(1), [0, 0]);
    assert.equal(m.scrolls[from + 1][1], m.day(date), 'the day itself');
    assert.deepEqual(m.scrolls[from + 1][2], { block: 'nearest' });
  };

  test('hidden, from Month: nothing drawn until show(), no month grid ever, then the week with its day outlined, focused and brought into view', () => {
    const m = mount({ list: list(), show: false });
    m.month.openWeek('2026-12-23');
    assert.equal(m.root.byTag('td').length, 0);
    assert.equal(m.one('week'), null);
    assert.equal(m.s.reads, 0, 'no draw while hidden');
    assert.deepEqual(m.control.calls, ['week']);
    assert.deepEqual(m.scrolls, []);
    assert.equal(m.focused(), m.doc.body);
    m.month.show();
    assert.ok(!m.built.includes('td'), 'the month grid was never built');
    assert.equal(m.title().textContent, 'Dec 21 – Dec 27');
    assert.deepEqual(hl(m), ['2026-12-23']);
    assert.equal(m.day('2026-12-23').className, 'wday hl');
    assert.deepEqual(m.month.state(), { shown: true, following: true, month: null, picked: null, mode: 'week', week: '2026-12-21', highlight: '2026-12-23' });
    assert.equal(m.focused(), h4(m, '2026-12-23'));
    assertStep(m, '2026-12-23');
    assert.deepEqual(m.days().map((li) => li.byTag('h4')[0].getAttribute('tabindex')), Array(7).fill('-1'));
    assert.deepEqual(m.one('seg').children.map((b) => b.getAttribute('aria-pressed')), ['false', 'true']);
    assert.deepEqual(m.navs().map((b) => b.getAttribute('aria-label')), ['Previous week', null, 'Next week']);
  });

  test('once: not at the next show() or refresh(), and hide() before show() drops the step and the outline', () => {
    const m = mount({ list: list(), show: false });
    m.month.openWeek('2026-12-23');
    m.month.show();
    assert.equal(m.scrolls.length, 2);
    m.month.refresh();
    m.month.show();
    assert.equal(m.scrolls.length, 2, 'a second show() does it no more');
    m.month.hide();
    m.month.show();
    assert.equal(m.scrolls.length, 2);
    assert.deepEqual(hl(m), [], 'hide ended the outline, and show() drew it away');

    const n = mount({ list: list(), show: false });
    n.month.openWeek('2026-12-23');
    n.month.hide();
    n.month.show();
    assert.deepEqual(n.scrolls, []);
    assert.deepEqual(hl(n), []);
    assert.equal(n.month.state().highlight, null);
  });

  test('shown, from Week: drawn at once; the heading takes the focus without scrolling, before the page scrolls; no change() when it says week', () => {
    const m = mount({ list: list(), mode: 'week' });
    const order = [];
    const heading = h4(m, '2026-12-19');
    const real = heading.focus.bind(heading);
    heading.focus = (options) => { order.push(['focus', options]); real(options); order.push(...m.scrolls.map((s) => [s[0]])); };
    m.month.openWeek('2026-12-19');
    assert.deepEqual(order, [['focus', { preventScroll: true }]], 'the focus before any scroll');
    assert.deepEqual(hl(m), ['2026-12-19']);
    assert.equal(m.day('2026-12-19').className, 'wday today hl');
    assert.equal(m.focused(), heading);
    assertStep(m, '2026-12-19');
    assert.deepEqual(m.control.calls, []);
    m.month.openWeek('2026-12-30');
    assert.equal(m.title().textContent, 'Dec 28 – Jan 3, 2027');
    assert.deepEqual(hl(m), ['2026-12-30']);
    assert.equal(m.focused(), h4(m, '2026-12-30'));
    assert.deepEqual(m.control.calls, []);
  });

  test('from Week when the control says month (another tab chose Month): change() stores week again, once', () => {
    const m = mount({ list: list(), mode: 'week' });
    void m.control.change('month'); // the other tab's choice; this page stays in Week
    m.control.calls.length = 0;
    m.month.openWeek('2026-12-23');
    assert.deepEqual(m.control.calls, ['week']);
  });

  test('shown, from Month: the week is drawn and stored once', () => {
    const m = mount({ list: list() });
    m.month.openWeek('2026-12-23');
    assert.equal(m.one('cal-grid'), null);
    assert.equal(m.title().textContent, 'Dec 21 – Dec 27');
    assert.equal(m.focused(), h4(m, '2026-12-23'));
    assert.deepEqual(m.control.calls, ['week']);
  });

  test('a write that fails says so, once', async () => {
    const m = mount({ list: list(), result: { status: 'failed', cause: 'quota' } });
    m.month.openWeek('2026-12-23');
    await settle();
    assert.deepEqual(m.toastTexts(), [MODE_NOT_SAVED]);
  });

  test('this week is followed (it moves on at Monday); another week stays', () => {
    const m = mount({ show: false, mode: 'week' });
    m.month.openWeek('2026-12-19'); // this week
    mock.timers.setTime(at(2026, 12, 21));
    m.month.show();
    assert.equal(m.title().textContent, 'Dec 21 – Dec 27', 'it follows');
    assert.equal(m.focused(), m.title(), 'the asked day is not in this week: the title');
    assert.deepEqual(kinds(m), ['scrollTo']);

    mock.timers.setTime(NOW);
    const n = mount({ show: false, mode: 'week' });
    n.month.openWeek('2026-12-30');
    mock.timers.setTime(at(2026, 12, 21));
    n.month.show();
    assert.equal(n.title().textContent, 'Dec 28 – Jan 3, 2027', 'a chosen week stays');
    mock.timers.setTime(NOW);
    const chosen = mount({ mode: 'week' });
    chosen.month.openWeek('2026-12-30');
    chosen.month.openWeek('2026-12-19'); // back to this week: followed again
    mock.timers.setTime(at(2026, 12, 21));
    chosen.month.refresh();
    assert.equal(chosen.title().textContent, 'Dec 21 – Dec 27');
  });

  test('the same day opened, hidden and opened again: the focus and scrolls happen again with no element touched', () => {
    const m = mount({ list: list(), mode: 'week' });
    m.month.openWeek('2026-12-23');
    m.month.hide();
    m.doc.activeElement = m.doc.body;
    m.month.openWeek('2026-12-23');
    const before = m.changes();
    m.month.show();
    assert.equal(m.changes(), before, 'the draw found nothing to change');
    assert.equal(m.scrolls.length, 4);
    assertStep(m, '2026-12-23', 2);
    assert.equal(m.focused(), h4(m, '2026-12-23'));
    assert.deepEqual(hl(m), ['2026-12-23']);
    m.doc.activeElement = m.doc.body;
    m.month.openWeek('2026-12-23'); // and while shown
    assert.equal(m.changes(), before);
    assert.equal(m.scrolls.length, 6);
    assert.equal(m.focused(), h4(m, '2026-12-23'));
  });

  test('another day of the week that is drawn moves the outline', () => {
    const m = mount({ list: list(), mode: 'week' });
    m.month.openWeek('2026-12-16');
    m.month.openWeek('2026-12-18');
    assert.deepEqual(hl(m), ['2026-12-18']);
    assert.equal(m.month.state().highlight, '2026-12-18');
  });

  test('the outline ends at ‹ Today ›, at a press of Week or Month, and when the calendar is left', () => {
    const open = () => {
      const m = mount({ list: list(), mode: 'week' });
      m.month.openWeek('2026-12-19'); // this week: ‹ Today › from it change the model or not
      assert.deepEqual(hl(m), ['2026-12-19']);
      return m;
    };
    for (const press of ['prev', 'today', 'next']) {
      const m = open();
      m[press]();
      assert.deepEqual(hl(m), [], press);
      assert.equal(m.month.state().highlight, null, press);
      m.today();
      assert.deepEqual(hl(m), [], `${press}: it doesn't come back`);
    }
    const shownMode = open();
    shownMode.weekButton().click(); // the shown mode: the model is the same, only the outline goes
    assert.deepEqual(hl(shownMode), []);
    assert.equal(shownMode.month.state().highlight, null);
    assert.deepEqual(shownMode.control.calls, []);
    const other = open();
    other.monthButton().click();
    assert.equal(other.month.state().highlight, null);
    other.weekButton().click();
    assert.deepEqual(hl(other), []);
    const left = open();
    left.month.hide();
    assert.equal(left.month.state().highlight, null);
    left.month.show();
    assert.deepEqual(hl(left), []);
  });

  test('a store change, a midnight and a drag keep the outline', () => {
    const m = mount({ list: list(), mode: 'week' });
    m.month.openWeek('2026-12-18');
    m.s.set([...list(), task('c', { title: 'C', due: '2026-12-18' })]);
    assert.deepEqual(hl(m), ['2026-12-18']);
    mock.timers.setTime(at(2026, 12, 20));
    m.month.refresh();
    assert.deepEqual(hl(m), ['2026-12-18']);
    assert.equal(m.drag.start(m.row('C').parent), true);
    m.drag.end();
    assert.deepEqual(hl(m), ['2026-12-18']);
  });

  test('it ends a drag first', () => {
    const m = mount({ list: list(), mode: 'week' });
    m.drag.start(m.row('B').parent);
    m.month.openWeek('2026-12-23');
    assert.deepEqual([m.drag.cancelled, m.drag.phase], [1, 'idle']);
    assert.notEqual(m.row('A'), null, 'and draws');
  });

  test('a day that is not there gives the title the focus: an unreadable list with no items', () => {
    const m = mount({ mode: 'week', readOnly: 'unreadable', show: false });
    m.month.openWeek('2026-12-23');
    m.month.show();
    assert.equal(m.focused(), m.title());
    assert.deepEqual(kinds(m), ['scrollTo']);
  });

  test('a wrong date is a TypeError; after destroy() nothing happens', () => {
    const m = mount({ list: list() });
    for (const bad of [undefined, null, '', '2026-13-01', 'today', 20261223, new Date()]) {
      assert.throws(() => m.month.openWeek(bad), /^TypeError: openWeek: date/, String(bad));
    }
    assert.deepEqual(m.control.calls, []);
    m.month.destroy();
    const before = m.changes();
    m.month.openWeek('2026-12-23');
    assert.equal(m.changes(), before);
    assert.deepEqual(m.control.calls, []);
    assert.deepEqual(m.scrolls, []);
  });
});

// ---------- dragging (v1.5.2) ----------

describe('dragging', () => {
  // today is Sat, Dec 19: a chip in every place
  const everyPlace = () => [
    task('a', { title: 'A', due: '2026-12-19' }), event('e', { title: 'E', due: '2026-12-21' }), task('late', { title: 'Late', due: '2026-12-01' }),
    task('u', { title: 'U', due: '' }),
  ];
  const chipButtons = (m) => m.root.find((n) => n.tagName === 'BUTTON' && n.byClass('ctt').length === 1);
  const isRow = (btn) => btn.classList.contains('wev');

  test('every chip\'s li is cal-item drag-handle, at every place and after an update; the button\'s classes are as they were; a grip on rows only', () => {
    for (const [mode, narrow, classes] of [['month', true, ['chip', 'wev', 'chip od', 'chip od', 'chip']], ['week', false, ['wev', 'chip od', 'chip']]]) {
      const m = mount({ list: everyPlace(), mode, narrow });
      const check = () => {
        const buttons = chipButtons(m);
        for (const btn of buttons) {
          const li = btn.parent;
          assert.equal(li.tagName, 'LI');
          assert.equal(li.className, 'cal-item drag-handle');
          assert.ok(!btn.className.includes('cal-') && !btn.className.includes('drag'), btn.className);
          if (!isRow(btn)) {
            assert.deepEqual(li.children, [btn], 'a chip has no grip');
            continue;
          }
          assert.equal(li.children.length, 2);
          const [first, grip] = li.children;
          assert.equal(first, btn);
          assert.deepEqual([grip.tagName, grip.className, grip.textContent, grip.getAttribute('aria-hidden')], ['SPAN', 'cal-grip drag-handle', '⋮⋮', 'true']);
          assert.equal(grip.getAttribute('tabindex'), null);
          assert.equal(grip.tabIndex, -1);
        }
        return buttons;
      };
      const before = check();
      assert.ok(classes.every((c) => before.some((b) => b.className === c || b.className.startsWith(`${c} `))), `${mode}: ${before.map((b) => b.className).join()}`);
      const list = everyPlace();
      m.s.set(list.map((t) => ({ ...t, title: `${t.title}2` })));
      const after = check();
      assert.equal(after.length, before.length);
      assert.ok(after.every((b) => before.includes(b)), 'the same chips');
    }
  });

  test('one engine for the page\'s life over #calendar: a chip\'s li, the days of the shown mode as targets, the header as the top inset', () => {
    const m = mount({ list: everyPlace(), narrow: true });
    const { options } = m.drag;
    assert.equal(options.container, m.root);
    assert.deepEqual([options.item, options.mode], ['li', 'cells']);
    const grid = options.targets();
    assert.ok(Array.isArray(grid));
    assert.equal(grid.length, 35);
    assert.ok(grid.every((n) => n.tagName === 'TD'));
    assert.deepEqual([grid[0].getAttribute('data-date'), grid.at(-1).getAttribute('data-date')], ['2026-11-30', '2027-01-03']);
    assert.deepEqual(options.insets(), { top: 0, bottom: 0 }, 'no header');
    m.doc.querySelector = (selector) => (selector === '.app-header' ? { getBoundingClientRect: () => ({ bottom: 57 }) } : null);
    assert.deepEqual(options.insets(), { top: 57, bottom: 0 });
    m.weekButton().click();
    const week = options.targets();
    assert.deepEqual(week.map((n) => [n.tagName, n.getAttribute('data-date')]), [14, 15, 16, 17, 18, 19, 20].map((d) => ['LI', `2026-12-${d}`]));
    m.monthButton().click();
    assert.equal(m.drag.made, 1);
  });

  test('canStart asks check for the chip\'s key: a reason refuses and is the toast, else it starts', () => {
    const anon = { title: 'Anon', due: '2026-12-21', completed: false, attachments: [] };
    const m = mount({ list: [task('a#', { title: 'A' }), anon] });
    m.reschedule.reason = 'That item is still being moved.';
    const li = m.dayChip('A').parent;
    assert.equal(m.drag.start(li), 'That item is still being moved.');
    assert.deepEqual(m.reschedule.checks, ['a\\#'], 'the card key');
    assert.deepEqual(m.toastTexts(), ['That item is still being moved.']);
    assert.equal(m.drag.phase, 'idle');
    assert.equal(m.focused(), m.doc.body, 'nothing is focused');
    m.reschedule.reason = null;
    assert.equal(m.drag.start(m.dayChip('Anon').parent), true);
    assert.equal(m.reschedule.checks.length, 2);
    assert.ok(m.reschedule.checks[1].startsWith('@'));
  });

  test('a drop on another day moves it from the date check gave at the start; the same day calls nothing', () => {
    for (const [mode, target] of [['month', (m) => m.cell('2026-12-23')], ['week', (m) => m.day('2026-12-15')]]) {
      const m = mount({ list: [task('a', { title: 'A', due: '2026-12-19' })], mode });
      const li = (mode === 'week' ? m.row('A') : m.dayChip('A')).parent;
      m.reschedule.from = '2026-12-19';
      m.drag.start(li);
      m.reschedule.from = '2026-12-25'; // another tab, during the drag
      const cell = target(m);
      m.drag.drop(cell);
      assert.deepEqual(m.reschedule.moves, [['a', { from: '2026-12-19', to: cell.getAttribute('data-date') }]], mode);
      assert.equal(m.reschedule.checks.length, 1, 'not asked again at the drop');
    }
    const m = mount({ list: [task('a', { title: 'A' }), task('u', { title: 'U', due: '' })] });
    m.drag.start(m.dayChip('A').parent);
    m.drag.drop(m.cell('2026-12-21'));
    assert.deepEqual(m.reschedule.moves, [], 'the same day');
    m.drag.start(m.dayChip('A').parent);
    m.drag.end('no-target');
    assert.deepEqual(m.reschedule.moves, []);
    m.reschedule.from = '';
    m.drag.start(m.chip('U', m.one('undated')).parent);
    m.drag.drop(m.cell('2026-12-28'));
    assert.deepEqual(m.reschedule.moves, [['u', { from: '', to: '2026-12-28' }]], 'an item with no date gets the day');
  });

  test('a drop moves nothing in the page: the chip goes to its new day when the store\'s change draws it', () => {
    const list = (due) => [task('a', { title: 'A', due })];
    const m = mount({ list: list('2026-12-21') });
    const chip = m.dayChip('A');
    m.drag.start(chip.parent);
    const before = m.changes();
    m.drag.drop(m.cell('2026-12-23'));
    assert.equal(m.changes(), before, 'nothing written to the page');
    assert.equal(chip.closest('td').getAttribute('data-date'), '2026-12-21');
    m.s.set(list('2026-12-23'));
    assert.equal(m.dayChip('A'), chip);
    assert.equal(chip.closest('td').getAttribute('data-date'), '2026-12-23');
    assert.equal(m.focused(), chip, 'and keeps the focus there');
  });

  const sources = [
    ['a store change', (m) => m.s.set([task('a', { title: 'A2' })]), (m) => m.dayChip('A2') !== null],
    ['the state', (m) => m.s.block('schema-newer'), (m) => m.one('cal-hint') === null],
    ['the clock', (m) => { mock.timers.setTime(at(2026, 12, 20)); m.month.refresh(); }, (m) => m.cell('2026-12-20').getAttribute('aria-current') === 'date'],
    ['the media query', (m) => m.media.set(true), (m) => m.all('day').length === 35],
  ];

  for (const [source, happen, drawn] of sources) {
    test(`nothing is drawn during a drag, and ${source} is drawn once after it`, () => {
      const m = mount({ list: [task('a', { title: 'A' })] });
      m.drag.start(m.dayChip('A').parent);
      const [changes, reads] = [m.changes(), m.s.reads];
      happen(m);
      happen(m);
      assert.equal(m.changes(), changes, 'held');
      assert.equal(m.s.reads, reads);
      assert.equal(drawn(m), false);
      m.drag.end();
      assert.equal(drawn(m), true);
      assert.equal(m.s.reads, reads + 1, 'once');
      // the flag is spent: the next drag, with nothing to draw, ends without a draw
      m.drag.start(m.root.find((n) => n.className === 'cal-item drag-handle')[0]);
      m.drag.end();
      assert.equal(m.s.reads, reads + 1);
    });
  }

  test('a drag that nothing happened during draws nothing at its end', () => {
    const m = mount({ list: [task('a', { title: 'A' })] });
    const reads = m.s.reads;
    m.drag.start(m.dayChip('A').parent);
    m.drag.end();
    assert.equal(m.s.reads, reads);
  });

  const held = () => {
    const m = mount({ list: [task('a', { title: 'A' })] });
    assert.equal(m.drag.start(m.dayChip('A').parent), true);
    return m;
  };

  test('‹ Today › end the drag first, then step', () => {
    for (const [press, title] of [['prev', 'November 2026'], ['today', 'December 2026'], ['next', 'January 2027']]) {
      const m = held();
      m.s.set([task('a', { title: 'A' }), task('b', { title: 'B', due: '2026-12-21' })]);
      const reads = m.s.reads;
      m[press]();
      assert.deepEqual([m.drag.cancelled, m.drag.phase], [1, 'idle'], press);
      assert.equal(m.title().textContent, title);
      assert.equal(m.s.reads, reads + 1, 'one draw, the step\'s');
      m.today();
      assert.notEqual(m.dayChip('B'), null, 'what was held back is drawn');
    }
  });

  test('a press of the other mode ends the drag first, then draws it; a press of the shown one does neither', () => {
    const list = (title) => [task('a', { title, due: '2026-12-19' })]; // in this week too
    const m = mount({ list: list('A') });
    m.drag.start(m.dayChip('A').parent);
    m.monthButton().click();
    assert.equal(m.drag.cancelled, 0);
    m.s.set(list('A2'));
    m.weekButton().click();
    assert.deepEqual([m.drag.cancelled, m.drag.phase], [1, 'idle']);
    assert.notEqual(m.row('A2'), null);
    assert.equal(m.one('cal-grid'), null);
    assert.equal(m.drag.start(m.row('A2').parent), true);
    m.monthButton().click();
    assert.equal(m.drag.cancelled, 2);
    assert.notEqual(m.dayChip('A2'), null);
  });

  test('hide() ends the drag and draws nothing; the next show() draws what was held back. destroy() ends it for good', () => {
    const m = held();
    m.s.set([task('a', { title: 'A2' })]);
    const reads = m.s.reads;
    m.month.hide();
    assert.deepEqual([m.drag.cancelled, m.drag.phase], [1, 'idle']);
    assert.equal(m.s.reads, reads);
    assert.equal(m.dayChip('A2'), null);
    m.month.show();
    assert.notEqual(m.dayChip('A2'), null);

    const n = held();
    n.s.set([task('a', { title: 'A2' })]);
    const before = [n.changes(), n.s.reads];
    n.month.destroy();
    assert.deepEqual([n.drag.phase, n.drag.destroyed], ['idle', true]);
    assert.deepEqual([n.changes(), n.s.reads], before);
  });

  test('narrow, a day button pressed by keyboard ends the drag and picks the day; a press that picks nothing leaves it', () => {
    const m = mount({ list: [task('a', { title: 'A' })], narrow: true });
    m.drag.start(m.dayChip('A').parent);
    m.dayChip('A').click(); // a chip picks no day
    assert.equal(m.drag.cancelled, 0);
    m.dayButton('2026-12-23').click();
    assert.deepEqual([m.drag.cancelled, m.drag.phase], [1, 'idle']);
    assert.equal(m.month.state().picked, '2026-12-23');
    assert.deepEqual(m.pressed(), [m.dayButton('2026-12-23')]);
    const wide = held();
    wide.cell('2026-12-23').click();
    assert.equal(wide.drag.cancelled, 0, 'wide: a tap picks nothing');
  });

  test('the start of a drag focuses the chip\'s button, without scrolling, when the focus was elsewhere', () => {
    const m = mount({ list: [task('a', { title: 'A' }), task('late', { title: 'Late', due: '2026-12-01' })] });
    const chip = m.chip('Late', m.one('overdue'));
    const focused = [];
    const real = chip.focus.bind(chip);
    chip.focus = (options) => { focused.push(options); real(options); };
    m.title().focus();
    m.reschedule.from = '2026-12-01';
    m.drag.start(chip.parent);
    assert.equal(m.focused(), chip);
    assert.deepEqual(focused, [{ preventScroll: true }]);
    m.drag.end();
    assert.equal(m.focused(), chip, 'Esc leaves it on the chip');
    m.drag.start(chip.parent);
    assert.equal(focused.length, 1, 'it had the focus');
    m.drag.drop(m.cell('2026-12-23'));
    m.s.set([task('a', { title: 'A' }), task('late', { title: 'Late', due: '2026-12-23' })]);
    assert.equal(m.focused(), m.dayChip('Late'), 'from the note to its new day');

    const w = mount({ list: [task('a', { title: 'A', due: '2026-12-19' })], mode: 'week' });
    const row = w.row('A');
    w.drag.start(row.parent); // a press on the grip focused nothing
    assert.equal(w.focused(), row);
  });

  test('aria-busy and the class busy follow the store, at once and outside the draw, during a drag and while hidden too', () => {
    const busy = (m) => [m.root.getAttribute('aria-busy'), m.root.classList.contains('busy')];
    const m = mount({ list: [task('a', { title: 'A' })] });
    assert.deepEqual(busy(m), [null, false]);
    const reads = m.s.reads;
    m.s.wait(true);
    assert.deepEqual(busy(m), ['true', true]);
    assert.equal(m.s.reads, reads + 1, 'the state is also a reason to draw');
    m.drag.start(m.dayChip('A').parent);
    m.s.wait(false);
    assert.deepEqual(busy(m), [null, false]);
    m.s.wait(true);
    assert.deepEqual(busy(m), ['true', true]);
    assert.equal(m.s.reads, reads + 1, 'no draw during the drag');
    m.drag.end();
    m.month.hide();
    m.s.wait(false);
    assert.deepEqual(busy(m), [null, false]);
    const n = mount({ busy: true, show: false });
    assert.deepEqual(busy(n), ['true', true], 'a store that is busy at the creation');
  });

  test('a click on a row\'s grip opens the item as the row does, and the focus goes to the row when its dialog closes', () => {
    for (const [mode, narrow, scope] of [['week', false, 'week'], ['month', true, 'agenda']]) {
      const m = mount({ list: [task('a', { title: 'A', due: '2026-12-19' })], mode, narrow });
      const row = m.chip('A', m.one(scope));
      const grip = row.parent.byClass('cal-grip')[0] ?? row.parent.children[1];
      grip.click();
      assert.equal(m.opened.length, 1, mode);
      assert.equal(m.opened[0].key, 'a');
      m.doc.activeElement = m.doc.body;
      m.opened[0].onClosed();
      assert.equal(m.focused(), row);
    }
  });

  test('the hint: the two sentences, last, in both modes and at both widths', () => {
    for (const mode of ['month', 'week']) {
      for (const narrow of [false, true]) {
        const m = mount({ list: everyPlace(), mode, narrow });
        const hint = m.root.children.at(-1);
        assert.deepEqual([hint.tagName, hint.className], ['P', 'cal-hint'], `${mode} ${narrow}`);
        assert.deepEqual(hint.children.map((n) => [n.tagName, n.className, n.textContent]), [
          ['SPAN', 'cal-hint-wide', CALENDAR_WORDS.dragHint], ['SPAN', 'cal-hint-stacked', CALENDAR_WORDS.dragHintStacked],
        ]);
      }
    }
  });

  test('no hint while the store refuses every write, and the same one when it takes writes again', () => {
    const m = mount({ list: [task('a')] });
    const hint = m.one('cal-hint');
    const blocked = [
      ['read-only', () => { m.s.readOnly = 'schema-newer'; }], ['unreadable', () => { m.s.readOnly = 'unreadable'; }],
      ['a foreign write pending', () => { m.s.more = { pendingForeign: {} }; }], ['closed', () => { m.s.more = { phase: 'closed' }; }],
    ];
    for (const [name, block] of blocked) {
      block();
      m.s.emit('state', {});
      assert.equal(m.one('cal-hint'), null, name);
      m.s.readOnly = null;
      m.s.more = {};
      m.s.emit('state', {});
      assert.equal(m.one('cal-hint'), hint, name);
    }
    assert.equal(mount({ readOnly: 'schema-newer' }).one('cal-hint'), null);
    assert.equal(mount({ readOnly: 'unreadable', mode: 'week' }).one('cal-hint'), null);
  });
});
