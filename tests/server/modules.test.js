// The optional module hook, /api/health and --new-key (v1.1.5, brief item 10). A real mp-server process runs from a temporary
// production-shaped copy (server/ and the allowlisted site files, copyServer) with a fake server/routes/reminders.mjs and, for
// --new-key, a fake server/lib/keys.mjs: v1.8's real files arrive later and these cases stay valid for them.
//
// One fake module serves every case. Its behaviour comes from FAKE_MODE (read from the environment the server passes to
// mountReminders), its notes go to the file FAKE_MARK names, and in mode "file-state" its `state` getter reads FAKE_STATE_FILE
// on every request, so a test can flip the state of a running server.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { copyServer, rawRequest, request, runServer, startServer } from '../helpers/mpserver.js';

const REMINDERS_SRC = `
import fs from 'node:fs';
const note = (env, what) => { if (env.FAKE_MARK) fs.appendFileSync(env.FAKE_MARK, what + '\\n'); };
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
if (process.env.FAKE_MODE === 'throw-import') throw new Error('import failed for /secret/path');

export const mountReminders = process.env.FAKE_MODE === 'no-export' ? undefined : async function mountReminders(env) {
  const mode = env.FAKE_MODE ?? 'on';
  note(env, 'mount:' + mode);
  if (mode === 'throw-mount') throw Object.assign(new Error('mount failed for /secret/path'), { code: 'EMOUNT' });
  if (mode === 'never') return new Promise(() => {});

  const handler = async (req, res) => {
    note(env, 'handler:' + req.method);
    const url = req.url;
    const rest = url.slice('/api/reminders'.length);
    if (rest.startsWith('/boom')) {
      res.setHeader('Content-Length', '5');
      res.setHeader('Set-Cookie', 'a=b');
      throw new Error('exploded at ' + url);
    }
    if (rest.startsWith('/reject')) { await delay(10); throw new Error('rejected at ' + url); }
    if (rest.startsWith('/late')) { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.write('partial'); await delay(20); throw new Error('late at ' + url); }
    if (rest.startsWith('/slow')) { await delay(300); res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('slow done'); }
    if (rest.startsWith('/override')) { res.writeHead(200, { 'Cache-Control': 'private, max-age=5', 'Content-Type': 'text/plain' }); return res.end('override'); }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    res.writeHead(rest.startsWith('/created') ? 201 : 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ method: req.method, url, body: Buffer.concat(chunks).toString('utf8') }));
  };
  const close = async () => { note(env, 'close'); };

  if (mode === 'bad-shape-empty') return {};
  if (mode === 'bad-shape-null') return null;
  if (mode === 'bad-shape-no-close') return { state: 'on', handler };
  if (mode === 'bad-shape-no-handler') return { state: 'on', close };
  if (mode.startsWith('late-')) {
    await delay(5600);
    if (mode === 'late-reject') throw new Error('late failure for /secret/path');
    const lateClose = mode === 'late-close-throws' ? () => { note(env, 'close'); throw new Error('late close failed'); }
      : mode === 'late-close-rejects' ? async () => { note(env, 'close'); throw new Error('late close rejected'); }
      : close;
    return { state: 'on', handler, close: lateClose };
  }
  if (mode === 'misconfigured') {
    process.stderr.write('reminders: no keys configured (0 labels)\\n');
    return { state: 'misconfigured', handler, close };
  }
  if (mode === 'getter-throws') return { get state() { throw new Error('state getter failed for /secret/path'); }, handler, close };
  if (mode === 'file-state') {
    return { get state() {
      const v = fs.readFileSync(env.FAKE_STATE_FILE, 'utf8').trim();
      if (v === 'throw') throw new Error('state getter failed');
      return v === 'undefined' ? undefined : v;
    }, handler, close };
  }
  const state = { on: 'on', off: 'off', 'weird-state': 'running', 'no-state': undefined }[mode];
  return { state, handler, close };
};
`;

const KEYS_SRC = `
export async function runNewKey(label, { env, stdout, stderr, args }) {
  stdout.write(JSON.stringify({ label, args, hasPath: typeof (env.PATH ?? env.Path) === 'string', mode: env.FAKE_KEYS ?? 'ok' }) + '\\n');
  if (env.FAKE_KEYS === 'throw') throw new Error('keys failed for /secret/path');
  if (env.FAKE_KEYS === 'usage') { stderr.write('keys: usage: --new-key <label> [--days N]\\n'); return 2; }
  if (env.FAKE_KEYS === 'nothing') return undefined;
  if (env.FAKE_KEYS === 'string') return '0';
  return 0;
}
`;

