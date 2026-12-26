// src/net/reminders.js (v1.8.2, items 2 and 3; roadmap section 4.12 and section 5, Reminders): the requests to the site's reminder server and the engine
// that keeps its schedule the one this browser wants. The only file that knows the server's routes or puts the device's token in a header.
//
//   const reminders = createReminders({ local, locks, store, updates, attention, live, now });
//     attention()   whether the page is shown and has the focus; live() false: the page is dead and starts nothing
//   For main.js:     load()  tick()  shown()  restored()  hidden()  online()
//   For the UI:      state()  onChange(fn)  fresh()  unlock({ key, topic })  setTopic(topic)  pause()  resume()  turnOff()
//                    change({ includeTitles | defaults | allDayTime })  test()  status()  devices()  forget(id)
//
// WITH NO DEVICE IT MAKES NO REQUEST AT ALL, whatever happens. The four ways to be badly wrong, and what prevents each:
//   - An old schedule after a Pause. Every send is one pass through the Web Lock `mp.reminders`, so no two of any tab overlap; what it sends is decided
//     inside that lock, from a fresh hold of `mp.tasks` that ends before the request. A Pause writes its flag first and sends second: whatever was under way
//     has the lock before its empty schedule, and whatever comes after reads the flag. Nothing built is kept: a "queue" is only the fact that a send is due.
//     No request outlives its page (the fetch option for that is never used): a closed tab's full schedule could land after another tab's empty one.
//   - An empty schedule from a list that can't be read. `readForSend` says so (`unreadable`, or a failure), and then nothing is sent.
//   - The token in another place. It is in the header of a request, in local variables here, and nowhere else: no state, result, error or log line holds it,
//     nor the access key, nor (but for `state().topic`) the topic.
//   - A device cleared by somebody else's 401. Only the server's own (its JSON body says `unlock this device first`) clears one, and only the one that asked.
//
// Order of the locks: `mp.reminders`, then `mp.tasks`; never the reverse, and no hold of `mp.tasks` is open across a request.
//
// `state()` is frozen: `{ mode, forgotten, waiting, cause, running, quiet, unreadable, topic, includeTitles, defaults, allDayTime, report }`.
//   waiting   the last send didn't land, or another tab changed the keys and this page's send is still to come
//   cause     why: `offline`, `failed` (network, deadline, 5xx, anything undocumented), `busy` (429), `storage` (no request was made), `unreadable`, `off`
//             (404), `refused` (400), `many` (409), `large` (413), or null
//   quiet     the server is known to ring for nothing of this device (see `quiet()`)
//   report    `{ at, count, untitled, over, far, titles }`: what `buildSchedule` said of the last full schedule that landed from this page (`at` null and
//             zeros before one, and after an empty one); `titles`: by what this page knows the server may hold titles
//
// A press resolves `{ status: 'ok', ... }` or `{ status: 'failed', cause }`, with `retryAfter` (seconds, or null) for the causes `busy` and `limit` (the
// test's daily limit). It rejects only for a caller's mistake (a TypeError that names the argument, never its value). More causes: `forgotten` (the
// server's own 401), `locked` (no device here), `present` (one appeared meanwhile), `leaving` (a Turn off isn't confirmed yet).
//
// It must never touch the DOM or a browser storage API, log, or show the server's texts (they are only compared).

import { createBus } from '../core/bus.js';
import {
  DEVICE_ID_RE, TOKEN_RE, TOPIC_RE, buildSchedule, concernsReminders, createRemindersKeys, remindersView,
} from '../core/reminders.js';
import { KEYS } from '../core/schema.js';

