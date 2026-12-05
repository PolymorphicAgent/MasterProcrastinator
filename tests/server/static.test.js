// mp-server --dev: static serving, safe paths, query handling, MIME types, headers (brief item 3).
// Real HTTP against real server processes on free ports.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { REPO_ROOT, request, startServer } from '../helpers/mpserver.js';

/** A throwaway site: index.html, js/app.js, a secret outside the root, and links that try to escape. */
function makeSite() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-site-'));
  const root = path.join(base, 'site');
  const outside = path.join(base, 'outside');
  fs.mkdirSync(path.join(root, 'js'), { recursive: true });
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  fs.mkdirSync(path.join(root, 'tests', 'harness'), { recursive: true });
  fs.mkdirSync(path.join(root, '.git'));
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html><title>site</title>');
  fs.writeFileSync(path.join(root, 'js', 'app.js'), 'console.log(1);');
  fs.writeFileSync(path.join(root, 'docs', 'index.html'), 'docs index');
  fs.writeFileSync(path.join(root, 'tests', 'harness', 'page.html'), 'harness page');
  fs.writeFileSync(path.join(root, '.git', 'config'), 'git config');
  fs.writeFileSync(path.join(root, '.env'), 'SECRET=1');
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'outside secret');
  // A directory junction on Windows, a symlink elsewhere: both resolve outside the root.
  const kind = process.platform === 'win32' ? 'junction' : 'dir';
  fs.symlinkSync(outside, path.join(root, 'escape'), kind);
  // A link that stays inside the root is fine.
  fs.symlinkSync(path.join(root, 'js'), path.join(root, 'jslink'), kind);
  // An alias of the dev-only folder: production must refuse it by real path, not only by spelling.
  fs.symlinkSync(path.join(root, 'tests', 'harness'), path.join(root, 'alias'), kind);
  return { base, root };
}

