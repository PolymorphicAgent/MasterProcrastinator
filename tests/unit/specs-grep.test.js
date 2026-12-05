// The grep test (roadmap §6). Over every JavaScript file under tests/:
//   1. every `.goto(` and `window.open(` URL is a urls.js constant (optionally with a query or hash added by a helper),
//      or starts with /__dev/ or /tests/harness/;
//   2. no test reads index.html, js/ or css/ from disk except through paths.js (classicPath / CLASSIC_DIR).
// The scanner is checked on in-memory sources (a planted page.goto('/'), a planted readFileSync('index.html')), so it
// can't silently pass everything.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import * as urls from '../helpers/urls.js';
import { REPO_ROOT } from '../helpers/paths.js';

const URL_CONSTANTS = Object.entries(urls)
  .filter(([, v]) => typeof v === 'string')
  .map(([k]) => k);

const READ_FUNCTIONS = [
  'readFileSync', 'readFile', 'createReadStream', 'readdirSync', 'readdir', 'opendir', 'opendirSync', 'statSync', 'stat',
  'lstatSync', 'lstat', 'existsSync', 'accessSync', 'access', 'openSync', 'open', 'readlinkSync', 'realpathSync',
  'copyFileSync', 'copyFile', 'cpSync', 'cp',
];

/** Blank out comment-only lines, so documentation can show examples. */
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

/** The text of the arguments of the call that opens at `open` (the index of "("), and where the first argument ends. */
function callArguments(src, open) {
  let depth = 0;
  let quote = null;
  let firstEnd = -1;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) {
      depth--;
      if (depth === 0) return { args: src.slice(open + 1, i), first: src.slice(open + 1, firstEnd === -1 ? i : firstEnd) };
    } else if (c === ',' && depth === 1 && firstEnd === -1) firstEnd = i;
  }
  return { args: src.slice(open + 1), first: src.slice(open + 1) };
}

const NAME = `(?:${URL_CONSTANTS.join('|')})`;
const OK_EXPRESSION = new RegExp(`^(?:[A-Za-z_$][\\w$.]*\\s*\\(\\s*)?(?:[\\w$]+\\.)?${NAME}\\b`);
const OK_TEMPLATE_START = new RegExp(`^\`(?:\\/__dev\\/|\\/tests\\/harness\\/|\\$\\{\\s*(?:[A-Za-z_$][\\w$.]*\\s*\\(\\s*)?(?:[\\w$]+\\.)?${NAME}\\b)`);

function urlProblem(first) {
  const a = first.trim().replace(/^await\s+/, '');
  if (a === '') return null; // .goto() of something empty is not an entry URL
  const q = a[0];
  if (q === "'" || q === '"') {
    const m = new RegExp(`^${q}((?:\\\\.|[^${q}\\\\])*)${q}$`).exec(a);
    if (m && (m[1].startsWith('/__dev/') || m[1].startsWith('/tests/harness/'))) return null;
    return `a literal URL (${a}); use a urls.js constant`;
  }
  if (q === '`') return OK_TEMPLATE_START.test(a) ? null : `a template URL (${a}) that doesn't start with a urls.js constant`;
  return OK_EXPRESSION.test(a) ? null : `an expression (${a}) that doesn't start with a urls.js constant`;
}

const CLASSIC_FILE_LITERAL = /(^|[\\/])(index\.html|js|css)([\\/].*)?$/;

