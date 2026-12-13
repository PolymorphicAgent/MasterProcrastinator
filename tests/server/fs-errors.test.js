// File-system errors while a path is resolved (v1.1.5 item 2, tested in-process with `fs` patched). Only ENOENT, ENOTDIR,
// ENAMETOOLONG, ELOOP and EINVAL mean "not found" (404, no retry). Any other error from realpath or stat is retried once
// after 50 ms; if it fails again the answer is 503 with Retry-After: 1, a fixed body and Cache-Control: no-cache, and stderr
// gets one line, "mp-server: file read failed (<code>)", that never holds the path (Node's own messages do). The patched
// functions are the ones paths.mjs calls at call time: fs.realpath.native on Windows (it keeps the canonical case) and
// fs.promises.realpath elsewhere, and fs.promises.stat.
//
// The cases that read the file's bytes (readFile, opening a stream) belong to static.mjs (brief item 6) and are tested with it.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, before, describe, test } from 'node:test';
import { createMpServer } from '../../server/lib/create-server.mjs';
import { MEMORY_FILE_LIMIT } from '../../server/lib/static.mjs';

const WIN = process.platform === 'win32';

function get(port, rawPath, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: rawPath, method, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}

/** Make `fn(...)` fail with `fail(call number)` (an Error, or null for success) when `match(path)`; returns the call log. */
function patchRealpath(match, fail) {
  const calls = [];
  if (WIN) {
    const orig = fs.realpath.native;
    fs.realpath.native = (p, cb) => {
      if (!match(p)) return orig(p, cb);
      calls.push(p);
      const err = fail(calls.length);
      return err ? cb(err) : orig(p, cb);
    };
    return { calls, restore: () => { fs.realpath.native = orig; } };
  }
  const orig = fs.promises.realpath;
  fs.promises.realpath = async (p, ...rest) => {
    if (!match(String(p))) return orig(p, ...rest);
    calls.push(p);
    const err = fail(calls.length);
    if (err) throw err;
    return orig(p, ...rest);
  };
  return { calls, restore: () => { fs.promises.realpath = orig; } };
}

function patchStat(match, fail) {
  const calls = [];
  const orig = fs.promises.stat;
  fs.promises.stat = async (p, ...rest) => {
    if (!match(String(p))) return orig(p, ...rest);
    calls.push(p);
    const err = fail(calls.length);
    if (err) throw err;
    return orig(p, ...rest);
  };
  return { calls, restore: () => { fs.promises.stat = orig; } };
}

const errorWith = (code, message) => Object.assign(new Error(message ?? `${code}: something went wrong, ${SECRET_PATH}`), { code });
// What Node puts in an fs error's message: the path. It must never reach a client or the log.
const SECRET_PATH = 'C:\\secret-folder\\app.js';

