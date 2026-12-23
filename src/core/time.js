// src/core/time.js: the new app's date and time rules (v1.2.0, roadmap §7, brief items 1 to 6).
//
// A pure ES module: it imports nothing, touches no DOM, storage or network, and never reads the clock (the caller passes
// `today`). `Date` is used only to turn an instant into a local wall-clock time and back (`localDate`, `localTime`,
// `instantOf`), and to count days in UTC. It works in the host's own time zone and takes no zone argument.
//
// Dates are strings 'YYYY-MM-DD' and day numbers (days from 1970-01-01, counted in UTC), never local midnights, so a day
// of 23 or 25 hours, or a zone whose midnight does not exist, changes no count. A time is 'HH:MM', 24-hour.
//
// The error rule. A STORED value (a due, a time, an instant, a lead time: anything that can come from storage or an
// import) that is not what a function expects gives its empty result ('' for a string, null for a number or an object,
// [] for a list, 'none' for dueState) and never throws; only its typeof is looked at, so an object whose toString throws
// is never converted. A CODE argument (today, a day count, a year and month of navigation) that is wrong throws a
// TypeError. A RangeError comes only from shiftMonth and monthGrid, when the result would leave 0001-01-01..9999-12-31.

const MS_PER_DAY = 86400000;
const MS_PER_MINUTE = 60000;
const MINUTES_PER_DAY = 1440;

export const MONTH_NAMES = Object.freeze([
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]);
export const MONTH_NAMES_SHORT = Object.freeze([
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
]);
export const WEEKDAY_NAMES_SHORT = Object.freeze(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);

/** The time an all-day due date's reminder fires at, when `mp.reminders.allDayTime` holds nothing usable (§5, D5). */
export const DEFAULT_ALL_DAY_TIME = '09:00';

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

const pad2 = (n) => (n < 10 ? '0' : '') + n;
const pad4 = (n) => String(n).padStart(4, '0');
const isLeap = (year) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function assertYearMonth(year, month) {
  if (!Number.isInteger(year) || year < 1 || year > 9999) throw new TypeError('year must be an integer from 1 to 9999');
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new TypeError('month must be an integer from 1 to 12');
}

function assertSafeInteger(value, what) {
  if (!Number.isSafeInteger(value)) throw new TypeError(`${what} must be a safe integer`);
}

/** The days of a month; a year from 1 to 9999 and a month from 1 to 12 (code arguments). */
export function daysInMonth(year, month) {
  assertYearMonth(year, month);
  return month === 2 && isLeap(year) ? 29 : DAYS_IN_MONTH[month - 1];
}

/** True for a string 'YYYY-MM-DD' that names a real day of the Gregorian calendar, 0001-01-01 to 9999-12-31. */
export function isDate(value) {
  if (typeof value !== 'string') return false;
  const m = DATE_PATTERN.exec(value);
  if (m === null) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  return day <= daysInMonth(year, month);
}

/** True for a string 'HH:MM', 00:00 to 23:59. */
export function isTime(value) {
  return typeof value === 'string' && TIME_PATTERN.test(value);
}

