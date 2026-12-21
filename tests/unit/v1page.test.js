// server/lib/v1page.mjs without a server (v1.3.9, brief item 5): the page that answers a 404 or a 5xx under /v1/. It must load
// nothing, redirect nothing and offer the one way back. The check is an allowlist of tags and attributes, so a later edit that
// adds an element which loads something fails here, not in a browser. The route itself is tests/server/v1.test.js.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { isV1Target } from '../../server/lib/create-server.mjs';
import { V1_PAGE, V1_PAGE_LINK_HREF, V1_PAGE_LINK_TEXT } from '../../server/lib/v1page.mjs';

const TAGS = new Set(['html', 'head', 'meta', 'title', 'style', 'body', 'h1', 'p', 'a']);
const ATTRIBUTES = new Set(['lang', 'charset', 'name', 'content', 'href']);

/** What is wrong with a page by the allowlist: tags and attributes outside it, and the loaders and redirects that hide in them. */
function problems(page) {
  const found = [];
  const body = page.replace(/<!DOCTYPE html>/i, '');
  for (const m of body.matchAll(/<\/?([A-Za-z][A-Za-z0-9-]*)((?:\s+[^<>]*?)?)\s*\/?>/g)) {
    const [, tag, rest] = m;
    if (!TAGS.has(tag.toLowerCase())) found.push(`tag <${tag}>`);
    for (const a of rest.matchAll(/([^\s=]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?/g)) {
      if (!ATTRIBUTES.has(a[1].toLowerCase())) found.push(`attribute ${a[1]} on <${tag}>`);
    }
  }
  if (/<script/i.test(page)) found.push('a script');
  if (/<form/i.test(page)) found.push('a form');
  if (/<base/i.test(page)) found.push('a base');
  if (/http-equiv/i.test(page)) found.push('a meta http-equiv');
  if (/url\(/i.test(page)) found.push('a url()');
  // the <style> text: no at-rule at all (@import, @font-face, @namespace and the rest load or declare something) and no function that
  // fetches a resource (image-set(), also prefixed, image(), cross-fade(), element(), paint(), src())
  const styleText = [...page.matchAll(/<style>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join('\n');
  if (/@/.test(styleText)) found.push('a CSS at-rule');
  if (/(?:^|[^a-z0-9_-])(?:-[a-z]+-)?(?:image-set|image|cross-fade|element|paint|src)\s*\(/i.test(styleText)) found.push('a CSS function that fetches');
  if (/\/\//.test(page)) found.push('a // (a scheme-relative URL)');
  if (/[a-z][a-z0-9+.-]*:/i.test(page.replace(/<!DOCTYPE html>/i, '').replace(/<style>[\s\S]*?<\/style>/i, ''))) {
    found.push('a scheme (a colon in the markup)');
  }
  return found;
}

describe('V1_PAGE', () => {
  test('is an HTML5 document in English, with the charset and viewport metas and the title', () => {
    assert.ok(V1_PAGE.startsWith('<!DOCTYPE html>\n<html lang="en">'));
    assert.match(V1_PAGE, /<meta charset="utf-8">/);
    assert.match(V1_PAGE, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
    assert.match(V1_PAGE, /<title>Master Procrastinator<\/title>/);
  });

  test('says what is wrong, that the tasks are safe, and has the one link back', () => {
    assert.match(V1_PAGE, /<h1>The classic version isn't available right now<\/h1>/);
    assert.match(V1_PAGE, /<p>This page of the classic version couldn't be loaded\. Your tasks are safe in this browser\.<\/p>/);
    assert.equal(V1_PAGE_LINK_HREF, '/?v2');
    assert.equal(V1_PAGE_LINK_TEXT, 'Open the new version');
    assert.equal(V1_PAGE.match(/<a\b/g).length, 1, 'one link');
    assert.ok(V1_PAGE.includes(`<a href="${V1_PAGE_LINK_HREF}">${V1_PAGE_LINK_TEXT}</a>`));
  });

  test('uses only the allowed tags and attributes, and loads and redirects nothing', () => {
    assert.deepEqual(problems(V1_PAGE), []);
  });

  test('is plain ASCII with LF line endings, so its bytes are the same everywhere', () => {
    assert.match(V1_PAGE, /^[\x0a\x20-\x7e]+$/);
    assert.ok(V1_PAGE.endsWith('</html>\n'));
  });

  test('has a style with a dark background and no url()', () => {
    const style = /<style>([\s\S]*?)<\/style>/.exec(V1_PAGE);
    assert.ok(style, 'one style');
    assert.match(style[1], /background:/);
    assert.doesNotMatch(style[1], /url\(/i);
  });
});

/** WCAG relative luminance of a `#rrggbb` color, and the contrast ratio of two. */
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The contrast of the link's text on its background, from the page's `a {}` rule. */
function linkContrast(page) {
  const rule = /^a \{([^}]*)\}/m.exec(page);
  assert.ok(rule, 'an a {} rule');
  const bg = /background:\s*(#[0-9a-f]{6})\b/i.exec(rule[1]);
  const fg = /(?:^|[\s;])color:\s*(#[0-9a-f]{6})\b/i.exec(rule[1]);
  assert.ok(bg && fg, 'the a {} rule names a background and a color as #rrggbb');
  return contrast(bg[1], fg[1]);
}

describe('the link is readable (WCAG 1.4.3)', () => {
  test('the a {} rule has text on its background at 4.5:1 or more', () => {
    assert.ok(linkContrast(V1_PAGE) >= 4.5, `the link's contrast is ${linkContrast(V1_PAGE).toFixed(2)}:1`);
  });

  test('the check can fail: the old #3b82f6 background is 3.68:1', () => {
    const old = V1_PAGE.replace('background: #2563eb;', 'background: #3b82f6;');
    assert.ok(linkContrast(old) < 4.5);
    assert.ok(Math.abs(linkContrast(old) - 3.68) < 0.01);
  });
});

describe('the allowlist check itself can fail', () => {
  const planted = {
    'a meta refresh': V1_PAGE.replace('<title>', '<meta http-equiv="refresh" content="0; url=/?v2">\n<title>'),
    'a link to an icon': V1_PAGE.replace('<title>', '<link rel="icon" href="x">\n<title>'),
    'an image': V1_PAGE.replace('<h1>', '<img src="x">\n<h1>'),
    'a script': V1_PAGE.replace('</body>', '<script>1</script>\n</body>'),
    'a url() in the style': V1_PAGE.replace('background: #0b0f1a;', 'background: url(x);'),
    'a scheme-relative link': V1_PAGE.replace('href="/?v2"', 'href="//evil.example/"'),
    'an event handler': V1_PAGE.replace('<a href', '<a onclick="x" href'),
    'a base': V1_PAGE.replace('<title>', '<base href="/">\n<title>'),
    'a CSS @import': V1_PAGE.replace('<style>\n', '<style>\n@import "/x.css";\n'),
    'a CSS @font-face': V1_PAGE.replace('<style>\n', '<style>\n@font-face { font-family: x; }\n'),
    'an image-set()': V1_PAGE.replace('</style>', 'a { background: image-set("/x.png" 1x); }\n</style>'),
    'a prefixed image-set()': V1_PAGE.replace('</style>', 'h1 { background: -webkit-image-set("/x.png" 1x); }\n</style>'),
    'an image()': V1_PAGE.replace('</style>', 'h1 { background: image("/x.png"); }\n</style>'),
  };
  for (const [name, page] of Object.entries(planted)) {
    test(`fails ${name}`, () => {
      assert.notDeepEqual(problems(page), []);
    });
  }
});

// "Under /v1/" is decided on the raw request target, before any decoding or refusal (create-server.mjs, step 0).
describe('isV1Target', () => {
  test('the first segment is exactly v1, after valid escapes are decoded and empty and "." segments dropped', () => {
    for (const t of ['/v1', '/v1/', '/v1/x', '/v1/index.html?x=1', '/%76%31/x', '/%76%31', '//v1/x', '/./v1/x', '/v1/.gitattributes', '/v1/../package.json', '/v1/%zz', '/v1/%00', '/v1%2fx']) {
      assert.equal(isV1Target(t), true, t);
    }
  });

  test('another first segment is not: v10, v1x, V1, /api/v1/, the dev copies, the root', () => {
    for (const t of ['/', '', '/v10/', '/v1x', '/V1/x', '/api/v1/', '/x/v1/y', '/__dev/ref/cp1/v1/x', '/%76%310/', '/%56%31/', '/?v1/x', '/index.html?/v1/']) {
      assert.equal(isV1Target(t), false, t);
    }
  });
});
