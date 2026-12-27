// The deploy without Docker (v1.8.3). The container's environment is built from the real compose file and a deploy/.env
// text, as Compose builds it (tests/helpers/deploy-parse.js), and the real server is started with it. Only what a test
// can't have is replaced: HOST, PORT and DATA_DIR, and NTFY_SERVER by an ntfy server that isn't there, unless the case is
// about the server refusing what the text says. So a setting the compose file loses, or a placeholder of .env.example
// that the server accepts, fails here. The key is made by the real key tool at run time.
//
// Nothing here waits by the clock: output is read after the child has closed.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { checkReminders } from '../../tools/check-container.mjs';
import { interpolate, parseDotenv, readCompose } from '../helpers/deploy-parse.js';
import { REPO_ROOT, request, runServer, startServer } from '../helpers/mpserver.js';
import { NOWHERE, cleanEnv, makeKey, unlock } from './reminders.helpers.js';

const POSIX = process.platform !== 'win32';
const EXAMPLE = fs.readFileSync(path.join(REPO_ROOT, 'deploy', '.env.example'), 'utf8');
const LOOPBACK = '127.0.0.0/8';
const CLIENT = '203.0.113.7';

let tmp;
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-deploy-reminders-'));
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const dataFolder = () => fs.mkdtempSync(path.join(tmp, 'data-'));

/**
 * `text` with its one `# NAME=` line uncommented, as it stands or with `value` in place of the line's own.
 */
function uncomment(text, name, value) {
  assert.equal(text.match(new RegExp(`^# ${name}=`, 'gm'))?.length, 1, `.env.example has no single "# ${name}=" line`);
  return text.replace(new RegExp(`^# (${name}=.*)$`, 'm'), (line, assignment) => (value === undefined ? assignment : `${name}=${value}`));
}

/** What the container gets from the compose file and this deploy/.env text, with this machine's replacements. */
function containerEnv(dotenv, data, { keepNtfyServer = false } = {}) {
  const file = parseDotenv(dotenv);
  const { environment } = readCompose().doc.services.mp;
  const env = Object.fromEntries(Object.entries(environment).map(([name, value]) => [name, interpolate(value, file)]));
  for (const name of ['HOST', 'PORT', 'DATA_DIR', 'NTFY_SERVER']) assert.ok(name in env, `the compose file sets no ${name}`);
  env.HOST = '127.0.0.1';
  env.PORT = '0';
  env.DATA_DIR = data;
  if (!keepNtfyServer) env.NTFY_SERVER = NOWHERE;
  return env;
}

/** A server with the container's environment. finish() stops it and resolves to its exit code once its output is in. */
async function start(t, env) {
  const srv = await startServer({ env: cleanEnv(env) });
  assert.equal(path.resolve(srv.root), REPO_ROOT);
  const closed = new Promise((resolve) => srv.child.once('close', resolve));
  t.after(srv.stop);
  srv.finish = async () => {
    srv.child.kill('SIGTERM');
    await closed;
    return srv.child.exitCode;
  };
  return srv;
}

const health = async (srv) => (await request(srv, '/api/health')).text;
const isUp = async (srv) => assert.equal((await request(srv, '/')).status, 200);

/** As the README has it: the key tool, run as a process. { key, entry } from what it prints. */
async function newKey() {
  const made = await runServer({ args: ['--new-key', 'owner'], env: cleanEnv() });
  assert.equal(made.code, 0);
  const [, key, , entry] = made.stdout.split(/\r?\n/);
  assert.match(key, /^[A-Za-z0-9_-]{43}$/);
  assert.match(entry, /^owner:[0-9a-f]{64}$/);
  return { key, entry };
}

