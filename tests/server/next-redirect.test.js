// GET /next.html and HEAD /next.html (v1.3.9, item 2): the preview's old address is a route, a 308 Permanent Redirect to `/`, in both modes,
// whether or not a next.html exists. The route comes after the method check and /sw.js and before the static step; it reads the clean segments, so
// `//next.html` and `/./next.html` are the same path, but only the exact name counts (case-sensitive, no trailing slash, one segment).
// The query is kept when it is printable ASCII (an old bookmark's ?v2 survives), never as part of the path: Location is `/` + `?` + the query, so a
// query that looks like a host (`?//evil.example/x`) stays a query. The answer is `no-cache` (a rollback to the commit that served /next.html as the
// preview must not be hidden by a cached 308) and carries no Content-Security-Policy of either kind (it is no document).
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): the status 301 (the status checks);
// the route after the static step (the carrier case with a next.html on disk and `/next.html?x=1` stays a 308 only because the static step is
// skipped: the "no next.html on disk" and "file exists" cases are both asked); Location built as `/` + the raw query without the `?`
// (`/next.html?/evil.example` becomes `//evil.example`, a protocol-relative URL: the origin check fails).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { rawRequest, request, startServer } from '../helpers/mpserver.js';

const CSP = 'content-security-policy';
const CSP_RO = 'content-security-policy-report-only';
const ORIGIN = 'http://h.invalid';

/** `Location` must lead to this origin's `/` (the path), whatever the query holds. */
function assertStaysHere(location, label) {
  const url = new URL(location, `${ORIGIN}/`);
  assert.equal(url.origin, ORIGIN, `${label}: Location ${JSON.stringify(location)} leaves the origin`);
  assert.equal(url.pathname, '/', `${label}: Location ${JSON.stringify(location)} is not the root`);
}

/** The headers of a raw HTTP/1.1 answer, lower-cased names. */
function rawHeaders(raw) {
  const head = raw.slice(0, raw.indexOf('\r\n\r\n'));
  const out = {};
  for (const line of head.split('\r\n').slice(1)) out[line.slice(0, line.indexOf(':')).toLowerCase()] = line.slice(line.indexOf(':') + 1).trim();
  return out;
}

