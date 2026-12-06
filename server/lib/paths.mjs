// Safe request-path handling for mp-server (v1.1.0, rules kept and answered with v1.1.5's status codes).
//
// Rules, each with a test in tests/server and tests/unit:
//
//   1. The query string is split off ONCE, at the first literal "?" of the raw request target, before anything is
//      decoded. It is not parsed with new URL(), which resolves dot-segments before the checks below can see them.
//      After decoding, a "?" is an ordinary character, so "%3F" never splits a path ("/js/app.js%3Fv=1.1" is a 404).
//      v1.1.1's versioned URLs ("js/app.js?v=1.1") rely on this, and v1.1.5 keeps the same rule.
//   2. A path is refused (never "cleaned up") if it has a ".." segment, a dotfile or dot-directory segment (".git",
//      ".env"), a NUL byte or another control character, a backslash, or characters that mean something special on
//      Windows (":" for drive letters and alternate data streams, a trailing dot or space, 8.3 short names such as
//      GIT~1). Every refusal is a 404, the answer for a missing file: a probe learns nothing from it (v1.1.5). Only a
//      target that is not a path, or does not decode, is a 400.
//   3. After resolution, the real path of every thing met on the way (junctions and symlinks followed) must lie inside
//      the real root AND be allowed by the allowlist (server/lib/allowlist.mjs, through the `allow` callback), and
//      that check comes before a directory's 301 is decided.
//
// This file reaches the file system only through the default `node:fs` import, at call time (never a destructured or
// early-bound function), so in-process tests can patch `fs`: `fs.promises.realpath` (`fs.realpath.native` on Windows,
// which keeps the canonical case) and `fs.promises.stat`. No side effects when imported (v1.1.6's check-container
// imports this file from /app/server/lib/paths.mjs).

import fs from 'node:fs';
import path from 'node:path';

const WIN = process.platform === 'win32';

/** The only file-system error codes that mean "not found". Any other error is a real failure: see withFsRetry. */
export const NOT_FOUND_CODES = Object.freeze(['ENOENT', 'ENOTDIR', 'ENAMETOOLONG', 'ELOOP', 'EINVAL']);

/** True if `err` is one of NOT_FOUND_CODES. */
export function isNotFoundError(err) {
  return NOT_FOUND_CODES.includes(err?.code);
}

/**
 * Run an async file-system operation; if it throws something that is not a not-found error, wait `delayMs` and run it once
 * more (a transient error on Windows: antivirus, a file held open). A second failure is thrown to the caller, which
 * answers 503. A not-found error is thrown at once, without a retry.
 */
export async function withFsRetry(op, { delayMs = 50 } = {}) {
  try {
    return await op();
  } catch (err) {
    if (isNotFoundError(err)) throw err;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    return op();
  }
}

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
 * Why a decoded path segment is never served, or null if the name is fine. `reason` is for tests and the operator's own
 * eyes; it is never sent to a client. Used by parsePath and by listSiteFiles (so the list holds only files the server
 * could serve).
 */
export function checkSegment(seg) {
  if (seg === '..') return 'path traversal';
  if (seg.startsWith('.')) return 'dotfiles are not served';
  if (/[\x00-\x1f\x7f]/.test(seg)) return 'control character in a path segment';
  if (/[\\:*?"<>|]/.test(seg)) return 'character not allowed in a path segment';
  if (/[. ]$/.test(seg)) return 'trailing dot or space in a path segment';
  if (/~\d/.test(seg)) return 'short (8.3) file names are not served';
  return null;
}

/**
 * Decode a raw path (no query) into clean segments, or say why not.
 * Returns { ok: true, segments, trailingSlash } or { ok: false, status, reason }: 400 when the target is not a path or
 * does not decode, 404 for every other refusal. Empty and "." segments are dropped.
 */
export function parsePath(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.startsWith('/')) return refuse(400, 'request target must start with "/"');
  let decoded;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return refuse(400, 'malformed percent-encoding');
  }
  // A final "." segment names the directory ("/js/." is "/js/"), so a file asked for that way is not served either.
  const trailingSlash = decoded.endsWith('/') || /(^|\/)\.$/.test(decoded);
  const segments = [];
  for (const seg of decoded.split('/')) {
    if (seg === '' || seg === '.') continue;
    const why = checkSegment(seg);
    if (why) return refuse(404, why);
    segments.push(seg);
  }
  return { ok: true, segments, trailingSlash };
}

