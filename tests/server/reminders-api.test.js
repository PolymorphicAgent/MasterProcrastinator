// The reminder server's routes (v1.8.0, item 5), over HTTP: the real module behind the real server, in this process
// (reminders.helpers.js). The clock is injected where a limit's window matters; nothing here sleeps. The routes of the
// schedules are reminders-sync.test.js's; here they are in the route tables.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, before, describe, mock, test } from 'node:test';
import { newSecret, sha256Hex } from '../../server/lib/keys.mjs';
import { mountReminders } from '../../server/routes/reminders.mjs';
import { rawRequest, request } from '../helpers/mpserver.js';
import { NOWHERE, T0, TOPIC, api, clock, device as unlockDevice, makeKey, mountApp, nextIp, openRequest, unlock } from './reminders.helpers.js';

const A = makeKey('phone');
const B = makeKey('laptop');
const KEYS = `${A.entry},${B.entry}`;
const PROXY = { CLIENT_IP_HEADER: 'CF-Connecting-IP', TRUSTED_PROXY_CIDRS: '127.0.0.0/8' };
const TOPIC_2 = 'other-topic-fedcba9876543210';
const MINUTE = 60_000;
const BASE = '/api/reminders';

const NOT_FOUND = '{"error":"not found"}';
const NOT_ALLOWED = '{"error":"method not allowed"}';
const UNAUTHORIZED = '{"error":"unlock this device first"}';
const NOT_JSON = '{"error":"send application/json"}';
const TOO_LARGE = '{"error":"too large"}';
const TOO_MANY = '{"error":"too many requests"}';
const NOT_ACCEPTED = '{"error":"not accepted"}';
const BAD_TOPIC = '{"error":"bad topic"}';

// Besides the lines of `log`, nothing is printed: not by the module, and no error line by the hook.
const printed = [];
before(() => {
  for (const name of ['log', 'info', 'warn', 'error']) mock.method(console, name, (...args) => printed.push(args.join(' ')));
});
after(() => mock.restoreAll());
afterEach(() => assert.deepEqual(printed.splice(0), []));

/** A started app, closed when the test ends. */
async function start(t, { env = {}, now } = {}) {
  const app = await mountApp({ MP_KEYS: KEYS, ...env }, { now });
  t.after(app.close);
  return app;
}

const setTopic = (app, token, topic) => api(app, 'PUT', 'topic', { token, body: { topic } });

/** Unlock a device of `key` and return { deviceId, token }. */
const device = (app, key = A, options = {}) => unlockDevice(app, key, options);

/** What must be the same for two answers to be told apart by nobody: the status, the body and every header but Date. */
function bytesOf({ status, headers, text }) {
  const rest = { ...headers };
  delete rest.date;
  return { status, headers: rest, text };
}

/** A chunked request as raw bytes, one chunk per part, closing the connection. */
function chunked(method, route, parts, { headers = {} } = {}) {
  const head = [`${method} ${BASE}/${route} HTTP/1.1`, 'Host: x', 'Connection: close', 'Transfer-Encoding: chunked'];
  for (const [name, value] of Object.entries({ 'Content-Type': 'application/json', ...headers })) head.push(`${name}: ${value}`);
  const chunks = parts.map((part) => `${part.length.toString(16)}\r\n${part}\r\n`).join('');
  return `${head.join('\r\n')}\r\n\r\n${chunks}0\r\n\r\n`;
}

/** The headers of a request that declares a body and sends none of it. */
function declared(method, route, length, { headers = {} } = {}) {
  const head = [`${method} ${BASE}/${route} HTTP/1.1`, 'Host: x', `Content-Length: ${length}`];
  for (const [name, value] of Object.entries({ 'Content-Type': 'application/json', ...headers })) head.push(`${name}: ${value}`);
  return `${head.join('\r\n')}\r\n\r\n`;
}

// A second answer follows the first one's body directly, not at the start of a line.
const statusesOf = (raw) => [...raw.matchAll(/HTTP\/1\.1 (\d{3}) /g)].map((m) => Number(m[1]));
const bodyOf = (raw) => raw.slice(raw.indexOf('\r\n\r\n') + 4);

/** A JSON body of exactly `bytes` bytes that unlocks with A. */
function unlockBodyOf(bytes) {
  const body = { key: A.key, topic: TOPIC, pad: '' };
  body.pad = 'x'.repeat(bytes - JSON.stringify(body).length);
  const text = JSON.stringify(body);
  assert.equal(text.length, bytes);
  return text;
}

