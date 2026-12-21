// Unit tests of src/core/time.js across daylight-saving transitions (v1.2.0, brief items 2 and 6; roadmap §7: "DST tests").
//
// One `describe` per zone. The zone is switched through `process.env.TZ` in the describe's `before()` hook, NEVER in a
// describe body: node:test runs describe bodies while it collects the tests, so a zone set there would leave every test in
// the last zone. The hook then runs a self-check that FAILS, not skips, when the zone did not take effect (an unknown zone
// silently becomes UTC): the offsets of two known instants. UTC, whose offset 0 an unknown zone would also give, is checked
// only after another zone has passed its own self-check. The file's tests stay sequential, and each test file is its own
// process, so a zone never leaks into another file.
//
// The oracle of the hourly check is Intl.DateTimeFormat (allowed in tests, not in the module); the module itself reads the
// local getters of Date.

import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import {
  addDays, daysBetween, dayNumber, dueInstant, eventEndInstant, instantOf, localDate, localTime, reminderInstant, relativeDue,
} from '../../src/core/time.js';

const pad = (n, width = 2) => String(n).padStart(width, '0');
const local = (ms) => `${localDate(ms)} ${localTime(ms)}`;

/** days_from_civil (Howard Hinnant): an oracle for a day number that uses no Date. */
function oracleDays(y, m, d) {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}
const oracleDay = (s) => oracleDays(Number(s.slice(0, 4)), Number(s.slice(5, 7)), Number(s.slice(8, 10)));

function labelFor(d) {
  if (d === 0) return 'due today';
  if (d === 1) return 'due tomorrow';
  if (d > 1) return `due in ${d} days`;
  if (d === -1) return 'overdue 1 day';
  return `overdue ${-d} days`;
}

// ---- the zones ------------------------------------------------------------------------------------------------------------

// `checks` are [year, monthIndex, day, getTimezoneOffset() of local noon]; `transitions` are the days around which the
// day-count checks run; `extra` are years besides 2026 whose every hour the oracle compares.
const ZONES = [
  { tz: 'America/New_York', checks: [[2026, 0, 15, 300], [2026, 6, 15, 240]], transitions: ['2026-03-08', '2026-11-01'] },
  { tz: 'Europe/London', checks: [[2026, 0, 15, 0], [2026, 6, 15, -60]], transitions: ['2026-03-29', '2026-10-25'] },
  { tz: 'America/Santiago', checks: [[2026, 0, 15, 180], [2026, 6, 15, 240]], transitions: ['2026-04-04', '2026-04-05', '2026-09-06'] },
  { tz: 'Australia/Lord_Howe', checks: [[2026, 0, 15, -660], [2026, 6, 15, -630]], transitions: ['2026-04-05', '2026-10-04'] },
  { tz: 'Asia/Kolkata', checks: [[2026, 0, 15, -330], [2026, 6, 15, -330]], transitions: [] },
  { tz: 'Pacific/Apia', checks: [[2011, 11, 29, 600], [2011, 11, 31, -840]], transitions: ['2011-12-29', '2011-12-31'], extra: [2011] },
  { tz: 'UTC', checks: [[2026, 0, 15, 0], [2026, 6, 15, 0]], transitions: [] },
];

let nonUtcZonePassed = false;

/** The `before()` hook of a zone: set it, then prove it took effect. */
function zoneHook({ tz, checks }) {
  return () => {
    process.env.TZ = tz;
    for (const [y, m, d, offset] of checks) {
      assert.equal(new Date(y, m, d, 12).getTimezoneOffset(), offset, `the zone ${tz} did not take effect (offset on ${y}-${m + 1}-${d})`);
    }
    if (tz === 'UTC') {
      assert.equal(nonUtcZonePassed, true, 'UTC is checked only after another zone has passed its self-check (an unknown zone becomes UTC too)');
    } else {
      nonUtcZonePassed = true;
    }
  };
}

const formatters = new Map();
function oracle(tz, ms) {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    });
    formatters.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/** Every day of `year` as a date string. */
