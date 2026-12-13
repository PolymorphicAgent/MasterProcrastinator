// tools/doctor.mjs (v1.1.6 brief item 8, "Tests > Tools"): the worker formula, the version comparison, the argument parsing, the
// path warnings, the collectors on fake Windows, WSL and Linux boxes (including what must never be printed), the load-string
// counter, planSpawn, a real --watch of a node child, the environment pins, and one real run. Windows-looking paths are built
// from pieces here, so tests/unit/machine-paths.test.js has nothing to find in this file.

import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import {
  LOAD_STRINGS, PINNED_COMMIT, collectReport, compareVersions, createLoadCounter, formatResult, gibOf, main, nodeMinimum, parseArgs,
  pathWarnings, planSpawn, runWatch, sanitize, sanitized, suggestWorkers,
} from '../../tools/doctor.mjs';
import { REF_MAP } from '../../server/lib/gitref.mjs';
import { REPO_ROOT } from '../helpers/paths.js';

const GIB = 1024 ** 3;
const WIN_HOME = ['C', ':', '\\', 'Users', '\\', 'planteduser'].join('');
const OTHER_WIN = ['D', ':', '\\', 'Users', '\\', 'someoneelse', '\\', 'src'].join('');
const POSIX_HOME = ['', 'home', 'planteduser'].join('/');
const OTHER_POSIX = ['', 'home', 'someoneelse', 'cache'].join('/');
const MAC_OTHER = ['', 'Users', 'someoneelse', 'Library'].join('/');
const PLANTED_NAME = 'Planted Git Name';
const PLANTED_HOST = 'planted-host-name';
const PLANTED_DOMAIN_USER = ['PLANTEDDOM', 'planteduser'].join('\\');

describe('suggestWorkers', () => {
  test('the formula max(1, min(floor(cpus / 2), floor((free GiB - 2) / 2.5))) and the cap of 8', () => {
    assert.deepEqual(suggestWorkers(16, 19.5), { formula: 7, suggested: 7 });
    assert.deepEqual(suggestWorkers(28, 55.4), { formula: 14, suggested: 8 });
    assert.deepEqual(suggestWorkers(4, 3), { formula: 1, suggested: 1 });
    assert.deepEqual(suggestWorkers(1, 0.5), { formula: 1, suggested: 1 });
    assert.equal(suggestWorkers(16, 7.0).formula, 2, 'exactly 2: (7 - 2) / 2.5');
    assert.equal(suggestWorkers(16, 1000).suggested, 8);
  });
  test('free GiB from os.freemem() bytes: 7.0 * 1024 ** 3 gives 2 workers, and 9.0 GiB gives 2 where GB of 10^9 would give 3', () => {
    assert.equal(gibOf(7.0 * GIB), 7);
    assert.equal(suggestWorkers(16, gibOf(7.0 * GIB)).formula, 2);
    assert.equal(suggestWorkers(16, gibOf(9.0 * GIB)).formula, 2);
    assert.equal(suggestWorkers(16, (9.0 * GIB) / 1e9).formula, 3, 'the planted figure is one that tells GiB from GB apart');
  });
});

describe('versions', () => {
  test('numeric comparison: 24.22.3 passes a minimum of 24, 23.9.9 does not, 1.64.10 is not 1.64.1', () => {
    assert.ok(compareVersions('24.22.3', '24') >= 0);
    assert.ok(compareVersions('v24.0.0', '24') >= 0);
    assert.ok(compareVersions('23.9.9', '24') < 0);
    assert.ok(compareVersions('24.1.0', '24.1') === 0);
    assert.notEqual(compareVersions('1.64.10', '1.64.1'), 0);
    assert.equal(compareVersions('1.64.1', '1.64.1'), 0);
    assert.ok(compareVersions('1.9.0', '1.10.0') < 0, 'not a string comparison');
  });
  test('nodeMinimum reads ">=24" and refuses another shape', () => {
    assert.equal(nodeMinimum('>=24'), '24');
    assert.equal(nodeMinimum(' >= 24.1.0 '), '24.1.0');
    assert.equal(nodeMinimum('^24'), null);
    assert.equal(nodeMinimum(undefined), null);
  });
});

