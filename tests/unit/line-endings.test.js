// Line endings (v1.1.6, item 10). The repository forces LF (`.gitattributes`), and the byte-for-byte tools (check-host's
// comparison, the vendor manifest's sha256, the seal vectors) read files as stored: a CRLF in the index would make a deploy
// from a Linux checkout differ from one made on Windows. `git ls-files --eol` shows how every tracked file is stored.
//
// When git cannot run (missing, not a repository, dubious ownership) the tests fail and name the cause; they never skip.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { GitUnavailable, describeGitFailure, eolViolations, git, parseEolList } from '../helpers/repo-lint.js';
import { REPO_ROOT } from '../helpers/paths.js';

/** A record as git writes it: info, a tab, the path. */
const record = (index, worktree, attr, file) => `i/${index.padEnd(8)}w/${worktree.padEnd(8)}attr/${attr.padEnd(24)}\t${file}\0`;

describe('the repository stores LF', () => {
  let entries;
  test('git lists the tracked files with their line endings', async () => {
    entries = parseEolList(await git(['ls-files', '--eol', '-z']));
    assert.ok(entries.length > 100, `read ${entries.length} entries: a parser that reads nothing must fail`);
    assert.ok(entries.some((e) => e.index === 'lf'), 'at least one text file stored as lf');
    assert.ok(entries.some((e) => e.index === '-text'), 'and binary files (the images, the fonts) as -text');
  });

  test('no tracked file is stored with CRLF or mixed line endings', () => {
    assert.ok(entries, 'the listing above ran');
    assert.deepEqual(eolViolations(entries), []);
  });

  test('.gitattributes keeps `* text=auto eol=lf`, `vendor/** -text` and `v1/vendor/** -text`', () => {
    const lines = fs.readFileSync(path.join(REPO_ROOT, '.gitattributes'), 'utf8').split(/\r?\n/).map((l) => l.trim());
    assert.ok(lines.includes('* text=auto eol=lf'), 'the LF rule is gone');
    assert.ok(lines.includes('vendor/** -text'), 'vendor/ must stay as packed');
    assert.ok(lines.includes('v1/vendor/** -text'), 'v1/vendor/ must stay as packed (a pattern with a slash is anchored at the root)');
  });
});

describe('the parser and the verdict, on planted git output', () => {
  const planted = Buffer.from(
    record('lf', 'lf', 'text=auto eol=lf', 'js/app.js') +
      record('crlf', 'crlf', 'text=auto eol=lf', 'docs/win.md') +
      record('mixed', 'mixed', 'text=auto eol=lf', 'docs/mixed.md') +
      record('-text', '-text', 'binary', 'img/1920.png') +
      record('none', 'none', 'text=auto eol=lf', 'empty.txt') +
      record('lf', 'crlf', 'text=auto eol=lf', 'tests/checked-out-as-crlf.js') +
      record('-text', '-text', '', 'path with spaces/and\ttab.bin') +
      record('', '', '', 'a-symlink'),
  );

  test('every record is read, with its path', () => {
    const entries = parseEolList(planted);
    assert.equal(entries.length, 8);
    assert.deepEqual(entries[0], { index: 'lf', worktree: 'lf', attr: 'text=auto eol=lf', path: 'js/app.js' });
    assert.equal(entries[6].path, 'path with spaces/and\ttab.bin', 'the path is everything after the first tab');
    assert.equal(entries[7].index, '', 'a symlink has no line-ending field');
  });

  test('only an index form of crlf or mixed is a violation: a CRLF working tree (autocrlf) and binary files are fine', () => {
    assert.deepEqual(eolViolations(parseEolList(planted)), ['docs/win.md (i/crlf)', 'docs/mixed.md (i/mixed)']);
  });

  test('a record it cannot read throws instead of being skipped', () => {
    assert.throws(() => parseEolList(Buffer.from('not a record\0')), /cannot read a git ls-files --eol record/);
    assert.throws(() => parseEolList(Buffer.from('i/lf w/lf attr/\0')), /cannot read/, 'no tab, no path');
  });
});

describe('when git cannot run, the failure names the cause', () => {
  test('missing git, not a repository, dubious ownership and any other failure', () => {
    assert.match(describeGitFailure({ code: 'ENOENT' }), /not installed or not on PATH/);
    assert.match(describeGitFailure({ code: 128 }, 'fatal: not a git repository (or any of the parent directories): .git'), /not a git repository/);
    assert.match(describeGitFailure({ code: 128 }, "fatal: detected dubious ownership in repository at 'X'"), /dubious ownership/);
    assert.match(describeGitFailure({ code: 129 }, 'usage: git ...'), /exit status 129/);
    assert.match(describeGitFailure({ code: 'EACCES' }, ''), /EACCES/);
  });

  test('git() rejects with a GitUnavailable, in the repository and outside it, never resolving to an empty list', async () => {
    const outside = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mp-nogit-'));
    try {
      await assert.rejects(
        () => git(['ls-files', '-z'], { cwd: outside }),
        (err) => {
          assert.ok(err instanceof GitUnavailable);
          assert.match(err.message, /not a git repository/);
          assert.ok(!err.message.includes(outside), "git's own message (which names the folder) is not repeated");
          return true;
        },
      );
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});