describe('file-system errors while resolving a path', () => {
  let base;
  let server;
  let port;
  const restores = [];
  const originalConsoleError = console.error;
  let logged;

  before(async () => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-fserr-'));
    fs.mkdirSync(path.join(base, 'js'));
    fs.writeFileSync(path.join(base, 'index.html'), '<!doctype html><title>x</title>');
    fs.writeFileSync(path.join(base, 'js', 'app.js'), 'console.log(1);');
    ({ server } = createMpServer({ root: base, dev: false }));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
    assert.equal((await get(port, '/js/app.js')).status, 200, 'warm-up: the real root is found and kept');
  });
  after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(base, { recursive: true, force: true });
  });
  afterEach(() => {
    while (restores.length) restores.pop()();
    console.error = originalConsoleError;
  });

  const capture = () => {
    logged = [];
    console.error = (...args) => logged.push(args.map(String).join(' '));
  };
  const onAppJs = (p) => /app\.js$/.test(String(p));
  const patched = (patch) => {
    restores.push(patch.restore);
    return patch.calls;
  };

  for (const [name, patch] of [['realpath', patchRealpath], ['stat', patchStat]]) {
    test(`EBUSY once on ${name} is retried: 200, two calls, nothing logged`, async () => {
      capture();
      const calls = patched(patch(onAppJs, (n) => (n === 1 ? errorWith('EBUSY') : null)));
      const r = await get(port, '/js/app.js');
      assert.equal(r.status, 200);
      assert.equal(r.text, 'console.log(1);');
      assert.equal(calls.length, 2, 'the retry');
      assert.deepEqual(logged, []);
    });

    for (const code of ['EBUSY', 'EPERM', 'EACCES', 'EMFILE', 'EIO']) {
      test(`${code} on every ${name} call is 503 with Retry-After: 1 and one log line that names the code and not the path`, async () => {
        capture();
        const calls = patched(patch(onAppJs, () => errorWith(code)));
        const started = Date.now();
        const r = await get(port, '/js/app.js');
        assert.equal(r.status, 503);
        assert.equal(r.text, 'Service unavailable\n');
        assert.equal(r.headers['retry-after'], '1');
        assert.equal(r.headers['cache-control'], 'no-cache');
        assert.equal(r.headers['content-type'], 'text/plain; charset=utf-8');
        assert.equal(r.headers['x-content-type-options'], 'nosniff');
        assert.equal(calls.length, 2, 'one call and one retry, no more');
        assert.ok(Date.now() - started >= 45, 'the retry waits about 50 ms');
        assert.deepEqual(logged, [`mp-server: file read failed (${code})`]);
        assert.doesNotMatch(JSON.stringify([r, logged]), /secret-folder|app\.js/, 'the path is never echoed');
      });
    }

    for (const code of ['ENOENT', 'ENOTDIR', 'ENAMETOOLONG', 'ELOOP', 'EINVAL']) {
      test(`${code} on ${name} is a plain 404 after one call: no retry, nothing logged`, async () => {
        capture();
        const calls = patched(patch(onAppJs, () => errorWith(code)));
        const r = await get(port, '/js/app.js');
        assert.equal(r.status, 404);
        assert.equal(r.text, 'Not found\n');
        assert.equal(calls.length, 1);
        assert.deepEqual(logged, []);
      });
    }

    test(`a failing ${name} does not poison later requests, and HEAD gets the 503 without a body`, async () => {
      capture();
      const calls = patched(patch(onAppJs, () => errorWith('EBUSY')));
      const head = await get(port, '/js/app.js', 'HEAD');
      assert.equal(head.status, 503);
      assert.equal(head.text, '');
      assert.equal(head.headers['retry-after'], '1');
      assert.equal(calls.length, 2);
      while (restores.length) restores.pop()();
      assert.equal((await get(port, '/js/app.js')).status, 200);
      assert.equal((await get(port, '/js/missing.js')).status, 404);
    });
  }

  test('the same error twice in a row, in two requests, gives two 503s and two lines (each request has its own retry)', async () => {
    capture();
    patched(patchStat(onAppJs, () => errorWith('EBUSY')));
    assert.equal((await get(port, '/js/app.js')).status, 503);
    assert.equal((await get(port, '/js/app.js')).status, 503);
    assert.deepEqual(logged, ['mp-server: file read failed (EBUSY)', 'mp-server: file read failed (EBUSY)']);
  });

  test('a directory redirect resolves through the same checks: EBUSY every time on its stat is 503, once is a 301', async () => {
    capture();
    const isJsDir = (p) => /[\\/]js$/.test(String(p));
    const calls = patched(patchStat(isJsDir, (n) => (n === 1 ? errorWith('EBUSY') : null)));
    const r = await get(port, '/js');
    assert.equal(r.status, 301);
    assert.equal(r.headers.location, '/js/');
    assert.equal(calls.length, 2);
    while (restores.length) restores.pop()();
    patched(patchStat(isJsDir, () => errorWith('EPERM')));
    assert.equal((await get(port, '/js')).status, 503);
  });

  test('a request that the allowlist refuses never touches the file system, so no error can come from it', async () => {
    capture();
    const rp = patched(patchRealpath(() => true, () => errorWith('EBUSY')));
    const st = patched(patchStat(() => true, () => errorWith('EBUSY')));
    for (const p of ['/package.json', '/server/x', '/.git/HEAD', '/js/..%2f..%2fx', '/js/a:b', '/%zz']) {
      const r = await get(port, p);
      assert.ok([400, 404].includes(r.status), `${p} -> ${r.status}`);
    }
    assert.equal(rp.length + st.length, 0, 'not one file-system call');
    assert.deepEqual(logged, []);
  });

  test('the real root is looked up again after a failure (a failure is never kept)', async () => {
    const cold = createMpServer({ root: base, dev: false });
    await new Promise((resolve) => cold.server.listen(0, '127.0.0.1', resolve));
    const coldPort = cold.server.address().port;
    try {
      capture();
      const isRoot = (p) => path.resolve(String(p)).toLowerCase() === path.resolve(base).toLowerCase();
      // every try at the root fails: 503 now ...
      let patch = patchRealpath(isRoot, () => errorWith('EBUSY'));
      restores.push(patch.restore);
      assert.equal((await get(coldPort, '/js/app.js')).status, 503);
      assert.deepEqual(logged, ['mp-server: file read failed (EBUSY)']);
      while (restores.length) restores.pop()();
      // ... and a good one right after: the failure was not remembered
      assert.equal((await get(coldPort, '/js/app.js')).status, 200);
      // a root that is not there yet is not remembered either
      const later = path.join(base, '..', `mp-later-${process.pid}`);
      const late = createMpServer({ root: later, dev: false });
      await new Promise((resolve) => late.server.listen(0, '127.0.0.1', resolve));
      try {
        const r1 = await get(late.server.address().port, '/');
        assert.equal(r1.status, 500);
        assert.equal(r1.text, 'Internal server error\n', 'a fixed body, no reason');
        fs.mkdirSync(later);
        fs.writeFileSync(path.join(later, 'index.html'), 'now it exists');
        assert.equal((await get(late.server.address().port, '/')).text, 'now it exists');
      } finally {
        late.server.closeAllConnections();
        await new Promise((resolve) => late.server.close(resolve));
        fs.rmSync(later, { recursive: true, force: true });
      }
    } finally {
      cold.server.closeAllConnections();
      await new Promise((resolve) => cold.server.close(resolve));
    }
  });
});

