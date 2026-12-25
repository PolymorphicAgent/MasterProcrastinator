#!/usr/bin/env node
// stamp: the new app's version files (roadmap section 2.7, brief items 20 and 21) and the service worker's precache block
// (v1.7.1). Finalize runs it; an implementer never does.
//
//   node tools/stamp.mjs <X.Y.Z> [--release] [--kill-sw] [--root <dir>]     write the stamped texts when one differs
//   node tools/stamp.mjs --check [--root <dir>]                             do they agree with each other and with the files?
//
// Three files are stamped: src/version.js and version.json whole, and in sw.js (when the root has one) only the block between
// its two marker lines (server/lib/swblock.mjs): the version, the build and a sha256 of every file the worker keeps.
// --kill-sw adds "killSW": true to version.json, which tells every page to retire its worker; a stamp without it removes it.
//
// `build` is the first 16 hex digits of a SHA-256 over every shipped file (the allowlist's `listSiteFiles`, minus the two
// files this tool writes whole), each fed as "<path>\n<byte length>\n" and then its content; sw.js counts with the placeholder
// block in place of its block. A text file (by extension) has every CR LF replaced by LF first, so a checkout with CRLF gives
// the same build; any other file is its raw bytes. The block's sha256s are of the raw bytes, never normalized: they are what
// the server sends. So with a sw.js the stamp refuses a text file that holds CR LF.
// Importing this file prints nothing and starts nothing; the command line runs only when this file is the entry point.
//
// A line holds a version, a build, a repository-relative path or a fixed reason: never a machine path or a file's content.
// EXIT: 0 written, unchanged or ok; 1 refused or a failed check; 2 a usage error or a run that could not start.

import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { SITE, listSiteFiles, precacheFiles } from '../server/lib/allowlist.mjs';
import { PLACEHOLDER_BLOCK, findBlock, parseBlock, renderBlock } from '../server/lib/swblock.mjs';
import { compareVersions, isVersion } from '../src/core/semver.js';

export const USAGE = 'usage: node tools/stamp.mjs (<X.Y.Z> [--release] [--kill-sw] | --check) [--root <dir>]';

/** The two files the stamp writes whole. They never enter `build`. */
export const STAMPED = Object.freeze(['src/version.js', 'version.json']);
/** The service worker: stamped only between its markers, so the rest of it does enter `build`. */
export const WORKER = 'sw.js';
/** What the files hold until a Finalize stamps them; `check:stamp` refuses it by name. */
export const PLACEHOLDER_BUILD = '0000000000000000';
/** Files with one of these extensions (lower-cased) are hashed with CR LF turned into LF; every other file is raw bytes. */
export const TEXT_EXTENSIONS = Object.freeze(['.html', '.js', '.mjs', '.css', '.md', '.json', '.txt', '.svg', '.webmanifest']);

const VERSION_TEXT = /^\d+\.\d+\.\d+$/;
const NOT_A_WORK_TREE = 'stamp: not a git work tree; the clean-tree check was skipped';

/** A usage error: the command line or an argument is wrong. The tool exits 2. */
export class UsageError extends Error {}

/** The tree can't be stamped (a sw.js without its markers, a file name that needs encoding). The message is the reason. */
export class Refusal extends Error {}

const fileIn = (root, file) => path.join(root, ...file.split('/'));
const isText = (file) => TEXT_EXTENSIONS.includes(path.extname(file).toLowerCase());
const hasWorker = (root) => listSiteFiles(root).includes(WORKER);

/** `text` of a sw.js with `block` in place of its own. */
function withBlock(text, block) {
  const found = findBlock(text);
  if (found.problem) throw new Refusal(`${WORKER}: ${found.problem}`);
  return text.slice(0, found.start) + block + text.slice(found.end);
}

// ---------------------------------------------------------------------------------------------------------------------
// The build

/** The shipped client files: everything the allowlist serves but the two stamped files. Sorted, root-relative. */
export function shippedFiles(root) {
  return listSiteFiles(root).filter((p) => !STAMPED.includes(p));
}

/**
 * The bytes that enter the hash for `file` (relative path): normalized to LF for a text extension, else as stored; sw.js with
 * the placeholder block, so that writing the block never changes `build`.
 */
