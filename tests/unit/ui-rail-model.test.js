// Unit tests of src/ui/rail-model.js (v1.5.3, item 1): what the rail and the block show, without a DOM. Pure, in Node; views are built with the real `listView`, so
// the shapes are the store's.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names the run): the window of six days; `< 8` taken from a base
// that is not today; a lower bound at today; `isPastEvent` left out, or only its dismissed half; an undated event, a task or an unknown kind listed; the keys taken
// from the filtered list; no sort, or one that is not `compareDue`'s; the location left out; the year of an event left out; the strip taken from today on
// (`daysFrom`); five dots; the count of the dots in place of all; the input sorted in place.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { listView } from '../../src/core/schema.js';
import { addDays, instantOf } from '../../src/core/time.js';
import { RAIL_WORDS, railModel } from '../../src/ui/rail-model.js';

const TODAY = '2026-12-23'; // a Wednesday
const at = (date, time = '10:00') => instantOf(date, time);

const event = (title, due = TODAY, extra = {}) => ({ id: `t_${title}`, title, kind: 'event', due, completed: false, attachments: [], ...extra });
const task = (title, due = TODAY, extra = {}) => ({ id: `t_${title}`, title, due, completed: false, attachments: [], ...extra });

const model = (raws, today = TODAY, now = at(today)) => railModel(listView(raws), { today, now });
const titles = (m) => m.events.map((e) => e.title);
const dayOf = (m, date) => m.days.find((d) => d.date === date);

