// mp-server: static serving, safe paths, query handling, MIME types, headers (v1.1.0's brief item 3, rewritten for v1.1.5's
// allowlist: every refusal is the same 404, links are checked by their real path). The allowlist's own cases are in
// allowlist.test.js. Real HTTP against real server processes on free ports.
//
// A request that expects classic's content (the document, js/, css/, img/, ABOUT.md) builds its URL from
// tests/helpers/urls.js, so it is at /v1/ since the switch-over; the rest are facts about the root
// (dotfiles, traversal, headers, methods) or run against the throwaway makeSite() folder.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { createMpServer } from '../../server/lib/create-server.mjs';
import { MEMORY_FILE_LIMIT } from '../../server/lib/static.mjs';
import { REPO_ROOT, rawRequest, request, startServer } from '../helpers/mpserver.js';
import { APP_PAGE, canonicalPath, classicPath } from '../helpers/paths.js';
import { CLASSIC_URL, classicUrl } from '../helpers/urls.js';

/**
 * A throwaway site: index.html, src/app.js, a secret outside the root, and links that try to escape. The links sit inside an
 * allowed folder (src/, vendor/), so they reach the allowlist's second check (the real path); the same names at the root
 * are 404 at the first check, before the file system is touched.
 */
function makeSite() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-site-'));
  const root = path.join(base, 'site');
  const outside = path.join(base, 'outside');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.mkdirSync(path.join(root, 'vendor'), { recursive: true });
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  fs.mkdirSync(path.join(root, 'tests', 'harness'), { recursive: true });
  fs.mkdirSync(path.join(root, '.git'));
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html><title>site</title>');
  fs.writeFileSync(path.join(root, 'src', 'app.js'), 'console.log(1);');
  fs.writeFileSync(path.join(root, 'docs', 'index.html'), 'docs index');
  fs.writeFileSync(path.join(root, 'tests', 'harness', 'page.html'), 'harness page');
  fs.writeFileSync(path.join(root, '.git', 'config'), 'git config');
  fs.writeFileSync(path.join(root, '.env'), 'SECRET=1');
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'outside secret');
  // A directory junction on Windows, a symlink elsewhere: both resolve outside the root.
  const kind = process.platform === 'win32' ? 'junction' : 'dir';
  fs.symlinkSync(outside, path.join(root, 'src', 'escape'), kind);
  // A link inside an allowed folder to another allowed folder is fine (its real path is allowlisted too).
  fs.symlinkSync(path.join(root, 'src'), path.join(root, 'vendor', 'srclink'), kind);
  // An alias of the dev-only folder: production must refuse it by real path, not only by spelling; dev serves it.
  fs.symlinkSync(path.join(root, 'tests', 'harness'), path.join(root, 'src', 'alias'), kind);
  // The same three links at the root: not allowlisted names, so 404 at the first check, in both modes.
  fs.symlinkSync(outside, path.join(root, 'escape'), kind);
  fs.symlinkSync(path.join(root, 'src'), path.join(root, 'srclink'), kind);
  fs.symlinkSync(path.join(root, 'tests', 'harness'), path.join(root, 'alias'), kind);
  return { base, root };
}

