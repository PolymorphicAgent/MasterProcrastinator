// The scheduler (v1.8.1, item 3): server/lib/scheduler.mjs on the real stores and the real file, with a fake clock and a
// fake fetch: nothing here reaches a network or waits by the clock. No routes: "mount" is startReminders on a DATA_DIR.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { parseKeys } from '../../server/lib/keys.mjs';
import { createNtfy, parseNtfy } from '../../server/lib/ntfy.mjs';
import { DAY, MINUTE, parseReminders } from '../../server/lib/schedules.mjs';
import { parseBudgets, startReminders } from '../../server/lib/scheduler.mjs';
import { openState } from '../../server/lib/statefile.mjs';
import { REPO_ROOT } from '../helpers/mpserver.js';
import { NOON, fakeTime } from './reminders.helpers.js';

const POSIX = process.platform !== 'win32';
const HOUR = 60 * MINUTE;
const A = 'topic-aaaaaaaaaaaaaaaa';
const B = 'topic-bbbbbbbbbbbbbbbb';
const C = 'topic-cccccccccccccccc';
const D = 'topic-dddddddddddddddd';
const NO_DROPS = { limit: 0, late: 0, failed: 0 };

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
/** parseKeys' Map for 'phone' or 'phone:30' (a reserved budget). A label always has the same key. */
function keysOf(...entries) {
  const parsed = parseKeys(entries.map((entry) => entry.replace(/^([^:]+)/, (label) => `${label}:${sha(label)}`)).join(','));
  assert.ok(parsed.ok, parsed.reason);
  return parsed.keys;
}

const at = (minutes) => NOON + minutes * MINUTE;
const reminder = (rid, fireAt, title) => (title === undefined ? { rid, fireAt } : { rid, fireAt, title });

