// /__dev/ref/<name>/ (dev only): an old commit of the site, served from a `git archive` copy on the same origin.
//
// The name map is fixed (roadmap §6). Anything not in it is 404, and so is a name whose tag doesn't exist yet.
// Git runs through execFile with an argument array, never through a shell, and every argument comes from the map.
// The archive is read into memory once per commit (commits are immutable). The files are served as git has them, except
// that an HTML document gets the CDN-to-vendored rewrite of refrewrite.mjs (v1.1.1), done by the server per response.

import { execFile } from 'node:child_process';
import { errorLabel } from './log.mjs';

/** name -> commit hash, or tag. */
export const REF_MAP = Object.freeze({
  // The code the live site serves.
  'live1.0': Object.freeze({ commit: '8a5ced6cd1fb22e17640323fd145ccae3582c13b' }),
  // The signed-off CP-1 commit, and the signed-off CP-2b commit. Absent (404) until those tags exist.
  cp1: Object.freeze({ tag: 'v1.1' }),
  cp2b: Object.freeze({ tag: 'v1.3' }),
});

export function isRefName(name) {
  return typeof name === 'string' && Object.hasOwn(REF_MAP, name);
}

function git(args, cwd) {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      ['-c', 'core.autocrlf=false', '-c', 'core.eol=lf', ...args],
      { cwd, encoding: 'buffer', maxBuffer: 512 * 1024 * 1024, windowsHide: true },
      (err, stdout) => (err ? reject(err) : resolve(stdout)),
    );
  });
}

/**
 * The commit hash a name points to in the repository at `cwd`, or null when the name is unknown or git says the ref is not
 * there (exit code 1 of `rev-parse --verify --quiet`: `cp1` before the tag v1.1 exists, a commit this clone doesn't have).
 * Every other failure is rethrown (v1.1.6): exit 128 (not a repository, dubious ownership), ENOENT (no git on PATH), a
 * timeout. A caller that swallowed them all would serve a 404 for a checkout that git merely cannot read, and nobody would know.
 */
export async function resolveRef(name, cwd) {
  if (!isRefName(name)) return null;
  const entry = REF_MAP[name];
  const spec = entry.commit ? `${entry.commit}^{commit}` : `refs/tags/${entry.tag}^{commit}`;
  let out;
  try {
    out = await git(['rev-parse', '--verify', '--quiet', spec], cwd);
  } catch (err) {
    if (err?.code === 1) return null;
    throw err;
  }
  const hash = out.toString('utf8').trim();
  return /^[0-9a-f]{40}$/.test(hash) ? hash : null;
}

function field(buf, start, len) {
  const slice = buf.subarray(start, start + len);
  const nul = slice.indexOf(0);
  return slice.subarray(0, nul === -1 ? len : nul).toString('utf8');
}

function paxPath(data) {
  let pos = 0;
  while (pos < data.length) {
    const space = data.indexOf(0x20, pos);
    if (space === -1) break;
    const len = parseInt(data.subarray(pos, space).toString('ascii'), 10);
    if (!(len > 0)) break;
    const record = data.subarray(space + 1, pos + len - 1).toString('utf8');
    const eq = record.indexOf('=');
    if (eq !== -1 && record.slice(0, eq) === 'path') return record.slice(eq + 1);
    pos += len;
  }
  return null;
}

/** Parse the tar stream `git archive` writes into { files: Map(path -> Buffer), dirs: Set(path) }. */
export function parseTar(buf) {
  const files = new Map();
  const dirs = new Set();
  let off = 0;
  let pendingPath = null;
  while (off + 512 <= buf.length) {
    const header = buf.subarray(off, off + 512);
    if (header.every((b) => b === 0)) break;
    const size = parseInt(field(header, 124, 12).trim() || '0', 8);
    const type = String.fromCharCode(header[156] || 0x30);
    const prefix = field(header, 345, 155);
    const name = field(header, 0, 100);
    const data = buf.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    if (type === 'g') continue; // global pax header (carries the commit id)
    if (type === 'x') {
      pendingPath = paxPath(data);
      continue;
    }
    const full = (pendingPath ?? (prefix ? `${prefix}/${name}` : name)).replace(/\/+$/, '');
    pendingPath = null;
    if (type === '5') {
      if (full) dirs.add(full);
    } else if (type === '0') {
      files.set(full, Buffer.from(data));
    }
    // Symlinks and everything else are not served.
  }
  for (const f of files.keys()) {
    const parts = f.split('/');
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
  }
  return { files, dirs };
}

/** The one stderr line of a git failure (v1.1.5's logging policy: a fixed message and a code or name, never a path, a URL or git's stderr). */
export function gitFailureLine(label) {
  return `mp-server: /__dev/ref/ git failed (${label}); check that git is on PATH and the folder is a repository you own`;
}

/** `exit <n>` for git's numeric exit status, else the error's code or name as v1.1.5's errorLabel gives it. */
export function gitFailureLabel(err) {
  return typeof err?.code === 'number' ? `exit ${err.code}` : errorLabel(err);
}

/**
 * Lazy per-server store of archive copies, keyed by commit hash.
 * A name that resolved to a commit keeps that hash for the life of the server (a commit hash never changes, and a tag
 * that exists is not moved during a run), so a page with fifteen files costs one `git rev-parse`, not fifteen. Requests
 * that arrive while the first one is still resolving share it. A miss (an unknown name, a tag that doesn't exist yet,
 * a git failure) is never kept: a tag created later (v1.1 at CP-1) is found by the next request.
 * A git failure (not a plain missing ref) answers like a miss and is reported with `log`, one line per label per store, so a
 * broken checkout is not a silent 404 and a page of fifteen files is not fifteen lines. `log` defaults to stderr.
 * `resolve`, `archive` and `log` are for tests; they default to git and to a stderr line writer.
 */
export function createRefStore(
  cwd,
  { resolve = resolveRef, archive = (hash) => git(['archive', '--format=tar', hash], cwd), log = (line) => console.error(line) } = {},
) {
  const loaded = new Map();
  const hashes = new Map(); // name -> Promise<hash|null>, dropped again when it didn't resolve to a hash
  const reported = new Set(); // the labels already written: this store's own, so two stores never share one
  const report = (err) => {
    let label;
    try {
      label = gitFailureLabel(err);
    } catch {
      label = 'unknown';
    }
    if (reported.has(label)) return;
    reported.add(label);
    try {
      log(gitFailureLine(label));
    } catch {
      // a logger that throws must not turn a miss into a 500
    }
  };
  const hashOf = (name) => {
    if (!hashes.has(name)) {
      const pending = resolve(name, cwd);
      hashes.set(name, pending);
      pending.then((hash) => hash || hashes.delete(name), () => hashes.delete(name));
    }
    return hashes.get(name);
  };
  return {
    /** Resolves to { hash, files, dirs } or null when the name is unknown, its tag is missing, or git fails. */
    async get(name) {
      const hash = await hashOf(name).catch((err) => {
        report(err);
        return null;
      });
      if (!hash) return null;
      if (!loaded.has(hash)) {
        loaded.set(hash, Promise.resolve(archive(hash)).then(parseTar));
        loaded.get(hash).catch(() => loaded.delete(hash));
      }
      try {
        return { hash, ...(await loaded.get(hash)) };
      } catch (err) {
        report(err);
        return null;
      }
    },
  };
}
