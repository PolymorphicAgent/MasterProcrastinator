#!/usr/bin/env node
// doctor: is this machine ready to develop and test here? (roadmap section 7 v1.1.6 "Environment and handover", brief item 8;
// docs/agents/new-machine.md says when to run it.)   npm run doctor
//
//   node tools/doctor.mjs [--json] [--repo <dir>]                    the report
//   node tools/doctor.mjs --watch -- <command ...>                   run a command and watch the machine while it runs
//
// THE REPORT prints the OS, its release and the shell; Node against package.json's engines.node; git (the version, the branch,
// whether user.name is set, shallow or not, the pinned live1.0 commit and the tags v1.0 and v1.1); the @playwright/test version
// against package.json's pin and the four browser executables (from the playwright-core registry); the logical CPUs, the total
// and free RAM, the free disk on the repo's drive, the repo path's length and its OneDrive, Dropbox or /mnt/<drive> warnings; and
// the MP_WORKERS this machine can take. A failure has a fix command on the line below it. Read-only, no network, no writes, no
// dependencies. Exit 0 when nothing failed, 1 on a missing prerequisite, 2 on a usage error.
// THE WATCH runs the command (on win32 as one quoted string through the shell, elsewhere as argv with no shell), tees its output,
// counts the load-class strings of docs/progress/state.md in it (across chunk boundaries), samples the free RAM every 5 s from
// the start to the end, forwards SIGINT and SIGTERM, prints the minimum free RAM, the wall time and the counts, and exits with
// the command's status.
//
// WHAT IT NEVER PRINTS: the value of git's user.name or user.email (only "set" or "not set"), the host name, git's own output or
// error text (it parses the fields it asks for and classifies a failure by matching a few phrases, then prints fixed text), or
// the home folder (every printed path has it replaced by ~, and any other /home/<x>/, /Users/<x>/ or <drive>:\Users\<x>\ by
// <user>). Git runs with -C <repo>, LC_ALL=C, GIT_TERMINAL_PROMPT=0 and a 10 s timeout, and never fetch, pull, clone or
// `config --global`. Importing this file prints nothing and starts nothing.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const USAGE = 'usage: node tools/doctor.mjs [--json] [--repo <dir>] | --watch -- <command ...>';

/** The commit the live1.0 reference copy is made from: REF_MAP['live1.0'].commit of server/lib/gitref.mjs (a test pins them equal). */
export const PINNED_COMMIT = '8a5ced6cd1fb22e17640323fd145ccae3582c13b';

/** The load-class failure strings of docs/progress/state.md ("the load-class failure strings to grep a log for"), plus the 60 s timeout. */
export const LOAD_STRINGS = Object.freeze([
  'ERR_BLOB_OUT_OF_MEMORY', 'NotReadableError', 'UNKNOWN: unknown error', 'Close context', 'Target crashed', '0xC0000142',
  'ERR_NETWORK_CHANGED', 'download.path: canceled', 'Unexpected end of JSON input', 'Test timeout of 60000ms exceeded',
]);

const GIB = 1024 ** 3;
const GIT_TIMEOUT_MS = 10_000;
const SAMPLE_MS = 5000;
export const WORKERS_CAP = 8;
export const GB_PER_WORKER = 2.5;

class UsageError extends Error {}

// ---------------------------------------------------------------------------------------------------------------------
// Pure helpers

/**
 * The MP_WORKERS this machine can take: new-machine.md's formula, max(1, min(floor(cpus / 2), floor((free GiB - 2) / 2.5))),
 * and the suggestion, the smaller of it and 8 (above 8 is unproven).
 */
export function suggestWorkers(cpus, freeGb) {
  const formula = Math.max(1, Math.min(Math.floor(cpus / 2), Math.floor((freeGb - 2) / GB_PER_WORKER)));
  return { formula, suggested: Math.min(formula, WORKERS_CAP) };
}

/** Free memory in GiB (1024 ** 3 bytes), from os.freemem()'s bytes. */
export const gibOf = (bytes) => bytes / GIB;

/** "24.22.3" -> [24, 22, 3]; a missing part is 0. */
export function parseVersion(text) {
  const parts = String(text).trim().replace(/^v/, '').split('.');
  return [0, 1, 2].map((i) => {
    const n = Number(parts[i] ?? 0);
    return Number.isFinite(n) ? n : 0;
  });
}