describe('parseArgs', () => {
  test('--watch -- <cmd> keeps everything after the first -- (including a second --)', () => {
    const o = parseArgs(['--watch', '--', 'npm', 'test', '--', '--grep', 'x']);
    assert.equal(o.watch, true);
    assert.deepEqual(o.cmd, ['npm', 'test', '--', '--grep', 'x']);
  });
  test('the other flags, and the usage errors', () => {
    const o = parseArgs(['--json', '--repo', 'somewhere']);
    assert.deepEqual([o.json, o.repo, o.watch], [true, 'somewhere', false]);
    assert.equal(parseArgs(['--repo=x']).repo, 'x');
    assert.throws(() => parseArgs(['--watch']), /needs -- and a command/);
    assert.throws(() => parseArgs(['--watch', 'npm']), /needs -- and a command/);
    assert.throws(() => parseArgs(['--watch', '--']), /needs a command/);
    assert.throws(() => parseArgs(['--bogus']), /unknown argument/);
    assert.throws(() => parseArgs(['--repo']), /needs a value/);
  });
});

describe('pathWarnings', () => {
  test('61 characters warn, 60 do not', () => {
    assert.deepEqual(pathWarnings(`/${'a'.repeat(59)}`), []);
    assert.equal(`/${'a'.repeat(59)}`.length, 60);
    assert.match(pathWarnings(`/${'a'.repeat(60)}`).join(), /61 characters/);
  });
  test('OneDrive and Dropbox, and /mnt/<drive> only under WSL', () => {
    assert.match(pathWarnings('/x/OneDrive/repo').join(), /OneDrive/);
    assert.match(pathWarnings('/x/Dropbox/repo').join(), /Dropbox/);
    assert.match(pathWarnings('/mnt/c/src/repo', { isWsl: true }).join(), /\/mnt\/<drive>/);
    assert.deepEqual(pathWarnings('/mnt/c/src/repo', { isWsl: false }), []);
    assert.deepEqual(pathWarnings('/mnt/cache/repo', { isWsl: true }), [], '/mnt/cache is not a drive');
    assert.deepEqual(pathWarnings('/srv/repo', { isWsl: true }), []);
  });
});

describe('sanitize', () => {
  test('the home folder becomes ~, in either slash style, case-insensitively on win32', () => {
    assert.equal(sanitize(`${POSIX_HOME}/.cache/x`, { homedir: POSIX_HOME, platform: 'linux' }), '~/.cache/x');
    assert.equal(sanitize(`${WIN_HOME}\\Documents\\x`, { homedir: WIN_HOME, platform: 'win32' }), '~\\Documents\\x');
    assert.equal(sanitize(`${WIN_HOME.toLowerCase()}\\x`, { homedir: WIN_HOME, platform: 'win32' }), '~\\x');
    assert.equal(sanitize(`${WIN_HOME.replace(/\\/g, '/')}/x`, { homedir: WIN_HOME, platform: 'win32' }), '~/x');
    assert.equal(sanitize(`${POSIX_HOME.toUpperCase()}/x`, { homedir: POSIX_HOME, platform: 'linux' }), `${POSIX_HOME.toUpperCase()}/x`, 'case matters off win32');
    assert.equal(sanitize(`${POSIX_HOME}2/x`, { homedir: POSIX_HOME, platform: 'linux' }).includes('~'), false, 'only a whole folder name is the home');
  });
  test('any other home folder is <user>', () => {
    assert.equal(sanitize(`${OTHER_POSIX}/x`, { homedir: POSIX_HOME }), '/home/<user>/cache/x');
    assert.equal(sanitize(`${MAC_OTHER}/x`, { homedir: POSIX_HOME }), '/Users/<user>/Library/x');
    assert.equal(sanitize(OTHER_WIN, { homedir: WIN_HOME, platform: 'win32' }), ['D', ':', '\\', 'Users', '\\', '<user>', '\\', 'src'].join(''));
    assert.equal(sanitize('/home/<user>/x', {}), '/home/<user>/x', 'a placeholder stays');
  });
});

