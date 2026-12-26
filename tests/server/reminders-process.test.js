// The reminder server as it is deployed (v1.8.0, v1.8.1): the checkout's own server/mp-server.mjs as a child process. Off
// and misconfigured, what check-host says, the key tool, a client that leaves, stops and restarts over the file, and
// everything the process prints. ntfy is a fake on this machine, or nowhere.
//
// Nothing here waits by the clock: output is read after the child has closed, so all of it is there, and a write of the
// file is waited for by watching its folder. The only waits are the server's own first beat, 2 s after a start, and the
// 2 s a stop gives an open POST.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { runChecks } from '../../tools/check-host.mjs';
import { REPO_ROOT, rawRequest, request, runServer, startServer } from '../helpers/mpserver.js';
import { NOWHERE, TOPIC, api, cleanEnv, fakeNtfy, makeKey, openRequest, unlock } from './reminders.helpers.js';

const A = makeKey('phone');
const B = makeKey('laptop');
const C = makeKey('filler');
const BASE = '/api/reminders';
const HEADER = 'CF-Connecting-IP';
const sha256 = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
const POSIX = process.platform !== 'win32';
const MINUTE = 60_000;
const DAY = 86_400_000;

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

const fileIn = (dir) => path.join(dir, 'reminders.json');
const stateIn = (dir) => JSON.parse(fs.readFileSync(fileIn(dir), 'utf8'));

/** A device of `key` with `reminders`, as a state file holds it: { id, token, device, schedule }. */
function seeded(key, topic, reminders) {
  const now = Date.now();
  const id = crypto.randomBytes(8).toString('hex');
  const token = makeKey().key;
  const today = { day: Math.floor(now / DAY), used: 0, sent: 0, limit: 0, late: 0, failed: 0 };
  return {
    id,
    token,
    device: { id, label: key.label, keyHash: key.hash, tokenHash: sha256(token), topic, created: now, lastSync: now },
    schedule: { id, reminders, batches: [], firedTo: null, lastFire: null, sentAt: null, today, lastError: null },
  };
}

/** Write reminders.json into `dir` as the server would, with these seeded() devices. */
function writeState(dir, entries) {
  const state = {
    version: 1,
    devices: entries.map((entry) => entry.device),
    schedules: entries.map((entry) => entry.schedule),
    spent: { day: Math.floor(Date.now() / DAY), keys: [] },
  };
  fs.writeFileSync(fileIn(dir), JSON.stringify(state), { mode: 0o600 });
}

/** Resolves when the text of reminders.json in `dir` passes `check`. The folder is watched: the file is renamed over. */
function fileWhen(dir, check, ms = 30_000) {
  return new Promise((resolve, reject) => {
    let deadline;
    let watcher;
    const end = () => {
      clearTimeout(deadline);
      watcher.close();
    };
    const look = () => {
      const text = fs.readFileSync(fileIn(dir), 'utf8');
      if (!check(text)) return;
      end();
      resolve(text);
    };
    watcher = fs.watch(dir, look);
    deadline = setTimeout(() => {
      end();
      reject(new Error(`reminders.json was not written as awaited in ${ms} ms`));
    }, ms);
    look();
  });
}

/**
 * A server with `env` and none of the shell's reminder settings; NTFY_SERVER is nowhere unless `env` gives one. finish()
 * stops it and resolves to its exit code once its output is in.
 */
