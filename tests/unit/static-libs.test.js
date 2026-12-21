// server/lib/static.mjs and the cache and CSP_MODE parts of server/lib/headers.mjs, without starting a server (v1.1.5, brief
// items 6 and 7). The expected strings are spelled out here on purpose: a mistake in headers.mjs must not be followed by its
// own test, and v1.1.6's check-host compares the same text.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, before, describe, test } from 'node:test';
import { Writable } from 'node:stream';
import zlib from 'node:zlib';
import {
  CACHE_API, CACHE_DEFAULT, CACHE_IMMUTABLE, CSP_MODES, CLASSIC_CSP, NEWAPP_CSP, cspHeaders, isVersionedVendorPath, parseCspMode,
} from '../../server/lib/headers.mjs';
import {
  GZIP_MIN_BYTES, MEMORY_CACHE_LIMIT, MEMORY_FILE_LIMIT, acceptsGzip, cacheControlFor, createStatic, etagOf, ifNoneMatchMatches, isCompressible,
  parseIfNoneMatch,
} from '../../server/lib/static.mjs';

describe('the cache constants (the text v1.1.6 compares)', () => {
  test('exact strings', () => {
    assert.equal(CACHE_DEFAULT, 'no-cache');
    assert.equal(CACHE_IMMUTABLE, 'public, max-age=31536000, immutable');
    assert.equal(CACHE_API, 'no-store');
  });
  test('the limits', () => {
    assert.equal(MEMORY_FILE_LIMIT, 8 * 1024 * 1024);
    assert.equal(MEMORY_CACHE_LIMIT, 64 * 1024 * 1024);
    assert.equal(GZIP_MIN_BYTES, 1024);
  });
});

describe('isVersionedVendorPath', () => {
  const yes = [
    'vendor/three/0.149.0/build/three.min.js',
    'vendor/three/0.149.0/x',
    'vendor/marked/15.0.12/marked.min.js',
    'vendor/marked/15.0.12/lib/marked.esm.js',
    'vendor/@fontsource/inter/5.3.0/files/inter-latin-400-normal.woff2',
    'vendor/@fontsource/share-tech-mono/5.3.0/LICENSE',
    'vendor/fonts/2026-12-05/fonts.css',
    'vendor/pkg/1.0.0-beta.1/x.js',
    'vendor/pkg/1.0.0+build.5/x.js',
    'vendor/@scope/pkg/2.0.0-rc.1/x.js',
  ];
  const no = [
    'vendor/MANIFEST.json',
    'vendor',
    'vendor/',
    'vendor/three',
    'vendor/three/0.149.0', // the folder itself (a 301 without its slash), not a file below it
    'vendor/three/0.149.0/',
    'vendor/three/latest/three.js',
    'vendor/three/0.149/three.js',
    'vendor/three/v0.149.0/three.js',
    'vendor/three/0.149.0.1/three.js',
    'vendor/three/0.149.0x/three.js',
    'vendor/three/x.y.z/three.js',
    'vendor/@fontsource/inter/5.3.0', // a scoped folder itself
    'vendor/@fontsource/5.3.0/x.js', // a scope with no package
    'vendor/@fontsource/inter/latest/x.js',
    'vendor/fonts/2026-12-5/fonts.css',
    'vendor/fonts/2026-12-05', // the dated folder itself
    'vendor/three/2026-12-05/x.js', // the dated rule is for fonts only
    'vendor/fonts/latest/fonts.css',
    'vendor//three/0.149.0/x.js',
    'Vendor/three/0.149.0/x.js', // the match is exact: an odd case just gets the default
    'VENDOR/three/0.149.0/x.js',
    'js/three/0.149.0/x.js',
    'index.html',
    'tests/vendor/three/0.149.0/x.js',
    // PIN (v1.3.0, brief item 2 "Decided" and item 12): the snapshot's own copies at /v1/vendor/ are not versioned vendor paths
    // (the rule is anchored at the root vendor/), so they are served no-cache with their ETag (tests/server/v1.test.js). A
    // version that makes them immutable changes isVersionedVendorPath, these two rows and that server case together.
    'v1/vendor/three/0.149.0/build/three.min.js',
    'v1/vendor/fonts/2026-12-05/fonts.css',
    '',
  ];
  for (const p of yes) test(`${p} is versioned`, () => assert.equal(isVersionedVendorPath(p), true));
  for (const p of no) test(`${JSON.stringify(p)} is not`, () => assert.equal(isVersionedVendorPath(p), false));
  test('anything that is not a string is not', () => {
    for (const v of [undefined, null, 5, ['vendor', 'a', '1.0.0', 'x'], {}]) assert.equal(isVersionedVendorPath(v), false);
  });
});