// v1.7.0, items 6 and 7: the manifest is served with the root's headers, the icons are served, and the two files the version
// deleted are plain 404s. img/ is served whole, so only the file's absence makes /img/1920.png one.
for (const dev of [true, false]) {
  describe(`the manifest and the images on this checkout, ${dev ? 'dev' : 'production'} mode (v1.7.0)`, () => {
    let srv;
    before(async () => {
      srv = await startServer({ dev });
    });
    after(() => srv.stop());

    test("/manifest.webmanifest is a 200 with its type, no-cache and the root's headers, and no CSP (it is not a document)", async () => {
      const root = await request(srv, '/');
      const r = await request(srv, '/manifest.webmanifest');
      assert.equal(r.status, 200);
      assert.equal(r.headers['content-type'], 'application/manifest+json; charset=utf-8');
      assert.equal(r.headers['cache-control'], 'no-cache');
      const names = ['x-content-type-options', 'referrer-policy', 'cross-origin-opener-policy', 'permissions-policy', 'strict-transport-security'];
      for (const name of names) assert.equal(r.headers[name], root.headers[name], name);
      assert.equal(r.headers['x-content-type-options'], 'nosniff');
      assert.equal(r.headers['strict-transport-security'] === undefined, dev, 'HSTS in production only');
      assert.equal(r.headers['content-security-policy'], undefined);
      assert.ok(r.body.equals(fs.readFileSync(path.join(REPO_ROOT, 'manifest.webmanifest'))), 'the bytes of the file');
    });

    test('the new images are served as images', async () => {
      for (const name of ['logo-140.png', 'logo-280.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png']) {
        const r = await request(srv, `/img/${name}`);
        assert.equal(r.status, 200, name);
        assert.equal(r.headers['content-type'], 'image/png', name);
      }
    });

    test('/latest.json and /img/1920.png are 404', async () => {
      for (const p of ['/latest.json', '/img/1920.png']) {
        const r = await request(srv, p);
        assert.equal(r.status, 404, p);
        assert.equal(r.text, 'Not found\n', p);
      }
    });
  });
}

