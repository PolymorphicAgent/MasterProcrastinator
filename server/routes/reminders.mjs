// The reminder server's routes and its mount (v1.8.0, v1.8.1): an access key unlocks a device, the device's token reaches
// the devices of its own key, and a device sends the reminders that are pushed to it. The hook (server/lib/modules.mjs)
// mounts this file and hands handler() every request under /api/reminders while state is 'on'. No side effects when
// imported: the hook's deadline can't undo what a module's top level started.
//
//   POST   unlock       { key, topic }  200 { deviceId, token }
//   GET    devices                      200 { devices: [{ id, created, lastSync }] }, the caller's key only
//   DELETE device/<id>                  204, its schedule goes with it
//   PUT    topic        { topic }       204
//   PUT    schedule     { reminders }   204
//   GET    status                       200 { topic, count, lastSync, expires, sent, dropped, lastError }, the caller's only
//   POST   test                         200 { sent: true }, or 200 { sent: false, error: { at, reason, status } }
//
// Everything a caller sends is data from the internet. Every route but unlock needs "Authorization: Bearer <token>".
// Refusals come in a fixed order, each { "error": "<text>" }: 404, 405, 401, 415, 413 (declared), 429, 413 (while read),
// then the route's own. Every failed unlock is the same 403, so it never says what was wrong.
//
// A try is counted before its body is read, so requests that stall in their bodies can't slip past a limit. An unlock is
// limited per client address and for everyone together; an authenticated call per device. A test notification has limits
// of its own, the scheduler's. An answer that leaves a body unread closes the connection, so what is left of it is never
// read as the next request.
//
// Five lines can be logged, and nothing else: "misconfigured" once at mount, addr.mjs's count of ignored forwarding
// headers, and the scheduler's three (the file not written, ntfy failing, a failed beat). None holds anything a caller
// sent. A 200 of POST test with sent false is on purpose: a proxy may replace a 502's body.

import { fileURLToPath } from 'node:url';
import { createAddr } from '../lib/addr.mjs';
import { MAX_DEVICES, TOPIC, createDevices } from '../lib/devices.mjs';
import { matchKey, parseKeys } from '../lib/keys.mjs';
import { createLimiter } from '../lib/limiter.mjs';
import { createNtfy, parseNtfy } from '../lib/ntfy.mjs';
import { parsePath, splitTarget } from '../lib/paths.mjs';
import { createScheduler, parseBudgets, startReminders } from '../lib/scheduler.mjs';
import { createSchedules, parseReminders } from '../lib/schedules.mjs';
import { openState } from '../lib/statefile.mjs';

/** The checkout, which is served: the file may not lie where the site would serve it. */
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const TIMERS = { set: (fn, ms) => setTimeout(fn, ms), clear: (handle) => clearTimeout(handle) };
const globalFetch = (url, options) => globalThis.fetch(url, options);

/** The most bytes a body may have: a schedule's, and any other route's. */
const SCHEDULE_LIMIT = 262_144;
const BODY_LIMIT = 4096;
/** What a body's buffer starts with. It doubles as the body grows. */
const FIRST_BUFFER = 1024;
const BEARER = /^Bearer ([A-Za-z0-9_-]{43})$/i;
const JSON_TYPE = /^application\/json[ \t]*(?:;|$)/i;

const MINUTE = 60_000;
const UNLOCKS_PER_ADDRESS = { max: 10, windowMs: 10 * MINUTE };
// One address can make 60 an hour, so a much lower number would be filled by a few.
const UNLOCKS_IN_ALL = { max: 1000, windowMs: 60 * MINUTE };
const CALLS_PER_DEVICE = { max: 60, windowMs: 10 * MINUTE };
const EVERYONE = 'everyone';

/** The route of a raw request target: { name, method, body?, limit?, id? }, or null. The query is never read. */
function routeOf(target) {
  const path = parsePath(splitTarget(target).rawPath);
  if (!path.ok || path.trailingSlash) return null;
  const [api, reminders, name, id, ...rest] = path.segments;
  if (api !== 'api' || reminders !== 'reminders' || rest.length > 0) return null;
  if (id !== undefined) return name === 'device' ? { name, method: 'DELETE', id } : null;
  if (name === 'unlock') return { name, method: 'POST', body: true };
  if (name === 'devices') return { name, method: 'GET' };
  if (name === 'topic') return { name, method: 'PUT', body: true };
  if (name === 'schedule') return { name, method: 'PUT', body: true, limit: SCHEDULE_LIMIT };
  if (name === 'status') return { name, method: 'GET' };
  if (name === 'test') return { name, method: 'POST' };
  return null;
}

/**
 * The request's body: its bytes, 'too long' once it passes `limit`, or 'gone' when the connection ends first (the client
 * left, or the server's request timeout answered 408 and closed it). It never rejects.
 *
 * Each chunk is copied into one buffer, which doubles up to the limit, and none is kept: a device may have 60 bodies open,
 * and a body in chunks of one byte would otherwise cost an object of its own for every byte.
 */
