// The reminder server as it is deployed (v1.8.0): the checkout's own server/mp-server.mjs as a child process. Off and
// misconfigured, what check-host says, the key tool, a client that leaves, and everything the process prints.
//
// Nothing here waits by the clock: output is read after the child has closed, so all of it is there.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { runChecks } from '../../tools/check-host.mjs';
import { REPO_ROOT, rawRequest, request, runServer, startServer } from '../helpers/mpserver.js';
import { NOWHERE, TOPIC, cleanEnv, makeKey, openRequest, unlock } from './reminders.helpers.js';

const A = makeKey('phone');
const B = makeKey('laptop');
const C = makeKey('filler');
const BASE = '/api/reminders';
const HEADER = 'CF-Connecting-IP';
const sha256 = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

// The folder of every DATA_DIR here. `neverMade` is what a server that is off is given: it neither reads nor makes it.
let tmp;
let neverMade;
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-reminders-'));
  neverMade = path.join(tmp, 'never-made');
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** A new DATA_DIR, for a server that is on (changes on purpose in v1.8.1: it needs one). */
const dataFolder = () => fs.mkdtempSync(path.join(tmp, 'data-'));

/**
 * A server with `env` and none of the shell's reminder settings; NTFY_SERVER is nowhere unless `env` gives one. finish()
 * stops it and resolves once its output is in.
 */
async function start(t, env) {
  const srv = await startServer({ env: cleanEnv({ NTFY_SERVER: NOWHERE, ...env }) });
  const closed = new Promise((resolve) => srv.child.once('close', resolve));
  t.after(srv.stop);
  srv.finish = async () => {
    srv.child.kill('SIGTERM');
    await closed;
  };
  return srv;
}

/** Everything a production server prints from start to SIGTERM. Windows ends a child without running its handlers. */
function startLines(srv) {
  assert.equal(path.resolve(srv.root), REPO_ROOT);
  const lines = ['mp-server (production mode)', `root: ${srv.root}`, `port: ${srv.port}`, `url: http://127.0.0.1:${srv.port}/`];
  if (process.platform !== 'win32') lines.push('mp-server: stopped');
  return `${lines.join('\n')}\n`;
}

const health = async (srv) => (await request(srv, '/api/health')).text;

describe('off', () => {
  const nonsense = {
    CLIENT_IP_HEADER: 'not a header',
    TRUSTED_PROXY_CIDRS: 'nonsense',
    PUBLIC_URL: 'nonsense',
    NTFY_SERVER: 'nonsense',
    NTFY_TOKEN: 'nonsense',
    NTFY_DAILY_BUDGET: 'x',
    KEY_DAILY_BUDGET: '-1',
    DEVICE_DAILY_BUDGET: 'x',
  };
  for (const [name, keys] of [
    ['absent', {}],
    ['empty', { MP_KEYS: '' }],
  ]) {
    test(`MP_KEYS ${name}: every route and method is 404, health says off, nothing on stderr`, async (t) => {
      const srv = await start(t, { ...nonsense, DATA_DIR: neverMade, ...keys });
      for (const route of ['', '/unlock', '/devices', '/device/0123456789abcdef', '/topic']) {
        for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
          const res = await request(srv, `${BASE}${route}`, { method });
          assert.equal(res.status, 404, `${method} ${route}`);
        }
      }
      assert.equal((await unlock(srv, A.key)).status, 404);
      assert.equal(await health(srv), '{"ok":true,"reminders":"off"}');
      assert.equal((await request(srv, '/')).status, 200);
      await srv.finish();
      assert.equal(srv.stderr(), '');
      assert.equal(srv.output(), startLines(srv));
      assert.equal(fs.existsSync(neverMade), false);
    });
  }
});

