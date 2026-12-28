// index.html, the new app's page (v1.3.1, item 1 and item 4's page test; v1.3.2, item 1 and item 20; since the switch-over, v1.3.9, item 20, the root page,
// read as APP_PAGE; this file was next-html.test.js). It is markup only: two scripts (the boot script, then the one module), no
// inline script or handler, nothing from another origin, every reference relative and served, the one mode marker, the banner's, the shell's and the
// fallback's ids and texts. The expectations are spelled out here on purpose.
//
// Changes on purpose at the switch-over (v1.3.9): the page is the root `index.html` (APP_PAGE) and declares `real` (one marker, the real one); the title is
// "Master Procrastinator"; exactly two <script> elements, the first `src="src/boot/classic.js"` with no other attribute and before every stylesheet link, the
// second the module; the fallback's and the banner's links are `v1/`; the footer span is compared with `v1/index.html`'s.
// Changes on purpose in v1.3.2: the page is the shell (header, progress, toolbar, layout, footer, #toasts) with v1.3.1's banner and fallback kept;
// the one absolute-URL exception is the footer's first <span>, which must equal classic's byte for byte and which every other check runs without.
// Changes on purpose in v1.3.7: the page links a tenth sheet (`styles/task.css`, after `list.css` and before `overlays.css`), eleven stylesheet links with the fonts.
// Changes on purpose in v1.3.8: the page links a twelfth stylesheet (`styles/data.css`, after `settings.css` and before `preview.css`: eleven sheets and the fonts, so
// twelve links), holds `<section id="notices" class="notices" aria-label="Notices" hidden>` with its polite live region after #app-status and before #boot-fallback
// (the fifth `hidden` attribute; `noticesProblems` below judges it, on planted pages too), and the footer's hints read `N new task • Ctrl+S export • Esc close`.
// Changes on purpose in v2.0.0: #notices is no longer `hidden`, so that its live region is in the accessibility tree before a notice arrives (7 attributes).
// Changes on purpose in v1.3.6: the page links a ninth sheet (`styles/list.css`, after `forms.css`) and holds `<section id="list" class="v-list"
// aria-label="Tasks" tabindex="-1">` right after #boot-fallback inside <main> (still 8 buttons and 4 `hidden` attributes); `listProblems` below judges
// it, on planted pages too.
// Changes on purpose in v1.4.0 (item 13): the toolbar gains `<button type="button" id="event-button" class="ghost-btn small" aria-label="New event">＋ Event</button>`
// before #more-button (nine buttons: the four of the banner and the five of the shell; the `hidden` count stays five) and #list's `aria-label` is
// `Tasks and events` (the list's spoken name, told point 13).
// Changes on purpose in v1.5.0 (items 4 to 6): `<section id="calendar" class="cal" aria-label="Calendar">` right after #list, empty (src/ui/calendar/month.js
// fills it); layout.css hides it until the calendar view (newapp-css.test.js). A thirteenth stylesheet link: `styles/calendar.css`, after `task.css` and before
// `overlays.css` (twelve sheets and the fonts).
// Changes on purpose in v1.5.3: a thirteenth sheet, `styles/rail.css`, after `calendar.css` and before `overlays.css` (fourteen stylesheet links with the fonts).
// The markup is otherwise unchanged: the aside stays empty (src/ui/rail.js fills it).
// Changes on purpose in v1.5.0 (item 7): the List | Calendar switch, `div#view-switch.seg` with two buttons, between the h2 and .b-tools (18 buttons; still 8
// `hidden` attributes); `switchProblems` below judges it, on planted pages too.
// Changes on purpose in v1.7.2 (item 6): the fallback has a second line, a Reload link to the page's own address (`href=""` keeps `?v2`), before the <noscript>.
// Changes on purpose in v1.9.0 (item 4): the footer's hints start with `<button type="button" id="feedback-button" class="linkbtn">Send feedback</button> • ` (19 buttons).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { before, describe, test } from 'node:test';
import { isAllowed } from '../../server/lib/allowlist.mjs';
import { APP_PAGE, REPO_ROOT, classicPath } from '../helpers/paths.js';
import { htmlReferences, localTarget, trackedFiles } from '../helpers/repo-lint.js';
import { WORDS } from '../../src/ui/list-model.js';

const PREVIEW_MARKER = '<meta name="mp-mode" content="preview">';
const REAL_MARKER = '<meta name="mp-mode" content="real">';
const read = () => fs.readFileSync(path.join(REPO_ROOT, APP_PAGE), 'utf8');

/** The first <span>...</span> of classic's footer in v1/index.html: the page's one text with absolute URLs, copied byte for byte. */
const classicFooterSpan = () => {
  const m = fs.readFileSync(classicPath('index.html'), 'utf8').match(/<footer class="app-footer">\s*(<span>[\s\S]*?<\/span>)/);
  assert.ok(m, "index.html's footer span");
  return m[1];
};
const htmlElementOk = (html) => html.includes('<html lang="en" data-mp-boot="booting" data-theme="dark">');
const count = (text, part) => text.split(part).length - 1;