function literals(text) {
  const out = [];
  const re = /'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"|`((?:\\.|[^`\\])*)`/g;
  let m;
  while ((m = re.exec(text))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

/** Problems in one source file: [{ line, message }]. */
export function scanSource(src) {
  const clean = stripCommentLines(src);
  const problems = [];
  const lineOf = (index) => clean.slice(0, index).split('\n').length;

  for (const m of clean.matchAll(/(?:\.goto|window\.open)\s*\(/g)) {
    const { first } = callArguments(clean, m.index + m[0].length - 1);
    const p = urlProblem(first);
    if (p) problems.push({ line: lineOf(m.index), message: `${m[0].trim()} with ${p}` });
  }

  const reads = new RegExp(`\\b(?:${READ_FUNCTIONS.join('|')})\\s*\\(`, 'g');
  for (const m of clean.matchAll(reads)) {
    const { args } = callArguments(clean, m.index + m[0].length - 1);
    if (/\bclassicPath\s*\(|\bCLASSIC_DIRS?\b/.test(args)) continue;
    const bad = literals(args).find((l) => CLASSIC_FILE_LITERAL.test(l));
    if (bad) problems.push({ line: lineOf(m.index), message: `${m[0].trim()} reads "${bad}" from disk; build the path with classicPath() from paths.js` });
  }
  return problems;
}

function listJsFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'fixtures' || entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listJsFiles(full));
    else if (/\.(c|m)?js$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe('the specs take entry URLs from urls.js and read classic files through paths.js', () => {
  test('every JavaScript file under tests/ passes', () => {
    const testsDir = path.join(REPO_ROOT, 'tests');
    const self = path.join(testsDir, 'unit', 'specs-grep.test.js');
    const defines = path.join(testsDir, 'helpers', 'paths.js');
    const files = listJsFiles(testsDir).filter((f) => f !== self && f !== defines);
    assert.ok(files.length >= 5, 'the scan must actually find the test files');
    const failures = [];
    for (const f of files) {
      for (const p of scanSource(fs.readFileSync(f, 'utf8'))) failures.push(`${path.relative(REPO_ROOT, f)}:${p.line}: ${p.message}`);
    }
    assert.deepEqual(failures, []);
  });

  test('the scan sees the specs that exist (the smoke spec is in it)', () => {
    const files = listJsFiles(path.join(REPO_ROOT, 'tests')).map((f) => path.relative(REPO_ROOT, f).replaceAll('\\', '/'));
    assert.ok(files.includes('tests/e2e/classic/smoke.spec.js'));
  });
});

describe('the scanner itself (planted sources)', () => {
  const bad = [
    ["await page.goto('/');", /literal URL/],
    ['await page.goto("/");', /literal URL/],
    ["await page.goto('/index.html');", /literal URL/],
    ["await page.goto('/?x=1');", /literal URL/],
    ['await page.goto(`/v1/`);', /template URL/],
    ["await page.goto('http://127.0.0.1:1234/');", /literal URL/],
    ["await page.goto('/' + CLASSIC_URL);", /literal URL/],
    ["const url = '/'; await page.goto(url);", /expression/],
    ["await popup.goto('/');", /literal URL/],
    ["window.open('/');", /literal URL/],
    ["await page.goto('/__devious/');", /literal URL/],
    ["await page.goto('/__dev');", /literal URL/],
    ["readFileSync('index.html')", /reads "index\.html"/],
    ["fs.readFileSync(path.join(root, 'index.html'), 'utf8')", /reads "index\.html"/],
    ["readFileSync(path.join(root, 'js', 'app.js'))", /reads "js"/],
    ["readFileSync(new URL('../../css/styles.css', import.meta.url))", /reads "\.\.\/\.\.\/css\/styles\.css"/],
    ["await fs.promises.readFile('js/app.js', 'utf8')", /reads "js\/app\.js"/],
    ["readdirSync(path.join(REPO_ROOT, 'css'))", /reads "css"/],
    ["existsSync('./index.html')", /reads "\.\/index\.html"/],
  ];
  for (const [src, expected] of bad) {
    test(`flags: ${src}`, () => {
      const problems = scanSource(src);
      assert.equal(problems.length, 1, JSON.stringify(problems));
      assert.match(problems[0].message, expected);
    });
  }

  const good = [
    'await page.goto(CLASSIC_URL);',
    'await page.goto(withQuery(CLASSIC_URL, { a: 1 }));',
    'await page.goto(withHash(CLASSIC_URL, "x"));',
    'await page.goto(`${CLASSIC_URL}?a=1`);',
    'await page.goto(`${withQuery(CLASSIC_URL, "a=1")}#x`);',
    'await page.goto(urls.CLASSIC_URL);',
    'await page.goto(SEED_URL);',
    "await page.goto('/__dev/ref/live1.0/');",
    'await page.goto(`/__dev/ref/${name}/`);',
    "await page.goto('/tests/harness/core.html');",
    "await page.goto('/tests/harness/core.html?x=1');",
    "readFileSync(classicPath('index.html'), 'utf8')",
    "readFileSync(path.join(CLASSIC_DIR, 'js', 'app.js'))",
    "readdirSync(classicPath('css'))",
    "readFileSync(path.join(root, 'package.json'))",
    "readFileSync(new URL('./fixtures/v1-empty.json', import.meta.url))",
    "// await page.goto('/');\n// readFileSync('index.html')",
    "/* await page.goto('/');\n   readFileSync('index.html') */",
    'await context.newPage();',
  ];
  for (const src of good) {
    test(`passes: ${src.split('\n')[0]}`, () => {
      assert.deepEqual(scanSource(src), []);
    });
  }

  test('reports the line of the problem', () => {
    const problems = scanSource("const a = 1;\n\nawait page.goto('/');\n");
    assert.equal(problems[0].line, 3);
  });
});
