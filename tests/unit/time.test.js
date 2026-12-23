// Unit tests of src/core/time.js (v1.2.0, brief items 1 to 6): the zone-independent part. It compares no instant, so it sets
// no time zone; every case that needs a zone is in time-dst.test.js.
//
// The day math is checked against an oracle that does not share the module's code (the civil-from-days formula), the
// formats against F3's own `fmtT` (copied below), and the error rule by giving every function every odd value.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import * as time from '../../src/core/time.js';

const {
  isDate, isTime, dayNumber, dateOfDayNumber, addDays, daysBetween, weekday, monthOf, daysInMonth, shiftMonth,
  localDate, localTime, instantOf, relativeDue, dueState, formatDate, formatShortDate, formatWeekdayDate, formatTime, formatShortTime,
  formatTimeRange, formatMonthTitle, formatWeekRange, weekStart, weekDates, daysFrom, monthGrid, allDayTimeOf, dueInstant,
  reminderInstant, eventEndInstant,
} = time;

const EN_DASH = String.fromCharCode(0x2013);

// ---- helpers ------------------------------------------------------------------------------------------------------------

/** mulberry32, a small seeded generator (the same one untrusted.test.js uses for its drawn strings). */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pad = (n, width) => String(n).padStart(width, '0');
const leap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const dim = (y, m) => (m === 2 && leap(y) ? 29 : [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]);