function daysOf(year) {
  const out = [];
  for (let d = new Date(Date.UTC(year, 0, 1)); d.getUTCFullYear() === year; d.setUTCDate(d.getUTCDate() + 1)) {
    out.push(`${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`);
  }
  return out;
}

/** The tests every zone runs. Registered in the zone's describe body, run after its before() hook. */
function commonTests({ tz, transitions, extra = [] }) {
  const years = [2026, ...extra];

  test('localDate and localTime equal Intl for every hour (and every hour at :29:59.999) of the years', () => {
    const bad = [];
    for (const year of years) {
      const start = Date.UTC(year, 0, 1) - 14 * 3600000;
      const end = Date.UTC(year + 1, 0, 1) + 14 * 3600000;
      for (let t = start; t < end; t += 3600000) {
        for (const ms of [t, t + 29 * 60000 + 59999]) {
          const want = oracle(tz, ms);
          if (localDate(ms) !== want.date || localTime(ms) !== want.time) {
            bad.push(`${new Date(ms).toISOString()}: ${local(ms)} vs ${want.date} ${want.time}`);
          }
        }
      }
    }
    assert.deepEqual(bad.slice(0, 5), []);
  });

  test('every day of 2026 round-trips through noon and midnight', () => {
    const bad = [];
    for (const day of daysOf(2026)) {
      const noon = instantOf(day, '12:00');
      if (localDate(noon) !== day || localTime(noon) !== '12:00') bad.push(`noon ${day}: ${local(noon)}`);
      const midnight = instantOf(day, '00:00');
      if (localDate(midnight) !== day) bad.push(`midnight ${day}: ${local(midnight)}`);
      const nine = dueInstant(day, '', undefined);
      if (local(nine) !== `${day} 09:00`) bad.push(`all-day ${day}: ${local(nine)}`);
      const late = dueInstant(day, '23:30', '08:00');
      if (local(late) !== `${day} 23:30`) bad.push(`23:30 ${day}: ${local(late)}`);
    }
    assert.deepEqual(bad.slice(0, 5), []);
  });

  test('day counts ignore the length of a day: daysBetween and addDays over every day of 2026', () => {
    const bad = [];
    const days = daysOf(2026);
    for (const day of days) {
      for (const k of [1, 2, 7, 30, -1, -7, -30]) {
        const to = addDays(day, k);
        if (daysBetween(day, to) !== k) bad.push(`${day} + ${k}: ${daysBetween(day, to)}`);
        if (dayNumber(to) - dayNumber(day) !== k) bad.push(`dayNumber ${day} + ${k}`);
      }
    }
    assert.deepEqual(bad.slice(0, 5), []);
    // the day after a 23- or 25-hour day is still one day away
    for (const t of transitions) {
      assert.equal(daysBetween(addDays(t, -1), t), 1, t);
      assert.equal(daysBetween(t, addDays(t, 1)), 1, t);
      assert.equal(daysBetween(addDays(t, -1), addDays(t, 1)), 2, t);
    }
  });

  test('eventEndInstant: the end time, the start, or the end of the date, in local time', () => {
    const day = '2026-12-19';
    // an end time is that time on the date; an end alone ends there; a start alone ends at the start
    assert.equal(local(eventEndInstant(day, '18:00', '19:30')), `${day} 19:30`);
    assert.equal(local(eventEndInstant(day, '', '09:00')), `${day} 09:00`);
    assert.equal(local(eventEndInstant(day, '14:00', '')), `${day} 14:00`);
    // an end equal to the start is that instant
    assert.equal(eventEndInstant(day, '14:00', '14:00'), instantOf(day, '14:00'));
    // an end earlier than the start is the next day (an overnight event)
    assert.equal(local(eventEndInstant(day, '23:00', '01:00')), `2026-12-20 01:00`);
    assert.equal(local(eventEndInstant(day, '22:00', '21:59')), `2026-12-20 21:59`);
    assert.equal(local(eventEndInstant('2026-12-31', '23:00', '01:00')), `2027-01-01 01:00`);
    // a date alone ends at the next local midnight, never at the all-day 09:00
    assert.equal(local(eventEndInstant(day, '', '')), `2026-12-20 00:00`);
    assert.equal(eventEndInstant(day, '', ''), instantOf('2026-12-20', '00:00'));
    assert.notEqual(eventEndInstant(day, '', ''), dueInstant(day, '', '09:00'));
    // an invalid time counts as absent
    assert.equal(eventEndInstant(day, '25:00', 'nope'), eventEndInstant(day, '', ''));
  });

  test('eventEndInstant: no next day after 9999-12-31 (null), and a time on that day still ends there', () => {
    assert.equal(eventEndInstant('9999-12-31', '', ''), null);
    assert.equal(eventEndInstant('9999-12-31', '23:00', '01:00'), null);
    assert.equal(eventEndInstant('', '10:00', '11:00'), null);
    assert.equal(local(eventEndInstant('9999-12-31', '10:00', '11:00')), '9999-12-31 11:00');
  });

  test('eventEndInstant: a date alone ends where the next date begins, on every transition day', () => {
    const bad = [];
    for (const t of transitions) {
      for (const day of [addDays(t, -1), t, addDays(t, 1)]) {
        if (day === '2011-12-29' || day === '2011-12-30') continue; // Apia's missing date has its own test
        const end = eventEndInstant(day, '', '');
        if (end !== instantOf(addDays(day, 1), '00:00')) bad.push(`${day}: ${local(end)}`);
        if (!(end > instantOf(day, '00:00'))) bad.push(`${day}: end not after its own midnight`);
        if (!(eventEndInstant(day, '23:59', '') < end)) bad.push(`${day}: 23:59 not before the end of the date`);
      }
    }
    assert.deepEqual(bad.slice(0, 5), []);
  });

  test('relativeDue counts days from the local date of a time on, and next to, every transition day', () => {
    const bad = [];
    for (const t of transitions) {
      for (const day of [addDays(t, -1), t, addDays(t, 1)]) {
        for (const time of ['00:30', '12:00', '23:30']) {
          const ms = instantOf(day, time);
          const today = localDate(ms);
          if (day !== '2011-12-30' && today !== day) bad.push(`localDate of ${day} ${time} is ${today}`);
          for (let k = -3; k <= 3; k++) {
            const due = addDays(today, k);
            const want = labelFor(oracleDay(due) - oracleDay(today));
            if (relativeDue(due, today) !== want) bad.push(`${day} ${time} due ${due}: ${relativeDue(due, today)} vs ${want}`);
          }
        }
      }
    }
    assert.deepEqual(bad.slice(0, 5), []);
  });
}

