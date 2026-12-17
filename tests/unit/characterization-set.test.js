// The characterization run's set (v1.3.0, brief item 15). Classic's characterization runs at both URLs, / and /v1/: the specs listed
// here wrap their tests in `characterize((base, dir) => ...)` (tests/helpers/characterize.js), which runs them once per entry of
// CHARACTERIZATION_URLS and fails a test that loads classic at another URL than its own. The set is explicit, so that a spec which
// falls out of it (or joins it half-converted) fails here by name:
//   - CHARACTERIZED is the files of tests/e2e/classic/ matching ^(tasks|files|look)-.*\.spec\.js$ plus four named ones (how classic
//     loads from its folder). A new tasks-*, files-* or look-* spec joins it by its name, and this test then demands its conversion;
//   - each member imports and calls `characterize`, never names CLASSIC_URL (a `base = CLASSIC_URL` default included) or calls
//     classicPath( (it reads with classicPathIn(dir, ...)), never calls `newContext(` (the entry check watches the context of the
//     test; a version that needs a context of its own adds a `watchEntries(context)` with its own failing case and relaxes this rule),
//     and calls `guard(` at its top level, outside `characterize(` (specs-guard.test.js's `checkSpec` and `mask`, imported so that the
//     two can't disagree: the guard must cover the file whatever the body does);
//   - no `test(`, `test.describe(`, `test.beforeEach(`, `test.afterEach(` or `test.only(` at depth 0, outside characterize( (it would run
//     once, at one URL, and never be entry-checked); `test.use(`, `test.setTimeout(` and `test.describe.configure(` stay allowed, and
//     files-fixtures.spec.js's pure describe is allowed by name (TOP_LEVEL_ALLOWED, with its reason);
//   - no other file under tests/e2e/ calls `characterize(`.
// The planted sources show each rule can fail. They contain no `.goto(` (specs-grep.test.js scans every file of tests/ for it,
// strings included), they navigate with gotoClassic(page, base) or not at all.
// Switch-over: the set stays (the specs then run at /v1/ only, with no edit here).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { REPO_ROOT } from '../helpers/paths.js';
import { checkSpec, mask } from './specs-guard.test.js';

const CLASSIC_SPECS = path.join(REPO_ROOT, 'tests', 'e2e', 'classic');
const E2E = path.join(REPO_ROOT, 'tests', 'e2e');
const SET_PATTERN = /^(tasks|files|look)-.*\.spec\.js$/;
const NAMED = Object.freeze(['smoke-engines.spec.js', 'versioned-urls.spec.js', 'blocked-network.spec.js', 'version-notes.spec.js']);

/** The characterized files (names, sorted): the pattern's matches in the folder, plus the four named files, which must exist. */
function characterized(dir = CLASSIC_SPECS) {
  const names = fs.readdirSync(dir);
  const set = new Set(names.filter((n) => SET_PATTERN.test(n)));
  for (const n of NAMED) {
    assert.ok(names.includes(n), `${n} is a characterized spec and doesn't exist in ${path.relative(REPO_ROOT, dir).replaceAll('\\', '/')}`);
    set.add(n);
  }
  return [...set].sort();
}

/** Blank out comment-only lines (the scan of specs-grep.test.js), so documentation can name what the rules forbid. */
function stripCommentLines(src) {
  let inBlock = false;
  return src
    .split(/\r?\n/)
    .map((line) => {
      const t = line.trim();
      if (inBlock) {
        if (t.includes('*/')) inBlock = false;
        return '';
      }
      if (t.startsWith('//')) return '';
      if (t.startsWith('/*')) {
        if (!t.includes('*/')) inBlock = true;
        return '';
      }
      return line;
    })
    .join('\n');
}

