// What the reminder server holds of each device's schedule (v1.8.1, item 1): server/lib/schedules.mjs, without a server.
// Every clock is injected: nothing here waits.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  DAY,
  MAX_PER_DEVICE,
  MAX_REMINDERS,
  MINUTE,
  cleanTitle,
  createSchedules,
  isFireTime,
  parseReminders,
} from '../../server/lib/schedules.mjs';

const T0 = Date.UTC(2026, 11, 26, 12);
const HOUR = 60 * MINUTE;
const DEV = 'a'.repeat(16);
const OTHER = 'b'.repeat(16);

const OK = { ok: true, retry: false, reason: null, status: 200, retryAfter: null };
const BUSY = { ok: false, retry: true, reason: 'busy', status: 429, retryAfter: null };
const REFUSED = { ok: false, retry: false, reason: 'rejected', status: 403, retryAfter: null };

function make({ saved, max, start = T0 } = {}) {
  const c = { t: start, now: () => c.t };
  const changes = [];
  const schedules = createSchedules({ saved, now: c.now, max, onChange: () => changes.push(1) });
  return { c, changes, schedules };
}

const reminder = (rid, fireAt, title) => (title === undefined ? { rid, fireAt } : { rid, fireAt, title });
const parse = (reminders, now = T0) => parseReminders({ reminders }, now);
const entry = (schedules, id = DEV) => schedules.snapshot().find((s) => s.id === id);
const rids = (schedules, id = DEV) => entry(schedules, id)?.reminders.map((r) => r.rid) ?? [];

/** The one title of `text`, as parseReminders keeps it (undefined: none). */
function titleOf(text) {
  const out = parse([{ rid: 'r', fireAt: T0, title: text }]);
  assert.ok(Array.isArray(out), String(out));
  return out[0].title;
}

describe('titles', () => {
  test('emoji, a joined emoji and right-to-left marks stay', () => {
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
    const hebrew = '\u05E9\u05DC\u05D5\u05DD \u200F\u202Babc\u202C';
    assert.equal(titleOf('Buy milk \u{1F95B}'), 'Buy milk \u{1F95B}');
    assert.equal(titleOf(family), family);
    assert.equal(titleOf(hebrew), hebrew);
  });

  test('each run of control characters and line separators is one space', () => {
    assert.equal(titleOf('a\r\nb'), 'a b');
    assert.equal(titleOf('a\u0000\u0001\u001Fb'), 'a b');
    assert.equal(titleOf('a\u007Fb'), 'a b');
    assert.equal(titleOf('a\u0080\u0085\u009Fb'), 'a b');
    assert.equal(titleOf('a\u2028b\u2029c'), 'a b c');
    assert.equal(titleOf('a\t\n\u2028 \u0007b'), 'a   b');
    assert.equal(titleOf('  \n padded \n  '), 'padded');
  });

  test('a lone surrogate becomes the replacement character', () => {
    assert.equal(titleOf('a\uD800b'), 'a\uFFFDb');
    assert.equal(titleOf('\uDC00'), '\uFFFD');
  });

  test('120 code points stay, the 121st is cut, and a surrogate pair is never split', () => {
    const emoji = '\u{1F600}';
    assert.equal(titleOf(emoji.repeat(120)), emoji.repeat(120));
    assert.equal(titleOf(emoji.repeat(121)), emoji.repeat(120));
    assert.equal(titleOf(`a${emoji.repeat(120)}`), `a${emoji.repeat(119)}`);
    assert.equal(titleOf(`${'x'.repeat(119)} y`), 'x'.repeat(119), 'trimmed again after the cut');
  });

  test('nothing left means no title, and cleaning a clean title changes nothing', () => {
    for (const text of ['', '   ', '\n\r\t', '\u0000\u2029', ' \u0085 ']) {
      assert.equal(titleOf(text), undefined, JSON.stringify(text));
      assert.ok(!Object.hasOwn(parse([{ rid: 'r', fireAt: T0, title: text }])[0], 'title'));
    }
    for (const text of ['a\r\nb', `${'x'.repeat(119)} y`, 'a\uD800b', '\u{1F600}'.repeat(130)]) {
      assert.equal(cleanTitle(cleanTitle(text)), cleanTitle(text), JSON.stringify(text));
    }
  });
});

