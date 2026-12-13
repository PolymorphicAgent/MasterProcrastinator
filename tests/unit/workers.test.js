// tests/helpers/workers.js (v1.1.5 addendum): the worker count of an e2e run (MP_WORKERS) and the check that keeps
// --workers out of tests/run-e2e.mjs. Pure functions: no browser, no server.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, test } from 'node:test';
import { checkE2eArgs, workersFor } from '../helpers/workers.js';

describe('workersFor', () => {
  test('unset: half the CPUs, rounded down, at least 1', () => {
    assert.deepEqual(workersFor({ env: {}, cpus: 16 }), { workers: 8, source: 'default' });
    assert.deepEqual(workersFor({ env: {}, cpus: 7 }), { workers: 3, source: 'default' });
    assert.deepEqual(workersFor({ env: {}, cpus: 2 }), { workers: 1, source: 'default' });
    assert.deepEqual(workersFor({ env: {}, cpus: 1 }), { workers: 1, source: 'default' });
  });

  test('an empty MP_WORKERS is unset (an empty string in a shell or a settings file)', () => {
    assert.deepEqual(workersFor({ env: { MP_WORKERS: '' }, cpus: 16 }), { workers: 8, source: 'default' });
  });

  test('MP_WORKERS is used as it is, above and below the default', () => {
    assert.deepEqual(workersFor({ env: { MP_WORKERS: '3' }, cpus: 16 }), { workers: 3, source: 'MP_WORKERS' });
    assert.deepEqual(workersFor({ env: { MP_WORKERS: '12' }, cpus: 4 }), { workers: 12, source: 'MP_WORKERS' });
    assert.deepEqual(workersFor({ env: { MP_WORKERS: '1' }, cpus: 64 }), { workers: 1, source: 'MP_WORKERS' });
    assert.deepEqual(workersFor({ env: { MP_WORKERS: '007' }, cpus: 4 }), { workers: 7, source: 'MP_WORKERS' });
  });

  test('anything but plain decimal digits of at least 1 throws, naming the value', () => {
    for (const bad of ['0', '-1', '+2', '2.5', 'abc', ' 4 ', '4 ', ' 4', '0x4', '1e1', '3\n', '99999999999999999999']) {
      assert.throws(
        () => workersFor({ env: { MP_WORKERS: bad }, cpus: 16 }),
        { message: `MP_WORKERS must be a positive integer, got ${JSON.stringify(bad)}` },
        JSON.stringify(bad),
      );
    }
  });

  test('the timing pass is one worker whatever MP_WORKERS says, even a value that would throw', () => {
    assert.deepEqual(workersFor({ env: { MP_E2E_PASS: 'timing', MP_WORKERS: '6' }, cpus: 16 }), { workers: 1, source: 'timing' });
    assert.deepEqual(workersFor({ env: { MP_E2E_PASS: 'timing' }, cpus: 16 }), { workers: 1, source: 'timing' });
    assert.deepEqual(workersFor({ env: { MP_E2E_PASS: 'timing', MP_WORKERS: 'abc' }, cpus: 16 }), { workers: 1, source: 'timing' });
    assert.equal(workersFor({ env: { MP_E2E_PASS: 'other' }, cpus: 16 }).source, 'default');
  });

  test('without arguments it reads process.env and the real CPU count', () => {
    const r = workersFor();
    assert.ok(Number.isInteger(r.workers) && r.workers >= 1, JSON.stringify(r));
  });
});

describe('checkE2eArgs', () => {
  test('refuses --workers, --workers=<n>, -j, -j<n> and -j in a bundle of short flags (-xj2, -xxj3), pointing to MP_WORKERS', () => {
    for (const bad of [['--workers'], ['--workers=3'], ['-j'], ['-j4'], ['--project=desktop', '--workers', '2'], ['x.spec.js', '-j2'], ['-xj2'], ['-xj'], ['-xj', '2'], ['-xxj3'], ['-hj2']]) {
      assert.throws(() => checkE2eArgs(bad), /MP_WORKERS/, JSON.stringify(bad));
    }
  });

  test('lets every other argument through, a j in the value of -c, -g, -G or -u included (-gjson greps for "json")', () => {
    for (const ok of [[], ['--project=desktop'], ['--output=out'], ['--grep', 'worker'], ['tests/e2e/classic/look-about.spec.js'], ['--pass-with-no-tests'], ['--list'], ['-x'], ['-gjson'], ['-xgjson'], ['-Gjunk'], ['-cjs/playwright.config.js'], ['-ujunk']]) {
      assert.doesNotThrow(() => checkE2eArgs(ok), JSON.stringify(ok));
    }
  });
});

describe('the wiring (a child process, nothing is started)', () => {
  // The caller's MP_E2E_PASS never reaches the child (MP_E2E_PASS=timing makes the config ignore MP_WORKERS); a test that
  // wants a pass sets it.
  const run = (args, env = {}) => {
    const childEnv = { ...process.env, MP_WORKERS: '', ...env };
    if (!('MP_E2E_PASS' in env)) delete childEnv.MP_E2E_PASS;
    return spawnSync(process.execPath, args, { cwd: new URL('../..', import.meta.url), env: childEnv, encoding: 'utf8', timeout: 60_000 });
  };

  test('run-e2e.mjs exits 2 with the MP_WORKERS message on --workers, before any test runs', () => {
    const r = run(['tests/run-e2e.mjs', '--workers=3', '--list']) /* --list: if the check were gone, nothing would run for real */;
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /MP_WORKERS/);
    assert.doesNotMatch(r.stdout, /workers:/);
  });

  test('the config throws the MP_WORKERS message on a bad value', () => {
    const r = run(['node_modules/playwright/cli.js', 'test', '--list'], { MP_WORKERS: 'abc' });
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /MP_WORKERS must be a positive integer, got "abc"/);
  });

  test('the timing pass ignores MP_WORKERS, even a bad value: the config loads', () => {
    const r = run(['node_modules/playwright/cli.js', 'test', '--list', '--pass-with-no-tests'], { MP_WORKERS: 'abc', MP_E2E_PASS: 'timing' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout + r.stderr, /MP_WORKERS must be/);
  });
});
