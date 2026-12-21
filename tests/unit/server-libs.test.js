// The server libraries (server/lib/*.mjs) and the URL helpers, without starting a server.

import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import { hostHeaderAllowed, isLoopbackAddress, isLoopbackHost } from '../../server/lib/devguard.mjs';
import { REF_MAP, createRefStore, gitFailureLabel, gitFailureLine, isRefName, parseTar } from '../../server/lib/gitref.mjs';
import {
  CLASSIC_CSP, CSP_ENABLED, NEWAPP_CSP, cspFor, cspKindFor, securityHeaders,
} from '../../server/lib/headers.mjs';
import { mimeFor } from '../../server/lib/mime.mjs';
import {
  NOT_FOUND_CODES, checkSegment, isInside, isNotFoundError, parsePath, realpathOrNull, resolveFile, splitTarget, startsWithSegments, withFsRetry,
} from '../../server/lib/paths.mjs';
import { CHARACTERIZATION_URLS, CLASSIC_URL, REAL_URL, SEED_URL, V1_URL, classicUrl, withHash, withQuery } from '../helpers/urls.js';
import { APP_PAGE, CLASSIC_DIR, CLASSIC_DIRS, REPO_ROOT, V1_DIR, classicPath, classicPathIn } from '../helpers/paths.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('splitTarget: the query starts at the first literal "?" of the raw target', () => {
  test('splits once, before decoding', () => {
    assert.deepEqual(splitTarget('/js/app.js?v=1.1'), { rawPath: '/js/app.js', query: 'v=1.1' });
    assert.deepEqual(splitTarget('/a?b?c'), { rawPath: '/a', query: 'b?c' });
    assert.deepEqual(splitTarget('/index.html?../../.git/config'), { rawPath: '/index.html', query: '../../.git/config' });
    assert.deepEqual(splitTarget('/a'), { rawPath: '/a', query: '' });
    assert.deepEqual(splitTarget('/a?'), { rawPath: '/a', query: '' });
  });
  test('an encoded %3F never splits', () => {
    assert.deepEqual(splitTarget('/js/app.js%3Fv=1.1'), { rawPath: '/js/app.js%3Fv=1.1', query: '' });
  });
});

describe('parsePath', () => {
  test('clean segments; empty and "." segments vanish; trailing slash is noted', () => {
    assert.deepEqual(parsePath('/'), { ok: true, segments: [], trailingSlash: true });
    assert.deepEqual(parsePath('/js//./app.js'), { ok: true, segments: ['js', 'app.js'], trailingSlash: false });
    assert.deepEqual(parsePath('/docs/'), { ok: true, segments: ['docs'], trailingSlash: true });
    assert.deepEqual(parsePath('/a%20b.txt').segments, ['a b.txt']);
    // a final "." names the directory, so a file asked for that way is not served either; a "." inside is just dropped
    assert.deepEqual(parsePath('/js/.'), { ok: true, segments: ['js'], trailingSlash: true });
    assert.deepEqual(parsePath('/.'), { ok: true, segments: [], trailingSlash: true });
    assert.deepEqual(parsePath('/js/./app.js'), { ok: true, segments: ['js', 'app.js'], trailingSlash: false });
    assert.deepEqual(parsePath('/js/app.js/.'), { ok: true, segments: ['js', 'app.js'], trailingSlash: true });
    assert.deepEqual(parsePath('/js/a.b'), { ok: true, segments: ['js', 'a.b'], trailingSlash: false });
  });
  test('refuses what it must: 404 for everything that decodes (v1.1.5), 400 for a target that is not a path or does not decode', () => {
    const refused = {
      // not served: the answer of a missing file, whatever the reason
      '/..': 404, '/a/../b': 404, '/..%2f': 404, '/%2e%2e': 404, '/a%5cb': 404, '/\\': 404, '/.git/config': 404, '/.env': 404,
      '/a%00': 404, '/%00': 404, '/a%01b': 404, '/a%1f': 404, '/a%7f': 404, '/a/b.': 404, '/a/b%20': 404, '/GIT~1': 404, '/a~2/b': 404,
      '/a:b': 404, '/a%3Fb': 404, '/a*': 404, '/a%22b': 404, '/a<b': 404, '/a>b': 404, '/a|b': 404, '/c:/x': 404, '/x::$DATA': 404,
      // not a path, or not decodable: 400
      '/%': 400, '/%zz': 400, '/%e0%a4%a': 400, 'no-slash': 400, '*': 400, '': 400, 'http://evil.example/x': 400,
    };
    for (const [p, status] of Object.entries(refused)) {
      const r = parsePath(p);
      assert.equal(r.ok, false, p);
      assert.equal(r.status, status, p);
    }
    assert.equal(parsePath(undefined).status, 400);
    assert.equal(parsePath(null).status, 400);
  });
  test('"~" without a digit, a dot inside a name, and non-ASCII names are ordinary', () => {
    assert.deepEqual(parsePath('/a~b/c.d.e/ü%C3%A9').segments, ['a~b', 'c.d.e', 'üé']);
  });
  test('checkSegment gives a reason for what is never served, null for the rest', () => {
    for (const bad of ['..', '.git', '.env', '.', 'a\\b', 'a\0b', 'a\nb', 'a:b', 'a*', 'a?', 'a"', 'a<', 'a>', 'a|', 'a.', 'a ', 'GIT~1', 'x~9y']) {
      assert.equal(typeof checkSegment(bad), 'string', JSON.stringify(bad));
    }
    for (const ok of ['app.js', 'index.html', 'a b.js', '50%.js', 'three.min.js', '@fontsource', '0.149.0', 'ü', 'a~b', 'a-b_c']) {
      assert.equal(checkSegment(ok), null, ok);
    }
  });
  test('prefix test is case-insensitive', () => {
    assert.ok(startsWithSegments(['Tests', 'HARNESS', 'x.html'], ['tests', 'harness']));
    assert.ok(!startsWithSegments(['tests'], ['tests', 'harness']));
    assert.ok(!startsWithSegments(['tests', 'unit'], ['tests', 'harness']));
  });
  test('isInside', () => {
    const root = path.resolve('/srv/site');
    assert.ok(isInside(root, root));
    assert.ok(isInside(root, path.join(root, 'a', 'b')));
    assert.ok(!isInside(root, path.resolve('/srv/site2')));
    assert.ok(!isInside(root, path.resolve('/srv')));
    assert.ok(!isInside(root, path.join(root, '..', 'x')));
  });
});

