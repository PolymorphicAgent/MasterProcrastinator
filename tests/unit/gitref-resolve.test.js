// resolveRef against real git (v1.1.6, item 10): it returns null only for git's exit code 1 (a ref that is not there) and
// rethrows everything else, so createRefStore can report it. A folder that is not a repository, and a machine with no git.

import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { REF_MAP, resolveRef } from '../../server/lib/gitref.mjs';
import { REPO_ROOT } from '../helpers/paths.js';

const GITREF_URL = pathToFileURL(path.join(REPO_ROOT, 'server', 'lib', 'gitref.mjs')).href;

describe('resolveRef with real git', () => {
  let base;
  let notRepo;
  let emptyRepo;
  before(async () => {
    base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'mp-gitref-')));
    notRepo = path.join(base, 'plain');
    emptyRepo = path.join(base, 'repo');
    fs.mkdirSync(notRepo);
    fs.mkdirSync(emptyRepo);
    await new Promise((resolve, reject) => execFile('git', ['init', '-q', emptyRepo], { windowsHide: true }, (err) => (err ? reject(err) : resolve())));
  });
  after(() => fs.rmSync(base, { recursive: true, force: true }));

  test('a folder that is not a repository rethrows an error whose code is a number other than 1', async () => {
    await assert.rejects(
      () => resolveRef('live1.0', notRepo),
      (err) => {
        assert.equal(typeof err.code, 'number', `code ${err.code}`);
        assert.notEqual(err.code, 1);
        return true;
      },
    );
    await assert.rejects(() => resolveRef('cp1', notRepo), (err) => typeof err.code === 'number' && err.code !== 1);
  });

  test('a ref the repository does not have (the pinned commit, the tags v1.1 and v1.3) is null, not an error', async () => {
    for (const name of Object.keys(REF_MAP)) assert.equal(await resolveRef(name, emptyRepo), null, name);
  });

  test('an unknown name is null without running git at all (even in a folder that is not a repository)', async () => {
    assert.equal(await resolveRef('nope', notRepo), null);
    assert.equal(await resolveRef('__proto__', notRepo), null);
  });

  test('this repository resolves the pinned commit', async () => {
    assert.equal(await resolveRef('live1.0', REPO_ROOT), REF_MAP['live1.0'].commit);
  });

  test('with no git on PATH it rethrows ENOENT (run in a child node whose PATH is an empty folder)', async () => {
    const emptyPath = path.join(base, 'empty-path');
    fs.mkdirSync(emptyPath);
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (k.toLowerCase() === 'path') delete env[k];
    env.PATH = emptyPath;
    const script = `import(${JSON.stringify(GITREF_URL)}).then(async (m) => {
      try { await m.resolveRef('live1.0', ${JSON.stringify(REPO_ROOT)}); console.log('resolved'); }
      catch (err) { console.log('threw ' + err.code); }
    });`;
    const out = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['-e', script], { env, windowsHide: true });
      let stdout = '';
      child.stdout.on('data', (d) => (stdout += d));
      child.on('error', reject);
      child.on('close', () => resolve(stdout.trim()));
    });
    assert.equal(out, 'threw ENOENT');
  });
});
