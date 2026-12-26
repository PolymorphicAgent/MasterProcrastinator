// The schedules over HTTP (v1.8.1, item 5): PUT schedule, GET status and POST test behind the real server, in this
// process, with a fake ntfy on this machine. A fakeTime moves the clock and the beats; nothing here sleeps. Every value of
// a bad schedule is reminders-schedules.test.js's; here is one row for each kind of answer.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { createMpServer } from '../../server/lib/create-server.mjs';
import { sha256Hex } from '../../server/lib/keys.mjs';
import { createSchedules } from '../../server/lib/schedules.mjs';
import { mountReminders } from '../../server/routes/reminders.mjs';
import { REPO_ROOT, rawRequest, request } from '../helpers/mpserver.js';
import { NOON, NOWHERE, api, device, fakeNtfy, fakeTime, makeKey, mountApp, nextIp, openRequest, unlock } from './reminders.helpers.js';

const A = makeKey('phone');
const B = makeKey('laptop');
const KEYS = `${A.entry},${B.entry}`;
const PROXY = { CLIENT_IP_HEADER: 'CF-Connecting-IP', TRUSTED_PROXY_CIDRS: '127.0.0.0/8' };
const TOPIC_X = 'topic-xxxxxxxxxxxxxxxx';
const TOPIC_Y = 'topic-yyyyyyyyyyyyyyyy';
const BASE = '/api/reminders';
const POSIX = process.platform !== 'win32';

const SECOND = 1000;
const MINUTE = 60_000;
const DAY = 86_400_000;
const CAP = 262_144;

const BAD_SCHEDULE = '{"error":"bad schedule"}';
const TOO_LARGE = '{"error":"too large"}';
const TOO_MANY = '{"error":"too many requests"}';
const UNAUTHORIZED = '{"error":"unlock this device first"}';
const NO_DROPS = { limit: 0, late: 0, failed: 0 };

// Removed after all tests, not after each: an app writes into its folder while it closes, and a test's after() hooks run in
// the order they were set.
const folders = [];
after(() => folders.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

/** A folder of its own. */
function folder() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mp-sync-')));
  folders.push(dir);
  return dir;
}

/** A started app with a fake ntfy and a fakeTime, closed when the test ends. */
async function start(t, { env = {}, ntfy, time = fakeTime(), ...options } = {}) {
  const server = ntfy ?? (await fakeNtfy(t));
  const app = await mountApp({ MP_KEYS: KEYS, ...PROXY, NTFY_SERVER: server.url, ...env }, { time, ...options });
  t.after(app.close);
  return Object.assign(app, { ntfy: server, time });
}

const put = (app, token, reminders) => api(app, 'PUT', 'schedule', { token, body: { reminders } });
const sendTest = (app, token) => api(app, 'POST', 'test', { token });

/** PUT a schedule that must be taken. */
async function schedule(app, token, reminders) {
  const res = await put(app, token, reminders);
  assert.deepEqual([res.status, res.text], [204, '']);
}

async function statusOf(app, token) {
  const res = await api(app, 'GET', 'status', { token });
  assert.equal(res.status, 200, res.text);
  return JSON.parse(res.text);
}

const scheduleOf = (app, id) => app.schedules.snapshot().find((entry) => entry.id === id);
const messageOf = (received) => JSON.parse(received.body);
const reminder = (rid, fireAt, title) => (title === undefined ? { rid, fireAt } : { rid, fireAt, title });

/** `count` reminders with 40-character rids, one a minute from NOON + 1 min. */
function many(count, titleOf) {
  return Array.from({ length: count }, (_, i) => reminder(`r${i}-`.padEnd(40, 'x'), NOON + (i + 1) * MINUTE, titleOf(i)));
}

/** A schedule body of exactly `bytes` bytes, with no reminder. */
function bodyOf(bytes) {
  const body = { reminders: [], pad: '' };
  body.pad = 'x'.repeat(bytes - JSON.stringify(body).length);
  const text = JSON.stringify(body);
  assert.equal(text.length, bytes);
  return text;
}

