// Every e2e test that opens the preview page runs under the isolation fixture (v1.3.1, item 18; roadmap section 4.10 "Enforced isolation").
// A scan of every .js file under tests/e2e/ and tests/helpers/, comments blanked (tests/helpers/js-code.js):
//   (a) outside a *.spec.js, PREVIEW_URL appears only in tests/helpers/urls.js (its definition) and tests/helpers/isolation.js: a helper
//       that opens the preview takes the URL from its caller, so the spec that passes it names PREVIEW_URL and falls under (b);
//   (b) every spec that names PREVIEW_URL imports `test` from the isolation fixture (a path ending in helpers/isolation.js), never `test` from
//       '@playwright/test', and calls `isolation.begin(`;
//   (c) such a spec has none of newContext(, launchPersistentContext(, browser.newPage( (a page in a context the fixture doesn't watch),
//       connectOverCDP(, chromium.launch, firefox.launch, webkit.launch, and no import of rawchrome.js (its raw DevTools pages are outside
//       the fixture).
// Each rule also runs on planted sources, so it can fail.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed): dropping the import check (the planted
// @playwright/test spec passes); dropping rule (a) (the planted openPreview helper passes).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { stripComments } from '../helpers/js-code.js';
import { REPO_ROOT } from '../helpers/paths.js';

