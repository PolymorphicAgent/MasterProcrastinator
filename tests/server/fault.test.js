// /__dev/fault on real servers (v1.1.5 brief items 9 and 15). Dev only, per process, in memory. Each answer of the protocol:
// 204 on success, 403 without exactly one X-MP-Dev: 1 header, 400 for a bad body or an unknown mode, 405 with Allow: POST for any
// other method, never an Access-Control-* header (so a preflight fails). In production it is no route: GET is the 404 of a
// missing file, POST the 405 of any POST, and nothing changes. The effect is read from /sw.js (the dummy worker while
// `dummy-sw` is on). The mode table and the state are unit-tested in tests/unit/fault-libs.test.js.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { BEACON_SAMPLE, MIXED_LINE } from '../../server/lib/fault.mjs';
import { NEWAPP_CSP } from '../../server/lib/headers.mjs';
import { BEACON_FORMS } from '../../server/lib/swblock.mjs';
import { TOMBSTONE_JS } from '../../server/lib/tombstone.mjs';
import { V1_PAGE } from '../../server/lib/v1page.mjs';
import { request, rawRequest, startServer } from '../helpers/mpserver.js';

const DEV_HEADER = { 'X-MP-Dev': '1', 'Content-Type': 'application/json' };
const body = (mode, on) => JSON.stringify({ mode, on });
const post = (srv, b = body('dummy-sw', true), headers = DEV_HEADER, p = '/__dev/fault') => request(srv, p, { method: 'POST', headers, body: b });
const isDummy = async (srv) => /dev fault worker \(dummy-sw\)/.test((await request(srv, '/sw.js')).text);
const CLASSIC =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
const noCors = (r) => assert.deepEqual(Object.keys(r.headers).filter((h) => h.startsWith('access-control-')), [], 'no Access-Control-* header');