describe('the routes', () => {
  test('unlock, list, topic, delete; a token works until its device is deleted', async (t) => {
    const c = clock();
    const app = await start(t, { env: PROXY, now: c.now });
    const res = await unlock(app, A.key, { ip: nextIp() });
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
    assert.equal(res.headers['cache-control'], 'no-store');
    const one = JSON.parse(res.text);
    assert.deepEqual(Object.keys(one), ['deviceId', 'token']);
    assert.match(one.deviceId, /^[0-9a-f]{16}$/);
    assert.match(one.token, /^[A-Za-z0-9_-]{43}$/);
    c.t += 1000;
    const two = await device(app);
    c.t += 1000;
    const three = await device(app);

    const listed = await api(app, 'GET', 'devices', { token: one.token });
    assert.equal(listed.status, 200);
    assert.equal(listed.headers['content-type'], 'application/json; charset=utf-8');
    assert.equal(listed.headers['cache-control'], 'no-store');
    assert.equal(
      listed.text,
      JSON.stringify({
        devices: [
          { id: one.deviceId, created: T0, lastSync: null },
          { id: two.deviceId, created: T0 + 1000, lastSync: null },
          { id: three.deviceId, created: T0 + 2000, lastSync: null },
        ],
      }),
    );

    const topic = await setTopic(app, one.token, TOPIC_2);
    assert.deepEqual([topic.status, topic.text, topic.headers['content-type']], [204, '', undefined]);
    assert.equal(topic.headers['cache-control'], 'no-store');

    // Another device of the same key, then the caller itself.
    const other = await api(app, 'DELETE', `device/${two.deviceId}`, { token: one.token });
    assert.deepEqual([other.status, other.text, other.headers['content-type']], [204, '', undefined]);
    assert.equal((await api(app, 'GET', 'devices', { token: two.token })).status, 401);
    assert.equal((await api(app, 'GET', 'devices', { token: one.token })).status, 200);
    assert.equal((await api(app, 'DELETE', `device/${one.deviceId}`, { token: one.token })).status, 204);
    assert.equal((await api(app, 'GET', 'devices', { token: one.token })).status, 401);
    assert.equal((await setTopic(app, one.token, TOPIC)).status, 401);
    const left = JSON.parse((await api(app, 'GET', 'devices', { token: three.token })).text);
    assert.deepEqual(left.devices.map((d) => d.id), [three.deviceId]);

    for (const answer of [res, listed, topic, other]) {
      assert.deepEqual(Object.keys(answer.headers).filter((name) => name.startsWith('access-control') || name === 'set-cookie'), []);
    }
    assert.deepEqual(app.lines, []);
  });

  test('"Bearer" in any case, and application/json with parameters in any case', async (t) => {
    const app = await start(t, { env: PROXY });
    const one = await device(app);
    for (const scheme of ['bearer', 'BEARER', 'Bearer']) {
      const res = await api(app, 'GET', 'devices', { headers: { Authorization: `${scheme} ${one.token}` } });
      assert.equal(res.status, 200, scheme);
    }
    for (const type of ['application/json; charset=utf-8', 'Application/JSON', 'application/json ;x=1']) {
      const res = await unlock(app, A.key, { ip: nextIp(), headers: { 'Content-Type': type } });
      assert.equal(res.status, 200, type);
    }
    assert.deepEqual(app.lines, []);
  });

  test('the snapshot holds the sent topic, the label and the hash of the token, never the token or the key', async (t) => {
    const app = await start(t, { env: PROXY });
    const one = await device(app, B, { topic: TOPIC_2 });
    const [record, ...more] = app.devices.snapshot();
    assert.equal(more.length, 0);
    assert.deepEqual(
      [record.id, record.label, record.topic, record.tokenHash, record.keyHash],
      [one.deviceId, 'laptop', TOPIC_2, sha256Hex(one.token), B.hash],
    );
    const text = JSON.stringify(record);
    assert.ok(!text.includes(one.token) && !text.includes(B.key));
    assert.deepEqual(app.lines, []);
  });

  test('one key sees, changes and deletes none of another key\'s devices', async (t) => {
    const app = await start(t, { env: PROXY });
    const a1 = await device(app, A);
    const b1 = await device(app, B);
    const listed = JSON.parse((await api(app, 'GET', 'devices', { token: b1.token })).text);
    assert.deepEqual(listed.devices.map((d) => d.id), [b1.deviceId]);

    const theirs = await api(app, 'DELETE', `device/${a1.deviceId}`, { token: b1.token });
    const unknown = await api(app, 'DELETE', 'device/0123456789abcdef', { token: b1.token });
    assert.deepEqual([theirs.status, theirs.text], [404, NOT_FOUND]);
    assert.deepEqual(bytesOf(theirs), bytesOf(unknown));
    assert.equal((await api(app, 'GET', 'devices', { token: a1.token })).status, 200);
    assert.equal(app.devices.snapshot().length, 2);
    assert.deepEqual(app.lines, []);
  });

  test('PUT topic: 400 for each bad body and topic; 204 changes the caller\'s record only', async (t) => {
    const app = await start(t, { env: PROXY });
    const a1 = await device(app, A);
    const a2 = await device(app, A);
    const b1 = await device(app, B);
    const before = app.devices.snapshot();
    const bad = [
      '',
      'nonsense',
      '{"topic":',
      'null',
      '[]',
      `["${TOPIC_2}"]`,
      `"${TOPIC_2}"`,
      '1',
      '{}',
      '{"topic":1}',
      '{"topic":null}',
      `{"topic":["${TOPIC_2}"]}`,
      `{"Topic":"${TOPIC_2}"}`,
      `{"__proto__":{"topic":"${TOPIC_2}"}}`,
      JSON.stringify({ topic: 'a'.repeat(15) }),
      JSON.stringify({ topic: 'a'.repeat(65) }),
      JSON.stringify({ topic: 'has a space 0123456' }),
      JSON.stringify({ topic: 'has/a/slash/0123456' }),
      JSON.stringify({ topic: `${TOPIC_2}\n` }),
    ];
    for (const body of bad) {
      const res = await api(app, 'PUT', 'topic', { token: a1.token, body });
      assert.deepEqual([res.status, res.text], [400, BAD_TOPIC], JSON.stringify(body));
    }
    assert.deepEqual(app.devices.snapshot(), before);
    assert.equal(({}).topic, undefined);

    for (const topic of ['a'.repeat(16), 'Z_-9'.repeat(16), TOPIC_2]) {
      assert.equal((await setTopic(app, a1.token, topic)).status, 204, topic);
      const now = Object.fromEntries(app.devices.snapshot().map((r) => [r.id, r.topic]));
      assert.deepEqual(now, { [a1.deviceId]: topic, [a2.deviceId]: TOPIC, [b1.deviceId]: TOPIC });
    }
    assert.deepEqual(app.lines, []);
  });

  test('401 is the same bytes whatever was wrong with the credentials, and the token counts in the header only', async (t) => {
    const app = await start(t, { env: PROXY });
    const one = await device(app);
    const gone = await device(app);
    assert.equal((await api(app, 'DELETE', `device/${gone.deviceId}`, { token: one.token })).status, 204);
    const cases = [
      ['no header', 'devices', {}],
      ['Basic', 'devices', { Authorization: `Basic ${one.token}` }],
      ['no scheme', 'devices', { Authorization: one.token }],
      ['Bearer alone', 'devices', { Authorization: 'Bearer' }],
      ['too short', 'devices', { Authorization: 'Bearer abc' }],
      ['too long', 'devices', { Authorization: `Bearer ${one.token}x` }],
      ['two spaces', 'devices', { Authorization: `Bearer  ${one.token}` }],
      ['two words', 'devices', { Authorization: `Bearer ${one.token} x` }],
      ['before the scheme', 'devices', { Authorization: `x Bearer ${one.token}` }],
      ['unknown', 'devices', { Authorization: `Bearer ${newSecret()}` }],
      ['the key itself', 'devices', { Authorization: `Bearer ${A.key}` }],
      ['deleted', 'devices', { Authorization: `Bearer ${gone.token}` }],
      ['a query', `devices?token=${one.token}&access_token=${one.token}`, {}],
      ['a cookie', 'devices', { Cookie: `token=${one.token}; Authorization=Bearer ${one.token}` }],
    ];
    const first = bytesOf(await api(app, 'GET', 'devices'));
    assert.deepEqual([first.status, first.text, first.headers['www-authenticate']], [401, UNAUTHORIZED, 'Bearer']);
    for (const [name, route, headers] of cases) {
      assert.deepEqual(bytesOf(await api(app, 'GET', route, { headers })), first, name);
    }
    assert.deepEqual(bytesOf(await api(app, 'DELETE', `device/${one.deviceId}`)), first, 'DELETE');
    assert.deepEqual(bytesOf(await api(app, 'PUT', 'topic', { body: { topic: TOPIC_2 } })), first, 'PUT');
    assert.equal(app.devices.snapshot()[0].topic, TOPIC);
    assert.equal(app.devices.snapshot().length, 1);
    assert.deepEqual(app.lines, []);
  });

  test('every failed unlock is the same 403, and no device is made', async (t) => {
    const app = await start(t, { env: PROXY });
    const bodies = [
      '',
      'nonsense',
      '{"key":',
      'null',
      '[]',
      '"x"',
      '7',
      JSON.stringify([A.key, TOPIC]),
      '{}',
      JSON.stringify({ topic: TOPIC }),
      JSON.stringify({ key: A.key }),
      JSON.stringify({ key: 1, topic: TOPIC }),
      JSON.stringify({ key: [A.key], topic: TOPIC }),
      JSON.stringify({ key: A.key, topic: 1 }),
      JSON.stringify({ key: A.key, topic: [TOPIC] }),
      JSON.stringify({ key: A.key, topic: 'short' }),
      JSON.stringify({ key: A.key, topic: `${TOPIC}\n` }),
      JSON.stringify({ key: newSecret(), topic: TOPIC }),
      JSON.stringify({ key: `${A.key} `, topic: TOPIC }),
      JSON.stringify({ key: A.hash, topic: TOPIC }),
      JSON.stringify({ Key: A.key, topic: TOPIC }),
      `{"__proto__":{"key":"${A.key}","topic":"${TOPIC}"}}`,
    ];
    let first = null;
    for (const body of bodies) {
      const res = bytesOf(await api(app, 'POST', 'unlock', { body, headers: { 'CF-Connecting-IP': nextIp() } }));
      first ??= res;
      assert.deepEqual([res.status, res.text], [403, NOT_ACCEPTED], body);
      assert.deepEqual(res, first, body);
    }
    assert.equal(({}).key, undefined);
    assert.equal(({}).topic, undefined);
    assert.deepEqual(app.devices.snapshot(), []);
    assert.deepEqual(app.lines, []);
  });

  test('ten devices a key: 409 at the eleventh, one DELETE makes room, another key is free', async (t) => {
    const app = await start(t, { env: PROXY });
    const mine = [];
    for (let i = 0; i < 10; i += 1) mine.push(await device(app, A));
    const full = await unlock(app, A.key, { ip: nextIp() });
    assert.deepEqual([full.status, full.text], [409, '{"error":"this key already has 10 devices"}']);
    const wrong = await unlock(app, newSecret(), { ip: nextIp() });
    assert.deepEqual([wrong.status, wrong.text], [403, NOT_ACCEPTED]);
    const badTopic = await unlock(app, A.key, { ip: nextIp(), topic: 'short' });
    assert.equal(badTopic.status, 403);
    await device(app, B);
    assert.equal((await api(app, 'DELETE', `device/${mine[3].deviceId}`, { token: mine[0].token })).status, 204);
    await device(app, A);
    assert.equal((await unlock(app, A.key, { ip: nextIp() })).status, 409);
    assert.equal(app.devices.snapshot().length, 11);
    assert.deepEqual(app.lines, []);
  });

  test('nine devices and five unlocks whose bodies arrive at once: one success', { timeout: 30_000 }, async (t) => {
    const app = await start(t, { env: PROXY });
    for (let i = 0; i < 9; i += 1) await device(app, A);
    const body = JSON.stringify({ key: A.key, topic: TOPIC });
    const open = await Promise.all(
      Array.from({ length: 5 }, () =>
        openRequest(app, {
          path: `${BASE}/unlock`,
          headers: { 'Content-Type': 'application/json', 'Content-Length': body.length, 'CF-Connecting-IP': nextIp() },
        }),
      ),
    );
    t.after(() => open.forEach((o) => o.destroy()));
    for (const o of open) o.send(body);
    const statuses = (await Promise.all(open.map((o) => o.response()))).map((r) => r.status);
    assert.deepEqual(statuses.sort(), [200, 409, 409, 409, 409]);
    assert.equal(app.devices.snapshot().length, 10);
    assert.deepEqual(app.lines, []);
  });
});

