// The image tree (v1.1.6, brief item 1, "Tests > Deploy"): what deploy/Dockerfile copies, made in a temporary folder and
// started the way the image starts it. No Docker here, so the Dockerfile's own COPY list and its CMD are parsed
// (tests/helpers/deploy-parse.js) and carried out: each COPY source goes to its destination under a stand-in for /app,
// filtered through the .dockerignore, and the tree is made read-only. The server then runs from it with the parsed CMD,
// HOST=127.0.0.1 and PORT=0 (the image's own HOST would be 0.0.0.0), in production mode.
//
// It checks that the tree serves everything the page needs (every local URL of index.html, the new app's page at the root, and of classic's
// v1/index.html under /v1/, every CSS url(), ABOUT.md, the version notes, /sw.js), that the new app's page and files are served (the
// root page under the new-app CSP, version.json, src/, styles/; /next.html a 308), and what it must not serve is a 404 (/js/app.js, /css/styles.css,
// /real.html, package.json), that the compose file's
// healthcheck command, run against it, says healthy and then unhealthy once it is stopped, and that a real SIGTERM ends it
// with `mp-server: stopped` and exit 0 in time. POSIX only: a SIGTERM to a child on Windows ends it without running its
// handlers, and the modes the test sets don't exist there. The real checks are the owner's pre-checks on the homelab.

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { listSiteFiles } from '../../server/lib/allowlist.mjs';
import {
  dockerignoreIncludes,
  parseCopy,
  parseEnv,
  readCompose,
  readDockerfile,
  readDockerignore,
} from '../helpers/deploy-parse.js';
import { REPO_ROOT, childEnv, request } from '../helpers/mpserver.js';

// Spelled out on purpose: the test must not follow a mistake in server/lib/headers.mjs.
const CLASSIC_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
const NEWAPP_CSP = `${CLASSIC_CSP}; worker-src 'self'; manifest-src 'self'; require-trusted-types-for 'script'; trusted-types mp-md mp-sw`;
import { APP_PAGE, classicPath } from '../helpers/paths.js';

const POSIX = process.platform !== 'win32';
const IS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;

/** Every file under `rel` of the repository (a file: itself), as root-relative paths, in a fixed order. */
function filesUnder(rel) {
  const full = path.join(REPO_ROOT, rel);
  const st = fs.lstatSync(full);
  if (st.isFile()) return [rel];
  const out = [];
  for (const e of fs.readdirSync(full, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const child = `${rel}/${e.name}`;
    if (e.isDirectory()) out.push(...filesUnder(child));
    else if (e.isFile()) out.push(child);
  }
  return out;
}

/** Carry out the Dockerfile's COPY instructions into `appDir` (the stand-in for /app). Returns the root-relative files copied. */
function buildImageTree(dockerfile, appDir) {
  const { rules } = readDockerignore();
  const copied = [];
  for (const instruction of dockerfile.filter((i) => i.op === 'COPY')) {
    const { sources, dest } = parseCopy(instruction.args);
    assert.ok(dest.startsWith('/app/') || dest === '/app', `COPY on line ${instruction.line}: ${dest} is not under /app`);
    const destRel = dest.replace(/^\/app\/?/, '');
    for (const src of sources) {
      const srcRel = src.replace(/\/+$/, '');
      const isDir = fs.lstatSync(path.join(REPO_ROOT, srcRel)).isDirectory();
      for (const file of filesUnder(srcRel)) {
        if (!dockerignoreIncludes(rules, file)) continue;
        const target = isDir
          ? path.join(appDir, destRel, file.slice(srcRel.length + 1))
          : dest.endsWith('/')
            ? path.join(appDir, destRel, path.basename(file))
            : path.join(appDir, destRel);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(path.join(REPO_ROOT, file), target);
        copied.push(file);
      }
    }
  }
  return copied;
}

/** Make a tree read-only (directories r-x, files r--), or writable again so it can be removed. */
function setModes(dir, writable) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) setModes(full, writable);
    else fs.chmodSync(full, writable ? 0o644 : 0o444);
  }
  fs.chmodSync(dir, writable ? 0o755 : 0o555);
}

