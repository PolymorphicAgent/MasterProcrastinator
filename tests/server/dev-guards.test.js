// mp-server --dev guards: loopback-only start-up, the Host check, /__dev/ref/<name>/ (brief item 3).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { REPO_ROOT, rawRequest, request, runServer, startServer } from '../helpers/mpserver.js';

/** Every wait for a child mp-server in this file is at least 30 s (another suite on this machine can stall a start for seconds). */
const run = (options) => runServer({ timeout: 30_000, ...options });

const LIVE_1_0 = '8a5ced6cd1fb22e17640323fd145ccae3582c13b';

/** The bytes of a file in a commit, with no line-ending conversion. */
function gitShow(commit, file) {
  return execFileSync('git', ['-c', 'core.autocrlf=false', 'show', `${commit}:${file}`], { cwd: REPO_ROOT, maxBuffer: 64 * 1024 * 1024 });
}

function tagExists(tag) {
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`], { cwd: REPO_ROOT, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe('--dev refuses to start on a non-loopback address', () => {
  test('HOST=0.0.0.0 exits non-zero with a clear message', async () => {
    const r = await run({ args: ['--dev', '--port', '0'], env: { HOST: '0.0.0.0' } });
    assert.notEqual(r.code, 0);
    assert.match(r.stderr, /--dev refuses to bind to HOST="0\.0\.0\.0"/);
    assert.match(r.stderr, /loopback/);
    assert.equal(r.stdout, '', 'it must not have started serving');
  });

  test('--host with a public or LAN address is refused the same way', async () => {
    for (const host of ['0.0.0.0', '::', '192.168.1.20', 'example.com', '10.0.0.1']) {
      const r = await run({ args: ['--dev', '--port', '0', '--host', host] });
      assert.notEqual(r.code, 0, host);
      assert.match(r.stderr, /loopback/, host);
    }
  });

  test('loopback addresses start', async () => {
    for (const host of ['127.0.0.1', 'localhost']) {
      const srv = await startServer({ dev: true, env: { HOST: host } });
      try {
        assert.ok(srv.port > 0);
      } finally {
        await srv.stop();
      }
    }
  });
});

describe('start-up errors', () => {
  test('unknown flag, bad port and a missing --root exit non-zero', async () => {
    for (const args of [['--nope'], ['--port', 'abc'], ['--port', '70000'], ['--port'], ['--root', path.join(REPO_ROOT, 'no-such-folder')]]) {
      const r = await run({ args: ['--dev', ...args] });
      assert.notEqual(r.code, 0, args.join(' '));
      assert.match(r.stderr, /mp-server:/);
    }
  });
});

describe('the Host check (DNS rebinding)', () => {
  let srv;
  before(async () => {
    srv = await startServer({ dev: true });
  });
  after(() => srv.stop());

  test('accepts localhost, 127.0.0.1 and [::1] with the server port, in any case', async () => {
    for (const host of [`localhost:${srv.port}`, `127.0.0.1:${srv.port}`, `[::1]:${srv.port}`, `LocalHost:${srv.port}`]) {
      const r = await request(srv, '/index.html', { headers: { Host: host } });
      assert.equal(r.status, 200, host);
    }
  });

  test('rejects evil.example, another port, no port, and look-alikes', async () => {
    const other = srv.port === 9999 ? 9998 : 9999;
    for (const host of [
      'evil.example',
      `evil.example:${srv.port}`,
      `localhost:${other}`,
      `127.0.0.1:${other}`,
      `[::1]:${other}`,
      'localhost',
      '127.0.0.1',
      `localhost.evil.example:${srv.port}`,
      `127.0.0.1.nip.io:${srv.port}`,
      `0.0.0.0:${srv.port}`,
      `localhost:${srv.port}@evil.example`,
      `[::ffff:127.0.0.1]:${srv.port}`,
    ]) {
      const r = await request(srv, '/index.html', { headers: { Host: host } });
      assert.equal(r.status, 403, `${host} -> ${r.status}`);
      assert.doesNotMatch(r.text, /Master Procrastinator<\/title>/, host);
    }
  });

  test('the check covers every route, HEAD and errors', async () => {
    const h = { Host: 'evil.example' };
    for (const p of ['/', '/.git/config', '/__dev/ref/live1.0/', '/nope', '/css']) {
      assert.equal((await request(srv, p, { headers: h })).status, 403, p);
    }
    assert.equal((await request(srv, '/', { method: 'HEAD', headers: h })).status, 403);
  });

  test('two Host headers are refused', async () => {
    const reply = await new Promise((resolve, reject) => {
      const sock = net.connect(srv.port, '127.0.0.1', () => {
        sock.write(`GET /index.html HTTP/1.1\r\nHost: evil.example\r\nHost: 127.0.0.1:${srv.port}\r\nConnection: close\r\n\r\n`);
      });
      let data = '';
      sock.on('data', (d) => (data += d));
      sock.on('end', () => resolve(data));
      sock.on('error', reject);
    });
    assert.match(reply, /^HTTP\/1\.1 (400|403) /);
  });

  test('an absolute-form target: a good Host gives 400, a bad Host gives 403', async () => {
    const lines = (...l) => l.join('\r\n') + '\r\n\r\n';
    const good = await rawRequest(srv, lines('GET http://evil.example/index.html HTTP/1.1', `Host: 127.0.0.1:${srv.port}`, 'Connection: close'));
    assert.equal(good.status, 400);
    const bad = await rawRequest(srv, lines(`GET http://127.0.0.1:${srv.port}/index.html HTTP/1.1`, 'Host: evil.example', 'Connection: close'));
    assert.equal(bad.status, 403, 'the Host header decides, not the authority in the target');
    assert.doesNotMatch(bad.raw, /Master Procrastinator<\/title>/);
  });

  test('HTTP/1.0: with a good Host it is served, without a Host (or with a bad one) it is 403', async () => {
    const lines = (...l) => l.join('\r\n') + '\r\n\r\n';
    assert.equal((await rawRequest(srv, lines('GET /index.html HTTP/1.0', `Host: 127.0.0.1:${srv.port}`))).status, 200);
    assert.equal((await rawRequest(srv, lines('GET /index.html HTTP/1.0'))).status, 403);
    assert.equal((await rawRequest(srv, lines('GET /index.html HTTP/1.0', 'Host: evil.example'))).status, 403);
  });

  test('the 403 has the security headers and Cache-Control, and never X-MP-Root (an answer before the check says nothing about the checkout)', async () => {
    const lines = (...l) => l.join('\r\n') + '\r\n\r\n';
    const cases = {
      foreign: lines('GET /index.html HTTP/1.1', 'Host: evil.example', 'Connection: close'),
      empty: lines('GET /index.html HTTP/1.1', 'Host:', 'Connection: close'),
      'absent (HTTP/1.0)': lines('GET /index.html HTTP/1.0'),
      duplicated: lines('GET /index.html HTTP/1.1', 'Host: evil.example', `Host: 127.0.0.1:${srv.port}`, 'Connection: close'),
      'foreign, HEAD': lines('HEAD /index.html HTTP/1.1', 'Host: evil.example', 'Connection: close'),
    };
    for (const [name, payload] of Object.entries(cases)) {
      const r = await rawRequest(srv, payload);
      assert.equal(r.status, 403, name);
      const head = r.raw.slice(0, r.raw.indexOf('\r\n\r\n')).toLowerCase();
      assert.doesNotMatch(head, /^x-mp-root:/m, `${name}: no X-MP-Root`);
      assert.match(head, /^x-content-type-options: nosniff\r?$/m, name);
      assert.match(head, /^cache-control: no-cache\r?$/m, name);
      assert.match(head, /^referrer-policy: no-referrer\r?$/m, name);
    }
    // a request that passes the check still has it
    const ok = await request(srv, '/index.html');
    assert.equal(ok.status, 200);
    assert.ok(ok.headers['x-mp-root'], 'a normal dev response carries X-MP-Root');
  });

  test('a trailing-dot Host is refused (localhost. is a different name for the check)', async () => {
    for (const host of [`localhost.:${srv.port}`, `127.0.0.1.:${srv.port}`, `LOCALHOST.:${srv.port}`]) {
      const r = await rawRequest(srv, `GET /index.html HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
      assert.equal(r.status, 403, host);
    }
  });
});

describe('/__dev/ref/<name>/ (dev only)', () => {
  let srv;
  before(async () => {
    srv = await startServer({ dev: true });
  });
  after(() => srv.stop());

  // The CDN URLs classic 1.0 writes in its index.html and the vendored files they become (server/lib/refrewrite.mjs).
  // Spelled out here on purpose, not imported: the test must not follow a mistake in the table.
  const LIVE_1_0_REWRITES = [
    ['src="https://cdn.jsdelivr.net/npm/three@0.149.0/build/three.min.js"', 'src="/vendor/three/0.149.0/build/three.min.js"'],
    ['src="https://cdn.jsdelivr.net/npm/marked/marked.min.js"', 'src="/vendor/marked/15.0.12/marked.min.js"'],
    [
      'href="https://fonts.googleapis.com/css2?family=Share+Tech+Mono&family=Inter:wght@400;600;800&display=swap"',
      'href="/vendor/fonts/2026-12-05/fonts.css"',
    ],
  ];

  test('live1.0 serves the index.html of 8a5ced6, byte for byte except the three CDN URLs (rewritten to vendor/)', async () => {
    const r = await request(srv, '/__dev/ref/live1.0/');
    assert.equal(r.status, 200);
    assert.match(r.headers['content-type'], /^text\/html/);
    let expected = gitShow(LIVE_1_0, 'index.html').toString('latin1');
    for (const [from, to] of LIVE_1_0_REWRITES) {
      assert.equal(expected.split(from).length, 2, `${from} occurs once in classic 1.0`);
      expected = expected.replace(from, () => to);
    }
    assert.deepEqual(r.body, Buffer.from(expected, 'latin1'));
    assert.equal(Number(r.headers['content-length']), r.body.length, 'Content-Length is the rewritten length');
    const same = await request(srv, '/__dev/ref/live1.0/index.html');
    assert.deepEqual(same.body, r.body);
    const head = await request(srv, '/__dev/ref/live1.0/', { method: 'HEAD' });
    assert.equal(Number(head.headers['content-length']), r.body.length);
    assert.equal(head.body.length, 0);
    assert.match(r.text, /onload="onPageLoad\(\)"/, 'classic 1.0 still has its inline onload');
    assert.doesNotMatch(r.text, /cdn\.jsdelivr|fonts\.googleapis|fonts\.gstatic/, 'no CDN URL is left in the copy');
    assert.match(r.text, /href="https:\/\/polimorph\.dev"/, 'an ordinary link to another site is left alone');
  });

  test('the vendored files the rewrite points at are served by the same server, with their MIME types', async () => {
    for (const [, to] of LIVE_1_0_REWRITES) {
      const url = to.replace(/^(src|href)="|"$/g, '');
      const r = await request(srv, url);
      assert.equal(r.status, 200, url);
      assert.match(r.headers['content-type'], url.endsWith('.css') ? /^text\/css/ : /^text\/javascript/, url);
    }
  });

  test('live1.0 serves its other files, with the right types', async () => {
    const js = await request(srv, '/__dev/ref/live1.0/js/app.js?v=1');
    assert.equal(js.status, 200);
    assert.equal(js.headers['content-type'], 'text/javascript; charset=utf-8');
    assert.deepEqual(js.body, gitShow(LIVE_1_0, 'js/app.js'));
    const png = await request(srv, '/__dev/ref/live1.0/img/1920.png');
    assert.equal(png.status, 200);
    assert.deepEqual(png.body, gitShow(LIVE_1_0, 'img/1920.png'));
  });

  test('a copy is served without a CSP, and it is not the working tree', async () => {
    const r = await request(srv, '/__dev/ref/live1.0/');
    assert.equal(r.headers['content-security-policy'], undefined);
    assert.ok(r.headers['x-mp-root']);
  });

  test('a directory without a slash redirects inside the same ref', async () => {
    const r = await request(srv, '/__dev/ref/live1.0');
    assert.equal(r.status, 301);
    assert.equal(r.headers.location, '/__dev/ref/live1.0/');
    const d = await request(srv, '/__dev/ref/live1.0/js');
    assert.equal(d.status, 301);
    assert.equal(d.headers.location, '/__dev/ref/live1.0/js/');
  });

  test('an unknown name is 404, however it is spelled', async () => {
    for (const p of [
      '/__dev/ref/nope/',
      '/__dev/ref/nope/index.html',
      '/__dev/ref/',
      '/__dev/ref',
      '/__dev/ref/__proto__/',
      '/__dev/ref/constructor/',
      '/__dev/ref/toString/',
      '/__dev/ref/LIVE1.0/',
      '/__dev/ref/8a5ced6cd1fb22e17640323fd145ccae3582c13b/',
      '/__dev/ref/HEAD/',
      '/__dev/ref/main/',
      '/__dev/other/',
      '/__dev/other',
      '/__dev/',
      '/__dev',
    ]) {
      const r = await request(srv, p);
      assert.equal(r.status, 404, `${p} -> ${r.status}`);
    }
  });

  test('cp1 is 404 while the tag v1.1 does not exist (200 once CP-1 has been tagged)', async () => {
    const r = await request(srv, '/__dev/ref/cp1/');
    assert.equal(r.status, tagExists('v1.1') ? 200 : 404);
  });

  test('cp2b is 404 while the tag v1.3 does not exist', async () => {
    const r = await request(srv, '/__dev/ref/cp2b/');
    assert.equal(r.status, tagExists('v1.3') ? 200 : 404);
  });

  test('traversal and dotfiles inside a ref are 404, like a missing file (v1.1.5)', async () => {
    for (const p of ['/__dev/ref/live1.0/../../package.json', '/__dev/ref/live1.0/..%2f..%2fpackage.json', '/__dev/ref/live1.0/.git/config', '/__dev/ref/live1.0/%2e%2e/']) {
      const r = await request(srv, p);
      assert.equal(r.status, 404, `${p} -> ${r.status}`);
      assert.equal(r.text, 'Not found\n', p);
    }
    assert.equal((await request(srv, '/__dev/ref/live1.0/no-such-file.js')).status, 404);
    assert.equal((await request(srv, '/__dev/ref/live1.0/package.json')).status, 404, 'the copy holds commit 8a5ced6, not the working tree');
  });

  test('a ref name never reaches a shell: shell metacharacters are just an unknown name', async () => {
    for (const p of ['/__dev/ref/live1.0%3Becho%20x/', '/__dev/ref/%24(id)/', '/__dev/ref/live1.0%26%26id/', '/__dev/ref/%60id%60/']) {
      const r = await request(srv, p);
      assert.equal(r.status, 404, p);
    }
  });
});
