// The feedback route (v1.9.1, item 4): server/lib/feedback-proxy.mjs, mounted with an object and served by a small server of
// this file's, with tests/helpers/fake-folio.js where Folio stands. The clock is injected where a limit or the hourly line
// matters, and the 8 s deadline is moved by node:test's timers; nothing here waits by the clock but the drip's own interval.
// The route in the real server is mounted by mp-server.mjs, whose tests are apart.

import assert from 'node:assert/strict';
import http from 'node:http';
import { after, afterEach, before, describe, mock, test } from 'node:test';
import { DEFAULT_URL, mountFeedback } from '../../server/lib/feedback-proxy.mjs';
import { startFakeFolio } from '../helpers/fake-folio.js';
import { VECTORS } from '../helpers/folio-validate.js';
import { rawRequest, request } from '../helpers/mpserver.js';
import { clock, openRequest } from './reminders.helpers.js';

const KEY = 'Kk0_-'.repeat(8);
const PROXY = { CLIENT_IP_HEADER: 'CF-Connecting-IP', TRUSTED_PROXY_CIDRS: '127.0.0.0/8' };
const HOUR = 3_600_000;
const MINUTE = 60_000;

const REPORT = { v: 1, kind: 'problem', text: 'CANARY text', steps: 'CANARY steps', email: 'canary@b.test', website: '', elapsed: 4.2, details: null };

/** Every line any mount of this file has printed, for the last test: no key, address or word of a report. */
const everyLine = [];

// Nothing is printed besides the lines of `log`.
const printed = [];
before(() => {
  for (const name of ['log', 'info', 'warn', 'error']) mock.method(console, name, (...args) => printed.push(args.join(' ')));
});
after(() => mock.restoreAll());
afterEach(() => assert.deepEqual(printed.splice(0), []));