async function start(t, env) {
  const srv = await startServer({ env: cleanEnv({ NTFY_SERVER: NOWHERE, ...env }) });
  const closed = new Promise((resolve) => srv.child.once('close', resolve));
  t.after(srv.stop);
  srv.finish = async () => {
    srv.child.kill('SIGTERM');
    await closed;
    return srv.child.exitCode;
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
  // v1.8.1. Each row that is not about DATA_DIR has a good one, so a setting that were let through would turn it on.
  const withData = (more) => () => ({ MP_KEYS: A.entry, DATA_DIR: dataFolder(), ...more });
  const notAddress = 'NTFY_SERVER is not an http or https address';
  const damaged = '{"version":1,"devices":"FILEMARK"';
  let damagedFile;
  rows.push(
    ['a budget that is no number', withData({ DEVICE_DAILY_BUDGET: 'BUDGETMARK' }), 'DEVICE_DAILY_BUDGET is not a whole number from 1 to 999999', 'BUDGETMARK'],
    ['reservations over the global budget', withData({ MP_KEYS: `${A.entry}:150,${B.entry}:150` }), 'the budgets in MP_KEYS add up to more than NTFY_DAILY_BUDGET'],
    ["a key's budget not above a device's", withData({ MP_KEYS: `${A.entry}:20` }), "DEVICE_DAILY_BUDGET is not lower than every key's budget"],
    ['DATA_DIR unset', { MP_KEYS: A.entry }, 'DATA_DIR is not set'],
    [
      'DATA_DIR a file',
      () => {
        const file = path.join(tmp, 'DIRMARK-a-file');
        fs.writeFileSync(file, '');
        return { MP_KEYS: A.entry, DATA_DIR: file };
      },
      'DATA_DIR is not a folder',
      'DIRMARK',
    ],
    [
      'a damaged reminders.json, which stays as it is',
      () => {
        const dir = dataFolder();
        damagedFile = fileIn(dir);
        fs.writeFileSync(damagedFile, damaged);
        return { MP_KEYS: A.entry, DATA_DIR: dir };
      },
      'reminders.json is not valid',
      'FILEMARK',
    ],
    ['NTFY_SERVER with a topic', withData({ NTFY_SERVER: 'http://127.0.0.1:9/NTFYMARK' }), "NTFY_SERVER must be the server's address without a topic or path", 'NTFYMARK'],
    ['NTFY_SERVER with a password', withData({ NTFY_SERVER: 'http://user:PASSMARK@127.0.0.1:9' }), notAddress, 'PASSMARK'],
    ['NTFY_TOKEN that is no token', withData({ NTFY_TOKEN: 'TOKENMARK TOKENMARK' }), 'NTFY_TOKEN is not a token', 'TOKENMARK'],
  );
  for (const [name, given, reason, mark] of rows) {
    test(name, async (t) => {
      const env = typeof given === 'function' ? given() : given;
      const srv = await start(t, env);
      assert.equal((await request(srv, '/')).status, 200);
      assert.equal(await health(srv), '{"ok":true,"reminders":"misconfigured"}');
      assert.equal((await unlock(srv, A.key)).status, 404);
      await srv.finish();
      assert.equal(srv.stderr(), `mp-server: reminders misconfigured: ${reason}\n`);
      if (mark) assert.ok(!`${srv.output()}${srv.stderr()}`.includes(mark));
      if (env.DATA_DIR && damagedFile === fileIn(env.DATA_DIR)) assert.equal(fs.readFileSync(damagedFile, 'utf8'), damaged);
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

    // A schedule, a refused one, the status, and a test that ntfy refuses (v1.8.1).
    const put = (status, reminder) =>
      expect(status, 'PUT', 'schedule', { headers: { ...json, ...laptop.auth }, body: JSON.stringify({ reminders: [reminder] }) });
    await put(204, { rid: 'RIDMARK-kept', fireAt: Date.now() + DAY, title: 'TITLEMARK kept' });
    await put(400, { rid: 'RIDMARK refused', fireAt: 0, title: 'TITLEMARK refused' });
    await expect(200, 'GET', 'status', { headers: laptop.auth });
    const tested = await expect(200, 'POST', 'test', { headers: laptop.auth });
    assert.equal(JSON.parse(tested.text).error.status, 403);

    await expect(204, 'DELETE', `device/${laptop.id}`, { headers: laptop.auth });
    await expect(401, 'PUT', 'topic', { headers: { ...json, ...laptop.auth }, body: JSON.stringify({ topic: topics[1] }) });
    assert.equal(await health(srv), '{"ok":true,"reminders":"on"}');
    return secrets;
  }

  // Changes on purpose in v1.8.1: ntfy refuses a due reminder, so its one line is there too.
  for (const [name, networks, headerTrusted, more] of [
    ['a server that trusts the peer prints only its start and stop lines and that ntfy failed', '127.0.0.0/8', true, []],
    ['one that does not adds the warning line, once', '10.0.0.0/8', false, ['mp-server: forwarding header ignored 1 times: check TRUSTED_PROXY_CIDRS']],
  ]) {
    test(name, { timeout: 60_000 }, async (t) => {
      const fake = await fakeNtfy(t);
      const refusal = { status: 403, body: 'NTFYBODYMARK' };
      fake.script(refusal, refusal);
      const token = 'NTFYTOKENMARK';
      const dir = dataFolder();
      const due = { rid: 'RIDMARK-due', fireAt: Math.floor(Date.now() / MINUTE) * MINUTE, title: 'TITLEMARK due' };
      const other = seeded(B, 'SENTTOPIC-seeded-000000', [due]);
      writeState(dir, [other]);
      const srv = await start(t, {
        MP_KEYS: `${A.entry},${B.entry},${C.entry}`,
        CLIENT_IP_HEADER: HEADER,
        TRUSTED_PROXY_CIDRS: networks,
        DATA_DIR: dir,
        NTFY_SERVER: fake.url,
        NTFY_TOKEN: token,
      });
      const first = await fake.next(1);
      assert.equal(JSON.parse(first.body).message, due.title);
      assert.equal(first.headers.authorization, `Bearer ${token}`);
      const secrets = await everything(srv, { headerTrusted });
      await srv.finish();
      assert.equal(fake.requests.length, 2, 'the due reminder and the test');
      assert.equal(srv.output(), startLines(srv));
      const lines = ['mp-server: ntfy failed 1 times (last: 403)', ...more];
      assert.deepEqual(srv.stderr().split('\n').sort(), ['', ...lines].sort());
      secrets.push(token, 'TITLEMARK', 'RIDMARK', 'NTFYBODYMARK', fake.url, dir, other.id, other.token, other.device.tokenHash, other.device.topic);
      const printed = `${srv.output()}${srv.stderr()}`;
      for (const secret of secrets) assert.ok(!printed.includes(secret), `the output holds ${secret}`);
    });
  }
});

// SIGTERM runs the server's own shutdown on POSIX only.
describe('SIGTERM with a message on its way', { skip: !POSIX }, () => {
  for (const [name, answer, firstSent] of [
    ['an accepted one is in the file as sent, and the next server never sends it again', {}, true],
    ['an unanswered one stays `sending` in the file, ends as failed at the next start and is not sent again', { hold: true }, false],
  ]) {
    test(name, { timeout: 60_000 }, async (t) => {
      const fake = await fakeNtfy(t);
      fake.script(answer);
      const dir = dataFolder();
      const minute = Math.floor(Date.now() / MINUTE) * MINUTE;
      const first = { rid: 'first', fireAt: minute - MINUTE, title: 'FIRST' };
      writeState(dir, [seeded(A, TOPIC, [first])]);
      const env = { MP_KEYS: A.entry, DATA_DIR: dir, NTFY_SERVER: fake.url };

      const srv = await start(t, env);
      assert.equal(JSON.parse((await fake.next(1)).body).message, 'FIRST');
      assert.equal(await srv.finish(), 0);
      assert.equal(srv.stderr(), '');
      assert.equal(srv.output(), startLines(srv));
      const state = stateIn(dir);
      const [schedule] = state.schedules;
      assert.deepEqual(schedule.reminders, firstSent ? [] : [first]);
      assert.deepEqual(
        schedule.batches.map((batch) => [batch.fireAt, batch.tries, batch.sending]),
        firstSent ? [] : [[first.fireAt, 1, true]],
      );
      assert.equal(schedule.today.sent, firstSent ? 1 : 0);

      // The sentinel: the same device, due too and not late, after the first one. A wrong resend would go before it.
      schedule.sentAt -= MINUTE;
      schedule.reminders.push({ rid: 'sentinel', fireAt: minute, title: 'SENTINEL' });
      fs.writeFileSync(fileIn(dir), JSON.stringify(state));
      const next = await start(t, env);
      assert.equal(JSON.parse((await fake.next(2)).body).message, 'SENTINEL');
      assert.equal(await next.finish(), 0);
      assert.equal(next.stderr(), '');
      assert.equal(fake.requests.length, 2, 'two requests from both runs');
      const [after] = stateIn(dir).schedules;
      assert.deepEqual(after.reminders, []);
      assert.deepEqual([after.today.sent, after.today.failed], firstSent ? [2, 0] : [1, 1]);
    });
  }
});

describe('the file over restarts', () => {
  test('devices and schedules stay; a removed label loses its own, and no trace of them stays', { skip: !POSIX, timeout: 60_000 }, async (t) => {
    const dir = dataFolder();
    const both = { MP_KEYS: `${A.entry},${B.entry}`, DATA_DIR: dir };
    const srv = await start(t, both);
    const add = async (key, mark) => {
      const res = await unlock(srv, key.key, { topic: `${mark}TOPIC-000000000` });
      assert.equal(res.status, 200, res.text);
      const { deviceId, token } = JSON.parse(res.text);
      const reminders = [{ rid: `${mark}rid`, fireAt: Date.now() + DAY, title: `${mark}TITLE` }];
      assert.equal((await api(srv, 'PUT', 'schedule', { token, body: { reminders } })).status, 204);
      return { id: deviceId, token };
    };
    const kept = await add(A, 'KEPT');
    const gone = await add(B, 'GONE');
    assert.equal(await srv.finish(), 0);
    const traces = ['GONE', gone.id, sha256(gone.token), B.hash, B.label];
    const marks = ['KEPTrid', 'KEPTTITLE', 'KEPTTOPIC', kept.id, ...traces];
    const written = fs.readFileSync(fileIn(dir), 'utf8');
    for (const mark of marks) assert.ok(written.includes(mark), `the file lacks ${mark}`);

    const one = { MP_KEYS: A.entry, DATA_DIR: dir };
    const second = await start(t, one);
    // No request: the first beat alone writes what the start has dropped.
    const corrected = await fileWhen(dir, (text) => !text.includes(gone.id));
    for (const mark of traces) assert.ok(!corrected.includes(mark), `the file still holds ${mark}`);
    assert.deepEqual(fs.readdirSync(dir), ['reminders.json']);
    assert.equal((await api(second, 'GET', 'status', { token: gone.token })).status, 401);
    assert.equal(await second.finish(), 0);

    const third = await start(t, one);
    const res = await api(third, 'GET', 'status', { token: kept.token });
    assert.equal(res.status, 200, res.text);
    const { topic, count } = JSON.parse(res.text);
    assert.deepEqual([topic, count], ['KEPTTOPIC-000000000', 1]);
  });

  test('a server whose port is taken changes no byte of the file and sends nothing', async (t) => {
    const fake = await fakeNtfy(t);
    const dir = dataFolder();
    const minute = Math.floor(Date.now() / MINUTE) * MINUTE;
    writeState(dir, [seeded(A, TOPIC, [{ rid: 'due', fireAt: minute - MINUTE }])]);
    // What a running server would correct at its first beat.
    fs.chmodSync(fileIn(dir), 0o644);
    fs.writeFileSync(`${fileIn(dir)}.tmp`, 'LEFTOVER');
    const before = fs.readFileSync(fileIn(dir));
    const mode = fs.statSync(fileIn(dir)).mode;
    const taken = net.createServer();
    await new Promise((resolve) => taken.listen(0, '127.0.0.1', resolve));
    t.after(() => taken.close());

    const { code, stderr } = await runServer({
      args: ['--port', String(taken.address().port)],
      env: cleanEnv({ MP_KEYS: A.entry, DATA_DIR: dir, NTFY_SERVER: fake.url }),
    });
    assert.equal(code, 1);
    assert.match(stderr, /^mp-server: cannot listen on 127\.0\.0\.1:\d+: EADDRINUSE\n$/);
    assert.deepEqual(fs.readFileSync(fileIn(dir)), before);
    assert.equal(fs.statSync(fileIn(dir)).mode, mode);
    assert.equal(fs.readFileSync(`${fileIn(dir)}.tmp`, 'utf8'), 'LEFTOVER');
    assert.deepEqual(fs.readdirSync(dir).sort(), ['reminders.json', 'reminders.json.tmp']);
    assert.equal(fake.requests.length, 0);
  });
});