describe('cacheControlFor: both the request path and the real path must be versioned', () => {
  test('the four combinations', () => {
    const v = 'vendor/three/0.149.0/x.js';
    assert.equal(cacheControlFor(v, v), CACHE_IMMUTABLE);
    assert.equal(cacheControlFor('js/link/x.js', v), CACHE_DEFAULT, 'a request path that is not versioned');
    assert.equal(cacheControlFor(v, 'js/x.js'), CACHE_DEFAULT, 'a link whose target is not versioned');
    assert.equal(cacheControlFor('js/x.js', 'js/x.js'), CACHE_DEFAULT);
  });
});

describe('CSP_MODE', () => {
  test('unset, empty and enforce are enforce; report-only is report-only; anything else is refused (case-sensitive)', () => {
    assert.deepEqual(CSP_MODES, ['enforce', 'report-only']);
    for (const v of [undefined, null, '', 'enforce']) assert.deepEqual(parseCspMode(v), { ok: true, mode: 'enforce' }, JSON.stringify(v));
    assert.deepEqual(parseCspMode('report-only'), { ok: true, mode: 'report-only' });
    for (const v of ['Report-Only', 'REPORT-ONLY', ' report-only', 'report-only ', 'report', 'off', 'none', '0', 'true', 'enforce,report-only', ' ']) {
      const r = parseCspMode(v);
      assert.equal(r.ok, false, JSON.stringify(v));
      assert.match(r.usage, /CSP_MODE/);
      assert.match(r.usage, /enforce/);
      assert.match(r.usage, /report-only/);
    }
  });
  test('cspHeaders: the enforced header, or the same string in Report-Only and no enforced header; only for html documents', () => {
    // Changes on purpose at the switch-over (v1.3.9): the root index.html is the new app's (Trusted Types), classic's page is v1/index.html.
    assert.deepEqual(cspHeaders('v1/index.html', 'text/html; charset=utf-8'), { 'Content-Security-Policy': CLASSIC_CSP });
    assert.deepEqual(cspHeaders('v1/index.html', 'text/html; charset=utf-8', { cspMode: 'enforce' }), { 'Content-Security-Policy': CLASSIC_CSP });
    assert.deepEqual(cspHeaders('v1/index.html', 'text/html; charset=utf-8', { cspMode: 'report-only' }), { 'Content-Security-Policy-Report-Only': CLASSIC_CSP });
    assert.deepEqual(cspHeaders('index.html', 'text/html; charset=utf-8', { cspMode: 'report-only' }), { 'Content-Security-Policy-Report-Only': NEWAPP_CSP });
    assert.deepEqual(cspHeaders('index.html', 'text/html; charset=utf-8'), { 'Content-Security-Policy': NEWAPP_CSP });
    assert.deepEqual(cspHeaders('next.html', 'text/html; charset=utf-8'), { 'Content-Security-Policy': CLASSIC_CSP });
    assert.deepEqual(cspHeaders('real.html', 'text/html; charset=utf-8'), { 'Content-Security-Policy': CLASSIC_CSP });
    assert.ok(NEWAPP_CSP.includes("require-trusted-types-for 'script'"), 'Trusted Types stay in the report-only policy');
    assert.doesNotMatch(NEWAPP_CSP, /report-(uri|to)/);
    assert.deepEqual(cspHeaders('index.html', 'text/html; charset=utf-8', { isRefCopy: true }), {});
    assert.deepEqual(cspHeaders('v1/index.html', 'text/html; charset=utf-8', { isRefCopy: true }), {});
    assert.deepEqual(cspHeaders('js/app.js', 'text/javascript; charset=utf-8'), {});
    assert.deepEqual(cspHeaders('img/a.png', 'image/png', { cspMode: 'report-only' }), {});
  });
});

