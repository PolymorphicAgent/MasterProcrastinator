// GET /sw.js (v1.1.5 brief items 8 and 15): the built-in tombstone when the site has no sw.js file, the root's own sw.js when
// it is a regular file whose real path is <real root>/sw.js (a real one wins; sw.js is on the allowlist since v1.7.1, and this
// route answers it before the static files), and in dev the dummy worker while its fault is on. All three go through the same response path as a static
// JavaScript file: no-cache, an ETag of the bytes sent, 304, gzip when at least 1 KiB and accepted, Vary: Accept-Encoding
// always, no CSP (it is not HTML). The tombstone's behaviour is tests/unit/tombstone.test.js and tests/e2e/sw/.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, before, describe, test } from 'node:test';
import zlib from 'node:zlib';
import { createMpServer } from '../../server/lib/create-server.mjs';
import { DUMMY_SW_JS } from '../../server/lib/fault.mjs';
import { TOMBSTONE_JS } from '../../server/lib/tombstone.mjs';
import { precacheFiles } from '../../server/lib/allowlist.mjs';
import { REPO_ROOT, request, startServer } from '../helpers/mpserver.js';

const WIN = process.platform === 'win32';
const LINK_KIND = WIN ? 'junction' : 'dir';
const JS_TYPE = 'text/javascript; charset=utf-8';
const sha = (bytes) => createHash('sha256').update(bytes).digest('base64url');
const GZ = { 'Accept-Encoding': 'gzip' };
const DEV_HEADER = { 'X-MP-Dev': '1', 'Content-Type': 'application/json' };
const REAL_SW = `// a real service worker\n${'self.addEventListener("fetch", () => {});\n'.repeat(60)}`; // over 1 KiB, so it is compressible too

function makeSite() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-sw-'));
  const root = path.join(base, 'site');
  const put = (rel, bytes) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), bytes);
  };
  put('index.html', '<!doctype html><title>x</title>');
  put('src/app.js', 'console.log("app");\n');
  fs.mkdirSync(path.join(base, 'outside'));
  fs.writeFileSync(path.join(base, 'outside', 'secret.js'), 'SECRET-OUTSIDE');
  fs.writeFileSync(path.join(base, 'outside', 'sw.js'), 'SECRET-OUTSIDE-SW');
  return { base, root, put, swPath: path.join(root, 'sw.js') };
}

const plainBody = (r) => (r.headers['content-encoding'] === 'gzip' ? zlib.gunzipSync(r.body).toString('utf8') : r.text);

