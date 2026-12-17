// Where classic's files are on disk. A test that reads index.html, js/ or css/ builds the path from here (a unit test
// greps for violations), so the switch-over only edits this file: it sets CLASSIC_DIR to 'v1' (roadmap §6).
// CLASSIC_DIRS (v1.3.0) lists the folders that hold a copy of classic: the root and the snapshot, ['.', 'v1']; the
// switch-over makes it ['v1']. A test whose subject is classic's served files loops over it and reads through
// classicPathIn(dir, ...).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The repository (worktree) root, absolute. */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The folder that holds classic's index.html, js/, css/ and img/, relative to REPO_ROOT. */
export const CLASSIC_DIR = '.';

/** The snapshot's folder (v1.3.0), relative to REPO_ROOT. */
export const V1_DIR = 'v1';

/** Every folder that holds classic, relative to REPO_ROOT: the root and the snapshot until the switch-over. */
export const CLASSIC_DIRS = Object.freeze(['.', V1_DIR]);

/** An absolute path inside one of classic's folders (`dir` is an entry of CLASSIC_DIRS): classicPathIn('v1', 'js', 'app.js'). */
export function classicPathIn(dir, ...parts) {
  if (typeof dir !== 'string' || !CLASSIC_DIRS.includes(dir)) throw new TypeError('classicPathIn: dir must be one of CLASSIC_DIRS');
  return path.resolve(REPO_ROOT, dir, ...parts);
}

/** An absolute path inside classic's folder: classicPath('js', 'app.js'). */
export function classicPath(...parts) {
  return classicPathIn(CLASSIC_DIR, ...parts);
}

/**
 * The one form in which two paths to the same folder compare equal (v1.1.6): symlinks and junctions resolved by the file
 * system (`realpathSync.native`; a path that doesn't exist is kept as given), then made absolute, and lower-cased on
 * win32, whose folders ignore case. Compare `canonicalPath(a) === canonicalPath(b)`, never the raw strings: a checkout
 * reached through a link, a short 8.3 name or another case is the same folder.
 */
export function canonicalPath(p) {
  let real = p;
  try {
    real = fs.realpathSync.native(p);
  } catch {
    // keep the path as given
  }
  real = path.resolve(real);
  return process.platform === 'win32' ? real.toLowerCase() : real;
}
