// tools/check-host.mjs --public (v1.1.6 brief item 6, "Tests > Tools"). A production mp-server behind an in-test proxy that plays
// Cloudflare: the transport maps https://fake.test to the proxy and http://fake.test to a server that answers the redirect, so no
// request leaves this machine and nothing contacts a real host. Each mode lists the exact set of ids that fail; every other id
// must pass.
//
// Changes on purpose at the switch-over (v1.3.9, item 7(d)): the `switch-over` check also fetches the /v1/ page (a missing file under /v1/), which is an
// HTML page with the server's own Cache-Control and CSP, so an edge that rewrites every HTML answer, adds a max-age to it or changes its policy also fails
// `switch-over`: the cases below list it beside the check they were written for.
//
// Changes on purpose in v1.7.1: the upstream serves a stamped copy of the repository (tests/helpers/deploy.js' stampedRepo), which --repo
// names too; an edge that rewrites index.html fails `precache` beside `bytes`, and one that touches /'s Cache-Control `edge-cache`.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { PUBLIC_IDS, httpTransport, main, runChecks } from '../../tools/check-host.mjs';
import { stampedRepo } from '../helpers/deploy.js';
import { startServer } from '../helpers/mpserver.js';
import { isVersionedVendorPath } from '../../server/lib/headers.mjs';

const HOST = 'fake.test';
const EXPECTED_IDS = ['content-type', 'cache-control', 'security-headers', 'hsts', 'csp', 'private-paths', 'sw-js', 'precache', 'bytes', 'health', 'https-redirect', 'cache-as-delivered', 'edge-cache', 'switch-over'];

let upstream;
let tmp;
let REPO;
let proxy;
let redirector;
let mode = { edge: (res) => res, redirect: (path) => ({ status: 301, headers: { Location: `https://${HOST}${path}` } }) };

/** Listen on a free loopback port; resolves { server, port }. */
const listen = (handler) =>
  new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });

/** The edge: forward the request to the upstream, buffer the answer and let the mode change it (headers lower-case). */
function forward(req, res) {
  const up = http.request({ host: '127.0.0.1', port: upstream.port, path: req.url, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${upstream.port}` }, agent: false }, (r) => {
    const chunks = [];
    r.on('data', (c) => chunks.push(c));
    r.on('end', () => {
      const out = mode.edge({ path: req.url, status: r.statusCode, headers: { ...r.headers }, body: Buffer.concat(chunks) });
      const headers = { ...out.headers, 'content-length': String(out.body.length) };
      res.writeHead(out.status, headers);
      res.end(out.body);
    });
  });
  up.on('error', () => res.destroy());
  up.end();
}

before(async () => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'mp-checkhost-public-')));
  REPO = stampedRepo(path.join(tmp, 'repo'));
  upstream = { ...(await startServer({ dev: false, script: REPO.script })) };
  proxy = await listen(forward);
  redirector = await listen((req, res) => {
    const out = mode.redirect(req.url);
    res.writeHead(out.status, { 'content-length': '0', ...out.headers });
    res.end();
  });
});
after(async () => {
  proxy.server.close();
  redirector.server.close();
  await upstream.stop();
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** The transport of these tests: the real node:http one, with the two fake origins mapped to the two local servers. */
const transport = async (req) => {
  const map = { [`https://${HOST}`]: `http://127.0.0.1:${proxy.port}`, [`http://${HOST}`]: `http://127.0.0.1:${redirector.port}` };
  const base = map[req.base];
  if (!base) throw Object.assign(new Error('unmapped'), { code: 'ENOTFOUND' });
  return httpTransport({ ...req, base });
};

const defaults = { ...mode };
async function runWith(edge, redirect) {
  mode = { edge: edge ?? defaults.edge, redirect: redirect ?? defaults.redirect };
  return runChecks({ mode: 'public', base: `https://${HOST}`, repo: REPO.root, transport });
}
const failing = (results) => results.filter((r) => !r.ok).map((r) => r.id).sort();
const detail = (results, id) => results.find((r) => r.id === id).detail;
const withHeader = (res, name, value) => ({ ...res, headers: { ...res.headers, [name]: value } });
const isHtml = (res) => String(res.headers['content-type']).startsWith('text/html');
// sw.js is left alone: the brief's Cache Rule bypasses the edge cache for it, so an edge that adds a max-age adds it elsewhere.
const isStatic = (res) => res.path !== '/sw.js' && (/\.(css|js)(\?|$)/.test(res.path) || isHtml(res));
const unversioned = (res) => !isVersionedVendorPath(res.path.split('?')[0].slice(1));

describe('check-host --public through a proxy that plays Cloudflare', () => {
  test('the proxy and the redirect server are the two local servers (no request leaves the machine)', async () => {
    const r = await transport({ base: `https://${HOST}`, path: '/api/health', headers: {}, timeoutMs: 5000 });
    assert.equal(r.status, 200);
    await assert.rejects(() => transport({ base: 'https://example.org', path: '/', headers: {} }), { code: 'ENOTFOUND' });
  });

  test('a clean passthrough with edge noise (cf-ray, server: cloudflare, a weak ETag) fails nothing, in exactly the public id list (14 ids)', async () => {
    const results = await runWith((res) =>
      ({ ...res, headers: { ...res.headers, 'cf-ray': '8a1b2c3d4e5f-AMS', server: 'cloudflare', etag: `W/${res.headers.etag}`, 'cf-cache-status': 'DYNAMIC' } }));
    assert.deepEqual(results.map((r) => r.id), EXPECTED_IDS);
    assert.deepEqual([...PUBLIC_IDS], EXPECTED_IDS);
    assert.deepEqual(failing(results), []);
    assert.match(detail(results, 'cache-as-delivered'), /cf-cache-status: DYNAMIC/);
  });

  test('main prints the lines and exits 0 for a clean passthrough', async () => {
    mode = { edge: defaults.edge, redirect: defaults.redirect };
    const lines = [];
    assert.equal(await main(['--public', `https://${HOST}`, '--repo', REPO.root], { transport, out: (l) => lines.push(l) }), 0);
    assert.match(lines.at(-1), /: 14 checks, 0 failed, 0 warnings$/);
  });

  test('an injected <script> or <style> in the HTML: bytes, as "injected markup", precache, and the /v1/ page of switch-over', async () => {
    for (const tag of ['<script>window.x=1</script>', '<style>body{}</style>']) {
      const results = await runWith((res) => (isHtml(res) ? { ...res, body: Buffer.from(res.body.toString('utf8').replace('</head>', `${tag}</head>`)) } : res));
      assert.deepEqual(failing(results), ['bytes', 'precache', 'switch-over'], tag);
      assert.match(detail(results, 'bytes'), /injected markup/);
      assert.match(detail(results, 'switch-over'), /\/v1\/mp-check-host-missing/, 'the /v1/ page is no longer the server\'s');
    }
  });

  test(', max-age=14400 appended to the Cache-Control of CSS, JS and HTML: cache-control, cache-as-delivered, edge-cache (the page) and switch-over (the vendor file stays immutable)', async () => {
    const results = await runWith((res) => (isStatic(res) && unversioned(res) ? withHeader(res, 'cache-control', `${res.headers['cache-control']}, max-age=14400`) : res));
    assert.deepEqual(failing(results), ['cache-as-delivered', 'cache-control', 'edge-cache', 'switch-over']);
    assert.match(detail(results, 'edge-cache'), /^\/: Cache-Control is no-cache, max-age=14400, expected no-cache/);
    assert.match(detail(results, 'switch-over'), /\/v1\/mp-check-host-missing: Cache-Control is no-cache, max-age=14400/);
    assert.match(detail(results, 'cache-as-delivered'), /added max-age or s-maxage/);
    assert.match(detail(results, 'cache-control'), /added max-age or s-maxage/);
    assert.ok(!/vendor\//.test(detail(results, 'cache-control')), 'the versioned vendor files keep their immutable value and pass');
  });

  test('the first non-vendor script rewritten to js/globals.js?v=edge, and only that URL given max-age: bytes and cache-as-delivered', async () => {
    const results = await runWith((res) => {
      if (isHtml(res)) return { ...res, body: Buffer.from(res.body.toString('utf8').replace('js/globals.js?v=', 'js/globals.js?v=edge&was=')) };
      if (res.path.includes('v=edge')) return withHeader(res, 'cache-control', 'no-cache, max-age=14400');
      return res;
    });
    assert.deepEqual(failing(results), ['bytes', 'cache-as-delivered']);
    assert.match(detail(results, 'cache-as-delivered'), /\/js\/globals\.js\?v=edge&was=[^:]*: delivered Cache-Control is no-cache, max-age=14400/);
  });

  test('HSTS at the edge: Cloudflare\'s 15552000 (with extras) passes and says so; 15551999 and a missing header fail only hsts', async () => {
    const ok = await runWith((res) => withHeader(res, 'strict-transport-security', 'max-age=15552000; includeSubDomains; preload'));
    assert.deepEqual(failing(ok), []);
    assert.match(detail(ok, 'hsts'), /the edge's own/);
    const server = await runWith((res) => res);
    assert.match(detail(server, 'hsts'), /the server's own max-age=31536000/);
    const low = await runWith((res) => withHeader(res, 'strict-transport-security', 'max-age=15551999'));
    assert.deepEqual(failing(low), ['hsts']);
    const none = await runWith((res) => {
      const headers = { ...res.headers };
      delete headers['strict-transport-security'];
      return { ...res, headers };
    });
    assert.deepEqual(failing(none), ['hsts']);
  });

  test('the http side: a 302, a 301 to another host and a 200 each fail only https-redirect', async () => {
    const cases = {
      '302': () => ({ status: 302, headers: { Location: `https://${HOST}/` } }),
      'a 301 to another host': (p) => ({ status: 301, headers: { Location: `https://other.test${p}` } }),
      'a 200': () => ({ status: 200, headers: {} }),
      'a 301 over http': (p) => ({ status: 301, headers: { Location: `http://${HOST}${p}` } }),
      'a 301 that loses the query': () => ({ status: 301, headers: { Location: `https://${HOST}/index.html` } }),
    };
    for (const [name, redirect] of Object.entries(cases)) {
      const results = await runWith(undefined, redirect);
      assert.deepEqual(failing(results), ['https-redirect'], name);
    }
  });

  test('a challenge page on every request is the one failure "challenged by the edge"', async () => {
    const page = Buffer.from('<!doctype html><title>Just a moment...</title>');
    const results = await runWith((res) => ({ path: res.path, status: 403, headers: { 'content-type': 'text/html; charset=UTF-8', 'cf-mitigated': 'challenge' }, body: page }));
    assert.deepEqual(results.map((r) => [r.id, r.ok]), [['challenge', false]]);
    assert.match(results[0].detail, /challenged by the edge/);
    const noHeader = await runWith((res) => ({ path: res.path, status: 403, headers: { 'content-type': 'text/html; charset=UTF-8' }, body: page }));
    assert.deepEqual(noHeader.map((r) => r.id), ['challenge'], 'the all-403 HTML pattern, without the header');
  });

  test('the CSP replaced by Report-Only: csp and switch-over', async () => {
    const results = await runWith((res) => {
      if (!res.headers['content-security-policy']) return res;
      const { 'content-security-policy': policy, ...rest } = res.headers;
      return { ...res, headers: { ...rest, 'content-security-policy-report-only': policy } };
    });
    assert.deepEqual(failing(results), ['csp', 'switch-over']);
    assert.match(detail(results, 'csp'), /CSP_MODE is set to report-only/);
    assert.match(detail(results, 'switch-over'), /\/v1\/mp-check-host-missing: CSP_MODE is set to report-only/);
  });

  test('a Report-Only policy with a report-uri on another origin added beside the enforced one (Page Shield): csp and switch-over', async () => {
    const results = await runWith((res) =>
      (res.headers['content-security-policy'] ? withHeader(res, 'content-security-policy-report-only', "script-src 'none'; report-uri https://csp-reporting.example/r") : res));
    assert.deepEqual(failing(results), ['csp', 'switch-over']);
    assert.match(detail(results, 'csp'), /Page Shield/);
    assert.match(detail(results, 'switch-over'), /Page Shield/);
    assert.ok(!detail(results, 'csp').includes('csp-reporting'));
  });

  test('an edge that answers sw.js from its copy: only edge-cache; one that stores it: a warning of edge-cache alone', async () => {
    const cf = (value) => (res) => (res.path === '/sw.js' ? withHeader(res, 'cf-cache-status', value) : res);
    const hit = await runWith(cf('HIT'));
    assert.deepEqual(failing(hit), ['edge-cache']);
    assert.match(detail(hit, 'edge-cache'), /\/sw\.js: cf-cache-status is HIT/);
    const miss = await runWith(cf('MISS'));
    assert.deepEqual(failing(miss), []);
    assert.deepEqual(miss.filter((r) => r.warn).map((r) => r.id), ['edge-cache']);
  });

  test('Cloudflare\'s beacon in the pages, as the edge adds it: bytes, precache and switch-over warn, nothing fails', async () => {
    const BEACON = '<script defer src="https://static.cloudflareinsights.com/beacon.min.js/v1" data-cf-beacon=\'{"token":"0123abcd"}\'></script>\n';
    const results = await runWith((res) => (isHtml(res) ? { ...res, body: Buffer.from(res.body.toString('latin1').replace('</body>', `${BEACON}</body>`), 'latin1') } : res));
    assert.deepEqual(failing(results), []);
    assert.deepEqual(results.filter((r) => r.warn).map((r) => r.id), ['precache', 'bytes', 'switch-over']);
  });

  test('a file of the precache list changed by the edge only for the worker\'s request (?b=): only precache', async () => {
    const results = await runWith((res) => (res.path.startsWith('/ABOUT.md?b=') ? { ...res, body: Buffer.concat([res.body, Buffer.from(' ')]) } : res));
    assert.deepEqual(failing(results), ['precache']);
    assert.match(detail(results, 'precache'), /ABOUT\.md: not the bytes of the list's sha256/);
  });

  test('a private path answered 200 by the edge (a rule serving a file): only private-paths', async () => {
    const results = await runWith((res) => (res.path === '/package.json' ? { ...res, status: 200 } : res));
    assert.deepEqual(failing(results), ['private-paths']);
  });
});