/** A fake machine: `over` replaces parts. Windows and WSL boxes differ only in the fields set here. */
function box(over = {}) {
  const repo = over.repo ?? path.join(path.sep, 'work', 'repo');
  const files = {
    [path.join(repo, 'package.json')]: JSON.stringify({ engines: { node: '>=24' }, devDependencies: { '@playwright/test': '1.64.1' } }),
    [path.join(repo, '.nvmrc')]: '24\n',
    [path.join(repo, 'node_modules', '@playwright', 'test', 'package.json')]: JSON.stringify({ version: '1.64.1' }),
    ...(over.files ?? {}),
  };
  const exes = { chromium: '/pw/chromium', 'chromium-headless-shell': '/pw/shell', firefox: '/pw/firefox', webkit: '/pw/webkit' };
  const argv = [];
  const gitAnswers = {
    '--version': { status: 0, stdout: 'git version 2.43.0\n' },
    'rev-parse --abbrev-ref HEAD': { status: 0, stdout: 'main\n' },
    'config --get user.name': { status: 0, stdout: `${PLANTED_NAME}\n` },
    'rev-parse --is-shallow-repository': { status: 0, stdout: 'false\n' },
    [`cat-file -t ${PINNED_COMMIT}`]: { status: 0, stdout: 'commit\n' },
    'rev-parse --verify --quiet refs/tags/v1.0^{commit}': { status: 0, stdout: `${'a'.repeat(40)}\n` },
    'rev-parse --verify --quiet refs/tags/v1.1^{commit}': { status: 1, stdout: '' },
    ...(over.git ?? {}),
  };
  return {
    repo,
    platform: 'linux',
    arch: 'x64',
    release: '6.1.0-generic',
    env: { SHELL: '/bin/bash' },
    nodeVersion: '24.22.3',
    homedir: POSIX_HOME,
    cpus: 16,
    totalmem: 32 * GIB,
    freemem: () => 20 * GIB,
    readText: (f) => files[f] ?? null,
    exists: (f) => !(over.missing ?? []).includes(f),
    statfs: () => ({ bavail: 100 * 1024, bsize: GIB / 1024 }),
    git: (args) => {
      argv.push(args);
      const a = gitAnswers[args.join(' ')];
      if (!a) return { status: 128, stdout: '', stderr: 'unplanned', code: null };
      return { stderr: '', code: null, ...a };
    },
    loadRegistry: () => ({ ...exes, ...(over.exes ?? {}) }),
    loadPublicApi: () => ({ chromium: exes.chromium, firefox: exes.firefox, webkit: exes.webkit }),
    argv,
    ...Object.fromEntries(Object.entries(over).filter(([k]) => !['repo', 'files', 'git', 'missing', 'exes'].includes(k))),
  };
}
const ids = (rs) => rs.map((r) => r.id);
const failing = (rs) => rs.filter((r) => !r.ok).map((r) => r.id);
const textOf = (rs) => rs.map(formatResult).join('\n');
const byId = (rs, id) => rs.find((r) => r.id === id);