function readBody(req, limit) {
  return new Promise((resolve) => {
    // Destroyed already: no event would come.
    if (req.destroyed) {
      resolve('gone');
      return;
    }
    let buffer = Buffer.allocUnsafe(Math.min(FIRST_BUFFER, limit));
    let size = 0;
    const end = (value) => {
      req.off('data', onData);
      // Let go of it: the listeners live as long as the request does.
      buffer = null;
      resolve(value);
    };
    const onData = (chunk) => {
      const next = size + chunk.length;
      // The rest still flows, to nobody.
      if (next > limit) return end('too long');
      if (next > buffer.length) {
        const larger = Buffer.allocUnsafe(Math.min(limit, Math.max(next, buffer.length * 2)));
        buffer.copy(larger, 0, 0, size);
        buffer = larger;
      }
      chunk.copy(buffer, size);
      size = next;
    };
    req.on('data', onData);
    req.on('end', () => {
      if (buffer !== null) end(buffer.subarray(0, size));
    });
    // Either comes when the connection goes before the body's end. After 'end' they change nothing.
    req.on('error', () => end('gone'));
    req.on('close', () => end('gone'));
  });
}

/** The plain object a body holds as JSON, or null. Nothing is copied from it: each field is read by field(). */
function objectOf(bytes) {
  let value;
  try {
    value = JSON.parse(bytes.toString('utf8'));
  } catch {
    return null;
  }
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

/** The object's own string `name`, or null. */
function field(object, name) {
  return object !== null && Object.hasOwn(object, name) && typeof object[name] === 'string' ? object[name] : null;
}

/** Does the request announce a body? Its headers say so, not req.complete, which is false for any request at first. */
function announcesBody(req) {
  return req.headers['transfer-encoding'] !== undefined || Number(req.headers['content-length']) > 0;
}

/** Answer with `value` as JSON (undefined: no body). `bodyRead`: the request's body was read to its end. */
function answer(req, res, status, value, { headers = {}, bodyRead = false } = {}) {
  const payload = value === undefined ? undefined : Buffer.from(JSON.stringify(value), 'utf8');
  res.writeHead(status, {
    ...(payload ? { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': payload.length } : {}),
    ...headers,
    ...(!bodyRead && announcesBody(req) ? { Connection: 'close' } : {}),
  });
  res.end(payload);
}

/** The handler of a module that is not on. The hook never calls it: it answers 404 itself then. */
async function notOn(req, res) {
  answer(req, res, 404, { error: 'not found' });
}

/** The handler of a module that is on. */
function createHandler({ keys, addr, devices, schedules, scheduler, now }) {
  const byAddress = createLimiter({ ...UNLOCKS_PER_ADDRESS, now });
  const inAll = createLimiter({ ...UNLOCKS_IN_ALL, now });
  const byDevice = createLimiter({ ...CALLS_PER_DEVICE, now });

  // The seconds to wait, or 0 and the try is counted. No await in here: both limits are asked before either records, so
  // a refused try is counted in neither, and one blocked address can't use up everyone's.
  function countUnlock(address) {
    const wait = Math.max(byAddress.wait(address), inAll.wait(EVERYONE));
    if (wait === 0) {
      byAddress.add(address);
      inAll.add(EVERYONE);
    }
    return wait;
  }

  function countCall(id) {
    const wait = byDevice.wait(id);
    if (wait === 0) byDevice.add(id);
    return wait;
  }

  return async function handler(req, res) {
    // First, whatever the answer will be: who() counts the forwarding headers it has to ignore.
    const address = addr.who(req);
    let bodyRead = false;
    const reply = (status, value, headers) => answer(req, res, status, value, { headers, bodyRead });
    const refuse = (status, error, headers) => reply(status, { error }, headers);
    const unauthorized = () => refuse(401, 'unlock this device first', { 'WWW-Authenticate': 'Bearer' });

    const route = routeOf(req.url);
    if (!route) return refuse(404, 'not found');
    if (req.method !== route.method) return refuse(405, 'method not allowed', { Allow: route.method });

    let token = null;
    let device = null;
    if (route.name !== 'unlock') {
      token = BEARER.exec(req.headers.authorization ?? '')?.[1] ?? null;
      device = devices.byToken(token);
      if (!device) return unauthorized();
    }
    if (route.body && !JSON_TYPE.test(req.headers['content-type'] ?? '')) return refuse(415, 'send application/json');
    const limit = route.limit ?? BODY_LIMIT;
    if (Number(req.headers['content-length']) > limit) return refuse(413, 'too large');

    const wait = device ? countCall(device.id) : countUnlock(address);
    if (wait > 0) return refuse(429, 'too many requests', { 'Retry-After': String(wait) });

    if (route.name === 'devices') return reply(200, { devices: devices.list(device.label) });
    if (route.name === 'device') {
      if (!devices.remove(device.label, route.id)) return refuse(404, 'not found');
      schedules.drop(route.id);
      byDevice.forget(route.id);
      return reply(204);
    }
    if (route.name === 'status') {
      const { count, sent, dropped, lastError } = schedules.status(device.id);
      const { topic, lastSync } = device;
      return reply(200, { topic, count, lastSync, expires: schedules.expires(device), sent, dropped, lastError });
    }
    if (route.name === 'test') {
      const outcome = await scheduler.test(device.id);
      if (outcome.refused) return refuse(429, outcome.refused, { 'Retry-After': String(outcome.wait) });
      return reply(200, outcome.sent ? { sent: true } : { sent: false, error: outcome.error });
    }

    const bytes = await readBody(req, limit);
    // Nobody is left to answer.
    if (bytes === 'gone') return undefined;
    if (bytes === 'too long') return refuse(413, 'too large');
    bodyRead = true;
    const object = objectOf(bytes);

    if (route.name !== 'unlock') {
      // The device may have been forgotten while its body was coming. No await from here to the answer.
      const current = devices.byToken(token);
      if (!current) return unauthorized();

      if (route.name === 'topic') {
        const topic = field(object, 'topic');
        if (topic === null || !TOPIC.test(topic)) return refuse(400, 'bad topic');
        devices.setTopic(current.id, topic);
        // The last error says nothing about a new topic.
        if (topic !== current.topic) schedules.clearError(current.id);
        return reply(204);
      }

      const reminders = parseReminders(object, now());
      if (typeof reminders === 'string') return refuse(400, reminders);
      if (!schedules.replace(current.id, reminders)) return refuse(409, 'this server holds too many reminders');
      devices.touch(current.id);
      return reply(204);
    }

    const entry = matchKey(keys, field(object, 'key'));
    const topic = field(object, 'topic');
    if (!entry || topic === null || !TOPIC.test(topic)) return refuse(403, 'not accepted');
    const added = devices.add(entry, topic);
    if (!added) return refuse(409, `this key already has ${MAX_DEVICES} devices`);
    return reply(200, { deviceId: added.id, token: added.token });
  };
}

/**
 * Mount reminders for the hook. Returns { state, handler, close }: 'off' without MP_KEYS (no other setting is looked at, and
 * no file, folder or timer), 'misconfigured' with one line for the first thing that is wrong, else 'on'. close() writes
 * what the file doesn't hold yet and rejects when that failed.
 *
 * @param env the environment object it is given: MP_KEYS, CLIENT_IP_HEADER, TRUSTED_PROXY_CIDRS, the three budgets,
 *   NTFY_SERVER, PUBLIC_URL, NTFY_TOKEN and DATA_DIR.
 * @param options the server passes none. now: () => milliseconds. log: (line) => void. timers: { set(fn, ms),
 *   clear(handle) } and fetch, both by default the global ones, looked up at each call. makeDevices, makeSchedules and
 *   makeScheduler: for tests, which have no other way to see what is held.
 */
export async function mountReminders(
  env,
  {
    now = Date.now,
    log = (line) => console.error(line),
    timers = TIMERS,
    fetch = globalFetch,
    makeDevices = createDevices,
    makeSchedules = createSchedules,
    makeScheduler = createScheduler,
  } = {},
) {
  // Nothing to close: no file was opened and there is no timer.
  const nothing = async () => {};
  if ((env.MP_KEYS ?? '') === '') return { state: 'off', handler: notOn, close: nothing };

  const misconfigured = (reason) => {
    log(`mp-server: reminders misconfigured: ${reason}`);
    return { state: 'misconfigured', handler: notOn, close: nothing };
  };
  const parsed = parseKeys(env.MP_KEYS);
  if (!parsed.ok) return misconfigured(parsed.reason);
  const { keys } = parsed;
  const addr = createAddr({ env, now, log });
  if (!addr.ok) return misconfigured(addr.reason);
  const budgets = parseBudgets(env, keys);
  if (!budgets.ok) return misconfigured(budgets.reason);
  const settings = parseNtfy(env);
  if (!settings.ok) return misconfigured(settings.reason);
  const opened = await openState({ dir: env.DATA_DIR, root: ROOT });
  if (!opened.ok) return misconfigured(opened.reason);

  // The last step that can fail: it sets the first timer.
  const { devices, schedules, scheduler } = startReminders({
    opened,
    keys,
    budgets: budgets.budgets,
    ntfy: createNtfy({ settings: settings.settings, fetch, timers }),
    now,
    timers,
    log,
    makeDevices,
    makeSchedules,
    makeScheduler,
  });
  const handler = createHandler({ keys, addr, devices, schedules, scheduler, now });
  return { state: 'on', handler, close: () => scheduler.close() };
}
