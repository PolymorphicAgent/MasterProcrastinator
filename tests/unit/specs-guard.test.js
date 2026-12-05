// Every e2e spec must be under the console guard (roadmap §6; review finding INF-1). Nothing else enforces it: a spec
// without `guard()` passes with page errors, console errors and foreign requests nobody sees.
//   1. every tests/e2e/**/*.spec.js calls `guard(` at its top level, or inside every top-level `test.describe` (and then
//      has no top-level test outside a describe). tests/e2e/infra/guard.spec.js tests the guard itself and is exempt
//      only because it attaches its own guards with `createGuard(`;
//   2. a spec that opens its own browser context (`.newContext(`, `browser.newPage(`, `.launch(`, `launchPersistentContext(`)
//      must also call `createGuard(`, because guard() covers the test's own context only.
// The checker is run on planted sources too, so it can't silently pass everything.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { REPO_ROOT } from '../helpers/paths.js';

/**
 * The source with comments, strings, template literals and regex literals blanked out (newlines kept), so that braces and
 * calls inside them are invisible to the checks below. The `${` and `}` of a template's expressions are kept as spaces.
 */
export function mask(src) {
  let i = 0;
  let last = ''; // the last significant character, to tell a regex from a division
  const blank = (s) => s.replace(/[^\n]/g, ' ');

  function quoted(q) {
    // i is at the opening quote; returns the masked string and moves i past the closing quote
    let j = i + 1;
    while (j < src.length && src[j] !== q && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
    const end = src[j] === q ? j + 1 : j;
    const s = blank(src.slice(i, end));
    i = end;
    return s;
  }

  function template() {
    // i is just after the opening backtick; returns the masked text up to and including the closing backtick
    let s = ' ';
    while (i < src.length) {
      const c = src[i];
      if (c === '\\') {
        s += blank(src.slice(i, i + 2));
        i += 2;
      } else if (c === '`') {
        i++;
        return s + ' ';
      } else if (c === '$' && src[i + 1] === '{') {
        s += '  ';
        i += 2;
        let depth = 1;
        while (i < src.length && depth > 0) {
          const d = src[i];
          if (d === '`') {
            i++;
            s += template();
          } else if (d === "'" || d === '"') {
            s += quoted(d);
          } else {
            if (d === '{') depth++;
            if (d === '}') depth--;
            s += d === '}' && depth === 0 ? ' ' : d;
            i++;
          }
        }
      } else {
        s += blank(c);
        i++;
      }
    }
    return s;
  }

  let out = '';
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === '/' && n === '/') {
      const end = src.indexOf('\n', i);
      const stop = end === -1 ? src.length : end;
      out += blank(src.slice(i, stop));
      i = stop;
    } else if (c === '/' && n === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end === -1 ? src.length : end + 2;
      out += blank(src.slice(i, stop));
      i = stop;
    } else if (c === "'" || c === '"') {
      out += quoted(c);
      last = c;
    } else if (c === '`') {
      i++;
      out += template();
      last = '`';
    } else if (c === '/' && (last === '' || '(,=:[!&|?{};+-*%<>~^'.includes(last))) {
      let j = i + 1;
      let inClass = false;
      while (j < src.length && src[j] !== '\n') {
        if (src[j] === '\\') j++;
        else if (src[j] === '[') inClass = true;
        else if (src[j] === ']') inClass = false;
        else if (src[j] === '/' && !inClass) break;
        j++;
      }
      out += blank(src.slice(i, j + 1));
      i = j + 1;
      last = '/';
    } else {
      out += c;
      if (!/\s/.test(c)) last = c;
      i++;
    }
  }
  return out;
}

/** The index of the bracket that closes the one at `open`, in masked source. */
function closing(masked, open) {
  let depth = 0;
  for (let i = open; i < masked.length; i++) {
    if ('([{'.includes(masked[i])) depth++;
    else if (')]}'.includes(masked[i]) && --depth === 0) return i;
  }
  return masked.length;
}