/** A server that hands every request to the mounted handler, as the hook will. */
async function serve(t, mounted, { alter } = {}) {
  const errors = [];
  const server = http.createServer((req, res) => {
    alter?.(req);
    mounted.handler(req, res).catch((err) => {
      errors.push(err);
      res.writeHead(500);
      res.end();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    assert.deepEqual(errors, []);
  });
  return { port: server.address().port };
}

async function folio(t, options = { key: KEY }) {
  const fake = await startFakeFolio(options);
  t.after(fake.stop);
  return fake;
}

/** Mount with these settings; app.lines is what it has printed. */
async function start(t, env, { alter, ...options } = {}) {
  const lines = [];
  const mounted = mountFeedback(env, { log: (line) => (lines.push(line), everyLine.push(line)), ...options });
  const srv = await serve(t, mounted, { alter });
  return { ...srv, lines, mounted };
}

/** A route that is on, with a fake Folio behind it. */
async function on(t, { env = {}, ...options } = {}) {
  const fake = await folio(t);
  const app = await start(t, { FEEDBACK_PROXY_KEY: KEY, FEEDBACK_URL: fake.url, ...env }, options);
  return { app, fake };
}

let addresses = 0;
/** A new header address at every call. */
function nextIp() {
  addresses += 1;
  return `10.${(addresses >> 16) & 0xff}.${(addresses >> 8) & 0xff}.${addresses & 0xff}`;
}

/** POST a report (an object, or the body's text). */
function post(app, body = REPORT, { ip, headers = {} } = {}) {
  return request(app, '/api/feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(ip ? { 'CF-Connecting-IP': ip } : {}), ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const statusAndText = (res) => [res.status, res.text];
const headerNames = (seen) => seen.rawHeaders.filter((_, i) => i % 2 === 0).map((name) => name.toLowerCase()).sort();

const NOT_FOUND = [404, '{"error":"not found"}'];
const NOT_DELIVERED = [503, '{"error":"not delivered"}'];
const NO_ANSWER = [504, '{"error":"no answer"}'];

describe('off and misconfigured', () => {
  const KEY_REASON = 'FEEDBACK_PROXY_KEY is not 32 to 256 letters, digits, - or _';
  const NOT_HTTP = 'FEEDBACK_URL is not an http or https address';
  const EXTRAS = 'FEEDBACK_URL holds a user, password, query or fragment';
  const PATH = 'FEEDBACK_URL must end in /api/feedback/mp';

  test('off without a key: 404 for every method, and nothing else is looked at', async (t) => {
    for (const env of [{}, { FEEDBACK_PROXY_KEY: '' }, { FEEDBACK_URL: 'nonsense', TRUSTED_PROXY_CIDRS: 'nonsense', CLIENT_IP_HEADER: 'a b' }]) {
      const app = await start(t, env);
      assert.equal(app.mounted.state, 'off');
      for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS']) {
        const res = await request(app, '/api/feedback', { method, headers: { 'Content-Type': 'application/json' } });
        assert.equal(res.status, 404, method);
        if (method !== 'HEAD') assert.equal(res.text, NOT_FOUND[1]);
      }
      assert.deepEqual(statusAndText(await post(app)), NOT_FOUND);
      assert.deepEqual(app.lines, []);
    }
  });

  test('a key of 32 or of 256 characters turns it on, without a line', async (t) => {
    for (const key of ['a'.repeat(32), 'Z_-9'.repeat(64)]) {
      const app = await start(t, { FEEDBACK_PROXY_KEY: key });
      assert.deepEqual([app.mounted.state, app.lines], ['on', []]);
    }
  });

  test('each wrong setting is misconfigured: one line that names it and not its value, a 404, and nothing goes out', async (t) => {
    const fake = await folio(t);
    const rows = [
      ...['a'.repeat(31), 'a'.repeat(257), `${KEY} x`, `$${KEY}`, `${KEY}$`, `"${KEY}"`, `'${KEY}'`, `${KEY}#`, `${KEY}.`, ' '.repeat(32)].map(
        (key) => [{ FEEDBACK_PROXY_KEY: key }, KEY_REASON, key],
      ),
      ...['nonsense', 'folio:8080/api/feedback/mp', 'ftp://folio/api/feedback/mp', 'http://[::zz]/api/feedback/mp'].map((url) => [{ FEEDBACK_URL: url }, NOT_HTTP, url]),
      ...[
        `http://someone@127.0.0.1:${fake.port}/api/feedback/mp`,
        `http://:word@127.0.0.1:${fake.port}/api/feedback/mp`,
        `${fake.url}?a=1`,
        `${fake.url}?`,
        `${fake.url}#x`,
        `${fake.url}#`,
      ].map((url) => [{ FEEDBACK_URL: url }, EXTRAS, url]),
      ...[
        `${fake.origin}/api/feedback`,
        `${fake.url}/`,
        `${fake.origin}/`,
        fake.origin,
        `${fake.url}2`,
        `${fake.origin}/x/api/feedback/mp`,
        `${fake.origin}/API/feedback/mp`,
      ].map((url) => [{ FEEDBACK_URL: url }, PATH, url]),
      [{ TRUSTED_PROXY_CIDRS: '10.0.0.0/8' }, 'TRUSTED_PROXY_CIDRS is set but CLIENT_IP_HEADER is not', '10.0.0.0'],
      [{ CLIENT_IP_HEADER: 'X-Real-IP', TRUSTED_PROXY_CIDRS: '10.0.0.0/8,10.9.8.7' }, 'TRUSTED_PROXY_CIDRS entry 2 is not a network such as 172.18.0.0/16', '10.9.8.7'],
      [{ CLIENT_IP_HEADER: 'bad header' }, 'CLIENT_IP_HEADER is not a header name', 'bad header'],
    ];
    for (const [env, reason, value] of rows) {
      const app = await start(t, { FEEDBACK_PROXY_KEY: KEY, FEEDBACK_URL: fake.url, ...env });
      const what = JSON.stringify(env);
      assert.equal(app.mounted.state, 'misconfigured', what);
      assert.deepEqual(app.lines, [`mp-server: feedback misconfigured: ${reason}`], what);
      if (value.trim() !== '') assert.ok(!app.lines[0].includes(value), what);
      assert.deepEqual(statusAndText(await post(app)), NOT_FOUND, what);
      assert.equal((await request(app, '/api/feedback')).status, 404, what);
    }
    assert.equal(fake.requests.length, 0);
  });

  test('without FEEDBACK_URL (unset or empty) the report goes to the folio container', async (t) => {
    assert.equal(DEFAULT_URL, 'http://folio:8080/api/feedback/mp');
    for (const env of [{}, { FEEDBACK_URL: '' }]) {
      const urls = [];
      // The name is never looked up: the lookup fails at once.
      const noName = (url, options) => {
        urls.push(url.href);
        return http.request(url, { ...options, lookup: (host, o, done) => done(Object.assign(new Error('no such host'), { code: 'ENOTFOUND' })) });
      };
      const app = await start(t, { FEEDBACK_PROXY_KEY: KEY, ...env }, { request: noName });
      assert.deepEqual(statusAndText(await post(app)), NOT_DELIVERED);
      assert.deepEqual(urls, [DEFAULT_URL]);
      assert.deepEqual(app.lines, ['mp-server: feedback not delivered 1 times (last: ENOTFOUND)']);
    }
  });
});

describe('the refusals', () => {
  /** A request as raw bytes that declares a body of `length` bytes and sends none of it. */
  function declared(method, length, headers = {}) {
    const head = [`${method} /api/feedback HTTP/1.1`, 'Host: x', `Content-Length: ${length}`];
    for (const [name, value] of Object.entries({ 'Content-Type': 'application/json', ...headers })) head.push(`${name}: ${value}`);
    return `${head.join('\r\n')}\r\n\r\n`;
  }
  /** The status of an answer that came without the body being sent, and whether it closes the connection. */
  async function refused(app, payload) {
    const res = await rawRequest(app, payload);
    assert.ok(res.closed, `the connection stays open: ${res.raw}`);
    assert.match(res.raw, /\r\nConnection: close\r\n/i);
    assert.ok(!/access-control/i.test(res.raw), res.raw);
    return res;
  }

  test('405, 415 and 413 in this order, each with the body unread and the connection closed', async (t) => {
    const { app, fake } = await on(t);
    for (const method of ['GET', 'PUT', 'DELETE', 'OPTIONS']) {
      // Wrong in every way at once: the method is said first.
      const res = await refused(app, declared(method, 70_000, { 'Content-Type': 'text/plain' }));
      assert.equal(res.status, 405, method);
      assert.match(res.raw, /\r\nAllow: POST\r\n/);
      assert.ok(res.raw.endsWith('{"error":"method not allowed"}'));
    }
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data', 'application/jsonp', '']) {
      const res = await refused(app, declared('POST', 70_000, { 'Content-Type': type }));
      assert.equal(res.status, 415, type);
      assert.ok(res.raw.endsWith('{"error":"send application/json"}'));
    }
    const big = await refused(app, declared('POST', 65_537));
    assert.equal(big.status, 413);
    assert.ok(big.raw.endsWith('{"error":"too large"}'));
    assert.equal(fake.requests.length, 0);
    assert.deepEqual(app.lines, []);
  });

  test('a declared 413 is no try; then 429 with Retry-After, the body unread; a body of 65,536 bytes passes', async (t) => {
    const c = clock();
    const { app, fake } = await on(t, { now: c.now });
    for (let i = 0; i < 6; i += 1) assert.equal((await refused(app, declared('POST', 65_537))).status, 413);
    const whole = { ...REPORT, pad: '' };
    whole.pad = 'x'.repeat(65_536 - JSON.stringify(whole).length);
    assert.equal(JSON.stringify(whole).length, 65_536);
    for (let i = 0; i < 5; i += 1) assert.equal((await post(app, whole)).status, 201, String(i));
    const res = await refused(app, declared('POST', 100));
    assert.equal(res.status, 429);
    assert.match(res.raw, /\r\nRetry-After: 600\r\n/);
    assert.ok(res.raw.endsWith('{"error":"too many requests"}'));
    // The declared 413 comes before the limit.
    assert.equal((await refused(app, declared('POST', 65_537))).status, 413);
    assert.equal(fake.requests.length, 5);
    assert.deepEqual(app.lines, []);
  });

  test('413 while the body is read, at 65,537 bytes', async (t) => {
    const { app, fake } = await on(t);
    const part = 'x'.repeat(65_537);
    const res = await rawRequest(
      app,
      `POST /api/feedback HTTP/1.1\r\nHost: x\r\nConnection: close\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n${part.length.toString(16)}\r\n${part}\r\n0\r\n\r\n`,
    );
    assert.equal(res.status, 413);
    assert.match(res.raw, /\r\nConnection: close\r\n/i);
    assert.equal(fake.requests.length, 0);
  });

  test('400 for a body that is no report, one that is not JSON and one that validate() can\'t read', async (t) => {
    const { app, fake } = await on(t, { env: PROXY });
    for (const [body, error] of [
      ['', 'not-a-report'],
      ['{"kind":', 'not-a-report'],
      ['1', 'not-a-report'],
      ['{"kind":"problem","text":"t","elapsed":{"toString":1,"valueOf":1}}', 'not-a-report'],
    ]) {
      const res = await post(app, body, { ip: nextIp() });
      assert.deepEqual(statusAndText(res), [400, JSON.stringify({ error })], body);
    }
    assert.equal(fake.requests.length, 0);
    assert.deepEqual(app.lines, []);
  });

  test('who() is asked first, whatever the answer: an ignored forwarding header is counted on a GET', async (t) => {
    const { app } = await on(t, { env: { CLIENT_IP_HEADER: 'CF-Connecting-IP', TRUSTED_PROXY_CIDRS: '10.0.0.0/8' } });
    const res = await request(app, '/api/feedback', { headers: { 'CF-Connecting-IP': '198.51.100.7' } });
    assert.equal(res.status, 405);
    assert.deepEqual(app.lines, ['mp-server: forwarding header ignored 1 times: check TRUSTED_PROXY_CIDRS']);
  });

  test('the visitor who leaves in the middle of a body: nothing is forwarded and nothing is logged', async (t) => {
    const { app, fake } = await on(t);
    const open = await openRequest(app, { path: '/api/feedback', headers: { 'Content-Type': 'application/json', 'Content-Length': '500' } });
    open.send('{"kind":');
    open.destroy();
    assert.equal((await post(app)).status, 201);
    assert.equal(fake.requests.length, 1);
    assert.deepEqual(app.lines, []);
  });
});

describe('what goes to Folio', () => {
  test('the shared rows through the route: a report is forwarded as validate() gives it, a drop and an error are not', async (t) => {
    const { app, fake } = await on(t, { env: PROXY });
    assert.equal(VECTORS.length, 16);
    for (const { name, input, expected } of VECTORS) {
      const before = fake.requests.length;
      const res = await post(app, JSON.stringify(input), { ip: nextIp() });
      if (expected.report) {
        assert.equal(res.status, 201, name);
        assert.match(res.text, /^\{"ok":true,"id":"fake-[0-9]+"\}$/, name);
        assert.equal(fake.requests.length, before + 1, name);
        const sent = { v: 1, ...expected.report, website: '', elapsed: input.elapsed, app: 'mp' };
        assert.equal(fake.requests.at(-1).body, JSON.stringify(sent), name);
      } else {
        const answer = expected.drop ? [201, '{"ok":true}'] : [400, JSON.stringify(expected)];
        assert.deepEqual(statusAndText(res), answer, name);
        assert.equal(fake.requests.length, before, name);
      }
    }
    assert.deepEqual(app.lines, []);
  });

  test('dropped here: a filled-in hidden field and a send within 3 seconds are a 201 without an id, and nothing goes out', async (t) => {
    const { app, fake } = await on(t);
    for (const change of [{ website: 'filled' }, { elapsed: 2.9 }, { elapsed: undefined }]) {
      assert.deepEqual(statusAndText(await post(app, { ...REPORT, ...change })), [201, '{"ok":true}'], JSON.stringify(change));
    }
    assert.equal(fake.requests.length, 0);
    assert.deepEqual(app.lines, []);
  });

  test('the request is built from nothing: its headers and its body are exactly these, whatever the visitor sent', async (t) => {
    const { app, fake } = await on(t, { env: PROXY });
    const body = {
      v: 9,
      kind: 'problem',
      text: ' It broke. ',
      steps: 'Click.',
      email: 'a@b.test',
      website: '  ',
      elapsed: '7.5',
      details: { build: '1.9.1', extra: 'gone' },
      app: 'folio',
      id: 'mine',
      at: '2000-01-01',
      done: 'yes',
    };
    const res = await post(app, body, {
      ip: '198.51.100.7',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        Cookie: 'session=CANARY',
        Authorization: 'Bearer CANARY',
        Forwarded: 'for=203.0.113.9',
        'X-Forwarded-For': '203.0.113.9',
        'X-MP-Proxy-Key': 'wrong',
        'X-MP-Client-Address': '203.0.113.9',
        'X-MP-Other': 'CANARY',
        'User-Agent': 'CANARY agent',
        Referer: 'http://CANARY.test/',
        Origin: 'http://CANARY.test',
      },
    });
    assert.equal(res.status, 201);
    const [seen, ...more] = fake.requests;
    assert.equal(more.length, 0);
    assert.deepEqual([seen.method, seen.path], ['POST', '/api/feedback/mp']);
    const sent =
      '{"v":1,"kind":"problem","text":"It broke.","steps":"Click.","email":"a@b.test","details":{"build":"1.9.1","errors":[]},"website":"","elapsed":7.5,"app":"mp"}';
    assert.equal(seen.body, sent);
    assert.deepEqual(headerNames(seen), ['connection', 'content-length', 'content-type', 'host', 'x-mp-client-address', 'x-mp-proxy-key']);
    assert.deepEqual(
      { ...seen.headers },
      {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(sent)),
        'x-mp-proxy-key': KEY,
        'x-mp-client-address': '198.51.100.7',
        host: `127.0.0.1:${fake.port}`,
        connection: 'close',
      },
    );
    assert.deepEqual(app.lines, []);
  });

  test('elapsed is a number of at most 86,400', async (t) => {
    const { app, fake } = await on(t, { env: PROXY });
    for (const [given, sent] of [['1e999', 86_400], ['86401', 86_400], ['86400', 86_400], ['"12"', 12], ['[5]', 5]]) {
      await post(app, `{"kind":"idea","text":"t","elapsed":${given}}`, { ip: nextIp() });
      assert.equal(JSON.parse(fake.requests.at(-1).body).elapsed, sent, given);
    }
  });

  test("the address: one plain IPv4 or IPv6 address, the latter without its /64; none for 'unknown'", async (t) => {
    const unknown = (req) => {
      if (req.headers['x-test-no-peer']) Object.defineProperty(req.socket, 'remoteAddress', { configurable: true, value: undefined });
    };
    const { app, fake } = await on(t, { env: PROXY, alter: unknown });
    for (const [given, counted] of [
      ['198.51.100.7', '198.51.100.7'],
      ['::ffff:198.51.100.7', '198.51.100.7'],
      ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::'],
      ['2001:DB8::1', '2001:db8:0:0::'],
      ['junk, 198.51.100.7', '127.0.0.1'],
    ]) {
      await post(app, REPORT, { ip: given });
      assert.equal(fake.requests.at(-1).headers['x-mp-client-address'], counted, given);
    }
    const res = await post(app, REPORT, { headers: { 'X-Test-No-Peer': '1' } });
    assert.equal(res.status, 201);
    assert.ok(!('x-mp-client-address' in fake.requests.at(-1).headers));
    assert.equal(fake.requests.at(-1).headers['x-mp-proxy-key'], KEY);
  });

  test('the header is believed only from a trusted network', async (t) => {
    const { app, fake } = await on(t, { env: { CLIENT_IP_HEADER: 'CF-Connecting-IP', TRUSTED_PROXY_CIDRS: '10.0.0.0/8' } });
    await post(app, REPORT, { ip: '198.51.100.7' });
    assert.equal(fake.requests.at(-1).headers['x-mp-client-address'], '127.0.0.1');
    assert.equal(app.lines.length, 1);
  });

  test('an https address is spoken TLS to', async (t) => {
    const fake = await folio(t);
    const app = await start(t, { FEEDBACK_PROXY_KEY: KEY, FEEDBACK_URL: fake.url.replace('http:', 'https:') });
    assert.deepEqual(statusAndText(await post(app)), NOT_DELIVERED);
    assert.equal(fake.requests.length, 0);
    assert.equal(app.lines.length, 1);
    assert.ok(!app.lines[0].includes('ERR_INVALID_PROTOCOL'), app.lines[0]);
  });
});

