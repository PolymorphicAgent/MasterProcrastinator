// Where classic's files are on disk. A test that reads index.html, js/ or css/ builds the path from here (a unit test
// greps for violations), so the switch-over only edits this file: it sets CLASSIC_DIR to 'v1' (roadmap §6).
// v1.3.0 adds CLASSIC_DIRS (['.', 'v1']).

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
