// Fixture trees for the stamp's tests (v1.3.1, item 22): a small tree shaped like the site, made in a temporary folder, and the
// isolated git setup the git cases use. Node only. A test removes its own folder (`fx.cleanup()`).
//
//   const fx = makeFixture();                          // { dir (the tree), base (the temp folder), env, git(), cli(), cleanup() }
//   const fx = makeFixture({ git: true });             // the same, and `dir` is a committed git repository
//
// Every git command and every stamp CLI child runs with GIT_CONFIG_NOSYSTEM=1 and GIT_CONFIG_GLOBAL pointing to an empty
// file in the fixture's own folder, plus an author and committer without a dot in the address (the machine-paths scan does
// not flag it), so no user or system setting (commit.gpgsign, core.hooksPath, init.templateDir, core.autocrlf) applies.

import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REPO_ROOT } from './paths.js';
import { renderStamp } from '../../tools/stamp.mjs';

export const STAMP_CLI = path.join(REPO_ROOT, 'tools', 'stamp.mjs');
export const PLACEHOLDER = '0000000000000000';

/** The tree's files: text for most, and a PNG-like file whose bytes hold CR LF pairs. Keys are root-relative paths. */
export function fixtureFiles() {
  return {
    'index.html': '<!doctype html>\r\n<title>classic</title>\r\n',
    'src/a.js': 'export const a = 1;\r\n// two lines\r\n',
    'next.html': '<!doctype html>\r\n<title>new</title>\r\n',
    'src/main.js': 'export const main = 1;\r\n',
    'styles/a.css': 'body {\r\n  margin: 0;\r\n}\r\n',
    'img/a.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x0d, 0x0a, 0x00, 0xff]),
    ...renderStamp({ version: '0.0.0', build: PLACEHOLDER }),
  };
}

export function gitEnvFor(base) {
  const config = path.join(base, 'gitconfig');
  if (!fs.existsSync(config)) fs.writeFileSync(config, '');
  return {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: config,
    GIT_AUTHOR_NAME: 'stamp-test',
    GIT_AUTHOR_EMAIL: 'stamp-test@localhost',
    GIT_COMMITTER_NAME: 'stamp-test',
    GIT_COMMITTER_EMAIL: 'stamp-test@localhost',
    LC_ALL: 'C',
  };
}

export function writeFiles(dir, files) {
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
}

export function makeFixture({ git = false, files = fixtureFiles(), gitattributes = null } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-stamp-'));
  const dir = path.join(base, 'tree');
  fs.mkdirSync(dir);
  const env = gitEnvFor(base);
  const run = (cwd, args) => execFileSync('git', args, { cwd, env, stdio: 'pipe', windowsHide: true }).toString('utf8');
  const fx = {
    base,
    dir,
    env,
    /** Run git in `cwd` (default: the tree). */
    git: (args, cwd = dir) => run(cwd, args),
    /** Run the stamp CLI as a child (`script` is the path it is started through, a symlink in a test): { code, stdout, stderr }. */
    cli: (args, { root = dir, withRoot = true, script = STAMP_CLI } = {}) =>
      new Promise((resolve) => {
        execFile(process.execPath, [script, ...args, ...(withRoot ? ['--root', root] : [])], { env, timeout: 60_000, windowsHide: true }, (err, stdout, stderr) => {
          resolve({ code: err ? err.code : 0, stdout, stderr });
        });
      }),
    read: (rel, root = dir) => fs.readFileSync(path.join(root, ...rel.split('/'))),
    write: (rel, content, root = dir) => writeFiles(root, { [rel]: content }),
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
  if (gitattributes !== null) fs.writeFileSync(path.join(dir, '.gitattributes'), gitattributes);
  writeFiles(dir, files);
  if (git) {
    fx.git(['init', '-q']);
    fx.git(['add', '--', '.']);
    fx.git(['commit', '-q', '-m', 'fixture']);
  }
  return fx;
}