describe('parseReminders', () => {
  test('rid: 1 to 40 of A-Z a-z 0-9 _ -, unique in the array; __proto__ is one like any other', () => {
    for (const rid of ['a', 'z'.repeat(40), '__proto__', 'constructor', '-_-']) {
      assert.deepEqual(parse([reminder(rid, T0)]), [{ rid, fireAt: T0 }], rid);
    }
    for (const rid of ['', 'z'.repeat(41), 'a b', 'a.b', 'a/b', '\u00E9', 'a\n', 7, null, undefined, ['a']]) {
      assert.equal(parse([{ rid, fireAt: T0 }]), 'bad schedule', String(rid));
    }
    assert.equal(parse([{ fireAt: T0 }]), 'bad schedule');
    assert.equal(parse([reminder('a', T0), reminder('b', T0), reminder('a', T0 + MINUTE)]), 'bad schedule');
    assert.equal(parse([reminder('__proto__', T0), reminder('__proto__', T0)]), 'bad schedule');
  });

  test('fireAt: a safe integer from 0 to 400 days ahead', () => {
    const limit = T0 + 400 * DAY;
    for (const fireAt of [0, 1, limit]) assert.ok(Array.isArray(parse([reminder('a', fireAt)])), String(fireAt));
    for (const fireAt of [limit + 1, -1, T0 + 0.5, String(T0), null, undefined, NaN, Infinity, 2 ** 53, true]) {
      assert.equal(parse([{ rid: 'a', fireAt }]), 'bad schedule', String(fireAt));
    }
    assert.equal(parse([{ rid: 'a' }]), 'bad schedule');
  });

  test('the fire time is rounded up to a whole minute', () => {
    assert.equal(parse([reminder('a', T0)])[0].fireAt, T0);
    assert.equal(parse([reminder('a', T0 + 1)])[0].fireAt, T0 + MINUTE);
    assert.equal(parse([reminder('a', T0 - 1)])[0].fireAt, T0);
    assert.equal(parse([reminder('a', T0 + MINUTE - 1)])[0].fireAt, T0 + MINUTE);
    assert.ok(isFireTime(T0) && !isFireTime(T0 + 1) && !isFireTime(-MINUTE));
  });

  test('a title is absent or a string', () => {
    for (const title of [null, 1, {}, [], false]) assert.equal(parse([{ rid: 'a', fireAt: T0, title }]), 'bad schedule', String(title));
  });

  test('1,000 reminders pass, 1,001 are refused with their own text', () => {
    const list = (n) => Array.from({ length: n }, (_, i) => reminder(`r${i}`, T0));
    assert.equal(MAX_PER_DEVICE, 1000);
    assert.equal(parse(list(1000)).length, 1000);
    assert.equal(parse(list(1001)), 'at most 1000 reminders');
  });

  test('an object with its own array of plain objects, and nothing else', () => {
    for (const object of [null, 7, 'x', [], {}, { reminders: null }, { reminders: {} }, { reminders: 'a' }]) {
      assert.equal(parseReminders(object, T0), 'bad schedule', JSON.stringify(object));
    }
    assert.equal(parseReminders(Object.create({ reminders: [] }), T0), 'bad schedule', 'inherited');
    for (const item of [null, 1, 'x', []]) assert.equal(parse([item]), 'bad schedule', JSON.stringify(item));
    assert.deepEqual(parse([]), []);
  });

  test('only rid, fireAt and title are read, each as its own', () => {
    const [out] = parse([{ rid: 'a', fireAt: T0, extra: 1, __proto__x: 2 }]);
    assert.deepEqual(out, { rid: 'a', fireAt: T0 });
    const inherited = Object.create({ title: 'no' });
    Object.assign(inherited, { rid: 'b', fireAt: T0 });
    assert.deepEqual(parse([inherited]), [{ rid: 'b', fireAt: T0 }]);
    assert.equal(parse([Object.create({ rid: 'c', fireAt: T0 })]), 'bad schedule');
  });
});