/** A temporary folder, removed after the test. */
function folder(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mp-scheduler-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const fileIn = (dir) => path.join(dir, 'reminders.json');
const stateIn = (dir) => JSON.parse(fs.readFileSync(fileIn(dir), 'utf8'));

/**
 * A fetch that records { at, topic, message, respond } per call. `script` holds the next answers, one each, then 200: a
 * status, { status, headers }, 'network' (a rejection) or 'hold' (nothing until respond(), or until it is aborted).
 */
function fakeFetch(time) {
  const fake = { calls: [], script: [], onCall: () => {} };
  fake.fetch = async (url, { body, signal }) => {
    const { topic, message } = JSON.parse(body);
    const { promise, resolve, reject } = Promise.withResolvers();
    const respond = (answer) => {
      if (answer === 'network') return reject(new TypeError('fetch failed'));
      const { status, headers } = typeof answer === 'number' ? { status: answer } : answer;
      return resolve(new Response(status === 204 ? null : 'an answer', { status, headers }));
    };
    signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    fake.calls.push({ at: time.now(), topic, message, respond });
    fake.onCall();
    const answer = fake.script.shift() ?? 200;
    if (answer !== 'hold') respond(answer);
    return promise;
  };
  return fake;
}

/**
 * Start reminders on a folder (or on `opened`). `beats` has one { wrote, delay } per beat that ran, `delays` every delay
 * the scheduler set (not ntfy's), `writes` how often the file was written.
 */
async function mount(t, options = {}) {
  const { dir = folder(t), keys = keysOf('phone'), env = {}, time = fakeTime(), fake = fakeFetch(time), ...make } = options;
  const opened = options.opened ?? (await openState({ dir, root: REPO_ROOT }));
  assert.ok(opened.ok, opened.reason);
  const budgets = parseBudgets(env, keys);
  assert.ok(budgets.ok, budgets.reason);
  const app = { dir, keys, env, time, fake, lines: [], beats: [], delays: [], writes: 0 };
  const write = (state) => {
    opened.write(state);
    app.writes += 1;
  };
  const timers = {
    set(fn, ms) {
      app.delays.push(ms);
      const run = () => {
        const before = app.writes;
        fn();
        if (fn.name === 'beat') app.beats.push({ wrote: app.writes > before, delay: app.delays.at(-1) });
      };
      return time.timers.set(run, ms);
    },
    clear: time.timers.clear,
  };
  const { settings } = parseNtfy({ NTFY_SERVER: 'http://127.0.0.1:9' });
  const ntfy = options.ntfy ?? createNtfy({ settings, fetch: fake.fetch, timers: time.timers });
  const log = (line) => app.lines.push(line);
  Object.assign(app, startReminders({ opened: { ...opened, write }, keys, budgets: budgets.budgets, ntfy, now: time.now, timers, log, ...make }));
  time.idle = app.scheduler.idle;
  app.add = (topic = A, label = 'phone') => app.devices.add(keys.get(label), topic).id;
  app.put = (id, reminders) => {
    const parsed = parseReminders({ reminders }, time.now());
    assert.ok(Array.isArray(parsed), parsed);
    assert.ok(app.schedules.replace(id, parsed));
    app.devices.touch(id);
  };
  app.remove = (id, label = 'phone') => {
    app.devices.remove(label, id);
    app.schedules.drop(id);
  };
  app.close = () => app.scheduler.close();
  /** Move to the time `when`. */
  app.until = (when, how) => time.advance(when - time.now(), how);
  /** The same clock, folder and settings again, after a close. */
  app.again = (more = {}) => mount(t, { dir, keys, env, time, fake, ...more });
  return app;
}

/** What was sent, as [ms after NOON, topic, message]. */
const sent = (app) => app.fake.calls.map((call) => [call.at - NOON, call.topic, call.message]);
/** One turn of the event loop: what is already answered has been handled. */
const turn = () => new Promise((resolve) => setImmediate(resolve));

describe('the budgets', () => {
  const parse = (env, ...entries) => parseBudgets(env, keysOf(...entries));

  test('unset and empty are the defaults, and each setting is read', () => {
    const defaults = { ok: true, budgets: { total: 200, key: 50, device: 20 } };
    assert.deepEqual(parse({}, 'phone'), defaults);
    assert.deepEqual(parse({ NTFY_DAILY_BUDGET: '', KEY_DAILY_BUDGET: '', DEVICE_DAILY_BUDGET: '' }, 'phone'), defaults);
    const set = { NTFY_DAILY_BUDGET: '999999', KEY_DAILY_BUDGET: '9', DEVICE_DAILY_BUDGET: '1' };
    assert.deepEqual(parse(set, 'phone'), { ok: true, budgets: { total: 999999, key: 9, device: 1 } });
  });

  for (const name of ['NTFY_DAILY_BUDGET', 'KEY_DAILY_BUDGET', 'DEVICE_DAILY_BUDGET']) {
    test(`${name}: only a whole number from 1 to 999999`, () => {
      for (const text of ['0', '-1', '1.5', '1000000', '010', ' 5', '5 ', 'MARK', '1e3']) {
        assert.deepEqual(parse({ [name]: text }, 'phone'), { ok: false, reason: `${name} is not a whole number from 1 to 999999` }, text);
      }
    });
  }

  test('the reservations fit into the total, exactly at most', () => {
    assert.ok(parse({ NTFY_DAILY_BUDGET: '60' }, 'a:30', 'b:30', 'c').ok);
    assert.deepEqual(parse({ NTFY_DAILY_BUDGET: '59' }, 'a:30', 'b:30', 'c'), {
      ok: false,
      reason: 'the budgets in MP_KEYS add up to more than NTFY_DAILY_BUDGET',
    });
  });

  test("the device's budget is lower than each key's: its own, else KEY_DAILY_BUDGET", () => {
    const refused = { ok: false, reason: "DEVICE_DAILY_BUDGET is not lower than every key's budget" };
    assert.deepEqual(parse({}, 'a:20', 'b'), refused);
    assert.ok(parse({}, 'a:21', 'b').ok);
    assert.deepEqual(parse({ KEY_DAILY_BUDGET: '20' }, 'a:30', 'b'), refused);
    assert.ok(parse({ KEY_DAILY_BUDGET: '20' }, 'a:30').ok, 'no key uses KEY_DAILY_BUDGET');
  });
});

describe('firing and merging', () => {
  test('one message per device and minute, at its time and never before', async (t) => {
    const app = await mount(t);
    const one = app.add(A);
    const two = app.add(B);
    app.put(one, [reminder('a', at(5), 'one'), reminder('b', at(5) - 1, 'two'), reminder('c', at(5)), reminder('d', at(6), 'next')]);
    app.put(two, [reminder('a', at(5), 'other')]);
    await app.until(at(5) - 1);
    assert.deepEqual(sent(app), []);
    await app.until(at(5));
    assert.deepEqual(sent(app), [[5 * MINUTE, A, '3 items are due\none\ntwo']]);
    await app.until(at(5) + 1999);
    assert.equal(app.fake.calls.length, 1, 'one message per write, and one write per 2 s');
    await app.until(at(10));
    assert.deepEqual(sent(app).slice(1), [
      [5 * MINUTE + 2000, B, 'other'],
      [6 * MINUTE, A, 'next'],
    ]);
    assert.deepEqual(app.schedules.status(one), { count: 0, sent: 2, dropped: NO_DROPS, lastError: null });
    assert.deepEqual(app.schedules.status(two), { count: 0, sent: 1, dropped: NO_DROPS, lastError: null });
    assert.deepEqual(app.lines, []);
  });

  test('a removed, a replaced and a forgotten one never fire', async (t) => {
    const app = await mount(t);
    const one = app.add(A);
    const two = app.add(B);
    app.put(one, [reminder('gone', at(5), 'gone'), reminder('moved', at(5), 'old')]);
    app.put(two, [reminder('a', at(5), 'forgotten')]);
    await app.until(at(4));
    app.put(one, [reminder('moved', at(7), 'new')]);
    app.remove(two);
    await app.until(at(10));
    assert.deepEqual(sent(app), [[7 * MINUTE, A, 'new']]);
  });
});

describe('never twice', () => {
  test('at each POST the file already says `sending`, and a server started from that file never sends it', async (t) => {
    const app = await mount(t);
    const id = app.add();
    app.put(id, [reminder('a', at(1), 'one'), reminder('b', at(3), 'two')]);
    const copies = [];
    app.fake.onCall = () => copies.push(fs.readFileSync(fileIn(app.dir), 'utf8'));
    app.fake.script = [500];
    await app.until(at(2) + 5000);
    assert.equal(copies.length, 2, 'the first try and its retry');
    for (const [i, text] of copies.entries()) {
      const { batches, sentAt } = JSON.parse(text).schedules[0];
      const claimedAt = app.fake.calls[i].at;
      assert.deepEqual(batches, [{ fireAt: at(1), tries: i + 1, nextAt: claimedAt, sending: true }]);
      assert.equal(sentAt, claimedAt);
      assert.deepEqual(JSON.parse(text).spent.keys, [{ label: 'phone', n: 1 }]);
    }

    const dir = folder(t);
    fs.writeFileSync(fileIn(dir), copies[0], { mode: 0o600 });
    const time = fakeTime(at(1) + 500);
    const killed = await mount(t, { dir, time });
    const { sent: count, dropped, lastError } = killed.schedules.status(id);
    assert.deepEqual({ count, dropped, lastError }, { count: 0, dropped: { ...NO_DROPS, failed: 1 }, lastError: { at: at(1) + 500, reason: 'stopped', status: null } });
    // The first beat writes what was ended at the load, though nothing else has changed ('two' is not due yet).
    await killed.time.advance(2000);
    const [written] = stateIn(dir).schedules;
    assert.deepEqual([written.batches, written.reminders.map((r) => r.rid), written.today.failed], [[], ['b'], 1]);
    await killed.until(at(5));
    assert.deepEqual(sent(killed), [[3 * MINUTE, A, 'two']]);
  });

  test('a second PUT of the whole schedule brings nothing back', async (t) => {
    const app = await mount(t);
    const id = app.add();
    const all = [reminder('a', at(1), 'one'), reminder('b', at(3), 'two')];
    app.put(id, all);
    await app.until(at(1) + 100);
    app.put(id, all);
    await app.until(at(3) + 100);
    app.put(id, all);
    await app.until(at(20));
    assert.deepEqual(sent(app).map(([, , text]) => text), ['one', 'two']);
  });

  test('a small random run: resyncs, edits, kills and stops, and no reminder goes out twice', async (t) => {
    let seed = 7;
    const random = (n) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * n);
    };
    let messages = 0;
    let retries = 0;
    for (let run = 0; run < 200; run += 1) {
      let now = NOON + random(MINUTE);
      let disk = { devices: [], schedules: [], spent: { day: 0, keys: [] } };
      const got = new Map();
      const wanted = [0, 1].map(() => Array.from({ length: 6 }, (_, i) => ({ rid: `r${i}`, fireAt: now + random(15 * MINUTE) })));
      let ids = [];
      let app = null;
      const boot = async () => {
        const time = fakeTime(now);
        // In memory: two flushes per write would be slow. After a kill the old clock never moves again.
        const opened = { ok: true, state: JSON.parse(JSON.stringify(disk)), corrected: false, write: (state) => (disk = JSON.parse(JSON.stringify(state))) };
        const fetchFn = async (url, { body, signal }) => {
          const { topic, message } = JSON.parse(body);
          const dice = random(10);
          const lines = message.replace(' (late)', '').split('\n');
          if (dice < 7) {
            messages += 1;
            for (const title of lines.length > 1 ? lines.slice(1) : lines) got.set(`${topic} ${title}`, (got.get(`${topic} ${title}`) ?? 0) + 1);
          } else retries += 1;
          const { promise, resolve, reject } = Promise.withResolvers();
          signal.addEventListener('abort', () => reject(new Error('aborted')));
          if (dice < 9) time.timers.set(() => resolve(new Response('', { status: dice < 7 ? 200 : 500 })), random(3000));
          return promise;
        };
        app = await mount(t, { dir: 'none', opened, time, env: { DEVICE_DAILY_BUDGET: '900', KEY_DAILY_BUDGET: '9000', NTFY_DAILY_BUDGET: '9000' }, fake: { fetch: fetchFn } });
      };
      const put = (d) => app.put(ids[d], wanted[d].map(({ rid, fireAt }) => reminder(rid, fireAt, `${rid} ${Math.ceil(fireAt / MINUTE)}`)));
      await boot();
      ids = [app.add(A), app.add(B)];
      put(0);
      put(1);
      await app.time.advance(2000, { open: true });
      for (let step = 0; step < 100; step += 1) {
        await app.time.advance(random(20_000), { open: true });
        now = app.time.now();
        const dice = random(100);
        const d = random(2);
        if (dice < 6) put(d);
        else if (dice < 10) wanted[d][random(6)].fireAt = now + random(10 * MINUTE);
        else if (dice < 13) {
          // A kill, or a stop.
          if (dice === 12) {
            const closing = app.close();
            await app.time.advance(2000, { open: true });
            await closing;
            now = app.time.now();
          }
          for (const { delay, wrote } of app.beats) assert.ok(wrote || delay >= 1000, `a beat that did nothing set ${delay}`);
          await boot();
          put(d);
        }
      }
      const twice = [...got].filter(([, n]) => n > 1);
      assert.deepEqual(twice, [], `run ${run}`);
      assert.ok(!app.lines.some((line) => !line.startsWith('mp-server: ntfy failed')), app.lines.join('\n'));
    }
    assert.ok(messages > 1500 && retries > 300, `the run is no real one: ${messages} messages, ${retries} failures`);
  });
});

