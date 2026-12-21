// The grep test (roadmap §6). Over every JavaScript file under tests/:
//   1. every `.goto(` and `window.open(` URL is a urls.js constant (optionally with a query or hash added by a helper),
//      or starts with /__dev/ or /tests/harness/. Since v1.3.0 a name bound in the same file also counts as an entry URL
//      (the scan is per file, not per scope), in one of two forms:
//        (a) the first parameter of the function passed to `characterize(`: `characterize((base) =>`,
//            `characterize((base, dir) =>`, `characterize(base =>`, `characterize(function (base`, each also `async`;
//        (b) a parameter default or a `const`/`let`/`var` initializer that is exactly a URL string constant, optionally
//            namespaced and not called or extended: `base = CLASSIC_URL`, `{ base = urls.V1_URL }`, `const entry = V1_URL;`;
//   2. no test reads index.html, js/ or css/ from disk except through paths.js (classicPath / classicPathIn / CLASSIC_DIR).
//      Caught: a read
//      function called with such a literal (also under an alias: `import { readFileSync as rd }`, `const rd =
//      fs.readFileSync`), a path built with path.join / path.resolve from a root constant and such literals (even when
//      the read is on a later line), a shell read (`execSync('type index.html')`);
//   3. the URL of `.request.get(...)` (and post, put, ...), `location = ...`, `location.href = ...` and
//      `location.assign/replace(...)` follows rule 1 (bound names included), like .goto( does.
// A deliberate exception carries a line comment `// paths-ok: <reason>` on its line or the line before.
// Server tests that request URLs over HTTP are out of scope (they follow urls.js / paths.js by their own rule, R14).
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

const escapeRe = (name) => name.replaceAll('$', '\\$');
const NAME_PATTERN = (names) => `(?:${names.map(escapeRe).join('|')})`;
const IDENT = '[A-Za-z_$][\\w$]*';
// What may follow a bound constant: it is the whole value (not called, extended, indexed or a member).
const WHOLE_VALUE = '(?=[ \\t]*(?:[,)}\\];\\n]|$))';

/**
 * The names this file binds to an entry URL (v1.3.0): form (a), the first parameter of the function passed to `characterize(`,
 * and form (b), a parameter default or a const/let/var initializer that is exactly a urls.js string constant.
 */
function boundNames(clean) {
  const found = new Set();
  const first = new RegExp(`(?<![\\w$.])characterize\\s*\\(\\s*(?:async\\s+)?(?:function\\s*(?:${IDENT})?\\s*\\(\\s*(${IDENT})|\\(\\s*(${IDENT})|(${IDENT})\\s*=>)`, 'g');
  for (const m of clean.matchAll(first)) found.add(m[1] ?? m[2] ?? m[3]);
  const constant = `(?:[\\w$]+\\.)?(?:${URL_CONSTANTS.map(escapeRe).join('|')})\\b${WHOLE_VALUE}`;
  for (const m of clean.matchAll(new RegExp(`(?:[({,]\\s*|\\b(?:const|let|var)\\s+)(${IDENT})\\s*=(?![=>])\\s*${constant}`, 'g'))) found.add(m[1]);
  return [...found];
}

function urlMatchers(extra) {
  const NAME = NAME_PATTERN([...URL_CONSTANTS, ...extra]);
  return {
    expression: new RegExp(`^(?:[A-Za-z_$][\\w$.]*\\s*\\(\\s*)?(?:[\\w$]+\\.)?${NAME}\\b`),
    template: new RegExp(`^\`(?:\\/__dev\\/|\\/tests\\/harness\\/|\\$\\{\\s*(?:[A-Za-z_$][\\w$.]*\\s*\\(\\s*)?(?:[\\w$]+\\.)?${NAME}\\b)`),
  };
}