/** Problems in one spec: an array of messages (empty when it is fine). `file` only matters for the exemption. */
export function checkSpec(src, file = 'spec') {
  const masked = mask(src);
  const problems = [];
  const hasCreateGuard = /\bcreateGuard\s*\(/.test(masked);

  if (/\.newContext\s*\(|\bbrowser\.newPage\s*\(|\.launch\s*\(|\blaunchPersistentContext\s*\(/.test(masked) && !hasCreateGuard) {
    problems.push('opens its own browser context (newContext, browser.newPage, launch or launchPersistentContext) without createGuard(...).attach(context)');
  }

  if (file.replaceAll('\\', '/').endsWith('tests/e2e/infra/guard.spec.js') && hasCreateGuard) return problems;

  // Walk the top level: depth 0 is outside every bracket.
  let depth = 0;
  let topGuard = false;
  let topTests = 0;
  const describes = [];
  for (let i = 0; i < masked.length; i++) {
    const c = masked[i];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    if (depth !== 0 || !/[A-Za-z_$]/.test(c) || /[\w$.]/.test(masked[i - 1] ?? ' ')) continue;
    const rest = masked.slice(i, i + 40);
    let m;
    if (/^guard\s*\(/.test(rest)) topGuard = true;
    else if ((m = /^test\.describe(?:\.(parallel|serial|only|skip|fixme|configure))?\s*\(/.exec(rest))) {
      const open = i + m[0].length - 1;
      const end = closing(masked, open);
      if (m[1] !== 'configure') describes.push(masked.slice(open, end + 1));
      i = end;
      depth = 0;
    } else if ((m = /^test(?:\.(?:only|skip|fail|fixme|slow))?\s*\(/.exec(rest))) {
      topTests++;
      i = closing(masked, i + m[0].length - 1);
      depth = 0;
    }
  }

  if (topGuard) return problems;
  if (!describes.length && !topTests) {
    problems.push('has no tests, and no top-level guard()');
    return problems;
  }
  if (topTests) problems.push('has a top-level test and no top-level guard(): call guard() at the top of the file');
  describes.forEach((body, index) => {
    if (!/(?<![\w$])guard\s*\(/.test(body)) problems.push(`top-level test.describe #${index + 1} doesn't call guard()`);
  });
  return problems;
}

function listSpecs(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listSpecs(full));
    else if (entry.name.endsWith('.spec.js')) out.push(full);
  }
  return out;
}

describe('every e2e spec is under the console guard', () => {
  test('every tests/e2e/**/*.spec.js passes', () => {
    const files = listSpecs(path.join(REPO_ROOT, 'tests', 'e2e'));
    assert.ok(files.length >= 10, 'the scan must actually find the specs');
    const failures = [];
    for (const f of files) {
      for (const p of checkSpec(fs.readFileSync(f, 'utf8'), f)) failures.push(`${path.relative(REPO_ROOT, f)}: ${p}`);
    }
    assert.deepEqual(failures, []);
  });

  test('the scan sees the specs that exist, and the guard spec attaches its own guards', () => {
    const files = listSpecs(path.join(REPO_ROOT, 'tests', 'e2e')).map((f) => path.relative(REPO_ROOT, f).replaceAll('\\', '/'));
    assert.ok(files.includes('tests/e2e/classic/smoke.spec.js'));
    assert.ok(files.includes('tests/e2e/infra/guard.spec.js'));
  });
});

describe('the checker itself (planted sources)', () => {
  const bad = [
    ["import { test } from '@playwright/test';\ntest('x', async () => {});", /top-level test and no top-level guard/],
    ["test.describe('a', () => { test('x', async () => {}); });", /describe #1 doesn't call guard/],
    ["test.describe('a', () => { guard(); test('x', () => {}); });\ntest.describe('b', () => { test('y', () => {}); });", /describe #2 doesn't call guard/],
    ["test.describe('a', () => { guard(); test('x', () => {}); });\ntest('loose', () => {});", /top-level test and no top-level guard/],
    ["test('x', () => { /* guard() */ });", /top-level test/],
    ["test('x', () => { guard(); });", /top-level test/], // guard() inside a test is not a hook registration
    ["// guard();\ntest('x', () => {});", /top-level test/],
    ["const s = 'guard()';\ntest('x', () => {});", /top-level test/],
    ["const s = `guard() ${1}`;\ntest('x', () => {});", /top-level test/],
    ["test.describe('a', () => { const g = createGuard(); test('x', () => {}); });", /describe #1 doesn't call guard/],
    ["guard();\ntest('x', async ({ browser }) => { const c = await browser.newContext(); });", /own browser context/],
    ["guard();\ntest('x', async ({ browser }) => { const p = await browser.newPage(); });", /own browser context/],
    ["guard();\ntest('x', async () => { const b = await chromium.launch(); });", /own browser context/],
    ["guard();\ntest('x', async () => { await chromium.launchPersistentContext(dir); });", /own browser context/],
    ['', /no tests/],
  ];
  for (const [src, expected] of bad) {
    test(`flags: ${src.replaceAll('\n', ' ').slice(0, 90)}`, () => {
      const problems = checkSpec(src);
      assert.ok(problems.length >= 1, 'nothing flagged');
      assert.match(problems.join('\n'), expected);
    });
  }

  const good = [
    "guard();\ntest('x', async () => {});",
    "import { guard } from 'g';\nguard({ allow: [{ match: /a{2}/, reason: 'r' }] });\ntest('x', async () => {});\ntest.describe('d', () => { test('y', () => {}); });",
    "test.describe('a', () => { guard(); test('x', () => {}); });\ntest.describe('b', { tag: '@x' }, () => { guard({ allow: [] }); test('y', () => {}); });",
    "test.describe.serial('a', () => { guard(); test('x', () => {}); });",
    "test.describe.configure({ mode: 'serial' });\nguard();\ntest('x', () => {});",
    "guard();\ntest('x', async ({ context }) => { const p = await context.newPage(); });",
    "guard();\ntest('x', async ({ browser }) => { const g = createGuard({}); const c = await browser.newContext(); g.attach(c); });",
    "const re = /['\"]{/;\nguard();\ntest('a `quote` here', () => {});",
    'const t = `a ${ `nested ${1}` } b`;\nguard();\ntest(\'x\', () => {});',
    "// browser.newContext()\nguard();\ntest('x', () => {});",
  ];
  for (const src of good) {
    test(`passes: ${src.replaceAll('\n', ' ').slice(0, 90)}`, () => {
      assert.deepEqual(checkSpec(src), []);
    });
  }

  test('the guard spec is exempt only when it attaches its own guards', () => {
    const src = "test.describe('a', () => { const g = createGuard().attach(context); test('x', () => {}); });";
    assert.deepEqual(checkSpec(src, 'C:\\repo\\tests\\e2e\\infra\\guard.spec.js'), []);
    assert.match(checkSpec("test.describe('a', () => { test('x', () => {}); });", 'tests/e2e/infra/guard.spec.js').join(), /describe #1/);
    assert.match(checkSpec(src, 'tests/e2e/classic/other.spec.js').join(), /describe #1/);
  });

  test('mask keeps newlines and the length, and blanks strings, comments, templates and regexes', () => {
    const src = "a('x{');\n// {\n/* }\n */ b(`${c('}')} {`); d(/[{]/);";
    const m = mask(src);
    assert.equal(m.split('\n').length, src.split('\n').length);
    assert.equal(m.length, src.length);
    assert.ok(!/[{}]/.test(m), m);
  });
});
