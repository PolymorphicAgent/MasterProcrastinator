// Shutdown (v1.1.5, brief item 10): server/lib/lifecycle.mjs in-process with a fake exit, a fake signal source, fake streams
// and short deadlines (the order: stop accepting, drain, every close() even after one throws, the line, the exit code, the
// deadline, a second signal ignored); and a real SIGTERM to a child on POSIX only. `child.kill()` on Windows terminates the
// process without running its handlers, so that test is skipped there: the real check is the container log at CP-1 (v1.1.6).

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { DEADLINE_MS, DRAIN_MS, installShutdown } from '../../server/lib/lifecycle.mjs';
import { copyServer, runServer, startServer } from '../helpers/mpserver.js';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A real http server on a free port whose /hold responses stay open until released. */
async function makeServer() {
  const held = [];
  const server = http.createServer((req, res) => {
    if (req.url === '/hold') held.push(res);
    else res.end('ok');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, held, port: server.address().port, release: () => held.splice(0).forEach((res) => res.end('done')) };
}

/** The fakes lifecycle.mjs takes, all writing into one ordered list of events. */
function makeFakes() {
  const events = [];
  const signals = new EventEmitter();
  const stream = (name) => ({
    write(chunk, cb) {
      events.push(`${name}:${String(chunk).replace(/\n$/, '')}`);
      cb?.();
      return true;
    },
  });
  const exits = [];
  const exit = (code) => {
    exits.push(code);
    events.push(`exit:${code}`);
  };
  return { events, signals, exits, exit, stdout: stream('stdout'), stderr: stream('stderr') };
}

const install = (server, f, options = {}) =>
  installShutdown({ server, exit: f.exit, signals: f.signals, stdout: f.stdout, stderr: f.stderr, drainMs: 2000, deadlineMs: 5000, ...options });

/** A raw keep-alive connection that has finished one request and sits idle. */
async function idleConnection(port) {
  const sock = net.connect(port, '127.0.0.1');
  const closed = new Promise((resolve) => sock.on('close', resolve));
  sock.on('error', () => {});
  await new Promise((resolve) => sock.on('connect', resolve));
  const reply = new Promise((resolve) => sock.once('data', resolve));
  sock.write('GET /fast HTTP/1.1\r\nHost: x\r\n\r\n');
  await reply;
  return { sock, closed };
}

/** A request whose response is held open. Resolves { status, body } when it completes, { cut: true } if the connection is cut. */
function holdRequest(port) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/hold', agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }));
      res.on('error', () => resolve({ cut: true }));
    });
    req.on('error', () => resolve({ cut: true }));
    req.end();
  });
}

const connectResult = (port) =>
  new Promise((resolve) => {
    const sock = net.connect(port, '127.0.0.1');
    sock.on('connect', () => {
      sock.destroy();
      resolve('connected');
    });
    sock.on('error', (err) => resolve(err.code));
  });

describe('the defaults and the signal handlers', () => {
  test('a 5 s drain and an 8 s deadline (compose gives the container 10 s)', () => {
    assert.equal(DRAIN_MS, 5000);
    assert.equal(DEADLINE_MS, 8000);
    assert.ok(DEADLINE_MS < 10_000);
  });

  test('installing adds one handler each for SIGTERM and SIGINT to the signal source (not to the process, when another is given); dispose() removes them', async () => {
    const processBefore = [process.listenerCount('SIGTERM'), process.listenerCount('SIGINT')];
    const { server } = await makeServer();
    const f = makeFakes();
    const sd = install(server, f);
    assert.deepEqual([process.listenerCount('SIGTERM'), process.listenerCount('SIGINT')], processBefore);
    assert.equal(f.signals.listenerCount('SIGTERM'), 1);
    assert.equal(f.signals.listenerCount('SIGINT'), 1);
    assert.equal(sd.done, null, 'nothing started');
    sd.dispose();
    assert.equal(f.signals.listenerCount('SIGTERM'), 0);
    assert.equal(f.signals.listenerCount('SIGINT'), 0);
    await new Promise((resolve) => server.close(resolve));
    assert.deepEqual(f.events, [], 'nothing was printed or exited');
  });
});