describe('devguard', () => {
  test('loopback hosts', () => {
    for (const h of ['127.0.0.1', '127.1.2.3', 'localhost', 'LOCALHOST', '::1', '[::1]', '::ffff:127.0.0.1']) assert.ok(isLoopbackHost(h), h);
    for (const h of ['0.0.0.0', '::', '192.168.0.1', '10.0.0.1', '128.0.0.1', '127.0.0.256', 'example.com', '', undefined, '127.0.0.1.evil.com']) {
      assert.ok(!isLoopbackHost(h), String(h));
    }
  });
  test('a bound address is loopback only as a number (the check after bind())', () => {
    for (const a of ['127.0.0.1', '127.9.9.9', '::1', '::ffff:127.0.0.1']) assert.ok(isLoopbackAddress(a), a);
    for (const a of ['0.0.0.0', '::', '192.168.1.20', '10.0.0.1', '::ffff:10.0.0.1', '127.0.0.256', '127.0.0.1.evil.com', 'localhost', 'LOCALHOST', '', undefined, null, 127]) {
      assert.ok(!isLoopbackAddress(a), String(a));
    }
  });
  test('Host header check', () => {
    const headers = (...hosts) => hosts.flatMap((h) => ['Host', h]);
    assert.ok(hostHeaderAllowed(headers('localhost:8080'), 8080));
    assert.ok(hostHeaderAllowed(headers('127.0.0.1:8080'), 8080));
    assert.ok(hostHeaderAllowed(headers('[::1]:8080'), 8080));
    assert.ok(!hostHeaderAllowed(headers('localhost:8081'), 8080));
    assert.ok(!hostHeaderAllowed(headers('evil.example'), 8080));
    assert.ok(!hostHeaderAllowed(headers('localhost'), 8080));
    assert.ok(!hostHeaderAllowed([], 8080));
    assert.ok(!hostHeaderAllowed(headers('localhost:8080', 'evil.example'), 8080));
  });
});