describe('limits', () => {
  // Another origin can send the first of these without a preflight, so it must neither pass nor cost the visitor a try.
  test('a type that only holds or starts with application/json is 415 and costs no try', async (t) => {
    const app = await start(t, { env: PROXY, now: clock().now });
    const ip = '198.51.100.9';
    for (const type of ['text/plain; x=application/json', 'application/jsonx', 'application/json-patch+json']) {
      const res = await unlock(app, 'wrong', { ip, headers: { 'Content-Type': type } });
      assert.deepEqual([res.status, res.text], [415, NOT_JSON], type);
    }
    for (let i = 0; i < 10; i += 1) assert.equal((await unlock(app, 'wrong', { ip })).status, 403, `try ${i + 1}`);
    assert.equal((await unlock(app, 'wrong', { ip })).status, 429);
    assert.deepEqual(app.lines, []);
  });

  test('ten unlock tries per address in ten minutes: the eleventh is 429, another address passes', async (t) => {
    const c = clock();
    const app = await start(t, { env: PROXY, now: c.now });
    const ip = '198.51.100.7';
    for (let i = 0; i < 10; i += 1) assert.equal((await unlock(app, newSecret(), { ip })).status, 403, `try ${i + 1}`);
    const res = await unlock(app, A.key, { ip });
    assert.deepEqual([res.status, res.text], [429, TOO_MANY]);
    assert.equal(res.headers['retry-after'], '600');
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
    assert.equal((await unlock(app, A.key, { ip: '198.51.100.8' })).status, 200);
    // Refused tries are not recorded: enough of them to fill the limit, half-way, change nothing.
    c.t += 5 * MINUTE;
    for (let i = 0; i < 10; i += 1) assert.equal((await unlock(app, A.key, { ip })).status, 429);
    c.t += 5 * MINUTE - 1;
    assert.equal((await unlock(app, A.key, { ip })).headers['retry-after'], '1');
    c.t += 1;
    assert.equal((await unlock(app, A.key, { ip })).status, 200);
    assert.deepEqual(app.lines, []);
  });

  test('sixty calls per device in ten minutes, of any authenticated route; refused calls do not count', async (t) => {
    const c = clock();
    const app = await start(t, { env: PROXY, now: c.now });
    const one = await device(app);
    const two = await device(app);
    for (let i = 0; i < 58; i += 1) assert.equal((await api(app, 'GET', 'devices', { token: one.token })).status, 200, `call ${i + 1}`);
    assert.equal((await setTopic(app, one.token, TOPIC_2)).status, 204);
    assert.equal((await api(app, 'DELETE', 'device/0123456789abcdef', { token: one.token })).status, 404);
    const res = await api(app, 'GET', 'devices', { token: one.token });
    assert.deepEqual([res.status, res.text, res.headers['retry-after']], [429, TOO_MANY, '600']);
    assert.equal((await setTopic(app, one.token, TOPIC)).status, 429);
    assert.equal((await api(app, 'DELETE', `device/${two.deviceId}`, { token: one.token })).status, 429);
    assert.equal((await api(app, 'GET', 'devices', { token: two.token })).status, 200);
    assert.equal(app.devices.snapshot().length, 2);

    c.t += 5 * MINUTE;
    for (let i = 0; i < 60; i += 1) assert.equal((await api(app, 'GET', 'devices', { token: one.token })).status, 429);
    c.t += 5 * MINUTE;
    assert.equal((await api(app, 'GET', 'devices', { token: one.token })).status, 200);
    assert.deepEqual(app.lines, []);
  });

  test('a DELETE forgets the limit of the device it removed: not the caller\'s, and none when it removed nothing', async (t) => {
    const app = await start(t, { env: PROXY, now: clock().now });
    const a = await device(app, A);
    const second = await device(app, A);
    const b = await device(app, B);
    for (let i = 0; i < 59; i += 1) assert.equal((await api(app, 'GET', 'devices', { token: a.token })).status, 200);
    assert.equal((await api(app, 'DELETE', `device/${second.deviceId}`, { token: a.token })).status, 204);
    assert.equal((await api(app, 'GET', 'devices', { token: a.token })).status, 429, 'after its own DELETE');
    assert.equal((await api(app, 'DELETE', `device/${a.deviceId}`, { token: b.token })).status, 404);
    assert.equal((await api(app, 'GET', 'devices', { token: a.token })).status, 429, 'after another key\'s refused DELETE');
    assert.deepEqual(app.lines, []);
  });

  test('1,000 unlock tries an hour for everyone together; a refused try counts for neither limit', async (t) => {
    const c = clock();
    const app = await start(t, { env: PROXY, now: c.now });
    const blocked = [];
    for (let i = 0; i < 20; i += 1) blocked.push((await unlock(app, 'wrong', { ip: '198.51.100.7' })).status);
    assert.deepEqual(blocked, [...Array(10).fill(403), ...Array(10).fill(429)]);
    for (let address = 0; address < 99; address += 1) {
      for (let i = 0; i < 10; i += 1) {
        const res = await unlock(app, 'wrong', { ip: `192.0.2.${address}` });
        assert.equal(res.status, 403, `address ${address}, try ${i + 1}`);
      }
    }
    const res = await unlock(app, A.key, { ip: '198.51.100.250' });
    assert.deepEqual([res.status, res.text, res.headers['retry-after']], [429, TOO_MANY, '3600']);
    // Just before the hour ends, a new address is refused by everyone's limit ten times: none of it counts for the address.
    c.t += 60 * MINUTE - 1;
    for (let i = 0; i < 10; i += 1) assert.equal((await unlock(app, A.key, { ip: '198.51.100.250' })).status, 429);
    c.t += 1;
    assert.equal((await unlock(app, A.key, { ip: '198.51.100.250' })).status, 200);
    assert.deepEqual(app.lines, []);
  });

  test('when both unlock limits are full, Retry-After is the longer wait', async (t) => {
    // 990 tries from 99 addresses, and `later` ten from one more: both limits are full, for that address.
    const waitAfter = async (later) => {
      const c = clock();
      const app = await start(t, { env: PROXY, now: c.now });
      const tries = async (ip) => {
        for (let i = 0; i < 10; i += 1) assert.equal((await unlock(app, 'wrong', { ip })).status, 403);
      };
      for (let address = 0; address < 99; address += 1) await tries(`192.0.2.${address}`);
      c.t += later;
      await tries('198.51.100.1');
      const res = await unlock(app, 'wrong', { ip: '198.51.100.1' });
      assert.equal(res.status, 429);
      assert.deepEqual(app.lines, []);
      return res.headers['retry-after'];
    };
    // The address is free 10 minutes on; everyone 60 minutes after the first tries.
    assert.equal(await waitAfter(30 * MINUTE), '1800');
    assert.equal(await waitAfter(55 * MINUTE), '600');
  });

  test('twelve unlocks that stall in their bodies: ten wait, two get 429 before any body', { timeout: 30_000 }, async (t) => {
    const app = await start(t);
    const body = JSON.stringify({ key: newSecret(), topic: TOPIC });
    const open = await Promise.all(
      Array.from({ length: 12 }, () =>
        openRequest(app, { path: `${BASE}/unlock`, headers: { 'Content-Type': 'application/json', 'Content-Length': body.length } }),
      ),
    );
    t.after(() => open.forEach((o) => o.destroy()));
    const early = [];
    await new Promise((resolve) => {
      for (const o of open) {
        o.response().then((res) => {
          early.push({ o, res });
          if (early.length === 2) resolve();
        });
      }
    });
    assert.deepEqual(early.map(({ res }) => [res.status, res.text, res.headers.connection]), Array(2).fill([429, TOO_MANY, 'close']));
    const waiting = open.filter((o) => !early.some((e) => e.o === o));
    assert.equal(waiting.length, 10);
    for (const o of waiting) o.send(body);
    const statuses = (await Promise.all(waiting.map((o) => o.response()))).map((r) => r.status);
    assert.deepEqual(statuses, Array(10).fill(403));
    assert.deepEqual(app.lines, []);
  });

  test('a device\'s call is counted before its body too', { timeout: 30_000 }, async (t) => {
    const app = await start(t, { env: PROXY });
    const one = await device(app);
    for (let i = 0; i < 59; i += 1) assert.equal((await api(app, 'GET', 'devices', { token: one.token })).status, 200);
    const body = JSON.stringify({ topic: TOPIC_2 });
    const headers = { Authorization: `Bearer ${one.token}`, 'Content-Type': 'application/json', 'Content-Length': body.length };
    const first = await openRequest(app, { method: 'PUT', path: `${BASE}/topic`, headers });
    const second = await openRequest(app, { method: 'PUT', path: `${BASE}/topic`, headers });
    t.after(() => [first, second].forEach((o) => o.destroy()));
    assert.equal((await second.response()).status, 429);
    first.send(body);
    assert.equal((await first.response()).status, 204);
    assert.deepEqual(app.lines, []);
  });

  test('a forwarding header from an untrusted peer buys nothing: the eleventh try is 429', async (t) => {
    const app = await start(t, { env: { CLIENT_IP_HEADER: 'CF-Connecting-IP', TRUSTED_PROXY_CIDRS: '10.0.0.0/8' }, now: clock().now });
    const statuses = [];
    for (let i = 0; i < 11; i += 1) statuses.push((await unlock(app, 'wrong', { ip: nextIp() })).status);
    assert.deepEqual(statuses, [...Array(10).fill(403), 429]);
    assert.deepEqual(app.lines, ['mp-server: forwarding header ignored 1 times: check TRUSTED_PROXY_CIDRS']);
  });

  test('each request that reaches the handler with an ignored header counts once, whatever its answer', async (t) => {
    const c = clock();
    const app = await start(t, { env: { CLIENT_IP_HEADER: 'CF-Connecting-IP', TRUSTED_PROXY_CIDRS: '10.0.0.0/8' }, now: c.now });
    // Without the header: nothing to ignore.
    const one = JSON.parse((await unlock(app, A.key)).text);
    assert.deepEqual(app.lines, []);
    const headers = { 'CF-Connecting-IP': '203.0.113.77' };
    assert.equal((await api(app, 'GET', 'nothing', { headers })).status, 404);
    assert.equal((await api(app, 'GET', 'devices', { headers })).status, 401);
    assert.equal((await api(app, 'POST', 'devices', { headers })).status, 405);
    assert.equal((await api(app, 'POST', 'unlock', { body: 'x', headers: { ...headers, 'Content-Type': 'text/plain' } })).status, 415);
    assert.equal((await api(app, 'GET', 'devices', { token: one.token, headers })).status, 200);
    assert.equal((await unlock(app, A.key, { headers })).status, 200);
    c.t += 60 * MINUTE;
    assert.equal((await api(app, 'GET', 'nothing', { headers })).status, 404);
    assert.deepEqual(app.lines, [
      'mp-server: forwarding header ignored 1 times: check TRUSTED_PROXY_CIDRS',
      'mp-server: forwarding header ignored 7 times: check TRUSTED_PROXY_CIDRS',
    ]);
  });
});

