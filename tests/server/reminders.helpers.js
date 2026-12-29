// Shared by tests/server/reminders-*.test.js (v1.8.0). Not a test file itself.
//
//   const app = await mountApp({ MP_KEYS: makeKey().entry }, { now });  t.after(app.close);
//   const res = await unlock(app, key, { ip: '198.51.100.7' });
//   const { token } = await device(app, key);  await api(app, 'PUT', 'schedule', { token, body: { reminders: [] } });
//   const open = await openRequest(app, { method: 'POST', path: '/api/reminders/unlock', headers });
//   open.send(body); const answer = await open.response();
//
// Nothing here waits by the clock: a test injects `now`, and openRequest waits for the server's own "100 Continue".
// fakeTime is a clock with its timers, and fakeNtfy an ntfy server on this machine (v1.8.1). `mount` is the scheduler on a
// DATA_DIR with no routes, with keysOf, folder and fakeFetch.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createDevices } from '../../server/lib/devices.mjs';
import { createMpServer } from '../../server/lib/create-server.mjs';
import { newSecret, parseKeys, sha256Hex } from '../../server/lib/keys.mjs';
import { createNtfy, parseNtfy } from '../../server/lib/ntfy.mjs';
import { createScheduler, parseBudgets, startReminders } from '../../server/lib/scheduler.mjs';
import { createSchedules, parseReminders } from '../../server/lib/schedules.mjs';
import { openState } from '../../server/lib/statefile.mjs';
import { mountReminders } from '../../server/routes/reminders.mjs';
import { REPO_ROOT, request } from '../helpers/mpserver.js';

export const TOPIC = 'topic-0123456789abcdef';
/** An ntfy server that isn't there: fetch refuses port 9 without a connection. No test may reach the real one. */
export const NOWHERE = 'http://127.0.0.1:9';

/** Every setting a reminder server reads, or will read. */
const SETTINGS = [
  'MP_KEYS',
  'CLIENT_IP_HEADER',
  'TRUSTED_PROXY_CIDRS',
  'DATA_DIR',
  'PUBLIC_URL',
  'NTFY_SERVER',
  'NTFY_TOKEN',
  'NTFY_DAILY_BUDGET',
  'KEY_DAILY_BUDGET',
  'DEVICE_DAILY_BUDGET',
];

/** For startServer and runServer: `extra`, with none of a shell's reminder settings. */
export function cleanEnv(extra = {}) {
  return { ...Object.fromEntries(SETTINGS.map((name) => [name, undefined])), ...extra };
}

/** A new key and its MP_KEYS entry. */
export function makeKey(label = 'phone') {
  const key = newSecret();
  const hash = sha256Hex(key);
  return { label, key, hash, entry: `${label}:${hash}` };
}

/** POST /api/reminders/unlock. `ip` goes into CF-Connecting-IP (for a server that trusts it). */
export function unlock(srv, key, { topic = TOPIC, ip, headers = {} } = {}) {
  return request(srv, '/api/reminders/unlock', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(ip ? { 'CF-Connecting-IP': ip } : {}), ...headers },
    body: JSON.stringify({ key, topic }),
  });
}

/** The clock of a test that moves it by hand: c.now is what the module gets, c.t the time. */
export const T0 = 1_700_000_000_000;
export function clock(t0 = T0) {
  const c = { t: t0, now: () => c.t };
  return c;
}

/** A new header address at every call. */
let addresses = 0;
export function nextIp() {
  addresses += 1;
  return `10.${(addresses >> 16) & 0xff}.${(addresses >> 8) & 0xff}.${addresses & 0xff}`;
}

