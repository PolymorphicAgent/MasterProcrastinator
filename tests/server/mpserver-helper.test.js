// The test helper's own contract: srv.stop() resolves for a child that has already ended, however it ended. On Windows a
// child ended by a signal keeps exitCode null (only signalCode is set), so a stop() that looked at exitCode alone waited
// for an exit that had already happened, and every test with a finish() before its t.after(srv.stop) hung.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { startServer } from '../helpers/mpserver.js';

test('stop() resolves for a child already ended by a signal', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-helper-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // A stand-in server: prints the two lines startServer waits for, then idles until killed.
  const script = path.join(dir, 'stand-in.mjs');
  fs.writeFileSync(script, "process.stdout.write('root: x\\nport: 1\\n'); setInterval(() => {}, 1000);\n");
  const srv = await startServer({ script });
  const exited = new Promise((resolve) => srv.child.once('exit', resolve));
  srv.child.kill('SIGKILL');
  await exited;
  assert.equal(srv.child.exitCode, null);
  assert.notEqual(srv.child.signalCode, null);
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('stop() did not resolve within 5 s')), 5000); });
  try {
    await Promise.race([srv.stop(), late]);
  } finally {
    clearTimeout(timer);
  }
});