/** The problems of one page's text, as strings (so the test can be run on planted pages: it must be able to fail). */
function pageProblems(page, { files = [], marker = true, footer = classicFooterSpan() } = {}) {
  const out = [];
  if (count(page, footer) !== 1) out.push(`the classic footer span occurs ${count(page, footer)} times`);
  const html = page.split(footer).join(''); // every other check runs on the page without that exact text
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  if ((html.match(/<script\b/gi) || []).length !== 2 || scripts.length !== 2) out.push('not exactly two <script> elements');
  else {
    const [[bootTag, bootAttrs, bootBody], [, attrs, body]] = scripts;
    if (!/^\s*src="src\/boot\/classic\.js"\s*$/.test(bootAttrs)) out.push(`the first script is not src="src/boot/classic.js" with no other attribute (${bootAttrs.trim()})`);
    if (bootBody !== '') out.push('the boot script has content');
    const firstSheet = html.search(/<link\b[^>]*rel="stylesheet"/i);
    if (firstSheet !== -1 && html.indexOf(bootTag) > firstSheet) out.push('the boot script comes after a stylesheet');
    if (!/^\s*type="module"\s+src="src\/main\.js"\s*$/.test(attrs)) out.push(`the second script is not type="module" src="src/main.js" (${attrs.trim()})`);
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
    else if (bare !== '' && !bare.endsWith('/') && files.length && !files.includes(bare)) out.push(`${ref} is no tracked file (exact case)`);
  }
  if (marker && count(html, REAL_MARKER) !== 1) out.push(`the real marker occurs ${count(html, REAL_MARKER)} times`);
  if (count(html, PREVIEW_MARKER) !== 0) out.push('the preview marker is present');
  if (!html.includes('<title>Master Procrastinator</title>')) out.push('the title is not "Master Procrastinator"');
  if ((html.match(/<meta\s+name="mp-mode"/g) || []).length !== 1) out.push('not exactly one mp-mode meta');
  return out;
}

/** The problems of the List | Calendar switch's markup (v1.5.0, item 7) in one page's text: [] when all hold. */
function switchProblems(page) {
  const out = [];
  const want = '<div id="view-switch" class="seg" role="group" aria-label="View">\n'
    + '            <button type="button" id="view-list" aria-pressed="true">List</button>\n'
    + '            <button type="button" id="view-calendar" aria-pressed="false">Calendar</button>\n'
    + '          </div>';
  if (!page.includes(want)) out.push('#view-switch is not the brief\'s element');
  const at = /<h2>Active <span id="active-count" class="count"><\/span><\/h2>\s*(<div id="view-switch"[\s\S]*?<\/div>)\s*<div class="b-tools">/.exec(page);
  if (at === null) out.push('#view-switch is not between the h2 and .b-tools');
  return out;
}