describe('the order of a shutdown', () => {
  test('stop accepting, close idle connections at once, let an open response finish, then every close() in order, the line, exit 0', async () => {
    const { server, port, release } = await makeServer();
    const f = makeFakes();
    const sd = install(server, f, {
      closers: [
        async () => {
          f.events.push('close:a:start');
          await delay(80);
          f.events.push('close:a:end');
        },
        () => f.events.push('close:b'),
      ],
    });
    const idle = await idleConnection(port);
    const inflight = holdRequest(port).then((r) => {
      f.events.push(`response:${r.status ?? 'cut'}`);
      return r;
    });
    await delay(100); // the held request has reached the server
    server.on('close', () => f.events.push('server-closed'));

    f.signals.emit('SIGTERM');
    await delay(150);
    assert.equal(await connectResult(port), 'ECONNREFUSED', 'no longer accepting');
    await Promise.race([idle.closed, delay(1500).then(() => assert.fail('the idle connection was not closed'))]);
    assert.deepEqual(f.events.filter((e) => /^(close|stdout|exit|server-closed)/.test(e)), [], 'draining: nothing after the drain has run yet');
    assert.equal(sd.done !== null, true);

    release(); // the open response completes
    assert.deepEqual(await inflight, { status: 200, body: 'done' }, 'the open response was allowed to finish');
    await sd.done;
    // the client's own view of the response races the server's events, so only its place before the line is pinned
    assert.deepEqual(f.events.filter((e) => !e.startsWith('response')), ['server-closed', 'close:a:start', 'close:a:end', 'close:b', 'stdout:mp-server: stopped', 'exit:0']);
    assert.ok(f.events.indexOf('response:200') >= 0 && f.events.indexOf('response:200') < f.events.indexOf('stdout:mp-server: stopped'));
    assert.deepEqual(f.exits, [0]);
  });

  test('a response that outlives the drain is cut, and the shutdown goes on (drainMs 150, exit 0)', async () => {
    const { server, port } = await makeServer();
    const f = makeFakes();
    const sd = install(server, f, { drainMs: 150, closers: [() => f.events.push('close:a')] });
    const inflight = holdRequest(port);
    await delay(80);
    const started = Date.now();
    f.signals.emit('SIGINT');
    await sd.done;
    assert.ok(Date.now() - started >= 120, 'it waited for the drain first');
    assert.deepEqual(await inflight, { cut: true });
    assert.deepEqual(f.events, ['close:a', 'stdout:mp-server: stopped', 'exit:0']);
  });

  test('no connections at all: it finishes at once', async () => {
    const { server } = await makeServer();
    const f = makeFakes();
    const sd = install(server, f, { closers: [() => f.events.push('close:a')] });
    f.signals.emit('SIGTERM');
    await sd.done;
    assert.deepEqual(f.events, ['close:a', 'stdout:mp-server: stopped', 'exit:0']);
  });

  test('a server that was never listening is no obstacle', async () => {
    const f = makeFakes();
    const sd = install(http.createServer(), f, { closers: [() => f.events.push('close:a')] });
    f.signals.emit('SIGTERM');
    await sd.done;
    assert.deepEqual(f.events, ['close:a', 'stdout:mp-server: stopped', 'exit:0']);
  });

  test('the closers are read at shutdown time when given as a function', async () => {
    const { server } = await makeServer();
    const f = makeFakes();
    const list = [];
    const sd = install(server, f, { closers: () => list });
    list.push(() => f.events.push('close:late-added'));
    f.signals.emit('SIGTERM');
    await sd.done;
    assert.deepEqual(f.events, ['close:late-added', 'stdout:mp-server: stopped', 'exit:0']);
  });
});

