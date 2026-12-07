// The answers Node writes by itself (v1.1.5, brief item 12, R5): a header block over 16 KB (431), a malformed request line
// (400), an HTTP/1.1 request without a Host header (400, step 0 of handle(): Node's own check is off) and a stall in the
// headers (408, in timeouts.test.js). Each carries the base header set (and HSTS in production), Cache-Control: no-cache,
// Content-Length: 0 and Connection: close, never X-MP-Root, and prints nothing. The logic of the 'clientError' handler is
// driven with fake sockets in tests/unit/client-errors.test.js.

import assert from 'node:assert/strict';
import { STATUS_CODES } from 'node:http';
import { after, before, describe, test } from 'node:test';
import { rawRequest, request, startServer } from '../helpers/mpserver.js';

const lines = (...l) => l.join('\r\n') + '\r\n\r\n';

/** Assert that `raw` is one complete answer with this status and the base headers; `cache` is the Cache-Control it carries. */
function assertAnswer(raw, status, { dev, cache = 'no-cache' }, name) {
  const end = raw.indexOf('\r\n\r\n');
  assert.ok(end > 0, `${name}: an answer came back (${JSON.stringify(raw.slice(0, 80))})`);
  assert.equal(raw.slice(end + 4), '', `${name}: no body`);
  const head = raw.slice(0, end);
  assert.ok(head.startsWith(`HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\n`), `${name}: status line ${JSON.stringify(head.split('\r\n')[0])}`);
  const header = (n) => head.split('\r\n').filter((l) => l.toLowerCase().startsWith(`${n}:`)).map((l) => l.slice(n.length + 1).trim());
  assert.deepEqual(header('x-content-type-options'), ['nosniff'], name);
  assert.deepEqual(header('referrer-policy'), ['no-referrer'], name);
  assert.deepEqual(header('cross-origin-opener-policy'), ['same-origin'], name);
  assert.equal(header('permissions-policy').length, 1, name);
  assert.deepEqual(header('strict-transport-security'), dev ? [] : ['max-age=31536000'], name);
  assert.deepEqual(header('cache-control'), [cache], name);
  assert.deepEqual(header('content-length'), ['0'], name);
  assert.deepEqual(header('connection'), ['close'], name);
  assert.deepEqual(header('x-mp-root'), [], `${name}: an answer before the Host check never names the checkout`);
}

