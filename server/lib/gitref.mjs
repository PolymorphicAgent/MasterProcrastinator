// /__dev/ref/<name>/ (dev only): an old commit of the site, served from a `git archive` copy on the same origin.
//
// The name map is fixed (roadmap §6). Anything not in it is 404, and so is a name whose tag doesn't exist yet.
// Git runs through execFile with an argument array, never through a shell, and every argument comes from the map.
// The archive is read into memory once per commit (commits are immutable). v1.1.1 adds the CDN-to-vendored rewrite.

import { execFile } from 'node:child_process';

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

/** The commit hash a name points to in the repository at `cwd`, or null. */
export async function resolveRef(name, cwd) {
  if (!isRefName(name)) return null;
  const entry = REF_MAP[name];
  const spec = entry.commit ? `${entry.commit}^{commit}` : `refs/tags/${entry.tag}^{commit}`;
  try {
    const out = await git(['rev-parse', '--verify', '--quiet', spec], cwd);
    const hash = out.toString('utf8').trim();
    return /^[0-9a-f]{40}$/.test(hash) ? hash : null;
  } catch {
    return null;
  }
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

/** Lazy per-server store of archive copies, keyed by commit hash. */
export function createRefStore(cwd) {
  const loaded = new Map();
  return {
    /** Resolves to { hash, files, dirs } or null when the name is unknown, its tag is missing, or git fails. */
    async get(name) {
      const hash = await resolveRef(name, cwd);
      if (!hash) return null;
      if (!loaded.has(hash)) {
        loaded.set(
          hash,
          git(['archive', '--format=tar', hash], cwd).then(parseTar),
        );
        loaded.get(hash).catch(() => loaded.delete(hash));
      }
      try {
        return { hash, ...(await loaded.get(hash)) };
      } catch {
        return null;
      }
    },
  };
}
