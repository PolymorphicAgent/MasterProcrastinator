// `npm run test:e2e [-- <playwright args>]`: the normal pass (all projects, at most half the cores), then the timing pass
// (tests tagged @timing, one worker: the sw project's tombstone tests, and the firefox and webkit cases of the same files).
// Extra arguments go to both passes;
// the timing pass writes its artifacts to "<output>-timing" so it never deletes the first pass's failures.
// To run a subset of one pass yourself: `npx playwright test <files>` (and `MP_E2E_PASS=timing` for the timing pass).

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(root, 'node_modules', 'playwright', 'cli.js');
const args = process.argv.slice(2);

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
  const r = spawnSync(process.execPath, [cli, 'test', ...outputFor(pass), ...extra], { cwd: root, env, stdio: 'inherit' });
  return r.status ?? 1;
}

let code = run('normal');
if (code === 0) code = run('timing');
process.exit(code);