describe('headers', () => {
  test('the header set, and HSTS only in production', () => {
    const dev = securityHeaders({ production: false });
    const prod = securityHeaders({ production: true });
    for (const h of [dev, prod]) {
      assert.equal(h['X-Content-Type-Options'], 'nosniff');
      assert.equal(h['Referrer-Policy'], 'no-referrer');
      assert.equal(h['Cross-Origin-Opener-Policy'], 'same-origin');
      for (const feature of ['camera', 'microphone', 'geolocation']) assert.ok(h['Permissions-Policy'].includes(`${feature}=()`), feature);
      assert.equal(h['Clear-Site-Data'], undefined);
    }
    assert.equal(dev['Strict-Transport-Security'], undefined);
    assert.equal(prod['Strict-Transport-Security'], 'max-age=31536000');
  });
  // Changes on purpose at the switch-over (v1.3.9, item 1): the new-app CSP is for the root page only; next.html and real.html are classic's at any depth.
  // Mutation: the old match, /(^|\/)index\.html$/ (a /v1/ page would get the Trusted Types policy).
  test('the CSP kind: newapp exactly for the root page (the served path, lower-cased, one leading "/" dropped, equals index.html); everything else is classic, a ref copy none', () => {
    for (const p of ['index.html', '/index.html', 'INDEX.HTML', '/Index.Html', '/INDEX.html']) assert.equal(cspKindFor(p), 'newapp', p);
    for (const p of ['v1/index.html', '/v1/index.html', 'sub/index.html', '/sub/index.html', 'src/index.html', 'next.html', '/NEXT.HTML', 'real.html', 'v1/next.html', 'sub/real.html',
      'xindex.html', 'index.html.bak', 'index.htm', '//index.html', 'index.html/', '', '/', 'v1/', 'ABOUT.md']) {
      assert.equal(cspKindFor(p), 'classic', p);
    }
    for (const p of ['index.html', '/NEXT.HTML', 'real.html', 'next.html']) assert.equal(cspKindFor(p, { isRefCopy: true }), null, p);
  });
  test('the CSP is defined (roadmap §3) and on from v1.1.1', () => {
    assert.equal(CSP_ENABLED, true);
    assert.equal(cspFor('classic'), CLASSIC_CSP);
    assert.equal(cspFor('newapp'), NEWAPP_CSP);
    assert.equal(cspFor(null), undefined, 'a document with no kind (a ref copy) gets none');
    assert.equal(
      CLASSIC_CSP,
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    );
    assert.equal(NEWAPP_CSP, `${CLASSIC_CSP}; worker-src 'self'; manifest-src 'self'; require-trusted-types-for 'script'; trusted-types mp-md mp-sw`);
    assert.equal(cspKindFor('/index.html'), 'newapp');
    assert.equal(cspKindFor('index.html'), 'newapp', 'a root-relative path, as the server passes it');
    assert.equal(cspKindFor('/v1/index.html'), 'classic');
    assert.equal(cspKindFor('/next.html'), 'classic');
    assert.equal(cspKindFor('/sub/next.html'), 'classic');
    assert.equal(cspKindFor('/xindex.html'), 'classic');
    assert.equal(cspKindFor('/index.html.bak'), 'classic');
    assert.equal(cspKindFor('/index.html', { isRefCopy: true }), null);
  });
});

describe('mime', () => {
  test('exactly the fixed list of roadmap §7 v1.1.5, written out here (not imported), with the query already gone', () => {
    const table = {
      html: 'text/html; charset=utf-8',
      js: 'text/javascript; charset=utf-8',
      mjs: 'text/javascript; charset=utf-8',
      css: 'text/css; charset=utf-8',
      md: 'text/markdown; charset=utf-8',
      json: 'application/json; charset=utf-8',
      webmanifest: 'application/manifest+json; charset=utf-8',
      woff2: 'font/woff2',
      png: 'image/png',
      jpg: 'image/jpeg',
      webp: 'image/webp',
      svg: 'image/svg+xml',
      ico: 'image/x-icon',
    };
    for (const [ext, type] of Object.entries(table)) {
      assert.equal(mimeFor(`/x/a.${ext}`), type, ext);
      assert.equal(mimeFor(`a.${ext.toUpperCase()}`), type, `${ext} in capitals`);
      assert.equal(mimeFor(`C:\\site\\a.${ext}`), type, `${ext} on a Windows path`);
    }
    assert.equal(mimeFor('/x/APP.JS'), 'text/javascript; charset=utf-8');
  });
  test('everything else is application/octet-stream: the types v1.1.0 knew and v1.1.5 dropped, no extension, a dot in a folder name', () => {
    for (const p of [
      'a.htm', 'a.txt', 'a.gif', 'a.jpeg', 'a.woff', 'a.ttf', 'a.otf', 'a.map', 'a.unknown', 'a', 'LICENSE', 'a.', '.js.bak', 'a.js.map', 'a.json5', 'a.mdx',
      'some.dir/LICENSE', 'C:\\some.js\\LICENSE', 'a.constructor', 'a.__proto__', 'a.toString', 'a.hasOwnProperty',
    ]) {
      assert.equal(mimeFor(p), 'application/octet-stream', p);
    }
  });
});

