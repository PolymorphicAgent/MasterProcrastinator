// src/ui/calendar/model.js (v1.5.0, item 3; v1.5.1, item 2; roadmap sections 4.4 and 5): everything the Calendar view decides that needs no DOM. Pure: it imports `time.js`,
// `schema.js`'s `isPastEvent`, `usercolor.js`' `isUserColor` and `list-model.js`' `cardKeys`, `compareDue`, `dueLabel` and `shownTitle`; it has no DOM, no
// storage, no clock of its own (the caller passes `today` and `now`), logs nothing and never writes. Every user string stays a string here: the month and week put it in
// the page with `textContent` or as an attribute value. "Past" is `isPastEvent` and "overdue" is `dueLabel`, as in the list; nothing else decides either.
//
//   CALENDAR_WORDS                  every sentence of the feature (tests import them instead of copying)
//   calendarModel(views, { year, month, selected, today, now })
//                                   frozen { title, weeks, overdue, undated, agenda }: `title` 'December 2026'; `weeks` `monthGrid`'s weeks of frozen
//                                   { date, day, inMonth, today, selected, chips }; `overdue` every overdue task, oldest first, only while the shown month is
//                                   today's (else empty); `undated` the live items with no date, in stored order, in every month; `agenda` { date, title, chips }
//                                   of the `selected` day (`title` 'Sat, Dec 19'). `views` is the whole list (`listView`'s), `today` and `selected` dates,
//                                   `now` ms; RangeError (from `monthGrid`) when the month's grid leaves the range of dates.
//   shownMonth(chosen, today)       frozen { year, month } of `chosen`, or today's month for `null` (the page follows)
//   stepMonth(shown, delta, today)  the new `chosen`: `shown` moved by `delta` months (`shown` itself when the next grid would leave the range), `null` when
//                                   that is today's month
//   selectedDay(picked, shown, today)  the picked date; else today in today's month; else the shown month's 1st
//   weekModel(views, { day, today, now })
//                                   frozen { title, days, overdue, undated } of the week that holds `day` (any weekday; the page passes the chosen week's
//                                   Monday, or today while it follows this week): `days` seven of frozen { date, heading, today, chips }, Monday to Sunday
//                                   (`weekDates`); `title` 'Dec 14 – Dec 20', plus ', 2027' when the last day's year is not today's; `heading` 'Sat 19 · today';
//                                   `overdue` as the month's but only while the week is this one (holds today; else empty); `undated` as the month's, in every
//                                   week. RangeError when a day of the week leaves the range of dates.
//   stepWeek(shown, delta, today)   the new chosen week, as its Monday: `delta` weeks from the week of the date `shown` (`shown`'s own week when the new one
//                                   would leave the range), or `null` when that is this week (the page follows again); the twin of `stepMonth`
//
// A chip is frozen { key, title, time, range, kind, finished, overdue, color, states, tip }: `key` from `cardKeys` over the whole list; `title` `shownTitle`;
// `time` the short start time ('1pm'), `range` for an event '1pm–4pm', '1pm' (no end) or 'all day' and for a task '1pm' or 'all day', both '' without a date (a
// time with no date is never shown); `finished` a completed task or a past event; `color` the item's color or null; `states` the words a screen reader gets, in
// the order event, overdue, completed/dismissed/over; `tip` '<title> • <the list's due text>'. A task's `endTime` is never read (§4.2: events only).
//
// An item is on the day its `view.due` names, by string equality (never `new Date(due)`), in the neighbouring months' days too: a completed task stays on its due
// day, an overnight event is on its start day only. Order in a day is `compareDue`'s: timed items by time, then date-only items, ties in stored order. The month
// and the week share one private step (`sortViews`) that sorts the views into days, overdue and undated, so their chips are the same for the same views.
//
// A caller's mistake is a TypeError that names the function and the argument, never a value.

import {
  MONTH_NAMES, addDays, formatMonthTitle, formatShortTime, formatWeekRange, formatWeekdayDate, isDate, monthGrid, monthOf, shiftMonth, weekDates, weekStart,
  weekday,
} from '../../core/time.js';
import { isPastEvent } from '../../core/schema.js';
import { isUserColor } from '../../theme/usercolor.js';
import { cardKeys, compareDue, dueLabel, shownTitle } from '../list-model.js';

