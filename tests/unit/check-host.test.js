// tools/check-host.mjs, the pure parts and each check's judge on canned responses (v1.1.6 brief item 6, "Tests > Tools"). No
// server, no network: a canned world answers every path from the repository's own files and server modules, and a test changes
// one thing in it. The real servers are tests/server/check-host.test.js and check-host-public.test.js.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import zlib from 'node:zlib';
import {
  ORIGIN_IDS, PUBLIC_IDS, ToolError, buildPrivateProbes, diagnoseBytes, expectedCacheControl, judgeCsp, judgeHsts, loadRepoModules, main,
  parseArgs, probesFromHtml, runChecks, show, urlPathOf,
} from '../../tools/check-host.mjs';
import { parseBlock, renderBlock } from '../../server/lib/swblock.mjs';
import { stampedRepo } from '../helpers/deploy.js';
import { REPO_ROOT } from '../helpers/paths.js';

const mods = await loadRepoModules(REPO_ROOT);
// v1.7.1: the canned world serves a stamped copy of the repository and is judged against it (`precache` refuses the placeholder of
// an unstamped sw.js, and no test compares hashes with the committed tree).
const SITE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-checkhost-unit-'));
const STAMPED = stampedRepo(path.join(SITE_DIR, 'repo')).root;
after(() => fs.rmSync(SITE_DIR, { recursive: true, force: true }));
const FILES = mods.allowlist.listSiteFiles(REPO_ROOT);
const disk = (file) => fs.readFileSync(path.join(REPO_ROOT, ...file.split('/')));

/**
 * What a correct production server answers, from the repository's own modules. `change(req, res)` may alter an answer or throw.
 * Changes on purpose in v1.7.1: /sw.js is the repository's own sw.js; a `repo` without one (withoutWorker) gets the tombstone.
 */
function world({ change = (req, res) => res, switched = true, repo = STAMPED } = {}) {
  const files = repo === STAMPED ? FILES : mods.allowlist.listSiteFiles(repo);
  const read = (file) => fs.readFileSync(path.join(repo, ...file.split('/')));
  const sec = mods.headers.securityHeaders({ production: true });
  const lower = (h) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
  const answer = (status, body, mime, cache, extra = {}) => ({
    status,
    body: Buffer.isBuffer(body) ? body : Buffer.from(body),
    headers: lower({ ...sec, 'Cache-Control': cache, 'Content-Type': mime, ...extra }),
  });
  const calls = [];
  const transport = async (req) => {
    calls.push(req);
    const p = req.path.split('?')[0];
    let res;
    const file = p === '/' ? 'index.html' : p === '/v1/' ? 'v1/index.html' : files.find((f) => urlPathOf(f) === p);
    if (req.base.startsWith('http://') && !req.base.includes('127.0.0.1')) {
      res = { status: 301, body: Buffer.alloc(0), headers: { location: `https://${new URL(req.base).hostname}${req.path}` } };
    } else if (switched && p === '/next.html') {
      // v1.3.9: the preview's old URL is a 308 to the root, its query kept, no-cache, no CSP.
      const q = req.path.includes('?') ? req.path.slice(req.path.indexOf('?')) : '';
      res = { status: 308, body: Buffer.alloc(0), headers: lower({ ...sec, 'Cache-Control': mods.headers.CACHE_DEFAULT, Location: `/${q}` }) };
    } else if (p.startsWith('/v1/') && !file) {
      // v1.3.9: a missing file under /v1/ is the server's /v1/ page, under the classic policy.
      const mime = 'text/html; charset=utf-8';
      res = answer(404, mods.v1page.V1_PAGE, mime, mods.headers.CACHE_DEFAULT, mods.headers.cspHeaders('v1/index.html', mime));
    } else if (p === '/sw.js' && !file) res = answer(200, mods.tombstone.TOMBSTONE_JS, 'text/javascript; charset=utf-8', mods.headers.CACHE_DEFAULT);
    else if (p === '/api/health') res = answer(200, '{"ok":true,"reminders":"off"}', 'application/json; charset=utf-8', mods.headers.CACHE_API);
    else if (file) {
      const mime = mods.mime.mimeFor(file);
      res = answer(200, read(file), mime, expectedCacheControl(file, mods.headers), mods.headers.cspHeaders(file, mime));
    } else res = answer(404, 'Not found\n', 'text/plain; charset=utf-8', mods.headers.CACHE_DEFAULT);
    if (res.status === 200 && p !== '/api/health') {
      // ETag, 304 and gzip as the server does them, so the origin-only checks pass in the canned world too.
      const etag = `"${createHash('sha256').update(res.body).digest('base64url')}"`;
      const compressible = /^(text\/(html|css|javascript|markdown)|application\/json|image\/svg)/.test(res.headers['content-type']);
      const gz = res.body.length >= 1024 && compressible && /gzip/.test(req.headers['accept-encoding'] ?? '');
      if (compressible) res.headers.vary = 'Accept-Encoding';
      res.headers.etag = etag;
      if (req.headers['if-none-match'] === etag) res = { ...res, status: 304, body: Buffer.alloc(0) };
      else if (gz) res = { ...res, body: zlib.gzipSync(res.body), headers: { ...res.headers, 'content-encoding': 'gzip' } };
    }
    return change(req, res);
  };
  transport.calls = calls;
  return transport;
}

/** Run `fn(repo)` with a copy of the repository that has no sw.js (a rollback's checkout): the server answers its tombstone. */
async function withoutWorker(fn) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-nosw-'));
  try {
    fs.cpSync(path.join(REPO_ROOT, 'server'), path.join(tmp, 'server'), { recursive: true });
    for (const f of FILES.filter((x) => x !== 'sw.js')) fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true }), fs.copyFileSync(path.join(REPO_ROOT, f), path.join(tmp, f));
    return await fn(tmp);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const run = (transport, mode = 'origin', base = mode === 'origin' ? 'http://127.0.0.1:9' : 'https://fake.test') =>
  runChecks({ mode, base, repo: STAMPED, transport, modules: mods });
const runSwitch = (transport, mode = 'origin', modules = mods) =>
  runChecks({ mode, base: mode === 'origin' ? 'http://127.0.0.1:9' : 'https://fake.test', repo: STAMPED, transport, modules, ids: ['switch-over'] });
const byId = (results, id) => results.find((r) => r.id === id);
const failing = (results) => results.filter((r) => !r.ok).map((r) => r.id);
const setHeader = (res, name, value) => ({ ...res, headers: { ...res.headers, [name]: value } });
const onPath = (wanted, fn) => (req, res) => (req.path === wanted ? fn(res) : res);
const dropHeader = (res, name) => {
  const { [name]: _gone, ...headers } = res.headers;
  return { ...res, headers };
};

describe('parseArgs', () => {
  const cwd = path.resolve(os.tmpdir(), 'somewhere');
  test('--origin and --public, each alone, in both flag forms', () => {
    const a = parseArgs(['--origin', 'http://127.0.0.1:8385'], { cwd });
    assert.deepEqual([a.mode, a.base, a.json], ['origin', 'http://127.0.0.1:8385', false]);
    const b = parseArgs(['--public=https://todo.example.org/', '--json'], { cwd });
    assert.deepEqual([b.mode, b.base, b.json], ['public', 'https://todo.example.org', true]);
    assert.equal(parseArgs(['--origin', 'https://host.example.org'], { cwd }).base, 'https://host.example.org');
  });
  test('--repo defaults to the working directory and is resolved against it', () => {
    assert.equal(parseArgs(['--origin', 'http://h:1'], { cwd }).repo, cwd);
    assert.equal(parseArgs(['--origin', 'http://h:1', '--repo', 'sub'], { cwd }).repo, path.join(cwd, 'sub'));
  });
  test('neither mode, both modes and a repeated mode are usage errors', () => {
    assert.throws(() => parseArgs([], { cwd }), ToolError);
    assert.throws(() => parseArgs(['--json'], { cwd }), /exactly one/);
    assert.throws(() => parseArgs(['--origin', 'http://a:1', '--public', 'https://b.example.org'], { cwd }), /exactly one/);
    assert.throws(() => parseArgs(['--origin', 'http://a:1', '--origin', 'http://b:1'], { cwd }), /exactly one/);
  });
  test('--public takes an https host only; --origin takes no path, query, hash or credentials', () => {
    for (const bad of ['http://todo.example.org', 'https://todo.example.org/index.html', 'https://todo.example.org/?x=1', 'https://todo.example.org#a', ['https://', 'user', '@', 'todo.example.org'].join(''), 'https://todo.example.org:8443', 'todo.example.org']) {
      assert.throws(() => parseArgs(['--public', bad], { cwd }), ToolError, bad);
    }
    for (const bad of ['http://a:1/x', 'http://a:1/?q', 'http://a:1#h', ['http://u:p', 'a:1'].join('@'), 'ftp://a:1', 'a:1']) {
      assert.throws(() => parseArgs(['--origin', bad], { cwd }), ToolError, bad);
    }
  });
  test('an unknown flag and a missing value are usage errors, and --help wins over everything', () => {
    assert.throws(() => parseArgs(['--origin', 'http://a:1', '--bogus'], { cwd }), /unknown argument/);
    assert.throws(() => parseArgs(['--origin'], { cwd }), /needs a value/);
    assert.throws(() => parseArgs(['--origin', 'http://a:1', '--repo'], { cwd }), /needs a value/);
    assert.deepEqual(parseArgs(['--help', '--bogus'], { cwd }), { help: true });
  });
});