describe('index.html, the new app', () => {
  let files;
  before(async () => {
    files = await trackedFiles();
  });

  test('has no problems: the boot script and the one module script, no inline script or handler, no foreign URL outside the footer span, every reference relative, served and tracked', () => {
    assert.deepEqual(pageProblems(read(), { files }), []);
  });

  test('it references the files the brief names, and they exist', () => {
    const html = read().split(classicFooterSpan()).join('');
    const refs = htmlReferences(html);
    for (const r of [
      'img/favicon.ico', 'manifest.webmanifest', 'img/apple-touch-icon.png', 'img/logo-140.png', 'vendor/fonts/2026-12-05/fonts.css', 'src/boot/classic.js', 'src/main.js', 'v1/',
      'vendor/@fontsource/inter/5.3.0/files/inter-latin-400-normal.woff2',
      'vendor/@fontsource/inter/5.3.0/files/inter-latin-600-normal.woff2',
      'vendor/@fontsource/share-tech-mono/5.3.0/files/share-tech-mono-latin-400-normal.woff2',
      ...['tokens', 'base', 'layout', 'header', 'forms', 'list', 'task', 'overlays', 'settings', 'data', 'preview'].map((n) => `styles/${n}.css`),
    ]) {
      assert.ok(refs.includes(r), r);
    }
    for (const r of refs) {
      const t = localTarget(r, '');
      if (t === null || t === '.' || t === './' || t === '' || t.endsWith('/')) continue;
      assert.ok(fs.statSync(path.join(REPO_ROOT, ...t.split('/'))).isFile(), r);
    }
  });

  test('v1.7.0: the manifest and the touch icon are linked once each, in <head>', () => {
    const head = read().split('</head>')[0];
    for (const link of ['<link rel="manifest" href="manifest.webmanifest" />', '<link rel="apple-touch-icon" href="img/apple-touch-icon.png" />']) {
      assert.equal(count(head, link), 1, link);
    }
    assert.equal(count(read(), 'rel="manifest"'), 1);
    assert.equal(count(read(), 'rel="apple-touch-icon"'), 1);
  });

  test('the three preloads are fonts, woff2, crossorigin, and come before the stylesheets', () => {
    const html = read();
    const preloads = [...html.matchAll(/<link rel="preload"[^>]*>/g)].map((m) => m[0]);
    assert.equal(preloads.length, 3);
    for (const l of preloads) {
      assert.match(l, /as="font" type="font\/woff2" crossorigin \/>$/, l);
    }
    assert.ok(html.indexOf(preloads[2]) < html.indexOf('<link rel="stylesheet"'));
  });

  test('the ids exist exactly once each', () => {
    const html = read();
    for (const id of [
      'preview-banner', 'preview-reset', 'preview-real-link', 'preview-confirm', 'preview-confirm-yes', 'preview-confirm-no',
      'preview-status', 'preview-reload', 'app', 'app-status', 'boot-fallback',
      'new-button', 'event-button', 'theme-button', 'settings-button', 'top-progress-fill', 'progress-text', 'progress-bar', 'progress-fill', 'today',
      'toolbar', 'active-count', 'more-button', 'toasts', 'update-prompt', 'particles', 'list', 'calendar', 'notices',
      'view-switch', 'view-list', 'view-calendar', 'search-button', 'select-button', 'bulk-bar', 'bulk-count', 'bulk-complete', 'bulk-move', 'bulk-color', 'bulk-delete', 'bulk-note', 'bulk-cancel',
    ]) {
      assert.equal((html.match(new RegExp(`\\sid="${id}"`, 'g')) || []).length, 1, id);
    }
  });

  test('#preview-reset, #preview-confirm, #preview-reload, #particles, #search-button, #bulk-bar and #bulk-note carry hidden, and nothing else but them does (v1.3.4: the canvas; v1.4.3: three more; v2.0.0: no longer the notices)', () => {
    const html = read();
    for (const id of ['preview-reset', 'preview-confirm', 'preview-reload', 'particles', 'search-button', 'bulk-bar', 'bulk-note']) {
      assert.match(html, new RegExp(`<[a-z]+ [^>]*id="${id}"[^>]*\\shidden(?:\\s|>)`), id);
    }
    assert.equal((html.match(/\shidden(?:\s|>)/g) || []).length, 7);
  });

  test('v1.3.4: the particle canvas is static markup, the first child of <body>, the only <canvas>, aria-hidden and hidden', () => {
    assert.deepEqual(canvasProblems(read()), []);
  });

  // Changes on purpose in v1.5.0 (item 7): the List | Calendar switch adds two buttons (16 to 18), before the tools.
  test('every button has type="button": the four of the banner and the fifteen of the shell (v1.4.3: search, select and the bulk bar\'s five; v1.5.0: the switch\'s two; v1.9.0: Send feedback)', () => {
    const buttons = [...read().matchAll(/<button\b[^>]*>/g)].map((m) => m[0]);
    assert.equal(buttons.length, 19); // Changes on purpose in v1.9.0: the footer's Send feedback
    for (const b of buttons) assert.match(b, /\stype="button"/, b);
    const shell = buttons.map((b) => /\sid="([^"]+)"/.exec(b)[1]).filter((id) => !id.startsWith('preview-'));
    assert.deepEqual(shell, [
      'new-button', 'theme-button', 'settings-button', 'view-list', 'view-calendar', 'search-button', 'select-button', 'event-button', 'more-button',
      'bulk-complete', 'bulk-move', 'bulk-color', 'bulk-delete', 'bulk-cancel', 'feedback-button',
    ]);
  });

  test('the html element, the theme mode and the color-scheme meta', () => {
    const html = read();
    assert.ok(htmlElementOk(html), 'the html element');
    assert.equal(count(html, '<meta name="color-scheme" content="dark">'), 1);
    assert.equal((html.match(/<meta\s+name="color-scheme"/g) || []).length, 1);
  });

  test('the banner text, the link texts and the fallback', () => {
    const html = read();
    assert.match(html, /<p class="preview-banner-text">Preview: changes here don't affect your real tasks<\/p>/);
    assert.match(html, /<a id="preview-real-link" class="preview-link" href="v1\/">Open the real app<\/a>/);
    assert.match(html, />Reset from real data<\/button>/);
    assert.match(html, /<p id="preview-confirm-text">Replace this preview with a fresh copy of your real tasks\?<\/p>/);
    const fallback = html.match(/<div id="boot-fallback"[\s\S]*?<\/div>/)[0];
    assert.match(fallback, /<noscript>[\s\S]*The new version needs JavaScript\.[\s\S]*<\/noscript>/);
    assert.match(fallback, /<p>The new version is loading\. If nothing happens, <a href="v1\/">open the classic version<\/a>\.<\/p>\s*<p><a href="">Reload<\/a><\/p>\s*<noscript>/);
    assert.match(html, /<p id="preview-status" class="preview-status" role="status" aria-live="polite"><\/p>/);
  });

  test('the shell: the title is an <h1> with an aria-hidden, untranslated glitch span; the logo has its size and an empty alt', () => {
    const html = read();
    assert.match(
      html,
      /<h1 class="typing-title">Master Procrastinator<span class="glitch-layer" aria-hidden="true" translate="no">Master Procrastinator<\/span><\/h1>/,
    );
    // Changes on purpose in v1.7.0 (item 7): the small logo, with the 280 px one for dense screens; the box is the same.
    assert.ok(html.includes('<img class="logo" src="img/logo-140.png" srcset="img/logo-140.png 2x, img/logo-280.png 4x" alt="" width="70" height="70" />'));
    assert.match(html, /<button type="button" id="new-button" class="primary-btn" aria-label="New task">＋ New <kbd>N<\/kbd><\/button>/);
    assert.match(html, /<aside class="rail rail-wide" aria-label="Upcoming events"><\/aside>/);
    assert.match(html, /<div id="app" class="app" data-view="list">/);
  });

  test('v1.4.0: ＋ Event is static markup in .b-tools, right before ⋯ (nothing is inserted after the first paint); #list is "Tasks and events"', () => {
    const html = read();
    const event = '<button type="button" id="event-button" class="ghost-btn small" aria-label="New event">＋ Event</button>';
    const more = '<button type="button" id="more-button"';
    assert.equal((html.match(/id="event-button"/g) || []).length, 1);
    assert.ok(html.includes(event), 'the button is the brief\'s element');
    const tools = /<div class="b-tools">\s*([\s\S]*?)\s*<\/div>/.exec(html);
    // Changes on purpose in v1.4.3: ＋ Event is the third child of .b-tools (🔍 Search and ☑ Select come before it), right before ⋯.
    assert.ok(tools !== null && tools[1].includes(`${event}\n            ${more}`), '＋ Event is right before ⋯ in .b-tools');
    assert.ok(html.indexOf(event) < html.indexOf(more), 'before #more-button');
    assert.match(html, /<section id="list" class="v-list" aria-label="Tasks and events" tabindex="-1"><\/section>/);
  });

  test('v1.5.0: the List | Calendar switch is static markup between the h2 and .b-tools, outside the tools, with List pressed', () => {
    assert.deepEqual(switchProblems(read()), []);
  });

  test('v1.5.0, planted: a switch inside the tools, after them, with Calendar pressed or without its group name fails', () => {
    const html = read();
    const sw = /          <div id="view-switch"[\s\S]*?<\/div>\n/.exec(html)[0];
    const cases = [
      ['inside the tools', html.replace(sw, '').replace('<div class="b-tools">\n', `<div class="b-tools">\n${sw}`)],
      ['after the tools', html.replace(sw, '').replace('        <section id="bulk-bar"', `${sw}        <section id="bulk-bar"`)],
      ['Calendar pressed', html.replace('id="view-calendar" aria-pressed="false"', 'id="view-calendar" aria-pressed="true"')],
      ['no group name', html.replace(' role="group" aria-label="View"', ' role="group"')],
    ];
    for (const [name, page] of cases) {
      assert.notEqual(page, html, name);
      assert.notDeepEqual(switchProblems(page), [], name);
    }
  });

  test('v1.5.0: #calendar is empty static markup, right after #list inside <main>', () => {
    const html = read();
    const main = html.match(/<main class="f-main">([\s\S]*?)<\/main>/)[1];
    assert.match(main, /<section id="list" [^>]*><\/section>\s*<section id="calendar" class="cal" aria-label="Calendar"><\/section>/);
  });

  test('the top bar is aria-hidden and the strip holds the one progressbar', () => {
    const html = read();
    assert.match(html, /<div class="topprog" aria-hidden="true"><div id="top-progress-fill" class="prog-fill"><\/div><\/div>/);
    assert.equal((html.match(/role="progressbar"/g) || []).length, 1);
    assert.match(html, /<div id="progress-bar" class="b-bar" role="progressbar" aria-label="Tasks done" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">/);
  });

  test("the footer: classic's first span byte for byte, once, then Send feedback and the shortcut hints", () => {
    const html = read();
    assert.equal(count(html, classicFooterSpan()), 1);
    // Changes on purpose in v1.9.0: Send feedback stands first in the hints
    assert.match(html, /<span class="sub"><button type="button" id="feedback-button" class="linkbtn">Send feedback<\/button> • <kbd>N<\/kbd> new task • <kbd>Ctrl<\/kbd>\+<kbd>S<\/kbd> export • <kbd>Esc<\/kbd> close<\/span>\s*<\/footer>/);
  });

  test('#boot-fallback is inside <main class="f-main">, after #app-status', () => {
    const html = read();
    const main = html.match(/<main class="f-main">([\s\S]*?)<\/main>/)[1];
    assert.ok(main.indexOf('id="app-status"') !== -1);
    assert.ok(main.indexOf('id="boot-fallback"') > main.indexOf('id="app-status"'));
    assert.equal(count(html, '<main'), 1);
  });

  test('exactly one mode marker, `real`, the title, and the boot script first after the meta tags', () => {
    const html = read();
    assert.equal(html.split(REAL_MARKER).length - 1, 1);
    assert.equal(html.split(PREVIEW_MARKER).length - 1, 0);
    assert.ok(html.includes('<title>Master Procrastinator</title>'));
    const head = html.slice(html.indexOf('<head>'), html.indexOf('</head>'));
    const lines = head.split('\n').map((l) => l.trim()).filter(Boolean);
    const at = lines.indexOf('<script src="src/boot/classic.js"></script>');
    assert.ok(at > 0, 'the boot script is in the head');
    assert.ok(lines.slice(1, at).every((l) => l.startsWith('<meta ') || l.startsWith('<title>')), 'only meta tags (and the title) come before it');
  });

  test('LF line endings, indentation of two spaces', () => {
    const html = read();
    assert.ok(!html.includes('\r'));
    assert.ok(!/^\t/m.test(html));
  });
});

/** The problems of the particle canvas of one page's text (so the test can be run on planted pages: it must be able to fail). */
function canvasProblems(page) {
  const out = [];
  const canvas = '<canvas id="particles" class="particles" aria-hidden="true" hidden></canvas>';
  if ((page.match(/<canvas\b/g) || []).length !== 1) out.push('not exactly one <canvas>');
  if (count(page, canvas) !== 1) out.push('the canvas is not exactly the brief\'s element');
  if (!/<body>\s*<canvas id="particles"/.test(page)) out.push('the canvas is not the first child of <body>');
  return out;
}

describe('the page judge, on planted pages (it can fail)', () => {
  const good = read();
  const swap = (a, b) => {
    assert.ok(good.includes(a), `the page has ${a}`);
    return good.replace(a, b);
  };
  const known = [...new Set(htmlReferences(good.split(classicFooterSpan()).join('')).map((r) => localTarget(r, '')).filter((t) => t))];
  const cases = [
    ['an inline onclick', swap('<div id="app" class="app" data-view="list">', '<div id="app" class="app" data-view="list" onclick="x()">'), /inline event handler/],
    ['href="/" on the classic link of the banner', swap('href="v1/">Open the real app', 'href="/">Open the real app'), /non-relative reference \//],
    ['a second mode marker', swap('</head>', `${REAL_MARKER}\n</head>`), /marker occurs 2 times/],
    ["the marker spelled content='real'", swap(REAL_MARKER, "<meta name=\"mp-mode\" content='real'>"), /marker occurs 0 times/],
    ['a <script> without type for the module', swap('<script type="module" src="src/main.js"></script>', '<script src="src/main.js"></script>'), /not type="module"/],
    ['an inline script', swap('</body>', '<script type="module">1</script></body>'), /not exactly two <script>/],
    ['defer on the boot script', swap('<script src="src/boot/classic.js"></script>', '<script defer src="src/boot/classic.js"></script>'), /first script is not src/],
    ['a ?v= on the boot script', swap('src/boot/classic.js"', 'src/boot/classic.js?v=1.3"'), /first script is not src/],
    ['the boot script after a stylesheet', swap('  <script src="src/boot/classic.js"></script>\n', '').replace('</head>', '  <script src="src/boot/classic.js"></script>\n</head>'), /comes after a stylesheet/],
    ['a preview title', swap('<title>Master Procrastinator</title>', '<title>Master Procrastinator (preview)</title>'), /title is not/],
    ['an iframe', swap('</body>', '<iframe src="x.html"></iframe></body>'), /<iframe/],
    ['a foreign URL', swap('href="img/favicon.ico"', 'href="https://x.test/f.ico"'), /http\(s\) URL/],
    ['an https link outside the footer span', swap('<p id="app-status" class="app-status"></p>', '<p id="app-status" class="app-status"><a href="https://x.test/">x</a></p>'), /http\(s\) URL|non-relative/],
    ['a changed character in the footer span', swap('Static', 'Statik'), /footer span occurs 0 times|http\(s\) URL/],
    ['a reference outside the allowlist', swap('href="img/favicon.ico"', 'href="docs/x.png"'), /not served/],
    ['the preview marker', swap(REAL_MARKER, PREVIEW_MARKER), /preview marker is present|occurs 0 times/],
  ];
  for (const [name, html, re] of cases) {
    test(name, () => {
      const problems = pageProblems(html, { files: known });
      assert.ok(problems.some((p) => re.test(p)), `${name}: ${JSON.stringify(problems)}`);
    });
  }
  test('the canvas judge fails on a canvas without aria-hidden, a second canvas and a canvas that is not first', () => {
    const canvas = '<canvas id="particles" class="particles" aria-hidden="true" hidden></canvas>';
    assert.deepEqual(canvasProblems(good), []);
    assert.ok(canvasProblems(swap(canvas, canvas.replace(' aria-hidden="true"', ''))).some((p) => /brief's element/.test(p)));
    assert.ok(canvasProblems(swap('</body>', '<canvas id="x"></canvas></body>')).some((p) => /exactly one/.test(p)));
    assert.ok(canvasProblems(swap(canvas, '').replace('<div id="app"', `${canvas}<div id="app"`)).some((p) => /first child/.test(p)));
    assert.ok(canvasProblems(swap(canvas, '')).length > 0);
  });
  test('a changed footer span is a problem by itself, even where every URL in it is fine', () => {
    const problems = pageProblems(swap('Static', 'Statik'), { files: known });
    assert.ok(problems.some((p) => /footer span occurs 0 times/.test(p)), JSON.stringify(problems));
  });
  test('<html> without data-theme fails the html element check', () => {
    assert.ok(htmlElementOk(good));
    assert.ok(!htmlElementOk(swap(' data-theme="dark"', '')));
  });
  test('a case-only mismatch of a file is caught (exact case against the tracked list)', () => {
    const problems = pageProblems(swap('styles/tokens.css', 'Styles/tokens.css'), { files: known });
    assert.ok(problems.length > 0);
  });
});

// ---------- v1.3.6: the list's section and sheet ----------

const SHEET_LINKS = ['tokens', 'base', 'layout', 'header', 'forms', 'list', 'task', 'calendar', 'rail', 'overlays', 'settings', 'data', 'preview'];

/** The problems of the list's markup in one page's text: [] when all hold (so the test can be run on planted pages). */
function listProblems(page) {
  const out = [];
  const section = '<section id="list" class="v-list" aria-label="Tasks and events" tabindex="-1"></section>';
  if (count(page, section) !== 1) out.push('the #list section is missing, repeated or changed');
  const main = /<main class="f-main">([\s\S]*?)<\/main>/.exec(page);
  if (main === null) return [...out, 'no <main>'];
  const inner = main[1];
  // #boot-fallback holds <noscript>...</noscript> and ends with its own </div>: the section follows that
  const afterFallback = inner.slice(inner.indexOf('</noscript>') + '</noscript>'.length);
  if (!/^\s*<\/div>\s*<section id="list"/.test(afterFallback)) out.push('#list does not follow #boot-fallback');
  const links = [...page.matchAll(/<link rel="stylesheet" href="styles\/([^"]+)\.css"/g)].map((m) => m[1]);
  if (JSON.stringify(links) !== JSON.stringify(SHEET_LINKS)) out.push(`the sheets are not linked in order: ${links.join(', ')}`);
  if ((page.match(/<button\b/g) || []).length !== 19) out.push('the page does not hold exactly 19 buttons'); // v1.9.0: Send feedback
  if ((page.match(/\shidden(?:\s|>)/g) || []).length !== 7) out.push('the page does not hold exactly 7 hidden attributes'); // Changes on purpose in v2.0.0: #notices lost its
  return out;
}

describe('the list section (v1.3.6, item 20)', () => {
  // Changes on purpose in v1.5.3: a thirteenth sheet, `styles/rail.css`.
  test('the real page holds #list after #boot-fallback and the thirteen sheets (fourteen stylesheet links with the fonts) in order', () => {
    assert.deepEqual(listProblems(read()), []);
  });

  test('planted: a missing section, a changed section, a section before the fallback and a sheet out of order fail', () => {
    const html = read();
    const section = '        <section id="list" class="v-list" aria-label="Tasks and events" tabindex="-1"></section>\n';
    assert.ok(html.includes(section));
    assert.deepEqual(listProblems(html.replace(section, '')), ['the #list section is missing, repeated or changed', '#list does not follow #boot-fallback']);
    assert.ok(listProblems(html.replace('tabindex="-1"></section>', '></section>')).includes('the #list section is missing, repeated or changed'));
    assert.ok(listProblems(html.replace(section, '').replace('        <div id="boot-fallback"', `${section}        <div id="boot-fallback"`)).includes('#list does not follow #boot-fallback'));
    const link = '  <link rel="stylesheet" href="styles/list.css" />\n';
    assert.ok(html.includes(link));
    assert.ok(listProblems(html.replace(link, '').replace('  <link rel="stylesheet" href="styles/settings.css" />\n', `${link}  <link rel="stylesheet" href="styles/settings.css" />\n`))
      .some((p) => p.startsWith('the sheets are not linked in order')));
    assert.ok(listProblems(html.replace(link, '')).some((p) => p.startsWith('the sheets are not linked in order')));
    const task = '  <link rel="stylesheet" href="styles/task.css" />\n';
    assert.ok(html.includes(task));
    assert.ok(listProblems(html.replace(task, '')).some((p) => p.startsWith('the sheets are not linked in order')), 'task.css is required');
    assert.ok(listProblems(html.replace(task, '').replace('  <link rel="stylesheet" href="styles/settings.css" />\n', `${task}  <link rel="stylesheet" href="styles/settings.css" />\n`))
      .some((p) => p.startsWith('the sheets are not linked in order')), 'task.css after overlays.css fails');
    const calendar = '  <link rel="stylesheet" href="styles/calendar.css" />\n';
    assert.ok(html.includes(calendar));
    assert.ok(listProblems(html.replace(calendar, '')).some((p) => p.startsWith('the sheets are not linked in order')), 'calendar.css is required');
    assert.ok(listProblems(html.replace(calendar, '').replace(task, `${calendar}${task}`)).some((p) => p.startsWith('the sheets are not linked in order')), 'calendar.css before task.css fails');
    const rail = '  <link rel="stylesheet" href="styles/rail.css" />\n';
    assert.ok(html.includes(rail));
    assert.ok(listProblems(html.replace(rail, '')).some((p) => p.startsWith('the sheets are not linked in order')), 'rail.css is required');
    assert.ok(listProblems(html.replace(rail, '').replace(calendar, `${rail}${calendar}`)).some((p) => p.startsWith('the sheets are not linked in order')), 'rail.css before calendar.css fails');
    assert.equal((html.match(/<link rel="stylesheet"/g) || []).length, 14, 'the fonts and the thirteen sheets');
  });

  test('planted: a seventeenth button or a ninth hidden attribute fails', () => {
    const html = read();
    assert.ok(listProblems(html.replace('<section id="list"', '<button type="button">x</button><section id="list"')).includes('the page does not hold exactly 19 buttons'));
    assert.ok(listProblems(html.replace('<section id="list" class="v-list"', '<section id="list" hidden class="v-list"')).length > 0);
  });
});

// ---------- v1.3.8: the notices area and the footer ----------

/** The problems of the notices markup in one page's text: [] when all hold (so the test can be run on planted pages). */
function noticesProblems(page) {
  const out = [];
  // Changes on purpose in v2.0.0: no `hidden` (its live region stays in the accessibility tree; data.css takes the empty area's box)
  const section = '<section id="notices" class="notices" aria-label="Notices">\n          <div class="notices-live" role="status" aria-live="polite"></div>\n        </section>';
  if (count(page, section) !== 1) out.push('the #notices section is missing, repeated or changed');
  const main = /<main class="f-main">([\s\S]*?)<\/main>/.exec(page);
  if (main === null) return [...out, 'no <main>'];
  const inner = main[1];
  const at = inner.indexOf('id="notices"');
  if (at === -1 || at < inner.indexOf('id="app-status"') || at > inner.indexOf('id="boot-fallback"')) out.push('#notices is not after #app-status and before #boot-fallback');
  // Changes on purpose in v1.7.0 (item 5): the update prompt is the fifth.
  if ((page.match(/aria-live="polite"/g) || []).length !== 5) out.push('the page does not hold exactly 5 polite live regions (the banner status, the notices, the toasts, the update prompt and the bulk bar\'s count)');
  if (count(page, '<kbd>Ctrl</kbd>+<kbd>S</kbd> export') !== 1) out.push("the footer does not hint Ctrl+S's export");
  return out;
}

describe('the notices area and the footer (v1.3.8, item 22)', () => {
  test('the real page holds #notices between #app-status and #boot-fallback, not hidden, with its polite live region', () => {
    assert.deepEqual(noticesProblems(read()), []);
  });

  test('planted: a missing, moved or hidden #notices, a missing live region and a footer without the hint fail', () => {
    const html = read();
    const section = '        <section id="notices" class="notices" aria-label="Notices">\n          <div class="notices-live" role="status" aria-live="polite"></div>\n        </section>\n';
    assert.ok(html.includes(section));
    assert.ok(noticesProblems(html.replace(section, '')).includes('the #notices section is missing, repeated or changed'));
    assert.ok(noticesProblems(html.replace('aria-label="Notices">', 'aria-label="Notices" hidden>')).includes('the #notices section is missing, repeated or changed'));
    assert.ok(noticesProblems(html.replace(' role="status" aria-live="polite"></div>\n        </section>', '></div>\n        </section>')).includes('the #notices section is missing, repeated or changed'));
    assert.ok(noticesProblems(html.replace(section, '').replace('        <section id="list"', `${section}        <section id="list"`)).includes('#notices is not after #app-status and before #boot-fallback'));
    assert.ok(noticesProblems(html.replace('<kbd>Ctrl</kbd>+<kbd>S</kbd> export • ', '')).includes("the footer does not hint Ctrl+S's export"));
  });
});

// ---------- v1.7.0: the update prompt (item 5) ----------

const PROMPT = '<div id="toasts" class="toast-host" role="status" aria-live="polite"></div>\n  <div id="update-prompt" class="update-prompt" role="status" aria-live="polite"></div>';

/** [] when the page holds the empty, polite #update-prompt right after #toasts (CSS hides it by that: `#toasts:not(:empty) + .update-prompt`). */
const promptProblems = (page) => (page.split(PROMPT).length === 2 ? [] : ['#update-prompt is not the empty status element right after #toasts']);

describe('the update prompt (v1.7.0, item 5)', () => {
  test('the real page holds it right after #toasts, empty and polite, without a tabindex or a hidden', () => {
    assert.deepEqual(promptProblems(read()), []);
  });

  test('planted: moved before #toasts, apart from it, not empty, or not a live region, it fails', () => {
    const html = read();
    const [toasts, prompt] = PROMPT.split('\n  ');
    for (const page of [
      html.replace(PROMPT, `${prompt}\n  ${toasts}`),
      html.replace(PROMPT, `${toasts}\n  <p></p>\n  ${prompt}`),
      html.replace('class="update-prompt" role="status" aria-live="polite"></div>', 'class="update-prompt" role="status" aria-live="polite"> </div>'),
      html.replace('class="update-prompt" role="status" aria-live="polite"', 'class="update-prompt"'),
    ]) {
      assert.notEqual(page, html);
      assert.deepEqual(promptProblems(page), ['#update-prompt is not the empty status element right after #toasts']);
    }
  });
});

// ---------- v1.4.3: the Search and Select buttons and the bulk bar (item 7) ----------

const BAR_BUTTONS = [
  ['bulk-complete', 'small', WORDS.bulkComplete, WORDS.bulkCompleteLabel],
  ['bulk-move', 'small', WORDS.bulkMove, WORDS.bulkMoveLabel],
  ['bulk-color', 'small', WORDS.bulkColor, WORDS.bulkColorLabel],
  ['bulk-delete', 'small danger-btn', WORDS.bulkDelete, WORDS.bulkDeleteLabel],
  ['bulk-cancel', 'ghost-btn small', WORDS.bulkCancel, WORDS.bulkCancelLabel],
];

/** The problems of the toolbar's new markup in one page's text: [] when all hold (so the test can be run on planted pages: it must be able to fail). */
function bulkProblems(page) {
  const out = [];
  const tools = /<div class="b-tools">\s*([\s\S]*?)\s*<\/div>/.exec(page);
  if (tools === null) return ['no .b-tools'];
  const ids = [...tools[1].matchAll(/<button\b[^>]*\sid="([^"]+)"/g)].map((m) => m[1]);
  if (JSON.stringify(ids) !== JSON.stringify(['search-button', 'select-button', 'event-button', 'more-button'])) out.push(`.b-tools holds ${ids.join(', ')}`);
  const search = `<button type="button" id="search-button" class="ghost-btn small" aria-label="Search tasks and events" hidden>${'\u{1F50D}'} Search</button>`;
  if (!tools[1].includes(search)) out.push('#search-button is not the brief\'s element');
  const select = `<button type="button" id="select-button" class="ghost-btn small" aria-label="${WORDS.selectLabel}" aria-pressed="false">${WORDS.selectButton}</button>`;
  if (!tools[1].includes(select)) out.push('#select-button is not the brief\'s element');
  if (!WORDS.selectButton.includes('Select') || !WORDS.selectLabel.includes('Select')) out.push('the Select label is not in its name');
  // #bulk-bar is #toolbar's next element sibling
  if (!/<div id="toolbar" class="b-toolbar">(?:(?!<section|<p )[^])*?<\/div>\n        <\/div>\n        <section id="bulk-bar"/.test(page)) out.push('#bulk-bar does not follow #toolbar directly');
  const bar = /<section id="bulk-bar" class="bulk" aria-label="Selected items" hidden>([\s\S]*?)<\/section>/.exec(page);
  if (bar === null) return [...out, 'no #bulk-bar section'];
  const inner = bar[1];
  const count = /<span id="bulk-count" class="bulk-count" aria-live="polite" aria-atomic="true"><b>0<\/b> selected<\/span>/;
  if (!count.test(inner)) out.push('#bulk-count is not the brief\'s element (polite and atomic)');
  if (WORDS.selectedCount(0) !== '0 selected') out.push('WORDS.selectedCount drifted from the count\'s text');
  const order = [...inner.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  if (JSON.stringify(order) !== JSON.stringify(['bulk-count', 'bulk-complete', 'bulk-move', 'bulk-color', 'bulk-delete', 'bulk-note', 'bulk-cancel'])) out.push(`the bar's ids are ${order.join(', ')}`);
  for (const [id, cls, text, name] of BAR_BUTTONS) {
    const menu = id === 'bulk-move' || id === 'bulk-color' ? ' aria-haspopup="menu" aria-expanded="false"' : '';
    const want = `<button type="button" id="${id}" class="${cls}" aria-label="${name}"${menu}>${text}</button>`;
    if (!inner.includes(want)) out.push(`#${id} is not ${want}`);
    const visible = text.replace(/^[^\p{L}]+/u, '').replace(/ [^\p{L}]+$/u, '');
    if (!name.includes(visible)) out.push(`#${id}: the visible label ${visible} is not in the name ${name}`);
  }
  if (!inner.includes(`<span id="bulk-note" class="bulk-note" hidden>${WORDS.bulkEventsNote}</span>`)) out.push('#bulk-note is not the brief\'s element');
  if (!inner.includes('<span class="grow"></span>')) out.push('no .grow spacer');
  return out;
}

describe('the Search and Select buttons and the bulk bar (v1.4.3, item 7)', () => {
  test('the real page: the four tools in order, #bulk-bar right after #toolbar, its texts and names equal WORDS', () => {
    assert.deepEqual(bulkProblems(read()), []);
  });

  test('#bulk-bar is inside <main class="f-main"> and the next element sibling of #toolbar (the search bar lands between them)', () => {
    const html = read();
    const main = html.match(/<main class="f-main">([\s\S]*?)<\/main>/)[1];
    assert.ok(main.indexOf('id="bulk-bar"') > main.indexOf('id="toolbar"'));
    assert.ok(main.indexOf('id="bulk-bar"') < main.indexOf('id="app-status"'));
    assert.equal(count(html, 'id="bulk-bar"'), 1);
  });

  test('planted: a moved, renamed or changed element fails', () => {
    const html = read();
    const bar = /        <section id="bulk-bar"[\s\S]*?<\/section>\n/.exec(html)[0];
    const swap = (a, b) => {
      assert.ok(html.includes(a), a);
      return html.replace(a, b);
    };
    const cases = [
      ['the bar after the list', html.replace(bar, '').replace('        <section id="list"', `${bar}        <section id="list"`), /does not follow #toolbar/],
      ['the bar gone', html.replace(bar, ''), /no #bulk-bar|does not follow/],
      ['the count not atomic', swap(' aria-atomic="true"><b>0</b>', '><b>0</b>'), /#bulk-count is not/],
      ['the count not polite', swap('class="bulk-count" aria-live="polite"', 'class="bulk-count"'), /#bulk-count is not/],
      ['Complete renamed', swap('aria-label="Complete selected tasks"', 'aria-label="Finish selected tasks"'), /#bulk-complete/],
      ['Move without aria-haspopup', swap('aria-label="Move selected items" aria-haspopup="menu"', 'aria-label="Move selected items"'), /#bulk-move/],
      ['Delete without danger-btn', swap('class="small danger-btn" aria-label="Delete selected items"', 'class="small" aria-label="Delete selected items"'), /#bulk-delete/],
      ['the note visible', swap('class="bulk-note" hidden>', 'class="bulk-note">'), /#bulk-note/],
      ['Search right of Select', html.replace(/            <button type="button" id="search-button"[^\n]*\n/, '').replace('            <button type="button" id="event-button"', `${/            <button type="button" id="search-button"[^\n]*\n/.exec(html)[0]}            <button type="button" id="event-button"`), /\.b-tools holds/],
      ['Search not hidden', swap('aria-label="Search tasks and events" hidden>', 'aria-label="Search tasks and events">'), /#search-button is not/],
      // v1.5.0: the switch's Calendar button is the first aria-pressed="false" now
      ['Select not pressed false', swap('aria-label="Select items" aria-pressed="false"', 'aria-label="Select items"'), /#select-button is not/],
    ];
    for (const [name, page, re] of cases) {
      const problems = bulkProblems(page);
      assert.ok(problems.some((p) => re.test(p)), `${name}: ${JSON.stringify(problems)}`);
    }
  });
});