describe('misconfigured: the site runs, reminders are off, one line says why', () => {
  const notShaped = (n) => `MP_KEYS entry ${n} is not label:sha256 or label:sha256:budget`;
  const notNetwork = (n) => `TRUSTED_PROXY_CIDRS entry ${n} is not a network such as 172.18.0.0/16`;
  const rawKey = `RAWKEYMARK${'q'.repeat(33)}`;
  const badLabel = `BADLABELMARK${'z'.repeat(40)}`;
  const proxy = (networks) => ({ MP_KEYS: A.entry, CLIENT_IP_HEADER: HEADER, TRUSTED_PROXY_CIDRS: networks });
  const rows = [
    ['a raw key for the hash', { MP_KEYS: `phone:${rawKey}` }, notShaped(1), 'RAWKEYMARK'],
    ['a raw key alone', { MP_KEYS: `${A.entry},${rawKey}` }, notShaped(2), 'RAWKEYMARK'],
    ['a bad label', { MP_KEYS: `${badLabel}:${A.hash}` }, notShaped(1), 'BADLABELMARK'],
    ['a comma at the end', { MP_KEYS: `${A.entry},` }, notShaped(2)],
    ['a budget of 0', { MP_KEYS: `${A.entry}:0` }, notShaped(1)],
    ['a repeated label', { MP_KEYS: `${A.entry},phone:${B.hash}` }, 'MP_KEYS entry 2 repeats a label or a key'],
    ['a repeated key', { MP_KEYS: `${A.entry},${B.entry},tablet:${A.hash}` }, 'MP_KEYS entry 3 repeats a label or a key'],
    ['a bad header name', { MP_KEYS: A.entry, CLIENT_IP_HEADER: 'HEADERMARK HEADERMARK' }, 'CLIENT_IP_HEADER is not a header name', 'HEADERMARK'],
    ['a bad network', proxy('NETWORKMARKNETWORKMARK/8'), notNetwork(1), 'NETWORKMARK'],
    ['a second network without a slash', proxy('127.0.0.0/8,10.0.0.0'), notNetwork(2)],
    ['0.0.0.0/0', proxy('0.0.0.0/0'), notNetwork(1)],
    ['::/0', proxy('::/0'), notNetwork(1)],
    ['networks without a header', { MP_KEYS: A.entry, TRUSTED_PROXY_CIDRS: '172.18.0.0/16' }, 'TRUSTED_PROXY_CIDRS is set but CLIENT_IP_HEADER is not'],
  ];
  for (const [name, env, reason, mark] of rows) {
    test(name, async (t) => {
      const srv = await start(t, env);
      assert.equal((await request(srv, '/')).status, 200);
      assert.equal(await health(srv), '{"ok":true,"reminders":"misconfigured"}');
      assert.equal((await unlock(srv, A.key)).status, 404);
      await srv.finish();
      assert.equal(srv.stderr(), `mp-server: reminders misconfigured: ${reason}\n`);
      if (mark) assert.ok(!`${srv.output()}${srv.stderr()}`.includes(mark));
    });
  }
});

describe('check-host with the real module', () => {
  const healthCheck = (srv) => runChecks({ mode: 'origin', base: srv.url, repo: REPO_ROOT, ids: ['health'] });

  test('a valid MP_KEYS passes its health check', async (t) => {
    const srv = await start(t, { MP_KEYS: A.entry, DATA_DIR: dataFolder() });
    assert.deepEqual(await healthCheck(srv), [{ id: 'health', ok: true, detail: 'ok, reminders on' }]);
  });

  test('a malformed one fails it', async (t) => {
    const srv = await start(t, { MP_KEYS: 'phone' });
    const [result, ...more] = await healthCheck(srv);
    assert.equal(more.length, 0);
    assert.equal(result.ok, false);
    assert.match(result.detail, /^reminders: misconfigured /);
  });
});

describe('the key tool', () => {
  const usage = 'usage: node server/mp-server.mjs --new-key <label> (a label is 1 to 32 letters, digits, "_" or "-", and starts with a letter or digit)\n';
  const tool = (...args) => runServer({ args, env: cleanEnv() });

  /** Run it for `label` and check all of stdout. */
  async function newKey(label) {
    const { code, stdout, stderr } = await tool('--new-key', label);
    assert.deepEqual([code, stderr], [0, '']);
    const key = stdout.split('\n')[1];
    assert.match(key, /^[A-Za-z0-9_-]{43}$/);
    const entry = `${label}:${sha256(key)}`;
    assert.equal(
      stdout,
      `Access key for "${label}" (shown only now, so save it):\n${key}\nAdd this entry to MP_KEYS (entries are separated by commas):\n${entry}\n`,
    );
    return { key, entry };
  }

  test('four lines, no start line, the hash of the key; two runs differ', async () => {
    const one = await newKey('phone');
    const two = await newKey('phone');
    assert.notEqual(one.key, two.key);
  });

  test('a bad label or an argument: 2 and one usage line that repeats neither', async () => {
    const pasted = makeKey().key;
    for (const [args, mark] of [
      [['--new-key', 'LABELMARK'.repeat(4)], 'LABELMARK'],
      [['--new-key', 'LABELMARK bad'], 'LABELMARK'],
      [['--new-key', '-LABELMARK'], 'LABELMARK'],
      [['--new-key', pasted], pasted.slice(0, 8)],
      [['--new-key', 'phone', 'ARGMARK'], 'ARGMARK'],
      [['--new-key=phone', 'ARGMARK'], 'ARGMARK'],
      [['--new-key', 'phone', '--port', '0'], '--port'],
    ]) {
      const { code, stdout, stderr } = await tool(...args);
      assert.deepEqual([code, stdout, stderr], [2, '', usage], JSON.stringify(args));
      assert.ok(!stderr.includes(mark));
    }
  });

  test('round trip: its entry in MP_KEYS, its key unlocks', async (t) => {
    const { key, entry } = await newKey('tablet');
    const srv = await start(t, { MP_KEYS: entry, DATA_DIR: dataFolder() });
    assert.equal(await health(srv), '{"ok":true,"reminders":"on"}');
    const res = await unlock(srv, key);
    assert.equal(res.status, 200);
    const { token } = JSON.parse(res.text);
    assert.equal((await request(srv, `${BASE}/devices`, { headers: { Authorization: `Bearer ${token}` } })).status, 200);
  });
});