describe('a close() that fails', () => {
  test('a throw, a rejection and a non-error throw: every other close() still runs, one stderr line each (the name, never the message), the line, exit 1', async () => {
    const { server } = await makeServer();
    const f = makeFakes();
    const sd = install(server, f, {
      closers: [
        () => f.events.push('close:a'),
        () => {
          throw Object.assign(new Error('failed to flush /secret/keys.json'), { code: 'EIO' });
        },
        async () => {
          f.events.push('close:c');
          throw new TypeError('rejected with /secret/path');
        },
        () => {
          throw 'a string';
        },
        () => f.events.push('close:e'),
      ],
    });
    f.signals.emit('SIGTERM');
    await sd.done;
    assert.deepEqual(f.events, [
      'close:a',
      'stderr:mp-server: module close failed (EIO)',
      'close:c',
      'stderr:mp-server: module close failed (TypeError)',
      'stderr:mp-server: module close failed (unknown)',
      'close:e',
      'stdout:mp-server: stopped',
      'exit:1',
    ]);
    assert.doesNotMatch(f.events.join('\n'), /secret/);
  });

  test('a close() that returns a promise is awaited before the next starts and before the line', async () => {
    const { server } = await makeServer();
    const f = makeFakes();
    const sd = install(server, f, {
      closers: [
        () => delay(120).then(() => f.events.push('close:slow:done')),
        () => f.events.push('close:next'),
      ],
    });
    f.signals.emit('SIGTERM');
    await sd.done;
    assert.deepEqual(f.events, ['close:slow:done', 'close:next', 'stdout:mp-server: stopped', 'exit:0']);
  });
});

describe('the deadline', () => {
  test('a close() that never settles: past the deadline, "mp-server: stopped (deadline)" and exit 1, never the plain line', async () => {
    const { server } = await makeServer();
    const f = makeFakes();
    const started = Date.now();
    const sd = install(server, f, {
      deadlineMs: 200,
      closers: [() => new Promise(() => {}), () => f.events.push('close:after-the-hang')],
    });
    f.signals.emit('SIGTERM');
    await sd.done;
    assert.ok(Date.now() - started >= 180);
    assert.deepEqual(f.events, ['stdout:mp-server: stopped (deadline)', 'exit:1']);
    await delay(100);
    assert.deepEqual(f.events, ['stdout:mp-server: stopped (deadline)', 'exit:1'], 'nothing else happens after it');
  });

  test('a drain that outlasts the deadline hits the deadline too (drainMs 5000, deadlineMs 200, an open response)', async () => {
    const { server, port } = await makeServer();
    const f = makeFakes();
    const sd = install(server, f, { drainMs: 5000, deadlineMs: 200, closers: [() => f.events.push('close:a')] });
    const inflight = holdRequest(port);
    await delay(80);
    f.signals.emit('SIGTERM');
    await sd.done;
    assert.deepEqual(f.events, ['stdout:mp-server: stopped (deadline)', 'exit:1']);
    server.closeAllConnections();
    await inflight;
  });

  test('finishing in time cancels the deadline: no second line, no second exit', async () => {
    const { server } = await makeServer();
    const f = makeFakes();
    const sd = install(server, f, { deadlineMs: 250 });
    f.signals.emit('SIGTERM');
    await sd.done;
    await delay(400);
    assert.deepEqual(f.events, ['stdout:mp-server: stopped', 'exit:0']);
  });
});

describe('a second signal', () => {
  test('is ignored: the closers run once, one line, one exit (SIGTERM then SIGINT, then another SIGTERM later)', async () => {
    const { server, port, release } = await makeServer();
    const f = makeFakes();
    const sd = install(server, f, { closers: [async () => { await delay(50); f.events.push('close:a'); }] });
    const inflight = holdRequest(port);
    await delay(80);
    f.signals.emit('SIGTERM');
    f.signals.emit('SIGINT');
    await delay(50);
    f.signals.emit('SIGTERM');
    release();
    await inflight;
    await sd.done;
    f.signals.emit('SIGTERM');
    await delay(100);
    assert.deepEqual(f.events, ['close:a', 'stdout:mp-server: stopped', 'exit:0']);
    assert.deepEqual(f.exits, [0]);
  });

  test('shutdown() called directly is the same single run', async () => {
    const { server } = await makeServer();
    const f = makeFakes();
    const sd = install(server, f, { closers: [() => f.events.push('close:a')] });
    const first = sd.shutdown();
    assert.equal(sd.shutdown(), first);
    f.signals.emit('SIGTERM');
    await first;
    assert.deepEqual(f.events, ['close:a', 'stdout:mp-server: stopped', 'exit:0']);
  });
});

