// mp-server: Cache-Control, ETag, 304, gzip and Vary, the immutable rule, the memory cache and the streamed path
// (v1.1.5 brief items 6 and 15). Real server processes on free ports, on a throwaway site, plus in-process cases where `fs`
// has to be watched. The expected values are literals on purpose; the constants' own text is checked in
// tests/unit/static-libs.test.js.

import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, before, describe, test } from 'node:test';
import zlib from 'node:zlib';
import { createMpServer } from '../../server/lib/create-server.mjs';
import { MEMORY_FILE_LIMIT } from '../../server/lib/static.mjs';
import { listSiteFiles } from '../../server/lib/allowlist.mjs';
import { REPO_ROOT, request, startServer } from '../helpers/mpserver.js';

const IMMUTABLE = 'public, max-age=31536000, immutable';
const NO_CACHE = 'no-cache';
// Changes on purpose at the switch-over (v1.3.9, item 1): the throwaway site's root index.html is the new app's page, so it carries the new-app policy.
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; worker-src 'self'; manifest-src 'self'; require-trusted-types-for 'script'; trusted-types mp-md mp-sw";
const etagOf = (bytes, suffix = '') => `"${createHash('sha256').update(bytes).digest('base64url')}${suffix}"`;
const text = (n, seed = 'lorem ipsum ') => Buffer.from(seed.repeat(Math.ceil(n / seed.length)).slice(0, n));
const GZ = { 'Accept-Encoding': 'gzip' };

/** A site with every kind of file the rules tell apart, and links that mix versioned and unversioned paths. */
function makeSite() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-cache-'));
  const root = path.join(base, 'site');
  const put = (rel, bytes) => {
    const p = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, bytes);
  };
  put('index.html', Buffer.concat([Buffer.from('<!doctype html><title>cache</title>'), text(3000, '<p>row</p>\n')]));
  put('ABOUT.md', text(2500, '# about\n'));
  put('src/app.js', text(4000, 'console.log(1);\n'));
  put('src/tiny.js', 'let x=1;'); // under 1 KiB
  put('src/edge.js', text(1023, 'a')); // one byte under the threshold
  put('src/edge2.js', text(1024, 'a')); // exactly at it
  put('src/data.json', text(2000, '{"a":1}\n'));
  put('src/mod.mjs', text(2000, 'export const a = 1;\n'));
  put('styles/s.css', text(3000, 'a{color:red}\n'));
  put('img/logo.svg', text(2000, '<g/>'));
  put('img/pic.png', randomBytes(3000));
  put('img/pic.jpg', randomBytes(3000));
  put('img/pic.webp', randomBytes(3000));
  put('img/blob.bin', randomBytes(3000));
  put('img/font.woff2', randomBytes(3000));
  put('img/favicon.ico', randomBytes(3000));
  put('vendor/three/0.149.0/lib.js', text(3000, 'var three=1;\n'));
  put('vendor/three/0.149.0/sub/inner.js', text(2000, 'var inner=1;\n'));
  put('vendor/three/latest/lib.js', text(3000, 'var latest=1;\n'));
  put('vendor/MANIFEST.json', text(2000, '{"m":1}\n'));
  put('vendor/fonts/2026-12-05/f.css', text(2000, 'b{color:blue}\n'));
  put('vendor/fonts/2026-12-05/f.woff2', randomBytes(2000));
  put('vendor/@scope/pkg/2.0.0-beta.1/x.js', text(2000, 'var x=1;\n'));
  const kind = process.platform === 'win32' ? 'junction' : 'dir';
  // request path not versioned, real path versioned
  fs.symlinkSync(path.join(root, 'vendor', 'three', '0.149.0'), path.join(root, 'src', 'vlink'), kind);
  // request path versioned, real path not
  fs.symlinkSync(path.join(root, 'src'), path.join(root, 'vendor', 'three', '0.149.0', 'tojs'), kind);
  // both versioned
  fs.symlinkSync(path.join(root, 'vendor', 'three', '0.149.0', 'sub'), path.join(root, 'vendor', 'three', '0.149.0', 'tosub'), kind);
  return { base, root, read: (rel) => fs.readFileSync(path.join(root, ...rel.split('/'))) };
}