describe('the order of the refusals', () => {
  /** An app whose address 127.0.0.1 has no unlock try left, and a device with `left` calls left. */
  async function full(t, { left = 0 } = {}) {
    const app = await start(t, { now: clock().now });
    const one = JSON.parse((await unlock(app, A.key)).text);
    for (let i = 0; i < 9; i += 1) assert.equal((await unlock(app, 'wrong')).status, 403);
    for (let i = 0; i < 60 - left; i += 1) assert.equal((await api(app, 'GET', 'devices', { token: one.token })).status, 200);
    return { app, one };
  }

  test('each row breaks two neighbouring rules and gets the earlier one', async (t) => {
    const { app, one } = await full(t);
    const text = { 'Content-Type': 'text/plain' };
    const auth = { Authorization: `Bearer ${one.token}` };
    const over = 'x'.repeat(4097);
    const rows = [
      ['404 before 405', () => api(app, 'OPTIONS', 'nothing'), 404, NOT_FOUND],
      ['404 before 401', () => api(app, 'GET', 'nothing'), 404, NOT_FOUND],
      ['405 before 401', () => api(app, 'POST', 'devices'), 405, NOT_ALLOWED],
      ['401 before 415', () => api(app, 'PUT', 'topic', { body: 'x', headers: text }), 401, UNAUTHORIZED],
    ];
    for (const [name, send, status, body] of rows) {
      const res = await send();
      assert.deepEqual([res.status, res.text], [status, body], name);
      if (status === 405) assert.equal(res.headers.allow, 'GET', name);
    }

    const raw = [
      ['401 before 413', declared('PUT', 'topic', 5000), 401, UNAUTHORIZED],
      ['415 before 413: unlock', declared('POST', 'unlock', 5000, { headers: text }), 415, NOT_JSON],
      ['415 before 413: topic', declared('PUT', 'topic', 5000, { headers: { ...text, ...auth } }), 415, NOT_JSON],
      ['413 before 429: unlock', declared('POST', 'unlock', 4097), 413, TOO_LARGE],
      ['413 before 429: a device', declared('PUT', 'topic', 4097, { headers: auth }), 413, TOO_LARGE],
      ['429 before the 413 of reading: unlock', chunked('POST', 'unlock', [over]), 429, TOO_MANY],
      ['429 before the 413 of reading: a device', chunked('PUT', 'topic', [over], { headers: auth }), 429, TOO_MANY],
    ];
    for (const [name, payload, status, body] of raw) {
      const res = await rawRequest(app, payload);
      assert.deepEqual([res.status, bodyOf(res.raw), res.closed], [status, body, true], name);
    }

    const limited = [
      ['415 before 429: unlock', () => api(app, 'POST', 'unlock', { body: 'x', headers: text }), 415, NOT_JSON],
      ['415 before 429: a device', () => api(app, 'PUT', 'topic', { token: one.token, body: 'x', headers: text }), 415, NOT_JSON],
      ['429 before 403', () => unlock(app, 'wrong'), 429, TOO_MANY],
      ['429 with a right key', () => unlock(app, A.key), 429, TOO_MANY],
      ['429 before 400', () => api(app, 'PUT', 'topic', { token: one.token, body: '{}' }), 429, TOO_MANY],
    ];
    for (const [name, send, status, body] of limited) {
      const res = await send();
      assert.deepEqual([res.status, res.text], [status, body], name);
    }
    assert.equal(app.devices.snapshot().length, 1);
    assert.deepEqual(app.lines, []);
  });

  test('the 413 of reading comes before the 403 and the 400', async (t) => {
    const app = await start(t);
    const one = JSON.parse((await unlock(app, A.key)).text);
    const over = 'x'.repeat(4097);
    for (const payload of [chunked('POST', 'unlock', [over]), chunked('PUT', 'topic', [over], { headers: { Authorization: `Bearer ${one.token}` } })]) {
      const res = await rawRequest(app, payload);
      assert.deepEqual([res.status, bodyOf(res.raw)], [413, TOO_LARGE]);
    }
    assert.deepEqual(app.lines, []);
  });

  test('a 415 and a 413 cost no try', async (t) => {
    const { app, one } = await full(t, { left: 1 });
    // The address is full; a second one is not.
    const other = await start(t, { now: clock().now });
    const two = JSON.parse((await unlock(other, A.key)).text);
    const text = { 'Content-Type': 'text/plain' };
    for (let i = 0; i < 10; i += 1) {
      assert.equal((await api(other, 'POST', 'unlock', { body: 'x', headers: text })).status, 415);
      assert.equal((await rawRequest(other, declared('POST', 'unlock', 4097))).status, 413);
    }
    for (let i = 0; i < 9; i += 1) assert.equal((await unlock(other, 'wrong')).status, 403, `try ${i + 2}`);
    assert.equal((await unlock(other, 'wrong')).status, 429);
    assert.equal((await api(other, 'GET', 'devices', { token: two.token })).status, 200);

    for (let i = 0; i < 3; i += 1) {
      assert.equal((await api(app, 'PUT', 'topic', { token: one.token, body: 'x', headers: text })).status, 415);
      assert.equal((await rawRequest(app, declared('PUT', 'topic', 4097, { headers: { Authorization: `Bearer ${one.token}` } }))).status, 413);
    }
    assert.equal((await api(app, 'GET', 'devices', { token: one.token })).status, 200);
    assert.equal((await api(app, 'GET', 'devices', { token: one.token })).status, 429);
    assert.deepEqual(app.lines, []);
    assert.deepEqual(other.lines, []);
  });
});

