// What a dev server says when git cannot read its folder (v1.1.6, item 10): /__dev/ref/<name>/ answers 404 as before, and the
// server writes ONE stderr line, in v1.1.5's logging policy (see logging.test.js): "mp-server: " + a fixed message + a label.
// Never the path, the URL, the query or git's own stderr. A ref that is merely missing (the tag v1.1 before CP-1) is silent.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { gitFailureLine } from '../../server/lib/gitref.mjs';
import { request, startServer } from '../helpers/mpserver.js';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('a dev server whose root is not a git repository', () => {
  let base;
  let site;
  let srv;
  before(async () => {
    base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'mp-gitlog-')));
    site = path.join(base, 'distinctive-folder-zq');
    fs.mkdirSync(site);
    fs.writeFileSync(path.join(site, 'index.html'), '<!doctype html><title>no git</title>');
    srv = await startServer({ dev: true, root: site });
  });
  after(async () => {
    await srv.stop();
    fs.rmSync(base, { recursive: true, force: true });
  });

  test('every request for a copy is a 404, and stderr holds one fixed line: no path, no URL, no query, no git message', async () => {
    for (const p of ['/__dev/ref/live1.0/', '/__dev/ref/live1.0/index.html?q=distinctive-query-zq', '/__dev/ref/live1.0/js/distinctive-path-zq.js', '/__dev/ref/cp1/', '/__dev/ref/cp2b/']) {
      assert.equal((await request(srv, p)).status, 404, p);
    }
    await delay(200);
    assert.equal(srv.stderr(), `${gitFailureLine('exit 128')}\n`);
    assert.match(srv.stderr(), /^mp-server: [^\n]*\n$/, "v1.1.5's shape: a fixed message and a label, one line");
    assert.doesNotMatch(srv.stderr(), /distinctive|fatal|not a git repository|dubious|\/tmp|Users/i);
    assert.ok(!srv.stderr().includes(base), 'the folder is never named');
    assert.equal((await request(srv, '/')).status, 200, 'and the site is still served');
  });

  test('a production server has no /__dev/ref/ and runs no git: the same requests print nothing', async () => {
    const prod = await startServer({ dev: false, root: site });
    try {
      assert.equal((await request(prod, '/__dev/ref/live1.0/')).status, 404);
      await delay(200);
      assert.equal(prod.stderr(), '');
    } finally {
      await prod.stop();
    }
  });
});

describe('a dev server over this checkout', () => {
  let srv;
  before(async () => {
    srv = await startServer({ dev: true });
  });
  after(() => srv.stop());

  test('cp1 and cp2b (their tags may not exist yet: git exit code 1) and the pinned copy print nothing', async () => {
    for (const p of ['/__dev/ref/cp1/', '/__dev/ref/cp2b/', '/__dev/ref/live1.0/', '/__dev/ref/live1.0/index.html']) {
      const r = await request(srv, p);
      assert.ok(r.status === 200 || r.status === 404, `${p} -> ${r.status}`);
    }
    await delay(200);
    assert.equal(srv.stderr(), '');
  });
});
