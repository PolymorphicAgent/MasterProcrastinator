// Helpers for the reminders' e2e specs (v1.8.2; tests/e2e/app/reminders*.spec.js, tests/e2e/sw/reminders-offline.spec.js). Not a spec itself.
//
//   const server = await mockReminders(context, { now });        a reminder server on the context's route: the network is never used
//   await seedReminders(page, { mode: 'on', list });              a profile whose browser is `locked`, `on`, `paused` or `leaving`
//
// The mock knows one device (DEVICE) and one access key (ACCESS_KEY), and gives the answers of server/routes/reminders.mjs with its exact bodies. It checks
// each request (method, header, type, size, and a schedule with the server's own `parseReminders`); a bad one gets the server's refusal and is in `problems`.
//
//   server.calls            [{ route, method, path, token, body }] in the order they arrived (`body` parsed, null for none); `route` is `device` for a DELETE
//   server.problems         what a request did wrong (a spec ends with `expect(server.problems).toEqual([])`)
//   server.reminders        the schedule the server holds (null before one); server.devices, server.topic
//   server.answer(route, spec, { times })   the next answers of a route: { status, body, headers }, 'abort', or fn(call) that gives one of them, runs inside
//                           the handler before the answer (so it can read the page's storage) and may give undefined for the mock's own; null: its own again
//   server.hold(route)      keeps the answers of the requests that arrive from now on back until the function it returns is called
//   server.offline(on)      `setOffline` and every request aborted: a routed request is answered even while the browser is offline
//   server.count(route)     how many requests of a route have arrived; server.schedules() their bodies' `reminders`

import { parseReminders } from '../../../server/lib/schedules.mjs';
import { seedList } from './support.js';

export const TOKEN = 'e2eTok_-'.repeat(5) + 'abc';
export const DEVICE_ID = '0123456789abcdef';
export const TOPIC = 'e2e-topic_22_chars_abc';
export const DEVICE = Object.freeze({ token: TOKEN, deviceId: DEVICE_ID, topic: TOPIC });
/** What an unlock gives. */
export const NEW_TOKEN = 'e2eNew_-'.repeat(5) + 'xyz';
export const NEW_DEVICE_ID = 'fedcba9876543210';
export const ACCESS_KEY = 'e2e-access-key-0123456789';

const LIMITS = { schedule: 262_144, unlock: 4096, topic: 4096 };
const METHODS = { unlock: 'POST', schedule: 'PUT', topic: 'PUT', status: 'GET', devices: 'GET', test: 'POST', device: 'DELETE' };
const DAY = 86_400_000;
const TOPIC_RE = /^[A-Za-z0-9_-]{16,64}$/;

const refusal = (status, error, headers = {}) => ({ status, body: { error }, headers });
export const UNAUTHORIZED = Object.freeze(refusal(401, 'unlock this device first', { 'WWW-Authenticate': 'Bearer' }));
export const OFF = Object.freeze(refusal(404, 'not found'));
export const tooMany = (seconds) => refusal(429, 'too many requests', { 'Retry-After': String(seconds) });