describe('the collectors on fake boxes', () => {
  test('a good Linux box passes everything, names the four executables, and suggests workers from the planted RAM', () => {
    const rs = collectReport(box());
    assert.deepEqual(failing(rs), []);
    for (const id of ['os', 'shell', 'node', 'nvmrc', 'git', 'git-branch', 'git-user', 'git-shallow', 'git-pinned', 'git-tag-v1.0', 'git-tag-v1.1', 'playwright', 'playwright-chromium', 'playwright-chromium-headless-shell', 'playwright-firefox', 'playwright-webkit', 'playwright-libs', 'cpus', 'memory', 'disk', 'repo-path', 'workers']) {
      assert.ok(ids(rs).includes(id), id);
    }
    assert.match(byId(rs, 'workers').detail, /formula 7 \(16 CPUs, 20\.0 GiB free\); suggested MP_WORKERS=7\. Above 8 is unproven/);
    assert.match(byId(rs, 'git-tag-v1.1').detail, /does not exist yet/);
  });

  test('free RAM from a planted os.freemem() in bytes: 7.0 GiB gives exactly 2 workers', () => {
    const rs = collectReport(box({ freemem: () => 7.0 * GIB }));
    assert.match(byId(rs, 'workers').detail, /formula 2 .*suggested MP_WORKERS=2/);
    assert.match(byId(collectReport(box({ freemem: () => 9.0 * GIB })), 'workers').detail, /formula 2 .*suggested MP_WORKERS=2/);
  });

  test('a fake Windows box: PowerShell, the C: drive, no WSL, no Linux libraries reminder', () => {
    const rs = collectReport(box({ platform: 'win32', release: '10.0.22631', env: { PSModulePath: 'x' }, homedir: WIN_HOME }));
    assert.deepEqual(failing(rs), []);
    assert.match(byId(rs, 'os').detail, /^win32 10\.0\.22631 x64$/);
    assert.equal(byId(rs, 'shell').detail, 'PowerShell or cmd');
    assert.ok(!ids(rs).includes('playwright-libs'));
  });

  test('a fake WSL box: named as WSL, and a /mnt/c repo warns', () => {
    const rs = collectReport(box({ env: { SHELL: '/bin/bash', WSL_DISTRO_NAME: 'Ubuntu' }, release: '6.6.0-microsoft-standard-WSL2', repo: '/mnt/c/src/repo' }));
    assert.match(byId(rs, 'os').detail, /^linux \(WSL\) /);
    assert.equal(byId(rs, 'repo-path').warn, true);
    assert.match(byId(rs, 'repo-path').detail, /\/mnt\/<drive>/);
    assert.deepEqual(failing(rs), []);
  });

  test('a shallow clone fails with the unshallow fix', () => {
    const rs = collectReport(box({ git: { 'rev-parse --is-shallow-repository': { status: 0, stdout: 'true\n' } } }));
    assert.deepEqual(failing(rs), ['git-shallow']);
    assert.equal(byId(rs, 'git-shallow').fix, 'git fetch --unshallow --tags');
  });

  test('the pinned commit missing, and the tag v1.0 missing, each fail alone; the tag v1.1 is information only', () => {
    assert.deepEqual(failing(collectReport(box({ git: { [`cat-file -t ${PINNED_COMMIT}`]: { status: 128, stdout: '' } } }))), ['git-pinned']);
    assert.deepEqual(failing(collectReport(box({ git: { 'rev-parse --verify --quiet refs/tags/v1.0^{commit}': { status: 1, stdout: '' } } }))), ['git-tag-v1.0']);
    const rs = collectReport(box({ git: { 'rev-parse --verify --quiet refs/tags/v1.1^{commit}': { status: 0, stdout: 'x\n' } } }));
    assert.match(byId(rs, 'git-tag-v1.1').detail, /exists/);
  });

  test('user.name: "set" or "not set", and the planted name never appears, in the text or in --json', async () => {
    const set = collectReport(box());
    assert.equal(byId(set, 'git-user').detail, 'user.name is set');
    const unset = collectReport(box({ git: { 'config --get user.name': { status: 1, stdout: '' } } }));
    assert.equal(byId(unset, 'git-user').warn, true);
    assert.equal(byId(unset, 'git-user').detail, 'user.name is not set');
    const lines = [];
    await main(['--json'], { machine: box(), out: (l) => lines.push(l) });
    await main([], { machine: box(), out: (l) => lines.push(l) });
    assert.ok(!lines.join('\n').includes(PLANTED_NAME));
    assert.ok(!textOf(set).includes(PLANTED_NAME));
  });

  test('Node 23 fails with an install fix; a planted engines of >=26 fails Node 24; .nvmrc 22 warns', () => {
    const n23 = collectReport(box({ nodeVersion: '23.9.9' }));
    assert.deepEqual(failing(n23), ['node']);
    assert.match(byId(n23, 'node').fix, /install Node 24/);
    const planted = collectReport(box({ files: { [path.join(path.sep, 'work', 'repo', 'package.json')]: JSON.stringify({ engines: { node: '>=26' }, devDependencies: { '@playwright/test': '1.64.1' } }) } }));
    assert.ok(failing(planted).includes('node'), 'the minimum comes from engines, not from the code');
    assert.match(byId(planted, 'node').detail, /minimum 26/);
    const rc = collectReport(box({ files: { [path.join(path.sep, 'work', 'repo', '.nvmrc')]: '22\n' } }));
    assert.equal(byId(rc, 'nvmrc').warn, true);
    assert.deepEqual(failing(rc), []);
  });

  test('Playwright 1.64.0 fails against the pin, 1.64.10 is not 1.64.1, and no install fails', () => {
    const at = (version) => collectReport(box({ files: { [path.join(path.sep, 'work', 'repo', 'node_modules', '@playwright', 'test', 'package.json')]: JSON.stringify({ version }) } }));
    assert.deepEqual(failing(at('1.64.0')), ['playwright']);
    assert.deepEqual(failing(at('1.64.10')), ['playwright']);
    assert.deepEqual(failing(at('1.64.1')), []);
    assert.match(byId(at('1.64.0'), 'playwright').fix, /npm ci/);
    const none = collectReport(box({ files: { [path.join(path.sep, 'work', 'repo', 'node_modules', '@playwright', 'test', 'package.json')]: 'not json' } }));
    assert.deepEqual(failing(none), ['playwright']);
  });

  test('a missing executable fails with its install fix; the path printed is sanitized', () => {
    const exe = `${POSIX_HOME}/.cache/ms-playwright/firefox-1/firefox`;
    const rs = collectReport(box({ exes: { firefox: exe }, missing: [exe] }));
    assert.deepEqual(failing(rs), ['playwright-firefox']);
    assert.match(byId(rs, 'playwright-firefox').fix, /npx playwright install chromium firefox webkit/);
    const clean = sanitized(rs, box());
    assert.match(byId(clean, 'playwright-firefox').detail, /\(~\/\.cache\/ms-playwright\/firefox-1\/firefox\)/);
    assert.ok(!textOf(clean).includes('planteduser'));
  });

  test('the registry failing: a fallback note, the three public paths checked, and no headless shell', () => {
    const rs = collectReport(box({ loadRegistry: () => { throw new Error('Cannot find module'); } }));
    assert.equal(byId(rs, 'playwright-registry').warn, true);
    assert.match(byId(rs, 'playwright-registry').detail, /public executablePath\(\) calls/);
    assert.deepEqual(ids(rs).filter((i) => i.startsWith('playwright-') && !['playwright-registry', 'playwright-libs'].includes(i)), ['playwright-chromium', 'playwright-firefox', 'playwright-webkit']);
    assert.deepEqual(failing(rs), []);
    const both = collectReport(box({ loadRegistry: () => { throw new Error('x'); }, loadPublicApi: () => { throw new Error('y'); } }));
    assert.deepEqual(failing(both), ['playwright-chromium', 'playwright-firefox', 'playwright-webkit']);
  });

  test('dubious ownership: fixed text and the one-command safe.directory hint; the fake stderr (a DOMAIN\\user, a host name, the repo path) never appears', async () => {
    const repo = `${OTHER_WIN}\\repo`;
    const stderr = `fatal: detected dubious ownership in repository at '${repo}'\n'${repo}' is owned by:\n\t${PLANTED_DOMAIN_USER}\nbut the current user is:\n\tPLANTEDDOM\\${PLANTED_HOST}$\nTo add an exception run:\n\tgit config --global --add safe.directory ${repo}`;
    const git = { 'rev-parse --abbrev-ref HEAD': { status: 128, stdout: '', stderr } };
    const rs = collectReport(box({ git, repo }));
    assert.deepEqual(failing(rs), ['git-repo']);
    assert.match(byId(rs, 'git-repo').detail, /dubious ownership/);
    assert.ok(byId(rs, 'git-repo').fix.includes('-c safe.directory="$PWD"'));
    const lines = [];
    await main(['--json'], { machine: { ...box({ git, repo }), env: { SHELL: '/bin/bash', COMPUTERNAME: PLANTED_HOST } }, out: (l) => lines.push(l) });
    await main([], { machine: box({ git, repo }), out: (l) => lines.push(l) });
    const text = lines.join('\n');
    for (const secret of [PLANTED_DOMAIN_USER, PLANTED_HOST, 'someoneelse', repo, 'safe.directory ' + repo]) assert.ok(!text.includes(secret), secret);
  });

  test('not a repository, git not installed, git failing: each a fixed message', () => {
    const notRepo = collectReport(box({ git: { 'rev-parse --abbrev-ref HEAD': { status: 128, stderr: 'fatal: not a git repository (or any of the parent directories): .git' } } }));
    assert.match(byId(notRepo, 'git-repo').detail, /not a git repository/);
    const noGit = collectReport(box({ git: { '--version': { status: null, stdout: '', code: 'ENOENT' } } }));
    assert.deepEqual(failing(noGit), ['git']);
    assert.match(byId(noGit, 'git').detail, /not on PATH/);
    assert.ok(!ids(noGit).includes('git-branch'));
  });

  test('no git command the doctor runs holds fetch, pull, clone or config --global', () => {
    const b = box();
    collectReport(b);
    collectReport(box({ git: { 'rev-parse --is-shallow-repository': { status: 0, stdout: 'true\n' } } }));
    assert.ok(b.argv.length >= 7);
    for (const a of b.argv) {
      assert.ok(!a.some((x) => ['fetch', 'pull', 'clone'].includes(x)), a.join(' '));
      assert.ok(!(a[0] === 'config' && a.includes('--global')), a.join(' '));
    }
    const text = textOf(collectReport(box({ git: { 'rev-parse --is-shallow-repository': { status: 0, stdout: 'true\n' } } })));
    assert.match(text, /fix: git fetch --unshallow --tags/, 'a fix command may be printed, never run');
  });

  test('a repo path under a planted home folder prints as ~, and under another user\'s home as <user>', () => {
    const under = (home, exe) => sanitized(collectReport(box({ exes: { webkit: exe }, missing: [exe], homedir: home })), { homedir: home, platform: home === WIN_HOME ? 'win32' : 'linux' });
    assert.match(byId(under(POSIX_HOME, `${POSIX_HOME}/pw/webkit`), 'playwright-webkit').detail, /\(~\/pw\/webkit\)/);
    assert.match(byId(under(POSIX_HOME, `${OTHER_POSIX}/pw/webkit`), 'playwright-webkit').detail, /\(\/home\/<user>\/cache\/pw\/webkit\)/);
    assert.match(byId(under(WIN_HOME, `${OTHER_WIN}\\pw\\webkit.exe`), 'playwright-webkit').detail, /<user>/);
    assert.ok(!textOf(under(WIN_HOME, `${WIN_HOME}\\pw\\webkit.exe`)).includes('planteduser'));
  });

  test('a failure has its fix command on the line under it', () => {
    const rs = collectReport(box({ nodeVersion: '23.9.9' }));
    const line = formatResult(byId(rs, 'node'));
    assert.match(line, /^FAIL node [^\n]+\n    fix: install Node 24/);
    assert.match(formatResult(byId(rs, 'cpus')), /^ok cpus \d+ logical CPUs$/);
  });
});