describe('/__dev/fault in dev', () => {
  let site;
  let srv;
  let other;
  before(async () => {
    site = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-fault-'));
    fs.writeFileSync(path.join(site, 'index.html'), '<!doctype html><title>x</title>');
    srv = await startServer({ dev: true, root: site });
    other = await startServer({ dev: true, root: site });
  });
  after(async () => {
    await srv.stop();
    await other.stop();
    fs.rmSync(site, { recursive: true, force: true });
  });
  const reset = async () => assert.equal((await post(srv, body('dummy-sw', false))).status, 204);

  test('204 with no body on success, with the base headers and nothing else of its own', async () => {
    const r = await post(srv);
    assert.equal(r.status, 204);
    assert.equal(r.body.length, 0);
    assert.equal(r.headers['content-length'], undefined);
    assert.equal(r.headers['content-type'], undefined);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['cache-control'], 'no-cache');
    assert.ok(r.headers['x-mp-root']);
    noCors(r);
    await reset();
  });

  test('turning dummy-sw on serves the dummy worker at /sw.js; off brings the tombstone back; on twice and off twice are fine', async () => {
    const tomb = await request(srv, '/sw.js');
    assert.equal(await isDummy(srv), false);
    assert.equal((await post(srv)).status, 204);
    assert.equal((await post(srv)).status, 204);
    assert.equal(await isDummy(srv), true);
    const dummy = await request(srv, '/sw.js');
    assert.notEqual(dummy.headers.etag, tomb.headers.etag);
    assert.equal((await post(srv, body('dummy-sw', false))).status, 204);
    assert.equal((await post(srv, body('dummy-sw', false))).status, 204);
    assert.equal(await isDummy(srv), false);
    assert.equal((await request(srv, '/sw.js')).headers.etag, tomb.headers.etag);
  });

  test('the switch acts on its own server only (another process is unaffected), and a restart clears it', async () => {
    assert.equal((await post(srv)).status, 204);
    assert.equal(await isDummy(srv), true);
    assert.equal(await isDummy(other), false, 'a second server of the same site never sees it');
    const fresh = await startServer({ dev: true, root: site });
    try {
      assert.equal(await isDummy(fresh), false, 'a new process starts with everything off');
    } finally {
      await fresh.stop();
    }
    await reset();
  });

  test('403 without the header, with the header twice, with another value, or with it only in the body; nothing changes', async () => {
    const cases = [
      { 'Content-Type': 'application/json' },
      { ...DEV_HEADER, 'X-MP-Dev': '0' },
      { ...DEV_HEADER, 'X-MP-Dev': '' },
      { ...DEV_HEADER, 'X-MP-Dev': 'true' },
      { ...DEV_HEADER, 'X-MP-Dev': ['1', '1'] }, // two header lines
      { ...DEV_HEADER, 'X-MP-Dev': ['1', '0'] },
      { ...DEV_HEADER, 'X-MP-Dev': '1, 1' },
    ];
    for (const headers of cases) {
      const r = await post(srv, body('dummy-sw', true), headers);
      assert.equal(r.status, 403, JSON.stringify(headers));
      assert.equal(r.text, 'Forbidden\n');
      noCors(r);
      assert.equal(await isDummy(srv), false, `still off after ${JSON.stringify(headers)}`);
    }
    // the header name is case-insensitive, as any header's
    assert.equal((await post(srv, body('dummy-sw', true), { 'x-mp-dev': '1' })).status, 204);
    await reset();
  });

  test('the 403 comes before the body is looked at: a bad body without the header is 403, not 400', async () => {
    assert.equal((await post(srv, 'not json', { 'Content-Type': 'application/json' })).status, 403);
    assert.equal((await post(srv, '', {})).status, 403);
  });

  test('400 for a body that is not {"mode": string, "on": boolean}, or names an unknown mode; nothing changes', async () => {
    const bad = ['', 'x', '{', 'null', '[]', '{}', '{"mode":"dummy-sw"}', '{"on":true}', '{"mode":"dummy-sw","on":"true"}', '{"mode":"dummy-sw","on":1}', '{"mode":5,"on":true}',
      body('nope', true), body('', true), body('DUMMY-SW', true), body('__proto__', true), body('constructor', true), body('toString', true), body('hasOwnProperty', true), '[{"mode":"dummy-sw","on":true}]'];
    for (const b of bad) {
      const r = await post(srv, b);
      assert.equal(r.status, 400, JSON.stringify(b));
      assert.equal(r.text, 'Bad request\n');
      noCors(r);
    }
    assert.equal(await isDummy(srv), false);
  });

  test('the body is limited to 1 KiB: exactly 1024 bytes is read, 1025 is a 400 (by Content-Length, and when chunked)', async () => {
    const pad = (n) => `${body('dummy-sw', true)}${' '.repeat(n - body('dummy-sw', true).length)}`;
    assert.equal(pad(1024).length, 1024);
    assert.equal((await post(srv, pad(1024))).status, 204);
    assert.equal(await isDummy(srv), true);
    await reset();
    const big = await post(srv, pad(1025));
    assert.equal(big.status, 400);
    assert.equal(await isDummy(srv), false, 'a valid body that is too long is not applied');
    assert.equal((await post(srv, pad(100_000))).status, 400);

    // chunked, no Content-Length: counted as it arrives
    const chunk = pad(1024);
    const raw = `POST /__dev/fault HTTP/1.1\r\nHost: 127.0.0.1:${srv.port}\r\nX-MP-Dev: 1\r\nTransfer-Encoding: chunked\r\n\r\n`;
    const chunked = (...parts) => raw + parts.map((p) => `${p.length.toString(16)}\r\n${p}\r\n`).join('') + '0\r\n\r\n';
    const over = await rawRequest(srv, chunked(chunk, 'x'));
    assert.equal(over.status, 400);
    assert.match(over.raw, /connection: close/i);
    assert.equal(over.closed, true, 'the connection is closed after an oversize body');
    assert.equal(await isDummy(srv), false);
    const fits = await rawRequest(srv, chunked(chunk.slice(0, 500), chunk.slice(500)));
    assert.equal(fits.status, 204);
    await reset();
  });

  test('405 with Allow: POST for every other method, with or without the header, and never an Access-Control header (a preflight fails)', async () => {
    for (const method of ['GET', 'HEAD', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
      for (const headers of [{}, DEV_HEADER]) {
        const r = await request(srv, '/__dev/fault', { method, headers });
        assert.equal(r.status, 405, method);
        assert.equal(r.headers.allow, 'POST', method);
        noCors(r);
        assert.equal(r.body.length, method === 'HEAD' ? 0 : 'Method not allowed\n'.length, method);
      }
    }
    // a browser's preflight for a cross-site POST with the custom header
    const pre = await request(srv, '/__dev/fault', {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-mp-dev,content-type' },
    });
    assert.equal(pre.status, 405);
    noCors(pre);
    // a cross-site POST that did get through (a simple request can't carry the header) is refused without it
    const cross = await post(srv, body('dummy-sw', true), { Origin: 'https://evil.example', 'Content-Type': 'text/plain' });
    assert.equal(cross.status, 403);
    noCors(cross);
    assert.equal(await isDummy(srv), false);
  });

  test('the path is exactly /__dev/fault: the /__dev/ prefix is case-insensitive, the name is not, no trailing slash, no sub-path; a query is ignored', async () => {
    assert.equal((await post(srv, body('dummy-sw', true), DEV_HEADER, '/__DEV/fault')).status, 204);
    assert.equal((await post(srv, body('dummy-sw', true), DEV_HEADER, '/%5f%5fdev/fault')).status, 204);
    assert.equal((await post(srv, body('dummy-sw', false), DEV_HEADER, '/__dev/fault?x=1')).status, 204);
    assert.equal(await isDummy(srv), false);
    for (const p of ['/__dev/FAULT', '/__dev/Fault', '/__dev/fault/', '/__dev/fault/x', '/__dev/faults', '/__dev/fault%2Fx']) {
      const r = await post(srv, body('dummy-sw', true), DEV_HEADER, p);
      assert.equal(r.status, 405, `POST ${p}: no fault route, so the method check says 405`);
      assert.equal((await request(srv, p)).status, 404, `GET ${p}`);
    }
    // an encoded "?" is a character of the name (step 2 refuses it before any route is tried)
    assert.equal((await post(srv, body('dummy-sw', true), DEV_HEADER, '/__dev/fault%3Fx=1')).status, 404);
    assert.equal(await isDummy(srv), false);
  });

  test('step 1 (the Host check) comes first: a foreign Host never reaches the route, even with the header and a good body', async () => {
    const r = await post(srv, body('dummy-sw', true), { ...DEV_HEADER, Host: 'evil.example' });
    assert.equal(r.status, 403);
    assert.match(r.text, /Host header/);
    assert.equal(await isDummy(srv), false);
  });

  test('a client that leaves in the middle of its body prints nothing and the server goes on', async () => {
    const half = `POST /__dev/fault HTTP/1.1\r\nHost: 127.0.0.1:${srv.port}\r\nX-MP-Dev: 1\r\nContent-Length: 100\r\n\r\n{"mode":`;
    await rawRequest(srv, half, { timeout: 200 });
    assert.equal((await post(srv)).status, 204);
    assert.equal(srv.stderr(), '', 'nothing on stderr');
    await reset();
  });
});