describe('mp-server --dev on this checkout', () => {
  let srv;
  before(async () => {
    srv = await startServer({ dev: true });
  });
  after(() => srv.stop());

  test('prints its absolute root (this checkout) and the chosen port', () => {
    assert.equal(canonicalPath(srv.root), canonicalPath(REPO_ROOT));
    assert.ok(path.isAbsolute(srv.root));
    assert.ok(srv.port > 0 && srv.port !== 8080 && srv.port !== 8090 && srv.port !== 8191);
    assert.match(srv.output(), new RegExp(`^port: ${srv.port}$`, 'm'));
  });

  // Changes on purpose at the switch-over (v1.3.9): / and /index.html are the new app's page; classic's is at /v1/ (CLASSIC_URL, classicUrl).
  test('serves the new app\'s index.html (real mode) at / and /index.html', async () => {
    const page = fs.readFileSync(path.join(REPO_ROOT, APP_PAGE));
    for (const p of ['/', '/index.html']) {
      const r = await request(srv, p);
      assert.equal(r.status, 200, p);
      assert.match(r.headers['content-type'], /^text\/html; charset=utf-8$/);
      assert.ok(r.body.equals(page), `${p}: the bytes of index.html`);
      assert.match(r.text, /<meta name="mp-mode" content="real">/);
    }
  });

  test('serves classic index.html at /v1/ and /v1/index.html', async () => {
    const page = fs.readFileSync(classicPath('index.html'));
    for (const p of [CLASSIC_URL, classicUrl('index.html')]) {
      const r = await request(srv, p);
      assert.equal(r.status, 200, p);
      assert.match(r.headers['content-type'], /^text\/html; charset=utf-8$/);
      assert.ok(r.body.equals(page), `${p}: the bytes of v1/index.html`);
      assert.match(r.text, /Master Procrastinator/);
    }
  });

  // Mutation: js/ or css/ back in SITE (the old root's files would be served again).
  test('classic\'s old root files are gone: /js/app.js and /css/styles.css are plain 404s (they live at /v1/), and so is /real.html', async () => {
    for (const p of ['/js/app.js', '/css/styles.css', '/js/', '/css/', '/js', '/css', '/real.html']) {
      const r = await request(srv, p);
      assert.equal(r.status, 404, p);
      assert.equal(r.text, 'Not found\n', p);
    }
    assert.equal((await request(srv, '/v1/js/app.js')).status, 200, 'the classic copy is served');
  });

  test('the query is split off at the first literal "?" of the raw target', async () => {
    const plain = await request(srv, classicUrl('index.html'));
    const a = await request(srv, classicUrl('index.html?v=1'));
    assert.equal(a.status, 200);
    assert.deepEqual(a.body, plain.body);
    const b = await request(srv, classicUrl('index.html?../../.git/config'));
    assert.equal(b.status, 200);
    assert.deepEqual(b.body, plain.body);
    const c = await request(srv, classicUrl('index.html?%2e%2e%2f%00'));
    assert.equal(c.status, 200);
  });

  test('a %3F is an ordinary character after decoding, never a query split', async () => {
    const r = await request(srv, classicUrl('js/app.js%3Fv=1.1'));
    assert.equal(r.status, 404);
    const r2 = await request(srv, classicUrl('js/app.js%3f'));
    assert.equal(r2.status, 404);
  });

  test('MIME types come from the path without the query', async () => {
    const js = await request(srv, classicUrl('js/app.js?v=1.1'));
    assert.equal(js.status, 200);
    assert.equal(js.headers['content-type'], 'text/javascript; charset=utf-8');
    assert.equal((await request(srv, classicUrl('css/styles.css?v=1.1'))).headers['content-type'], 'text/css; charset=utf-8');
    assert.equal((await request(srv, classicUrl('img/1920.png'))).headers['content-type'], 'image/png');
    assert.equal((await request(srv, classicUrl('ABOUT.md'))).headers['content-type'], 'text/markdown; charset=utf-8');
  });

  test('a vendor/ file with the version query is served as the file, with its MIME type (v1.1.1)', async () => {
    // vendor/ is at the repository root, a sibling of classic's folder, not inside it (so no classicUrl()): classic's
    // index.html reaches it as `vendor/…?v=<major>.<minor>` (the cases' `?v=1.0` stays: any query is ignored); the snapshot at
    // /v1/ has its own copy, `v1/vendor/` (v1.3.0), served `no-cache` (tests/server/v1.test.js).
    const cases = [
      ['/vendor/three/0.149.0/build/three.min.js?v=1.0', 'text/javascript; charset=utf-8', 'three/0.149.0/build/three.min.js'],
      ['/vendor/marked/15.0.12/marked.min.js?v=1.0', 'text/javascript; charset=utf-8', 'marked/15.0.12/marked.min.js'],
      ['/vendor/fonts/2026-12-05/fonts.css?v=1.0', 'text/css; charset=utf-8', 'fonts/2026-12-05/fonts.css'],
      ['/vendor/@fontsource/inter/5.3.0/files/inter-latin-400-normal.woff2?v=1.0', 'font/woff2', '@fontsource/inter/5.3.0/files/inter-latin-400-normal.woff2'],
    ];
    for (const [url, type, file] of cases) {
      const withQuery = await request(srv, url);
      assert.equal(withQuery.status, 200, url);
      assert.equal(withQuery.headers['content-type'], type, url);
      const bare = await request(srv, url.split('?')[0]);
      assert.equal(bare.status, 200, url);
      // Byte for byte, not by length: the bare and the query responses, and both against the file on disk.
      const onDisk = fs.readFileSync(path.join(REPO_ROOT, 'vendor', file));
      assert.equal(Buffer.compare(withQuery.body, bare.body), 0, `${url}: the query changes nothing`);
      assert.equal(Buffer.compare(withQuery.body, onDisk), 0, `${url}: the bytes of the file on disk`);
      assert.equal(Buffer.compare(bare.body, onDisk), 0, `${url}: the bare URL serves the bytes of the file on disk`);
    }
  });

  test('traversal is refused in every encoding (404, like a missing file)', async () => {
    const refused = [
      '/../package.json',
      '/src/../../package.json',
      '/..%2fpackage.json',
      '/..%2Fpackage.json',
      '/%2e%2e/package.json',
      '/%2e%2e%2fpackage.json',
      '/src/..%2f..%2fpackage.json',
      '/..%5cpackage.json',
      '/src%5c..%5cindex.html',
      '/index.html%00.png',
      '/%00',
      '/src/app.js%00',
    ];
    for (const p of refused) {
      const r = await request(srv, p);
      assert.equal(r.status, 404, `${p} must be refused as a missing file, got ${r.status}`);
      assert.equal(r.text, 'Not found\n', p);
      assert.doesNotMatch(r.text, /"name": "master-procrastinator"/, p);
    }
    // Double-encoded: decodes once to the ordinary (missing) file name "%2e%2e", so it is a plain 404 as well.
    assert.equal((await request(srv, '/%252e%252e/package.json')).status, 404);
  });

  test('malformed percent-encoding and a non-path target are 400', async () => {
    assert.equal((await request(srv, '/%')).status, 400);
    assert.equal((await request(srv, '/%zz')).status, 400);
    assert.equal((await request(srv, '/%e0%a4%a')).status, 400);
    assert.equal((await request(srv, '*')).status, 400);
  });

  test('dotfiles and .git are 404, whatever the spelling', async () => {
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
      '/src/.hidden',
      '/./.git/config',
    ];
    for (const p of attempts) {
      const r = await request(srv, p);
      assert.equal(r.status, 404, `${p} -> ${r.status}`);
      assert.equal(r.text, 'Not found\n', p);
    }
  });

  test('Windows path tricks are refused (drive letters, streams, trailing dots, short names)', async () => {
    for (const p of ['/NUL', '/aux.txt', '/COM1', '/index.html::$DATA', '/C:/Windows/win.ini', '/index.html.', '/index.html%20', '/GIT~1/config', '/PROGRA~1/x']) {
      const r = await request(srv, p);
      assert.equal(r.status, 404, `${p} -> ${r.status}`);
    }
    assert.equal((await request(srv, '/.GIT~1/config')).status, 404);
    assert.equal((await request(srv, '/GIT~1/config')).status, 404);
    // inside an allowed folder too, where the first check can't refuse them by their directory
    for (const p of ['/js/GIT~1', '/js/app.js.', '/js/app.js%20', '/js/a:b', '/js/app.js::$DATA', '/js/NUL', '/js/aux.txt']) {
      assert.equal((await request(srv, classicUrl(p.slice(1)))).status, 404, p);
    }
  });

  test('a directory without a trailing slash redirects to a path built from clean segments', async () => {
    const r = await request(srv, classicUrl('css'));
    assert.equal(r.status, 301);
    assert.equal(r.headers.location, classicUrl('css/'));
    const twice = await request(srv, `/${classicUrl('css')}`);
    assert.equal(twice.status, 301);
    assert.equal(twice.headers.location, classicUrl('css/'), 'must not become //css/ (a protocol-relative URL)');
    const q = await request(srv, classicUrl('css?x=1'));
    assert.equal(q.headers.location, `${classicUrl('css/')}?x=1`);
    assert.equal((await request(srv, classicUrl('css/'))).status, 404, 'no directory listings');
  });

  test('only GET and HEAD; HEAD has headers and no body', async () => {
    const post = await request(srv, classicUrl('index.html'), { method: 'POST' });
    assert.equal(post.status, 405);
    assert.equal(post.headers.allow, 'GET, HEAD');
    const head = await request(srv, classicUrl('index.html'), { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.body.length, 0);
    assert.ok(Number(head.headers['content-length']) > 1000);
  });

  test('the security headers (the CSP itself: csp.test.js), no HSTS in dev, no Clear-Site-Data', async () => {
    const r = await request(srv, '/index.html');
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['referrer-policy'], 'no-referrer');
    assert.equal(r.headers['cross-origin-opener-policy'], 'same-origin');
    assert.match(r.headers['permissions-policy'], /camera=\(\)/);
    assert.match(r.headers['permissions-policy'], /microphone=\(\)/);
    assert.match(r.headers['permissions-policy'], /geolocation=\(\)/);
    assert.equal(r.headers['strict-transport-security'], undefined);
    assert.equal(r.headers['clear-site-data'], undefined);
    assert.ok(r.headers['content-security-policy'], 'classic documents carry the CSP (v1.1.1)');
  });

  test('X-MP-Root is sent on every response, errors included', async () => {
    for (const p of ['/index.html', '/nope', '/.git/config', '/..%2f']) {
      const r = await request(srv, p);
      assert.ok(r.headers['x-mp-root'], p);
      assert.equal(canonicalPath(decodeURIComponent(r.headers['x-mp-root'])), canonicalPath(REPO_ROOT));
    }
  });
});