describe('not-found codes and the retry', () => {
  test('exactly ENOENT, ENOTDIR, ENAMETOOLONG, ELOOP and EINVAL mean not found', () => {
    assert.deepEqual([...NOT_FOUND_CODES], ['ENOENT', 'ENOTDIR', 'ENAMETOOLONG', 'ELOOP', 'EINVAL']);
    for (const code of NOT_FOUND_CODES) assert.ok(isNotFoundError(Object.assign(new Error('x'), { code })), code);
    for (const code of ['EBUSY', 'EPERM', 'EACCES', 'EMFILE', 'EIO', 'EISDIR', 'ENOSPC', undefined]) {
      assert.ok(!isNotFoundError(Object.assign(new Error('x'), { code })), String(code));
    }
    assert.ok(!isNotFoundError(null) && !isNotFoundError(undefined) && !isNotFoundError('ENOENT'));
  });
  test('withFsRetry retries any other error once, after the delay, and gives the second failure to the caller', async () => {
    const busy = () => Object.assign(new Error('busy'), { code: 'EBUSY' });
    let calls = 0;
    assert.equal(await withFsRetry(async () => (++calls === 1 ? Promise.reject(busy()) : 'ok'), { delayMs: 1 }), 'ok');
    assert.equal(calls, 2);
    calls = 0;
    await assert.rejects(withFsRetry(async () => { calls++; throw busy(); }, { delayMs: 1 }), { code: 'EBUSY' });
    assert.equal(calls, 2, 'one retry, not more');
    calls = 0;
    await assert.rejects(withFsRetry(async () => { calls++; throw Object.assign(new Error('gone'), { code: 'ENOENT' }); }, { delayMs: 1 }), { code: 'ENOENT' });
    assert.equal(calls, 1, 'a not-found error is not retried');
    calls = 0;
    const started = Date.now();
    await withFsRetry(async () => { if (++calls === 1) throw busy(); }, { delayMs: 60 });
    assert.ok(Date.now() - started >= 50, 'the default retry waits (50 ms by default)');
    // the default delay is 50 ms
    calls = 0;
    const t0 = Date.now();
    await withFsRetry(async () => { if (++calls === 1) throw busy(); });
    assert.ok(Date.now() - t0 >= 45, 'default delay');
  });
});

