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
import { request, rawRequest, startServer } from '../helpers/mpserver.js';

const DEV_HEADER = { 'X-MP-Dev': '1', 'Content-Type': 'application/json' };
const body = (mode, on) => JSON.stringify({ mode, on });
const post = (srv, b = body('dummy-sw', true), headers = DEV_HEADER, p = '/__dev/fault') => request(srv, p, { method: 'POST', headers, body: b });
const isDummy = async (srv) => /dev fault worker \(dummy-sw\)/.test((await request(srv, '/sw.js')).text);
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
    fs.mkdirSync(path.join(site, 'js'));
    fs.writeFileSync(path.join(site, 'index.html'), '<!doctype html><title>x</title>');
    srv = await startServer({ dev: false, root: site });
  });
  after(async () => {
    await srv.stop();
    fs.rmSync(site, { recursive: true, force: true });
  });

  test('GET is the 404 of a missing file and POST the 405 of any POST, whatever the headers; nothing changes', async () => {
    const missing = await request(srv, '/js/nothing');
    assert.equal(missing.status, 404);
    const aPost = await request(srv, '/js/nothing', { method: 'POST' });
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
