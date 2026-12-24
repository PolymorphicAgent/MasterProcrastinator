// tests/unit/ui-rail.test.js (v1.5.3, Part 2a; the brief's "ui-rail" item): src/ui/rail.js in Node, over the live fake DOM (tests/helpers/fake-ui-dom.js) and a
// fake store that holds a raw list and a state. The clock is Wednesday 2026-12-23 10:00 (mock.timers), so the week is Monday 21 to Sunday 27.
//
// Cases: the block's place and closed state; the body's host at both widths and after a `change`; what a draw puts in the page; one draw for equal models; a row
// kept, moved, removed and an `@` row; the focus rules, over the move across the width too; the unreadable line; a draw that throws once; a press; `onClosed`;
// the aside's name; text only; `destroy`; wrong arguments.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names the run): no signature comparison; the model
// remembered before the page is drawn; no refocus after the move; the summary rule dropped; a removed row's focus left on `body`; an `@` row kept although its
// model changed; `onClosed` taking the row of an `@` key whatever its model; the unreadable line not focused. Finalize, after the review: no `drawn = null`
// before the page is touched; `onClosed` focusing into the closed block; a color set with `setProperty` or `.style`.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { listView } from '../../src/core/schema.js';
import { WORDS } from '../../src/ui/list-model.js';
import { RAIL_WORDS } from '../../src/ui/rail-model.js';
import { RAIL_QUERY, createRail } from '../../src/ui/rail.js';
import { createFakeUiDom } from '../helpers/fake-ui-dom.js';
import { REPO_ROOT } from '../helpers/paths.js';

const NOW = new Date(2026, 11, 23, 10, 0, 0).getTime();

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW }));
afterEach(() => mock.timers.reset());

const ev = (id, due, extra = {}) => ({
  id, title: `Event ${id}`, kind: 'event', due, dueTime: '', endTime: '', description: '', color: '#6d28d9', completed: false, ...extra,
});
const task = (id, due, extra = {}) => ({ id, title: `Task ${id}`, due, description: '', color: '#2460e4', completed: false, ...extra });
const idless = (due, extra = {}) => {
  const item = ev('x', due, extra);
  delete item.id;
  return item;
};

/** A store over a raw list: `set(list)` swaps it (no event: the rail only draws on `refresh`), `readOnly` is the state's. */
function fakeStore(list) {
  let views = listView(list);
  const s = {
    readOnly: null,
    reads: 0,
    set(next) { views = listView(next); },
    tasks() {
      s.reads += 1;
      return { views };
    },
    state: () => ({ readOnly: s.readOnly }),
  };
  return s;
}

/** The page's `#list` and `aside.rail`, and a rail over them. `wide` is what the media answers at creation. */
function mount({ list = [], wide = true, store = fakeStore(list), beforeCreate } = {}) {
  const w = createFakeUiDom({ live: true, narrow: wide });
  const { doc } = w;
  const make = (tag, className, parent) => {
    const node = doc.createElement(tag);
    if (className !== '') node.className = className;
    parent.append(node);
    return node;
  };
  const app = make('div', 'app', doc.body);
  const layout = make('div', 'f-layout', app);
  const main = make('main', 'f-main', layout);
  const listEl = make('section', 'v-list', main);
  listEl.id = 'list';
  const aside = make('aside', 'rail rail-wide', layout);
  aside.setAttribute('aria-label', 'Upcoming events');
  const opened = [];
  const pressedDays = [];
  beforeCreate?.(doc);
  const rail = createRail(doc, { store, openItem: (key, onClosed) => opened.push({ key, onClosed }), openDay: (date) => pressedDays.push(date), media: w.media });
  const fold = () => main.byClass('rail-fold')[0];
  const body = () => doc.body.byClass('rail-body')[0];
  return {
    w, doc, store, rail, main, listEl, aside, opened, pressedDays, fold, body,
    summary: () => fold().byTag('summary')[0],
    rows: () => doc.body.byClass('up'),
    titles: () => doc.body.byClass('up').map((b) => b.byTag('b')[0].textContent),
    row: (title) => doc.body.byClass('up').find((b) => b.byTag('b')[0].textContent === title) ?? null,
    days: () => doc.body.byClass('mwd'),
    eventsHead: () => body().byTag('h3')[0],
    empties: () => doc.body.byClass('rail-empty').map((p) => p.textContent),
  };
}

