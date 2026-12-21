// The classic snapshot at /v1/ (v1.3.0, brief item 12), in dev and in production, with real mp-server processes on free
// ports. Paths and policies are spelled out as literals on purpose, as csp.test.js spells its policy: this test must not
// follow a mistake in tests/helpers/urls.js or server/lib/headers.mjs.
//
// Changes on purpose in v1.3.9 (item 6): a 404 (or a 5xx, fs-errors.test.js) under /v1/ is no longer the plain refusal of every
// other path but the server's fixed HTML page, server/lib/v1page.mjs, under the classic CSP, with the same status and the
// base headers. A 400, a 405 and a 301 under /v1/ are unchanged, and so is every 404 outside /v1/ (/v10/, /v1x, /api/v1/,
// /V1/x). /v1/vendor/ is `no-cache` and not `immutable` (item 2's Decided; the pin is in static-libs.test.js too): a version
// that makes the copies immutable changes isVersionedVendorPath and the case below together.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { securityHeaders } from '../../server/lib/headers.mjs';
import { V1_PAGE } from '../../server/lib/v1page.mjs';
import { REPO_ROOT, request, startServer } from '../helpers/mpserver.js';

const CLASSIC =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
const CSP = 'content-security-policy';
const CSP_RO = 'content-security-policy-report-only';

const V1_DIR = path.join(REPO_ROOT, 'v1');
const onDisk = (rel) => fs.readFileSync(path.join(V1_DIR, ...rel.split('/')));

// [URL path (no query), MIME type, file under v1/]
const FILES = [
  ['/v1/js/app.js', 'text/javascript; charset=utf-8', 'js/app.js'],
  ['/v1/css/styles.css', 'text/css; charset=utf-8', 'css/styles.css'],
  ['/v1/ABOUT.md', 'text/markdown; charset=utf-8', 'ABOUT.md'],
  ['/v1/version-readmes/1.1.md', 'text/markdown; charset=utf-8', 'version-readmes/1.1.md'],
  ['/v1/img/placeholder.png', 'image/png', 'img/placeholder.png'],
  ['/v1/img/favicon.ico', 'image/x-icon', 'img/favicon.ico'],
  ['/v1/vendor/fonts/2026-12-05/fonts.css', 'text/css; charset=utf-8', 'vendor/fonts/2026-12-05/fonts.css'],
  ['/v1/vendor/three/0.149.0/build/three.min.js', 'text/javascript; charset=utf-8', 'vendor/three/0.149.0/build/three.min.js'],
  [
    '/v1/vendor/@fontsource/share-tech-mono/5.3.0/files/share-tech-mono-latin-400-normal.woff2',
    'font/woff2',
    'vendor/@fontsource/share-tech-mono/5.3.0/files/share-tech-mono-latin-400-normal.woff2',
  ],
];