function hashedBytes(root, file) {
  const bytes = fs.readFileSync(fileIn(root, file));
  if (!isText(file)) return bytes;
  // latin1 maps every byte to one code unit and back, so only the CR LF pairs (and the block) change.
  let text = bytes.toString('latin1').replaceAll('\r\n', '\n');
  if (file === WORKER) text = withBlock(text, PLACEHOLDER_BLOCK);
  return Buffer.from(text, 'latin1');
}

/** The build of the tree at `root`: 16 lowercase hex digits. */
export function computeBuild(root) {
  const hash = createHash('sha256');
  for (const file of shippedFiles(root)) {
    const bytes = hashedBytes(root, file);
    hash.update(`${file}\n${bytes.length}\n`);
    hash.update(bytes);
  }
  return hash.digest('hex').slice(0, 16);
}

// ---------------------------------------------------------------------------------------------------------------------
// The two files' format

const JS_HEAD = '// Written by tools/stamp.mjs (npm run stamp -- <X.Y.Z>, roadmap §2.7). Never edit it by hand.\n';

/** The exact text of both stamped files for a version and a build; `killSW` adds its line to version.json. */
export function renderStamp({ version, build, killSW = false }) {
  return {
    'src/version.js': `${JS_HEAD}export const version = '${version}';\nexport const build = '${build}';\n`,
    'version.json': `{\n  "version": "${version}",\n  "build": "${build}"${killSW ? ',\n  "killSW": true' : ''}\n}\n`,
  };
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const VERSION_GROUP = '(\\d+\\.\\d+\\.\\d+)';
const BUILD_GROUP = '([0-9a-f]{16})';
// Built from renderStamp's own text, so the format has one definition. Each file has the forms with and without killSW.
const FORMAT = (() => {
  const make = (text) => new RegExp(`^${escapeRe(text).replace('@V@', VERSION_GROUP).replace('@B@', BUILD_GROUP)}$`);
  const plain = renderStamp({ version: '@V@', build: '@B@' });
  const killed = renderStamp({ version: '@V@', build: '@B@', killSW: true });
  return Object.fromEntries(STAMPED.map((f) => [f, { plain: make(plain[f]), killed: make(killed[f]) }]));
})();

/**
 * What the two files at `root` hold: { version, build, killSW }, or { problem }. Reads text, replaces every CR LF by LF first
 * (a checkout with CRLF holds both files with CRLF) and matches the exact format. Never `import()`: Node would cache it.
 */
export function readStamp(root) {
  const found = {};
  let killSW = false;
  for (const file of STAMPED) {
    let text;
    try {
      text = fs.readFileSync(fileIn(root, file), 'utf8');
    } catch {
      return { problem: `${file} is missing or unreadable` };
    }
    text = text.replaceAll('\r\n', '\n');
    // src/version.js has one form, so only version.json can match `killed` and not `plain`.
    let m = FORMAT[file].plain.exec(text);
    if (!m) {
      m = FORMAT[file].killed.exec(text);
      if (m) killSW = true;
    }
    if (!m) return { problem: `${file} is not in the stamp's format (a hand edit?)` };
    found[file] = { version: m[1], build: m[2] };
  }
  const a = found['src/version.js'];
  const b = found['version.json'];
  if (a.version !== b.version || a.build !== b.build) return { problem: 'src/version.js and version.json disagree' };
  return { version: a.version, build: a.build, killSW };
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The block's file list: every file the worker keeps, with the sha256 of the bytes it will be served with. */
function precacheList(root, stamped) {
  return precacheFiles(root).map((url) => {
    // The worker, the checks and the server take the name as it is: one that a URL would spell otherwise is refused.
    if (encodeURI(url) !== url || /[#?]/.test(url)) throw new Refusal(`a shipped file name needs encoding in a URL: ${url}`);
    return { url, sha256: sha256(Object.hasOwn(stamped, url) ? Buffer.from(stamped[url], 'utf8') : fs.readFileSync(fileIn(root, url))) };
  });
}

/**
 * The full text of the stamped files for `root` and `version`, with `build` computed from the allowlist's files: src/version.js,
 * version.json and, for a root with a sw.js, sw.js with its block. The block's sha256 of src/version.js is of the new text.
 * Writes nothing. Throws Refusal for a sw.js without its markers and for a file name that needs encoding.
 */
export function stampedFiles(root, version, { killSW = false } = {}) {
  const build = computeBuild(root);
  const files = renderStamp({ version, build, killSW });
  if (!hasWorker(root)) return files;
  const block = renderBlock({ version, build, cache: `mp-${version}-${build}`, files: precacheList(root, files) });
  return { ...files, [WORKER]: withBlock(fs.readFileSync(fileIn(root, WORKER), 'utf8'), block) };
}

/** The first of `files` that is a text file holding CR LF, or undefined. The server would send other bytes from a fresh clone. */
function firstWithCrlf(root, files) {
  return files.find((f) => {
    if (!isText(f)) return false;
    try {
      return fs.readFileSync(fileIn(root, f)).includes('\r\n');
    } catch {
      return false; // a missing file is another check's finding
    }
  });
}

const CRLF_REASON = (file) => `${file} holds CR LF line endings: the service worker's hashes would not match a fresh checkout`;

// ---------------------------------------------------------------------------------------------------------------------
// The clean-tree check

function runGit(root, args) {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['-C', root, ...args],
      { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024, windowsHide: true, env: { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' } },
      (err, stdout) => resolve(err ? null : stdout),
    );
  });
}

const real = (p) => {
  try {
    return fs.realpathSync.native(path.resolve(p));
  } catch {
    return path.resolve(p);
  }
};

/** The paths of a `git status --porcelain=v1 -z` listing (a rename or copy record carries its source as the next entry). */
function statusPaths(buf) {
  const parts = buf.toString('utf8').split('\0');
  const out = [];
  for (let i = 0; i < parts.length; i += 1) {
    const rec = parts[i];
    if (rec.length < 4) continue;
    out.push(rec.slice(3));
    if (rec[0] === 'R' || rec[0] === 'C' || rec[1] === 'R' || rec[1] === 'C') {
      i += 1;
      if (parts[i]) out.push(parts[i]);
    }
  }
  return out;
}

/** Is the sw.js on disk the committed one but for its block? (A second stamp before the commit finds its own block there.) */
async function differsOnlyInBlock(root) {
  const committed = await runGit(root, ['show', `HEAD:${WORKER}`]);
  if (committed === null) return false;
  try {
    const outside = (text) => withBlock(text, PLACEHOLDER_BLOCK);
    return outside(fs.readFileSync(fileIn(root, WORKER), 'utf8')) === outside(committed.toString('utf8'));
  } catch {
    return false; // deleted, or a marker is gone
  }
}

/**
 * Null when the shipped files are exactly what git has, a refusal text when not, and 'skipped' when `root` is not the top of a
 * git work tree or git cannot run. `listSiteFiles` reads the disk, so a file that is not committed as it is would enter `build`
 * but not the commit (an ignored file included: `git status` never lists those, `ls-files` shows they are not tracked).
 */
async function cleanTreeProblem(root) {
  const top = await runGit(root, ['rev-parse', '--show-toplevel']);
  if (top === null || real(top.toString('utf8').trim()) !== real(root)) return 'skipped';
  const specs = SITE.map((e) => e.path);
  const tracked = await runGit(root, ['ls-files', '-z', '--', ...specs]);
  const status = await runGit(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', ...specs]);
  if (tracked === null || status === null) return 'skipped';
  const trackedSet = new Set(tracked.toString('utf8').split('\0').filter(Boolean));
  const bad = new Set();
  for (const file of shippedFiles(root)) if (!trackedSet.has(file)) bad.add(file);
  const onlyBlock = await differsOnlyInBlock(root);
  for (const file of statusPaths(status)) if (!STAMPED.includes(file) && !(file === WORKER && onlyBlock)) bad.add(file);
  if (bad.size === 0) return null;
  const list = [...bad].sort();
  const more = list.length > 3 ? ` (and ${list.length - 3} more)` : '';
  return `shipped files that are not committed as they are on disk: ${list.slice(0, 3).join(', ')}${more}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// stamp and check

/**
 * Write the stamp for `version` (section 2.7's rules, in order). Resolves { status: 'written' | 'unchanged', version, build } or
 * { status: 'refused', reason }; throws UsageError for a version that is malformed or a `release` that is not for X.0.0.
 * A file is written when its text differs from the one wanted, not only when `build` does; with an unchanged `build` the
 * version stays (but for `release`). `warn(line)` hears the one line of a skipped clean-tree check.
 */
export async function stamp(root, version, { release = false, killSW = false, warn = () => {} } = {}) {
  if (typeof version !== 'string' || !VERSION_TEXT.test(version) || !isVersion(version)) throw new UsageError('the version must be X.Y.Z');
  if (release && !/^\d+\.0\.0$/.test(version)) throw new UsageError('--release is allowed only for a version X.0.0');
  const current = readStamp(root);
  if (current.problem) return { status: 'refused', reason: current.problem };
  if (compareVersions(version, current.version) < 0) return { status: 'refused', reason: `${version} is lower than the current ${current.version}` };
  const problem = await cleanTreeProblem(root);
  if (problem === 'skipped') warn(NOT_A_WORK_TREE);
  else if (problem !== null) return { status: 'refused', reason: problem };
  if (hasWorker(root)) {
    // The two files written whole are left out: this run gives them LF.
    const crlf = firstWithCrlf(root, listSiteFiles(root).filter((f) => !STAMPED.includes(f) && (f === WORKER || !f.startsWith('v1/'))));
    if (crlf !== undefined) return { status: 'refused', reason: CRLF_REASON(crlf) };
  }
  let build;
  let kept;
  let files;
  try {
    build = computeBuild(root);
    kept = build === current.build && !release ? current.version : version;
    files = stampedFiles(root, kept, { killSW });
  } catch (err) {
    if (err instanceof Refusal) return { status: 'refused', reason: err.message };
    throw err;
  }
  const differing = Object.entries(files).filter(([file, text]) => !fs.readFileSync(fileIn(root, file)).equals(Buffer.from(text, 'utf8')));
  if (differing.length === 0 && !release) return { status: 'unchanged', version: kept, build };
  for (const [file, text] of differing) fs.writeFileSync(fileIn(root, file), text);
  return { status: 'written', version: kept, build };
}

/** What is wrong with the sw.js of `root`, given the stamp's two files. */
function workerProblems(root, read) {
  const problems = [];
  const crlf = firstWithCrlf(root, [...precacheFiles(root), WORKER]);
  if (crlf !== undefined) problems.push(CRLF_REASON(crlf));
  const text = fs.readFileSync(fileIn(root, WORKER), 'utf8');
  try {
    new vm.Script(text, { filename: WORKER });
  } catch {
    problems.push(`${WORKER} does not compile`);
  }
  const block = parseBlock(text);
  if (block.problem) return [...problems, `${WORKER}: ${block.problem}`];
  const { precache } = block;
  if (precache === null) return [...problems, `${WORKER}: the precache block is the placeholder (not stamped)`];
  if (precache.version !== read.version || precache.build !== read.build || precache.cache !== `mp-${read.version}-${read.build}`) {
    problems.push(`${WORKER}: the block's version, build or cache name differs from version.json's`);
  }
  const listed = new Set(precache.files.map((f) => f.url));
  const wanted = precacheFiles(root);
  const missing = wanted.filter((f) => !listed.has(f));
  const extra = precache.files.map((f) => f.url).filter((f) => !wanted.includes(f));
  if (missing.length) problems.push(`${WORKER}: the block does not list ${missing[0]} (${missing.length} missing)`);
  if (extra.length) problems.push(`${WORKER}: the block lists ${extra[0]}, which is not shipped (${extra.length} too many)`);
  if (!missing.length && !extra.length && precache.files.length !== wanted.length) problems.push(`${WORKER}: the block lists a file twice`);
  const changed = precache.files.filter((f) => wanted.includes(f.url) && sha256(fs.readFileSync(fileIn(root, f.url))) !== f.sha256);
  if (changed.length) problems.push(`${WORKER}: the sha256 of ${changed[0].url} is not the file's (${changed.length} differ)`);
  return problems;
}

/**
 * Do the two files agree, hold the format, carry a real build, and does the build match the files? With a sw.js, is its block
 * the one a stamp would write for these files? { ok, problems }.
 */
export function checkStamp(root) {
  const read = readStamp(root);
  if (read.problem) return { ok: false, problems: [read.problem] };
  const problems = [];
  if (read.build === PLACEHOLDER_BUILD) problems.push('not stamped: the build is the placeholder');
  else {
    try {
      const build = computeBuild(root);
      if (build !== read.build) problems.push(`build differs: stamped ${read.build}, files give ${build}`);
    } catch (err) {
      if (!(err instanceof Refusal)) throw err;
      problems.push(err.message);
    }
  }
  if (hasWorker(root)) problems.push(...workerProblems(root, read));
  return { ok: problems.length === 0, problems };
}

// ---------------------------------------------------------------------------------------------------------------------
// The command line

export function parseArgs(argv, { defaultRoot }) {
  const o = { help: false, check: false, release: false, killSW: false, root: defaultRoot, version: null };
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--help' || a === '-h') o.help = true;
    else if (a === '--check') o.check = true;
    else if (a === '--release') o.release = true;
    else if (a === '--kill-sw') o.killSW = true;
    else if (a === '--root') {
      i += 1;
      if (i >= argv.length || argv[i] === '') throw new UsageError('--root needs a folder');
      o.root = argv[i];
    } else if (a.startsWith('--root=')) {
      if (a === '--root=') throw new UsageError('--root needs a folder');
      o.root = a.slice('--root='.length);
    } else if (a.startsWith('-')) throw new UsageError(`unknown argument ${a}`);
    else positional.push(a);
  }
  if (o.help) return o;
  if (positional.length > 1) throw new UsageError('only one version is allowed');
  o.version = positional[0] ?? null;
  if (o.check) {
    if (o.version !== null) throw new UsageError('--check takes no version');
    if (o.release) throw new UsageError('--check takes no --release');
    if (o.killSW) throw new UsageError('--check takes no --kill-sw');
  } else if (o.version === null) throw new UsageError('a version X.Y.Z or --check is required');
  return o;
}

/** Run the tool. Returns the exit code. `deps`: { out(line), err(line), defaultRoot }. */
export async function main(argv, deps = {}) {
  const out = deps.out ?? ((line) => process.stdout.write(`${line}\n`));
  const err = deps.err ?? ((line) => process.stderr.write(`${line}\n`));
  const defaultRoot = deps.defaultRoot ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  try {
    const o = parseArgs(argv, { defaultRoot });
    if (o.help) {
      out(USAGE);
      out('  <X.Y.Z>    write src/version.js, version.json and the block of sw.js when one differs (--release: X.0.0 only, the version moves)');
      out('  --kill-sw  tell every page to retire its service worker (a line of version.json; a stamp without it takes it out)');
      out('  --check    the stamped texts agree, and match the shipped files');
      out('  --root     the tree to stamp or check (default: the folder above tools/)');
      out('  exit: 0 written, unchanged or ok; 1 refused or a failed check; 2 a usage error');
      return 0;
    }
    if (o.check) {
      const r = checkStamp(o.root);
      if (!r.ok) {
        for (const p of r.problems) err(`stamp: ${p}`);
        return 1;
      }
      const s = readStamp(o.root);
      out(`stamp: ok ${s.version} ${s.build}`);
      return 0;
    }
    const r = await stamp(o.root, o.version, { release: o.release, killSW: o.killSW, warn: err });
    if (r.status === 'refused') {
      err(`stamp: refused: ${r.reason}`);
      return 1;
    }
    out(`stamp: ${r.status} ${r.version} ${r.build}`);
    return 0;
  } catch (e) {
    if (e instanceof UsageError) {
      err(`stamp: ${e.message}`);
      err(USAGE);
      return 2;
    }
    err(`stamp: could not run (${e?.code ?? e?.name ?? 'error'})`);
    return 2;
  }
}

/**
 * Is this module the script node was started with? Node resolves a symlink in the main module's URL but leaves `process.argv[1]` as typed,
 * so the two are compared by real path: run through a symlinked path the CLI must still run (`--check` that printed nothing and exited 0
 * would be a pass without a check).
 */
function isMainModule() {
  const entry = process.argv[1];
  if (entry === undefined || entry === '') return false;
  try {
    return fs.realpathSync(entry) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return import.meta.url === pathToFileURL(entry).href;
  }
}

if (isMainModule()) {
  process.exitCode = await main(process.argv.slice(2));
}