/** -1, 0 or 1, numerically per part (never as strings: 1.64.10 is not 1.64.1). */
export function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

/** The minimum Node version of an engines.node range of the form ">=24" or ">=24.1.0", or null for anything else. */
export function nodeMinimum(range) {
  const m = /^\s*>=\s*v?(\d+(?:\.\d+){0,2})\s*$/.exec(String(range ?? ''));
  return m ? m[1] : null;
}

export const majorOf = (version) => parseVersion(version)[0];

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Make a text safe to print: the home folder becomes ~ (case-insensitively on win32, and in either slash style), and any other
 * /home/<x>/, /Users/<x>/ or <drive>:\Users\<x>\ becomes <user>.
 */
export function sanitize(text, { homedir = '', platform = process.platform } = {}) {
  let s = String(text);
  if (homedir.length > 3) {
    const forms = new Set([homedir, homedir.replace(/\\/g, '/'), homedir.replace(/\//g, '\\')]);
    for (const form of [...forms].sort((a, b) => b.length - a.length)) {
      s = s.replace(new RegExp(`${escapeRe(form)}(?=[\\\\/]|$|[\\s"'\`:;,)])`, platform === 'win32' ? 'gi' : 'g'), '~');
    }
  }
  s = s.replace(/\/home\/[^/\s<>]+\//g, '/home/<user>/');
  s = s.replace(/\/Users\/[^/\s<>]+\//g, '/Users/<user>/');
  s = s.replace(/([A-Za-z]:[\\/]+Users[\\/]+)[^\\/\s<>]+(?=[\\/]|$)/gi, '$1<user>');
  return s;
}

/**
 * Warnings about where the repository lives: a path longer than 60 characters, a OneDrive or Dropbox folder, and (under WSL) a
 * /mnt/<drive>/ path, which is a network file system. Returns an array of short texts (empty when the path is fine).
 */
export function pathWarnings(repo, { isWsl = false } = {}) {
  const warnings = [];
  if (repo.length > 60) warnings.push(`${repo.length} characters (more than 60: Windows' path limits and the tools' temporary folders suffer)`);
  if (/onedrive/i.test(repo)) warnings.push('inside a OneDrive folder (sync and file locks break the tests)');
  if (/dropbox/i.test(repo)) warnings.push('inside a Dropbox folder (sync and file locks break the tests)');
  if (isWsl && /^\/mnt\/[a-z](\/|$)/i.test(repo)) warnings.push('under /mnt/<drive> (a network file system under WSL: slow, and file watching breaks): clone inside the distro');
  return warnings;
}

const quoteWin = (arg) => (/^[\w@%+=:,./\\-]+$/.test(arg) ? arg : `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`);

/** How --watch starts its command: win32 as one quoted command string with a shell, elsewhere argv with no shell. */
export function planSpawn(cmd, platform) {
  if (platform === 'win32') return { file: cmd.map(quoteWin).join(' '), args: [], shell: true };
  return { file: cmd[0], args: cmd.slice(1), shell: false };
}

/** Count the load-class strings in streamed output, across chunk boundaries (a chunk may be a string or bytes). */
export function createLoadCounter(strings = LOAD_STRINGS) {
  const longest = Math.max(...strings.map((s) => s.length));
  const counts = Object.fromEntries(strings.map((s) => [s, 0]));
  const decoder = new StringDecoder('utf8');
  let tail = '';
  return {
    push(chunk) {
      const text = typeof chunk === 'string' ? chunk : decoder.write(chunk);
      const hay = tail + text;
      for (const s of strings) {
        // A match counts when it reaches into the new text: one that ends inside the kept tail was counted already.
        for (let at = hay.indexOf(s); at !== -1; at = hay.indexOf(s, at + 1)) if (at + s.length > tail.length) counts[s] += 1;
      }
      tail = hay.slice(-(longest - 1));
    },
    counts: () => ({ ...counts }),
  };
}

/** Parse the command line. */
export function parseArgs(argv) {
  const o = { json: false, help: false, repo: null, watch: false, cmd: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') o.help = true;
    else if (arg === '--json') o.json = true;
    else if (arg === '--repo' || arg.startsWith('--repo=')) {
      const v = arg === '--repo' ? argv[++i] : arg.slice('--repo='.length);
      if (!v) throw new UsageError('--repo needs a value');
      o.repo = v;
    } else if (arg === '--watch') {
      if (argv[i + 1] !== '--') throw new UsageError('--watch needs -- and a command: --watch -- npm test');
      o.watch = true;
      o.cmd = argv.slice(i + 2);
      if (o.cmd.length === 0) throw new UsageError('--watch -- needs a command');
      break;
    } else throw new UsageError(`unknown argument ${JSON.stringify(arg.length > 40 ? `${arg.slice(0, 40)}...` : arg)}`);
  }
  return o;
}

// ---------------------------------------------------------------------------------------------------------------------
// The machine: every read goes through these, so a test can fake a Windows, a WSL or a Linux box

/** The real machine. `repo` is the repository folder. */
export function realDeps(repo) {
  const readText = (file) => {
    try {
      return fs.readFileSync(file, 'utf8');
    } catch {
      return null;
    }
  };
  return {
    repo,
    platform: process.platform,
    arch: process.arch,
    release: os.release(),
    env: process.env,
    nodeVersion: process.versions.node,
    homedir: os.homedir(),
    cpus: os.availableParallelism(),
    totalmem: os.totalmem(),
    freemem: () => os.freemem(),
    readText,
    exists: (file) => fs.existsSync(file),
    statfs: (p) => {
      try {
        const s = fs.statfsSync(p);
        return { bavail: Number(s.bavail), bsize: Number(s.bsize) };
      } catch {
        return null;
      }
    },
    git: (args) => {
      const r = spawnSync('git', ['-C', repo, ...args], {
        encoding: 'utf8',
        timeout: GIT_TIMEOUT_MS,
        windowsHide: true,
        env: { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' },
      });
      return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', code: r.error?.code ?? null };
    },
    /** {chromium, 'chromium-headless-shell', firefox, webkit} -> executable path, through playwright-core's registry. */
    loadRegistry: () => {
      const require = createRequire(path.join(repo, 'package.json'));
      const registry = require('playwright-core/lib/coreBundle').registry.registry;
      const out = {};
      for (const name of ['chromium', 'chromium-headless-shell', 'firefox', 'webkit']) out[name] = registry.findExecutable(name)?.executablePath() ?? null;
      return out;
    },
    /** The public API's three executablePath() calls (no headless shell). */
    loadPublicApi: () => {
      const require = createRequire(path.join(repo, 'package.json'));
      const pw = require('@playwright/test');
      return { chromium: pw.chromium.executablePath(), firefox: pw.firefox.executablePath(), webkit: pw.webkit.executablePath() };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The report

const pass = (id, detail) => ({ id, ok: true, detail });
const warn = (id, detail, fix) => ({ id, ok: true, warn: true, detail, ...(fix ? { fix } : {}) });
const fail = (id, detail, fix) => ({ id, ok: false, detail, ...(fix ? { fix } : {}) });
const printable = (s) => (/^[\w./+@-]{1,100}$/.test(s) ? s : '(unprintable)');
const gib = (n) => `${n.toFixed(1)} GiB`;

const safeJson = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** Collect the checks of the report: [{ id, ok, warn?, detail, fix? }]. The paths in them are not yet sanitized. */
export function collectReport(d) {
  const results = [];
  const isWsl = d.platform === 'linux' && (Boolean(d.env.WSL_DISTRO_NAME) || /microsoft/i.test(d.release));

  results.push(pass('os', `${d.platform}${isWsl ? ' (WSL)' : ''} ${d.release} ${d.arch}`));
  const shell = d.env.SHELL ? printable(path.basename(d.env.SHELL)) : d.env.MSYSTEM ? 'Git Bash' : d.env.PSModulePath ? 'PowerShell or cmd' : 'unknown';
  results.push(pass('shell', shell));

  // package.json: the pins every other check reads.
  const pkg = safeJson(d.readText(path.join(d.repo, 'package.json')) ?? '');
  if (!pkg) results.push(fail('package-json', 'package.json cannot be read: is --repo the repository folder?', 'run it from the repository folder'));

  // Node.
  const range = pkg?.engines?.node;
  const min = nodeMinimum(range);
  if (min === null) results.push(fail('node', `Node ${d.nodeVersion}: package.json has no readable engines.node`, 'check package.json'));
  else if (compareVersions(d.nodeVersion, min) < 0) {
    results.push(fail('node', `Node ${d.nodeVersion} is older than package.json's minimum ${min}`, `install Node ${majorOf(min)} (nvm install ${majorOf(min)}, or NodeSource on WSL)`));
  } else results.push(pass('node', `Node ${d.nodeVersion} (package.json needs >=${min})`));
  const nvmrc = d.readText(path.join(d.repo, '.nvmrc'));
  if (nvmrc === null) results.push(warn('nvmrc', '.nvmrc is missing'));
  else if (min !== null && majorOf(nvmrc) !== majorOf(min)) results.push(warn('nvmrc', `.nvmrc says ${nvmrc.trim()}, package.json's engines.node says >=${min}: change one of them`));
  else results.push(pass('nvmrc', `.nvmrc says ${nvmrc.trim()}`));

  results.push(...collectGit(d));
  results.push(...collectPlaywright(d, pkg));

  // Resources.
  const freeGb = gibOf(d.freemem());
  results.push(pass('cpus', `${d.cpus} logical CPUs`));
  results.push(pass('memory', `${gib(gibOf(d.totalmem))} total, ${gib(freeGb)} free`));
  const fsInfo = d.statfs(d.repo);
  if (!fsInfo) results.push(warn('disk', 'the free disk space cannot be read'));
  else {
    const freeDisk = gibOf(fsInfo.bavail * fsInfo.bsize);
    results.push(freeDisk < 5 ? warn('disk', `${gib(freeDisk)} free on the repo's drive (the browsers and a full run need several GiB)`, 'free some disk space') : pass('disk', `${gib(freeDisk)} free on the repo's drive`));
  }
  const bad = pathWarnings(d.repo, { isWsl });
  results.push(bad.length ? warn('repo-path', bad.join('; '), 'clone to a shorter path, inside the Linux distro under WSL, outside OneDrive and Dropbox') : pass('repo-path', `${d.repo.length} characters`));
  const w = suggestWorkers(d.cpus, freeGb);
  results.push(pass('workers', `formula ${w.formula} (${d.cpus} CPUs, ${gib(freeGb)} free); suggested MP_WORKERS=${w.suggested}. Above ${WORKERS_CAP} is unproven: raise it only after two clean full runs with at least 2 GB free at the lowest point and no load-class failure`));
  return results;
}

function collectGit(d) {
  const out = [];
  const run = (...args) => d.git(args);
  const v = run('--version');
  const version = /^git version (\d+(?:\.\d+){1,3}(?:\.windows\.\d+)?)/.exec(v.stdout.trim());
  if (v.code === 'ENOENT' || v.status !== 0 || !version) {
    return [fail('git', v.code === 'ENOENT' ? 'git is not on PATH' : 'git cannot be run', 'install git (the distro\'s package, or Git for Windows)')];
  }
  out.push(pass('git', `git ${version[1]}`));

  const head = run('rev-parse', '--abbrev-ref', 'HEAD');
  if (head.status !== 0) {
    const text = `${head.stderr}`;
    if (/dubious ownership/i.test(text)) {
      out.push(fail('git-repo', 'git refuses the repository folder: it belongs to another user (dubious ownership)', 'from the repo folder, run git for one command as: git -c safe.directory="$PWD" <command> (never change the global git config for the owner)'));
    } else if (/not a git repository/i.test(text)) {
      out.push(fail('git-repo', 'the folder is not a git repository', 'clone the repository (a full clone, not a copy of the files)'));
    } else out.push(fail('git-repo', 'git cannot read the repository', 'check that the folder is a git clone you own'));
    return out;
  }
  const branch = head.stdout.trim();
  out.push(pass('git-branch', branch === 'HEAD' ? 'detached HEAD' : printable(branch)));

  const name = run('config', '--get', 'user.name');
  out.push(name.status === 0 && name.stdout.trim() !== '' ? pass('git-user', 'user.name is set') : warn('git-user', 'user.name is not set', 'git config user.name "<your name>" (and user.email: commits carry them)'));

  const shallow = run('rev-parse', '--is-shallow-repository');
  if (shallow.stdout.trim() === 'true') out.push(fail('git-shallow', 'the repository is shallow: /__dev/ref/ copies of older commits need the history', 'git fetch --unshallow --tags'));
  else out.push(pass('git-shallow', 'the repository is a full clone'));

  const pinned = run('cat-file', '-t', PINNED_COMMIT);
  out.push(pinned.status === 0 && pinned.stdout.trim() === 'commit' ? pass('git-pinned', `the live1.0 commit ${PINNED_COMMIT.slice(0, 7)} exists`) : fail('git-pinned', `the live1.0 commit ${PINNED_COMMIT.slice(0, 7)} is missing`, 'git fetch --unshallow --tags (or git fetch --tags)'));

  const tag = (name_) => run('rev-parse', '--verify', '--quiet', `refs/tags/${name_}^{commit}`).status === 0;
  out.push(tag('v1.0') ? pass('git-tag-v1.0', 'the tag v1.0 exists') : fail('git-tag-v1.0', 'the tag v1.0 is missing', 'git fetch --tags'));
  out.push(pass('git-tag-v1.1', tag('v1.1') ? 'the tag v1.1 exists' : 'the tag v1.1 does not exist yet (it is made at CP-1)'));
  return out;
}

function collectPlaywright(d, pkg) {
  const out = [];
  const pin = pkg?.devDependencies?.['@playwright/test'];
  const installed = safeJson(d.readText(path.join(d.repo, 'node_modules', '@playwright', 'test', 'package.json')) ?? '');
  if (!installed?.version) {
    out.push(fail('playwright', '@playwright/test is not installed (node_modules)', 'npm ci (npm ci --offline from the cache, once the first online npm ci was done)'));
  } else if (!pin) out.push(fail('playwright', `@playwright/test ${installed.version} is installed, but package.json has no pin`, 'check package.json'));
  else if (compareVersions(installed.version, pin) !== 0) {
    out.push(fail('playwright', `@playwright/test is ${installed.version}, package.json pins ${pin}`, 'npm ci'));
  } else out.push(pass('playwright', `@playwright/test ${installed.version} (the pin)`));

  let paths = null;
  let via = 'registry';
  let note = null;
  try {
    paths = d.loadRegistry();
  } catch {
    via = 'fallback';
    note = 'the playwright-core registry could not be read: the three public executablePath() calls are used, and the headless shell is not checked';
    try {
      paths = d.loadPublicApi();
    } catch {
      paths = null;
    }
  }
  if (note) out.push(warn('playwright-registry', note));
  const names = via === 'registry' ? ['chromium', 'chromium-headless-shell', 'firefox', 'webkit'] : ['chromium', 'firefox', 'webkit'];
  for (const name of names) {
    const exe = paths?.[name];
    if (!exe) out.push(fail(`playwright-${name}`, `no ${name} executable path is known`, 'npm ci, then npx playwright install chromium firefox webkit (the parent asks the owner first)'));
    else if (!d.exists(exe)) out.push(fail(`playwright-${name}`, `the ${name} executable is missing (${exe})`, 'npx playwright install chromium firefox webkit (the parent asks the owner first: about 1.25 GB)'));
    else out.push(pass(`playwright-${name}`, `the ${name} executable exists`));
  }
  if (d.platform === 'linux') {
    out.push(pass('playwright-libs', 'the browsers\' Linux system libraries cannot be checked read-only: if a browser fails to start, see docs/agents/new-machine.md section 2 step 6'));
  }
  return out;
}

/** Make a result printable: every path in its text is sanitized. */
export function sanitized(results, d) {
  const clean = (s) => (s === undefined ? s : sanitize(s, { homedir: d.homedir, platform: d.platform }));
  return results.map((r) => ({ ...r, detail: clean(r.detail), ...(r.fix ? { fix: clean(r.fix) } : {}) }));
}

export const formatResult = (r) => `${r.ok ? (r.warn ? 'warn' : 'ok') : 'FAIL'} ${r.id} ${r.detail}${r.fix ? `\n    fix: ${r.fix}` : ''}`;

// ---------------------------------------------------------------------------------------------------------------------
// --watch

/**
 * Run `cmd` and watch the machine. `deps`: { platform, spawn, freemem, sampleMs, now, stdout, stderr, out, homedir? }. Resolves the
 * command's exit status (128 plus the signal number for a signal, 127 when it could not start).
 */
export function runWatch(cmd, deps = {}) {
  const platform = deps.platform ?? process.platform;
  const spawnFn = deps.spawn ?? spawn;
  const freemem = deps.freemem ?? (() => os.freemem());
  const now = deps.now ?? (() => Date.now());
  const stdout = deps.stdout ?? process.stdout;
  const stderr = deps.stderr ?? process.stderr;
  const out = deps.out ?? ((line) => process.stdout.write(`${line}\n`));
  const plan = planSpawn(cmd, platform);
  const counters = { stdout: createLoadCounter(), stderr: createLoadCounter() };
  const samples = [freemem()];
  const started = now();
  return new Promise((resolve) => {
    let child;
    let timer;
    const handlers = [];
    const finish = (status, error) => {
      clearInterval(timer);
      for (const [sig, h] of handlers) process.off(sig, h);
      samples.push(freemem());
      const ms = now() - started;
      const merged = {};
      for (const c of Object.values(counters)) for (const [k, n] of Object.entries(c.counts())) merged[k] = (merged[k] ?? 0) + n;
      const found = Object.entries(merged).filter(([, n]) => n > 0).map(([k, n]) => `${k} x${n}`);
      const minFree = gibOf(Math.min(...samples));
      if (error) out(`doctor: the command could not be started (${error})`);
      out(`doctor --watch: min free RAM ${gib(minFree)} (${samples.length} samples), wall time ${(ms / 1000).toFixed(1)} s, exit status ${status}`);
      out(`doctor --watch: load-class strings: ${found.length ? found.join(', ') : 'none'}`);
      if (minFree < 2) out('doctor --watch: min free < 2 GB: fewer workers');
      resolve(status);
    };
    try {
      child = spawnFn(plan.file, plan.args, { shell: plan.shell, stdio: ['inherit', 'pipe', 'pipe'], windowsHide: true });
    } catch (err) {
      return finish(127, err?.code ?? 'error');
    }
    timer = setInterval(() => samples.push(freemem()), deps.sampleMs ?? SAMPLE_MS);
    for (const [name, stream, sink] of [['stdout', child.stdout, stdout], ['stderr', child.stderr, stderr]]) {
      stream?.on('data', (chunk) => {
        sink.write(chunk);
        counters[name].push(chunk);
      });
    }
    for (const sig of ['SIGINT', 'SIGTERM']) {
      const h = () => child.kill(sig);
      handlers.push([sig, h]);
      process.on(sig, h);
    }
    let settled = false;
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      finish(127, err?.code ?? 'error');
    });
    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      finish(code ?? (signal ? 128 + (os.constants.signals[signal] ?? 0) : 1));
    });
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// The command line

const DEFAULT_REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Run the tool; returns the exit code. `deps` replaces the machine (tests) and the output functions. */
export async function main(argv, deps = {}) {
  const out = deps.out ?? ((line) => process.stdout.write(`${line}\n`));
  const err = deps.err ?? ((line) => process.stderr.write(`${line}\n`));
  try {
    // -h and --help are doctor's own only before the `--` that starts a --watch command: after it they belong to the
    // watched command, which must run (FX-4).
    const watchAt = argv.indexOf('--watch');
    const commandAt = watchAt === -1 ? -1 : argv.indexOf('--', watchAt + 1);
    const own = commandAt === -1 ? argv : argv.slice(0, commandAt);
    if (own.includes('--help') || own.includes('-h')) {
      out(USAGE);
      out('  the report: OS, Node, git, Playwright and its browsers, CPUs, RAM, disk, the repo path, and the suggested MP_WORKERS');
      out('  --watch -- <command>: run it, tee its output, sample the free RAM every 5 s, count the load-class failure strings');
      out('  exit: 0 nothing failed, 1 a prerequisite is missing, 2 a usage error (--watch: the command\'s own status)');
      return 0;
    }
    const o = parseArgs(argv);
    if (o.watch) return await runWatch(o.cmd, { out, ...(deps.watch ?? {}) });
    const machine = deps.machine ?? realDeps(path.resolve(o.repo ?? DEFAULT_REPO));
    const results = sanitized(collectReport(machine), machine);
    const failed = results.filter((r) => !r.ok).length;
    const warned = results.filter((r) => r.ok && r.warn).length;
    if (o.json) out(JSON.stringify(results));
    else {
      for (const r of results) out(formatResult(r));
      out(`doctor: ${results.length} checks, ${failed} failed, ${warned} warnings`);
    }
    return failed ? 1 : 0;
  } catch (e) {
    if (e instanceof UsageError) {
      err(`doctor: ${e.message}`);
      err(USAGE);
    } else err(`doctor: could not run (${typeof e?.code === 'string' ? e.code : (e?.name ?? 'error')})`);
    return 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = await main(process.argv.slice(2));
}
