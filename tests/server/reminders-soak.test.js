// The reminder server's soak (roadmap §7, v2.0.0): the real scheduler, schedules, devices and ntfy.mjs, with a fake clock and a fake ntfy, living through
// weeks of what a server meets, with its rules checked at every step. Nothing here reaches a network or waits by the clock.
//
// **What it lives through**, 45 days a seed (MP_SOAK_DAYS changes that; the long run is MP_SOAK_DAYS=400), six fixed seeds with 8 to 20 devices under five
// labels (`own` has 30 messages a day reserved), two devices sharing a topic, default budgets: quiet and busy days; clients that add, move, delete and resync;
// a device that falls silent for over 30 days; ntfy answering 200, 429 with Retry-After, 500, nothing at all or a network error, and outages of 3 and 7 hours;
// the clock set forward and back; writes that fail; kills and stops. A seventh seed runs 3 days on the real `openState` file.
//
// **What must hold at every step:**
//   - no reminder goes out twice, none before its time, none more than 6 h late;
//   - a batch is in the written file as `sending` before its POST;
//   - no label, device or total over its budget in a UTC day, the reserved part stays free for its key, and nothing is dropped as over a budget that isn't used up;
//   - at least 2 s between writes (close() aside), at most one claim a write; 10 s between messages to one topic;
//   - no delay over 60 s and one pending beat;
//   - the state and the topic count stay bounded: nothing is held that no client sent, an expired device is forgotten;
//   - every reminder a schedule took ends as sent, failed, late, over the limit or removed by its client, and the server's counts of the day agree;
//   - the file loads again, mode 0600 (POSIX only: Windows has no such modes, and this suite runs there too);
//   - no log line but the two known ones, none with a topic or a title.
//
// **What a set clock excuses**, and nothing else (scheduler.mjs' own header: "A stored time counts only while it is in the past and recent enough (ageOf), so
// one from the future never holds anything up"):
//   - the 2 s between writes, for the first write after the clock was set back;
//   - the 10 s between messages to one topic, for the first message to it after the clock was set back;
//   - the budgets of the UTC days that a set-back crossed: the day's counts are a stored time too, so they start again.
// The clock stays within -6 h and +10 h of where it began, so what was sent once is never "more than a day ahead" (schedules.mjs' `firedTo`), and "never
// twice" has no excuse. A reminder that was dropped as late or over a limit before it was ever claimed was never sent: after the clock is set back its time
// is ahead again, the client's next sync brings it back, and it ends anew (it counts once).
//
// Mutations it must fail on (each shown once in a scratch copy of the server's modules, never committed): the claim not written first; `>` for `>=` at a
// budget; the reserved part shared; the topic gap left out; the late limit left out; a reminder sent a minute early; expiry left out; two writes in 2 s; two
// claims in one write; a delay over 60 s; a second pending beat; topics never pruned; a resync that drops a held unsent reminder; a `sending` batch kept at
// the start; the file written with mode 0644; a state that doesn't load again; a log line with a topic.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { createNtfy, parseNtfy } from '../../server/lib/ntfy.mjs';
import { DAY, MINUTE, createSchedules } from '../../server/lib/schedules.mjs';
import { openState } from '../../server/lib/statefile.mjs';
import { REPO_ROOT } from '../helpers/mpserver.js';
import { NOON, fakeTime, folder, keysOf, mount } from './reminders.helpers.js';

const DAYS = Number(process.env.MP_SOAK_DAYS || 45);
assert.ok(Number.isSafeInteger(DAYS) && DAYS >= 1, 'MP_SOAK_DAYS must be a whole number of days, 1 or more');
/** Long enough that every case below must have happened. */
const FULL = DAYS >= 40;

const POSIX = process.platform !== 'win32';
const HOUR = 60 * MINUTE;
/** [seed, devices]. */
const SEEDS = [[1, 8], [2, 12], [3, 14], [4, 16], [5, 18], [6, 20]];
const LABELS = ['own:30', 'a', 'b', 'c', 'd'];
const RESERVED = { label: 'own', budget: 30 };
/** The default budgets (parseBudgets with no setting). */
const BUDGET = { total: 200, key: 50, device: 20 };
const KNOWN_LINES = [/^mp-server: ntfy failed [1-9]\d* times \(last: (429|500|network)\)$/, /^mp-server: reminders state not written \(ENOSPC\)$/];
const EMPTY = JSON.stringify({ devices: [], schedules: [], spent: { day: 0, keys: [] } });