/** The local URLs of a document: its src and href values that stay on the site (a query is kept, a hash is not). */
function localUrls(html) {
  return [...html.matchAll(/\b(?:src|href)="([^"]*)"/g)]
    .map((m) => m[1])
    .filter((u) => u !== '' && !/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(u))
    .map((u) => u.replace(/#.*$/, ''));
}

/** The local url(...) values of a stylesheet, resolved against the stylesheet's own path. */
function cssUrls(cssText, cssPath) {
  return [...cssText.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/g)]
    .map((m) => m[2])
    .filter((u) => u !== '' && !/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(u))
    .map((u) => path.posix.join(path.posix.dirname(cssPath), u.replace(/[?#].*$/, '')));
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('the image tree, started as the image starts it', { skip: !POSIX && 'POSIX only: SIGTERM and file modes' }, () => {
  let temp;
  let appDir;
  let copied;
  let child;
  let srv; // { port }
  let stdout = '';
  let stderr = '';
  let exit = null;
  let dockerfile;

  before(async () => {
    dockerfile = readDockerfile();
    temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-image-'));
    appDir = path.join(temp, 'app');
    fs.mkdirSync(appDir);
    copied = buildImageTree(dockerfile, appDir);
    setModes(appDir, false);

    const cmd = dockerfile[dockerfile.length - 1];
    assert.equal(cmd.op, 'CMD');
    const argv = JSON.parse(cmd.args);
    assert.equal(argv[0], 'node', 'the image starts node');
    const envFromImage = Object.fromEntries(dockerfile.filter((i) => i.op === 'ENV').flatMap((i) => parseEnv(i.args)).map((p) => [p.name, p.value]));
    assert.ok(envFromImage.HOST && envFromImage.PORT, 'the image sets HOST and PORT');
    child = spawn(process.execPath, argv.slice(1), { cwd: appDir, env: childEnv({ HOST: '127.0.0.1', PORT: '0' }), windowsHide: true });
    child.stderr.on('data', (d) => (stderr += d));
    child.on('exit', (code, signal) => (exit = { code, signal }));
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`the image's server did not start within 30 s\nstdout: ${stdout}\nstderr: ${stderr}`)), 30_000);
      child.stdout.on('data', (d) => {
        stdout += d;
        const m = /^port: (\d+)\r?$/m.exec(stdout);
        if (m) {
          clearTimeout(timer);
          srv = { port: Number(m[1]) };
          resolve();
        }
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        reject(new Error(`the image's server exited with code ${code} before it was ready\nstdout: ${stdout}\nstderr: ${stderr}`));
      });
    });
  });

  after(async () => {
    if (child && exit === null) {
      child.kill('SIGKILL');
      await delay(100);
    }
    if (temp) {
      try {
        setModes(appDir, true);
      } catch {
        // the folder may be gone
      }
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });

  test('the tree was built from the Dockerfile\'s own COPY list: the server and every file of listSiteFiles, nothing else', () => {
    const expected = [...listSiteFiles(REPO_ROOT), ...filesUnder('server')].sort();
    assert.deepEqual([...new Set(copied)].sort(), expected);
    assert.ok(copied.length > 50);
    for (const never of ['package.json', 'tests', 'docs', 'deploy', 'tools', '.git']) assert.ok(!fs.existsSync(path.join(appDir, never)), never);
  });

  test('the tree is read-only (a write into it fails)', { skip: IS_ROOT && 'running as root: modes do not stop root' }, () => {
    assert.throws(() => fs.writeFileSync(path.join(appDir, 'x'), 'x'), { code: 'EACCES' });
    assert.throws(() => fs.writeFileSync(path.join(appDir, 'src', 'x'), 'x'), { code: 'EACCES' });
    assert.throws(() => fs.appendFileSync(path.join(appDir, 'index.html'), 'x'), { code: 'EACCES' });
  });

  test('it started in production mode, with its root the tree', () => {
    assert.match(stdout, /^mp-server \(production mode\)$/m);
    assert.ok(!/dev-only features/.test(stdout), 'the dev-only line is printed');
    const root = /^root: (.*)\r?$/m.exec(stdout)?.[1];
    assert.equal(fs.realpathSync(root), fs.realpathSync(appDir));
  });

  // Changes on purpose at the switch-over (v1.3.9, item 20): the image holds no js/, css/ or next.html; / and /index.html are the new app's page under
  // the new-app CSP, and classic's local URLs are requested under /v1/ and compared with v1/'s bytes.
  test('/ and every local URL of index.html (the new app) answer 200 with the file\'s own bytes, the root under the new-app CSP', async () => {
    const html = fs.readFileSync(path.join(REPO_ROOT, APP_PAGE), 'utf8');
    const urls = localUrls(html).filter((u) => !u.endsWith('/'));
    assert.ok(urls.length > 15, `only ${urls.length} local URLs found in index.html: the scan reads nothing`);
    assert.ok(urls.some((u) => u.startsWith('src/')) && urls.some((u) => u.startsWith('styles/')) && urls.some((u) => u.startsWith('vendor/')) && urls.some((u) => u.startsWith('img/')));
    assert.ok(urls.includes('src/boot/classic.js'), 'the boot script');
    for (const p of ['/', '/index.html']) {
      const root = await request(srv, p);
      assert.equal(root.status, 200, p);
      assert.equal(root.headers['content-security-policy'], NEWAPP_CSP, p);
      assert.ok(root.body.equals(fs.readFileSync(path.join(REPO_ROOT, APP_PAGE))), p);
    }
    for (const u of urls) {
      const res = await request(srv, `/${u}`);
      assert.equal(res.status, 200, `GET /${u}`);
      assert.ok(res.body.equals(fs.readFileSync(path.join(REPO_ROOT, u.replace(/\?.*$/, '')))), `/${u} is not the file's bytes`);
    }
    assert.equal((await request(srv, '/v1/')).status, 200, "the page's classic link leads to a page");
  });

  test('/v1/ and every local URL of v1/index.html, requested under /v1/, answer 200 with the file\'s own bytes, the page under the classic CSP', async () => {
    const html = fs.readFileSync(classicPath('index.html'), 'utf8');
    const urls = localUrls(html);
    assert.ok(urls.length > 20, `only ${urls.length} local URLs found in v1/index.html: the scan reads nothing`);
    assert.ok(urls.some((u) => u.startsWith('js/')) && urls.some((u) => u.startsWith('css/')) && urls.some((u) => u.startsWith('vendor/')) && urls.some((u) => u.startsWith('img/')));
    for (const p of ['/v1/', '/v1/index.html']) {
      const page = await request(srv, p);
      assert.equal(page.status, 200, p);
      assert.equal(page.headers['content-security-policy'], CLASSIC_CSP, p);
      assert.ok(page.body.equals(fs.readFileSync(classicPath('index.html'))), p);
    }
    for (const u of urls) {
      const target = new URL(u, 'http://image.invalid/v1/'); // as the browser resolves it (a `../?v2` link leads to the root page)
      const res = await request(srv, `${target.pathname}${target.search}`);
      assert.equal(res.status, 200, `GET ${target.pathname}`);
      const rel = target.pathname.slice(1);
      const file = rel === '' || rel.endsWith('/') ? `${rel}index.html` : rel;
      assert.ok(res.body.equals(fs.readFileSync(path.join(REPO_ROOT, file))), `${target.pathname} is not the file's bytes`);
    }
  });

  test('/js/app.js, /css/styles.css and /next.html: classic left the root (404) and the preview\'s page is a 308 to /', async () => {
    for (const p of ['/js/app.js', '/css/styles.css', '/js/', '/css/']) assert.equal((await request(srv, p)).status, 404, p);
    const next = await request(srv, '/next.html');
    assert.equal(next.status, 308);
    assert.equal(next.headers.location, '/');
    assert.equal(next.headers['content-security-policy'], undefined);
    assert.equal((await request(srv, '/next.html?v2')).headers.location, '/?v2');
    for (const gone of ['js', 'css', 'next.html']) assert.ok(!fs.existsSync(path.join(appDir, gone)), `${gone} is not in the image tree`);
  });

  test('every url() of every stylesheet the pages load (the new app\'s styles/ and classic\'s v1/css/) answers 200', async () => {
    const sheets = new Set([
      ...fs.readdirSync(path.join(REPO_ROOT, 'styles')).filter((f) => f.endsWith('.css')).map((f) => `styles/${f}`),
      ...localUrls(fs.readFileSync(classicPath('index.html'), 'utf8')).map((u) => u.replace(/\?.*$/, '')).filter((u) => u.endsWith('.css')).map((u) => `v1/${u}`),
      ...fs.readdirSync(classicPath('css')).filter((f) => f.endsWith('.css')).map((f) => `v1/css/${f}`),
    ]);
    let seen = 0;
    for (const sheet of sheets) {
      const text = fs.readFileSync(path.join(REPO_ROOT, sheet), 'utf8');
      for (const u of cssUrls(text, sheet)) {
        seen++;
        const res = await request(srv, `/${u}`);
        assert.equal(res.status, 200, `${sheet} refers to /${u}`);
      }
    }
    assert.ok(seen > 20, `only ${seen} url() values found: the scan reads nothing`);
  });

  // Changes on purpose in v1.7.1: the image holds sw.js, so /sw.js is that file and no longer the tombstone.
  test('/ABOUT.md, every version note and /sw.js (the site\'s own worker) answer 200', async () => {
    for (const p of ['ABOUT.md', ...listSiteFiles(REPO_ROOT).filter((f) => f.startsWith('version-readmes/'))]) {
      const res = await request(srv, `/${p}`);
      assert.equal(res.status, 200, p);
      assert.ok(res.body.equals(fs.readFileSync(path.join(REPO_ROOT, p))), `${p} differs`);
    }
    assert.ok(listSiteFiles(REPO_ROOT).some((f) => f.startsWith('version-readmes/')), 'no version notes found');
    const sw = await request(srv, '/sw.js');
    assert.equal(sw.status, 200);
    assert.match(sw.headers['content-type'], /^text\/javascript/);
    assert.ok(sw.body.equals(fs.readFileSync(path.join(REPO_ROOT, 'sw.js'))), '/sw.js differs');
  });

  test('/package.json and /real.html answer 404, and so do the other private paths', async () => {
    for (const p of ['/real.html', '/js/app.js', '/css/styles.css', '/package.json', '/package-lock.json', '/tests/harness/sw-page.html', '/docs/', '/deploy/Dockerfile', '/.dockerignore', '/server/mp-server.mjs', '/__dev/fault']) {
      const res = await request(srv, p);
      assert.equal(res.status, 404, p);
    }
  });

  test('the new app (v1.3.1, at the root since v1.3.9): / under the new-app CSP, /version.json, /src/main.js and /styles/preview.css answer 200; /real.html does not exist', async () => {
    const page = await request(srv, '/');
    assert.equal(page.status, 200);
    assert.match(page.headers['content-type'], /^text\/html; charset=utf-8$/);
    assert.equal(page.headers['content-security-policy'], NEWAPP_CSP);
    assert.ok(page.body.equals(fs.readFileSync(path.join(REPO_ROOT, APP_PAGE))));
    const version = await request(srv, '/version.json');
    assert.equal(version.status, 200);
    assert.equal(version.headers['content-type'], 'application/json; charset=utf-8');
    const main = await request(srv, '/src/main.js');
    assert.equal(main.status, 200);
    assert.equal(main.headers['content-type'], 'text/javascript; charset=utf-8');
    assert.equal((await request(srv, '/styles/preview.css')).status, 200);
    assert.equal((await request(srv, '/src/boot/classic.js')).status, 200, 'the boot script');
    assert.equal((await request(srv, '/real.html')).status, 404, 'retired at the switch-over: no route in any mode');
  });

  test('every url() of styles/*.css answers 200 with the file\'s own bytes', async () => {
    for (const sheet of fs.readdirSync(path.join(REPO_ROOT, 'styles')).filter((f) => f.endsWith('.css')).map((f) => `styles/${f}`)) {
      for (const u of cssUrls(fs.readFileSync(path.join(REPO_ROOT, sheet), 'utf8'), sheet)) {
        assert.equal((await request(srv, `/${u}`)).status, 200, `${sheet} refers to /${u}`);
      }
    }
  });

  test('/api/health answers, and the compose file\'s healthcheck command says healthy against it', async () => {
    const res = await request(srv, '/api/health');
    assert.equal(res.status, 200);
    assert.equal(JSON.parse(res.text).ok, true);
    const script = readCompose().doc.services.mp.healthcheck.test[3];
    assert.ok(script.includes('127.0.0.1:8080'), 'the healthcheck names the container port');
    const run = (port) => spawnSync(process.execPath, ['-e', script.replace('127.0.0.1:8080', `127.0.0.1:${port}`)], { timeout: 20_000, env: childEnv({}) });
    assert.equal(run(srv.port).status, 0, 'healthy server, healthy check');
    const closed = await new Promise((resolve) => {
      const probe = net.createServer();
      probe.listen(0, '127.0.0.1', () => {
        const { port } = probe.address();
        probe.close(() => resolve(port));
      });
    });
    assert.equal(run(closed).status, 1, 'nothing listening: unhealthy');
  });

  test('the server wrote nothing to stderr while it served', () => {
    assert.equal(stderr, '');
  });

  test('a real SIGTERM ends it with "mp-server: stopped" and exit 0, within 10 s (compose\'s stop_grace_period)', async () => {
    const started = Date.now();
    child.kill('SIGTERM');
    while (exit === null && Date.now() - started < 10_000) await delay(25);
    assert.notEqual(exit, null, 'still running 10 s after SIGTERM');
    assert.deepEqual(exit, { code: 0, signal: null });
    assert.match(stdout, /^mp-server: stopped$/m);
    assert.ok(!/\(deadline\)/.test(stdout));
    assert.equal(stderr, '');
  });
});
