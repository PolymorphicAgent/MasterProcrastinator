// The git side of the repository-hygiene unit tests (v1.1.6, items 10 and 11): line-endings, case-references and
// machine-paths. Node only, no Playwright. Everything the tests judge is read from git's own list of tracked files, never
// from the file system alone: on Windows and macOS a folder ignores case, so `fs.existsSync('Img/x.png')` succeeds where
// the Linux homelab (and git's index) says the file is `img/x.png`.
//
//   const files = await trackedFiles();                       // string[] of repository paths, '/'-separated
//   const entries = parseEolList(await git(['ls-files', '--eol', '-z']));
//   eolViolations(entries)                                    // the paths whose index form is crlf or mixed
//   caseProblems(refs, files)                                 // [{ from, ref, problem, fix? }]
//
// When git cannot run, `git()` throws a GitUnavailable whose message names the cause (git missing, not a repository,
// dubious ownership, another failure): a test that needs git fails with it and never skips.

import { execFile } from 'node:child_process';
import path from 'node:path';
import { REPO_ROOT } from './paths.js';

export class GitUnavailable extends Error {
  constructor(message) {
    super(message);
    this.name = 'GitUnavailable';
  }
}

/**
 * The cause of a git failure, as fixed text (never git's own message: it can name folders). `err` is what execFile gave
 * (`code` is the exit status or an error code such as ENOENT) and `stderr` what git wrote with LC_ALL=C.
 */
export function describeGitFailure(err, stderr = '') {
  const text = String(stderr);
  if (err?.code === 'ENOENT') return 'git is not installed or not on PATH (ENOENT)';
  if (/dubious ownership/i.test(text)) {
    return 'git refuses this folder: dubious ownership (the owner of the folder is not the user running the tests; run git once with -c safe.directory="$PWD", and never change the global config for it)';
  }
  if (/not a git repository/i.test(text)) return 'this folder is not a git repository (is it an unpacked archive?): the tracked files cannot be listed';
  return `git failed${typeof err?.code === 'number' ? ` with exit status ${err.code}` : err?.code ? ` (${err.code})` : ''}`;
}

/** Run git in the repository root. Resolves stdout as a Buffer; rejects with a GitUnavailable naming the cause. */
export function git(args, { cwd = REPO_ROOT } = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      ['-C', cwd, ...args],
      { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024, windowsHide: true, env: { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' } },
      (err, stdout, stderr) => {
        if (err) reject(new GitUnavailable(`${describeGitFailure(err, stderr?.toString('utf8'))}: \`git ${args.join(' ')}\``));
        else resolve(stdout);
      },
    );
  });
}

/** The tracked files of the repository (an `ls-files -z` list), in git's order. */
export function parseNulList(buf) {
  return buf.toString('utf8').split('\0').filter(Boolean);
}

export async function trackedFiles(options) {
  return parseNulList(await git(['ls-files', '-z'], options));
}

// ---- line endings ----------------------------------------------------------------------------------------------------

/**
 * `git ls-files --eol -z` output: one `i/<index> w/<worktree> attr/<attributes>\t<path>` record per file, NUL-separated.
 * Returns [{ index, worktree, attr, path }] (a symlink or a submodule has empty index and worktree fields). A record it cannot read throws: a parser that reads nothing passes nothing.
 */
export function parseEolList(buf) {
  const entries = [];
  for (const record of buf.toString('utf8').split('\0')) {
    if (record === '') continue;
    const tab = record.indexOf('\t');
    const m = tab === -1 ? null : /^i\/(\S*)\s+w\/(\S*)\s+attr\/(.*?)\s*$/.exec(record.slice(0, tab));
    if (!m) throw new Error(`cannot read a git ls-files --eol record: ${JSON.stringify(record.slice(0, 80))}`);
    entries.push({ index: m[1], worktree: m[2], attr: m[3], path: record.slice(tab + 1) });
  }
  return entries;
}

/** The paths stored with CRLF or mixed line endings (`i/-text` is binary, `i/none` empty, `i/lf` fine). */
export function eolViolations(entries) {
  return entries.filter((e) => e.index === 'crlf' || e.index === 'mixed').map((e) => `${e.path} (i/${e.index})`);
}

// ---- references that must match a tracked path exactly ------------------------------------------------------------------

const NOT_LOCAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i; // https:, data:, mailto:, blob:, //host, #fragment

/** A reference's path part as a repository path, resolved from `fromDir` ('' for the root), or null for a non-local URL. */
export function localTarget(ref, fromDir) {
  const raw = String(ref).trim();
  if (raw === '' || NOT_LOCAL.test(raw)) return null;
  const clean = raw.split(/[?#]/)[0];
  if (clean === '') return null;
  const joined = clean.startsWith('/') ? clean.slice(1) : path.posix.join(fromDir, clean);
  const normal = path.posix.normalize(joined);
  return normal === '.' ? '' : normal;
}

/** Every local `src` and `href` value of an HTML document, with comments removed: [{ ref }]. */
export function htmlReferences(html) {
  const text = html.replace(/<!--[\s\S]*?-->/g, '');
  const out = [];
  for (const m of text.matchAll(/<[a-z][^>]*>/gi)) {
    for (const a of m[0].matchAll(/\s(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) out.push(a[1] ?? a[2]);
  }
  return out;
}

/** Every `url(...)` of a stylesheet, with comments removed. */
export function cssUrls(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  for (const m of text.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s'"]*))\s*\)/gi)) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

/**
 * The string literals of a script that name a file under `img/`, `css/` or `vendor/`: 'img/placeholder.png'. A template
 * literal with a substitution (`${...}`) names no single file and is left out.
 */
export function jsPathLiterals(js) {
  const out = [];
  for (const m of js.matchAll(/(['"`])((?:img|css|vendor)\/[^'"`\n]*)\1/g)) {
    if (m[2].includes('${')) continue;
    out.push(m[2]);
  }
  return out;
}

/**
 * Judge references against the tracked files. `refs` is [{ from, ref, target }] with `target` a repository path from
 * `localTarget`. A target that ends in a slash (or is empty) names a folder: some tracked file must live under it. Compared
 * exactly; a case-only difference is its own problem and names the right spelling.
 */
export function caseProblems(refs, files) {
  const exact = new Set(files);
  const folded = new Map();
  for (const f of files) {
    const k = f.toLowerCase();
    if (!folded.has(k)) folded.set(k, f);
  }
  const folders = new Set();
  for (const f of files) {
    const parts = f.split('/');
    for (let i = 1; i < parts.length; i++) folders.add(`${parts.slice(0, i).join('/')}/`);
  }
  const foldedFolders = new Map([...folders].map((d) => [d.toLowerCase(), d]));
  const problems = [];
  for (const { from, ref, target } of refs) {
    const isFolder = target === '' || target.endsWith('/');
    if (isFolder ? target === '' || folders.has(target) : exact.has(target)) continue;
    const right = isFolder ? foldedFolders.get(target.toLowerCase()) : folded.get(target.toLowerCase());
    problems.push(
      right
        ? { from, ref, problem: `case differs from the tracked path (git has ${right})`, fix: right }
        : { from, ref, problem: 'no tracked file has this path' },
    );
  }
  return problems;
}