describe('the deploy without Docker', () => {
  test('DR1 .env.example as shipped: the site runs, reminders are off, and nothing is written', async (t) => {
    const data = dataFolder();
    const srv = await start(t, containerEnv(EXAMPLE, data));
    await isUp(srv);
    assert.equal(await health(srv), '{"ok":true,"reminders":"off"}');
    assert.equal((await unlock(srv, makeKey().key)).status, 404);
    await srv.finish();
    assert.equal(srv.stderr(), '');
    assert.deepEqual(fs.readdirSync(data), []);
  });

  test("DR2 the README's steps: a new key with a reservation and the network turn reminders on", async (t) => {
    const { key, entry } = await newKey();
    const dotenv = uncomment(uncomment(EXAMPLE, 'MP_KEYS', `${entry}:100`), 'TRUSTED_PROXY_CIDRS', LOOPBACK);
    const data = dataFolder();
    const srv = await start(t, containerEnv(dotenv, data));
    assert.equal(await health(srv), '{"ok":true,"reminders":"on"}');
    assert.equal((await unlock(srv, key, { ip: CLIENT })).status, 200);
    const code = await srv.finish();
    // The header came from a trusted network, so there is no warning line, and nothing else either.
    assert.equal(srv.stderr(), '');
    if (!POSIX) {
      t.diagnostic('Windows ends a child without running its handlers: the stop line and the file are not checked');
      return;
    }
    assert.equal(code, 0);
    assert.match(srv.output(), /^mp-server: stopped$/m);
    const file = path.join(data, 'reminders.json');
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).devices.length, 1);
    // The README's last step: check-container's own look at that folder.
    assert.deepEqual(await checkReminders({ data, app: REPO_ROOT }), { id: 'reminders', ok: true, detail: 'reminders.json is valid, mode 0600' });
  });

  test('DR3 without the network: reminders are on, and an unlock through the proxy gives the warning line', async (t) => {
    const { key, entry } = await newKey();
    const srv = await start(t, containerEnv(uncomment(EXAMPLE, 'MP_KEYS', `${entry}:100`), dataFolder()));
    assert.equal(await health(srv), '{"ok":true,"reminders":"on"}');
    assert.equal((await unlock(srv, key, { ip: CLIENT })).status, 200);
    await srv.finish();
    assert.equal(srv.stderr(), 'mp-server: forwarding header ignored 1 times: check TRUSTED_PROXY_CIDRS\n');
  });

  // CSP_MODE is not a reminder setting, CLIENT_IP_HEADER's line holds its real value and feedback's two are
  // deploy-feedback's (v1.9.1).
  const PLACEHOLDERS = [
    'MP_KEYS', 'TRUSTED_PROXY_CIDRS', 'PUBLIC_URL', 'NTFY_SERVER', 'NTFY_TOKEN', 'NTFY_DAILY_BUDGET', 'KEY_DAILY_BUDGET',
    'DEVICE_DAILY_BUDGET',
  ];

  test('DR4 covers every commented line of the example but CSP_MODE, CLIENT_IP_HEADER and the feedback settings', () => {
    const commented = [...EXAMPLE.matchAll(/^# ([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]);
    assert.deepEqual(commented.sort(), [...PLACEHOLDERS, 'CSP_MODE', 'CLIENT_IP_HEADER', 'FEEDBACK_PROXY_KEY', 'FEEDBACK_URL'].sort());
  });

  for (const name of PLACEHOLDERS) {
    test(`DR4 ${name} left as its placeholder: misconfigured, the line names it, and the site still answers`, async (t) => {
      const { entry } = makeKey('owner');
      // MP_KEYS' placeholder takes the good key's place; every other one stands beside it.
      const dotenv = name === 'MP_KEYS' ? uncomment(EXAMPLE, name) : uncomment(uncomment(EXAMPLE, 'MP_KEYS', `${entry}:100`), name);
      const data = dataFolder();
      const srv = await start(t, containerEnv(dotenv, data, { keepNtfyServer: name === 'NTFY_SERVER' }));
      assert.equal(await health(srv), '{"ok":true,"reminders":"misconfigured"}');
      await isUp(srv);
      await srv.finish();
      const lines = srv.stderr().split('\n');
      assert.equal(lines.length, 2, srv.stderr());
      assert.ok(lines[0].startsWith(`mp-server: reminders misconfigured: ${name} `), lines[0]);
      assert.deepEqual(fs.readdirSync(data), []);
    });
  }
});
