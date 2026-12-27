// The feedback settings of the deploy without Docker (v1.9.1), as deploy-reminders has it for reminders. The container's
// environment is built from the real compose file and a deploy/.env text, as Compose builds it (tests/helpers/deploy-parse.js),
// and the real server is started with it. Only what a test can't have is replaced: HOST, PORT and DATA_DIR, and, in the cases
// that send a report, FEEDBACK_URL (the server's own default names Folio's container, which isn't here) by the stand-in of
// tests/helpers/fake-folio.js. So a setting the compose file loses, or a placeholder of .env.example that the server accepts,
// fails here. The keys are 64 hex digits made at run time, as the README's `openssl rand -hex 32` makes them.
//
// Nothing here waits by the clock: output is read after the child has closed.

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { interpolate, parseDotenv, readCompose } from '../helpers/deploy-parse.js';
import { startFakeFolio } from '../helpers/fake-folio.js';
import { REPO_ROOT, request, startServer } from '../helpers/mpserver.js';

const EXAMPLE = fs.readFileSync(path.join(REPO_ROOT, 'deploy', '.env.example'), 'utf8');
const LOOPBACK = '127.0.0.0/8';
const CLIENT = '203.0.113.7';
const REPORT = { v: 1, kind: 'idea', text: 'deploy test', steps: '', email: '', website: '', elapsed: 5, details: null };

const newKey = () => randomBytes(32).toString('hex');

let tmp;
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-deploy-feedback-'));
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const dataFolder = () => fs.mkdtempSync(path.join(tmp, 'data-'));

/** `text` with its one `# NAME=` line uncommented, as it stands or with `value` in place of the line's own. */
function uncomment(text, name, value) {
  assert.equal(text.match(new RegExp(`^# ${name}=`, 'gm'))?.length, 1, `.env.example has no single "# ${name}=" line`);
  return text.replace(new RegExp(`^# (${name}=.*)$`, 'm'), (line, assignment) => (value === undefined ? assignment : `${name}=${value}`));
}

/** What the container gets from the compose file and this deploy/.env text, with this machine's replacements. */
function containerEnv(dotenv, data, replace = {}) {
  const file = parseDotenv(dotenv);
  const { environment } = readCompose().doc.services.mp;
  const env = Object.fromEntries(Object.entries(environment).map(([name, value]) => [name, interpolate(value, file)]));
  for (const name of ['HOST', 'PORT', 'DATA_DIR', 'FEEDBACK_PROXY_KEY', 'FEEDBACK_URL']) assert.ok(name in env, `the compose file sets no ${name}`);
  env.HOST = '127.0.0.1';
  env.PORT = '0';
  env.DATA_DIR = data;
  return { ...env, ...replace };
}

/** A server with the container's environment. finish() stops it and resolves once its output is in. */
async function start(t, env) {
  const srv = await startServer({ env });
  assert.equal(path.resolve(srv.root), REPO_ROOT);
  const closed = new Promise((resolve) => srv.child.once('close', resolve));
  t.after(srv.stop);
  srv.finish = async () => {
    srv.child.kill('SIGTERM');
    await closed;
  };
  return srv;
}

