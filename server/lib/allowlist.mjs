// The allowlist: the paths mp-server serves, in every mode (roadmap §7 v1.1.5, brief item 1).
//
// Pure data and pure functions. Importing this file does no I/O (listSiteFiles reads the disk only when it is called), so
// v1.1.6's agreement test, the stamp (v1.3.1) and v1.7.1's precacheFiles can import it.
//
// A version that adds served paths adds them here, to the Dockerfile and to .dockerignore in one commit (v1.1.6's
// agreement test enforces that). v1.1.2-v1.1.4 add no top-level path (js/store.js was inside js/). v1.3.0 adds `v1/`, the classic
// snapshot (served until it retires with classic, never dev-only). v1.3.1 adds `next.html`, `version.json`, `src/` and `styles/`,
// the new app (roadmap §7 v1.3.1). v1.3.9, the switch-over, takes `next.html`, `js/` and `css/` out: the root `index.html` is
// the new app and classic lives only in `v1/`; `/next.html` is a route (a 308 to `/`), not a file. v1.7.0 adds
// `manifest.webmanifest` (its icons are under `img/`, which is served whole). v1.7.1 adds `sw.js`, the service worker; create-server's
// step 8 serves it (and the tombstone where a root has none).

import fs from 'node:fs';
import path from 'node:path';
import { checkSegment } from './paths.mjs';

/** What the site serves. `kind` is 'file' or 'dir'; paths are root-relative with "/" separators, a directory ends in "/". */
export const SITE = Object.freeze([
  { path: 'index.html', kind: 'file' },
  { path: 'ABOUT.md', kind: 'file' },
  { path: 'version.json', kind: 'file' },
  { path: 'manifest.webmanifest', kind: 'file' },
  { path: 'sw.js', kind: 'file' },
  { path: 'img/', kind: 'dir' },
  { path: 'vendor/', kind: 'dir' },
  { path: 'version-readmes/', kind: 'dir' },
  { path: 'v1/', kind: 'dir' },
  { path: 'src/', kind: 'dir' },
  { path: 'styles/', kind: 'dir' },
].map((e) => Object.freeze(e)));

/** Added to SITE only with --dev: the test harness pages. */
export const DEV_ONLY = Object.freeze([
  { path: 'tests/harness/', kind: 'dir' },
].map((e) => Object.freeze(e)));

/** Windows and macOS file systems ignore case, so the allowlist must too there; Linux (the container) is exact. */
const DEFAULT_CASE_INSENSITIVE = process.platform === 'win32' || process.platform === 'darwin';

/**
 * Is this root-relative path (separators "/", "" is the root, which means index.html) served?
 *   true for a listed file; for a listed directory's own path with or without its slash ("js", "js/": so the server can
 *   301 it) and for anything under it; plus the DEV_ONLY entries when `dev`.
 * A private directory's own name is false (404, no 301). A path with an empty, "." or ".." segment, a backslash or a control
 * character is never allowed here: callers pass clean paths, and this function does not rely on that.
 */
export function isAllowed(relPath, { dev = false, caseInsensitive = DEFAULT_CASE_INSENSITIVE } = {}) {
  if (typeof relPath !== 'string') return false;
  if (relPath === '') return true;
  const hadSlash = relPath.endsWith('/');
  const bare = hadSlash ? relPath.slice(0, -1) : relPath;
  const segments = bare.split('/');
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..' || /[\\\x00-\x1f\x7f]/.test(seg)) return false;
  }
  const fold = (s) => (caseInsensitive ? s.toLowerCase() : s);
  const wanted = fold(bare);
  for (const entry of dev ? [...SITE, ...DEV_ONLY] : SITE) {
    if (entry.kind === 'file') {
      if (!hadSlash && wanted === fold(entry.path)) return true;
    } else {
      const dir = fold(entry.path.slice(0, -1));
      if (wanted === dir || wanted.startsWith(`${dir}/`)) return true;
    }
  }
  return false;
}

function walk(root, rel, out) {
  let entries;
  try {
    entries = fs.readdirSync(path.join(root, ...rel.split('/').filter(Boolean)), { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (checkSegment(e.name) !== null || e.isSymbolicLink()) continue;
    const child = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walk(root, child, out);
    else if (e.isFile()) out.push(child);
  }
}

/**
 * The sorted root-relative paths of every regular file SITE serves under `root` (never DEV_ONLY): it walks the listed
 * directories, skips dotfiles and the names the path rules refuse (paths.mjs's checkSegment), and skips links. A listed
 * entry that does not exist under `root` is skipped. Works on any root (a copy, a Docker context). Synchronous.
 */
export function listSiteFiles(root) {
  const out = [];
  for (const entry of SITE) {
    const name = entry.path.replace(/\/$/, '');
    let st;
    try {
      st = fs.lstatSync(path.join(root, name));
    } catch {
      continue;
    }
    if (st.isSymbolicLink() || checkSegment(name) !== null) continue;
    if (entry.kind === 'file') {
      if (st.isFile()) out.push(name);
    } else if (st.isDirectory()) {
      walk(root, name, out);
    }
  }
  return out.sort();
}

/**
 * The files the service worker keeps (v1.7.1): every shipped file but sw.js itself, version.json (always asked of the server) and
 * classic's v1/ (network only). Licenses and unused icons included: one definition of "shipped".
 */
export function precacheFiles(root) {
  return listSiteFiles(root).filter((p) => p !== 'sw.js' && p !== 'version.json' && !p.startsWith('v1/'));
}
