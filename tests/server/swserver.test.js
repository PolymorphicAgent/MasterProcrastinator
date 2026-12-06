// The swServer fixture's own logic (tests/helpers/swserver.js), without a browser (v1.1.5 brief item 13): createSwServer() on real
// mp-server processes. Its use in a browser is tests/e2e/infra/sw-fixture.spec.js.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { copyServer, request } from '../helpers/mpserver.js';
import { createSwServer } from '../helpers/swserver.js';

const live = [];
const make = (options) => {
  const s = createSwServer(options);
  live.push(s);
  return s;
};
after(async () => {
  for (const s of live) await s.teardown();
});

describe('createSwServer', () => {
  test("starts this checkout's mp-server --dev on a free port: url is http://127.0.0.1:<port>, root is the checkout", async () => {
    const s = make();
    assert.equal(s.alive(), false);
    await s.restart();
    assert.match(s.url, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal(s.url, `http://127.0.0.1:${s.port}`);
    assert.equal(s.alive(), true);
    const r = await request({ port: s.port }, '/sw.js');
    assert.equal(r.status, 200);
    assert.ok(r.headers['x-mp-root'], 'dev');
    assert.match(s.output(), /^root: /m);
    await s.teardown();
    assert.equal(s.alive(), false);
  });

  test('fault(mode, on) acts on this server only; an unknown mode is an error that names the status', async () => {
    const one = make();
    const two = make();
    await one.restart();
    await two.restart();
    assert.notEqual(one.port, two.port);
    await one.fault('dummy-sw', true);
    assert.match((await request({ port: one.port }, '/sw.js')).text, /dummy-sw/);
    assert.doesNotMatch((await request({ port: two.port }, '/sw.js')).text, /dummy-sw/);
    await assert.rejects(one.fault('nope', true), /answered 400, expected 204/);
    await one.teardown();
    await two.teardown();
  });

  test('restart keeps the port and clears the switch; production mode refuses fault(); stop() twice is fine', async () => {
    const s = make();
    await s.restart();
    const port = s.port;
    await s.fault('dummy-sw', true);
    await s.restart();
    assert.equal(s.port, port);
    assert.doesNotMatch((await request({ port }, '/sw.js')).text, /dummy-sw/);
    await s.restart({ dev: false });
    assert.equal(s.port, port);
    assert.equal((await request({ port }, '/sw.js')).headers['x-mp-root'], undefined, 'production');
    await assert.rejects(s.fault('dummy-sw', true), /answered 405/);
    await s.stop();
    await s.stop();
    assert.equal(s.alive(), false);
    await s.teardown();
  });

  test('a restart on a port that is busy for a moment waits for it (EADDRINUSE is retried), and fails if it stays busy', async () => {
    const s = make({ retryMs: 6_000 });
    await s.restart();
    const port = s.port;
    await s.stop();
    // something else holds the port, and lets it go after 1 s
    const blocker = net.createServer();
    await new Promise((resolve) => blocker.listen(port, '127.0.0.1', resolve));
    const release = setTimeout(() => blocker.close(), 1_000);
    const started = Date.now();
    await s.restart();
    assert.equal(s.port, port);
    assert.ok(Date.now() - started >= 800, 'it waited for the port');
    await s.teardown();
    clearTimeout(release);

    const stuck = make({ retryMs: 800 });
    await stuck.restart();
    const stuckPort = stuck.port;
    await stuck.stop();
    const holder = net.createServer();
    await new Promise((resolve) => holder.listen(stuckPort, '127.0.0.1', resolve));
    try {
      await assert.rejects(stuck.restart(), /EADDRINUSE|exited with code 1/);
    } finally {
      await new Promise((resolve) => holder.close(resolve));
    }
    await stuck.teardown();
  });

  test('a start that fails for another reason fails at once (no retry loop): a root that is not a folder', async () => {
    const s = make({ retryMs: 20_000 });
    await s.restart();
    await s.stop();
    const started = Date.now();
    await assert.rejects(s.restart({ root: path.join(os.tmpdir(), 'mp-no-such-folder-xyz') }), /root is not a folder|exited with code 2/);
    assert.ok(Date.now() - started < 10_000, 'no retry loop');
    await s.teardown();
  });

  test('the printed root is checked: root given means that folder; a script elsewhere means the folder that holds its server/', async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-swroot-'));
    try {
      const s = make();
      const site = path.join(base, 'site');
      fs.mkdirSync(site);
      fs.writeFileSync(path.join(site, 'index.html'), '<!doctype html>');
      await s.restart({ root: site });
      assert.equal((await request({ port: s.port }, '/')).status, 200);
      // another script: a copy of the server, which serves the folder that holds its own server/
      const script = copyServer(path.join(base, 'copy'));
      await s.restart({ script });
      assert.equal(path.resolve(s.root).toLowerCase(), path.resolve(path.join(base, 'copy')).toLowerCase());
      assert.equal((await request({ port: s.port }, '/')).status, 200);
      await s.teardown();

      // a script that says it serves some other folder than the check expects is refused, and its process is stopped
      const liar = path.join(base, 'liar', 'server', 'mp-server.mjs');
      fs.mkdirSync(path.dirname(liar), { recursive: true });
      fs.writeFileSync(liar, "import net from 'node:net';\nconst s = net.createServer().listen(0, '127.0.0.1', () => { console.log('root: /somewhere/else'); console.log('port: ' + s.address().port); });\n");
      const l = make();
      await assert.rejects(l.restart({ script: liar }), /printed root \/somewhere\/else/);
      assert.equal(l.alive(), false);
      await l.teardown();
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  test('after teardown a restart is refused (the test has ended)', async () => {
    const s = make();
    await s.restart();
    await s.teardown();
    await assert.rejects(s.restart(), /the test has ended/);
  });
});