const CALLS_CHARACTERIZE = /(?<![\w$.])characterize\s*\(/;
const IMPORTS_CHARACTERIZE = /import\s*\{[^}]*\bcharacterize\b[^}]*\}\s*from\s*['"]\.\.\/\.\.\/helpers\/characterize\.js['"]/;

/** Is there a `guard(` at depth 0 of the source (outside every bracket, so not inside characterize( )? Strings and comments are masked. */
function hasTopLevelGuard(src) {
  const masked = mask(src);
  let depth = 0;
  for (let i = 0; i < masked.length; i++) {
    const c = masked[i];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (depth === 0 && c === 'g' && /^guard\s*\(/.test(masked.slice(i, i + 12)) && !/[\w$.]/.test(masked[i - 1] ?? ' ')) return true;
  }
  return false;
}

/** The depth-0 `test(`, `test.describe(`, `test.beforeEach(`, `test.afterEach(` and `test.only(` calls of the source (strings and comments masked). */
const TOP_LEVEL_TEST = /^test(?:\s*\(|\.(?:describe(?:\.(?!configure\b)\w+)?|beforeEach|afterEach|only)\s*\()/;
function topLevelTests(src) {
  const masked = mask(src);
  const found = [];
  let depth = 0;
  for (let i = 0; i < masked.length; i++) {
    const c = masked[i];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (depth === 0 && c === 't' && !/[\w$.]/.test(masked[i - 1] ?? ' ')) {
      const m = TOP_LEVEL_TEST.exec(masked.slice(i, i + 40));
      if (m) found.push(m[0].replace(/\s*\($/, '('));
    }
  }
  return found;
}

/** Files that may keep a depth-0 test, by name, with the reason: a test that is pure (no page, no classic URL) runs once. */
const TOP_LEVEL_ALLOWED = Object.freeze({
  'files-fixtures.spec.js': "its 'historical export shapes, imported' describe is pure (it reads fixture files, loads no page), so it runs once, not per URL",
});

/** The problems of one characterized spec's source: an array of messages (empty: fine). */
export function characterizedProblems(src, file = 'spec') {
  const code = stripCommentLines(src);
  const problems = [];
  if (!IMPORTS_CHARACTERIZE.test(code)) problems.push("doesn't import characterize from ../../helpers/characterize.js");
  if (!CALLS_CHARACTERIZE.test(code)) problems.push("doesn't call characterize(");
  if (/\bCLASSIC_URL\b/.test(code)) problems.push('names CLASSIC_URL (a characterized spec gets its base from characterize(), a default included)');
  if (/(?<![\w$])classicPath\s*\(/.test(code)) problems.push('calls classicPath( (read with classicPathIn(dir, ...), dir from characterize())');
  if (/\bnewContext\s*\(/.test(code)) problems.push('calls newContext( (the entry check watches the test\'s own context only)');
  if (!hasTopLevelGuard(src)) problems.push('has no guard( at its top level, outside characterize(');
  if (!Object.hasOwn(TOP_LEVEL_ALLOWED, path.basename(file))) {
    for (const call of new Set(topLevelTests(src))) problems.push(`has a ${call} outside characterize( (it would run once, at one URL, never entry-checked)`);
  }
  for (const p of checkSpec(src, file)) problems.push(`specs-guard: ${p}`);
  return problems;
}

/** The names (of `sources`, a Map name to source) that call characterize( without being listed. */
export function unlistedCallers(sources, listed) {
  const out = [];
  for (const [name, src] of sources) {
    if (!listed.includes(name) && CALLS_CHARACTERIZE.test(stripCommentLines(src))) out.push(name);
  }
  return out;
}

/** Every .js file under tests/e2e/, as a Map of its path relative to tests/e2e/ (with /) to its source. */
function e2eSources() {
  const out = new Map();
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js')) out.set(path.relative(E2E, full).replaceAll('\\', '/'), fs.readFileSync(full, 'utf8'));
    }
  };
  walk(E2E);
  return out;
}

describe('the characterized set', () => {
  test('is the tasks-, files- and look- specs plus the four named ones, 22 files at least', () => {
    const files = characterized();
    assert.ok(files.length >= 22, `only ${files.length} files`);
    for (const n of NAMED) assert.ok(files.includes(n), n);
    for (const prefix of ['tasks-', 'files-', 'look-']) assert.ok(files.some((n) => n.startsWith(prefix) && n.endsWith('.spec.js')), `no ${prefix} spec found`);
    assert.ok(files.includes('tasks-crud.spec.js') && files.includes('files-attach.spec.js') && files.includes('look-about.spec.js'));
    assert.ok(!files.some((n) => n.endsWith('-support.js')), 'a support file is not a spec');
  });

  test('every member is converted: it imports and calls characterize, with the rules above', () => {
    const failures = [];
    for (const name of characterized()) {
      const src = fs.readFileSync(path.join(CLASSIC_SPECS, name), 'utf8');
      for (const p of characterizedProblems(src, `tests/e2e/classic/${name}`)) failures.push(`${name}: ${p}`);
    }
    assert.deepEqual(failures, []);
  });

  test('no other file under tests/e2e/ calls characterize(', () => {
    const listed = characterized().map((n) => `classic/${n}`);
    const sources = e2eSources();
    assert.ok(sources.size > 50, 'the scan must actually find the files');
    for (const n of listed) assert.ok(sources.has(n), `${n} was not scanned`);
    assert.deepEqual(unlistedCallers(sources, listed), []);
  });
});

// Planted sources: no `.goto(` in any of them (see the header).
const GOOD = [
  "import { characterize } from '../../helpers/characterize.js';",
  "import { guard } from '../../helpers/guard.js';",
  'guard();',
  'characterize((base, dir) => {',
  "  test('x', async ({ page }) => { await gotoClassic(page, base); });",
  '});',
  '',
].join('\n');

describe('the rules themselves (planted sources)', () => {
  test('a converted source is fine', () => {
    assert.deepEqual(characterizedProblems(GOOD), []);
  });

  test('a comment may name what the rules forbid; a string that does counts, as the scan reads text', () => {
    assert.deepEqual(characterizedProblems(`// CLASSIC_URL, classicPath( and newContext( are named here in a comment\n${GOOD}`), []);
    assert.match(characterizedProblems(`${GOOD}const note = 'CLASSIC_URL';\n`).join('\n'), /names CLASSIC_URL/);
  });

  test('a source that does not call characterize( fails', () => {
    const src = GOOD.replace('characterize((base, dir) => {', "test.describe('x', () => {");
    const problems = characterizedProblems(src);
    assert.ok(problems.includes("doesn't call characterize("), problems.join('\n'));
  });

  test('a source that does not import characterize fails', () => {
    const src = GOOD.replace("import { characterize } from '../../helpers/characterize.js';\n", '');
    assert.ok(characterizedProblems(src).includes("doesn't import characterize from ../../helpers/characterize.js"));
    const other = GOOD.replace('../../helpers/characterize.js', '../../helpers/other.js');
    assert.ok(characterizedProblems(other).includes("doesn't import characterize from ../../helpers/characterize.js"));
  });

  test('a source that names CLASSIC_URL fails, a base = CLASSIC_URL default included', () => {
    const named = GOOD.replace('guard();', 'guard();\nconst entry = CLASSIC_URL;');
    assert.match(characterizedProblems(named).join('\n'), /names CLASSIC_URL/);
    const dflt = GOOD.replace('guard();', 'guard();\nasync function open(page, base = CLASSIC_URL) { await gotoClassic(page, base); }');
    assert.match(characterizedProblems(dflt).join('\n'), /names CLASSIC_URL/);
  });

  test('a source that calls classicPath( fails, classicPathIn( does not', () => {
    const bad = GOOD.replace('guard();', "guard();\nconst about = classicPath('ABOUT.md');");
    assert.match(characterizedProblems(bad).join('\n'), /calls classicPath\(/);
    const fine = GOOD.replace('guard();', "guard();\nconst about = classicPathIn('v1', 'ABOUT.md');");
    assert.deepEqual(characterizedProblems(fine), []);
  });

  test('a source that calls newContext( fails', () => {
    const src = GOOD.replace('guard();', 'guard();\nasync function other(browser) { return browser.newContext(); }');
    const problems = characterizedProblems(src).join('\n');
    assert.match(problems, /calls newContext\(/);
  });

  test('a source whose guard() is only inside characterize( fails', () => {
    const inside = [
      "import { characterize } from '../../helpers/characterize.js';",
      "import { guard } from '../../helpers/guard.js';",
      'characterize((base, dir) => {',
      '  guard();',
      "  test('x', async ({ page }) => { await gotoClassic(page, base); });",
      '});',
      '',
    ].join('\n');
    assert.ok(characterizedProblems(inside).includes('has no guard( at its top level, outside characterize('), characterizedProblems(inside).join('\n'));
    // guard() inside a test, or a comment or string that says it, is no guard either
    const quoted = GOOD.replace('guard();', "const g = 'guard()'; // guard();");
    assert.ok(characterizedProblems(quoted).includes('has no guard( at its top level, outside characterize('));
  });

  test('a top-level guard with options, and a guard in a describe beside characterize, are what they are', () => {
    const withOptions = GOOD.replace('guard();', "guard({ allow: [{ match: /x{2}/, reason: 'r' }] });");
    assert.deepEqual(characterizedProblems(withOptions), []);
    const inDescribe = GOOD.replace('guard();', "test.describe('d', () => { guard(); test('y', () => {}); });");
    assert.ok(characterizedProblems(inDescribe).includes('has no guard( at its top level, outside characterize('));
  });

  test('a depth-0 test( or test.describe( outside characterize( fails; test.use(, test.setTimeout( and describe.configure( do not', () => {
    const bare = `${GOOD}test('y', async ({ page }) => { await boot(page); });\n`;
    assert.match(characterizedProblems(bare).join('\n'), /has a test\( outside characterize\(/);
    const desc = `${GOOD}test.describe('d', () => { test('y', async ({ page }) => { await boot(page); }); });\n`;
    assert.match(characterizedProblems(desc).join('\n'), /has a test\.describe\( outside characterize\(/);
    for (const hook of ['test.beforeEach(', 'test.afterEach(', 'test.only(']) {
      const planted = `${GOOD}${hook}async () => {});\n`;
      assert.match(characterizedProblems(planted).join('\n'), new RegExp(`has a ${hook.replace(/[.(]/g, '\\$&')} outside`), hook);
    }
    const allowedKinds = `${GOOD}test.use({ viewport: null });\ntest.setTimeout(60000);\ntest.describe.configure({ mode: 'serial' });\n`;
    assert.deepEqual(characterizedProblems(allowedKinds), []);
    // a name in a string or a comment is no call, and a call inside characterize( is the normal case
    assert.deepEqual(characterizedProblems(`${GOOD}const s = "test('y', () => {})"; // test.describe('z', () => {});\n`), []);
  });

  test('the file that keeps a pure depth-0 describe is allowed by name, any other file is not', () => {
    const pure = `${GOOD}test.describe('pure', () => { test('y', () => {}); });\n`;
    assert.deepEqual(characterizedProblems(pure, 'tests/e2e/classic/files-fixtures.spec.js'), []);
    assert.match(characterizedProblems(pure, 'tests/e2e/classic/files-other.spec.js').join('\n'), /outside characterize\(/);
    assert.ok(Object.keys(TOP_LEVEL_ALLOWED).every((n) => characterized().includes(n)), 'an allowed name is a characterized file');
  });

  test('a file that is not listed and calls characterize( is found; a comment about it is not', () => {
    const sources = new Map([
      ['classic/tasks-crud.spec.js', GOOD],
      ['classic/bugs-b01.spec.js', GOOD],
      ['classic/store-two-tabs.spec.js', '// characterize( is not called here\ntest(\'x\', () => {});\n'],
      ['classic/ready.js', 'export const waitForLoaded = () => {};\n'],
    ]);
    assert.deepEqual(unlistedCallers(sources, ['classic/tasks-crud.spec.js']), ['classic/bugs-b01.spec.js']);
    assert.deepEqual(unlistedCallers(sources, ['classic/tasks-crud.spec.js', 'classic/bugs-b01.spec.js']), []);
  });

  test('the set finds a missing named file and picks up a new tasks-, files- or look- spec by its name', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-characterized-'));
    try {
      for (const n of NAMED) fs.writeFileSync(path.join(dir, n), '');
      fs.writeFileSync(path.join(dir, 'look-new.spec.js'), '');
      fs.writeFileSync(path.join(dir, 'look-support.js'), '');
      fs.writeFileSync(path.join(dir, 'bugs-b01.spec.js'), '');
      assert.deepEqual(characterized(dir), ['blocked-network.spec.js', 'look-new.spec.js', 'smoke-engines.spec.js', 'version-notes.spec.js', 'versioned-urls.spec.js']);
      fs.rmSync(path.join(dir, 'versioned-urls.spec.js'));
      assert.throws(() => characterized(dir), /versioned-urls\.spec\.js is a characterized spec and doesn't exist/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
