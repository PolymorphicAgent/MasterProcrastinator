// tools/check-host.mjs --origin against real mp-server processes (v1.1.6 brief item 6, "Tests > Tools"). A production server over
// the repository passes with every id ok, and each negative case below names the exact set of ids that fail: every other id must
// pass. A negative case is a server (dev, or a production-shaped copy with one thing changed) that check-host reads against this
// repository's files. No test contacts anything but a child server on a free port of this machine.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { ORIGIN_IDS, main, runChecks } from '../../tools/check-host.mjs';
import { REPO_ROOT, copyServer, startServer } from '../helpers/mpserver.js';

const EXPECTED_IDS = ['content-type', 'cache-control', 'security-headers', 'hsts', 'csp', 'private-paths', 'sw-js', 'bytes', 'health', 'etag', 'gzip'];

let tmp;
before(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'mp-checkhost-')));
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

let counter = 0;
/** A production-shaped copy in its own folder, after `edit(dest)` has changed it; returns { script, dest }. */
function makeCopy(extra = {}, edit = () => {}) {
  const dest = path.join(tmp, `copy-${(counter += 1)}`);
  const script = copyServer(dest, { extra });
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

/** Run check-host against a server started with `startOptions`; always stops the server. Returns the results. */
async function check(startOptions) {
  const srv = await startServer(startOptions);
  try {
    return await runChecks({ mode: 'origin', base: srv.url, repo: REPO_ROOT });
  } finally {
    await srv.stop();
  }
}
const failing = (results) => results.filter((r) => !r.ok).map((r) => r.id).sort();
const detail = (results, id) => results.find((r) => r.id === id).detail;

describe('check-host --origin on a production server over the repository', () => {
  test('passes with every id ok, and the id list is exactly the expected one', async () => {
    const results = await check({ dev: false });
    assert.deepEqual(results.map((r) => r.id), EXPECTED_IDS);
    assert.deepEqual([...ORIGIN_IDS], EXPECTED_IDS);
    assert.deepEqual(results.filter((r) => !r.ok), []);
    assert.ok(results.every((r) => r.ok === true && typeof r.detail === 'string' && r.detail.length > 0));
  });

  test('main prints one ok line per check and exits 0; --json is the array of { id, ok, detail }', async () => {
    const srv = await startServer({ dev: false });
    try {
      const lines = [];
      assert.equal(await main(['--origin', srv.url, '--repo', REPO_ROOT], { out: (l) => lines.push(l) }), 0);
      assert.equal(lines.length, EXPECTED_IDS.length + 1);
      EXPECTED_IDS.forEach((id, i) => assert.match(lines[i], new RegExp(`^ok ${id} `)));
      assert.match(lines.at(-1), /: 11 checks, 0 failed, 0 warnings$/);
      const json = [];
      assert.equal(await main(['--origin', srv.url, '--repo', REPO_ROOT, '--json'], { out: (l) => json.push(l) }), 0);
      assert.deepEqual(JSON.parse(json.join('\n')).map((r) => r.id), EXPECTED_IDS);
      assert.equal(srv.stderr(), '', 'a clean run leaves nothing on the server\'s stderr');
    } finally {
      await srv.stop();
    }
  });

  test('a run as the owner runs it: node tools/check-host.mjs as a child process, exit 0', async () => {
    const srv = await startServer({ dev: false });
    try {
      const { execFile } = await import('node:child_process');
      const code = await new Promise((resolve) => {
        execFile(process.execPath, [path.join(REPO_ROOT, 'tools', 'check-host.mjs'), '--origin', srv.url, '--repo', REPO_ROOT], (err) => resolve(err ? err.code : 0));
      });
      assert.equal(code, 0);
    } finally {
      await srv.stop();
    }
  });
});

describe('check-host --origin: each negative case fails exactly its ids', () => {
  test('a --dev server over the repository: hsts, security-headers, private-paths', async () => {
    const r = await check({ dev: true });
    assert.deepEqual(failing(r), ['hsts', 'private-paths', 'security-headers']);
    assert.match(detail(r, 'security-headers'), /X-MP-Root present \(a --dev server\)/);
    // The verdict names the first three of the sorted problems, so the harness probe may fall in "and N more": since v1.2.0
    // a file of src/core/ is probed too (a dev server serves src/), and it sorts before tests/. The counts pin all four.
    assert.match(detail(r, 'private-paths'), /^4 of \d+ failed: /);
    assert.match(detail(r, 'private-paths'), /\/src\/core\/[\w.-]+\.js: status 200, expected 404/);
    assert.match(detail(r, 'private-paths'), /; and 1 more$/);
    assert.match(detail(r, 'private-paths'), /\/__dev\/fault: status 405/);
    assert.match(detail(r, 'private-paths'), /\/__dev\/ref\/live1\.0\/: status 200/, 'git is available here, so the copy of 1.0 is served');
    assert.ok(!detail(r, 'security-headers').includes(REPO_ROOT), 'the folder X-MP-Root names is never printed');
  });

  test('a --dev server over a copy that is not a repository: the same ids, through the harness file and /__dev/fault, without git', async () => {
    const { script } = makeCopy({ 'tests/harness/sw-page.html': '<!doctype html><title>h</title>' });
    const r = await check({ dev: true, script });
    assert.deepEqual(failing(r), ['hsts', 'private-paths', 'security-headers']);
    const d = detail(r, 'private-paths');
    assert.match(d, /\/tests\/harness\/sw-page\.html: status 200/);
    assert.match(d, /\/__dev\/fault: status 405/);
    assert.ok(!/__dev\/ref\/live1\.0/.test(d), 'no git history in the copy: that probe is a 404');
  });

  test('a production copy whose allowlist serves tests/: only private-paths, naming the harness file', async () => {
    const { script } = makeCopy({ 'tests/harness/sw-page.html': '<!doctype html><title>h</title>' }, (dest) =>
      editFile(dest, 'server/lib/allowlist.mjs', replaceText("{ path: 'index.html', kind: 'file' },", "{ path: 'index.html', kind: 'file' },\n  { path: 'tests/', kind: 'dir' },")));
    const r = await check({ dev: false, script });
    assert.deepEqual(failing(r), ['private-paths']);
    assert.match(detail(r, 'private-paths'), /\/tests\/harness\/sw-page\.html: status 200, expected 404/);
  });

  test('CSP_MODE=report-only: only csp, with the CSP_MODE text', async () => {
    const r = await check({ dev: false, env: { CSP_MODE: 'report-only' } });
    assert.deepEqual(failing(r), ['csp']);
    assert.match(detail(r, 'csp'), /CSP_MODE is set to report-only/);
  });

  test('a byte added to index.html in the served copy: only bytes (gzip compares with the identity body as served)', async () => {
    const { script } = makeCopy({}, (dest) => editFile(dest, 'index.html', (buf) => Buffer.concat([buf, Buffer.from(' ')])));
    const r = await check({ dev: false, script });
    assert.deepEqual(failing(r), ['bytes']);
    assert.match(detail(r, 'bytes'), /index\.html: first difference at byte \d+ \(served \d+ bytes, the file \d+\)/);
  });

  test('a script injected into index.html: only bytes, as "injected markup"', async () => {
    const { script } = makeCopy({}, (dest) => editFile(dest, 'index.html', replaceText('</body>', '<script>x()</script></body>')));
    const r = await check({ dev: false, script });
    assert.deepEqual(failing(r), ['bytes']);
    assert.match(detail(r, 'bytes'), /injected markup \(<script added: <script>\)/);
  });

  test('index.html with CRLF line endings: only bytes, as "line endings only"', async () => {
    const { script } = makeCopy({}, (dest) => editFile(dest, 'index.html', (buf) => buf.toString('utf8').replace(/\r?\n/g, '\r\n')));
    const r = await check({ dev: false, script });
    assert.deepEqual(failing(r), ['bytes']);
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

  test('a copy with a real sw.js: only sw-js', async () => {
    const { script } = makeCopy({ 'sw.js': '// a real worker\n' });
    const r = await check({ dev: false, script });
    assert.deepEqual(failing(r), ['sw-js']);
  });

  test('a copy whose reminders module is misconfigured: only health, by name', async () => {
    const source = "export async function mountReminders() { return { state: 'misconfigured', handler() {}, close() {} }; }\n";
    const { script } = makeCopy({ 'server/routes/reminders.mjs': source });
    const r = await check({ dev: false, script });
    assert.deepEqual(failing(r), ['health']);
    assert.match(detail(r, 'health'), /^reminders: misconfigured/);
  });

  test('a clean run on a copy is still ok: the negative cases differ by their one change only', async () => {
    const { script } = makeCopy();
    assert.deepEqual(failing(await check({ dev: false, script })), []);
  });
});