describe('probesFromHtml', () => {
  // Changes on purpose at the switch-over (v1.3.9): the root index.html is the new app's page, whose first script is its own boot script and
  // whose first stylesheet is the vendored fonts; its first script outside vendor/ is the boot script again (no repeats), so two picks.
  test('on the real index.html (the new app): the boot script first, the vendored fonts sheet, and no repeat', () => {
    const html = disk('index.html').toString('utf8');
    const probes = probesFromHtml(html);
    assert.deepEqual(probes, ['/src/boot/classic.js', '/vendor/fonts/2026-12-05/fonts.css']);
  });
  // v1.3.9 (item 7(a)): the base path of the page the HTML was delivered at.
  test('on classic\'s page at /v1/ (v1/index.html): the three picks live under /v1/, as a browser resolves them', () => {
    const probes = probesFromHtml(disk('v1/index.html').toString('utf8'), '/v1/');
    assert.deepEqual(probes, ['/v1/vendor/three/0.149.0/build/three.min.js?v=1.1', '/v1/css/todo.css?v=1.1', '/v1/js/globals.js?v=1.1']);
    assert.ok(mods.headers.isVersionedVendorPath(probes[0].split('?')[0].slice('/v1/'.length)), 'the first is a versioned vendor path under v1/');
  });
  test('the base path decides what a relative URL means and what counts as "outside vendor/"', () => {
    const html = '<script src="../x.js?v=1"></script><link rel="stylesheet" href="./a.css"><script src="/y.js"></script><script src="vendor/l.js"></script><script src="js/m.js"></script>';
    assert.deepEqual(probesFromHtml(html, '/v1/'), ['/x.js?v=1', '/v1/a.css', '/x.js?v=1'].filter((x, i, a) => a.indexOf(x) === i));
    assert.deepEqual(probesFromHtml('<script src="vendor/l.js"></script><script src="js/m.js"></script>', '/v1/'), ['/v1/vendor/l.js', '/v1/js/m.js']);
    assert.deepEqual(probesFromHtml('<script src="vendor/l.js"></script><script src="js/m.js"></script>'), ['/vendor/l.js', '/js/m.js'], 'the default base is the root');
    assert.deepEqual(probesFromHtml('<script src="vendor/l.js"></script><script src="/v1/vendor/z.js"></script><script src="js/m.js"></script>', '/v1/'), ['/v1/vendor/l.js', '/v1/js/m.js'], 'a /v1/vendor/ script is never the "outside vendor" pick');
    assert.deepEqual(probesFromHtml('<script src="//evil.example/x.js"></script><script src="https://e.example/y.js"></script>', '/v1/'), []);
  });
  test('planted HTML: a commented-out tag, rel=icon, another host, a module script', () => {
    const html = [
      '<!-- <script src="js/old.js?v=0"></script> -->',
      '<link rel="icon" href="img/favicon.ico">',
      '<link rel="stylesheet" href="https://fonts.example.org/x.css">',
      '<link rel="stylesheet" href="//cdn.example.org/y.css">',
      '<script src="https://cdn.example.org/lib.js"></script>',
      '<script type="module" src="/src/main.js?v=2"></script>',
      '<script>inline()</script>',
      "<link href='css/a.css?v=2' rel='stylesheet'>",
      '<script src="./js/app.js?v=2"></script>',
    ].join('\n');
    assert.deepEqual(probesFromHtml(html), ['/src/main.js?v=2', '/css/a.css?v=2', '/src/main.js?v=2'].filter((x, i, a) => a.indexOf(x) === i));
  });
  test('no script, no stylesheet: nothing to probe', () => {
    assert.deepEqual(probesFromHtml('<html><link rel="icon" href="a.ico"></html>'), []);
  });
});