// ---- one describe per zone ------------------------------------------------------------------------------------------------

const zone = (tz) => ZONES.find((z) => z.tz === tz);

describe('New York', () => {
  before(zoneHook(zone('America/New_York')));

  test('spring forward: 02:30 on 2026-03-08 does not exist and moves to 03:30 EDT', () => {
    const ms = instantOf('2026-03-08', '02:30');
    assert.equal(ms, Date.UTC(2026, 2, 8, 7, 30));
    assert.equal(localTime(ms), '03:30');
    assert.equal(localDate(ms), '2026-03-08');
    assert.equal(instantOf('2026-03-08', '01:59'), Date.UTC(2026, 2, 8, 6, 59));
    assert.equal(instantOf('2026-03-08', '03:00'), Date.UTC(2026, 2, 8, 7, 0));
  });

  test('fall back: 01:30 on 2026-11-01 happens twice and the earlier one is taken', () => {
    assert.equal(instantOf('2026-11-01', '01:30'), Date.UTC(2026, 10, 1, 5, 30));
    assert.equal(instantOf('2026-11-01', '02:00'), Date.UTC(2026, 10, 1, 7, 0));
  });

  test('"1 day before" is the day before at the same wall-clock time, across both transitions', () => {
    const spring = reminderInstant('2026-03-08', '', 1440, '09:00');
    assert.equal(spring, Date.UTC(2026, 2, 7, 14));
    assert.equal(local(spring), '2026-03-07 09:00');
    const fall = reminderInstant('2026-11-01', '', 1440);
    assert.equal(fall, Date.UTC(2026, 9, 31, 13));
    assert.equal(local(fall), '2026-10-31 09:00');
    // 7 days before 2026-03-10 09:00 EDT is 2026-03-03 09:00 EST
    const week = reminderInstant('2026-03-10', '', 10080);
    assert.equal(week, Date.UTC(2026, 2, 3, 14));
    assert.equal(local(week), '2026-03-03 09:00');
  });

  test('an hour or a minute of lead is elapsed time', () => {
    const hour = reminderInstant('2026-03-08', '03:30', 60);
    assert.equal(hour, Date.UTC(2026, 2, 8, 6, 30));
    assert.equal(local(hour), '2026-03-08 01:30');
    assert.equal(reminderInstant('2026-03-08', '03:30', 0), Date.UTC(2026, 2, 8, 7, 30));
    assert.equal(reminderInstant('2026-03-08', '03:30', 1), Date.UTC(2026, 2, 8, 7, 29));
    // a day and an hour: the day before at 03:30, then one real hour earlier
    assert.equal(reminderInstant('2026-03-09', '03:30', 1440 + 60), Date.UTC(2026, 2, 8, 6, 30));
    // 0 minutes with an all-day due is the all-day time itself
    assert.equal(reminderInstant('2026-03-09', '', 0, '08:15'), Date.UTC(2026, 2, 9, 12, 15));
  });

  test('dueInstant: a date-only due uses the all-day time, a due time wins, an invalid time counts as date-only', () => {
    assert.equal(dueInstant('2026-03-09', '', '08:15'), Date.UTC(2026, 2, 9, 12, 15));
    assert.equal(dueInstant('2026-03-09', '14:00', '08:15'), Date.UTC(2026, 2, 9, 18, 0));
    assert.equal(dueInstant('2026-03-09', 'nope', '08:15'), Date.UTC(2026, 2, 9, 12, 15));
    assert.equal(dueInstant('2026-03-09', undefined, 'nope'), Date.UTC(2026, 2, 9, 13, 0));
    assert.equal(dueInstant('2026-01-15', '', undefined), Date.UTC(2026, 0, 15, 14, 0));
    assert.equal(dueInstant('', '14:00', '08:15'), null);
  });

  test('the end of a date is the start of the next one', () => {
    assert.equal(instantOf(addDays('2026-03-07', 1), '00:00'), Date.UTC(2026, 2, 8, 5, 0));
    assert.equal(instantOf(addDays('2026-03-08', 1), '00:00') - instantOf('2026-03-08', '00:00'), 23 * 3600000);
    assert.equal(instantOf(addDays('2026-11-01', 1), '00:00') - instantOf('2026-11-01', '00:00'), 25 * 3600000);
  });

  test('eventEndInstant: an end in the spring-forward gap moves to 03:30; the overlap takes the earlier 01:30', () => {
    assert.equal(local(eventEndInstant('2026-03-08', '', '02:30')), '2026-03-08 03:30');
    assert.equal(eventEndInstant('2026-03-08', '', '02:30'), Date.UTC(2026, 2, 8, 7, 30));
    assert.equal(eventEndInstant('2026-03-08', '02:30', ''), Date.UTC(2026, 2, 8, 7, 30));
    assert.equal(eventEndInstant('2026-11-01', '', '01:30'), Date.UTC(2026, 10, 1, 5, 30));
    // overnight across the spring-forward night: 23:00 on the 7th to 01:00 on the 8th (EST, it exists)
    assert.equal(eventEndInstant('2026-03-07', '23:00', '01:00'), Date.UTC(2026, 2, 8, 6, 0));
    // the end of the 23-hour and the 25-hour day
    assert.equal(eventEndInstant('2026-03-08', '', ''), Date.UTC(2026, 2, 9, 4, 0));
    assert.equal(eventEndInstant('2026-11-01', '', ''), Date.UTC(2026, 10, 2, 5, 0));
  });

  test('a year below 100 stays itself', () => {
    const ms = instantOf('0050-06-15', '12:00');
    assert.equal(localDate(ms), '0050-06-15');
    assert.equal(localTime(ms), '12:00');
  });

  commonTests(zone('America/New_York'));
});