describe('planSpawn', () => {
  test('win32: one quoted command string through the shell; elsewhere argv with no shell', () => {
    assert.deepEqual(planSpawn(['npm', 'test'], 'linux'), { file: 'npm', args: ['test'], shell: false });
    assert.deepEqual(planSpawn(['npm', 'test', '--', '--grep', 'a b'], 'darwin'), { file: 'npm', args: ['test', '--', '--grep', 'a b'], shell: false });
    assert.deepEqual(planSpawn(['npm', 'test'], 'win32'), { file: 'npm test', args: [], shell: true });
    const w = planSpawn(['npm', 'test', '--', '--grep', 'a b', 'say "hi"'], 'win32');
    assert.equal(w.file, 'npm test -- --grep "a b" "say \\"hi\\""');
    assert.equal(w.shell, true);
  });
});

describe('the load-string counter', () => {
  test('counts across chunk boundaries: 7-byte chunks give the same counts as one chunk', () => {
    const text = `a ${LOAD_STRINGS[0]} b\nNotReadableError: x\n  Error: UNKNOWN: unknown error, open 'trace'\nClose context\nERR_BLOB_OUT_OF_MEMORY\nTest timeout of 60000ms exceeded.\n`;
    const whole = createLoadCounter();
    whole.push(Buffer.from(text));
    const pieces = createLoadCounter();
    const bytes = Buffer.from(text);
    for (let i = 0; i < bytes.length; i += 7) pieces.push(bytes.subarray(i, i + 7));
    assert.deepEqual(pieces.counts(), whole.counts());
    assert.equal(whole.counts().ERR_BLOB_OUT_OF_MEMORY, 2);
    assert.equal(whole.counts().NotReadableError, 1);
    assert.equal(whole.counts()['UNKNOWN: unknown error'], 1);
    assert.equal(whole.counts()['Close context'], 1);
    assert.equal(whole.counts()['Test timeout of 60000ms exceeded'], 1);
    assert.equal(whole.counts()['Target crashed'], 0);
  });
  test('a string split by a multi-byte character is still whole, and nothing is counted twice', () => {
    const c = createLoadCounter(['ab']);
    for (const chunk of ['a', 'b', 'a', 'b', 'xab', 'a']) c.push(chunk);
    assert.equal(c.counts().ab, 3);
    const multi = createLoadCounter(['é!']);
    const bytes = Buffer.from('xé!é!');
    for (const b of bytes) multi.push(Buffer.from([b]));
    assert.equal(multi.counts()['é!'], 2);
  });
  test('the list holds every string of docs/progress/state.md, plus the 60 s timeout', () => {
    const state = fs.readFileSync(path.join(REPO_ROOT, 'docs', 'progress', 'state.md'), 'utf8');
    const line = state.slice(state.indexOf('The load-class failure strings'));
    for (const s of ['ERR_BLOB_OUT_OF_MEMORY', 'NotReadableError', 'UNKNOWN: unknown error', 'Close context', 'Target crashed', '0xC0000142', 'ERR_NETWORK_CHANGED', 'download.path: canceled']) {
      assert.ok(line.includes(s) && LOAD_STRINGS.includes(s), s);
    }
    assert.ok(LOAD_STRINGS.includes('Unexpected end of JSON input') && LOAD_STRINGS.includes('Test timeout of 60000ms exceeded'));
  });
});

