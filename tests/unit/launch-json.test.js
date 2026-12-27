// .claude/launch.json: the `site` configuration runs this worktree's own mp-server in dev mode on port 8080 (roadmap §7,
// v1.1.0). The test never binds 8080 (the owner's port): it runs the configured command with the port swapped for 0 and
// checks that the server starts, prints its root, and serves classic's index.html. It runs with the sanitised environment
// of tests/helpers/mpserver.js (an ambient HOST or PORT from the machine never reaches the child), and sets HOST to
// 0.0.0.0 in this process on purpose: without the sanitising, --dev would refuse to start.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import test from 'node:test';
import { childEnv } from '../helpers/mpserver.js';
import { REPO_ROOT } from '../helpers/paths.js';

const launch = JSON.parse(fs.readFileSync(new URL('../../.claude/launch.json', import.meta.url), 'utf8'));
const site = launch.configurations.find((c) => c.name === 'site');

test('launch.json has a `site` configuration that runs mp-server --dev on port 8080', () => {
  assert.ok(site, 'no configuration named "site"');
  assert.equal(site.runtimeExecutable, 'node');
  assert.deepEqual(site.runtimeArgs, ['server/mp-server.mjs', '--dev', '--port', '8080']);
  assert.equal(site.port, 8080);
});

test('the e2e webServer command binds 127.0.0.1 explicitly (an ambient HOST must not move it away from the baseURL)', () => {
  const config = fs.readFileSync(new URL('../../playwright.config.js', import.meta.url), 'utf8');
  assert.ok(config.includes('command: `node server/mp-server.mjs --dev --host 127.0.0.1 --port '), 'webServer command has no --host 127.0.0.1');
});

test('the e2e webServer pins CSP_MODE to enforce and MP_KEYS and the feedback settings to empty (a value in the shell must not change the run)', () => {
  const config = fs.readFileSync(new URL('../../playwright.config.js', import.meta.url), 'utf8');
  const start = config.indexOf('webServer: {');
  const end = config.indexOf('projects: [', start);
  assert.ok(start !== -1 && end > start, 'no webServer block in playwright.config.js');
  // Changes on purpose in v1.8.2: the env also pins MP_KEYS empty, so no key in the shell turns reminders on for the run.
  // Changes on purpose in v1.9.1: and the two FEEDBACK_ settings, so no report of a test can reach a real service.
  assert.match(config.slice(start, end), /\benv:\s*\{\s*CSP_MODE:\s*'enforce',\s*MP_KEYS:\s*'',\s*FEEDBACK_PROXY_KEY:\s*'',\s*FEEDBACK_URL:\s*''\s*\}/, 'webServer.env does not set CSP_MODE to enforce and MP_KEYS and the feedback settings to empty');
});

test("the e2e config pins the browser's locale to en-US in the top-level `use`, and pins no time zone (v1.1.6)", () => {
  const config = fs.readFileSync(new URL('../../playwright.config.js', import.meta.url), 'utf8');
  const start = config.indexOf('\n  use: {');
  const end = config.indexOf('webServer: {', start);
  assert.ok(start !== -1 && end > start, 'no top-level use block before webServer in playwright.config.js');
  const use = config.slice(start, end);
  assert.match(use, /^\s*locale:\s*'en-US',/m, "the top-level use does not set locale: 'en-US'");
  assert.doesNotMatch(config.replace(/\/\/.*$/gm, ''), /timezoneId/, 'no project pins a time zone: a test that needs one fixes its own clock');
});

test('the `site` command starts, prints this checkout as its root, and serves the page, whatever HOST is set to here', async () => {
  const ambientHost = process.env.HOST;
  process.env.HOST = '0.0.0.0';
  try {
    await runSite();
  } finally {
    if (ambientHost === undefined) delete process.env.HOST;
    else process.env.HOST = ambientHost;
  }
});

async function runSite() {
  const args = site.runtimeArgs.map((a, i, all) => (all[i - 1] === '--port' ? '0' : a));
  const child = spawn(process.execPath, args, { cwd: REPO_ROOT, env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  try {
    const url = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`mp-server did not print its url in time:\n${out}`)), 30_000);
      const check = () => {
        const m = /url: (http:\/\/\S+)/.exec(out);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      };
      child.stdout.on('data', check);
      child.on('exit', (code) => reject(new Error(`mp-server exited with ${code}:\n${out}`)));
    });
    assert.match(out, /root: .*/);
    const res = await fetch(url);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /Master Procrastinator/);
    assert.ok(res.headers.get('x-mp-root'), 'dev mode sends X-MP-Root');
  } finally {
    child.kill();
  }
}
