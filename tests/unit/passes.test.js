// tests/helpers/passes.js (v1.3.3): the three e2e passes (normal, timing, matrix) and the title filter each gives a project, and the way
// tests/run-matrix.mjs and playwright.config.js use them. Pure functions (no browser, no server); the two files are read or spawned.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { passOf, selectFor } from '../helpers/passes.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** The titles of one test of each kind, the way Playwright joins them (tags are part of the title). */
const TITLES = Object.freeze({
  plain: 'themes > every preset applies',
  smoke: 'themes > every preset applies @smoke',
  timing: 'sw > the tombstone waits @timing',
  smokeTiming: 'sw > the tombstone case @smoke @timing',
  matrix: 'matrix > midnight at 1440 @matrix',
  forcedark: 'shell > Force Dark, basic @forcedark',
  nowebgl: 'look > no WebGL @nowebgl',
});

/** Does a project that uses `select` run the test titled `title`? Playwright's rule: the grep matches and the grepInvert doesn't. */
function runs(select, title) {
  const grepOk = select.grep === undefined || select.grep.test(title);
  const invertOk = select.grepInvert === undefined || !select.grepInvert.test(title);
  return grepOk && invertOk;
}

const titlesRun = (select) => Object.keys(TITLES).filter((k) => runs(select, TITLES[k]));

describe('passOf', () => {
  test('absent and empty are the normal pass', () => {
    assert.equal(passOf({}), 'normal');
    assert.equal(passOf({ MP_E2E_PASS: '' }), 'normal');
  });

  test('timing and matrix are named by their word', () => {
    assert.equal(passOf({ MP_E2E_PASS: 'timing' }), 'timing');
    assert.equal(passOf({ MP_E2E_PASS: 'matrix' }), 'matrix');
  });

  test('any other value throws, naming it', () => {
    for (const bad of ['normal', 'Timing', 'MATRIX', ' matrix', 'matrix ', '1', 'timing,matrix', 'all']) {
      assert.throws(() => passOf({ MP_E2E_PASS: bad }), { message: `MP_E2E_PASS must be empty, "timing" or "matrix", got ${JSON.stringify(bad)}` }, JSON.stringify(bad));
    }
  });

  test('it reads process.env when no environment is given', () => {
    const was = process.env.MP_E2E_PASS;
    try {
      process.env.MP_E2E_PASS = 'matrix';
      assert.equal(passOf(), 'matrix');
      delete process.env.MP_E2E_PASS;
      assert.equal(passOf(), 'normal');
    } finally {
      if (was === undefined) delete process.env.MP_E2E_PASS;
      else process.env.MP_E2E_PASS = was;
    }
  });
});

describe('selectFor', () => {
  test('the normal pass: a project with no tag runs everything but @timing and @matrix', () => {
    assert.deepEqual(titlesRun(selectFor('normal')), ['plain', 'smoke', 'forcedark', 'nowebgl']);
  });

  test('the normal pass: a tagged project runs its tag and neither @timing nor @matrix', () => {
    assert.deepEqual(titlesRun(selectFor('normal', '@smoke')), ['smoke']);
    assert.deepEqual(titlesRun(selectFor('normal', '@forcedark')), ['forcedark']);
    assert.deepEqual(titlesRun(selectFor('normal', '@nowebgl')), ['nowebgl']);
    // a @smoke test that is also @timing, or also @matrix, is not in the normal pass
    assert.equal(runs(selectFor('normal', '@smoke'), 'x @smoke @matrix'), false);
    assert.equal(runs(selectFor('normal', '@smoke'), TITLES.smokeTiming), false);
  });

  test('the normal pass: its grepInvert matches an @matrix title and a @timing title, and no other', () => {
    const { grepInvert } = selectFor('normal');
    assert.ok(grepInvert.test(TITLES.matrix));
    assert.ok(grepInvert.test(TITLES.timing));
    for (const k of ['plain', 'smoke', 'forcedark', 'nowebgl']) assert.ok(!grepInvert.test(TITLES[k]), k);
  });

  test('the timing pass: only @timing tests, and the tag of a tagged project too; never an @matrix one', () => {
    assert.deepEqual(titlesRun(selectFor('timing')), ['timing', 'smokeTiming']);
    assert.deepEqual(titlesRun(selectFor('timing', '@smoke')), ['smokeTiming']);
    assert.deepEqual(titlesRun(selectFor('timing', '@forcedark')), []);
    assert.equal(runs(selectFor('timing'), 'x @timing @matrix'), false);
  });

  test('the matrix pass: a project with no tag runs only @matrix tests', () => {
    assert.deepEqual(titlesRun(selectFor('matrix')), ['matrix']);
  });

  test('the matrix pass: a tagged project runs nothing, even a title that holds its tag and @matrix', () => {
    for (const tag of ['@smoke', '@forcedark', '@nowebgl']) {
      const select = selectFor('matrix', tag);
      assert.deepEqual(titlesRun(select), [], tag);
      assert.equal(runs(select, `x ${tag} @matrix`), false, `${tag} with @matrix`);
    }
  });

  test('an unknown pass throws', () => {
    assert.throws(() => selectFor('everything'), { message: 'unknown pass "everything"' });
  });
});

describe('the callers', () => {
  test('playwright.config.js takes every project filter from selectFor and reads the pass from passOf', () => {
    const config = fs.readFileSync(new URL('../../playwright.config.js', import.meta.url), 'utf8');
    assert.match(config, /import \{ passOf, selectFor \} from '\.\/tests\/helpers\/passes\.js';/);
    assert.match(config, /const PASS = passOf\(\);/);
    assert.match(config, /return selectFor\(PASS, tag\);/);
    assert.ok(!/grepInvert/.test(config), 'no project filter is written in the config any more');
    assert.match(config, /`@matrix`: the screenshot matrix \(roadmap §6\) runs only through `npm run test:matrix`\./);
  });

  test('package.json has the test:matrix script', () => {
    const pkg = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    assert.equal(pkg.scripts['test:matrix'], 'node tests/run-matrix.mjs');
  });

  test('run-matrix refuses a worker flag with exit 2 and starts nothing', () => {
    for (const flag of ['--workers=2', '--workers', '-j3', '-xj2']) {
      const r = spawnSync(process.execPath, ['tests/run-matrix.mjs', flag, '--list'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, MP_WORKERS: '2' } });
      assert.equal(r.status, 2, flag);
      assert.match(r.stderr, /run-matrix: .*MP_WORKERS/, flag);
      assert.equal(r.stdout, '', flag);
    }
  });

  test('run-matrix refuses a bad MP_WORKERS with exit 2', () => {
    const r = spawnSync(process.execPath, ['tests/run-matrix.mjs', '--list'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, MP_WORKERS: '0' } });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /run-matrix: MP_WORKERS must be a positive integer/);
  });
});