describe('a client that leaves', () => {
  test('mid-body, at unlock and at PUT topic: the server answers the next request and says nothing', async (t) => {
    const srv = await start(t, { MP_KEYS: A.entry, DATA_DIR: dataFolder() });
    const leave = async (method, route, body, headers = {}) => {
      const open = await openRequest(srv, {
        method,
        path: `${BASE}/${route}`,
        headers: { 'Content-Type': 'application/json', 'Content-Length': body.length + 1, ...headers },
      });
      open.send(body);
      open.destroy();
    };
    await leave('POST', 'unlock', JSON.stringify({ key: A.key, topic: TOPIC }));
    const res = await unlock(srv, A.key);
    assert.equal(res.status, 200);
    const { token } = JSON.parse(res.text);
    const auth = { Authorization: `Bearer ${token}` };
    await leave('PUT', 'topic', JSON.stringify({ topic: TOPIC }), auth);
    const listed = await request(srv, `${BASE}/devices`, { headers: auth });
    assert.equal(listed.status, 200);
    assert.equal(JSON.parse(listed.text).devices.length, 1, 'the client that left made no device');
    assert.equal(await health(srv), '{"ok":true,"reminders":"on"}');
    await srv.finish();
    assert.equal(srv.stderr(), '');
    assert.equal(srv.output(), startLines(srv));
  });
});

