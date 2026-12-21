// The allowlist at the server (v1.1.5 items 1-5): nothing outside it is served, in either mode, by any spelling or link;
// every refusal is the same 404 (400 for a target that isn't a path or doesn't decode); the request order; the MIME map.
//
// Changes on purpose at the switch-over (v1.3.9, item 20): js/ and css/ left SITE, so the carriers (an allowed directory with a probe file, a link target,
// an encoded spelling) are src/ and styles/ (`/%73rc/…` for `/src/…`); the cases of /v1/ are unchanged.
//
// The site is a throwaway folder built from SITE (so the test follows the allowlist when a later version extends it) plus
// private files that carry the marker "PRIVATE:" and dev-only files that carry "DEVONLY:". The central check is the
// invariant at the end of the file: no response of a production server ever holds either marker, and no response of a dev
// server holds PRIVATE:, whatever way the files were asked for.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { SITE, isAllowed, listSiteFiles } from '../../server/lib/allowlist.mjs';
import { isV1Target } from '../../server/lib/create-server.mjs';
import { V1_PAGE } from '../../server/lib/v1page.mjs';
import { REPO_ROOT, rawRequest, startServer } from '../helpers/mpserver.js';

// The thousands of requests below reuse connections: tests/helpers/mpserver.js's request() opens one per request, which is
// slow on Windows. Same contract: the path is sent exactly as given. Resolves { status, headers, body, text }.
const agent = new http.Agent({ keepAlive: true, maxSockets: 8 });
after(() => agent.destroy());
function request(server, rawPath, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: server.port, path: rawPath, method, headers, agent }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const body = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, body, text: body.toString('utf8') });
      });
    });
    req.on('error', (err) => reject(new Error(`${method} ${rawPath}: ${err.message}`)));
    req.end();
  });
}

const LINK_KIND = process.platform === 'win32' ? 'junction' : 'dir';
const CASE_FOLDS = process.platform === 'win32' || process.platform === 'darwin';
const PRIVATE_DIRS = ['server', 'docs', 'tests', 'deploy', 'proposals', '.git', 'node_modules'];
const PRIVATE_FILES = ['package.json', 'package-lock.json', 'latest.json', 'README.md', 'CLAUDE.md', 'playwright.config.js', '.env', '.gitignore'];
const DEV_FILES = ['tests/harness/p.html']; // src/ is in SITE since v1.3.1: its files are public, in both modes

const put = (root, rel, body) => {
  const f = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, body);
};

/** The site folder, a secret outside it, and a link inside every allowed folder to every private place. */
function buildSite() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-allow-'));
  const root = path.join(base, 'site');
  const outside = path.join(base, 'outside');
  fs.mkdirSync(root);
  fs.mkdirSync(outside);
  put(outside, 'secret.txt', 'PRIVATE:outside');
  for (const entry of SITE) {
    if (entry.kind === 'file') put(root, entry.path, `PUBLIC:${entry.path}`);
    else {
      put(root, `${entry.path}probe.js`, `PUBLIC:${entry.path}probe.js`);
      put(root, `${entry.path}sub/deep.css`, `PUBLIC:${entry.path}sub/deep.css`);
    }
  }
  for (const d of PRIVATE_DIRS) {
    put(root, `${d}/x.txt`, `PRIVATE:${d}/x.txt`);
    put(root, `${d}/sub/y.txt`, `PRIVATE:${d}/sub/y.txt`);
    put(root, `${d}/index.html`, `PRIVATE:${d}/index.html`);
  }
  for (const f of PRIVATE_FILES) put(root, f, `PRIVATE:${f}`);
  for (const f of DEV_FILES) put(root, f, `DEVONLY:${f}`);
  put(root, 'src/m.js', 'PUBLIC:src/m.js');
  put(root, 'src/.hidden.js', 'PRIVATE:src/.hidden.js');
  put(root, 'tests/harness/index.html', 'DEVONLY:tests/harness/index.html');
  const links = [];
  for (const entry of SITE.filter((e) => e.kind === 'dir')) {
    const dir = entry.path.replace(/\/$/, '');
    const targets = { 'to-root': root, escape: outside, 'to-harness': path.join(root, 'tests', 'harness'), 'to-src': path.join(root, 'src') };
    for (const d of PRIVATE_DIRS) targets[`to-${d.replace(/^\./, 'dot-')}`] = path.join(root, d);
    for (const [name, target] of Object.entries(targets)) {
      fs.symlinkSync(target, path.join(root, dir, name), LINK_KIND);
      links.push(`${dir}/${name}`);
    }
  }
  return { base, root, outside, links };
}

