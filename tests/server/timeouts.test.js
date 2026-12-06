// The server's timeouts (v1.1.5, brief item 11): the four values on createMpServer's server, and a raw socket that stops
// in the middle of its headers and is closed (or answered 408) within about 12 s. Node checks the timeouts only every
// connectionsCheckingInterval (30 s by default), which is why that one is set too: without it a stalled request lives
// for about 40 s.

import assert from 'node:assert/strict';
import net from 'node:net';
import { describe, test } from 'node:test';
import { TIMEOUTS, createMpServer } from '../../server/lib/create-server.mjs';
import { REPO_ROOT, startServer } from '../helpers/mpserver.js';

describe('createMpServer sets the timeouts (as Folio) on its server', () => {
  test('requestTimeout 15 s, headersTimeout 10 s, keepAliveTimeout 5 s and connectionsCheckingInterval 1 s, in both modes', () => {
    for (const dev of [false, true]) {
      const { server } = createMpServer({ root: REPO_ROOT, dev });
      assert.equal(server.requestTimeout, 15_000);
      assert.equal(server.headersTimeout, 10_000);
      assert.equal(server.keepAliveTimeout, 5_000);
      assert.equal(server.connectionsCheckingInterval, 1_000);
    }
    assert.deepEqual({ ...TIMEOUTS }, { requestTimeout: 15_000, headersTimeout: 10_000, keepAliveTimeout: 5_000, connectionsCheckingInterval: 1_000 });
  });
});

describe('a client that stalls', () => {
  test('a socket that stops in the middle of its headers is closed (or answered 408) within about 12 s, and the server goes on serving', { timeout: 30_000 }, async () => {
    const srv = await startServer();
    try {
      const started = Date.now();
      const outcome = await new Promise((resolve, reject) => {
        const chunks = [];
        const sock = net.connect(srv.port, '127.0.0.1', () => sock.write('GET /index.html HTTP/1.1\r\nHost: x\r\nX-Slow: '));
        sock.on('data', (d) => chunks.push(d));
        sock.on('close', () => resolve(Buffer.concat(chunks).toString('latin1')));
        sock.on('error', (err) => (err.code === 'ECONNRESET' ? resolve(Buffer.concat(chunks).toString('latin1')) : reject(err)));
        setTimeout(() => {
          sock.destroy();
          reject(new Error('the stalled socket was still open after 14 s'));
        }, 14_000);
      });
      const seconds = (Date.now() - started) / 1000;
      assert.ok(seconds >= 8 && seconds <= 12.5, `closed after ${seconds} s (headersTimeout is 10 s, checked every second)`);
      assert.ok(outcome === '' || /^HTTP\/1\.1 408 /.test(outcome), `nothing, or a 408: ${JSON.stringify(outcome.slice(0, 60))}`);
      const ok = await fetch(`${srv.url}/index.html`);
      assert.equal(ok.status, 200);
      assert.equal(srv.stderr(), '', 'a stalled client is not an error');
    } finally {
      await srv.stop();
    }
  });
});
