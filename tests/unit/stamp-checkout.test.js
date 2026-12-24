// A stamped commit checked out fresh still passes `check:stamp` (v1.3.1, brief item 22; roadmap section 2.7: "stamps, commits, checks
// the commit out in a fresh git worktree, and runs check:stamp there"). The fixture repository's .gitattributes make every text
// file CRLF in a checkout, so a build over raw bytes would differ there. Every git command runs with the isolated configuration
// of tests/helpers/stamp-fixture.js. When git cannot run the test fails naming the cause (tests/helpers/repo-lint.js's
// convention), never skips.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeFixture, fixtureFiles, workerFiles } from '../helpers/stamp-fixture.js';
import { describeGitFailure } from '../helpers/repo-lint.js';

function git(fx, args, cwd) {
  try {
    return fx.git(args, cwd);
  } catch (err) {
    throw new Error(`${describeGitFailure(err, err.stderr?.toString('utf8'))}: \`git ${args.join(' ')}\``);
  }
}

// The first tree is written with LF (as a developer's checkout on Linux), the fresh checkout gets CRLF from .gitattributes: the same
// build must come out of both, which only a build over LF-normalized text gives.
const lfFiles = () =>
  Object.fromEntries(Object.entries(fixtureFiles()).map(([k, v]) => [k, typeof v === 'string' ? v.replaceAll('\r\n', '\n') : v]));

test('a stamped, committed tree checked out into a fresh git worktree with CRLF text files passes check:stamp, and an edit there fails it', async () => {
  const fx = makeFixture({ files: lfFiles(), gitattributes: '* text=auto eol=crlf\n*.png binary\n' });
  try {
    assert.ok(!fx.read('src/main.js').includes(Buffer.from('\r\n')), 'the first tree holds LF');
    git(fx, ['init', '-q']);
    git(fx, ['add', '--', '.']);
    git(fx, ['commit', '-q', '-m', 'fixture']);

    const stamped = await fx.cli(['1.2.3']);
    assert.equal(stamped.code, 0, stamped.stderr);
    const build = /^stamp: written 1\.2\.3 ([0-9a-f]{16})$/m.exec(stamped.stdout)?.[1];
    assert.ok(build, stamped.stdout);
    assert.equal(git(fx, ['status', '--porcelain=v1']).split('\n').filter(Boolean).length, 2, 'only the two stamped files changed');
    git(fx, ['add', '--', '.']);
    git(fx, ['commit', '-q', '-m', 'stamp 1.2.3']);

    const second = path.join(fx.base, 'checkout');
    git(fx, ['worktree', 'add', '-q', '--detach', second, 'HEAD']);
    // The checkout really holds CRLF: a text file read raw, and the PNG's bytes untouched.
    assert.ok(fx.read('src/main.js', second).includes(Buffer.from('\r\n')), 'the checkout has CRLF in a text file');
    assert.ok(fx.read('version.json', second).includes(Buffer.from('\r\n')), 'and in a stamped file');
    assert.deepEqual(fx.read('img/a.png', second), fx.read('img/a.png', fx.dir), 'the PNG is as committed');

    const ok = await fx.cli(['--check'], { root: second });
    assert.equal(ok.code, 0, `${ok.stdout}${ok.stderr}`);
    assert.equal(ok.stdout, `stamp: ok 1.2.3 ${build}\n`);

    fs.appendFileSync(path.join(second, 'src', 'a.js'), '// edited\r\n');
    const bad = await fx.cli(['--check'], { root: second });
    assert.equal(bad.code, 1, `${bad.stdout}${bad.stderr}`);
    assert.match(bad.stderr, /build differs/);
  } finally {
    fx.cleanup();
  }
});

// v1.7.1: with a sw.js the block holds sha256s of the raw bytes, so only a checkout with the same line endings passes. The
// repository forces LF (.gitattributes), so the tree here does too; the case above keeps a tree without sw.js, whose build is
// the same with CRLF.
test('with a sw.js, a stamped, committed tree checked out fresh with LF passes check:stamp', async () => {
  const fx = makeFixture({ files: workerFiles(), gitattributes: '* text=auto eol=lf\n*.png binary\n' });
  try {
    git(fx, ['init', '-q']);
    git(fx, ['add', '--', '.']);
    git(fx, ['commit', '-q', '-m', 'fixture']);
    const stamped = await fx.cli(['1.2.3']);
    assert.equal(stamped.code, 0, stamped.stderr);
    assert.equal(git(fx, ['status', '--porcelain=v1']).split('\n').filter(Boolean).length, 3, 'the three stamped files changed');
    git(fx, ['add', '--', '.']);
    git(fx, ['commit', '-q', '-m', 'stamp 1.2.3']);
    const second = path.join(fx.base, 'checkout');
    git(fx, ['worktree', 'add', '-q', '--detach', second, 'HEAD']);
    const ok = await fx.cli(['--check'], { root: second });
    assert.equal(ok.code, 0, `${ok.stdout}${ok.stderr}`);
  } finally {
    fx.cleanup();
  }
});
