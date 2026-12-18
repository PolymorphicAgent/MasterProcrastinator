// The classic snapshot (v1.3.0, brief item 4): `v1/` is classic 1.1 copied byte for byte, and it stays equal to the root
// classic until the switch-over.
//
// Why: until the switch-over the origin serves one classic at two places, the root (`/`, which tests, CLAUDE.md and every
// classic fix still edit) and the snapshot (`/v1/`, which the switch-over keeps while the root becomes the new app). A fix
// that reached only one of them would go unnoticed until the root copy is deleted, so this test compares EVERY file of the
// seven classic entries, not only js/ and css/. The rule is one: equal bytes. There are no path rewrites: every URL classic
// loads or fetches is already relative to its page (B17, v1.1.4: `fetch('ABOUT.md')`, `'version-readmes/' + ...`,
// `'img/placeholder.png'`; fonts.css' url(...) resolve inside vendor/; css/ has no url( at all), so the copy runs at /v1/ as
// it is. A later classic fix that needs a rewrite adds a documented rewrite table here, in its own version.
//
// A failure names the file and the command that repairs it (`cp js/app.js v1/js/app.js`): a classic fix edits both copies in
// one commit. The lists also equal git's tracked files: an untracked file in v1/ would reach the image (`.dockerignore` lets
// all of v1/ in). When git cannot run the test fails and names the cause; it never skips.
//
// This test retires at the switch-over (roadmap §7), when the root copy is deleted. From v1.3.3 the root's `version-readmes/` holds the
// new app's notes (`<major>.<minor>.md`, minor 1.3 and up) beside classic's `1.1.md` and `2.0.md`; only those two are in the snapshot.
//
// Paths are built from a variable entry (`classicPath(rel)` for the root, `path.join(REPO_ROOT, 'v1', rel)` for the copy),
// never from a literal js/, css/ or index.html: specs-grep.test.js scans every tests/**/*.js for those.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { before, describe, test } from 'node:test';
import { classicPath, REPO_ROOT } from '../helpers/paths.js';
import { trackedFiles } from '../helpers/repo-lint.js';

/**
 * The classic entries of SITE as v1.1.5 froze them, with `version-readmes/` narrowed to its two classic files in v1.3.3 (item 5):
 * the root's `version-readmes/` also holds the new app's notes from minor 1.3 on (`1.3.md`, which `v1/` must not have), and the
 * walker takes a file entry. Not derived from SITE: v1.3.1 grows SITE with files the snapshot must not hold. The other files of
 * the folder are judged by the "new-app notes" test below.
 */
const SNAPSHOT_ENTRIES = Object.freeze(['index.html', 'ABOUT.md', 'js/', 'css/', 'img/', 'vendor/', 'version-readmes/1.1.md', 'version-readmes/2.0.md']);
const V1_DIRNAME = 'v1';

/** `<major>.<minor>.md` with a minor at or above 1.3 (the new app's notes, roadmap §2.7). */
function isNewAppNotesName(name) {
  const m = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.md$/.exec(name);
  if (m === null) return false;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  return major > 1 || (major === 1 && minor >= 3);
}

const rootFile = (rel) => classicPath(...rel.split('/'));
const copyFile = (rel) => path.join(REPO_ROOT, V1_DIRNAME, ...rel.split('/'));

/**
 * Every regular file below `startRels` (root-relative '/' paths; a trailing '/' marks a directory), dotfiles included, as
 * sorted root-relative '/' paths. A link, a socket or anything else that is neither a file nor a directory goes to
 * `problems` by path. `toAbs` maps a relative path to an absolute one, `label` prefixes the path in a problem.
 */
function walk(toAbs, startRels, label = '') {
  const files = [];
  const problems = [];
  const visit = (rel) => {
    let stat;
    try {
      stat = fs.lstatSync(toAbs(rel));
    } catch (err) {
      if (err.code === 'ENOENT') return; // a missing entry shows as a missing file in the comparison
      throw err;
    }
    if (stat.isSymbolicLink()) problems.push(`${label}${rel} is a symbolic link`);
    else if (stat.isDirectory()) {
      for (const name of fs.readdirSync(toAbs(rel)).sort()) visit(`${rel}/${name}`);
    } else if (stat.isFile()) files.push(rel);
    else problems.push(`${label}${rel} is neither a file nor a directory`);
  };
  for (const start of startRels) visit(start.endsWith('/') ? start.slice(0, -1) : start);
  return { files: files.sort(), problems };
}

const rootWalk = () => walk(rootFile, SNAPSHOT_ENTRIES);
const copyWalk = () => walk(copyFile, fs.readdirSync(path.join(REPO_ROOT, V1_DIRNAME)).sort(), `${V1_DIRNAME}/`);

const underEntries = (file) => SNAPSHOT_ENTRIES.some((e) => (e.endsWith('/') ? file.startsWith(e) : file === e));