/** Draw again over another list. */
const redraw = (m, list) => {
  m.store.set(list);
  m.rail.refresh();
};

describe('the block and the body\'s host', () => {
  test('details.b-acc.rail-fold with its summary stands right before #list, closed; no new element in the markup otherwise', () => {
    const m = mount({ wide: false });
    const at = m.main.children.indexOf(m.listEl);
    assert.equal(m.main.children[at - 1], m.fold());
    assert.equal(m.main.children.length, 2, 'the block and the list');
    assert.equal(m.fold().tagName, 'DETAILS');
    assert.equal(m.fold().className, 'b-acc rail-fold');
    assert.equal(m.fold().open, false);
    assert.equal(m.summary().textContent, RAIL_WORDS.summary);
    assert.equal(m.fold().listeners.get('toggle'), undefined, 'nothing is stored, nothing listens');
  });

  test('the body is in the block below the width and in the aside from it, and follows a change both ways: one element for good', () => {
    const narrow = mount({ wide: false });
    const body = narrow.body();
    assert.equal(body.parent, narrow.fold());
    assert.equal(narrow.aside.children.length, 0);
    narrow.w.media.set(true);
    assert.equal(narrow.body(), body);
    assert.equal(body.parent, narrow.aside);
    narrow.w.media.set(false);
    assert.equal(body.parent, narrow.fold());
    assert.equal(narrow.doc.body.byClass('rail-body').length, 1);

    const wide = mount({ wide: true });
    assert.equal(wide.body().parent, wide.aside);
  });

  test('without a media the rail asks matchMedia for its own query', () => {
    const w = createFakeUiDom({ live: true });
    const asked = [];
    w.doc.defaultView.matchMedia = (query) => {
      asked.push(query);
      return w.media;
    };
    const aside = w.doc.createElement('aside');
    aside.className = 'rail';
    const list = w.doc.createElement('section');
    list.id = 'list';
    w.doc.body.append(list, aside);
    createRail(w.doc, { store: fakeStore([]), openItem() {}, openDay() {} });
    assert.deepEqual(asked, [RAIL_QUERY]);
    assert.equal(RAIL_QUERY, '(min-width: 1200px)');
  });

  test('the aside takes the summary\'s words as its name', () => {
    const m = mount();
    assert.equal(m.aside.getAttribute('aria-label'), RAIL_WORDS.summary);
  });
});