const dayOf = (at) => Math.floor(at / DAY);

/** The titles in a message's words: one alone (with "(late)" or not), or the lines under the count. */
function titlesIn(message) {
  const [first, ...rest] = message.split('\n');
  return rest.length > 0 ? rest : [first.replace(/ \(late\)$/, '')];
}

/** A deterministic generator: `random(n)` is a whole number from 0 to n - 1. */
function generator(seed) {
  let a = seed >>> 0;
  return (n) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return Math.floor((((x ^ (x >>> 14)) >>> 0) / 4294967296) * n);
  };
}

/**
 * One seed: `devices` devices for `days` days, then four quiet days in which everything held comes to an end. `real` keeps the state in `openState`'s file,
 * loaded after every step (else it is kept as a string and loaded through `openState` at each start and each new day). Returns what happened, as counts.
 */
async function soak(t, { seed, devices, days, real = false }) {
  const random = generator(seed);
  const chance = (perThousand) => random(1000) < perThousand;
  const keys = keysOf(...LABELS);
  const names = [...keys.keys()];
  const dir = folder(t);
  const file = path.join(dir, 'reminders.json');
  const stats = { sent: 0, failed: 0, late: 0, limit: 0, cancelled: 0, sharedLimit: 0, reservedSentWhenShared: 0, posts: 0, kills: 0, stops: 0, back: 0, forward: 0, failedWrites: 0, forgotten: 0, retryAfter: 0, strictDays: 0 };

  // --- what the test knows ---
  /** Title to { dev, id, rid, fireAt, title, fate }. A title is one reminder at one time. */
  const titles = new Map();
  /** Device id to (rid to title): what the server must hold. */
  const open = new Map();
  /** Device id to { day, sent, limit, late, failed }, as the server counts them. */
  const tally = new Map();
  /** How to take back what happened since the last write: a kill forgets it. */
  let journal = [];
  /** Titles that were in a POST, and those that ntfy took. A kill takes neither back. */
  const posted = new Set();
  const delivered = new Set();
  /** `<day> <who>` to the messages charged. */
  const charged = new Map();
  const excused = new Set();
  const triesOf = new Map();
  const problems = [];
  const lines = [];

  let time;
  let app;
  let disk = EMPTY;
  let elapsed = 0;
  let offset = 0;
  let setBack = 0;
  let lastWrite = null;
  let writtenSending = new Set();
  let claims = 0;
  let closing = false;
  let failingUntil = -1;
  let outageUntil = -1;
  let quiet = false;
  const lastPost = new Map();
  let recent = [];
  let ntfyLive = new Set();
  let answers = new Set();
  let delaysSeen = 0;
  let linesSeen = 0;

  const bad = (what) => {
    if (problems.length < 20) problems.push(`seed ${seed}, day ${Math.floor(elapsed / DAY)}: ${what}`);
  };
  const now = () => time.now();
  const count = (key) => charged.get(key) ?? 0;

  function setFate(title, fate) {
    const record = titles.get(title);
    if (record.fate !== null) return bad(`${title} ends twice: ${record.fate}, then ${fate}`);
    record.fate = fate;
    open.get(record.id).delete(record.rid);
    journal.push(() => {
      record.fate = null;
      open.get(record.id).set(record.rid, title);
    });
  }

  function setTally(id, next) {
    const before = tally.get(id);
    tally.set(id, next);
    journal.push(() => (before ? tally.set(id, before) : tally.delete(id)));
  }

  /** As the server's counts: another day starts them again. */
  function bump(id, name) {
    const day = dayOf(now());
    const old = tally.get(id);
    const next = old?.day === day ? { ...old } : { day, sent: 0, limit: 0, late: 0, failed: 0 };
    if (name !== 'used') next[name] += 1;
    setTally(id, next);
  }

  const titlesAt = (id, fireAt) => [...(open.get(id)?.values() ?? [])].filter((title) => titles.get(title).fireAt === fireAt);

  /** The real schedules, watched: every way a held reminder ends goes through one of these. */
  function makeSchedules(options) {
    const inner = createSchedules(options);
    for (const record of options.saved) {
      for (const batch of record.batches) {
        if (!batch.sending) continue;
        bump(record.id, 'failed');
        for (const title of titlesAt(record.id, batch.fireAt)) setFate(title, 'failed');
      }
    }
    let beforeClaim = null;
    return {
      ...inner,
      claim(id, fireAt) {
        const before = tally.get(id);
        const out = inner.claim(id, fireAt);
        if (out) {
          claims += 1;
          triesOf.set(`${id} ${fireAt}`, out.tries);
          beforeClaim = { id, before };
          bump(id, 'used');
        }
        return out;
      },
      unclaim(id, fireAt) {
        const out = inner.unclaim(id, fireAt);
        if (out) {
          claims -= 1;
          if (beforeClaim.before) tally.set(id, beforeClaim.before);
          else tally.delete(id);
        }
        return out;
      },
      finish(id, fireAt, result) {
        const batch = titlesAt(id, fireAt);
        inner.finish(id, fireAt, result);
        const over = !result.retry || (batch.length > 0 && triesOf.get(`${id} ${fireAt}`) >= 5);
        if (result.ok || over) {
          const fate = result.ok ? 'sent' : 'failed';
          bump(id, fate);
          for (const title of batch) setFate(title, fate);
        }
      },
      dropBatch(id, fireAt, why) {
        const batch = titlesAt(id, fireAt);
        const out = inner.dropBatch(id, fireAt, why);
        if (!out) return out;
        const at = now();
        if (why === 'late' && at - fireAt <= 6 * HOUR) bad(`dropped as late after only ${(at - fireAt) / MINUTE} min`);
        if (why === 'limit') {
          const record = titles.get(batch[0]);
          const label = names[record.dev % names.length];
          const day = dayOf(at);
          const own = count(`${day} ${label}`) >= (label === RESERVED.label ? RESERVED.budget : BUDGET.key);
          const device = count(`${day} ${id}`) >= BUDGET.device;
          const shared = label !== RESERVED.label && count(`${day} shared`) >= BUDGET.total - RESERVED.budget;
          if (!excused.has(day) && !own && !device && !shared) bad(`${label}: dropped as over a limit that is not used up`);
          if (shared && !own && !device) stats.sharedLimit += 1;
        }
        bump(id, why);
        for (const title of batch) {
          titles.get(title).droppedAt = setBack;
          setFate(title, why);
        }
        return out;
      },
      drop(id) {
        if (open.get(id)?.size) bad('a device was forgotten with reminders it still holds');
        const out = inner.drop(id);
        stats.forgotten += 1;
        const before = tally.get(id);
        tally.delete(id);
        if (before) journal.push(() => tally.set(id, before));
        return out;
      },
    };
  }

  // --- the fake ntfy ---

  function onPost(topic, message) {
    const at = now();
    stats.posts += 1;
    const inPost = titlesIn(message);
    const batch = inPost.map((title) => titles.get(title));
    if (batch.some((record) => !record)) return bad(`a message nobody asked for: ${message}`);
    const [{ dev, id, fireAt }] = batch;
    if (batch.some((record) => record.id !== id || record.fireAt !== fireAt)) bad('one message with two batches');
    if (at < fireAt) bad(`sent ${(fireAt - at) / 1000} s before its time`);
    if (at - fireAt > 6 * HOUR) bad(`sent ${(at - fireAt) / HOUR} h late`);
    if (!writtenSending.has(`${id} ${fireAt}`)) bad('a POST whose batch the file does not hold as sending');
    for (const record of batch) {
      if (record.fate !== null) bad(`${record.title} is sent although it ended: ${record.fate}`);
      if (delivered.has(record.title)) bad(`${record.title} goes out twice`);
    }

    const last = lastPost.get(topic);
    if (last && last.setBack === setBack && at - last.at < 10_000) bad(`two messages to one topic ${at - last.at} ms apart`);
    lastPost.set(topic, { at, setBack });
    recent.push({ at, topic });

    // The first try of a batch is the one that is charged.
    if (inPost.every((title) => !posted.has(title))) {
      const label = names[dev % names.length];
      const day = dayOf(at);
      const whose = [label, id, 'total', ...(label === RESERVED.label ? [] : ['shared'])];
      for (const who of whose) charged.set(`${day} ${who}`, count(`${day} ${who}`) + 1);
      if (!excused.has(day)) {
        if (count(`${day} ${label}`) > (label === RESERVED.label ? RESERVED.budget : BUDGET.key)) bad(`${label} is over its budget`);
        if (count(`${day} ${id}`) > BUDGET.device) bad('a device is over its budget');
        if (count(`${day} total`) > BUDGET.total) bad('all together are over the budget');
        if (count(`${day} shared`) > BUDGET.total - RESERVED.budget) bad('the reserved part is used by others');
      }
      if (label === RESERVED.label && count(`${day} shared`) >= BUDGET.total - RESERVED.budget) stats.reservedSentWhenShared += 1;
    }
    for (const title of inPost) posted.add(title);
  }

  function fetch(url, { body, signal }) {
    return new Promise((resolve, reject) => {
      const { topic, message } = JSON.parse(body);
      onPost(topic, message);
      signal.addEventListener('abort', () => reject(new Error('aborted')));
      const dice = now() < outageUntil ? 999 : quiet ? 0 : random(1000);
      // 920 of 1000 are taken; 25 are 429, 20 are 500, 20 get no answer at all (ntfy.mjs' deadline ends them), 15 and every one of an outage fail at once.
      if (dice >= 985) return reject(new TypeError('fetch failed'));
      if (dice >= 965) return undefined;
      const status = dice < 920 ? 200 : dice < 945 ? 429 : 500;
      const retryAfter = status === 429 ? String(random(900)) : null;
      if (retryAfter !== null) stats.retryAfter += 1;
      if (status === 200) for (const title of titlesIn(message)) delivered.add(title);
      const answer = { status, headers: { get: (name) => (name === 'retry-after' ? retryAfter : null) }, body: null };
      if (!chance(100)) return resolve(answer);
      // Now and then the answer takes up to 3 s.
      const handle = time.timers.set(() => {
        answers.delete(handle);
        resolve(answer);
      }, random(3000));
      answers.add(handle);
      return undefined;
    });
  }

  // --- the file ---

  function write(state, realWrite) {
    if (elapsed < failingUntil) {
      stats.failedWrites += 1;
      throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
    }
    const at = now();
    if (!closing && lastWrite && lastWrite.setBack === setBack && at - lastWrite.at < 2000) bad(`two writes ${at - lastWrite.at} ms apart`);
    const sending = new Set();
    for (const { id, batches } of state.schedules) {
      for (const batch of batches) if (batch.sending) sending.add(`${id} ${batch.fireAt}`);
    }
    if (claims > 1 || sending.size > 1) bad(`more than one claim in a write: ${claims} claimed, ${sending.size} sending`);
    if (realWrite) realWrite(state);
    else disk = JSON.stringify(state);
    lastWrite = { at, setBack };
    writtenSending = sending;
    claims = 0;
    journal = [];
  }

  /** The file must load: the real one, or the kept string written as statefile.mjs writes it. Returns openState's result. */
  async function load() {
    if (!real) fs.writeFileSync(file, JSON.stringify({ version: 1, ...JSON.parse(disk) }), { mode: 0o600 });
    else if (POSIX && fs.existsSync(file) && (fs.statSync(file).mode & 0o777) !== 0o600) bad(`the file's mode is ${(fs.statSync(file).mode & 0o777).toString(8)}`);
    const opened = await openState({ dir, root: REPO_ROOT });
    if (!opened.ok) assert.fail(`seed ${seed}, day ${Math.floor(elapsed / DAY)}: the file does not load: ${opened.reason}\n${problems.join('\n')}`);
    return opened;
  }

  /** Start (again) at the wall time `at`. */
  async function boot(at) {
    for (const undo of journal.reverse()) undo();
    journal = [];
    claims = 0;
    const loaded = await load();
    time = fakeTime(at);
    ntfyLive = new Set();
    answers = new Set();
    const ntfyTimers = {
      set(fn, ms) {
        const handle = time.timers.set(() => {
          ntfyLive.delete(handle);
          fn();
        }, ms);
        ntfyLive.add(handle);
        return handle;
      },
      clear(handle) {
        ntfyLive.delete(handle);
        time.timers.clear(handle);
      },
    };
    const { settings } = parseNtfy({ NTFY_SERVER: 'http://127.0.0.1:9' });
    const ntfy = createNtfy({ settings, fetch, timers: ntfyTimers });
    const opened = { ...loaded, write: (state) => write(state, real ? loaded.write : null) };
    app = await mount(t, { dir, keys, time, fake: { fetch }, ntfy, opened, makeSchedules });
    delaysSeen = 0;
    linesSeen = 0;
  }

  // --- the clients ---

  const clients = Array.from({ length: devices }, (_, dev) => ({
    dev,
    // Devices 1 and 2 share a topic.
    topic: `topic-soak-${seed}-${String(dev === 2 ? 1 : dev).padStart(6, '0')}`,
    id: null,
    list: new Map(),
    rids: 0,
    silentUntil: -1,
  }));
  let serial = 0;

  function unlock(client) {
    client.id = app.add(client.topic, names[client.dev % names.length]);
    open.set(client.id, new Map());
  }

  /** A reminder of `client` at a new time (a whole minute up to 26 h ahead, now and then one it has already). */
  function set(client, rid = `r${(client.rids += 1)}`) {
    const others = [...client.list.values()];
    const shared = others.length > 0 && chance(150) ? others[random(others.length)].fireAt : null;
    const fireAt = shared !== null && shared > now() ? shared : (Math.floor(now() / MINUTE) + 2 + random(26 * 60)) * MINUTE;
    serial += 1;
    client.list.set(rid, { rid, fireAt, title: `d${client.dev}m${serial}` });
  }

  /** Send the client's whole schedule, and check what the server took. */
  function sync(client) {
    const at = now();
    for (const [rid, { fireAt }] of client.list) if (at - fireAt > 6 * HOUR) client.list.delete(rid);
    if (app.devices.get(client.id) === null) {
      // Forgotten, or unlocked shortly before a kill: unlock again.
      if (open.get(client.id)?.size) bad('an unknown device holds reminders');
      unlock(client);
    }
    const { id } = client;
    const wanted = [...client.list.values()];
    app.put(id, wanted);
    const held = new Map((app.schedules.snapshot().find((s) => s.id === id)?.reminders ?? []).map((r) => [r.rid, r]));
    const mine = open.get(id);
    for (const [rid, title] of [...mine]) {
      if (client.list.get(rid)?.title !== title) {
        setFate(title, 'cancelled');
      } else if (held.get(rid)?.title !== title) {
        bad(`${title} is held unsent, the client still sends it, and the resync dropped it`);
      }
    }
    for (const [rid, { fireAt, title }] of held) {
      if (mine.get(rid) === title) continue;
      if (client.list.get(rid)?.title !== title) bad(`${title} is held and the client did not send it`);
      const before = titles.get(title);
      // What was dropped and never claimed is not in firedTo: after the clock was set back it is ahead again, and taken again.
      const again = before !== undefined && (before.fate === 'late' || before.fate === 'limit') && !posted.has(title) && before.droppedAt !== setBack && fireAt > at;
      if (before?.fate && !again) bad(`${title} is held again after it ended: ${before.fate}`);
      titles.set(title, { dev: client.dev, id, rid, fireAt, title, fate: null });
      mine.set(rid, title);
      journal.push(() => {
        mine.delete(rid);
        if (before) titles.set(title, before);
        else titles.delete(title);
      });
    }
    // Nothing that is further ahead than the clock was ever set can have been sent.
    for (const { rid, fireAt, title } of wanted) if (fireAt - at > 17 * HOUR && held.get(rid)?.title !== title) bad(`${title} was not taken`);
  }

  // --- the checks of one step ---

  /** The delays and the log lines of the app that runs, those not looked at yet. Also asked before an app is replaced. */
  function drain() {
    for (; delaysSeen < app.delays.length; delaysSeen += 1) if (app.delays[delaysSeen] > 60_000) bad(`a delay of ${app.delays[delaysSeen]} ms`);
    for (; linesSeen < app.lines.length; linesSeen += 1) {
      const line = app.lines[linesSeen];
      lines.push(line);
      if (!KNOWN_LINES.some((pattern) => pattern.test(line)) || /topic-|d\d+m\d+/.test(line)) bad(`a log line: ${line}`);
    }
  }

  function check() {
    const at = now();
    const schedules = new Map(app.schedules.snapshot().map((s) => [s.id, s]));
    const known = app.devices.snapshot();
    const ids = new Set(known.map((d) => d.id));
    for (const { id, reminders, batches, today } of schedules.values()) {
      if (!ids.has(id)) bad('a schedule without a device');
      const mine = open.get(id);
      const sending = new Set(batches.filter((b) => b.sending).map((b) => b.fireAt));
      for (const { rid, fireAt, title } of reminders) {
        if (mine?.get(rid) !== title || titles.get(title).fireAt !== fireAt) bad(`${title} is held, and should not be`);
        if (at - fireAt > 6 * HOUR + 2 * MINUTE && !sending.has(fireAt)) bad(`${title} is still held ${(at - fireAt) / HOUR} h after its time`);
      }
      if (today.day === dayOf(at)) {
        const want = tally.get(id)?.day === today.day ? tally.get(id) : { sent: 0, limit: 0, late: 0, failed: 0 };
        for (const name of ['sent', 'limit', 'late', 'failed']) {
          if (today[name] !== want[name]) bad(`the day's ${name} is ${today[name]}, ${want[name]} happened`);
        }
      }
    }
    for (const [id, mine] of open) {
      const held = schedules.get(id)?.reminders.length ?? 0;
      if (mine.size !== held) bad(`a reminder ended as nothing: ${mine.size} should be held, ${held} are`);
    }
    for (const device of known) {
      const schedule = schedules.get(device.id);
      const lastFire = Math.max(schedule?.lastFire ?? -Infinity, ...(schedule?.reminders ?? []).map((r) => r.fireAt));
      const expires = Math.max((device.lastSync ?? device.created) + 30 * DAY, lastFire + DAY);
      if (at > expires + 2 * MINUTE) bad(`a device is kept ${(at - expires) / DAY} days past its time`);
    }
    recent = recent.filter((post) => at - post.at <= 70_000);
    const topics = new Set(recent.map((post) => post.topic)).size;
    if (app.scheduler.topicCount() > topics) bad(`${app.scheduler.topicCount()} topics remembered, ${topics} had a message in the last 70 s`);
    drain();
    const beats = time.pending().length - ntfyLive.size - answers.size;
    if (beats !== 1) bad(`${beats} pending beats`);
    if (real && POSIX && fs.existsSync(file) && (fs.statSync(file).mode & 0o777) !== 0o600) bad(`the file's mode is ${(fs.statSync(file).mode & 0o777).toString(8)}`);
    assert.deepEqual(problems, []);
  }

  async function advance(ms) {
    await time.advance(ms, { open: true });
    elapsed += ms;
  }

  /** Set the clock by `by` ms. A set-back that crosses midnight starts the counts of the days it crossed again. */
  function jump(by) {
    const before = now();
    time.jump(by);
    offset += by;
    if (by > 0) {
      stats.forward += 1;
      return;
    }
    stats.back += 1;
    setBack += 1;
    if (dayOf(now()) === dayOf(before)) return;
    for (let day = dayOf(now()); day <= dayOf(before); day += 1) excused.add(day);
  }

  async function restart() {
    const at = now();
    if (chance(500)) {
      stats.kills += 1;
    } else {
      stats.stops += 1;
      closing = true;
      const done = app.close().then(
        () => null,
        (error) => error.code,
      );
      await advance(2300);
      const code = await done;
      closing = false;
      if (code !== null && code !== 'ENOSPC') bad(`close() failed: ${code}`);
    }
    drain();
    // Down for a moment, now and then for hours.
    const down = chance(150) ? random(8 * HOUR) : random(MINUTE);
    elapsed += down;
    await boot(Math.max(now(), at) + down);
  }

  // --- the run ---

  await boot(NOON + random(DAY));
  for (const client of clients) unlock(client);
  await advance(5000);
  let day = -1;
  while (elapsed < days * DAY) {
    if (Math.floor(elapsed / DAY) > day) {
      day = Math.floor(elapsed / DAY);
      await load();
      // The first device falls silent for good on day 3; in a long run another one, every 50 days, for 35.
      if (day === 3) clients[0].silentUntil = Infinity;
      if (day % 50 === 10 && day > 10) clients[1 + random(devices - 1)].silentUntil = day + 35;
      // Outages of 3 and 7 hours, every 45 days.
      if (day % 45 === 8) outageUntil = now() + 3 * HOUR;
      if (day % 45 === 25) outageUntil = now() + 7 * HOUR;
      const busy = chance(300);
      for (const client of clients) {
        if (day < client.silentUntil) continue;
        for (let n = busy ? 14 + random(14) : 1 + random(6); n > 0; n -= 1) set(client);
        sync(client);
      }
    }

    if (chance(250)) {
      const client = clients[random(devices)];
      if (day >= client.silentUntil) {
        const rids = [...client.list.keys()];
        const dice = random(10);
        if (rids.length > 0 && dice < 3) set(client, rids[random(rids.length)]);
        else if (rids.length > 0 && dice < 5) client.list.delete(rids[random(rids.length)]);
        else if (dice < 7) set(client);
        sync(client);
      }
    }
    if (chance(8)) {
      // Forward or back by hours, within -6 h and +10 h of the start's clock.
      let by = chance(500) ? HOUR * (1 + random(8)) + random(HOUR) : -(HOUR * (1 + random(5)) + random(HOUR));
      if (offset + by > 10 * HOUR || offset + by < -6 * HOUR) by = -by;
      if (offset + by <= 10 * HOUR && offset + by >= -6 * HOUR) jump(by);
    } else if (chance(10)) {
      const by = (chance(500) ? 1 : -1) * (1 + random(30_000));
      if (offset + by <= 10 * HOUR && offset + by >= -6 * HOUR) jump(by);
    }
    if (chance(4)) failingUntil = elapsed + MINUTE + random(20 * MINUTE);
    if (chance(7)) {
      // Often right after a message, when its answer is not in the file yet.
      if (chance(600)) {
        const posts = stats.posts;
        for (let i = 0; i < 600 && stats.posts === posts; i += 1) await advance(1000);
      }
      await restart();
    }

    await advance(2 * MINUTE + random(23 * MINUTE));
    check();
    if (real) await load();
  }

  // Four days with no news and no trouble: everything held comes to its end.
  quiet = true;
  failingUntil = -1;
  outageUntil = -1;
  for (let hour = 0; hour < 4 * 24; hour += 1) {
    await advance(HOUR);
    check();
  }
  await app.close();
  drain();
  await load();

  for (const record of titles.values()) {
    if (record.fate === null) bad(`${record.title} never ended`);
    else stats[record.fate] += 1;
    if (record.fate === 'sent' && !delivered.has(record.title)) bad(`${record.title} counts as sent, ntfy never took it`);
    if ((record.fate === 'late' || record.fate === 'limit') && delivered.has(record.title)) bad(`${record.title} counts as ${record.fate}, ntfy took it`);
  }
  assert.equal(stats.sent + stats.failed + stats.late + stats.limit + stats.cancelled, titles.size, 'the sums agree');
  if (days >= 40 && app.devices.get(clients[0].id) !== null) bad('the silent device is still there');
  const total = dayOf(NOON + elapsed) - dayOf(NOON) + 1;
  stats.strictDays = total - excused.size;
  if (stats.strictDays < total * 0.75) bad(`the budgets were checked on only ${stats.strictDays} of ${total} days`);
  assert.deepEqual(problems, []);
  t.diagnostic(`seed ${seed}: ${devices} devices, ${days} days, ${titles.size} reminders, ${JSON.stringify(stats)}, ${lines.length} log lines`);
  return stats;
}