/** One request's deadline, over the answer's body too (the server ends a request at 15 s). */
export const DEADLINE_MS = 20_000;
/** How long a send waits for the send lock. */
export const LOCK_WAIT_MS = 30_000;
/** After this long a press of Pause or Turn off answers `failed`, and its send goes on. */
export const ANSWER_MS = 30_000;
/** A page in use: this long after the last change; its first FREE_STARTS sends of SPACING_WINDOW_MS need no spacing, later ones SPACING_MS. */
export const DEBOUNCE_MS = 2000;
export const FREE_STARTS = 5;
export const SPACING_WINDOW_MS = 600_000;
export const SPACING_MS = 30_000;
/** Any other page: this long after the first unsent change, and this long between two sends. */
export const IDLE_DEBOUNCE_MS = 60_000;
export const IDLE_SPACING_MS = 180_000;
/** After another tab's change of the keys: later than that tab's own send. */
export const FOLLOW_MS = 5000;
export const RETRY_MS = Object.freeze([30_000, 120_000, 600_000]);
/** A 429 without a valid Retry-After, and the longest one that is believed (seconds). */
export const BUSY_S = 60;
export const BUSY_MAX_S = 3600;
/** After a Pause's empty schedule landed: once more, against a request of a closed tab that was already past the browser. */
export const GUARD_MS = 20_000;
export const HEARTBEAT_MS = 86_400_000;

const SEND_LOCK = 'mp.reminders';
const EMPTY = '{"reminders":[]}';
const NOT_UNLOCKED = 'unlock this device first';
const DAILY_LIMIT = 'daily limit reached';
const REASONS = ['rejected', 'busy', 'server', 'network', 'stopped'];
const DEVICES_MAX = 100;

const CAUSES = Object.freeze({ 400: 'refused', 404: 'off', 409: 'many', 413: 'large' });