let base;
let script;
let keysScript;
let n = 0;

before(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'mp-mod-')));
  script = copyServer(path.join(base, 'with-module'), { extra: { 'server/routes/reminders.mjs': REMINDERS_SRC } });
  keysScript = copyServer(path.join(base, 'with-keys'), { extra: { 'server/lib/keys.mjs': KEYS_SRC } });
});
after(() => fs.rmSync(base, { recursive: true, force: true }));

/** Start the copy with a fake mode; every server gets its own notes file. */
async function start(mode, { dev = false, env = {} } = {}) {
  const mark = path.join(base, `mark-${++n}.txt`);
  const srv = await startServer({ dev, script, env: { FAKE_MODE: mode, FAKE_MARK: mark, ...env } });
  srv.notes = () => (fs.existsSync(mark) ? fs.readFileSync(mark, 'utf8').split('\n').filter(Boolean) : []);
  return srv;
}

/** A request whose response is cut short by the server (the connection is destroyed): resolves { complete: false }. */
const cutShort = (srv, p) =>
  new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: srv.port, path: p, agent: false }, (res) => {
      res.on('error', () => {});
      res.resume();
      res.on('close', () => resolve({ complete: res.complete }));
    });
    req.on('error', () => resolve({ complete: false }));
    req.end();
  });

const health = async (srv) => (await request(srv, '/api/health')).text;
const stateBody = (reminders) => JSON.stringify({ ok: true, reminders });

describe('/api/health', () => {
  for (const dev of [false, true]) {
    describe(dev ? 'dev' : 'production', () => {
      let srv;
      before(async () => {
        srv = await startServer({ dev, script: copyServer(path.join(base, `health-${dev}`)) });
      });
      after(() => srv.stop());

      test('GET: 200, application/json, no-store, the base headers, exactly {"ok":true,"reminders":"off"} without a module', async () => {
        const r = await request(srv, '/api/health');
        assert.equal(r.status, 200);
        assert.equal(r.headers['content-type'], 'application/json; charset=utf-8');
        assert.equal(r.headers['cache-control'], 'no-store');
        assert.equal(r.headers['x-content-type-options'], 'nosniff');
        assert.equal(r.headers['referrer-policy'], 'no-referrer');
        assert.equal(r.headers['strict-transport-security'], dev ? undefined : 'max-age=31536000');
        assert.equal(r.headers['x-mp-root'] !== undefined, dev);
        assert.equal(r.headers['content-security-policy'], undefined, 'not a document');
        assert.equal(r.text, '{"ok":true,"reminders":"off"}');
        assert.equal(r.headers['content-length'], String(Buffer.byteLength('{"ok":true,"reminders":"off"}')));
      });

      test('a query is ignored; HEAD has the headers and no body', async () => {
        assert.equal((await request(srv, '/api/health?check=1')).text, '{"ok":true,"reminders":"off"}');
        const h = await request(srv, '/api/health', { method: 'HEAD' });
        assert.equal(h.status, 200);
        assert.equal(h.text, '');
        assert.equal(h.headers['content-length'], '29');
        assert.equal(h.headers['cache-control'], 'no-store');
      });

      test('every other method is 405 with Allow: GET, HEAD and no-store', async () => {
        for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
          const r = await request(srv, '/api/health', { method });
          assert.equal(r.status, 405, method);
          assert.equal(r.headers.allow, 'GET, HEAD', method);
          assert.equal(r.headers['cache-control'], 'no-store', method);
        }
      });

      test('/api/health/ and other spellings are 404 (no-store), like any /api/ path that is no route', async () => {
        for (const p of ['/api/health/', '/api/Health', '/API/health', '/api/health.json', '/api/health/x', '/api/', '/api', '/api/nothing', '/api//health/']) {
          const r = await request(srv, p);
          assert.equal(r.status, 404, p);
          assert.equal(r.text, 'Not found\n', p);
          // what the server itself sends under /api/ is no-store; "/API/health" is no /api/ route at all, just the 404 of any file
          assert.equal(r.headers['cache-control'], p.startsWith('/api') ? 'no-store' : 'no-cache', p);
        }
        // empty and "." segments are dropped, as for every path
        assert.equal((await request(srv, '//api//health')).text, '{"ok":true,"reminders":"off"}');
        assert.equal((await request(srv, '/./api/./health')).text, '{"ok":true,"reminders":"off"}');
        assert.equal((await request(srv, '/api%2Fhealth')).text, '{"ok":true,"reminders":"off"}', 'decoded before the segments are made, as every path');
      });

      test('a /api/reminders route is 404 for every method without a module, with no-store', async () => {
        for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
          for (const p of ['/api/reminders', '/api/reminders/', '/api/reminders/abc?x=1']) {
            const r = await request(srv, p, { method });
            assert.equal(r.status, 404, `${method} ${p}`);
            assert.equal(r.headers['cache-control'], 'no-store', `${method} ${p}`);
          }
        }
      });
    });
  }
});