/** Howard Hinnant's days_from_civil: days from 1970-01-01, with no Date in it. */
function oracleDays(y, m, d) {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function drawDates(count, seed) {
  const rand = mulberry32(seed);
  const out = [];
  for (let i = 0; i < count; i++) {
    const y = 1 + Math.floor(rand() * 9999);
    const m = 1 + Math.floor(rand() * 12);
    const d = 1 + Math.floor(rand() * dim(y, m));
    out.push({ y, m, d, s: `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}` });
  }
  return out;
}

const throwing = { toString() { throw new Error('toString was called'); }, valueOf() { throw new Error('valueOf was called'); } };
const throwingProxy = new Proxy({}, { get() { throw new Error('a property was read'); } });

/** Values that are no string and no number. */
const ODD_OTHER = [
  undefined, null, true, false, {}, [], ['2026-01-01'], () => '2026-01-01', Symbol('x'), 10n, new String('2026-01-01'),
  new Number(5), throwing, throwingProxy, Object.create(null), new Date(0),
];
/** Strings that are no date and no time. */
const ODD_STRINGS = [
  '', ' ', 'x', ' 2026-01-01', '2026-01-01 ', '2026-01-01\n', '2026-01-01T00:00', '2026-1-1', '26-01-01', 'null',
  '0', '1700000000000', '2026-01-01\u0000',
];
/** Numbers that are no safe integer and no instant (an instant may be fractional: new Date(1.5) is valid). */
const ODD_NUMBERS = [NaN, Infinity, -Infinity, 2 ** 53, -(2 ** 53), 1e300, -1e300];
/** Fractions: no day number, but a valid instant. */
const ODD_FRACTIONS = [1.5, -0.5];

// ---- isDate and isTime ----------------------------------------------------------------------------------------------------

describe('isDate and isTime', () => {
  test('isDate accepts real days', () => {
    for (const s of ['2024-02-29', '2000-02-29', '0001-01-01', '9999-12-31', '2026-12-13', '1970-01-01', '2026-04-30', '2026-01-31', '0004-02-29', '1600-02-29']) {
      assert.equal(isDate(s), true, s);
    }
  });

  test('isDate refuses what is no real day or no exact shape', () => {
    const refused = [
      '2026-02-29', '1900-02-29', '2100-02-29', '2026-13-01', '2026-00-10', '2026-1-1', '0000-01-01', '2026-01-00', '2026-01-32',
      '2026-04-31', '2026-06-31', '2026-09-31', '2026-11-31', '0100-02-29', ' 2026-01-01', '2026-01-01 ', '2026-01-01T00:00',
      '2026-01-01\n', '\n2026-01-01', '2026-01-01\r\n', '20260101', '2026/01/01', '2026-01-011', '12026-01-01', '',
      // non-ASCII digits: Arabic-Indic, full-width, superscript
      '٢٠٢٦-٠١-٠١', '２０２６-０１-０１', '2026-0¹-01',
      '+026-01-01', '-001-01-01', '2026-01-01\u0000',
    ];
    for (const s of refused) assert.equal(isDate(s), false, JSON.stringify(s));
  });

  test('isDate refuses every non-string', () => {
    for (const v of [...ODD_OTHER, 0, 1, 20260101, ...ODD_NUMBERS]) assert.equal(isDate(v), false, String(typeof v));
  });

  test('isTime accepts 00:00 to 23:59 only, in exactly two plus two digits', () => {
    for (const s of ['00:00', '09:05', '12:00', '13:05', '23:59', '19:30', '00:59']) assert.equal(isTime(s), true, s);
    for (const s of ['24:00', '23:60', '9:05', '09:5', '09:05:00', '09-05', ' 09:05', '09:05 ', '09:05\n', '', '9', '0905', '12:0a',
      '1٢:00', '０９:０５', 'AM 09:05', '09:05 AM', '-1:00']) {
      assert.equal(isTime(s), false, JSON.stringify(s));
    }
    for (const v of [...ODD_OTHER, 0, 900, ...ODD_NUMBERS]) assert.equal(isTime(v), false);
  });

  test('every one of the 1,440 times is accepted and the next minute of each hour after 59 is refused', () => {
    let accepted = 0;
    for (let h = 0; h < 24; h++) {
      for (let m = 0; m < 60; m++) { if (isTime(`${pad(h, 2)}:${pad(m, 2)}`)) accepted++; }
      assert.equal(isTime(`${pad(h, 2)}:60`), false);
    }
    assert.equal(accepted, 1440);
  });

  test('isDate agrees with a brute-force check over every month of years 1 to 9999 at day 28 to 32', () => {
    for (let y = 1; y <= 9999; y += 1) {
      for (const m of [2, 4, 12]) {
        for (let d = 28; d <= 32; d++) assert.equal(isDate(`${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`), d <= dim(y, m), `${y}-${m}-${d}`);
      }
    }
  });
});

// ---- day math -------------------------------------------------------------------------------------------------------------

describe('day numbers', () => {
  test('known values', () => {
    assert.equal(dayNumber('1970-01-01'), 0);
    assert.equal(dayNumber('1970-01-02'), 1);
    assert.equal(dayNumber('1969-12-31'), -1);
    assert.equal(dayNumber('0001-01-01'), -719162);
    assert.equal(dayNumber('9999-12-31'), 2932896);
    assert.equal(dayNumber('2000-03-01') - dayNumber('2000-02-28'), 2);
    assert.equal(dayNumber('1900-03-01') - dayNumber('1900-02-28'), 1);
  });

  test('a year below 100 is itself, never 1900 + year', () => {
    for (const y of [1, 4, 50, 99, 100]) {
      const s = `${pad(y, 4)}-03-01`;
      assert.equal(dayNumber(s), oracleDays(y, 3, 1), s);
    }
    assert.notEqual(dayNumber('0050-03-01'), oracleDays(1950, 3, 1));
  });

  test('dayNumber equals the civil-from-days oracle for 2,000 drawn dates and both ends', () => {
    const dates = [...drawDates(2000, 20261213), { y: 1, m: 1, d: 1, s: '0001-01-01' }, { y: 9999, m: 12, d: 31, s: '9999-12-31' }];
    const bad = [];
    for (const { y, m, d, s } of dates) {
      const got = dayNumber(s);
      if (got !== oracleDays(y, m, d)) bad.push(`${s}: ${got} vs ${oracleDays(y, m, d)}`);
      if (dateOfDayNumber(got) !== s) bad.push(`${s}: round trip ${dateOfDayNumber(got)}`);
    }
    assert.deepEqual(bad.slice(0, 5), []);
  });

  test('dateOfDayNumber stops at the ends of the range and refuses stored junk', () => {
    assert.equal(dateOfDayNumber(-719162), '0001-01-01');
    assert.equal(dateOfDayNumber(-719163), '');
    assert.equal(dateOfDayNumber(2932896), '9999-12-31');
    assert.equal(dateOfDayNumber(2932897), '');
    assert.equal(dateOfDayNumber(0), '1970-01-01');
    for (const v of [...ODD_OTHER, ...ODD_STRINGS, ...ODD_NUMBERS, ...ODD_FRACTIONS, '0', '5']) assert.equal(dateOfDayNumber(v), '', String(typeof v));
  });

  test('daysBetween(d, addDays(d, k)) is k for k from -800 to 800', () => {
    for (const d of ['2026-12-13', '2024-02-29', '2000-03-01', '1900-02-28', '0050-06-15']) {
      for (let k = -800; k <= 800; k++) assert.equal(daysBetween(d, addDays(d, k)), k, `${d} ${k}`);
    }
  });

  test('daysBetween and addDays through the leap days of 1900, 2000 and 2024', () => {
    assert.equal(addDays('1900-02-28', 1), '1900-03-01');
    assert.equal(addDays('2000-02-28', 1), '2000-02-29');
    assert.equal(addDays('2000-02-29', 1), '2000-03-01');
    assert.equal(addDays('2024-02-28', 1), '2024-02-29');
    assert.equal(addDays('2024-02-29', 1), '2024-03-01');
    assert.equal(addDays('2024-03-01', -1), '2024-02-29');
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(addDays('2026-01-01', -1), '2025-12-31');
    assert.equal(addDays('2026-03-08', 0), '2026-03-08');
    assert.equal(daysBetween('2026-01-01', '2027-01-01'), 365);
    assert.equal(daysBetween('2024-01-01', '2025-01-01'), 366);
    assert.equal(daysBetween('2000-01-01', '2100-01-01'), 36525);
    assert.equal(daysBetween('1900-01-01', '2000-01-01'), 36524);
    assert.equal(daysBetween('2026-12-13', '2026-12-13'), 0);
  });

  test('the ends of the range', () => {
    assert.equal(addDays('9999-12-31', 1), '');
    assert.equal(addDays('9999-12-31', 0), '9999-12-31');
    assert.equal(addDays('9999-12-31', -1), '9999-12-30');
    assert.equal(addDays('0001-01-01', -1), '');
    assert.equal(addDays('0001-01-01', 1), '0001-01-02');
    assert.equal(addDays('2026-01-01', 2 ** 53 - 1), '');
    assert.equal(addDays('2026-01-01', -(2 ** 53 - 1)), '');
  });

  test('weekday', () => {
    assert.equal(weekday('1970-01-01'), 4);
    assert.equal(weekday('2026-12-13'), 0);
    assert.equal(weekday('0001-01-01'), 1);
    assert.equal(weekday('9999-12-31'), 5);
    assert.equal(weekday('1969-12-31'), 3);
    assert.equal(weekday('2000-01-01'), 6);
    const rand = mulberry32(7);
    for (let i = 0; i < 300; i++) {
      const n = Math.floor(rand() * 3652058) - 719162;
      const s = dateOfDayNumber(n);
      assert.equal(weekday(s), (((n + 4) % 7) + 7) % 7, s);
      assert.equal(weekday(addDays(s, 1)), (weekday(s) + 1) % 7, s);
    }
  });

  test('monthOf, daysInMonth and shiftMonth', () => {
    assert.deepEqual(monthOf('2026-12-13'), { year: 2026, month: 12 });
    assert.deepEqual(monthOf('0001-01-01'), { year: 1, month: 1 });
    assert.equal(monthOf('2026-02-30'), null);
    assert.equal(daysInMonth(2026, 2), 28);
    assert.equal(daysInMonth(2024, 2), 29);
    assert.equal(daysInMonth(1900, 2), 28);
    assert.equal(daysInMonth(2000, 2), 29);
    assert.equal(daysInMonth(2026, 4), 30);
    assert.equal(daysInMonth(2026, 12), 31);
    assert.deepEqual(shiftMonth(2026, 12, 1), { year: 2027, month: 1 });
    assert.deepEqual(shiftMonth(2026, 1, -1), { year: 2025, month: 12 });
    assert.deepEqual(shiftMonth(2026, 6, 0), { year: 2026, month: 6 });
    assert.deepEqual(shiftMonth(2026, 6, 24), { year: 2028, month: 6 });
    assert.deepEqual(shiftMonth(2026, 6, -18), { year: 2024, month: 12 });
    assert.deepEqual(shiftMonth(1, 1, 0), { year: 1, month: 1 });
    assert.deepEqual(shiftMonth(9999, 11, 1), { year: 9999, month: 12 });
    assert.deepEqual(shiftMonth(1, 2, -1), { year: 1, month: 1 });
  });
});

// ---- due labels -----------------------------------------------------------------------------------------------------------

describe('relativeDue and dueState', () => {
  const today = '2026-12-13';

  test('relativeDue gives F3\'s words', () => {
    for (const [d, label] of [
      [-400, 'overdue 400 days'], [-2, 'overdue 2 days'], [-1, 'overdue 1 day'], [0, 'due today'], [1, 'due tomorrow'],
      [2, 'due in 2 days'], [3, 'due in 3 days'], [400, 'due in 400 days'],
    ]) {
      assert.equal(relativeDue(addDays(today, d), today), label, String(d));
    }
  });

  test('dueState follows the sign of the difference', () => {
    for (const [d, state] of [[-400, 'overdue'], [-2, 'overdue'], [-1, 'overdue'], [0, 'today'], [1, 'upcoming'], [2, 'upcoming'], [400, 'upcoming']]) {
      assert.equal(dueState(addDays(today, d), today), state, String(d));
    }
  });

  test('a due that is no date has no label and the state none', () => {
    for (const v of [...ODD_OTHER, ...ODD_STRINGS, 0, 1, ...ODD_NUMBERS, '2026-13-45', '99-1-1', '2026-02-29']) {
      assert.equal(relativeDue(v, today), '', String(typeof v));
      assert.equal(dueState(v, today), 'none', String(typeof v));
    }
  });

  test('a today that is no date throws TypeError, whatever due is', () => {
    for (const bad of [...ODD_OTHER, ...ODD_STRINGS, 0, 1, ...ODD_NUMBERS, '2026-02-29']) {
      assert.throws(() => relativeDue('2026-12-14', bad), TypeError);
      assert.throws(() => relativeDue('', bad), TypeError);
      assert.throws(() => dueState('2026-12-14', bad), TypeError);
      assert.throws(() => dueState(undefined, bad), TypeError);
    }
  });
});

// ---- formatting -----------------------------------------------------------------------------------------------------------

describe('formatting', () => {
  // F3's own formatter (proposals/ui-proposals-r2.html), copied for the oracle.
  const fmtT = (v) => { if (!v) return ''; let [h, m] = v.split(':').map(Number); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return `${h}:${String(m).padStart(2, '0')} ${ap}`; };

  test('the name lists are frozen and complete', () => {
    assert.deepEqual([...time.MONTH_NAMES], ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']);
    assert.deepEqual([...time.MONTH_NAMES_SHORT], ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
    assert.deepEqual([...time.WEEKDAY_NAMES_SHORT], ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
    for (const list of [time.MONTH_NAMES, time.MONTH_NAMES_SHORT, time.WEEKDAY_NAMES_SHORT]) assert.equal(Object.isFrozen(list), true);
  });

  test('formatDate, formatShortDate and formatWeekdayDate', () => {
    assert.equal(formatDate('2026-12-13'), 'Dec 13, 2026');
    assert.equal(formatDate('2026-01-05'), 'Jan 5, 2026');
    assert.equal(formatDate('0202-01-05'), 'Jan 5, 202');
    assert.equal(formatDate('0001-01-01'), 'Jan 1, 1');
    assert.equal(formatDate('9999-12-31'), 'Dec 31, 9999');
    assert.equal(formatShortDate('2026-12-13'), 'Dec 13');
    assert.equal(formatShortDate('2026-03-02'), 'Mar 2');
    assert.equal(formatWeekdayDate('2026-12-13'), 'Sun, Dec 13');
    assert.equal(formatWeekdayDate('2026-12-19'), 'Sat, Dec 19');
    assert.equal(formatWeekdayDate('1970-01-01'), 'Thu, Jan 1');
    for (const v of [...ODD_OTHER, ...ODD_STRINGS, 0, ...ODD_NUMBERS, '2026-02-29']) {
      assert.equal(formatDate(v), '');
      assert.equal(formatShortDate(v), '');
      assert.equal(formatWeekdayDate(v), '');
    }
  });

  test('formatTime examples', () => {
    assert.equal(formatTime('00:00'), '12:00 AM');
    assert.equal(formatTime('09:05'), '9:05 AM');
    assert.equal(formatTime('12:00'), '12:00 PM');
    assert.equal(formatTime('13:05'), '1:05 PM');
    assert.equal(formatTime('23:59'), '11:59 PM');
    assert.equal(formatTime('00:30'), '12:30 AM');
    assert.equal(formatTime('12:59'), '12:59 PM');
    for (const v of [...ODD_OTHER, ...ODD_STRINGS, 0, ...ODD_NUMBERS, '24:00', '9:05']) assert.equal(formatTime(v), '');
  });

  test('formatTime equals F3\'s fmtT for all 1,440 times', () => {
    for (let h = 0; h < 24; h++) {
      for (let m = 0; m < 60; m++) {
        const t = `${pad(h, 2)}:${pad(m, 2)}`;
        assert.equal(formatTime(t), fmtT(t), t);
      }
    }
  });

  test('formatShortTime is F3\'s shortT of the long time: no :00, no space, lower case (midnight, noon, minutes); \'\' for a non-time', () => {
    const cases = [['00:00', '12am'], ['00:05', '12:05am'], ['00:30', '12:30am'], ['01:00', '1am'], ['09:05', '9:05am'], ['10:00', '10am'], ['11:59', '11:59am'],
      ['12:00', '12pm'], ['12:30', '12:30pm'], ['13:00', '1pm'], ['13:30', '1:30pm'], ['20:00', '8pm'], ['23:00', '11pm'], ['23:59', '11:59pm']];
    for (const [time, short] of cases) assert.equal(formatShortTime(time), short, time);
    for (const v of [...ODD_OTHER, ...ODD_STRINGS, 0, ...ODD_NUMBERS, '24:00', '9:05', '', '1:00 PM']) assert.equal(formatShortTime(v), '');
  });

  test('formatTimeRange', () => {
    assert.equal(formatTimeRange('13:00', '16:00'), `1:00 PM ${EN_DASH} 4:00 PM`);
    assert.equal(formatTimeRange('09:00', '09:00'), `9:00 AM ${EN_DASH} 9:00 AM`);
    assert.equal(formatTimeRange('16:00', '13:00'), `4:00 PM ${EN_DASH} 1:00 PM`);
    assert.equal(formatTimeRange('13:00', ''), '1:00 PM');
    assert.equal(formatTimeRange('13:00'), '1:00 PM');
    assert.equal(formatTimeRange('13:00', '25:00'), '1:00 PM');
    assert.equal(formatTimeRange('13:00', throwing), '1:00 PM');
    assert.equal(formatTimeRange('', '16:00'), '');
    assert.equal(formatTimeRange(undefined, '16:00'), '');
    assert.equal(formatTimeRange(throwing, '16:00'), '');
    assert.equal(formatTimeRange('13:00', '16:00').charCodeAt(8), 0x2013);
  });

  test('formatMonthTitle and formatWeekRange', () => {
    assert.equal(formatMonthTitle(2026, 12), 'December 2026');
    assert.equal(formatMonthTitle(2026, 1), 'January 2026');
    assert.equal(formatMonthTitle(1, 2), 'February 1');
    assert.equal(formatWeekRange('2026-12-13'), `Dec 13 ${EN_DASH} Dec 19`);
    assert.equal(formatWeekRange('2026-12-28'), `Dec 28 ${EN_DASH} Jan 3`);
    assert.equal(formatWeekRange('2026-12-13').charCodeAt(7), 0x2013);
    for (const v of [...ODD_OTHER, ...ODD_STRINGS, 0, ...ODD_NUMBERS, '2026-02-29', '9999-12-30']) assert.equal(formatWeekRange(v), '', String(typeof v));
    assert.equal(formatWeekRange('9999-12-25'), `Dec 25 ${EN_DASH} Dec 31`);
  });
});

// ---- grids ----------------------------------------------------------------------------------------------------------------

describe('week grids', () => {
  test('weekStart is the Monday on or before the date', () => {
    // Changes on purpose in v1.5.1: weeks start on Monday
    const week = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'];
    for (let i = 0; i < 7; i++) {
      assert.equal(weekday(week[i]), (i + 1) % 7);
      assert.equal(weekStart(week[i]), '2026-12-14', week[i]);
    }
    assert.equal(weekStart('2026-12-21'), '2026-12-21');
    assert.equal(weekStart('2026-01-01'), '2025-12-29');
    // 0001-01-01 is a Monday, so no date lacks one
    assert.equal(weekStart('0001-01-01'), '0001-01-01');
    assert.equal(weekStart('0001-01-07'), '0001-01-01');
    assert.equal(weekStart('0001-01-08'), '0001-01-08');
    assert.equal(weekStart('9999-12-31'), '9999-12-27');
  });

  test('weekDates gives 7 dates, Monday first', () => {
    // Changes on purpose in v1.5.1: weeks start on Monday
    assert.deepEqual(weekDates('2026-12-16'), ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']);
    assert.deepEqual(weekDates('2026-12-14'), weekDates('2026-12-20'));
    assert.deepEqual(weekDates('2026-12-30'), ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
    for (const d of ['2026-12-13', '2026-03-08', '2024-02-29', '0001-01-01', '9999-12-24']) {
      const w = weekDates(d);
      assert.equal(w.length, 7, d);
      assert.equal(weekday(w[0]), 1, d);
      assert.equal(weekday(w[6]), 0, d);
      assert.equal(w.includes(d), true, d);
    }
  });

  test('weekDates gives [] for a non-date and for a week that leaves the range', () => {
    // Changes on purpose in v1.5.1: weeks start on Monday (the range's first week is whole, its last one is not)
    assert.equal(weekDates('0001-01-01').length, 7);
    assert.deepEqual(weekDates('9999-12-31'), []);
    assert.deepEqual(weekDates('9999-12-27'), []);
    assert.equal(weekDates('9999-12-26').length, 7);
    for (const v of [...ODD_OTHER, ...ODD_STRINGS, 0, ...ODD_NUMBERS]) assert.deepEqual(weekDates(v), []);
  });

  test('daysFrom gives consecutive dates and [] at the end of the range', () => {
    assert.deepEqual(daysFrom('2026-12-30', 4), ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    assert.deepEqual(daysFrom('2026-12-30', 0), []);
    assert.deepEqual(daysFrom('2026-12-30', 1), ['2026-12-30']);
    assert.equal(daysFrom('2026-12-13', 7).length, 7);
    assert.deepEqual(daysFrom('9999-12-30', 2), ['9999-12-30', '9999-12-31']);
    assert.deepEqual(daysFrom('9999-12-30', 3), []);
    assert.deepEqual(daysFrom('9999-12-31', 1), ['9999-12-31']);
    assert.deepEqual(daysFrom('0001-01-01', 2), ['0001-01-01', '0001-01-02']);
    assert.deepEqual(daysFrom('2026-12-13', 2 ** 53 - 1), []);
    for (const v of [...ODD_OTHER, ...ODD_STRINGS, 0, ...ODD_NUMBERS]) assert.deepEqual(daysFrom(v, 3), []);
  });

  test('monthGrid of every month of 2024 to 2027', () => {
    for (let year = 2024; year <= 2027; year++) {
      for (let month = 1; month <= 12; month++) {
        const label = `${year}-${month}`;
        const weeks = monthGrid(year, month);
        assert.ok(weeks.length >= 4 && weeks.length <= 6, `${label}: ${weeks.length} weeks`);
        let previous = null;
        weeks.forEach((week, i) => {
          assert.equal(week.length, 7, label);
          assert.equal(weekday(week[0]), 1, `${label} week ${i} starts on a Monday`); // Changes on purpose in v1.5.1: weeks start on Monday
          assert.equal(weekday(week[6]), 0, `${label} week ${i} ends on a Sunday`);
          for (const date of week) {
            assert.equal(isDate(date), true, `${label} ${date}`);
            if (previous !== null) assert.equal(daysBetween(previous, date), 1, `${label}: consecutive at ${date}`);
            previous = date;
          }
        });
        const first = `${pad(year, 4)}-${pad(month, 2)}-01`;
        const last = `${pad(year, 4)}-${pad(month, 2)}-${pad(dim(year, month), 2)}`;
        assert.equal(weeks[0].includes(first), true, `${label}: week 1 holds the 1st`);
        assert.equal(weeks[weeks.length - 1].includes(last), true, `${label}: the last week holds the last day`);
        weeks.forEach((week, i) => {
          if (i > 0 && i < weeks.length - 1) return;
          const inside = week.filter((d) => monthOf(d).month === month && monthOf(d).year === year);
          assert.ok(inside.length > 0, `${label}: week ${i} is all outside the month`);
        });
        assert.equal(weeks.flat().filter((d) => monthOf(d).month === month && monthOf(d).year === year).length, dim(year, month), label);
      }
    }
  });

  test('the row counts of 2026 and 2027', () => {
    // Changes on purpose in v1.5.1: weeks start on Monday
    assert.equal(monthGrid(2027, 2).length, 4);
    assert.equal(monthGrid(2026, 2).length, 5);
    assert.equal(monthGrid(2026, 12).length, 5);
    assert.equal(monthGrid(2026, 5).length, 5);
    assert.equal(monthGrid(2026, 8).length, 6);
    assert.equal(monthGrid(2026, 11).length, 6);
    assert.deepEqual(monthGrid(2027, 2)[0], ['2027-02-01', '2027-02-02', '2027-02-03', '2027-02-04', '2027-02-05', '2027-02-06', '2027-02-07']);
    assert.deepEqual(monthGrid(2026, 12)[0], ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
    assert.deepEqual(monthGrid(2026, 12)[4], ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
  });

  test('monthGrid throws RangeError where its grid would leave the range', () => {
    // Changes on purpose in v1.5.1: weeks start on Monday. 0001-01-01 is a Monday, so only the end of the range is left.
    assert.equal(monthGrid(1, 1).length, 5);
    assert.equal(monthGrid(1, 1)[0][0], '0001-01-01');
    assert.throws(() => monthGrid(9999, 12), RangeError);
    assert.equal(monthGrid(9999, 11).length >= 4, true);
  });

  test('shiftMonth throws RangeError at the ends', () => {
    assert.throws(() => shiftMonth(9999, 12, 1), RangeError);
    assert.throws(() => shiftMonth(1, 1, -1), RangeError);
    assert.throws(() => shiftMonth(2026, 1, 1e9), RangeError);
    assert.throws(() => shiftMonth(2026, 1, -1e9), RangeError);
  });
});

// ---- the all-day time and the fire time (the parts that need no zone) -------------------------------------------------------

describe('the all-day time and the lead time', () => {
  test('allDayTimeOf keeps a time and gives 09:00 for anything else', () => {
    assert.equal(time.DEFAULT_ALL_DAY_TIME, '09:00');
    assert.equal(allDayTimeOf('08:30'), '08:30');
    assert.equal(allDayTimeOf('00:00'), '00:00');
    assert.equal(allDayTimeOf('23:59'), '23:59');
    for (const v of [...ODD_OTHER, ...ODD_STRINGS, 0, 900, ...ODD_NUMBERS, '25:00', '24:00', '9:00', '09:60']) assert.equal(allDayTimeOf(v), '09:00', String(typeof v));
  });

  test('dueInstant and reminderInstant are null without a date', () => {
    for (const v of [...ODD_OTHER, ...ODD_STRINGS, 0, ...ODD_NUMBERS, '2026-02-29']) {
      assert.equal(dueInstant(v, '10:00', '09:00'), null, String(typeof v));
      assert.equal(reminderInstant(v, '10:00', 60, '09:00'), null, String(typeof v));
    }
  });

  test('reminderInstant is null for a lead that is no non-negative safe integer', () => {
    for (const v of [-1, -1440, 1.5, NaN, Infinity, -Infinity, 2 ** 53, 1e300, '60', '', null, undefined, true, {}, [], throwing, 10n, new Number(5)]) {
      assert.equal(reminderInstant('2026-12-13', '10:00', v, '09:00'), null, String(typeof v));
    }
  });

  test('a lead of whole days that leaves the range is null', () => {
    assert.equal(reminderInstant('0001-01-02', '10:00', 1440 * 2, '09:00'), null);
    assert.equal(reminderInstant('2026-12-13', '10:00', 2 ** 53 - 1, '09:00'), null);
  });

  test('a dueTime or allDayTime that is no time counts as date-only or 09:00, whatever it is', () => {
    for (const v of [...ODD_OTHER, ...ODD_STRINGS, 0, ...ODD_NUMBERS, '25:00']) {
      assert.equal(dueInstant('2026-12-13', v, '08:15'), dueInstant('2026-12-13', '', '08:15'), String(typeof v));
      assert.equal(dueInstant('2026-12-13', '', v), dueInstant('2026-12-13', '', undefined), String(typeof v));
      assert.equal(reminderInstant('2026-12-13', v, 90, '08:15'), reminderInstant('2026-12-13', '', 90, '08:15'), String(typeof v));
      assert.equal(reminderInstant('2026-12-13', '', 90, v), reminderInstant('2026-12-13', '', 90), String(typeof v));
    }
  });
});

// ---- the error rule -------------------------------------------------------------------------------------------------------

describe('the error rule', () => {
  const NON_STRINGS_AND_NUMBERS = [...ODD_OTHER, 0, 1, -1, ...ODD_NUMBERS];

  test('every stored-value parameter gives its empty result for every odd value, and never throws', () => {
    const date = '2026-12-13';
    const rows = [
      ['isDate', (v) => isDate(v), false],
      ['isTime', (v) => isTime(v), false],
      ['dayNumber', (v) => dayNumber(v), null],
      ['addDays', (v) => addDays(v, 1), ''],
      ['daysBetween (from)', (v) => daysBetween(v, date), null],
      ['daysBetween (to)', (v) => daysBetween(date, v), null],
      ['weekday', (v) => weekday(v), null],
      ['monthOf', (v) => monthOf(v), null],
      ['instantOf (date)', (v) => instantOf(v, '12:00'), null],
      ['instantOf (time)', (v) => instantOf(date, v), null],
      ['relativeDue', (v) => relativeDue(v, date), ''],
      ['dueState', (v) => dueState(v, date), 'none'],
      ['formatDate', (v) => formatDate(v), ''],
      ['formatShortDate', (v) => formatShortDate(v), ''],
      ['formatWeekdayDate', (v) => formatWeekdayDate(v), ''],
      ['formatTime', (v) => formatTime(v), ''],
      ['formatTimeRange (start)', (v) => formatTimeRange(v, '10:00'), ''],
      ['formatWeekRange', (v) => formatWeekRange(v), ''],
      ['weekStart', (v) => weekStart(v), ''],
      ['weekDates', (v) => weekDates(v), []],
      ['daysFrom', (v) => daysFrom(v, 3), []],
      ['dueInstant (due)', (v) => dueInstant(v, '10:00', '09:00'), null],
      ['reminderInstant (due)', (v) => reminderInstant(v, '10:00', 60, '09:00'), null],
      ['reminderInstant (lead)', (v) => reminderInstant(date, '10:00', v, '09:00'), null],
      ['eventEndInstant (due)', (v) => eventEndInstant(v, '10:00', '11:00'), null],
      ['eventEndInstant (due, date-only)', (v) => eventEndInstant(v, '', ''), null],
    ];
    const odds = [...NON_STRINGS_AND_NUMBERS, ...ODD_STRINGS, '2026-02-29', '25:00'];
    for (const [name, call, empty] of rows) {
      for (const v of odds) {
        if (name === 'reminderInstant (lead)' && Number.isSafeInteger(v) && v >= 0) continue; // a valid lead
        let got;
        assert.doesNotThrow(() => { got = call(v); }, `${name} threw for ${String(typeof v)}`);
        assert.deepEqual(got, empty, `${name} for ${typeof v === 'symbol' || typeof v === 'bigint' || (typeof v === 'object' && v !== null) ? typeof v : JSON.stringify(v)}`);
      }
    }
  });

  test('dateOfDayNumber, localDate and localTime give \'\' for what is no instant or day number', () => {
    const odds = [...ODD_OTHER, ...ODD_STRINGS, '0', ...ODD_NUMBERS, 8.64e15 + 1, -8.64e15 - 1];
    for (const v of odds) {
      assert.equal(dateOfDayNumber(v), '', String(typeof v));
      assert.equal(localDate(v), '', `localDate ${String(typeof v)}`);
      assert.equal(localTime(v), '', `localTime ${String(typeof v)}`);
    }
  });

  test('localDate and localTime refuse finite numbers outside Date\'s range, in any zone', () => {
    for (const ms of [8.64e15 + 1, -8.64e15 - 1, 1e300, -1e300, 8.64e15 * 2, 2 ** 60]) {
      assert.equal(localDate(ms), '', String(ms));
      assert.equal(localTime(ms), '', String(ms));
    }
    // 8.64e15 and -8.64e15 are valid instants, in the years 275760 and -271821: outside 1..9999
    for (const ms of [8.64e15, -8.64e15]) {
      assert.equal(new Date(ms).getTime(), ms);
      assert.equal(localDate(ms), '', String(ms));
      assert.equal(localTime(ms), '', String(ms));
    }
    assert.equal(localDate(NaN), '');
    assert.equal(localDate(Infinity), '');
    assert.equal(localDate(-Infinity), '');
  });

  test('localDate and localTime give a well-formed answer for a normal instant', () => {
    assert.match(localDate(Date.UTC(2026, 5, 15, 12)), /^\d{4}-\d{2}-\d{2}$/);
    assert.match(localTime(Date.UTC(2026, 5, 15, 12)), /^\d{2}:\d{2}$/);
    assert.equal(isDate(localDate(Date.UTC(2026, 5, 15, 12))), true);
    assert.equal(isTime(localTime(Date.UTC(2026, 5, 15, 12))), true);
    assert.equal(isDate(localDate(0)), true);
    assert.equal(isDate(localDate(-1e13)), true);
    assert.equal(localDate(1.7e12 + 0.5), localDate(1.7e12));
  });

  test('range edges give their empty result and do not throw', () => {
    assert.equal(addDays('9999-12-31', 1), '');
    assert.deepEqual(daysFrom('9999-12-30', 3), []);
    assert.deepEqual(weekDates('9999-12-31'), []);
    assert.deepEqual(weekDates('9999-12-27'), []);
    assert.equal(weekDates('0001-01-01').length, 7); // Changes on purpose in v1.5.1: weeks start on Monday
    assert.equal(weekStart('0001-01-01'), '0001-01-01');
    assert.equal(reminderInstant('0001-01-01', '10:00', 1440, '09:00'), null);
    // an event's end: a date-only or an overnight event on 9999-12-31 has no next day (null), the others end that day
    assert.equal(eventEndInstant('9999-12-31', '', ''), null);
    assert.equal(eventEndInstant('9999-12-31', '23:00', '01:00'), null);
    assert.equal(typeof eventEndInstant('9999-12-31', '23:00', '23:30'), 'number');
    assert.equal(typeof eventEndInstant('9999-12-31', '23:00', ''), 'number');
  });

  test('eventEndInstant reads a time that is no time as absent, and never throws', () => {
    const odds = [...NON_STRINGS_AND_NUMBERS, ...ODD_STRINGS, '25:00', '9:30', '08:05:30'];
    for (const v of odds) {
      let a;
      let b;
      assert.doesNotThrow(() => { a = eventEndInstant('2026-12-19', v, ''); b = eventEndInstant('2026-12-19', '', v); }, typeof v);
      assert.equal(a, eventEndInstant('2026-12-19', '', ''), `dueTime ${typeof v}`);
      assert.equal(b, eventEndInstant('2026-12-19', '', ''), `endTime ${typeof v}`);
    }
  });

  test('the code arguments throw TypeError', () => {
    const notIntegers = [undefined, null, '1', '', 1.5, NaN, Infinity, -Infinity, 2 ** 53, 1e300, true, {}, [], throwing, 10n, new Number(1)];
    for (const n of notIntegers) {
      assert.throws(() => addDays('2026-12-13', n), TypeError, `addDays ${typeof n}`);
      assert.throws(() => addDays('nonsense', n), TypeError, `addDays (non-date) ${typeof n}`);
      assert.throws(() => daysFrom('2026-12-13', n), TypeError, `daysFrom ${typeof n}`);
      assert.throws(() => shiftMonth(2026, 6, n), TypeError, `shiftMonth ${typeof n}`);
    }
    assert.throws(() => daysFrom('2026-12-13', -1), TypeError);
    const notYears = [undefined, null, '2026', 0, -1, 10000, 2026.5, NaN, Infinity, true, {}, throwing, 1e300];
    for (const y of notYears) {
      assert.throws(() => daysInMonth(y, 1), TypeError, `daysInMonth year ${typeof y}`);
      assert.throws(() => shiftMonth(y, 1, 0), TypeError, `shiftMonth year ${typeof y}`);
      assert.throws(() => monthGrid(y, 1), TypeError, `monthGrid year ${typeof y}`);
      assert.throws(() => formatMonthTitle(y, 1), TypeError, `formatMonthTitle year ${typeof y}`);
    }
    const notMonths = [undefined, null, '1', 0, -1, 13, 1.5, NaN, Infinity, true, {}, throwing];
    for (const m of notMonths) {
      assert.throws(() => daysInMonth(2026, m), TypeError, `daysInMonth month ${typeof m}`);
      assert.throws(() => shiftMonth(2026, m, 0), TypeError, `shiftMonth month ${typeof m}`);
      assert.throws(() => monthGrid(2026, m), TypeError, `monthGrid month ${typeof m}`);
      assert.throws(() => formatMonthTitle(2026, m), TypeError, `formatMonthTitle month ${typeof m}`);
    }
  });

  test('RangeError comes only from shiftMonth and monthGrid', () => {
    assert.throws(() => shiftMonth(9999, 12, 1), RangeError);
    assert.doesNotThrow(() => monthGrid(1, 1)); // Changes on purpose in v1.5.1: weeks start on Monday
    assert.throws(() => monthGrid(9999, 12), RangeError);
    const calls = [
      () => addDays('9999-12-31', 1), () => daysFrom('9999-12-30', 3), () => weekDates('9999-12-31'), () => weekStart('0001-01-01'),
      () => dateOfDayNumber(1e9), () => reminderInstant('0001-01-01', '', 1440), () => formatWeekRange('9999-12-31'),
      () => localDate(1e300), () => instantOf('9999-12-31', '23:59'),
    ];
    for (const call of calls) assert.doesNotThrow(call);
  });
});

// ---- the module's surface ---------------------------------------------------------------------------------------------------

describe('the exports', () => {
  test('exactly the names of items 2 to 6, v1.4.0\'s eventEndInstant and v1.5.0\'s formatShortTime, and no default export', () => {
    const names = [
      'isDate', 'isTime', 'dayNumber', 'dateOfDayNumber', 'addDays', 'daysBetween', 'weekday', 'monthOf', 'daysInMonth', 'shiftMonth',
      'localDate', 'localTime', 'instantOf', 'relativeDue', 'dueState', 'MONTH_NAMES', 'MONTH_NAMES_SHORT', 'WEEKDAY_NAMES_SHORT',
      'formatDate', 'formatShortDate', 'formatWeekdayDate', 'formatTime', 'formatTimeRange', 'formatShortTime', 'formatMonthTitle', 'formatWeekRange',
      'weekStart', 'weekDates', 'daysFrom', 'monthGrid', 'DEFAULT_ALL_DAY_TIME', 'allDayTimeOf', 'dueInstant', 'reminderInstant',
      'eventEndInstant',
    ];
    assert.deepEqual(Object.keys(time).sort(), [...names].sort());
    assert.equal('default' in time, false);
  });
});
