// The CDN rewrite of /__dev/ref/ copies (server/lib/refrewrite.mjs): exact URLs only. An in-process server with a stand-in
// ref store, so the document can hold URLs that no real commit of the repository has.

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createMpServer } from '../../server/lib/create-server.mjs';
import { REPO_ROOT, request } from '../helpers/mpserver.js';

const THREE = 'https://cdn.jsdelivr.net/npm/three@0.149.0/build/three.min.js';
const MARKED = 'https://cdn.jsdelivr.net/npm/marked/marked.min.js';
const FONTS = 'https://fonts.googleapis.com/css2?family=Share+Tech+Mono&family=Inter:wght@400;600;800&display=swap';

// Unknown CDN URLs, each close to a known one.
const UNKNOWN = [
  'https://cdn.jsdelivr.net/npm/three@0.150.0/build/three.min.js', // another version
  'https://cdn.jsdelivr.net/npm/three@0.149.0/build/three.min.js?x=1', // a query added
  'https://cdn.jsdelivr.net/npm/three@0.149.0/build/three.module.js', // another file
  'https://cdn.jsdelivr.net/npm/marked@4.0.0/marked.min.js', // marked pinned to another version
  'https://cdn.jsdelivr.net/npm/marked/marked.min.js/', // trailing slash
  'http://cdn.jsdelivr.net/npm/marked/marked.min.js', // another scheme
  'https://evil.example/npm/marked/marked.min.js', // another host, same path
  'https://fonts.googleapis.com/css2?family=Inter:wght@400&display=swap', // another fonts query
  'https://unpkg.com/three@0.149.0/build/three.min.js', // another CDN
];

const HTML = [
  '<!doctype html><html><head>',
  `<script src="${THREE}"></script>`,
  `<script src='${MARKED}'></script>`,
  `<link href="${FONTS}" rel="stylesheet">`,
  ...UNKNOWN.map((u, i) => (i % 2 ? `<script src="${u}"></script>` : `<link rel="stylesheet" href="${u}">`)),
  `<a href="${THREE}">a link, not a script or a stylesheet</a>`,
  `<script>var x = "${THREE}";</script>`,
  `<script data-src="${THREE}"></script>`,
  `<link rel="preload" href="${MARKED}x">`,
  '</head><body onload="go()">café</body></html>',
].join('\n');

describe('/__dev/ref/ CDN rewrite', () => {
  let mp;
  let base;
  const js = Buffer.from(`/* ${THREE} stays in a script file */`);
  before(async () => {
    const files = new Map([
      ['index.html', Buffer.from(HTML, 'utf8')],
      ['app.js', js],
      ['page.html', Buffer.from(`<script src="${THREE}"></script>`)],
    ]);
    const refStore = { get: async (name) => (name === 'live1.0' ? { hash: 'x', files, dirs: new Set() } : null) };
    mp = createMpServer({ root: REPO_ROOT, dev: true, refStore });
    await new Promise((resolve) => mp.server.listen(0, '127.0.0.1', resolve));
    base = { port: mp.server.address().port };
  });
  after(() => new Promise((resolve) => { mp.server.close(resolve); mp.server.closeAllConnections(); }));

  test('the three known URLs become absolute paths to the vendored files (script src and link href only)', async () => {
    const r = await request(base, '/__dev/ref/live1.0/');
    assert.equal(r.status, 200);
    assert.match(r.text, /<script src="\/vendor\/three\/0\.149\.0\/build\/three\.min\.js"><\/script>/);
    assert.match(r.text, /<script src='\/vendor\/marked\/15\.0\.12\/marked\.min\.js'><\/script>/);
    assert.match(r.text, /<link href="\/vendor\/fonts\/2026-12-05\/fonts\.css" rel="stylesheet">/);
  });

  test('an unknown CDN URL is left alone, byte for byte, whatever it is close to', async () => {
    const r = await request(base, '/__dev/ref/live1.0/');
    for (const u of UNKNOWN) assert.ok(r.text.includes(u), `${u} must still be in the document`);
    // Known URLs outside a script src / link href attribute are not touched either.
    assert.ok(r.text.includes(`<a href="${THREE}">`));
    assert.ok(r.text.includes(`var x = "${THREE}";`));
    assert.ok(r.text.includes(`<script data-src="${THREE}">`));
    assert.ok(r.text.includes(`href="${MARKED}x"`));
    // Everything that is not one of the three attribute values is as it was: UTF-8 included.
    let expected = HTML;
    for (const [from, to] of [
      [`<script src="${THREE}"></script>`, '<script src="/vendor/three/0.149.0/build/three.min.js"></script>'],
      [`<script src='${MARKED}'></script>`, "<script src='/vendor/marked/15.0.12/marked.min.js'></script>"],
      [`<link href="${FONTS}" rel="stylesheet">`, '<link href="/vendor/fonts/2026-12-05/fonts.css" rel="stylesheet">'],
    ]) {
      assert.ok(expected.includes(from));
      expected = expected.replace(from, () => to);
    }
    assert.equal(r.text, expected);
    assert.equal(Number(r.headers['content-length']), r.body.length);
  });

  test('other files of the copy are not rewritten, and a copy has no CSP', async () => {
    const r = await request(base, '/__dev/ref/live1.0/app.js');
    assert.deepEqual(r.body, js);
    const page = await request(base, '/__dev/ref/live1.0/page.html');
    assert.match(page.text, /\/vendor\/three\/0\.149\.0\/build\/three\.min\.js/, 'any HTML document of a copy is rewritten');
    for (const p of ['/__dev/ref/live1.0/', '/__dev/ref/live1.0/page.html']) {
      assert.equal((await request(base, p)).headers['content-security-policy'], undefined, p);
    }
  });
});