describe('the module, in each state', () => {
  const states = [
    ['no file at all', null, 'off'],
    ['state off', 'off', 'off'],
    ['state on', 'on', 'on'],
    ['module reports misconfigured itself', 'misconfigured', 'misconfigured'],
    ['a state that is not one of the three', 'weird-state', 'misconfigured'],
    ['no state at all', 'no-state', 'misconfigured'],
    ['a state getter that throws', 'getter-throws', 'misconfigured'],
    ['an import that throws', 'throw-import', 'misconfigured'],
    ['no mountReminders export', 'no-export', 'misconfigured'],
    ['a mountReminders that throws', 'throw-mount', 'misconfigured'],
    ['a result that is {}', 'bad-shape-empty', 'misconfigured'],
    ['a result that is null', 'bad-shape-null', 'misconfigured'],
    ['a result without close', 'bad-shape-no-close', 'misconfigured'],
    ['a result without handler', 'bad-shape-no-handler', 'misconfigured'],
  ];
  for (const dev of [false, true]) {
    for (const [name, mode, expected] of states) {
      test(`${dev ? 'dev' : 'production'}: ${name} gives reminders: "${expected}", the site keeps serving`, async () => {
        const srv = mode === null ? await startServer({ dev, script: copyServer(path.join(base, `nofile-${dev}`)) }) : await start(mode, { dev });
        try {
          assert.equal(await health(srv), stateBody(expected));
          assert.equal((await request(srv, '/')).status, 200, 'the static site');
          assert.equal((await request(srv, '/js/app.js')).status, 200);
          // the routes answer only while the state is on
          const r = await request(srv, '/api/reminders/echo', { method: 'POST', body: 'x' });
          assert.equal(r.status, expected === 'on' ? 200 : 404);
          if (expected !== 'on') assert.deepEqual(srv.notes?.().filter((l) => l.startsWith('handler')) ?? [], [], 'the handler was never called');
          // the line, if any: generic, a code or a name, never a message or a path
          const line = srv.stderr();
          if (mode === 'throw-import') assert.equal(line, 'mp-server: reminders module failed to load (Error)\n');
          else if (mode === 'throw-mount') assert.equal(line, 'mp-server: reminders module failed to load (EMOUNT)\n');
          else if (['no-export', 'bad-shape-empty', 'bad-shape-null', 'bad-shape-no-close', 'bad-shape-no-handler'].includes(mode)) {
            assert.equal(line, 'mp-server: reminders module failed to load (TypeError)\n');
          } else if (mode === 'misconfigured') assert.equal(line, 'reminders: no keys configured (0 labels)\n', "the module's own line, and the server adds none");
          else assert.equal(line, '', `${mode} prints nothing`);
          assert.doesNotMatch(line, /secret/, 'no message, no path');
        } finally {
          await srv.stop();
        }
      });
    }
  }
});