// The cases that read a file's bytes (v1.1.5 brief item 6, static.mjs): fs.promises.readFile for a file kept in memory and
// fs.createReadStream for a streamed one. Same rule: a not-found code is a 404 after one call, anything else is retried once
// after 50 ms and then answered 503 with one log line that names the code and never the path. Every test gets a file of its
// own, because a file that was read once is served from memory afterwards.
describe('file-system errors while a file is read', () => {
  let base;
  let server;
  let port;
  let serial = 0;
  const originalConsoleError = console.error;
  const realReadFile = fs.promises.readFile;
  const realCreateReadStream = fs.createReadStream;
  let logged;
  const fresh = (bytes) => {
    const name = `rf-${++serial}.js`;
    fs.writeFileSync(path.join(base, 'js', name), bytes);
    return { name, url: `/js/${name}` };
  };
  before(async () => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-fserr-read-'));
    fs.mkdirSync(path.join(base, 'js'));
    fs.mkdirSync(path.join(base, 'img'));
    fs.writeFileSync(path.join(base, 'index.html'), '<!doctype html><title>x</title>');
    ({ server } = createMpServer({ root: base, dev: false }));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
  });
  after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(base, { recursive: true, force: true });
  });
  afterEach(() => {
    fs.promises.readFile = realReadFile;
    fs.createReadStream = realCreateReadStream;
    console.error = originalConsoleError;
  });
  const capture = () => {
    logged = [];
    console.error = (...args) => logged.push(args.map(String).join(' '));
  };
  const patchReadFile = (name, fail) => {
    const calls = [];
    fs.promises.readFile = async (p, ...rest) => {
      if (!String(p).endsWith(name)) return realReadFile(p, ...rest);
      calls.push(p);
      const err = fail(calls.length);
      if (err) throw err;
      return realReadFile(p, ...rest);
    };
    return calls;
  };
  /**
   * createReadStream whose stream really fails to open when fail(n) gives an error: it is made with an `fs` whose open()
   * reports that error, so it emits 'error' and never 'open', as a stream does when the operating system refuses the open.
   */
  const patchStream = (name, fail) => {
    const calls = [];
    fs.createReadStream = (p, ...rest) => {
      if (!String(p).endsWith(name)) return realCreateReadStream(p, ...rest);
      const err = fail(calls.length + 1);
      const stream = err
        ? realCreateReadStream(p, { fs: { open: (_p, _flags, _mode, cb) => process.nextTick(cb, err), close: (_fd, cb) => process.nextTick(cb), read: fs.read } })
        : realCreateReadStream(p, ...rest);
      calls.push(stream);
      return stream;
    };
    return calls;
  };
  const big = () => {
    const name = `big-${++serial}.bin`;
    fs.writeFileSync(path.join(base, 'img', name), Buffer.alloc(MEMORY_FILE_LIMIT + 1, 5));
    return { name, url: `/img/${name}` };
  };

  test('EBUSY once on readFile is retried: 200 with the bytes, two calls, nothing logged', async () => {
    capture();
    const f = fresh('let a = 1;');
    const calls = patchReadFile(f.name, (n) => (n === 1 ? errorWith('EBUSY') : null));
    const r = await get(port, f.url);
    assert.equal(r.status, 200);
    assert.equal(r.text, 'let a = 1;');
    assert.equal(calls.length, 2);
    assert.deepEqual(logged, []);
  });

  for (const code of ['EBUSY', 'EPERM', 'EMFILE', 'EIO']) {
    test(`${code} on every readFile call is 503 with Retry-After: 1 and one log line that names the code and not the path`, async () => {
      capture();
      const f = fresh('let a = 1;');
      const calls = patchReadFile(f.name, () => errorWith(code));
      const r = await get(port, f.url);
      assert.equal(r.status, 503);
      assert.equal(r.text, 'Service unavailable\n');
      assert.equal(r.headers['retry-after'], '1');
      assert.equal(r.headers['cache-control'], 'no-cache');
      assert.equal(r.headers.etag, undefined, 'a 503 is no file response');
      assert.equal(calls.length, 2, 'one call and one retry');
      assert.deepEqual(logged, [`mp-server: file read failed (${code})`]);
      assert.doesNotMatch(JSON.stringify([r, logged]), /secret-folder|rf-\d/, 'the path is never echoed');
      // nothing was kept: the next request, with fs healthy again, reads and serves the file
      fs.promises.readFile = realReadFile;
      assert.equal((await get(port, f.url)).status, 200);
    });
  }

  test('ENOENT, ENOTDIR, ENAMETOOLONG, ELOOP and EINVAL on readFile are a 404 after one call: no retry, nothing logged', async () => {
    for (const code of ['ENOENT', 'ENOTDIR', 'ENAMETOOLONG', 'ELOOP', 'EINVAL']) {
      capture();
      const f = fresh('let a = 1;');
      const calls = patchReadFile(f.name, () => errorWith(code));
      const r = await get(port, f.url);
      assert.equal(r.status, 404, code);
      assert.equal(r.text, 'Not found\n');
      assert.equal(r.headers['cache-control'], 'no-cache');
      assert.equal(calls.length, 1, code);
      assert.deepEqual(logged, [], code);
    }
  });

  test('HEAD of an in-memory file whose read fails is a 503 without a body', async () => {
    capture();
    const f = fresh('let a = 1;');
    patchReadFile(f.name, () => errorWith('EBUSY'));
    const r = await get(port, f.url, 'HEAD');
    assert.equal(r.status, 503);
    assert.equal(r.text, '');
  });

  test('a streamed file whose open fails once is retried: 200 with every byte, two streams, nothing logged', async () => {
    capture();
    const f = big();
    const calls = patchStream(f.name, (n) => (n === 1 ? errorWith('EBUSY') : null));
    const r = await get(port, f.url);
    assert.equal(r.status, 200);
    assert.equal(r.text.length, MEMORY_FILE_LIMIT + 1);
    assert.equal(calls.length, 2);
    assert.ok(calls[0].destroyed, 'the failed stream is destroyed');
    assert.deepEqual(logged, []);
  });

  for (const code of ['EBUSY', 'EPERM']) {
    test(`a streamed file whose open fails twice (${code}) is 503 with Retry-After: 1 and one log line that names the code`, async () => {
      capture();
      const f = big();
      const calls = patchStream(f.name, () => errorWith(code));
      const r = await get(port, f.url);
      assert.equal(r.status, 503);
      assert.equal(r.text, 'Service unavailable\n');
      assert.equal(r.headers['retry-after'], '1');
      assert.equal(r.headers['cache-control'], 'no-cache');
      assert.equal(calls.length, 2);
      assert.ok(calls.every((s) => s.destroyed), 'both streams are closed');
      assert.deepEqual(logged, [`mp-server: file read failed (${code})`]);
      assert.doesNotMatch(JSON.stringify([r, logged]), /secret-folder|big-\d/);
      fs.createReadStream = realCreateReadStream;
      assert.equal((await get(port, f.url, 'HEAD')).status, 200);
    });
  }

  test('a streamed file that is gone when it is opened is a 404 after one try', async () => {
    capture();
    const f = big();
    const calls = patchStream(f.name, () => errorWith('ENOENT'));
    const r = await get(port, f.url);
    assert.equal(r.status, 404);
    assert.equal(calls.length, 1);
    assert.deepEqual(logged, []);
  });
});