describe('mp-server.mjs wires the shutdown (every platform: the signal is raised inside the child with process.emit)', () => {
  // The wrapper imports the real mp-server.mjs of the copy and, once its url: line is printed, emits SIGTERM or SIGINT on the
  // process, so the handlers that mp-server.mjs installed run exactly as they would for a signal from outside.
  const WRAPPER = `
    const [, , target, signal] = process.argv;
    process.argv = [process.argv[0], target, '--port', '0'];
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = (chunk, ...rest) => {
      const r = write(chunk, ...rest);
      if (String(chunk).startsWith('url: ')) setTimeout(() => process.emit(signal, signal), 100);
      return r;
    };
    const { pathToFileURL } = await import('node:url');
    await import(pathToFileURL(target).href);
  `;
  const REMINDERS = `
    import fs from 'node:fs';
    export async function mountReminders(env) {
      return {
        state: 'on',
        handler: (req, res) => res.end('x'),
        close: async () => { fs.appendFileSync(env.FAKE_MARK, 'close\\n'); if (env.FAKE_CLOSE === 'throw') throw new Error('close failed for /secret'); },
      };
    }
  `;
  let base;
  let script;
  let wrapper;
  before(() => {
    base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'mp-wire-')));
    script = copyServer(path.join(base, 'app'), { extra: { 'server/routes/reminders.mjs': REMINDERS } });
    wrapper = path.join(base, 'wrapper.mjs');
    fs.writeFileSync(wrapper, WRAPPER);
  });
  after(() => fs.rmSync(base, { recursive: true, force: true }));

  const run = (signal, env) =>
    runServer({ script: wrapper, args: [script, signal], env: { FAKE_MARK: path.join(base, `mark-${signal}-${env?.FAKE_CLOSE ?? 'ok'}.txt`), ...env }, timeout: 30_000 });

  for (const signal of ['SIGTERM', 'SIGINT']) {
    test(`${signal}: the module's close() runs, then "mp-server: stopped" is the last stdout line, exit 0`, async () => {
      const r = await run(signal);
      assert.equal(r.code, 0, r.stderr);
      assert.match(r.stdout, /^url: .*\r?\nmp-server: stopped\r?\n$/m, 'the stopped line comes right after the start lines, and is the last');
      assert.equal(r.stderr, '');
      assert.equal(fs.readFileSync(path.join(base, `mark-${signal}-ok.txt`), 'utf8'), 'close\n');
    });
  }

  test('a close() that throws: one stderr line with the name, the stopped line anyway, exit 1', async () => {
    const r = await run('SIGTERM', { FAKE_CLOSE: 'throw' });
    assert.equal(r.code, 1);
    assert.equal(r.stderr, 'mp-server: module close failed (Error)\n');
    assert.match(r.stdout, /mp-server: stopped\r?\n$/);
  });
});

describe('a real SIGTERM and SIGINT to a child (POSIX only)', () => {
  const REMINDERS = `
    import fs from 'node:fs';
    export async function mountReminders(env) {
      return { state: 'on', handler: (req, res) => res.end('x'), close: async () => { fs.appendFileSync(env.FAKE_MARK, 'close\\n'); } };
    }
  `;
  let base;
  let script;
  before(() => {
    base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'mp-down-')));
    script = copyServer(path.join(base, 'app'), { extra: { 'server/routes/reminders.mjs': REMINDERS } });
  });
  after(() => fs.rmSync(base, { recursive: true, force: true }));

  for (const signal of ['SIGTERM', 'SIGINT']) {
    test(`${signal}: the module's close() runs, then "mp-server: stopped" on stdout, then exit 0`, { skip: process.platform === 'win32' && "child.kill() on Windows terminates the process without running its handlers (the real check is the container log at CP-1)" }, async () => {
      const mark = path.join(base, `mark-${signal}.txt`);
      const srv = await startServer({ script, env: { FAKE_MARK: mark } });
      const exited = new Promise((resolve) => srv.child.once('exit', (code, sig) => resolve({ code, sig })));
      srv.child.kill(signal);
      assert.deepEqual(await exited, { code: 0, sig: null });
      assert.match(srv.output(), /mp-server: stopped\r?\n$/);
      assert.equal(fs.readFileSync(mark, 'utf8'), 'close\n');
      assert.equal(srv.stderr(), '');
    });
  }
});