describe('acceptsGzip', () => {
  const yes = ['gzip', 'GZIP', 'gzip, deflate', 'deflate, gzip', 'gzip, deflate, br', 'br;q=1.0, gzip;q=0.8', '*', 'gzip;q=1', 'gzip; q=0.001', 'identity, *', 'gzip;q=0, gzip', 'deflate, *;q=0.5', ' gzip ', 'gzip;q=1.000'];
  const no = [undefined, null, '', ' ', 'identity', 'deflate', 'br', 'gzip;q=0', 'gzip;q=0.0', 'gzip;q=0.000', 'gzip ; q=0', '*;q=0', 'gzip;q=0, *', '*, gzip;q=0', 'deflate, gzip;q=0', 'gzip;q=abc', 'gzip;q=2', 'gzip;q=-1', 'gzipp', 'x-gzip', 'gzip2'];
  for (const v of yes) test(`${JSON.stringify(v)} allows gzip`, () => assert.equal(acceptsGzip(v), true));
  for (const v of no) test(`${JSON.stringify(v)} does not`, () => assert.equal(acceptsGzip(v), false));
});

describe('the header parsers read in linear time (a long run of spaces between non-space characters)', () => {
  // 64 000 characters: four times Node's 16 KiB header limit, so no request can carry it, and far more than a quadratic
  // parser can chew in a bound of 250 ms (the old q-value regex needed seconds). A linear parser needs well under a
  // millisecond; the bound is generous so a loaded machine can't fail it.
  const N = 64_000;
  const spaces = ' '.repeat(N);
  const within = (label, fn) => {
    const start = process.hrtime.bigint();
    const result = fn();
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    assert.ok(ms < 250, `${label} took ${ms.toFixed(0)} ms for ${N} spaces`);
    return result;
  };
  test('acceptsGzip: spaces inside a q value, between parameters and around the "="', () => {
    assert.equal(within('q value', () => acceptsGzip(`gzip;q=1${spaces}x`)), false, 'an unreadable q (inner spaces) still counts as 0');
    assert.equal(within('q value, star', () => acceptsGzip(`*;q=0.5${spaces}x, gzip`)), true, 'the star has an unreadable q (0), but gzip is named with q 1');
    assert.equal(within('before the "="', () => acceptsGzip(`gzip;q${spaces}=0`)), false, 'the name is trimmed: a q of 0');
    assert.equal(within('after the "="', () => acceptsGzip(`gzip;q=${spaces}0`)), false, 'leading spaces of the value are trimmed: a q of 0');
    assert.equal(within('trailing', () => acceptsGzip(`gzip;q=1${spaces}`)), true, 'trailing spaces of the value are trimmed: a q of 1');
    assert.equal(within('no "="', () => acceptsGzip(`gzip;${spaces}x;q=0`)), false);
    assert.equal(within('many parameters', () => acceptsGzip(`gzip${';a=b'.repeat(N / 4)};q=0.5`)), true);
  });
  test('parseIfNoneMatch, isVersionedVendorPath and parseCspMode stay within the same bound', () => {
    assert.deepEqual(within('If-None-Match', () => parseIfNoneMatch(`"a"${spaces}x${spaces}"b"`)), ['"a"', '"b"']);
    assert.deepEqual(within('If-None-Match, no tag', () => parseIfNoneMatch(`W/${spaces}x`)), []);
    assert.equal(within('versioned path', () => isVersionedVendorPath(`vendor/three/${spaces}x/y.js`)), false);
    assert.equal(within('versioned path, version', () => isVersionedVendorPath(`vendor/pkg/1.0.0-${spaces}x/y.js`)), false, 'spaces are not in a version suffix');
    assert.equal(within('csp mode', () => parseCspMode(`report-only${spaces}x`)).ok, false);
  });
});