describe('what a draw puts in the page', () => {
  const list = () => [
    ev('b', '2026-12-24', { title: 'Later', color: '' }),
    ev('a', '2026-12-23', { title: 'Sooner', dueTime: '14:00', endTime: '15:00', location: 'Hall', color: '#ffffff' }),
    task('t', '2026-12-23'),
    task('u', '2026-12-23', { completed: true }),
  ];

  test('two boxes: the rows in due order with month, day, title, when and color, then the week Monday to Sunday', () => {
    const m = mount({ list: list() });
    const [events, week] = m.body().byTag('section');
    assert.equal(events.byTag('h3')[0].textContent, `${RAIL_WORDS.events} ${RAIL_WORDS.eventsNote}`);
    assert.equal(events.byTag('h3')[0].byTag('small')[0].textContent, RAIL_WORDS.eventsNote);
    assert.equal(events.byTag('h3')[0].getAttribute('tabindex'), '-1');
    assert.equal(events.byClass('ups')[0].getAttribute('aria-label'), RAIL_WORDS.events);
    assert.deepEqual(m.titles(), ['Sooner', 'Later']);
    const first = m.rows()[0];
    assert.equal(first.type, 'button');
    assert.deepEqual(first.children.map((n) => n.tagName), ['SPAN', 'B', 'SMALL']);
    const badge = first.byClass('up-date')[0];
    assert.equal(badge.getAttribute('aria-hidden'), 'true');
    assert.deepEqual(badge.children.map((n) => n.textContent), ['DEC', '23']);
    assert.match(first.byTag('small')[0].textContent, /2:00 PM.*• Hall$/);
    assert.equal(first.style.map.get('--c'), '#ffffff');
    assert.equal(first.style.map.get('--on-c'), '#000000', 'the text on a white badge is black: the helper sets both');
    assert.equal(m.rows()[1].style.map.has('--c'), false, 'an item without a color keeps the sheet\'s');

    assert.equal(week.byTag('h3')[0].textContent, `${RAIL_WORDS.week} ${RAIL_WORDS.weekNote}`);
    const days = m.days();
    assert.deepEqual(days.map((d) => d.getAttribute('data-date')), ['21', '22', '23', '24', '25', '26', '27'].map((d) => `2026-12-${d}`));
    assert.deepEqual(days.map((d) => d.byTag('small')[0].textContent), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    assert.deepEqual(days.map((d) => d.byTag('b')[0].textContent), ['21', '22', '23', '24', '25', '26', '27']);
    assert.ok(days.every((d) => d.type === 'button'));
    assert.deepEqual(days.map((d) => d.getAttribute('aria-current')), [null, null, 'date', null, null, null, null]);
    assert.deepEqual(days.map((d) => d.className), ['mwd', 'mwd', 'mwd today', 'mwd', 'mwd', 'mwd', 'mwd']);
    assert.match(days[2].getAttribute('aria-label'), /^Wednesday, December 23, today.*3 items/);
    const dots = days[2].byClass('dot');
    assert.equal(dots.length, 3);
    assert.ok(dots.every((d) => d.tagName === 'I' && d.getAttribute('aria-hidden') === 'true'));
    assert.equal(dots.filter((d) => d.className === 'dot done').length, 1);
    assert.deepEqual(dots.map((d) => d.style.map.get('--c')).sort(), ['#2460e4', '#2460e4', '#ffffff']);
    assert.equal(days[0].byClass('dot').length, 0);
  });

  test('the row and each dot take a user color only through applyUserColor', () => {
    const source = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/rail.js'), 'utf8').replace(/^\s*(\/\/|\/?\*).*$/gm, '');
    assert.doesNotMatch(source, /setProperty|\.style\b|--on-c|cssText/);
    assert.match(source, /applyUserColor\(entry\.btn, event\.color\)/);
    assert.match(source, /applyUserColor\(dot, color\)/);
  });

  test('no events: the sentence in place of the list, and the week still there', () => {
    const m = mount({ list: [task('t', '2026-12-23')] });
    assert.deepEqual(m.empties(), [RAIL_WORDS.none]);
    assert.equal(m.doc.body.byClass('ups').length, 0);
    assert.equal(m.days().length, 7);
  });

  test('midnight: the next refresh moves today\'s mark, and a new week brings new dates in the same buttons', () => {
    const m = mount({ list: list() });
    const before = m.days();
    mock.timers.setTime(new Date(2026, 11, 24, 0, 0, 1).getTime());
    m.rail.refresh();
    assert.deepEqual(m.days().map((d) => d.getAttribute('aria-current')).indexOf('date'), 3);
    mock.timers.setTime(new Date(2026, 11, 28, 0, 0, 1).getTime());
    m.rail.refresh();
    assert.equal(m.days()[0].getAttribute('data-date'), '2026-12-28');
    assert.deepEqual(m.days(), before, 'the seven buttons are never rebuilt');
  });

  test('every string goes in as text, and no attribute holds a key or an id', () => {
    const hostile = '<img src=x onerror=alert(1)>';
    const m = mount({ list: [ev('secret_id', '2026-12-23', { title: hostile, location: '<b>here</b>' })] });
    const row = m.rows()[0];
    assert.equal(row.byTag('b')[0].textContent, hostile);
    assert.equal(row.byTag('b')[0].children.length, 0);
    assert.match(row.byTag('small')[0].textContent, /<b>here<\/b>$/);
    const attrs = m.doc.body.find(() => true).flatMap((n) => [...n.attrs.values(), n.id]);
    assert.ok(!attrs.some((v) => String(v).includes('secret_id')), JSON.stringify(attrs));
  });
});

describe('the draws', () => {
  const list = () => [ev('a', '2026-12-23'), ev('b', '2026-12-24'), ev('c', '2026-12-25')];

  test('an equal model touches nothing: the same nodes, no write', () => {
    const m = mount({ list: list() });
    const rows = m.rows();
    const days = m.days();
    const changes = m.w.changes();
    m.rail.refresh();
    redraw(m, list()); // other objects, the same words
    assert.equal(m.w.changes(), changes);
    assert.deepEqual(m.rows(), rows);
    assert.deepEqual(m.days(), days);
  });

  test('a row is kept over a change of its words, moved when out of order and removed when gone', () => {
    const m = mount({ list: list() });
    const [a, b, c] = m.rows();
    redraw(m, [ev('a', '2026-12-23', { title: 'Renamed' }), ev('b', '2026-12-24'), ev('c', '2026-12-25')]);
    assert.equal(m.rows()[0], a, 'the same element');
    assert.equal(a.byTag('b')[0].textContent, 'Renamed');
    redraw(m, [ev('a', '2026-12-26'), ev('b', '2026-12-24'), ev('c', '2026-12-25')]);
    assert.deepEqual(m.rows(), [b, c, a]);
    redraw(m, [ev('a', '2026-12-26'), ev('c', '2026-12-25')]);
    assert.deepEqual(m.rows(), [c, a]);
    assert.equal(b.parent.parent, null, 'its li is out of the page');
  });

  test('a row without an id whose model changed is built anew; an unchanged one is kept', () => {
    const m = mount({ list: [idless('2026-12-24', { title: 'No id' }), ev('b', '2026-12-25')] });
    const first = m.row('No id');
    redraw(m, [idless('2026-12-24', { title: 'No id' }), ev('b', '2026-12-26')]);
    assert.equal(m.row('No id'), first);
    redraw(m, [idless('2026-12-24', { title: 'Another one' }), ev('b', '2026-12-26')]);
    assert.notEqual(m.row('Another one'), first);
    assert.equal(first.isConnected, false);
  });

  test('a draw that fails half way is done again by the next one, with the same model; its error is thrown from a timer', () => {
    let fail = false;
    const m = mount({
      list: [],
      beforeCreate(doc) {
        const create = doc.createElement;
        doc.createElement = (tag) => {
          if (fail && tag === 'li') {
            fail = false;
            throw new Error('planted draw failure');
          }
          return create(tag);
        };
      },
    });
    fail = true;
    assert.doesNotThrow(() => redraw(m, list()));
    assert.throws(() => mock.timers.tick(1), /planted draw failure/);
    assert.equal(m.rows().length, 0);
    m.rail.refresh(); // the same model
    assert.equal(m.rows().length, 3);
  });
});

describe('what is remembered', () => {
  test('a draw that fails half way forgets the model drawn before it: going back to that model draws again', () => {
    let fail = false;
    const m = mount({
      list: [ev('a', '2026-12-23', { title: 'Old' })],
      beforeCreate(doc) {
        const create = doc.createElement;
        doc.createElement = (tag) => {
          if (fail && tag === 'li') {
            fail = false;
            throw new Error('planted draw failure');
          }
          return create(tag);
        };
      },
    });
    fail = true;
    redraw(m, [ev('a', '2026-12-23', { title: 'New' }), ev('b', '2026-12-24')]); // the first row is retitled, the second one fails
    assert.throws(() => mock.timers.tick(1), /planted draw failure/);
    redraw(m, [ev('a', '2026-12-23', { title: 'Old' })]); // the model of the last complete draw
    assert.deepEqual(m.titles(), ['Old']);
  });
});

describe('the focus', () => {
  const list = () => [ev('a', '2026-12-23'), ev('b', '2026-12-24'), ev('c', '2026-12-25')];

  test('a row that a draw moves keeps the focus', () => {
    const m = mount({ list: list() });
    const a = m.row('Event a');
    a.focus();
    redraw(m, [ev('a', '2026-12-26'), ev('b', '2026-12-24'), ev('c', '2026-12-23')]);
    assert.equal(m.doc.activeElement, a);
  });

  test('a removed focused row: the events\' heading, also when another row takes its place under an @ key', () => {
    const m = mount({ list: list() });
    m.row('Event b').focus();
    redraw(m, [ev('a', '2026-12-23'), ev('c', '2026-12-25')]);
    assert.equal(m.doc.activeElement, m.eventsHead());

    const n = mount({ list: [idless('2026-12-24', { title: 'Mine' })] });
    n.row('Mine').focus();
    redraw(n, [idless('2026-12-24', { title: 'Other' })]);
    assert.equal(n.doc.activeElement, n.eventsHead());
  });

  test('the last row removed leaves the heading focused over the empty sentence', () => {
    const m = mount({ list: [ev('a', '2026-12-23')] });
    m.row('Event a').focus();
    redraw(m, []);
    assert.equal(m.doc.activeElement, m.eventsHead());
    assert.deepEqual(m.empties(), [RAIL_WORDS.none]);
  });

  test('over the move across the width the focused element is focused again, without scrolling', () => {
    const m = mount({ list: list(), wide: true });
    const row = m.row('Event b');
    const calls = [];
    const real = row.focus.bind(row);
    row.focus = (options) => {
      calls.push(options);
      real();
    };
    row.focus();
    calls.length = 0;
    m.fold().open = true;
    m.w.media.set(false);
    assert.equal(row.parent.parent.parent.parent.parent, m.fold(), 'the body is in the block');
    assert.equal(m.doc.activeElement, row);
    assert.deepEqual(calls, [{ preventScroll: true }]);
    m.w.media.set(true);
    assert.equal(m.doc.activeElement, row);
    const day = m.days()[4];
    day.focus();
    m.w.media.set(false);
    assert.equal(m.doc.activeElement, day);
  });

  test('into the closed block the focus goes to its summary', () => {
    const m = mount({ list: list(), wide: true });
    m.row('Event b').focus();
    m.w.media.set(false);
    assert.equal(m.doc.activeElement, m.summary());
  });

  test('a dialog closed after the body went into the closed block: the summary, not the hidden row or heading', () => {
    for (const change of [(m) => redraw(m, list()), (m) => redraw(m, [ev('a', '2026-12-23')])]) { // the row still there, or removed meanwhile
      const m = mount({ list: list(), wide: true });
      m.row('Event b').click();
      m.listEl.focus(); // the focus is in the dialog, outside the body, when the width changes
      m.w.media.set(false);
      change(m);
      m.opened[0].onClosed();
      assert.equal(m.doc.activeElement, m.summary());
    }
  });

  test('a dialog closed with the block open below the width: the row again', () => {
    const m = mount({ list: list(), wide: true });
    m.row('Event b').click();
    m.listEl.focus();
    m.fold().open = true;
    m.w.media.set(false);
    m.opened[0].onClosed();
    assert.equal(m.doc.activeElement, m.row('Event b'));
  });

  test('a focus outside the body is left alone by a move and by a draw', () => {
    const m = mount({ list: list() });
    m.listEl.focus();
    m.w.media.set(false);
    redraw(m, []);
    assert.equal(m.doc.activeElement, m.listEl);
  });
});

describe('an unreadable list', () => {
  const unreadable = (m) => {
    m.store.set([]);
    m.store.readOnly = 'unreadable';
    m.rail.refresh();
  };

  test('both boxes give way to one line: no "No events", no day button; and the boxes come back', () => {
    const m = mount({ list: [ev('a', '2026-12-23')] });
    unreadable(m);
    assert.deepEqual(m.empties(), [WORDS.unreadableList]);
    assert.equal(m.days().length, 0);
    assert.equal(m.rows().length, 0);
    assert.equal(m.doc.body.byTag('section').filter((s) => s.className === 'rcard').length, 0);
    m.store.readOnly = null;
    redraw(m, [ev('a', '2026-12-23')]);
    assert.equal(m.days().length, 7);
    assert.equal(m.rows().length, 1);
    assert.deepEqual(m.empties(), []);
  });

  test('a read-only store that has views is drawn as usual', () => {
    const m = mount({ list: [ev('a', '2026-12-23')] });
    m.store.readOnly = 'unreadable';
    m.rail.refresh();
    assert.equal(m.rows().length, 1);
  });

  test('a focused row or day button goes to the line, and the line\'s focus to the heading when the boxes return', () => {
    for (const pick of [(m) => m.row('Event a'), (m) => m.days()[3]]) {
      const m = mount({ list: [ev('a', '2026-12-23')] });
      pick(m).focus();
      unreadable(m);
      const line = m.doc.body.byClass('rail-empty')[0];
      assert.equal(line.getAttribute('tabindex'), '-1');
      assert.equal(m.doc.activeElement, line);
      m.store.readOnly = null;
      redraw(m, [ev('a', '2026-12-23')]);
      assert.equal(m.doc.activeElement, m.eventsHead());
    }
  });
});

describe('a press', () => {
  test('a row passes its card key over the whole list (a twin, an item without an id); a day passes its date', () => {
    const m = mount({ list: [task('t', '2026-12-23'), ev('a', '2026-12-23'), ev('a', '2026-12-24', { title: 'Twin' }), idless('2026-12-25', { title: 'No id' })] });
    m.row('Event a').click();
    m.row('Twin').click();
    m.row('No id').click();
    assert.deepEqual(m.opened.map((o) => o.key), ['a', 'a#2', '@3']);
    m.days()[6].click();
    m.days()[0].click();
    assert.deepEqual(m.pressedDays, ['2026-12-27', '2026-12-21']);
  });

  test('a day passes the date of the drawn week after a new week began', () => {
    const m = mount({ list: [] });
    mock.timers.setTime(new Date(2026, 11, 28, 9, 0, 0).getTime());
    m.rail.refresh();
    m.days()[2].click();
    assert.deepEqual(m.pressedDays, ['2026-12-30']);
  });

  const list = () => [ev('a', '2026-12-23'), ev('b', '2026-12-24')];

  test('onClosed focuses the row of the key, also one a draw moved meanwhile', () => {
    const m = mount({ list: list() });
    m.row('Event a').click();
    redraw(m, [ev('a', '2026-12-26', { title: 'Moved' }), ev('b', '2026-12-24')]);
    m.listEl.focus();
    m.opened[0].onClosed();
    assert.equal(m.doc.activeElement, m.row('Moved'));
  });

  test('onClosed for a row that is gone focuses the events\' heading; unreadable meanwhile: the line', () => {
    const m = mount({ list: list() });
    m.row('Event a').click();
    redraw(m, [ev('b', '2026-12-24')]);
    m.opened[0].onClosed();
    assert.equal(m.doc.activeElement, m.eventsHead());

    m.row('Event b').click();
    m.store.readOnly = 'unreadable';
    redraw(m, []);
    m.listEl.focus();
    m.opened[1].onClosed();
    assert.equal(m.doc.activeElement, m.doc.body.byClass('rail-empty')[0]);
  });

  test('onClosed for an @ key: the same button or a row with the same model, else the heading (another event took the place)', () => {
    const m = mount({ list: [idless('2026-12-24', { title: 'Mine' })] });
    m.row('Mine').click();
    m.listEl.focus();
    m.opened[0].onClosed();
    assert.equal(m.doc.activeElement, m.row('Mine'), 'the same button');
    redraw(m, [idless('2026-12-24', { title: 'Other' })]);
    m.listEl.focus();
    m.opened[0].onClosed();
    assert.equal(m.doc.activeElement, m.eventsHead(), 'another event under @0');
    redraw(m, [idless('2026-12-24', { title: 'Mine' })]);
    m.listEl.focus();
    m.opened[0].onClosed();
    assert.equal(m.doc.activeElement, m.row('Mine'), 'a row with the same model');
  });
});

describe('destroy and arguments', () => {
  test('destroy ends the media listener; a later refresh, press and onClosed do nothing', () => {
    const m = mount({ list: [ev('a', '2026-12-23')] });
    m.row('Event a').click();
    const day = m.days()[0];
    assert.equal(m.w.media.listenerCount(), 1);
    m.rail.destroy();
    m.rail.destroy();
    assert.equal(m.w.media.listenerCount(), 0);
    const reads = m.store.reads;
    const changes = m.w.changes();
    redraw(m, []);
    assert.equal(m.store.reads, reads);
    assert.equal(m.w.changes(), changes);
    m.row('Event a').click();
    day.click();
    assert.equal(m.opened.length, 1);
    assert.equal(m.pressedDays.length, 0);
    m.listEl.focus();
    m.opened[0].onClosed();
    assert.equal(m.doc.activeElement, m.listEl);
  });

  test('a wrong argument is a TypeError that names it, before the page changes', () => {
    const w = createFakeUiDom({ live: true });
    const aside = w.doc.createElement('aside');
    aside.className = 'rail';
    const list = w.doc.createElement('section');
    list.id = 'list';
    w.doc.body.append(list, aside);
    const good = { store: fakeStore([]), openItem() {}, openDay() {}, media: w.media };
    const changes = w.changes();
    assert.throws(() => createRail(null, good), /createRail: doc must/);
    assert.throws(() => createRail(w.doc), /createRail: store must/);
    for (const [patch, re] of [[{ store: {} }, /store must/], [{ openItem: 5 }, /openItem must/], [{ openDay: undefined }, /openDay must/], [{ media: {} }, /media must/]]) {
      assert.throws(() => createRail(w.doc, { ...good, ...patch }), re);
    }
    assert.equal(w.changes(), changes);
    aside.remove();
    assert.throws(() => createRail(w.doc, good), /no aside\.rail/);
    w.doc.body.append(aside);
    list.remove();
    assert.throws(() => createRail(w.doc, good), /no #list/);
  });
});