describe('resolveFile and realpathOrNull (a throwaway tree)', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-resolve-'));
  const outside = path.join(base, 'outside');
  const site = path.join(base, 'site');
  const kind = process.platform === 'win32' ? 'junction' : 'dir';
  let real;
  test('setup', async () => {
    for (const d of ['pub/sub', 'priv', 'outside']) fs.mkdirSync(path.join(base, d === 'outside' ? d : path.join('site', d)), { recursive: true });
    fs.writeFileSync(path.join(site, 'index.html'), 'root index');
    fs.writeFileSync(path.join(site, 'pub', 'a.js'), 'a');
    fs.writeFileSync(path.join(site, 'pub', 'index.html'), 'pub index');
    fs.writeFileSync(path.join(site, 'pub', 'sub', 'b.js'), 'b');
    fs.writeFileSync(path.join(site, 'priv', 'secret.txt'), 'secret');
    fs.writeFileSync(path.join(site, 'pub', '.hidden'), 'dot');
    fs.writeFileSync(path.join(outside, 'o.txt'), 'outside');
    fs.symlinkSync(outside, path.join(site, 'pub', 'out'), kind);
    fs.symlinkSync(path.join(site, 'priv'), path.join(site, 'pub', 'to-priv'), kind);
    fs.symlinkSync(path.join(site, 'pub', 'sub'), path.join(site, 'pub', 'to-sub'), kind);
    fs.symlinkSync(site, path.join(site, 'pub', 'to-root'), kind);
    real = await realpathOrNull(site);
    assert.ok(real);
  });
  after(() => fs.rmSync(base, { recursive: true, force: true }));

  const allowPub = (rel) => rel === '' || rel === 'index.html' || rel === 'pub' || rel.startsWith('pub/');
  const asked = [];
  const spy = (rel) => {
    asked.push(rel);
    return allowPub(rel);
  };

  test('realpathOrNull: the canonical path, null for a missing one, a throw for any other error', async () => {
    assert.equal(await realpathOrNull(path.join(site, 'pub', 'to-sub')), await realpathOrNull(path.join(site, 'pub', 'sub')));
    assert.equal(await realpathOrNull(path.join(site, 'nope')), null);
    assert.equal(await realpathOrNull(path.join(site, 'pub', 'a.js', 'x')), null, 'ENOTDIR is not found');
    assert.equal(await realpathOrNull(path.join(site, 'x'.repeat(5000))), null, 'ENAMETOOLONG is not found');
    const native = process.platform === 'win32';
    const original = native ? fs.realpath.native : fs.promises.realpath;
    const boom = Object.assign(new Error('E:\\secret\\path busy'), { code: 'EBUSY' });
    try {
      if (native) fs.realpath.native = (p, cb) => cb(boom);
      else fs.promises.realpath = async () => { throw boom; };
      await assert.rejects(realpathOrNull(site), { code: 'EBUSY' });
    } finally {
      if (native) fs.realpath.native = original;
      else fs.promises.realpath = original;
    }
  });

  test('a file, a directory index, and the root', async () => {
    const f = await resolveFile(real, ['pub', 'a.js'], { allow: allowPub });
    assert.equal(f.ok, true);
    assert.equal(fs.readFileSync(f.file, 'utf8'), 'a');
    assert.equal(f.size, 1);
    assert.equal(typeof f.mtimeMs, 'number');
    assert.equal(fs.readFileSync((await resolveFile(real, [], { trailingSlash: true, allow: allowPub })).file, 'utf8'), 'root index');
    assert.equal(fs.readFileSync((await resolveFile(real, ['pub'], { trailingSlash: true, allow: allowPub })).file, 'utf8'), 'pub index');
  });

  test('a directory without its slash is a redirect built from clean segments, with its real path; the root is never redirected', async () => {
    const r = await resolveFile(real, ['pub', 'sub'], { allow: allowPub });
    assert.deepEqual(r, { ok: true, redirect: '/pub/sub/', real: await realpathOrNull(path.join(site, 'pub', 'sub')) });
    assert.equal((await resolveFile(real, [], { allow: allowPub })).ok, true);
    assert.equal((await resolveFile(real, [], { allow: allowPub })).redirect, undefined);
    const odd = await resolveFile(real, ['pub', 'a b'], { allow: allowPub });
    assert.equal(odd.ok, false);
    assert.equal((await resolveFile(real, ['pub', 'to-sub'], { allow: allowPub })).redirect, '/pub/to-sub/', 'the redirect keeps the request spelling, the real path is the target');
  });

  test('everything refused is the same 404, whatever the reason', async () => {
    const cases = [
      ['a missing file', ['pub', 'nope.js'], {}],
      ['a file asked for with a trailing slash', ['pub', 'a.js'], { trailingSlash: true }],
      ['a private directory', ['priv'], {}],
      ['a private directory with its slash', ['priv'], { trailingSlash: true }],
      ['a private file', ['priv', 'secret.txt'], {}],
      ['a link out of the root', ['pub', 'out', 'o.txt'], {}],
      ['a link out of the root, as a directory', ['pub', 'out'], {}],
      ['a link out of the root, with its slash', ['pub', 'out'], { trailingSlash: true }],
      ['a link to a private directory', ['pub', 'to-priv'], {}],
      ['a link to a private directory, with its slash', ['pub', 'to-priv'], { trailingSlash: true }],
      ['a file behind a link to a private directory', ['pub', 'to-priv', 'secret.txt'], {}],
      ['a dotfile inside an allowed folder', ['pub', '.hidden'], {}],
      ['a directory without an index.html', ['pub', 'sub'], { trailingSlash: true }],
    ];
    for (const [label, segments, opts] of cases) {
      const r = await resolveFile(real, segments, { ...opts, allow: allowPub });
      assert.deepEqual({ ok: r.ok, status: r.status, redirect: r.redirect }, { ok: false, status: 404, redirect: undefined }, label);
      assert.equal(typeof r.reason, 'string', label);
    }
  });

  test('a link to an allowed place is served, and a link to the root only reaches what is allowed', async () => {
    assert.equal(fs.readFileSync((await resolveFile(real, ['pub', 'to-sub', 'b.js'], { allow: allowPub })).file, 'utf8'), 'b');
    assert.equal(fs.readFileSync((await resolveFile(real, ['pub', 'to-root', 'pub', 'a.js'], { allow: allowPub })).file, 'utf8'), 'a');
    assert.equal((await resolveFile(real, ['pub', 'to-root', 'priv', 'secret.txt'], { allow: allowPub })).ok, false);
  });

  test('the allowlist is asked about the real path, root-relative, before a redirect is decided', async () => {
    asked.length = 0;
    const r = await resolveFile(real, ['pub', 'to-priv'], { allow: spy });
    assert.equal(r.ok, false);
    assert.deepEqual(asked, ['priv'], 'the link was asked about by its target, and no redirect followed');
    asked.length = 0;
    await resolveFile(real, ['pub', 'to-sub'], { allow: spy });
    assert.deepEqual(asked, ['pub/sub']);
  });

  test('it refuses to run without an allow function (nothing is served by default)', async () => {
    await assert.rejects(resolveFile(real, ['pub', 'a.js']), TypeError);
    await assert.rejects(resolveFile(real, ['pub', 'a.js'], { allow: true }), TypeError);
  });

  test('a file-system error that is not "not found" is thrown, not turned into a 404', async () => {
    const boom = Object.assign(new Error('busy'), { code: 'EBUSY' });
    const original = fs.promises.stat;
    fs.promises.stat = async () => { throw boom; };
    try {
      await assert.rejects(resolveFile(real, ['pub', 'a.js'], { allow: allowPub }), { code: 'EBUSY' });
    } finally {
      fs.promises.stat = original;
    }
    fs.promises.stat = async () => { throw Object.assign(new Error('gone'), { code: 'ENOENT' }); };
    try {
      assert.equal((await resolveFile(real, ['pub', 'a.js'], { allow: allowPub })).status, 404);
    } finally {
      fs.promises.stat = original;
    }
  });
});