describe('If-None-Match', () => {
  test('parseIfNoneMatch reads a list, strips W/, keeps *, ignores what is not a tag', () => {
    assert.deepEqual(parseIfNoneMatch('"a"'), ['"a"']);
    assert.deepEqual(parseIfNoneMatch('"a", "b"'), ['"a"', '"b"']);
    assert.deepEqual(parseIfNoneMatch('W/"a" ,W/"b"'), ['"a"', '"b"']);
    assert.deepEqual(parseIfNoneMatch('*'), ['*']);
    assert.deepEqual(parseIfNoneMatch('"a,b", "c"'), ['"a,b"', '"c"'], 'a comma inside a tag is part of it');
    assert.deepEqual(parseIfNoneMatch('"a-gzip"'), ['"a-gzip"']);
    assert.deepEqual(parseIfNoneMatch('a'), []);
    assert.deepEqual(parseIfNoneMatch(''), []);
    assert.deepEqual(parseIfNoneMatch(undefined), []);
  });
  test('ifNoneMatchMatches compares weakly against any of the current tags', () => {
    const tags = ['"h"', '"h-gzip"'];
    assert.equal(ifNoneMatchMatches('"h"', tags), true);
    assert.equal(ifNoneMatchMatches('"h-gzip"', tags), true);
    assert.equal(ifNoneMatchMatches('W/"h"', tags), true);
    assert.equal(ifNoneMatchMatches('W/"h-gzip"', tags), true);
    assert.equal(ifNoneMatchMatches('"x", "y", "h"', tags), true);
    assert.equal(ifNoneMatchMatches('*', tags), true);
    assert.equal(ifNoneMatchMatches('"x"', tags), false);
    assert.equal(ifNoneMatchMatches('"H"', tags), false, 'tags are case-sensitive');
    assert.equal(ifNoneMatchMatches('h', tags), false, 'an unquoted value is no tag');
    assert.equal(ifNoneMatchMatches('', tags), false);
    assert.equal(ifNoneMatchMatches(undefined, tags), false);
    assert.equal(ifNoneMatchMatches('W/"3-5"', ['W/"3-5"']), true, 'the streamed files weak tag');
    assert.equal(ifNoneMatchMatches('"3-5"', ['W/"3-5"']), true);
  });
  test('etagOf is the quoted base64url sha-256 of the bytes, with -gzip inside the quotes for the gzip variant', () => {
    const body = Buffer.from('hello');
    const h = createHash('sha256').update(body).digest('base64url');
    assert.equal(etagOf(body), `"${h}"`);
    assert.equal(etagOf(body, { gzip: true }), `"${h}-gzip"`);
    assert.match(etagOf(body), /^"[A-Za-z0-9_-]{43}"$/);
    assert.notEqual(etagOf(Buffer.from('hellp')), etagOf(body));
  });
});

describe('isCompressible', () => {
  test('the seven compressible types, parameters ignored; nothing else', () => {
    for (const t of ['text/html; charset=utf-8', 'text/css; charset=utf-8', 'text/javascript; charset=utf-8', 'text/markdown; charset=utf-8', 'application/json; charset=utf-8', 'application/manifest+json; charset=utf-8', 'image/svg+xml', 'TEXT/HTML']) {
      assert.equal(isCompressible(t), true, t);
    }
    for (const t of ['image/png', 'image/jpeg', 'image/webp', 'image/x-icon', 'font/woff2', 'application/octet-stream', 'text/plain', 'application/javascript']) {
      assert.equal(isCompressible(t), false, t);
    }
  });
});

