// The WebGL rule of the new app's e2e specs (v1.3.4, brief item 10): every spec of tests/e2e/app/ but the four that are about the particle field
// (or must run with it) holds a file-level `test.beforeEach(async ({ context }) => { await noWebGL(context); })`.
//
// Why a rule and not a habit: fake clocks step a running field once per frame of fake time (Playwright's `page.clock` fakes
// `requestAnimationFrame`, so a `runFor` of 20 minutes steps 75,000 software-WebGL frames), and a spec that opens two or three pages made
// software WebGL ten times slower in classic's own specs. Every test of such a spec also proves, through guard(), that a page without WebGL
// logs and throws nothing (roadmap section 5).
//
// The four that keep WebGL: `particles.spec.js` (the field), `settings.spec.js` (S3 drives the enabled particle controls; S4's second page is
// `noWebGL(other)`), `no-movement.spec.js` (the canvas must move nothing) and `matrix.spec.js` (the static field is in the PNGs).
// A later app spec that runs a fake clock forward or opens several pages is not in the list: it gets the `beforeEach`.
//
// Each rule is a function of in-memory texts, run on the real folder and on planted texts, so the judge can fail.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { stripComments } from '../helpers/js-code.js';

const APP_DIR = fileURLToPath(new URL('../e2e/app/', import.meta.url));

/** The specs that keep WebGL. */
const KEEPS_WEBGL = ['particles.spec.js', 'settings.spec.js', 'no-movement.spec.js', 'matrix.spec.js'];
/** Listed names that may be missing from the folder: none. A listed file that does not exist fails (the planted case below passes its own list). */
const NOT_BUILT_YET = [];

const REASON = 'a fake clock steps a running particle field once per frame (and software WebGL makes a multi-page spec ten times slower): '
  + 'add `test.beforeEach(async ({ context }) => { await noWebGL(context); });` (noWebGL from ./support.js), or, for a spec about the field, list it in KEEPS_WEBGL';

/** The problems of one spec's text, as strings. */
function specProblems(name, text) {
  const code = stripComments(text);
  const out = [];
  const hook = /^test\.beforeEach\(\s*async\s*\(\s*\{[^}]*\bcontext\b[^}]*\}\s*\)\s*=>\s*\{([\s\S]*?)^\}\);/m.exec(code);
  if (hook === null) out.push(`${name} has no file-level test.beforeEach(async ({ context }) => { ... })`);
  else if (!/\bawait\s+noWebGL\(\s*context\s*\)\s*;/.test(hook[1])) out.push(`${name}'s file-level beforeEach does not await noWebGL(context)`);
  if (!/\bimport\s*\{[^}]*\bnoWebGL\b[^}]*\}\s*from\s*'[^']+'/.test(code)) out.push(`${name} does not import noWebGL`);
  return out;
}

/** The problems of a folder: `{ 'x.spec.js': text }` and the lists. Names in `keeps` are not judged, and each must exist unless it is in `missingOk`. */
function folderProblems(files, keeps, missingOk) {
  const out = [];
  for (const name of keeps) {
    if (!(name in files) && !missingOk.includes(name)) out.push(`${name} is listed as keeping WebGL but does not exist`);
  }
  for (const [name, text] of Object.entries(files)) {
    if (keeps.includes(name)) continue;
    out.push(...specProblems(name, text));
  }
  return out;
}

function readFolder(dir = APP_DIR) {
  const out = {};
  for (const name of fs.readdirSync(dir)) if (name.endsWith('.spec.js')) out[name] = fs.readFileSync(path.join(dir, name), 'utf8');
  return out;
}

const GOOD = `import { test, expect } from '@playwright/test';
import { noWebGL, waitBooted } from './support.js';

// a comment
test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

test('x', async () => {});
`;