describe('gitref', () => {
  test('the name map is the fixed one (roadmap §6)', () => {
    assert.deepEqual(
      { ...REF_MAP },
      { 'live1.0': { commit: '8a5ced6cd1fb22e17640323fd145ccae3582c13b' }, cp1: { tag: 'v1.1' }, cp2b: { tag: 'v1.3' } },
    );
    assert.ok(isRefName('live1.0') && isRefName('cp1') && isRefName('cp2b'));
    for (const n of ['nope', '__proto__', 'constructor', 'toString', 'hasOwnProperty', '', undefined, 'LIVE1.0']) assert.ok(!isRefName(n), String(n));
  });

  test('the ref store resolves a name once it has found a commit, shares a resolution in flight, and never keeps a miss', async () => {
    const hash = 'a'.repeat(40);
    const calls = [];
    let answer = null; // the tag does not exist yet
    let archives = 0;
    const store = createRefStore('/nowhere', {
      resolve: async (name) => {
        calls.push(name);
        return answer;
      },
      archive: async () => {
        archives++;
        return Buffer.alloc(1024);
      },
    });
    assert.equal(await store.get('cp1'), null);
    assert.equal(await store.get('cp1'), null);
    assert.equal(calls.length, 2, 'a miss is looked up again, so a tag created later (v1.1 at CP-1) is found');
    answer = hash;
    const found = await store.get('cp1');
    assert.equal(found.hash, hash);
    assert.equal(calls.length, 3);
    await Promise.all([store.get('cp1'), store.get('cp1'), store.get('cp1')]);
    assert.equal(calls.length, 3, 'once found, the name is not resolved (no git process) again');
    assert.equal(archives, 1, 'and the archive is built once');
    // concurrent first requests share one resolution
    calls.length = 0;
    await Promise.all([store.get('cp2b'), store.get('cp2b'), store.get('cp2b')]);
    assert.equal(calls.length, 1);
    // a failure of resolve is a miss too
    const lines = [];
    const failing = createRefStore('/nowhere', { resolve: async () => Promise.reject(new Error('git is gone')), log: (l) => lines.push(l) });
    assert.equal(await failing.get('cp1'), null);
    assert.deepEqual(lines, [gitFailureLine('Error')], 'and it is reported (the log is injected here so the run prints nothing)');
  });

  describe('a git failure is reported once per label per store, in v1.1.5\'s logging policy (v1.1.6)', () => {
    const failing = (err) => async () => {
      throw err;
    };
    const exit = (n) => Object.assign(new Error('Command failed: git -c core.autocrlf=false rev-parse a-private-folder-zq fatal: detected dubious ownership'), { code: n });

    test('the line is fixed text and a label: exit <n> for git\'s status, else the error code or name', () => {
      assert.equal(gitFailureLabel(exit(128)), 'exit 128');
      assert.equal(gitFailureLabel(Object.assign(new Error('x'), { code: 'ENOENT' })), 'ENOENT');
      assert.equal(gitFailureLabel(new TypeError('x')), 'TypeError');
      assert.equal(gitFailureLabel(Object.assign(new Error('x'), { code: 'a/path/of/a/user', name: 'has spaces' })), 'unknown');
      assert.equal(gitFailureLabel(null), 'unknown');
      assert.equal(
        gitFailureLine('exit 128'),
        'mp-server: /__dev/ref/ git failed (exit 128); check that git is on PATH and the folder is a repository you own',
      );
    });

    test('a plain miss (resolve gives null: git\'s exit code 1, a tag that does not exist yet) prints nothing', async () => {
      const lines = [];
      const store = createRefStore('/nowhere', { resolve: async () => null, log: (l) => lines.push(l) });
      for (let i = 0; i < 3; i++) assert.equal(await store.get('cp1'), null);
      assert.equal(await store.get('nope'), null);
      assert.deepEqual(lines, []);
    });

    test('exit 128 and ENOENT: one line each, with no path, no message and nothing of git\'s stderr; a repeat prints nothing', async () => {
      const lines = [];
      const enoent = Object.assign(new Error('spawn git ENOENT a-private-folder-zq'), { code: 'ENOENT' });
      let next = exit(128);
      const store = createRefStore('a-private-folder-zq', { resolve: async () => failing(next)(), log: (l) => lines.push(l) });
      assert.equal(await store.get('live1.0'), null);
      assert.equal(await store.get('live1.0'), null);
      await Promise.all([store.get('cp1'), store.get('cp2b'), store.get('live1.0')]);
      assert.deepEqual(lines, [gitFailureLine('exit 128')], 'five failures, one line');
      next = enoent;
      assert.equal(await store.get('live1.0'), null);
      assert.equal(await store.get('cp1'), null);
      assert.deepEqual(lines, [gitFailureLine('exit 128'), gitFailureLine('ENOENT')]);
      for (const l of lines) assert.doesNotMatch(l, /a-private-folder-zq|dubious|Command failed|spawn/);
    });

    test('two stores each print their own line (the set belongs to the store, not the module)', async () => {
      const lines = [];
      const make = () => createRefStore('/nowhere', { resolve: failing(exit(128)), log: (l) => lines.push(l) });
      const a = make();
      const b = make();
      await a.get('live1.0');
      await b.get('live1.0');
      await a.get('live1.0');
      assert.deepEqual(lines, [gitFailureLine('exit 128'), gitFailureLine('exit 128')]);
    });

    test('a failing archive is a miss and reported too; a logger that throws changes nothing', async () => {
      const lines = [];
      const store = createRefStore('/nowhere', {
        resolve: async () => 'b'.repeat(40),
        archive: async () => {
          throw Object.assign(new Error('x'), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' });
        },
        log: (l) => lines.push(l),
      });
      assert.equal(await store.get('live1.0'), null);
      assert.deepEqual(lines, [gitFailureLine('ERR_CHILD_PROCESS_STDIO_MAXBUFFER')]);
      const loud = createRefStore('/nowhere', { resolve: failing(exit(128)), log: () => { throw new Error('stderr closed'); } });
      assert.equal(await loud.get('live1.0'), null);
    });
  });

  test('parseTar reads ustar entries and pax long names', () => {
    const block = (name, body, type = '0', prefix = '') => {
      const h = Buffer.alloc(512);
      h.write(name, 0, 100);
      h.write('0000644\0', 100);
      h.write(body.length.toString(8).padStart(11, '0') + '\0', 124);
      h.write(type, 156);
      h.write('ustar\0', 257);
      h.write(prefix, 345, 155);
      const data = Buffer.alloc(Math.ceil(body.length / 512) * 512);
      Buffer.from(body).copy(data);
      return Buffer.concat([h, data]);
    };
    const longName = `dir/${'x'.repeat(120)}.txt`;
    const record = ` path=${longName}\n`;
    const paxBody = `${String(record.length + String(record.length).length).padStart(0)}${record}`;
    const tar = Buffer.concat([
      block('pax_global_header', 'comment=abc\n', 'g'),
      block('index.html', '<html>'),
      block('js/', '', '5'),
      block('js/app.js', 'console.log(1)'),
      block('PaxHeader', paxBody, 'x'),
      block('truncated-name', 'long one'),
      block('app.js', 'with prefix', '0', 'js/deep'),
      Buffer.alloc(1024),
    ]);
    const { files, dirs } = parseTar(tar);
    assert.equal(files.get('index.html').toString(), '<html>');
    assert.equal(files.get('js/app.js').toString(), 'console.log(1)');
    assert.equal(files.get(longName).toString(), 'long one');
    assert.equal(files.get('js/deep/app.js').toString(), 'with prefix');
    assert.ok(dirs.has('js') && dirs.has('js/deep') && dirs.has('dir'));
    assert.ok(!files.has('pax_global_header'));
  });
});

describe('urls.js and paths.js', () => {
  test('constants', () => {
    // Changes on purpose at the switch-over (v1.3.9, item 18): classic is at /v1/, in the folder v1.
    assert.equal(CLASSIC_URL, '/v1/');
    assert.equal(SEED_URL, '/__mp_seed__');
    assert.equal(CLASSIC_DIR, 'v1');
    assert.equal(classicPath('index.html'), path.join(REPO_ROOT, 'v1', 'index.html'));
    assert.equal(classicPath('js', 'app.js'), path.join(REPO_ROOT, 'v1', 'js', 'app.js'));
  });
  // Changes on purpose at the switch-over: the preview's entry URL is retired with the preview and REAL_URL becomes '/' (docs/progress/v1.3.1.md, Pins).
  test('the new app\'s entry URL (v1.3.1; the switch-over, v1.3.9: the root) and its page', async () => {
    assert.equal(REAL_URL, '/');
    assert.equal(APP_PAGE, 'index.html');
    assert.notEqual(REAL_URL, CLASSIC_URL);
    assert.notEqual(REAL_URL, V1_URL);
    assert.equal(withQuery(REAL_URL, { a: 1 }), '/?a=1');
    assert.equal(withQuery(REAL_URL, 'v2'), '/?v2');
    assert.equal((await import('../helpers/urls.js')).PREVIEW_URL, undefined, 'PREVIEW_URL is retired');
  });
  // Changes on purpose at the switch-over: CLASSIC_URL becomes '/v1/', CHARACTERIZATION_URLS ['/v1/'], CLASSIC_DIR 'v1' and
  // CLASSIC_DIRS ['v1'] (docs/progress/v1.3.0.md, "Pins that later versions change on purpose").
  test('the snapshot constants (v1.3.0)', () => {
    assert.equal(V1_URL, '/v1/');
    assert.deepEqual(CHARACTERIZATION_URLS, ['/v1/']);
    assert.ok(Object.isFrozen(CHARACTERIZATION_URLS));
    assert.equal(V1_DIR, 'v1');
    assert.deepEqual(CLASSIC_DIRS, ['v1']);
    assert.ok(Object.isFrozen(CLASSIC_DIRS));
  });
  test('classicPathIn reads only the folders of CLASSIC_DIRS, and classicPath is its CLASSIC_DIR form', () => {
    assert.equal(classicPathIn('v1', 'js', 'app.js'), path.join(REPO_ROOT, 'v1', 'js', 'app.js'));
    assert.equal(classicPathIn('v1', 'index.html'), path.join(REPO_ROOT, 'v1', 'index.html'));
    assert.equal(classicPathIn('v1'), path.join(REPO_ROOT, 'v1'));
    for (const dir of ['docs', '..', 'v10', 'v1/js', '', '.', 'constructor', undefined, null, 1]) {
      assert.throws(() => classicPathIn(dir, 'x'), TypeError, String(dir));
    }
    assert.throws(() => classicPathIn('docs'), /dir must be one of CLASSIC_DIRS/);
    assert.equal(classicPath('css', 'styles.css'), classicPathIn(CLASSIC_DIR, 'css', 'styles.css'));
  });
  test('classicUrl builds a URL inside the classic folder from CLASSIC_URL', () => {
    assert.equal(classicUrl(), CLASSIC_URL);
    assert.equal(classicUrl('index.html'), `${CLASSIC_URL}index.html`);
    assert.equal(classicUrl('/js/app.js?v=1'), `${CLASSIC_URL}js/app.js?v=1`);
    assert.equal(classicUrl('css/'), `${CLASSIC_URL}css/`);
    assert.equal(classicUrl('css'), `${CLASSIC_URL}css`);
  });
  test('classicUrl takes a base: CLASSIC_URL or V1_URL, nothing else (v1.3.0)', () => {
    assert.equal(classicUrl('js/app.js', V1_URL), '/v1/js/app.js');
    assert.equal(classicUrl('', V1_URL), '/v1/');
    assert.equal(classicUrl('/css/', V1_URL), '/v1/css/');
    assert.equal(classicUrl('js/app.js', CLASSIC_URL), classicUrl('js/app.js'));
    for (const base of ['/v2/', '/v1', '', false, null, 'v1/']) {
      assert.throws(() => classicUrl('x', base), { name: 'TypeError', message: 'classicUrl: base must be CLASSIC_URL or V1_URL' }, String(base));
    }
  });
  test('withQuery and withHash', () => {
    assert.equal(withQuery(CLASSIC_URL, { a: 1, b: 'x y' }), '/v1/?a=1&b=x+y');
    assert.equal(withQuery(CLASSIC_URL, '?a=1'), '/v1/?a=1');
    assert.equal(withQuery('/?a=1', 'b=2'), '/?a=1&b=2');
    assert.equal(withQuery('/#h', 'b=2'), '/?b=2#h');
    assert.equal(withQuery(CLASSIC_URL, {}), '/v1/');
    assert.equal(withHash(CLASSIC_URL, 'x'), '/v1/#x');
    assert.equal(withHash('/#old', '#new'), '/#new');
  });
});