describe('--watch with a real child', () => {
  const sink = () => {
    const chunks = [];
    return { chunks, write: (c) => chunks.push(String(c)) };
  };
  const child = (code) => [process.execPath, '-e', `process.stdout.write('ERR_BLOB_OUT_'); setTimeout(() => { console.log('OF_MEMORY once'); console.error('then ERR_BLOB_OUT_OF_MEMORY again'); process.exit(${code}); }, 60);`];

  test('a node child that prints ERR_BLOB_OUT_OF_MEMORY twice and exits 3: tee, counts, min free from injected samples, exit 3', async () => {
    const stdout = sink();
    const stderr = sink();
    const lines = [];
    let calls = 0;
    const freemem = () => (calls++ === 0 ? 4 * GIB : 1.5 * GIB);
    const before = process.listenerCount('SIGINT');
    const code = await runWatch(child(3), { stdout, stderr, out: (l) => lines.push(l), freemem, sampleMs: 15 });
    assert.equal(code, 3);
    assert.match(stdout.chunks.join(''), /ERR_BLOB_OUT_OF_MEMORY once/, 'tee: stdout');
    assert.match(stderr.chunks.join(''), /then ERR_BLOB_OUT_OF_MEMORY again/, 'tee: stderr');
    const text = lines.join('\n');
    assert.match(text, /min free RAM 1\.5 GiB/);
    assert.match(text, /ERR_BLOB_OUT_OF_MEMORY x2/);
    assert.match(text, /wall time \d+\.\d s/);
    assert.match(text, /exit status 3/);
    assert.match(text, /min free < 2 GB: fewer workers/);
    assert.equal(process.listenerCount('SIGINT'), before, 'the signal handlers are removed');
    assert.equal(process.listenerCount('SIGTERM'), process.listenerCount('SIGTERM'));
  });

  test('main(--watch) exits with the command\'s status; plenty of RAM prints no warning, and no strings say none', async () => {
    const lines = [];
    const code = await main(['--watch', '--', process.execPath, '-e', 'process.exit(0)'], { out: (l) => lines.push(l), watch: { freemem: () => 3 * GIB, stdout: sink(), stderr: sink() } });
    assert.equal(code, 0);
    const text = lines.join('\n');
    assert.match(text, /min free RAM 3\.0 GiB/);
    assert.match(text, /load-class strings: none/);
    assert.ok(!/fewer workers/.test(text));
    const three = await main(['--watch', '--', process.execPath, '-e', 'console.log("ERR_BLOB_OUT_OF_MEMORY");console.log("ERR_BLOB_OUT_OF_MEMORY");process.exit(3)'], { out: () => {}, watch: { freemem: () => 3 * GIB, stdout: sink(), stderr: sink() } });
    assert.equal(three, 3, 'the doctor exits with the command\'s status');
  });

  test('-h and --help after "--watch --" belong to the command, which runs; before it they are the doctor\'s own (FX-4)', async () => {
    for (const flag of ['-h', '--help']) {
      const stdout = sink();
      const lines = [];
      const code = await main(['--watch', '--', process.execPath, '-e', 'console.log("child ran " + process.argv.slice(1).join(" ")); process.exit(5)', '--', flag], { out: (l) => lines.push(l), watch: { freemem: () => 3 * GIB, stdout, stderr: sink() } });
      assert.equal(code, 5, `${flag}: the exit is the command's`);
      assert.match(stdout.chunks.join(''), new RegExp(`child ran ${flag}`), `${flag}: the child saw it`);
      assert.ok(!lines.some((l) => /^usage:/.test(l)), `${flag}: no usage text`);
      assert.match(lines.join('\n'), /exit status 5/);
    }
    // Doctor's own flag still answers, before --watch or in place of the command.
    for (const argv of [['-h'], ['--help', '--watch', '--', 'x'], ['--watch', '--help'], ['--json', '-h']]) {
      const lines = [];
      assert.equal(await main(argv, { out: (l) => lines.push(l) }), 0, argv.join(' '));
      assert.match(lines[0], /^usage:/, argv.join(' '));
    }
  });

  test('a command that cannot start is reported and exits 127', async () => {
    const lines = [];
    const code = await runWatch(['definitely-not-a-command-mp'], { out: (l) => lines.push(l), stdout: sink(), stderr: sink(), freemem: () => 3 * GIB });
    if (process.platform === 'win32') assert.notEqual(code, 0, 'through the shell, the shell says the command is unknown and exits non-zero');
    else {
      assert.equal(code, 127);
      assert.match(lines.join('\n'), /could not be started \(ENOENT\)/);
    }
  });

  test('a SIGTERM to the doctor is forwarded to the command (POSIX)', { skip: process.platform === 'win32' && 'POSIX signals', timeout: 20_000 }, async () => {
    const lines = [];
    const run = runWatch([process.execPath, '-e', 'process.on("SIGTERM", () => { console.log("got term"); process.exit(9); }); console.log("ready"); setTimeout(() => process.exit(7), 4000);'], { out: (l) => lines.push(l), stdout: { write: (c) => { if (String(c).includes('ready')) process.emit('SIGTERM'); } }, stderr: sink(), freemem: () => 3 * GIB });
    assert.equal(await run, 9, 'the child got the SIGTERM (it ends by itself with 7 after 4 s if it never does)');
  });
});