for (const dev of [true, false]) {
  const mode = dev ? 'dev' : 'production';

  describe(`/v1/ on this checkout, ${mode} mode`, () => {
    let srv;
    before(async () => {
      srv = await startServer({ dev });
    });
    after(() => srv.stop());

    test('/v1 without its slash is a 301 to /v1/, with the query kept, and no CSP', async () => {
      const cases = [
        ['/v1', '/v1/'],
        ['/v1?a=1', '/v1/?a=1'],
        ['/v1/js', '/v1/js/'],
      ];
      for (const [target, location] of cases) {
        for (const method of ['GET', 'HEAD']) {
          const r = await request(srv, target, { method });
          assert.equal(r.status, 301, `${method} ${target}`);
          assert.equal(r.headers.location, location, `${method} ${target}`);
          assert.equal(r.headers['cache-control'], 'no-cache', `${method} ${target}`);
          assert.equal(r.headers[CSP], undefined, `${method} ${target}: a redirect is not a document`);
          assert.equal(r.headers[CSP_RO], undefined, `${method} ${target}`);
        }
      }
      const post = await request(srv, '/v1', { method: 'POST', body: '' });
      assert.equal(post.status, 405);
      assert.equal(post.headers.allow, 'GET, HEAD');
    });

    test('/v1/ and /v1/index.html are v1/index.html, with exactly the classic CSP', async () => {
      const bytes = onDisk('index.html');
      for (const p of ['/v1/', '/v1/index.html', '/v1/?x=1', '/v1/index.html?v=1.1']) {
        const r = await request(srv, p);
        assert.equal(r.status, 200, p);
        assert.equal(r.headers['content-type'], 'text/html; charset=utf-8', p);
        assert.equal(Buffer.compare(r.body, bytes), 0, `${p}: the bytes of v1/index.html`);
        assert.equal(r.headers[CSP], CLASSIC, p);
        assert.equal(r.headers[CSP_RO], undefined, p);
      }
      const head = await request(srv, '/v1/', { method: 'HEAD' });
      assert.equal(head.status, 200);
      assert.equal(head.headers[CSP], CLASSIC, 'HEAD');
      assert.equal(head.body.length, 0, 'HEAD has no body');
    });

    test('/v1/ has the content-hash ETag of /v1/index.html (the same bytes; since the switch-over / is the new app), a 304 for it, and gzip', async () => {
      const v1 = await request(srv, '/v1/');
      const same = await request(srv, '/v1/index.html');
      const root = await request(srv, '/');
      assert.ok(v1.headers.etag, 'an ETag');
      assert.equal(v1.headers.etag, same.headers.etag, 'the same bytes, the same content hash');
      assert.notEqual(v1.headers.etag, root.headers.etag, 'the root is the new app: other bytes');
      const again = await request(srv, '/v1/', { headers: { 'If-None-Match': v1.headers.etag } });
      assert.equal(again.status, 304);
      assert.equal(again.body.length, 0);
      const gz = await request(srv, '/v1/', { headers: { 'Accept-Encoding': 'gzip' } });
      assert.equal(gz.status, 200);
      assert.equal(gz.headers['content-encoding'], 'gzip');
      assert.match(gz.headers.vary, /Accept-Encoding/i);
    });

    test('every other file of the snapshot is served with its MIME type, no CSP and its own bytes; ?v=1.1 changes nothing', async () => {
      for (const [url, type, file] of FILES) {
        const bytes = onDisk(file);
        for (const target of [url, `${url}?v=1.1`]) {
          const r = await request(srv, target);
          assert.equal(r.status, 200, target);
          assert.equal(r.headers['content-type'], type, target);
          assert.equal(r.headers[CSP], undefined, `${target}: only a document carries a CSP`);
          assert.equal(r.headers[CSP_RO], undefined, target);
          assert.equal(Buffer.compare(r.body, bytes), 0, `${target}: the bytes of v1/${file}`);
        }
      }
    });

    test('/v1/vendor/ is no-cache, while the root vendor/ stays immutable (item 2, Decided)', async () => {
      const copy = await request(srv, '/v1/vendor/three/0.149.0/build/three.min.js');
      assert.equal(copy.status, 200);
      assert.equal(copy.headers['cache-control'], 'no-cache');
      const root = await request(srv, '/vendor/three/0.149.0/build/three.min.js');
      assert.equal(root.status, 200);
      assert.equal(root.headers['cache-control'], 'public, max-age=31536000, immutable');
    });

    test('what v1/ does not hold is the /v1/ page: its status, its bytes, the classic CSP, GET and HEAD', async () => {
      const missing = [
        '/v1/missing',
        '/v1/js/',
        '/v1/sw.js',
        '/v1/index.html/',
        '/v1/package.json',
        '/v1/server/mp-server.mjs',
        '/v1/tests/harness/sw-page.html',
        '/v1/src/core/time.js',
        '/v1/.gitattributes',
        '/v1/next.html',
        '/v1/../package.json',
        '/v1/%2e%2e/package.json',
        '/%76%31/x',
        '/v1/missing?x=1',
        '/v1//x',
        '/./v1/x',
      ];
      for (const p of missing) {
        for (const method of ['GET', 'HEAD']) {
          const r = await request(srv, p, { method });
          assert.equal(r.status, 404, `${method} ${p}`);
          assert.equal(r.headers['content-type'], 'text/html; charset=utf-8', `${method} ${p}`);
          assert.equal(r.headers[CSP], CLASSIC, `${method} ${p}`);
          assert.equal(r.headers[CSP_RO], undefined, `${method} ${p}`);
          assert.equal(r.headers['content-length'], String(Buffer.byteLength(V1_PAGE)), `${method} ${p}`);
          assert.equal(r.headers.etag, undefined, `${method} ${p}: a page made for the moment has no ETag`);
          if (method === 'GET') assert.equal(r.text, V1_PAGE, `${p}: the page, byte for byte`);
          else assert.equal(r.body.length, 0, `HEAD ${p} has no body`);
        }
      }
    });

    test('the page carries every security header with its exact value, no-cache, and X-MP-Root only in dev', async () => {
      const want = securityHeaders({ production: !dev });
      assert.equal(want['Strict-Transport-Security'] !== undefined, !dev, 'HSTS in production only');
      for (const method of ['GET', 'HEAD']) {
        const r = await request(srv, '/v1/missing', { method });
        for (const [name, value] of Object.entries(want)) assert.equal(r.headers[name.toLowerCase()], value, `${method} ${name}`);
        if (dev) assert.equal(r.headers['strict-transport-security'], undefined, `${method}: no HSTS in dev`);
        assert.equal(r.headers['cache-control'], 'no-cache', method);
        assert.equal(r.headers['x-mp-root'] !== undefined, dev, `${method} X-MP-Root`);
      }
    });

    test('the other refusals under /v1/ are not the page: 400, 405, 301, and nothing is logged for a 404', async () => {
      const bad = await request(srv, '/v1/%zz');
      assert.equal(bad.status, 400);
      assert.equal(bad.text, 'Bad request\n');
      assert.equal(bad.headers[CSP], undefined);
      const post = await request(srv, '/v1/missing', { method: 'POST', body: '' });
      assert.equal(post.status, 405);
      assert.equal(post.headers.allow, 'GET, HEAD');
      assert.equal(post.text, 'Method not allowed\n');
      assert.equal(post.headers[CSP], undefined);
      const moved = await request(srv, '/v1');
      assert.equal(moved.status, 301);
      assert.equal(moved.text, 'Moved Permanently\n');
      assert.equal(srv.stderr(), '', 'a missing file under /v1/ prints nothing');
    });

    test('what is outside /v1/ is still the plain 404 (and the first segment is exactly v1, in lower case)', async () => {
      const plain = await request(srv, '/no-such-file-at-all');
      assert.equal(plain.status, 404);
      assert.equal(plain.text, 'Not found\n');
      assert.equal(plain.headers['content-type'], 'text/plain; charset=utf-8');
      for (const p of ['/v10/', '/v1x', '/V1/x', '/api/v1/', '/api/v1/x', '/x/v1/y', '/__dev/ref/nope/v1/x', '/%76%310/']) {
        const r = await request(srv, p);
        assert.equal(r.status, 404, p);
        assert.equal(r.headers[CSP], undefined, `${p}: a refusal says nothing`);
        assert.equal(r.text, plain.text, `${p}: the same answer as any other missing path`);
        assert.equal(r.headers['content-type'], plain.headers['content-type'], p);
      }
    });

    test(`/v1/ answers with the X-MP-Root header only in dev (${mode})`, async () => {
      const r = await request(srv, '/v1/');
      assert.equal(r.headers['x-mp-root'] !== undefined, dev);
    });
  });
}

describe('/v1/ with CSP_MODE=report-only (production)', () => {
  let srv;
  before(async () => {
    srv = await startServer({ dev: false, env: { CSP_MODE: 'report-only' } });
  });
  after(() => srv.stop());

  test('the document carries the classic policy as Report-Only, and no enforced header', async () => {
    for (const method of ['GET', 'HEAD']) {
      const r = await request(srv, '/v1/', { method });
      assert.equal(r.status, 200, method);
      assert.equal(r.headers[CSP_RO], CLASSIC, method);
      assert.equal(r.headers[CSP], undefined, method);
    }
  });

  test('the /v1/ page carries the same policy as Report-Only, and no enforced header', async () => {
    for (const method of ['GET', 'HEAD']) {
      const r = await request(srv, '/v1/missing', { method });
      assert.equal(r.status, 404, method);
      assert.equal(r.headers['content-type'], 'text/html; charset=utf-8', method);
      assert.equal(r.headers[CSP_RO], CLASSIC, method);
      assert.equal(r.headers[CSP], undefined, method);
    }
  });
});