describe('railModel: the upcoming events', () => {
  test('today and the seven days after it: today, +7 shows, +8 does not', () => {
    const raws = [event('today'), event('plus7', addDays(TODAY, 7)), event('plus8', addDays(TODAY, 8)), event('plus1', addDays(TODAY, 1))];
    assert.deepEqual(titles(model(raws)), ['today', 'plus1', 'plus7']);
  });

  test('no lower bound: an overnight event of yesterday that still runs shows first, with its own date, and goes when it is over', () => {
    const raws = [event('today'), event('night', addDays(TODAY, -1), { dueTime: '22:00', endTime: '11:00' })];
    const m = model(raws, TODAY, at(TODAY, '10:59'));
    assert.deepEqual(titles(m), ['night', 'today']);
    assert.deepEqual([m.events[0].month, m.events[0].day], ['DEC', 22]);
    assert.deepEqual(titles(model(raws, TODAY, at(TODAY, '11:00'))), ['today']);
  });

  test('past, dismissed, undated, a task and an unknown kind never show', () => {
    const raws = [
      event('over', TODAY, { dueTime: '09:00', endTime: '10:00' }),
      event('dismissed', TODAY, { completed: true }),
      event('yesterday', addDays(TODAY, -1)),
      event('undated', ''),
      task('a task'),
      task('a note', TODAY, { kind: 'note' }),
      event('stays'),
    ];
    assert.deepEqual(titles(model(raws)), ['stays']);
    assert.deepEqual(titles(model(raws, TODAY, at(TODAY, '09:59'))), ['over', 'stays'], 'it was still running a minute before');
  });

  test('the order is the list\'s: by date, timed by time before date-only, ties in stored order', () => {
    const raws = [
      event('later', addDays(TODAY, 2), { dueTime: '01:00' }),
      event('allday-1'),
      event('at 15', TODAY, { dueTime: '15:00' }),
      event('allday-2'),
      event('at 11 a', TODAY, { dueTime: '11:00' }),
      event('at 11 b', TODAY, { dueTime: '11:00' }),
    ];
    assert.deepEqual(titles(model(raws)), ['at 11 a', 'at 11 b', 'at 15', 'allday-1', 'allday-2', 'later']);
  });

  test('a key is the card\'s, over the whole list: a twin behind a task, and an item without an id behind tasks', () => {
    const raws = [
      { id: 'same', title: 'a task', due: TODAY },
      { id: 'same', title: 'the twin', kind: 'event', due: TODAY, dueTime: '11:00' },
      { title: 'a task without an id', due: TODAY },
      { title: 'an event without an id', kind: 'event', due: TODAY, dueTime: '12:00' },
    ];
    assert.deepEqual(model(raws).events.map((e) => e.key), ['same#2', '@3']);
  });

  test('a row: the title, the event\'s label and location, the badge and the color', () => {
    const raws = [
      event('', TODAY, { dueTime: '14:00', endTime: '16:00', location: 'Library', color: '#ff0000' }),
      event('plain', addDays(TODAY, 1), { color: 'url(evil)', location: '' }),
    ];
    const [a, b] = model(raws).events;
    assert.deepEqual({ ...a }, { key: 't_', title: '(Untitled)', when: 'Wed, Dec 23 • 2:00 PM – 4:00 PM • Library', month: 'DEC', day: 23, color: '#ff0000' });
    assert.deepEqual({ ...b }, { key: 't_plain', title: 'plain', when: 'Thu, Dec 24', month: 'DEC', day: 24, color: null });
    const [view] = listView([event('built')]);
    assert.equal(railModel([{ ...view, color: 'url(evil)' }], { today: TODAY, now: at(TODAY) }).events[0].color, null, 'only a stored color goes on');
  });

  test('a year\'s edge: the event of the next year says its year, and `year` is today\'s', () => {
    const m = model([event('new year', '2027-01-02')], '2026-12-28');
    assert.equal(m.year, 2026);
    assert.deepEqual([m.events[0].month, m.events[0].day, m.events[0].when], ['JAN', 2, 'Sat, Jan 2, 2027']);
    assert.deepEqual(m.days.map((d) => d.date), ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
  });
});

describe('railModel: this week', () => {
  test('Monday to Sunday, on a Sunday and on a Monday', () => {
    const sunday = model([], '2026-12-27');
    assert.deepEqual([sunday.days[0].date, sunday.days[6].date], ['2026-12-21', '2026-12-27']);
    assert.deepEqual(sunday.days.map((d) => d.today), [false, false, false, false, false, false, true]);
    const monday = model([], '2026-12-28');
    assert.deepEqual([monday.days[0].date, monday.days[6].date], ['2026-12-28', '2027-01-03']);
    assert.deepEqual(monday.days.map((d) => d.today), [true, false, false, false, false, false, false]);
  });

  test('a day counts all its tasks and events and has at most four dots, the first four of the calendar\'s order, finished ones marked', () => {
    const raws = [
      task('done', TODAY, { completed: true, dueTime: '08:00', color: '#111111' }),
      event('past', TODAY, { dueTime: '09:00', endTime: '09:30', color: '#222222' }),
      event('next', TODAY, { dueTime: '11:00', color: '#333333' }),
      task('c', TODAY, { dueTime: '12:00' }),
      task('d'),
      task('e'),
    ];
    const day = dayOf(model(raws), TODAY);
    assert.equal(day.count, 6);
    assert.deepEqual(day.dots.map((d) => ({ ...d })), [
      { color: '#111111', finished: true },
      { color: '#222222', finished: true },
      { color: '#333333', finished: false },
      { color: null, finished: false },
    ]);
    const free = dayOf(model(raws), '2026-12-21');
    assert.deepEqual([free.count, free.dots.length], [0, 0]);
  });
});

describe('railModel: the shape and the arguments', () => {
  test('frozen all the way down, equal for equal input, and the input is left as it was', () => {
    const raws = [event('b', addDays(TODAY, 1), { color: '#fff' }), event('a'), task('c')];
    const before = JSON.stringify(raws);
    const views = [...listView(raws)]; // not frozen: a sort in place would show
    const order = [...views];
    const m = railModel(views, { today: TODAY, now: at(TODAY) });
    assert.ok(views.every((v, i) => v === order[i]) && views.length === order.length);
    assert.equal(JSON.stringify(raws), before);
    assert.equal(JSON.stringify(railModel(views, { today: TODAY, now: at(TODAY) })), JSON.stringify(m));
    const frozen = (v) => {
      if (v === null || typeof v !== 'object') return;
      assert.ok(Object.isFrozen(v));
      for (const x of Object.values(v)) frozen(x);
    };
    frozen(m);
  });

  test('a wrong argument is a TypeError that names the function and the argument', () => {
    const good = { today: TODAY, now: at(TODAY) };
    for (const [views, options, what] of [
      [null, good, /views/], [{}, good, /views/], [[null], good, /view/], [[], null, /options/], [[], { ...good, today: '2026-13-01' }, /today/],
      [[], { now: good.now }, /today/], [[], { ...good, now: Number.NaN }, /now/], [[], { ...good, now: '1' }, /now/],
    ]) {
      assert.throws(() => railModel(views, options), (e) => e instanceof TypeError && e.message.startsWith('railModel: ') && what.test(e.message), String(what));
    }
  });

  test('the sentences', () => {
    assert.ok(Object.isFrozen(RAIL_WORDS));
    assert.deepEqual({ ...RAIL_WORDS }, {
      summary: 'Upcoming events & this week', events: 'Upcoming events', eventsNote: 'next 7 days', none: 'No events in the next 7 days.', week: 'This week',
      weekNote: 'press a day to open it',
    });
  });
});