describe('/__dev/fault in production is no route at all', () => {
  let site;
  let srv;
  before(async () => {
    site = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-fault-prod-'));
    fs.mkdirSync(path.join(site, 'src'));
    fs.writeFileSync(path.join(site, 'index.html'), '<!doctype html><title>x</title>');
    srv = await startServer({ dev: false, root: site });
  });
  after(async () => {
    await srv.stop();
    fs.rmSync(site, { recursive: true, force: true });
  });

  test('GET is the 404 of a missing file and POST the 405 of any POST, whatever the headers; nothing changes', async () => {
    const missing = await request(srv, '/src/nothing');
    assert.equal(missing.status, 404);
    const aPost = await request(srv, '/src/nothing', { method: 'POST' });
    assert.equal(aPost.status, 405);
    const before = await request(srv, '/sw.js');
    for (const headers of [{}, DEV_HEADER]) {
      const get = await request(srv, '/__dev/fault', { headers });
      assert.equal(get.status, 404);
      assert.equal(get.text, missing.text);
      assert.equal(get.headers['content-length'], missing.headers['content-length']);
      const p = await post(srv, body('dummy-sw', true), headers);
      assert.equal(p.status, 405);
      assert.equal(p.headers.allow, 'GET, HEAD');
      assert.equal(p.text, aPost.text);
      noCors(p);
    }
    const options = await request(srv, '/__dev/fault', { method: 'OPTIONS', headers: { 'Access-Control-Request-Method': 'POST' } });
    assert.equal(options.status, 405);
    noCors(options);
    const after = await request(srv, '/sw.js');
    assert.equal(after.headers.etag, before.headers.etag, 'the worker at /sw.js is still the tombstone');
    assert.doesNotMatch(after.text, /dummy-sw/);
  });
});

