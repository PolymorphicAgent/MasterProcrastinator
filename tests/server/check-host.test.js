// tools/check-host.mjs --origin against real mp-server processes (v1.1.6 brief item 6, "Tests > Tools"). A production server over
// the repository passes with every id ok, and each negative case below names the exact set of ids that fail: every other id must
// pass. A negative case is a server (dev, or a production-shaped copy with one thing changed) that check-host reads against this
// repository's files. Changes on purpose in v1.7.1: "the repository" that is served and compared with is a stamped copy of it
// (tests/helpers/deploy.js' stampedRepo), since `precache` refuses the placeholder of an unstamped sw.js. No test contacts anything but a child server on a free port of this machine.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { DEV_ONLY } from '../../server/lib/allowlist.mjs';
import { ORIGIN_IDS, buildPrivateProbes, firstFileUnder, main, probesFromHtml, runChecks, urlPathOf } from '../../tools/check-host.mjs';
import { stampedRepo } from '../helpers/deploy.js';
import { REPO_ROOT, request, startServer } from '../helpers/mpserver.js';

const EXPECTED_IDS = ['content-type', 'cache-control', 'security-headers', 'hsts', 'csp', 'private-paths', 'sw-js', 'precache', 'bytes', 'health', 'etag', 'gzip', 'switch-over'];

let tmp;
/** The stamped copy of the repository that is served and judged against: { root, script }. */
let REPO;
before(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'mp-checkhost-')));
  REPO = stampedRepo(path.join(tmp, 'stamped-repo'));
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

let counter = 0;
/** A production-shaped, stamped copy in its own folder, with the files of `extra`, after `edit(dest)` has changed it; returns { script, dest }. */
function makeCopy(extra = {}, edit = () => {}) {
  const dest = path.join(tmp, `copy-${(counter += 1)}`);
  const { script } = stampedRepo(dest);
  for (const [rel, text] of Object.entries(extra)) {
    fs.mkdirSync(path.dirname(path.join(dest, rel)), { recursive: true });
    fs.writeFileSync(path.join(dest, rel), text);
  }
  edit(dest);
  return { script, dest };
}
const editFile = (dest, rel, fn) => {
  const p = path.join(dest, rel);
  fs.writeFileSync(p, fn(fs.readFileSync(p)));
};
const replaceText = (from, to) => (buf) => {
  const text = buf.toString('utf8');
  assert.ok(text.includes(from), `the copy has the text to change: ${from}`);
  return text.replace(from, to);
};

/** Run check-host against a server started with `startOptions` (of the stamped repository unless they name a script); always stops the server. */
async function check(startOptions) {
  const srv = await startServer({ script: REPO.script, ...startOptions });
  try {
    return await runChecks({ mode: 'origin', base: srv.url, repo: REPO.root });
  } finally {
    await srv.stop();
  }
}

// The probes of `private-paths`, built the way the tool builds them (it reads the repository it is given, which is REPO_ROOT here), so a
// branch that adds a file that sorts first under tests/harness, tools or tests changes the probes and not these tests: the paths and the
// copied files below come from the same functions. The first file under a directory is the tool's own pick (firstFileUnder).
const PROBES = buildPrivateProbes(REPO_ROOT, DEV_ONLY);
const probeOf = (dir) => {
  const file = firstFileUnder(REPO_ROOT, dir);
  assert.ok(file, `the repository has a file under ${dir}, so check-host probes one`);
  assert.ok(PROBES.some((p) => p.path === urlPathOf(file)), `check-host probes ${file}`);
  return { file, urlPath: urlPathOf(file) };
};
const HARNESS_PROBE = probeOf('tests/harness');
const TOOLS_PROBE = probeOf('tools');
const TESTS_PROBE = probeOf('tests');
/** The `extra` of makeCopy for some probed files: each gets a line of text (the bytes do not matter, only that the path is served). */
const copyOf = (...probes) => Object.fromEntries(probes.map((pr) => [pr.file, pr.file.endsWith('.html') ? '<!doctype html><title>h</title>' : '// probe file\n']));