describe('close()', () => {
  test('within 2 s of a fire: writes that it was sent, and a new start sends nothing', async (t) => {
    const app = await mount(t);
    const id = app.add();
    app.put(id, [reminder('a', at(1), 'one')]);
    await app.until(at(1));
    assert.equal(app.fake.calls.length, 1);
    assert.equal(stateIn(app.dir).schedules[0].today.sent, 0, 'the answer is not in the file yet');
    await app.close();
    const [{ reminders, batches, today }] = stateIn(app.dir).schedules;
    assert.deepEqual([reminders, batches, today.sent], [[], [], 1]);
    assert.deepEqual(app.time.pending(), []);
    const next = await app.again();
    await next.until(at(10));
    assert.equal(app.fake.calls.length, 1);
    assert.equal(next.schedules.status(id).sent, 1);
  });

  test('with an open POST: waits, aborts at 2 s, and the file says `sending`', async (t) => {
    const app = await mount(t);
    const id = app.add();
    app.put(id, [reminder('a', at(1), 'one')]);
    app.fake.script = ['hold'];
    await app.until(at(1), { open: true });
    let done = false;
    const closing = app.close().then(() => (done = true));
    await app.time.advance(1999, { open: true });
    await turn();
    assert.equal(done, false);
    await app.time.advance(1, { open: true });
    await closing;
    assert.deepEqual(stateIn(app.dir).schedules[0].batches, [{ fireAt: at(1), tries: 1, nextAt: at(1), sending: true }]);
    assert.deepEqual(app.time.pending(), []);
    const text = fs.readFileSync(fileIn(app.dir), 'utf8');
    app.fake.calls[0].respond(200);
    await turn();
    await app.until(at(30));
    assert.equal(fs.readFileSync(fileIn(app.dir), 'utf8'), text, 'nothing happens after close()');
    const next = await app.again();
    await next.until(at(40));
    assert.equal(app.fake.calls.length, 1);
    assert.equal(next.schedules.status(id).dropped.failed, 1);
  });

  test('an aborted POST that takes a moment to end has ended when close() resolves', async (t) => {
    const time = fakeTime();
    const slow = (url, { signal }) =>
      new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => setImmediate(() => setImmediate(() => reject(new Error('aborted')))));
      });
    const app = await mount(t, { time, fake: { fetch: slow } });
    app.put(app.add(), [reminder('a', at(1), 'one')]);
    await app.until(at(1), { open: true });
    const closing = app.close();
    await app.time.advance(2000, { open: true });
    await closing;
    assert.deepEqual(time.pending(), []);
    assert.equal(stateIn(app.dir).schedules[0].batches[0].sending, true);
  });

  test('an answer within the 2 s is written', async (t) => {
    const app = await mount(t);
    app.put(app.add(), [reminder('a', at(1), 'one')]);
    app.fake.script = ['hold'];
    await app.until(at(1), { open: true });
    const closing = app.close();
    await app.time.advance(1000, { open: true });
    app.fake.calls[0].respond(200);
    await closing;
    assert.equal(stateIn(app.dir).schedules[0].today.sent, 1);
    assert.deepEqual(app.time.pending(), []);
  });

  test('twice, in each state: the same promise, no timer left', async (t) => {
    const fresh = await mount(t);
    const first = fresh.close();
    assert.equal(fresh.close(), first);
    await first;
    await fresh.close();
    assert.deepEqual(fresh.time.pending(), []);
    assert.deepEqual(fs.readdirSync(fresh.dir), [], 'nothing to write');

    const changed = await mount(t);
    changed.add();
    await changed.close();
    assert.equal(stateIn(changed.dir).devices.length, 1);
    assert.deepEqual(changed.time.pending(), []);
    changed.scheduler.changed();
    assert.deepEqual(changed.time.pending(), [], 'a change after it sets no timer');
  });

  test('what was corrected at the start is not written by it', async (t) => {
    const app = await mount(t, { keys: keysOf('phone', 'old') });
    app.put(app.add(A, 'old'), [reminder('a', at(60), 'old')]);
    await app.close();
    const text = fs.readFileSync(fileIn(app.dir), 'utf8');
    const next = await app.again({ keys: keysOf('phone') });
    assert.deepEqual(next.devices.snapshot(), []);
    await next.close();
    assert.equal(fs.readFileSync(fileIn(app.dir), 'utf8'), text);
    const third = await app.again({ keys: keysOf('phone') });
    await third.time.advance(2000);
    const { devices, schedules } = stateIn(app.dir);
    assert.deepEqual([devices, schedules], [[], []], 'the first beat writes it');
  });

  test('a write that fails: it rejects', async (t) => {
    const app = await mount(t);
    app.add();
    fs.rmSync(app.dir, { recursive: true });
    await assert.rejects(app.close(), { code: 'ENOENT' });
    await assert.rejects(app.close(), { code: 'ENOENT' });
    assert.deepEqual(app.lines, ['mp-server: reminders state not written (ENOENT)']);
  });
});