/** A request to one route. A `body` is sent as application/json unless `headers` says otherwise. */
export function api(app, method, route, { token, body, headers = {} } = {}) {
  return request(app, `/api/reminders/${route}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body),
  });
}

/** Unlock with `key` (of makeKey) and return { deviceId, token }. */
export async function device(app, key, options = {}) {
  const res = await unlock(app, key.key, { ip: nextIp(), ...options });
  assert.equal(res.status, 200, res.text);
  return JSON.parse(res.text);
}

/** The default fetch of mountApp: no test reaches another machine by mistake. */
function loopbackOnly(url, options) {
  if (new URL(url).hostname !== '127.0.0.1') throw new Error('mountApp: a test must not reach another host');
  return globalThis.fetch(url, options);
}

/**
 * The real module behind the real server, in this process, on a free port. Returns { server, port, dir, lines, devices,
 * schedules, scheduler, mounted, calls, close }: `dir` is DATA_DIR (a new folder when `env` has none, removed by close()),
 * `lines` what the module logged, the three stores undefined unless it is on, `mounted` what mountReminders gave, and
 * `calls` one { req, res, done } per request that reached the handler, `done` being the handler's promise. NTFY_SERVER is
 * nowhere unless `env` gives one.
 *
 * Without `timers` or `time` the module gets timers that never fire, so no beat runs in real time against a clock moved by
 * hand. `time` is a fakeTime: its clock and timers, and its advance() then awaits the scheduler's idle(). close() waits for
 * an open POST by those timers, so a test ends every POST it holds open before it closes.
 */
export async function mountApp(env, { now, time, timers, fetch = loopbackOnly, makeSchedules = createSchedules, makeScheduler = createScheduler } = {}) {
  const lines = [];
  const calls = [];
  const app = { lines, calls };
  const made = env.DATA_DIR === undefined ? fs.mkdtempSync(path.join(os.tmpdir(), 'mp-app-')) : null;
  const settings = { ...env, DATA_DIR: env.DATA_DIR ?? made, NTFY_SERVER: env.NTFY_SERVER ?? NOWHERE };
  app.dir = settings.DATA_DIR;
  const mounted = await mountReminders(settings, {
    now: now ?? time?.now,
    timers: timers ?? time?.timers ?? fakeTime().timers,
    fetch,
    log: (line) => lines.push(line),
    makeDevices: (options) => (app.devices = createDevices(options)),
    makeSchedules: (options) => (app.schedules = makeSchedules(options)),
    makeScheduler: (options) => (app.scheduler = makeScheduler(options)),
  });
  if (time && app.scheduler) time.idle = app.scheduler.idle;
  app.mounted = mounted;
  const handler = (req, res) => {
    const done = mounted.handler(req, res);
    calls.push({ req, res, done });
    return done;
  };
  const { server } = createMpServer({ root: REPO_ROOT, reminders: { ...mounted, handler } });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  app.server = server;
  app.port = server.address().port;
  app.close = async () => {
    try {
      await mounted.close();
    } finally {
      const closed = new Promise((resolve) => server.close(resolve));
      // A stalled body would hold the close otherwise.
      server.closeAllConnections();
      await closed;
      if (made !== null) fs.rmSync(made, { recursive: true, force: true });
    }
  };
  return app;
}

/** A UTC noon: far from the midnight at which the budgets start again. */
export const NOON = Date.UTC(2026, 11, 26, 12);

/**
 * A clock and timers that move only when a test says so.
 *
 *   now: () => milliseconds.
 *   timers: { set(fn, ms), clear(handle) }, what the server's code takes.
 *   delays: every delay given to timers.set, in order. pending(): the delays of the timers that are set now.
 *   advance(ms, { open }): moves on by `ms`, runs each timer that comes due, in order, and awaits idle() after each.
 *     With `open`, it awaits one turn of the event loop instead: for a test that holds a POST open, where idle() would
 *     wait for a timer that advance has yet to run. What such a timer ends is started first:
 *     const closing = close(); await time.advance(2000, { open: true }); await closing.
 *   idle: resolves at once until the test sets it (to the scheduler's).
 *   jump(ms): sets the wall clock forward or back. As with real timers, what is set already is not moved by it.
 */
export function fakeTime(t0 = NOON) {
  const set = new Map();
  let passed = 0;
  let offset = 0;
  let handles = 0;
  const time = {
    delays: [],
    idle: async () => {},
    now: () => t0 + offset + passed,
    jump(ms) {
      offset += ms;
    },
    pending: () => [...set.values()].map((timer) => timer.ms),
    timers: {
      set(fn, ms) {
        handles += 1;
        set.set(handles, { fn, ms, due: passed + ms });
        time.delays.push(ms);
        return handles;
      },
      clear(handle) {
        set.delete(handle);
      },
    },
    async advance(ms, { open = false } = {}) {
      const end = passed + ms;
      for (let runs = 0; ; runs += 1) {
        let next = null;
        // The first set of the earliest: the Map keeps the order of setting.
        for (const [handle, timer] of set) {
          if (timer.due <= end && (next === null || timer.due < next[1].due)) next = [handle, timer];
        }
        if (next === null) break;
        if (runs === 100_000) throw new Error('fakeTime: the timers never end');
        const [handle, timer] = next;
        set.delete(handle);
        passed = Math.max(passed, timer.due);
        timer.fn();
        if (open) await new Promise((resolve) => setImmediate(resolve));
        else await time.idle();
      }
      passed = end;
    },
  };
  return time;
}

/**
 * An ntfy server on 127.0.0.1, closed after the test `t`. Returns { url, requests, script, next }:
 *
 *   requests: one { method, path, headers, body (text), respond(answer) } per request, once its body is in.
 *   script(...answers): what the next requests get, one each; after them, 200. An answer is { status, headers, body },
 *     { destroy: true } (the connection is cut: a network error) or { hold: true } (nothing, until respond()).
 *   next(n, ms): resolves to the n-th request (1 is the first) when it has arrived, or rejects after `ms`.
 */
export async function fakeNtfy(t) {
  const requests = [];
  const answers = [];
  const waiting = new Set();
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const respond = ({ status = 200, headers = {}, body = '{"id":"fake"}', destroy = false } = {}) => {
        if (destroy) return req.socket.destroy();
        res.writeHead(status, headers);
        return res.end(body);
      };
      const { method, url: path, headers } = req;
      requests.push({ method, path, headers, body: Buffer.concat(chunks).toString('utf8'), respond });
      const answer = answers.shift() ?? {};
      if (!answer.hold) respond(answer);
      for (const arrived of waiting) arrived();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await closed;
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    requests,
    script: (...more) => answers.push(...more),
    next(n, ms = 30_000) {
      return new Promise((resolve, reject) => {
        const arrived = () => {
          if (requests.length < n) return;
          clearTimeout(deadline);
          waiting.delete(arrived);
          resolve(requests[n - 1]);
        };
        const deadline = setTimeout(() => {
          waiting.delete(arrived);
          reject(new Error(`fakeNtfy: request ${n} did not arrive in ${ms} ms (${requests.length} did)`));
        }, ms);
        waiting.add(arrived);
        arrived();
      });
    },
  };
}

const CONTINUE = 'HTTP/1.1 100 Continue\r\n\r\n';

/** { status, headers, text } of the first complete response in `bytes`, or null while it is not complete. */
function parseResponse(bytes) {
  const raw = bytes.toString('latin1');
  const end = raw.indexOf('\r\n\r\n');
  if (end === -1) return null;
  const [statusLine, ...fields] = raw.slice(0, end).split('\r\n');
  const status = Number(statusLine.split(' ')[1]);
  const headers = Object.fromEntries(fields.map((line) => [line.slice(0, line.indexOf(':')).toLowerCase(), line.slice(line.indexOf(':') + 1).trim()]));
  const length = status === 204 ? 0 : Number(headers['content-length']);
  const body = bytes.subarray(end + 4);
  if (body.length < length) return null;
  return { status, headers, text: body.subarray(0, length).toString('utf8') };
}

/**
 * Send a request's headers with "Expect: 100-continue" and resolve when the server says 100 Continue. Node writes that
 * line and then runs the handler up to its first await, so auth, the limit and the start of the body read are done by
 * then. Resolves { send(bytes), response(), destroy() }; response() resolves with { status, headers, text }, or with
 * { status: null } if the connection ended without one. `headers` must announce the body (Content-Length).
 */
export function openRequest(srv, { method = 'POST', path, headers = {} }) {
  return new Promise((resolve, reject) => {
    let bytes = Buffer.alloc(0);
    let continued = false;
    let answered;
    const response = new Promise((done) => (answered = done));
    const sock = net.connect(srv.port, '127.0.0.1', () => {
      const head = [`${method} ${path} HTTP/1.1`, `Host: 127.0.0.1:${srv.port}`, 'Expect: 100-continue'];
      for (const [name, value] of Object.entries(headers)) head.push(`${name}: ${value}`);
      sock.write(`${head.join('\r\n')}\r\n\r\n`);
    });
    const handle = { send: (data) => sock.write(data), response: () => response, destroy: () => sock.destroy() };
    sock.on('data', (data) => {
      bytes = Buffer.concat([bytes, data]);
      if (!continued) {
        if (bytes.length < CONTINUE.length) return;
        if (bytes.subarray(0, CONTINUE.length).toString('latin1') !== CONTINUE) {
          reject(new Error(`no 100 Continue: ${bytes.toString('latin1')}`));
          sock.destroy();
          return;
        }
        continued = true;
        bytes = bytes.subarray(CONTINUE.length);
        resolve(handle);
      }
      const parsed = parseResponse(bytes);
      if (parsed) answered(parsed);
    });
    // A reset is an end like any other: 'close' follows.
    sock.on('error', () => {});
    sock.on('close', () => {
      answered({ status: null, headers: {}, text: '' });
      reject(new Error('the connection closed before 100 Continue'));
    });
  });
}

// --- the scheduler without routes (moved from reminders-scheduler.test.js in v2.0.0, for the soak too) ---

/** The topic of `app.add()` when a test names none. */
const A = 'topic-aaaaaaaaaaaaaaaa';

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
/** parseKeys' Map for 'phone' or 'phone:30' (a reserved budget). A label always has the same key. */
export function keysOf(...entries) {
  const parsed = parseKeys(entries.map((entry) => entry.replace(/^([^:]+)/, (label) => `${label}:${sha(label)}`)).join(','));
  assert.ok(parsed.ok, parsed.reason);
  return parsed.keys;
}

/** A temporary folder, removed after the test. */
export function folder(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mp-scheduler-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/**
 * A fetch that records { at, topic, message, respond } per call. `script` holds the next answers, one each, then 200: a
 * status, { status, headers }, 'network' (a rejection) or 'hold' (nothing until respond(), or until it is aborted).
 */
export function fakeFetch(time) {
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
export async function mount(t, options = {}) {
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