const FIXED_404 = 'Not found\n';

for (const dev of [false, true]) {
  const mode = dev ? 'dev' : 'production';
  describe(`the allowlist, ${mode} mode`, () => {
    let site;
    let srv;
    before(async () => {
      site = buildSite();
      srv = await startServer({ dev, root: site.root });
    });
    after(async () => {
      await srv.stop();
      fs.rmSync(site.base, { recursive: true, force: true });
    });
    const get = (p, opts) => request(srv, p, opts);
    const expect404 = async (p, label = p) => {
      const r = await get(p);
      assert.equal(r.status, 404, `${label} -> ${r.status}`);
      // Changes on purpose in v1.3.9: a refusal under /v1/ is the server's /v1/ page (item 6), never the plain text.
      assert.equal(r.text, isV1Target(p) ? V1_PAGE : FIXED_404, label);
      assert.equal(r.headers.location, undefined, `${label}: no redirect`);
      return r;
    };

    test('every file that listSiteFiles returns is served, with its own bytes', async () => {
      const list = listSiteFiles(site.root);
      assert.ok(list.length >= SITE.length);
      for (const rel of list) {
        const r = await get(`/${rel}`);
        assert.equal(r.status, 200, rel);
        assert.equal(r.text, `PUBLIC:${rel}`, rel);
      }
      assert.equal((await get('/')).text, 'PUBLIC:index.html');
    });

    test('every private path is 404: files, directories with and without their slash, index files, dotfiles', async () => {
      const paths = [];
      for (const d of PRIVATE_DIRS.filter((d) => !d.startsWith('.'))) {
        paths.push(`/${d}`, `/${d}/`, `/${d}/x.txt`, `/${d}/sub/`, `/${d}/sub`, `/${d}/sub/y.txt`, `/${d}/index.html`);
      }
      for (const f of PRIVATE_FILES.filter((f) => !f.startsWith('.'))) paths.push(`/${f}`, `/${f}/`);
      paths.push('/.git/HEAD', '/.git/', '/.git', '/deploy/.env', '/.env', '/.gitignore', '/src/.hidden.js', '/tests/unit/x.test.js');
      for (const p of paths) await expect404(p);
    });

    test('a private directory name gets no 301, so nothing reveals that it exists', async () => {
      for (const d of PRIVATE_DIRS) {
        const without = await get(`/${d}`);
        const missing = await get(`/${d}-does-not-exist`);
        assert.equal(without.status, 404, d);
        assert.equal(without.headers.location, undefined, d);
        assert.deepEqual([without.status, without.text, without.headers['content-length']], [missing.status, missing.text, missing.headers['content-length']], d);
      }
    });

    test('case variants: private stays private everywhere; an allowed path is exact on Linux and case-insensitive on Windows and macOS', async () => {
      for (const p of ['/SERVER/x.txt', '/Server/x.txt', '/DOCS/x.txt', '/PACKAGE.JSON', '/Package.Json', '/README.MD', '/Readme.md', '/LATEST.JSON', '/CLAUDE.md', '/.GIT/HEAD', '/SERVER', '/Deploy/']) {
        await expect404(p);
      }
      if (!dev) for (const p of ['/Tests/Harness/p.html', '/TESTS/HARNESS/p.html']) await expect404(p);
      // src/ is public in both modes from v1.3.1, so its case variants fold like the other allowed paths
      for (const p of ['/SRC/m.js', '/Src/m.js', '/SRC/probe.js', '/Src/probe.js', '/STYLES/probe.js', '/INDEX.HTML', '/index.HTML', '/about.md', '/About.MD', '/VENDOR/probe.js', '/Version-Readmes/probe.js']) {
        const r = await get(p);
        assert.equal(r.status, CASE_FOLDS ? 200 : 404, `${p} -> ${r.status}`);
        if (!CASE_FOLDS) assert.equal(r.text, FIXED_404, p);
        else assert.match(r.text, /^PUBLIC:/, p);
      }
      // a spelling that wins at the first check still has to pass the second one, on the canonical real path
      assert.equal((await get('/SRC/../SERVER/x.txt')).status, 404);
    });

    test('encoded spellings: they decode to the same path and meet the same rules', async () => {
      for (const p of ['/%73erver/x.txt', '/%53ERVER/x.txt', '/server%2fx.txt', '/server%2Fx.txt', '/%2e%2e/server/x.txt', '/src/%2e%2e/server/x.txt', '/src%2f..%2fserver%2fx.txt',
        '/src/..%2fserver/x.txt', '/%252e%252e/x', '/%2573erver/x.txt', '/package%2ejson', '/%70ackage.json', '/%2Egit/HEAD', '/%2egit%2fHEAD', '/src/%2ehidden.js', '/deploy%2f%2eenv']) {
        await expect404(p);
      }
      // the same decoding serves an allowed file by any spelling
      for (const p of ['/%73rc/probe.js', '/src/%70robe.js', '/src%2fprobe.js', '/src%2Fprobe.js', '/%73%72%63/%70%72%6f%62%65%2e%6a%73']) {
        const r = await get(p);
        assert.equal(r.status, 200, p);
        assert.equal(r.text, 'PUBLIC:src/probe.js', p);
      }
    });

    test('a trailing slash on a file is 404; empty and "." segments are dropped (the file is still served)', async () => {
      for (const p of ['/src/probe.js/', '/index.html/', '/ABOUT.md/', '/src/sub/deep.css/', '/src/probe.js//', '/src/probe.js/.']) await expect404(p);
      for (const p of ['//src//probe.js', '/./src/probe.js', '/src/./probe.js', '/src//probe.js', '///src/probe.js']) {
        const r = await get(p);
        assert.equal(r.status, 200, p);
        assert.equal(r.text, 'PUBLIC:src/probe.js', p);
      }
      assert.equal((await get('//')).text, 'PUBLIC:index.html');
    });

    test('a directory: an allowed one redirects to its slash (built from the clean segments), has no listing; the root is never redirected', async () => {
      for (const d of SITE.filter((e) => e.kind === 'dir').map((e) => e.path.replace(/\/$/, ''))) {
        const r = await get(`/${d}`);
        assert.equal(r.status, 301, d);
        assert.equal(r.headers.location, `/${d}/`, d);
        assert.equal((await get(`//${d}`)).headers.location, `/${d}/`, `//${d}: not a protocol-relative URL`);
        assert.equal((await get(`/${d}?x=1`)).headers.location, `/${d}/?x=1`, d);
        await expect404(`/${d}/`, `${d}/ has no index.html: no listing`);
        await expect404(`/${d}/sub/`);
        assert.equal((await get(`/${d}/sub`)).status, 301);
      }
      assert.equal((await get('/')).status, 200);
      assert.equal((await get('/?x')).status, 200);
    });

    test('links inside an allowed folder to a private place: 404 by the second check, with or without the slash, never a 301, never the content', async () => {
      assert.ok(site.links.length >= 10 * SITE.filter((e) => e.kind === 'dir').length);
      for (const link of site.links) {
        const name = link.split('/').pop();
        // dev serves tests/harness/ by link too; src/ is public in both modes since v1.3.1 (a link to it follows the public rule)
        if ((dev && name === 'to-harness') || name === 'to-src') continue;
        // a link to the root reaches the root: its own directory forms and index.html are the root's, and allowed
        const allowedHere = name === 'to-root' ? new Set([`/${link}`, `/${link}/`, `/${link}/index.html`]) : new Set();
        const probes = [`/${link}`, `/${link}/`, `/${link}/x.txt`, `/${link}/sub/y.txt`, `/${link}/secret.txt`, `/${link}/index.html`, `/${link}/sub`, `/${link}/server/x.txt`, `/${link}/package.json`];
        for (const p of probes) {
          const r = await get(p);
          assert.doesNotMatch(r.text, /PRIVATE:/, p);
          if (!dev) assert.doesNotMatch(r.text, /DEVONLY:/, p);
          if (allowedHere.has(p)) continue;
          assert.equal(r.status, 404, `${p} -> ${r.status}`);
          assert.equal(r.headers.location, undefined, `${p}: no redirect`);
        }
      }
    });

    test('a link to the root only reaches what the allowlist lists', async () => {
      const link = 'src/to-root';
      assert.equal((await get(`/${link}/src/probe.js`)).text, 'PUBLIC:src/probe.js');
      assert.equal((await get(`/${link}/ABOUT.md`)).text, 'PUBLIC:ABOUT.md');
      for (const p of ['docs/x.txt', 'package.json', 'server/x.txt', '.env', 'README.md', 'deploy/x.txt']) await expect404(`/${link}/${p}`);
      // a link to a link to the root
      assert.equal((await get(`/${link}/src/to-root/styles/probe.js`)).text, 'PUBLIC:styles/probe.js');
      await expect404(`/${link}/src/to-root/docs/x.txt`);
    });

    test('a junction (win32) or symlink (POSIX) out of the root, placed inside every allowed folder: 404, the body never the secret', async () => {
      for (const d of SITE.filter((e) => e.kind === 'dir').map((e) => e.path.replace(/\/$/, ''))) {
        for (const p of [`/${d}/escape/secret.txt`, `/${d}/escape/`, `/${d}/escape`, `/${d}/escape%2fsecret.txt`, `/${d}/escape/../secret.txt`]) {
          const r = await expect404(p);
          assert.doesNotMatch(r.text, /outside/, p);
        }
      }
    });

    test('dev-only paths: tests/harness/ is served in dev and 404 in production; src/ is public in both modes (v1.3.1)', async () => {
      for (const rel of DEV_FILES) {
        const r = await get(`/${rel}`);
        if (dev) {
          assert.equal(r.status, 200, rel);
          assert.equal(r.text, `DEVONLY:${rel}`, rel);
        } else {
          assert.equal(r.status, 404, rel);
          assert.equal(r.text, FIXED_404, rel);
        }
      }
      assert.equal((await get('/tests/harness/')).status, dev ? 200 : 404, 'tests/harness/index.html');
      assert.equal((await get('/tests/harness')).status, dev ? 301 : 404);
      // Changes on purpose in v1.3.1: src/ moved from DEV_ONLY into SITE, so it is the same in both modes.
      const m = await get('/src/m.js');
      assert.equal(m.status, 200, 'src/m.js');
      assert.equal(m.text, 'PUBLIC:src/m.js');
      assert.equal((await get('/src')).status, 301, 'src is a listed directory');
      assert.equal((await get('/src/')).status, 404, 'no src/index.html: no listing');
      assert.equal((await get('/src/m.js/')).status, 404);
      // whatever a dev server adds, it adds only tests/harness/
      await expect404('/tests/x.txt');
      await expect404('/tests/sub/y.txt');
      await expect404('/tests/unit/a.test.js');
    });

    test('the query is not part of the path: it never reaches a private file, and %3F is an ordinary (missing) character', async () => {
      const plain = await get('/index.html');
      for (const p of ['/index.html?../../deploy/.env', '/index.html?%2e%2e%2fdeploy%2f.env', '/index.html?/../server/x.txt', '/?../../.git/HEAD']) {
        const r = await get(p);
        assert.equal(r.status, 200, p);
        assert.deepEqual(r.body, p.startsWith('/?') ? (await get('/')).body : plain.body, p);
      }
      for (const p of ['/src/probe.js%3Fv=1.1', '/deploy/.env%3F', '/src/probe.js%3f', '/server/x.txt%3Fa']) await expect404(p);
      const js = await get('/src/probe.js?v=1.1');
      assert.equal(js.headers['content-type'], 'text/javascript; charset=utf-8', 'the type comes from the path without the query');
      assert.equal((await get('/src/sub/deep.css?x.html')).headers['content-type'], 'text/css; charset=utf-8');
    });

    test('traversal: /..%2f, %5c, %00, .git and deploy/.env are 404; a target that does not decode is 400', async () => {
      for (const p of ['/..%2f', '/..%2fpackage.json', '/src/..%2f..%2fpackage.json', '/..%5c', '/src%5c..%5cpackage.json', '/%00', '/src/probe.js%00', '/src/probe.js%00.png', '/index.html%00',
        '/.git/HEAD', '/deploy/.env', '/../site/index.html', '/src/../../outside/secret.txt', '/%2e%2e/outside/secret.txt', '/src/%2e%2e/%2e%2e/outside/secret.txt', '/..\\site/index.html']) {
        await expect404(p);
      }
      for (const p of ['/%', '/%zz', '/src/%e0%a4%a', '/%c0%af', '/%ff', '/src/probe.js%']) {
        const r = await get(p);
        assert.equal(r.status, 400, p);
        assert.equal(r.text, 'Bad request\n', p);
      }
    });

    test('the other segment refusals are 404: control characters, backslash, Windows-special characters, trailing dots and spaces, short names', async () => {
      for (const p of ['/src/a%01b', '/src/a%1fb', '/src/a%7fb', '/src/a%0ab', '/src/a%0db', '/src%5cprobe.js', '/src/a%5cb', '/src/a:b', '/src/probe.js::$DATA', '/src/a*', '/src/a%22b', '/src/a<b', '/src/a>b', '/src/a|b',
        '/src/probe.js.', '/src/probe.js%20', '/src/probe.js%20%20', '/src./probe.js', '/src%20/probe.js', '/SRC~1/probe.js', '/src/PROBE~1.JS', '/src/a~9', '/C:/Windows/win.ini', '/c%3a/x']) {
        await expect404(p);
      }
    });

    test('every refusal is the same 404: same status, body and headers as a missing file; nothing of the request is echoed', async () => {
      const missing = await get('/src/missing-file.js');
      assert.equal(missing.status, 404);
      const keys = ['content-type', 'cache-control', 'content-length', 'x-content-type-options', 'referrer-policy', 'cross-origin-opener-policy', 'permissions-policy', 'strict-transport-security'];
      for (const p of ['/server/x.txt', '/.git/HEAD', '/src/..%2f..%2fx', '/src/a%00b', '/src/a:b', '/src/probe.js/', '/src/DISTINCTIVE-marker%3Cb%3E.js', '/package.json', '/src/escape/secret.txt', '/src/to-docs/x.txt']) {
        const r = await get(p);
        assert.equal(r.status, 404, p);
        assert.equal(r.text, FIXED_404, p);
        assert.equal(r.headers['content-type'], 'text/plain; charset=utf-8', p);
        for (const k of keys) assert.equal(r.headers[k], missing.headers[k], `${p}: ${k}`);
        assert.doesNotMatch(JSON.stringify(r.headers), /DISTINCTIVE|server|probe/i, p);
      }
      const head = await get('/server/x.txt', { method: 'HEAD' });
      assert.equal(head.status, 404);
      assert.equal(head.body.length, 0);
      assert.equal(Number(head.headers['content-length']), FIXED_404.length, 'HEAD sends the length GET would');
    });

    test('request order: a refused path is answered before the method check, and the method check before everything else that is a route', async () => {
      for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
        // /__dev/fault is the one route that runs before the method check (step 3, so that its POST can work): in dev it answers
        // for itself (403 without the header, tests/server/fault.test.js), and in production it is no route and is 405 like the rest.
        const paths = ['/', '/index.html', '/src/probe.js', '/src/', '/src', '/nope', '/server/x.txt', '/package.json', '/api/health', '/sw.js', '/__dev/ref/live1.0/'];
        if (!dev) paths.push('/__dev/fault');
        for (const p of paths) {
          const r = await get(p, { method });
          assert.equal(r.status, 405, `${method} ${p} -> ${r.status}`);
          assert.equal(r.headers.allow, 'GET, HEAD', `${method} ${p}`);
          assert.equal(r.text, 'Method not allowed\n', `${method} ${p}`);
        }
        // step 2 comes first: the target is checked before the method is
        assert.equal((await get('/%zz', { method })).status, 400, `${method} /%zz`);
        assert.equal((await get('/..%2fx', { method })).status, 404, `${method} /..%2fx`);
        assert.equal((await get('/src/a%00b', { method })).status, 404, `${method} NUL`);
      }
    });

    test('a refused 405 or 404 has no body on HEAD and carries the headers of the base set', async () => {
      const r = await get('/index.html', { method: 'POST' });
      assert.equal(r.status, 405);
      assert.equal(r.headers['x-content-type-options'], 'nosniff');
      assert.equal(r.headers['cache-control'], 'no-cache');
      assert.equal(r.headers['x-mp-root'] !== undefined, dev);
      assert.equal(r.headers['strict-transport-security'], dev ? undefined : 'max-age=31536000');

      // HEAD over a raw socket with Connection: close, so a body sent after the headers would show: node's client would drop it
      // silently (node's server itself never writes a body to a HEAD, so what a regression can change is the Content-Length and
      // the headers). The method check's 405 never meets a HEAD (GET and HEAD pass it); the one 405 a HEAD can get is dev's
      // /__dev/fault, which answers every method but POST with 405 itself. In production that path is no route: a 404.
      const rawHead = async (p) => {
        const res = await rawRequest(srv, `HEAD ${p} HTTP/1.1\r\nHost: 127.0.0.1:${srv.port}\r\nConnection: close\r\n\r\n`);
        const end = res.raw.indexOf('\r\n\r\n');
        assert.notEqual(end, -1, `HEAD ${p}: no end of headers in ${JSON.stringify(res.raw)}`);
        const headers = {};
        for (const line of res.raw.slice(0, end).split('\r\n').slice(1)) headers[line.slice(0, line.indexOf(':')).toLowerCase()] = line.slice(line.indexOf(':') + 1).trim();
        return { status: res.status, headers, after: res.raw.slice(end + 4), closed: res.closed };
      };
      const cases = [
        ['/server/x.txt', 404, 'a refused path'],
        ['/src/missing-file.js', 404, 'a missing file'],
        ['/__dev/fault', dev ? 405 : 404, dev ? 'the dev fault route, which says 405 for HEAD' : 'no route in production'],
      ];
      const same = ['content-type', 'cache-control', 'x-content-type-options', 'referrer-policy', 'cross-origin-opener-policy', 'permissions-policy', 'strict-transport-security', 'allow'];
      for (const [p, status, label] of cases) {
        const got = await get(p);
        assert.equal(got.status, status, `GET ${p} (${label})`);
        const head = await rawHead(p);
        assert.equal(head.status, status, `HEAD ${p} (${label})`);
        assert.equal(head.after, '', `HEAD ${p} (${label}) sent a body`);
        assert.equal(head.closed, true, `HEAD ${p}: the server ended the connection`);
        assert.equal(Number(head.headers['content-length']), got.body.length, `HEAD ${p}: the Content-Length GET sends`);
        for (const k of same) assert.equal(head.headers[k], got.headers[k], `HEAD ${p}: ${k}`);
        assert.equal(head.headers['x-mp-root'] !== undefined, dev, `HEAD ${p}: x-mp-root only in dev`);
      }
    });

    test('the invariant: whatever way the files are asked for, no response holds a private marker (and none holds a dev-only one in production)', async () => {
      const seen = new Set();
      const walk = (abs, rel, depth) => {
        if (depth > 1) return;
        let entries;
        try {
          entries = fs.readdirSync(abs, { withFileTypes: true });
        } catch {
          return;
        }
        for (const e of entries) {
          const childRel = rel ? `${rel}/${e.name}` : e.name;
          seen.add(childRel);
          const childAbs = path.join(abs, e.name);
          let isDir = e.isDirectory();
          if (e.isSymbolicLink()) {
            try {
              isDir = fs.statSync(childAbs).isDirectory();
            } catch {
              isDir = false;
            }
          }
          if (isDir) {
            seen.add(`${childRel}/`);
            // follow a link one level, and only the ones under src/ (to-root leads back to the root: more would loop; the other
            // folders' links are covered by the link tests above, here only their names are asked for)
            if (!e.isSymbolicLink() || rel.split('/')[0] === 'src') walk(childAbs, childRel, e.isSymbolicLink() ? depth + 1 : depth);
          }
        }
      };
      walk(site.root, '', 0);
      walk(site.outside, 'outside', 0);
      const spellings = (rel) => {
        const encoded = rel.replace(/[a-z]/gi, (c, i) => (i % 2 ? `%${c.charCodeAt(0).toString(16)}` : c));
        return [
          `/${rel}`, `/${rel.toUpperCase()}`, `/${encoded}`, `//${rel}`, `/./${rel}`, `/${rel}/`, `/${rel}?x=1`, `/${rel.replace(/\//g, '%2f')}`, `/${rel.replace(/\//g, '//')}`,
          `/${rel.replace(/\//g, '/./')}`, `/${rel}%00`, `/${rel}.`, `/${rel}%20`,
        ];
      };
      let requests = 0;
      for (const rel of seen) {
        for (const p of spellings(rel)) {
          for (const method of p === `/${rel}` ? ['GET', 'HEAD'] : ['GET']) {
            requests++;
            const r = await request(srv, p, { method });
            assert.doesNotMatch(r.text, /PRIVATE:/, `${method} ${p}`);
            if (!dev) assert.doesNotMatch(r.text, /DEVONLY:/, `${method} ${p}`);
            if (r.status === 200 && method === 'GET') {
              // a 200 is the body of a file the allowlist lists (a PUBLIC marker, or a DEVONLY one in dev), served under its own path
              const m = /^PUBLIC:(.*)$/.exec(r.text) ?? (dev ? /^DEVONLY:(.*)$/.exec(r.text) : null);
              assert.ok(m, `${p} answered 200 with ${JSON.stringify(r.text.slice(0, 40))}`);
              assert.ok(isAllowed(m[1], { dev }), `${p} served ${m[1]}, which is not allowed`);
            }
          }
        }
      }
      assert.ok(requests > 1500, `only ${requests} requests: the walk found too little`);
    });
  });
}