describe('the timer', () => {
  test('an open POST: few beats until its answer, and none that did nothing comes back at once', async (t) => {
    const app = await mount(t);
    const [one, two, three, four] = [app.add(A), app.add(A), app.add(B), app.add(C)];
    app.put(one, [reminder('a', at(9), 'held')]);
    app.put(two, [reminder('a', at(9), 'same topic')]);
    app.put(three, [reminder('a', at(1), 'old')]);
    app.put(four, [reminder('a', at(9), 'other topic')]);
    app.fake.script = ['hold'];
    // All four are due at the first beat, one of them late.
    app.time.jump(9 * MINUTE);
    await app.time.advance(2000, { open: true });
    assert.deepEqual(app.fake.calls.map((call) => call.message), ['held']);
    const before = app.beats.length;
    // The POST's own deadline ends it.
    await app.time.advance(5000, { open: true });
    app.devices.touch(four);
    await app.time.advance(4999, { open: true });
    assert.equal(app.fake.calls.length, 1, 'one POST at a time');
    assert.ok(app.beats.length - before <= 6, `${app.beats.length - before} beats`);
    for (const { wrote, delay } of app.beats) assert.ok(wrote || delay >= 1000, `a beat that did nothing set ${delay}`);
    await app.time.advance(1, { open: true });
    await app.time.advance(20_000);
    assert.deepEqual(app.fake.calls.map((call) => call.message), ['held', 'same topic', 'other topic', 'old (late)'], 'the answer sets the timer again');
  });

  test('an idle hour writes nothing, and no delay is over 60 s with a reminder 400 days ahead', async (t) => {
    const app = await mount(t);
    app.put(app.add(), [reminder('a', NOON + 400 * DAY)]);
    await app.time.advance(HOUR);
    assert.equal(app.writes, 1);
    assert.ok(app.beats.length <= 62, `${app.beats.length} beats`);
    assert.equal(Math.max(...app.delays), 60_000);
  });

  test('many changes in 2 s make one write, 2 s after the last one', async (t) => {
    const app = await mount(t);
    const id = app.add();
    for (let i = 0; i < 20; i += 1) {
      app.put(id, [reminder(`r${i}`, at(60))]);
      await app.time.advance(99);
    }
    assert.equal(app.writes, 0);
    await app.time.advance(20);
    assert.equal(app.writes, 1);
    assert.deepEqual(stateIn(app.dir).schedules[0].reminders, [{ rid: 'r19', fireAt: at(60) }]);
    app.put(id, []);
    await app.time.advance(1999);
    assert.equal(app.writes, 1);
    await app.time.advance(1);
    assert.equal(app.writes, 2);
  });
});

describe('the clock is set', () => {
  test('back 1 h just after a write: a new batch goes out within 2 s of its time', async (t) => {
    const app = await mount(t);
    const id = app.add();
    app.put(id, [reminder('a', at(1), 'one')]);
    await app.until(at(1) + 3000);
    assert.equal(app.fake.calls.length, 1);
    app.time.jump(-HOUR);
    app.remove(id);
    const again = app.add(A);
    app.put(again, [reminder('b', at(-50), 'two')]);
    await app.until(at(-50) + 2000);
    assert.equal(app.fake.calls.length, 2);
    assert.equal(app.fake.calls[1].message, 'two');
  });

  test('back 1 h: what was sent is not sent again', async (t) => {
    const app = await mount(t);
    const id = app.add();
    const all = [reminder('a', at(1), 'one'), reminder('b', at(90), 'two')];
    app.put(id, all);
    await app.until(at(2));
    app.time.jump(-HOUR);
    app.put(id, all);
    await app.until(at(100));
    assert.deepEqual(sent(app).map(([, , text]) => text), ['one', 'two']);
  });

  test('back 1 day while a batch waits for its retry: it goes out once its fire time is due again', async (t) => {
    const app = await mount(t);
    app.put(app.add(), [reminder('a', at(1), 'one')]);
    app.fake.script = [500];
    await app.until(at(1) + 1000);
    assert.equal(app.fake.calls.length, 1);
    app.time.jump(-DAY);
    await app.until(at(1) - 1);
    assert.equal(app.fake.calls.length, 1);
    await app.until(at(3));
    assert.equal(app.fake.calls.length, 2);
    await app.until(at(60));
    assert.equal(app.fake.calls.length, 2);
  });

  test('back 5 h while a late batch waits: its next try is not 5 h away', async (t) => {
    const app = await mount(t);
    app.put(app.add(), [reminder('a', at(1), 'one')]);
    await app.time.advance(2000);
    app.time.jump(5 * HOUR);
    app.fake.script = [500];
    await app.time.advance(MINUTE);
    assert.equal(app.fake.calls.length, 1);
    app.time.jump(-5 * HOUR);
    await app.until(at(3));
    assert.deepEqual(app.fake.calls.map((call) => call.message), ['one (late)', 'one']);
  });

  test('20 days ahead for one beat and back: later schedules are held whole and sent once', async (t) => {
    const app = await mount(t);
    const id = app.add();
    const far = [0, 1, 2].map((i) => reminder(`far${i}`, NOON + 19 * DAY + i * MINUTE, `far${i}`));
    app.put(id, far);
    await app.time.advance(2000);
    app.time.jump(20 * DAY);
    await app.time.advance(MINUTE);
    assert.equal(app.schedules.status(id).dropped.late, 3);
    app.time.jump(-20 * DAY);
    const all = [...far, reminder('soon', at(30), 'soon'), reminder('later', NOON + 2 * DAY, 'later')];
    app.put(id, all);
    assert.equal(app.schedules.status(id).count, all.length);
    await app.until(NOON + 19 * DAY + HOUR);
    assert.deepEqual(sent(app).map(([, , text]) => text), ['soon', 'later', 'far0', 'far1', 'far2']);
  });

  test('20 days ahead, and something is sent there: it silences nothing 19 days later', async (t) => {
    const app = await mount(t);
    const id = app.add();
    app.put(id, [reminder('a', NOON + 20 * DAY, 'early')]);
    await app.time.advance(2000);
    app.time.jump(20 * DAY);
    await app.time.advance(MINUTE);
    assert.equal(app.fake.calls.length, 1);
    app.time.jump(-20 * DAY);
    await app.until(NOON + 19 * DAY + HOUR);
    app.put(id, [reminder('b', NOON + 19 * DAY + 2 * HOUR, 'new')]);
    await app.until(NOON + 19 * DAY + 3 * HOUR);
    assert.deepEqual(app.fake.calls.map((call) => call.message), ['early', 'new']);
  });
});