/**
 * Like check(), and the status of every probed path as the server answered it, asked before the server stops: the verdict's detail names
 * only the first three problems, so the paths are judged here one by one. `expected` is { probed path: status }, 404 for any other probe.
 */
async function checkProbes(startOptions, expected, { repo = REPO.root } = {}) {
  const srv = await startServer(startOptions);
  try {
    const results = await runChecks({ mode: 'origin', base: srv.url, repo });
    const problems = [];
    for (const { path: probePath } of PROBES) {
      const want = expected[probePath] ?? 404;
      const got = (await request(srv, probePath)).status;
      assert.equal(got, want, `${probePath} is answered ${want}`);
      if (want !== 404) problems.push(probePath);
    }
    // every path that is not a 404 is one problem of the verdict: its count is the count of the paths pinned above
    assert.match(detail(results, 'private-paths'), new RegExp(`^${problems.length} of ${PROBES.length} failed: `));
    return { results, problems };
  } finally {
    await srv.stop();
  }
}
/** The verdict names its first three problems: when there are no more than three, each failed path is in the detail. */
function namedInDetail(results, problems) {
  if (problems.length > 3) return;
  for (const p of problems) assert.ok(detail(results, 'private-paths').includes(`${p}: status `), `${p} is named in the verdict`);
}
const failing = (results) => results.filter((r) => !r.ok).map((r) => r.id).sort();
const detail = (results, id) => results.find((r) => r.id === id).detail;

describe('check-host --origin on a production server over the repository', () => {
  test('passes with every id ok, and the id list is exactly the expected one (13 ids since v1.7.1)', async () => {
    const results = await check({ dev: false });
    assert.deepEqual(results.map((r) => r.id), EXPECTED_IDS);
    assert.deepEqual([...ORIGIN_IDS], EXPECTED_IDS);
    assert.deepEqual(results.filter((r) => !r.ok), []);
    assert.ok(results.every((r) => r.ok === true && typeof r.detail === 'string' && r.detail.length > 0));
  });

  test('main prints one ok line per check and exits 0; --json is the array of { id, ok, detail }', async () => {
    const srv = await startServer({ dev: false, script: REPO.script });
    try {
      const lines = [];
      assert.equal(await main(['--origin', srv.url, '--repo', REPO.root], { out: (l) => lines.push(l) }), 0);
      assert.equal(lines.length, EXPECTED_IDS.length + 1);
      EXPECTED_IDS.forEach((id, i) => assert.match(lines[i], new RegExp(`^ok ${id} `)));
      assert.match(lines.at(-1), /: 13 checks, 0 failed, 0 warnings$/);
      const json = [];
      assert.equal(await main(['--origin', srv.url, '--repo', REPO.root, '--json'], { out: (l) => json.push(l) }), 0);
      assert.deepEqual(JSON.parse(json.join('\n')).map((r) => r.id), EXPECTED_IDS);
      assert.equal(srv.stderr(), '', 'a clean run leaves nothing on the server\'s stderr');
    } finally {
      await srv.stop();
    }
  });

  test('a run as the owner runs it: node tools/check-host.mjs as a child process, exit 0', async () => {
    const srv = await startServer({ dev: false, script: REPO.script });
    try {
      const { execFile } = await import('node:child_process');
      const code = await new Promise((resolve) => {
        execFile(process.execPath, [path.join(REPO_ROOT, 'tools', 'check-host.mjs'), '--origin', srv.url, '--repo', REPO.root], (err) => resolve(err ? err.code : 0));
      });
      assert.equal(code, 0);
    } finally {
      await srv.stop();
    }
  });
});