const fail = (fnName, what) => new TypeError(`${fnName}: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isCount = (v) => Number.isSafeInteger(v) && v >= 0;
const isTimeOrNull = (v) => v === null || isCount(v);

/** An error of our own is thrown again from a timer, so it is still a page error and the engine goes on. */
function throwLater(err) {
  setTimeout(() => {
    throw err;
  }, 0);
}

// ---------------------------------------------------------------------------------------------------------------------
// The requests
// ---------------------------------------------------------------------------------------------------------------------

/** `Retry-After` as whole seconds from 1 to 3,600, else null. */
function retryAfterOf(res) {
  const raw = res.headers?.get('Retry-After') ?? '';
  const n = /^[0-9]{1,4}$/.test(raw) ? Number(raw) : 0;
  return n >= 1 && n <= BUSY_MAX_S ? n : null;
}

/**
 * One request and what it says; it never rejects and leaves no timer. `send(common)` makes the fetch, `want` is the one status that is a success, and
 * `read(data)` gives what a 200 says or null for another shape. Every answer is untrusted: `{ kind: 'ok', data }`, `offline` (the browser says so: nothing
 * was sent), `gone` (the server's own 401), `busy` with `retryAfter` and `limit`, one of CAUSES, or `failed` for everything undocumented.
 */
async function ask(send, { want, read = null, refusals = CAUSES, ownGone = true }) {
  if (navigator.onLine === false) return { kind: 'offline' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEADLINE_MS);
  try {
    const res = await send({ cache: 'no-store', credentials: 'omit', redirect: 'error', signal: controller.signal });
    if (res.status === want && read === null) return { kind: 'ok', data: null };
    let data = null;
    if (res.status === want || res.status === 401 || res.status === 429) {
      try {
        data = await res.json();
      } catch {
        data = null; // no JSON, or cut off
      }
    }
    if (res.status === want) {
      const value = isObj(data) ? read(data) : null;
      return value === null ? { kind: 'failed' } : { kind: 'ok', data: value };
    }
    const error = isObj(data) ? data.error : undefined;
    if (res.status === 401) return { kind: ownGone && error === NOT_UNLOCKED ? 'gone' : 'failed' };
    if (res.status === 429) return { kind: 'busy', retryAfter: retryAfterOf(res), limit: error === DAILY_LIMIT };
    return { kind: Object.hasOwn(refusals, res.status) ? refusals[res.status] : 'failed' };
  } catch {
    return { kind: 'failed' };
  } finally {
    clearTimeout(timer);
  }
}

const bearer = (token) => ({ Authorization: `Bearer ${token}` });
const bearerJSON = (token) => ({ ...bearer(token), 'Content-Type': 'application/json' });

const REFUSED_UNLOCK = Object.freeze({ ...CAUSES, 403: 'refused' });
const newDeviceOf = ({ deviceId, token }) => (typeof deviceId === 'string' && DEVICE_ID_RE.test(deviceId) && typeof token === 'string' && TOKEN_RE.test(token)
  ? { deviceId, token } : null);

const askUnlock = (key, topic) => ask((common) => fetch('/api/reminders/unlock', {
  ...common, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, topic }),
}), { want: 200, read: newDeviceOf, refusals: REFUSED_UNLOCK, ownGone: false });

const askSchedule = (token, body) => ask((common) => fetch('/api/reminders/schedule', {
  ...common, method: 'PUT', headers: bearerJSON(token), body,
}), { want: 204 });

const askTopic = (token, topic) => ask((common) => fetch('/api/reminders/topic', {
  ...common, method: 'PUT', headers: bearerJSON(token), body: JSON.stringify({ topic }),
}), { want: 204 });

const askDelete = (token, id) => ask((common) => fetch(`/api/reminders/device/${id}`, {
  ...common, method: 'DELETE', headers: bearer(token),
}), { want: 204 });

/** The error a status or a test names, without its text: `{ at, reason, status }`, `reason` `other` for one we don't know; undefined when malformed. */
function errorOf(value) {
  if (value === null) return null;
  if (!isObj(value) || !isCount(value.at) || typeof value.reason !== 'string' || !isTimeOrNull(value.status)) return undefined;
  return Object.freeze({ at: value.at, reason: REASONS.includes(value.reason) ? value.reason : 'other', status: value.status });
}

function statusOf({ topic, count, lastSync, expires, sent, dropped, lastError }) {
  const error = errorOf(lastError);
  if (typeof topic !== 'string' || !TOPIC_RE.test(topic) || error === undefined) return null;
  if (!isCount(count) || !isTimeOrNull(lastSync) || !isCount(expires) || !isCount(sent)) return null;
  if (!isObj(dropped) || !isCount(dropped.limit) || !isCount(dropped.late) || !isCount(dropped.failed)) return null;
  const { limit, late, failed } = dropped;
  return { topic, shown: { count, lastSync, expires, sent, dropped: Object.freeze({ limit, late, failed }), lastError: error } };
}

const askStatus = (token) => ask((common) => fetch('/api/reminders/status', { ...common, headers: bearer(token) }), { want: 200, read: statusOf });

function testOf({ sent, error }) {
  if (sent === true) return { sent: true, error: null };
  const why = sent === false ? errorOf(error ?? undefined) : undefined;
  return why === undefined ? null : { sent: false, error: why };
}

const askTest = (token) => ask((common) => fetch('/api/reminders/test', { ...common, method: 'POST', headers: bearer(token) }), { want: 200, read: testOf });

function devicesOf({ devices }) {
  if (!Array.isArray(devices) || devices.length > DEVICES_MAX) return null;
  const good = devices.every((d) => isObj(d) && typeof d.id === 'string' && DEVICE_ID_RE.test(d.id) && isCount(d.created) && isTimeOrNull(d.lastSync));
  return good ? devices.map(({ id, created, lastSync }) => ({ id, created, lastSync })) : null;
}

const askDevices = (token) => ask((common) => fetch('/api/reminders/devices', { ...common, headers: bearer(token) }), { want: 200, read: devicesOf });

// ---------------------------------------------------------------------------------------------------------------------
// The engine
// ---------------------------------------------------------------------------------------------------------------------

const ok = (extra = {}) => Object.freeze({ status: 'ok', ...extra });
const failed = (cause) => Object.freeze({ status: 'failed', cause });
/** The result of a press whose request didn't work. */
const refused = ({ kind, retryAfter, limit }) => (kind === 'busy'
  ? Object.freeze({ status: 'failed', cause: limit ? 'limit' : 'busy', retryAfter }) : failed(kind));

/** What the page remembers of a view of the keys: never the device object, so never the token. */
const pick = ({ mode, enabled, paused, includeTitles, defaults, allDayTime, topic, deviceId }) => (
  { mode, enabled, paused, includeTitles, defaults, allDayTime, topic, deviceId });
/** Whether two views agree in what a send depends on: the device, `enabled`, `paused`, `includeTitles` (and so the mode). */
const sameKeys = (a, b) => a.mode === b.mode && a.deviceId === b.deviceId && a.enabled === b.enabled && a.paused === b.paused && a.includeTitles === b.includeTitles;

const NO_REPORT = Object.freeze({ at: null, count: 0, untitled: 0, over: 0, far: 0 });

export function createReminders({ local, locks, store, updates, attention, live, now = () => Date.now() } = {}) {
  for (const [name, value, method] of [['locks', locks, 'request'], ['store', store, 'track'], ['updates', updates, 'check']]) {
    if (!isObj(value) || typeof value[method] !== 'function') throw fail('createReminders', `${name} must have ${method}()`);
  }
  if (typeof attention !== 'function' || typeof live !== 'function') throw fail('createReminders', 'attention and live must be functions');
  const keys = createRemindersKeys({ local, locks });
  const bus = createBus();

  /** The view of the keys this page last saw. */
  let seen = pick(keys.read());
  let forgotten = false;
  let waiting = false;
  let cause = null;
  let report = NO_REPORT;
  let titles = seen.mode !== 'locked' && seen.includeTitles;

  /** Counts the changes of the keys this page has seen: a send that read them before the last one proves nothing about them. */
  let keyGen = 0;
  /** An empty schedule landed since the last of those changes. */
  let emptyLanded = false;
  let landedAt = null;
  /** The next empty schedule that lands is a Pause's: it is sent once more after GUARD_MS. */
  let guardNext = false;
  /** How many of RETRY_MS are used up. */
  let retries = 0;
  let busyUntil = 0;
  /** When this page's requests of a schedule started (the last ones). */
  let starts = [];
  /** When the first change that no send has covered came. */
  let firstChange = null;
  /** Counts the starts and ends of `setTopic`: a status asked before one says nothing about the topic. */
  let topicGen = 0;

  /** The sends that haven't ended; `next` is the one that hasn't begun to read, which covers everything asked until it does. */
  const passes = new Set();
  let next = null;

  // --- the timers ---
  const timers = { change: null, retry: null, follow: null, guard: null };
  function cancel(...names) {
    for (const name of names) {
      if (timers[name] !== null) clearTimeout(timers[name]);
      timers[name] = null;
    }
  }
  function arm(name, ms, fn) {
    cancel(name);
    timers[name] = setTimeout(() => {
      timers[name] = null;
      if (live()) fn();
    }, Math.max(0, ms));
  }

  // --- the state ---
  const running = () => [...passes].some((p) => !p.guard);
  /**
   * The server rings for nothing of this device: there is none; or it is paused, nothing is waiting or running, and an empty schedule landed from this page
   * since the last change of the keys by any tab. The second empty schedule (GUARD_MS) isn't waited for.
   */
  const quiet = () => seen.mode === 'locked' || (seen.mode === 'paused' && !waiting && !running() && emptyLanded);

  function state() {
    const { mode, topic, includeTitles, defaults, allDayTime } = seen;
    return Object.freeze({
      mode, forgotten, waiting, cause: waiting ? cause : null, running: running(), quiet: quiet(), unreadable: waiting && cause === 'unreadable',
      topic, includeTitles, defaults, allDayTime, report: Object.freeze({ ...report, titles }),
    });
  }
  let announced = JSON.stringify(state());
  function announce() {
    const text = JSON.stringify(state());
    if (text === announced) return;
    announced = text;
    bus.emit('change', state());
  }

  // --- the keys ---

  /** Take a view of the keys as what this page has seen. */
  function adopt(view) {
    const before = seen;
    seen = pick(view);
    if (!sameKeys(before, seen)) {
      keyGen += 1;
      emptyLanded = false;
    }
    if (seen.mode === 'locked') {
      cancel('change', 'retry', 'follow', 'guard');
      firstChange = null;
      waiting = false;
      guardNext = false;
      titles = false;
      report = NO_REPORT;
    } else {
      if (seen.deviceId !== null && seen.deviceId !== before.deviceId) forgotten = false;
      if (seen.includeTitles) titles = true;
    }
  }

  /** After a write of this page's own, which raises no event here. */
  const adoptOwn = () => adopt(keys.read());

  /** Another tab changed the keys: what this page had planned is replaced by one send, a little later than that tab's own. */
  function follow(view) {
    cancel('change', 'retry');
    firstChange = null;
    keyGen += 1;
    emptyLanded = false;
    adopt(view);
    if (seen.mode !== 'locked') {
      waiting = true;
      cause = null;
      arm('follow', FOLLOW_MS, () => go());
    }
  }

  /** Read the keys again; `moved`: an event says they changed, even if they are now as they were (paused, resumed, paused). */
  function look(moved = false) {
    const view = keys.read();
    if (moved || !sameKeys(seen, view)) follow(view);
    else seen = pick(view);
    announce();
  }

  /** Whether a storage event changed something a send depends on. */
  function movedBy({ key, oldValue, newValue }) {
    if (key === null) return false;
    const [a, b] = [oldValue, newValue].map((raw) => remindersView(key === KEYS.reminders ? { settings: raw, device: null } : { settings: null, device: raw }));
    return !sameKeys(a, b);
  }

  // --- a send ---

  /** Run `fn` in the send lock; null when the lock didn't come in time (`fn` never ran). */
  async function inSendLock(fn) {
    const wait = new AbortController();
    let granted = false;
    const timer = setTimeout(() => wait.abort(), LOCK_WAIT_MS);
    try {
      return await locks.request(SEND_LOCK, { signal: wait.signal }, () => {
        granted = true;
        clearTimeout(timer);
        return fn();
      });
    } catch (err) {
      if (granted) throw err;
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** What the store knows about the list, asked in the step that reads it. */
  const trusted = () => ({ pendingForeign: store.state().pendingForeign, hasItems: store.tasks().views.length > 0 });

  /** The server has no such device (any more): forget it here, if it is still the stored one. False when that couldn't be written. */
  async function dropDevice(token) {
    const res = await keys.clearDevice(token);
    if (res.status === 'failed') return false;
    if (res.cleared) {
      adoptOwn();
      forgotten = res.wasEnabled && seen.mode === 'locked';
    } else {
      look();
    }
    return true;
  }

  /** In the send lock: read, decide, one request. What it gives is `settle`'s. */
  async function attempt(pass) {
    if (next === pass) next = null; // a change from here on may miss its read, and needs a send of its own
    if (!live()) return { kind: 'dead' };
    const got = await keys.readForSend({ trusted });
    if (got.status === 'failed') return { kind: 'storage' };
    adopt(got);
    pass.gen = keyGen;
    const { mode, device } = got;
    if (mode === 'locked') return { kind: 'locked' };
    if (pass.guard && mode !== 'paused') return { kind: 'skipped' };
    if (!live()) return { kind: 'dead' };
    if (got.unreadable) return { kind: 'unreadable' };
    const plan = mode === 'on' ? buildSchedule(got.views, got, now()) : null;
    if (navigator.onLine !== false) starts = [...starts.slice(1 - FREE_STARTS), now()];
    const answer = mode === 'leaving' ? await askDelete(device.token, device.deviceId) : await askSchedule(device.token, plan === null ? EMPTY : plan.body);
    if (answer.kind === 'gone' || (answer.kind === 'ok' && mode === 'leaving')) return { kind: 'gone', cleared: await dropDevice(device.token) };
    return answer.kind === 'ok' ? { kind: 'landed', mode, plan, titled: plan !== null && got.includeTitles } : answer;
  }

  /** What a send's end means for this page. */
  function settle(pass, outcome) {
    const { kind } = outcome;
    if (kind === 'dead' || kind === 'locked' || kind === 'skipped' || (kind === 'gone' && outcome.cleared)) return;
    if (kind === 'landed') {
      landedAt = now();
      retries = 0;
      busyUntil = 0;
      titles = outcome.titled;
      const { plan } = outcome;
      report = plan === null ? NO_REPORT : Object.freeze({ at: landedAt, count: plan.count, untitled: plan.untitled, over: plan.over, far: plan.far });
      if (pass.gen !== keyGen) return; // the keys changed since it read them: a send for that is on its way
      waiting = false;
      cancel('retry');
      if (outcome.mode !== 'paused') return;
      emptyLanded = true;
      if (!guardNext) return;
      guardNext = false;
      arm('guard', GUARD_MS, () => start({ guard: true }));
      return;
    }
    if (kind === 'busy') busyUntil = now() + (outcome.retryAfter ?? BUSY_S) * 1000;
    if (pass.guard && kind !== 'gone') return; // an empty schedule has landed already
    waiting = true;
    cause = kind === 'gone' ? 'storage' : kind; // the server's data is gone, but this browser still holds the device: the next send gets the 401
    if (kind === 'busy') arm('retry', busyUntil - now(), () => go({ again: true }));
    else if (cause === 'failed' || cause === 'storage' || cause === 'unreadable') retryLater();
    else cancel('retry');
  }

  function retryLater() {
    if (retries >= RETRY_MS.length) {
      cancel('retry'); // then at the ticks
      return;
    }
    arm('retry', RETRY_MS[retries], () => go({ again: true }));
    retries += 1;
  }

  async function run(pass) {
    let outcome;
    try {
      outcome = (await inSendLock(() => attempt(pass))) ?? { kind: 'storage' };
    } catch (err) {
      throwLater(err);
      outcome = { kind: 'storage' };
    }
    if (next === pass) next = null;
    passes.delete(pass);
    settle(pass, outcome);
    announce();
    return outcome;
  }

  /**
   * Send now. A send that is still waiting for the lock is joined: it reads after this call, so it covers it. What was planned is covered too. `again`: a
   * retry, which goes on in RETRY_MS; anything else begins there anew. Resolves the outcome, never rejects.
   */
  function start({ guard = false, again = false } = {}) {
    if (!guard) {
      cancel('change', 'retry', 'follow');
      firstChange = null;
      if (!again) retries = 0;
    }
    if (next !== null) {
      if (!guard) next.guard = false;
      announce();
      return next.promise;
    }
    const pass = { guard, gen: -1, promise: null };
    next = pass;
    passes.add(pass);
    pass.promise = run(pass);
    announce();
    return pass.promise;
  }

  /** The rest of a 429's wait, or 0 (a clock that was set back ends it). */
  function busyFor() {
    const left = busyUntil - now();
    return left > 0 && left <= BUSY_MAX_S * 1000 ? left : 0;
  }

  /** Send in the background: during a 429's wait at its end, else now. */
  function go(options) {
    if (!live()) return;
    const left = busyFor();
    if (left > 0) arm('retry', left, () => go({ again: true }));
    else start(options);
  }

  // --- when ---

  /** The tasks changed: a send after the debounce and the spacing of this page. */
  function tasksChanged() {
    if (!live()) return;
    look();
    // No device, or paused and the server has the empty schedule: nothing would change there. A send that follows another tab covers this one.
    if (quiet() || timers.follow !== null) return;
    const at = now();
    const inUse = attention();
    if (firstChange === null || firstChange > at) firstChange = at;
    if (!inUse && timers.change !== null) return; // counted from the first change
    let due = inUse ? at + DEBOUNCE_MS : firstChange + IDLE_DEBOUNCE_MS;
    const recent = starts.filter((t) => t <= at && at - t < SPACING_WINDOW_MS);
    const spacing = inUse ? (recent.length >= FREE_STARTS ? SPACING_MS : 0) : IDLE_SPACING_MS;
    if (recent.length > 0 && spacing > 0) due = Math.max(due, recent.at(-1) + spacing);
    arm('change', Math.max(due - at, busyFor()), () => go());
  }

  /** A waiting send at once, unless one is under way or just about to follow another tab's. */
  function resend() {
    if (passes.size === 0 && timers.follow === null) go({ again: true });
  }

  /** None landed from this page for a day (a clock that was set back counts as that). */
  function beatDue() {
    if (passes.size > 0 || waiting) return false;
    const age = landedAt === null ? HEARTBEAT_MS : now() - landedAt;
    return age < 0 || age >= HEARTBEAT_MS;
  }
  const outdated = () => store.state().outdated === true;

  function load() {
    if (!live()) return;
    look();
    if (seen.mode !== 'locked') start();
  }

  /** The 20-minute tick, after its update check. */
  function tick() {
    if (!live()) return;
    look();
    if (seen.mode === 'locked') return;
    if (waiting) resend();
    else if (!outdated() && beatDue()) go({ again: true });
  }

  /**
   * The page is back from the back/forward cache. It may have heard of no change while it was away, and the keys can look as they did after two of them (resumed
   * and paused again), so they are read as changed: one send, a moment later, and nothing is quiet until it lands. A locked browser asks nothing.
   */
  function restored() {
    if (live()) look(true);
  }

  /** The page is shown again (restored too, or back from a freeze). A heartbeat only after an update check, whose verdict is read then. */
  async function shown() {
    if (!live()) return;
    look();
    if (seen.mode === 'locked') return;
    if (waiting) {
      resend();
      return;
    }
    if (outdated() || !beatDue()) return;
    await updates.check();
    if (live() && !outdated() && seen.mode !== 'locked' && beatDue()) go({ again: true });
  }

  /** The page is hidden: a planned send goes now. A 429's wait is kept. */
  function hidden() {
    if (live() && (timers.change !== null || timers.follow !== null) && busyFor() === 0) start();
  }

  function online() {
    if (live() && waiting && passes.size === 0) go();
  }

  // --- the presses ---

  const saved = (promise) => store.track(promise, 'save'); // an update's reload waits for it

  /** A press: nothing in a dead page, and the listeners hear of what it changed. */
  const press = (fn) => async (...args) => {
    if (!live()) return failed('failed');
    try {
      return await fn(...args);
    } finally {
      announce();
    }
  };

  /**
   * Pause and Turn off: the flag, then a send that reads it. `confirms(outcome)`: the server has said it. A flag that can't be written changes nothing, so
   * what was cancelled is planned again.
   */
  async function silence(change, confirms) {
    const pressedAt = now();
    const planned = timers.change !== null || timers.retry !== null;
    cancel('change', 'retry');
    const res = await keys.patch(change);
    if (res.status === 'failed') {
      if (planned && timers.change === null) arm('change', DEBOUNCE_MS, () => go({ again: true }));
      return failed('storage');
    }
    adoptOwn();
    guardNext = change.paused;
    const sent = start();
    let timer = null;
    const late = new Promise((resolve) => {
      timer = setTimeout(() => resolve({ kind: 'late' }), Math.max(0, pressedAt + ANSWER_MS - now()));
    });
    const outcome = await Promise.race([sent, late]);
    clearTimeout(timer);
    if (confirms(outcome)) return ok();
    return failed(outcome.kind === 'offline' ? 'offline' : 'failed');
  }

  const pause = press(() => silence({ paused: true }, (o) => o.kind === 'gone' || (o.kind === 'landed' && o.mode === 'paused')));

  const turnOff = press(async () => {
    look();
    if (seen.mode === 'locked') return ok();
    return silence({ enabled: false, paused: false }, (o) => o.kind === 'locked' || (o.kind === 'gone' && o.cleared));
  });

  const resume = press(async () => {
    const res = await keys.resume();
    if (res.status === 'failed') return failed('storage');
    if (res.status === 'noop') {
      look();
      return failed(res.why === 'gone' ? 'locked' : 'leaving');
    }
    adoptOwn();
    start(); // the second empty schedule of an earlier Pause finds the mode changed, and isn't sent
    return ok();
  });

  const change = press(async (fields) => {
    const res = await keys.patch(fields);
    if (res.status === 'failed') return failed('storage');
    adoptOwn();
    if ((Object.hasOwn(fields, 'includeTitles') || Object.hasOwn(fields, 'allDayTime')) && !quiet()) start();
    return ok();
  });

  const unlock = press(async (key, topic) => {
    const result = await inSendLock(async () => {
      const got = await keys.readDevice();
      if (got.status === 'failed') return failed('failed');
      if (got.mode === 'leaving') return failed('leaving');
      if (got.device !== null) return failed('present');
      const answer = await askUnlock(key, topic);
      if (answer.kind !== 'ok') return refused(answer);
      const { token, deviceId } = answer.data;
      const res = await keys.setDevice({ token, deviceId, topic });
      if (res.status === 'ok') return ok();
      await askDelete(token, deviceId); // best effort: nothing here will ever use it
      return failed(res.status === 'noop' ? 'present' : 'storage');
    });
    adoptOwn();
    if (result === null) return failed('failed');
    if (result.status === 'ok') {
      forgotten = false;
      start();
    }
    return result;
  });

  /** A request of this device's outside a send. `work(device)` gives its answer; the server's own 401 clears the device. */
  async function asDevice(work, use) {
    const got = await keys.readDevice();
    if (got.status === 'failed') return failed('storage');
    if (got.device === null) return failed('locked');
    const answer = await work(got.device);
    if (answer.kind === 'ok') return use(answer.data, got.device);
    if (answer.kind !== 'gone') return refused(answer);
    if (!(await dropDevice(got.device.token))) {
      waiting = true;
      cause = 'storage';
      retryLater();
    }
    return failed('forgotten');
  }

  const setTopic = press(async (topic) => {
    topicGen += 1;
    try {
      const result = await inSendLock(() => asDevice((device) => askTopic(device.token, topic), async (_, device) => {
        const res = await keys.setTopic(device.token, topic);
        if (res.status === 'failed') return failed('storage'); // the next status corrects it
        adoptOwn();
        return res.status === 'ok' ? ok() : failed('locked');
      }));
      return result ?? failed('failed'); // the send lock never came: no request was made, and nothing of the browser's storage was tried
    } finally {
      topicGen += 1;
    }
  });

  const status = press(() => {
    let gen;
    return asDevice((device) => {
      gen = topicGen;
      return askStatus(device.token);
    }, async ({ topic, shown: said }, device) => {
      // A topic whose answer was lost: the server's is the one it sends to.
      if (topic !== device.topic && gen === topicGen) {
        const res = await keys.correctTopic(device.token, device.topic, topic);
        if (res.status === 'ok') adoptOwn();
      }
      return ok(said);
    });
  });

  const test = press(() => asDevice((device) => askTest(device.token), async (said) => ok(said)));

  /** This key's devices, `own` for this browser's, whose id isn't given. */
  const devices = press(() => asDevice((device) => askDevices(device.token), async (list, device) => ok({
    devices: Object.freeze(list.map(({ id, created, lastSync }) => Object.freeze(
      id === device.deviceId ? { id: null, own: true, created, lastSync } : { id, own: false, created, lastSync },
    ))),
  })));

  /** Another device: gone already is success too. `list` is what `devices()` says after it. */
  const forget = press(async (id) => {
    const result = await asDevice(async (device) => {
      if (id === device.deviceId) return { kind: 'refused' }; // this one's Forget is Turn off
      const answer = await askDelete(device.token, id);
      return answer.kind === 'off' ? { kind: 'ok', data: null } : answer;
    }, async () => ok());
    return result.status === 'ok' ? ok({ list: await devices() }) : result;
  });

  // --- the listeners ---

  const storeLook = () => {
    const { readOnly, pendingForeign } = store.state();
    return `${readOnly}|${pendingForeign !== null}`;
  };
  let storeSaid = storeLook();
  store.on('change', ({ what }) => {
    if (what === 'tasks') tasksChanged();
  });
  // The list became unreadable or readable, or the old-tab question opened or was answered.
  store.on('state', () => {
    const said = storeLook();
    if (said === storeSaid) return;
    storeSaid = said;
    tasksChanged();
  });
  local.onChange((e) => {
    if (live() && concernsReminders(e.key)) look(movedBy(e));
  });

  return Object.freeze({
    load,
    tick,
    shown,
    restored,
    hidden,
    online,
    state,
    onChange: (fn) => bus.on('change', fn),
    /** The state after a fresh read of both keys (About's switch asks at the press, never the remembered mode). */
    fresh() {
      look();
      return state();
    },
    unlock({ key, topic } = {}) {
      if (typeof key !== 'string' || key === '') return Promise.reject(fail('unlock', 'key must be a non-empty string'));
      if (typeof topic !== 'string' || !TOPIC_RE.test(topic)) return Promise.reject(fail('unlock', 'topic must be 16 to 64 letters, digits, - or _'));
      return saved(unlock(key, topic));
    },
    setTopic(topic) {
      if (typeof topic !== 'string' || !TOPIC_RE.test(topic)) return Promise.reject(fail('setTopic', 'topic must be 16 to 64 letters, digits, - or _'));
      return saved(setTopic(topic));
    },
    pause: () => saved(pause()),
    resume: () => saved(resume()),
    turnOff: () => saved(turnOff()),
    change: (fields) => saved(change(fields)),
    test,
    status,
    devices,
    forget(id) {
      if (typeof id !== 'string' || !DEVICE_ID_RE.test(id)) return Promise.reject(fail('forget', 'id must be a device id'));
      return forget(id);
    },
  });
}