describe('the daily limits', () => {
  const SMALL = { NTFY_DAILY_BUDGET: '10', KEY_DAILY_BUDGET: '3', DEVICE_DAILY_BUDGET: '2' };
  const every = (n, from = 1) => Array.from({ length: n }, (_, i) => reminder(`r${i}`, at(from + i), `n${i}`));
  const counts = (app, id) => {
    const { sent: ok, dropped } = app.schedules.status(id);
    return [ok, dropped.limit];
  };

  test("a device's, then its key's; another key is unaffected", async (t) => {
    const app = await mount(t, { keys: keysOf('phone', 'other'), env: SMALL });
    const [one, two, other] = [app.add(A), app.add(B), app.add(C, 'other')];
    app.put(one, every(4));
    await app.until(at(5));
    assert.deepEqual(counts(app, one), [2, 2]);
    app.put(two, every(2, 6));
    app.put(other, every(3, 6));
    await app.until(at(10));
    assert.deepEqual(counts(app, two), [1, 1], "the key's third message is its last");
    assert.deepEqual(counts(app, other), [2, 1]);
    assert.equal(app.schedules.status(one).count, 0);
  });

  test('the part the keys without a reservation share; a reserved key does not notice', async (t) => {
    const env = { ...SMALL, NTFY_DAILY_BUDGET: '6' };
    const app = await mount(t, { keys: keysOf('own:3', 'a', 'b', 'c'), env });
    const [a, b, c] = [app.add(A, 'a'), app.add(B, 'b'), app.add(C, 'c')];
    const own = [app.add(D, 'own'), app.add(`${D}2`, 'own')];
    app.put(own[0], every(2));
    app.put(a, every(1, 3));
    app.put(b, every(1, 4));
    app.put(c, every(2, 5));
    await app.until(at(8));
    assert.deepEqual([a, b, c].map((id) => counts(app, id)), [[1, 0], [1, 0], [1, 1]]);
    app.put(own[1], every(2, 10));
    await app.until(at(15));
    assert.deepEqual(own.map((id) => counts(app, id)), [[2, 0], [1, 1]]);

    // A label that is gone still counts for the shared part.
    await app.close();
    const next = await app.again({ keys: keysOf('own:3', 'b', 'c') });
    next.put(b, every(1, 20));
    await next.until(at(25));
    assert.deepEqual(counts(next, b), [1, 1]);
  });

  test('a new day at 00:00 UTC, and not 1 ms before', async (t) => {
    const midnight = NOON + DAY / 2;
    const time = fakeTime(midnight - 10 * MINUTE);
    const app = await mount(t, { time, env: { DEVICE_DAILY_BUDGET: '1', KEY_DAILY_BUDGET: '2' } });
    const id = app.add();
    // It uses the rest of the key's budget.
    app.put(app.add(B), [reminder('a', midnight - 9 * MINUTE, 'first')]);
    app.put(id, [reminder('a', midnight - 8 * MINUTE, 'last'), reminder('b', midnight - MINUTE, 'too many'), reminder('c', midnight + MINUTE, 'new day')]);
    await app.until(midnight - 1);
    assert.deepEqual(counts(app, id), [1, 1]);
    assert.deepEqual(await app.scheduler.test(id), { refused: 'daily limit reached', wait: 1 });
    await app.until(midnight);
    assert.deepEqual(counts(app, id), [0, 0]);
    await app.until(midnight + 2 * MINUTE);
    assert.deepEqual(app.fake.calls.map((call) => call.message), ['first', 'last', 'new day']);
    assert.deepEqual(await app.scheduler.test(id), { refused: 'daily limit reached', wait: 86_400 - 120 });
  });

  test('kept over a restart, and over forgetting the device and unlocking again', async (t) => {
    const app = await mount(t, { env: SMALL });
    const one = app.add(A);
    app.put(one, every(1));
    await app.until(at(2));
    await app.close();
    const next = await app.again();
    next.put(one, every(2, 3));
    await next.until(at(5));
    assert.deepEqual(counts(next, one), [2, 1], "the device's count was kept");
    next.remove(one);
    const two = next.add(A);
    next.put(two, every(2, 6));
    await next.until(at(9));
    assert.deepEqual(counts(next, two), [1, 1], "the key's count was kept");
  });

  test('a retry is not charged again, and a merged message counts once', async (t) => {
    const app = await mount(t, { env: SMALL });
    const id = app.add();
    app.put(id, [reminder('a', at(1), 'a'), reminder('b', at(1), 'b'), reminder('c', at(1), 'c'), reminder('d', at(20), 'd'), reminder('e', at(21), 'e')]);
    app.fake.script = [500, 500];
    await app.until(at(25));
    assert.equal(app.fake.calls.length, 4);
    assert.deepEqual(counts(app, id), [2, 1]);
    assert.deepEqual(stateIn(app.dir).spent.keys, [{ label: 'phone', n: 2 }]);
  });

  test('the retry of a message that was the last one still goes', async (t) => {
    const app = await mount(t, { env: { DEVICE_DAILY_BUDGET: '1', KEY_DAILY_BUDGET: '2' } });
    const id = app.add();
    app.put(id, every(1));
    app.fake.script = [500];
    await app.until(at(5));
    assert.equal(app.fake.calls.length, 2);
    assert.deepEqual(counts(app, id), [1, 0]);
  });

  test('a charged batch that a new schedule cancelled still counts, after a restart too', async (t) => {
    const app = await mount(t, { env: SMALL });
    const id = app.add();
    app.put(id, [reminder('a', at(1), 'cancelled')]);
    app.fake.script = [500];
    await app.until(at(1) + 5000);
    app.put(id, []);
    await app.close();
    const next = await app.again();
    next.put(id, every(2, 3));
    await next.until(at(6));
    assert.deepEqual(app.fake.calls.map((call) => call.message), ['cancelled', 'n0']);
    assert.deepEqual(counts(next, id), [1, 1]);
  });

  test('two devices on one topic: 10 s apart, over a restart too', async (t) => {
    const app = await mount(t);
    const [one, two] = [app.add(A), app.add(A)];
    app.put(one, [reminder('a', at(1), 'one'), reminder('b', at(5), 'three')]);
    app.put(two, [reminder('a', at(1), 'two'), reminder('b', at(5), 'four')]);
    await app.until(at(1) + 9999);
    assert.equal(app.fake.calls.length, 1);
    await app.until(at(1) + 10_000);
    assert.equal(app.fake.calls.length, 2);
    await app.until(at(5) + 3000);
    assert.equal(app.fake.calls.length, 3);
    await app.close();
    const next = await app.again();
    await next.until(at(5) + 9999);
    assert.equal(app.fake.calls.length, 3);
    await next.until(at(5) + 10_000);
    assert.equal(app.fake.calls.length, 4);
    assert.equal(new Set(app.fake.calls.map((call) => call.message)).size, 4);
  });

  test('no topic is remembered at the first beat 10 s after its last message', async (t) => {
    const app = await mount(t);
    const [one, two] = [app.add(A), app.add(B)];
    app.put(one, every(1));
    app.put(two, every(1));
    await app.until(at(1) + 2000);
    assert.equal(app.scheduler.topicCount(), 2);
    app.remove(one);
    await app.until(at(1) + 2000 + 10_000);
    const before = app.beats.length;
    app.put(two, []);
    await app.time.advance(2000);
    assert.ok(app.beats.length > before);
    assert.equal(app.scheduler.topicCount(), 0);
  });
});