describe('London', () => {
  before(zoneHook(zone('Europe/London')));

  test('spring forward: 01:30 on 2026-03-29 does not exist and moves to 02:30 BST', () => {
    const ms = instantOf('2026-03-29', '01:30');
    assert.equal(ms, Date.UTC(2026, 2, 29, 1, 30));
    assert.equal(local(ms), '2026-03-29 02:30');
  });

  test('fall back: 01:30 on 2026-10-25 happens twice and the earlier one (BST) is taken', () => {
    assert.equal(instantOf('2026-10-25', '01:30'), Date.UTC(2026, 9, 25, 0, 30));
    assert.equal(instantOf('2026-10-25', '02:00'), Date.UTC(2026, 9, 25, 2, 0));
  });

  test('"1 day before" 2026-03-29 at 09:00 is 2026-03-28 09:00, and across the spring day too', () => {
    const before1 = reminderInstant('2026-03-29', '', 1440, '09:00');
    assert.equal(before1, Date.UTC(2026, 2, 28, 9));
    assert.equal(local(before1), '2026-03-28 09:00');
    // from the day after the transition, the previous day is the 23-hour one: same wall-clock time
    const after = reminderInstant('2026-03-30', '', 1440, '09:00');
    assert.equal(after, Date.UTC(2026, 2, 29, 8));
    assert.equal(local(after), '2026-03-29 09:00');
    const fall = reminderInstant('2026-10-26', '', 1440, '09:00');
    assert.equal(local(fall), '2026-10-25 09:00');
    assert.equal(fall, Date.UTC(2026, 9, 25, 9));
  });

  test('an hour of lead is elapsed time', () => {
    assert.equal(reminderInstant('2026-03-29', '02:30', 60), Date.UTC(2026, 2, 29, 0, 30));
    assert.equal(local(reminderInstant('2026-03-29', '02:30', 60)), '2026-03-29 00:30');
  });

  commonTests(zone('Europe/London'));
});

