// Classic's index.html under the CSP (v1.1.1, items 2 and 3):
//   - no inline event handler (` on<event>=` attribute) and no script or stylesheet URL with a scheme or `//`;
//   - every local script and stylesheet URL carries `?v=<major>.<minor>` of classic's VERSION (roadmap §4.4, Prevention).
// The scanners run on in-memory sources too (a planted onclick, a planted CDN URL, a missing or stale query), so they
// can't silently pass everything. index.html is read through paths.js, VERSION through classic-version.js.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { classicVersion } from '../helpers/classic-version.js';
import { classicPath } from '../helpers/paths.js';

/** Every tag of the document, with its attributes: [{ name, attrs: { href: '…' }, text }]. */
function tags(html) {
  const out = [];
  for (const m of html.matchAll(/<([a-zA-Z][\w-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*\/?>/g)) {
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

const hasScheme = (url) => /^\s*[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url) || url.trim().startsWith('//');

/** Problems of rule 1: inline event handlers, and script/stylesheet URLs that leave the origin. */
export function findLocalOnlyProblems(html) {
  const problems = [];
  for (const t of tags(html)) {
    for (const name of Object.keys(t.attrs)) {
      if (/^on[a-z]+$/.test(name)) problems.push(`<${t.name}> has the inline handler ${name}=`);
    }
  }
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

const html = fs.readFileSync(classicPath('index.html'), 'utf8');

describe("classic's index.html loads only local files, with no inline handler", () => {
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
  });
});

describe("every local script and stylesheet URL in classic's index.html carries ?v=<major>.<minor> of VERSION", () => {
  test('all of them do, and the query matches js/globals.js', () => {
    const v = classicVersion();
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
    // The same page against a bumped VERSION fails, which is what v1.1.6 must update.
    assert.ok(findVersionQueryProblems(html, { major: 1, minor: 1, ver: 1.1 }).length >= 20);
  });
});
