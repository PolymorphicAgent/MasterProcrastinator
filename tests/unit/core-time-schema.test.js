// tests/unit/core-time-schema.test.js (v1.2.1, the Pin of v1.2.0's progress file): src/core/schema.js and src/core/time.js were
// built in parallel on two branches that cannot import each other, so each states "a real day" and "a time of day" by itself.
// This test makes them agree: for every value, ITEM_FIELDS.due.valid(v) === (v === '' || isDate(v)), and ITEM_FIELDS.dueTime and
// ITEM_FIELDS.endTime the same with isTime. schema.js does not import time.js in this version; when it does, this test stays as
// the proof that the move changed nothing.
//
// The case lists are copied from tests/unit/time.test.js (its isDate and isTime tests) and extended with odd values. A value is
// never changed by this test: a throwing object only has to be refused, never called.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ITEM_FIELDS } from '../../src/core/schema.js';
import { isDate, isTime } from '../../src/core/time.js';

const pad = (n, width) => String(n).padStart(width, '0');

const throwing = { toString() { throw new Error('toString was called'); }, valueOf() { throw new Error('valueOf was called'); } };
const throwingProxy = new Proxy({}, { get() { throw new Error('a property was read'); } });

/** Values that are no string and no number (as time.test.js). */
const ODD_OTHER = [
  undefined, null, true, false, {}, [], ['2026-01-01'], () => '2026-01-01', Symbol('x'), 10n, new String('2026-01-01'),
  new Number(5), throwing, throwingProxy, Object.create(null), new Date(0),
];
const ODD_NUMBERS = [NaN, Infinity, -Infinity, 2 ** 53, -(2 ** 53), 1e300, -1e300];

const DATES_ACCEPTED = ['2024-02-29', '2000-02-29', '0001-01-01', '9999-12-31', '2026-12-13', '1970-01-01', '2026-04-30', '2026-01-31', '0004-02-29', '1600-02-29'];
const DATES_REFUSED = [
  '2026-02-29', '1900-02-29', '2100-02-29', '2026-13-01', '2026-00-10', '2026-1-1', '0000-01-01', '2026-01-00', '2026-01-32',
  '2026-04-31', '2026-06-31', '2026-09-31', '2026-11-31', '0100-02-29', ' 2026-01-01', '2026-01-01 ', '2026-01-01T00:00',
  '2026-01-01\n', '\n2026-01-01', '2026-01-01\r\n', '20260101', '2026/01/01', '2026-01-011', '12026-01-01', '',
  '٢٠٢٦-٠١-٠١', '２０２６-０１-０１', '2026-0¹-01',
  '+026-01-01', '-001-01-01', '2026-01-01\u0000',
];
const TIMES_ACCEPTED = ['00:00', '09:05', '12:00', '13:05', '23:59', '19:30', '00:59'];
const TIMES_REFUSED = ['24:00', '23:60', '9:05', '09:5', '09:05:00', '09-05', ' 09:05', '09:05 ', '09:05\n', '', '9', '0905', '12:0a',
  '1٢:00', '０９:０５', 'AM 09:05', '09:05 AM', '-1:00'];
const ODD_STRINGS = ['', ' ', 'x', ' 2026-01-01', '2026-01-01 ', '2026-01-01\n', '2026-01-01T00:00', '2026-1-1', '26-01-01', 'null',
  '0', '1700000000000', '2026-01-01\u0000', '24:00', '9:00', '2026-02-29', '2024-02-29', '00:00', '23:59', 'T09:00', '09:00Z'];
const ODD_VALUES = [...ODD_OTHER, 0, 1, 20260101, 900, ...ODD_NUMBERS];

const dueRule = (v) => v === '' || isDate(v);
const timeRule = (v) => v === '' || isTime(v);

function agree(values, field, rule) {
  for (const v of values) {
    const label = typeof v === 'string' ? JSON.stringify(v) : typeof v;
    assert.equal(ITEM_FIELDS[field].valid(v), rule(v), `${field}.valid(${label})`);
  }
}

describe('ITEM_FIELDS and time.js state the same rules', () => {
  test('due: valid(v) is (v === "" || isDate(v)) over the lists of time.test.js and the odd values', () => {
    agree([...DATES_ACCEPTED, ...DATES_REFUSED, ...ODD_STRINGS, ...TIMES_ACCEPTED, ...ODD_VALUES], 'due', dueRule);
    // the lists are not vacuous: both answers occur
    assert.ok(DATES_ACCEPTED.every((s) => ITEM_FIELDS.due.valid(s) === true));
    assert.ok(DATES_REFUSED.filter((s) => s !== '').every((s) => ITEM_FIELDS.due.valid(s) === false));
    assert.equal(ITEM_FIELDS.due.valid(''), true);
  });

  test('dueTime and endTime: valid(v) is (v === "" || isTime(v)) over the lists of time.test.js and the odd values', () => {
    for (const field of ['dueTime', 'endTime']) {
      agree([...TIMES_ACCEPTED, ...TIMES_REFUSED, ...ODD_STRINGS, ...DATES_ACCEPTED, ...ODD_VALUES], field, timeRule);
      assert.ok(TIMES_ACCEPTED.every((s) => ITEM_FIELDS[field].valid(s) === true), field);
      assert.ok(TIMES_REFUSED.filter((s) => s !== '').every((s) => ITEM_FIELDS[field].valid(s) === false), field);
      assert.equal(ITEM_FIELDS[field].valid(''), true, field);
    }
  });

  test('every one of the 1,440 times and the minute 60 of every hour agree', () => {
    for (let h = 0; h < 24; h++) {
      for (let m = 0; m <= 60; m++) {
        const s = `${pad(h, 2)}:${pad(m, 2)}`;
        assert.equal(ITEM_FIELDS.dueTime.valid(s), isTime(s), s);
        assert.equal(ITEM_FIELDS.endTime.valid(s), isTime(s), s);
      }
    }
    for (const s of ['24:00', '24:59', '25:00', '99:99']) assert.equal(ITEM_FIELDS.dueTime.valid(s), isTime(s), s);
  });

  test('due agrees with isDate on every month of years 0 to 10000, days 0 to 33 (the leap rule included)', () => {
    for (let y = 0; y <= 10000; y++) {
      for (let m = 0; m <= 13; m++) {
        for (let d = 0; d <= 33; d++) {
          if (m >= 1 && m <= 12 && d >= 1 && d <= 27 && y % 7 !== 0) continue; // days 1 to 27 are real in every month: sample them
          const s = `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`;
          if (ITEM_FIELDS.due.valid(s) !== isDate(s)) assert.fail(`due.valid(${s}) disagrees with isDate`);
        }
      }
    }
  });

  test('a date is no time and a time is no date, in both modules', () => {
    for (const s of DATES_ACCEPTED) {
      assert.equal(ITEM_FIELDS.dueTime.valid(s), false, s);
      assert.equal(isTime(s), false, s);
    }
    for (const s of TIMES_ACCEPTED) {
      assert.equal(ITEM_FIELDS.due.valid(s), false, s);
      assert.equal(isDate(s), false, s);
    }
  });
});
