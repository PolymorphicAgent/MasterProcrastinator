// `npm run test:e2e [-- <playwright args>]`: the normal pass (all projects), then the timing pass (tests tagged @timing,
// always one worker: the sw project's tombstone tests, and the firefox and webkit cases of the same files).
// Workers of the normal pass: MP_WORKERS (a positive integer; `MP_WORKERS=4 npm test`, or `$env:MP_WORKERS=4; npm test` in
// PowerShell), else half the logical CPUs, at least 1 (tests/helpers/workers.js). Each pass prints its count first.
// A new machine sizes MP_WORKERS first (docs/agents/new-machine.md, section 4; `npm run doctor` suggests the number). cmd.exe: `set "MP_WORKERS=4" && npm test` (quotes, no trailing space).
// `--workers` and `-j` are refused in the extra arguments
// (exit 2), because they would reach the timing pass too: MP_WORKERS is the one way.
// Extra arguments go to both passes;
// the timing pass writes its artifacts to "<output>-timing" so it never deletes the first pass's failures.
// To run a subset of one pass yourself: `npx playwright test <files>` (and `MP_E2E_PASS=timing` for the timing pass).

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
  console.error(`run-e2e: ${e.message}`);
  process.exit(2);
}

function outputFor(pass) {
  if (pass === 'normal') return args;
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--output' && i + 1 < args.length) {
      out.push('--output', `${args[++i]}-timing`);
    } else if (args[i].startsWith('--output=')) {
      out.push(`${args[i]}-timing`);
    } else {
      out.push(args[i]);
    }
  }
  if (!args.some((a) => a === '--output' || a.startsWith('--output='))) out.push('--output', 'test-results-timing');
  return out;
}

function run(pass) {
  const env = { ...process.env };
  if (pass === 'timing') env.MP_E2E_PASS = 'timing';
  else delete env.MP_E2E_PASS;
  const extra = pass === 'timing' ? ['--pass-with-no-tests'] : [];
  // workersFor throws on a bad MP_WORKERS (the config would too); the timing pass ignores the variable.
  let w;
  try {
    w = workersFor({ env });
  } catch (e) {
    console.error(`run-e2e: ${e.message}`);
    return 2;
  }
  // The count goes last: commander takes the last value, so it beats anything in the extra arguments (checkE2eArgs is a first guard).
  const wk = pass === 'timing' ? ['--workers=1'] : [`--workers=${w.workers}`];
  console.log(pass === 'timing' ? 'workers: 1 (timing pass)' : `workers: ${w.workers} (${w.source})`);
  const r = spawnSync(process.execPath, [cli, 'test', ...outputFor(pass), ...extra, ...wk], { cwd: root, env, stdio: 'inherit' });
  return r.status ?? 1;
}

let code = run('normal');
if (code === 0) code = run('timing');
process.exit(code);
