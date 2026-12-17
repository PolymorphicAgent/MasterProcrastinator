// Classic's index.html under the CSP (v1.1.1, items 2 and 3):
//   - no inline event handler (` on<event>=` attribute) and no script or stylesheet URL with a scheme or `//`;
//   - every local script and stylesheet URL carries `?v=<major>.<minor>` of classic's VERSION (roadmap §4.4, Prevention).
// The scanners run on in-memory sources too (a planted onclick, a planted CDN URL, a missing or stale query), so they
// can't silently pass everything. index.html is read through paths.js, VERSION through classic-version.js. Since v1.3.0 the
// page rules run over every classic folder (CLASSIC_DIRS: the root and the snapshot v1/), each against that folder's VERSION.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { classicVersion } from '../helpers/classic-version.js';
import { CLASSIC_DIRS, classicPathIn } from '../helpers/paths.js';

/**
 * Every tag of the document, with its attributes: [{ name, attrs: { href: '…' } }]. As in HTML, `/` between attributes is
 * whitespace (`<button/onclick=x()>`) and a quoted value needs no space after it. `untokenised()` counts the tags this
 * can't read, so a tag that slips through is a failure, never silence.
 */
function tags(html) {
  const out = [];
  for (const m of html.matchAll(/<([a-zA-Z][\w-]*)((?:(?:[\s/]+|(?<=["']))[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)[\s/]*>/g)) {
    const attrs = {};
    for (const a of m[2].matchAll(/([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
      attrs[a[1].toLowerCase()] = a[2] ?? a[3] ?? a[4] ?? '';
    }
    out.push({ name: m[1].toLowerCase(), attrs });
  }
  return out;
}

/** The URL of every script (`src`) and stylesheet (`<link rel=stylesheet href>`). */
function codeUrls(html) {
  const urls = [];
  for (const t of tags(html)) {
    if (t.name === 'script' && 'src' in t.attrs) urls.push({ tag: 'script', url: t.attrs.src });
    if (t.name === 'link' && /(^|\s)stylesheet(\s|$)/i.test(t.attrs.rel ?? '') && 'href' in t.attrs) urls.push({ tag: 'stylesheet', url: t.attrs.href });
  }
  return urls;
}

/** Tag openings (`<` and a letter) in the raw text minus the tags `tags()` parsed: 0 unless a tag is too odd to tokenise. */
const untokenised = (html) => (html.match(/<[a-zA-Z]/g) ?? []).length - tags(html).length;

/** Whether a URL has a scheme or starts with `//`, read as a browser does: leading and trailing C0 controls and spaces dropped, tabs and newlines deleted, `\` turned into `/`. */
function hasScheme(url) {
  const u = url.replace(/^[\u0000- ]+|[\u0000- ]+$/g, '').replace(/[\t\n\r]/g, '').replace(/\\/g, '/');
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(u) || u.startsWith('//');
}

/** Problems of rule 1: inline event handlers, and script/stylesheet URLs that leave the origin. */
export function findLocalOnlyProblems(html) {
  const problems = [];
  let tagsWithHandler = 0;
  for (const t of tags(html)) {
    const handlers = Object.keys(t.attrs).filter((name) => /^on[a-z]+$/.test(name));
    for (const name of handlers) problems.push(`<${t.name}> has the inline handler ${name}=`);
    if (handlers.length) tagsWithHandler++;
  }
  // A second pass over the raw text, which doesn't parse: a handler after whitespace, `/`, a quote or a backtick inside a tag.
  // It finds one per tag, so it only adds a problem when it finds more tags than the parse above reported.
  const rawHandlers = [...html.matchAll(/<[a-zA-Z][^>]*[\s/"'`]on[a-z]+\s*=/g)];
  if (rawHandlers.length > tagsWithHandler) {
    problems.push(`${rawHandlers.length - tagsWithHandler} tag(s) have an inline handler the tag parse did not see, e.g. ${rawHandlers[0][0].slice(0, 60)}`);
  }
  // A tag the scanner can't tokenise could hide anything.
  if (untokenised(html) !== 0) problems.push(`${untokenised(html)} tag opening(s) could not be tokenised`);
  // An inline <script> body is code under the CSP too.
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (!/\bsrc\s*=/.test(m[1]) && m[2].trim() !== '') problems.push('an inline <script> with code');
  }
  for (const { tag, url } of codeUrls(html)) {
    if (hasScheme(url)) problems.push(`${tag} URL leaves the origin: ${url}`);
  }
  // Any other <link href>, <img src>, <iframe src>... must stay local too.
  for (const t of tags(html)) {
    for (const key of ['href', 'src']) {
      if (t.name !== 'a' && key in t.attrs && hasScheme(t.attrs[key]) && !/^(data|blob):/.test(t.attrs[key])) {
        problems.push(`<${t.name} ${key}> leaves the origin: ${t.attrs[key]}`);
      }
    }
  }
  return problems;
}

/** Problems of rule 2: a local script or stylesheet URL without `?v=<major>.<minor>` (exactly that query). */
export function findVersionQueryProblems(html, version) {
  const want = `v=${version.major}.${version.minor}`;
  const problems = [];
  for (const { tag, url } of codeUrls(html)) {
    if (hasScheme(url)) continue; // rule 1's problem
    const q = url.indexOf('?');
    const query = q === -1 ? '' : url.slice(q + 1).split('#')[0];
    if (query !== want) problems.push(`${tag} ${url}: expected the query ?${want}`);
  }
  return problems;
}

/** A `<form>` opened while another form is open (the HTML parser drops it: B1). Returns the ids (or the position) of the nested ones. */
export function findNestedForms(source) {
  const nested = [];
  let depth = 0;
  for (const m of source.matchAll(/<(\/?)form\b([^>]*)>/gi)) {
    if (m[1]) { depth = Math.max(0, depth - 1); continue; }
    if (depth > 0) nested.push(/\bid\s*=\s*"([^"]*)"/.exec(m[2])?.[1] ?? `at ${m.index}`);
    depth++;
  }
  return nested;
}

/** The `<button>` tags of the part of `source` between `<dialog id="<id>">` and its `</dialog>` that have no `type="button"` (B11). */
export function untypedButtonsIn(source, id) {
  const start = source.search(new RegExp(`<dialog\\b[^>]*\\bid\\s*=\\s*"${id}"`));
  if (start < 0) return [`no <dialog id="${id}">`];
  const end = source.indexOf('</dialog>', start);
  return tags(source.slice(start, end)).filter((t) => t.name === 'button' && t.attrs.type !== 'button').map((t) => t.attrs.id ?? '(no id)');
}

for (const dir of CLASSIC_DIRS) {
  const html = fs.readFileSync(classicPathIn(dir, 'index.html'), 'utf8');


  describe(`classic in ${dir}: classic's index.html loads only local files, with no inline handler`, () => {
    test('no inline event handler, no inline script code, no script or stylesheet URL with a scheme or //', () => {
      assert.deepEqual(findLocalOnlyProblems(html), []);
    });

    test('the scanner can fail: it finds a planted handler, inline script, CDN script and CDN stylesheet', () => {
      assert.ok(codeUrls(html).length >= 20, 'the page has its scripts and stylesheets');
      assert.deepEqual(findLocalOnlyProblems('<body onload="onPageLoad()">'), ['<body> has the inline handler onload=']);
      assert.deepEqual(findLocalOnlyProblems('<button type="button" onclick = \'x()\'>'), ['<button> has the inline handler onclick=']);
      assert.deepEqual(findLocalOnlyProblems('<script>alert(1)</script>'), ['an inline <script> with code']);
      assert.equal(findLocalOnlyProblems('<script src="https://cdn.jsdelivr.net/npm/three@0.149.0/build/three.min.js"></script>').length, 2);
      assert.equal(findLocalOnlyProblems('<script src="//cdn.example/x.js"></script>').length, 2);
      assert.equal(findLocalOnlyProblems('<link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet">').length, 2);
      assert.equal(findLocalOnlyProblems('<link rel="stylesheet" href="HTTP://x/y.css">').length, 2);
      assert.deepEqual(findLocalOnlyProblems('<script src="js/a.js?v=1.0"></script><link rel="stylesheet" href="css/a.css?v=1.0"/><a href="https://polimorph.dev">x</a>'), []);
      // HTML reads `/` as whitespace between attributes and needs none after a quoted value; a browser reads `\` as `/` and
      // ignores tabs and newlines inside a URL.
      assert.deepEqual(findLocalOnlyProblems('<button/onclick="x()">'), ['<button> has the inline handler onclick=']);
      assert.deepEqual(findLocalOnlyProblems('<body/onload=x()>'), ['<body> has the inline handler onload=']);
      assert.deepEqual(findLocalOnlyProblems('<img/onerror=alert(1)>'), ['<img> has the inline handler onerror=']);
      assert.deepEqual(findLocalOnlyProblems('<img src="a.png"onerror="x()">'), ['<img> has the inline handler onerror=']);
      assert.equal(findLocalOnlyProblems('<script async/src="//cdn.example/x.js"></script>').length, 2);
      assert.equal(findLocalOnlyProblems('<script src="\\\\cdn.example/x.js?v=1.0"></script>').length, 2);
      assert.equal(findLocalOnlyProblems('<script src="/\t/cdn.example/x.js?v=1.0"></script>').length, 2);
      assert.equal(findLocalOnlyProblems('<script src="ja\nva\tscript:x"></script>').length, 2);
      assert.equal(findLocalOnlyProblems('<link rel="stylesheet" href="\\/cdn.example/x.css">').length, 2);
      // Rule 2 leaves those URLs to rule 1.
      assert.deepEqual(findVersionQueryProblems('<script src="\\\\cdn.example/x.js?v=1.0"></script><script src="/\t/cdn.example/x.js?v=1.0"></script>', { major: 1, minor: 1 }), []);
    });

    test("the raw-text passes find what the tag parse can't: a handler it misses and a tag it can't read", () => {
      // An attribute name that starts with a quote is parsed as a name, not as a handler; the raw pass still sees `"onclick=`.
      const odd = findLocalOnlyProblems('<div "onclick=x()">');
      assert.equal(odd.length, 1);
      assert.match(odd[0], /1 tag\(s\) have an inline handler the tag parse did not see/);
      // Two openings, one tag parsed (the second `<b` is read as an attribute name of the first).
      assert.equal(untokenised('<a href="x" <b onclick=x()>'), 1);
      assert.ok(findLocalOnlyProblems('<a href="x" <b onclick=x()>').some((p) => /could not be tokenised/.test(p)));
      // An unterminated tag counts too, and every tag of the real page is parsed.
      assert.equal(untokenised('<div class="a'), 1);
      assert.equal(untokenised(html), 0);
    });
  });

  describe(`classic in ${dir}: every local script and stylesheet URL in classic's index.html carries ?v=<major>.<minor> of VERSION`, () => {
    test('all of them do, and the query matches js/globals.js', () => {
      const v = classicVersion(dir);
      assert.deepEqual(findVersionQueryProblems(html, v), []);
      // The vendored libraries and the fonts stylesheet are included: the rule has no exception.
      const urls = codeUrls(html).map((c) => c.url);
      for (const part of ['vendor/three/', 'vendor/marked/', 'vendor/fonts/', 'js/globals.js', 'css/styles.css']) {
        assert.ok(urls.some((u) => u.includes(part) && u.endsWith(`?v=${v.major}.${v.minor}`)), `${part} is loaded with the query`);
      }
    });

    test('the scanner can fail: a missing query, a stale version and a wrong query are found', () => {
      const v = { major: 1, minor: 1, ver: 1.1 };
      assert.equal(findVersionQueryProblems('<script src="js/a.js"></script>', v).length, 1);
      assert.equal(findVersionQueryProblems('<script src="js/a.js?v=1.0"></script>', v).length, 1);
      assert.equal(findVersionQueryProblems('<link rel="stylesheet" href="css/a.css?x=1"/>', v).length, 1);
      assert.equal(findVersionQueryProblems('<link rel="stylesheet" href="css/a.css?v=1.1&x=1"/>', v).length, 1);
      assert.deepEqual(findVersionQueryProblems('<script src="js/a.js?v=1.1"></script><link rel="icon" href="img/favicon.ico"/>', v), []);
      // The same page against a bumped VERSION fails, which a release must update (changes on purpose in v1.1.6: it passes at 1.1, so the bump is 1.2).
      assert.ok(findVersionQueryProblems(html, { major: 1, minor: 2, ver: 1.2 }).length >= 20);
    });
  });

  describe(`classic in ${dir}: classic's forms (v1.1.4, B1)`, () => {
    test('no <form> sits inside another <form>, and the theme editor is a div', () => {
      assert.deepEqual(findNestedForms(html), []);
      assert.equal(tags(html).find((t) => t.attrs.id === 'theme-editor')?.name, 'div');
    });

    test('the scanner can fail: it finds a planted nested form', () => {
      assert.deepEqual(findNestedForms('<form id="a"><div><form id="theme-editor" autocomplete="off"></form></div></form>'), ['theme-editor']);
      assert.deepEqual(findNestedForms('<form id="a"></form><form id="b"></form>'), []);
    });
  });

  describe(`classic in ${dir}: classic's Settings buttons (v1.1.4, B11)`, () => {
    test('every <button> in the settings dialog has type="button"', () => {
      assert.deepEqual(untypedButtonsIn(html, 'settingsModal'), []);
      assert.ok(tags(html.slice(html.indexOf('id="settingsModal"'), html.indexOf('id="itemDialog"'))).filter((t) => t.name === 'button').length >= 8, 'the scan sees the settings buttons');
    });

    test('the scanner can fail: a button with no type, or with another type, is found', () => {
      assert.deepEqual(untypedButtonsIn('<dialog id="settingsModal"><button id="a">x</button><button type="button" id="b"></button><button type="submit" id="c"></button></dialog>', 'settingsModal'), ['a', 'c']);
      assert.deepEqual(untypedButtonsIn('<dialog id="other"></dialog>', 'settingsModal'), ['no <dialog id="settingsModal">']);
    });

    test('js/themeSystem.js gives every button it creates type = \'button\' (the custom tile\'s cross is inside the settings form)', () => {
      const code = fs.readFileSync(classicPathIn(dir, 'js', 'themeSystem.js'), 'utf8');
      const created = [...code.matchAll(/(?:const|let|var)\s+(\w+)\s*=\s*document\.createElement\(\s*['"]button['"]\s*\)/g)].map((m) => m[1]);
      assert.ok(created.length >= 1, 'it creates the tile\'s cross');
      assert.equal((code.match(/createElement\(\s*['"]button['"]/g) ?? []).length, created.length, 'every createElement(\'button\') is assigned to a name');
      for (const name of created) assert.match(code, new RegExp(`\\b${name}\\.type\\s*=\\s*['"]button['"]`), `${name}.type = 'button'`);
    });
  });
}