for (const dev of [false, true]) {
  describe(`${dev ? 'dev' : 'production'}: the answers Node writes itself carry the base headers`, () => {
    let srv;
    before(async () => {
      srv = await startServer({ dev });
    });
    after(() => srv.stop());
    const host = () => `127.0.0.1:${srv.port}`;
    const stillServes = async () => assert.equal((await request(srv, '/index.html')).status, 200, 'the server still serves');

    test('a 20 000-byte header: 431', async () => {
      const r = await rawRequest(srv, `GET /index.html HTTP/1.1\r\nHost: ${host()}\r\nX-Big: ${'a'.repeat(20_000)}\r\n\r\n`);
      assert.equal(r.status, 431);
      assertAnswer(r.raw, 431, { dev }, '431');
      assert.equal(r.closed, true, 'the connection is closed');
      await stillServes();
    });

    test('a request line with a control character: 400', async () => {
      const r = await rawRequest(srv, `GET /\x01 HTTP/1.1\r\nHost: ${host()}\r\n\r\n`);
      assert.equal(r.status, 400);
      assertAnswer(r.raw, 400, { dev }, 'control character');
      assert.equal(r.closed, true);
      const junk = await rawRequest(srv, 'NOT A REQUEST\r\n\r\n');
      assert.equal(junk.status, 400);
      assertAnswer(junk.raw, 400, { dev }, 'junk');
      await stillServes();
    });

    test('an HTTP/1.1 request without Host: 400 (step 0, before the dev Host check), and the server still serves', async () => {
      for (const method of ['GET', 'HEAD', 'POST']) {
        const r = await rawRequest(srv, lines(`${method} /index.html HTTP/1.1`, 'Content-Length: 0'));
        assert.equal(r.status, 400, method);
        assertAnswer(r.raw, 400, { dev }, `no Host, ${method}`);
        assert.equal(r.closed, true, `${method}: the connection is closed`);
      }
      // under /api/ it is no-store, as every answer to a request for that path
      const api = await rawRequest(srv, lines('GET /api/health HTTP/1.1'));
      assertAnswer(api.raw, 400, { dev, cache: 'no-store' }, 'no Host, /api/');
      await stillServes();
    });

    // Node checks Expect before Host once requireHostHeader is off, and answers a bare 417 (no headers, connection kept open) for
    // any Expect but 100-continue unless the server listens for 'checkExpectation'.
    test('an Expect header other than 100-continue: 400 without Host, 417 with the base headers with one, and the connection closes', async () => {
      const noHost = await rawRequest(srv, lines('GET /index.html HTTP/1.1', 'Expect: foo'));
      assert.equal(noHost.status, 400);
      assertAnswer(noHost.raw, 400, { dev }, 'Expect: foo, no Host');
      assert.equal(noHost.closed, true, 'no Host: the connection is closed');
      const noHostApi = await rawRequest(srv, lines('GET /api/health HTTP/1.1', 'Expect: foo'));
      assertAnswer(noHostApi.raw, 400, { dev, cache: 'no-store' }, 'Expect: foo, no Host, /api/');
      for (const method of ['GET', 'HEAD', 'POST']) {
        const r = await rawRequest(srv, lines(`${method} /index.html HTTP/1.1`, `Host: ${host()}`, 'Expect: foo', 'Content-Length: 0'));
        assert.equal(r.status, 417, method);
        assertAnswer(r.raw, 417, { dev }, `Expect: foo, ${method}`);
        assert.equal(r.closed, true, `${method}: the connection is closed`);
      }
      const api = await rawRequest(srv, lines('GET /api/health HTTP/1.1', `Host: ${host()}`, 'Expect: 200-ok'));
      assertAnswer(api.raw, 417, { dev, cache: 'no-store' }, 'Expect: 200-ok, /api/');
      await stillServes();
    });

    test('an Expect header with a foreign Host: 403 in dev (the Host check comes first, no X-MP-Root), 417 in production', async () => {
      const r = await rawRequest(srv, lines('GET /index.html HTTP/1.1', 'Host: todo.example', 'Expect: foo', 'Connection: close'));
      assert.equal(r.status, dev ? 403 : 417);
      const head = r.raw.slice(0, r.raw.indexOf('\r\n\r\n')).toLowerCase();
      assert.ok(head.includes('x-content-type-options: nosniff'), 'the base headers');
      assert.ok(!head.includes('x-mp-root'), 'no X-MP-Root');
      await stillServes();
    });

    test('Expect: 100-continue still reaches the handler: a 100 line, then the file', async () => {
      const r = await rawRequest(srv, lines('GET /index.html HTTP/1.1', `Host: ${host()}`, 'Expect: 100-continue', 'Connection: close'));
      assert.match(r.raw, /^HTTP\/1\.1 100 Continue\r\n/);
      assert.match(r.raw, /\r\nHTTP\/1\.1 200 OK\r\n/);
    });

    test('an empty Host header is a Host header: served in production, 403 in dev (the check, not step 0)', async () => {
      const r = await rawRequest(srv, lines('GET /index.html HTTP/1.1', 'Host:', 'Connection: close'));
      assert.equal(r.status, dev ? 403 : 200);
    });

    test('an HTTP/1.0 request without Host keeps its behaviour: served in production, 403 in dev', async () => {
      const r = await rawRequest(srv, lines('GET /index.html HTTP/1.0'));
      assert.equal(r.status, dev ? 403 : 200);
    });

    test('none of it printed anything', () => {
      assert.equal(srv.stderr(), '');
    });
  });
}
