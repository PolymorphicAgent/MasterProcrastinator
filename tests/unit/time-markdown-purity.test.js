// The purity of the two v1.2.0 core modules (brief items 1 and 7): src/core/time.js and src/core/markdown.js import nothing, read no
// clock, touch no DOM, storage or network, and make no HTML. Each file is read as text and scanned.
//
// The scan covers a FIXED list, PURE_MODULES, and first asserts that each file exists (so a rename fails). It never lists or counts the
// files of src/core/: v1.2.1 and every later core version add theirs there, and a test cannot know its branch. The directory-wide rules
// for the later core files (no storage API, no `document` or `window`, over all of src/) are v1.2.1's tests/unit/core-greps.test.js.
//
// The scanner is tested on planted text first (every banned form, and the allowed forms near them), so it cannot pass everything or
// refuse the modules' own `new Date(0)`. The words are whole words and comments count: a module writes around them.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { REPO_ROOT } from '../helpers/paths.js';

export const PURE_MODULES = ['src/core/time.js', 'src/core/markdown.js'];

/** [name, pattern]: a pattern that matches anywhere in the text is a problem named `name`. */
const BANNED = [
  // at a line start, or after a `;`, a `}` or the end of a block comment on the same line (`x = 1; import 'y';`)
  ['an import statement', /(?:^|[;}]|\*\/)\s*import\b/m],
  // a re-export imports without an `import` statement: `export * from`, `export * as ns from`, `export { a } from`, `export { default } from`
  ['export * (a re-export)', /\bexport\s*\*/],
  ['export { } from (a re-export)', /\bexport\s*\{[^}]*\}\s*from\b/],
  ['a dynamic import', /\bimport\s*\(/],
  ['import.meta', /\bimport\s*\.\s*meta\b/],
  ['require(', /\brequire\s*\(/],
  ['Date.now', /\bDate\s*\.\s*now\b/],
  ['performance', /\bperformance\b/],
  ['Math.random', /\bMath\s*\.\s*random\b/],
  ['Intl', /\bIntl\b/],
  ['toLocale', /toLocale/],
  ['eval(', /\beval\s*\(/],
  ['Function(', /(?<![\w$])Function\s*\(/],
  // a clock read through Date: `new Date`, `new Date()` or `new Date ( )` (no argument), while `new Date(0)` and `new Date(ms)` pass
  ['new Date with no argument', /\bnew\s+Date\b(?!\s*\(\s*[^\s)])/],
  // Date called as a function (it returns the current time as a string): `Date()`, while `new Date(0)`, `getDate(`, `isDate(` and `Date.UTC(` pass
  ['Date called as a function', /(?<![.\w$])(?<!\bnew\s+)Date\s*\(/],
  ...['document', 'window', 'globalThis', 'localStorage', 'sessionStorage', 'indexedDB', 'fetch', 'XMLHttpRequest', 'innerHTML', 'outerHTML', 'insertAdjacentHTML']
    .map((word) => [`the word ${word}`, new RegExp(`\\b${word}\\b`)]),
];

/** The names of the problems in a source text, in the order of BANNED (empty: the text is pure). */
export function problemsOf(text) {
  return BANNED.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
}

describe('the scanner, on planted text', () => {
  const planted = {
    'an import statement': ["import x from './x.js';", "  import { a } from 'b';", "// c\nimport 'x';", "const a = 1; import 'x';", "function f() {} import { y } from './y.js';",
      "const a = 1;import x from './x.js';", "/* c */ import x from './x.js';"],
    'export * (a re-export)': ["export * from './time.js';", "export*from './time.js';", "export * as time from './time.js';", "const a = 1; export * from './x.js';"],
    'export { } from (a re-export)': ["export { a } from './x.js';", "export {a as b, c} from './x.js';", "export { default } from './x.js';", "export {\n  a,\n  b,\n} from './x.js';",
      "export { a }\n  from './x.js';"],
    'a dynamic import': ["const m = await import('./x.js');", "import ('./x.js')"],
    'import.meta': ['const u = import.meta.url;'],
    'require(': ["const fs = require('node:fs');", "require ('x')"],
    'Date.now': ['const t = Date.now();', 'const f = Date . now;'],
    performance: ['const t = performance.now();', '// the performance of it'],
    'Math.random': ['const r = Math.random();'],
    Intl: ["new Intl.DateTimeFormat('en')", '// Intl is not used'],
    toLocale: ["d.toLocaleDateString('en')", 'x.toLocaleTimeString()', 'n.toLocaleString()'],
    'eval(': ["eval('1')", 'x = eval (y)'],
    'Function(': ["new Function('return 1')", "Function('return 1')()"],
    'new Date with no argument': ['const d = new Date();', 'const d = new Date;', 'const d = new Date ( );', 'const d = new Date\n();', 'const d = new Date(\n);'],
    'Date called as a function': ['const s = Date();', 'return Date ()', 'x = (Date())'],
    'the word document': ["document.createElement('a')", '// no document here'],
    'the word window': ['window.x = 1', '// a window'],
    'the word globalThis': ['globalThis.x = 1'],
    'the word localStorage': ["localStorage.getItem('k')"],
    'the word sessionStorage': ["sessionStorage.setItem('k', 'v')"],
    'the word indexedDB': ["indexedDB.open('x')"],
    'the word fetch': ["fetch('/x')", '// fetch it'],
    'the word XMLHttpRequest': ['new XMLHttpRequest()'],
    'the word innerHTML': ['el.innerHTML = x;', '// never innerHTML'],
    'the word outerHTML': ['el.outerHTML = x;'],
    'the word insertAdjacentHTML': ["el.insertAdjacentHTML('beforeend', x);"],
  };

  for (const [name, texts] of Object.entries(planted)) {
    test(`${name} is found`, () => {
      assert.ok(BANNED.some(([n]) => n === name), `${name} is a banned form`);
      for (const text of texts) assert.ok(problemsOf(text).includes(name), `${JSON.stringify(text)} should give ${name}, gave ${JSON.stringify(problemsOf(text))}`);
    });
  }

  test('every banned form has planted text (so none is untested)', () => {
    for (const [name] of BANNED) assert.ok(planted[name], `no planted text for ${name}`);
  });

  test('the allowed forms near them pass', () => {
    const allowed = [
      'const d = new Date(0);',
      'const d = new Date(ms);',
      'const d = new Date( ms );',
      'const d = new Date(y, m - 1, d);',
      'const d = new Date(\n  ms);',
      'const t = Date.UTC(2026, 2, 8);',
      'const n = d.getDate() + d.getFullYear();',
      'export function isDate(value) { return true; }',
      'export function localDate(ms) { return isDate(ms); }',
      'const a = isDate(x) && isTime(y);',
      'const dayNumberOfDate = (date) => dateOfDayNumber(date);',
      'const url = new URL(text);',
      "const s = 'a string that mentions nothing';",
      'const f = typeof value === "function";',
      'const importance = 1; const required = 2;',
      'const reimport = 1; const requireX = 2;',
      '/** the date of a day */',
      'const a = 1; const b = 2;',
      'function f() { return 1; } const g = 2;',
      'export { a, b };',
      'export { a as b };',
      'export function from(x) { return x; }',
      'export const text = \'a from "b"\';',
      "export const multiply = (a, b) => a * b;",
      'const x = a\n  * b;',
    ];
    for (const text of allowed) assert.deepEqual(problemsOf(text), [], JSON.stringify(text));
  });

  test('the import rule is for a statement at a line start or after `;` or `}`, and import( anywhere', () => {
    assert.deepEqual(problemsOf('const important = 1;'), []);
    assert.deepEqual(problemsOf('// the import of data'), []);
    assert.ok(problemsOf('x\n  import y from "z";').includes('an import statement'));
    assert.ok(problemsOf('const a = 1; import y from "z";').includes('an import statement'));
    assert.deepEqual(problemsOf('const a = 1; // import of data'), []);
  });
});

describe('the pure modules', () => {
  for (const rel of PURE_MODULES) {
    const file = path.join(REPO_ROOT, rel);
    test(`${rel} exists, is a regular file and is pure`, () => {
      assert.ok(fs.existsSync(file), `${rel} does not exist (renamed?)`);
      assert.ok(fs.statSync(file).isFile(), `${rel} is not a regular file`);
      const text = fs.readFileSync(file, 'utf8');
      assert.ok(text.length > 1000, `${rel} is suspiciously small`);
      assert.deepEqual(problemsOf(text), [], `${rel} is not pure`);
    });
  }

  test('the list is the two modules of v1.2.0', () => {
    assert.deepEqual([...PURE_MODULES], ['src/core/time.js', 'src/core/markdown.js']);
  });

  test('each module has static exports and no default export', () => {
    for (const rel of PURE_MODULES) {
      const text = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      assert.ok(/^export\s/m.test(text), `${rel} has no export`);
      assert.ok(!/^\s*export\s+default\b/m.test(text), `${rel} has a default export`);
      assert.ok(!/\bexport\s*\{[^}]*\bdefault\b/.test(text), `${rel} exports default through a list`);
    }
  });
});
