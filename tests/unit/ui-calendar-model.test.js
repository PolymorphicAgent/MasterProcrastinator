// Unit tests of src/ui/calendar/model.js (v1.5.0, item 3): everything the Calendar view decides that needs no DOM. Pure, in Node; views are built with the real
// `listView`, so the shapes are the store's.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): date-only items before timed ones in a day
// (F3's order); `over` decided by the date alone; the `endTime` read for a task; the time of an undated item shown (`formatShortTime` alone); the overdue note
// in every month; finished undated items listed; `overdue` decided by the date alone (not the minute); `stepMonth` not returning `null` on today's month or not
// clamping; `selectedDay` ignoring the pick; neighbouring days' chips dropped; the chips keyed by id alone; `dayName` dropping the year or `today`.
//
// The zone cases run as time-dst.test.js's: the zone is set in `before()` with a self-check, and restored after.

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { listView } from '../../src/core/schema.js';
import { formatWeekdayDate, instantOf, monthGrid } from '../../src/core/time.js';
import { CALENDAR_WORDS, calendarModel, selectedDay, shownMonth, stepMonth } from '../../src/ui/calendar/model.js';

const TODAY = '2026-12-19';
const EN_DASH = String.fromCharCode(0x2013);
/** A local instant of December 2026 (the matrix's clock is the 19th at 10:00). */
const at = (day, hh = 10, mm = 0) => new Date(2026, 11, day, hh, mm).getTime();

/** The views of raw items; an item without an `id` key of its own stays without an id. */
const views = (...raws) => listView(raws);
const item = (title, extra = {}) => ({ id: `t_${title}`, title, ...extra });

const model = (list, opts = {}) => calendarModel(list, { year: 2026, month: 12, selected: TODAY, today: TODAY, now: at(19), ...opts });
const cell = (m, date) => m.weeks.flat().find((c) => c.date === date);
const titles = (chips) => chips.map((c) => c.title);
/** The chip of a title, from the grid's day. */
const chipOn = (m, date, title) => cell(m, date).chips.find((c) => c.title === title);

describe('calendarModel: the grid', () => {
  test('grids of 4, 5 and 6 weeks, 2027-01 and 2028-02: the dates, day numbers, the shown month, today and the selected day', () => {
    const table = [
      [2026, 2, 4, 'February 2026', '2026-02-01', '2026-02-28'],
      [2026, 12, 5, 'December 2026', '2026-11-29', '2027-01-02'],
      [2026, 8, 6, 'August 2026', '2026-07-26', '2026-09-05'],
      [2027, 1, 6, 'January 2027', '2026-12-27', '2027-02-06'],
      [2028, 2, 5, 'February 2028', '2028-01-30', '2028-03-04'],
    ];
    for (const [year, month, count, title, first, last] of table) {
      const m = model(views(), { year, month, selected: `${year}-${String(month).padStart(2, '0')}-10` });
      assert.equal(m.weeks.length, count, title);
      assert.equal(m.title, title);
      const cells = m.weeks.flat();
      assert.equal(cells.length, count * 7, title);
      assert.equal(cells[0].date, first, title);
      assert.equal(cells.at(-1).date, last, title);
      assert.deepEqual(m.weeks.map((w) => w.map((c) => c.date)), monthGrid(year, month));
      for (const c of cells) {
        assert.equal(c.day, Number(c.date.slice(8, 10)), c.date);
        assert.equal(c.inMonth, c.date.startsWith(`${year}-${String(month).padStart(2, '0')}-`), c.date);
        assert.equal(c.today, c.date === TODAY, c.date);
        assert.equal(c.selected, c.date === `${year}-${String(month).padStart(2, '0')}-10`, c.date);
        assert.deepEqual(c.chips, []);
      }
    }
    assert.deepEqual(model(views()).weeks.flat().filter((c) => c.today).map((c) => c.date), [TODAY]);
  });

  test('the result is frozen all the way down, and two calls give equal models', () => {
    const list = views(item('a', { due: TODAY, dueTime: '09:00', color: '#fff' }), item('u'), item('o', { due: '2026-12-01' }));
    const m = model(list);
    const frozen = (v) => {
      if (v === null || typeof v !== 'object') return;
      assert.ok(Object.isFrozen(v));
      for (const x of Object.values(v)) frozen(x);
    };
    frozen(m);
    assert.equal(JSON.stringify(model(list)), JSON.stringify(m));
  });

  test('a day beyond the grid range throws monthGrid\'s RangeError', () => {
    assert.throws(() => model(views(), { year: 1, month: 1 }), RangeError);
    assert.throws(() => model(views(), { year: 9999, month: 12 }), RangeError);
  });

  test('a wrong argument is a TypeError that names the function and the argument, never a value', () => {
    const good = { year: 2026, month: 12, selected: TODAY, today: TODAY, now: at(19) };
    const bad = [
      [() => calendarModel(null, good), 'views'], [() => calendarModel({}, good), 'views'], [() => calendarModel([null], good), 'view'],
      [() => calendarModel([], null), 'options'], [() => calendarModel([], { ...good, year: 0 }), 'year'], [() => calendarModel([], { ...good, year: '2026' }), 'year'],
      [() => calendarModel([], { ...good, month: 13 }), 'month'], [() => calendarModel([], { ...good, selected: 'bogus' }), 'selected'],
      [() => calendarModel([], { ...good, today: undefined }), 'today'], [() => calendarModel([], { ...good, now: NaN }), 'now'],
      [() => calendarModel([], { ...good, now: '1' }), 'now'],
    ];
    for (const [call, what] of bad) {
      assert.throws(call, (e) => e instanceof TypeError && e.message.startsWith('calendarModel: ') && e.message.includes(what) && !e.message.includes('bogus'), what);
    }
  });
});