for (const dev of [false, true]) {
  describe(`ETag, 304, gzip and Cache-Control, ${dev ? 'dev' : 'production'} mode`, () => {
    let site;
    let srv;
    before(async () => {
      site = makeSite();
      srv = await startServer({ dev, root: site.root });
    });
    after(async () => {
      await srv.stop();
      fs.rmSync(site.base, { recursive: true, force: true });
    });
    const get = (p, headers, method) => request(srv, p, { headers, method });

    test('every file response has a strong content-hash ETag and no Last-Modified, Accept-Ranges or range support', async () => {
      for (const rel of ['index.html', 'src/app.js', 'src/tiny.js', 'img/pic.png', 'img/blob.bin', 'ABOUT.md', 'vendor/MANIFEST.json']) {
        const r = await get(`/${rel}`);
        assert.equal(r.status, 200, rel);
        assert.equal(r.headers.etag, etagOf(site.read(rel)), rel);
        assert.equal(r.headers['last-modified'], undefined, rel);
        assert.equal(r.headers['accept-ranges'], undefined, rel);
        assert.deepEqual(r.body, site.read(rel), `${rel}: the bytes`);
      }
      const ranged = await get('/src/app.js', { Range: 'bytes=0-9' });
      assert.equal(ranged.status, 200, 'a Range header is ignored');
      assert.equal(ranged.body.length, site.read('src/app.js').length);
    });

    test('the gzip variant has the same hash with -gzip inside the quotes, and decodes to the exact bytes', async () => {
      for (const rel of ['index.html', 'src/app.js', 'styles/s.css', 'ABOUT.md', 'src/data.json', 'src/mod.mjs', 'img/logo.svg', 'vendor/MANIFEST.json']) {
        const r = await get(`/${rel}`, GZ);
        assert.equal(r.status, 200, rel);
        assert.equal(r.headers['content-encoding'], 'gzip', rel);
        assert.equal(r.headers.etag, etagOf(site.read(rel), '-gzip'), rel);
        assert.equal(r.headers['content-length'], String(r.body.length), rel);
        assert.ok(r.body.length < site.read(rel).length, `${rel}: smaller`);
        assert.deepEqual(zlib.gunzipSync(r.body), site.read(rel), `${rel}: decodes to the file's exact bytes`);
      }
    });

    test('Accept-Encoding is read with its q-values', async () => {
      const cases = [
        ['gzip', true], ['GZIP', true], ['gzip, deflate, br', true], ['deflate, gzip;q=0.5', true], ['*', true], ['identity, *', true],
        ['gzip;q=0', false], ['gzip;q=0.0', false], ['*;q=0', false], ['gzip;q=0, *', false], ['*, gzip;q=0', false],
        ['deflate', false], ['identity', false], ['br', false], ['', false], ['gzip;q=nonsense', false],
      ];
      for (const [value, gzipped] of cases) {
        const r = await get('/src/app.js', { 'Accept-Encoding': value });
        assert.equal(r.status, 200, value);
        assert.equal(r.headers['content-encoding'], gzipped ? 'gzip' : undefined, JSON.stringify(value));
        assert.equal(r.headers.etag, etagOf(site.read('src/app.js'), gzipped ? '-gzip' : ''), JSON.stringify(value));
        assert.deepEqual(gzipped ? zlib.gunzipSync(r.body) : r.body, site.read('src/app.js'), JSON.stringify(value));
      }
      assert.equal((await get('/src/app.js')).headers['content-encoding'], undefined, 'no header at all');
    });

    test('a body under 1 KiB is not compressed, one of exactly 1 KiB is; the small file still has Vary', async () => {
      const tiny = await get('/src/tiny.js', GZ);
      assert.equal(tiny.headers['content-encoding'], undefined);
      assert.equal(tiny.headers.etag, etagOf(site.read('src/tiny.js')));
      assert.equal(tiny.headers.vary, 'Accept-Encoding');
      assert.equal((await get('/src/edge.js', GZ)).headers['content-encoding'], undefined, '1023 bytes');
      const edge = await get('/src/edge2.js', GZ);
      assert.equal(edge.headers['content-encoding'], 'gzip', '1024 bytes');
      assert.deepEqual(zlib.gunzipSync(edge.body), site.read('src/edge2.js'));
    });

    test('binary types are never compressed and carry no Vary', async () => {
      for (const rel of ['img/pic.png', 'img/pic.jpg', 'img/pic.webp', 'img/blob.bin', 'img/font.woff2', 'img/favicon.ico', 'vendor/fonts/2026-12-05/f.woff2']) {
        const r = await get(`/${rel}`, { 'Accept-Encoding': 'gzip, deflate, br' });
        assert.equal(r.status, 200, rel);
        assert.equal(r.headers['content-encoding'], undefined, rel);
        assert.equal(r.headers.vary, undefined, rel);
        assert.deepEqual(r.body, site.read(rel), rel);
      }
    });

    test('Vary: Accept-Encoding is on every response for a compressible type, gzipped or not, 304 and HEAD included', async () => {
      for (const rel of ['index.html', 'src/app.js', 'src/tiny.js', 'styles/s.css', 'ABOUT.md', 'src/data.json', 'img/logo.svg', 'src/mod.mjs']) {
        for (const accept of [undefined, 'gzip', 'identity', 'gzip;q=0']) {
          const headers = accept === undefined ? {} : { 'Accept-Encoding': accept };
          const full = await get(`/${rel}`, headers);
          assert.equal(full.headers.vary, 'Accept-Encoding', `${rel} ${accept}`);
          assert.equal((await get(`/${rel}`, headers, 'HEAD')).headers.vary, 'Accept-Encoding', `${rel} ${accept} HEAD`);
          const cond = await get(`/${rel}`, { ...headers, 'If-None-Match': full.headers.etag });
          assert.equal(cond.status, 304, `${rel} ${accept}`);
          assert.equal(cond.headers.vary, 'Accept-Encoding', `${rel} ${accept} 304`);
        }
      }
    });

    test('HEAD has the headers GET has, the Content-Length of the body GET would send, and no body', async () => {
      for (const rel of ['index.html', 'src/app.js', 'src/tiny.js', 'img/pic.png']) {
        for (const headers of [{}, GZ]) {
          const g = await get(`/${rel}`, headers);
          const h = await get(`/${rel}`, headers, 'HEAD');
          assert.equal(h.status, 200);
          assert.equal(h.body.length, 0);
          assert.equal(h.headers['content-length'], String(g.body.length), `${rel} ${JSON.stringify(headers)}`);
          for (const name of ['etag', 'content-type', 'content-encoding', 'cache-control', 'vary', 'content-security-policy', 'x-content-type-options']) {
            assert.equal(h.headers[name], g.headers[name], `${rel} ${name}`);
          }
        }
      }
    });

    test('304: a matching If-None-Match, as a list, as *, weakly, with either tag of the file', async () => {
      const plain = etagOf(site.read('src/app.js'));
      const gz = etagOf(site.read('src/app.js'), '-gzip');
      for (const value of [plain, gz, `W/${plain}`, `W/${gz}`, `"nope", ${plain}`, `${plain}, "nope"`, `"a", W/"b" , ${gz}`, '*']) {
        for (const headers of [{}, GZ]) {
          const r = await get('/src/app.js', { ...headers, 'If-None-Match': value });
          assert.equal(r.status, 304, `${value} ${JSON.stringify(headers)}`);
          assert.equal(r.body.length, 0);
        }
      }
      for (const value of ['"nope"', 'W/"nope"', plain.slice(1, -1), `${plain.slice(0, -2)}x"`, '', 'nonsense', `"${etagOf(Buffer.from('x')).slice(1, -1)}-gzip"`]) {
        const r = await get('/src/app.js', { 'If-None-Match': value });
        assert.equal(r.status, 200, JSON.stringify(value));
        assert.deepEqual(r.body, site.read('src/app.js'));
      }
      const star = await get('/nope.js', { 'If-None-Match': '*' });
      assert.equal(star.status, 404, '* never turns a missing file into a 304');
    });

    test('a 304 repeats ETag, Cache-Control, Vary, the CSP and the security headers, and has no body and no Content-Length', async () => {
      const first = await get('/index.html', GZ);
      const r = await get('/index.html', { ...GZ, 'If-None-Match': first.headers.etag });
      assert.equal(r.status, 304);
      assert.equal(r.body.length, 0);
      assert.equal(r.headers.etag, first.headers.etag);
      assert.equal(r.headers['cache-control'], NO_CACHE);
      assert.equal(r.headers.vary, 'Accept-Encoding');
      assert.equal(r.headers['content-security-policy'], CSP);
      assert.equal(r.headers['x-content-type-options'], 'nosniff');
      assert.equal(r.headers['referrer-policy'], 'no-referrer');
      assert.equal(r.headers['cross-origin-opener-policy'], 'same-origin');
      assert.match(r.headers['permissions-policy'], /camera=\(\)/);
      assert.equal(r.headers['strict-transport-security'], dev ? undefined : 'max-age=31536000');
      assert.equal(r.headers['content-length'], undefined);
      assert.equal(r.headers['content-encoding'], undefined);
      // HEAD gets a 304 too
      assert.equal((await get('/index.html', { 'If-None-Match': first.headers.etag.replace('-gzip', '') }, 'HEAD')).status, 304);
    });

    test('If-Modified-Since is ignored', async () => {
      const r = await get('/src/app.js', { 'If-Modified-Since': new Date(Date.now() + 86_400_000).toUTCString() });
      assert.equal(r.status, 200);
      const both = await get('/src/app.js', { 'If-Modified-Since': new Date(Date.now() + 86_400_000).toUTCString(), 'If-None-Match': '"other"' });
      assert.equal(both.status, 200);
    });

    test('a changed file gets a new tag and a 200, and the old tag no longer matches', async () => {
      const rel = 'src/changing.js';
      const p = path.join(site.root, 'src', 'changing.js');
      fs.writeFileSync(p, text(2000, 'one;'));
      const v1 = await get(`/${rel}`);
      assert.equal(v1.headers.etag, etagOf(text(2000, 'one;')));
      assert.equal((await get(`/${rel}`, { 'If-None-Match': v1.headers.etag })).status, 304);
      // same size, new bytes, mtime moved on
      fs.writeFileSync(p, text(2000, 'two;'));
      const later = new Date(Date.now() + 5000);
      fs.utimesSync(p, later, later);
      const v2 = await get(`/${rel}`, { 'If-None-Match': v1.headers.etag });
      assert.equal(v2.status, 200, 'the old tag is stale');
      assert.deepEqual(v2.body, text(2000, 'two;'));
      assert.notEqual(v2.headers.etag, v1.headers.etag);
      assert.equal(v2.headers.etag, etagOf(text(2000, 'two;')));
      // a different size
      fs.writeFileSync(p, text(2500, 'two;'));
      const v3 = await get(`/${rel}`, { 'If-None-Match': v2.headers.etag });
      assert.equal(v3.status, 200);
      assert.equal(v3.body.length, 2500);
      // and the gzip variant follows too
      const gz = await get(`/${rel}`, GZ);
      assert.deepEqual(zlib.gunzipSync(gz.body), text(2500, 'two;'));
      assert.equal(gz.headers.etag, etagOf(text(2500, 'two;'), '-gzip'));
    });

    test('Cache-Control: no-cache on every response that is not a versioned vendor file, errors and redirects included', async () => {
      const cases = [
        ['GET', '/index.html', 200], ['GET', '/', 200], ['GET', '/src/app.js?v=1.1', 200], ['GET', '/img/pic.png', 200], ['GET', '/vendor/MANIFEST.json', 200],
        ['GET', '/nope', 404], ['GET', '/src/nope.js', 404], ['GET', '/package.json', 404], ['GET', '/.git/HEAD', 404], ['GET', '/src', 301],
        ['GET', '/%zz', 400], ['POST', '/index.html', 405], ['PUT', '/src/app.js', 405], ['DELETE', '/', 405], ['GET', '/src/', 404],
      ];
      for (const [method, p, status] of cases) {
        const r = await get(p, {}, method);
        assert.equal(r.status, status, `${method} ${p}`);
        assert.equal(r.headers['cache-control'], NO_CACHE, `${method} ${p}`);
      }
      assert.equal((await get('/src/app.js', { 'If-None-Match': etagOf(site.read('src/app.js')) })).headers['cache-control'], NO_CACHE, '304');
    });

    test('a versioned vendor file: its 200, its 304 and HEAD carry the immutable value, with or without the query', async () => {
      for (const rel of ['vendor/three/0.149.0/lib.js', 'vendor/three/0.149.0/sub/inner.js', 'vendor/fonts/2026-12-05/f.css', 'vendor/fonts/2026-12-05/f.woff2', 'vendor/@scope/pkg/2.0.0-beta.1/x.js']) {
        for (const suffix of ['', '?v=1.0']) {
          const r = await get(`/${rel}${suffix}`);
          assert.equal(r.status, 200, rel);
          assert.equal(r.headers['cache-control'], IMMUTABLE, rel + suffix);
          for (const headers of [{ 'If-None-Match': r.headers.etag }, { 'If-None-Match': '*' }, { ...GZ, 'If-None-Match': r.headers.etag }]) {
            const c = await get(`/${rel}${suffix}`, headers);
            assert.equal(c.status, 304, rel);
            assert.equal(c.headers['cache-control'], IMMUTABLE, `${rel} 304`);
          }
          assert.equal((await get(`/${rel}${suffix}`, {}, 'HEAD')).headers['cache-control'], IMMUTABLE, `${rel} HEAD`);
          assert.equal((await get(`/${rel}${suffix}`, GZ)).headers['cache-control'], IMMUTABLE, `${rel} gzip`);
        }
      }
    });

    test('every other response on a versioned path is no-cache: a missing file, a directory, a refusal, a method, a wrong spelling', async () => {
      const cases = [
        ['GET', '/vendor/three/0.149.0/missing.js', 404],
        ['GET', '/vendor/three/0.149.0/sub/missing.js?v=1.0', 404],
        ['GET', '/vendor/three/0.149.0', 301],
        ['GET', '/vendor/three/0.149.0/sub', 301],
        ['GET', '/vendor/three/0.149.0/', 404],
        ['GET', '/vendor/three/0.149.0/lib.js/', 404],
        ['GET', '/vendor/three/0.149.0/%zz', 400],
        ['GET', '/vendor/three/0.149.0/.hidden', 404],
        ['GET', '/vendor/three/0.149.0/..%2f..%2fMANIFEST.json', 404],
        ['POST', '/vendor/three/0.149.0/lib.js', 405],
        ['PUT', '/vendor/three/0.149.0/lib.js', 405],
        ['GET', '/vendor/MANIFEST.json', 200],
        ['GET', '/vendor/three/latest/lib.js', 200],
        ['GET', '/Vendor/three/0.149.0/lib.js', process.platform === 'win32' || process.platform === 'darwin' ? 200 : 404],
      ];
      for (const [method, p, status] of cases) {
        const r = await get(p, {}, method);
        assert.equal(r.status, status, `${method} ${p}`);
        assert.equal(r.headers['cache-control'], NO_CACHE, `${method} ${p}`);
      }
    });

    test('a link whose request path or whose target is not versioned gets no-cache; both versioned gets the immutable value', async () => {
      const viaJs = await get('/src/vlink/lib.js');
      assert.equal(viaJs.status, 200);
      assert.deepEqual(viaJs.body, site.read('vendor/three/0.149.0/lib.js'));
      assert.equal(viaJs.headers['cache-control'], NO_CACHE, 'request path src/vlink/…, real path versioned');
      const toJs = await get('/vendor/three/0.149.0/tojs/app.js');
      assert.equal(toJs.status, 200);
      assert.deepEqual(toJs.body, site.read('src/app.js'));
      assert.equal(toJs.headers['cache-control'], NO_CACHE, 'request path versioned, real path src/app.js');
      const both = await get('/vendor/three/0.149.0/tosub/inner.js');
      assert.equal(both.status, 200);
      assert.equal(both.headers['cache-control'], IMMUTABLE);
      // the 304 follows the same rule
      assert.equal((await get('/src/vlink/lib.js', { 'If-None-Match': viaJs.headers.etag })).headers['cache-control'], NO_CACHE);
      assert.equal((await get('/vendor/three/0.149.0/tosub/inner.js', { 'If-None-Match': both.headers.etag })).headers['cache-control'], IMMUTABLE);
    });

    test('the CSP is a document header: html gets it (also on a 304), everything else none', async () => {
      assert.equal((await get('/index.html')).headers['content-security-policy'], CSP);
      assert.equal((await get('/index.html', {}, 'HEAD')).headers['content-security-policy'], CSP);
      assert.equal((await get('/src/app.js')).headers['content-security-policy'], undefined);
      assert.equal((await get('/index.html')).headers['content-security-policy-report-only'], undefined);
    });
  });
}

