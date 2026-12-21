// Case references (v1.1.6, item 10). The owner develops on Windows, whose folders ignore case, and deploys to a Linux image,
// whose file system does not: `img/Circle.png` loads on one and 404s on the other. Every local file the page names, in the
// HTML, in a stylesheet or in a script, must match a path in git's own list EXACTLY (never `fs.existsSync`, which a
// case-insensitive folder answers yes to). A case-only mismatch names the right spelling.
//
// When git cannot run the tests fail and name the cause; they never skip.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { before, describe, test } from 'node:test';
import { APP_PAGE, CLASSIC_DIRS, REPO_ROOT, classicPathIn } from '../helpers/paths.js';
import { caseProblems, cssUrls, htmlReferences, jsPathLiterals, localTarget, trackedFiles } from '../helpers/repo-lint.js';

const read = (repoPath) => fs.readFileSync(path.join(REPO_ROOT, repoPath), 'utf8');
/** Classic's folder `dir` as a repository path ('' for the root). */
const classicRel = (dir) => path.relative(REPO_ROOT, classicPathIn(dir)).split(path.sep).join('/');

// Since v1.3.0 the page's references run over every classic folder (CLASSIC_DIRS: the root and the snapshot v1/); the
// stylesheet test already reads every tracked .css, v1/'s included.
for (const dir of CLASSIC_DIRS) describe(`classic in ${dir}: every local reference of the page matches a tracked path exactly`, () => {
  const CLASSIC = classicRel(dir);
  let files;
  before(async () => {
    files = await trackedFiles();
  });

  /** The references of one source: [{ from, ref, target }], and the count must not be zero (a reader that finds none fails). */
  function judge(label, refs, minimum = 1) {
    assert.ok(refs.length >= minimum, `${label}: read ${refs.length} references, expected at least ${minimum}`);
    assert.deepEqual(caseProblems(refs, files), [], `${label}`);
  }

  test("index.html's local src and href", () => {
    const refs = htmlReferences(fs.readFileSync(classicPathIn(dir, 'index.html'), 'utf8'))
      .map((ref) => ({ from: 'index.html', ref, target: localTarget(ref, CLASSIC) }))
      .filter((r) => r.target !== null)
      // v1.3.9 (A12 patch): `../?v2` leaves /v1/ for the root, a folder that always exists (the same mapping as the new app's page below)
      .map((r) => (r.target === '.' || r.target === './' ? { ...r, target: '' } : r));
    assert.ok(refs.some((r) => r.target.endsWith('js/app.js')) && refs.some((r) => r.target.endsWith('css/todo.css')), 'it saw the scripts and the stylesheets');
    judge('index.html', refs, 20);
  });

  test('every url() of every tracked stylesheet, resolved from its file', () => {
    const sheets = files.filter((f) => f.endsWith('.css'));
    assert.ok(sheets.length >= 10, `${sheets.length} stylesheets`);
    const refs = [];
    for (const sheet of sheets) {
      for (const ref of cssUrls(read(sheet))) refs.push({ from: sheet, ref, target: localTarget(ref, path.posix.dirname(sheet) === '.' ? '' : path.posix.dirname(sheet)) });
    }
    judge('the stylesheets', refs.filter((r) => r.target !== null), 10);
  });

  test("every 'img/', 'css/' or 'vendor/' string literal of js/*.js", () => {
    const prefix = CLASSIC === '' ? '' : `${CLASSIC}/`;
    const scripts = files.filter((f) => f.startsWith(`${prefix}js/`) && /^js\/[^/]+\.js$/.test(f.slice(prefix.length)));
    assert.ok(scripts.length >= 8, `${scripts.length} scripts`);
    const refs = [];
    for (const script of scripts) {
      for (const ref of jsPathLiterals(read(script))) refs.push({ from: script, ref, target: localTarget(ref, CLASSIC) });
    }
    assert.ok(refs.some((r) => r.ref === 'img/placeholder.png'), 'it saw the placeholder image');
    judge('js/*.js', refs, 2);
  });
});

// v1.3.1: the new app's page; since the switch-over (v1.3.9) the root index.html (APP_PAGE), which is not one of CLASSIC_DIRS.
describe("index.html (the new app's page): every local reference of the page matches a tracked path exactly (v1.3.1)", () => {
  test("the page's local src and href (src/boot/classic.js included)", async () => {
    const files = await trackedFiles();
    const refs = htmlReferences(fs.readFileSync(path.join(REPO_ROOT, APP_PAGE), 'utf8'))
      .map((ref) => ({ from: APP_PAGE, ref, target: localTarget(ref, '') }))
      .filter((r) => r.target !== null)
      .map((r) => (r.target === '.' || r.target === './' ? { ...r, target: '' } : r));
    assert.ok(refs.some((r) => r.target === 'src/main.js') && refs.some((r) => r.target === 'src/boot/classic.js') && refs.some((r) => r.target === 'styles/preview.css'), 'it saw the scripts and the stylesheet');
    assert.ok(refs.length >= 6, `read ${refs.length} references`);
    assert.deepEqual(caseProblems(refs, files), []);
  });
});

