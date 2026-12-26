// tools/check-container.mjs: each judge with fakes, then a real run on Linux against a temporary copy of the image tree (never
// the repository) and a temporary data folder (v1.1.6 brief item 7, "Tests > Tools"). The tool is Linux-only at run time, but its
// judges are pure, so they run on every OS; only the real run is skipped elsewhere, with its reason.

import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  CHECK_IDS, checkPrecache, checkReminders, checkResolver, judgeCaps, judgePid1, judgeUser, main, mountIsReadOnly, parseArgs, probeData, probeReadOnly,
} from '../../tools/check-container.mjs';
import { openState } from '../../server/lib/statefile.mjs';
import { parseBlock, renderBlock } from '../../server/lib/swblock.mjs';
import { stampedRepo } from '../helpers/deploy.js';
import { REPO_ROOT, copyServer } from '../helpers/mpserver.js';

const errno = (code) => Object.assign(new Error(`${code}: planted`), { code });
const ZERO = '0000000000000000';
const STATUS = (over = {}) =>
  Object.entries({ CapInh: ZERO, CapPrm: ZERO, CapEff: ZERO, CapBnd: ZERO, CapAmb: ZERO, NoNewPrivs: '1', ...over })
    .filter(([, v]) => v !== null)
    .map(([k, v]) => `${k}:\t${v}`)
    .join('\n');

/** A fake node:fs for the probes: records what was called, and throws what the test says. */
function fakeFs({ open = () => 7, mode = 0o600, unlinkThrows = false } = {}) {
  const calls = [];
  return {
    calls,
    openSync: (file, flag, m) => (calls.push(['open', path.basename(file), flag, m]), open(file)),
    writeSync: () => calls.push(['write']),
    fstatSync: () => ({ mode: 0o100000 | mode }),
    closeSync: () => calls.push(['close']),
    unlinkSync: (file) => {
      calls.push(['unlink', path.basename(file)]);
      if (unlinkThrows) throw errno('ENOENT');
    },
    realpathSync: (p) => p,
  };
}

describe('parseArgs', () => {
  test('defaults, flags in both forms, DATA_DIR, and a usage error', () => {
    assert.deepEqual(parseArgs([], { env: {} }), { app: '/app', data: '/data', json: false, help: false });
    assert.equal(parseArgs([], { env: { DATA_DIR: '/srv/x' } }).data, '/srv/x');
    const o = parseArgs(['--app', '/a', '--data=/d', '--json'], { env: { DATA_DIR: '/srv/x' } });
    assert.deepEqual([o.app, o.data, o.json], ['/a', '/d', true]);
    assert.throws(() => parseArgs(['--bogus'], { env: {} }), /unknown argument/);
    assert.throws(() => parseArgs(['--app'], { env: {} }), /needs a value/);
  });
});

describe('user', () => {
  test('uid 0 fails, gid 0 fails, a group 0 fails (groups [1000, 0]); 1000:1000 passes and prints uid and gid', () => {
    assert.equal(judgeUser({ uid: 0, gid: 1000, groups: [1000] }).ok, false);
    assert.equal(judgeUser({ uid: 1000, gid: 0, groups: [1000] }).ok, false);
    const g = judgeUser({ uid: 1000, gid: 1000, groups: [1000, 0] });
    assert.equal(g.ok, false);
    assert.match(g.detail, /a supplementary group is 0/);
    const ok = judgeUser({ uid: 1000, gid: 1000, groups: [1000] });
    assert.equal(ok.ok, true);
    assert.match(ok.detail, /uid 1000, gid 1000/);
    assert.equal(judgeUser({ uid: 1000, gid: 1000, groups: [] }).ok, true);
  });
});