describe('request shapes over a raw socket (both modes)', () => {
  let site;
  let prod;
  let dev;
  before(async () => {
    site = buildSite();
    prod = await startServer({ dev: false, root: site.root });
    dev = await startServer({ dev: true, root: site.root });
  });
  after(async () => {
    await prod.stop();
    await dev.stop();
    fs.rmSync(site.base, { recursive: true, force: true });
  });

  test('OPTIONS *, an absolute-form target and a missing target are 400 (the target is checked before the method)', async () => {
    const lines = (...l) => l.join('\r\n') + '\r\n\r\n';
    for (const srv of [prod, dev]) {
      const host = `Host: 127.0.0.1:${srv.port}`;
      assert.equal((await rawRequest(srv, lines('OPTIONS * HTTP/1.1', host, 'Connection: close'))).status, 400);
      assert.equal((await rawRequest(srv, lines('GET http://evil.example/index.html HTTP/1.1', host, 'Connection: close'))).status, 400);
      assert.equal((await rawRequest(srv, lines('POST * HTTP/1.1', host, 'Connection: close'))).status, 400);
      assert.equal((await rawRequest(srv, lines('GET /index.html HTTP/1.1', host, 'Connection: close'))).status, 200);
    }
  });
});

describe('the production server answers no dev-only route, in a way that cannot be told from a missing file', () => {
  let site;
  let prod;
  let prodRepo;
  let dev;
  before(async () => {
    site = buildSite();
    prod = await startServer({ dev: false, root: site.root });
    prodRepo = await startServer({ dev: false }); // this checkout: /__dev/ref/ needs its git repository to have anything to hide
    dev = await startServer({ dev: true });
  });
  after(async () => {
    await prod.stop();
    await prodRepo.stop();
    await dev.stop();
    fs.rmSync(site.base, { recursive: true, force: true });
  });
  const shape = (r) => ({ status: r.status, text: r.text, type: r.headers['content-type'], cache: r.headers['cache-control'], allow: r.headers.allow, length: r.headers['content-length'] });

  test('GET is the 404 of a missing path and POST the 405 of any POST, whatever the headers', async () => {
    const missing = shape(await request(prod, '/src/nothing-here'));
    for (const p of ['/__dev/fault', '/__dev/ref/live1.0/', '/__dev/ref/live1.0/index.html', '/__dev/', '/__dev', '/__DEV/fault', '/%5f%5fdev/fault', '//__dev/fault', '/__dev//fault', '/__dev/other']) {
      assert.deepEqual(shape(await request(prod, p)), missing, `GET ${p}`);
      assert.deepEqual(shape(await request(prod, p, { headers: { 'X-MP-Dev': '1' } })), missing, `GET ${p} with X-MP-Dev`);
    }
    // on a folder that is a git checkout, where a dev server would answer /__dev/ref/live1.0/ with the classic 1.0 page
    const missingHere = shape(await request(prodRepo, '/src/nothing-here'));
    for (const p of ['/__dev/ref/live1.0/', '/__dev/ref/live1.0/index.html', '/__DEV/ref/live1.0/', '/__dev/fault']) {
      assert.deepEqual(shape(await request(prodRepo, p)), missingHere, `GET ${p} on a checkout`);
    }
    const post = shape(await request(prod, '/src/nothing-here', { method: 'POST' }));
    assert.equal(post.status, 405);
    for (const p of ['/__dev/fault', '/__dev/ref/live1.0/', '/__DEV/fault']) {
      assert.deepEqual(shape(await request(prod, p, { method: 'POST', headers: { 'X-MP-Dev': '1', 'Content-Type': 'application/json' } })), post, `POST ${p}`);
    }
  });

  test('in dev the /__dev/ prefix keeps its case-insensitive match; the other /__dev/ paths are 404', async () => {
    assert.equal((await request(dev, '/__DEV/ref/live1.0/')).status, 200);
    assert.equal((await request(dev, '/%5f%5fDEV/ref/live1.0/')).status, 200);
    for (const p of ['/__dev/other', '/__dev/', '/__dev', '/__dev/ref', '/__dev/ref/']) {
      const r = await request(dev, p);
      assert.equal(r.status, 404, p);
      assert.equal(r.text, FIXED_404, p);
    }
    // POST on a ref is the method check (step 5, before the dev routes of step 7)
    assert.equal((await request(dev, '/__dev/ref/live1.0/', { method: 'POST' })).status, 405);
  });
});

