// How many Playwright workers a run uses, and the check that keeps `--workers` out of tests/run-e2e.mjs.
// Pure functions (no I/O), so tests/unit/workers.test.js covers every case. Used by playwright.config.js and tests/run-e2e.mjs.
//
// MP_WORKERS sets the count of the normal pass. Unset or empty: half the logical CPUs, at least 1 (the laptop this
// was developed on has 16 CPUs and 8 workers took its free RAM below 1 GB, so the default is a cap, not a goal).
// The timing pass (MP_E2E_PASS=timing) is always 1, whatever MP_WORKERS says: its tests wait in real time.
// A new machine sizes MP_WORKERS first: docs/agents/new-machine.md (added by chore/handover).
// Shell syntax: Git Bash `MP_WORKERS=4 npm test`; PowerShell `$env:MP_WORKERS=4` (lasts for the session, `Remove-Item Env:MP_WORKERS`
// ends it); cmd.exe `set "MP_WORKERS=4" && npm test` (the quotes keep a trailing space out of the value, which is refused).

import os from 'node:os';

// 'default' | 'MP_WORKERS' | 'timing'
export function workersFor({ env = process.env, cpus = os.availableParallelism() } = {}) {
  if (env.MP_E2E_PASS === 'timing') return { workers: 1, source: 'timing' };
  const raw = env.MP_WORKERS;
  if (raw !== undefined && raw !== '') {
    // Decimal digits only: no sign, no fraction, no exponent, no hex and no space around it ('2.5', ' 4 ', '0x4', '1e1' are refused).
    if (!/^[0-9]+$/.test(raw) || Number(raw) < 1 || !Number.isSafeInteger(Number(raw))) {
      throw new Error(`MP_WORKERS must be a positive integer, got ${JSON.stringify(raw)}`);
    }
    return { workers: Number(raw), source: 'MP_WORKERS' };
  }
  return { workers: Math.max(1, Math.floor(cpus / 2)), source: 'default' };
}

// run-e2e.mjs forwards its extra arguments to both passes, and the timing pass must stay at one worker, so a worker
// count on the command line is refused there (any spelling: --workers, -j, -j4, and bundled short flags such as -xj2;
// run-e2e.mjs also appends its own count last, so it wins even if a spelling slips through). Throws; returns nothing.
export function checkE2eArgs(args) {
  for (const a of args) {
    if (a === '--workers' || a.startsWith('--workers=') || /^-[A-Za-z]*j/.test(a)) {
      throw new Error(`${JSON.stringify(a)} is not accepted: set the worker count with MP_WORKERS (MP_WORKERS=4 npm test, or $env:MP_WORKERS=4 in PowerShell); the timing pass always runs on one worker`);
    }
  }
}
