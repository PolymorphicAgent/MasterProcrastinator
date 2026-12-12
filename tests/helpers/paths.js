// Where classic's files are on disk. A test that reads index.html, js/ or css/ builds the path from here (a unit test
// greps for violations), so the switch-over only edits this file: it sets CLASSIC_DIR to 'v1' (roadmap §6).
// v1.3.0 adds CLASSIC_DIRS (['.', 'v1']).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The repository (worktree) root, absolute. */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The folder that holds classic's index.html, js/, css/ and img/, relative to REPO_ROOT. */
export const CLASSIC_DIR = '.';

/** An absolute path inside classic's folder: classicPath('js', 'app.js'). */
export function classicPath(...parts) {
  return path.resolve(REPO_ROOT, CLASSIC_DIR, ...parts);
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