describe('the real site: every compressible file gzips to its exact bytes, and every file has its content-hash tag', () => {
  let srv;
  before(async () => {
    srv = await startServer({ dev: false });
  });
  after(() => srv.stop());

  test('listSiteFiles(REPO_ROOT)', async () => {
    const files = listSiteFiles(REPO_ROOT);
    assert.ok(files.length > 30);
    let gzipped = 0;
    for (const rel of files) {
      const onDisk = fs.readFileSync(path.join(REPO_ROOT, ...rel.split('/')));
      const plain = await request(srv, `/${rel.split('/').map(encodeURIComponent).join('/')}`);
      assert.equal(plain.status, 200, rel);
      assert.equal(plain.headers.etag, etagOf(onDisk), rel);
      assert.deepEqual(plain.body, onDisk, rel);
      const gz = await request(srv, `/${rel.split('/').map(encodeURIComponent).join('/')}`, { headers: GZ });
      if (gz.headers['content-encoding'] === 'gzip') {
        gzipped++;
        assert.deepEqual(zlib.gunzipSync(gz.body), onDisk, `${rel}: the gzip body decodes to the repository's exact bytes`);
        assert.equal(gz.headers.etag, etagOf(onDisk, '-gzip'), rel);
      } else {
        assert.deepEqual(gz.body, onDisk, rel);
      }
    }
    assert.ok(gzipped > 10, `${gzipped} files were gzipped`);
  });
});

