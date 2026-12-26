// The scheduler of the reminder server (v1.8.1): when a batch goes out, what it may cost, and when the file is written.
// No side effects when imported; createScheduler sets its first timer.
//
// One timer, one beat. A beat, in one synchronous step, forgets expired devices, drops what can't go, marks at most one
// batch `sending` and writes the file. Only when that write succeeded is the batch sent. So whatever happens next, the
// file already says that the batch may have gone out, and a restart never sends it again: a batch found `sending` at the
// start ends as failed ('stopped', schedules.mjs). With one write per 2 s this makes one message per 2 s at most.
//
// The timer comes at the moment the next batch can be claimed, and waitOf() is the one function that says when that is,
// for the claim and for the timer. While a POST of the scheduler is open there is no such moment: its answer sets the
// timer again.
//
// The clock may be set back or forward at any time. A stored time counts only while it is in the past and recent enough
// (ageOf), so one from the future never holds anything up.
//
// An error in a beat or in the handling of an answer is one line in the log, and the timer is set again: it never reaches
// the site. No line holds a label, a topic, a title, an id, a path or an address.

import { createDevices } from './devices.mjs';
import { createLimiter } from './limiter.mjs';
import { errorLabel } from './log.mjs';
import { TEST_WORDS, wordsFor } from './ntfy.mjs';
import { DAY, MINUTE, createSchedules } from './schedules.mjs';

const HOUR = 60 * MINUTE;
/** The longest time between two beats. */
const MAX_DELAY_MS = 60_000;
/** The shortest delay after a beat that did nothing, so no mistake here can become a busy loop. */
const IDLE_DELAY_MS = 1000;
/** The file is written at most once in this time (close() aside). */
const WRITE_GAP_MS = 2000;
/** The time between two messages to one topic, and before a late message after any other. */
const TOPIC_GAP_MS = 10_000;
const LATE_GAP_MS = 5000;
/** From when a message says "(late)", and the most it may be late. */
const LATE_MS = 5 * MINUTE;
const TOO_LATE_MS = 6 * HOUR;
/** The longest wait there is for another try: a `nextAt` further ahead comes from a clock that was set back. */
const MAX_WAIT_MS = 2 * HOUR;
/** How long close() waits for an open POST, and then for the end of the ones it aborted. */
const CLOSE_WAIT_MS = 2000;
const ABORT_WAIT_MS = 250;
/** The two lines that can repeat are logged at most this often. */
const LOG_GAP_MS = HOUR;
const TESTS_PER_LABEL = { max: 3, windowMs: 10 * MINUTE };

/** What a message ended as when nobody can know whether ntfy got it. */
const STOPPED = Object.freeze({ ok: false, retry: false, reason: 'stopped', status: null, retryAfter: null });

// --- the budgets ---

const BUDGETS = [
  ['total', 'NTFY_DAILY_BUDGET', 200],
  ['key', 'KEY_DAILY_BUDGET', 50],
  ['device', 'DEVICE_DAILY_BUDGET', 20],
];
const BUDGET = /^[1-9][0-9]{0,5}$/;

const reservedIn = (keys) => [...keys.values()].reduce((sum, { budget }) => sum + (budget ?? 0), 0);

/**
 * The three daily budgets of the environment object it is given: { ok: true, budgets: { total, key, device } }, or { ok:
 * false, reason }. An empty value counts as unset. `keys` is parseKeys' Map: a key with a budget of its own has that many
 * messages reserved, so all of them must fit into the total.
 */
export function parseBudgets(env, keys) {
  const budgets = {};
  for (const [name, setting, unset] of BUDGETS) {
    const text = env[setting] || String(unset);
    if (!BUDGET.test(text)) return { ok: false, reason: `${setting} is not a whole number from 1 to 999999` };
    budgets[name] = Number(text);
  }
  if (reservedIn(keys) > budgets.total) {
    return { ok: false, reason: 'the budgets in MP_KEYS add up to more than NTFY_DAILY_BUDGET' };
  }
  // One device must never be able to use up its key's budget.
  if ([...keys.values()].some(({ budget }) => budgets.device >= (budget ?? budgets.key))) {
    return { ok: false, reason: "DEVICE_DAILY_BUDGET is not lower than every key's budget" };
  }
  return { ok: true, budgets };
}

// --- the scheduler ---

const dayOf = (at) => Math.floor(at / DAY);

/**
 * @param {object} options
 *   spent: the state file's: { day, keys: [{ label, n }] }.
 *   corrected: what was loaded differs from the file, or the file needs a new mode: the first beat writes it.
 *   write: (state) => void, statefile.mjs's; it throws when the file was not written.
 *   keys: parseKeys' Map. budgets: parseBudgets'.
 *   devices, schedules: the stores. Their onChange must call changed().
 *   ntfy: createNtfy's.
 *   now: () => milliseconds. timers: { set(fn, ms), clear(handle) }. log: (line) => void.
 */