/** The head of a request, as text. */
function head(method, route, token, extra) {
  const lines = [`${method} ${BASE}/${route} HTTP/1.1`, 'Host: x', 'Connection: close', 'Content-Type: application/json'];
  if (token) lines.push(`Authorization: Bearer ${token}`);
  return `${[...lines, extra].join('\r\n')}\r\n\r\n`;
}

/** What follows the headers of a raw answer. */
const rawBody = (raw) => raw.slice(raw.indexOf('\r\n\r\n') + 4);

describe('schedule, status and test', () => {
  test('a schedule goes out through ntfy at its time, status counts it, and a test goes out at once', async (t) => {
    const app = await start(t);
    const { token } = await device(app, A, { topic: TOPIC_X });

    const before = await statusOf(app, token);
    assert.deepEqual(Object.keys(before), ['topic', 'count', 'lastSync', 'expires', 'sent', 'dropped', 'lastError']);
    assert.deepEqual(before, { topic: TOPIC_X, count: 0, lastSync: null, expires: NOON + 30 * DAY, sent: 0, dropped: NO_DROPS, lastError: null });

    app.time.jump(SECOND);
    const synced = NOON + SECOND;
    await schedule(app, token, [
      reminder('one', NOON + 2 * MINUTE, 'Water the plants'),
      reminder('two', NOON + 2 * MINUTE, 'Call home'),
      reminder('three', NOON + DAY, 'Later'),
    ]);
    const held = await statusOf(app, token);
    assert.deepEqual([held.count, held.lastSync, held.expires, held.sent], [3, synced, synced + 30 * DAY, 0]);

    await app.time.advance(MINUTE);
    assert.equal(app.ntfy.requests.length, 0, 'nothing goes before its time');
    await app.time.advance(MINUTE);
    assert.equal(app.ntfy.requests.length, 1);
    const sent = messageOf(app.ntfy.requests[0]);
    assert.deepEqual([sent.topic, sent.message], [TOPIC_X, '2 items are due\nWater the plants\nCall home']);
    const after = await statusOf(app, token);
    assert.deepEqual([after.count, after.sent, after.lastError], [1, 1, null]);

    await app.time.advance(10 * SECOND);
    const res = await sendTest(app, token);
    assert.deepEqual([res.status, res.text], [200, '{"sent":true}']);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(app.ntfy.requests.length, 2);
    assert.equal(messageOf(app.ntfy.requests[1]).message, 'This is a test notification');
    assert.equal((await statusOf(app, token)).sent, 2);
    assert.deepEqual(app.lines, []);
  });

  test('expires is a day after the last fire time once that is later than 30 days after the sync', async (t) => {
    const app = await start(t);
    const { token } = await device(app, A);
    await schedule(app, token, [reminder('far', NOON + 100 * DAY)]);
    assert.equal((await statusOf(app, token)).expires, NOON + 101 * DAY);
  });

  test('a new schedule replaces the old one; an empty one clears it and sets lastSync too', async (t) => {
    const app = await start(t);
    const { token, deviceId } = await device(app, A);
    await schedule(app, token, [reminder('a', NOON + MINUTE), reminder('b', NOON + 2 * MINUTE)]);
    await schedule(app, token, [reminder('c', NOON + 3 * MINUTE)]);
    assert.deepEqual(scheduleOf(app, deviceId).reminders, [reminder('c', NOON + 3 * MINUTE)]);

    app.time.jump(SECOND);
    await schedule(app, token, []);
    const status = await statusOf(app, token);
    assert.deepEqual([status.count, status.lastSync], [0, NOON + SECOND]);
    await app.time.advance(5 * MINUTE);
    assert.equal(app.ntfy.requests.length, 0);

    const other = await device(app, B);
    await schedule(app, other.token, []);
    assert.equal((await statusOf(app, other.token)).lastSync, app.time.now());
  });

  test('GET devices shows lastSync of the device that sent its schedule, and of no other', async (t) => {
    const app = await start(t);
    const one = await device(app, A);
    const two = await device(app, A);
    app.time.jump(5 * SECOND);
    await schedule(app, two.token, []);
    const res = await api(app, 'GET', 'devices', { token: one.token });
    assert.deepEqual(
      JSON.parse(res.text).devices.map((d) => [d.id, d.lastSync]),
      [
        [one.deviceId, null],
        [two.deviceId, NOON + 5 * SECOND],
      ],
    );
  });

  test('status shows the caller\'s own device only, of its key and of another', async (t) => {
    const app = await start(t);
    const one = await device(app, A, { topic: TOPIC_X });
    const two = await device(app, A, { topic: TOPIC_Y });
    const three = await device(app, B);
    await schedule(app, one.token, [reminder('a', NOON + MINUTE), reminder('b', NOON + 2 * MINUTE)]);
    await app.time.advance(MINUTE);
    await schedule(app, three.token, [reminder('c', NOON + 100 * DAY)]);

    const [first, second, third] = await Promise.all([one, two, three].map((d) => statusOf(app, d.token)));
    assert.deepEqual([first.topic, first.count, first.sent, first.lastSync], [TOPIC_X, 1, 1, NOON]);
    assert.deepEqual([second.topic, second.count, second.sent, second.lastSync], [TOPIC_Y, 0, 0, null]);
    assert.deepEqual([third.count, third.sent, third.expires], [1, 0, NOON + 101 * DAY]);
    assert.notEqual(third.topic, TOPIC_X);
  });

  test('DELETE drops the device\'s schedule in the same step, and no other', async (t) => {
    const app = await start(t);
    const one = await device(app, A);
    const two = await device(app, A);
    await schedule(app, one.token, [reminder('a', NOON + MINUTE, 'mine')]);
    await schedule(app, two.token, [reminder('b', NOON + MINUTE, 'theirs')]);
    assert.equal((await api(app, 'DELETE', `device/${two.deviceId}`, { token: one.token })).status, 204);
    assert.deepEqual(app.schedules.snapshot().map((entry) => entry.id), [one.deviceId]);
    await app.time.advance(2 * MINUTE);
    assert.deepEqual(app.ntfy.requests.map((r) => messageOf(r).message), ['mine']);
  });

  test('PUT topic clears the last error when the topic changes, and only then', async (t) => {
    const app = await start(t);
    const { token } = await device(app, A, { topic: TOPIC_X });
    app.ntfy.script({ status: 403 });
    await sendTest(app, token);
    const setTopic = (topic) => api(app, 'PUT', 'topic', { token, body: { topic } });
    assert.equal((await setTopic(TOPIC_X)).status, 204);
    assert.equal((await statusOf(app, token)).lastError.status, 403);
    assert.equal((await setTopic('short')).status, 400);
    assert.equal((await statusOf(app, token)).lastError.status, 403);
    assert.equal((await setTopic(TOPIC_Y)).status, 204);
    assert.deepEqual([(await statusOf(app, token)).topic, (await statusOf(app, token)).lastError], [TOPIC_Y, null]);
  });
});