describe('replace', () => {
  const at = (minutes) => T0 + minutes * MINUTE;
  // What is claimed and then answered: the batch of `fireAt`.
  const send = (schedules, fireAt, result = OK, id = DEV) => {
    assert.ok(schedules.claim(id, fireAt));
    schedules.finish(id, fireAt, result);
  };

  test('the reminders become the device\'s, held apart from the others', () => {
    const { schedules, changes } = make();
    assert.equal(schedules.replace(DEV, [reminder('a', at(1), 'one'), reminder('b', at(2))]), true);
    assert.equal(schedules.replace(OTHER, [reminder('a', at(3))]), true);
    assert.deepEqual(rids(schedules), ['a', 'b']);
    assert.equal(schedules.status(DEV).count, 2);
    assert.equal(schedules.status(OTHER).count, 1);
    assert.equal(changes.length, 2);
    schedules.replace(DEV, []);
    assert.deepEqual(rids(schedules), []);
    assert.equal(schedules.status(OTHER).count, 1);
  });

  test('a passed reminder the server does not hold is left out; a held one stays with its new title', () => {
    const { c, schedules } = make();
    schedules.replace(DEV, [reminder('held', at(1), 'old')]);
    c.t = at(5);
    schedules.replace(DEV, [reminder('held', at(1), 'new'), reminder('late', at(4)), reminder('now', at(5)), reminder('next', at(6))]);
    assert.deepEqual(entry(schedules).reminders, [reminder('held', at(1), 'new'), reminder('next', at(6))]);
  });

  test('a held one with another, passed fire time is left out', () => {
    const { c, schedules } = make();
    schedules.replace(DEV, [reminder('a', at(10))]);
    c.t = at(5);
    schedules.replace(DEV, [reminder('a', at(2))]);
    assert.deepEqual(rids(schedules), []);
  });

  test('a waiting batch keeps its tries, loses what was removed and ends with its last reminder', () => {
    const { c, schedules } = make();
    schedules.replace(DEV, [reminder('a', at(1)), reminder('b', at(1))]);
    c.t = at(1);
    send(schedules, at(1), BUSY);
    assert.equal(entry(schedules).batches[0].tries, 1);
    schedules.replace(DEV, [reminder('a', at(1), 'renamed')]);
    assert.deepEqual(entry(schedules).reminders, [reminder('a', at(1), 'renamed')]);
    assert.equal(entry(schedules).batches[0].tries, 1);
    schedules.replace(DEV, []);
    assert.deepEqual(entry(schedules).batches, [], 'an empty schedule cancels a retry');
  });

  test('the clock set back 1 h: what was sent does not come back, what is held stays', () => {
    const { c, schedules } = make();
    schedules.replace(DEV, [reminder('sent', at(1)), reminder('held', at(2))]);
    c.t = at(1);
    send(schedules, at(1));
    c.t = at(1) - HOUR;
    schedules.replace(DEV, [reminder('sent', at(1)), reminder('held', at(2)), reminder('again', at(1))]);
    assert.deepEqual(rids(schedules), ['held']);
  });

  test('firedTo stays the latest fire time claimed: the retry of an earlier batch does not lower it', () => {
    const { c, schedules } = make();
    schedules.replace(DEV, [reminder('x', at(1)), reminder('y', at(2))]);
    c.t = at(1);
    send(schedules, at(1), BUSY);
    c.t = at(2);
    send(schedules, at(2));
    c.t = at(3);
    send(schedules, at(1));
    // The clock set back to before 'y' was due: it was sent, so it is not taken again.
    c.t = at(1) + 1;
    schedules.replace(DEV, [reminder('y', at(2))]);
    assert.equal(schedules.status(DEV).count, 0);
  });

  test('firedTo counts up to 24 h ahead, and not 1 ms further', () => {
    for (const [back, kept] of [
      [DAY, []],
      [DAY + 1, ['new']],
    ]) {
      const { c, schedules } = make();
      schedules.replace(DEV, [reminder('a', at(1))]);
      c.t = at(1);
      send(schedules, at(1));
      c.t = at(1) - back;
      schedules.replace(DEV, [reminder('new', at(1))]);
      assert.deepEqual(rids(schedules), kept, `set back ${back} ms`);
    }
  });

  test('a new reminder never joins a batch that is being sent', () => {
    const { c, schedules } = make();
    schedules.replace(DEV, [reminder('a', at(1))]);
    c.t = at(1);
    schedules.claim(DEV, at(1));
    // The clock set back more than a day: the fire time has not passed for this clock any more.
    c.t = at(1) - 2 * DAY;
    schedules.replace(DEV, [reminder('a', at(1)), reminder('b', at(1))]);
    assert.deepEqual(rids(schedules), ['a']);
  });

  test('the cap: a longer schedule that would pass it is refused whole, an equal one passes', () => {
    const list = (n, fireAt = T0 + DAY) => Array.from({ length: n }, (_, i) => reminder(`r${i}`, fireAt));
    const { schedules, changes } = make({ max: 5 });
    assert.equal(schedules.replace(DEV, list(3)), true);
    assert.equal(schedules.replace(OTHER, list(2)), true);
    const before = schedules.snapshot();
    assert.equal(schedules.replace(OTHER, list(3)), false);
    assert.equal(schedules.replace('c'.repeat(16), list(1)), false);
    assert.deepEqual(schedules.snapshot(), before, 'nothing changed, and no entry was made');
    assert.equal(changes.length, 2);
    assert.equal(schedules.replace(DEV, list(3, T0 + 2 * DAY)), true, 'an equal one');
    assert.equal(schedules.replace(DEV, list(2)), true);
    assert.equal(schedules.replace(OTHER, list(3)), true);
    assert.equal(MAX_REMINDERS, 50_000);
  });

  test('over the cap already (a saved state), a schedule that is no longer still passes', () => {
    const list = (n, fireAt) => Array.from({ length: n }, (_, i) => reminder(`r${i}`, fireAt));
    const full = make();
    full.schedules.replace(DEV, list(3, T0 + DAY));
    const { schedules } = make({ saved: full.schedules.snapshot(), max: 2 });
    assert.equal(schedules.replace(DEV, list(3, T0 + 2 * DAY)), true);
    assert.equal(schedules.replace(DEV, list(2, T0 + 2 * DAY)), true);
    assert.equal(schedules.replace(DEV, list(3, T0 + 2 * DAY)), false);
  });

  test('drop leaves nothing of a device', () => {
    const { schedules, changes } = make();
    schedules.replace(DEV, [reminder('secretrid', T0 + DAY, 'secret title')]);
    schedules.replace(OTHER, [reminder('b', T0 + DAY)]);
    assert.equal(schedules.drop(DEV), true);
    const text = JSON.stringify(schedules.snapshot());
    assert.ok(!text.includes(DEV) && !text.includes('secret'));
    assert.equal(schedules.drop(DEV), false);
    assert.equal(changes.length, 3);
  });
});