// v1.3.9 (brief item 4): `v1-missing`. While it is on, a request under /v1/ that passes the method check is answered as a missing
// file before the allowlist is asked, so it is the /v1/ page (server/lib/v1page.mjs) with a 404. It is what the e2e specs use to
// show the page in a browser without removing a file of the repository's v1/.
describe('the v1-missing fault', () => {
  let site;
  let srv;
  let other;
  const LOCAL = ['/v1', '/v1/', '/v1/index.html', '/v1/js/globals.js', '/v1/js/globals.js?v=1.1'];
  const isPage = (r, method) => r.status === 404 && r.headers['content-type'] === 'text/html; charset=utf-8' && r.headers['content-security-policy'] === CLASSIC && (method === 'HEAD' ? r.body.length === 0 : r.text === V1_PAGE);
  before(async () => {
    site = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-fault-v1-'));
    fs.mkdirSync(path.join(site, 'v1', 'js'), { recursive: true });
    fs.writeFileSync(path.join(site, 'index.html'), '<!doctype html><title>root</title>');
    fs.writeFileSync(path.join(site, 'v1', 'index.html'), '<!doctype html><title>classic</title>');
    fs.writeFileSync(path.join(site, 'v1', 'js', 'globals.js'), 'var x = 1;');
    srv = await startServer({ dev: true, root: site });
    other = await startServer({ dev: true, root: site });
  });
  after(async () => {
    await srv.stop();
    await other.stop();
    fs.rmSync(site, { recursive: true, force: true });
  });

  test('204 on and off, 400 for another spelling of the name', async () => {
    assert.equal((await post(srv, body('v1-missing', true))).status, 204);
    assert.equal((await post(srv, body('v1-missing', true))).status, 204, 'on twice');
    assert.equal((await post(srv, body('v1-missing', false))).status, 204);
    assert.equal((await post(srv, body('v1-missing', false))).status, 204, 'off twice');
    for (const mode of ['V1-MISSING', 'v1_missing', 'v1-missing ', 'v1']) assert.equal((await post(srv, body(mode, true))).status, 400, mode);
  });

  test('off, /v1/ is the classic page and the files; on, every path under /v1/ is the page with a 404 (GET and HEAD); off restores both', async () => {
    const classic = await request(srv, '/v1/');
    assert.equal(classic.status, 200);
    assert.match(classic.text, /<title>classic<\/title>/);
    assert.equal(classic.headers['content-security-policy'], CLASSIC);
    assert.equal((await request(srv, '/v1/js/globals.js')).text, 'var x = 1;');
    try {
      assert.equal((await post(srv, body('v1-missing', true))).status, 204);
      for (const p of LOCAL) {
        for (const method of ['GET', 'HEAD']) assert.ok(isPage(await request(srv, p, { method }), method), `${method} ${p}`);
      }
      const r = await request(srv, '/v1/');
      assert.equal(r.headers['content-security-policy-report-only'], undefined);
      assert.equal(r.headers.etag, undefined);
      assert.ok(r.headers['x-mp-root'], 'dev sends X-MP-Root');
      // what is not under /v1/ is untouched
      for (const p of ['/', '/index.html']) {
        const root = await request(srv, p);
        assert.equal(root.status, 200, p);
        assert.match(root.text, /<title>root<\/title>/);
      }
      assert.equal((await request(srv, '/sw.js')).status, 200);
      assert.equal(await isDummy(srv), false, '/sw.js is still the tombstone');
      assert.equal((await request(srv, '/v10/')).text, 'Not found\n', 'another first segment is the plain 404');
      // the method check comes first
      const aPost = await request(srv, '/v1/', { method: 'POST', body: '' });
      assert.equal(aPost.status, 405);
      assert.equal(aPost.headers.allow, 'GET, HEAD');
      assert.equal(aPost.text, 'Method not allowed\n');
    } finally {
      await post(srv, body('v1-missing', false));
    }
    const back = await request(srv, '/v1/');
    assert.equal(back.status, 200);
    assert.match(back.text, /<title>classic<\/title>/);
    assert.equal(back.headers['content-security-policy'], CLASSIC, 'the CSP is back with the page');
    assert.equal((await request(srv, '/v1/js/globals.js')).status, 200);
  });

  test('it is per process: the other server still serves /v1/, and it does not change dummy-sw', async () => {
    try {
      assert.equal((await post(srv, body('v1-missing', true))).status, 204);
      assert.equal((await request(other, '/v1/')).status, 200);
      assert.equal((await post(srv, body('dummy-sw', true))).status, 204);
      assert.equal(await isDummy(srv), true);
      assert.ok(isPage(await request(srv, '/v1/'), 'GET'), 'both are on');
    } finally {
      await post(srv, body('v1-missing', false));
      await post(srv, body('dummy-sw', false));
    }
    assert.equal(await isDummy(srv), false);
    assert.equal((await request(srv, '/v1/')).status, 200);
  });
});