describe('the answers of the new routes', () => {
  const tooMany = many(1001, () => undefined);
  const json = (token, body) => ({ token, body });
  // [name, method, route, what is sent (given the token), status, body, Allow]
  const rows = [
    ['not JSON', 'PUT', 'schedule', (token) => json(token, 'nonsense'), 400, BAD_SCHEDULE],
    ['no array', 'PUT', 'schedule', (token) => json(token, {}), 400, BAD_SCHEDULE],
    ['one bad reminder among good ones', 'PUT', 'schedule', (token) => json(token, { reminders: [reminder('a', NOON + DAY), reminder('b b', NOON + DAY)] }), 400, BAD_SCHEDULE],
    ['1,001 reminders', 'PUT', 'schedule', (token) => json(token, { reminders: tooMany }), 400, '{"error":"at most 1000 reminders"}'],
    ['another type', 'PUT', 'schedule', (token) => ({ token, body: '{"reminders":[]}', headers: { 'Content-Type': 'text/plain' } }), 415, '{"error":"send application/json"}'],
    ['no token', 'PUT', 'schedule', () => ({ body: { reminders: [] } }), 401, UNAUTHORIZED],
    ['another method', 'POST', 'schedule', (token) => json(token, { reminders: [] }), 405, '{"error":"method not allowed"}', 'PUT'],
    ['status without a token', 'GET', 'status', () => ({}), 401, UNAUTHORIZED],
    ['status by another method', 'DELETE', 'status', (token) => ({ token }), 405, '{"error":"method not allowed"}', 'GET'],
    ['test without a token', 'POST', 'test', () => ({}), 401, UNAUTHORIZED],
    ['test by another method', 'PUT', 'test', (token) => ({ token }), 405, '{"error":"method not allowed"}', 'POST'],
  ];

  test('each refusal leaves the old schedule, lastSync and ntfy as they were', async (t) => {
    const app = await start(t);
    for (const [i, [name, method, route, options, status, body, allow]] of rows.entries()) {
      // A device for each row: 60 calls in 10 minutes is the limit.
      const { token, deviceId } = await device(app, i < 9 ? A : B);
      await schedule(app, token, [reminder('kept', NOON + DAY, 'kept')]);
      const before = [scheduleOf(app, deviceId), app.devices.get(deviceId)];
      app.time.jump(SECOND);
      const res = await api(app, method, route, options(token));
      assert.deepEqual([res.status, res.text, res.headers.allow], [status, body, allow], name);
      assert.deepEqual([scheduleOf(app, deviceId), app.devices.get(deviceId)], before, name);
    }
    assert.equal(app.ntfy.requests.length, 0);
    assert.deepEqual(app.lines, []);
  });

  test('a device deleted while its schedule is coming: 401, and nothing is stored', { timeout: 30_000 }, async (t) => {
    const app = await start(t);
    const one = await device(app, A);
    const two = await device(app, A);
    const body = JSON.stringify({ reminders: [reminder('a', NOON + DAY, 'late title')] });
    const open = await openRequest(app, {
      method: 'PUT',
      path: `${BASE}/schedule`,
      headers: { Authorization: `Bearer ${two.token}`, 'Content-Type': 'application/json', 'Content-Length': body.length },
    });
    t.after(open.destroy);
    assert.equal((await api(app, 'DELETE', `device/${two.deviceId}`, { token: one.token })).status, 204);
    open.send(body);
    const res = await open.response();
    assert.deepEqual([res.status, res.text], [401, UNAUTHORIZED]);
    assert.deepEqual(app.schedules.snapshot(), []);
  });

  test('409 when all devices together would hold too many; the old schedule stays', async (t) => {
    const app = await start(t, { makeSchedules: (options) => createSchedules({ ...options, max: 3 }) });
    const one = await device(app, A);
    const two = await device(app, B);
    const pair = [reminder('a', NOON + DAY), reminder('b', NOON + DAY)];
    await schedule(app, one.token, pair);
    await schedule(app, two.token, [reminder('c', NOON + DAY)]);
    const before = [scheduleOf(app, two.deviceId), app.devices.get(two.deviceId)];
    app.time.jump(SECOND);
    const res = await put(app, two.token, pair);
    assert.deepEqual([res.status, res.text], [409, '{"error":"this server holds too many reminders"}']);
    assert.deepEqual([scheduleOf(app, two.deviceId), app.devices.get(two.deviceId)], before);
    await schedule(app, one.token, pair);
  });
});