describe('late', () => {
  /** A server that was away: what it holds at NOON + 1 min is seen first at its fire time + `age`. */
  async function away(t, age, schedules = [[A, at(1), 'one']]) {
    const app = await mount(t);
    const ids = schedules.map(([topic, fireAt, title]) => {
      const id = app.add(topic);
      app.put(id, [reminder('a', fireAt, title)]);
      return id;
    });
    await app.close();
    app.time.jump(at(1) + age - app.time.now() - 2000);
    const next = await app.again();
    // Its first beat.
    await next.time.advance(2000);
    return { app: next, ids };
  }

  for (const [name, age, text, late] of [
    ['5 min less 1 ms: not late', 5 * MINUTE - 1, 'one', 0],
    ['5 min: late', 5 * MINUTE, 'one (late)', 0],
    ['6 h: the last to go', 6 * HOUR, 'one (late)', 0],
    ['6 h and 1 ms: dropped', 6 * HOUR + 1, null, 1],
  ]) {
    test(name, async (t) => {
      const { app, ids } = await away(t, age);
      assert.deepEqual(app.fake.calls.map((call) => call.message), text === null ? [] : [text]);
      const { count, sent: ok, dropped } = app.schedules.status(ids[0]);
      assert.deepEqual([count, ok, dropped.late], [0, 1 - late, late]);
    });
  }

  test('late ones go 5 s apart, after one that is on time', async (t) => {
    const start = at(1) + HOUR;
    // The newer one is made first, so only the fire times can put the older one before it.
    const { app } = await away(t, HOUR, [[B, at(2), 'newer'], [A, at(1), 'old'], [C, start, 'on time']]);
    await app.time.advance(MINUTE);
    assert.deepEqual(app.fake.calls.map((call) => [call.at - start, call.message]), [
      [0, 'on time'],
      [5000, 'old (late)'],
      [10_000, 'newer (late)'],
    ]);
  });

  test('claimed 1 s before 6 h and answered 5 s later, with a beat in between: sent, not dropped', async (t) => {
    const app = await mount(t);
    const id = app.add();
    app.put(id, [reminder('a', at(1), 'one')]);
    await app.close();
    app.time.jump(at(1) + 6 * HOUR - 3000 - app.time.now());
    const next = await app.again();
    app.fake.script = ['hold'];
    await next.time.advance(2000, { open: true });
    assert.equal(app.fake.calls.length, 1);
    next.add(B);
    const before = next.beats.length;
    await next.time.advance(5000, { open: true });
    assert.ok(next.beats.length > before);
    app.fake.calls[0].respond(200);
    await next.scheduler.idle();
    assert.deepEqual(next.schedules.status(id), { count: 0, sent: 1, dropped: NO_DROPS, lastError: null });
  });
});

describe('failures', () => {
  test('a permanent one: one try, counted and shown', async (t) => {
    const app = await mount(t);
    const id = app.add();
    app.put(id, [reminder('a', at(1), 'one')]);
    app.fake.script = [400];
    await app.until(at(300));
    assert.equal(app.fake.calls.length, 1);
    const lastError = { at: at(1), reason: 'rejected', status: 400 };
    assert.deepEqual(app.schedules.status(id), { count: 0, sent: 0, dropped: { ...NO_DROPS, failed: 1 }, lastError });
    assert.deepEqual(app.lines, ['mp-server: ntfy failed 1 times (last: 400)']);
  });

  for (const [answer, reason, status] of [[429, 'busy', 429], [500, 'server', 500], ['network', 'network', null]]) {
    test(`${answer}: again after 1, 5, 30 and 120 min, dropped after the fifth`, async (t) => {
      const app = await mount(t);
      const id = app.add();
      app.put(id, [reminder('a', at(1), 'one')]);
      app.fake.script = Array(5).fill(answer);
      await app.until(at(1 + 155));
      assert.deepEqual(app.fake.calls.map((call) => (call.at - at(1)) / MINUTE), [0, 1, 6, 36, 156].slice(0, 4));
      assert.equal(app.schedules.status(id).count, 1);
      await app.until(at(400));
      assert.deepEqual(app.fake.calls.map((call) => (call.at - at(1)) / MINUTE), [0, 1, 6, 36, 156]);
      assert.equal(app.fake.calls[2].message, 'one (late)');
      const { count, sent: ok, dropped, lastError } = app.schedules.status(id);
      assert.deepEqual([count, ok, dropped.failed], [0, 0, 1]);
      assert.deepEqual(lastError, { at: at(157), reason, status });
      // Once an hour at most: the first, then the next one that comes an hour later.
      const last = status ?? reason;
      assert.deepEqual(app.lines, [`mp-server: ntfy failed 1 times (last: ${last})`, `mp-server: ntfy failed 5 times (last: ${last})`]);
    });
  }

  test('a Retry-After longer than the wait is kept', async (t) => {
    const app = await mount(t);
    app.put(app.add(), [reminder('a', at(1), 'one')]);
    app.fake.script = [{ status: 429, headers: { 'Retry-After': '600' } }];
    await app.until(at(30));
    assert.deepEqual(app.fake.calls.map((call) => (call.at - at(1)) / MINUTE), [0, 10]);
  });

  test("a failing topic doesn't hold back another", async (t) => {
    const app = await mount(t);
    const [one, two] = [app.add(A), app.add(B)];
    app.put(one, [reminder('a', at(1), 'one')]);
    app.put(two, [reminder('a', at(1), 'two'), reminder('b', at(2), 'three')]);
    app.fake.script = [500];
    await app.until(at(2) + 2000);
    assert.deepEqual(sent(app).filter(([, topic]) => topic === B), [[MINUTE + 2000, B, 'two'], [2 * MINUTE + 2000, B, 'three']]);
  });

  test('a retry goes to the topic of that moment, over a restart too', async (t) => {
    const app = await mount(t);
    const id = app.add(A);
    app.put(id, [reminder('a', at(1), 'one')]);
    app.fake.script = [500, 500];
    await app.until(at(1) + 5000);
    app.devices.setTopic(id, B);
    await app.until(at(2) + 5000);
    await app.close();
    const next = await app.again();
    next.devices.setTopic(id, C);
    await next.until(at(20));
    assert.deepEqual(sent(app), [[MINUTE, A, 'one'], [2 * MINUTE, B, 'one'], [7 * MINUTE, C, 'one (late)']]);
  });

  for (const [name, change] of [
    ['replaced', (app, id) => app.put(id, [reminder('other', at(400), 'other')])],
    ['emptied', (app, id) => app.put(id, [])],
    ['of a forgotten device', (app, id) => app.remove(id)],
  ]) {
    for (const [when, script] of [['a POST is open', 'hold'], ['a retry waits', 500]]) {
      test(`a schedule ${name} while ${when}: nothing comes back`, async (t) => {
        const app = await mount(t);
        const id = app.add();
        app.put(id, [reminder('a', at(1), 'MARKTITLE')]);
        app.fake.script = [script];
        await app.until(at(1) + 3000, { open: true });
        assert.ok(fs.readFileSync(fileIn(app.dir), 'utf8').includes('MARKTITLE'));
        change(app, id);
        if (script === 'hold') app.fake.calls[0].respond(500);
        await app.scheduler.idle();
        await app.until(at(300));
        assert.equal(app.fake.calls.length, 1);
        const text = fs.readFileSync(fileIn(app.dir), 'utf8');
        assert.ok(!text.includes('MARKTITLE') && !text.includes('"tries"'), text);
        assert.equal(app.schedules.status(id).count, name === 'replaced' ? 1 : 0);
        if (name === 'of a forgotten device') assert.ok(!text.includes(id), text);
      });
    }
  }
});