/** The days from 1970-01-01 to a date, in UTC, or null when `date` is not a date. */
export function dayNumber(date) {
  if (!isDate(date)) return null;
  const t = new Date(0);
  // setUTCFullYear reads a year below 100 as itself (a UTC-from-parts call would read it as 1900 + year).
  t.setUTCFullYear(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
  return t.getTime() / MS_PER_DAY;
}

const MIN_DAY = dayNumber('0001-01-01');
const MAX_DAY = dayNumber('9999-12-31');

/** The date of a day number, or '' when `n` is not a safe integer or is outside 0001-01-01..9999-12-31. */
export function dateOfDayNumber(n) {
  if (!Number.isSafeInteger(n) || n < MIN_DAY || n > MAX_DAY) return '';
  const t = new Date(n * MS_PER_DAY);
  return `${pad4(t.getUTCFullYear())}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}

/** `date` moved by `n` days (a safe integer, a code argument); '' when `date` is not a date or the result leaves the range. */
export function addDays(date, n) {
  assertSafeInteger(n, 'n');
  const base = dayNumber(date);
  return base === null ? '' : dateOfDayNumber(base + n);
}

/** The days from `from` to `to` (negative when `to` is earlier), or null when either is not a date. */
export function daysBetween(from, to) {
  const a = dayNumber(from);
  const b = dayNumber(to);
  return a === null || b === null ? null : b - a;
}

/** 0 (Sunday) to 6 (Saturday), or null when `date` is not a date. */
export function weekday(date) {
  const n = dayNumber(date);
  return n === null ? null : (((n + 4) % 7) + 7) % 7;
}

/** `{ year, month }` of a date (month 1 to 12), or null. */
export function monthOf(date) {
  if (!isDate(date)) return null;
  return { year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) };
}

/** The month `delta` months from `year`/`month`; RangeError when the result is outside years 1 to 9999. */
export function shiftMonth(year, month, delta) {
  assertYearMonth(year, month);
  assertSafeInteger(delta, 'delta');
  const index = year * 12 + (month - 1) + delta;
  const y = Math.floor(index / 12);
  if (y < 1 || y > 9999) throw new RangeError('the month is outside years 1 to 9999');
  return { year: y, month: index - y * 12 + 1 };
}

// Instants and local wall-clock time. An instant is a number of milliseconds since 1970-01-01T00:00Z.

function localParts(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return null;
  const t = new Date(ms);
  // A finite number beyond +-8.64e15 gives an invalid date, whose getters are all NaN.
  if (Number.isNaN(t.getTime())) return null;
  const year = t.getFullYear();
  if (!(year >= 1 && year <= 9999)) return null;
  return { year, month: t.getMonth() + 1, day: t.getDate(), hours: t.getHours(), minutes: t.getMinutes() };
}

/** The local date of an instant, or '' when `ms` is not a finite number, is not a valid instant, or its local year is outside 1..9999. */
export function localDate(ms) {
  const p = localParts(ms);
  return p === null ? '' : `${pad4(p.year)}-${pad2(p.month)}-${pad2(p.day)}`;
}

/** The local 'HH:MM' of an instant (seconds dropped), or '' in the cases localDate gives ''. */
export function localTime(ms) {
  const p = localParts(ms);
  return p === null ? '' : `${pad2(p.hours)}:${pad2(p.minutes)}`;
}

/**
 * The instant of a local wall-clock time, or null when `date` or `time` is not valid. It is what the local-parts
 * constructor gives, built so a year below 100 stays itself: in a spring-forward gap the time moves forward by the
 * gap's length, and in a fall-back overlap it is the earlier instant (ECMAScript's own rule, the same in every engine).
 */
export function instantOf(date, time) {
  if (!isDate(date) || !isTime(time)) return null;
  // Start from local noon, a time that exists in every zone, so setFullYear cannot be pushed to another day.
  const t = new Date(2000, 0, 1, 12, 0);
  t.setFullYear(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
  t.setHours(Number(time.slice(0, 2)), Number(time.slice(3, 5)), 0, 0);
  return t.getTime();
}

// Due labels (F3's words). Both count calendar days only: a task due today at a time that has passed is still "due today".

function assertToday(today) {
  if (!isDate(today)) throw new TypeError('today must be a date');
}

/** 'due today', 'due tomorrow', 'due in N days', 'overdue 1 day', 'overdue N days'; '' when `due` is not a date. */
export function relativeDue(due, today) {
  assertToday(today);
  const d = daysBetween(today, due);
  if (d === null) return '';
  if (d === 0) return 'due today';
  if (d === 1) return 'due tomorrow';
  if (d > 1) return `due in ${d} days`;
  if (d === -1) return 'overdue 1 day';
  return `overdue ${-d} days`;
}

/** 'none' (no date), 'overdue', 'today' or 'upcoming': the state a card's due colour follows. */
export function dueState(due, today) {
  assertToday(today);
  const d = daysBetween(today, due);
  if (d === null) return 'none';
  if (d < 0) return 'overdue';
  return d === 0 ? 'today' : 'upcoming';
}

// Formatting: fixed English names and a 12-hour clock, the same in every engine (F3's formats).

/** 'Dec 13, 2026' (the year without leading zeros); '' for a non-date. */
export function formatDate(date) {
  if (!isDate(date)) return '';
  return `${MONTH_NAMES_SHORT[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8, 10))}, ${Number(date.slice(0, 4))}`;
}

/** 'Dec 13'; '' for a non-date. */
export function formatShortDate(date) {
  if (!isDate(date)) return '';
  return `${MONTH_NAMES_SHORT[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8, 10))}`;
}

/** 'Sun, Dec 13'; '' for a non-date. */
export function formatWeekdayDate(date) {
  if (!isDate(date)) return '';
  return `${WEEKDAY_NAMES_SHORT[weekday(date)]}, ${formatShortDate(date)}`;
}

/** '9:05 AM', '12:00 AM', '12:00 PM', '11:59 PM'; '' for a non-time. */
export function formatTime(time) {
  if (!isTime(time)) return '';
  const h = Number(time.slice(0, 2));
  return `${h % 12 || 12}:${time.slice(3, 5)} ${h >= 12 ? 'PM' : 'AM'}`;
}

/** The calendar's short time (v1.5.0, F3's `shortT`): '1pm', '1:30pm', '12am'; '' for a non-time. */
export function formatShortTime(time) {
  return formatTime(time).replace(':00', '').replace(' ', '').toLowerCase();
}

/** '1:00 PM – 4:00 PM' (an en dash); the start alone when `end` is not a time; '' when `start` is not one. An end before the start is shown as given. */
export function formatTimeRange(start, end) {
  if (!isTime(start)) return '';
  return isTime(end) ? `${formatTime(start)} – ${formatTime(end)}` : formatTime(start);
}

/** 'December 2026' (code arguments: a year from 1 to 9999, a month from 1 to 12). */
export function formatMonthTitle(year, month) {
  assertYearMonth(year, month);
  return `${MONTH_NAMES[month - 1]} ${year}`;
}

/** 'Dec 13 – Dec 19': `start` and the sixth day after it; '' when either is not a date. */
export function formatWeekRange(start) {
  const end = addDays(start, 6);
  if (end === '') return '';
  return `${formatShortDate(start)} – ${formatShortDate(end)}`;
}

// Week grids. The week starts on Monday: this section is the one place that knows it (`weekday` names days, not columns: 0 stays Sunday).

/** The days from the Monday of its week to `date`, 0 (Monday) to 6 (Sunday); `date` is a date. */
const sinceMonday = (date) => (weekday(date) + 6) % 7;

/** The Monday on or before `date` (a Monday gives itself); '' when `date` is not a date. 0001-01-01 is a Monday, so no date lacks one. */
export function weekStart(date) {
  const n = dayNumber(date);
  return n === null ? '' : dateOfDayNumber(n - sinceMonday(date));
}

/** The 7 dates of the week of `date`, Monday to Sunday; [] when `date` is not a date or the week leaves the range. */
export function weekDates(date) {
  const start = dayNumber(weekStart(date));
  if (start === null || start + 6 > MAX_DAY) return [];
  const out = [];
  for (let i = 0; i < 7; i++) out.push(dateOfDayNumber(start + i));
  return out;
}

/** `count` consecutive dates from `start` (a rolling strip); `count` a non-negative safe integer (a code argument); [] when `start` is not a date or a date would leave the range. */
export function daysFrom(start, count) {
  assertSafeInteger(count, 'count');
  if (count < 0) throw new TypeError('count must not be negative');
  const first = dayNumber(start);
  if (first === null || first + count - 1 > MAX_DAY) return [];
  const out = [];
  for (let i = 0; i < count; i++) out.push(dateOfDayNumber(first + i));
  return out;
}

/**
 * The weeks of a month, each 7 dates Monday to Sunday: the first week holds the 1st, the last holds the last day, and
 * the days of the neighbouring months fill them (4 to 6 weeks). RangeError when a day of the grid is outside the range
 * (only after 9999-12-31: 0001-01-01 is a Monday).
 */
export function monthGrid(year, month) {
  assertYearMonth(year, month);
  const first = dayNumber(`${pad4(year)}-${pad2(month)}-01`);
  const last = first + daysInMonth(year, month) - 1;
  const start = first - sinceMonday(dateOfDayNumber(first));
  const end = last + (6 - sinceMonday(dateOfDayNumber(last)));
  if (end > MAX_DAY) throw new RangeError('the month grid leaves the range 0001-01-01..9999-12-31');
  const weeks = [];
  for (let n = start; n <= end; n += 7) {
    const week = [];
    for (let i = 0; i < 7; i++) week.push(dateOfDayNumber(n + i));
    weeks.push(week);
  }
  return weeks;
}

// The all-day reminder time and the fire time of a lead time (§5, D5).

/** `value` when it is a time 'HH:MM', else '09:00': it reads `mp.reminders.allDayTime`, whatever its type. */
export function allDayTimeOf(value) {
  return isTime(value) ? value : DEFAULT_ALL_DAY_TIME;
}

/** The instant a due date and time falls at (a date-only due uses the all-day time); null when `due` is not a date. */
export function dueInstant(due, dueTime, allDayTime) {
  return instantOf(due, isTime(dueTime) ? dueTime : allDayTimeOf(allDayTime));
}

/**
 * The instant a reminder fires, or null when `due` is not a date or `leadMinutes` is not a non-negative safe integer.
 * Whole days of the lead move the date and keep the wall-clock time (so "1 day before" is the day before at the same
 * time, whatever a daylight-saving change does to the length of that day); the rest is elapsed time.
 */
export function reminderInstant(due, dueTime, leadMinutes, allDayTime) {
  if (!Number.isSafeInteger(leadMinutes) || leadMinutes < 0) return null;
  const days = Math.floor(leadMinutes / MINUTES_PER_DAY);
  const rest = leadMinutes % MINUTES_PER_DAY;
  const date = addDays(due, -days);
  if (date === '') return null;
  const at = instantOf(date, isTime(dueTime) ? dueTime : allDayTimeOf(allDayTime));
  return at === null ? null : at - rest * MS_PER_MINUTE;
}

// Events (v1.4.0, brief item 1).

/**
 * The instant an event ends, or null when `due` is not a date or the end falls beyond 9999-12-31. With an `endTime` it is
 * that time on `due`, or on the next day when `dueTime` is a time and `endTime` is earlier than it (an overnight event;
 * an equal end is that instant). With no end time but a start, it is the start. With neither, it is the end of the date:
 * the next local midnight. Built on `instantOf` only (local time; a time in a spring-forward gap moves forward), never on
 * `dueInstant`, whose all-day time is not the end of a date. Pure: no clock.
 */
export function eventEndInstant(due, dueTime, endTime) {
  if (!isDate(due)) return null;
  if (isTime(endTime)) {
    const date = isTime(dueTime) && endTime < dueTime ? addDays(due, 1) : due;
    return date === '' ? null : instantOf(date, endTime);
  }
  if (isTime(dueTime)) return instantOf(due, dueTime);
  const next = addDays(due, 1);
  return next === '' ? null : instantOf(next, '00:00');
}