describe('bodies and connections', () => {
  test('4,096 bytes pass and 4,097 are 413, declared and chunked; no device is made', async (t) => {
    const app = await start(t, { env: PROXY });
    const headers = () => ({ 'CF-Connecting-IP': nextIp() });
    assert.equal((await api(app, 'POST', 'unlock', { body: unlockBodyOf(4096), headers: headers() })).status, 200);
    const one = unlockBodyOf(4096);
    assert.equal((await rawRequest(app, chunked('POST', 'unlock', [one], { headers: headers() }))).status, 200);
    assert.equal((await rawRequest(app, chunked('POST', 'unlock', [one.slice(0, 2000), one.slice(2000)], { headers: headers() }))).status, 200);
    assert.equal(app.devices.snapshot().length, 3);

    const over = unlockBodyOf(4097);
    const declaredOver = await api(app, 'POST', 'unlock', { body: over, headers: headers() });
    assert.deepEqual([declaredOver.status, declaredOver.text], [413, TOO_LARGE]);
    for (const parts of [[over], [over.slice(0, 4096), over.slice(4096)], [over.slice(0, 2000), over.slice(2000, 4000), over.slice(4000)]]) {
      const res = await rawRequest(app, chunked('POST', 'unlock', parts, { headers: headers() }));
      assert.deepEqual([res.status, bodyOf(res.raw)], [413, TOO_LARGE], `${parts.length} chunks`);
      assert.match(res.raw, /^connection: close\r$/im);
    }
    assert.equal(app.devices.snapshot().length, 3);
    assert.deepEqual(app.lines, []);
  });

  test('an answer that leaves a body unread closes the connection; any other keeps it', async (t) => {
    const app = await start(t, { env: PROXY, now: clock().now });
    const one = await device(app);
    const auth = `Authorization: Bearer ${one.token}\r\n`;
    const health = 'GET /api/health HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n';
    const head = (method, route, headers = '') => `${method} ${BASE}/${route} HTTP/1.1\r\nHost: x\r\n${headers}`;
    const json = 'Content-Type: application/json\r\n';
    const withBody = (text) => `Content-Length: ${text.length}\r\n\r\n${text}`;
    const inChunks = (text) => `Transfer-Encoding: chunked\r\n\r\n${text.length.toString(16)}\r\n${text}\r\n0\r\n\r\n`;

    const kept = [
      ['401, no body', `${head('GET', 'devices')}\r\n`, 401],
      ['404, no body', `${head('GET', 'nothing')}\r\n`, 404],
      ['405, an empty body', `${head('POST', 'devices')}Content-Length: 0\r\n\r\n`, 405],
      ['a body read: 403', `${head('POST', 'unlock', `${json}CF-Connecting-IP: ${nextIp()}\r\n`)}${withBody('{}')}`, 403],
      ['a body read: 204', `${head('PUT', 'topic', json + auth)}${withBody(JSON.stringify({ topic: TOPIC_2 }))}`, 204],
      ['a chunked body read: 400', `${head('PUT', 'topic', json + auth)}${inChunks('{}')}`, 400],
    ];
    for (const [name, payload, status] of kept) {
      const res = await rawRequest(app, payload + health);
      assert.deepEqual(statusesOf(res.raw), [status, 200], name);
    }

    const closed = [
      ['404', `${head('POST', 'nothing')}${withBody('hello')}`, 404],
      ['405', `${head('POST', 'devices')}${withBody('hello')}`, 405],
      ['401', `${head('PUT', 'topic', json)}${withBody('hello')}`, 401],
      ['401, chunked', `${head('PUT', 'topic', json)}${inChunks('hello')}`, 401],
      ['415', `${head('POST', 'unlock')}${withBody('hello')}`, 415],
      ['415, chunked', `${head('POST', 'unlock')}${inChunks('hello')}`, 415],
      ['413 of reading', `${head('POST', 'unlock', `${json}CF-Connecting-IP: ${nextIp()}\r\n`)}${inChunks('x'.repeat(4097))}`, 413],
      ['200 of a route that reads none', `${head('GET', 'devices', auth)}${withBody('hello')}`, 200],
    ];
    for (const [name, payload, status] of closed) {
      const res = await rawRequest(app, payload + health);
      assert.deepEqual(statusesOf(res.raw), [status], name);
      assert.match(res.raw, /^connection: close\r$/im, name);
    }

    for (let i = 0; i < 10; i += 1) assert.equal((await unlock(app, 'wrong', { ip: '198.51.100.7' })).status, 403);
    const limited = await rawRequest(app, `${head('POST', 'unlock', `${json}CF-Connecting-IP: 198.51.100.7\r\n`)}${withBody('{}')}${health}`);
    assert.deepEqual(statusesOf(limited.raw), [429]);
    assert.match(limited.raw, /^connection: close\r$/im);
    assert.deepEqual(app.lines, []);
  });

  test('a device deleted while its PUT topic body is coming: 401', { timeout: 30_000 }, async (t) => {
    const app = await start(t, { env: PROXY });
    const one = await device(app);
    const two = await device(app);
    const body = JSON.stringify({ topic: TOPIC_2 });
    const open = await openRequest(app, {
      method: 'PUT',
      path: `${BASE}/topic`,
      headers: { Authorization: `Bearer ${two.token}`, 'Content-Type': 'application/json', 'Content-Length': body.length },
    });
    t.after(open.destroy);
    assert.equal((await api(app, 'DELETE', `device/${two.deviceId}`, { token: one.token })).status, 204);
    open.send(body);
    const res = await open.response();
    assert.deepEqual([res.status, res.text, res.headers['www-authenticate']], [401, UNAUTHORIZED, 'Bearer']);
    assert.deepEqual(app.devices.snapshot().map((r) => [r.id, r.topic]), [[one.deviceId, TOPIC]]);
    assert.deepEqual(app.lines, []);
  });

  test('a body that stalls past the request timeout: the server\'s 408, no answer from the handler', { timeout: 30_000 }, async (t) => {
    const app = await start(t);
    app.server.requestTimeout = 1000;
    app.server.headersTimeout = 1000;
    const open = await openRequest(app, { path: `${BASE}/unlock`, headers: { 'Content-Type': 'application/json', 'Content-Length': 100 } });
    t.after(open.destroy);
    open.send('{"key":');
    const res = await open.response();
    assert.equal(res.status, 408);
    assert.equal(res.text, '');
    const [call] = app.calls;
    await call.done;
    assert.equal(call.res.headersSent, false);
    assert.equal((await unlock(app, A.key)).status, 200);
    assert.deepEqual(app.lines, []);
  });

  test('a client that leaves mid-body: the handler ends without an answer and makes no device', { timeout: 30_000 }, async (t) => {
    const app = await start(t);
    const body = JSON.stringify({ key: A.key, topic: TOPIC });
    const open = await openRequest(app, { path: `${BASE}/unlock`, headers: { 'Content-Type': 'application/json', 'Content-Length': body.length + 1 } });
    open.send(body);
    open.destroy();
    const [call] = app.calls;
    await call.done;
    assert.equal(call.res.headersSent, false);
    assert.deepEqual(app.devices.snapshot(), []);
    assert.deepEqual(app.lines, []);
  });
});