describe('Santiago', () => {
  before(zoneHook(zone('America/Santiago')));

  test('a midnight that does not exist (2026-09-06) is 01:00 on the same date', () => {
    const ms = instantOf('2026-09-06', '00:00');
    assert.equal(local(ms), '2026-09-06 01:00');
    assert.equal(localDate(ms), '2026-09-06');
    assert.equal(instantOf('2026-09-06', '00:59'), ms + 59 * 60000);
  });

  test('a midnight that happens twice (2026-04-05) takes the earlier instant, and 23:30 on 2026-04-04 too', () => {
    assert.equal(instantOf('2026-04-04', '23:30'), Date.UTC(2026, 3, 5, 2, 30));
    assert.equal(local(instantOf('2026-04-05', '00:00')), '2026-04-05 00:00');
    assert.equal(localDate(instantOf('2026-04-05', '00:30')), '2026-04-05');
  });

  test('"1 day before" a due on the day after the midnight gap keeps the wall-clock time', () => {
    assert.equal(local(reminderInstant('2026-09-07', '', 1440, '00:00')), '2026-09-06 01:00');
    assert.equal(local(reminderInstant('2026-09-07', '', 1440, '09:00')), '2026-09-06 09:00');
  });

  test('eventEndInstant: a date that ends at a midnight that does not exist ends at 01:00 of the next date', () => {
    const end = eventEndInstant('2026-09-05', '', '');
    assert.equal(local(end), '2026-09-06 01:00');
    assert.equal(end, instantOf('2026-09-06', '00:00'));
    // an overnight event ending at that missing 00:30 also moves forward
    assert.equal(local(eventEndInstant('2026-09-05', '23:00', '00:30')), '2026-09-06 01:30');
  });

  commonTests(zone('America/Santiago'));
});