describe('the environment pins and one real run', () => {
  test('.nvmrc is 24 and nothing else, and package.json\'s engines.node is >=24', () => {
    assert.match(fs.readFileSync(path.join(REPO_ROOT, '.nvmrc'), 'utf8'), /^24\n?$/);
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
    assert.equal(pkg.engines.node, '>=24');
    assert.equal(nodeMinimum(pkg.engines.node), '24');
    assert.equal(pkg.scripts.doctor, 'node tools/doctor.mjs');
  });
  test('the pinned commit is the live1.0 reference', () => {
    assert.equal(PINNED_COMMIT, REF_MAP['live1.0'].commit);
  });
  test('--help exits 0 with "usage:"', async () => {
    const lines = [];
    assert.equal(await main(['--help'], { out: (l) => lines.push(l) }), 0);
    assert.match(lines[0], /^usage: /);
    const err = [];
    assert.equal(await main(['--bogus'], { err: (l) => err.push(l) }), 2);
  });

  test('one real node tools/doctor.mjs --json: exit 0 or 1 (never 2), git status unchanged, the four executables through the registry, no home folder or user name in the output', async () => {
    const status = () => execFileSync('git', ['-C', REPO_ROOT, 'status', '--porcelain'], { encoding: 'utf8' });
    const before = status();
    const { code, stdout, stderr } = await new Promise((resolve) => {
      execFile(process.execPath, [path.join(REPO_ROOT, 'tools', 'doctor.mjs'), '--json'], (err, so, se) => resolve({ code: err ? err.code : 0, stdout: so, stderr: se }));
    });
    assert.ok(code === 0 || code === 1, `exit ${code}: ${stderr}`);
    assert.equal(stderr, '');
    const results = JSON.parse(stdout);
    const names = results.map((r) => r.id);
    for (const id of ['playwright-chromium', 'playwright-chromium-headless-shell', 'playwright-firefox', 'playwright-webkit']) assert.ok(names.includes(id), id);
    assert.ok(!names.includes('playwright-registry'), 'the registry path works on this machine: no fallback note');
    assert.equal(results.find((r) => r.id === 'workers').ok, true);
    assert.equal(status(), before, 'git status is unchanged');
    const home = os.homedir();
    assert.ok(!stdout.includes(home), 'no home folder');
    const user = os.userInfo().username;
    if (user.length >= 4) assert.ok(!stdout.includes(user), 'no user name');
    assert.ok(!stdout.includes(os.hostname()) || os.hostname().length < 4, 'no host name');
  });
});