describe('paths and methods', () => {
  test('odd paths, other spellings and trailing slashes', async (t) => {
    const app = await start(t, { env: PROXY });
    const one = await device(app);
    const notFound = [
      `${BASE}`,
      `${BASE}/`,
      `${BASE}/x`,
      `//api///reminders/./x/`,
      `/api%2Freminders/x`,
      `${BASE}/unlock/`,
      `${BASE}/Unlock`,
      `${BASE}/Devices`,
      `${BASE}/devices/`,
      `${BASE}/devices/.`,
      `${BASE}/devices/x`,
      `${BASE}/topic/x`,
      // Changes on purpose in v1.8.1: the routes of the schedules take nothing after their name.
      `${BASE}/schedule/`,
      `${BASE}/schedule/x`,
      `${BASE}/status/x`,
      `${BASE}/test/x`,
      `${BASE}/Status`,
      `${BASE}/device`,
      `${BASE}/device/`,
      `${BASE}/device/${one.deviceId}/`,
      `${BASE}/device/${one.deviceId}/x`,
      `${BASE}/__proto__`,
      `${BASE}/constructor`,
    ];
    const auth = { Authorization: `Bearer ${one.token}` };
    for (const path of notFound) {
      for (const method of ['GET', 'POST', 'DELETE']) {
        const res = await request(app, path, { method, headers: auth });
        assert.deepEqual([res.status, res.text], [404, NOT_FOUND], `${method} ${path}`);
      }
    }
    for (const id of ['__proto__', 'constructor', 'toString', one.deviceId.toUpperCase()]) {
      const res = await api(app, 'DELETE', `device/${id}`, { token: one.token });
      assert.deepEqual([res.status, res.text], [404, NOT_FOUND], id);
    }
    // The same route under odd spellings of its path, and a query that changes nothing.
    for (const path of [`//api///reminders/./devices`, `/api%2Freminders/devices`, `${BASE}/%64evices`, `${BASE}/devices?x=/unlock`]) {
      assert.equal((await request(app, path, { headers: auth })).status, 200, path);
    }
    assert.equal(app.devices.snapshot().length, 1);
    assert.deepEqual(app.lines, []);
  });

  test('another method is 405 with Allow, HEAD and OPTIONS too, and no CORS header', async (t) => {
    const app = await start(t, { env: PROXY });
    const one = await device(app);
    // Changes on purpose in v1.8.1: the three routes of the schedules.
    const routes = { unlock: 'POST', devices: 'GET', 'device/0123456789abcdef': 'DELETE', topic: 'PUT', schedule: 'PUT', status: 'GET', test: 'POST' };
    for (const [route, allowed] of Object.entries(routes)) {
      for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
        if (method === allowed) continue;
        const res = await api(app, method, route, {
          token: one.token,
          headers: { Origin: 'https://other.example', 'Access-Control-Request-Method': allowed },
        });
        assert.deepEqual([res.status, res.headers.allow], [405, allowed], `${method} ${route}`);
        assert.equal(res.text, method === 'HEAD' ? '' : NOT_ALLOWED);
        assert.deepEqual(Object.keys(res.headers).filter((name) => name.startsWith('access-control')), []);
      }
    }
    assert.equal(app.devices.snapshot().length, 1);
    assert.deepEqual(app.lines, []);
  });
});

