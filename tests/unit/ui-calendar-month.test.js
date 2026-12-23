// tests/unit/ui-calendar-month.test.js (v1.5.0, item 5; v1.5.1, items 3 and 4): src/ui/calendar/month.js and week.js in Node, over tests/helpers/fake-ui-dom.js in its
// live mode (a moved or removed element drops the focus, events bubble, writes to the page are counted, the media query can change), a scripted fake store and a fake
// Month | Week control. `mock.timers` drives Date.
//
// Mutations this file must fail on, each shown once in a scratch copy, never committed (the progress Log names the run): a draw while hidden; the draw without
// its comparison; the comparison without `narrow` or `unreadable`; no focus rule; a focus rule without the other places; an `@` chip updated in place; chips
// rebuilt at every change; a picked day kept over a month change; `chosen` kept when it is today's month; a color set with `setProperty`; the listeners kept by
// `destroy`; a chip picking its day. The week's (v1.5.1): the `drawnMonth` guard kept for both modes; the strip built as a grid too; a day's list without its name;
// the first day's year passed to the day names; the week's rows kept at the place `day`; a press of the shown mode saved or drawn; a save at creation or
// navigation; a toast per failure; the days rebuilt at every draw; the week's Monday held from creation; an offset held in place of the chosen week; a chosen week
// kept when it is this week; a step taken from today's week, not from the one in the page; the week's Today resetting the month's place; the grid's header left
// Sunday first; the narrow flag compared in the week.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { createFakeUiDom } from '../helpers/fake-ui-dom.js';
import { REPO_ROOT } from '../helpers/paths.js';
import { listView } from '../../src/core/schema.js';
import { NARROW_QUERY, createMonth } from '../../src/ui/calendar/month.js';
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
    used: new Set(),
    cache: null,
    emit(name, value) { for (const fn of [...listeners[name]]) fn(value); },
    set(next) { s.list = next; s.emit('change', { what: 'tasks' }); },
    block(why) { s.readOnly = why; s.emit('state', { readOnly: why }); },
    listenerCount: () => listeners.change.length + listeners.state.length,
  };
  const api = {
    tasks() {
      if (s.cache === null || s.cache.list !== s.list) s.cache = { list: s.list, views: listView(s.list) };
      return s.cache;
    },
    state: () => ({ readOnly: s.readOnly }),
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

function mount({ list = [], narrow = false, readOnly = null, show = true, mode = 'month', result } = {}) {
  const w = createFakeUiDom({ live: true, narrow });
  const root = w.doc.createElement('section');
  root.id = 'calendar';
  w.doc.body.append(root);
  const toasts = w.doc.createElement('div');
  toasts.id = 'toasts';
  w.doc.body.append(toasts);
  const s = fakeStore(list, readOnly);
  const opened = [];
  const openItem = (key, onClosed) => { opened.push({ key, onClosed }); return {}; };
  const control = fakeControl(mode, result);
  const built = []; // the tag of every element the calendar builds, in the page or not
  const make = w.doc.createElement;
  w.doc.createElement = (tag) => { built.push(tag); return make(tag); };
  const month = createMonth(w.doc, { store: s.store, openItem, control, media: w.media });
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
    ...w, root, s, month, control, opened, built, one, all, cell, chip, dayChip, navs, days, day, row,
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
    assert.deepEqual(sections, ['cal-head', 'cal-grid', 'cal-note overdue', 'cal-note undated']);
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
    assert.deepEqual(m.root.children.map((n) => n.className), ['cal-head', 'cal-grid']);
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
    assert.deepEqual(m.root.children.map((n) => n.className), ['cal-head', 'cal-grid', 'day-agenda']);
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
    createMonth(w.doc, { store: fakeStore([]).store, openItem: () => null, control: fakeControl() }).show();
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
    assert.deepEqual(n.root.children.map((c) => c.className), ['cal-head', 'cal-grid', 'day-agenda']);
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
    assert.deepEqual(m.month.state(), { shown: true, following: true, month: { year: 2026, month: 12 }, picked: null, mode: 'month', week: null });
    m.dayButton('2026-12-23').click();
    m.next();
    assert.equal(m.title().textContent, 'January 2027');
    assert.deepEqual(m.month.state(), { shown: true, following: false, month: { year: 2027, month: 1 }, picked: null, mode: 'month', week: null });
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
    assert.doesNotMatch(source, /setInterval|localStorage|mutate|updateItem/);
    assert.equal(source.match(/setTimeout/g).length, 1, 'the rethrow of a failed draw');
    const week = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/calendar/week.js'), 'utf8').replace(/^\s*(\/\/|\/?\*).*$/gm, '');
    assert.doesNotMatch(week, /setTimeout|setInterval|localStorage|mutate|updateItem|addEventListener|Date\b|\.focus\(|innerHTML|\bstore\b/);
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
    assert.throws(() => createMonth(w.doc, { store: s.store, openItem, control, media: {} }), /^TypeError: createMonth: media/);
    assert.throws(() => createMonth(w.doc, { store: s.store, openItem, control }), /^TypeError: createMonth: the page has no #calendar/);
    const good = { el: () => null, chipItems: () => [], setChildren: () => {} };
    assert.throws(() => createWeek(null), /^TypeError: createWeek: options/);
    for (const name of Object.keys(good)) assert.throws(() => createWeek({ ...good, [name]: null }), new RegExp(`^TypeError: createWeek: ${name}`), name);
  });

  test('destroy ends the subscriptions and listeners; later calls and presses do nothing', () => {
    const m = mount({ list: [task('a', { title: 'A' })] });
    assert.ok(Object.isFrozen(m.month));
    assert.deepEqual(Object.keys(m.month), ['show', 'hide', 'refresh', 'state', 'destroy']);
    assert.ok(Object.isFrozen(m.month.state()));
    assert.equal(m.s.listenerCount(), 2);
    assert.equal(m.media.listenerCount(), 1);
    m.month.destroy();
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
    assert.deepEqual(m.month.state(), { shown: true, following: true, month: null, picked: null, mode: 'week', week: '2026-12-14' });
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
    assert.deepEqual(m.root.children.map((n) => n.className), ['cal-head', 'week', 'cal-note overdue', 'cal-note undated']);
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
      assert.deepEqual(m.root.children.map((n) => n.className), ['cal-head', 'week', 'cal-note overdue', 'cal-note undated']);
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
    assert.deepEqual(m.root.children.map((c) => c.className), ['cal-head', 'week']);

    const n = mount({ mode: 'week', list: [task('a', { title: 'A' })] });
    const a = n.row('A');
    n.s.block('unreadable');
    assert.equal(n.row('A'), a);
    assert.equal(n.one('cal-empty'), null);
  });
});