describe('calendarModel: the chips', () => {
  test('a task and an event: title, time, range, kind, finished, overdue, color, states and tip', () => {
    const list = views(
      item('pay', { due: '2026-12-22', dueTime: '13:30', color: '#7c3aed' }),
      item('party', { kind: 'event', due: '2026-12-22', dueTime: '13:00', endTime: '16:00' }),
      item('lunch', { kind: 'event', due: '2026-12-23', dueTime: '12:00' }),
      item('fair', { kind: 'event', due: '2026-12-23' }),
      item('plan', { due: '2026-12-24' }),
    );
    const m = model(list);
    assert.deepEqual({ ...chipOn(m, '2026-12-22', 'pay') }, {
      key: 't_pay', title: 'pay', time: '1:30pm', range: '1:30pm', kind: 'task', finished: false, overdue: false, color: '#7c3aed', states: [],
      tip: 'pay • Dec 22, 2026 1:30 PM • due in 3 days',
    });
    assert.deepEqual({ ...chipOn(m, '2026-12-22', 'party') }, {
      key: 't_party', title: 'party', time: '1pm', range: `1pm${EN_DASH}4pm`, kind: 'event', finished: false, overdue: false, color: null, states: ['event'],
      tip: `party • Tue, Dec 22 • 1:00 PM ${EN_DASH} 4:00 PM`,
    });
    assert.deepEqual([chipOn(m, '2026-12-23', 'lunch').time, chipOn(m, '2026-12-23', 'lunch').range], ['12pm', '12pm'], 'no end');
    assert.deepEqual([chipOn(m, '2026-12-23', 'fair').time, chipOn(m, '2026-12-23', 'fair').range], ['', 'all day']);
    assert.deepEqual([chipOn(m, '2026-12-24', 'plan').time, chipOn(m, '2026-12-24', 'plan').range], ['', 'all day']);
  });

  test('a task with an endTime (left from when it was an event) is 1pm, and an event with an end but no start is all day', () => {
    const m = model(views(
      item('was-event', { due: '2026-12-22', dueTime: '13:00', endTime: '16:00' }),
      item('end-only', { kind: 'event', due: '2026-12-22', endTime: '16:00' }),
    ));
    assert.equal(chipOn(m, '2026-12-22', 'was-event').range, '1pm');
    assert.equal(chipOn(m, '2026-12-22', 'was-event').time, '1pm');
    assert.equal(chipOn(m, '2026-12-22', 'end-only').range, 'all day');
    assert.equal(chipOn(m, '2026-12-22', 'end-only').time, '');
  });

  test('an overnight event is on its start day only, with the end in its range', () => {
    const m = model(views(item('night', { kind: 'event', due: '2026-12-22', dueTime: '22:00', endTime: '02:00' })));
    assert.deepEqual(m.weeks.flat().filter((c) => c.chips.length > 0).map((c) => c.date), ['2026-12-22']);
    assert.equal(chipOn(m, '2026-12-22', 'night').range, `10pm${EN_DASH}2am`);
  });

  test('a completed task stays on its due day, struck and without overdue; a dismissed event and an over one are finished', () => {
    const list = views(
      item('done', { due: '2026-12-01', completed: true, completedAt: at(19) }),
      item('gone', { kind: 'event', due: '2026-12-25', completed: true }),
      item('early', { kind: 'event', due: '2026-12-19', dueTime: '08:00', endTime: '09:00' }),
    );
    const m = model(list);
    const done = chipOn(m, '2026-12-01', 'done');
    assert.deepEqual([done.finished, done.overdue, [...done.states]], [true, false, ['completed']]);
    const gone = chipOn(m, '2026-12-25', 'gone');
    assert.deepEqual([gone.finished, [...gone.states]], [true, ['event', 'dismissed']]);
    const early = chipOn(m, '2026-12-19', 'early');
    assert.deepEqual([early.finished, [...early.states]], [true, ['event', 'over']]);
    assert.deepEqual(m.overdue, [], 'nothing finished is overdue');
  });

  test('an event is finished from its end instant, never by its date alone', () => {
    const list = views(item('meet', { kind: 'event', due: TODAY, dueTime: '14:00', endTime: '15:00' }), item('day', { kind: 'event', due: TODAY }));
    const flags = (now) => {
      const m = model(list, { now });
      return [chipOn(m, TODAY, 'meet').finished, chipOn(m, TODAY, 'day').finished];
    };
    assert.deepEqual(flags(at(19, 10)), [false, false]);
    assert.deepEqual(flags(at(19, 14, 59)), [false, false]);
    assert.deepEqual(flags(at(19, 15, 0)), [true, false], 'from the end instant');
    assert.deepEqual(flags(at(20, 0, 0)), [true, true], 'a date-only event is over when its day ends');
  });

  test('a task is overdue on a past date, and on its day from its minute; an event never is', () => {
    const list = views(
      item('yesterday', { due: '2026-12-18' }),
      item('today', { due: TODAY }),
      item('timed', { due: TODAY, dueTime: '10:30' }),
      item('evt', { kind: 'event', due: '2026-12-01' }),
    );
    const flags = (now) => {
      const m = model(list, { now });
      return ['yesterday:2026-12-18', 'today:2026-12-19', 'timed:2026-12-19', 'evt:2026-12-01'].map((s) => {
        const [title, date] = s.split(':');
        return chipOn(m, date, title).overdue;
      });
    };
    assert.deepEqual(flags(at(19, 10, 29)), [true, false, false, false]);
    assert.deepEqual(flags(at(19, 10, 30)), [true, false, true, false], 'from its minute');
    const m = model(list, { now: at(19, 10, 30) });
    assert.deepEqual([...chipOn(m, TODAY, 'timed').states], ['overdue']);
    assert.deepEqual([...chipOn(m, '2026-12-01', 'evt').states], ['event', 'over']);
  });

  test('the order within a day: timed items by time, then date-only ones, ties in stored order (events and tasks alike)', () => {
    const list = views(
      item('allday-a', { due: '2026-12-22' }),
      item('late', { due: '2026-12-22', dueTime: '18:00' }),
      item('noon-event', { kind: 'event', due: '2026-12-22', dueTime: '12:00' }),
      item('allday-b', { kind: 'event', due: '2026-12-22' }),
      item('noon-task', { due: '2026-12-22', dueTime: '12:00' }),
      item('early', { due: '2026-12-22', dueTime: '07:00' }),
    );
    const m = model(list, { selected: '2026-12-22' });
    const want = ['early', 'noon-event', 'noon-task', 'late', 'allday-a', 'allday-b'];
    assert.deepEqual(titles(cell(m, '2026-12-22').chips), want);
    assert.deepEqual(titles(m.agenda.chips), want);
  });

  test('the neighbouring months\' days have their chips too, and nothing outside the grid appears', () => {
    const list = views(item('prev', { due: '2026-11-30' }), item('next', { due: '2027-01-02' }), item('far', { due: '2027-01-03' }), item('far-back', { due: '2026-11-28' }));
    const m = model(list);
    assert.deepEqual(titles(cell(m, '2026-11-30').chips), ['prev']);
    assert.equal(cell(m, '2026-11-30').inMonth, false);
    assert.deepEqual(titles(cell(m, '2027-01-02').chips), ['next']);
    assert.deepEqual(m.weeks.flat().flatMap((c) => titles(c.chips)), ['prev', 'next']);
  });

  test('the day is the string of the due date (the year 0099 is its own, not 1999)', () => {
    const m = calendarModel(views(item('old', { due: '0099-06-15' })), { year: 99, month: 6, selected: '0099-06-15', today: TODAY, now: at(19) });
    assert.deepEqual(titles(cell(m, '0099-06-15').chips), ['old']);
  });

  test('an unknown kind is a task, a bad color none, repeated and missing ids give distinct keys, an untitled item has the list\'s word', () => {
    const list = views(
      { id: 'x', title: 'note', kind: 'note', color: 'red', due: TODAY, dueTime: '13:00', endTime: '14:00' },
      { id: 'x', title: 'twin', due: TODAY },
      { title: 'noid', due: TODAY },
      { id: '@1', title: 'at', due: TODAY },
      { id: 'e', title: '', due: TODAY },
    );
    const chips = cell(model(list), TODAY).chips;
    assert.deepEqual(titles(chips), ['note', 'twin', 'noid', 'at', '(Untitled)']);
    const [note] = chips;
    assert.deepEqual([note.kind, note.color, note.range, [...note.states]], ['task', null, '1pm', []]);
    assert.deepEqual(chips.map((c) => c.key), ['x', 'x#2', '@2', '\\@1', 'e']);
    assert.equal(new Set(chips.map((c) => c.key)).size, chips.length);
    assert.equal(chips[4].tip.startsWith('(Untitled) • '), true);
  });

  test('a short color is kept, a color that is not a stored hex color is null', () => {
    const m = model(views(item('a', { due: TODAY, color: '#ABC' }), item('b', { due: TODAY, color: '#12345' }), item('c', { due: TODAY, color: 7 })));
    assert.deepEqual(cell(m, TODAY).chips.map((c) => c.color), ['#ABC', null, null]);
  });
});