/** `now`: a number, or a function, that says the server's time (the page's own when its clock is installed). */
export async function mockReminders(context, { now = Date.now, topic = TOPIC } = {}) {
  const time = () => (typeof now === 'function' ? now() : Number(now));
  const planned = new Map(); // route -> [{ spec, times }]
  const holds = new Map(); // route -> a promise
  let down = false;
  const server = {
    calls: [],
    problems: [],
    reminders: null,
    lastSync: null,
    topic,
    /** The devices of the key, by token. */
    devices: new Map([[TOKEN, { id: DEVICE_ID, created: time() - DAY, lastSync: null }]]),
    status: { sent: 0, dropped: { limit: 0, late: 0, failed: 0 }, lastError: null },
    answer(route, spec, { times = Infinity } = {}) {
      planned.set(route, spec === null ? null : { spec, times });
    },
    hold(route) {
      let release;
      holds.set(route, new Promise((resolve) => { release = resolve; }));
      return () => {
        holds.delete(route);
        release();
      };
    },
    async offline(on) {
      down = on;
      await context.setOffline(on);
    },
    count: (route) => server.calls.filter((c) => c.route === route).length,
    schedules: () => server.calls.filter((c) => c.route === 'schedule').map((c) => c.body.reminders),
  };

  /** The mock's own answer: the server's order of refusals, then what the route does. */
  function own(call, request) {
    const wrong = (what, answer) => {
      server.problems.push(`${call.method} ${call.path}: ${what}`);
      return answer;
    };
    if (METHODS[call.route] === undefined) return wrong('no such route', OFF);
    if (call.method !== METHODS[call.route]) return wrong('the method', refusal(405, 'method not allowed'));
    const device = server.devices.get(call.token);
    if (call.route !== 'unlock' && device === undefined) return UNAUTHORIZED;
    const raw = request.postDataBuffer();
    if (LIMITS[call.route] !== undefined) {
      if (!/^application\/json/i.test(request.headers()['content-type'] ?? '')) return wrong('the type', refusal(415, 'send application/json'));
      if (raw === null || raw.length > LIMITS[call.route]) return wrong('the size', refusal(413, 'too large'));
    } else if (raw !== null && raw.length > 0) wrong('a body', null);
    const { body } = call;
    switch (call.route) {
      case 'unlock': {
        if (body?.key !== ACCESS_KEY || !TOPIC_RE.test(body?.topic ?? '')) return refusal(403, 'not accepted');
        server.devices.set(NEW_TOKEN, { id: NEW_DEVICE_ID, created: time(), lastSync: null });
        server.topic = body.topic;
        return { status: 200, body: { deviceId: NEW_DEVICE_ID, token: NEW_TOKEN } };
      }
      case 'schedule': {
        const reminders = parseReminders(body, time());
        if (typeof reminders === 'string') return wrong(reminders, refusal(400, reminders));
        server.reminders = reminders;
        device.lastSync = time();
        return { status: 204 };
      }
      case 'topic':
        if (!TOPIC_RE.test(body?.topic ?? '')) return wrong('the topic', refusal(400, 'bad topic'));
        server.topic = body.topic;
        return { status: 204 };
      case 'status':
        return { status: 200, body: { topic: server.topic, count: server.reminders?.length ?? 0, lastSync: device.lastSync, expires: time() + 30 * DAY, ...server.status } };
      case 'devices':
        return { status: 200, body: { devices: [...server.devices.values()].map(({ id, created, lastSync }) => ({ id, created, lastSync })) } };
      case 'test':
        return { status: 200, body: { sent: true } };
      default: {
        const token = [...server.devices].find(([, d]) => d.id === call.id)?.[0];
        if (token === undefined) return OFF;
        server.devices.delete(token);
        return { status: 204 };
      }
    }
  }

  await context.route((url) => url.pathname.startsWith('/api/reminders/'), async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const [name, id] = pathname.slice('/api/reminders/'.length).split('/');
    let body = null;
    try {
      body = JSON.parse(request.postData() ?? 'null');
    } catch {
      server.problems.push(`${name}: a body that is no JSON`);
    }
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec((await request.allHeaders()).authorization ?? '')?.[1] ?? null;
    const call = { route: name, id, method: request.method(), path: pathname, token, body };
    if (down) {
      await route.abort('internetdisconnected');
      return;
    }
    server.calls.push(call);
    await holds.get(name);
    let answer;
    const plan = planned.get(name) ?? null;
    if (plan !== null && plan.times > 0) {
      plan.times -= 1;
      answer = typeof plan.spec === 'function' ? await plan.spec(call) : plan.spec;
    }
    answer ??= own(call, request);
    try {
      if (answer === 'abort') await route.abort();
      else {
        const { status, headers = {} } = answer;
        const text = answer.body === undefined ? undefined : typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body);
        await route.fulfill({ status, headers: { 'Cache-Control': 'no-store', ...(text === undefined ? {} : { 'Content-Type': 'application/json; charset=utf-8' }), ...headers }, body: text });
      }
    } catch {
      // the page is gone, or it gave the request up
    }
  });
  return server;
}

const SETTINGS = {
  on: { enabled: true, paused: false },
  paused: { enabled: true, paused: true },
  leaving: { enabled: false, paused: false },
};

/** The reminder keys of a profile, for `local`. `settings` adds fields of `mp.reminders` (`includeTitles`, `defaults`, `allDayTime`). */
export function remindersLocal({ mode = 'on', settings = {}, device = DEVICE } = {}) {
  if (mode === 'locked') return {};
  return { 'mp.reminders': JSON.stringify({ ...SETTINGS[mode], includeTitles: false, ...settings }), 'mp.reminders.device': JSON.stringify(device) };
}

/** Seed a known user (support.js' `seedList`) whose reminders are in `mode`. Leaves `page` at SEED_URL. */
export function seedReminders(page, { mode = 'on', list = [], settings, device, local = {}, files } = {}) {
  return seedList(page, list, { local: { ...remindersLocal({ mode, settings, device }), ...local }, files });
}

/** The two keys as they are stored, parsed (`null` for an absent one). */
export const remindersStored = (page) => page.evaluate(() => {
  const read = (key) => JSON.parse(localStorage.getItem(key) ?? 'null');
  return { settings: read('mp.reminders'), device: read('mp.reminders.device') };
});

/** The engine's `state()` of a booted page. */
export const remindersState = (page) => page.evaluate(async () => (await (await import('/src/main.js')).boot).reminders.state());