export function createScheduler({ spent: saved, corrected = false, write, keys, budgets, devices, schedules, ntfy, now, timers, log }) {
  let timer = null;
  let closed = false;
  let closing = null;
  // dirty: memory differs from the file. owed: it does because of something that happened since the start, so close() has
  // to write it; a correction of what was loaded is found again at the next start.
  let dirty = corrected;
  let owed = false;
  // The last try to write; the start counts as one.
  let wroteAt = now();
  // A beat or an answer is at work: it sets the timer itself, once, when it is done.
  let quiet = false;
  // A POST of the scheduler (not a test's) is open.
  let posting = false;
  const posts = new Set();
  const stop = new AbortController();
  // Topic to the time of its last message. In memory only.
  const topics = new Map();
  const testsOf = createLimiter({ ...TESTS_PER_LABEL, now });
  // Replaced, never changed, so a claim can be taken back.
  let spent = { day: saved.day, counts: new Map(saved.keys.map(({ label, n }) => [label, n])) };

  /** How long ago `t` was: Infinity for never, and for a time in the future (the clock was set back). */
  const ageOf = (t, at) => (t === null || t > at ? Infinity : at - t);

  // --- the log ---

  let writeFailed = false;
  let beatLoggedAt = null;
  let ntfyLoggedAt = null;
  let ntfyFailures = 0;

  function noteBeat(error) {
    const at = now();
    if (ageOf(beatLoggedAt, at) < LOG_GAP_MS) return;
    beatLoggedAt = at;
    log(`mp-server: reminders beat failed (${errorLabel(error)})`);
  }

  function noteResult(result) {
    if (result.ok) return;
    ntfyFailures += 1;
    const at = now();
    if (ageOf(ntfyLoggedAt, at) < LOG_GAP_MS) return;
    ntfyLoggedAt = at;
    log(`mp-server: ntfy failed ${ntfyFailures} times (last: ${result.status ?? result.reason})`);
  }

  // --- the budgets ---

  const reserved = reservedIn(keys);
  const isReserved = (label) => (keys.get(label)?.budget ?? null) !== null;
  /** What each label has spent today. Another day's counts are nothing. */
  const countsAt = (at) => (spent.day === dayOf(at) ? spent.counts : new Map());

  /** Is a budget used up today, for a device of `label` that has used `used` itself? */
  function isOver(label, used, at) {
    const counts = countsAt(at);
    const own = counts.get(label) ?? 0;
    if (used >= budgets.device || own >= (keys.get(label)?.budget ?? budgets.key)) return true;
    if (isReserved(label)) return false;
    // The rest is shared by all others, a label that is no longer in MP_KEYS too.
    let shared = 0;
    for (const [other, n] of counts) if (!isReserved(other)) shared += n;
    return shared >= budgets.total - reserved;
  }

  function charge(label, at) {
    const counts = new Map(countsAt(at));
    counts.set(label, (counts.get(label) ?? 0) + 1);
    spent = { day: dayOf(at), counts };
  }

  // --- when ---

  /** Forget the topics whose last message holds up nothing any more. */
  function pruneTopics(at) {
    for (const [topic, t] of topics) if (ageOf(t, at) >= TOPIC_GAP_MS) topics.delete(topic);
  }

  const topicWait = (topic, at) => Math.max(0, TOPIC_GAP_MS - ageOf(topics.get(topic) ?? null, at));
  const writeWait = (at) => Math.max(0, WRITE_GAP_MS - ageOf(wroteAt, at));

  /** The wait of a late message: 5 s after the last one to anybody. */
  function lateWait(at) {
    let wait = 0;
    for (const t of topics.values()) wait = Math.max(wait, LATE_GAP_MS - ageOf(t, at));
    return wait;
  }

  const isLate = (fireAt, at) => at - fireAt >= LATE_MS;

  /** In how many ms the batch (an entry of schedules.due) can be claimed, as things are: 0 is now, Infinity never. */
  function waitOf({ id, fireAt, nextAt, sending }, at) {
    const device = devices.get(id);
    if (posting || sending || !device) return Infinity;
    const again = nextAt === null || nextAt - at > MAX_WAIT_MS ? 0 : nextAt - at;
    const wait = Math.max(0, fireAt - at, again, topicWait(device.topic, at), writeWait(at));
    return isLate(fireAt, at + wait) ? Math.max(wait, lateWait(at)) : wait;
  }

  /** In how many ms the next beat has something to do. */
  function nextWork(at) {
    let wait = dirty ? writeWait(at) : Infinity;
    for (const batch of schedules.due(schedules.nextFire(at) ?? at)) wait = Math.min(wait, waitOf(batch, at));
    return wait;
  }

  /** Set the one timer. idle: the beat before did nothing. failed: it threw, so nothing is asked now. */
  function arm({ idle = false, failed = false } = {}) {
    if (closed) return;
    if (timer !== null) timers.clear(timer);
    let delay = MAX_DELAY_MS;
    if (!failed) {
      try {
        delay = Math.min(delay, nextWork(now()));
      } catch (error) {
        noteBeat(error);
      }
    }
    timer = timers.set(beat, idle ? Math.max(delay, IDLE_DELAY_MS) : delay);
  }

  function changed() {
    dirty = true;
    owed = true;
    if (!quiet) arm();
  }

  // --- the file ---

  /** Write the file now. The error if that failed, else null. */
  function save() {
    wroteAt = now();
    try {
      write({
        devices: devices.snapshot(),
        schedules: schedules.snapshot(),
        spent: { day: spent.day, keys: [...spent.counts].map(([label, n]) => ({ label, n })) },
      });
    } catch (error) {
      if (!writeFailed) log(`mp-server: reminders state not written (${errorLabel(error)})`);
      writeFailed = true;
      return error;
    }
    writeFailed = false;
    dirty = false;
    owed = false;
    return null;
  }

  // --- the beat ---

  function forgetExpired(at) {
    for (const device of devices.snapshot()) {
      if (at < schedules.expires(device)) continue;
      devices.remove(device.label, device.id);
      schedules.drop(device.id);
    }
  }

  /** Drop what can't go any more. dropBatch refuses a batch that is being sent: its answer is still to come. */
  function dropHopeless(at) {
    for (const { id, fireAt, tries, used } of schedules.due(at)) {
      const device = devices.get(id);
      if (!device) continue;
      if (at - fireAt > TOO_LATE_MS) schedules.dropBatch(id, fireAt, 'late');
      // A batch that was tried is paid for.
      else if (tries === 0 && isOver(device.label, used, at)) schedules.dropBatch(id, fireAt, 'limit');
    }
  }

  /** Claim the batch whose turn it is: { id, fireAt, topic, text, undo }, or null. */
  function claimNext(at) {
    const ready = schedules.due(at).filter((batch) => waitOf(batch, at) === 0);
    if (ready.length === 0) return null;
    // On time first, then the oldest.
    ready.sort((a, b) => isLate(a.fireAt, at) - isLate(b.fireAt, at) || a.fireAt - b.fireAt);
    const [{ id, fireAt, reminders }] = ready;
    const { label, topic } = devices.get(id);
    const text = wordsFor(reminders, { late: isLate(fireAt, at) });
    const before = { spent, topicAt: topics.get(topic) };
    const claim = schedules.claim(id, fireAt);
    if (!claim) return null;
    if (claim.first) charge(label, at);
    topics.set(topic, at);
    const undo = () => {
      schedules.unclaim(id, fireAt);
      spent = before.spent;
      if (before.topicAt === undefined) topics.delete(topic);
      else topics.set(topic, before.topicAt);
    };
    return { id, fireAt, topic, text, undo };
  }

  /** The work of a beat. True if it wrote the file. */
  function work(at) {
    pruneTopics(at);
    forgetExpired(at);
    schedules.forgetAhead(at);
    dropHopeless(at);
    const claimed = claimNext(at);
    // The timer never comes within 2 s of the last write (waitOf, nextWork), so this keeps to one write per 2 s.
    if (!dirty) return false;
    if (save() !== null) {
      claimed?.undo();
      return false;
    }
    if (claimed) {
      posting = true;
      track(post(claimed));
    }
    return true;
  }

  function beat() {
    timer = null;
    let wrote = false;
    let failed = false;
    quiet = true;
    try {
      wrote = work(now());
    } catch (error) {
      failed = true;
      noteBeat(error);
    } finally {
      quiet = false;
    }
    arm({ idle: !wrote, failed });
  }

  // --- the POSTs ---

  /** Remember a POST until it is over, for idle() and close(). */
  function track(promise) {
    const over = () => posts.delete(promise);
    posts.add(promise);
    promise.then(over, over);
    return promise;
  }

  /** One try of a claimed batch, and what its answer means. It never rejects. */
  async function post({ id, fireAt, topic, text }) {
    let failed = false;
    try {
      const result = await ntfy.send({ topic, message: text }, stop.signal).catch((error) => {
        // send() doesn't do this. If it ever did, the batch must not stay `sending` until the next start.
        noteBeat(error);
        return STOPPED;
      });
      // Aborted by close(): the batch stays `sending` in the file.
      if (stop.signal.aborted) return;
      quiet = true;
      schedules.finish(id, fireAt, result);
      noteResult(result);
    } catch (error) {
      failed = true;
      noteBeat(error);
    } finally {
      quiet = false;
      posting = false;
      arm({ failed });
    }
  }

  async function postTest(id, topic) {
    const result = await ntfy.send({ topic, message: TEST_WORDS }, stop.signal);
    if (stop.signal.aborted) return notSent(STOPPED);
    schedules.count(id, result);
    noteResult(result);
    return result.ok ? { sent: true, error: null } : notSent(result);
  }

  const notSent = ({ reason, status }) => ({ sent: false, error: { at: now(), reason, status } });

  async function idle() {
    while (posts.size > 0) await Promise.allSettled(posts);
  }

  /** Wait until no POST is open, at most `ms`. */
  async function idleWithin(ms) {
    let deadline;
    await Promise.race([idle(), new Promise((resolve) => (deadline = timers.set(resolve, ms)))]);
    timers.clear(deadline);
  }

  async function shut() {
    closed = true;
    if (timer !== null) timers.clear(timer);
    timer = null;
    let error = owed ? save() : null;
    if (posts.size > 0) {
      await idleWithin(CLOSE_WAIT_MS);
      if (posts.size > 0) {
        stop.abort();
        await idleWithin(ABORT_WAIT_MS);
      }
      if (owed) error = save();
    }
    if (error !== null) throw error;
  }

  // Two devices may share a topic, so the later time counts.
  for (const { id, sentAt } of schedules.snapshot()) {
    const topic = devices.get(id)?.topic;
    if (topic !== undefined && sentAt !== null && sentAt <= wroteAt) topics.set(topic, Math.max(sentAt, topics.get(topic) ?? 0));
  }
  pruneTopics(wroteAt);
  arm();

  return {
    /** Something in the stores changed: what their onChange calls. */
    changed,

    /**
     * Send a test notification to the device's topic: all of POST test but HTTP. { refused, wait } (the error's text, and
     * the whole seconds until it may work) when a limit says no, and nothing is recorded then; else { sent, error }, error
     * being null or { at, reason, status }. The limits are asked and recorded before the first await.
     */
    async test(id) {
      const at = now();
      const device = closed ? null : devices.get(id);
      if (!device) return notSent(STOPPED);
      const { label, topic } = device;
      pruneTopics(at);
      const wait = Math.max(testsOf.wait(label), Math.ceil(topicWait(topic, at) / 1000));
      if (wait > 0) return { refused: 'too many requests', wait };
      if (isOver(label, schedules.used(id), at)) {
        return { refused: 'daily limit reached', wait: Math.ceil(((dayOf(at) + 1) * DAY - at) / 1000) };
      }
      testsOf.add(label);
      topics.set(topic, at);
      charge(label, at);
      schedules.charge(id);
      return track(postTest(id, topic));
    },

    /** For tests: resolves when no POST is open, the last answer has been handled and the timer is set again. */
    idle,

    /** For tests: how many topics are remembered. */
    topicCount: () => topics.size,

    /**
     * Stop: no timer and no claim any more. Writes what is not in the file yet, waits for an open POST at most 2 s, then
     * aborts it, and writes again if its answer changed something. Rejects when the last write failed. Any further call
     * gets the same promise.
     */
    close: () => (closing ??= shut()),
  };
}

/**
 * The one start: the devices, then the schedules whose device is still there, then the scheduler, whose first timer is
 * the last step. Writes nothing. `opened` is openState's result, `ntfy` createNtfy's, and the make functions are for
 * tests. Returns { devices, schedules, scheduler }.
 */
export function startReminders({
  opened,
  keys,
  budgets,
  ntfy,
  now,
  timers,
  log,
  makeDevices = createDevices,
  makeSchedules = createSchedules,
  makeScheduler = createScheduler,
}) {
  const { state, write } = opened;
  let scheduler = null;
  const onChange = () => scheduler.changed();
  const devices = makeDevices({ keys, now, saved: state.devices, onChange });
  const ids = new Set(devices.snapshot().map(({ id }) => id));
  const schedules = makeSchedules({ saved: state.schedules.filter(({ id }) => ids.has(id)), now, onChange });
  const corrected = opened.corrected || ids.size < state.devices.length || schedules.ended > 0;
  scheduler = makeScheduler({ spent: state.spent, corrected, write, keys, budgets, devices, schedules, ntfy, now, timers, log });
  return { devices, schedules, scheduler };
}
