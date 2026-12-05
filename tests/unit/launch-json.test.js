// .claude/launch.json: the `site` configuration runs this worktree's own mp-server in dev mode on port 8080 (roadmap §7,
// v1.1.0). The test never binds 8080 (the owner's port): it runs the configured command with the port swapped for 0 and
// checks that the server starts, prints its root, and serves classic's index.html.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import test from 'node:test';
import { REPO_ROOT } from '../helpers/paths.js';

const launch = JSON.parse(fs.readFileSync(new URL('../../.claude/launch.json', import.meta.url), 'utf8'));
const site = launch.configurations.find((c) => c.name === 'site');

test('launch.json has a `site` configuration that runs mp-server --dev on port 8080', () => {
  assert.ok(site, 'no configuration named "site"');
  assert.equal(site.runtimeExecutable, 'node');
  assert.deepEqual(site.runtimeArgs, ['server/mp-server.mjs', '--dev', '--port', '8080']);
  assert.equal(site.port, 8080);
});

test('the `site` command starts, prints this checkout as its root, and serves the page', async () => {
  const args = site.runtimeArgs.map((a, i, all) => (all[i - 1] === '--port' ? '0' : a));
  const child = spawn(process.execPath, args, { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  try {
    const url = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`mp-server did not print its url in time:\n${out}`)), 15_000);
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
});
