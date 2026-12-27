// The logging policy (v1.1.5, brief item 12): no access logs. A server prints only its start lines (and the shutdown line),
// start-up errors, and error lines made of "mp-server: " + a fixed message + at most an error's code or name. Never a URL, a
// header, a Host, a client address, a key, an error message. A client that leaves is not an error.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { createMpServer } from '../../server/lib/create-server.mjs';
import { MEMORY_FILE_LIMIT } from '../../server/lib/static.mjs';
import { startFakeFolio } from '../helpers/fake-folio.js';
import { rawRequest, request, startServer } from '../helpers/mpserver.js';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let base;
let site;
before(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'mp-log-')));
  site = path.join(base, 'site');
  fs.mkdirSync(path.join(site, 'img'), { recursive: true });
  fs.mkdirSync(path.join(site, 'src'), { recursive: true });
  fs.writeFileSync(path.join(site, 'index.html'), '<!doctype html><title>log</title>'.repeat(100));
  fs.writeFileSync(path.join(site, 'src', 'app.js'), 'console.log(1);');
  fs.writeFileSync(path.join(site, 'img', 'big.bin'), Buffer.alloc(MEMORY_FILE_LIMIT + 1));
  fs.writeFileSync(path.join(site, 'img', 'mem.bin'), Buffer.alloc(MEMORY_FILE_LIMIT, 1));
});
after(() => fs.rmSync(base, { recursive: true, force: true }));

const MARKERS = ['distinctive-path-zq', 'distinctive-query-zq', 'distinctive-host-zq.example', 'distinctive-agent-zq', 'distinctive-referer-zq', 'fake-key-zq'];
const HEADERS = {
  'User-Agent': 'distinctive-agent-zq',
  Referer: 'http://distinctive-referer-zq.example/page',
  'X-Api-Key': 'fake-key-zq',
  Authorization: 'Bearer fake-key-zq',
};

function abortDownload(srv, p) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: srv.port, path: p, agent: false, headers: HEADERS }, (res) => {
      res.once('data', () => {
        req.destroy();
        resolve();
      });
    });
    req.on('error', () => {});
  });
}

for (const dev of [false, true]) {
  describe(`${dev ? 'dev' : 'production'}: no request is logged`, () => {
    test('after 200, 304, 400, 404, 405, an unknown Host, aborted downloads and odd bytes, stdout holds only the start lines and stderr is empty', async () => {
      const srv = await startServer({ dev, root: site });
      try {
        await srv.until(dev ? /^dev-only features on: .*\n/m : /^url: .*\n/m);
        const startLines = srv.output();
        const host = dev ? undefined : 'distinctive-host-zq.example';
        const h = { ...HEADERS, ...(host ? { Host: host } : {}) };

        const first = await request(srv, '/index.html?q=distinctive-query-zq', { headers: h });
        assert.equal(first.status, 200);
        const etag = first.headers.etag;
        assert.equal((await request(srv, '/index.html?q=distinctive-query-zq', { headers: { ...h, 'If-None-Match': etag } })).status, 304);
        assert.equal((await request(srv, '/src/app.js', { headers: h })).status, 200);
        assert.equal((await request(srv, '/distinctive-path-zq/%zz?q=distinctive-query-zq', { headers: h })).status, 400);
        assert.equal((await request(srv, '/distinctive-path-zq?q=distinctive-query-zq', { headers: h })).status, 404);
        assert.equal((await request(srv, '/src/distinctive-path-zq.js', { headers: h })).status, 404);
        assert.equal((await request(srv, '/../distinctive-path-zq', { headers: h })).status, 404);
        assert.equal((await request(srv, '/index.html', { method: 'POST', headers: h, body: 'fake-key-zq' })).status, 405);
        assert.equal((await request(srv, '/api/health', { headers: h })).status, 200);
        assert.equal((await request(srv, '/api/reminders/distinctive-path-zq', { headers: h })).status, 404);
        assert.equal((await request(srv, '/index.html', { headers: { ...h, Host: 'distinctive-host-zq.example' } })).status, dev ? 403 : 200);
        await abortDownload(srv, '/img/big.bin');
        await abortDownload(srv, '/img/mem.bin');
        // bytes that are not HTTP at all, and a request cut off in the middle
        await rawRequest(srv, 'OPTIONS * HTTP/1.1\r\nHost: distinctive-host-zq.example\r\n\r\n', { timeout: 600 });
        await rawRequest(srv, 'GARBAGE distinctive-path-zq\r\n\r\n', { timeout: 600 });
        await rawRequest(srv, Buffer.from([0xff, 0xfe, 0x00, 0x01]), { timeout: 600 });
        await new Promise((resolve) => {
          const sock = net.connect(srv.port, '127.0.0.1', () => {
            sock.write('GET /index.html HTTP/1.1\r\nHost: x\r\nX-Key: fake-key-zq\r\n');
            setTimeout(() => {
              sock.destroy();
              resolve();
            }, 50);
          });
        });
        await delay(400); // anything the server wants to say about the aborted ones would be said by now

        assert.equal(srv.output(), startLines, 'stdout: the start lines and nothing else');
        assert.equal(srv.stderr(), '', 'stderr: nothing');
        for (const m of MARKERS) assert.doesNotMatch(srv.output() + srv.stderr(), new RegExp(m));
        assert.equal(srv.child.exitCode, null, 'and it is still running');
      } finally {
        await srv.stop();
      }
    });
  });
}