describe('the limits', () => {
  const dropped = { ...REPORT, elapsed: 1 };

  test('per address 5 in 10 minutes and 20 a day, dropped and refused bodies counted', async (t) => {
    const c = clock();
    const { app, fake } = await on(t, { env: PROXY, now: c.now });
    const from = (body) => post(app, body, { ip: '198.51.100.7' });
    for (let round = 0; round < 4; round += 1) {
      for (const body of [REPORT, dropped, 'junk', REPORT, dropped]) assert.notEqual((await from(body)).status, 429, `round ${round}`);
      const res = await from(REPORT);
      // The sixth in ten minutes; after the twentieth of the day, the day's limit says how long.
      assert.deepEqual([res.status, res.headers['retry-after']], [429, round < 3 ? '600' : String(86_400 - 3 * 600)], `round ${round}`);
      assert.equal((await post(app, REPORT, { ip: nextIp() })).status, 201, 'another address has its own');
      c.t += 10 * MINUTE;
    }
    const res = await from(REPORT);
    assert.deepEqual([res.status, res.headers['retry-after']], [429, String(86_400 - 4 * 600)]);
    c.t += 24 * HOUR - 40 * MINUTE;
    assert.equal((await from(REPORT)).status, 201);
    // A refused try was forwarded nowhere: 4 rounds of 2 reports, 4 others and the last one.
    assert.equal(fake.requests.length, 13);
    assert.deepEqual(app.lines, []);
  });

  test('an IPv6 address counts by its /64', async (t) => {
    const { app } = await on(t, { env: PROXY });
    for (let i = 1; i <= 5; i += 1) assert.equal((await post(app, dropped, { ip: `2001:db8:1:2::${i}` })).status, 201);
    assert.equal((await post(app, dropped, { ip: '2001:db8:1:2:ffff::1' })).status, 429);
    assert.equal((await post(app, dropped, { ip: '2001:db8:1:3::1' })).status, 201);
  });

  test('100 an hour in all, and a try that one limit refuses is counted in none', async (t) => {
    const c = clock();
    const { app } = await on(t, { env: PROXY, now: c.now });
    for (let i = 0; i < 5; i += 1) await post(app, dropped, { ip: '198.51.100.7' });
    // Refused by the address's limit: these fill no one's hour.
    for (let i = 0; i < 100; i += 1) assert.equal((await post(app, dropped, { ip: '198.51.100.7' })).status, 429);
    for (let i = 5; i < 100; i += 1) assert.equal((await post(app, dropped, { ip: nextIp() })).status, 201, String(i));
    const res = await post(app, dropped, { ip: nextIp() });
    assert.deepEqual([res.status, res.headers['retry-after']], [429, '3600']);
    c.t += HOUR;
    assert.equal((await post(app, dropped, { ip: nextIp() })).status, 201);
  });

  test('a try is counted before its body is read: five stalled bodies fill the limit', async (t) => {
    const { app } = await on(t);
    const open = [];
    for (let i = 0; i < 5; i += 1) {
      open.push(await openRequest(app, { path: '/api/feedback', headers: { 'Content-Type': 'application/json', 'Content-Length': '500' } }));
    }
    const res = await post(app, dropped);
    for (const stalled of open) stalled.destroy();
    assert.equal(res.status, 429);
  });
});

