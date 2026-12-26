// src/core/reminders.js (v1.8.2, item 1; roadmap §4.5, §4.12, §5): the two keys of reminders and the schedule the server gets.
//
// What it holds: `remindersView` (the mode and the read settings from the two stored strings), `buildSchedule` (the body of PUT schedule from
// item views, pure), and `createRemindersKeys`, the one writer of `mp.reminders` (the settings) and `mp.reminders.device` (this browser's
// device: a bearer token, an id and the ntfy topic). Every write is a read-modify-write in one `mp.tasks` hold: the fields a write doesn't
// name are kept, a malformed value is replaced. No write asks the store's gate, so Pause and Turn off work in a read-only store too.
// `readForSend` is the one fresh read a send is decided by; the list (`hw.tasks`) is only ever read here.
//
// The token: only the device key, `readForSend`'s and `readDevice`'s `device` and the caller's private variables ever hold it. No view, result, error or message
// of this module carries it, and no TypeError of its own names a value.
//
// What it must never do: touch the DOM or a browser storage API (it goes through the adapter it is given), send anything, log, keep a stored
// value, or answer a list it can't trust with an empty one.

import { ReadOnlyError, StaleReadError, fnv1a32, sealOf, withTasksLock } from './adapters.js';
import { KEYS, cleanReminders, isObj, listView, parseJSON, readVerdict } from './schema.js';
import { allDayTimeOf, isTime, reminderInstant } from './time.js';

/** The device's three fields (§4.5); anything else is no device. */
export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
export const DEVICE_ID_RE = /^[0-9a-f]{16}$/;
export const TOPIC_RE = /^[A-Za-z0-9_-]{16,64}$/;

/** What `remindersView` is given in place of a stored string when reading that key threw. */
export const READ_FAILED = Symbol('reminders: the read failed');

/** The default lead times: at most this many, each at most 365 days (minutes). */
export const DEFAULTS_MAX_COUNT = 10;
export const DEFAULTS_MAX_MINUTES = 525600;

/** What one schedule may hold (the server's limits, with a margin where the clock matters). */
export const SCHEDULE_MAX = 1000;
export const SCHEDULE_BUDGET_BYTES = 245760;
export const SCHEDULE_PAST_MS = 7 * 3600000;
export const SCHEDULE_AHEAD_MS = 399 * 86400000;
export const TITLE_MAX = 120;

/** How long a hold is waited for. */
export const HOLD_WAIT_MS = 20000;

const fail = (fnName, what) => new TypeError(`${fnName}: ${what}`);

/** Set an own data property by definition, so a key named `__proto__` never changes a prototype. */
function defineData(obj, key, value) {
  Object.defineProperty(obj, key, { value, writable: true, enumerable: true, configurable: true });
}

/** The object a stored string holds, or null (absent, not JSON, or no object). */
function objectOf(raw) {
  if (typeof raw !== 'string') return null;
  try {
    const value = parseJSON(raw);
    return isObj(value) ? value : null;
  } catch {
    return null;
  }
}

/** The device an object names, as a new frozen `{ token, deviceId, topic }`, or null when it isn't a whole valid one. */
export function deviceOf(value) {
  if (!isObj(value)) return null;
  const { token, deviceId, topic } = value;
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null;
  if (typeof deviceId !== 'string' || !DEVICE_ID_RE.test(deviceId)) return null;
  if (typeof topic !== 'string' || !TOPIC_RE.test(topic)) return null;
  return Object.freeze({ token, deviceId, topic });
}

/** Whether a `storage` event of this key concerns reminders: one of the two keys, or null (the storage was cleared). */
export function concernsReminders(key) {
  return key === null || key === KEYS.reminders || key === KEYS.remindersDevice;
}

const validDefaults = (list) => list.length <= DEFAULTS_MAX_COUNT && list.every((n) => n <= DEFAULTS_MAX_MINUTES);

/** The default lead times a stored value holds: cleaned like an item's, else (no list, too many, one too far) none. */
function defaultsOf(value) {
  const list = Array.isArray(value) ? cleanReminders(value) : [];
  return Object.freeze(validDefaults(list) ? list : []);
}

