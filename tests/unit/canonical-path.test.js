// canonicalPath (tests/helpers/paths.js, v1.1.6): two paths to one folder compare equal after it, whatever link, case or
// relative spelling names them, and two folders never do.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { REPO_ROOT, canonicalPath } from '../helpers/paths.js';

describe('canonicalPath', () => {
  let base;
  let real;
  let other;
  let link;
  before(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-canon-'));
    real = path.join(base, 'real');
    other = path.join(base, 'other');
    fs.mkdirSync(real);
    fs.mkdirSync(other);
    link = path.join(base, 'link');
    // A directory junction on Windows (no privilege needed), a symlink elsewhere.
    fs.symlinkSync(real, link, process.platform === 'win32' ? 'junction' : 'dir');
  });
  after(() => fs.rmSync(base, { recursive: true, force: true }));

  test('a symlinked (junctioned) folder and its target are the same path', () => {
    assert.notEqual(path.resolve(link), path.resolve(real), 'the link and the target differ as strings');
    assert.equal(canonicalPath(link), canonicalPath(real));
    assert.equal(canonicalPath(path.join(link, 'x', '..')), canonicalPath(real), 'dot segments are resolved too');
  });

  test('two different folders stay different', () => {
    assert.notEqual(canonicalPath(real), canonicalPath(other));
    assert.notEqual(canonicalPath(link), canonicalPath(other));
  });

  test('a path that does not exist is kept, made absolute', () => {
    const missing = path.join(real, 'no', 'such', '..', 'folder');
    const got = canonicalPath(missing);
    assert.ok(path.isAbsolute(got));
    assert.equal(got, process.platform === 'win32' ? path.resolve(missing).toLowerCase() : path.resolve(missing));
  });

  test('case folds on win32 only', () => {
    if (process.platform === 'win32') assert.equal(canonicalPath(real.toUpperCase()), canonicalPath(real));
    else assert.notEqual(canonicalPath(path.join(base, 'REAL')), canonicalPath(real), 'POSIX paths are case-sensitive');
  });

  test('the repository root is canonical and absolute', () => {
    assert.ok(path.isAbsolute(canonicalPath(REPO_ROOT)));
    assert.equal(canonicalPath(canonicalPath(REPO_ROOT)), canonicalPath(REPO_ROOT), 'idempotent');
  });
});