describe('routing while the module is on', () => {
  for (const dev of [false, true]) {
    describe(dev ? 'dev' : 'production', () => {
      let srv;
      before(async () => {
        srv = await start('on', { dev });
      });
      after(() => srv.stop());

      test('any method reaches the handler, with the raw req.url (query included) and the body', async () => {
        for (const method of ['GET', 'POST', 'PUT', 'DELETE', 'PATCH']) {
          const r = await request(srv, '/api/reminders/abc-1?x=1&y=%2F', { method, body: method === 'GET' ? undefined : 'payload' });
          assert.equal(r.status, 200, method);
          assert.deepEqual(JSON.parse(r.text), { method, url: '/api/reminders/abc-1?x=1&y=%2F', body: method === 'GET' ? '' : 'payload' });
        }
        for (const p of ['/api/reminders', '/api/reminders/']) assert.equal((await request(srv, p)).status, 200, p);
        assert.equal((await request(srv, '/api/reminders/created', { method: 'POST', body: '{}' })).status, 201);
        assert.equal((await request(srv, '/api/reminders/echo', { method: 'OPTIONS' })).status, 200, 'the module handles its own methods');
      });

      test('the match is on the clean segments and case-sensitive', async () => {
        for (const p of ['/api/Reminders/x', '/API/reminders/x', '/api/reminders-x', '/api/remindersx', '/api/reminder/x']) {
          assert.equal((await request(srv, p)).status, 404, p);
        }
        // an encoded slash is decoded before the segments are made (as for every path), so it reaches the module with its raw url
        const r = await request(srv, '/api%2Freminders/x');
        assert.equal(r.status, 200);
        assert.equal(JSON.parse(r.text).url, '/api%2Freminders/x');
        // step 2's refusals come first: a segment with a refused character never reaches the module
        for (const p of ['/api/reminders/..%2fx', '/api/reminders/%00', '/api/reminders/a%5cb', '/api/reminders/.hidden', '/api/reminders/a:b', '/api/reminders/%zz']) {
          const r2 = await request(srv, p);
          assert.ok([400, 404].includes(r2.status), `${p} -> ${r2.status}`);
          assert.notEqual(r2.headers['content-type'], 'application/json', p);
        }
      });

      test("the module's response carries the base headers (security headers, no-store, X-MP-Root in dev)", async () => {
        const r = await request(srv, '/api/reminders/echo');
        assert.equal(r.headers['x-content-type-options'], 'nosniff');
        assert.equal(r.headers['referrer-policy'], 'no-referrer');
        assert.equal(r.headers['cross-origin-opener-policy'], 'same-origin');
        assert.ok(r.headers['permissions-policy']);
        assert.equal(r.headers['strict-transport-security'], dev ? undefined : 'max-age=31536000');
        assert.equal(r.headers['x-mp-root'] !== undefined, dev);
        assert.equal(r.headers['cache-control'], 'no-store');
        assert.equal(r.headers['content-type'], 'application/json');
      });

      test("the module's own writeHead may override Cache-Control", async () => {
        const r = await request(srv, '/api/reminders/override');
        assert.equal(r.status, 200);
        assert.equal(r.headers['cache-control'], 'private, max-age=5');
        assert.equal(r.headers['x-content-type-options'], 'nosniff');
      });

      test('an async handler is awaited', async () => {
        const r = await request(srv, '/api/reminders/slow');
        assert.equal(r.text, 'slow done');
      });

      test('the routes run before the method check (a POST is not a 405) and /api/health still answers on', async () => {
        assert.equal((await request(srv, '/api/reminders/x', { method: 'POST', body: 'b' })).status, 200);
        assert.equal(await health(srv), stateBody('on'));
        assert.equal((await request(srv, '/api/health', { method: 'POST' })).status, 405);
      });
    });
  }
});

describe('a state that changes while the server runs is read on every request', () => {
  test('on, off, misconfigured, a getter that throws, undefined, and back', async () => {
    const stateFile = path.join(base, 'state.txt');
    fs.writeFileSync(stateFile, 'on');
    const srv = await start('file-state', { env: { FAKE_STATE_FILE: stateFile } });
    try {
      const probe = async () => ({ health: await health(srv), route: (await request(srv, '/api/reminders/x')).status });
      for (const [written, expected, route] of [
        ['on', 'on', 200],
        ['off', 'off', 404],
        ['on', 'on', 200],
        ['misconfigured', 'misconfigured', 404],
        ['on', 'on', 200],
        ['throw', 'misconfigured', 404],
        ['undefined', 'misconfigured', 404],
        ['bogus', 'misconfigured', 404],
        ['on', 'on', 200],
      ]) {
        fs.writeFileSync(stateFile, written);
        assert.deepEqual(await probe(), { health: stateBody(expected), route }, written);
      }
      assert.equal(srv.stderr(), '', 'a getter that throws prints nothing');
    } finally {
      await srv.stop();
    }
  });
});