describe('the body of a schedule', () => {
  test('262,144 bytes pass and 262,145 are 413, declared and chunked; a topic still stops at 4,096', async (t) => {
    const app = await start(t);
    const { token } = await device(app, A);
    const chunk = (text) => `${text.length.toString(16)}\r\n${text}\r\n`;
    const chunked = head('PUT', 'schedule', token, 'Transfer-Encoding: chunked');

    assert.equal((await api(app, 'PUT', 'schedule', { token, body: bodyOf(CAP) })).status, 204);
    const fits = bodyOf(CAP);
    const whole = await rawRequest(app, `${chunked}${chunk(fits.slice(0, 100))}${chunk(fits.slice(100))}0\r\n\r\n`);
    assert.equal(whole.status, 204);

    // Declared: refused before a byte of it is sent.
    const declared = await rawRequest(app, head('PUT', 'schedule', token, `Content-Length: ${CAP + 1}`));
    assert.deepEqual([declared.status, rawBody(declared.raw)], [413, TOO_LARGE]);
    // Chunked, without the last chunk: the answer comes as soon as the cap is passed.
    const over = bodyOf(CAP + 1);
    for (const parts of [[over], [over.slice(0, CAP), over.slice(CAP)]]) {
      const res = await rawRequest(app, chunked + parts.map(chunk).join(''));
      assert.deepEqual([res.status, rawBody(res.raw)], [413, TOO_LARGE], `${parts.length} chunks`);
    }

    for (const [method, route] of [['PUT', 'topic'], ['POST', 'test']]) {
      const res = await rawRequest(app, head(method, route, token, 'Content-Length: 4097'));
      assert.deepEqual([res.status, rawBody(res.raw)], [413, TOO_LARGE], route);
    }
    const topic = await rawRequest(app, `${head('PUT', 'topic', token, 'Transfer-Encoding: chunked')}${chunk('x'.repeat(4097))}`);
    assert.equal(topic.status, 413);
  });

  test('a full schedule in chunks of one byte is stored whole', { timeout: 60_000 }, async (t) => {
    const app = await start(t);
    const { token, deviceId } = await device(app, A);
    // Some titles of several bytes a character, so the chunks split them.
    const sent = many(1000, (i) => (i % 100 === 0 ? `${'ж'.repeat(40)} 😀 ${i}` : `${i} `.padEnd(120, 'y')));
    const body = Buffer.from(JSON.stringify({ reminders: sent }), 'utf8');
    assert.ok(body.length <= CAP, `${body.length} bytes`);
    const chunks = Buffer.alloc(body.length * 6, '1\r\n?\r\n');
    for (let i = 0; i < body.length; i += 1) chunks[i * 6 + 3] = body[i];
    const payload = Buffer.concat([Buffer.from(head('PUT', 'schedule', token, 'Transfer-Encoding: chunked')), chunks, Buffer.from('0\r\n\r\n')]);
    const res = await rawRequest(app, payload, { timeout: 30_000 });
    assert.equal(res.status, 204);
    assert.deepEqual(scheduleOf(app, deviceId).reminders, sent);
  });

  test('no chunk of a body is kept: one buffer, overwritten between the chunks, still reads whole', async (t) => {
    const app = await start(t);
    const { token, deviceId } = await device(app, A);
    const sent = [reminder('a', NOON + MINUTE, 'one')];
    // A request made here, since over a socket the test can't reach the buffers that 'data' gives.
    const req = Object.assign(new EventEmitter(), {
      method: 'PUT',
      url: `${BASE}/schedule`,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    });
    const answered = [];
    const done = app.mounted.handler(req, { writeHead: (status) => answered.push(status), end: () => {} });
    const chunk = Buffer.alloc(1);
    for (const byte of Buffer.from(JSON.stringify({ reminders: sent }), 'utf8')) {
      chunk[0] = byte;
      req.emit('data', chunk);
    }
    req.emit('end');
    await done;
    // A reader that held on to its chunks would read the last byte over and over.
    assert.deepEqual(answered, [204]);
    assert.deepEqual(scheduleOf(app, deviceId).reminders, sent);
  });

  test('1,000 reminders with 40-character rids and 120 ASCII characters fit; with 120 emoji each they are 413', async (t) => {
    const app = await start(t);
    const { token, deviceId } = await device(app, A);
    await schedule(app, token, many(1000, () => 'a'.repeat(120)));
    assert.equal((await statusOf(app, token)).count, 1000);

    const before = scheduleOf(app, deviceId);
    const bytes = Buffer.byteLength(JSON.stringify({ reminders: many(1000, () => '😀'.repeat(120)) }), 'utf8');
    assert.ok(bytes > CAP, `${bytes} bytes`);
    const res = await rawRequest(app, head('PUT', 'schedule', token, `Content-Length: ${bytes}`));
    assert.deepEqual([res.status, rawBody(res.raw)], [413, TOO_LARGE]);
    assert.deepEqual(scheduleOf(app, deviceId), before);
  });
});