describe('expiry', () => {
  /** A device as `make` leaves it, seen by a beat at exactly `when` - 1 ms and by one at exactly `when`. */
  async function expiresAt(t, when, make) {
    const app = await mount(t);
    const id = app.add();
    await make(app, id);
    await app.close();
    const text = fs.readFileSync(fileIn(app.dir));
    for (const [first, there] of [[when - 1, true], [when, false]]) {
      const dir = folder(t);
      fs.writeFileSync(fileIn(dir), text, { mode: 0o600 });
      // Nothing to write and nothing due soon: the first beat comes after 60 s.
      const next = await mount(t, { dir, time: fakeTime(first - MINUTE) });
      await next.until(first);
      assert.equal(next.beats.length, 1);
      assert.equal(next.devices.get(id) !== null, there);
      assert.equal(next.schedules.snapshot().length > 0, there && app.schedules.snapshot().length > 0);
      if (!there) assert.ok(!fs.readFileSync(fileIn(dir), 'utf8').includes(id), 'written at once');
    }
  }

  test('30 days after it was made, when it never synced', (t) => expiresAt(t, NOON + 30 * DAY, () => {}));

  test('30 days after its last sync', (t) =>
    expiresAt(t, NOON + HOUR + 30 * DAY, async (app, id) => {
      await app.time.advance(HOUR);
      app.put(id, []);
    }));

  test('1 day after its last reminder was sent, when that is later', (t) =>
    expiresAt(t, NOON + 41 * DAY, async (app, id) => {
      app.put(id, [reminder('a', NOON + 40 * DAY)]);
      await app.time.advance(2000);
      app.time.jump(40 * DAY);
      await app.time.advance(MINUTE);
      assert.equal(app.schedules.status(id).sent, 1);
    }));

  test('1 day after its last reminder, dropped or not', (t) =>
    expiresAt(t, NOON + 41 * DAY, async (app, id) => {
      app.put(id, [reminder('a', NOON + 40 * DAY)]);
      await app.time.advance(2000);
      app.time.jump(40 * DAY + 7 * HOUR);
      await app.time.advance(MINUTE);
      assert.equal(app.schedules.status(id).dropped.late, 1);
    }));

  test('not while a reminder 300 days ahead is held', async (t) => {
    const app = await mount(t);
    const id = app.add();
    app.put(id, [reminder('a', NOON + 300 * DAY, 'far')]);
    await app.time.advance(2000);
    app.time.jump(299 * DAY);
    await app.until(NOON + 300 * DAY);
    assert.deepEqual(app.fake.calls.map((call) => call.message), ['far']);
    assert.ok(app.devices.get(id));
  });
});

describe('the file', () => {
  test('the first beat mends its mode and removes a leftover', { skip: !POSIX }, async (t) => {
    const app = await mount(t);
    app.add();
    await app.close();
    fs.chmodSync(fileIn(app.dir), 0o644);
    fs.writeFileSync(`${fileIn(app.dir)}.tmp`, 'MARK');
    const next = await app.again();
    await next.time.advance(1999);
    assert.equal(next.writes, 0);
    await next.time.advance(1);
    assert.equal(next.writes, 1);
    assert.equal(fs.statSync(fileIn(app.dir)).mode & 0o777, 0o600);
    assert.deepEqual(fs.readdirSync(app.dir), ['reminders.json']);
  });

  test('a write that fails: nothing is sent or charged, one line, and it goes on when the folder is back', async (t) => {
    const app = await mount(t);
    const id = app.add();
    app.put(id, [reminder('a', at(1), 'one')]);
    await app.until(at(1) - 1000);
    const before = app.schedules.snapshot();
    fs.rmSync(app.dir, { recursive: true });
    await app.until(at(1) + 7000);
    assert.deepEqual(app.fake.calls, []);
    assert.deepEqual(app.schedules.snapshot(), before);
    assert.equal(app.schedules.used(id), 0);
    assert.equal(app.scheduler.topicCount(), 0);
    assert.deepEqual(app.lines, ['mp-server: reminders state not written (ENOENT)']);
    fs.mkdirSync(app.dir);
    await app.until(at(1) + 9000);
    assert.deepEqual(app.fake.calls.map((call) => call.message), ['one']);
    assert.deepEqual(stateIn(app.dir).spent.keys, [{ label: 'phone', n: 1 }]);
    await app.time.advance(2000);
    fs.rmSync(app.dir, { recursive: true });
    app.put(id, []);
    await app.time.advance(4000);
    assert.equal(app.lines.length, 2, 'said again after a write that worked');
  });
});

describe('never the site', () => {
  test('a fetch that throws at once is a failed try', async (t) => {
    const time = fakeTime();
    const fake = fakeFetch(time);
    const working = fake.fetch;
    fake.fetch = (...args) => {
      fake.fetch = working;
      throw new Error(`MARK ${args.length}`);
    };
    const { settings } = parseNtfy({ NTFY_SERVER: 'http://127.0.0.1:9' });
    const ntfy = createNtfy({ settings, fetch: (...args) => fake.fetch(...args), timers: time.timers });
    const app = await mount(t, { time, fake, ntfy });
    const id = app.add();
    app.put(id, [reminder('a', at(1), 'one')]);
    await app.until(at(3));
    assert.deepEqual(app.fake.calls.map((call) => call.at), [at(2)]);
    assert.equal(app.schedules.status(id).sent, 1);
    assert.deepEqual(app.lines, ['mp-server: ntfy failed 1 times (last: network)']);
  });

  test('a sender that rejects: the batch ends and is counted, and the next one goes', async (t) => {
    let sends = 0;
    const ntfy = {
      async send() {
        sends += 1;
        if (sends === 1) throw new RangeError('MARK');
        return { ok: true, retry: false, reason: null, status: 200, retryAfter: null };
      },
    };
    const app = await mount(t, { ntfy });
    const id = app.add();
    app.put(id, [reminder('a', at(1)), reminder('b', at(3))]);
    await app.until(at(4));
    const { count, sent: ok, dropped } = app.schedules.status(id);
    assert.deepEqual([sends, count, ok, dropped.failed], [2, 0, 1, 1]);
    assert.equal(app.lines[0], 'mp-server: reminders beat failed (RangeError)');
  });

  test('a store that throws in a beat: one line, and the next beat works', async (t) => {
    const app = await mount(t);
    const id = app.add();
    app.put(id, [reminder('a', at(1), 'one')]);
    await app.time.advance(2000);
    const { snapshot } = app.devices;
    let thrown = 0;
    app.devices.snapshot = () => {
      thrown += 1;
      throw Object.assign(new Error('MARK'), { code: 'EMARK' });
    };
    await app.until(at(3));
    assert.ok(thrown >= 2, `${thrown}`);
    assert.deepEqual(app.lines, ['mp-server: reminders beat failed (EMARK)']);
    assert.equal(app.delays.at(-1), 60_000);
    assert.deepEqual(app.fake.calls, []);
    app.devices.snapshot = snapshot;
    await app.time.advance(MINUTE);
    assert.deepEqual(app.fake.calls.map((call) => call.message), ['one']);
  });

  test('an answer whose handling throws: one line, and the timer is set again', async (t) => {
    const app = await mount(t);
    const id = app.add();
    app.put(id, [reminder('a', at(1), 'one'), reminder('b', at(3), 'two')]);
    const { finish } = app.schedules;
    app.schedules.finish = () => {
      app.schedules.finish = finish;
      throw new TypeError('MARK');
    };
    await app.until(at(5));
    assert.deepEqual(app.fake.calls.map((call) => call.message), ['one', 'two']);
    assert.deepEqual(app.lines, ['mp-server: reminders beat failed (TypeError)']);
  });
});