describe('not on', () => {
  const routes = [
    ['POST', 'unlock'],
    ['GET', 'devices'],
    ['DELETE', 'device/0123456789abcdef'],
    ['PUT', 'topic'],
    // Changes on purpose in v1.8.1.
    ['PUT', 'schedule'],
    ['GET', 'status'],
    ['POST', 'test'],
    ['OPTIONS', 'unlock'],
  ];
  const cases = [
    ['off', { MP_KEYS: '', CLIENT_IP_HEADER: 'not a header', TRUSTED_PROXY_CIDRS: 'nonsense' }, []],
    ['off', {}, []],
    ['misconfigured', { MP_KEYS: 'nonsense' }, ['mp-server: reminders misconfigured: MP_KEYS entry 1 is not label:sha256 or label:sha256:budget']],
    [
      'misconfigured',
      { MP_KEYS: KEYS, TRUSTED_PROXY_CIDRS: '10.0.0.0/8' },
      ['mp-server: reminders misconfigured: TRUSTED_PROXY_CIDRS is set but CLIENT_IP_HEADER is not'],
    ],
    // The first problem only.
    ['misconfigured', { MP_KEYS: 'x', CLIENT_IP_HEADER: 'a b' }, ['mp-server: reminders misconfigured: MP_KEYS entry 1 is not label:sha256 or label:sha256:budget']],
  ];

  test('state, handler and close are plain properties; every route is 404; close() may be called twice', async (t) => {
    for (const [state, env, lines] of cases) {
      const logged = [];
      const mounted = await mountReminders(env, { log: (line) => logged.push(line) });
      assert.deepEqual(Object.keys(mounted), ['state', 'handler', 'close']);
      for (const name of Object.keys(mounted)) assert.ok('value' in Object.getOwnPropertyDescriptor(mounted, name), name);
      assert.equal(mounted.state, state);
      assert.deepEqual(logged, lines);
      await mounted.close();
      await mounted.close();

      const app = await mountApp(env);
      t.after(app.close);
      assert.equal(app.devices, undefined);
      for (const [method, route] of routes) {
        assert.equal((await api(app, method, route)).status, 404, `${state}: ${method} ${route}`);
      }
      assert.equal(app.calls.length, 0);
      assert.deepEqual(app.lines, lines);
    }
  });

  // Changes on purpose in v1.8.1: a module that is on needs a folder for its file.
  test('on: plain properties too, and nothing is logged at mount', async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-api-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const logged = [];
    const mounted = await mountReminders({ MP_KEYS: KEYS, ...PROXY, DATA_DIR: dir, NTFY_SERVER: NOWHERE }, { log: (line) => logged.push(line) });
    assert.equal(mounted.state, 'on');
    assert.deepEqual(Object.keys(mounted), ['state', 'handler', 'close']);
    for (const name of Object.keys(mounted)) assert.ok('value' in Object.getOwnPropertyDescriptor(mounted, name), name);
    await mounted.close();
    await mounted.close();
    assert.deepEqual(logged, []);
  });
});