describe('POST test', () => {
  const TOO_MANY_AT = (res, seconds) => assert.deepEqual([res.status, res.text, res.headers['retry-after']], [429, TOO_MANY, String(seconds)]);
  const passes = async (app, token) => {
    const res = await sendTest(app, token);
    assert.deepEqual([res.status, res.text], [200, '{"sent":true}']);
  };

  test('a failed send is 200 with sent false and the error that status then shows', async (t) => {
    const app = await start(t);
    const { token } = await device(app, A);
    app.ntfy.script({ status: 403, body: 'what ntfy says' }, { destroy: true });

    const refused = await sendTest(app, token);
    const error = { at: NOON, reason: 'rejected', status: 403 };
    assert.deepEqual([refused.status, refused.text], [200, JSON.stringify({ sent: false, error })]);
    assert.deepEqual((await statusOf(app, token)).lastError, error);

    await app.time.advance(10 * SECOND);
    const cut = await sendTest(app, token);
    assert.deepEqual(JSON.parse(cut.text), { sent: false, error: { at: NOON + 10 * SECOND, reason: 'network', status: null } });
    const status = await statusOf(app, token);
    assert.deepEqual([status.sent, status.dropped.failed, status.lastError.reason], [0, 2, 'network']);
    assert.deepEqual(app.lines, ['mp-server: ntfy failed 1 times (last: 403)']);
  });

  test('a topic gets one message in 10 s, from any device; a test just after a scheduled message is 429', async (t) => {
    const app = await start(t);
    const one = await device(app, A, { topic: TOPIC_X });
    const two = await device(app, B, { topic: TOPIC_X });
    await schedule(app, one.token, [reminder('a', NOON + MINUTE)]);
    await app.time.advance(MINUTE);
    assert.equal(app.ntfy.requests.length, 1);
    TOO_MANY_AT(await sendTest(app, two.token), 10);
    await app.time.advance(9999);
    TOO_MANY_AT(await sendTest(app, one.token), 1);
    await app.time.advance(1);
    await passes(app, two.token);
    assert.equal(app.ntfy.requests.length, 2);
  });

  test('three per label in ten minutes, over its devices; another label has its own', async (t) => {
    const app = await start(t);
    const one = await device(app, A, { topic: TOPIC_X });
    const two = await device(app, A, { topic: TOPIC_Y });
    const other = await device(app, B);
    await passes(app, one.token);
    await passes(app, two.token);
    await app.time.advance(10 * SECOND);
    await passes(app, one.token);
    TOO_MANY_AT(await sendTest(app, two.token), 590);
    await passes(app, other.token);
    assert.equal(app.ntfy.requests.length, 4);
    await app.time.advance(590 * SECOND);
    await passes(app, two.token);
  });

  test('over a budget: 429 daily limit reached until 00:00 UTC; a refused test counts for nothing', async (t) => {
    const app = await start(t, { env: { DEVICE_DAILY_BUDGET: '1' } });
    const devices = [];
    for (const topic of [TOPIC_X, TOPIC_Y, `${TOPIC_X}-2`, `${TOPIC_Y}-2`]) devices.push(await device(app, A, { topic }));
    const [one, two, three, four] = devices;
    await passes(app, one.token);
    for (let i = 0; i < 4; i += 1) TOO_MANY_AT(await sendTest(app, one.token), 10);
    await app.time.advance(10 * SECOND);
    for (let i = 0; i < 4; i += 1) {
      const res = await sendTest(app, one.token);
      assert.deepEqual([res.status, res.text, res.headers['retry-after']], [429, '{"error":"daily limit reached"}', '43190']);
    }
    const status = await statusOf(app, one.token);
    assert.deepEqual([status.sent, status.dropped, status.lastError], [1, NO_DROPS, null]);
    assert.equal(scheduleOf(app, one.deviceId).today.used, 1);
    // Eight refusals recorded nothing: the label has two tests left.
    await passes(app, two.token);
    await passes(app, three.token);
    TOO_MANY_AT(await sendTest(app, four.token), 590);
    assert.equal(app.ntfy.requests.length, 3);
  });
});