describe('claim, unclaim and finish', () => {
  const at1 = T0 + MINUTE;
  const at2 = T0 + 2 * MINUTE;
  const ready = () => {
    const made = make();
    made.schedules.replace(DEV, [reminder('a', at1, 'one'), reminder('b', at1), reminder('c', at2)]);
    made.c.t = at2;
    return made;
  };

  test('due lists each batch whose fire time is now or earlier, grouped by fire time', () => {
    const { schedules } = ready();
    assert.deepEqual(schedules.due(at1 - 1), []);
    assert.deepEqual(schedules.due(at1), [
      { id: DEV, fireAt: at1, reminders: [reminder('a', at1, 'one'), reminder('b', at1)], tries: 0, nextAt: null, sending: false, used: 0 },
    ]);
    assert.equal(schedules.due(at2).length, 2);
    assert.equal(schedules.nextFire(T0), at1);
    assert.equal(schedules.nextFire(at1), at2);
    assert.equal(schedules.nextFire(at2), null);
  });

  test('a claim marks the batch, charges its first try only, and returns what to send', () => {
    const { schedules, changes } = ready();
    assert.deepEqual(schedules.claim(DEV, at1), {
      id: DEV,
      fireAt: at1,
      tries: 1,
      first: true,
      reminders: [reminder('a', at1, 'one'), reminder('b', at1)],
    });
    const after = entry(schedules);
    assert.deepEqual(after.batches, [{ fireAt: at1, tries: 1, nextAt: at2, sending: true }]);
    assert.equal(after.firedTo, at1);
    assert.equal(after.lastFire, at1);
    assert.equal(after.sentAt, at2);
    assert.equal(schedules.used(DEV), 1);
    assert.equal(changes.length, 2);
    assert.equal(schedules.claim(DEV, at1), null, 'being sent already');
    assert.equal(schedules.claim(DEV, at2 + MINUTE), null, 'nothing there');
    assert.equal(schedules.claim(OTHER, at1), null);
    schedules.finish(DEV, at1, BUSY);
    assert.equal(schedules.claim(DEV, at1).first, false);
    assert.equal(schedules.used(DEV), 1);
  });

  test('unclaim leaves the snapshot as it was before the claim, on a first try and on a later one', () => {
    const { c, schedules } = ready();
    const fresh = schedules.snapshot();
    schedules.claim(DEV, at1);
    assert.equal(schedules.unclaim(DEV, at1), true);
    assert.deepEqual(schedules.snapshot(), fresh);
    assert.equal(schedules.used(DEV), 0);
    assert.equal(schedules.unclaim(DEV, at1), false, 'only once');

    schedules.claim(DEV, at1);
    schedules.finish(DEV, at1, BUSY);
    c.t += HOUR;
    const waiting = schedules.snapshot();
    schedules.claim(DEV, at1);
    assert.equal(schedules.unclaim(DEV, at2), false, 'not that batch');
    assert.equal(schedules.unclaim(DEV, at1), true);
    assert.deepEqual(schedules.snapshot(), waiting);
  });

  test('unclaim after a claim on a new day brings the old day\'s counts back', () => {
    const { c, schedules } = ready();
    schedules.claim(DEV, at1);
    schedules.finish(DEV, at1, OK);
    c.t += DAY;
    const before = schedules.snapshot();
    schedules.claim(DEV, at2);
    schedules.unclaim(DEV, at2);
    assert.deepEqual(schedules.snapshot(), before);
  });

  test('accepted: the batch and its reminders end, sent counts, the error is cleared', () => {
    const { schedules } = ready();
    schedules.claim(DEV, at2);
    schedules.finish(DEV, at2, BUSY);
    assert.deepEqual(schedules.status(DEV).lastError, { at: at2, reason: 'busy', status: 429 });
    schedules.claim(DEV, at1);
    schedules.finish(DEV, at1, OK);
    assert.deepEqual(rids(schedules), ['c']);
    assert.equal(entry(schedules).batches.length, 1);
    assert.deepEqual(schedules.status(DEV), { count: 1, sent: 1, dropped: { limit: 0, late: 0, failed: 0 }, lastError: null });
    assert.ok(!JSON.stringify(schedules.snapshot()).includes('one'), 'its titles are gone');
  });

  test('permanent: the batch ends as failed, with the error', () => {
    const { schedules } = ready();
    schedules.claim(DEV, at1);
    schedules.finish(DEV, at1, REFUSED);
    assert.deepEqual(rids(schedules), ['c']);
    assert.deepEqual(schedules.status(DEV), {
      count: 1,
      sent: 0,
      dropped: { limit: 0, late: 0, failed: 1 },
      lastError: { at: at2, reason: 'rejected', status: 403 },
    });
  });

  test('transient: the waits are 1, 5, 30 and 120 min, and the fifth try is the last', () => {
    const { c, schedules } = ready();
    const waits = [MINUTE, 5 * MINUTE, 30 * MINUTE, 120 * MINUTE];
    for (const [i, wait] of waits.entries()) {
      schedules.claim(DEV, at1);
      schedules.finish(DEV, at1, BUSY);
      assert.deepEqual(entry(schedules).batches, [{ fireAt: at1, tries: i + 1, nextAt: c.t + wait, sending: false }]);
      assert.deepEqual(rids(schedules), ['a', 'b', 'c']);
      assert.equal(schedules.status(DEV).dropped.failed, 0);
      c.t += wait;
    }
    schedules.claim(DEV, at1);
    schedules.finish(DEV, at1, BUSY);
    assert.deepEqual(rids(schedules), ['c']);
    assert.equal(schedules.status(DEV).dropped.failed, 1);
  });

  test('Retry-After counts when it is longer, up to 2 h, and only in whole seconds', () => {
    for (const [retryAfter, wait] of [
      [30, MINUTE],
      [61, 61_000],
      [7200, 120 * MINUTE],
      [90_000, 120 * MINUTE],
      [90.5, MINUTE],
      [-1, MINUTE],
      [null, MINUTE],
      [undefined, MINUTE],
    ]) {
      const { c, schedules } = ready();
      schedules.claim(DEV, at1);
      schedules.finish(DEV, at1, { ...BUSY, retryAfter });
      assert.equal(entry(schedules).batches[0].nextAt - c.t, wait, String(retryAfter));
    }
  });

  test('a status that is no HTTP status is null, and an unknown reason is "rejected"', () => {
    const { schedules } = ready();
    schedules.claim(DEV, at1);
    schedules.finish(DEV, at1, { ok: false, retry: false, reason: 'what', status: 700 });
    assert.deepEqual(schedules.status(DEV).lastError, { at: at2, reason: 'rejected', status: null });
  });

  test('a batch removed while its POST is open: nothing comes back', () => {
    for (const result of [OK, BUSY, REFUSED]) {
      const { schedules } = ready();
      schedules.claim(DEV, at1);
      schedules.replace(DEV, [reminder('c', at2)]);
      schedules.finish(DEV, at1, result);
      assert.deepEqual(rids(schedules), ['c']);
      assert.deepEqual(entry(schedules).batches, []);
      assert.equal(schedules.status(DEV).sent, result.ok ? 1 : 0);
      assert.equal(schedules.status(DEV).dropped.failed, result === REFUSED ? 1 : 0);
    }
    const { schedules } = ready();
    schedules.claim(DEV, at1);
    schedules.drop(DEV);
    schedules.finish(DEV, at1, OK);
    assert.deepEqual(schedules.snapshot(), []);
  });

  test('a sending batch is never dropped; another one is, for late and for limit, without raising firedTo', () => {
    const { schedules } = ready();
    schedules.claim(DEV, at1);
    assert.equal(schedules.dropBatch(DEV, at1, 'late'), false);
    assert.equal(schedules.dropBatch(DEV, at2, 'late'), true);
    assert.deepEqual(rids(schedules), ['a', 'b']);
    assert.equal(entry(schedules).firedTo, at1);
    assert.equal(entry(schedules).lastFire, at2);
    assert.equal(schedules.dropBatch(DEV, at2, 'late'), false, 'gone already');
    schedules.finish(DEV, at1, BUSY);
    assert.equal(schedules.dropBatch(DEV, at1, 'limit'), true);
    assert.deepEqual(entry(schedules).batches, []);
    assert.deepEqual(schedules.status(DEV).dropped, { limit: 1, late: 1, failed: 0 });
    assert.throws(() => schedules.dropBatch(DEV, at1, 'other'), TypeError);
  });

  test('forgetAhead clears a firedTo more than a day ahead, and no other', () => {
    const { c, schedules, changes } = ready();
    schedules.claim(DEV, at1);
    schedules.finish(DEV, at1, OK);
    const count = changes.length;
    schedules.forgetAhead(at1 - DAY);
    assert.equal(entry(schedules).firedTo, at1);
    assert.equal(changes.length, count);
    c.t = at1 - DAY - 1;
    schedules.forgetAhead(c.t);
    assert.equal(entry(schedules).firedTo, null);
    assert.equal(changes.length, count + 1);
  });

  test('a test message is charged, then counted; a device that is gone stays gone', () => {
    const { schedules, c } = make();
    schedules.charge(DEV);
    assert.equal(schedules.used(DEV), 1);
    assert.equal(entry(schedules).sentAt, c.t);
    schedules.count(DEV, REFUSED);
    assert.equal(schedules.status(DEV).dropped.failed, 1);
    assert.equal(schedules.status(DEV).lastError.status, 403);
    schedules.count(DEV, OK);
    assert.deepEqual(schedules.status(DEV), { count: 0, sent: 1, dropped: { limit: 0, late: 0, failed: 1 }, lastError: null });
    schedules.drop(DEV);
    schedules.count(DEV, OK);
    assert.deepEqual(schedules.snapshot(), []);
  });

  test('clearError forgets the error only', () => {
    const { schedules, changes } = ready();
    schedules.claim(DEV, at1);
    schedules.finish(DEV, at1, REFUSED);
    const count = changes.length;
    schedules.clearError(DEV);
    assert.equal(schedules.status(DEV).lastError, null);
    assert.equal(schedules.status(DEV).dropped.failed, 1);
    schedules.clearError(DEV);
    schedules.clearError(OTHER);
    assert.equal(changes.length, count + 1);
  });

  test('counts are of one day: they start again at 00:00 UTC and not 1 ms before', () => {
    const { c, schedules } = ready();
    schedules.claim(DEV, at1);
    schedules.finish(DEV, at1, OK);
    const midnight = Date.UTC(2026, 11, 27);
    c.t = midnight - 1;
    assert.equal(schedules.used(DEV), 1);
    assert.equal(schedules.status(DEV).sent, 1);
    c.t = midnight;
    assert.equal(schedules.used(DEV), 0);
    assert.equal(schedules.status(DEV).sent, 0);
    schedules.claim(DEV, at2);
    assert.equal(schedules.used(DEV), 1);
  });
});