describe('the v1-missing fault in production is no route', () => {
  let site;
  let srv;
  before(async () => {
    site = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-fault-v1-prod-'));
    fs.mkdirSync(path.join(site, 'v1'));
    fs.writeFileSync(path.join(site, 'index.html'), '<!doctype html><title>root</title>');
    fs.writeFileSync(path.join(site, 'v1', 'index.html'), '<!doctype html><title>classic</title>');
    srv = await startServer({ dev: false, root: site });
  });
  after(async () => {
    await srv.stop();
    fs.rmSync(site, { recursive: true, force: true });
  });

  test('the POST is the 405 of any POST and /v1/ stays the classic page', async () => {
    const p = await post(srv, body('v1-missing', true));
    assert.equal(p.status, 405);
    const r = await request(srv, '/v1/');
    assert.equal(r.status, 200);
    assert.match(r.text, /<title>classic<\/title>/);
  });
});

// v1.7.1: the four faults of the service worker's tests, each with a fixed target. The worker installs what it asks for with a
// query `b=`, so the two faults about its download touch only such a request.
describe('the v1.7.1 faults', () => {
  const ABOUT = 'About.\n';
  const INDEX = '<!doctype html><title>x</title><body>\n</body>\n';
  const WORKER = 'self.own = 1;\n';
  let site;
  let srv;
  before(async () => {
    site = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-fault-sw-'));
    fs.writeFileSync(path.join(site, 'index.html'), INDEX);
    fs.writeFileSync(path.join(site, 'ABOUT.md'), ABOUT);
    fs.writeFileSync(path.join(site, 'sw.js'), WORKER);
    srv = await startServer({ dev: true, root: site });
  });
  after(async () => {
    await srv.stop();
    fs.rmSync(site, { recursive: true, force: true });
  });
  const set = async (mode, on) => assert.equal((await post(srv, body(mode, on))).status, 204, mode);
  async function during(mode, run) {
    await set(mode, true);
    try {
      await run();
    } finally {
      await set(mode, false);
    }
  }

  test('sw-404: /sw.js is a 404, whatever else would have been served there; off gives it back', async () => {
    const before = await request(srv, '/sw.js');
    assert.equal(before.text, WORKER);
    await during('sw-404', async () => {
      for (const method of ['GET', 'HEAD']) assert.equal((await request(srv, '/sw.js', { method })).status, 404, method);
      await during('dummy-sw', async () => assert.equal((await request(srv, '/sw.js')).status, 404, 'it wins over a fault worker'));
      assert.equal((await request(srv, '/sw.js', { headers: { 'If-None-Match': before.headers.etag } })).status, 404);
      assert.equal((await request(srv, '/')).status, 200);
      assert.equal((await request(srv, '/ABOUT.md?b=1')).text, ABOUT);
    });
    assert.equal((await request(srv, '/sw.js')).text, WORKER);
    // and without a sw.js of its own the server still answers the tombstone when the switch is off
    assert.notEqual(before.text, TOMBSTONE_JS);
  });

  test('precache-mixed: /ABOUT.md with b= has one line more, with another ETag; without b= it is the file', async () => {
    const plain = await request(srv, '/ABOUT.md?b=1');
    await during('precache-mixed', async () => {
      const r = await request(srv, '/ABOUT.md?b=0123456789abcdef');
      assert.equal(r.status, 200);
      assert.equal(r.text, ABOUT + MIXED_LINE);
      assert.equal(r.headers['content-type'], 'text/markdown; charset=utf-8');
      assert.equal(r.headers['cache-control'], 'no-cache');
      assert.notEqual(r.headers.etag, plain.headers.etag);
      for (const p of ['/ABOUT.md', '/ABOUT.md?x=1']) assert.equal((await request(srv, p)).text, ABOUT, p);
      assert.equal((await request(srv, '/index.html?b=1')).text, INDEX, 'only ABOUT.md');
      assert.equal((await request(srv, '/sw.js?b=1')).text, WORKER);
    });
    assert.equal((await request(srv, '/ABOUT.md?b=1')).text, ABOUT);
  });

  test('precache-fail: /ABOUT.md with b= is a 503, and it wins over precache-mixed', async () => {
    await during('precache-fail', async () => {
      assert.equal((await request(srv, '/ABOUT.md?b=1')).status, 503);
      await during('precache-mixed', async () => assert.equal((await request(srv, '/ABOUT.md?b=1')).status, 503));
      for (const p of ['/ABOUT.md', '/ABOUT.md?x=1']) assert.equal((await request(srv, p)).text, ABOUT, p);
      assert.equal((await request(srv, '/index.html?b=1')).status, 200);
    });
    assert.equal((await request(srv, '/ABOUT.md?b=1')).status, 200);
  });

  test('beacon: / and /index.html carry the tag under the same policy, and taking it out gives the file; off gives it back', async () => {
    const plain = await request(srv, '/');
    await during('beacon', async () => {
      for (const p of ['/', '/index.html', '/index.html?b=1']) {
        const r = await request(srv, p);
        assert.equal(r.status, 200, p);
        assert.ok(r.text.includes(BEACON_SAMPLE), p);
        assert.ok(BEACON_FORMS.some((form) => r.text.replace(new RegExp(form, 'i'), '') === INDEX), `${p}: stripped, it is the file`);
        assert.equal(r.headers['content-security-policy'], NEWAPP_CSP, p);
        assert.equal(r.headers['content-type'], 'text/html; charset=utf-8', p);
        assert.equal(Number(r.headers['content-length']), r.body.length, p);
        assert.notEqual(r.headers.etag, plain.headers.etag, p);
      }
      const head = await request(srv, '/', { method: 'HEAD' });
      assert.equal(Number(head.headers['content-length']), INDEX.length + BEACON_SAMPLE.length + 1);
      assert.equal((await request(srv, '/ABOUT.md')).text, ABOUT);
    });
    assert.equal((await request(srv, '/')).text, INDEX);
    assert.equal((await request(srv, '/')).headers.etag, plain.headers.etag);
  });
});