const WEEKDAY_NAMES = Object.freeze(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']);
const NONE = Object.freeze([]);

const fail = (fn, what) => new TypeError(`${fn}: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object';

/**
 * The full name of a day with its count: `Saturday, December 19, today, 3 items` (`1 item`, `no items`); the year too (`Friday, January 1, 2027, ...`) when it
 * is not the shown month's `year`. `date` and `today` are dates, `n` the number of items.
 */
function dayName(date, n, options) {
  if (!isDate(date)) throw fail('dayName', 'date must be a date');
  if (!Number.isSafeInteger(n) || n < 0) throw fail('dayName', 'n must be a count');
  if (!isObj(options)) throw fail('dayName', 'options must be an object');
  const { today, year } = options;
  if (!isDate(today)) throw fail('dayName', 'today must be a date');
  if (!Number.isInteger(year)) throw fail('dayName', 'year must be an integer');
  const own = monthOf(date);
  const parts = [WEEKDAY_NAMES[weekday(date)], `${MONTH_NAMES[own.month - 1]} ${Number(date.slice(8, 10))}`];
  if (own.year !== year) parts.push(String(own.year));
  if (date === today) parts.push('today');
  parts.push(n === 0 ? 'no items' : `${n} ${n === 1 ? 'item' : 'items'}`);
  return parts.join(', ');
}

/** A day's heading in the week: `Sat 19 · today` (the day in two digits; the sheet puts it in capitals). `date` and `today` are dates. */
function dayHeading(date, today) {
  if (!isDate(date)) throw fail('dayHeading', 'date must be a date');
  if (!isDate(today)) throw fail('dayHeading', 'today must be a date');
  const heading = `${WEEKDAY_NAMES[weekday(date)].slice(0, 3)} ${date.slice(8, 10)}`;
  return date === today ? `${heading} · today` : heading;
}

/** The full names in the order of a week's days (Monday to Sunday), made from the week of a fixed date, so the header can't disagree with the grid. */
const WEEK_COLUMNS = Object.freeze(weekDates('2026-12-14').map((date) => WEEKDAY_NAMES[weekday(date)]));

/** Every sentence of the calendar. A later version changes a sentence here and in no other place. `weekdays` runs Monday to Sunday. */
export const CALENDAR_WORDS = Object.freeze({
  // the switch and the head
  view: 'View',
  list: 'List',
  calendar: 'Calendar',
  prev: 'Previous month',
  next: 'Next month',
  today: 'Today',
  // the Month | Week switch and the week's head
  range: 'Calendar range',
  month: 'Month',
  week: 'Week',
  prevWeek: 'Previous week',
  nextWeek: 'Next week',
  // the grid and the agenda
  weekdays: WEEK_COLUMNS,
  dayName,
  dayHeading,
  allDay: 'all day',
  free: 'free',
  // the notes
  overdueNote: (n) => `${n} overdue:`,
  undatedNote: 'No date:',
  // the hint under the notes (v1.5.2): the sheet shows one of the two
  dragHint: 'Drag an item to another day to move it, or open it to change its date.',
  dragHintStacked: 'Drag an item in the month, or a row by its ⋮⋮, to another day. Or open an item to change its date.',
  // the words a screen reader gets after a chip's title
  states: Object.freeze({ event: 'event', overdue: 'overdue', completed: 'completed', dismissed: 'dismissed', over: 'over' }),
  // ⋯ › Show date created, disabled in Calendar
  createdReason: "Shown on the list's cards.",
});

// ---------- the chips ----------

function chipOf(view, key, today, now) {
  const event = view.kind === 'event';
  const due = dueLabel(view, today, now);
  const dated = isDate(view.due);
  const time = dated ? formatShortTime(view.dueTime) : '';
  const end = event && time !== '' ? formatShortTime(view.endTime) : '';
  let range = '';
  if (dated) range = time === '' ? CALENDAR_WORDS.allDay : end === '' ? time : `${time}–${end}`;
  const finished = event ? isPastEvent(view, now) : view.completed === true;
  const overdue = due.state === 'overdue';
  const words = CALENDAR_WORDS.states;
  const states = [];
  if (event) states.push(words.event);
  if (overdue) states.push(words.overdue);
  if (view.completed === true) states.push(event ? words.dismissed : words.completed);
  else if (finished) states.push(words.over);
  const title = shownTitle(view);
  return Object.freeze({
    key,
    title,
    time,
    range,
    kind: event ? 'event' : 'task',
    finished,
    overdue,
    color: isUserColor(view.color) ? view.color : null,
    states: Object.freeze(states),
    tip: `${title} • ${due.text}`,
  });
}

/** The chips of a list of `{ view, chip }`, in the calendar's order (`compareDue`, stored order for ties: the sort is stable). */
const inOrder = (entries) => Object.freeze([...entries].sort((a, b) => compareDue(a.view, b.view)).map((e) => e.chip));

/**
 * The one step the month and the week share: every view's chip (`key` from the whole list), by day in the calendar's order (`chipsOn(date)`); the overdue tasks,
 * oldest first (`overdue()`); the live items with no date, in stored order (`undated`). The one rule each for past, overdue, order and keys.
 */
function sortViews(views, today, now) {
  const keys = cardKeys(views);
  const days = new Map(); // date -> [{ view, chip }] in stored order
  const late = [];
  const undated = [];
  views.forEach((view, i) => {
    const chip = chipOf(view, keys[i], today, now);
    if (isDate(view.due)) {
      const entry = { view, chip };
      if (!days.has(view.due)) days.set(view.due, []);
      days.get(view.due).push(entry);
      if (chip.overdue) late.push(entry);
    } else if (!chip.finished) {
      undated.push(chip);
    }
  });
  const byDay = new Map([...days].map(([date, entries]) => [date, inOrder(entries)]));
  return { chipsOn: (date) => byDay.get(date) ?? NONE, overdue: () => inOrder(late), undated: Object.freeze(undated) };
}

/** The month of the grid and its chips; see the header. */
export function calendarModel(views, options) {
  if (!Array.isArray(views)) throw fail('calendarModel', 'views must be an array');
  if (!isObj(options)) throw fail('calendarModel', 'options must be an object');
  const { year, month, selected, today, now } = options;
  if (!Number.isInteger(year) || year < 1 || year > 9999) throw fail('calendarModel', 'year must be an integer from 1 to 9999');
  if (!Number.isInteger(month) || month < 1 || month > 12) throw fail('calendarModel', 'month must be an integer from 1 to 12');
  if (!isDate(selected)) throw fail('calendarModel', 'selected must be a date');
  if (!isDate(today)) throw fail('calendarModel', 'today must be a date');
  if (typeof now !== 'number' || !Number.isFinite(now)) throw fail('calendarModel', 'now must be a finite number');
  if (!views.every(isObj)) throw fail('calendarModel', 'every view must be an object');

  const grid = monthGrid(year, month);
  const { chipsOn, overdue, undated } = sortViews(views, today, now);

  const weeks = grid.map((week) => Object.freeze(week.map((date) => {
    const own = monthOf(date);
    return Object.freeze({
      date,
      day: Number(date.slice(8, 10)),
      inMonth: own.year === year && own.month === month,
      today: date === today,
      selected: date === selected,
      chips: chipsOn(date),
    });
  })));
  const current = monthOf(today);
  return Object.freeze({
    title: formatMonthTitle(year, month),
    weeks: Object.freeze(weeks),
    overdue: current.year === year && current.month === month ? overdue() : NONE,
    undated,
    agenda: Object.freeze({ date: selected, title: formatWeekdayDate(selected), chips: chipsOn(selected) }),
  });
}

// ---------- which month and which day ----------

function assertMonth(fn, what, value) {
  if (!isObj(value) || !Number.isInteger(value.year) || value.year < 1 || value.year > 9999 || !Number.isInteger(value.month) || value.month < 1 || value.month > 12) {
    throw fail(fn, `${what} must be a month { year, month }`);
  }
}

const sameMonth = (a, b) => a.year === b.year && a.month === b.month;

/** The month in the grid: `chosen` (`null` or `{ year, month }`), or today's when `chosen` is null (the page follows). */
export function shownMonth(chosen, today) {
  if (chosen !== null) assertMonth('shownMonth', 'chosen', chosen);
  if (!isDate(today)) throw fail('shownMonth', 'today must be a date');
  const { year, month } = chosen ?? monthOf(today);
  return Object.freeze({ year, month });
}

/**
 * The new `chosen` after a press of ‹ or ›: `shown` moved by `delta` months, or `shown` itself when the new month's grid would leave 0001-01-01..9999-12-31;
 * `null` when that month is today's (the page follows again).
 */
export function stepMonth(shown, delta, today) {
  assertMonth('stepMonth', 'shown', shown);
  if (!Number.isSafeInteger(delta)) throw fail('stepMonth', 'delta must be a safe integer');
  if (!isDate(today)) throw fail('stepMonth', 'today must be a date');
  let target = { year: shown.year, month: shown.month };
  try {
    const next = shiftMonth(shown.year, shown.month, delta);
    monthGrid(next.year, next.month);
    target = next;
  } catch (err) {
    if (!(err instanceof RangeError)) throw err;
  }
  return sameMonth(target, monthOf(today)) ? null : Object.freeze({ year: target.year, month: target.month });
}

/** The day the agenda shows: the picked one; else today when the shown month is today's; else the shown month's 1st. */
export function selectedDay(picked, shown, today) {
  if (picked !== null && !isDate(picked)) throw fail('selectedDay', 'picked must be a date or null');
  assertMonth('selectedDay', 'shown', shown);
  if (!isDate(today)) throw fail('selectedDay', 'today must be a date');
  if (picked !== null) return picked;
  if (sameMonth(shown, monthOf(today))) return today;
  return `${String(shown.year).padStart(4, '0')}-${String(shown.month).padStart(2, '0')}-01`;
}

// ---------- the week ----------

/** The seven days of a week and their chips; see the header. */
export function weekModel(views, options) {
  if (!Array.isArray(views)) throw fail('weekModel', 'views must be an array');
  if (!isObj(options)) throw fail('weekModel', 'options must be an object');
  const { day, today, now } = options;
  if (!isDate(day)) throw fail('weekModel', 'day must be a date');
  if (!isDate(today)) throw fail('weekModel', 'today must be a date');
  if (typeof now !== 'number' || !Number.isFinite(now)) throw fail('weekModel', 'now must be a finite number');
  if (!views.every(isObj)) throw fail('weekModel', 'every view must be an object');

  const dates = weekDates(day);
  if (dates.length === 0) throw new RangeError('weekModel: the week leaves the range 0001-01-01..9999-12-31');
  const { chipsOn, overdue, undated } = sortViews(views, today, now);
  const days = dates.map((date) => Object.freeze({ date, heading: dayHeading(date, today), today: date === today, chips: chipsOn(date) }));
  const lastYear = monthOf(dates[6]).year;
  const range = formatWeekRange(dates[0]);
  return Object.freeze({
    title: lastYear === monthOf(today).year ? range : `${range}, ${lastYear}`,
    days: Object.freeze(days),
    overdue: dates.includes(today) ? overdue() : NONE,
    undated,
  });
}

/**
 * The new chosen week after a press of ‹ or ›: the Monday `delta` weeks from that of `shown` (a date of the week in the page), or `shown`'s own Monday when the
 * new week would leave 0001-01-01..9999-12-31; `null` when that week is today's (the page follows again).
 */
export function stepWeek(shown, delta, today) {
  if (!isDate(shown)) throw fail('stepWeek', 'shown must be a date');
  if (!Number.isSafeInteger(delta)) throw fail('stepWeek', 'delta must be a safe integer');
  if (!isDate(today)) throw fail('stepWeek', 'today must be a date');
  const monday = weekStart(shown);
  const shift = 7 * delta;
  const next = Number.isSafeInteger(shift) ? addDays(monday, shift) : '';
  const target = weekDates(next).length === 7 ? next : monday;
  return target === weekStart(today) ? null : target;
}