describe('data', () => {
  test('a new file is written with 0600, stat-ed and removed; the probe name is .mp-check-<pid>-<8 hex> opened with wx and 0600', () => {
    const f = fakeFs();
    const r = probeData({ dataDir: '/data', fsx: f, pid: 42, hex: 'a1b2c3d4' });
    assert.equal(r.ok, true);
    assert.deepEqual(f.calls[0], ['open', '.mp-check-42-a1b2c3d4', 'wx', 0o600]);
    assert.deepEqual(f.calls.map((c) => c[0]), ['open', 'write', 'close', 'unlink']);
  });
  test('mode 0644 fails ("doesn\'t keep Unix modes") and the file is still removed', () => {
    const f = fakeFs({ mode: 0o644 });
    const r = probeData({ dataDir: '/data', fsx: f, pid: 1, hex: 'aaaaaaaa' });
    assert.equal(r.ok, false);
    assert.match(r.detail, /mode 644, expected 600.*doesn't keep Unix modes/);
    assert.ok(f.calls.some((c) => c[0] === 'unlink'));
  });
  test('EACCES gives the chown hint, EROFS says the volume isn\'t mounted writable, ENOENT and others are named; nothing is removed', () => {
    const run = (code) => {
      const f = fakeFs({ open: () => { throw errno(code); } });
      return [probeData({ dataDir: '/data', fsx: f, pid: 1, hex: 'aaaaaaaa' }), f];
    };
    const [eacces, f1] = run('EACCES');
    assert.equal(eacces.ok, false);
    assert.match(eacces.detail, /sudo chown 1000:1000/);
    assert.ok(!f1.calls.some((c) => c[0] === 'unlink'), 'no file was created, so none is removed');
    assert.match(run('EROFS')[0].detail, /isn't mounted writable|read-only file system/);
    assert.match(run('ENOENT')[0].detail, /does not exist/);
    assert.match(run('EIO')[0].detail, /\(EIO\)/);
  });
  test('a planted EEXIST names the leftover probe and leaves the leftover alone (it is not ours)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-cc-data-'));
    try {
      const left = path.join(dir, '.mp-check-123-deadbeef');
      fs.writeFileSync(left, 'from a killed run');
      const r = probeData({ dataDir: dir, pid: 123, hex: 'deadbeef' });
      assert.equal(r.ok, false);
      assert.match(r.detail, /leftover probe file \.mp-check-123-deadbeef/);
      assert.equal(fs.readFileSync(left, 'utf8'), 'from a killed run');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  test('on a real folder: it passes where the file system keeps modes, and leaves nothing behind', { skip: process.platform === 'win32' && 'POSIX file modes' }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-cc-data-'));
    try {
      const r = probeData({ dataDir: dir, pid: process.pid, hex: 'cafef00d' });
      assert.equal(r.ok, true, r.detail);
      assert.deepEqual(fs.readdirSync(dir), []);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('pid1', () => {
  const j = (...parts) => judgePid1(`${parts.join('\0')}\0`, '/t/check-container.mjs');
  test('node running mp-server.mjs passes, and Docker\'s init running it passes too', () => {
    const direct = j('node', 'server/mp-server.mjs');
    assert.equal(direct.ok, true);
    assert.match(direct.detail, /directly/);
    assert.doesNotMatch(direct.detail, /init: true/);
    assert.ok(!direct.note, 'no note: node as PID 1 is the expected state');
    const viaInit = j('/sbin/docker-init', '--', 'node', 'server/mp-server.mjs');
    assert.equal(viaInit.ok, true);
    assert.match(viaInit.detail, /docker-init running node mp-server\.mjs/);
    assert.equal(j('/usr/local/bin/node', '/app/server/mp-server.mjs').ok, true);
    assert.equal(j('tini', '--', 'node', 'server/mp-server.mjs').ok, true);
  });
  test('sh -c, npm start, an init running a shell, a bare init and anything else fail', () => {
    assert.equal(j('sh', '-c', 'node server/mp-server.mjs').ok, false);
    assert.equal(j('npm', 'start').ok, false);
    assert.equal(j('/sbin/docker-init', '--', 'sh', '-c', 'node server/mp-server.mjs').ok, false);
    assert.equal(j('/sbin/docker-init', '--').ok, false);
    assert.equal(j('node', 'other.mjs').ok, false);
    assert.equal(j('node').ok, false);
    assert.equal(j('/bin/bash').ok, false);
    assert.equal(judgePid1('', '/x').ok, false);
    assert.equal(judgePid1(null, '/x').ok, false);
  });
  test('--dev fails: a production container never runs it', () => {
    assert.equal(j('node', 'server/mp-server.mjs', '--dev').ok, false);
    assert.equal(j('/sbin/docker-init', '--', 'node', '--dev', 'server/mp-server.mjs').ok, false);
  });
  test('this tool\'s own path passes with its note, directly or under the init', () => {
    const own = j('/sbin/docker-init', '--', 'node', '/t/check-container.mjs');
    assert.equal(own.ok, true);
    assert.match(own.detail, /README's exec command/);
    assert.equal(own.note, true);
    assert.equal(j('node', '/t/check-container.mjs').ok, true);
    assert.equal(j('node', '/t/other.mjs').ok, false, 'another script of the same folder is not this tool');
  });
});

describe('caps', () => {
  test('all five fields zero passes, with NoNewPrivs 1, 0 or missing (reported, not required)', () => {
    assert.equal(judgeCaps(STATUS()).ok, true);
    const off = judgeCaps(STATUS({ NoNewPrivs: '0' }));
    assert.equal(off.ok, true);
    assert.match(off.detail, /NoNewPrivs 0, not required/);
    assert.equal(judgeCaps(STATUS({ NoNewPrivs: null })).ok, true);
  });
  test('CapEff 0 with the default bounding set 00000000a80425fb fails, naming CapBnd and its value', () => {
    const r = judgeCaps(STATUS({ CapBnd: '00000000a80425fb' }));
    assert.equal(r.ok, false);
    assert.match(r.detail, /CapBnd=00000000a80425fb/);
    assert.ok(!/CapEff=/.test(r.detail), 'CapEff is 0, so it is not named');
  });
  test('each non-zero field is named, and a status with no CapBnd line fails', () => {
    for (const f of ['CapInh', 'CapPrm', 'CapEff', 'CapAmb']) {
      assert.match(judgeCaps(STATUS({ [f]: '0000000000000001' })).detail, new RegExp(`${f}=0000000000000001`), f);
    }
    const noBnd = judgeCaps(STATUS({ CapBnd: null }));
    assert.equal(noBnd.ok, false);
    assert.match(noBnd.detail, /CapBnd missing/);
    assert.equal(judgeCaps('').ok, false);
    assert.equal(judgeCaps(null).ok, false);
  });
});

describe('read-only', () => {
  const probe = (fsx, extra = {}) => probeReadOnly({ app: '/app', fsx, pid: 9, hex: 'bbbbbbbb', ...extra });
  test('EROFS passes', () => {
    assert.equal(probe(fakeFs({ open: () => { throw errno('EROFS'); } })).ok, true);
  });
  test('EACCES fails with the "is read_only: true missing?" message', () => {
    const r = probe(fakeFs({ open: () => { throw errno('EACCES'); } }));
    assert.equal(r.ok, false);
    assert.match(r.detail, /read_only: true missing/);
    assert.match(r.detail, /root-owned/);
  });
  test('a mountinfo that shows the mount as ro passes whatever error came, and one that shows rw does not', () => {
    const info = (opts) => `36 1 0:21 / /app ${opts} master:1 - overlay overlay rw\n20 1 0:5 / / rw - ext4 /dev/sda rw`;
    const eacces = () => { throw errno('EACCES'); };
    assert.equal(probe(fakeFs({ open: eacces }), { readMountInfo: () => info('ro,nosuid') }).ok, true);
    assert.equal(probe(fakeFs({ open: eacces }), { readMountInfo: () => info('rw,nosuid') }).ok, false);
    assert.equal(mountIsReadOnly(info('ro'), '/app/server'), true);
    assert.equal(mountIsReadOnly(info('ro'), '/application'), false, 'a path that only starts with the mount point\'s letters is not inside it');
    assert.equal(mountIsReadOnly('20 1 0:5 / /with\\040space ro - ext4 x rw', '/with space/x'), true);
    assert.equal(mountIsReadOnly(null, '/app'), null);
    assert.equal(mountIsReadOnly('garbage', '/app'), null);
  });
  test('a create that succeeds fails the check and the probe is removed', () => {
    const f = fakeFs();
    const r = probe(f);
    assert.equal(r.ok, false);
    assert.match(r.detail, /writable/);
    assert.deepEqual(f.calls.filter((c) => c[0] === 'unlink').map((c) => c[1]), ['.mp-ro-probe-9-bbbbbbbb']);
  });
  test('on a real writable folder: it fails and leaves no .mp-ro-probe file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-cc-ro-'));
    try {
      const r = probeReadOnly({ app: dir, pid: process.pid, hex: '0badf00d' });
      assert.equal(r.ok, false);
      assert.deepEqual(fs.readdirSync(dir), []);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('main: --help before the platform check', () => {
  test('--help exits 0 with "usage:" on win32, darwin and linux', async () => {
    for (const platform of ['win32', 'darwin', 'linux']) {
      const lines = [];
      assert.equal(await main(['--help'], { platform, out: (l) => lines.push(l) }), 0, platform);
      assert.match(lines[0], /^usage: /);
    }
  });
  test('any other run off Linux says "run this inside the container" and exits 2', async () => {
    for (const argv of [[], ['--json'], ['--app', '/x']]) {
      const lines = [];
      assert.equal(await main(argv, { platform: 'win32', err: (l) => lines.push(l), out: (l) => lines.push(l) }), 2);
      assert.match(lines.join('\n'), /run this inside the container/);
    }
  });
  test('a usage error on Linux exits 2', async () => {
    assert.equal(await main(['--bogus'], { platform: 'linux', err: () => {} }), 2);
  });
});

describe('a real run on Linux, on a temporary copy of the image tree and a temporary data folder', { skip: process.platform !== 'linux' && 'Linux only (users, /proc)' }, () => {
  let base;
  let app;
  let data;
  before(() => {
    base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'mp-cc-real-')));
    app = path.join(base, 'app');
    data = path.join(base, 'data');
    stampedRepo(app); // v1.7.1: `precache` refuses the placeholder of an unstamped sw.js
    fs.mkdirSync(data);
  });
  after(() => fs.rmSync(base, { recursive: true, force: true }));

  const gitStatus = () => {
    try {
      return execFileSync('git', ['-C', REPO_ROOT, 'status', '--porcelain'], { encoding: 'utf8' });
    } catch {
      return null; // not a git checkout: nothing to compare
    }
  };
  const runTool = (args, env = {}) =>
    new Promise((resolve) => {
      execFile(process.execPath, [path.join(REPO_ROOT, 'tools', 'check-container.mjs'), ...args], { env: { ...process.env, ...env } }, (err, stdout, stderr) => {
        resolve({ code: err ? err.code : 0, stdout, stderr });
      });
    });
  const resultsOf = (stdout) => Object.fromEntries(JSON.parse(stdout).map((r) => [r.id, r]));

  test('user, data, resolver, precache and reminders are ok; read-only fails (the copy is writable); pid1 and caps are reported; nothing is left behind', async () => {
    const before = gitStatus();
    const { code, stdout, stderr } = await runTool(['--app', app, '--data', data, '--json']);
    const r = resultsOf(stdout);
    assert.deepEqual(Object.keys(r), [...CHECK_IDS]);
    assert.equal(stderr, '');
    if (process.getuid() === 0) assert.equal(r.user.ok, false, 'root fails the user check (the test skips asserting it ok: the runner is root)');
    else assert.equal(r.user.ok, true, r.user.detail);
    assert.equal(r.data.ok, true, r.data.detail);
    assert.equal(r.resolver.ok, true, r.resolver.detail);
    assert.equal(r.precache.ok, true, r.precache.detail);
    assert.equal(r.reminders.ok, true, r.reminders.detail);
    assert.equal(r.reminders.detail, 'no reminders.json yet: the server writes it at the first unlock');
    assert.equal(r['read-only'].ok, false);
    assert.match(r['read-only'].detail, /writable/);
    for (const id of ['pid1', 'caps']) assert.equal(typeof r[id].ok, 'boolean', `${id} is reported (its value depends on the host)`);
    assert.equal(code, 1);
    assert.deepEqual(fs.readdirSync(data), [], 'no probe file left in the data folder');
    assert.deepEqual(fs.readdirSync(app).filter((n) => n.startsWith('.mp-ro-probe-')), [], 'no read-only probe left in the app folder');
    assert.equal(gitStatus(), before, 'git status is unchanged');
  });

  // The reminders check of the run itself: the data folder's file, judged by the statefile.mjs of the --app tree.
  test('the run judges the reminders.json of --data with --app\'s own statefile.mjs', { skip: process.getuid?.() === 0 && 'root reads every file whatever its mode' }, async () => {
    // statefile.mjs imports keys.mjs, which copyServer leaves out; this test alone adds it, and takes it away again.
    const keys = path.join(app, 'server', 'lib', 'keys.mjs');
    fs.copyFileSync(path.join(REPO_ROOT, 'server', 'lib', 'keys.mjs'), keys);
    try {
      const dir = fs.mkdtempSync(path.join(base, 'reminders-'));
      const opened = await openState({ dir, root: app });
      assert.equal(opened.ok, true, opened.reason);
      opened.write({ devices: [], schedules: [], spent: { day: 0, keys: [] } });
      const good = resultsOf((await runTool(['--app', app, '--data', dir, '--json'])).stdout).reminders;
      assert.deepEqual(good, { id: 'reminders', ok: true, detail: 'reminders.json is valid, mode 0600' });
      fs.chmodSync(path.join(dir, 'reminders.json'), 0o644);
      const loose = resultsOf((await runTool(['--app', app, '--data', dir, '--json'])).stdout).reminders;
      assert.equal(loose.ok, false, loose.detail);
      assert.match(loose.detail, /^reminders\.json has mode 0644: /);
    } finally {
      fs.rmSync(keys, { force: true });
    }
  });

  test('the text form: one line per check and a summary; DATA_DIR is the default data folder', async () => {
    const { stdout } = await runTool(['--app', app], { DATA_DIR: data });
    const lines = stdout.trim().split('\n');
    assert.equal(lines.length, CHECK_IDS.length + 1);
    CHECK_IDS.forEach((id, i) => assert.match(lines[i], new RegExp(`^(ok|FAIL|warn) ${id} `)));
    assert.match(lines.at(-1), /^check-container: 8 checks, \d failed, \d notes$/);
    assert.match(lines[1], /^ok data /);
  });

  test('the resolver\'s positive control is asserted: a plain file resolves while every link is refused', async () => {
    const paths = await import(new URL(`file://${path.join(app, 'server', 'lib', 'paths.mjs')}`).href);
    const seen = [];
    const importModule = async () => ({
      ...paths,
      resolveFile: async (root, segments, opts) => {
        const r = await paths.resolveFile(root, segments, opts);
        seen.push([segments.join('/'), r.ok]);
        return r;
      },
    });
    const r = await checkResolver({ app, tmpdir: os.tmpdir(), importModule });
    assert.equal(r.ok, true, r.detail);
    assert.deepEqual(seen.filter(([, ok]) => ok).map(([s]) => s), ['index.html', 'js/app.js'], 'only the plain files resolve');
    assert.deepEqual(seen.filter(([, ok]) => !ok).map(([s]) => s), ['dirlink/secret.txt', 'dirlink', 'filelink.txt', 'sw.js']);
  });

  test('a copy with the placeholder in its sw.js (an image built from an unstamped tree): only precache says so', async () => {
    const plain = path.join(base, 'unstamped');
    copyServer(plain);
    fs.writeFileSync(path.join(plain, 'sw.js'), `${renderBlock(null)}\n`);
    const { code, stdout } = await runTool(['--app', plain, '--data', data, '--json']);
    const r = resultsOf(stdout);
    assert.equal(r.precache.ok, false);
    assert.match(r.precache.detail, /the placeholder \(not stamped\)/);
    assert.equal(r.resolver.ok, true);
    assert.equal(code, 1);
  });

  test('a resolver that follows links fails the check: the real one swapped for a function that serves anything that exists', async () => {
    const importModule = async () => ({
      realpathOrNull: async (p) => fs.realpathSync(p),
      resolveFile: async (root, segments) => {
        const file = path.join(root, ...segments);
        return fs.existsSync(file) ? { ok: true, file } : { ok: false };
      },
    });
    const r = await checkResolver({ app, tmpdir: os.tmpdir(), importModule });
    assert.equal(r.ok, false);
    assert.match(r.detail, /follows/);
  });

  test('a second resolver run with tmpdir a symlink to a temporary folder passes (the root goes through realpathOrNull)', async () => {
    const real = path.join(base, 'real-tmp');
    const link = path.join(base, 'link-tmp');
    fs.mkdirSync(real);
    fs.symlinkSync(real, link);
    const r = await checkResolver({ app, tmpdir: link });
    assert.equal(r.ok, true, r.detail);
    assert.deepEqual(fs.readdirSync(real), [], 'the temporary root is removed');
  });

  test('--app that is not an image tree: the resolver check names the module and nothing else is lost', async () => {
    const { stdout } = await runTool(['--app', path.join(base, 'nothing'), '--data', data, '--json']);
    const r = resultsOf(stdout);
    assert.equal(r.resolver.ok, false);
    assert.match(r.resolver.detail, /cannot load server\/lib\/paths\.mjs/);
    assert.ok(!r.resolver.detail.includes(base), 'no path in the detail');
    assert.equal(r.precache.ok, false, 'never a pass by reading nothing');
    assert.match(r.precache.detail, /cannot load server\/lib\/allowlist\.mjs/);
    assert.ok(!r.precache.detail.includes(base), 'no path in the detail');
    assert.equal(r.data.ok, true);
  });
});

// v1.7.1 (item 7): the worker's list against the image's own files, on a stamped copy; each test changes one thing and puts it back.
describe('precache', () => {
  let base;
  let app;
  let original;
  let block;
  before(() => {
    base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'mp-cc-precache-')));
    app = path.join(base, 'app');
    stampedRepo(app);
    original = fs.readFileSync(path.join(app, 'sw.js'), 'utf8');
    block = parseBlock(original);
  });
  after(() => fs.rmSync(base, { recursive: true, force: true }));

  const swWith = (list) => `${original.slice(0, block.start)}${renderBlock(list)}${original.slice(block.end)}`;
  /** The result with `files` of the app folder changed (null: removed); everything is put back. */
  async function judged(files) {
    const before = Object.keys(files).map((rel) => [rel, fs.existsSync(path.join(app, rel)) ? fs.readFileSync(path.join(app, rel)) : null]);
    const put = (rel, content) => (content === null ? fs.rmSync(path.join(app, rel), { force: true }) : fs.writeFileSync(path.join(app, rel), content));
    try {
      for (const [rel, content] of Object.entries(files)) put(rel, content);
      const r = await checkPrecache({ app });
      assert.equal(r.id, 'precache');
      assert.ok(!r.detail.includes(base), 'no path in the detail');
      return r;
    } finally {
      for (const [rel, content] of before) put(rel, content);
    }
  }

  test('a stamped tree: ok, with the number of files and the build', async () => {
    const r = await judged({});
    assert.equal(r.ok, true, r.detail);
    assert.ok(block.precache.files.length > 100, 'the stamped copy has a real list');
    assert.equal(r.detail, `sw.js lists the ${block.precache.files.length} files of build ${block.precache.build}, each with its sha256`);
  });

  test('the placeholder, an empty list, a script that does not compile and a lost marker fail', async () => {
    const list = block.precache;
    for (const [text, detail] of [
      [swWith(null), /the placeholder \(not stamped\)/],
      [swWith({ ...list, files: [] }), /the precache list is empty/],
      [`${original}\n}\n`, /does not compile/],
      [original.replace('// <mp-precache>', '//'), /markers are missing or repeated/],
    ]) {
      const r = await judged({ 'sw.js': text });
      assert.equal(r.ok, false, String(detail));
      assert.match(r.detail, detail);
    }
  });

  test('a changed file, a file the image lost, a file it has too many of, and a list with a file less, more or twice fail', async () => {
    const list = block.precache;
    const changed = await judged({ 'ABOUT.md': 'changed\n' });
    assert.equal(changed.ok, false);
    assert.match(changed.detail, /the sha256 is not the listed one for 1 of the files, the first ABOUT\.md/);
    const lost = await judged({ 'ABOUT.md': null });
    assert.match(lost.detail, /the list names 1 that the image doesn't ship/);
    const added = await judged({ 'src/zz-new.js': '// new\n' });
    assert.match(added.detail, /the list lacks 1 of the image's files, the first src\/zz-new\.js/);
    const less = await judged({ 'sw.js': swWith({ ...list, files: list.files.slice(1) }) });
    assert.match(less.detail, /the list lacks 1 of the image's files/);
    const more = await judged({ 'sw.js': swWith({ ...list, files: [...list.files, { url: 'package.json', sha256: '0'.repeat(64) }] }) });
    assert.match(more.detail, /the list names 1 that the image doesn't ship/);
    const twice = await judged({ 'sw.js': swWith({ ...list, files: [...list.files, list.files[0]] }) });
    assert.match(twice.detail, /the list names a file twice/);
  });

  test('no sw.js: ok, nothing to check; an app folder without server/lib fails', async () => {
    const r = await judged({ 'sw.js': null });
    assert.equal(r.ok, true);
    assert.equal(r.detail, 'the app folder has no sw.js: nothing to check');
    const nothing = await checkPrecache({ app: path.join(base, 'nothing') });
    assert.equal(nothing.ok, false);
    assert.match(nothing.detail, /cannot load server\/lib\/allowlist\.mjs/);
  });
});

// v1.8.3 (item 2): reminders.json as the server would take it, and its mode. The fakes first, then real files.
describe('reminders', () => {
  const ABSENT = 'no reminders.json yet: the server writes it at the first unlock';
  const stats = (mode) => ({ lstatSync: () => ({ mode: 0o100000 | mode }) });
  const lstatFails = (code) => ({ lstatSync: () => { throw errno(code); } });
  const takes = async () => ({ openState: async () => ({ ok: true }) });
  const refuses = (reason) => async () => ({ openState: async () => ({ ok: false, reason }) });
  const judge = (over) => checkReminders({ data: '/data', app: '/app', fsx: stats(0o600), importModule: takes, ...over });

  test('it is the last check', () => {
    assert.equal(CHECK_IDS.at(-1), 'reminders');
  });

  test('no file yet is ok with a detail of its own, and nothing else is looked at', async () => {
    const asked = [];
    const r = await judge({ fsx: lstatFails('ENOENT'), importModule: async (url) => (asked.push(url), takes()) });
    assert.deepEqual(r, { id: 'reminders', ok: true, detail: ABSENT });
    assert.deepEqual(asked, []);
  });

  test('any other lstat error fails with its code and points to the data check', async () => {
    for (const code of ['EIO', 'EACCES', 'ENOTDIR']) {
      const r = await judge({ fsx: lstatFails(code) });
      assert.equal(r.ok, false, code);
      assert.equal(r.detail, `cannot look at reminders.json (${code}): see the \`data\` check`);
    }
  });

  test('the file of the data folder is the one looked at, and the image\'s own statefile.mjs is asked about it', async () => {
    const seen = [];
    const fsx = { lstatSync: (file) => (seen.push(['lstat', file]), { mode: 0o100600 }) };
    const importModule = async (url) => (seen.push(['import', url]), {
      openState: async (options) => (seen.push(['open', options]), { ok: true }),
    });
    await checkReminders({ data: '/d', app: '/a', fsx, importModule });
    assert.deepEqual(seen, [
      ['lstat', path.join('/d', 'reminders.json')],
      ['import', pathToFileURL(path.join('/a', 'server', 'lib', 'statefile.mjs')).href],
      ['open', { dir: '/d', root: '/a' }],
    ]);
  });

  test('a module that cannot be loaded fails and is named; one that throws fails too', async () => {
    const missing = await judge({ importModule: async () => { throw errno('ERR_MODULE_NOT_FOUND'); } });
    assert.deepEqual(missing, { id: 'reminders', ok: false, detail: 'cannot load server/lib/statefile.mjs from --app (ERR_MODULE_NOT_FOUND)' });
    const thrown = await judge({ importModule: async () => ({ openState: async () => { throw errno('EIO'); } }) });
    assert.deepEqual(thrown, { id: 'reminders', ok: false, detail: 'the reminders check could not run (EIO)' });
  });

  test('each reason of openState is the detail, followed by the way out', async () => {
    const chmod = 'on the host run: sudo chown 1000:1000 <the data folder>/reminders.json and sudo chmod 600 <the data folder>/reminders.json';
    const cases = [
      ['reminders.json is not valid', 'reminders.json is not valid: see deploy/README.md, "Reminders (v1.8)"'],
      ["reminders.json can't be read (EACCES)", `reminders.json can't be read (EACCES): ${chmod}`],
      ["reminders.json can't be read (EPERM)", `reminders.json can't be read (EPERM): ${chmod}`],
      ["reminders.json can't be read (EIO)", "reminders.json can't be read (EIO)"],
      ['DATA_DIR is not set', 'DATA_DIR is not set: see the `data` check'],
      ['DATA_DIR is not a folder', 'DATA_DIR is not a folder: see the `data` check'],
      ['DATA_DIR is inside the served site', 'DATA_DIR is inside the served site: see the `data` check'],
      ["DATA_DIR can't be written (EACCES)", "DATA_DIR can't be written (EACCES): see the `data` check"],
    ];
    for (const [reason, detail] of cases) {
      // The loose mode beside it: openState's reason comes first.
      const r = await judge({ fsx: stats(0o644), importModule: refuses(reason) });
      assert.deepEqual(r, { id: 'reminders', ok: false, detail }, reason);
    }
  });

  test('a mode that lets group or others in fails with the mode and the chmod of the file', async () => {
    for (const [mode, shown] of [[0o644, '0644'], [0o640, '0640'], [0o604, '0604'], [0o660, '0660']]) {
      const r = await judge({ fsx: stats(mode) });
      assert.equal(r.ok, false, shown);
      assert.equal(r.detail, `reminders.json has mode ${shown}: others can read the topics; on the host run: sudo chown 1000:1000 <the data folder>/reminders.json and sudo chmod 600 <the data folder>/reminders.json`);
    }
  });

  test('a good file is ok and says the mode it really has', async () => {
    assert.deepEqual(await judge({ fsx: stats(0o600) }), { id: 'reminders', ok: true, detail: 'reminders.json is valid, mode 0600' });
    assert.deepEqual(await judge({ fsx: stats(0o400) }), { id: 'reminders', ok: true, detail: 'reminders.json is valid, mode 0400' });
  });

  test('it never mounts the reminder routes or starts the scheduler: the source names neither', () => {
    const source = fs.readFileSync(path.join(REPO_ROOT, 'tools', 'check-container.mjs'), 'utf8');
    assert.match(source, /statefile\.mjs/, 'the positive control: the source read is the tool');
    for (const name of ['mountReminders', 'startReminders']) assert.ok(!source.includes(name), name);
  });

  const whyNotReal = (process.platform === 'win32' && 'POSIX file modes and links') || (process.getuid?.() === 0 && 'root reads every file whatever its mode');
  describe('on real files, with the repository\'s own statefile.mjs', { skip: whyNotReal }, () => {
    const TOPIC = 'planted-topic-0123456789';
    const TITLE = 'planted title of a task';
    const STATE = {
      devices: [{ id: 'a'.repeat(16), label: 'owner', keyHash: 'b'.repeat(64), tokenHash: 'c'.repeat(64), topic: TOPIC, created: 1, lastSync: null }],
      schedules: [{
        id: 'a'.repeat(16), reminders: [{ rid: 'r1', fireAt: 60_000, title: TITLE }], batches: [],
        firedTo: null, lastFire: null, sentAt: null, today: { day: 0, used: 0, sent: 0, limit: 0, late: 0, failed: 0 }, lastError: null,
      }],
      spent: { day: 0, keys: [] },
    };
    let base;
    before(() => {
      base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'mp-cc-reminders-')));
    });
    after(() => fs.rmSync(base, { recursive: true, force: true }));

    /** A data folder whose reminders.json the server itself wrote. */
    async function written() {
      const dir = fs.mkdtempSync(path.join(base, 'data-'));
      const opened = await openState({ dir, root: REPO_ROOT });
      assert.equal(opened.ok, true, opened.reason);
      opened.write(STATE);
      return { dir, file: path.join(dir, 'reminders.json') };
    }

    /** The result for `dir`; the file, its mode and the folder's names are as they were, and nothing planted is told. */
    async function judged(dir) {
      const file = path.join(dir, 'reminders.json');
      const seen = () => {
        const s = fs.lstatSync(file);
        return {
          names: fs.readdirSync(dir).sort(),
          mode: s.mode,
          mtime: s.mtimeMs,
          content: s.isSymbolicLink() ? fs.readlinkSync(file) : s.isFile() && (s.mode & 0o400) !== 0 ? fs.readFileSync(file, 'utf8') : null,
        };
      };
      const before = seen();
      const r = await checkReminders({ data: dir, app: REPO_ROOT });
      assert.deepEqual(seen(), before);
      for (const planted of [TOPIC, TITLE, 'owner', dir]) assert.ok(!r.detail.includes(planted), r.detail);
      return r;
    }

    test('the file the server writes is valid at 0600', async () => {
      const { dir, file } = await written();
      assert.match(fs.readFileSync(file, 'utf8'), new RegExp(`${TOPIC}.*${TITLE}`), 'the topic and the title are in the file');
      assert.deepEqual(await judged(dir), { id: 'reminders', ok: true, detail: 'reminders.json is valid, mode 0600' });
    });

    test('mode 644 fails although the server would take the file', async () => {
      const { dir, file } = await written();
      fs.chmodSync(file, 0o644);
      const r = await judged(dir);
      assert.equal(r.ok, false);
      assert.match(r.detail, /^reminders\.json has mode 0644: /);
    });

    test('mode 000, a damaged file, a link and a folder fail with the server\'s own reason', async () => {
      const notValid = 'reminders.json is not valid: see deploy/README.md, "Reminders (v1.8)"';
      const locked = await written();
      fs.chmodSync(locked.file, 0o000);
      const r = await judged(locked.dir);
      assert.equal(r.ok, false);
      assert.match(r.detail, /^reminders\.json can't be read \(EACCES\): .*sudo chmod 600 <the data folder>\/reminders\.json$/);

      const damaged = await written();
      fs.writeFileSync(damaged.file, fs.readFileSync(damaged.file, 'utf8').slice(0, -2));
      assert.deepEqual(await judged(damaged.dir), { id: 'reminders', ok: false, detail: notValid });

      const linked = await written();
      fs.renameSync(linked.file, path.join(linked.dir, 'elsewhere'));
      fs.symlinkSync('elsewhere', linked.file);
      assert.deepEqual(await judged(linked.dir), { id: 'reminders', ok: false, detail: notValid });

      const folder = fs.mkdtempSync(path.join(base, 'data-'));
      fs.mkdirSync(path.join(folder, 'reminders.json'), { mode: 0o700 });
      assert.deepEqual(await judged(folder), { id: 'reminders', ok: false, detail: notValid });
    });

    test('a data folder that cannot be written is the data check\'s matter: no chmod', async (t) => {
      const { dir } = await written();
      fs.chmodSync(dir, 0o500);
      t.after(() => fs.chmodSync(dir, 0o700));
      const r = await judged(dir);
      assert.deepEqual(r, { id: 'reminders', ok: false, detail: "DATA_DIR can't be written (EACCES): see the `data` check" });
    });
  });
});