describe('a file over MEMORY_FILE_LIMIT is streamed: weak size-mtime tag, never compressed, Vary for a compressible type', () => {
  let base;
  let srv;
  before(async () => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-big-'));
    const root = path.join(base, 'site');
    fs.mkdirSync(path.join(root, 'img'), { recursive: true });
    fs.mkdirSync(path.join(root, 'styles'));
    fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html>');
    fs.writeFileSync(path.join(root, 'img', 'big.bin'), Buffer.alloc(MEMORY_FILE_LIMIT + 1, 7));
    fs.writeFileSync(path.join(root, 'styles', 'big.css'), Buffer.alloc(MEMORY_FILE_LIMIT + 1, 0x61));
    fs.writeFileSync(path.join(root, 'styles', 'edge.css'), Buffer.alloc(MEMORY_FILE_LIMIT, 0x61));
    srv = await startServer({ root: path.join(base, 'site') });
  });
  after(async () => {
    await srv.stop();
    fs.rmSync(base, { recursive: true, force: true });
  });

  test('big.bin and big.css', async () => {
    for (const [p, type, vary] of [['/img/big.bin', 'application/octet-stream', undefined], ['/styles/big.css', 'text/css; charset=utf-8', 'Accept-Encoding']]) {
      const st = fs.statSync(path.join(base, 'site', ...p.split('/')));
      const tag = `W/"${st.size}-${Math.trunc(st.mtimeMs)}"`;
      const r = await request(srv, p, { headers: GZ });
      assert.equal(r.status, 200, p);
      assert.equal(r.headers.etag, tag, p);
      assert.equal(r.headers['content-encoding'], undefined, p);
      assert.equal(r.headers['content-type'], type);
      assert.equal(r.headers.vary, vary, p);
      assert.equal(r.headers['content-length'], String(MEMORY_FILE_LIMIT + 1));
      assert.equal(r.body.length, MEMORY_FILE_LIMIT + 1);
      assert.equal(r.headers['cache-control'], NO_CACHE);
      const h = await request(srv, p, { method: 'HEAD', headers: GZ });
      assert.equal(h.headers['content-length'], String(MEMORY_FILE_LIMIT + 1));
      assert.equal(h.headers.etag, tag);
      assert.equal(h.body.length, 0);
      const c = await request(srv, p, { headers: { 'If-None-Match': tag } });
      assert.equal(c.status, 304, p);
      assert.equal(c.body.length, 0);
      assert.equal(c.headers.etag, tag);
      assert.equal((await request(srv, p, { headers: { 'If-None-Match': `W/"1-1", ${tag.slice(2)}` } })).status, 304, 'weak comparison');
      assert.equal((await request(srv, p, { headers: { 'If-None-Match': '"1-1"' } })).status, 200);
    }
  });

  test('a file of exactly MEMORY_FILE_LIMIT bytes is the largest one kept in memory: strong tag, gzip', async () => {
    const r = await request(srv, '/styles/edge.css', { headers: GZ });
    assert.equal(r.status, 200);
    assert.equal(r.headers['content-encoding'], 'gzip');
    assert.match(r.headers.etag, /^"[A-Za-z0-9_-]{43}-gzip"$/);
    assert.equal(zlib.gunzipSync(r.body).length, MEMORY_FILE_LIMIT);
  });
});