describe('the MIME map, at the server', () => {
  let site;
  let srv;
  // Written out here, not imported: the fixed list of roadmap §7 v1.1.5.
  const TABLE = {
    html: 'text/html; charset=utf-8',
    js: 'text/javascript; charset=utf-8',
    mjs: 'text/javascript; charset=utf-8',
    css: 'text/css; charset=utf-8',
    md: 'text/markdown; charset=utf-8',
    json: 'application/json; charset=utf-8',
    webmanifest: 'application/manifest+json; charset=utf-8',
    woff2: 'font/woff2',
    png: 'image/png',
    jpg: 'image/jpeg',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    ico: 'image/x-icon',
  };
  const DROPPED = ['htm', 'txt', 'gif', 'jpeg', 'woff', 'ttf', 'otf', 'map', 'xml', 'wasm', 'bin', 'JSON5'];
  before(async () => {
    site = buildSite();
    for (const ext of [...Object.keys(TABLE), ...DROPPED]) put(site.root, `img/t.${ext}`, `PUBLIC:img/t.${ext}`);
    put(site.root, 'img/LICENSE', 'PUBLIC:img/LICENSE');
    put(site.root, 'img/UPPER.JS', 'PUBLIC:img/UPPER.JS');
    put(site.root, 'img/dir.js/inner', 'PUBLIC:img/dir.js/inner');
    srv = await startServer({ dev: false, root: site.root });
  });
  after(async () => {
    await srv.stop();
    fs.rmSync(site.base, { recursive: true, force: true });
  });

  test('every extension of the list has its type, with and without a query', async () => {
    for (const [ext, type] of Object.entries(TABLE)) {
      for (const q of ['', '?v=1.1', '?x.png']) {
        const r = await request(srv, `/img/t.${ext}${q}`);
        assert.equal(r.status, 200, ext);
        assert.equal(r.headers['content-type'], type, `${ext}${q}`);
        assert.equal(r.headers['x-content-type-options'], 'nosniff', ext);
      }
    }
    assert.equal((await request(srv, '/img/UPPER.JS')).headers['content-type'], TABLE.js);
  });

  test('everything else is application/octet-stream, nosniff on', async () => {
    for (const ext of DROPPED) {
      const r = await request(srv, `/img/t.${ext}`);
      assert.equal(r.status, 200, ext);
      assert.equal(r.headers['content-type'], 'application/octet-stream', ext);
      assert.equal(r.headers['x-content-type-options'], 'nosniff', ext);
    }
    for (const p of ['/img/LICENSE', '/img/dir.js/inner']) {
      const r = await request(srv, p);
      assert.equal(r.status, 200, p);
      assert.equal(r.headers['content-type'], 'application/octet-stream', p);
    }
  });

  // The table's type for a root-relative path: the extension of its last segment, lower-cased (a dot in a folder name is none).
  const wantedType = (rel) => {
    const name = rel.slice(rel.lastIndexOf('/') + 1);
    const dot = name.lastIndexOf('.');
    const ext = dot === -1 || dot === name.length - 1 ? '' : name.slice(dot + 1).toLowerCase();
    return Object.hasOwn(TABLE, ext) ? TABLE[ext] : 'application/octet-stream';
  };

  test('the Content-Type of every file listSiteFiles(root) returns follows the table by its extension', async () => {
    for (const rel of listSiteFiles(site.root)) {
      const r = await request(srv, `/${rel}`);
      assert.equal(r.headers['content-type'], wantedType(rel), rel);
    }
  });

  test('on this checkout: the Content-Type of every file listSiteFiles(REPO_ROOT) returns follows the table by its extension', async () => {
    // The synthetic site above proves the rule; this one proves that the files the app really ships (the woff2 fonts, the png and
    // svg images, the ico, the md pages, the json manifest, LICENSE files with no extension) get the type the table gives them.
    const real = await startServer({ dev: false });
    try {
      const list = listSiteFiles(REPO_ROOT);
      assert.ok(list.length >= 50, `only ${list.length} files in the allowlist of this checkout`);
      const seen = new Set();
      for (const rel of list) {
        const r = await request(real, `/${rel}`);
        assert.equal(r.status, 200, rel);
        assert.equal(r.headers['content-type'], wantedType(rel), rel);
        assert.equal(r.headers['x-content-type-options'], 'nosniff', rel);
        seen.add(r.headers['content-type']);
      }
      for (const type of [TABLE.html, TABLE.js, TABLE.css, TABLE.md, TABLE.json, TABLE.woff2, TABLE.png, TABLE.svg, TABLE.ico, 'application/octet-stream']) {
        assert.ok(seen.has(type), `no file of this checkout has the type ${type}: the case no longer covers it`);
      }
    } finally {
      await real.stop();
    }
  });
});
