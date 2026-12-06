// The Content-Security-Policy of mp-server (roadmap §3, v1.1.1 item 6): classic documents get exactly the classic policy,
// in dev and in production; next.html documents get the new app's policy; /__dev/ref/ copies get none. The expected
// strings are spelled out here on purpose: the test must not follow a mistake in server/lib/headers.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { createMpServer } from '../../server/lib/create-server.mjs';
import { request, startServer } from '../helpers/mpserver.js';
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

// next.html is not on the allowlist until v1.3.1 adds it, so the new-app cases live under js/ (the allowlist serves anything
// under it). The kind comes from the file's path (cspKindFor matches (^|/)next\.html$), wherever the file sits.
// PIN (v1.3.1): the root-level spellings these replace (/next.html, /sub/next.html, /sub/, /xnext.html, /next.html.bak) are
// 404 until v1.3.1 adds next.html to the allowlist; v1.3.1 restores them as server-level cases.
describe('the CSP on a --root folder with new-app documents under js/', () => {
  let base;
  let dev;
  let prod;
  before(async () => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-csp-'));
    fs.mkdirSync(path.join(base, 'js', 'sub'), { recursive: true });
    fs.writeFileSync(path.join(base, 'index.html'), '<!doctype html><title>x</title>');
    for (const f of ['next.html', 'sub/next.html', 'sub/index.html', 'next.html.bak', 'xnext.html', 'plain.html']) {
      fs.writeFileSync(path.join(base, 'js', ...f.split('/')), '<!doctype html><title>x</title>');
    }
    // A link inside an allowed folder to a folder that holds a next.html.
    fs.symlinkSync(path.join(base, 'js', 'sub'), path.join(base, 'js', 'dirlink'), process.platform === 'win32' ? 'junction' : 'dir');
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
      for (const p of ['/js/next.html', '/js/sub/next.html', '/js/next.html?v=1', '/js/dirlink/next.html']) {
        assert.equal((await request(srv, p)).headers[CSP], NEWAPP, `${mode} ${p}`);
      }
      for (const p of ['/', '/index.html', '/js/sub/', '/js/sub/index.html', '/js/dirlink/', '/js/xnext.html', '/js/plain.html']) {
        assert.equal((await request(srv, p)).headers[CSP], CLASSIC, `${mode} ${p}`);
      }
      // next.html.bak is not a document (an unknown extension): no CSP header at all.
      const bak = await request(srv, '/js/next.html.bak');
      assert.equal(bak.status, 200);
      assert.equal(bak.headers[CSP], undefined, `${mode} /js/next.html.bak`);
    }
  });

  test('the root-level spellings are 404 until v1.3.1 puts next.html on the allowlist', async () => {
    for (const srv of [dev, prod]) {
      for (const p of ['/next.html', '/sub/next.html', '/sub/', '/xnext.html', '/next.html.bak']) {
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
  // js/as-next.html resolves to js/real/next.html, and js/next.html to js/real/plain.html, the way a file symlink would.
  const win = process.platform === 'win32';
  let restore = () => {};
  const remap = (p, real) => {
    const name = path.basename(p);
    const dir = path.dirname(p);
    if (path.basename(dir).toLowerCase() === 'js' && name === 'as-next.html') return path.join(dir, 'real', 'next.html');
    if (path.basename(dir).toLowerCase() === 'js' && name === 'next.html') return path.join(dir, 'real', 'plain.html');
    return real;
  };

  before(async () => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-csp-real-'));
    fs.mkdirSync(path.join(base, 'js', 'real'), { recursive: true });
    fs.writeFileSync(path.join(base, 'index.html'), html);
    fs.writeFileSync(path.join(base, 'js', 'real', 'next.html'), html);
    fs.writeFileSync(path.join(base, 'js', 'real', 'plain.html'), html);
    // as-next.html and next.html exist as names for the first allowlist check and for stat; the patch decides where they lead.
    fs.writeFileSync(path.join(base, 'js', 'as-next.html'), html);
    fs.writeFileSync(path.join(base, 'js', 'next.html'), html);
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
    assert.deepEqual(await kind('/js/as-next.html'), { status: 200, csp: NEWAPP });
    assert.deepEqual(await kind('/js/next.html'), { status: 200, csp: CLASSIC });
    assert.deepEqual(await kind('/js/real/next.html'), { status: 200, csp: NEWAPP });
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