describe('a handler that fails', () => {
  let srv;
  before(async () => {
    srv = await start('on');
  });
  after(() => srv.stop());

  test('throwing before it sent headers: 500, one line without the request path or the message, the site still serves', async () => {
    const r = await request(srv, '/api/reminders/boom/very-distinctive-path?secret=hunter2', { method: 'POST', body: 'b' });
    assert.equal(r.status, 500);
    assert.equal(r.text, 'Internal server error\n');
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.equal(r.headers['set-cookie'], undefined, 'what the module set before it failed does not leak into the 500');
    assert.equal(r.headers['content-length'], String(Buffer.byteLength('Internal server error\n')));
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(srv.stderr(), 'mp-server: reminders handler failed (Error)\n');
    assert.equal((await request(srv, '/')).status, 200);
    assert.equal((await request(srv, '/api/reminders/echo')).status, 200, 'the module itself keeps working');
  });

  test('a handler that rejects is the same', async () => {
    const before = srv.stderr().split('\n').filter(Boolean).length;
    const r = await request(srv, '/api/reminders/reject/another-path');
    assert.equal(r.status, 500);
    const lines = srv.stderr().split('\n').filter(Boolean);
    assert.equal(lines.length, before + 1);
    assert.equal(lines.at(-1), 'mp-server: reminders handler failed (Error)');
    assert.doesNotMatch(srv.stderr(), /another-path|very-distinctive-path|hunter2|exploded|rejected/);
  });

  test('throwing after it sent headers: the connection is destroyed, one more line, the server keeps answering', async () => {
    const lines = () => srv.stderr().split('\n').filter(Boolean).length;
    const before = lines();
    assert.equal((await cutShort(srv, '/api/reminders/late/x')).complete, false, 'the response was cut off, not finished');
    assert.equal(lines(), before + 1);
    assert.equal(srv.stderr().split('\n').filter(Boolean).at(-1), 'mp-server: reminders handler failed (Error)');
    assert.equal((await request(srv, '/')).status, 200);
  });
});

describe('a module whose mount never settles, or settles late (mountReminders gets 5 s)', () => {
  test('never settles: the server listens anyway, health says misconfigured, the site serves', async () => {
    const srv = await start('never');
    try {
      assert.equal(await health(srv), stateBody('misconfigured'));
      assert.equal((await request(srv, '/')).status, 200);
      assert.equal((await request(srv, '/api/reminders/x')).status, 404);
      assert.equal(srv.stderr(), 'mp-server: reminders module failed to load (ETIMEDOUT)\n');
      assert.equal(srv.child.exitCode, null);
    } finally {
      await srv.stop();
    }
  });

  test('resolves late (close() is called at once and the result dropped), rejects late, or has a close() that throws or rejects: the server keeps running, nothing is unhandled', async () => {
    const modes = ['late-ok', 'late-reject', 'late-close-throws', 'late-close-rejects'];
    const servers = await Promise.all(modes.map((m) => start(m)));
    try {
      for (const srv of servers) {
        // the server is up but the module counts as misconfigured
        assert.equal(await health(srv), stateBody('misconfigured'));
      }
      // wait until each late result has arrived (the fake settles 5.6 s after the mount call)
      await Promise.all(
        servers.map(async (srv, i) => {
          const wanted = modes[i] === 'late-reject' ? null : 'close';
          for (let t = 0; t < 100 && wanted && !srv.notes().includes(wanted); t++) await new Promise((r) => setTimeout(r, 100));
          if (!wanted) await new Promise((r) => setTimeout(r, 1500));
        }),
      );
      await new Promise((r) => setTimeout(r, 300));
      for (const [i, srv] of servers.entries()) {
        if (modes[i] !== 'late-reject') assert.ok(srv.notes().includes('close'), `${modes[i]}: the late result's close() was called`);
        assert.equal(srv.child.exitCode, null, `${modes[i]}: still running`);
        assert.equal(await health(srv), stateBody('misconfigured'), `${modes[i]}: the late module never turns on`);
        assert.equal((await request(srv, '/api/reminders/x')).status, 404, modes[i]);
        assert.equal((await request(srv, '/')).status, 200, modes[i]);
        assert.equal(srv.stderr(), 'mp-server: reminders module failed to load (ETIMEDOUT)\n', `${modes[i]}: only the timeout line, no unhandled rejection`);
        assert.deepEqual(srv.notes().filter((l) => l.startsWith('handler')), [], modes[i]);
      }
    } finally {
      await Promise.all(servers.map((s) => s.stop()));
    }
  });
});