describe('v1/ is classic, byte for byte (until the switch-over)', () => {
  let root;
  let copy;
  before(() => {
    root = rootWalk();
    copy = copyWalk();
  });

  test('the walker reads something: the root list is large and holds the known files', () => {
    assert.ok(root.files.length >= 60, `only ${root.files.length} classic files found`);
    for (const f of ['index.html', 'js/app.js', 'css/styles.css', 'vendor/MANIFEST.json', 'version-readmes/1.1.md']) {
      assert.ok(root.files.includes(f), `the root list lacks ${f}`);
    }
  });

  test('neither folder holds a link or anything but files and directories', () => {
    assert.deepEqual(root.problems, [], 'in the root classic');
    assert.deepEqual(copy.problems, [], 'in v1/');
  });

  test('v1/ holds exactly the root classic\'s files and nothing else (dotfiles included)', () => {
    const rootSet = new Set(root.files);
    const copySet = new Set(copy.files);
    const extra = copy.files.filter((f) => !rootSet.has(f)).map((f) => `v1/${f} is not in classic, remove it`);
    const missing = root.files.filter((f) => !copySet.has(f)).map((f) => `missing from v1/: cp ${f} v1/${f}`);
    assert.deepEqual([...extra, ...missing], []);
  });

  test('every file of v1/ has the same bytes as its root twin', () => {
    const different = [];
    const copySet = new Set(copy.files);
    for (const f of root.files) {
      if (!copySet.has(f)) continue; // reported by the previous test
      if (!fs.readFileSync(rootFile(f)).equals(fs.readFileSync(copyFile(f)))) different.push(`${f} differs: cp ${f} v1/${f}`);
    }
    assert.deepEqual(different, []);
  });

  test('every other file of the root version-readmes/ is a new-app note (<major>.<minor>.md, minor 1.3 or above) with no twin under v1/', () => {
    const snapshotFiles = new Set(SNAPSHOT_ENTRIES);
    const others = fs.readdirSync(rootFile('version-readmes')).sort()
      .filter((name) => !snapshotFiles.has(`version-readmes/${name}`));
    assert.ok(others.length >= 1, 'the root holds no new-app notes yet');
    assert.deepEqual(others.filter((name) => !isNewAppNotesName(name)), [], 'a stray file in version-readmes/');
    const twins = others.filter((name) => fs.existsSync(copyFile(`version-readmes/${name}`)));
    assert.deepEqual(twins, [], 'v1/version-readmes/ must stay classic\'s: no twin of a new-app note');
  });

  test('both lists equal git\'s tracked files: an untracked file would reach the image', async () => {
    const tracked = await trackedFiles();
    const trackedRoot = tracked.filter(underEntries).sort();
    const trackedCopy = tracked.filter((f) => f.startsWith(`${V1_DIRNAME}/`)).map((f) => f.slice(V1_DIRNAME.length + 1)).sort();
    const notTracked = (files, tracks, prefix) => files.filter((f) => !tracks.includes(f)).map((f) => `${prefix}${f} is on disk but not tracked (git add it, or delete it)`);
    const notOnDisk = (files, tracks, prefix) => tracks.filter((f) => !files.includes(f)).map((f) => `${prefix}${f} is tracked but not on disk`);
    assert.deepEqual(
      [
        ...notTracked(root.files, trackedRoot, ''), ...notOnDisk(root.files, trackedRoot, ''),
        ...notTracked(copy.files, trackedCopy, `${V1_DIRNAME}/`), ...notOnDisk(copy.files, trackedCopy, `${V1_DIRNAME}/`),
      ],
      [],
    );
  });
});

describe('the walker, on a planted tree', () => {
  test('it lists dotfiles and nested files sorted, and reports a link by path', (t) => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-v1-walk-'));
    t.after(() => fs.rmSync(base, { recursive: true, force: true }));
    fs.mkdirSync(path.join(base, 'a', 'b'), { recursive: true });
    fs.writeFileSync(path.join(base, 'a', 'b', 'z.txt'), 'z');
    fs.writeFileSync(path.join(base, 'a', '.hidden'), 'h');
    fs.writeFileSync(path.join(base, 'top.txt'), 't');
    let linked = false;
    try {
      fs.symlinkSync(path.join(base, 'top.txt'), path.join(base, 'a', 'link.txt'));
      linked = true;
    } catch {
      // no symbolic links here (Windows without the privilege): the link case is skipped below
    }
    const { files, problems } = walk((rel) => path.join(base, ...rel.split('/')), ['a/', 'top.txt', 'absent/']);
    assert.deepEqual(files, ['a/.hidden', 'a/b/z.txt', 'top.txt']);
    assert.deepEqual(problems, linked ? ['a/link.txt is a symbolic link'] : []);
  });
});

describe('the new-app notes rule, on planted names', () => {
  test('a minor at or above 1.3 passes; classic\'s, a stray name and a malformed version fail', () => {
    for (const ok of ['1.3.md', '1.4.md', '1.10.md', '2.1.md']) assert.equal(isNewAppNotesName(ok), true, ok);
    for (const bad of ['1.1.md', '1.2.md', '1.03.md', '1.3.txt', 'notes.md', '1.3.0.md', '.1.3.md', '1.3.md.bak', '01.3.md']) assert.equal(isNewAppNotesName(bad), false, bad);
  });
});