describe('a saved state', () => {
  const at1 = T0 - 5 * MINUTE;
  const at2 = T0 + MINUTE;
  const record = (batches) => ({
    id: DEV,
    reminders: [reminder('a', at1, 'one'), reminder('b', at2)],
    batches,
    firedTo: at1,
    lastFire: at1,
    sentAt: at1,
    today: { day: Math.floor(T0 / DAY), used: 1, sent: 0, limit: 0, late: 0, failed: 0 },
    lastError: null,
  });

  test('a batch that is waiting comes back as it was', () => {
    const saved = [record([{ fireAt: at1, tries: 2, nextAt: T0 + MINUTE, sending: false }])];
    const { schedules, changes } = make({ saved });
    assert.equal(schedules.ended, 0);
    assert.deepEqual(schedules.snapshot(), saved);
    assert.equal(changes.length, 0);
    schedules.replace(DEV, []);
    assert.equal(saved[0].reminders.length, 2, 'the caller\'s data is not touched');
  });

  test('a batch that was being sent ends as failed, stopped', () => {
    const { schedules, changes } = make({ saved: [record([{ fireAt: at1, tries: 1, nextAt: at1, sending: true }])] });
    assert.equal(schedules.ended, 1);
    assert.equal(changes.length, 0);
    assert.deepEqual(rids(schedules), ['b']);
    assert.deepEqual(entry(schedules).batches, []);
    assert.deepEqual(schedules.status(DEV), {
      count: 1,
      sent: 0,
      dropped: { limit: 0, late: 0, failed: 1 },
      lastError: { at: T0, reason: 'stopped', status: null },
    });
    assert.equal(schedules.used(DEV), 1, 'it stays charged');
  });
});