describe('--new-key', () => {
  const lastJson = (stdout) => JSON.parse(stdout.trim().split('\n').at(-1));

  test('without server/lib/keys.mjs: one stderr line and exit 2, whatever the arguments, and no server starts', async () => {
    const nokeys = copyServer(path.join(base, 'no-keys'));
    for (const args of [['--new-key', 'phone'], ['--new-key=phone'], ['--new-key', 'phone', '--days', '30', '--dev'], ['--new-key']]) {
      const r = await runServer({ script: nokeys, args });
      if (args.length === 1 && args[0] === '--new-key') {
        assert.equal(r.code, 2);
        assert.match(r.stderr, /^mp-server: --new-key needs a label\n/);
        continue;
      }
      assert.equal(r.code, 2, args.join(' '));
      assert.equal(r.stderr, 'mp-server: --new-key needs server/lib/keys.mjs, which arrives with reminders in v1.8\n');
      assert.equal(r.stdout, '', 'no start line');
    }
  });

  test('with keys.mjs: runNewKey gets the label, the environment, the streams and the arguments; exit code 0; no start line', async () => {
    const r = await runServer({ script: keysScript, args: ['--new-key', 'phone'] });
    assert.equal(r.code, 0);
    assert.equal(r.stderr, '');
    assert.deepEqual(lastJson(r.stdout), { label: 'phone', args: [], hasPath: true, mode: 'ok' });
    assert.doesNotMatch(r.stdout, /mp-server|root:|port:|url:/, 'it starts no server and prints no start line');
  });

  test('--new-key=<label> and a label with spaces', async () => {
    const r = await runServer({ script: keysScript, args: ['--new-key=my phone'] });
    assert.equal(r.code, 0);
    assert.deepEqual(lastJson(r.stdout), { label: 'my phone', args: [], hasPath: true, mode: 'ok' });
  });

  test('every argument after the label reaches the fake unparsed, server flags included', async () => {
    const extra = ['--days', '30', '--dev', '--port', 'abc', '--nope', '--new-key', 'x'];
    for (const argv of [['--new-key', 'phone', ...extra], ['--new-key=phone', ...extra]]) {
      const r = await runServer({ script: keysScript, args: argv });
      assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(lastJson(r.stdout).args, extra);
    }
  });

  test('a missing label is a usage error (exit 2), also with the fake present, and the fake is not called', async () => {
    for (const args of [['--new-key'], ['--new-key='], ['--new-key', '']]) {
      const r = await runServer({ script: keysScript, args });
      assert.equal(r.code, 2, args.join(' '));
      assert.match(r.stderr, /^mp-server: --new-key needs a label\nusage: /);
      assert.equal(r.stdout, '');
    }
  });

  test('--new-key is only the first argument', async () => {
    const r = await runServer({ script: keysScript, args: ['--dev', '--new-key', 'phone'] });
    assert.equal(r.code, 2);
    assert.match(r.stderr, /^mp-server: --new-key must be the first argument\n/);
    assert.equal(r.stdout, '');
  });

  test("runNewKey's return value is the exit code: its own usage error 2 passes through with its own line; a non-number counts as 1", async () => {
    const usage = await runServer({ script: keysScript, args: ['--new-key', 'phone'], env: { FAKE_KEYS: 'usage' } });
    assert.equal(usage.code, 2);
    assert.equal(usage.stderr, 'keys: usage: --new-key <label> [--days N]\n', 'keys.mjs owns its usage errors; the server adds nothing');
    for (const mode of ['nothing', 'string']) {
      const r = await runServer({ script: keysScript, args: ['--new-key', 'phone'], env: { FAKE_KEYS: mode } });
      assert.equal(r.code, 1, mode);
    }
  });

  test('a throw prints one stderr line with the error name and exits 1, never the message', async () => {
    const r = await runServer({ script: keysScript, args: ['--new-key', 'phone'], env: { FAKE_KEYS: 'throw' } });
    assert.equal(r.code, 1);
    assert.equal(r.stderr, 'mp-server: --new-key failed (Error)\n');
    assert.doesNotMatch(r.stderr, /secret/);
  });
});
