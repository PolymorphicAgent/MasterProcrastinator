// The Content-Security-Policy of mp-server (roadmap §3, v1.1.1 item 6): classic documents get exactly the classic policy,
// in dev and in production; next.html documents get the new app's policy; /__dev/ref/ copies get none. The expected
// strings are spelled out here on purpose: the test must not follow a mistake in server/lib/headers.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { createMpServer } from '../../server/lib/create-server.mjs';
import { request, runServer, startServer } from '../helpers/mpserver.js';
import { CLASSIC_URL, classicUrl } from '../helpers/urls.js';

const CLASSIC =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
const NEWAPP = `${CLASSIC}; worker-src 'self'; manifest-src 'self'; require-trusted-types-for 'script'; trusted-types mp-md mp-sw`;
const CSP = 'content-security-policy';

for (const dev of [true, false]) {
  describe(`the CSP on this checkout, ${dev ? 'dev' : 'production'} mode`, () => {
    let srv;
    before(async () => {
      srv = await startServer({ dev });
    });
    after(() => srv.stop());

    test('classic documents get exactly the classic CSP, whichever way they are asked for', async () => {
      for (const p of [CLASSIC_URL, classicUrl('index.html'), classicUrl('index.html?v=1.0'), `${CLASSIC_URL}?x=1`]) {
        const r = await request(srv, p);
        assert.equal(r.status, 200, p);
        assert.equal(r.headers[CSP], CLASSIC, p);
      }
      const head = await request(srv, CLASSIC_URL, { method: 'HEAD' });
      assert.equal(head.headers[CSP], CLASSIC, 'HEAD');
    });

    test('next.html gets exactly the new-app CSP (v1.3.1), GET and HEAD, whichever way it is asked for', async () => {
      for (const p of ['/next.html', '/next.html?x=1']) {
        const r = await request(srv, p);
        assert.equal(r.status, 200, p);
        assert.equal(r.headers[CSP], NEWAPP, p);
      }
      const head = await request(srv, '/next.html', { method: 'HEAD' });
      assert.equal(head.status, 200);
      assert.equal(head.headers[CSP], NEWAPP, 'HEAD');
    });

    test('files that are not documents carry no CSP (it is a document header)', async () => {
      for (const p of [
        classicUrl('js/app.js'),
        classicUrl('css/styles.css'),
        classicUrl('ABOUT.md'),
        '/vendor/three/0.149.0/build/three.min.js',
        '/vendor/fonts/2026-12-05/fonts.css',
        '/vendor/@fontsource/share-tech-mono/5.3.0/files/share-tech-mono-latin-400-normal.woff2',
      ]) {
        const r = await request(srv, p);
        assert.equal(r.status, 200, p);
        assert.equal(r.headers[CSP], undefined, p);
      }
      assert.equal((await request(srv, '/no-such-file')).headers[CSP], undefined, 'an error page');
    });
  });
}

// The kind comes from the file's path (cspKindFor matches (^|/)(next|real)\.html$), wherever the file sits: the cases under src/
// (which the allowlist serves at any depth) pin that. Since v1.3.1 next.html is on the allowlist at the root, so the root-level
// spellings are real server cases too (changed on purpose in v1.3.1: v1.1.5's test said they were 404 until then).
describe('the CSP on a --root folder with new-app documents at the root and under src/', () => {
  let base;
  let dev;
  let prod;
  before(async () => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-csp-'));
    fs.mkdirSync(path.join(base, 'src', 'sub'), { recursive: true });
    fs.writeFileSync(path.join(base, 'index.html'), '<!doctype html><title>x</title>');
    fs.writeFileSync(path.join(base, 'next.html'), '<!doctype html><title>x</title>');
    fs.mkdirSync(path.join(base, 'sub'));
    for (const f of ['sub/next.html', 'xnext.html', 'next.html.bak']) fs.writeFileSync(path.join(base, ...f.split('/')), '<!doctype html><title>x</title>');
    for (const f of ['next.html', 'sub/next.html', 'sub/index.html', 'next.html.bak', 'xnext.html', 'plain.html', 'real.html']) {
      fs.writeFileSync(path.join(base, 'src', ...f.split('/')), '<!doctype html><title>x</title>');
    }
    // A link inside an allowed folder to a folder that holds a next.html.
    fs.symlinkSync(path.join(base, 'src', 'sub'), path.join(base, 'src', 'dirlink'), process.platform === 'win32' ? 'junction' : 'dir');
    dev = await startServer({ dev: true, root: base });
    prod = await startServer({ dev: false, root: base });
  });
  after(async () => {
    await dev.stop();
    await prod.stop();
    fs.rmSync(base, { recursive: true, force: true });
  });

  test('next.html documents get the new-app CSP, everything else html the classic one, in both modes', async () => {
    for (const srv of [dev, prod]) {
      const mode = srv === dev ? 'dev' : 'production';
      for (const p of ['/next.html', '/next.html?v=1', '/src/next.html', '/src/sub/next.html', '/src/next.html?v=1', '/src/dirlink/next.html', '/src/real.html']) {
        assert.equal((await request(srv, p)).headers[CSP], NEWAPP, `${mode} ${p}`);
      }
      for (const p of ['/', '/index.html', '/src/sub/', '/src/sub/index.html', '/src/dirlink/', '/src/xnext.html', '/src/plain.html']) {
        assert.equal((await request(srv, p)).headers[CSP], CLASSIC, `${mode} ${p}`);
      }
      // next.html.bak is not a document (an unknown extension): no CSP header at all.
      const bak = await request(srv, '/src/next.html.bak');
      assert.equal(bak.status, 200);
      assert.equal(bak.headers[CSP], undefined, `${mode} /src/next.html.bak`);
    }
  });

  test('at the root only next.html is served: the other spellings are outside the allowlist (404), in both modes', async () => {
    for (const srv of [dev, prod]) {
      for (const p of ['/sub/next.html', '/sub/', '/xnext.html', '/next.html.bak']) {
        assert.equal((await request(srv, p)).status, 404, `${srv === dev ? 'dev' : 'production'} ${p}`);
      }
    }
  });
});

