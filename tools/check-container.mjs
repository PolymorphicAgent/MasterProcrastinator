#!/usr/bin/env node
// check-container: is this container what deploy/docker-compose.mp.yml says it is? (roadmap section 7 v1.1.6, brief item 7.)
// Run INSIDE the container, from a mount (tools/ is not in the image), on the homelab host:
//
//   docker compose -f deploy/docker-compose.mp.yml run --rm -v "$PWD/tools/check-container.mjs:/t/check-container.mjs:ro" mp node /t/check-container.mjs
//
//   node check-container.mjs [--app <dir>] [--data <dir>] [--json]       --app default /app, --data default $DATA_DIR, else /data
//
// Linux only. `--help` is answered (exit 0) before the platform check, on every OS; any other run elsewhere prints "run this inside
// the container" and exits 2. This file imports nothing of the repository except
// <app>/server/lib/{paths,allowlist,swblock,statefile}.mjs (the image's own copies), because it runs from a single-file mount.
//
// Checks (each id can fail on the setting it exists for; a test in tests/unit/check-container.test.js plants each one):
//   user       uid, gid and every supplementary group are not 0 (group root can write root-group files)
//   data       a new file .mp-check-<pid>-<8 hex> (mode 0600, open flag "wx") in the data folder is written, keeps mode 0600 and
//              is removed in a `finally`. The dot name is one v1.8 must ignore when it reads the folder.
//   resolver   in a temporary root: a plain file resolves (the positive control) while a directory symlink and a file symlink
//              that leave the root, and a sw.js symlink to js/app.js, are refused by the server's own resolveFile
//   precache   (v1.7.1) <app>/sw.js compiles, its block is stamped, lists exactly the files of <app>'s own precacheFiles, and
//              each file has the listed sha256: what a browser's worker downloads is what it expects. No sw.js: nothing to check
//   pid1       /proc/1/cmdline: node running `mp-server.mjs` directly (the compose file's setup), or Docker's init (docker-init, tini) running it
//   caps       CapInh, CapPrm, CapEff, CapBnd and CapAmb are all zero (NoNewPrivs is reported, not required: the homelab's
//              Docker can't exec under no-new-privileges, and with an empty bounding set and no setuid file it adds nothing). CapBnd is what proves cap_drop: [ALL]: a
//              non-root process has CapEff 0 whatever cap_drop says
//   read-only  creating <app>/.mp-ro-probe-<pid>-<8 hex> fails with EROFS (or /proc/self/mountinfo shows the mount as ro). EACCES
//              fails: /app is root-owned, so uid 1000 gets EACCES with or without read_only, and only EROFS proves the mount
//   reminders  (v1.8.3) <data>/reminders.json, judged by the image's own statefile.mjs (openState, which changes nothing) and
//              then by its mode: nothing for group and others. No file yet passes, with a detail of its own. It prints no
//              value of the file, and never mounts the reminder routes or starts the scheduler (a second one would send)
// Output and exit codes are those of tools/look.mjs: one line per check "ok|FAIL|warn <id> <detail>", a summary, --json for
// [{ id, ok, detail }]; exit 0 all passed, 1 a check failed, 2 a usage error or the tool couldn't run. The only files it writes
// are its probe files (and the one openState makes), each with a unique name and removed again. Importing it prints nothing and
// starts nothing.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

export const USAGE = 'usage: node check-container.mjs [--app <dir>] [--data <dir>] [--json]   (Linux only: run it inside the container)';
export const CHECK_IDS = Object.freeze(['user', 'data', 'resolver', 'precache', 'pid1', 'caps', 'read-only', 'reminders']);
const SELF = fileURLToPath(import.meta.url);

class UsageError extends Error {}

/** Parse the command line. `env` supplies DATA_DIR. */
export function parseArgs(argv, { env = process.env } = {}) {
  const o = { app: '/app', data: env.DATA_DIR || '/data', json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const eq = arg.startsWith('--') ? arg.indexOf('=') : -1;
    const flag = eq > 0 ? arg.slice(0, eq) : arg;
    const value = () => {
      const v = eq > 0 ? arg.slice(eq + 1) : argv[++i];
      if (v === undefined || v === '') throw new UsageError(`${flag} needs a value`);
      return v;
    };
    if (flag === '--help' || flag === '-h') o.help = true;
    else if (flag === '--json') o.json = true;
    else if (flag === '--app') o.app = value();
    else if (flag === '--data') o.data = value();
    else throw new UsageError(`unknown argument ${JSON.stringify(arg.length > 40 ? `${arg.slice(0, 40)}...` : arg)}`);
  }
  return o;
}

