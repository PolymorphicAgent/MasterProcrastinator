// Every local URL of classic is relative to its page (v1.1.4, B17; widened in v1.3.0): ABOUT.md and the version notes are
// fetched as `ABOUT.md` and `version-readmes/<major>.<minor>.md`, never with a leading slash, so a site served under a path
// (the snapshot at /v1/) still finds them; and no `src`, `href` or CSS `url(...)` of classic's pages and stylesheets starts
// with `/` or `//`. The scan runs over every classic folder (CLASSIC_DIRS: the root and v1/, v1.3.0).
// The scan of js/ reads the code with its comments blanked (tests/helpers/js-code.js).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { stripComments } from '../helpers/js-code.js';
import { CLASSIC_DIRS, classicPathIn } from '../helpers/paths.js';

/** The string literals (and template texts) of `src`, comments excluded, that start with one of the site-root paths. */
export function rootedPaths(src) {
  const code = stripComments(src);
  return [...code.matchAll(/(['"`])\/(version-readmes\/|ABOUT\.md|latest\.json)/g)].map((m) => m[0]);
}

/** Whether a URL is one the rule leaves alone: another scheme that is no path (`http(s):`, `mailto:`, `data:`) or a fragment. */
const exempt = (url) => /^(https?:|mailto:|data:|#)/i.test(url.trim());

/** The `src` and `href` values of an HTML text that are root-absolute (`/x`) or protocol-relative (`//host/x`). */
export function rootedAttributes(html) {
  const found = [];
  for (const m of html.matchAll(/\b(src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const url = m[2] ?? m[3] ?? m[4] ?? '';
    if (!exempt(url) && url.trim().startsWith('/')) found.push(`${m[1].toLowerCase()}="${url}"`);
  }
  return found;
}

/** The `url(...)` values of a stylesheet (comments excluded) that are root-absolute or protocol-relative. */
export function rootedCssUrls(css) {
  const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const found = [];
  for (const m of code.matchAll(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi)) {
    if (!exempt(m[2]) && m[2].trim().startsWith('/')) found.push(`url(${m[2]})`);
  }
  return found;
}

describe('the scanners can fail', () => {
  test('a rooted path in js/ is found, a relative one and a commented one are not', () => {
    assert.deepEqual(rootedPaths("const p = '/version-readmes/' + v;"), ["'/version-readmes/"]);
    assert.deepEqual(rootedPaths('fetch("/ABOUT.md")'), ['"/ABOUT.md']);
    assert.deepEqual(rootedPaths('fetch(`/latest.json`)'), ['`/latest.json']);
    assert.deepEqual(rootedPaths("const p = 'version-readmes/' + v; fetch('ABOUT.md'); // fetch('/latest.json')\n/* '/ABOUT.md' */"), []);
  });

  test('a root-absolute or protocol-relative src, href or url() is found; a relative or external one is not', () => {
    assert.deepEqual(rootedAttributes('<script src="/js/app.js"></script>'), ['src="/js/app.js"']);
    assert.deepEqual(rootedAttributes('<link href="//cdn.example/x.css" rel="stylesheet">'), ['href="//cdn.example/x.css"']);
    assert.deepEqual(rootedAttributes("<img src='/img/a.png'>"), ['src="/img/a.png"']);
    assert.deepEqual(rootedCssUrls('a { background: url(/img/x.png) }'), ['url(/img/x.png)']);
    assert.deepEqual(rootedCssUrls('@font-face { src: url("//cdn.example/x.woff2") }'), ['url(//cdn.example/x.woff2)']);
    assert.deepEqual(rootedAttributes('<script src="js/app.js"></script><a href="https://polimorph.dev">x</a><a href="mailto:a@b.c">m</a><a href="#top">t</a><img src="data:image/png;base64,AA==">'), []);
    assert.deepEqual(rootedCssUrls('a { src: url(../../@fontsource/x.woff2) } /* url(/img/x.png) */ b { background: url(data:image/png;base64,AA==) }'), []);
  });
});

for (const dir of CLASSIC_DIRS) {
  describe(`classic in ${dir}: every local URL is relative`, () => {
    const jsDir = path.dirname(classicPathIn(dir, 'js', 'store.js'));
    const sources = Object.fromEntries(fs.readdirSync(jsDir).filter((f) => f.endsWith('.js')).map((f) => [f, fs.readFileSync(path.join(jsDir, f), 'utf8')]));

    test('no string literal in the code of js/ starts with /version-readmes/, /ABOUT.md or /latest.json (B17)', () => {
      assert.ok(Object.keys(sources).length >= 10, 'the scan sees the files of js/');
      const found = Object.entries(sources).flatMap(([file, src]) => rootedPaths(src).map((p) => `${file}: ${p}`));
      assert.deepEqual(found, []);
    });

    test("showVersionReadme's path expression starts with the literal 'version-readmes/'", () => {
      const code = stripComments(sources['utils.js']);
      const body = /async function showVersionReadme\(\)\s*\{([\s\S]*?)\n\}/.exec(code)?.[1] ?? '';
      assert.match(body, /const path = 'version-readmes\/'\s*\+/);
      assert.match(body, /fetch\(path\)/);
      assert.match(sources['utils.js'], /fetch\('ABOUT\.md'\)/);
    });

    test('no src or href of index.html starts with / or //', () => {
      const html = fs.readFileSync(classicPathIn(dir, 'index.html'), 'utf8');
      assert.ok((html.match(/\b(?:src|href)\s*=/gi) ?? []).length >= 20, 'the scan sees the page\'s URLs');
      assert.deepEqual(rootedAttributes(html), []);
    });

    test('no url(...) of css/*.css or of the fonts stylesheet starts with / or //', () => {
      const cssDir = classicPathIn(dir, 'css');
      const files = fs.readdirSync(cssDir).filter((f) => f.endsWith('.css')).map((f) => path.join(cssDir, f));
      const fonts = classicPathIn(dir, 'vendor', 'fonts', '2026-12-05', 'fonts.css');
      assert.ok(files.length >= 10, 'the scan sees the stylesheets');
      assert.ok((fs.readFileSync(fonts, 'utf8').match(/url\(/g) ?? []).length >= 20, 'the fonts stylesheet has its url() values');
      const found = [...files, fonts].flatMap((f) => rootedCssUrls(fs.readFileSync(f, 'utf8')).map((u) => `${path.relative(classicPathIn(dir), f)}: ${u}`));
      assert.deepEqual(found, []);
    });
  });
}