describe('the cache expectation, the bytes diagnosis and the probe builder', () => {
  test('expectedCacheControl: immutable for a versioned vendor file, no-cache for the rest, no-store for the API', () => {
    const vendor = FILES.find((f) => mods.headers.isVersionedVendorPath(f));
    assert.ok(vendor, 'the repo has a versioned vendor file');
    assert.equal(expectedCacheControl(vendor, mods.headers), mods.headers.CACHE_IMMUTABLE);
    assert.equal(expectedCacheControl('vendor/MANIFEST.json', mods.headers), 'no-cache');
    assert.equal(expectedCacheControl('index.html', mods.headers), 'no-cache');
    assert.equal(expectedCacheControl('api/health', mods.headers), 'no-store');
  });
  test('diagnoseBytes: line endings, injected markup, the first differing byte', () => {
    const file = Buffer.from('<html>\n<body>hi</body>\n</html>\n');
    assert.match(diagnoseBytes(Buffer.from(file.toString().replace(/\n/g, '\r\n')), file, { isHtml: true }), /^line endings only/);
    assert.match(diagnoseBytes(Buffer.from(file.toString().replace('<body>', '<body><script>x()</script>')), file, { isHtml: true }), /^injected markup \(<script added: <script>\)$/);
    assert.match(diagnoseBytes(Buffer.from(file.toString().replace('<html>', '<html><style>a{}</style>')), file, { isHtml: true }), /<style added/);
    assert.match(diagnoseBytes(Buffer.from(`${file}<!-- cdn-cgi -->`), file, { isHtml: true }), /cdn-cgi added/);
    assert.match(diagnoseBytes(Buffer.from(`${file} `), file, { isHtml: true }), /first difference at byte 31 \(served 32 bytes, the file 31\)/);
    // a script word in a file that is not HTML is not "injected markup"
    assert.match(diagnoseBytes(Buffer.from('a <script'), Buffer.from('a b'), { isHtml: false }), /^first difference at byte 2/);
    // an already-present marker is not an injection
    const withScript = Buffer.from('<script>1</script>x');
    assert.match(diagnoseBytes(Buffer.from('<script>1</script>y'), withScript, { isHtml: true }), /^first difference at byte 18/);
  });
  test('diagnoseBytes names the added tag: a planted beacon script and a planted inline script, cut to 120 characters, no control characters', () => {
    const file = Buffer.from('<html>\n<script src="js/a.js"></script>\n<body>hi</body>\n</html>\n');
    const beacon = '<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon=\'{"token": "x"}\'></script>';
    const served = Buffer.from(file.toString().replace('</body>', `${beacon}</body>`));
    const d = diagnoseBytes(served, file, { isHtml: true });
    assert.ok(d.startsWith('injected markup (<script added: <script defer src="https://static.cloudflareinsights.com/beacon.min.js"'), d);
    assert.ok(!d.includes('</body>') && !d.includes('hi'), `nothing past the tag: ${d}`);
    const inline = diagnoseBytes(Buffer.from(file.toString().replace('<body>', '<body><script>window.\u0007x = 1;</script>')), file, { isHtml: true });
    assert.equal(inline, 'injected markup (<script added: <script>)', 'the file\'s own <script src> is skipped, the added one is named');
    const long = diagnoseBytes(Buffer.from(file.toString().replace('<body>', `<body><script data-x="${'a'.repeat(300)}">`)), file, { isHtml: true });
    assert.ok(long.length < 200 && /\.\.\.\)$/.test(long), long);
    const ctl = diagnoseBytes(Buffer.from(file.toString().replace('<body>', '<body><script\u0001\nx="1">')), file, { isHtml: true });
    assert.equal(ctl, 'injected markup (<script added: <scriptx="1">)');
  });
  test('judgeHsts: the server\'s value, an edge max-age of at least 15552000 with extras, never 15551999, never in origin mode', () => {
    assert.equal(judgeHsts('max-age=31536000'), 'server');
    assert.equal(judgeHsts('max-age=15552000'), 'edge');
    assert.equal(judgeHsts('max-age=15552000; includeSubDomains; preload'), 'edge');
    assert.equal(judgeHsts('max-age=63072000; includeSubDomains'), 'edge');
    assert.equal(judgeHsts('max-age=15551999'), null);
    assert.equal(judgeHsts('includeSubDomains; max-age=15551999'), null);
    assert.equal(judgeHsts('xmax-age=99999999'), null);
    assert.equal(judgeHsts(undefined), null);
    assert.equal(judgeHsts(''), null);
    assert.equal(judgeHsts('max-age=31536000', { strict: true }), 'server');
    assert.equal(judgeHsts('max-age=15552000', { strict: true }), null);
  });
  test('buildPrivateProbes: a file probe for each DEV_ONLY entry that has a file, and a written skip for one that has none', () => {
    const probes = buildPrivateProbes(REPO_ROOT, mods.allowlist.DEV_ONLY);
    const paths = probes.map((p) => p.path);
    const harness = fs.readdirSync(path.join(REPO_ROOT, 'tests', 'harness')).sort()[0];
    assert.ok(paths.includes(`/tests/harness/${harness}`), 'the first harness file on disk');
    assert.ok(paths.includes('/tests/harness/') && paths.includes('/node_modules/') && paths.includes('/docs/'));
    // v1.3.1: src/ is served (in SITE), so it is no private probe; /real.html is a fixed one; tools/ is a private directory with a file probe.
    assert.ok(!paths.includes('/src/'), 'src/ is no probe');
    assert.ok(paths.includes('/real.html'), '/real.html is a fixed probe');
    assert.ok(paths.includes('/tools/'), '/tools/ is a probe');
    assert.ok(paths.some((p) => p.startsWith('/tools/') && p !== '/tools/'), 'one probe is a file under /tools/');
    for (const fixed of ['/package.json', '/deploy/.env', '/.git/HEAD', '/__dev/fault', '/..%2fpackage.json', '/%2e%2e/package.json', '/index.html%00']) {
      assert.ok(paths.includes(fixed), fixed);
    }
    // Changes on purpose at the switch-over (v1.3.9, item 7(c)): classic's old root paths are private probes (404), /next.html is not (it is a 308),
    // and the encoded traversal probes start inside an allowed directory (/src/, /v1/) again.
    for (const fixed of ['/js/app.js', '/css/styles.css', '/src/..%2f..%2fpackage.json', '/src%5cmain.js', '/v1/..%2f..%2fpackage.json']) assert.ok(paths.includes(fixed), fixed);
    for (const gone of ['/js/..%2f..%2fpackage.json', '/js%5capp.js', '/next.html']) assert.ok(!paths.includes(gone), `${gone} is not a probe`);
    assert.equal(probes.find((p) => p.path === '/tools/')?.note, undefined, 'tools/ has files on disk, so no skip note');
    // a scratch repo: one dir with a file deep inside (the first sorted file), one without any file
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-probes-'));
    try {
      fs.mkdirSync(path.join(tmp, 'tests', 'harness', 'b'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'tests', 'harness', 'b', 'z.html'), 'x');
      fs.writeFileSync(path.join(tmp, 'tests', 'harness', 'c.html'), 'x');
      fs.writeFileSync(path.join(tmp, 'tests', 'harness', '.hidden'), 'x');
      const own = buildPrivateProbes(tmp, mods.allowlist.DEV_ONLY);
      assert.ok(own.some((p) => p.path === '/tests/harness/b/z.html'), 'sorted, depth first: b/ before c.html');
      assert.ok(!own.some((p) => p.path.includes('.hidden')));
      assert.match(own.find((p) => p.path === '/tools/').note, /no file under tools\/ on disk/);
      assert.match(own.find((p) => p.path === '/docs/').note, /no file under docs\//);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
  test('show() cuts and cleans a value', () => {
    assert.equal(show('a\u0007b\r\nc'), 'a?b??c');
    assert.equal(show('x'.repeat(300)).length, 100);
  });
});

describe('judgeCsp', () => {
  const X = mods.headers.CLASSIC_CSP;
  test('right, missing, both headers, Report-Only alone, an extra directive, a changed value, a header on a non-HTML file', () => {
    assert.equal(judgeCsp({ enforced: X, reportOnly: undefined, expected: X }), null);
    assert.match(judgeCsp({ enforced: undefined, reportOnly: undefined, expected: X }), /no Content-Security-Policy/);
    assert.match(judgeCsp({ enforced: X, reportOnly: "script-src 'none'; report-uri https://csp-reporting.example/r", expected: X }), /a Report-Only policy the server didn't send \(an edge feature such as Page Shield\?\)/);
    assert.match(judgeCsp({ enforced: undefined, reportOnly: X, expected: X }), /CSP_MODE is set to report-only/);
    const extra = judgeCsp({ enforced: `${X}; report-uri https://csp-reporting.example/r`, reportOnly: undefined, expected: X });
    assert.match(extra, /directives added: report-uri/);
    assert.ok(!extra.includes('csp-reporting'), 'a directive name only, never its value');
    assert.match(judgeCsp({ enforced: X.replace("'self'", "'none'"), reportOnly: undefined, expected: X }), /changed value/);
    assert.match(judgeCsp({ enforced: X, reportOnly: undefined, expected: undefined }), /not HTML/);
    assert.equal(judgeCsp({ enforced: undefined, reportOnly: undefined, expected: undefined }), null);
  });
});

describe('each check on canned responses', () => {
  test('the canned world passes every judge of both modes', async () => {
    const o = await run(world());
    assert.deepEqual(failing(o), [], JSON.stringify(o.filter((r) => !r.ok)));
    assert.deepEqual(o.map((r) => r.id), [...ORIGIN_IDS]);
    const p = await run(world(), 'public');
    assert.deepEqual(p.map((r) => r.id), [...PUBLIC_IDS]);
    assert.deepEqual(failing(p), [], JSON.stringify(failing(p)));
  });

  test('a check that reads nothing fails: a world that answers 404 to everything fails every file check', async () => {
    const r = await run(world({ change: (req, res) => ({ ...res, status: 404 }) }));
    for (const id of ['content-type', 'csp', 'bytes', 'sw-js', 'precache', 'health']) assert.equal(byId(r, id).ok, false, id);
  });

  test('both CSP headers fail with the Page Shield text; Report-Only alone fails with the CSP_MODE text; an extra directive fails', async () => {
    const html = (req) => /^\/(index\.html)?$/.test(req.path);
    const both = await run(world({ change: (req, res) => (html(req) ? setHeader(res, 'content-security-policy-report-only', "script-src 'none'; report-uri https://csp-reporting.example/r") : res) }));
    assert.deepEqual(failing(both), ['csp']);
    assert.match(byId(both, 'csp').detail, /Page Shield/);
    const only = await run(world({ change: (req, res) => (html(req) ? setHeader(dropHeader(res, 'content-security-policy'), 'content-security-policy-report-only', mods.headers.CLASSIC_CSP) : res) }));
    assert.deepEqual(failing(only), ['csp']);
    assert.match(byId(only, 'csp').detail, /CSP_MODE is set to report-only/);
    const extra = await run(world({ change: (req, res) => (html(req) ? setHeader(res, 'content-security-policy', `${mods.headers.CLASSIC_CSP}; report-uri https://x.example/`) : res) }));
    assert.deepEqual(failing(extra), ['csp']);
    const onJs = await run(world({ change: (req, res) => (req.path === '/src/main.js' ? setHeader(res, 'content-security-policy', 'default-src none') : res) }));
    assert.deepEqual(failing(onJs), ['csp']);
  });

  test('Clear-Site-Data on any response fails security-headers', async () => {
    for (const where of ['/', '/mp-check-host-404', '/sw.js']) {
      const r = await run(world({ change: (req, res) => (req.path === where ? setHeader(res, 'clear-site-data', '"storage"') : res) }));
      assert.deepEqual(failing(r), ['security-headers'], where);
      assert.match(byId(r, 'security-headers').detail, /Clear-Site-Data present/);
    }
  });

  test('Clear-Site-Data and X-MP-Root on ANY response fetched fail security-headers, and the detail names the path (FX-1)', async () => {
    // The three paths above are not the only ones a browser would act on: a rule at the edge on /index.html or on the scripts
    // would delete every user's data. Each path below is one the run fetches for another check, never one of the three.
    const wheres = ['/index.html', '/src/main.js', '/styles/base.css', '/api/health', '/vendor/MANIFEST.json'].filter((p) => p === '/api/health' || FILES.some((f) => urlPathOf(f) === p));
    assert.ok(wheres.length >= 4, 'the paths to plant exist');
    for (const mode of ['origin', 'public']) {
      for (const where of wheres) {
        for (const [header, text] of [['clear-site-data', 'Clear-Site-Data present'], ['x-mp-root', 'X-MP-Root present']]) {
          const r = await run(world({ change: (req, res) => (req.path === where ? setHeader(res, header, header === 'x-mp-root' ? '/a/folder' : '"*"') : res) }), mode);
          assert.deepEqual(failing(r), ['security-headers'], `${mode} ${where} ${header}`);
          const detail = byId(r, 'security-headers').detail;
          assert.ok(detail.includes(`${where}: ${text}`), `${mode} ${where}: the detail names the path (${detail})`);
          assert.ok(!detail.includes('/a/folder'), 'the X-MP-Root value is never printed');
        }
      }
    }
    // The other scheme's response counts too (the https-redirect probes), and a clean run says how many responses it judged.
    const http = await run(world({ change: (req, res) => (req.base.startsWith('http://') ? setHeader(res, 'clear-site-data', '"storage"') : res) }), 'public');
    assert.deepEqual(failing(http), ['security-headers']);
    assert.match(byId(http, 'security-headers').detail, /Clear-Site-Data present/);
    const clean = await run(world());
    assert.match(byId(clean, 'security-headers').detail, /absent from all \d+ responses fetched/);
    assert.deepEqual(clean.map((x) => x.id), [...ORIGIN_IDS], 'security-headers keeps its place in the list');
  });

  test('Cloudflare Web Analytics\' beacon in the HTML: a warning in public mode, a failure in origin mode; any other script still fails (2026-12-13)', async () => {
    // The tag as the homelab's edge injected it before </body> (the token and hash are made up here).
    const BEACON = '<script type="module" src="https://static.cloudflareinsights.com/beacon.min.js/vcd15cbe7772f49c399c6a5babf22c1241717689176015" integrity="sha512-abc" data-cf-beacon=\'{"version":"2024.11.0","token":"0123abcd","r":1}\' crossorigin="anonymous"></script>';
    const inject = (tag) => (req, res) => {
      const p = req.path.split('?')[0];
      if ((p === '/' || p === '/index.html') && res.status === 200 && !res.headers['content-encoding']) {
        return { ...res, body: Buffer.from(res.body.toString('latin1').replace('</body>', `${tag}</body>`), 'latin1') };
      }
      return res;
    };
    const pub = await run(world({ change: inject(BEACON) }), 'public');
    assert.deepEqual(failing(pub), []);
    const b = byId(pub, 'bytes');
    assert.equal(b.warn, true, 'a warning, never a plain pass');
    assert.match(b.detail, /Cloudflare Web Analytics' beacon is taken out of \/ and \/index\.html/);
    const origin = await run(world({ change: inject(BEACON) }), 'origin');
    assert.ok(failing(origin).includes('bytes'), 'the origin never injects it, so there it is a failure (gzip fails too: the canned injection skips the gzipped body)');
    // Changes on purpose in v1.7.1: `precache` judges the same page (asked with ?b=), so what `bytes` refuses, it refuses.
    for (const other of ['<script src="https://example.test/beacon.min.js"></script>', '<script>x()</script>', BEACON.replace('static.cloudflareinsights.com', 'static.cloudflareinsights.com.evil.test')]) {
      assert.deepEqual(failing(await run(world({ change: inject(other) }), 'public')), ['precache', 'bytes'], other);
    }
    // the edge's line break with the tag (the live hostname at the cutover: one byte more than the file without it), on either side
    for (const spelled of [`${BEACON}\n`, `\n${BEACON}`, `${BEACON}\r\n`]) {
      const r = await run(world({ change: inject(spelled) }), 'public');
      assert.deepEqual(failing(r), [], JSON.stringify(spelled.slice(-14)));
      assert.equal(byId(r, 'bytes').warn, true);
    }
    // but never two line breaks, nor a line break that isn't next to the tag
    assert.deepEqual(failing(await run(world({ change: inject(`\n${BEACON}\n`) }), 'public')), ['precache', 'bytes']);
    const both = await run(world({ change: inject(`${BEACON}<script>x()</script>`) }), 'public');
    assert.deepEqual(failing(both), ['precache', 'bytes'], 'the beacon is taken out, the other script still fails');
    assert.equal(byId(await run(world(), 'public'), 'bytes').warn, undefined, 'no beacon, no warning');
  });

  test('a changed or missing security header fails security-headers, and HSTS is judged by hsts alone', async () => {
    const changed = await run(world({ change: (req, res) => (req.path === '/' ? setHeader(res, 'x-content-type-options', 'sniff') : res) }));
    assert.deepEqual(failing(changed), ['security-headers']);
    const missing = await run(world({ change: (req, res) => (req.path === '/sw.js' ? dropHeader(res, 'permissions-policy') : res) }));
    assert.deepEqual(failing(missing), ['security-headers']);
    const hsts = await run(world({ change: (req, res) => setHeader(res, 'strict-transport-security', 'max-age=1') }));
    assert.deepEqual(failing(hsts), ['hsts']);
    const noHsts = await run(world({ change: (req, res) => dropHeader(res, 'strict-transport-security') }));
    assert.deepEqual(failing(noHsts), ['hsts']);
    // origin mode stays exact: the edge's 6-month value is accepted only by --public
    const edge = await run(world({ change: (req, res) => setHeader(res, 'strict-transport-security', 'max-age=15552000; includeSubDomains') }));
    assert.deepEqual(failing(edge), ['hsts']);
  });

  test('a dev response: X-MP-Root fails security-headers, and its value (a planted path) is in neither the text nor the --json output', async () => {
    const planted = ['', 'srv', 'planted-root-xyz'].join('/');
    const transport = world({ change: (req, res) => setHeader(res, 'x-mp-root', encodeURIComponent(planted)) });
    const r = await run(transport);
    assert.deepEqual(failing(r), ['security-headers']);
    assert.match(byId(r, 'security-headers').detail, /X-MP-Root present \(a --dev server\)/);
    for (const flags of [[], ['--json']]) {
      const lines = [];
      const code = await main(['--origin', 'http://127.0.0.1:9', '--repo', STAMPED, ...flags], { transport, out: (l) => lines.push(l), err: (l) => lines.push(l) });
      assert.equal(code, 1);
      const text = lines.join('\n');
      assert.ok(!text.includes('planted-root-xyz') && !text.includes(encodeURIComponent(planted)), text);
    }
  });

  test('the cache expectation: a changed Cache-Control, and a missing one, fail cache-control; an added max-age is named', async () => {
    const r = await run(world({ change: (req, res) => (req.path === '/styles/base.css' ? setHeader(res, 'cache-control', 'no-cache, max-age=14400') : res) }));
    assert.deepEqual(failing(r), ['cache-control']);
    assert.match(byId(r, 'cache-control').detail, /added max-age or s-maxage/);
    const vendor = FILES.find((f) => mods.headers.isVersionedVendorPath(f));
    const r2 = await run(world({ change: (req, res) => (req.path === urlPathOf(vendor) ? setHeader(res, 'cache-control', 'no-cache') : res) }));
    assert.deepEqual(failing(r2), ['cache-control']);
    const r3 = await run(world({ change: (req, res) => (req.path === '/api/health' ? setHeader(res, 'cache-control', 'no-cache') : res) }));
    assert.deepEqual(failing(r3), ['cache-control']);
  });

  test('a private path answered 200 fails private-paths; a 403 challenge in public mode is the challenge failure, never a pass', async () => {
    const leak = await run(world({ change: (req, res) => (req.path === '/package.json' ? { ...res, status: 200 } : res) }));
    assert.deepEqual(failing(leak), ['private-paths']);
    assert.match(byId(leak, 'private-paths').detail, /\/package\.json: status 200, expected 404/);
    const challenged = await run(world({ change: (req, res) => (req.path === '/.env' ? { ...setHeader(res, 'cf-mitigated', 'challenge'), status: 403 } : res) }), 'public');
    assert.deepEqual(failing(challenged), ['private-paths']);
    assert.match(byId(challenged, 'private-paths').detail, /challenged by the edge/);
    // a plain 403 from the edge's firewall is accepted in public mode and refused in origin mode
    const plain403 = (req, res) => (req.path === '/.env' ? { ...res, status: 403 } : res);
    assert.deepEqual(failing(await run(world({ change: plain403 }), 'public')), []);
    assert.deepEqual(failing(await run(world({ change: plain403 }))), ['private-paths']);
    // a redirect or a 200 is never a pass
    for (const status of [200, 301, 302]) {
      const r = await run(world({ change: (req, res) => (req.path === '/docs/' ? { ...res, status } : res) }), 'public');
      assert.deepEqual(failing(r), ['private-paths'], String(status));
    }
  });

  test('a challenge page on every request is the one failure, "challenged by the edge", with no other check run', async () => {
    const page = (req, res) => ({ status: 403, body: Buffer.from('<html>Just a moment...</html>'), headers: { 'content-type': 'text/html; charset=UTF-8' } });
    const r = await run(world({ change: page }), 'public');
    assert.deepEqual(r.map((x) => [x.id, x.ok]), [['challenge', false]]);
    assert.match(r[0].detail, /challenged by the edge/);
    const header = await run(world({ change: (req, res) => setHeader(res, 'cf-mitigated', 'challenge') }), 'public');
    assert.deepEqual(header.map((x) => x.id), ['challenge']);
  });

  test('a TLS error on / in public mode is `reachable` with its code, never `challenge` (FX-5)', async () => {
    for (const code of ['CERT_HAS_EXPIRED', 'ERR_TLS_CERT_ALTNAME_INVALID', 'ENOTFOUND', 'ECONNREFUSED']) {
      const inner = world();
      const transport = async (req) => {
        if (req.path === '/') throw Object.assign(new Error('certificate for /secret/path'), { code });
        return inner(req);
      };
      const r = await run(transport, 'public');
      assert.deepEqual(r.map((x) => [x.id, x.ok]), [['reachable', false]], code);
      assert.equal(r[0].detail, `/: request failed (${code})`);
      assert.ok(!JSON.stringify(r).includes('secret'), 'the error message is never printed');
    }
  });

  test('a TLS error fails the check that met it, and only that one', async () => {
    const inner = world();
    const transport = async (req) => {
      if (req.path === '/src/main.js') throw Object.assign(new Error('certificate has expired for /secret/path'), { code: 'CERT_HAS_EXPIRED' });
      return inner(req);
    };
    const r = await run(transport);
    assert.deepEqual(failing(r).sort(), ['bytes', 'cache-control', 'content-type', 'csp']);
    assert.match(byId(r, 'content-type').detail, /\/src\/main\.js: request failed \(CERT_HAS_EXPIRED\)/);
    assert.ok(!JSON.stringify(r).includes('secret'), 'the error message is never printed');
    const probe = async (req) => {
      if (req.path === '/package.json') throw Object.assign(new Error('x'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' });
      return inner(req);
    };
    assert.deepEqual(failing(await run(probe)), ['private-paths']);
  });

  // Changes on purpose in v1.7.1: the repository has a sw.js, so the tombstone's cases run on a copy without one.
  test('sw-js: wrong type, a CSP, another body; and a repository sw.js is what it must serve', async () => {
    await withoutWorker(async (tmp) => {
      const check = (change) => runChecks({ mode: 'origin', base: 'http://127.0.0.1:9', repo: tmp, transport: world({ repo: tmp, change }) });
      const onWorker = (fn) => (req, res) => (req.path === '/sw.js' ? fn(res) : res);
      assert.deepEqual(failing(await check()), [], 'the tombstone, for a repository without a sw.js');
      assert.deepEqual(failing(await check(onWorker((res) => ({ ...res, body: Buffer.from('//x') })))), ['sw-js']);
      assert.deepEqual(failing(await check(onWorker((res) => setHeader(res, 'content-security-policy', mods.headers.CLASSIC_CSP)))), ['sw-js']);
      assert.deepEqual(failing(await check(onWorker((res) => setHeader(res, 'content-type', 'text/plain')))), ['sw-js']);
    });
    // the repository's own: the tombstone is not it
    const tombstone = onPath('/sw.js', (res) => ({ ...res, body: Buffer.from(mods.tombstone.TOMBSTONE_JS) }));
    assert.equal(byId(await run(world({ change: tombstone })), 'sw-js').ok, false, 'the tombstone is served but the repository has its own sw.js');
    assert.equal(byId(await run(world()), 'sw-js').ok, true);
  });

  test('health: misconfigured by name, an unexpected value, ok false, not JSON, a bad status', async () => {
    const health = (body, extra = {}) => world({ change: (req, res) => (req.path === '/api/health' ? { ...res, body: Buffer.from(body), ...extra } : res) });
    const mis = byId(await run(health('{"ok":true,"reminders":"misconfigured"}')), 'health');
    assert.equal(mis.ok, false);
    assert.match(mis.detail, /^reminders: misconfigured/);
    const odd = byId(await run(health('{"ok":true,"reminders":"perhaps"}')), 'health');
    assert.equal(odd.detail, 'reminders: unexpected value');
    assert.equal(byId(await run(health('{"ok":false,"reminders":"off"}')), 'health').ok, false);
    assert.equal(byId(await run(health('nope')), 'health').ok, false);
    assert.equal(byId(await run(health('{"ok":true,"reminders":"on"}')), 'health').ok, true);
    assert.equal(byId(await run(health('{}', { status: 500 })), 'health').ok, false);
  });

  // v1.9.1: the server names feedback only while it isn't off, so there are three answers: none, on and misconfigured.
  test('health: without "feedback" the detail is as before, "on" is named, "misconfigured" fails by name', async () => {
    const health = (body) => world({ change: (req, res) => (req.path === '/api/health' ? { ...res, body: Buffer.from(body) } : res) });
    const of = async (body) => byId(await run(health(body)), 'health');
    assert.deepEqual(await of('{"ok":true,"reminders":"off"}'), { id: 'health', ok: true, detail: 'ok, reminders off' });
    assert.equal((await of('{"ok":true,"reminders":"on","feedback":"on"}')).detail, 'ok, reminders on, feedback on');
    assert.equal((await of('{"ok":true,"reminders":"off","feedback":"on"}')).detail, 'ok, reminders off, feedback on');
    const mis = await of('{"ok":true,"reminders":"on","feedback":"misconfigured"}');
    assert.equal(mis.ok, false);
    assert.match(mis.detail, /^feedback: misconfigured/);
    for (const odd of ['"off"', '"perhaps"', 'true', 'null']) {
      const r = await of(`{"ok":true,"reminders":"off","feedback":${odd}}`);
      assert.deepEqual([r.ok, r.detail], [false, 'feedback: unexpected value'], odd);
    }
    // Both wrong: the reminders line comes first.
    assert.match((await of('{"ok":true,"reminders":"misconfigured","feedback":"misconfigured"}')).detail, /^reminders: misconfigured/);
  });

  test('public mode: an IP literal is a warning, the checks still run', async () => {
    const r = await run(world(), 'public', 'https://203.0.113.9');
    assert.equal(r[0].id, 'public-host');
    assert.equal(r[0].ok, true);
    assert.equal(r[0].warn, true);
    assert.deepEqual(r.slice(1).map((x) => x.id), [...PUBLIC_IDS]);
  });

  test('https-redirect: 301 to the same host over https with path and query kept; anything else fails', async () => {
    const ok = await run(world(), 'public');
    assert.equal(byId(ok, 'https-redirect').ok, true);
    const bad = (mutate) => world({ change: (req, res) => (req.base.startsWith('http://') ? mutate(req, res) : res) });
    const found = await run(bad((req, res) => ({ ...res, status: 302 })), 'public');
    assert.deepEqual(failing(found), ['https-redirect']);
    const other = await run(bad((req, res) => setHeader(res, 'location', `https://evil.example${req.path}`)), 'public');
    assert.deepEqual(failing(other), ['https-redirect']);
    const lost = await run(bad((req, res) => setHeader(res, 'location', 'https://fake.test/')), 'public');
    assert.deepEqual(failing(lost), ['https-redirect'], 'the query of /index.html?x=1 is lost');
    const plain = await run(bad((req, res) => ({ ...res, status: 200, headers: {} })), 'public');
    assert.deepEqual(failing(plain), ['https-redirect']);
  });

  test('cache-as-delivered probes what the delivered HTML names, and prints cf-cache-status without failing', async () => {
    const t = world({ change: (req, res) => setHeader(res, 'cf-cache-status', 'DYNAMIC') });
    const r = await run(t, 'public');
    assert.equal(byId(r, 'cache-as-delivered').ok, true);
    assert.match(byId(r, 'cache-as-delivered').detail, /cf-cache-status: DYNAMIC/);
    const asked = t.calls.map((c) => c.path);
    assert.ok(asked.some((p) => /^\/v1\/js\/globals\.js\?v=/.test(p)), 'a probe with its query');
    assert.ok(asked.some((p) => /^\/v1\/vendor\/.*\.js\?v=/.test(p)));
    const added = await run(world({ change: (req, res) => (req.path === '/' ? setHeader(res, 'cache-control', 'no-cache, s-maxage=60') : res) }), 'public');
    // Changes on purpose in v1.7.1: / is one of the three paths of `edge-cache`, which wants exactly no-cache.
    assert.deepEqual(failing(added).sort(), ['cache-as-delivered', 'cache-control', 'edge-cache']);
    assert.match(byId(added, 'cache-as-delivered').detail, /added max-age or s-maxage/);
  });

  // v1.3.9 (item 7(b)): /next.html is a 308 now, so it is no longer probed; classic's /v1/ page and what it names are.
  test('cache-as-delivered fetches /v1/ and probes it and what it names (resolved against /v1/), without repeats, and no longer /next.html', async () => {
    const t = world();
    const r = await run(t, 'public');
    assert.equal(byId(r, 'cache-as-delivered').ok, true, JSON.stringify(byId(r, 'cache-as-delivered')));
    const v1 = probesFromHtml(disk('v1/index.html').toString('utf8'), '/v1/');
    assert.equal(v1.length, 3);
    const expected = new Set(['/', '/index.html', ...probesFromHtml(disk('index.html').toString('utf8')), '/v1/', ...v1]);
    assert.match(byId(r, 'cache-as-delivered').detail, new RegExp(`^${expected.size} paths are delivered`));
    const asked = t.calls.map((c) => c.path);
    for (const p of ['/v1/', ...v1]) assert.ok(asked.includes(p), `${p} was fetched`);
    const noNext = await run(world({ change: (req, res) => (req.path === '/next.html' ? { ...res, status: 308 } : res) }), 'public');
    assert.equal(byId(noNext, 'cache-as-delivered').ok, true, 'a /next.html that is not a 200 is no problem of cache-as-delivered');
    const gone = await run(world({ change: (req, res) => (req.path === '/v1/' ? { ...res, status: 404 } : res) }), 'public');
    assert.equal(byId(gone, 'cache-as-delivered').ok, false);
    assert.match(byId(gone, 'cache-as-delivered').detail, /\/v1\/: status 404, expected 200/);
    const down = await run(world({ change: (req, res) => { if (req.path === '/v1/') throw new Error('boom'); return res; } }), 'public');
    assert.equal(byId(down, 'cache-as-delivered').ok, false);
    assert.match(byId(down, 'cache-as-delivered').detail, /\/v1\/: request failed/);
    const added = await run(world({ change: (req, res) => (req.path === v1[2] ? setHeader(res, 'cache-control', 'public, max-age=60') : res) }), 'public');
    assert.ok(failing(added).includes('cache-as-delivered'), 'what /v1/ names is judged too');
    assert.match(byId(added, 'cache-as-delivered').detail, /\/v1\/js\/globals\.js\?v=1\.1: delivered Cache-Control/);
  });

  test('runChecks refuses a folder that is not the repository, naming the module and no path', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-notrepo-'));
    try {
      await assert.rejects(
        runChecks({ mode: 'origin', base: 'http://127.0.0.1:9', repo: tmp, transport: world() }),
        (err) => err instanceof ToolError && /server\/lib\/headers\.mjs/.test(err.message) && !err.message.includes(tmp),
      );
      const lines = [];
      const code = await main(['--origin', 'http://127.0.0.1:9', '--repo', tmp], { out: (l) => lines.push(l), err: (l) => lines.push(l) });
      assert.equal(code, 2);
      assert.ok(!lines.join('\n').includes(tmp));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

// v1.3.9 (item 7(d)): the `switch-over` check's judge on canned responses. It is registered, and runs where a mode's list names it.
describe('switch-over', () => {
  const sw = (change) => world({ switched: true, change });
  const only = async (t, mode, modules) => {
    const r = await runSwitch(t, mode, modules);
    assert.deepEqual(r.map((x) => x.id), ['switch-over']);
    return r[0];
  };
  const on = (path_, fn) => (req, res) => (req.path === path_ ? fn(res) : res);

  test('a correct server passes in both modes, and the three probes are asked (the page the check expects is mods.v1page\'s)', async () => {
    for (const mode of ['origin', 'public']) {
      const t = sw();
      const r = await only(t, mode);
      assert.equal(r.ok, true, r.detail);
      assert.equal(r.warn, undefined);
      const asked = t.calls.map((c) => c.path);
      for (const p of ['/next.html', '/next.html?v2', '/v1/mp-check-host-missing']) assert.ok(asked.includes(p), `${p} was asked`);
    }
  });

  test('a /next.html that is still a 200 page (the preview), a 301, a 404 and a failed request each fail', async () => {
    const preview = await only(world({ switched: false })); // a world where /next.html is still not a route: the static 404
    assert.equal(preview.ok, false, 'no 308');
    assert.match(preview.detail, /\/next\.html: status 404, expected 308/);
    const page = await only(sw(on('/next.html', (res) => ({ ...res, status: 200 }))));
    assert.equal(page.ok, false, 'the preview page');
    assert.match(page.detail, /\/next\.html: status 200, expected 308/);
    const r301 = await only(sw(on('/next.html', (res) => ({ ...res, status: 301 }))));
    assert.equal(r301.ok, false);
    assert.match(r301.detail, /\/next\.html: status 301, expected 308/);
    assert.match((await only(sw(on('/next.html', (res) => ({ ...res, status: 404 }))))).detail, /status 404, expected 308/);
    const down = await only(sw((req, res) => { if (req.path === '/next.html') throw Object.assign(new Error('x'), { code: 'ECONNRESET' }); return res; }));
    assert.match(down.detail, /\/next\.html: request failed \(ECONNRESET\)/);
  });

  test('a 308 without no-cache, with a CSP, with a Report-Only CSP, or with another Location fails, each naming its own reason', async () => {
    const cases = [
      [(res) => setHeader(res, 'cache-control', 'public, max-age=60'), /\/next\.html: Cache-Control is public, max-age=60/],
      [(res) => dropHeader(res, 'cache-control'), /\/next\.html: Cache-Control is , expected no-cache/],
      [(res) => setHeader(res, 'content-security-policy', "default-src 'none'"), /\/next\.html: a CSP header is present/],
      [(res) => setHeader(res, 'content-security-policy-report-only', "default-src 'none'"), /\/next\.html: a CSP header is present/],
      [(res) => setHeader(res, 'location', '/index.html'), /\/next\.html: Location is \/index\.html, expected \//],
      [(res) => setHeader(res, 'location', 'https://evil.example/'), /Location is https:\/\/evil\.example\/, expected \//],
    ];
    for (const [fn, message] of cases) {
      const r = await only(sw(on('/next.html', fn)));
      assert.equal(r.ok, false, String(message));
      assert.match(r.detail, message);
    }
  });

  test('/next.html?v2 must keep its query in Location', async () => {
    const r = await only(sw(on('/next.html?v2', (res) => setHeader(res, 'location', '/'))));
    assert.equal(r.ok, false);
    assert.match(r.detail, /\/next\.html\?v2: Location is \/, expected \/\?v2/);
    assert.match((await only(sw(on('/next.html?v2', (res) => ({ ...res, status: 200 }))))).detail, /\/next\.html\?v2: status 200, expected 308/);
  });

  test('a missing file under /v1/ must answer 404 with the page: a plain-text 404, a 200, a changed or scripted page, another type or Cache-Control fail', async () => {
    const miss = '/v1/mp-check-host-missing';
    const plain = await only(sw(on(miss, (res) => ({ ...setHeader(res, 'content-type', 'text/plain; charset=utf-8'), body: Buffer.from('Not found\n') }))));
    assert.equal(plain.ok, false);
    assert.match(plain.detail, /Content-Type is text\/plain; charset=utf-8, expected text\/html/);
    assert.match(plain.detail, /the body is not the server's \/v1\/ page/);
    assert.match((await only(sw(on(miss, (res) => ({ ...res, status: 200 }))))).detail, /status 200, expected 404/);
    const scripted = await only(sw(on(miss, (res) => ({ ...res, body: Buffer.from(mods.v1page.V1_PAGE.replace('</body>', '<script>x()</script></body>')) }))));
    assert.equal(scripted.ok, false);
    assert.match(scripted.detail, /the body is not the server's \/v1\/ page \(injected markup \(<script added: <script>/);
    assert.match((await only(sw(on(miss, (res) => setHeader(res, 'cache-control', 'max-age=5'))))).detail, /Cache-Control is max-age=5, expected no-cache/);
    assert.equal((await only(sw(on(miss, (res) => ({ ...res, body: Buffer.from(mods.v1page.V1_PAGE.replace('Open the new version', 'Open the old version')) }))))).ok, false);
  });

  test('the page\'s CSP is judged against the classic policy: none, Report-Only alone, both, the new app\'s policy and an extra directive fail', async () => {
    const miss = '/v1/mp-check-host-missing';
    const exp = mods.headers.cspHeaders('v1/index.html', 'text/html; charset=utf-8', { cspMode: 'enforce' })['Content-Security-Policy'];
    assert.match((await only(sw(on(miss, (res) => dropHeader(res, 'content-security-policy'))))).detail, /no Content-Security-Policy header/);
    const reportOnly = await only(sw(on(miss, (res) => setHeader(dropHeader(res, 'content-security-policy'), 'content-security-policy-report-only', exp))));
    assert.equal(reportOnly.ok, false, 'a Report-Only header alone fails');
    assert.match(reportOnly.detail, /Report-Only/);
    assert.match((await only(sw(on(miss, (res) => setHeader(res, 'content-security-policy-report-only', exp))))).detail, /Page Shield/);
    const newApp = mods.headers.cspHeaders('index.html', 'text/html; charset=utf-8', { cspMode: 'enforce' })['Content-Security-Policy'];
    if (newApp !== exp) assert.equal((await only(sw(on(miss, (res) => setHeader(res, 'content-security-policy', newApp))))).ok, false, 'the new app\'s policy on the /v1/ page');
    assert.match((await only(sw(on(miss, (res) => setHeader(res, 'content-security-policy', `${exp}; report-uri https://x.example/r`))))).detail, /directives added: report-uri/);
  });

  test('the expected page comes from the repository\'s own modules, never from a literal in the tool', async () => {
    const other = { ...mods, v1page: { ...mods.v1page, V1_PAGE: mods.v1page.V1_PAGE.replace("isn't available", "is gone") } };
    const r = await only(sw(), 'origin', other);
    assert.equal(r.ok, false);
    assert.match(r.detail, /the body is not the server's \/v1\/ page/);
  });

  test('Cloudflare Web Analytics\' beacon in the /v1/ page: a warning in public mode, a failure in origin mode; any other script still fails', async () => {
    const beacon = '<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon=\'{"token":"x"}\'></script>';
    const injected = (tail) => on('/v1/mp-check-host-missing', (res) => ({ ...res, body: Buffer.from(mods.v1page.V1_PAGE.replace('</body>', `${beacon}${tail}</body>`)) }));
    const pub = await only(sw(injected('')), 'public');
    assert.equal(pub.ok, true, pub.detail);
    assert.equal(pub.warn, true);
    assert.match(pub.detail, /beacon/);
    assert.equal((await only(sw(injected('')), 'origin')).ok, false);
    assert.equal((await only(sw(injected('<script>evil()</script>')), 'public')).ok, false);
    assert.equal((await only(sw(on('/v1/mp-check-host-missing', (res) => ({ ...res, body: Buffer.from(mods.v1page.V1_PAGE.replace('</body>', '<script src="https://evil.example/x.js"></script></body>')) }))), 'public')).ok, false);
  });

  test('no detail holds a body, a CSP text or a path: a hostile page body is never echoed', async () => {
    const r = await only(sw(on('/v1/mp-check-host-missing', (res) => ({ ...res, body: Buffer.from('SECRET-BODY-TEXT /srv/secret/x') }))));
    assert.equal(r.ok, false);
    assert.ok(!r.detail.includes('SECRET-BODY-TEXT') && !r.detail.includes('/srv/secret'), r.detail);
  });

  test('loadRepoModules loads server/lib/v1page.mjs as v1page, and runChecks names an unknown id', async () => {
    assert.equal(typeof mods.v1page.V1_PAGE, 'string');
    assert.equal(mods.v1page.V1_PAGE_LINK_HREF, '/?v2');
    await assert.rejects(runChecks({ mode: 'origin', base: 'http://127.0.0.1:9', repo: REPO_ROOT, transport: world(), modules: mods, ids: ['nope'] }), (e) => e instanceof ToolError && /unknown check nope/.test(e.message));
  });
});

describe('main', () => {
  test('--help exits 0 and starts with "usage:"; a usage error exits 2; the exit code follows the checks', async () => {
    const lines = [];
    assert.equal(await main(['--help'], { out: (l) => lines.push(l) }), 0);
    assert.match(lines[0], /^usage: /);
    const err = [];
    assert.equal(await main(['--origin'], { err: (l) => err.push(l) }), 2);
    assert.equal(await main([], { err: () => {} }), 2);
    const out = [];
    assert.equal(await main(['--origin', 'http://127.0.0.1:9', '--repo', STAMPED, '--json'], { transport: world(), out: (l) => out.push(l) }), 0);
    const parsed = JSON.parse(out.join('\n'));
    assert.deepEqual(parsed.map((r) => r.id), [...ORIGIN_IDS]);
    assert.ok(parsed.every((r) => typeof r.ok === 'boolean' && typeof r.detail === 'string'));
  });
  test('one line per check in the text form: "ok|FAIL|warn <id> <detail>" and a summary', async () => {
    const out = [];
    await main(['--public', 'https://203.0.113.9', '--repo', STAMPED], { transport: world(), out: (l) => out.push(l) });
    assert.match(out[0], /^warn public-host /);
    assert.ok(out.slice(1, -1).every((l) => /^(ok|FAIL) [a-z-]+ /.test(l)));
    assert.match(out.at(-1), /^check-host public https:\/\/203\.0\.113\.9: 15 checks, 0 failed, 1 warnings$/);
  });
});

// v1.7.1 (item 7): `precache`, the worker's install judged from outside, on canned responses.
describe('precache', () => {
  const SW = fs.readFileSync(path.join(STAMPED, 'sw.js'), 'utf8');
  const BLOCK = parseBlock(SW);
  const { precache: LIST } = BLOCK;
  /** The stamped sw.js with `list` in place of its block's (null: the placeholder). */
  const swWith = (list) => `${SW.slice(0, BLOCK.start)}${renderBlock(list)}${SW.slice(BLOCK.end)}`;
  const serve = (text) => onPath('/sw.js', (res) => ({ ...res, body: Buffer.from(text) }));
  const only = async (change = (req, res) => res, mode = 'origin', repo = STAMPED) => {
    const transport = world({ change, repo });
    const [r, ...more] = await runChecks({ mode, base: mode === 'origin' ? 'http://127.0.0.1:9' : 'https://fake.test', repo, transport, modules: mods, ids: ['precache'] });
    assert.deepEqual(more, []);
    // runChecks always ends with security-headers, which asks for / and a missing path: not precache's requests.
    return { ...r, calls: transport.calls.map((c) => c.path).filter((p) => p !== '/' && p !== '/mp-check-host-404') };
  };
  const asked = (file) => `${urlPathOf(file)}?b=${LIST.build}`;
  const changeEntry = (url, fn) => ({ ...LIST, files: LIST.files.map((e) => (e.url === url ? fn(e) : e)) });

  test('a stamped server: ok, and every file of the list is asked for as the worker asks, ?b=<build>', async () => {
    assert.ok(LIST.files.length > 100, 'the stamped copy has a real list');
    for (const mode of ['origin', 'public']) {
      const r = await only(undefined, mode);
      assert.equal(r.ok, true, r.detail);
      assert.equal(r.warn, undefined);
      assert.equal(r.detail, `/sw.js lists the ${LIST.files.length} files of build ${LIST.build}, and each is delivered with its sha256`);
      assert.deepEqual([...r.calls].sort(), ['/sw.js', ...mods.allowlist.precacheFiles(STAMPED).map(asked)].sort());
    }
  });

  test('the placeholder, an empty list, a script that does not compile, a lost marker, a 404 and a failed request each fail', async () => {
    const cases = [
      [serve(swWith(null)), /the precache block is the placeholder \(not stamped\)/],
      [serve(swWith({ ...LIST, files: [] })), /the precache list is empty/],
      [serve(`${SW}\n}\n`), /does not compile as a classic script/],
      [serve(SW.replace('// </mp-precache>', '//')), /markers are missing or repeated/],
      [serve(SW.replace('var PRECACHE = {', 'var PRECACHE = window.x || {')), /not in its format/],
      [onPath('/sw.js', (res) => ({ ...res, status: 404 })), /\/sw\.js: status 404/],
      [(req, res) => { if (req.path === '/sw.js') throw Object.assign(new Error('x'), { code: 'ECONNRESET' }); return res; }, /\/sw\.js: request failed \(ECONNRESET\)/],
    ];
    for (const [change, detail] of cases) {
      const r = await only(change);
      assert.equal(r.ok, false, String(detail));
      assert.match(r.detail, detail);
    }
  });

  test('a mixed list: one file other than its sha256, only for the request with ?b=, fails precache and nothing else', async () => {
    const mixed = onPath(asked('ABOUT.md'), (res) => ({ ...res, body: Buffer.concat([res.body, Buffer.from('one line more\n')]) }));
    const all = await run(world({ change: mixed }));
    assert.deepEqual(failing(all), ['precache']);
    assert.equal(byId(all, 'precache').detail, `1 of ${LIST.files.length} failed: ABOUT.md: not the bytes of the list's sha256`);
    const gone = await only(onPath(asked('ABOUT.md'), (res) => ({ ...res, status: 503 })));
    assert.match(gone.detail, /ABOUT\.md: status 503/);
    const dead = await only((req, res) => { if (req.path === asked('src/main.js')) throw Object.assign(new Error('x'), { code: 'ETIMEDOUT' }); return res; });
    assert.equal(dead.ok, false);
    assert.match(dead.detail, /src\/main\.js: request failed \(ETIMEDOUT\)/);
    const stale = await only(serve(swWith(changeEntry('styles/base.css', (e) => ({ ...e, sha256: '0'.repeat(64) })))));
    assert.match(stale.detail, /styles\/base\.css: not the bytes of the list's sha256/);
  });

  test('the list\'s URL set is the repository\'s precacheFiles: a file less, a file more (never asked for) and a file twice each fail', async () => {
    const less = await only(serve(swWith({ ...LIST, files: LIST.files.filter((e) => e.url !== 'ABOUT.md') })));
    assert.equal(less.ok, false);
    assert.match(less.detail, /the list lacks 1 of the repository's files, the first ABOUT\.md/);
    const more = await only(serve(swWith({ ...LIST, files: [...LIST.files, { url: 'package.json', sha256: '0'.repeat(64) }] })));
    assert.equal(more.ok, false);
    assert.match(more.detail, /the list has 1 more than the repository ships/);
    assert.ok(!more.calls.some((p) => p.includes('package.json')), 'a path only the server names is not asked for');
    assert.ok(!more.detail.includes('package.json'), 'nor printed');
    const twice = await only(serve(swWith({ ...LIST, files: [...LIST.files, LIST.files[0]] })));
    assert.equal(twice.ok, false);
    assert.match(twice.detail, /the list names a file twice/);
  });

  test('a beaconed page: forgiven with a warning in public mode, in each spelling, for index.html alone; a failure in origin mode', async () => {
    const BEACON = '<script defer src="https://static.cloudflareinsights.com/beacon.min.js/v1" data-cf-beacon=\'{"token":"0123abcd"}\'></script>';
    const inject = (file, tag) => onPath(asked(file), (res) => ({ ...res, body: Buffer.from(res.body.toString('latin1').replace('</body>', `${tag}</body>`), 'latin1') }));
    for (const tag of [BEACON, `${BEACON}\n`, `\n${BEACON}`]) {
      const r = await only(inject('index.html', tag), 'public');
      assert.equal(r.ok, true, r.detail);
      assert.equal(r.warn, true, 'a warning, never a plain pass');
      assert.match(r.detail, /once Cloudflare Web Analytics' beacon is taken out of index\.html/);
    }
    const origin = await only(inject('index.html', BEACON));
    assert.equal(origin.ok, false);
    assert.match(origin.detail, /index\.html: not the bytes/);
    for (const tag of [`\n${BEACON}\n`, `${BEACON} `, '<script>x()</script>']) {
      assert.equal((await only(inject('index.html', tag), 'public')).ok, false, JSON.stringify(tag.slice(-12)));
    }
    const other = await only(inject('v1/index.html', BEACON), 'public');
    assert.equal(other.ok, true, 'v1/ is not in the list');
    const harness = await only(onPath(asked('ABOUT.md'), (res) => ({ ...res, body: Buffer.concat([res.body, Buffer.from(BEACON)]) })), 'public');
    assert.equal(harness.ok, false, 'the tag in another file is not forgiven');
  });

  test('a repository without a sw.js (a rollback\'s checkout): ok, and nothing is asked', async () => {
    await withoutWorker(async (tmp) => {
      const r = await only(undefined, 'origin', tmp);
      assert.equal(r.ok, true);
      assert.equal(r.detail, 'the repository has no sw.js: nothing to check');
      assert.ok(!r.calls.some((p) => p.includes('?b=')), 'no file of a list is asked for');
    });
  });
});

// v1.7.1 (item 7): `edge-cache`, --public only.
describe('edge-cache', () => {
  const PATHS = ['/sw.js', '/version.json', '/'];
  const only = async (change = (req, res) => res) => {
    const transport = world({ change });
    const [r, ...more] = await runChecks({ mode: 'public', base: 'https://fake.test', repo: STAMPED, transport, modules: mods, ids: ['edge-cache'] });
    assert.deepEqual(more, []);
    return { ...r, asked: transport.calls };
  };
  const status = (value, where = PATHS) => (req, res) => (where.includes(req.path) ? setHeader(res, 'cf-cache-status', value) : res);

  test('it is a --public check only', () => {
    assert.ok(PUBLIC_IDS.includes('edge-cache') && !ORIGIN_IDS.includes('edge-cache'));
    assert.equal(ORIGIN_IDS.length, 13);
    assert.equal(PUBLIC_IDS.length, 14);
  });

  test('the three paths are asked twice each, at their own URL with nothing added, past the run\'s memo', async () => {
    const r = await only();
    assert.equal(r.ok, true, r.detail);
    assert.equal(r.warn, undefined);
    // the first is the public run's look at /; what follows the seven is security-headers', which runChecks always ends with
    assert.deepEqual(r.asked.slice(0, 7).map((c) => c.path), ['/', '/sw.js', '/sw.js', '/version.json', '/version.json', '/', '/']);
    for (const c of r.asked) assert.deepEqual(Object.keys(c.headers).sort(), ['accept-encoding', 'user-agent']);
    // in a whole run, where the other checks have asked for these paths already, they are asked again
    const t = world();
    await run(t, 'public');
    for (const p of PATHS) assert.ok(t.calls.filter((c) => c.path === p && c.base === 'https://fake.test' && !c.headers['if-none-match']).length >= 2, p);
  });

  // One row for each group of cf-cache-status.
  test('HIT, STALE and UPDATING fail; MISS, EXPIRED and REVALIDATED warn and name the Cache Rule; BYPASS, DYNAMIC and no header pass; another value warns', async () => {
    for (const p of PATHS) {
      for (const value of ['HIT', 'STALE', 'UPDATING', 'hit']) {
        const r = await only(status(value, [p]));
        assert.equal(r.ok, false, `${p} ${value}`);
        assert.ok(r.detail.includes(`${p}: cf-cache-status is ${value.toUpperCase()}: the edge answered from its copy`), r.detail);
        assert.match(r.detail, /the Cache Rule that bypasses the edge cache/);
      }
      for (const value of ['MISS', 'EXPIRED', 'REVALIDATED']) {
        const r = await only(status(value, [p]));
        assert.equal(r.ok, true, `${p} ${value}`);
        assert.equal(r.warn, true, `${p} ${value}`);
        assert.equal(r.detail, `the edge stores ${p} (${value}): the Cache Rule that bypasses the edge cache for HTML, sw.js and version.json does not match it`);
      }
      for (const value of ['BYPASS', 'DYNAMIC']) {
        const r = await only(status(value, [p]));
        assert.equal(r.ok, true, `${p} ${value}`);
        assert.equal(r.warn, undefined, `${p} ${value}`);
      }
      const odd = await only(status('NONE', [p]));
      assert.equal(odd.warn, true);
      assert.match(odd.detail, /an unknown cf-cache-status for .*\(NONE\)/);
    }
  });

  test('the second answer is judged too: a MISS and then a HIT fails', async () => {
    let n = 0;
    const r = await only((req, res) => (req.path === '/version.json' ? setHeader(res, 'cf-cache-status', (n += 1) === 1 ? 'MISS' : 'HIT') : res));
    assert.equal(n, 2);
    assert.equal(r.ok, false);
    assert.match(r.detail, /\/version\.json: cf-cache-status is HIT/);
  });

  test('a Cache-Control that is not no-cache, a missing one, a status that is not 200 and a failed request each fail', async () => {
    for (const p of PATHS) {
      const added = await only(onPath(p, (res) => setHeader(res, 'cache-control', 'no-cache, max-age=14400')));
      assert.equal(added.ok, false, p);
      assert.ok(added.detail.includes(`${p}: Cache-Control is no-cache, max-age=14400, expected no-cache`), added.detail);
      const none = await only(onPath(p, (res) => dropHeader(res, 'cache-control')));
      assert.ok(none.detail.includes(`${p}: Cache-Control is missing`), none.detail);
      const gone = await only(onPath(p, (res) => ({ ...res, status: 404 })));
      assert.ok(gone.detail.includes(`${p}: status 404`), gone.detail);
      const dead = await only((req, res) => { if (req.path === p) throw Object.assign(new Error('x'), { code: 'ECONNRESET' }); return res; });
      assert.equal(dead.ok, false, p);
      assert.ok(dead.detail.includes(`${p}: request failed (ECONNRESET)`), dead.detail);
    }
  });
});