const pass = (id, detail, extra = {}) => ({ id, ok: true, detail, ...extra });
const fail = (id, detail) => ({ id, ok: false, detail });
const codeOf = (err) => (typeof err?.code === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(err.code) ? err.code : typeof err?.name === 'string' ? err.name.slice(0, 40) : 'error');

// ---------------------------------------------------------------------------------------------------------------------
// user

/** `ids` is { uid, gid, groups } (process.getuid(), getgid(), getgroups()). */
export function judgeUser({ uid, gid, groups }) {
  const zero = [];
  if (uid === 0) zero.push('uid');
  if (gid === 0) zero.push('gid');
  if ((groups ?? []).some((g) => g === 0)) zero.push('a supplementary group');
  if (zero.length) return fail('user', `running as root: ${zero.join(', ')} is 0 (uid ${uid}, gid ${gid}); the compose file has user: "1000:1000"`);
  return pass('user', `uid ${uid}, gid ${gid}, no group is 0`);
}

// ---------------------------------------------------------------------------------------------------------------------
// data

/**
 * Write, stat and remove one probe file in the data folder. `fsx` is node:fs or a fake; `hex` is 8 random hex characters.
 * The file is opened with "wx" so that a leftover is never overwritten (and never removed: it is not ours).
 */
export function probeData({ dataDir, fsx = fs, pid, hex }) {
  const name = `.mp-check-${pid}-${hex}`;
  const file = path.join(dataDir, name);
  let fd = null;
  let created = false;
  try {
    fd = fsx.openSync(file, 'wx', 0o600);
    created = true;
    fsx.writeSync(fd, 'mp-check\n');
    const mode = fsx.fstatSync(fd).mode & 0o777;
    if (mode !== 0o600) {
      return fail('data', `a new file in the data folder got mode ${mode.toString(8).padStart(3, '0')}, expected 600: this file system doesn't keep Unix modes (a Windows or network mount?)`);
    }
    return pass('data', 'a new file in the data folder is written with mode 0600 and removed');
  } catch (err) {
    const code = codeOf(err);
    if (code === 'EACCES' || code === 'EPERM') return fail('data', `the data folder isn't writable by this user (${code}): on the host run: sudo chown 1000:1000 <the data folder> (/mnt/sata512/mp/data in deploy/README.md)`);
    if (code === 'EROFS') return fail('data', 'the data folder is on a read-only file system (EROFS): the volume isn\'t mounted writable');
    if (code === 'EEXIST') return fail('data', `a leftover probe file ${name} is in the data folder (an earlier run was killed): remove it`);
    if (code === 'ENOENT') return fail('data', 'the data folder does not exist (ENOENT): is the volume mounted at --data?');
    return fail('data', `cannot write to the data folder (${code})`);
  } finally {
    if (fd !== null) {
      try {
        fsx.closeSync(fd);
      } catch {
        // already closed
      }
    }
    if (created) {
      try {
        fsx.unlinkSync(file);
      } catch {
        // gone already
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// resolver

/**
 * The server's own path resolver (<app>/server/lib/paths.mjs) against a temporary root under `tmpdir`: one plain file resolves
 * (without that positive control, a resolver that refuses everything would pass), and every link that leaves the root, or
 * that stands in for sw.js, is refused. The root goes through realpathOrNull first, as the server's own does.
 */
export async function checkResolver({ app, tmpdir, fsx = fs, importModule = (url) => import(url) }) {
  let paths;
  try {
    paths = await importModule(pathToFileURL(path.join(app, 'server', 'lib', 'paths.mjs')).href);
  } catch (err) {
    return fail('resolver', `cannot load server/lib/paths.mjs from --app (${codeOf(err)})`);
  }
  let base;
  try {
    base = fsx.mkdtempSync(path.join(tmpdir, 'mp-check-resolver-'));
  } catch (err) {
    return fail('resolver', `cannot make a temporary root (${codeOf(err)})`);
  }
  try {
    const root = path.join(base, 'root');
    const outside = path.join(base, 'outside');
    fsx.mkdirSync(path.join(root, 'js'), { recursive: true });
    fsx.mkdirSync(outside);
    fsx.writeFileSync(path.join(root, 'index.html'), '<!doctype html>\n');
    fsx.writeFileSync(path.join(root, 'js', 'app.js'), '// app\n');
    fsx.writeFileSync(path.join(outside, 'secret.txt'), 'outside the root\n');
    fsx.symlinkSync(path.join('..', 'outside'), path.join(root, 'dirlink'));
    fsx.symlinkSync(path.join('..', 'outside', 'secret.txt'), path.join(root, 'filelink.txt'));
    fsx.symlinkSync(path.join('js', 'app.js'), path.join(root, 'sw.js'));
    const realRoot = await paths.realpathOrNull(root);
    if (!realRoot) return fail('resolver', 'the temporary root cannot be resolved');
    const everything = () => true;
    const onlySw = (rel) => rel === 'sw.js';
    const plain = await paths.resolveFile(realRoot, ['index.html'], { allow: everything });
    if (!plain.ok || path.basename(plain.file) !== 'index.html') return fail('resolver', 'the resolver does not resolve a plain file (the positive control failed)');
    const nested = await paths.resolveFile(realRoot, ['js', 'app.js'], { allow: everything });
    if (!nested.ok) return fail('resolver', 'the resolver does not resolve a plain file in a folder (the positive control failed)');
    const refused = [
      ['a directory symlink that leaves the root', ['dirlink', 'secret.txt'], everything],
      ['the directory symlink itself', ['dirlink'], everything],
      ['a file symlink that leaves the root', ['filelink.txt'], everything],
      ['a sw.js symlink to js/app.js', ['sw.js'], onlySw],
    ];
    const served = [];
    for (const [label, segments, allow] of refused) {
      const r = await paths.resolveFile(realRoot, segments, { allow });
      if (r.ok) served.push(label);
    }
    if (served.length) return fail('resolver', `the resolver follows: ${served.join('; ')}`);
    return pass('resolver', 'a plain file resolves; links out of the root and a sw.js link are refused');
  } catch (err) {
    return fail('resolver', `the resolver check could not run (${codeOf(err)})`);
  } finally {
    try {
      fsx.rmSync(base, { recursive: true, force: true });
    } catch {
      // a temporary folder is left to the OS
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// precache

/**
 * The service worker's list against the image's own files: <app>/sw.js, read as text and compiled (never run), its block read
 * by <app>/server/lib/swblock.mjs, its URL set equal to <app>/server/lib/allowlist.mjs' precacheFiles, and every file's sha256
 * the listed one. A file that the image lost or changed would make every browser's install fail.
 */
export async function checkPrecache({ app, fsx = fs, importModule = (url) => import(url) }) {
  const load = async (name) => importModule(pathToFileURL(path.join(app, 'server', 'lib', name)).href);
  let allowlist;
  try {
    allowlist = await load('allowlist.mjs');
  } catch (err) {
    return fail('precache', `cannot load server/lib/allowlist.mjs from --app (${codeOf(err)})`);
  }
  let text;
  try {
    text = fsx.readFileSync(path.join(app, 'sw.js'), 'utf8');
  } catch (err) {
    if (err?.code === 'ENOENT') return pass('precache', 'the app folder has no sw.js: nothing to check');
    return fail('precache', `cannot read sw.js (${codeOf(err)})`);
  }
  try {
    new vm.Script(text, { filename: 'sw.js' });
  } catch {
    return fail('precache', 'sw.js does not compile as a classic script');
  }
  let block;
  let wanted;
  try {
    block = (await load('swblock.mjs')).parseBlock(text);
    wanted = allowlist.precacheFiles(app);
  } catch (err) {
    return fail('precache', `cannot read the list with server/lib of --app (${codeOf(err)})`);
  }
  if (block.problem) return fail('precache', `sw.js: ${block.problem}`);
  if (block.precache === null) return fail('precache', 'sw.js: the precache block is the placeholder (not stamped): no browser can install it');
  const { files } = block.precache;
  if (files.length === 0) return fail('precache', 'sw.js: the precache list is empty');
  const listed = new Set(files.map((f) => f.url));
  const problems = [];
  const missing = wanted.filter((f) => !listed.has(f));
  const extra = [...listed].filter((f) => !wanted.includes(f));
  if (missing.length) problems.push(`the list lacks ${missing.length} of the image's files, the first ${missing[0]}`);
  if (extra.length) problems.push(`the list names ${extra.length} that the image doesn't ship`);
  if (listed.size !== files.length) problems.push('the list names a file twice');
  const changed = [];
  for (const { url, sha256 } of files) {
    if (!wanted.includes(url)) continue;
    let bytes;
    try {
      bytes = fsx.readFileSync(path.join(app, ...url.split('/')));
    } catch (err) {
      changed.push(`${url} (${codeOf(err)})`);
      continue;
    }
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== sha256) changed.push(url);
  }
  if (changed.length) problems.push(`the sha256 is not the listed one for ${changed.length} of the files, the first ${changed[0]}`);
  if (problems.length) return fail('precache', `sw.js: ${problems.join('; ')}`);
  return pass('precache', `sw.js lists the ${wanted.length} files of build ${block.precache.build}, each with its sha256`);
}

// ---------------------------------------------------------------------------------------------------------------------
// pid1

const INITS = new Set(['docker-init', 'tini']);
const isNode = (t) => path.basename(t ?? '') === 'node';

/** `raw` is the content of /proc/1/cmdline (NUL-separated), `selfPath` this tool's own path. */
export function judgePid1(raw, selfPath = SELF) {
  if (typeof raw !== 'string' || raw === '') return fail('pid1', 'cannot read /proc/1/cmdline');
  const tokens = raw.split('\0');
  if (tokens.at(-1) === '') tokens.pop();
  if (tokens.length === 0) return fail('pid1', '/proc/1/cmdline is empty');
  let command = tokens;
  let viaInit = null;
  if (INITS.has(path.basename(tokens[0]))) {
    viaInit = path.basename(tokens[0]);
    const dash = tokens.indexOf('--');
    command = tokens.slice(dash === -1 ? 1 : dash + 1);
    if (command.length === 0) return fail('pid1', `${viaInit} runs no command`);
  }
  if (!isNode(command[0])) return fail('pid1', `PID 1 runs ${path.basename(command[0])}, not node: a shell or npm stands between the container and the server`);
  const script = command.slice(1).find((t) => !t.startsWith('-'));
  if (script === undefined) return fail('pid1', 'PID 1 is node with no script');
  if (command.includes('--dev')) return fail('pid1', 'the server runs with --dev: a production container never does');
  if (path.resolve(script) === path.resolve(selfPath)) {
    return pass('pid1', 'PID 1 is this check (a docker compose run): check the server\'s PID 1 with the README\'s exec command', { note: true });
  }
  if (path.basename(script) !== 'mp-server.mjs') return fail('pid1', `PID 1 runs node ${path.basename(script)}, not mp-server.mjs`);
  if (viaInit) return pass('pid1', `PID 1 is ${viaInit} running node mp-server.mjs`);
  return pass('pid1', 'PID 1 is node running mp-server.mjs directly (the compose file has no init: the server spawns no child and handles SIGTERM itself)');
}

// ---------------------------------------------------------------------------------------------------------------------
// caps

const CAP_FIELDS = ['CapInh', 'CapPrm', 'CapEff', 'CapBnd', 'CapAmb'];

/** `status` is the text of /proc/self/status. A field that is missing fails: never a pass by reading nothing. */
export function judgeCaps(status) {
  const text = typeof status === 'string' ? status : '';
  const bad = [];
  for (const name of CAP_FIELDS) {
    const m = new RegExp(`^${name}:\\s*([0-9a-fA-F]+)\\s*$`, 'm').exec(text);
    if (!m) bad.push(`${name} missing`);
    else if (!/^0+$/.test(m[1])) bad.push(`${name}=${m[1].toLowerCase()}`);
  }
  const nnp = /^NoNewPrivs:\s*(\d+)\s*$/m.exec(text);
  if (bad.length) return fail('caps', `${bad.join(', ')}; the compose file has cap_drop: [ALL] (a full CapBnd means cap_drop is missing)`);
  return pass('caps', `CapInh, CapPrm, CapEff, CapBnd and CapAmb are 0 (NoNewPrivs ${nnp ? nnp[1] : 'not shown'}, not required)`);
}

// ---------------------------------------------------------------------------------------------------------------------
// read-only

const unescapeMountPath = (s) => s.replace(/\\([0-7]{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8)));

/** Is the mount that holds `target` read-only, by the text of /proc/self/mountinfo? null when it can't be told. */
export function mountIsReadOnly(mountinfo, target) {
  if (typeof mountinfo !== 'string') return null;
  let best = null;
  for (const line of mountinfo.split('\n')) {
    const f = line.split(' ');
    if (f.length < 6) continue;
    const point = unescapeMountPath(f[4]);
    const inside = target === point || target.startsWith(point.endsWith('/') ? point : `${point}/`);
    if (inside && (best === null || point.length >= best.point.length)) best = { point, options: f[5].split(',') };
  }
  return best ? best.options.includes('ro') : null;
}

/** Try to create a file in the app folder. Read-only means EROFS (or a mountinfo that says ro); everything else fails. */
export function probeReadOnly({ app, fsx = fs, pid, hex, readMountInfo = () => null }) {
  const file = path.join(app, `.mp-ro-probe-${pid}-${hex}`);
  let fd = null;
  try {
    fd = fsx.openSync(file, 'wx', 0o600);
    return fail('read-only', 'a file could be created in the app folder: it is writable (is read_only: true missing?)');
  } catch (err) {
    const code = codeOf(err);
    if (code === 'EROFS') return pass('read-only', 'the app folder is on a read-only file system (EROFS)');
    let real = app;
    try {
      real = fsx.realpathSync(app);
    } catch {
      // the folder as given is all there is
    }
    if (mountIsReadOnly(readMountInfo(), real) === true) return pass('read-only', 'the app folder is on a mount that /proc/self/mountinfo shows as ro');
    if (code === 'EACCES' || code === 'EPERM') {
      return fail('read-only', 'the app folder isn\'t writable by this user, but its file system isn\'t read-only: is read_only: true missing? (/app is root-owned, so uid 1000 gets EACCES with or without it)');
    }
    return fail('read-only', `cannot tell whether the app folder is read-only (${code}): is --app the image's /app?`);
  } finally {
    if (fd !== null) {
      try {
        fsx.closeSync(fd);
      } catch {
        // already closed
      }
      try {
        fsx.unlinkSync(file);
      } catch {
        // gone already
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// reminders

const STATE_FILE = 'reminders.json';
// A placeholder, not this machine's folder; always with the file's name, since mode 600 on the folder would lock the server out.
const STATE_ON_HOST = `<the data folder>/${STATE_FILE}`;
// Both commands: a file left root's would be unreadable to uid 1000 after a chmod 600 alone.
const GIVE_BACK = `on the host run: sudo chown 1000:1000 ${STATE_ON_HOST} and sudo chmod 600 ${STATE_ON_HOST}`;

/** The reason openState gave (it holds no value and no path), followed by the way out. */
function refusal(reason) {
  if (reason.startsWith('DATA_DIR')) return `${reason}: see the \`data\` check`;
  if (reason === `${STATE_FILE} is not valid`) return `${reason}: see deploy/README.md, "Reminders (v1.8)"`;
  if (/can't be read \((EACCES|EPERM)\)$/.test(reason)) return `${reason}: ${GIVE_BACK}`;
  return reason;
}

/**
 * <data>/reminders.json, as the server would take it: the image's own statefile.mjs judges it (openState changes nothing), and
 * the mode is looked at here, since openState accepts a file that others can read. Nothing of the file is printed, and neither
 * the reminder routes nor the scheduler are touched.
 */
export async function checkReminders({ data, app, fsx = fs, importModule = (url) => import(url) }) {
  let stats;
  try {
    stats = fsx.lstatSync(path.join(data, STATE_FILE));
  } catch (err) {
    if (err?.code === 'ENOENT') return pass('reminders', `no ${STATE_FILE} yet: the server writes it at the first unlock`);
    return fail('reminders', `cannot look at ${STATE_FILE} (${codeOf(err)}): see the \`data\` check`);
  }
  let statefile;
  try {
    statefile = await importModule(pathToFileURL(path.join(app, 'server', 'lib', 'statefile.mjs')).href);
  } catch (err) {
    return fail('reminders', `cannot load server/lib/statefile.mjs from --app (${codeOf(err)})`);
  }
  let state;
  try {
    state = await statefile.openState({ dir: data, root: app });
  } catch (err) {
    return fail('reminders', `the reminders check could not run (${codeOf(err)})`);
  }
  if (!state.ok) return fail('reminders', refusal(state.reason));
  const mode = stats.mode & 0o777;
  const shown = mode.toString(8).padStart(4, '0');
  if (mode & 0o077) return fail('reminders', `${STATE_FILE} has mode ${shown}: others can read the topics; ${GIVE_BACK}`);
  return pass('reminders', `${STATE_FILE} is valid, mode ${shown}`);
}

// ---------------------------------------------------------------------------------------------------------------------
// the run

const readQuietly = (fsx, file) => {
  try {
    return fsx.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

/** Run every check. `deps` (all optional) is the machine: { fsx, proc, tmpdir, pid, randomHex, importModule, selfPath }. */
export async function runChecks({ app, data }, deps = {}) {
  const fsx = deps.fsx ?? fs;
  const proc = deps.proc ?? process;
  const pid = deps.pid ?? process.pid;
  const hex = deps.randomHex ?? (() => crypto.randomBytes(4).toString('hex'));
  const ids = { uid: proc.getuid?.(), gid: proc.getgid?.(), groups: proc.getgroups?.() ?? [] };
  return [
    judgeUser(ids),
    probeData({ dataDir: data, fsx, pid, hex: hex() }),
    await checkResolver({ app, tmpdir: deps.tmpdir ?? os.tmpdir(), fsx, importModule: deps.importModule }),
    await checkPrecache({ app, fsx, importModule: deps.importModule }),
    judgePid1(readQuietly(fsx, '/proc/1/cmdline'), deps.selfPath ?? SELF),
    judgeCaps(readQuietly(fsx, '/proc/self/status')),
    probeReadOnly({ app, fsx, pid, hex: hex(), readMountInfo: () => readQuietly(fsx, '/proc/self/mountinfo') }),
    await checkReminders({ data, app, fsx, importModule: deps.importModule }),
  ];
}

export const formatResult = (r) => `${r.ok ? (r.note ? 'warn' : 'ok') : 'FAIL'} ${r.id} ${r.detail}`;

/** Run the tool; returns the exit code. `deps`: { platform, env, out, err } and runChecks' machine. */
export async function main(argv, deps = {}) {
  const out = deps.out ?? ((line) => process.stdout.write(`${line}\n`));
  const err = deps.err ?? ((line) => process.stderr.write(`${line}\n`));
  if (argv.includes('--help') || argv.includes('-h')) {
    out(USAGE);
    out('  --app   the image\'s app folder (default /app); --data  the data folder (default $DATA_DIR, else /data); --json  [{ id, ok, detail }]');
    out('  exit: 0 every check passed, 1 a check failed, 2 a usage error or the tool could not run');
    return 0;
  }
  if ((deps.platform ?? process.platform) !== 'linux') {
    err('check-container: run this inside the container (it checks Linux-only things: users, capabilities, /proc)');
    return 2;
  }
  try {
    const o = parseArgs(argv, { env: deps.env ?? process.env });
    const results = await runChecks(o, deps);
    const failed = results.filter((r) => !r.ok).length;
    const notes = results.filter((r) => r.ok && r.note).length;
    if (o.json) out(JSON.stringify(results.map(({ id, ok, detail, note }) => ({ id, ok, detail, ...(note ? { warn: true } : {}) }))));
    else {
      for (const r of results) out(formatResult(r));
      out(`check-container: ${results.length} checks, ${failed} failed, ${notes} notes`);
    }
    return failed ? 1 : 0;
  } catch (e) {
    if (e instanceof UsageError) {
      err(`check-container: ${e.message}`);
      err(USAGE);
    } else err(`check-container: could not run (${codeOf(e)})`);
    return 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = await main(process.argv.slice(2));
}