describe('mp-server --dev on a root reached through a symlink or junction (v1.1.6)', () => {
  // The server prints and sends the root as it was given (path.resolve, no realpath), so a checkout reached through a link
  // is named by the link while the test knows the real folder: the roots compare by canonicalPath.
  let site;
  let link;
  let srv;
  before(async () => {
    site = makeSite();
    link = path.join(site.base, 'link-to-site');
    fs.symlinkSync(site.root, link, process.platform === 'win32' ? 'junction' : 'dir');
    srv = await startServer({ dev: true, root: link });
  });
  after(async () => {
    await srv.stop();
    fs.rmSync(site.base, { recursive: true, force: true });
  });

  test('the printed root and X-MP-Root name the link, and compare equal to the real folder by canonicalPath', async () => {
    assert.notEqual(path.resolve(srv.root), path.resolve(site.root), 'the server printed the root as it was given');
    assert.equal(canonicalPath(srv.root), canonicalPath(site.root));
    const r = await request(srv, '/');
    assert.match(r.text, /<title>site<\/title>/);
    assert.equal(canonicalPath(decodeURIComponent(r.headers['x-mp-root'])), canonicalPath(site.root));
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
    assert.equal(canonicalPath(srv.root), canonicalPath(site.root));
    const r = await request(srv, '/');
    assert.match(r.text, /<title>site<\/title>/);
    // docs/ exists in the folder but is not on the allowlist: a 404 case, with its slash, without it and by file.
    for (const p of ['/docs/', '/docs', '/docs/index.html']) {
      const d = await request(srv, p);
      assert.equal(d.status, 404, p);
      assert.equal(d.headers.location, undefined, `${p}: a private directory gets no redirect`);
      assert.doesNotMatch(d.text, /docs index/, p);
    }
  });

  test('a junction (win32) or symlink (POSIX) inside an allowed folder that leads out of the root is 404 by the second check', async () => {
    for (const p of ['/src/escape/secret.txt', '/src/escape/', '/src/escape', '/src/escape/../secret.txt', '/src/escape%2fsecret.txt']) {
      const r = await request(srv, p);
      assert.equal(r.status, 404, `${p} -> ${r.status}`);
      assert.equal(r.headers.location, undefined, p);
      assert.doesNotMatch(r.text, /outside secret/, p);
    }
  });

  test('the same links at the root are 404 at the first check', async () => {
    for (const p of ['/escape/secret.txt', '/escape/', '/escape', '/escape/../secret.txt', '/escape%2fsecret.txt', '/srclink/app.js', '/alias/page.html']) {
      const r = await request(srv, p);
      assert.equal(r.status, 404, `${p} -> ${r.status}`);
      assert.doesNotMatch(r.text, /outside secret/, p);
    }
  });

  test('a junction or symlink created after the server started is refused too (the real path is checked per request)', async () => {
    const kind = process.platform === 'win32' ? 'junction' : 'dir';
    fs.symlinkSync(path.join(site.base, 'outside'), path.join(site.root, 'src', 'late-escape'), kind);
    for (const p of ['/src/late-escape/secret.txt', '/src/late-escape/', '/src/late-escape']) {
      const r = await request(srv, p);
      assert.equal(r.status, 404, `${p} -> ${r.status}`);
      assert.doesNotMatch(r.text, /outside secret/, p);
    }
  });

  test('a link inside an allowed folder to another allowed folder is served, and its directory form redirects', async () => {
    const r = await request(srv, '/vendor/srclink/app.js');
    assert.equal(r.status, 200);
    assert.equal(r.text, 'console.log(1);');
    const d = await request(srv, '/vendor/srclink');
    assert.equal(d.status, 301);
    assert.equal(d.headers.location, '/vendor/srclink/');
  });

  test('dotfiles and .git in the served folder are 404', async () => {
    assert.equal((await request(srv, '/.git/config')).status, 404);
    assert.equal((await request(srv, '/.env')).status, 404);
  });

  test('tests/harness/ is served in dev mode, also through a link inside an allowed folder', async () => {
    assert.equal((await request(srv, '/tests/harness/page.html')).text, 'harness page');
    assert.equal((await request(srv, '/src/alias/page.html')).text, 'harness page');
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
    for (const p of ['/', '/src/app.js', '/nope', '/.git/config', '/__dev/ref/live1.0/', '/tests/harness/page.html']) {
      const r = await request(srv, p);
      assert.equal(r.headers['x-mp-root'], undefined, p);
      assert.equal(r.headers['strict-transport-security'], 'max-age=31536000', p);
      assert.equal(r.headers['clear-site-data'], undefined, p);
    }
    assert.equal((await request(srv, '/')).status, 200);
  });

  test('no dev-only feature responds: every one is a plain 404, the same as a missing file', async () => {
    for (const p of [
      '/__dev/ref/live1.0/',
      '/__dev/ref/live1.0/index.html',
      '/__dev/ref/nope/',
      '/__dev/',
      '/__DEV/ref/live1.0/',
      '/%5f%5fdev/ref/live1.0/', // the prefix is matched after decoding, in any case
      '/%5F%5FDEV/ref/live1.0/',
      '//__dev/ref/live1.0/',
      '/__dev//ref/live1.0',
      '/tests/harness/page.html',
      '/Tests/Harness/page.html',
      '/tests/harness./page.html',
      '/tests/%68arness/page.html',
      '/tests/harness',
      '/alias/page.html', // a link at the root: not allowlisted, 404 at the first check
      '/src/alias/page.html', // a link inside an allowed folder to the dev-only folder is refused by its real path
      '/src/alias/',
      '/src/alias',
    ]) {
      const r = await request(srv, p);
      assert.equal(r.status, 404, `${p} -> ${r.status}`);
      assert.equal(r.text, 'Not found\n', p);
      assert.equal(r.headers.location, undefined, p);
      assert.doesNotMatch(r.text, /harness page/, p);
    }
  });

  test('links created after start-up inside src/: one out of the root and one to tests/harness/ are 404, a link to the root only serves what is allowed', async () => {
    const kind = process.platform === 'win32' ? 'junction' : 'dir';
    fs.symlinkSync(path.join(site.base, 'outside'), path.join(site.root, 'src', 'late-escape'), kind);
    fs.symlinkSync(path.join(site.root, 'tests', 'harness'), path.join(site.root, 'src', 'late-alias'), kind);
    fs.symlinkSync(site.root, path.join(site.root, 'src', 'late-self'), kind);
    assert.equal((await request(srv, '/src/late-escape/secret.txt')).status, 404);
    assert.equal((await request(srv, '/src/late-alias/page.html')).status, 404);
    assert.equal((await request(srv, '/src/late-self/src/app.js')).status, 200, 'a link to the root serves what is allowed');
    assert.equal((await request(srv, '/src/late-self/docs/index.html')).status, 404, 'but not docs/: the second check');
    assert.equal((await request(srv, '/src/late-self/tests/harness/page.html')).status, 404, 'a link to the root is no way around the dev-only folder');
    assert.equal((await request(srv, '/src/late-self/.env')).status, 404);
  });

  test('odd request shapes over a raw socket: no crash, a 400 or 405 or a closed socket, and the server still answers', async () => {
    const lines = (...l) => l.join('\r\n') + '\r\n\r\n';
    const host = `Host: 127.0.0.1:${srv.port}`;
    const withByte = (before, after) => Buffer.concat([Buffer.from(before, 'latin1'), Buffer.from([0xff]), Buffer.from(after, 'latin1')]);
    const tail = lines(' HTTP/1.1', host, 'Connection: close');
    const shapes = {
      // Node's parser may answer the CONNECT with a 400 or just close the socket; either is fine.
      CONNECT: [lines('CONNECT example.com:443 HTTP/1.1', 'Host: example.com:443'), [null, 400]],
      'absolute-form': [lines('GET http://evil.example/index.html HTTP/1.1', host, 'Connection: close'), [400]],
      // v1.1.5: the target is checked (400) before the method (405)
      'OPTIONS *': [lines('OPTIONS * HTTP/1.1', host, 'Connection: close'), [400]],
      'raw 0xFF byte in the query': [withByte('GET /index.html?a=', tail), [200, 400]],
      'raw 0xFF byte in the path': [withByte('GET /', tail), [400, 404]],
    };
    for (const [name, [payload, allowed]] of Object.entries(shapes)) {
      const r = await rawRequest(srv, payload);
      assert.ok(allowed.includes(r.status), `${name} -> ${r.status} (${JSON.stringify(r.raw.slice(0, 80))}); allowed: ${allowed}`);
      assert.ok(r.status !== null || r.closed, `${name}: the socket must be closed when there is no answer`);
      assert.equal((await request(srv, '/')).status, 200, `the server must still answer after ${name}`);
    }
  });

  test('no Host check outside --dev (it sits behind a proxy there)', async () => {
    const r = await request(srv, '/', { headers: { Host: 'todo.polimorph.dev' } });
    assert.equal(r.status, 200);
  });

  test('the junction/symlink escape and traversal are 404 here too', async () => {
    assert.equal((await request(srv, '/src/escape/secret.txt')).status, 404);
    assert.equal((await request(srv, '/escape/secret.txt')).status, 404);
    assert.equal((await request(srv, '/..%2foutside%2fsecret.txt')).status, 404);
    assert.equal((await request(srv, '/.env')).status, 404);
  });
});

