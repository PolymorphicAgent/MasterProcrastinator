// The server libraries (server/lib/*.mjs) and the URL helpers, without starting a server.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { hostHeaderAllowed, isLoopbackHost } from '../../server/lib/addr.mjs';
import { REF_MAP, isRefName, parseTar } from '../../server/lib/gitref.mjs';
import {
  CLASSIC_CSP, CSP_ENABLED, NEWAPP_CSP, cspFor, cspKindFor, securityHeaders,
} from '../../server/lib/headers.mjs';
import { mimeFor } from '../../server/lib/mime.mjs';
import { isInside, parsePath, splitTarget, startsWithSegments } from '../../server/lib/paths.mjs';
import { CLASSIC_URL, SEED_URL, withHash, withQuery } from '../helpers/urls.js';
import { CLASSIC_DIR, REPO_ROOT, classicPath } from '../helpers/paths.js';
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
  });
  test('refuses what it must', () => {
    const refused = {
      '/..': 403, '/a/../b': 403, '/..%2f': 403, '/%2e%2e': 403, '/a%5cb': 403, '/.git/config': 403, '/.env': 403,
      '/a%00': 400, '/%': 400, 'no-slash': 400, '*': 400, '/a/b.': 403, '/GIT~1': 403, '/a:b': 404, '/a%3Fb': 404,
    };
    for (const [p, status] of Object.entries(refused)) {
      const r = parsePath(p);
      assert.equal(r.ok, false, p);
      assert.equal(r.status, status, p);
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

describe('addr', () => {
  test('loopback hosts', () => {
    for (const h of ['127.0.0.1', '127.1.2.3', 'localhost', 'LOCALHOST', '::1', '[::1]', '::ffff:127.0.0.1']) assert.ok(isLoopbackHost(h), h);
    for (const h of ['0.0.0.0', '::', '192.168.0.1', '10.0.0.1', '128.0.0.1', '127.0.0.256', 'example.com', '', undefined, '127.0.0.1.evil.com']) {
      assert.ok(!isLoopbackHost(h), String(h));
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
  test('the CSP is defined (roadmap §3) and off until v1.1.1', () => {
    assert.equal(CSP_ENABLED, false);
    assert.equal(cspFor('classic'), undefined);
    assert.equal(
      CLASSIC_CSP,
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    );
    assert.equal(NEWAPP_CSP, `${CLASSIC_CSP}; worker-src 'self'; manifest-src 'self'; require-trusted-types-for 'script'; trusted-types mp-md mp-sw`);
    assert.equal(cspKindFor('/index.html'), 'classic');
    assert.equal(cspKindFor('/next.html'), 'newapp');
    assert.equal(cspKindFor('/index.html', { isRefCopy: true }), null);
  });
});

describe('mime', () => {
  test('types, with the query already gone', () => {
    assert.equal(mimeFor('/x/app.js'), 'text/javascript; charset=utf-8');
    assert.equal(mimeFor('/x/APP.JS'), 'text/javascript; charset=utf-8');
    assert.equal(mimeFor('a.mjs'), 'text/javascript; charset=utf-8');
    assert.equal(mimeFor('a.css'), 'text/css; charset=utf-8');
    assert.equal(mimeFor('a.html'), 'text/html; charset=utf-8');
    assert.equal(mimeFor('a.json'), 'application/json; charset=utf-8');
    assert.equal(mimeFor('a.svg'), 'image/svg+xml');
    assert.equal(mimeFor('a.woff2'), 'font/woff2');
    assert.equal(mimeFor('a'), 'application/octet-stream');
    assert.equal(mimeFor('a.unknown'), 'application/octet-stream');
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
    assert.equal(CLASSIC_URL, '/');
    assert.equal(SEED_URL, '/__mp_seed__');
    assert.equal(CLASSIC_DIR, '.');
    assert.equal(classicPath('index.html'), path.join(REPO_ROOT, 'index.html'));
    assert.equal(classicPath('js', 'app.js'), path.join(REPO_ROOT, 'js', 'app.js'));
  });
  test('withQuery and withHash', () => {
    assert.equal(withQuery(CLASSIC_URL, { a: 1, b: 'x y' }), '/?a=1&b=x+y');
    assert.equal(withQuery(CLASSIC_URL, '?a=1'), '/?a=1');
    assert.equal(withQuery('/?a=1', 'b=2'), '/?a=1&b=2');
    assert.equal(withQuery('/#h', 'b=2'), '/?b=2#h');
    assert.equal(withQuery(CLASSIC_URL, {}), '/');
    assert.equal(withHash(CLASSIC_URL, 'x'), '/#x');
    assert.equal(withHash('/#old', '#new'), '/#new');
  });
});