describe('the log', () => {
  const CLIENT = '203.0.113.77';
  // A second client for the ten devices of one key: its own address in the header, and its own loopback address for a
  // server that ignores the header. macOS has only 127.0.0.1.
  const OTHER = '198.51.100.23';
  const OTHER_PEER = '127.0.0.2';

  /** One request, from `from` (a local address) when given. */
  function ask(srv, method, route, { headers = {}, body, from } = {}) {
    return new Promise((resolve, reject) => {
      const length = body === undefined ? {} : { 'Content-Length': String(Buffer.byteLength(body)) };
      const req = http.request(
        { host: '127.0.0.1', port: srv.port, path: `${BASE}/${route}`, method, headers: { ...length, ...headers }, agent: false, localAddress: from },
        (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => (text += chunk));
          res.on('end', () => resolve({ status: res.statusCode, text }));
        },
      );
      req.on('error', reject);
      req.end(body);
    });
  }

  /** A request whose body comes in one chunk longer than the cap. */
  function tooLong(method, route, headers) {
    const head = [`${method} ${BASE}/${route} HTTP/1.1`, 'Host: x', 'Transfer-Encoding: chunked', 'Content-Type: application/json'];
    for (const [name, value] of Object.entries(headers)) head.push(`${name}: ${value}`);
    return `${head.join('\r\n')}\r\n\r\n1001\r\n${'x'.repeat(4097)}\r\n0\r\n\r\n`;
  }

  /** Every route and every refusal. Returns what no output may hold. */
  async function everything(srv, { headerTrusted }) {
    const json = { 'Content-Type': 'application/json' };
    const client = { [HEADER]: CLIENT };
    const topics = ['SENTTOPIC-phone-000000', 'SENTTOPIC-laptop-00000', 'SENTTOPIC-filler-00000', 'SENTTOPIC-changed-0000', 'SENTTOPIC not a topic'];
    const wrongKey = makeKey().key;
    const wrongToken = makeKey().key;
    const secrets = [...topics, wrongKey, wrongToken, CLIENT, OTHER, OTHER_PEER];
    for (const { key, hash } of [A, B, C]) secrets.push(key, hash);

    const expect = async (status, method, route, options) => {
      const res = await ask(srv, method, route, options);
      assert.equal(res.status, status, `${method} ${route}: ${res.text}`);
      return res;
    };
    const tryUnlock = (status, key, topic, options = {}) =>
      expect(status, 'POST', 'unlock', { headers: { ...json, ...client }, body: JSON.stringify({ key, topic }), ...options });
    const device = (res) => {
      const { deviceId, token } = JSON.parse(res.text);
      secrets.push(deviceId, token, sha256(token));
      return { id: deviceId, auth: { ...client, Authorization: `Bearer ${token}` } };
    };
    const raw = async (status, method, route, headers) => {
      const res = await rawRequest(srv, tooLong(method, route, headers));
      assert.equal(res.status, status, `chunked ${method} ${route}`);
    };

    // Ten devices of one key, from the second client: its unlock tries are its own.
    const full = headerTrusted || process.platform !== 'darwin';
    if (full) {
      for (let i = 0; i < 10; i += 1) {
        const from = headerTrusted ? undefined : OTHER_PEER;
        device(await tryUnlock(200, C.key, topics[2], { headers: { ...json, [HEADER]: OTHER }, from }));
      }
    }

    // Ten unlock tries of the client, then the limit.
    const phone = device(await tryUnlock(200, A.key, topics[0])); // 1
    const laptop = device(await tryUnlock(200, B.key, topics[1])); // 2
    await tryUnlock(403, wrongKey, topics[0]); // 3
    await tryUnlock(403, A.key, topics[4]); // 4
    await expect(403, 'POST', 'unlock', { headers: { ...json, ...client }, body: A.key }); // 5
    if (full) await tryUnlock(409, C.key, topics[2]); // 6
    else await tryUnlock(403, wrongKey, topics[2]);
    await raw(413, 'POST', 'unlock', client); // 7
    for (let i = 8; i <= 10; i += 1) await tryUnlock(403, wrongKey, topics[0]);
    await tryUnlock(429, A.key, topics[0]);
    await expect(415, 'POST', 'unlock', { headers: { ...client, 'Content-Type': 'text/plain' }, body: A.key });
    await expect(413, 'POST', 'unlock', { headers: { ...json, ...client }, body: A.key.repeat(100) });

    await expect(404, 'GET', A.key, { headers: phone.auth });
    await expect(401, 'GET', `devices?token=${wrongToken}`, { headers: client });
    await expect(405, 'POST', 'devices', { headers: client });
    await expect(401, 'GET', 'devices', { headers: client });
    await expect(401, 'GET', 'devices', { headers: { ...client, Authorization: `Bearer ${wrongToken}` } });

    // Sixty calls of one device, then its limit.
    const change = (status, topic) => expect(status, 'PUT', 'topic', { headers: { ...json, ...phone.auth }, body: JSON.stringify({ topic }) });
    await expect(200, 'GET', 'devices', { headers: phone.auth }); // 1
    await change(204, topics[3]); // 2
    await change(400, topics[4]); // 3
    await raw(413, 'PUT', 'topic', phone.auth); // 4
    await expect(404, 'DELETE', `device/${'0'.repeat(16)}`, { headers: phone.auth }); // 5
    await expect(404, 'DELETE', `device/${laptop.id}`, { headers: phone.auth }); // 6
    await expect(415, 'PUT', 'topic', { headers: phone.auth, body: topics[3] });
    for (let i = 7; i <= 60; i += 1) await expect(200, 'GET', 'devices', { headers: phone.auth });
    await expect(429, 'GET', 'devices', { headers: phone.auth });

    await expect(204, 'DELETE', `device/${laptop.id}`, { headers: laptop.auth });
    await expect(401, 'PUT', 'topic', { headers: { ...json, ...laptop.auth }, body: JSON.stringify({ topic: topics[1] }) });
    assert.equal(await health(srv), '{"ok":true,"reminders":"on"}');
    return secrets;
  }

  for (const [name, networks, headerTrusted, stderr] of [
    ['a server that trusts the peer prints only its start and stop lines', '127.0.0.0/8', true, ''],
    ['one that does not adds the warning line, once', '10.0.0.0/8', false, 'mp-server: forwarding header ignored 1 times: check TRUSTED_PROXY_CIDRS\n'],
  ]) {
    test(name, { timeout: 60_000 }, async (t) => {
      const srv = await start(t, { MP_KEYS: `${A.entry},${B.entry},${C.entry}`, CLIENT_IP_HEADER: HEADER, TRUSTED_PROXY_CIDRS: networks, DATA_DIR: dataFolder() });
      const secrets = await everything(srv, { headerTrusted });
      await srv.finish();
      assert.equal(srv.output(), startLines(srv));
      assert.equal(srv.stderr(), stderr);
      const printed = `${srv.output()}${srv.stderr()}`;
      for (const secret of secrets) assert.ok(!printed.includes(secret), `the output holds ${secret}`);
    });
  }
});