describe('a client that aborts a large file', () => {
  test('leaves no open file stream behind (every stream the server opened is closed)', async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-abort-'));
    const root = path.join(base, 'site');
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html>');
    fs.mkdirSync(path.join(root, 'img'));
    // Over the stream's 64 KB chunk, so the client aborts mid-file; under img/ because only allowlisted paths are served.
    // MEMORY_FILE_LIMIT + 1 bytes, so that a later change of the limit can't move it to the in-memory path (this test is about the
    // streamed one).
    fs.writeFileSync(path.join(root, 'img', 'big.bin'), Buffer.alloc(MEMORY_FILE_LIMIT + 1));
    // In-process (the handler's streams can't be seen from another process): watch the streams createReadStream returns.
    const streams = [];
    const realCreateReadStream = fs.createReadStream;
    fs.createReadStream = (...args) => {
      const stream = realCreateReadStream.apply(fs, args);
      streams.push(stream);
      return stream;
    };
    const { server } = createMpServer({ root, dev: false });
    try {
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address();
      for (let i = 0; i < 5; i++) {
        await new Promise((resolve) => {
          const req = http.get({ host: '127.0.0.1', port, path: '/img/big.bin', agent: false }, (res) => {
            res.once('data', () => {
              req.destroy(); // the abort, with most of the file still unsent
              resolve();
            });
          });
          req.on('error', () => {});
        });
      }
      assert.equal(streams.length, 5);
      const deadline = Date.now() + 5000;
      while (streams.some((st) => !st.closed) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
      assert.deepEqual(streams.map((st) => st.closed), [true, true, true, true, true], 'a file stream was left open after its client went away');
    } finally {
      fs.createReadStream = realCreateReadStream;
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});

describe('a client that aborts an in-memory file', () => {
  test('the server keeps answering, opens no stream and leaves nothing behind', async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-abort-mem-'));
    const root = path.join(base, 'site');
    fs.mkdirSync(path.join(root, 'img'), { recursive: true });
    fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html>');
    // The biggest file that is kept in memory, so the response is many chunks of a socket buffer and the client leaves in the middle.
    fs.writeFileSync(path.join(root, 'img', 'mem.bin'), Buffer.alloc(MEMORY_FILE_LIMIT, 1));
    let opened = 0;
    const realCreateReadStream = fs.createReadStream;
    fs.createReadStream = (...args) => {
      opened++;
      return realCreateReadStream.apply(fs, args);
    };
    const { server } = createMpServer({ root, dev: false });
    try {
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address();
      for (let i = 0; i < 5; i++) {
        await new Promise((resolve) => {
          const req = http.get({ host: '127.0.0.1', port, path: '/img/mem.bin', agent: false }, (res) => {
            res.once('data', () => {
              req.destroy();
              resolve();
            });
          });
          req.on('error', () => {});
        });
      }
      // the server still answers, the same bytes as before
      const ok = await new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port, path: '/', agent: false }, (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode));
        }).on('error', reject);
      });
      assert.equal(ok, 200);
      const whole = await new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port, path: '/img/mem.bin', agent: false }, (res) => {
          let n = 0;
          res.on('data', (c) => (n += c.length));
          res.on('end', () => resolve(n));
        }).on('error', reject);
      });
      assert.equal(whole, MEMORY_FILE_LIMIT);
      assert.equal(opened, 0, 'an in-memory file is never streamed from disk');
    } finally {
      fs.createReadStream = realCreateReadStream;
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});

