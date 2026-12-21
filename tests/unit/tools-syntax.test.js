// Every script in tools/ compiles (`node --check`). The tools run only by the parent (tools/look.mjs today, and later the
// doctor, the stamp and the host checks), so a syntax slip would otherwise surface in the middle of a Finalize.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TOOLS = path.join(ROOT, 'tools');
const files = fs.existsSync(TOOLS) ? fs.readdirSync(TOOLS).filter((f) => f.endsWith('.mjs')).sort() : [];

test('tools/ has at least one script', () => {
  assert.ok(files.length > 0, 'no tools/*.mjs found');
});

for (const f of files) {
  test(`tools/${f} passes node --check`, () => {
    assert.doesNotThrow(() => execFileSync(process.execPath, ['--check', path.join(TOOLS, f)], { stdio: 'pipe' }));
  });
}

test('tools/look.mjs parses its arguments', async () => {
  const { parseArgs } = await import(new URL('../../tools/look.mjs', import.meta.url).href);
  const o = parseArgs(['--base', 'a', '--head=b', '--scenario', 'compare,notices', '--tolerance', '2']);
  assert.deepEqual([o.base, o.head, o.scenarios, o.tolerance], ['a', 'b', ['compare', 'notices'], 2]);
  assert.throws(() => parseArgs(['--head', 'b']), /--base and --head are required/);
  assert.throws(() => parseArgs(['--base', 'a', '--head', 'b', '--scenario', 'nope']), /unknown scenario/);
  assert.throws(() => parseArgs(['--base', 'a', '--head', 'b', '--bogus']), /unknown argument/);
});

// v1.1.6 (brief item 9): every tool answers --help with exit 0 and a first line that starts "usage:", on every OS (the check-container
// tool answers it before its Linux-only platform check), and importing a tool prints nothing, spawns nothing and ends by itself.
const run = (args, { timeout = 30_000 } = {}) =>
  new Promise((resolve) => {
    execFile(process.execPath, args, { timeout, windowsHide: true }, (err, stdout, stderr) => {
      resolve({ code: err ? (err.killed ? 'timeout' : err.code) : 0, stdout, stderr });
    });
  });

for (const f of files) {
  test(`tools/${f} --help exits 0 and its first line starts "usage:"`, async () => {
    const r = await run([path.join(TOOLS, f), '--help']);
    assert.equal(r.code, 0, `exit ${r.code}\n${r.stderr}`);
    assert.match(r.stdout.split('\n')[0], /^usage: /);
  });

  test(`importing tools/${f} prints nothing, spawns nothing and exits by itself`, async () => {
    // The child patches child_process so that any spawn is an error, then imports the tool: a tool whose main runs on import
    // prints (or throws on its first spawn), and one that starts a server or a timer never ends within the limit.
    const url = pathToFileURL(path.join(TOOLS, f)).href;
    const harness = [
      "import cp from 'node:child_process';",
      "import { syncBuiltinESMExports } from 'node:module';",
      "for (const k of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) cp[k] = () => { throw new Error('spawned: ' + k); };",
      'syncBuiltinESMExports();',
      `await import(${JSON.stringify(url)});`,
    ].join('\n');
    const r = await run(['--input-type=module', '-e', harness], { timeout: 15_000 });
    assert.equal(r.code, 0, `exit ${r.code}\n${r.stderr}`);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, '');
  });
}

// v1.1.6 (brief item 18): look.mjs's --viewports, in the shape of brief item 9 (v1.1.4 built it): the default is 1440, 1024 and 390,
// 320 is a known name that is not in the default, the order given is the order kept, and an unknown name, a duplicate and an empty
// list are usage errors, which the tool answers with exit 2 before it starts any server (so the exit cases run it for real).
const LOOK = path.join(TOOLS, 'look.mjs');
const lookArgs = (...more) => ['--base', 'a', '--head', 'b', ...more];

test('look.mjs --viewports: the default is 1440, 1024 and 390 (320 is known, not default)', async () => {
  const { parseArgs } = await import(pathToFileURL(LOOK).href);
  assert.deepEqual(parseArgs(lookArgs()).viewportList.map((v) => v.name), ['1440', '1024', '390']);
  assert.deepEqual(parseArgs(lookArgs('--viewports', '1440,1024,390,320')).viewportList.map((v) => v.name), ['1440', '1024', '390', '320']);
});

test('look.mjs --viewports=320 shots the one width, with the phone options', async () => {
  const { parseArgs } = await import(pathToFileURL(LOOK).href);
  const o = parseArgs(lookArgs('--viewports=320'));
  assert.deepEqual(o.viewportList.map((v) => v.name), ['320']);
  assert.deepEqual(o.viewportList[0].opts.viewport, { width: 320, height: 568 });
  assert.equal(o.viewportList[0].opts.isMobile, true);
});

test('look.mjs --viewports keeps the order given, and trims the names', async () => {
  const { parseArgs } = await import(pathToFileURL(LOOK).href);
  assert.deepEqual(parseArgs(lookArgs('--viewports', '320,1440')).viewportList.map((v) => v.name), ['320', '1440']);
  assert.deepEqual(parseArgs(lookArgs('--viewports=390, 1024')).viewportList.map((v) => v.name), ['390', '1024']);
});

const BAD_VIEWPORTS = [
  ['an unknown name', ['--viewports', '1440,768'], /unknown viewport "768"/],
  ['a duplicate', ['--viewports', '390,1440,390'], /names a width twice/],
  ['an empty list', ['--viewports='], /--viewports is empty/],
];
for (const [what, args, message] of BAD_VIEWPORTS) {
  test(`look.mjs --viewports with ${what} is a usage error (parseArgs throws, the tool exits 2 and prints the usage)`, async () => {
    const { parseArgs } = await import(pathToFileURL(LOOK).href);
    assert.throws(() => parseArgs(lookArgs(...args)), message);
    const r = await run([LOOK, ...lookArgs(...args)]);
    assert.equal(r.code, 2, `exit ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stderr, message);
    assert.match(r.stderr, /usage: node tools\/look\.mjs/);
  });
}

// v1.3.9 (item 8): the look check shoots classic at /v1/ (the root is the new app from the switch-over). `seedPage` is the one place
// that opens the page, after seeding storage from a throwaway same-origin page; a fake page records where it goes.
test('look.mjs shoots classic at /v1/: seedPage seeds on its own page, then opens ${origin}/v1/ and nothing at the root', async () => {
  const { seedPage, LOOK_PAGE } = await import(pathToFileURL(LOOK).href);
  assert.equal(LOOK_PAGE, '/v1/');
  const gone = [];
  const evals = [];
  const page = {
    route: async () => {},
    goto: async (url) => gone.push(url),
    evaluate: async (fn, arg) => evals.push(arg),
    waitForTimeout: async () => {},
  };
  await seedPage(page, 'http://127.0.0.1:1234', [{ id: 't_a' }], 'midnight', { 'hw.tasksSeal': '0:00000000' });
  assert.deepEqual(gone, ['http://127.0.0.1:1234/__look_seed__', 'http://127.0.0.1:1234/v1/']);
  assert.deepEqual(evals[0].tasks, [{ id: 't_a' }]);
  assert.equal(evals[0].theme, 'midnight');
  assert.deepEqual(evals[0].extra, { 'hw.tasksSeal': '0:00000000' });
});