describe('the answer', () => {
  const RETRY = [
    ['30', '30'],
    ['1', '1'],
    ['86400', '86400'],
    ['0', undefined],
    ['86401', undefined],
    ['-5', undefined],
    ['1.5', undefined],
    ['soon', undefined],
    ['Sun, 27 Dec 2026 18:00:00 GMT', undefined],
    [undefined, undefined],
  ];
  const LEAKS = { 'X-Folio': 'CANARY', 'Set-Cookie': 'a=b', 'Access-Control-Allow-Origin': '*' };

  /** No header of Folio's came back. */
  function ownHeaders(res) {
    for (const name of Object.keys(LEAKS)) assert.equal(res.headers[name.toLowerCase()], undefined, name);
  }

  test("Folio's 201 with an id is a 201 with that id, and nothing else of Folio's", async (t) => {
    const { app, fake } = await on(t);
    for (const id of ['abc-123_X', 'i'.repeat(40)]) {
      fake.behaviour = { status: 201, body: { ok: false, id, more: 'CANARY' }, headers: LEAKS };
      const res = await post(app);
      assert.deepEqual(statusAndText(res), [201, JSON.stringify({ ok: true, id })]);
      assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
      ownHeaders(res);
    }
    assert.deepEqual(app.lines, []);
  });

  test("a 201 without an id of its own is a 503, and so is an answer over 4,096 bytes", async (t) => {
    const { app, fake } = await on(t, { env: PROXY });
    for (const behaviour of [
      { noId: true },
      { status: 201, body: { ok: true, id: 'i'.repeat(41) } },
      { status: 201, body: { ok: true, id: 'a b' } },
      { status: 201, body: { ok: true, id: '' } },
      { status: 201, body: { ok: true, id: 7 } },
      { status: 201, body: 'not json' },
      { status: 201, body: '[{"id":"x"}]' },
      { long: 4097 },
      { long: 1_000_000 },
    ]) {
      fake.behaviour = behaviour;
      assert.deepEqual(statusAndText(await post(app, REPORT, { ip: nextIp() })), NOT_DELIVERED, JSON.stringify(behaviour));
    }
    assert.deepEqual(app.lines, ['mp-server: feedback not delivered 1 times (last: no id)']);
    fake.behaviour = { long: 4096 };
    assert.deepEqual(statusAndText(await post(app, REPORT, { ip: nextIp() })), [201, '{"ok":true,"id":"fake-long"}']);
  });

  test('400, 413, 429 and 503 keep their status; 429 and 503 a sane Retry-After', async (t) => {
    const words = { 400: 'not accepted', 413: 'too large', 429: 'too many requests', 503: 'not delivered' };
    for (const status of [400, 413, 429, 503]) {
      const { app, fake } = await on(t, { env: PROXY });
      for (const [given, passed] of RETRY) {
        fake.behaviour = { status, body: { error: 'CANARY' }, headers: { ...LEAKS, ...(given === undefined ? {} : { 'Retry-After': given }) } };
        const res = await post(app, REPORT, { ip: nextIp() });
        assert.deepEqual(statusAndText(res), [status, JSON.stringify({ error: words[status] })], `${status} ${given}`);
        assert.equal(res.headers['retry-after'], status === 429 || status === 503 ? passed : undefined, `${status} ${given}`);
        ownHeaders(res);
      }
      assert.deepEqual(app.lines, [`mp-server: feedback not delivered 1 times (last: ${status})`]);
    }
  });

  test('a 403, a 404 and every other status are a 503', async (t) => {
    for (const status of [200, 202, 204, 301, 401, 403, 404, 405, 408, 415, 500, 502, 504]) {
      const { app, fake } = await on(t);
      fake.behaviour = { status, body: { ok: true, id: 'x' }, headers: { ...LEAKS, 'Retry-After': '30' } };
      const res = await post(app);
      assert.deepEqual(statusAndText(res), NOT_DELIVERED, String(status));
      assert.equal(res.headers['retry-after'], undefined);
      ownHeaders(res);
      assert.deepEqual(app.lines, [`mp-server: feedback not delivered 1 times (last: ${status})`]);
    }
  });

  test('a key that Folio does not hold: its 403 is a 503, and the line says 403', async (t) => {
    const fake = await folio(t, { key: 'b'.repeat(32) });
    const app = await start(t, { FEEDBACK_PROXY_KEY: KEY, FEEDBACK_URL: fake.url });
    assert.deepEqual(statusAndText(await post(app)), NOT_DELIVERED);
    assert.equal(fake.reports.length, 0);
    assert.deepEqual(app.lines, ['mp-server: feedback not delivered 1 times (last: 403)']);
  });

  test('a redirect is not followed', async (t) => {
    const { app, fake } = await on(t);
    fake.behaviour = { redirect: fake.url };
    assert.deepEqual(statusAndText(await post(app)), NOT_DELIVERED);
    assert.equal(fake.requests.length, 1);
    assert.deepEqual(app.lines, ['mp-server: feedback not delivered 1 times (last: 302)']);
  });

  test('nothing listening is a 503; a connection cut after the report went out is a 504', async (t) => {
    const gone = await startFakeFolio({ key: KEY });
    await gone.stop();
    const app = await start(t, { FEEDBACK_PROXY_KEY: KEY, FEEDBACK_URL: gone.url });
    assert.deepEqual(statusAndText(await post(app)), NOT_DELIVERED);
    assert.deepEqual(app.lines, ['mp-server: feedback not delivered 1 times (last: ECONNREFUSED)']);

    for (const cut of [true, 'answer']) {
      const { app: other, fake } = await on(t);
      fake.behaviour = { cut };
      assert.deepEqual(statusAndText(await post(other)), NO_ANSWER, String(cut));
      assert.equal(fake.requests.length, 1, 'one request, no retry');
      assert.deepEqual(other.lines, ['mp-server: feedback not delivered 1 times (last: ECONNRESET)'], String(cut));
    }
  });

  for (const [name, behaviour] of [
    ['silence', { silent: true }],
    ['an answer that drips', { drip: 5 }],
  ]) {
    test(`${name} ends at 8 seconds, as a 504`, async (t) => {
      mock.timers.enable({ apis: ['setTimeout'] });
      t.after(() => mock.timers.reset());
      const { app, fake } = await on(t);
      fake.behaviour = behaviour;
      // setInterval is not mocked: the only real time this file waits.
      const later = (ms) => new Promise((resolve) => {
        const timer = setInterval(() => {
          clearInterval(timer);
          resolve('nothing yet');
        }, ms);
      });
      const arrived = fake.received();
      let answered = null;
      const answer = post(app).then((res) => (answered = res));
      await arrived;
      if (behaviour.drip) while (fake.drips < 3) await later(5);
      mock.timers.tick(7999);
      await later(50);
      assert.equal(answered, null, 'answered before 8 s');
      mock.timers.tick(1);
      const res = await Promise.race([answer, later(3000)]);
      assert.deepEqual(res === 'nothing yet' ? res : statusAndText(res), NO_ANSWER);
      assert.deepEqual(app.lines, ['mp-server: feedback not delivered 1 times (last: timeout)']);
    });
  }

  test('the visitor who leaves while Folio is asked: the report still goes, and nothing breaks', async (t) => {
    let release;
    let left;
    const gone = new Promise((resolve) => (left = resolve));
    const { app, fake } = await on(t, { alter: (req) => req.socket.once('close', left) });
    fake.behaviour = { hold: new Promise((resolve) => (release = resolve)) };
    const arrived = fake.received();
    const body = JSON.stringify(REPORT);
    const open = await openRequest(app, { path: '/api/feedback', headers: { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(body)) } });
    open.send(body);
    const seen = await arrived;
    open.destroy();
    await gone;
    assert.equal(seen.socket.destroyed, false, 'the request to Folio was dropped with the visitor');
    release();
    fake.behaviour = null;
    assert.equal((await post(app)).status, 201);
    assert.equal(fake.reports.length, 2);
    assert.deepEqual(app.lines, []);
  });
});