// v1.7.2: `tombstone` retires a worker of a build that has its own sw.js, so it is told apart only on a site with one.
describe('the tombstone fault', () => {
  const WORKER = 'self.own = 1;\n';
  let site;
  let srv;
  let prod;
  before(async () => {
    site = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-fault-tomb-'));
    fs.writeFileSync(path.join(site, 'index.html'), '<!doctype html><title>x</title>');
    fs.writeFileSync(path.join(site, 'sw.js'), WORKER);
    srv = await startServer({ dev: true, root: site });
    prod = await startServer({ dev: false, root: site });
  });
  after(async () => {
    await srv.stop();
    await prod.stop();
    fs.rmSync(site, { recursive: true, force: true });
  });
  const set = async (mode, on) => assert.equal((await post(srv, body(mode, on))).status, 204, mode);

  test('on: /sw.js is the built-in tombstone byte for byte, as JavaScript; sw-404 wins over it; off gives the file again', async () => {
    const file = await request(srv, '/sw.js');
    assert.equal(file.text, WORKER);
    try {
      await set('tombstone', true);
      for (const method of ['GET', 'HEAD']) {
        const r = await request(srv, '/sw.js', { method });
        assert.equal(r.status, 200, method);
        assert.equal(r.headers['content-type'], file.headers['content-type'], method);
        assert.equal(Number(r.headers['content-length']), Buffer.byteLength(TOMBSTONE_JS), method);
        assert.notEqual(r.headers.etag, file.headers.etag, method);
        if (method === 'GET') assert.deepEqual(r.body, Buffer.from(TOMBSTONE_JS, 'utf8'));
      }
      await set('sw-404', true);
      assert.equal((await request(srv, '/sw.js')).status, 404, 'sw-404 wins');
      await set('sw-404', false);
      assert.equal((await request(srv, '/sw.js')).text, TOMBSTONE_JS);
    } finally {
      await set('sw-404', false);
      await set('tombstone', false);
    }
    assert.equal((await request(srv, '/sw.js')).text, WORKER);
  });

  test('in production it is no route: the POST is refused and /sw.js stays the file', async () => {
    assert.equal((await post(prod, body('tombstone', true))).status, 405);
    assert.equal((await request(prod, '/sw.js')).text, WORKER);
  });
});