describe('calendarModel: the notes', () => {
  test('the undated note holds the live items with no date, in stored order, in every month; finished ones are left out', () => {
    const list = views(
      item('one'), item('done', { completed: true }), item('two', { due: '' }), item('evt', { kind: 'event' }), item('dismissed', { kind: 'event', completed: true }),
      item('odd', { due: 'soon' }), item('dated', { due: TODAY }),
    );
    assert.deepEqual(titles(model(list).undated), ['one', 'two', 'evt', 'odd']);
    assert.deepEqual(titles(model(list, { year: 2027, month: 6, selected: '2027-06-01' }).undated), ['one', 'two', 'evt', 'odd']);
  });

  test('a time without a date is never shown: an undated task or event with a dueTime has no time and no range', () => {
    const m = model(views(item('t', { dueTime: '13:00' }), item('e', { kind: 'event', dueTime: '13:00', endTime: '14:00' }), item('s', { due: 'soon', dueTime: '13:00' })));
    assert.equal(m.undated.length, 3);
    for (const chip of m.undated) assert.deepEqual([chip.time, chip.range], ['', ''], chip.title);
    assert.equal(m.undated[1].tip, 'e • No date • set a date');
  });

  test('the overdue note holds every overdue task, oldest first (by date, then time, date-only last), only in today\'s month', () => {
    const list = views(
      item('yesterday', { due: '2026-12-18' }),
      item('long-ago', { due: '2025-03-01' }),
      item('same-day-allday', { due: '2026-11-30' }),
      item('same-day-timed', { due: '2026-11-30', dueTime: '09:00' }),
      item('done', { due: '2026-12-02', completed: true }),
      item('evt', { kind: 'event', due: '2026-12-02' }),
      item('later', { due: '2026-12-22' }),
    );
    const m = model(list);
    assert.deepEqual(titles(m.overdue), ['long-ago', 'same-day-timed', 'same-day-allday', 'yesterday']);
    assert.ok(m.overdue.every((c) => c.overdue));
    for (const [year, month] of [[2026, 11], [2027, 1], [2025, 3], [2025, 12]]) {
      assert.deepEqual(model(list, { year, month, selected: `${year}-${String(month).padStart(2, '0')}-01` }).overdue, [], `${year}-${month}`);
    }
  });
});