/** Segment-level prefix test, case-insensitive (Windows and macOS file systems are). */
export function startsWithSegments(segments, prefix) {
  if (segments.length < prefix.length) return false;
  return prefix.every((p, i) => segments[i].toLowerCase() === p.toLowerCase());
}

/**
 * Canonical absolute path (junctions and symlinks resolved), or null if it doesn't exist (a not-found code only: see
 * NOT_FOUND_CODES). Any other error is thrown, for the caller to retry and answer 503.
 */
export async function realpathOrNull(p) {
  try {
    if (WIN) {
      // The native realpath returns the canonical spelling (case, drive letter) on Windows; fs.promises has no .native.
      return await new Promise((resolve, reject) => {
        fs.realpath.native(p, (err, real) => (err ? reject(err) : resolve(real)));
      });
    }
    return await fs.promises.realpath(p);
  } catch (err) {
    if (isNotFoundError(err)) return null;
    throw err;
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

const NOT_FOUND = Object.freeze({ ok: false, status: 404, reason: 'not found' });

/**
 * Resolve clean segments to a regular file under `realRoot`.
 *   realRoot: canonical absolute root (from realpathOrNull).
 *   allow(relPath): the allowlist, asked about the canonical real path of everything met (root-relative, "/"-separated,
 *     "" for the root itself), a directory included. Required: without it nothing is served.
 *   trailingSlash: the request ended in "/". A file asked for with a slash is not served.
 * Returns { ok: true, file, size, mtimeMs } for a file, { ok: true, redirect, real } for an allowed directory asked for
 * without its slash (`redirect` is rebuilt from the clean segments, `real` is the directory's canonical path), or
 * { ok: false, status: 404, reason } for everything else, whatever the reason. Throws any file-system error that is not a
 * not-found code (see NOT_FOUND_CODES).
 */
export async function resolveFile(realRoot, segments, { trailingSlash = false, allow } = {}) {
  if (typeof allow !== 'function') throw new TypeError('resolveFile needs an allow(relPath) function');
  const attempt = async (parts) => {
    const real = await realpathOrNull(path.join(realRoot, ...parts));
    if (!real) return NOT_FOUND;
    if (!isInside(realRoot, real)) return { ok: false, status: 404, reason: 'resolves outside the root' };
    const rel = path.relative(realRoot, real).split(path.sep).filter(Boolean);
    // A link inside an allowed folder must not lead to a dotfile either.
    if (rel.some((s) => s.startsWith('.'))) return { ok: false, status: 404, reason: 'dotfile' };
    if (!allow(rel.join('/'))) return { ok: false, status: 404, reason: 'not allowed' };
    let st;
    try {
      st = await fs.promises.stat(real);
    } catch (err) {
      if (isNotFoundError(err)) return NOT_FOUND;
      throw err;
    }
    return { ok: true, real, st };
  };

  let r = await attempt(segments);
  if (!r.ok) return r;
  if (r.st.isDirectory()) {
    if (!trailingSlash && segments.length) {
      // Rebuilt from the clean segments, never from the raw target, so it can't become "//host/". It is decided only
      // here, after the directory's own real path passed the allowlist: a private directory never gets a 301.
      return { ok: true, redirect: '/' + segments.map(encodeURIComponent).join('/') + '/', real: r.real };
    }
    r = await attempt([...segments, 'index.html']);
    if (!r.ok) return r;
  } else if (trailingSlash) {
    return { ok: false, status: 404, reason: 'a file asked for with a trailing slash' };
  }
  if (!r.st.isFile()) return { ok: false, status: 404, reason: 'not a file' };
  return { ok: true, file: r.real, size: r.st.size, mtimeMs: r.st.mtimeMs };
}