describe('mp-server --dev on this checkout', () => {
  let srv;
  before(async () => {
    srv = await startServer({ dev: true });
  });
  after(() => srv.stop());

  test('prints its absolute root (this checkout) and the chosen port', () => {
    assert.equal(path.resolve(srv.root), REPO_ROOT);
    assert.ok(path.isAbsolute(srv.root));
    assert.ok(srv.port > 0 && srv.port !== 8080 && srv.port !== 8090 && srv.port !== 8191);
    assert.match(srv.output(), new RegExp(`^port: ${srv.port}$`, 'm'));
  });

  test('serves classic index.html at / and /index.html', async () => {
    for (const p of ['/', '/index.html']) {
      const r = await request(srv, p);
      assert.equal(r.status, 200, p);
      assert.match(r.headers['content-type'], /^text\/html; charset=utf-8$/);
      assert.match(r.text, /Master Procrastinator/);
    }
  });

  test('the query is split off at the first literal "?" of the raw target', async () => {
    const plain = await request(srv, '/index.html');
    const a = await request(srv, '/index.html?v=1');
    assert.equal(a.status, 200);
    assert.deepEqual(a.body, plain.body);
    const b = await request(srv, '/index.html?../../.git/config');
    assert.equal(b.status, 200);
    assert.deepEqual(b.body, plain.body);
    const c = await request(srv, '/index.html?%2e%2e%2f%00');
    assert.equal(c.status, 200);
  });

  test('a %3F is an ordinary character after decoding, never a query split', async () => {
    const r = await request(srv, '/js/app.js%3Fv=1.1');
    assert.equal(r.status, 404);
    const r2 = await request(srv, '/js/app.js%3f');
    assert.equal(r2.status, 404);
  });

  test('MIME types come from the path without the query', async () => {
    const js = await request(srv, '/js/app.js?v=1.1');
    assert.equal(js.status, 200);
    assert.equal(js.headers['content-type'], 'text/javascript; charset=utf-8');
    assert.equal((await request(srv, '/css/styles.css?v=1.1')).headers['content-type'], 'text/css; charset=utf-8');
    assert.equal((await request(srv, '/img/1920.png')).headers['content-type'], 'image/png');
    assert.equal((await request(srv, '/ABOUT.md')).headers['content-type'], 'text/markdown; charset=utf-8');
  });

  test('traversal is refused in every encoding', async () => {
    const refused = [
      '/../package.json',
      '/js/../../package.json',
      '/..%2fpackage.json',
      '/..%2Fpackage.json',
      '/%2e%2e/package.json',
      '/%2e%2e%2fpackage.json',
      '/js/..%2f..%2fpackage.json',
      '/..%5cpackage.json',
      '/js%5c..%5cindex.html',
      '/index.html%00.png',
      '/%00',
      '/js/app.js%00',
    ];
    for (const p of refused) {
      const r = await request(srv, p);
      assert.ok([400, 403].includes(r.status), `${p} must be refused outright, got ${r.status}`);
      assert.doesNotMatch(r.text, /"name": "master-procrastinator"/, p);
    }
    // Double-encoded: decodes once to the ordinary (missing) file name "%2e%2e", so it is a plain 404.
    assert.equal((await request(srv, '/%252e%252e/package.json')).status, 404);
  });

  test('malformed percent-encoding and a non-path target are 400', async () => {
    assert.equal((await request(srv, '/%')).status, 400);
    assert.equal((await request(srv, '/%zz')).status, 400);
    assert.equal((await request(srv, '/%e0%a4%a')).status, 400);
    assert.equal((await request(srv, '*')).status, 400);
  });

  test('dotfiles and .git are refused, whatever the spelling', async () => {
    const attempts = [
      '/.git/config',
      '/.git/',
      '/.git',
      '/.GIT/config',
      '/%2egit/config',
      '/%2Egit%2Fconfig',
      '/.gitattributes',
      '/.gitignore',
      '/.claude/launch.json',
      '/js/.hidden',
      '/./.git/config',
    ];
    for (const p of attempts) {
      const r = await request(srv, p);
      assert.equal(r.status, 403, `${p} -> ${r.status}`);
    }
  });

  test('Windows path tricks are refused (drive letters, streams, trailing dots, short names)', async () => {
    for (const p of ['/NUL', '/aux.txt', '/COM1', '/index.html::$DATA', '/C:/Windows/win.ini', '/index.html.', '/index.html%20', '/GIT~1/config', '/PROGRA~1/x']) {
      const r = await request(srv, p);
      assert.ok([403, 404].includes(r.status), `${p} -> ${r.status}`);
    }
    assert.equal((await request(srv, '/.GIT~1/config')).status, 403);
    assert.equal((await request(srv, '/GIT~1/config')).status, 403);
  });

  test('a directory without a trailing slash redirects to a path built from clean segments', async () => {
    const r = await request(srv, '/css');
    assert.equal(r.status, 301);
    assert.equal(r.headers.location, '/css/');
    const twice = await request(srv, '//css');
    assert.equal(twice.status, 301);
    assert.equal(twice.headers.location, '/css/', 'must not become //css/ (a protocol-relative URL)');
    const q = await request(srv, '/css?x=1');
    assert.equal(q.headers.location, '/css/?x=1');
    assert.equal((await request(srv, '/css/')).status, 404, 'no directory listings');
  });

  test('only GET and HEAD; HEAD has headers and no body', async () => {
    const post = await request(srv, '/index.html', { method: 'POST' });
    assert.equal(post.status, 405);
    assert.equal(post.headers.allow, 'GET, HEAD');
    const head = await request(srv, '/index.html', { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.body.length, 0);
    assert.ok(Number(head.headers['content-length']) > 1000);
  });

  test('the security headers (CSP is off until v1.1.1), no HSTS in dev, no Clear-Site-Data', async () => {
    const r = await request(srv, '/index.html');
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['referrer-policy'], 'no-referrer');
    assert.equal(r.headers['cross-origin-opener-policy'], 'same-origin');
    assert.match(r.headers['permissions-policy'], /camera=\(\)/);
    assert.match(r.headers['permissions-policy'], /microphone=\(\)/);
    assert.match(r.headers['permissions-policy'], /geolocation=\(\)/);
    assert.equal(r.headers['strict-transport-security'], undefined);
    assert.equal(r.headers['clear-site-data'], undefined);
    assert.equal(r.headers['content-security-policy'], undefined);
  });

  test('X-MP-Root is sent on every response, errors included', async () => {
    for (const p of ['/index.html', '/nope', '/.git/config', '/..%2f']) {
      const r = await request(srv, p);
      assert.ok(r.headers['x-mp-root'], p);
      assert.equal(path.resolve(decodeURIComponent(r.headers['x-mp-root'])), REPO_ROOT);
    }
  });
});