describe('Lord Howe', () => {
  before(zoneHook(zone('Australia/Lord_Howe')));

  test('a 30-minute shift: 02:15 on 2026-10-04 does not exist and moves to 02:45', () => {
    const ms = instantOf('2026-10-04', '02:15');
    assert.equal(local(ms), '2026-10-04 02:45');
    // 02:00 standard time (the first nonexistent minute) is 02:30 daylight time, one real minute after 01:59
    assert.equal(local(instantOf('2026-10-04', '02:00')), '2026-10-04 02:30');
    assert.equal(instantOf('2026-10-04', '02:00'), instantOf('2026-10-04', '01:59') + 60000);
  });

  test('the half-hour overlap on 2026-04-05: 01:45 is taken once, the earlier time', () => {
    assert.equal(instantOf('2026-04-05', '01:45'), Date.UTC(2026, 3, 4, 14, 45));
  });

  commonTests(zone('Australia/Lord_Howe'));
});

describe('Kolkata', () => {
  before(zoneHook(zone('Asia/Kolkata')));

  test('a half-hour offset and no transitions', () => {
    assert.equal(instantOf('2026-06-15', '12:00'), Date.UTC(2026, 5, 15, 6, 30));
    assert.equal(local(Date.UTC(2026, 5, 15, 6, 30)), '2026-06-15 12:00');
    assert.equal(local(Date.UTC(2026, 5, 15, 18, 29)), '2026-06-15 23:59');
    assert.equal(local(Date.UTC(2026, 5, 15, 18, 30)), '2026-06-16 00:00');
    assert.equal(reminderInstant('2026-06-15', '', 1440), Date.UTC(2026, 5, 14, 3, 30));
  });

  commonTests(zone('Asia/Kolkata'));
});

describe('Apia', () => {
  before(zoneHook(zone('Pacific/Apia')));

  test('2011-12-30 never happened: the day count still goes 29, 30, 31', () => {
    assert.equal(daysBetween('2011-12-29', '2011-12-31'), 2);
    assert.equal(addDays('2011-12-29', 2), '2011-12-31');
    assert.equal(relativeDue('2011-12-31', '2011-12-29'), 'due in 2 days');
  });

  test('no instant stepped hourly through December 2011 has the local date 2011-12-30', () => {
    const seen = new Set();
    for (let t = Date.UTC(2011, 11, 1); t < Date.UTC(2012, 0, 1); t += 3600000) seen.add(localDate(t));
    assert.equal(seen.has('2011-12-30'), false);
    assert.equal(seen.has('2011-12-29'), true);
    assert.equal(seen.has('2011-12-31'), true);
  });

  test('a time on the missing date follows the gap rule: noon on 2011-12-30 is noon on 2011-12-31', () => {
    assert.equal(local(instantOf('2011-12-30', '12:00')), '2011-12-31 12:00');
    assert.equal(instantOf('2011-12-30', '12:00'), instantOf('2011-12-31', '12:00'));
  });

  commonTests(zone('Pacific/Apia'));
});

describe('UTC', () => {
  before(zoneHook(zone('UTC')));

  test('instants and local parts are the same thing', () => {
    assert.equal(instantOf('2026-03-08', '02:30'), Date.UTC(2026, 2, 8, 2, 30));
    assert.equal(local(Date.UTC(2026, 11, 13, 23, 59, 59)), '2026-12-13 23:59');
    assert.equal(reminderInstant('2026-03-08', '', 1440, '09:00'), Date.UTC(2026, 2, 7, 9));
    assert.equal(reminderInstant('2026-03-08', '10:30', 90), Date.UTC(2026, 2, 8, 9, 0));
    assert.equal(reminderInstant('2026-03-08', '10:30', 1440 + 90), Date.UTC(2026, 2, 7, 9, 0));
  });

  commonTests(zone('UTC'));
});