function urlProblem(first, matchers) {
  const a = first.trim().replace(/^await\s+/, '');
  if (a === '') return null; // .goto() of something empty is not an entry URL
  const q = a[0];
  if (q === "'" || q === '"') {
    const m = new RegExp(`^${q}((?:\\\\.|[^${q}\\\\])*)${q}$`).exec(a);
    if (m && (m[1].startsWith('/__dev/') || m[1].startsWith('/tests/harness/'))) return null;
    return `a literal URL (${a}); use a urls.js constant`;
  }
  if (q === '`') return matchers.template.test(a) ? null : `a template URL (${a}) that doesn't start with a urls.js constant`;
  return matchers.expression.test(a) ? null : `an expression (${a}) that doesn't start with a urls.js constant`;
}

const SHELL_FUNCTIONS = ['execSync', 'exec', 'execFileSync', 'execFile', 'spawnSync', 'spawn'];
const REQUEST_METHODS = ['get', 'post', 'put', 'delete', 'patch', 'head', 'fetch'];
const CLASSIC_FILE_LITERAL = /(^|[\\/])(index\.html|js|css)([\\/].*)?$/;

function literals(text) {
  const out = [];
  const re = /'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"|`((?:\\.|[^`\\])*)`/g;
  let m;
  while ((m = re.exec(text))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

/** Names a read function is bound to: import { readFileSync as rd }, { readFile: rd } = fs.promises, const rd = fs.readFileSync, promisify(fs.readFile). */
function readAliases(clean) {
  const names = READ_FUNCTIONS.join('|');
  const found = new Set();
  const patterns = [
    new RegExp(`\\b(?:${names})\\s+as\\s+([A-Za-z_$][\\w$]*)`, 'g'),
    new RegExp(`\\b(?:${names})\\s*:\\s*([A-Za-z_$][\\w$]*)`, 'g'),
    new RegExp(`(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*(?:await\\s+)?(?:[\\w$]+\\.)*(?:${names})\\b(?!\\s*\\()`, 'g'),
    new RegExp(`([A-Za-z_$][\\w$]*)\\s*=\\s*(?:[\\w$]+\\.)*promisify\\s*\\(\\s*(?:[\\w$]+\\.)*(?:${names})\\b`, 'g'),
  ];
  for (const re of patterns) for (const m of clean.matchAll(re)) if (!READ_FUNCTIONS.includes(m[1])) found.add(m[1]);
  return [...found];
}

// A root constant in a path.join / path.resolve: the repository, not a throwaway folder (static.test.js builds its own site).
const ROOT_IDENTIFIER = /(?<![\w$])(?:REPO_ROOT|ROOT|REPO|__dirname|__filename)\b|process\.cwd\s*\(|import\.meta/;
const PATHS_OK = /\/\/\s*paths-ok:\s*\S/;
const BUILT_BY_PATHS = /\bclassicPath(?:In)?\s*\(|\bCLASSIC_DIRS?\b/;
const WINDOW_LIKE = '(?:(?:window|document|globalThis|self|top|parent)\\.)?';

/** Problems in one source file: [{ line, message }]. */
export function scanSource(src) {
  const clean = stripCommentLines(src);
  const original = src.split(/\r?\n/);
  const problems = [];
  const matchers = urlMatchers(boundNames(clean));
  const lineOf = (index) => clean.slice(0, index).split('\n').length;
  const add = (index, message) => {
    const line = lineOf(index);
    if (PATHS_OK.test(original[line - 1] ?? '') || PATHS_OK.test(original[line - 2] ?? '')) return;
    problems.push({ line, message });
  };
  const urlCall = (re) => {
    for (const m of clean.matchAll(re)) {
      const { first } = callArguments(clean, m.index + m[0].length - 1);
      const p = urlProblem(first, matchers);
      if (p) add(m.index, `${m[0].trim()} with ${p}`);
    }
  };

  urlCall(/(?:\.goto|window\.open)\s*\(/g);
  urlCall(new RegExp(`\\.request\\.(?:${REQUEST_METHODS.join('|')})\\s*\\(`, 'g'));
  urlCall(new RegExp(`(?<![\\w$.])${WINDOW_LIKE}location\\.(?:assign|replace)\\s*\\(`, 'g'));

  for (const m of clean.matchAll(new RegExp(`(?<![\\w$.])${WINDOW_LIKE}location(?:\\.href)?\\s*=(?![=>])\\s*`, 'g'))) {
    if (/(?:const|let|var)\s+$/.test(clean.slice(0, m.index))) continue; // a variable that happens to be named location
    const rest = clean.slice(m.index + m[0].length);
    const p = urlProblem(rest.slice(0, rest.search(/;|\n|$/)), matchers);
    if (p) add(m.index, `a location assignment with ${p}`);
  }

  const readLines = new Set();
  const readNames = [...READ_FUNCTIONS, ...readAliases(clean)].map((n) => n.replaceAll('$', '\\$'));
  for (const m of clean.matchAll(new RegExp(`(?<![\\w$])(?:${readNames.join('|')})\\s*\\(`, 'g'))) {
    const { args } = callArguments(clean, m.index + m[0].length - 1);
    if (BUILT_BY_PATHS.test(args)) continue;
    const bad = literals(args).find((l) => CLASSIC_FILE_LITERAL.test(l));
    if (bad) {
      readLines.add(lineOf(m.index));
      add(m.index, `${m[0].trim()} reads "${bad}" from disk; build the path with classicPath() from paths.js`);
    }
  }

  // A path built first and read later: the literals sit in a join / resolve of a root constant, or in new URL(.., import.meta.url).
  for (const m of clean.matchAll(/(?<![\w$])(?:path\.(?:posix\.|win32\.)?)?(?:join|resolve)\s*\(/g)) {
    const { args } = callArguments(clean, m.index + m[0].length - 1);
    if (BUILT_BY_PATHS.test(args) || !ROOT_IDENTIFIER.test(args) || readLines.has(lineOf(m.index))) continue;
    if (/\bassert\w*[.(][^\n]*$/.test(clean.slice(0, m.index))) continue; // an expected path in an assertion is not a read
    const bad = literals(args).find((l) => CLASSIC_FILE_LITERAL.test(l));
    if (bad) add(m.index, `${m[0].trim()} builds a path to "${bad}" from a root constant; use classicPath() from paths.js`);
  }
  for (const m of clean.matchAll(/new\s+URL\s*\(/g)) {
    const { args } = callArguments(clean, m.index + m[0].length - 1);
    if (!/import\.meta\.url/.test(args) || BUILT_BY_PATHS.test(args) || readLines.has(lineOf(m.index))) continue;
    const bad = literals(args).find((l) => CLASSIC_FILE_LITERAL.test(l));
    if (bad) add(m.index, `new URL(...) builds a path to "${bad}" from import.meta.url; use classicPath() from paths.js`);
  }

  for (const m of clean.matchAll(new RegExp(`(?<![\\w$])(?:${SHELL_FUNCTIONS.join('|')})\\s*\\(`, 'g'))) {
    const { args } = callArguments(clean, m.index + m[0].length - 1);
    if (BUILT_BY_PATHS.test(args)) continue;
    const bad = literals(args).find((l) => /(^|[\s\\/"'=])(index\.html|(js|css)[\\/])/.test(l));
    if (bad) add(m.index, `${m[0].trim()} runs a command that reads "${bad}" from disk; use classicPath() from paths.js`);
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
    // a path built from a root constant and read on a later line
    ["const f = path.join(ROOT, 'js', 'app.js');\nreadFileSync(f, 'utf8');", /builds a path to "js"/],
    ["const f = path.resolve(REPO_ROOT, 'index.html');\nconst t = await fs.promises.readFile(f);", /builds a path to "index\.html"/],
    ["const f = join(__dirname, '..', 'css', 'styles.css');", /builds a path to "css"/],
    ["const u = new URL('../../js/app.js', import.meta.url);\nreadFileSync(u);", /builds a path to "\.\.\/\.\.\/js\/app\.js"/],
    // aliased reads
    ["import { readFileSync as rd } from 'node:fs';\nrd('index.html');", /rd\( reads "index\.html"/],
    ["const rd = fs.readFileSync;\nrd('js/app.js');", /rd\( reads "js\/app\.js"/],
    ["const { readFileSync: slurp } = require('node:fs');\nslurp('css/styles.css');", /slurp\( reads "css\/styles\.css"/],
    ["const readP = promisify(fs.readFile);\nawait readP('./index.html');", /readP\( reads/],
    ["const { readFile: rf } = fs.promises;\nawait rf('js/app.js');", /rf\( reads/],
    // shell reads
    ["execSync('type index.html');", /runs a command that reads "type index\.html"/],
    ["execFileSync('cat', ['js/app.js']);", /reads "js\/app\.js"/],
    ["spawnSync('powershell', ['-c', 'Get-Content css\\\\styles.css']);", /reads/],
    // request and location URLs
    ["await page.request.get('/');", /literal URL/],
    ["await context.request.post('/api', { data: 1 });", /literal URL/],
    ["await page.request.fetch(url);", /expression/],
    ["await page.evaluate(() => { location.href = '/'; });", /location assignment with a literal URL/],
    ["await page.evaluate(() => { window.location = '/x'; });", /location assignment/],
    ['await page.evaluate(() => (location.href = `/${x}`));', /location assignment with a template URL/],
    ["await page.evaluate(() => location.assign('/'));", /location\.assign\( with a literal URL/],
    ["await page.evaluate(() => { window.location.replace('/'); });", /location\.replace\( with a literal URL/],
    // v1.3.0: a name is an entry URL only where the file binds it (characterize's first parameter, a constant default)
    ['await page.goto(base);', /expression/],
    ["async function f(page, base = '/x') { await page.goto(base); }", /expression/],
    ['const b = CHARACTERIZATION_URLS;\nawait page.goto(b);', /expression/],
    ["for (const b of ['/v1/']) await page.goto(b);", /expression/],
    ['characterize(() => page.goto(base));', /expression/],
    ['characterize((base) => {});\nawait page.goto(entry);', /expression/], // another name than the bound one
    ['const entry = withQuery(CLASSIC_URL, "a=1");\nawait page.goto(entry);', /expression/], // a call, not the constant itself
    ['const entry = CLASSIC_URL + "x";\nawait page.goto(entry);', /expression/],
    ['const entry = CLASSIC_URL.length;\nawait page.goto(entry);', /expression/],
    ["fs.readFileSync(path.join(REPO_ROOT, 'v1', 'js', 'app.js'))", /reads "js"/],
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
    'await page.goto(V1_URL);',
    'await page.goto(`${V1_URL}index.html`);',
    'await page.goto(`/__dev/ref/${name}/`);',
    // v1.3.0: names bound by characterize() or by a constant default
    'characterize((base) => { page.goto(base); });',
    'characterize((base, dir) => { page.goto(base); });',
    'characterize(base => page.goto(base));',
    'characterize(async (base) => { await page.goto(withHash(base, "x")); });',
    'characterize(function (base) { page.goto(base); });',
    'characterize((b) => page.goto(withQuery(b, "a=1")));',
    'characterize((b) => page.goto(`${b}index.html`));',
    'characterize((b) => page.goto(`${withQuery(b, "a=1")}#x`));',
    'async function f(page, base = CLASSIC_URL) { await page.goto(base); }',
    'async function f(page, { base = urls.V1_URL } = {}) { await page.goto(base); }',
    'const entry = V1_URL;\nawait page.goto(entry);',
    'let entry = urls.CLASSIC_URL;\nawait page.goto(entry);',
    'characterize((base) => { page.request.get(base); });',
    'characterize((base) => page.evaluate(() => { location.href = base; }));',
    "fs.readFileSync(classicPathIn('v1', 'js', 'app.js'))",
    "readdirSync(classicPathIn(dir, 'css'))",
    "await page.goto('/tests/harness/core.html');",
    "await page.goto('/tests/harness/core.html?x=1');",
    "readFileSync(classicPath('index.html'), 'utf8')",
    "fs.readFileSync(path.join(REPO_ROOT, APP_PAGE), 'utf8')", // v1.3.9: the new app's page comes from paths.js; the literal 'index.html' is still refused above
    "readFileSync(path.join(CLASSIC_DIR, 'js', 'app.js'))",
    "readdirSync(classicPath('css'))",
    "readFileSync(path.join(root, 'package.json'))",
    "readFileSync(new URL('./fixtures/v1-empty.json', import.meta.url))",
    "// await page.goto('/');\n// readFileSync('index.html')",
    "/* await page.goto('/');\n   readFileSync('index.html') */",
    'await context.newPage();',
    // the same shapes, done right
    "const f = path.join(ROOT, 'package.json');\nreadFileSync(f);",
    "const f = classicPath('js', 'app.js');\nreadFileSync(f);",
    "const f = path.join(CLASSIC_DIR, 'js', 'app.js');",
    "const f = path.join(root, 'js', 'app.js');", // a throwaway folder, not a root constant
    "const u = new URL('./fixtures/v1.json', import.meta.url);",
    "import { readFileSync as rd } from 'node:fs';\nrd(classicPath('index.html'));",
    "import { readFileSync as rd } from 'node:fs';\nrd('package.json');",
    "const rd = fs.readFileSync;\nrd(classicPath('js', 'app.js'));",
    "const rd = fs.readFileSync(path.join(root, 'x'));\nfoo('index.html');",
    "execSync('git rev-parse HEAD');",
    "execFileSync('node', ['-e', 'console.log(1)']);",
    'await page.request.get(CLASSIC_URL);',
    "await page.request.get('/__dev/ref/live1.0/');",
    'await page.request.post(`${CLASSIC_URL}x`);',
    'await page.evaluate(() => { location.href = CLASSIC_URL; });',
    'await page.evaluate(() => { location.reload(); });',
    "if (location.href === '/') {}",
    "const location = '/x';",
    "assert.equal(r.headers.location, '/x');",
    "res.headers.location = '/x';",
    'await page.evaluate(() => location.assign(CLASSIC_URL));',
    "assert.equal(classicPath('index.html'), path.join(REPO_ROOT, 'index.html'));", // an expected value, not a read
    // a deliberate exception, with its reason
    "await page.goto('/'); // paths-ok: the seed page is answered by a route",
    "// paths-ok: the throwaway folder is not classic\nreadFileSync('index.html');",
    "const f = path.join(ROOT, 'js', 'app.js'); // paths-ok: the test of the scanner",
  ];
  for (const src of good) {
    test(`passes: ${src.split('\n')[0]}`, () => {
      assert.deepEqual(scanSource(src), []);
    });
  }

  test('a paths-ok comment needs a reason, and only covers its own line and the next', () => {
    assert.equal(scanSource("await page.goto('/'); // paths-ok:").length, 1);
    assert.equal(scanSource("await page.goto('/'); // paths-ok:   ").length, 1);
    assert.equal(scanSource("// paths-ok: reason\n\nawait page.goto('/');").length, 1);
    assert.equal(scanSource("await page.goto('/'); // paths-ok: reason\n\nawait page.goto('/');").length, 1);
  });

  test('a bound name counts only in the file that binds it (each scan is per file)', () => {
    assert.deepEqual(scanSource('characterize((base) => { page.goto(base); });'), []);
    assert.equal(scanSource('await page.goto(base);').length, 1); // the next file, which binds nothing
    assert.equal(scanSource('const entry = V1_URL;').length, 0);
    assert.equal(scanSource('await page.goto(entry);').length, 1);
  });

  test('a bound name does not make a literal or another name an entry URL', () => {
    const bound = 'characterize((base) => {\n';
    assert.equal(scanSource(`${bound}  page.goto('/');\n});`).length, 1);
    assert.equal(scanSource(`${bound}  page.goto(other);\n});`).length, 1);
    assert.equal(scanSource(`${bound}  page.goto(\`/\${base}\`);\n});`).length, 1);
  });

  test('reports the line of the problem', () => {
    const problems = scanSource("const a = 1;\n\nawait page.goto('/');\n");
    assert.equal(problems[0].line, 3);
  });
});
