// mp-server's command line as a real process: HOST and PORT unset or empty, the start lines byte for byte, the start-up errors,
// the listen failure with its code, and a production run from a folder that has only server/ and the allowlisted paths, as
// v1.1.6's image will (v1.1.5, brief items 11, 12 and 15). No test binds or tries to bind 8080: every server has --port 0, and
// the empty-PORT default is pinned in tests/unit/cli.test.js without a server.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { REPO_ROOT, copyServer, request, runServer, startServer } from '../helpers/mpserver.js';

/** Every wait for a child mp-server in this file is at least 30 s (another suite on this machine can stall a start for seconds). */
const run = (options) => runServer({ timeout: 30_000, ...options });

let base;
let prodRoot;
let prodScript;

before(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'mp-start-')));
  prodRoot = path.join(base, 'app');
  prodScript = copyServer(prodRoot);
});
after(() => fs.rmSync(base, { recursive: true, force: true }));

describe('a production server started from a folder with only server/ and the allowlisted paths', () => {
  test('the folder has no package.json, node_modules/ or tests/, and / answers 200', async () => {
    for (const name of ['package.json', 'package-lock.json', 'node_modules', 'tests', 'docs', 'deploy', '.git']) {
      assert.equal(fs.existsSync(path.join(prodRoot, name)), false, name);
    }
    const srv = await startServer({ script: prodScript });
    try {
      assert.equal(path.resolve(srv.root), prodRoot, 'it serves the folder that contains its own server/');
      const r = await request(srv, '/');
      assert.equal(r.status, 200);
      assert.match(r.text, /Master Procrastinator/);
      assert.equal((await request(srv, '/api/health')).text, '{"ok":true,"reminders":"off"}');
      assert.equal(srv.stderr(), '');
    } finally {
      await srv.stop();
    }
  });

  test('HOST="" (compose and .env files give empty strings) binds 127.0.0.1: the url line is http://127.0.0.1:<port>/', async () => {
    const srv = await startServer({ script: prodScript, env: { HOST: '' } });
    try {
      await srv.until(/^url: .*\n/m, 30_000);
      assert.match(srv.output(), new RegExp(`^url: http://127\\.0\\.0\\.1:${srv.port}/\\r?$`, 'm'));
      assert.equal((await request(srv, '/')).status, 200, 'reachable on 127.0.0.1');
    } finally {
      await srv.stop();
    }
  });

  test('--host overrides HOST', async () => {
    const srv = await startServer({ script: prodScript, env: { HOST: '203.0.113.9' }, args: ['--host', '127.0.0.1'] });
    try {
      await srv.until(/^url: .*\n/m, 30_000);
      assert.match(srv.output(), /^url: http:\/\/127\.0\.0\.1:\d+\/\r?$/m);
    } finally {
      await srv.stop();
    }
  });
});

describe('the start lines', () => {
  const lines = (text) => text.split(/\r?\n/);

  test('production: the mode line, root:, port: and url: are exactly these four lines', async () => {
    const srv = await startServer({ script: prodScript });
    try {
      await srv.until(/^url: .*\n/m, 30_000);
      assert.deepEqual(lines(srv.output()), ['mp-server (production mode)', `root: ${prodRoot}`, `port: ${srv.port}`, `url: http://127.0.0.1:${srv.port}/`, '']);
    } finally {
      await srv.stop();
    }
  });

  test('dev: the same four lines with the dev mode line, then the dev features line', async () => {
    const srv = await startServer({ dev: true, script: prodScript });
    try {
      await srv.until(/^dev-only features on: .*\n/m, 30_000);
      assert.deepEqual(lines(srv.output()), [
        'mp-server (dev mode)',
        `root: ${prodRoot}`,
        `port: ${srv.port}`,
        `url: http://127.0.0.1:${srv.port}/`,
        'dev-only features on: X-MP-Root header, tests/harness/, /__dev/ref/<name>/, /__dev/fault',
        '',
      ]);
    } finally {
      await srv.stop();
    }
  });

  // v1.7.1: a dev server that serves the live stamped files (tools/stamp.mjs beside its server/ folder) names their build.
  test('dev over the repository, which is live: a build: line after root:, the build version.json is served with', async () => {
    const srv = await startServer({ dev: true });
    try {
      await srv.until(/^dev-only features on: .*\n/m, 30_000);
      const { build } = JSON.parse((await request(srv, '/version.json')).text);
      assert.match(build, /^[0-9a-f]{16}$/);
      assert.deepEqual(lines(srv.output()), [
        'mp-server (dev mode)',
        `root: ${REPO_ROOT}`,
        `build: ${build}`,
        `port: ${srv.port}`,
        `url: http://127.0.0.1:${srv.port}/`,
        'dev-only features on: X-MP-Root header, tests/harness/, /__dev/ref/<name>/, /__dev/fault',
        '',
      ]);
    } finally {
      await srv.stop();
    }
  });

  test('production over the repository prints the four lines and no build', async () => {
    const srv = await startServer({ dev: false });
    try {
      await srv.until(/^url: .*\n/m, 30_000);
      assert.deepEqual(lines(srv.output()), ['mp-server (production mode)', `root: ${REPO_ROOT}`, `port: ${srv.port}`, `url: http://127.0.0.1:${srv.port}/`, '']);
    } finally {
      await srv.stop();
    }
  });

  // v1.9.1: the feedback route adds no start line; what it has to say goes to stderr, and only when a setting is wrong.
  test('feedback on or misconfigured: the four lines, and on stderr nothing but the misconfigured line', async () => {
    for (const [key, stderr] of [
      ['k'.repeat(32), ''],
      ['a key with spaces', 'mp-server: feedback misconfigured: FEEDBACK_PROXY_KEY is not 32 to 256 letters, digits, - or _\n'],
    ]) {
      const srv = await startServer({ script: prodScript, env: { FEEDBACK_PROXY_KEY: key } });
      try {
        await srv.until(/^url: .*\n/m, 30_000);
        assert.deepEqual(lines(srv.output()), ['mp-server (production mode)', `root: ${prodRoot}`, `port: ${srv.port}`, `url: http://127.0.0.1:${srv.port}/`, '']);
        assert.equal(srv.stderr(), stderr);
      } finally {
        await srv.stop();
      }
    }
  });

  test('an IPv6 loopback address is bracketed in the url line', async (t) => {
    let srv;
    try {
      srv = await startServer({ script: prodScript, args: ['--host', '::1'] });
    } catch (err) {
      if (/EADDRNOTAVAIL|EAFNOSUPPORT|ENOTFOUND/.test(String(err.message))) return t.skip('no IPv6 loopback here');
      throw err;
    }
    try {
      await srv.until(/^url: .*\n/m, 30_000);
      assert.match(srv.output(), /^url: http:\/\/\[::1\]:\d+\/\r?$/m);
    } finally {
      await srv.stop();
    }
  });
});