let base;
let rootWithNext;
let rootWithout;
before(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-nextredirect-'));
  rootWithNext = path.join(base, 'with');
  rootWithout = path.join(base, 'without');
  for (const root of [rootWithNext, rootWithout]) {
    fs.mkdirSync(path.join(root, 'sub'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html><title>x</title>');
    fs.writeFileSync(path.join(root, 'src', 'next.html'), '<!doctype html><title>x</title>');
  }
  fs.writeFileSync(path.join(rootWithNext, 'next.html'), '<!doctype html><title>the preview</title>');
});
after(() => fs.rmSync(base, { recursive: true, force: true }));

for (const dev of [false, true]) {
  const mode = dev ? 'dev' : 'production';
  for (const [name, getRoot] of [['no next.html on disk', () => rootWithout], ['a next.html on disk', () => rootWithNext]]) {
    describe(`/next.html, ${mode} mode, ${name}`, () => {
      let srv;
      before(async () => {
        srv = await startServer({ dev, root: getRoot() });
      });
      after(() => srv.stop());

      test('GET and HEAD answer 308 with Location: / and no body on HEAD', async () => {
        for (const method of ['GET', 'HEAD']) {
          const r = await request(srv, '/next.html', { method });
          assert.equal(r.status, 308, method);
          assert.equal(r.headers.location, '/', method);
          if (method === 'HEAD') assert.equal(r.body.length, 0, 'HEAD has no body');
          assertStaysHere(r.headers.location, method);
        }
      });

      test('a printable query is kept: /next.html?x=1 leads to /?x=1, an old bookmark\'s ?v2 to /?v2', async () => {
        for (const [target, want] of [['/next.html?x=1', '/?x=1'], ['/next.html?v2', '/?v2'], ['/next.html?a=1&b=%2f%2f', '/?a=1&b=%2f%2f'], ['/next.html?', '/']]) {
          const r = await request(srv, target);
          assert.equal(r.status, 308, target);
          assert.equal(r.headers.location, want, target);
          assertStaysHere(r.headers.location, target);
        }
      });

      test('a query that looks like a host or a backslash path stays a query: the origin and the path of Location never change', async () => {
        for (const [target, want] of [
          ['/next.html?//evil.example/x', '/?//evil.example/x'],
          ['/next.html?\\evil.example', '/?\\evil.example'],
          ['/next.html?/evil.example', '/?/evil.example'], // Mutation: `/` + the raw query without "?" would be //evil.example
          ['/next.html?https://evil.example/', '/?https://evil.example/'],
        ]) {
          const r = await request(srv, target);
          assert.equal(r.status, 308, target);
          assert.equal(r.headers.location, want, target);
          assertStaysHere(r.headers.location, target);
        }
      });

      // The redirect rule drops a query that is not printable ASCII, but Node's own parser refuses such a target (400) before the route is reached,
      // so no wire request can put one in Location: this case pins that the answer is a 400 and never a 308 with another Location.
      test('a query with a byte outside printable ASCII never reaches a Location: the parser answers 400', async () => {
        for (const query of ['a\u00e9b', 'a\u007fb', 'a\tb']) {
          const res = await rawRequest(srv, `GET /next.html?${query} HTTP/1.1\r\nHost: 127.0.0.1:${srv.port}\r\nConnection: close\r\n\r\n`);
          assert.equal(res.status, 400, JSON.stringify(query));
          assert.equal(rawHeaders(res.raw).location, undefined, JSON.stringify(query));
        }
      });

      test('Cache-Control: no-cache, the security headers, and no Content-Security-Policy of either kind', async () => {
        for (const method of ['GET', 'HEAD']) {
          const r = await request(srv, '/next.html?x=1', { method });
          assert.equal(r.headers['cache-control'], 'no-cache', method);
          assert.equal(r.headers[CSP], undefined, method);
          assert.equal(r.headers[CSP_RO], undefined, method);
          assert.equal(r.headers['x-content-type-options'], 'nosniff');
          assert.equal(r.headers['referrer-policy'], 'no-referrer');
          assert.equal(r.headers['cross-origin-opener-policy'], 'same-origin');
          assert.match(r.headers['permissions-policy'], /camera=\(\)/);
          assert.equal(r.headers['strict-transport-security'], dev ? undefined : 'max-age=31536000');
          assert.equal(r.headers['x-mp-root'] !== undefined, dev, 'X-MP-Root only in dev');
        }
      });

      test('//next.html and /./next.html are the same path (the route reads the clean segments): 308 with Location: /', async () => {
        for (const target of ['//next.html', '/./next.html', '///next.html', '//./next.html?x=1']) {
          const r = await request(srv, target);
          assert.equal(r.status, 308, target);
          assert.equal(r.headers.location, target.includes('?') ? '/?x=1' : '/', target);
          assertStaysHere(r.headers.location, target);
        }
      });

      test('only the exact name is the route: /NEXT.HTML, /Next.html, /next.html/, /sub/next.html, /next.html.bak and /nextx.html are plain 404s', async () => {
        for (const target of ['/NEXT.HTML', '/Next.html', '/next.html/', '/sub/next.html', '/next.html.bak', '/nextx.html', '/xnext.html', '/next.htm']) {
          const r = await request(srv, target);
          assert.equal(r.status, 404, target);
          assert.equal(r.text, 'Not found\n', target);
          assert.equal(r.headers.location, undefined, target);
        }
      });

      test('POST, PUT and DELETE are 405 with Allow: GET, HEAD (the method check comes first)', async () => {
        for (const method of ['POST', 'PUT', 'DELETE']) {
          const r = await request(srv, '/next.html', { method });
          assert.equal(r.status, 405, method);
          assert.equal(r.headers.allow, 'GET, HEAD', method);
          assert.equal(r.headers.location, undefined, method);
        }
      });

      test('src/next.html is an ordinary file under src/ (a 200, classic CSP): only the root name is the route', async () => {
        const r = await request(srv, '/src/next.html');
        assert.equal(r.status, 200);
        assert.equal(r.headers.location, undefined);
        assert.match(r.headers[CSP], /^default-src 'self'/);
        assert.doesNotMatch(r.headers[CSP], /trusted-types/);
      });
    });
  }
}

describe('/next.html on this checkout (the repository has no next.html since the switch-over)', () => {
  test('production and dev: 308 to /, query kept, no-cache', async () => {
    for (const dev of [false, true]) {
      const srv = await startServer({ dev });
      try {
        const r = await request(srv, '/next.html?v2');
        assert.equal(r.status, 308, String(dev));
        assert.equal(r.headers.location, '/?v2', String(dev));
        assert.equal(r.headers['cache-control'], 'no-cache', String(dev));
        assert.ok(!fs.existsSync(path.join(srv.root, 'next.html')), 'the checkout has no next.html');
      } finally {
        await srv.stop();
      }
    }
  });
});