describe('calendarModel: the agenda', () => {
  test('the selected day\'s date, `Sat, Dec 19` and chips, also for a neighbouring month\'s day', () => {
    const list = views(item('a', { due: '2026-12-19' }), item('b', { due: '2026-11-30' }));
    assert.deepEqual([model(list).agenda.date, model(list).agenda.title, titles(model(list).agenda.chips)], [TODAY, 'Sat, Dec 19', ['a']]);
    const m = model(list, { selected: '2026-11-30' });
    assert.deepEqual([m.agenda.date, m.agenda.title, titles(m.agenda.chips)], ['2026-11-30', 'Mon, Nov 30', ['b']]);
    assert.equal(m.agenda.title, formatWeekdayDate('2026-11-30'));
    assert.deepEqual(model(list, { selected: '2026-12-02' }).agenda.chips, []);
  });
});

describe('shownMonth, stepMonth, selectedDay', () => {
  test('shownMonth is the chosen month, or today\'s when the page follows', () => {
    assert.deepEqual({ ...shownMonth(null, TODAY) }, { year: 2026, month: 12 });
    assert.deepEqual({ ...shownMonth({ year: 2027, month: 3 }, TODAY) }, { year: 2027, month: 3 });
    assert.ok(Object.isFrozen(shownMonth(null, TODAY)));
  });

  test('stepMonth goes over the year in both directions, and is null (following) on today\'s month', () => {
    assert.deepEqual({ ...stepMonth({ year: 2026, month: 12 }, 1, TODAY) }, { year: 2027, month: 1 });
    assert.deepEqual({ ...stepMonth({ year: 2027, month: 1 }, -1, '2027-03-05') }, { year: 2026, month: 12 });
    assert.equal(stepMonth({ year: 2027, month: 1 }, -1, TODAY), null);
    assert.equal(stepMonth({ year: 2026, month: 11 }, 1, TODAY), null);
    assert.deepEqual({ ...stepMonth({ year: 2026, month: 1 }, -1, TODAY) }, { year: 2025, month: 12 });
    let chosen = null;
    for (let i = 0; i < 12; i += 1) chosen = stepMonth(shownMonth(chosen, TODAY), 1, TODAY);
    assert.deepEqual({ ...chosen }, { year: 2027, month: 12 });
    assert.ok(Object.isFrozen(chosen));
  });

  test('stepMonth keeps the month when the next grid would leave the range of dates', () => {
    assert.deepEqual({ ...stepMonth({ year: 1, month: 2 }, -1, TODAY) }, { year: 1, month: 2 }, 'January of year 1 has days before 0001-01-01');
    assert.deepEqual({ ...stepMonth({ year: 9999, month: 11 }, 1, TODAY) }, { year: 9999, month: 11 });
    assert.deepEqual({ ...stepMonth({ year: 1, month: 3 }, -1, TODAY) }, { year: 1, month: 2 });
    assert.deepEqual({ ...stepMonth({ year: 9999, month: 10 }, 1, TODAY) }, { year: 9999, month: 11 });
    assert.equal(stepMonth({ year: 1, month: 2 }, -1, '0001-02-10'), null, 'the month that stays is today\'s');
  });

  test('selectedDay is the picked day, else today in today\'s month, else the 1st', () => {
    assert.equal(selectedDay('2026-12-24', { year: 2026, month: 12 }, TODAY), '2026-12-24');
    assert.equal(selectedDay('2026-11-30', { year: 2026, month: 12 }, TODAY), '2026-11-30');
    assert.equal(selectedDay(null, { year: 2026, month: 12 }, TODAY), TODAY);
    assert.equal(selectedDay(null, { year: 2027, month: 1 }, TODAY), '2027-01-01');
    assert.equal(selectedDay(null, { year: 2025, month: 12 }, TODAY), '2025-12-01');
    assert.equal(selectedDay(null, { year: 99, month: 3 }, TODAY), '0099-03-01');
  });

  test('wrong arguments are TypeErrors that name the function', () => {
    const month = { year: 2026, month: 12 };
    const bad = [
      [() => shownMonth({ year: 2026 }, TODAY), 'shownMonth'], [() => shownMonth(undefined, TODAY), 'shownMonth'], [() => shownMonth(null, 'bogus'), 'shownMonth'],
      [() => stepMonth(null, 1, TODAY), 'stepMonth'], [() => stepMonth(month, 1.5, TODAY), 'stepMonth'], [() => stepMonth(month, 1, ''), 'stepMonth'],
      [() => selectedDay(undefined, month, TODAY), 'selectedDay'], [() => selectedDay('bogus', month, TODAY), 'selectedDay'],
      [() => selectedDay(null, {}, TODAY), 'selectedDay'], [() => selectedDay(null, month, null), 'selectedDay'],
    ];
    for (const [call, fn] of bad) assert.throws(call, (e) => e instanceof TypeError && e.message.startsWith(`${fn}: `) && !e.message.includes('bogus'), fn);
  });
});