const URLS = 'tests/helpers/urls.js';
const ISOLATION = 'tests/helpers/isolation.js';
const NAMES_PREVIEW = /\bPREVIEW_URL\b/;
const FORBIDDEN = [
  ['newContext(', /\bnewContext\s*\(/],
  ['launchPersistentContext(', /\blaunchPersistentContext\s*\(/],
  ['browser.newPage(', /\bbrowser\s*\.\s*newPage\s*\(/],
  ['connectOverCDP(', /\bconnectOverCDP\s*\(/],
  ['chromium.launch', /\bchromium\s*\.\s*launch/],
  ['firefox.launch', /\bfirefox\s*\.\s*launch/],
  ['webkit.launch', /\bwebkit\s*\.\s*launch/],
];

/** The import specifiers of a source, with the import clause: [{ clause, from }]. */
function imports(code) {
  const out = [];
  for (const m of code.matchAll(/\bimport\s+([^'"`;]*?)\s*from\s*(['"])([^'"]+)\2/g)) out.push({ clause: m[1], from: m[3] });
  for (const m of code.matchAll(/\bimport\s*(['"])([^'"]+)\1/g)) out.push({ clause: '', from: m[2] });
  for (const m of code.matchAll(/\brequire\s*\(\s*(['"])([^'"]+)\1\s*\)/g)) out.push({ clause: '', from: m[2] });
  return out;
}

/** Does an import clause bring the name `test` in (`{ test }`, `{ test as t }`, `{ expect, test }`)? */
const bringsTest = (clause) => /\{[^}]*\btest\b[^}]*\}/.test(clause) || /^\s*\*\s+as\s+\w+/.test(clause);

/** [{ file, rule }] for a set of sources { 'tests/...js': text }. */
function judge(sources) {
  const problems = [];
  for (const [file, text] of Object.entries(sources)) {
    const code = stripComments(text);
    if (!NAMES_PREVIEW.test(code)) continue;
    const isSpec = /\.spec\.js$/.test(file);
    if (!isSpec) {
      if (file !== URLS && file !== ISOLATION) problems.push({ file, rule: 'a: PREVIEW_URL outside a spec, urls.js and isolation.js' });
      continue;
    }
    const imps = imports(code);
    if (imps.some((i) => i.from === '@playwright/test' && bringsTest(i.clause))) problems.push({ file, rule: 'b: test imported from @playwright/test' });
    if (!imps.some((i) => /(?:^|\/)helpers\/isolation\.js$/.test(i.from) && bringsTest(i.clause))) problems.push({ file, rule: 'b: no test import from the isolation fixture' });
    if (!/\bisolation\s*\.\s*begin\s*\(/.test(code)) problems.push({ file, rule: 'b: no isolation.begin(' });
    for (const [name, re] of FORBIDDEN) if (re.test(code)) problems.push({ file, rule: `c: ${name}` });
    if (imps.some((i) => /(?:^|\/)rawchrome\.js$/.test(i.from))) problems.push({ file, rule: 'c: rawchrome.js' });
  }
  return problems;
}

function readTree() {
  const out = {};
  for (const dir of ['tests/e2e', 'tests/helpers']) {
    const walk = (d) => {
      for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.js')) out[path.relative(REPO_ROOT, full).split(path.sep).join('/')] = fs.readFileSync(full, 'utf8');
      }
    };
    walk(path.join(REPO_ROOT, dir));
  }
  return out;
}

const GOOD_SPEC = `import { test, expect } from '../../helpers/isolation.js';
import { PREVIEW_URL } from '../../helpers/urls.js';
test('x', async ({ page, context, isolation }) => {
  await isolation.begin(page);
  const p = await context.newPage();
  await p.goto(PREVIEW_URL);
});
`;
const spec = (over) => ({ 'tests/e2e/app/a.spec.js': over });
const rules = (sources) => judge(sources).map((p) => p.rule);

describe('every spec that opens the preview runs under the isolation fixture', () => {
  test('on the repository: no problem', () => {
    const tree = readTree();
    assert.ok(tree[URLS] && tree[ISOLATION], 'the scan reads the two helper files');
    assert.deepEqual(judge(tree), []);
  });

  test('a spec that follows every rule passes, and so does a helper that takes the URL as a parameter without a default', () => {
    assert.deepEqual(judge(spec(GOOD_SPEC)), []);
    assert.deepEqual(judge({
      ...spec(GOOD_SPEC),
      'tests/e2e/app/support.js': 'export async function openPreview(page, url) { await page.goto(url); }\n',
    }), []);
    assert.deepEqual(judge(spec(GOOD_SPEC.replace("import { test, expect }", "import { expect, test }"))), []);
    assert.deepEqual(judge(spec('// PREVIEW_URL is named in a comment only, so nothing here is judged\nimport { test } from "@playwright/test";\n')), []);
  });

  test('rule b: a spec that imports test from @playwright/test beside PREVIEW_URL fails (also aliased, and a namespace import)', () => {
    assert.deepEqual(rules(spec(GOOD_SPEC.replace("from '../../helpers/isolation.js'", "from '@playwright/test'"))),
      ['b: test imported from @playwright/test', 'b: no test import from the isolation fixture']);
    assert.ok(rules(spec(`import { test as base } from '@playwright/test';\n${GOOD_SPEC}`)).includes('b: test imported from @playwright/test'));
    assert.ok(rules(spec(`import * as pw from '@playwright/test';\n${GOOD_SPEC}`)).includes('b: test imported from @playwright/test'));
    // expect from @playwright/test is fine
    assert.deepEqual(rules(spec(`import { expect as pe } from '@playwright/test';\n${GOOD_SPEC}`)), []);
  });

  test('rule b: a spec without isolation.begin( fails', () => {
    assert.deepEqual(rules(spec(GOOD_SPEC.replace('await isolation.begin(page);', ''))), ['b: no isolation.begin(']);
  });

  test('rule c: newContext(, launchPersistentContext(, browser.newPage(, connectOverCDP(, the three launches and rawchrome.js fail', () => {
    const add = (line) => spec(GOOD_SPEC.replace('const p =', `${line}\n  const p =`));
    assert.deepEqual(rules(add('const c2 = await browser.newContext();')), ['c: newContext(']);
    assert.deepEqual(rules(add('const c2 = await chromium.launchPersistentContext(dir);')), ['c: launchPersistentContext(', 'c: chromium.launch']);
    assert.deepEqual(rules(add('const q = await browser.newPage();')), ['c: browser.newPage(']);
    assert.deepEqual(rules(add('const b = await chromium.connectOverCDP(url);')), ['c: connectOverCDP(']);
    assert.deepEqual(rules(add('const b = await chromium.launch();')), ['c: chromium.launch']);
    assert.deepEqual(rules(add('const b = await firefox.launch();')), ['c: firefox.launch']);
    assert.deepEqual(rules(add('const b = await webkit.launch();')), ['c: webkit.launch']);
    assert.deepEqual(rules(spec(`import { rawPage } from '../../helpers/rawchrome.js';\n${GOOD_SPEC}`)), ['c: rawchrome.js']);
    // context.newPage( is the one way to get a page
    assert.deepEqual(rules(add('const q = await context.newPage();')), []);
  });

  test('rule a: a helper that names PREVIEW_URL (a default parameter) fails, the helper files urls.js and isolation.js do not', () => {
    const helper = "import { PREVIEW_URL } from '../../helpers/urls.js';\nexport async function openPreview(page, url = PREVIEW_URL) { await page.goto(url); }\n";
    assert.deepEqual(rules({ ...spec(GOOD_SPEC), 'tests/e2e/app/support.js': helper }), ['a: PREVIEW_URL outside a spec, urls.js and isolation.js']);
    assert.deepEqual(judge({ [URLS]: "export const PREVIEW_URL = '/next.html';", [ISOLATION]: 'const u = PREVIEW_URL;' }), []);
  });
});