for (const dev of [false, true]) {
  describe(`/sw.js, ${dev ? 'dev' : 'production'}`, () => {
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
    afterEach(() => {
      fs.rmSync(site.swPath, { recursive: true, force: true });
    });
    const get = (p, o) => request(srv, p, o);

    test('without a file: 200 and the tombstone, as text/javascript with no-cache, an ETag of its bytes, the base headers and no CSP', async () => {
      const r = await get('/sw.js');
      assert.equal(r.status, 200);
      assert.equal(r.headers['content-type'], JS_TYPE);
      assert.equal(r.headers['cache-control'], 'no-cache');
      assert.equal(r.headers.etag, `"${sha(Buffer.from(TOMBSTONE_JS))}"`, 'a content hash of the bytes sent (no gzip was asked for)');
      assert.equal(r.headers.vary, 'Accept-Encoding');
      assert.equal(r.headers['content-encoding'], undefined);
      assert.equal(r.text, TOMBSTONE_JS);
      assert.equal(r.headers['content-length'], String(Buffer.byteLength(TOMBSTONE_JS)));
      assert.equal(r.headers['x-content-type-options'], 'nosniff');
      assert.equal(r.headers['referrer-policy'], 'no-referrer');
      assert.equal(r.headers['cross-origin-opener-policy'], 'same-origin');
      assert.ok(r.headers['permissions-policy']);
      assert.equal(r.headers['strict-transport-security'], dev ? undefined : 'max-age=31536000');
      assert.equal(r.headers['x-mp-root'] !== undefined, dev);
      assert.equal(r.headers['content-security-policy'], undefined);
      assert.equal(r.headers['content-security-policy-report-only'], undefined);
      assert.equal(r.headers['last-modified'], undefined);
      assert.equal(r.headers['accept-ranges'], undefined);
    });

    test('gzip when accepted: the same worker, the gzip tag, Vary; q=0 refuses it; HEAD has the length GET would send', async () => {
      assert.ok(Buffer.byteLength(TOMBSTONE_JS) >= 1024, 'the tombstone is big enough to be compressed (a size test, not a rule of the worker)');
      const gz = await get('/sw.js', { headers: GZ });
      assert.equal(gz.headers['content-encoding'], 'gzip');
      assert.equal(gz.headers.vary, 'Accept-Encoding');
      assert.equal(gz.headers.etag, `"${sha(Buffer.from(TOMBSTONE_JS))}-gzip"`);
      assert.equal(zlib.gunzipSync(gz.body).toString('utf8'), TOMBSTONE_JS, 'the gzip body decodes to the exact bytes');
      const refused = await get('/sw.js', { headers: { 'Accept-Encoding': 'gzip;q=0' } });
      assert.equal(refused.headers['content-encoding'], undefined);
      assert.equal(refused.text, TOMBSTONE_JS);
      assert.equal(refused.headers.vary, 'Accept-Encoding');
      const head = await get('/sw.js', { method: 'HEAD', headers: GZ });
      assert.equal(head.status, 200);
      assert.equal(head.body.length, 0);
      assert.equal(head.headers['content-length'], String(gz.body.length));
      assert.equal(head.headers.etag, gz.headers.etag);
      assert.equal(head.headers['content-type'], JS_TYPE);
    });

    test('304 on a matching If-None-Match (a list, a weak tag, either encoding, *), with the headers repeated and no body; another tag is a 200', async () => {
      const plain = (await get('/sw.js')).headers.etag;
      const gz = (await get('/sw.js', { headers: GZ })).headers.etag;
      for (const inm of [plain, `W/${plain}`, `"x", ${plain}`, gz, '*']) {
        const r = await get('/sw.js', { headers: { 'If-None-Match': inm } });
        assert.equal(r.status, 304, inm);
        assert.equal(r.body.length, 0);
        assert.equal(r.headers['cache-control'], 'no-cache');
        assert.equal(r.headers.etag, plain);
        assert.equal(r.headers.vary, 'Accept-Encoding');
        assert.equal(r.headers['x-content-type-options'], 'nosniff');
      }
      assert.equal((await get('/sw.js', { headers: { 'If-None-Match': '"other"' } })).status, 200);
      assert.equal((await get('/sw.js', { headers: { 'If-Modified-Since': new Date(Date.now() + 1e9).toUTCString() } })).status, 200, 'If-Modified-Since is ignored');
    });

    test('a real sw.js in the root wins: its bytes, no-cache, its own ETag, 304 and gzip like any static file; no CSP', async () => {
      const tomb = await get('/sw.js');
      site.put('sw.js', REAL_SW);
      const r = await get('/sw.js');
      assert.equal(r.status, 200);
      assert.equal(r.text, REAL_SW);
      assert.equal(r.headers['content-type'], JS_TYPE);
      assert.equal(r.headers['cache-control'], 'no-cache');
      assert.equal(r.headers.etag, `"${sha(Buffer.from(REAL_SW))}"`);
      assert.notEqual(r.headers.etag, tomb.headers.etag);
      assert.equal(r.headers['content-security-policy'], undefined);
      assert.equal(r.headers.vary, 'Accept-Encoding');
      const gz = await get('/sw.js', { headers: GZ });
      assert.equal(gz.headers['content-encoding'], 'gzip');
      assert.equal(zlib.gunzipSync(gz.body).toString('utf8'), REAL_SW);
      assert.equal((await get('/sw.js', { headers: { 'If-None-Match': r.headers.etag } })).status, 304);
      // the tombstone's tag no longer matches: the browser's update check gets the real file, not a 304
      assert.equal((await get('/sw.js', { headers: { 'If-None-Match': tomb.headers.etag } })).status, 200);
    });

    test('an edited sw.js gets a new tag and a 200 at once, and deleting it brings the tombstone back (the file is looked at on every request)', async () => {
      site.put('sw.js', 'self.a = 1;\n');
      const one = await get('/sw.js');
      site.put('sw.js', 'self.a = 2;\n'); // the same length: the memory cache compares size and mtime, so the mtime moves on (as a deploy's would)
      const later = new Date(Date.now() + 5000);
      fs.utimesSync(site.swPath, later, later);
      const two = await get('/sw.js', { headers: { 'If-None-Match': one.headers.etag } });
      assert.equal(two.status, 200);
      assert.equal(two.text, 'self.a = 2;\n');
      assert.notEqual(two.headers.etag, one.headers.etag);
      fs.rmSync(site.swPath);
      const back = await get('/sw.js');
      assert.equal(back.text, TOMBSTONE_JS);
    });

    test('three workers, three ETags: the tombstone, a real file and (in dev) the dummy', async () => {
      const tomb = (await get('/sw.js')).headers.etag;
      site.put('sw.js', REAL_SW);
      const real = (await get('/sw.js')).headers.etag;
      assert.notEqual(tomb, real);
      fs.rmSync(site.swPath);
      if (dev) {
        assert.equal((await get('/__dev/fault', { method: 'POST', headers: DEV_HEADER, body: '{"mode":"dummy-sw","on":true}' })).status, 204);
        try {
          const dummy = await get('/sw.js');
          assert.equal(dummy.text, DUMMY_SW_JS);
          assert.equal(dummy.headers.etag, `"${sha(Buffer.from(DUMMY_SW_JS))}"`);
          assert.equal(new Set([tomb, real, dummy.headers.etag]).size, 3);
          // the dummy goes through the same path: no-cache, Vary, no CSP, 304
          assert.equal(dummy.headers['cache-control'], 'no-cache');
          assert.equal(dummy.headers.vary, 'Accept-Encoding');
          assert.equal(dummy.headers['content-type'], JS_TYPE);
          assert.equal(dummy.headers['content-security-policy'], undefined);
          assert.equal((await get('/sw.js', { headers: { 'If-None-Match': dummy.headers.etag } })).status, 304);
          // while the fault is on it also wins over a real file
          site.put('sw.js', REAL_SW);
          assert.equal((await get('/sw.js')).text, DUMMY_SW_JS);
          fs.rmSync(site.swPath);
        } finally {
          await get('/__dev/fault', { method: 'POST', headers: DEV_HEADER, body: '{"mode":"dummy-sw","on":false}' });
        }
        assert.equal((await get('/sw.js')).text, TOMBSTONE_JS);
      } else {
        const post = await get('/__dev/fault', { method: 'POST', headers: DEV_HEADER, body: '{"mode":"dummy-sw","on":true}' });
        assert.equal(post.status, 405, 'production has no fault route');
        assert.equal((await get('/sw.js')).text, TOMBSTONE_JS);
      }
    });

    test('a sw.js that is not a regular file of the root is not served: a directory (with or without an index.html), a link to a folder, a link out of the root', async () => {
      fs.mkdirSync(site.swPath);
      assert.equal((await get('/sw.js')).text, TOMBSTONE_JS, 'a directory');
      fs.writeFileSync(path.join(site.swPath, 'index.html'), 'SECRET-IN-DIR');
      const r = await get('/sw.js');
      assert.equal(r.text, TOMBSTONE_JS, 'a directory with an index.html');
      assert.equal((await get('/sw.js/')).status, 404);
      fs.rmSync(site.swPath, { recursive: true });

      fs.symlinkSync(path.join(site.root, 'src'), site.swPath, LINK_KIND);
      assert.equal((await get('/sw.js')).text, TOMBSTONE_JS, 'a link to a folder of the site');
      fs.rmSync(site.swPath, { recursive: true });

      fs.symlinkSync(path.join(site.base, 'outside'), site.swPath, LINK_KIND);
      const out = await get('/sw.js');
      assert.equal(out.text, TOMBSTONE_JS, 'a link out of the root');
      assert.doesNotMatch(out.text, /SECRET/);
    });

    test('a sw.js that is a link to a file (inside or outside the root) is not served either; skipped where this account cannot make file links', async (t) => {
      const attempt = (target) => {
        try {
          fs.symlinkSync(target, site.swPath, 'file');
          return true;
        } catch (err) {
          if (['EPERM', 'EACCES', 'UNKNOWN'].includes(err.code)) return false;
          throw err;
        }
      };
      if (!attempt(path.join(site.root, 'src', 'app.js'))) return t.skip('this account cannot create file symlinks (Windows without Developer Mode): the folder-link case above covers the rule');
      const inside = await get('/sw.js');
      assert.equal(inside.text, TOMBSTONE_JS, 'a link to another file of the site: the real path is not <root>/sw.js');
      assert.doesNotMatch(inside.text, /console\.log\("app"\)/);
      fs.rmSync(site.swPath);
      assert.ok(attempt(path.join(site.base, 'outside', 'sw.js')));
      const outside = await get('/sw.js');
      assert.equal(outside.text, TOMBSTONE_JS);
      assert.doesNotMatch(outside.text, /SECRET/);
    });

    test('only GET and HEAD (405 with Allow: GET, HEAD before the route), and only this exact path: a trailing slash, another case, an encoded slash and an encoded "?" are not /sw.js', async () => {
      for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
        const r = await get('/sw.js', { method });
        assert.equal(r.status, 405, method);
        assert.equal(r.headers.allow, 'GET, HEAD', method);
      }
      for (const p of ['/sw.js/', '/SW.js', '/Sw.JS', '/sw.JS', '/sw.js%2f', '/sw.js%3Fx=1', '/sw.js%00', '/sw.js.map', '/sw.jsx', '/src/sw.js', '/./sw.js/.', '/sw.js::$DATA', '/%73w.js/']) {
        const r = await get(p);
        assert.notEqual(r.text, TOMBSTONE_JS, p);
        assert.equal(r.status, 404, p);
      }
      site.put('sw.js', REAL_SW);
      for (const p of ['/SW.js', '/sw.js/', '/sw.js%3Fx']) assert.equal((await get(p)).status, 404, `${p} is not the file even when it exists`);
    });

    test('the query is ignored (the browser may add one), and so are empty and "." segments', async () => {
      for (const p of ['/sw.js?x=1', '/sw.js?', '/sw.js?../../deploy/.env', '//sw.js', '/./sw.js']) {
        const r = await get(p);
        assert.equal(r.status, 200, p);
        assert.equal(r.text, TOMBSTONE_JS, p);
      }
    });
  });
}

