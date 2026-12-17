// next.html (v1.3.1, item 1 and item 4's page test): the new app's page. It is markup only: one module script, no inline
// script or handler, nothing from another origin, every reference relative and served, the one mode marker, the banner's and the
// fallback's ids and texts. The expectations are spelled out here on purpose.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { before, describe, test } from 'node:test';
import { isAllowed } from '../../server/lib/allowlist.mjs';
import { PREVIEW_MARKER, REAL_MARKER } from '../../server/lib/realpage.mjs';
import { REPO_ROOT } from '../helpers/paths.js';
import { htmlReferences, localTarget, trackedFiles } from '../helpers/repo-lint.js';

const read = () => fs.readFileSync(path.join(REPO_ROOT, 'next.html'), 'utf8');

/** The problems of one page's text, as strings (so the test can be run on planted pages: it must be able to fail). */
function pageProblems(html, { files = [], marker = true } = {}) {
  const out = [];
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  if ((html.match(/<script\b/gi) || []).length !== 1 || scripts.length !== 1) out.push('not exactly one <script>');
  else {
    const [, attrs, body] = scripts[0];
    if (!/^\s*type="module"\s+src="src\/main\.js"\s*$/.test(attrs)) out.push(`the script is not type="module" src="src/main.js" (${attrs.trim()})`);
    if (body !== '') out.push('the script has content');
  }
  for (const tag of html.matchAll(/<[a-z][^>]*>/gi)) {
    if (/\son[a-z]+\s*=/i.test(tag[0])) out.push(`an inline event handler in ${tag[0].slice(0, 40)}`);
  }
  for (const word of ['<base', '<iframe', '<object', '<embed', '<importmap']) {
    if (html.toLowerCase().includes(word)) out.push(`has ${word}`);
  }
  if (/https?:/i.test(html)) out.push('an http(s) URL');
  if (html.includes('//')) out.push('a "//" (protocol-relative URL or comment)');
  if (/type\s*=\s*["']?importmap/i.test(html)) out.push('an importmap');
  for (const ref of htmlReferences(html)) {
    if (ref.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(ref)) out.push(`a non-relative reference ${ref}`);
    const target = localTarget(ref, '');
    if (target === null) continue;
    const bare = target === '.' || target === './' ? '' : target;
    if (!isAllowed(bare, { dev: false, caseInsensitive: false })) out.push(`${ref} is not served`);
    else if (bare !== '' && files.length && !files.includes(bare)) out.push(`${ref} is no tracked file (exact case)`);
  }
  const count = (m) => html.split(m).length - 1;
  if (marker && count(PREVIEW_MARKER) !== 1) out.push(`the preview marker occurs ${count(PREVIEW_MARKER)} times`);
  if (count(REAL_MARKER) !== 0) out.push('the real marker is present');
  if ((html.match(/<meta\s+name="mp-mode"/g) || []).length !== 1) out.push('not exactly one mp-mode meta');
  return out;
}

describe('next.html', () => {
  let files;
  before(async () => {
    files = await trackedFiles();
  });

  test('has no problems: one module script, no inline script or handler, no foreign URL, every reference relative, served and tracked', () => {
    assert.deepEqual(pageProblems(read(), { files }), []);
  });

  test('it references the files the brief names, and they exist', () => {
    const refs = htmlReferences(read());
    for (const r of ['img/favicon.ico', 'vendor/fonts/2026-12-05/fonts.css', 'styles/tokens.css', 'styles/preview.css', 'src/main.js', './']) {
      assert.ok(refs.includes(r), r);
    }
    for (const r of refs) {
      const t = localTarget(r, '');
      if (t === '.' || t === './' || t === '') continue;
      assert.ok(fs.statSync(path.join(REPO_ROOT, ...t.split('/'))).isFile(), r);
    }
  });

  test('the ids exist exactly once each', () => {
    const html = read();
    for (const id of [
      'preview-banner', 'preview-reset', 'preview-real-link', 'preview-confirm', 'preview-confirm-yes', 'preview-confirm-no',
      'preview-status', 'preview-reload', 'app', 'app-status', 'boot-fallback',
    ]) {
      assert.equal((html.match(new RegExp(`\\sid="${id}"`, 'g')) || []).length, 1, id);
    }
  });

  test('#preview-reset, #preview-confirm and #preview-reload carry hidden, and nothing else but them does', () => {
    const html = read();
    for (const id of ['preview-reset', 'preview-confirm', 'preview-reload']) {
      assert.match(html, new RegExp(`<[a-z]+ [^>]*id="${id}"[^>]*\\shidden(?:\\s|>)`), id);
    }
    assert.equal((html.match(/\shidden(?:\s|>)/g) || []).length, 3);
  });

  test('every button has type="button"', () => {
    const buttons = [...read().matchAll(/<button\b[^>]*>/g)].map((m) => m[0]);
    assert.equal(buttons.length, 4);
    for (const b of buttons) assert.match(b, /\stype="button"/, b);
  });

  test('the html element, the banner text, the link texts and the fallback', () => {
    const html = read();
    assert.match(html, /<html lang="en" data-mp-boot="booting">/);
    assert.match(html, /<p class="preview-banner-text">Preview: changes here don't affect your real tasks<\/p>/);
    assert.match(html, /<a id="preview-real-link" class="preview-link" href="\.\/">Open the real app<\/a>/);
    assert.match(html, />Reset from real data<\/button>/);
    assert.match(html, /<p id="preview-confirm-text">Replace this preview with a fresh copy of your real tasks\?<\/p>/);
    const fallback = html.match(/<div id="boot-fallback"[\s\S]*?<\/div>/)[0];
    assert.match(fallback, /<noscript>[\s\S]*The new version needs JavaScript\.[\s\S]*<\/noscript>/);
    assert.match(fallback, /<a href="\.\/">open the real app<\/a>/);
    assert.match(html, /<p id="preview-status" class="preview-status" role="status" aria-live="polite"><\/p>/);
  });

  test('exactly the mode marker of the brief, once', () => {
    const html = read();
    assert.equal(html.split(PREVIEW_MARKER).length - 1, 1);
    assert.equal(html.split(REAL_MARKER).length - 1, 0);
  });

  test('LF line endings, indentation of two spaces', () => {
    const html = read();
    assert.ok(!html.includes('\r'));
    assert.ok(!/^\t/m.test(html));
  });
});

describe('the page judge, on planted pages (it can fail)', () => {
  const good = read();
  const swap = (a, b) => good.replace(a, b);
  const cases = [
    ['an inline onclick', swap('<main id="app">', '<main id="app" onclick="x()">'), /inline event handler/],
    ['href="/" on the real-app link', swap('href="./">Open the real app', 'href="/">Open the real app'), /non-relative reference \//],
    ['a second mode marker', swap('</head>', `${PREVIEW_MARKER}\n</head>`), /marker occurs 2 times/],
    ["the marker spelled content='preview'", swap(PREVIEW_MARKER, "<meta name=\"mp-mode\" content='preview'>"), /marker occurs 0 times/],
    ['a <script> without type', swap('<script type="module" src="src/main.js"></script>', '<script src="src/main.js"></script>'), /not type="module"/],
    ['an inline script', swap('</body>', '<script type="module">1</script></body>'), /not exactly one <script>/],
    ['an iframe', swap('</body>', '<iframe src="x.html"></iframe></body>'), /<iframe/],
    ['a foreign URL', swap('href="img/favicon.ico"', 'href="https://x.test/f.ico"'), /http\(s\) URL/],
    ['a reference outside the allowlist', swap('href="img/favicon.ico"', 'href="docs/x.png"'), /not served/],
    ['the real marker', swap(PREVIEW_MARKER, REAL_MARKER), /real marker is present|occurs 0 times/],
  ];
  for (const [name, html, re] of cases) {
    test(name, () => {
      const problems = pageProblems(html, { files: ['img/favicon.ico', 'src/main.js', 'styles/tokens.css', 'styles/preview.css', 'vendor/fonts/2026-12-05/fonts.css'] });
      assert.ok(problems.some((p) => re.test(p)), `${name}: ${JSON.stringify(problems)}`);
    });
  }
  test('a case-only mismatch of a file is caught (exact case against the tracked list)', () => {
    const problems = pageProblems(swap('styles/tokens.css', 'Styles/tokens.css'), { files: ['styles/tokens.css'] });
    assert.ok(problems.length > 0);
  });
});