describe('the log', () => {
  test('"not delivered": the first at once, then at most one an hour, with the count', async (t) => {
    const c = clock();
    const { app, fake } = await on(t, { env: PROXY, now: c.now });
    const fail = async (status) => {
      fake.behaviour = { status };
      await post(app, REPORT, { ip: nextIp() });
    };
    await fail(500);
    await fail(500);
    c.t += HOUR - 1;
    await fail(403);
    assert.deepEqual(app.lines, ['mp-server: feedback not delivered 1 times (last: 500)']);
    c.t += 1;
    await fail(404);
    assert.deepEqual(app.lines.slice(1), ['mp-server: feedback not delivered 4 times (last: 404)']);
    fake.behaviour = null;
    c.t += HOUR;
    assert.equal((await post(app, REPORT, { ip: nextIp() })).status, 201);
    assert.equal(app.lines.length, 2);
    // A clock set back doesn't silence it.
    c.t -= 3 * HOUR;
    await fail(500);
    assert.deepEqual(app.lines.slice(2), ['mp-server: feedback not delivered 5 times (last: 500)']);
  });

  test('no line of this file holds the key, an address or a word of a report', () => {
    const all = everyLine.join('\n');
    assert.ok(everyLine.length > 30, `only ${everyLine.length} lines: the tests above did not run`);
    for (const secret of [KEY, 'CANARY', 'canary', '127.0.0.1', '198.51.100.7', 'http://', '/api/']) {
      // The one reason that names the path the address must have.
      const lines = all.replaceAll('FEEDBACK_URL must end in /api/feedback/mp', '');
      assert.ok(!lines.includes(secret), secret);
    }
  });
});