describe('check-host --origin: each negative case fails exactly its ids', () => {
  test('a --dev server over the repository: hsts, security-headers, private-paths', async () => {
    // Changes on purpose in v1.7.1: a --dev server sends sw.js, version.json and src/version.js as a stamp of the files would write them,
    // so what it is judged against is a stamped copy of the repository, whose bytes are the ones it sends. It still serves the repository.
    const { results: r, problems } = await checkProbes({ dev: true }, {
      [HARNESS_PROBE.urlPath]: 200, // a dev server serves tests/harness/ (src/ is in SITE since v1.3.1, so it is no probe)
      '/__dev/fault': 405,
      '/__dev/ref/live1.0/': 200, // git is available here, so the copy of 1.0 is served
      // Changes on purpose at the switch-over (v1.3.9): /real.html is retired (a 404 in every mode), so it is no longer a 200 probe here.
    }, { repo: REPO.root });
    assert.deepEqual(failing(r), ['hsts', 'private-paths', 'security-headers']);
    assert.match(detail(r, 'security-headers'), /X-MP-Root present \(a --dev server\)/);
    assert.equal(problems.length, 3, 'the probed harness file, /__dev/fault and the copy of 1.0 (/real.html, /js/app.js and /css/styles.css are 404s since the switch-over)');
    assert.ok(!detail(r, 'security-headers').includes(REPO_ROOT), 'the folder X-MP-Root names is never printed');
  });

  test('a --dev server over a copy that is not a repository: the same ids, through the probed files and /__dev/fault, without git', async () => {
    // The probed file of tests/harness (whichever sorts first today) is copied in, so it is a 200 probe.
    const { script } = makeCopy(copyOf(HARNESS_PROBE));
    const { results: r, problems } = await checkProbes({ dev: true, script }, {
      [HARNESS_PROBE.urlPath]: 200,
      '/__dev/fault': 405,
    });
    assert.deepEqual(failing(r), ['hsts', 'private-paths', 'security-headers']);
    assert.equal(problems.length, 2, 'the probed file and /__dev/fault: no git history in the copy, so the probe of 1.0 is a 404');
    namedInDetail(r, problems);
  });

  test('a production copy whose allowlist serves tests/: only private-paths, for the probed files under tests/', async () => {
    // tests/ is served whole: the probe of tests/ itself and the probe of tests/harness/ are two files (distinct, or the count says so).
    const { script } = makeCopy(copyOf(TESTS_PROBE, HARNESS_PROBE), (dest) =>
      editFile(dest, 'server/lib/allowlist.mjs', replaceText("{ path: 'index.html', kind: 'file' },", "{ path: 'index.html', kind: 'file' },\n  { path: 'tests/', kind: 'dir' },")));
    const { results: r, problems } = await checkProbes({ dev: false, script }, { [TESTS_PROBE.urlPath]: 200, [HARNESS_PROBE.urlPath]: 200 });
    assert.deepEqual(failing(r), ['private-paths']);
    assert.equal(problems.length, new Set([TESTS_PROBE.urlPath, HARNESS_PROBE.urlPath]).size);
    namedInDetail(r, problems);
  });

  test('a production copy whose allowlist serves tools/ (v1.3.1): only private-paths, for the probed file under tools/', async () => {
    const { script } = makeCopy(copyOf(TOOLS_PROBE), (dest) =>
      editFile(dest, 'server/lib/allowlist.mjs', replaceText("{ path: 'index.html', kind: 'file' },", "{ path: 'index.html', kind: 'file' },\n  { path: 'tools/', kind: 'dir' },")));
    const { results: r, problems } = await checkProbes({ dev: false, script }, { [TOOLS_PROBE.urlPath]: 200 });
    assert.deepEqual(failing(r), ['private-paths']);
    assert.deepEqual(problems, [TOOLS_PROBE.urlPath]);
    namedInDetail(r, problems);
  });

  // Changes on purpose at the switch-over (v1.3.9): the `switch-over` check judges the /v1/ page's own policy, so a Report-Only server fails it as well.
  test('CSP_MODE=report-only: csp and switch-over, each with the CSP_MODE text', async () => {
    const r = await check({ dev: false, env: { CSP_MODE: 'report-only' } });
    assert.deepEqual(failing(r), ['csp', 'switch-over']);
    assert.match(detail(r, 'csp'), /CSP_MODE is set to report-only/);
    assert.match(detail(r, 'switch-over'), /CSP_MODE is set to report-only/);
  });

  // Changes on purpose in v1.7.1: a changed index.html is not the file of the served precache list either.
  test('a byte added to index.html in the served copy: bytes and precache (gzip compares with the identity body as served)', async () => {
    const { script } = makeCopy({}, (dest) => editFile(dest, 'index.html', (buf) => Buffer.concat([buf, Buffer.from(' ')])));
    const r = await check({ dev: false, script });
    assert.deepEqual(failing(r), ['bytes', 'precache']);
    assert.match(detail(r, 'bytes'), /index\.html: first difference at byte \d+ \(served \d+ bytes, the file \d+\)/);
    assert.match(detail(r, 'precache'), /index\.html: not the bytes of the list's sha256/);
  });

  test('a script injected into index.html: bytes, as "injected markup", and precache', async () => {
    const { script } = makeCopy({}, (dest) => editFile(dest, 'index.html', replaceText('</body>', '<script>x()</script></body>')));
    const r = await check({ dev: false, script });
    assert.deepEqual(failing(r), ['bytes', 'precache']);
    assert.match(detail(r, 'bytes'), /injected markup \(<script added: <script>\)/);
  });

  test('index.html with CRLF line endings: bytes, as "line endings only", and precache', async () => {
    const { script } = makeCopy({}, (dest) => editFile(dest, 'index.html', (buf) => buf.toString('utf8').replace(/\r?\n/g, '\r\n')));
    const r = await check({ dev: false, script });
    assert.deepEqual(failing(r), ['bytes', 'precache']);
    assert.match(detail(r, 'bytes'), /line endings only/);
  });

  test('a copy whose mime.mjs serves .css as text/plain: only content-type', async () => {
    const { script } = makeCopy({}, (dest) => editFile(dest, 'server/lib/mime.mjs', replaceText("'.css': 'text/css; charset=utf-8'", "'.css': 'text/plain; charset=utf-8'")));
    const r = await check({ dev: false, script });
    assert.deepEqual(failing(r), ['content-type']);
    assert.match(detail(r, 'content-type'), /\.css: Content-Type is text\/plain; charset=utf-8, expected text\/css; charset=utf-8/);
  });

  test('a copy whose CACHE_IMMUTABLE is changed: only cache-control (CACHE_DEFAULT would fail sw-js too)', async () => {
    const { script } = makeCopy({}, (dest) => editFile(dest, 'server/lib/headers.mjs', replaceText("'public, max-age=31536000, immutable'", "'public, max-age=31536001, immutable'")));
    const r = await check({ dev: false, script });
    assert.deepEqual(failing(r), ['cache-control']);
    assert.match(detail(r, 'cache-control'), /Cache-Control is public, max-age=31536001, immutable, expected public, max-age=31536000, immutable/);
  });

  // Changes on purpose in v1.7.1: the repository has a sw.js, so another one differs as a file (bytes) and as the worker (sw-js).
  test('a copy with another sw.js: bytes, sw-js and precache (it has no precache block)', async () => {
    const { script } = makeCopy({ 'sw.js': '// a real worker\n' });
    const r = await check({ dev: false, script });
    assert.deepEqual(failing(r), ['bytes', 'precache', 'sw-js']);
    assert.match(detail(r, 'precache'), /markers are missing or repeated/);
  });

  test('a copy without a sw.js, so the server answers the tombstone: bytes (a 404 is not it), sw-js and precache', async () => {
    const { script } = makeCopy({}, (dest) => fs.rmSync(path.join(dest, 'sw.js')));
    const r = await check({ dev: false, script });
    assert.deepEqual(failing(r), ['bytes', 'precache', 'sw-js']);
    assert.match(detail(r, 'sw-js'), /the body is not the repository's sw\.js/);
  });

  test('a copy whose reminders module is misconfigured: only health, by name', async () => {
    const source = "export async function mountReminders() { return { state: 'misconfigured', handler() {}, close() {} }; }\n";
    const { script } = makeCopy({ 'server/routes/reminders.mjs': source });
    const r = await check({ dev: false, script });
    assert.deepEqual(failing(r), ['health']);
    assert.match(detail(r, 'health'), /^reminders: misconfigured/);
  });

  test('a server with a feedback key: health says so and everything passes', async () => {
    const r = await check({ dev: false, env: { FEEDBACK_PROXY_KEY: 'k'.repeat(40) } });
    assert.deepEqual(failing(r), []);
    assert.equal(detail(r, 'health'), 'ok, reminders off, feedback on');
  });

  test('a server with a feedback key that the rule refuses: only health, by name', async () => {
    const r = await check({ dev: false, env: { FEEDBACK_PROXY_KEY: 'short' } });
    assert.deepEqual(failing(r), ['health']);
    assert.match(detail(r, 'health'), /^feedback: misconfigured/);
  });

  test('a clean run on a copy is still ok: the negative cases differ by their one change only', async () => {
    const { script } = makeCopy();
    assert.deepEqual(failing(await check({ dev: false, script })), []);
  });
});

// v1.3.9 (item 7(b)): `cache-as-delivered` also fetches classic's /v1/ and probes it and what it names (relative to /v1/); /next.html is a 308
// then and is not probed. It is a public-mode check; run in public mode against a loopback server it judges only Cache-Control (the other
// ids of that run are not looked at here).
describe('check-host cache-as-delivered probes /v1/ (v1.3.9, item 7(b))', () => {
  const publicRun = async (startOptions) => {
    const srv = await startServer(startOptions);
    try {
      const results = await runChecks({ mode: 'public', base: srv.url, repo: REPO.root });
      return results.find((r) => r.id === 'cache-as-delivered');
    } finally {
      await srv.stop();
    }
  };
  const readSite = (file) => fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');

  test('against the dev server over the repository: ok, and the paths probed are the two fixed, the root page\'s picks and /v1/ with what it names', async () => {
    const root = probesFromHtml(readSite('index.html'));
    const v1 = probesFromHtml(readSite('v1/index.html'), '/v1/');
    assert.deepEqual(v1, ['/v1/vendor/three/0.149.0/build/three.min.js?v=1.1', '/v1/css/todo.css?v=1.1', '/v1/js/globals.js?v=1.1']);
    const expected = new Set(['/', '/index.html', ...root, '/v1/', ...v1]);
    const r = await publicRun({ dev: true });
    assert.equal(r.ok, true, r.detail);
    assert.match(r.detail, new RegExp(`^${expected.size} paths are delivered with the server's Cache-Control`));
  });

  test('a production copy that does not serve /v1/: cache-as-delivered fails and names /v1/ (its answer is the 404 page)', async () => {
    const { script } = makeCopy({}, (dest) => fs.rmSync(path.join(dest, 'v1', 'index.html')));
    const r = await publicRun({ dev: false, script });
    assert.equal(r.ok, false);
    assert.match(r.detail, /\/v1\/: status 404, expected 200/);
  });
});

// v1.3.9 (item 7(d)): the `switch-over` check against the repository's own server: the 308 for /next.html (the route of the switch commit) and
// the /v1/ page (Part 1a) both pass, in both modes, over the dev server and over a production copy.
describe('check-host switch-over against real servers (v1.3.9, item 7(d))', () => {
  const run = async (startOptions, mode) => {
    const srv = await startServer(startOptions);
    try {
      return (await runChecks({ mode, base: srv.url, repo: REPO.root, ids: ['switch-over'] })).find((r) => r.id === 'switch-over');
    } finally {
      await srv.stop();
    }
  };

  test('the dev server and a production copy: /next.html is the 308 and the /v1/ page is the one the check expects, byte for byte, with the classic CSP', async () => {
    const { script } = makeCopy();
    for (const [options, mode] of [[{ dev: true }, 'origin'], [{ dev: false, script }, 'origin'], [{ dev: false, script }, 'public']]) {
      const r = await run(options, mode);
      assert.equal(r.ok, true, r.detail);
    }
  });

  test('a server with CSP_MODE=report-only sends the /v1/ page with a Report-Only policy: the check fails naming /v1/', async () => {
    const { script } = makeCopy();
    const r = await run({ dev: false, script, env: { CSP_MODE: 'report-only' } }, 'origin');
    assert.equal(r.ok, false);
    assert.match(r.detail, /\/v1\/mp-check-host-missing: CSP_MODE is set to report-only/);
  });
});