describe('the soak', () => {
  const totals = {};
  let seeds = 0;

  for (const [seed, devices] of SEEDS) {
    test(`seed ${seed}: ${devices} devices, ${DAYS} days, every rule at every step`, async (t) => {
      const stats = await soak(t, { seed, devices, days: DAYS });
      for (const [name, value] of Object.entries(stats)) totals[name] = (totals[name] ?? 0) + value;
      seeds += 1;
      if (!FULL) return;
      // The run is a real one.
      assert.ok(stats.sent > DAYS * 20, `only ${stats.sent} sent`);
      for (const name of ['failed', 'late', 'limit', 'cancelled', 'kills', 'stops', 'back', 'forward', 'failedWrites', 'forgotten', 'retryAfter']) {
        assert.ok(stats[name] > 0, `no case of ${name}`);
      }
    });
  }

  test('the seeds together reached the shared limit, and the reserved key sent past it', (t) => {
    if (!FULL || seeds < SEEDS.length) return t.skip('a short or a partial run');
    assert.ok(totals.sharedLimit > 0, 'the shared part was never used up');
    assert.ok(totals.reservedSentWhenShared > 0, 'the reserved key never sent after the shared part was used up');
    return undefined;
  });

  test('3 days on the real openState file: the same rules, and the file loads with mode 0600', async (t) => {
    const stats = await soak(t, { seed: 7, devices: 9, days: 3, real: true });
    assert.ok(stats.sent > 50 && stats.kills + stats.stops > 0, `not a real run: ${JSON.stringify(stats)}`);
  });
});