describe('the CSP kind comes from the real path of the served file, not from how it was asked for', () => {
  const html = '<!doctype html><title>x</title>';
  let base;
  let server;
  let srv;
  const kind = (p) => request(srv, p).then((r) => ({ status: r.status, csp: r.headers[CSP] }));
  // Patch the call paths.mjs makes (fs.realpath.native on Windows, fs.promises.realpath elsewhere): a request for
  // src/as-next.html resolves to src/real/next.html, and src/next.html to src/real/plain.html, the way a file symlink would.
  const win = process.platform === 'win32';
  let restore = () => {};
  const remap = (p, real) => {
    const name = path.basename(p);
    const dir = path.dirname(p);
    if (path.basename(dir).toLowerCase() === 'src' && name === 'as-next.html') return path.join(dir, 'real', 'next.html');
    if (path.basename(dir).toLowerCase() === 'src' && name === 'next.html') return path.join(dir, 'real', 'plain.html');
    return real;
  };

  before(async () => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-csp-real-'));
    fs.mkdirSync(path.join(base, 'src', 'real'), { recursive: true });
    fs.writeFileSync(path.join(base, 'index.html'), html);
    fs.writeFileSync(path.join(base, 'src', 'real', 'next.html'), html);
    fs.writeFileSync(path.join(base, 'src', 'real', 'plain.html'), html);
    // as-next.html and next.html exist as names for the first allowlist check and for stat; the patch decides where they lead.
    fs.writeFileSync(path.join(base, 'src', 'as-next.html'), html);
    fs.writeFileSync(path.join(base, 'src', 'next.html'), html);
    ({ server } = createMpServer({ root: base, dev: false }));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    srv = { port: server.address().port };
    if (win) {
      const orig = fs.realpath.native;
      fs.realpath.native = (p, cb) => orig(p, (err, real) => cb(err, err ? real : remap(p, real)));
      restore = () => { fs.realpath.native = orig; };
    } else {
      const orig = fs.promises.realpath;
      fs.promises.realpath = async (p, ...rest) => remap(p, await orig(p, ...rest));
      restore = () => { fs.promises.realpath = orig; };
    }
  });
  after(async () => {
    restore();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(base, { recursive: true, force: true });
  });

  test('a name that is not next.html but leads to one gets the new-app CSP; next.html leading to another file gets the classic one', async () => {
    assert.deepEqual(await kind('/src/as-next.html'), { status: 200, csp: NEWAPP });
    assert.deepEqual(await kind('/src/next.html'), { status: 200, csp: CLASSIC });
    assert.deepEqual(await kind('/src/real/next.html'), { status: 200, csp: NEWAPP });
  });
});

describe('a /__dev/ref/ copy has no CSP', () => {
  let srv;
  before(async () => {
    srv = await startServer({ dev: true });
  });
  after(() => srv.stop());

  test('the live1.0 document and its files are served without one, while classic at the root has one', async () => {
    for (const p of ['/__dev/ref/live1.0/', '/__dev/ref/live1.0/index.html', '/__dev/ref/live1.0/js/app.js']) {
      const r = await request(srv, p);
      assert.equal(r.status, 200, p);
      assert.equal(r.headers[CSP], undefined, p);
    }
    assert.equal((await request(srv, CLASSIC_URL)).headers[CSP], CLASSIC);
  });
});