describe('start-up errors keep their text and exit code, and nothing is left listening', () => {
  test('a usage error: the reason, then the usage line, exit 2, nothing on stdout', async () => {
    const r = await run({ script: prodScript, args: ['--port', 'abc'] });
    assert.equal(r.code, 2);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, 'mp-server: invalid port "abc"\nusage: node server/mp-server.mjs [--dev] [--port N] [--host ADDR] [--root DIR]\n');
  });

  test('a missing root names the folder', async () => {
    const missing = path.join(base, 'no-such-folder');
    const r = await run({ script: prodScript, args: ['--port', '0', '--root', missing] });
    assert.equal(r.code, 2);
    assert.equal(r.stderr, `mp-server: root is not a folder: ${missing}\n`);
  });

  test('--dev on a non-loopback address is refused with the HOST named, exit 2', async () => {
    const r = await run({ script: prodScript, args: ['--dev', '--port', '0'], env: { HOST: '0.0.0.0' } });
    assert.equal(r.code, 2);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /^mp-server: --dev refuses to bind to HOST="0\.0\.0\.0": /);
  });

  test('an invalid CSP_MODE is refused (exit 2) before anything starts', async () => {
    const r = await run({ script: prodScript, args: ['--port', '0'], env: { CSP_MODE: 'nope' } });
    assert.equal(r.code, 2);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /^mp-server: invalid CSP_MODE "nope": the valid values are enforce and report-only/);
  });

  test('the listen failure names the host, the port and the error code, never the message', async () => {
    const blocker = net.createServer();
    await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve));
    const { port } = blocker.address();
    try {
      for (const dev of [false, true]) {
        const r = await run({ script: prodScript, args: [...(dev ? ['--dev'] : []), '--port', String(port)] });
        assert.equal(r.code, 1);
        assert.equal(r.stdout, '');
        assert.equal(r.stderr, `mp-server: cannot listen on 127.0.0.1:${port}: EADDRINUSE\n`);
      }
    } finally {
      await new Promise((resolve) => blocker.close(resolve));
    }
  });
});

describe('production mode refuses every dev-only feature', () => {
  let srv;
  before(async () => {
    srv = await startServer({ script: prodScript });
  });
  after(() => srv.stop());

  test('no X-MP-Root, no tests/harness/, no /real.html (retired at the switch-over: a plain 404 everywhere), no /__dev/ref/, no /__dev/fault, no Host check', async () => {
    const missing = await request(srv, '/js/nothing-here');
    assert.equal(missing.status, 404);
    for (const p of ['/tests/harness/page.html', '/tests/harness/', '/real.html', '/__dev/ref/live1.0/', '/__dev/fault', '/__dev/']) {
      const r = await request(srv, p);
      assert.equal(r.status, 404, p);
      assert.equal(r.text, missing.text, p);
      assert.equal(r.headers['x-mp-root'], undefined, p);
    }
    const post = await request(srv, '/__dev/fault', { method: 'POST', headers: { 'X-MP-Dev': '1', 'Content-Type': 'application/json' }, body: '{"mode":"dummy-sw","on":true}' });
    assert.equal(post.status, 405, 'POST /__dev/fault is just a POST');
    assert.equal(post.headers.allow, 'GET, HEAD');
    // a Host that --dev would refuse is served (the server sits behind a proxy)
    assert.equal((await request(srv, '/', { headers: { Host: 'todo.example' } })).status, 200);
  });
});