describe('a client that leaves before a streamed file is opened', () => {
  test('the stream that opens afterwards is closed, nothing is piped, and the server keeps answering', async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-abort-open-'));
    const root = path.join(base, 'site');
    fs.mkdirSync(path.join(root, 'img'), { recursive: true });
    fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html>');
    fs.writeFileSync(path.join(root, 'img', 'big.bin'), Buffer.alloc(MEMORY_FILE_LIMIT + 1));
    // A stream whose open() takes 300 ms, so the client can leave in between (the real open of a busy disk, in miniature).
    const streams = [];
    const realCreateReadStream = fs.createReadStream;
    fs.createReadStream = (p, ...rest) => {
      const slow = { open: (...a) => setTimeout(() => fs.open(...a), 300), close: fs.close, read: fs.read };
      const stream = String(p).endsWith('big.bin') ? realCreateReadStream(p, { fs: slow }) : realCreateReadStream(p, ...rest);
      if (String(p).endsWith('big.bin')) streams.push(stream);
      return stream;
    };
    const errors = [];
    const realConsoleError = console.error;
    console.error = (...a) => errors.push(a.map(String).join(' '));
    const { server } = createMpServer({ root, dev: false });
    try {
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address();
      const req = http.get({ host: '127.0.0.1', port, path: '/img/big.bin', agent: false });
      req.on('error', () => {});
      const deadline = Date.now() + 5000;
      while (streams.length === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 5));
      assert.equal(streams.length, 1, 'the server asked for the stream');
      req.destroy(); // gone before the stream has opened
      const closeDeadline = Date.now() + 5000;
      while (!streams[0].closed && Date.now() < closeDeadline) await new Promise((r) => setTimeout(r, 25));
      assert.equal(streams[0].closed, true, 'the stream that opened for a client that had left was left open');
      const ok = await new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port, path: '/', agent: false }, (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode));
        }).on('error', reject);
      });
      assert.equal(ok, 200);
      assert.deepEqual(errors, [], 'a client that leaves is not an error');
    } finally {
      console.error = realConsoleError;
      fs.createReadStream = realCreateReadStream;
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});
