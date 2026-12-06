// Safe request-path handling for mp-server (v1.1.0, dev grade).
//
// Three rules, each with a test in tests/server and tests/unit:
//
//   1. The query string is split off ONCE, at the first literal "?" of the raw request target, before anything is
//      decoded. It is not parsed with new URL(), which resolves dot-segments before the checks below can see them.
//      After decoding, a "?" is an ordinary character, so "%3F" never splits a path ("/js/app.js%3Fv=1.1" is a 404).
//      v1.1.1's versioned URLs ("js/app.js?v=1.1") rely on this, and v1.1.5 keeps the same rule.
//   2. A path is refused (never "cleaned up") if it has a ".." segment, a dotfile or dot-directory segment (".git",
//      ".env"), a NUL byte, a backslash, or characters that mean something special on Windows (":" for drive letters
//      and alternate data streams, a trailing dot or space, 8.3 short names such as GIT~1).
//   3. After resolution, the real path of the file (junctions and symlinks followed) must still lie inside the real
//      root, and must not lie inside a denied directory (the dev-only ones, in production mode).

import fs, { promises as fsp } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const WIN = process.platform === 'win32';
// The native realpath returns the canonical spelling (case, drive letter) on Windows; fs.promises has no .native.
const realpathNative = promisify(fs.realpath.native);

/** Split a raw request target at its first literal "?". The path part is returned exactly as received. */
export function splitTarget(rawTarget) {
  const target = String(rawTarget ?? '');
  const i = target.indexOf('?');
  return i === -1 ? { rawPath: target, query: '' } : { rawPath: target.slice(0, i), query: target.slice(i + 1) };
}

function refuse(status, reason) {
  return { ok: false, status, reason };
}

/**
 * Decode a raw path (no query) into clean segments, or say why not.
 * Returns { ok: true, segments, trailingSlash } or { ok: false, status, reason }.
 */
export function parsePath(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.startsWith('/')) return refuse(400, 'request target must start with "/"');
  let decoded;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return refuse(400, 'malformed percent-encoding');
  }
  if (decoded.includes('\0')) return refuse(400, 'NUL byte in path');
  if (decoded.includes('\\')) return refuse(403, 'backslash in path');
  const trailingSlash = decoded.endsWith('/');
  const segments = [];
  for (const seg of decoded.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') return refuse(403, 'path traversal');
    if (seg.startsWith('.')) return refuse(403, 'dotfiles are not served');
    if (/[\x00-\x1f\x7f]/.test(seg)) return refuse(400, 'control character in path');
    if (/[:*?"<>|]/.test(seg)) return refuse(404, 'character not allowed in a path segment');
    if (/[. ]$/.test(seg)) return refuse(403, 'trailing dot or space in a path segment');
    if (/~\d/.test(seg)) return refuse(403, 'short (8.3) file names are not served');
    segments.push(seg);
  }
  return { ok: true, segments, trailingSlash };
}

/** Segment-level prefix test, case-insensitive (Windows and macOS file systems are). */
export function startsWithSegments(segments, prefix) {
  if (segments.length < prefix.length) return false;
  return prefix.every((p, i) => segments[i].toLowerCase() === p.toLowerCase());
}

/** Canonical absolute path (junctions and symlinks resolved), or null if it doesn't exist. */
export async function realpathOrNull(p) {
  try {
    return await (WIN ? realpathNative(p) : fsp.realpath(p));
  } catch {
    return null;
  }
}

function norm(p) {
  const n = path.normalize(p);
  return WIN ? n.toLowerCase() : n;
}

/** True if `child` is `parent` or lies inside it (both canonical absolute paths). */
export function isInside(parent, child) {
  const rel = path.relative(norm(parent), norm(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Resolve clean segments to a regular file under `realRoot`.
 *   realRoot: canonical absolute root (from realpathOrNull).
 *   denyDirs: directories, relative to the root, whose files must not be served (dev-only ones in production).
 * Returns { ok: true, file, size, mtimeMs } | { ok: true, redirect } | { ok: false, status, reason }.
 */
export async function resolveFile(realRoot, segments, { trailingSlash = false, denyDirs = [] } = {}) {
  const deny = [];
  for (const d of denyDirs) {
    const r = await realpathOrNull(path.join(realRoot, d));
    if (r) deny.push(r);
  }
  const attempt = async (parts) => {
    const real = await realpathOrNull(path.join(realRoot, ...parts));
    if (!real) return { ok: false, status: 404, reason: 'not found' };
    if (!isInside(realRoot, real)) return { ok: false, status: 403, reason: 'resolves outside the root' };
    if (deny.some((d) => isInside(d, real))) return { ok: false, status: 404, reason: 'not found' };
    let st;
    try {
      st = await fsp.stat(real);
    } catch {
      return { ok: false, status: 404, reason: 'not found' };
    }
    return { ok: true, real, st };
  };

  let r = await attempt(segments);
  if (!r.ok) return r;
  if (r.st.isDirectory()) {
    if (!trailingSlash && segments.length) {
      // Rebuilt from the clean segments, never from the raw target, so it can't become "//host/".
      return { ok: true, redirect: '/' + segments.map(encodeURIComponent).join('/') + '/' };
    }
    r = await attempt([...segments, 'index.html']);
    if (!r.ok) return r;
  }
  if (!r.st.isFile()) return { ok: false, status: 404, reason: 'not a file' };
  return { ok: true, file: r.real, size: r.st.size, mtimeMs: r.st.mtimeMs };
}