// createStatic on its own: a fake request and response, real files in a temporary folder, small limits.
describe('createStatic: the memory cache', () => {
  let dir;
  const counts = { readFile: 0, createReadStream: 0 };
  const realReadFile = fs.promises.readFile;
  const realCreateReadStream = fs.createReadStream;
  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-static-'));
    fs.promises.readFile = (...args) => {
      counts.readFile++;
      return realReadFile.apply(fs.promises, args);
    };
    fs.createReadStream = (...args) => {
      counts.createReadStream++;
      return realCreateReadStream.apply(fs, args);
    };
  });
  after(() => {
    fs.promises.readFile = realReadFile;
    fs.createReadStream = realCreateReadStream;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  afterEach(() => {
    counts.readFile = 0;
    counts.createReadStream = 0;
  });

  const file = (name, bytes) => {
    const p = path.join(dir, name);
    fs.writeFileSync(p, bytes);
    const st = fs.statSync(p);
    return { file: p, size: st.size, mtimeMs: st.mtimeMs };
  };
  const fakeRes = () => {
    const res = { status: null, headers: null, body: null, destroyed: false, ended: false };
    res.writeHead = (status, headers) => {
      res.status = status;
      res.headers = headers;
    };
    res.end = (body) => {
      res.body = body;
      res.ended = true;
    };
    return res;
  };
  const get = async (st, info, { headers = {}, method = 'GET' } = {}) => {
    const res = fakeRes();
    await st.serveFile({ method, headers }, res, { requestPath: 'js/x', servedPath: 'js/x', mime: 'application/octet-stream', ...info });
    return res;
  };

  test('a file is read once and served from memory until its size or mtime changes', async () => {
    const st = createStatic({ baseHeaders: () => ({}) });
    const info = file('a.bin', Buffer.alloc(3000, 1));
    const first = await get(st, info);
    for (let i = 0; i < 2; i++) assert.equal((await get(st, info)).status, 200);
    assert.equal(counts.readFile, 1);
    assert.deepEqual(st.cacheStats(), { entries: 1, bytes: 3000 });
    // same path, new mtime: read again, and the cache holds one entry for the path
    const changed = file('a.bin', Buffer.alloc(3000, 2));
    changed.mtimeMs = info.mtimeMs + 5000;
    const r = await get(st, changed);
    assert.equal(counts.readFile, 2);
    assert.deepEqual([...r.body], [...Buffer.alloc(3000, 2)]);
    assert.notEqual(r.headers.ETag, first.headers.ETag, 'new bytes, new tag');
    assert.equal(st.cacheStats().entries, 1);
    // same mtime, new size
    const bigger = file('a.bin', Buffer.alloc(3500, 3));
    bigger.mtimeMs = changed.mtimeMs;
    assert.equal((await get(st, bigger)).body.length, 3500);
  });

  test('concurrent requests for a cold file read it once', async () => {
    const st = createStatic({ baseHeaders: () => ({}) });
    const info = file('c.bin', Buffer.alloc(2000, 4));
    const all = await Promise.all([get(st, info), get(st, info), get(st, info), get(st, info)]);
    assert.deepEqual(all.map((r) => r.status), [200, 200, 200, 200]);
    assert.equal(counts.readFile, 1);
  });

  test('the cache is bounded and the oldest entry goes first', async () => {
    const st = createStatic({ baseHeaders: () => ({}), memoryCacheLimit: 10_000 });
    const a = file('o1.bin', Buffer.alloc(4000, 1));
    const b = file('o2.bin', Buffer.alloc(4000, 2));
    const c = file('o3.bin', Buffer.alloc(4000, 3));
    await get(st, a);
    await get(st, b);
    assert.deepEqual(st.cacheStats(), { entries: 2, bytes: 8000 });
    await get(st, c); // 12000 > 10000: o1 goes
    assert.deepEqual(st.cacheStats(), { entries: 2, bytes: 8000 });
    counts.readFile = 0;
    await get(st, b);
    await get(st, c);
    assert.equal(counts.readFile, 0, 'o2 and o3 are still cached');
    await get(st, a);
    assert.equal(counts.readFile, 1, 'o1 was evicted and is read again');
    assert.equal(st.cacheStats().bytes <= 10_000, true);
  });

  test('a compressible body counts with its gzip body, and the gzip body decodes to the exact bytes', async () => {
    const st = createStatic({ baseHeaders: () => ({}) });
    const body = Buffer.from('<p>hello</p>\n'.repeat(500));
    const info = file('g.html', body);
    const r = await get(st, { ...info, mime: 'text/html; charset=utf-8' }, { headers: { 'accept-encoding': 'gzip' } });
    // the fake res got the gzip body
    assert.equal(r.headers['Content-Encoding'], 'gzip');
    assert.deepEqual(zlib.gunzipSync(r.body), body);
    assert.equal(r.headers['Content-Length'], r.body.length);
    assert.equal(st.cacheStats().bytes, body.length + r.body.length);
  });
});

describe('createStatic: what is streamed and what is not', () => {
  let dir;
  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-static-big-'));
  });
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('a file over memoryFileLimit is streamed with a weak size-mtime tag, never compressed, and not kept', async () => {
    const p = path.join(dir, 'big.css');
    fs.writeFileSync(p, Buffer.alloc(5000, 0x61));
    const { size, mtimeMs } = fs.statSync(p);
    const st = createStatic({ baseHeaders: () => ({}), memoryFileLimit: 4096 });
    const sent = [];
    const res = new Writable({ write(chunk, _enc, cb) { sent.push(chunk); cb(); } });
    res.writeHead = (status, headers) => Object.assign(res, { status, headers });
    const finished = new Promise((resolve) => res.on('finish', resolve));
    await st.serveFile({ method: 'GET', headers: { 'accept-encoding': 'gzip' } }, res, { file: p, size, mtimeMs, requestPath: 'css/big.css', servedPath: 'css/big.css', mime: 'text/css; charset=utf-8' });
    await finished;
    assert.equal(res.status, 200);
    assert.equal(res.headers.ETag, `W/"${size}-${Math.trunc(mtimeMs)}"`);
    assert.equal(res.headers['Content-Encoding'], undefined);
    assert.equal(res.headers.Vary, 'Accept-Encoding');
    assert.equal(res.headers['Content-Length'], size);
    assert.equal(Buffer.concat(sent).length, size);
    assert.deepEqual(st.cacheStats(), { entries: 0, bytes: 0 });
  });
});