describe('mp-server on a --root folder', () => {
  let site;
  let srv;
  before(async () => {
    site = makeSite();
    srv = await startServer({ dev: true, root: site.root });
  });
  after(async () => {
    await srv.stop();
    fs.rmSync(site.base, { recursive: true, force: true });
  });

  test('--root serves that folder and prints it', async () => {
    assert.equal(path.resolve(srv.root), path.resolve(site.root));
    const r = await request(srv, '/');
    assert.match(r.text, /<title>site<\/title>/);
    assert.equal((await request(srv, '/docs/')).text, 'docs index');
  });

  test('a junction (win32) or symlink (POSIX) that leads out of the root is refused', async () => {
    for (const p of ['/escape/secret.txt', '/escape/', '/escape', '/escape/../secret.txt', '/escape%2fsecret.txt']) {
      const r = await request(srv, p);
      assert.ok([403, 404].includes(r.status), `${p} -> ${r.status}`);
      assert.doesNotMatch(r.text, /outside secret/, p);
    }
    assert.equal((await request(srv, '/escape/secret.txt')).status, 403);
  });

  test('a link that stays inside the root is served', async () => {
    const r = await request(srv, '/jslink/app.js');
    assert.equal(r.status, 200);
    assert.equal(r.text, 'console.log(1);');
  });

  test('dotfiles and .git in the served folder are refused', async () => {
    assert.equal((await request(srv, '/.git/config')).status, 403);
    assert.equal((await request(srv, '/.env')).status, 403);
  });

  test('tests/harness/ is served in dev mode', async () => {
    assert.equal((await request(srv, '/tests/harness/page.html')).text, 'harness page');
  });
});

describe('mp-server without --dev', () => {
  let site;
  let srv;
  before(async () => {
    site = makeSite();
    srv = await startServer({ dev: false, root: site.root });
  });
  after(async () => {
    await srv.stop();
    fs.rmSync(site.base, { recursive: true, force: true });
  });

  test('serves the site, with HSTS, and without X-MP-Root on any response', async () => {
    for (const p of ['/', '/js/app.js', '/nope', '/.git/config', '/__dev/ref/live1.0/', '/tests/harness/page.html']) {
      const r = await request(srv, p);
      assert.equal(r.headers['x-mp-root'], undefined, p);
      assert.equal(r.headers['strict-transport-security'], 'max-age=31536000', p);
      assert.equal(r.headers['clear-site-data'], undefined, p);
    }
    assert.equal((await request(srv, '/')).status, 200);
  });

  test('no dev-only feature responds', async () => {
    for (const p of [
      '/__dev/ref/live1.0/',
      '/__dev/ref/live1.0/index.html',
      '/__dev/ref/nope/',
      '/__dev/',
      '/__DEV/ref/live1.0/',
      '/tests/harness/page.html',
      '/Tests/Harness/page.html',
      '/tests/harness./page.html',
      '/tests/%68arness/page.html',
      '/tests/harness',
      '/alias/page.html', // a link to the dev-only folder is refused by its real path
    ]) {
      const r = await request(srv, p);
      assert.ok(r.status === 404 || r.status === 403, `${p} -> ${r.status}`);
      assert.doesNotMatch(r.text, /harness page/, p);
    }
  });

  test('no Host check outside --dev (it sits behind a proxy there)', async () => {
    const r = await request(srv, '/', { headers: { Host: 'todo.polimorph.dev' } });
    assert.equal(r.status, 200);
  });

  test('the junction/symlink escape and traversal are refused here too', async () => {
    assert.equal((await request(srv, '/escape/secret.txt')).status, 403);
    assert.equal((await request(srv, '/..%2foutside%2fsecret.txt')).status, 403);
    assert.equal((await request(srv, '/.env')).status, 403);
  });
});