describe('over DELETE and a restart', () => {
  test('DELETE and a new unlock give the key no new budget', async (t) => {
    const app = await start(t, { env: { KEY_DAILY_BUDGET: '3', DEVICE_DAILY_BUDGET: '2' } });
    const one = await device(app, A);
    assert.equal((await sendTest(app, one.token)).text, '{"sent":true}');
    await app.time.advance(10 * SECOND);
    assert.equal((await sendTest(app, one.token)).text, '{"sent":true}');
    assert.equal((await api(app, 'DELETE', `device/${one.deviceId}`, { token: one.token })).status, 204);

    const two = await device(app, A);
    await app.time.advance(10 * MINUTE);
    assert.equal((await sendTest(app, two.token)).text, '{"sent":true}');
    await app.time.advance(10 * SECOND);
    const res = await sendTest(app, two.token);
    assert.deepEqual([res.status, res.text], [429, '{"error":"daily limit reached"}']);
    assert.equal(app.ntfy.requests.length, 3);
  });

  test('a server killed during a send: the next one shows failed: 1, stopped, and sends nothing', { timeout: 60_000 }, async (t) => {
    const ntfy = await fakeNtfy(t);
    const first = await start(t, { ntfy, env: { DATA_DIR: folder() } });
    const { token } = await device(first, A);
    await schedule(first, token, [reminder('a', NOON + MINUTE, 'once')]);
    ntfy.script({ hold: true });
    await first.time.advance(MINUTE, { open: true });
    const held = await ntfy.next(1);

    // The kill: the next server has the file as it is now.
    const dir = folder();
    fs.copyFileSync(path.join(first.dir, 'reminders.json'), path.join(dir, 'reminders.json'));
    const second = await start(t, { ntfy, env: { DATA_DIR: dir }, time: fakeTime(first.time.now()) });
    const status = await statusOf(second, token);
    assert.deepEqual([status.count, status.sent, status.dropped], [0, 0, { limit: 0, late: 0, failed: 1 }]);
    assert.deepEqual([status.lastError.reason, status.lastError.status], ['stopped', null]);
    await second.time.advance(10 * MINUTE);
    assert.equal(ntfy.requests.length, 1);

    held.respond();
    await first.scheduler.idle();
  });

  test('after DELETE and 2 s no file holds the topic, a title, the id or the hash of the token', async (t) => {
    const app = await start(t);
    const { token, deviceId } = await device(app, A, { topic: TOPIC_X });
    const keeper = await device(app, B, { topic: TOPIC_Y });
    await schedule(app, token, [reminder('a', NOON + DAY, 'SECRET TITLE')]);
    await schedule(app, keeper.token, [reminder('b', NOON + DAY, 'another')]);
    const marks = [TOPIC_X, 'SECRET TITLE', deviceId, sha256Hex(token)];
    const files = () => fs.readdirSync(app.dir).map((name) => fs.readFileSync(path.join(app.dir, name), 'utf8')).join('\n');

    await app.time.advance(3 * SECOND);
    for (const mark of marks) assert.ok(files().includes(mark), `before: ${mark}`);
    assert.equal((await api(app, 'DELETE', `device/${deviceId}`, { token })).status, 204);
    await app.time.advance(2 * SECOND);
    for (const mark of marks) assert.ok(!files().includes(mark), `after: ${mark}`);
    assert.ok(files().includes(TOPIC_Y));
  });
});