const health = async (srv) => (await request(srv, '/api/health')).text;
const isUp = async (srv) => assert.equal((await request(srv, '/')).status, 200);
const send = (srv, headers = {}, report = REPORT) =>
  request(srv, '/api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(report) });

async function folio(t, key) {
  const fake = await startFakeFolio({ key });
  t.after(fake.stop);
  return fake;
}

describe('the deploy without Docker, feedback', () => {
  test('DF1 .env.example as shipped: the site runs, feedback is off, and health is the same bytes as before', async (t) => {
    const data = dataFolder();
    const srv = await start(t, containerEnv(EXAMPLE, data));
    await isUp(srv);
    assert.equal(await health(srv), '{"ok":true,"reminders":"off"}');
    assert.equal((await send(srv)).status, 404);
    await srv.finish();
    assert.equal(srv.stderr(), '');
    assert.deepEqual(fs.readdirSync(data), []);
  });

  test("DF2 the key alone, with the server's own default address: feedback is on and nothing is printed", async (t) => {
    const env = containerEnv(uncomment(EXAMPLE, 'FEEDBACK_PROXY_KEY', newKey()), dataFolder());
    assert.equal(env.FEEDBACK_URL, '', 'unset in the example, so the default applies');
    const srv = await start(t, env);
    // No report is sent here: the default address is Folio's container, which this machine doesn't have.
    assert.equal(await health(srv), '{"ok":true,"reminders":"off","feedback":"on"}');
    await srv.finish();
    assert.equal(srv.stderr(), '');
  });

  test("DF3 the README's steps: two keys of 64 hex digits work, and the report reaches Folio with the key and the visitor's address", async (t) => {
    for (const key of [newKey(), newKey()]) {
      assert.match(key, /^[0-9a-f]{64}$/);
      const fake = await folio(t, key);
      const dotenv = uncomment(uncomment(EXAMPLE, 'FEEDBACK_PROXY_KEY', key), 'TRUSTED_PROXY_CIDRS', LOOPBACK);
      const srv = await start(t, containerEnv(dotenv, dataFolder(), { FEEDBACK_URL: fake.url }));
      assert.equal(await health(srv), '{"ok":true,"reminders":"off","feedback":"on"}');
      const r = await send(srv, { 'CF-Connecting-IP': CLIENT });
      assert.equal(r.status, 201, r.text);
      assert.deepEqual(JSON.parse(r.text), { ok: true, id: 'fake-1' });
      assert.equal(fake.requests.at(-1).headers['x-mp-proxy-key'], key);
      assert.equal(fake.requests.at(-1).headers['x-mp-client-address'], CLIENT);
      await srv.finish();
      // The header came from a trusted network, so there is no warning line, and nothing else either.
      assert.equal(srv.stderr(), '');
    }
  });

  test('DF4 without the network: the report still goes, without an address, and the warning line says why', async (t) => {
    const key = newKey();
    const fake = await folio(t, key);
    const srv = await start(t, containerEnv(uncomment(EXAMPLE, 'FEEDBACK_PROXY_KEY', key), dataFolder(), { FEEDBACK_URL: fake.url }));
    assert.equal((await send(srv, { 'CF-Connecting-IP': CLIENT })).status, 201);
    assert.equal(fake.requests.at(-1).headers['x-mp-client-address'], '127.0.0.1');
    await srv.finish();
    assert.equal(srv.stderr(), 'mp-server: forwarding header ignored 1 times: check TRUSTED_PROXY_CIDRS\n');
  });

  const PLACEHOLDERS = ['FEEDBACK_PROXY_KEY', 'FEEDBACK_URL'];

  test('DF5 covers every commented feedback line of the example', () => {
    const commented = [...EXAMPLE.matchAll(/^# (FEEDBACK_[A-Z0-9_]*)=/gm)].map((m) => m[1]);
    assert.deepEqual(commented.sort(), [...PLACEHOLDERS].sort());
  });

  for (const name of PLACEHOLDERS) {
    test(`DF5 ${name} left as its placeholder: misconfigured, the line names it, and the site still answers`, async (t) => {
      // The key's placeholder takes the good key's place; the address's stands beside one.
      const dotenv = name === 'FEEDBACK_PROXY_KEY' ? uncomment(EXAMPLE, name) : uncomment(uncomment(EXAMPLE, 'FEEDBACK_PROXY_KEY', newKey()), name);
      const srv = await start(t, containerEnv(dotenv, dataFolder()));
      assert.equal(await health(srv), '{"ok":true,"reminders":"off","feedback":"misconfigured"}');
      await isUp(srv);
      assert.equal((await send(srv)).status, 404);
      await srv.finish();
      const lines = srv.stderr().split('\n');
      assert.equal(lines.length, 2, srv.stderr());
      assert.ok(lines[0].startsWith(`mp-server: feedback misconfigured: ${name} `), lines[0]);
    });
  }
});
