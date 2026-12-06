// The Content-Security-Policy of mp-server (roadmap §3, v1.1.1 item 6): classic documents get exactly the classic policy,
// in dev and in production; next.html documents get the new app's policy; /__dev/ref/ copies get none. The expected
// strings are spelled out here on purpose: the test must not follow a mistake in server/lib/headers.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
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

describe('the CSP on a --root folder with a new-app document', () => {
  let base;
  let dev;
  let prod;
  before(async () => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-csp-'));
    fs.mkdirSync(path.join(base, 'sub'));
    for (const f of ['index.html', 'next.html', 'sub/next.html', 'sub/index.html', 'next.html.bak', 'xnext.html']) {
      fs.writeFileSync(path.join(base, f), '<!doctype html><title>x</title>');
    }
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
      for (const p of ['/next.html', '/sub/next.html', '/next.html?v=1']) {
        assert.equal((await request(srv, p)).headers[CSP], NEWAPP, `${mode} ${p}`);
      }
      for (const p of ['/', '/index.html', '/sub/', '/xnext.html']) {
        assert.equal((await request(srv, p)).headers[CSP], CLASSIC, `${mode} ${p}`);
      }
      // next.html.bak is not a document (an unknown extension): no CSP header at all.
      assert.equal((await request(srv, '/next.html.bak')).headers[CSP], undefined, `${mode} /next.html.bak`);
    }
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