describe('the app specs run without WebGL unless they are about the field', () => {
  test('every spec of tests/e2e/app/ but the four has the file-level beforeEach, and the four that keep WebGL exist', () => {
    const files = readFolder();
    assert.deepEqual(folderProblems(files, KEEPS_WEBGL, NOT_BUILT_YET), [], REASON);
  });

  // Changes on purpose at the switch-over (v1.3.9, item 19): the five preview specs (preview, shell-preview, themes-preview, list-preview and the two others) retired, so the
  // specs of the briefs that remain are judged.
  test('the rule is not vacuous: the specs of the briefs that remain are in the folder and are judged', () => {
    const files = readFolder();
    const judged = Object.keys(files).filter((n) => !KEEPS_WEBGL.includes(n)).sort();
    for (const n of ['components', 'firstload', 'real', 'shell', 'themes', 'list', 'list-files', 'list-inline', 'list-tabs']) {
      assert.ok(judged.includes(`${n}.spec.js`), n); // v1.3.6 adds the list specs
    }
    for (const n of ['preview', 'shell-preview', 'themes-preview', 'list-preview', 'data-preview', 'task-preview']) assert.ok(!(`${n}.spec.js` in files), `${n} retired`);
  });

  test('the four that keep WebGL: those that exist are in the folder, and none of them is a stale name', () => {
    const files = readFolder();
    for (const n of KEEPS_WEBGL) if (!NOT_BUILT_YET.includes(n)) assert.ok(n in files, n);
    for (const n of NOT_BUILT_YET) assert.ok(KEEPS_WEBGL.includes(n), `${n} is also in KEEPS_WEBGL`);
  });

  test('planted: a good spec passes', () => {
    assert.deepEqual(specProblems('a.spec.js', GOOD), []);
  });

  test('planted: a spec without the call fails, and so do a beforeEach in a describe, a commented call and a call on another name', () => {
    const noCall = GOOD.replace('  await noWebGL(context);\n', '');
    assert.ok(specProblems('a.spec.js', noCall).some((p) => /does not await noWebGL/.test(p)));
    const noHook = GOOD.replace(/test\.beforeEach[\s\S]*?\}\);\n/, '');
    assert.ok(specProblems('a.spec.js', noHook).some((p) => /no file-level test\.beforeEach/.test(p)));
    const nested = GOOD.replace('test.beforeEach(', "test.describe('d', () => {\n  test.beforeEach(").replace('  await noWebGL(context);\n});', '  await noWebGL(context);\n  });\n});');
    assert.ok(specProblems('a.spec.js', nested).some((p) => /no file-level test\.beforeEach/.test(p)), 'an indented beforeEach is not file-level');
    const commented = GOOD.replace('  await noWebGL(context);', '  // await noWebGL(context);');
    assert.ok(specProblems('a.spec.js', commented).some((p) => /does not await noWebGL/.test(p)));
    const page = GOOD.replace('({ context })', '({ page })').replace('noWebGL(context)', 'noWebGL(page)');
    assert.ok(specProblems('a.spec.js', page).length > 0);
    const noImport = GOOD.replace('import { noWebGL, waitBooted }', 'import { waitBooted }');
    assert.ok(specProblems('a.spec.js', noImport).some((p) => /does not import noWebGL/.test(p)));
  });

  test('planted: a folder with a spec that lacks the call fails, naming it; a listed file that does not exist fails unless the list given says it may be missing', () => {
    const bad = GOOD.replace('  await noWebGL(context);\n', '');
    const problems = folderProblems({ 'good.spec.js': GOOD, 'bad.spec.js': bad, 'particles.spec.js': 'test("x", () => {});' }, ['particles.spec.js'], []);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /^bad\.spec\.js/);
    assert.deepEqual(folderProblems({ 'good.spec.js': GOOD }, ['particles.spec.js'], []), ['particles.spec.js is listed as keeping WebGL but does not exist']);
    assert.deepEqual(folderProblems({ 'good.spec.js': GOOD }, ['particles.spec.js'], ['particles.spec.js']), []);
  });

  test('the failure message gives the reason', () => {
    assert.match(REASON, /fake clock steps a running particle field once per frame/);
  });
});