/**
 * The mode and the read settings from the two stored values: each a string, null (absent) or `READ_FAILED`. Frozen
 * `{ mode, enabled, paused, includeTitles, defaults, allDayTime, topic, deviceId }`, never a token. `mode`: `unknown` when a read failed,
 * `locked` without a valid device, else `on` (`enabled: true`, `paused` absent or false), `leaving` (`enabled: false`) or `paused` (anything
 * else, a malformed value included). `enabled` is true only for `true`; `paused` is false only when absent or `false`.
 */
export function remindersView({ settings, device } = {}) {
  for (const [name, raw] of [['settings', settings], ['device', device]]) {
    if (raw !== null && raw !== READ_FAILED && typeof raw !== 'string') throw fail('remindersView', `${name} must be a string, null or READ_FAILED`);
  }
  const unknown = settings === READ_FAILED || device === READ_FAILED;
  const own = unknown ? null : deviceOf(objectOf(device));
  const s = unknown ? null : objectOf(settings);
  const enabled = s !== null && s.enabled === true;
  const paused = s !== null && s.paused !== undefined && s.paused !== false;
  let mode;
  if (unknown) mode = 'unknown';
  else if (own === null) mode = 'locked';
  else if (s !== null && s.enabled === false) mode = 'leaving';
  else if (enabled && !paused) mode = 'on';
  else mode = 'paused';
  return Object.freeze({
    mode,
    enabled,
    paused,
    includeTitles: s !== null && s.includeTitles === true,
    defaults: defaultsOf(s?.defaults),
    allDayTime: allDayTimeOf(s?.allDayTime),
    topic: own === null ? null : own.topic,
    deviceId: own === null ? null : own.deviceId,
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// The schedule
// ---------------------------------------------------------------------------------------------------------------------

const encoder = new TextEncoder();
const bytesOf = (text) => encoder.encode(text).length;
const hex8 = (n) => n.toString(16).padStart(8, '0');
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * 16 hex digits of the item's id, so no raw id leaves the browser. An item without one is told apart by its `createdAt`, `due` and `dueTime`,
 * never by its title or other text: a hash of those would let someone check guesses against it.
 */
function itemHash(view) {
  const key = view.id === null ? `at:${JSON.stringify([view.createdAt, view.due, view.dueTime])}` : `id:${view.id}`;
  return hex8(fnv1a32(`1${key}`)) + hex8(fnv1a32(`2${key}`));
}

/** The first 120 code points of a title, or '' for a blank one (240 code units always hold 120 code points). */
const titleOf = (title) => [...title.trim().slice(0, TITLE_MAX * 2)].slice(0, TITLE_MAX).join('');

/**
 * The body of PUT schedule from item views: `{ body, count, untitled, over, far }`, `body` the JSON text `{"reminders":[{rid, fireAt, title?}]}`.
 * Every lead time of every item that is not completed, by `reminderInstant`. Fire times from `now` - 7 h on are kept (the server sends up to
 * 6 h late, so leaving one out would cancel it); later than 399 days is left out and counted in `far`. Sorted by fire time, then `rid`; the
 * first 1,000 stay, the others are counted in `over`. `rid` is the item's hash, `-`, the lead time, and `-2`, `-3` for a repeat. With
 * `includeTitles` a reminder carries its item's title; over 245,760 bytes of UTF-8 the titles go from the latest reminder back until the body
 * fits (`untitled` counts them). The views are only read.
 */
export function buildSchedule(views, options, now) {
  if (!Array.isArray(views)) throw fail('buildSchedule', 'views must be an array');
  if (!isObj(options) || typeof options.includeTitles !== 'boolean') throw fail('buildSchedule', 'options.includeTitles must be a boolean');
  if (!Number.isFinite(now)) throw fail('buildSchedule', 'now must be a finite number');
  const { includeTitles, allDayTime } = options;

  const all = [];
  for (const view of views) {
    if (view.completed || view.reminders.length === 0) continue;
    const hash = itemHash(view);
    const title = includeTitles ? titleOf(view.title) : '';
    for (const lead of view.reminders) {
      const fireAt = reminderInstant(view.due, view.dueTime, lead, allDayTime);
      if (fireAt !== null) all.push({ base: `${hash}-${lead}`, fireAt, title });
    }
  }

  // The repeats are numbered over every reminder, the ones left out below included, in an order the list's order doesn't change.
  all.sort((a, b) => a.fireAt - b.fireAt || byText(a.base, b.base) || byText(a.title, b.title));
  const seen = new Map();
  for (const entry of all) {
    const n = (seen.get(entry.base) ?? 0) + 1;
    seen.set(entry.base, n);
    entry.rid = n === 1 ? entry.base : `${entry.base}-${n}`;
  }

  let far = 0;
  const kept = [];
  for (const entry of all) {
    if (entry.fireAt < now - SCHEDULE_PAST_MS) continue;
    if (entry.fireAt > now + SCHEDULE_AHEAD_MS) far += 1;
    else kept.push(entry);
  }
  kept.sort((a, b) => a.fireAt - b.fireAt || byText(a.rid, b.rid));
  const over = Math.max(0, kept.length - SCHEDULE_MAX);
  const sent = kept.slice(0, SCHEDULE_MAX);

  const reminders = sent.map(({ rid, fireAt }) => ({ rid, fireAt }));
  // Each title's cost (`,"title":` and its JSON text) is worked out once.
  const costs = sent.map(({ title }) => (title === '' ? 0 : bytesOf(`,"title":${JSON.stringify(title)}`)));
  let size = bytesOf(JSON.stringify({ reminders })) + costs.reduce((sum, c) => sum + c, 0);
  let untitled = 0;
  for (let i = sent.length - 1; i >= 0; i--) {
    if (costs[i] === 0) continue;
    if (size <= SCHEDULE_BUDGET_BYTES) reminders[i].title = sent[i].title;
    else {
      size -= costs[i];
      untitled += 1;
    }
  }

  return Object.freeze({ body: JSON.stringify({ reminders }), count: reminders.length, untitled, over, far });
}

// ---------------------------------------------------------------------------------------------------------------------
// The keys
// ---------------------------------------------------------------------------------------------------------------------

const PATCH_RULES = Object.freeze({
  enabled: (v) => typeof v === 'boolean',
  paused: (v) => typeof v === 'boolean',
  includeTitles: (v) => typeof v === 'boolean',
  defaults: (v) => Array.isArray(v) && v.every((n, i) => Number.isSafeInteger(n) && n >= 0 && (i === 0 || n > v[i - 1])) && validDefaults(v),
  allDayTime: isTime,
});

/** The text of a stored object after `change`: every field it has, then the changed ones; a malformed value is replaced. */
function changedText(raw, change) {
  const out = {};
  const old = objectOf(raw);
  if (old !== null) for (const key of Object.keys(old)) defineData(out, key, old[key]);
  for (const key of Object.keys(change)) defineData(out, key, change[key]);
  return JSON.stringify(out);
}

function causeOf(err) {
  const name = err !== null && typeof err === 'object' ? err.name : undefined;
  if (name === 'QuotaExceededError') return 'full';
  if (name === 'TimeoutError') return 'timeout';
  return 'unavailable';
}

const done = (extra = {}) => ({ status: 'ok', ...extra });
const noop = (why) => ({ status: 'noop', why });

/**
 * The one writer of the two keys, over a local adapter (`locks`: another lock helper than the page's, for a test). Every call takes its own
 * `mp.tasks` hold, waited for 20 s at most. A storage failure is `{ status: 'failed', cause }` (`full`, `lock-wait`, `stale`, `timeout`,
 * `unavailable`); a wrong argument is a TypeError.
 *
 *   read()                            the view of the two keys now (`remindersView`); no hold, never the token.
 *   readForSend({ trusted })          the view, the `device` (with its token) and, in mode `on` only, the list's item views or
 *                                     `unreadable: true` with `why`. `trusted()` is asked in the step that reads the list and returns
 *                                     `{ pendingForeign, hasItems }` of the store.
 *   readDevice()                      the view and the `device` (with its token) from one hold, without the list.
 *   patch(change)                     sets fields of the settings.
 *   resume()                          `enabled: true, paused: false` (so a malformed value becomes a good one), only with a device whose Turn off
 *                                     isn't pending: else `noop` `gone` or `leaving`.
 *   setDevice(device)                 a new device: writes it, then `enabled: true, includeTitles: false`; `noop` `present` if one is there.
 *   setTopic(token, topic)            the device's topic, if the stored token is that one, else `noop` `gone`.
 *   correctTopic(token, from, topic)  the same, only while the stored topic is still `from`, else `noop` `changed`.
 *   clearDevice(token)                removes the device and sets `enabled: false`, only if the stored token is that one:
 *                                     `{ status: 'ok', cleared, wasEnabled }`.
 */
export function createRemindersKeys({ local, locks } = {}) {
  if (local === null || typeof local !== 'object' || typeof local.get !== 'function') throw fail('createRemindersKeys', 'local must be a local adapter');

  async function hold(work) {
    const waiting = new AbortController();
    let granted = false;
    const timer = setTimeout(() => waiting.abort(), HOLD_WAIT_MS);
    const options = {
      local,
      signal: waiting.signal,
      onGranted: () => {
        granted = true;
        clearTimeout(timer);
      },
    };
    if (locks !== undefined) options.locks = locks;
    try {
      return await withTasksLock(work, options);
    } catch (err) {
      if (err instanceof ReadOnlyError || err instanceof TypeError) throw err;
      if (!granted && waiting.signal.aborted) return { status: 'failed', cause: 'lock-wait' };
      return { status: 'failed', cause: err instanceof StaleReadError ? 'stale' : causeOf(err) };
    } finally {
      clearTimeout(timer);
    }
  }

  const tryGet = (key) => {
    try {
      return local.get(key);
    } catch {
      return READ_FAILED;
    }
  };
  const read = () => remindersView({ settings: tryGet(KEYS.reminders), device: tryGet(KEYS.remindersDevice) });
  const storedDevice = () => deviceOf(objectOf(local.get(KEYS.remindersDevice)));

  async function readForSend({ trusted } = {}) {
    if (typeof trusted !== 'function') throw fail('readForSend', 'trusted must be a function');
    // Every read in one synchronous step of one hold; a read that throws ends it with nothing to send.
    const got = await hold(() => {
      const settings = local.get(KEYS.reminders);
      const device = local.get(KEYS.remindersDevice);
      const view = remindersView({ settings, device });
      const out = { view, device: view.mode === 'locked' ? null : deviceOf(objectOf(device)), list: null };
      if (view.mode === 'on') {
        const schema = local.get(KEYS.schema);
        const raw = local.get(KEYS.tasks);
        const seal = local.get(KEYS.seal);
        const store = trusted();
        if (!isObj(store) || typeof store.hasItems !== 'boolean' || store.pendingForeign === undefined) {
          throw fail('readForSend', 'trusted() must return { pendingForeign, hasItems }');
        }
        out.list = { schema, raw, seal, pending: store.pendingForeign !== null, hasItems: store.hasItems };
      }
      return out;
    });
    if (got.status === 'failed') return got;

    // The strings read are judged after the hold has ended: parsing a long list keeps no other tab waiting.
    let views = null;
    let why = null;
    if (got.list !== null) {
      const { schema, raw, seal, pending, hasItems } = got.list;
      const empty = raw === null || raw === '';
      const verdict = readVerdict(KEYS.tasks, raw);
      if (schema !== null && schema !== '' && schema !== '2') why = 'schema';
      else if (verdict.state === 'unreadable') why = 'unreadable';
      else if (pending) why = 'foreign';
      else if (!empty && seal !== sealOf(raw)) why = 'seal';
      else if (empty && hasItems) why = 'gone';
      else views = listView(verdict.value);
    }
    return Object.freeze(done({ ...got.view, device: got.device, views, unreadable: why !== null, why }));
  }

  async function readDevice() {
    const got = await hold(() => {
      const settings = local.get(KEYS.reminders);
      const device = local.get(KEYS.remindersDevice);
      return { ...remindersView({ settings, device }), device: deviceOf(objectOf(device)) };
    });
    return got.status === 'failed' ? got : Object.freeze(done(got));
  }

  async function resume() {
    return hold(() => {
      if (storedDevice() === null) return noop('gone');
      const raw = local.get(KEYS.reminders);
      if (objectOf(raw)?.enabled === false) return noop('leaving');
      local.set(KEYS.reminders, changedText(raw, { enabled: true, paused: false }));
      return done();
    });
  }

  async function patch(change) {
    if (!isObj(change)) throw fail('patch', 'change must be an object');
    for (const key of Object.keys(change)) {
      if (!Object.hasOwn(PATCH_RULES, key)) throw fail('patch', 'change has a field that is not a setting');
      if (!PATCH_RULES[key](change[key])) throw fail('patch', `change.${key} is not a valid value`);
    }
    return hold(() => {
      local.set(KEYS.reminders, changedText(local.get(KEYS.reminders), change));
      return done();
    });
  }

  async function setDevice(device) {
    const next = deviceOf(device);
    if (next === null) throw fail('setDevice', 'device must hold a token, a deviceId and a topic');
    return hold(() => {
      const before = local.get(KEYS.remindersDevice);
      if (deviceOf(objectOf(before)) !== null) return noop('present');
      // A new opt-in never sends titles by an old choice; `paused` stays as it is.
      const settings = changedText(local.get(KEYS.reminders), { enabled: true, includeTitles: false });
      local.set(KEYS.remindersDevice, JSON.stringify(next));
      try {
        local.set(KEYS.reminders, settings);
      } catch (err) {
        // The settings didn't take it: the device goes too, so no device is left under an old choice.
        try {
          if (before === null) local.remove(KEYS.remindersDevice);
          else local.set(KEYS.remindersDevice, before);
        } catch {
          local.remove(KEYS.remindersDevice);
        }
        throw err;
      }
      return done();
    });
  }

  function writeTopic(fnName, token, topic, from) {
    if (typeof token !== 'string' || !TOKEN_RE.test(token)) throw fail(fnName, 'token must be a device token');
    if (typeof topic !== 'string' || !TOPIC_RE.test(topic)) throw fail(fnName, 'topic must be 16 to 64 letters, digits, - or _');
    return hold(() => {
      const raw = local.get(KEYS.remindersDevice);
      const own = deviceOf(objectOf(raw));
      if (own === null || own.token !== token) return noop('gone');
      if (from !== undefined && own.topic !== from) return noop('changed');
      local.set(KEYS.remindersDevice, changedText(raw, { topic }));
      return done();
    });
  }

  const setTopic = async (token, topic) => writeTopic('setTopic', token, topic);
  const correctTopic = async (token, from, topic) => {
    if (typeof from !== 'string') throw fail('correctTopic', 'from must be a string');
    return writeTopic('correctTopic', token, topic, from);
  };

  async function clearDevice(token) {
    if (typeof token !== 'string' || !TOKEN_RE.test(token)) throw fail('clearDevice', 'token must be a device token');
    return hold(() => {
      const own = storedDevice();
      if (own === null || own.token !== token) return done({ cleared: false, wasEnabled: false });
      const raw = local.get(KEYS.reminders);
      const wasEnabled = objectOf(raw)?.enabled === true;
      // The settings first: were the removal to fail, the browser is `leaving` and asks again.
      local.set(KEYS.reminders, changedText(raw, { enabled: false }));
      local.remove(KEYS.remindersDevice);
      return done({ cleared: true, wasEnabled });
    });
  }

  return Object.freeze({ read, readForSend, readDevice, patch, resume, setDevice, setTopic, correctTopic, clearDevice });
}