describe('/sw.js under CSP_MODE and in a root that has no files at all', () => {
  test('report-only sends no CSP header of either kind for the worker (it is not HTML)', async () => {
    const site = makeSite();
    const srv = await startServer({ dev: false, root: site.root, env: { CSP_MODE: 'report-only' } });
    try {
      const r = await request(srv, '/sw.js');
      assert.equal(r.status, 200);
      assert.equal(r.headers['content-security-policy'], undefined);
      assert.equal(r.headers['content-security-policy-report-only'], undefined);
      assert.equal((await request(srv, '/')).headers['content-security-policy-report-only'] !== undefined, true, 'a document of the same server does get it');
    } finally {
      await srv.stop();
      fs.rmSync(site.base, { recursive: true, force: true });
    }
  });

  test('the tombstone answers even where the root has none of the site (production from a server/-only folder)', async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-sw-empty-'));
    const root = path.join(base, 'empty');
    fs.mkdirSync(root);
    const srv = await startServer({ dev: false, root });
    try {
      const r = await request(srv, '/sw.js');
      assert.equal(r.status, 200);
      assert.equal(r.text, TOMBSTONE_JS);
      assert.equal((await request(srv, '/')).status, 404);
    } finally {
      await srv.stop();
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});

// v1.7.1: the repository's own sw.js, and everything it keeps.
describe('/sw.js of this repository (production)', () => {
  let srv;
  before(async () => {
    srv = await startServer({ dev: false });
  });
  after(async () => {
    await srv.stop();
  });

  test('is the file, as text/javascript with no-cache and no CSP', async () => {
    const r = await request(srv, '/sw.js');
    assert.equal(r.status, 200);
    assert.equal(r.headers['content-type'], JS_TYPE);
    assert.equal(r.headers['cache-control'], 'no-cache');
    assert.equal(r.headers['content-security-policy'], undefined);
    assert.ok(r.body.equals(fs.readFileSync(path.join(REPO_ROOT, 'sw.js'))));
  });

  test('every file the worker keeps, asked as it asks (?b=), is a 200 with its own bytes and no Location', async () => {
    const files = precacheFiles(REPO_ROOT);
    assert.ok(files.length > 100);
    for (const file of files) {
      const r = await request(srv, `/${file}?b=0123456789abcdef`);
      assert.equal(r.status, 200, file);
      assert.equal(r.headers.location, undefined, file);
      assert.ok(r.body.equals(fs.readFileSync(path.join(REPO_ROOT, file))), file);
    }
  });
});

// v1.7.1: sw.js is on the allowlist, which ignores case on Windows and macOS. The platform is faked in the child server, and
// files of both spellings stand in for what such a disk finds.
describe('/sw.js where names ignore case (Windows and macOS)', () => {
  test('/SW.js and /Sw.JS stay a 404, while another allowed file is served in any case', async () => {
    const site = makeSite();
    site.put('sw.js', REAL_SW);
    for (const rel of ['SW.js', 'Sw.JS', 'INDEX.HTML']) site.put(rel, '// another spelling\n');
    const env = { NODE_OPTIONS: "--import=data:text/javascript,Object.defineProperty(process,'platform',{value:'darwin'})" };
    const srv = await startServer({ dev: false, root: site.root, env });
    try {
      assert.equal((await request(srv, '/INDEX.HTML')).status, 200, 'the allowlist ignores case here');
      for (const p of ['/SW.js', '/Sw.JS', '/SW.js/']) assert.equal((await request(srv, p)).status, 404, p);
      assert.equal((await request(srv, '/sw.js')).status, 200);
    } finally {
      await srv.stop();
      fs.rmSync(site.base, { recursive: true, force: true });
    }
  });
});

// In-process, with `fs` patched: a file-system error while the real sw.js is looked for (paths.mjs's rules, as for any file).
describe('/sw.js and file-system errors (in-process)', () => {
  let site;
  let server;
  let port;
  const restores = [];
  const logged = [];
  const originalConsoleError = console.error;

  const get = (p, method = 'GET') =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: p, method, agent: false }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
      });
      req.on('error', reject);
      req.end();
    });

  /**
   * Make realpath of a path ending in sw.js fail with `fail(call number)` (an Error, or null for success); `result`, when given,
   * is what a successful call returns instead of the real answer (a file link, which this account may not be able to make).
   */
  function patchRealpath(fail, result) {
    const calls = [];
    const isSw = (p) => /[\\/]sw\.js$/.test(String(p));
    if (WIN) {
      const orig = fs.realpath.native;
      fs.realpath.native = (p, cb) => {
        if (!isSw(p)) return orig(p, cb);
        calls.push(p);
        const err = fail(calls.length);
        if (err) return cb(err);
        return result ? cb(null, result) : orig(p, cb);
      };
      restores.push(() => { fs.realpath.native = orig; });
    } else {
      const orig = fs.promises.realpath;
      fs.promises.realpath = async (p, ...rest) => {
        if (!isSw(p)) return orig(p, ...rest);
        calls.push(p);
        const err = fail(calls.length);
        if (err) throw err;
        return result ?? orig(p, ...rest);
      };
      restores.push(() => { fs.promises.realpath = orig; });
    }
    return calls;
  }
  const errorWith = (code) => Object.assign(new Error(`${code}: boom at C:\\secret-folder\\sw.js`), { code });

  before(async () => {
    site = makeSite();
    ({ server } = createMpServer({ root: site.root, dev: false }));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
    assert.equal((await get('/src/app.js')).status, 200, 'warm-up: the real root is found and kept');
  });
  after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(site.base, { recursive: true, force: true });
  });
  afterEach(() => {
    while (restores.length) restores.pop()();
    console.error = originalConsoleError;
    fs.rmSync(site.swPath, { force: true });
    logged.length = 0;
  });
  const capture = () => {
    console.error = (...args) => logged.push(args.map(String).join(' '));
  };

  test('EBUSY once while a real sw.js is looked for is retried: the real file, two calls, nothing logged', async () => {
    site.put('sw.js', REAL_SW);
    capture();
    const calls = patchRealpath((n) => (n === 1 ? errorWith('EBUSY') : null));
    const r = await get('/sw.js');
    assert.equal(r.status, 200);
    assert.equal(r.text, REAL_SW);
    assert.equal(calls.length, 2);
    assert.deepEqual(logged, []);
  });

  test('EBUSY every time is a 503 with Retry-After: 1 and one line that names the code and not the path; never the tombstone', async () => {
    site.put('sw.js', REAL_SW);
    capture();
    const calls = patchRealpath(() => errorWith('EBUSY'));
    const r = await get('/sw.js');
    assert.equal(r.status, 503);
    assert.equal(r.headers['retry-after'], '1');
    assert.equal(r.headers['cache-control'], 'no-cache');
    assert.equal(r.text, 'Service unavailable\n');
    assert.equal(calls.length, 2);
    assert.deepEqual(logged, ['mp-server: file read failed (EBUSY)']);
  });

  test('a sw.js whose real path is another file of the site is not served (a file link, simulated: this account may not be able to make one)', async () => {
    site.put('sw.js', REAL_SW);
    const calls = patchRealpath(() => null, path.join(fs.realpathSync(site.root), 'src', 'app.js'));
    const r = await get('/sw.js');
    assert.equal(calls.length, 1);
    assert.equal(r.status, 200);
    assert.equal(r.text, TOMBSTONE_JS, 'the real path is src/app.js, not sw.js');
    assert.doesNotMatch(r.text, /console\.log\("app"\)/);
  });

  test('ENOENT is "no such file": one call, no retry, the tombstone', async () => {
    capture();
    const calls = patchRealpath(() => errorWith('ENOENT'));
    const r = await get('/sw.js');
    assert.equal(r.status, 200);
    assert.equal(r.text, TOMBSTONE_JS);
    assert.equal(calls.length, 1);
    assert.deepEqual(logged, []);
  });
});