describe('the memory cache, in-process', () => {
  let base;
  let server;
  let port;
  const calls = { readFile: [], createReadStream: 0 };
  const realReadFile = fs.promises.readFile;
  const realCreateReadStream = fs.createReadStream;
  const getFrom = (rawPath, { method = 'GET', headers = {} } = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: rawPath, method, headers, agent: false }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      });
      req.on('error', reject);
      req.end();
    });
  before(async () => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-mem-'));
    fs.mkdirSync(path.join(base, 'src'));
    fs.mkdirSync(path.join(base, 'img'));
    fs.writeFileSync(path.join(base, 'index.html'), '<!doctype html>');
    fs.writeFileSync(path.join(base, 'src', 'a.js'), text(3000, 'a;'));
    fs.writeFileSync(path.join(base, 'img', 'big.bin'), Buffer.alloc(MEMORY_FILE_LIMIT + 1));
    fs.promises.readFile = (...args) => {
      calls.readFile.push(String(args[0]));
      return realReadFile.apply(fs.promises, args);
    };
    fs.createReadStream = (...args) => {
      calls.createReadStream++;
      return realCreateReadStream.apply(fs, args);
    };
    ({ server } = createMpServer({ root: base, dev: false }));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
  });
  after(async () => {
    fs.promises.readFile = realReadFile;
    fs.createReadStream = realCreateReadStream;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(base, { recursive: true, force: true });
  });
  afterEach(() => {
    calls.readFile = [];
    calls.createReadStream = 0;
  });

  test('a small file is read once for any number of requests, HEADs and gzip variants; a big one is streamed each time', async () => {
    for (let i = 0; i < 3; i++) assert.equal((await getFrom('/src/a.js')).status, 200);
    await getFrom('/src/a.js', { headers: GZ });
    await getFrom('/src/a.js', { method: 'HEAD' });
    assert.equal(calls.readFile.filter((p) => /a\.js$/.test(p)).length, 1);
    assert.equal(calls.createReadStream, 0, 'a small file is never streamed');
    await getFrom('/img/big.bin');
    await getFrom('/img/big.bin');
    assert.equal(calls.createReadStream, 2);
    assert.equal(calls.readFile.filter((p) => /big\.bin$/.test(p)).length, 0, 'a big file is never read whole');
  });

  test('a change of size or mtime is noticed on the next request', async () => {
    const p = path.join(base, 'src', 'a.js');
    const before1 = await getFrom('/src/a.js');
    fs.writeFileSync(p, text(3000, 'b;'));
    const later = new Date(Date.now() + 10_000);
    fs.utimesSync(p, later, later);
    const after1 = await getFrom('/src/a.js');
    assert.deepEqual(after1.body, text(3000, 'b;'));
    assert.notEqual(after1.headers.etag, before1.headers.etag);
    assert.equal(calls.readFile.filter((x) => /a\.js$/.test(x)).length, 1, 'cached by the previous test, read again after the change');
  });
});