describe('in-process: what the server writes while it serves', () => {
  /** Run `fn` with console.log/error/warn/info and process.stderr.write recorded; returns the recorded lines. */
  async function recording(fn) {
    const lines = [];
    const keep = { log: console.log, error: console.error, warn: console.warn, info: console.info, stderr: process.stderr.write };
    for (const k of ['log', 'error', 'warn', 'info']) console[k] = (...a) => lines.push(`${k}: ${a.map(String).join(' ')}`);
    process.stderr.write = (chunk, ...rest) => {
      lines.push(`stderr: ${String(chunk)}`);
      for (const cb of rest) if (typeof cb === 'function') cb();
      return true;
    };
    try {
      await fn();
    } finally {
      Object.assign(console, { log: keep.log, error: keep.error, warn: keep.warn, info: keep.info });
      process.stderr.write = keep.stderr;
    }
    return lines;
  }

  async function withServer(options, fn) {
    const { server } = createMpServer({ root: site, ...options });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    try {
      await fn(port);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }

  test('a request whose socket is destroyed before the file is piped (fs.promises.stat delayed) prints nothing, for an in-memory file and a streamed one', async () => {
    const realStat = fs.promises.stat;
    fs.promises.stat = async (...args) => {
      const result = await realStat.apply(fs.promises, args);
      await delay(150);
      return result;
    };
    try {
      const lines = await recording(() =>
        withServer({ dev: false }, async (port) => {
          for (const p of ['/index.html', '/src/app.js', '/img/mem.bin', '/img/big.bin']) {
            const sock = net.connect(port, '127.0.0.1');
            sock.on('error', () => {});
            await new Promise((resolve) => sock.on('connect', resolve));
            sock.write(`GET ${p} HTTP/1.1\r\nHost: x\r\nConnection: keep-alive\r\n\r\n`);
            await delay(40); // the server is inside the delayed stat
            sock.destroy();
          }
          await delay(600);
          // the server still answers
          fs.promises.stat = realStat;
          const status = await new Promise((resolve, reject) => {
            http.get({ host: '127.0.0.1', port, path: '/src/app.js', agent: false }, (res) => {
              res.resume();
              res.on('end', () => resolve(res.statusCode));
            }).on('error', reject);
          });
          assert.equal(status, 200);
        }),
      );
      assert.deepEqual(lines, []);
    } finally {
      fs.promises.stat = realStat;
    }
  });

  test('an unexpected error prints one line with the error name and nothing else (not the message, the path or the object), and answers 500', async () => {
    const refStore = {
      get() {
        throw Object.assign(new Error('boom reading /secret/distinctive-path-zq?key=fake-key-zq'), { name: 'RefStoreError' });
      },
    };
    const lines = await recording(() =>
      withServer({ dev: true, refStore }, async (port) => {
        const r = await request({ port }, '/__dev/ref/live1.0/distinctive-path-zq?q=distinctive-query-zq', { headers: HEADERS });
        assert.equal(r.status, 500);
        assert.equal(r.text, 'Internal server error\n');
        assert.equal((await request({ port }, '/')).status, 200, 'the server goes on');
      }),
    );
    assert.deepEqual(lines, ['error: mp-server: unexpected error (RefStoreError)']);
  });

  test('an unexpected error with a code prints the code; an error whose name is no plain token prints a generic word', async () => {
    const throwing = (err) => ({ get() { throw err; } });
    const cases = [
      [Object.assign(new Error('x /secret'), { code: 'EWEIRD' }), 'EWEIRD'],
      [Object.assign(new Error('x /secret'), { code: '/secret/distinctive-path-zq', name: 'has spaces' }), 'unknown'],
    ];
    for (const [err, label] of cases) {
      const lines = await recording(() =>
        withServer({ dev: true, refStore: throwing(err) }, async (port) => {
          assert.equal((await request({ port }, '/__dev/ref/x/')).status, 500);
        }),
      );
      assert.deepEqual(lines, [`error: mp-server: unexpected error (${label})`]);
    }
  });
});

// v1.9.1: the feedback route in the real server. A report that arrives prints nothing; one that doesn't prints one line with
// the status and no key, address, header or word of the report.
describe('feedback: no request is logged', () => {
  test('delivered, refused and dropped reports print nothing; a report Folio refuses prints one line without their text', async () => {
    const key = 'fake-key-zq'.padEnd(40, 'k');
    const fake = await startFakeFolio({ key });
    const srv = await startServer({ root: site, env: { FEEDBACK_PROXY_KEY: key, FEEDBACK_URL: fake.url } });
    try {
      await srv.until(/^url: .*\n/m);
      const startLines = srv.output();
      const report = { v: 1, kind: 'idea', text: 'distinctive-report-zq', steps: '', email: 'distinctive-mail-zq@example.test', website: '', elapsed: 5, details: null };
      const post = (body) => request(srv, '/api/feedback', { method: 'POST', headers: { ...HEADERS, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      assert.equal((await post(report)).status, 201);
      assert.equal((await post({ ...report, kind: 'distinctive-kind-zq' })).status, 400);
      assert.equal((await post({ ...report, website: 'filled' })).status, 201);
      assert.equal(srv.output(), startLines);
      assert.equal(srv.stderr(), '');
      fake.behaviour = { status: 403, body: { error: 'distinctive-answer-zq' } };
      assert.equal((await post(report)).status, 503);
      assert.equal(srv.stderr(), 'mp-server: feedback not delivered 1 times (last: 403)\n');
      assert.equal(srv.output(), startLines);
      for (const marker of [...MARKERS, 'distinctive-report-zq', 'distinctive-mail-zq', 'distinctive-kind-zq', 'distinctive-answer-zq', key]) {
        assert.ok(!(srv.output() + srv.stderr()).includes(marker), `the output holds no ${marker}`);
      }
    } finally {
      await srv.stop();
      await fake.stop();
    }
  });
});