describe('CALENDAR_WORDS', () => {
  test('every word, frozen', () => {
    const { dayName, overdueNote, weekdays, states, ...words } = CALENDAR_WORDS;
    assert.deepEqual(words, {
      view: 'View', list: 'List', calendar: 'Calendar', prev: 'Previous month', next: 'Next month', today: 'Today', allDay: 'all day', free: 'free',
      undatedNote: 'No date:', createdReason: "Shown on the list's cards.",
    });
    assert.deepEqual([...weekdays], ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']);
    assert.deepEqual({ ...states }, { event: 'event', overdue: 'overdue', completed: 'completed', dismissed: 'dismissed', over: 'over' });
    assert.equal(overdueNote(3), '3 overdue:');
    assert.equal(overdueNote(1), '1 overdue:');
    assert.equal(typeof dayName, 'function');
    assert.ok(Object.isFrozen(CALENDAR_WORDS) && Object.isFrozen(weekdays) && Object.isFrozen(states));
  });

  test('dayName: the weekday, the date, today, the count, and the year when it is not the shown month\'s', () => {
    const name = (date, n, year = 2026) => CALENDAR_WORDS.dayName(date, n, { today: TODAY, year });
    assert.equal(name(TODAY, 3), 'Saturday, December 19, today, 3 items');
    assert.equal(name('2026-12-20', 1), 'Sunday, December 20, 1 item');
    assert.equal(name('2026-11-30', 0), 'Monday, November 30, no items');
    assert.equal(name('2026-12-30', 2, 2027), 'Wednesday, December 30, 2026, 2 items', 'a December day of a January grid');
    assert.equal(name('2027-01-01', 0, 2026), 'Friday, January 1, 2027, no items');
    assert.equal(CALENDAR_WORDS.dayName(TODAY, 2, { today: TODAY, year: 2027 }), 'Saturday, December 19, 2026, today, 2 items');
    for (const call of [() => name('bogus', 0), () => name(TODAY, -1), () => name(TODAY, 1.5), () => CALENDAR_WORDS.dayName(TODAY, 1, { today: true, year: 2026 }),
      () => CALENDAR_WORDS.dayName(TODAY, 1, { today: TODAY, year: '2026' }), () => CALENDAR_WORDS.dayName(TODAY, 1)]) {
      assert.throws(call, (e) => e instanceof TypeError && e.message.startsWith('dayName: ') && !e.message.includes('bogus'));
    }
  });
});

// ---------- time zones (time-dst.test.js's way) ----------

const zoneHooks = (tz, checks) => {
  let was;
  before(() => {
    was = process.env.TZ;
    process.env.TZ = tz;
    for (const [y, m, d, offset] of checks) assert.equal(new Date(y, m, d, 12).getTimezoneOffset(), offset, `the zone ${tz} did not take effect`);
  });
  after(() => {
    if (was === undefined) delete process.env.TZ;
    else process.env.TZ = was;
  });
};

const dates = (m) => m.weeks.flat().map((c) => c.date);
const local = (date, time) => instantOf(date, time);

describe('zone: America/New_York', () => {
  zoneHooks('America/New_York', [[2026, 0, 15, 300], [2026, 6, 15, 240]]);

  test('the spring-forward day (2026-03-08): each date once, the event ends at its instant, a task due in the gap is overdue from 03:30', () => {
    const list = views(item('gap', { due: '2026-03-08', dueTime: '02:30' }), item('evt', { kind: 'event', due: '2026-03-08', dueTime: '01:00', endTime: '03:30' }));
    const run = (now) => calendarModel(list, { year: 2026, month: 3, selected: '2026-03-08', today: '2026-03-08', now });
    const m = run(local('2026-03-08', '03:29'));
    assert.equal(new Set(dates(m)).size, dates(m).length);
    assert.equal(dates(m).length, 35);
    assert.deepEqual(m.agenda.chips.map((c) => [c.title, c.overdue, c.finished]), [['evt', false, false], ['gap', false, false]]);
    assert.deepEqual(run(local('2026-03-08', '03:30')).agenda.chips.map((c) => [c.title, c.overdue, c.finished]), [['evt', false, true], ['gap', true, false]]);
  });

  test('the fall-back day (2026-11-01): a task due at 01:30 is overdue from the first 01:30, and November has each date once', () => {
    const list = views(item('amb', { due: '2026-11-01', dueTime: '01:30' }));
    const first = local('2026-11-01', '01:30');
    const run = (now) => calendarModel(list, { year: 2026, month: 11, selected: '2026-11-01', today: '2026-11-01', now });
    assert.equal(run(first - 60000).agenda.chips[0].overdue, false);
    assert.equal(run(first).agenda.chips[0].overdue, true);
    assert.equal(run(first).weeks.flat().filter((c) => c.today).length, 1);
    assert.equal(new Set(dates(run(first))).size, 35);
  });
});

describe('zone: America/Santiago', () => {
  zoneHooks('America/Santiago', [[2026, 0, 15, 180], [2026, 6, 15, 240]]);

  test('a day whose midnight does not exist (2026-09-06): the date-only event of the day before is over at its end, the grid holds each day once', () => {
    const list = views(item('eve', { kind: 'event', due: '2026-09-05' }), item('day', { due: '2026-09-06' }));
    const next = local('2026-09-06', '00:00'); // moves forward to 01:00
    assert.equal(new Date(next).getHours(), 1);
    const run = (now) => calendarModel(list, { year: 2026, month: 9, selected: '2026-09-06', today: '2026-09-06', now });
    assert.equal(chipOn(run(next - 60000), '2026-09-05', 'eve').finished, false);
    assert.equal(chipOn(run(next), '2026-09-05', 'eve').finished, true);
    const m = run(next);
    assert.equal(new Set(dates(m)).size, dates(m).length);
    assert.deepEqual(titles(cell(m, '2026-09-06').chips), ['day']);
    assert.equal(chipOn(m, '2026-09-06', 'day').overdue, false);
    assert.deepEqual(m.weeks.flat().filter((c) => c.today).map((c) => c.date), ['2026-09-06']);
  });
});