describe('expires', () => {
  const device = (created, lastSync) => ({ id: DEV, created, lastSync });

  test('30 days after the last sync, or after it was made while it has none', () => {
    const { schedules } = make();
    assert.equal(schedules.expires(device(T0, null)), T0 + 30 * DAY);
    assert.equal(schedules.expires(device(T0, T0 + 1)), T0 + 30 * DAY + 1);
  });

  test('or 1 day after its latest fire time, held, claimed or dropped', () => {
    const far = T0 + 300 * DAY;
    const { c, schedules } = make();
    schedules.replace(DEV, [reminder('a', far)]);
    assert.equal(schedules.expires(device(T0, T0)), far + DAY);

    schedules.dropBatch(DEV, far, 'late');
    assert.equal(schedules.expires(device(T0, T0)), far + DAY, 'a dropped one');

    const claimed = make();
    claimed.schedules.replace(DEV, [reminder('a', far)]);
    claimed.c.t = far;
    claimed.schedules.claim(DEV, far);
    claimed.schedules.finish(DEV, far, OK);
    assert.equal(claimed.schedules.expires(device(T0, T0)), far + DAY, 'a sent one');
    c.t = far;
    assert.equal(schedules.expires(device(far, far)), far + 30 * DAY, 'the later of the two');
  });
});