describe('test(id)', () => {
  test('one POST with the fixed words, charged and counted', async (t) => {
    const app = await mount(t);
    const id = app.add();
    assert.deepEqual(await app.scheduler.test(id), { sent: true, error: null });
    assert.deepEqual(sent(app), [[0, A, 'This is a test notification']]);
    assert.deepEqual(app.schedules.status(id), { count: 0, sent: 1, dropped: NO_DROPS, lastError: null });
    assert.equal(app.schedules.used(id), 1);
    await app.time.advance(2000);
    assert.deepEqual(stateIn(app.dir).spent.keys, [{ label: 'phone', n: 1 }]);
  });

  test('a failure is no retry: { sent: false }, counted and shown', async (t) => {
    const app = await mount(t);
    const id = app.add();
    app.fake.script = [500];
    const error = { at: NOON, reason: 'server', status: 500 };
    assert.deepEqual(await app.scheduler.test(id), { sent: false, error });
    assert.deepEqual(app.schedules.status(id), { count: 0, sent: 0, dropped: { ...NO_DROPS, failed: 1 }, lastError: error });
    await app.time.advance(10 * MINUTE);
    assert.equal(app.fake.calls.length, 1);
    assert.deepEqual(app.lines, ['mp-server: ntfy failed 1 times (last: 500)']);
  });

  test('3 per 10 min for a label over its devices, and another label has its own', async (t) => {
    const app = await mount(t, { keys: keysOf('phone', 'other') });
    const [one, two, other] = [app.add(A), app.add(B), app.add(C, 'other')];
    for (const id of [one, two]) assert.equal((await app.scheduler.test(id)).sent, true);
    await app.time.advance(MINUTE);
    assert.equal((await app.scheduler.test(one)).sent, true);
    assert.deepEqual(await app.scheduler.test(two), { refused: 'too many requests', wait: 540 });
    assert.equal((await app.scheduler.test(other)).sent, true);
    await app.time.advance(9 * MINUTE);
    assert.equal((await app.scheduler.test(two)).sent, true);
  });

  test("10 s after the topic's last message, a scheduled one or a test, and it holds back the next scheduled one", async (t) => {
    const app = await mount(t);
    const [one, two] = [app.add(A), app.add(A)];
    app.put(one, [reminder('a', at(1), 'one'), reminder('b', at(2), 'two')]);
    await app.until(at(1) + 1);
    assert.deepEqual(await app.scheduler.test(two), { refused: 'too many requests', wait: 10 });
    await app.until(at(1) + 9999);
    assert.deepEqual(await app.scheduler.test(one), { refused: 'too many requests', wait: 1 });
    await app.until(at(2) - 1000);
    // Three more are allowed, so the refused ones were recorded nowhere.
    assert.equal((await app.scheduler.test(two)).sent, true);
    await app.until(at(2) + 8999);
    assert.equal(app.fake.calls.length, 2);
    await app.until(at(2) + 9000);
    assert.equal(app.fake.calls[2].message, 'two');
    for (const minute of [3, 4]) {
      await app.until(at(minute));
      assert.equal((await app.scheduler.test(one)).sent, true);
    }
  });

  test('a budget that is used up: refused, and nothing is sent or recorded', async (t) => {
    const app = await mount(t, { env: { DEVICE_DAILY_BUDGET: '1', KEY_DAILY_BUDGET: '2' } });
    const [one, two] = [app.add(A), app.add(B)];
    assert.equal((await app.scheduler.test(one)).sent, true);
    await app.time.advance(MINUTE);
    const before = app.schedules.snapshot();
    assert.deepEqual(await app.scheduler.test(one), { refused: 'daily limit reached', wait: 12 * 3600 - 60 });
    assert.deepEqual(app.schedules.snapshot(), before);
    assert.equal(app.scheduler.topicCount(), 0);
    assert.equal((await app.scheduler.test(two)).sent, true);
    assert.equal(app.fake.calls.length, 2);
  });

  test('two at once: the limits are recorded before the first await', async (t) => {
    const app = await mount(t);
    const id = app.add();
    const both = await Promise.all([app.scheduler.test(id), app.scheduler.test(id)]);
    assert.deepEqual(both, [{ sent: true, error: null }, { refused: 'too many requests', wait: 10 }]);
  });

  test('a device forgotten while its test is open stays gone', async (t) => {
    const app = await mount(t);
    const id = app.add();
    app.fake.script = ['hold'];
    const testing = app.scheduler.test(id);
    await turn();
    app.remove(id);
    app.fake.calls[0].respond(500);
    assert.deepEqual(await testing, { sent: false, error: { at: NOON, reason: 'server', status: 500 } });
    assert.deepEqual(app.schedules.snapshot(), []);
    assert.deepEqual(await app.scheduler.test(id), { sent: false, error: { at: NOON, reason: 'stopped', status: null } });
    assert.equal(app.fake.calls.length, 1);
  });

  test('close() waits for an open test at most 2 s, and an aborted one changes nothing', async (t) => {
    const app = await mount(t);
    const id = app.add();
    app.fake.script = ['hold'];
    const testing = app.scheduler.test(id);
    await turn();
    const closing = app.close();
    await app.time.advance(1999, { open: true });
    assert.equal(app.time.pending().length, 2, 'the wait and the deadline of the POST');
    await app.time.advance(1, { open: true });
    await closing;
    assert.deepEqual(await testing, { sent: false, error: { at: NOON + 2000, reason: 'stopped', status: null } });
    assert.deepEqual(app.time.pending(), []);
    const { used, sent: ok, failed } = stateIn(app.dir).schedules[0].today;
    assert.deepEqual([used, ok, failed], [1, 0, 0]);
    assert.equal((await app.scheduler.test(id)).sent, false);
    assert.equal(app.fake.calls.length, 1);
  });
});