describe('the mount', () => {
  const damaged = '{"version":1,"devices":"DAMAGED"}';
  const notShaped = 'DEVICE_DAILY_BUDGET is not a whole number from 1 to 999999';

  test('the settings are checked in order, and only the first problem is said', async (t) => {
    const dir = folder();
    fs.writeFileSync(path.join(dir, 'reminders.json'), damaged, { mode: 0o600 });
    const bad = { DEVICE_DAILY_BUDGET: 'x', NTFY_SERVER: 'nonsense' };
    const rows = [
      [{ TRUSTED_PROXY_CIDRS: '10.0.0.0/8', ...bad }, 'TRUSTED_PROXY_CIDRS is set but CLIENT_IP_HEADER is not'],
      [bad, notShaped],
      [{ NTFY_SERVER: 'nonsense' }, 'NTFY_SERVER is not an http or https address'],
      [{ NTFY_SERVER: NOWHERE }, 'DATA_DIR is not set'],
      [{ NTFY_SERVER: NOWHERE, DATA_DIR: dir }, 'reminders.json is not valid'],
    ];
    for (const [env, reason] of rows) {
      const lines = [];
      const time = fakeTime();
      const mounted = await mountReminders({ MP_KEYS: KEYS, ...env }, { log: (line) => lines.push(line), timers: time.timers });
      assert.equal(mounted.state, 'misconfigured', reason);
      assert.deepEqual(lines, [`mp-server: reminders misconfigured: ${reason}`]);
      assert.deepEqual(time.delays, []);
      await mounted.close();
    }
    assert.equal(fs.readFileSync(path.join(dir, 'reminders.json'), 'utf8'), damaged);
  });

  test('off looks at nothing else: no line, no timer, no file', async (t) => {
    const dir = folder();
    fs.writeFileSync(path.join(dir, 'reminders.json'), damaged);
    const lines = [];
    const time = fakeTime();
    const env = { DEVICE_DAILY_BUDGET: 'x', NTFY_SERVER: 'nonsense', DATA_DIR: dir };
    const mounted = await mountReminders(env, { log: (line) => lines.push(line), timers: time.timers });
    assert.equal(mounted.state, 'off');
    await mounted.close();
    assert.deepEqual([lines, time.delays, fs.readdirSync(dir)], [[], [], ['reminders.json']]);
  });

  test('a close right after the mount writes nothing, even over a file that wants a new mode', { skip: !POSIX }, async (t) => {
    const dir = folder();
    const file = path.join(dir, 'reminders.json');
    const text = '{"version":1,"devices":[],"schedules":[],"spent":{"day":0,"keys":[]}}';
    fs.writeFileSync(file, text);
    fs.chmodSync(file, 0o644);
    const time = fakeTime();
    const mounted = await mountReminders({ MP_KEYS: KEYS, DATA_DIR: dir, NTFY_SERVER: NOWHERE }, { timers: time.timers, now: time.now });
    assert.equal(mounted.state, 'on');
    await mounted.close();
    assert.deepEqual([fs.readFileSync(file, 'utf8'), fs.statSync(file).mode & 0o777, time.pending()], [text, 0o644, []]);
  });

  test('without timers and fetch given, the global ones are looked up at each call', { timeout: 30_000 }, async (t) => {
    const lines = [];
    const mounted = await mountReminders({ MP_KEYS: KEYS, DATA_DIR: folder(), NTFY_SERVER: NOWHERE }, { log: (line) => lines.push(line) });
    const { server } = createMpServer({ root: REPO_ROOT, reminders: mounted });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(async () => {
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await closed;
      await mounted.close();
    });
    const app = { port: server.address().port };

    // Replaced after the mount.
    const urls = [];
    const delays = [];
    const real = globalThis.setTimeout;
    t.mock.method(globalThis, 'fetch', async (url) => {
      urls.push(url);
      return new Response(null, { status: 200 });
    });
    t.mock.method(globalThis, 'setTimeout', (fn, ms) => {
      delays.push(ms);
      return real(fn, ms);
    });

    const { token } = JSON.parse((await unlock(app, A.key, { ip: nextIp() })).text);
    const res = await request(app, `${BASE}/test`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    assert.equal(res.text, '{"sent":true}');
    assert.deepEqual(urls, [`${NOWHERE}/`]);
    // ntfy's deadline.
    assert.ok(delays.includes(10_000), String(delays));
    assert.deepEqual(lines, []);
  });
});
