// The Playwright global setup fails fast, with a clear message, when the server on the port serves another tree.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { verifyServerRoot } from '../global-setup.js';
import { REPO_ROOT, startServer } from '../helpers/mpserver.js';

describe('global setup: X-MP-Root against this worktree', () => {
  let mine;
  let other;
  let otherDir;
  let plain;

  before(async () => {
    mine = await startServer({ dev: true });
    otherDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-other-'));
    fs.writeFileSync(path.join(otherDir, 'index.html'), 'another tree');
    other = await startServer({ dev: true, root: otherDir });
    // Something that is not mp-server at all.
    plain = http.createServer((req, res) => res.end('hello'));
    await new Promise((resolve) => plain.listen(0, '127.0.0.1', resolve));
  });
  after(async () => {
    await mine.stop();
    await other.stop();
    plain.closeAllConnections();
    await new Promise((resolve) => plain.close(resolve));
    fs.rmSync(otherDir, { recursive: true, force: true });
  });

  test('passes when the server serves this worktree', async () => {
    await verifyServerRoot(mine.url, REPO_ROOT);
  });

  test('fails, naming both trees, when the server serves another tree', async () => {
    await assert.rejects(
      () => verifyServerRoot(other.url, REPO_ROOT),
      (err) => {
        assert.match(err.message, /serves another tree/);
        assert.ok(err.message.includes(otherDir), 'names the tree it serves');
        assert.ok(err.message.includes(REPO_ROOT), 'names the tree it expected');
        assert.match(err.message, /MP_PORT/);
        return true;
      },
    );
  });

  test('fails when the server sends no X-MP-Root (not mp-server --dev)', async () => {
    await assert.rejects(() => verifyServerRoot(`http://127.0.0.1:${plain.address().port}`, REPO_ROOT), /sent no X-MP-Root header/);
  });

  test('fails when nothing is listening', async () => {
    const dead = http.createServer();
    await new Promise((resolve) => dead.listen(0, '127.0.0.1', resolve));
    const port = dead.address().port;
    await new Promise((resolve) => dead.close(resolve));
    await assert.rejects(() => verifyServerRoot(`http://127.0.0.1:${port}`, REPO_ROOT), /cannot reach the test server/);
  });
});