describe('the readers and the verdict, on planted input', () => {
  const files = ['index.html', 'css/todo.css', 'img/Circle.png', 'img/1920.png', 'js/app.js', 'vendor/fonts/2026-12-05/fonts.css', 'vendor/@fontsource/inter/5.3.0/files/inter-latin-400-normal.woff2'];

  test('htmlReferences: src and href in tags only, single or double quotes, comments ignored', () => {
    const html = `<!-- <script src="js/commented.js"></script> -->
      <link rel="icon" href='img/favicon.ico'><script src="js/app.js?v=1.1"></script><a href="https://example.test/x">x</a>
      <p>src="js/not-a-tag.js"</p><img SRC="img/1920.png">`;
    assert.deepEqual(htmlReferences(html), ['img/favicon.ico', 'js/app.js?v=1.1', 'https://example.test/x', 'img/1920.png']);
  });

  test('localTarget: query and hash dropped, relative to the file, a non-local URL is null', () => {
    assert.equal(localTarget('js/app.js?v=1.1', ''), 'js/app.js');
    assert.equal(localTarget('../../@fontsource/inter/5.3.0/files/a.woff2', 'vendor/fonts/2026-12-05'), 'vendor/@fontsource/inter/5.3.0/files/a.woff2');
    assert.equal(localTarget('/img/1920.png', 'css'), 'img/1920.png');
    assert.equal(localTarget('../img/x.png#frag', 'css'), 'img/x.png');
    for (const external of ['https://example.test/a.css', 'data:image/png;base64,AAAA', '//example.test/a.js', '#top', 'mailto:a@example.test', 'blob:x', '']) {
      assert.equal(localTarget(external, ''), null, external);
    }
  });

  test('cssUrls: quoted and bare forms, comments ignored', () => {
    const css = `/* url(img/old.png) */ a{background:url("../img/1920.png")} b{src:url( '../img/Circle.png' )} c{src:url(data:image/svg+xml;base64,AA==)} d{src:url(../x.woff2) format('woff2')}`;
    assert.deepEqual(cssUrls(css), ['../img/1920.png', '../img/Circle.png', 'data:image/svg+xml;base64,AA==', '../x.woff2']);
  });

  test("jsPathLiterals: img/, css/ and vendor/ literals; a template with a substitution and other strings are left out", () => {
    const js = "const a = 'img/circle.png'; const b = \"vendor/x/y.js\"; const c = `css/${name}.css`; const d = 'doc/img/x.png'; const e = `img/plain.png`;";
    assert.deepEqual(jsPathLiterals(js), ['img/circle.png', 'vendor/x/y.js', 'img/plain.png']);
  });

  test('caseProblems: an exact path passes; a case-only mismatch names the right spelling; a missing file says so', () => {
    const refs = [
      { from: 'index.html', ref: 'css/todo.css?v=1', target: 'css/todo.css' },
      { from: 'js/particles.js', ref: 'img/circle.png', target: 'img/circle.png' },
      { from: 'css/todo.css', ref: '../img/1920.PNG', target: 'img/1920.PNG' },
      { from: 'index.html', ref: 'js/missing.js', target: 'js/missing.js' },
      { from: 'index.html', ref: 'Css/todo.css', target: 'Css/todo.css' },
    ];
    assert.deepEqual(caseProblems(refs, files), [
      { from: 'js/particles.js', ref: 'img/circle.png', problem: 'case differs from the tracked path (git has img/Circle.png)', fix: 'img/Circle.png' },
      { from: 'css/todo.css', ref: '../img/1920.PNG', problem: 'case differs from the tracked path (git has img/1920.png)', fix: 'img/1920.png' },
      { from: 'index.html', ref: 'js/missing.js', problem: 'no tracked file has this path' },
      { from: 'index.html', ref: 'Css/todo.css', problem: 'case differs from the tracked path (git has css/todo.css)', fix: 'css/todo.css' },
    ]);
  });

  test('caseProblems: a folder reference needs a tracked file under it, with the same case', () => {
    const refs = [
      { from: 'a.js', ref: 'img/', target: 'img/' },
      { from: 'a.js', ref: 'IMG/', target: 'IMG/' },
      { from: 'a.js', ref: 'nope/', target: 'nope/' },
    ];
    const problems = caseProblems(refs, files);
    assert.deepEqual(problems.map((p) => [p.ref, p.fix ?? null]), [['IMG/', 'img/'], ['nope/', null]]);
  });
});