// CSP_MODE (v1.1.5 brief item 7): the emergency switch. Unset or empty or "enforce": the enforced header. "report-only": the
// same policy string, per document kind, in Content-Security-Policy-Report-Only and no enforced header. Anything else
// refuses to start. It applies in dev too, so it is testable here.
const REPORT_ONLY = 'content-security-policy-report-only';
describe('CSP_MODE', () => {
  let base;
  before(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-cspmode-'));
    fs.mkdirSync(path.join(base, 'src'), { recursive: true });
    fs.writeFileSync(path.join(base, 'index.html'), '<!doctype html><title>x</title>');
    fs.writeFileSync(path.join(base, 'src', 'next.html'), '<!doctype html><title>x</title>');
    fs.writeFileSync(path.join(base, 'next.html'), '<!doctype html><title>x</title>');
    fs.writeFileSync(path.join(base, 'src', 'app.js'), 'let a;');
  });
  after(() => fs.rmSync(base, { recursive: true, force: true }));

  for (const dev of [false, true]) {
    const mode = dev ? 'dev' : 'production';
    test(`report-only (${mode}): the same policy per document kind in the Report-Only header, no enforced header, no report-uri`, async () => {
      const srv = await startServer({ dev, root: base, env: { CSP_MODE: 'report-only' } });
      try {
        for (const [p, policy] of [['/', CLASSIC], ['/index.html', CLASSIC], ['/src/next.html', NEWAPP], ['/next.html', NEWAPP]]) {
          for (const method of ['GET', 'HEAD']) {
            const r = await request(srv, p, { method });
            assert.equal(r.status, 200, p);
            assert.equal(r.headers[REPORT_ONLY], policy, `${p} ${method}`);
            assert.equal(r.headers[CSP], undefined, `${p} ${method}: no enforced header`);
          }
        }
        assert.doesNotMatch(NEWAPP, /report-uri|report-to/);
        // a 304 keeps the header the browser will merge in; other files and errors still have none
        const first = await request(srv, '/index.html');
        const cond = await request(srv, '/index.html', { headers: { 'If-None-Match': first.headers.etag } });
        assert.equal(cond.status, 304);
        assert.equal(cond.headers[REPORT_ONLY], CLASSIC);
        assert.equal(cond.headers[CSP], undefined);
        for (const p of ['/src/app.js', '/nope']) {
          const r = await request(srv, p);
          assert.equal(r.headers[REPORT_ONLY], undefined, p);
          assert.equal(r.headers[CSP], undefined, p);
        }
      } finally {
        await srv.stop();
      }
    });

    for (const value of ['enforce', '']) {
      test(`CSP_MODE=${JSON.stringify(value)} (${mode}) is the enforced header, and exit 2 is not what happens`, async () => {
        const srv = await startServer({ dev, root: base, env: { CSP_MODE: value } });
        try {
          const r = await request(srv, '/');
          assert.equal(r.status, 200);
          assert.equal(r.headers[CSP], CLASSIC);
          assert.equal(r.headers[REPORT_ONLY], undefined);
          assert.equal((await request(srv, '/src/next.html')).headers[CSP], NEWAPP);
          assert.equal((await request(srv, '/next.html')).headers[CSP], NEWAPP);
        } finally {
          await srv.stop();
        }
      });
    }
  }

  test('a /__dev/ref/ copy has no CSP in report-only mode either', async () => {
    const srv = await startServer({ dev: true, env: { CSP_MODE: 'report-only' } });
    try {
      const ref = await request(srv, '/__dev/ref/live1.0/');
      assert.equal(ref.status, 200);
      assert.equal(ref.headers[REPORT_ONLY], undefined);
      assert.equal(ref.headers[CSP], undefined);
    } finally {
      await srv.stop();
    }
  });

  test('an inherited CSP_MODE of the parent never reaches a test server (childEnv strips it)', async () => {
    const saved = process.env.CSP_MODE;
    process.env.CSP_MODE = 'report-only';
    let srv;
    try {
      srv = await startServer({ root: base });
      const r = await request(srv, '/');
      assert.equal(r.headers[CSP], CLASSIC);
      assert.equal(r.headers[REPORT_ONLY], undefined);
    } finally {
      if (saved === undefined) delete process.env.CSP_MODE;
      else process.env.CSP_MODE = saved;
      await srv?.stop();
    }
  });

  test('any other non-empty value refuses to start: exit 2, nothing listening, the valid values named', async () => {
    for (const dev of [false, true]) {
      for (const value of ['report', 'Report-Only', 'off', ' report-only', '0']) {
        const r = await runServer({ args: [...(dev ? ['--dev'] : []), '--port', '0', '--root', base], env: { CSP_MODE: value } });
        assert.equal(r.code, 2, JSON.stringify(value));
        assert.equal(r.stdout, '', 'no start line');
        assert.match(r.stderr, /^mp-server: invalid CSP_MODE /);
        assert.match(r.stderr, /enforce/);
        assert.match(r.stderr, /report-only/);
      }
    }
  });

  test('createMpServer: cspMode "report-only", "enforce", "" and undefined work; anything else throws, naming the valid values', async () => {
    for (const cspMode of ['report-only', 'enforce', '', undefined]) {
      const { server } = createMpServer({ root: base, dev: false, cspMode });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      try {
        const r = await request({ port: server.address().port }, '/');
        const [present, absent] = cspMode === 'report-only' ? [REPORT_ONLY, CSP] : [CSP, REPORT_ONLY];
        assert.equal(r.headers[present], CLASSIC, `cspMode ${JSON.stringify(cspMode)}`);
        assert.equal(r.headers[absent], undefined);
      } finally {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
      }
    }
    for (const cspMode of ['nope', 'REPORT-ONLY', 'report-only ', 0, false]) {
      assert.throws(() => createMpServer({ root: base, dev: false, cspMode }), /CSP_MODE.*enforce.*report-only/, String(cspMode));
    }
  });
});
