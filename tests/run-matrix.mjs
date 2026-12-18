// `npm run test:matrix [-- <playwright args>]`: the screenshot matrix (roadmap section 6), the tests tagged @matrix, in the desktop, tablet and
// mobile projects only. It asserts nothing a test run needs: it makes the PNGs of the parent's look review in Finalize (`npm test` skips it).
// Workers: MP_WORKERS as for tests/run-e2e.mjs (tests/helpers/workers.js). `--workers` and `-j` are refused (exit 2). Extra arguments go through.
// The PNGs go to "test-results-matrix" (git-ignored by `test-results-*/`) unless `--output` is given.

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkE2eArgs, workersFor } from './helpers/workers.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(root, 'node_modules', 'playwright', 'cli.js');
const args = process.argv.slice(2);

try {
  checkE2eArgs(args);
} catch (e) {
  console.error(`run-matrix: ${e.message}`);
  process.exit(2);
}

const env = { ...process.env, MP_E2E_PASS: 'matrix' };
let w;
try {
  w = workersFor({ env });
} catch (e) {
  console.error(`run-matrix: ${e.message}`);
  process.exit(2);
}

const projects = ['desktop', 'tablet', 'mobile'].flatMap((p) => ['--project', p]);
const output = args.some((a) => a === '--output' || a.startsWith('--output=')) ? [] : ['--output', 'test-results-matrix'];
console.log(`workers: ${w.workers} (${w.source}), pass: matrix`);
// The count goes last: commander takes the last value, so it beats anything in the extra arguments (checkE2eArgs is a first guard).
const r = spawnSync(process.execPath, [cli, 'test', ...projects, '--pass-with-no-tests', ...output, ...args, `--workers=${w.workers}`], { cwd: root, env, stdio: 'inherit' });
process.exit(r.status ?? 1);
