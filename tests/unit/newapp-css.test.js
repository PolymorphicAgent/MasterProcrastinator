// The new app's stylesheets (v1.3.1, item 4; v1.3.2, items 2 to 7): theme variables only. Every color of the new app is defined once, in
// styles/tokens.css (Midnight and Soft Light, the F3 values); no other stylesheet of styles/ has a hex color, a color function or a color
// keyword (the pattern of notice-css.test.js, which this copies), none has a url(), every var(--x) it uses is defined in tokens.css or
// declared in the same sheet, the font weights are the vendored ones (400, 600, 800), a button is never a gradient (U4), and [hidden] hides.
//
// Changes on purpose in v1.3.2: v1.3.1's one-rule tokens.css (Midnight from classic's preset, `--muted` #8892a6) is now two rules with F3's values
// (`--muted` #9aa4b8 in Midnight) and the derived tokens; styles/ holds seven sheets; the [hidden] rule and the body rule moved to base.css.
// Changes on purpose in fix loop 1 of v1.3.2: the focus ring is the new `--focus` token (Midnight #a78bfa, Soft Light #7c3aed), not
// `--primary-500`, and the banner's ring too; the contrast of every pair is judged in newapp-contrast.test.js.
// The judges run on planted sheets too, so they can fail.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { REPO_ROOT } from '../helpers/paths.js';

const STYLES = path.join(REPO_ROOT, 'styles');
const SHEETS = ['base.css', 'forms.css', 'header.css', 'layout.css', 'overlays.css', 'preview.css', 'tokens.css'];
/** The order next.html links them in (after the vendored fonts.css): tokens first, preview last so the banner's rules win ties. */
const LINK_ORDER = ['tokens.css', 'base.css', 'layout.css', 'header.css', 'forms.css', 'overlays.css', 'preview.css'];

const MIDNIGHT = {
  '--bg': '#0b1220', '--text': '#e6eef8', '--surface': '#151f32', '--surface-2': '#1c2a42', '--link': '#60a5fa', '--muted': '#9aa4b8',
  '--primary': '#6d28d9', '--primary-500': '#7c3aed', '--accent': '#6ee7b7', '--ring': '#6d28d9', '--focus': '#a78bfa', '--border': '#2e3a50',
  '--on-primary': '#ffffff', '--on-primary-500': '#ffffff', '--danger': '#f87171', '--warn': '#fbbf24',
  '--card-bg': 'color-mix(in oklab, var(--surface) 85%, #000000 15%)',
  '--card-shadow': '0 10px 30px #00000059',
  '--button-bg': 'color-mix(in oklab, var(--surface) 70%, var(--primary) 30%)',
  '--popover-shadow': '0 18px 50px #00000088',
  '--toast-shadow': '0 12px 40px #00000088',
  '--dialog-shadow': '0 30px 80px #00000099',
  '--backdrop': 'rgba(3, 6, 20, 0.6)',
  '--kbd-on-primary': '#00000022',
  '--title-cursor': '#00f5d4',
  '--glitch-fill': 'var(--text)',
  '--glitch-blend': 'screen',
  '--glitch-shadow': '3px 0 red, -4px 0 cyan, 0 5px blue',
  '--mono': "'Share Tech Mono', ui-monospace, Consolas, monospace",
  '--sans': "Inter, system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif",
};
const SOFT_LIGHT = {
  '--bg': '#f6f7fb', '--text': '#1a1a2e', '--surface': '#ffffff', '--surface-2': '#e8eaef', '--link': '#2460e4', '--muted': '#565d6b',
  '--primary': '#6d28d9', '--primary-500': '#7c3aed', '--accent': '#047857', '--ring': '#6d28d9', '--focus': '#7c3aed', '--border': '#d1d5db',
  '--danger': '#b91c1c', '--warn': '#b45309',
  '--card-bg': 'var(--surface)',
  '--card-shadow': '0 4px 12px #0000001a',
  '--button-bg': 'color-mix(in oklab, var(--surface) 86%, var(--primary) 14%)',
  '--glitch-fill': 'transparent',
  '--glitch-blend': 'multiply',
  '--glitch-shadow': '2px 0 rgba(255, 0, 60, 0.55), -3px 0 rgba(0, 190, 210, 0.6), 0 3px rgba(40, 60, 255, 0.4)',
};

const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const readRaw = (name) => fs.readFileSync(path.join(STYLES, name), 'utf8');
const readSheet = (name) => stripComments(readRaw(name));
const sheets = () => fs.readdirSync(STYLES).filter((f) => f.endsWith('.css')).sort();
const rulesOf = (css) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));
const squash = (s) => s.replace(/\s+/g, ' ').trim();

/** The hard-coded colors of a stylesheet's text (comments already removed), as strings. */
function colorProblems(css) {
  const out = [];
  for (const m of css.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) out.push(`hex ${m[0]}`);
  for (const m of css.matchAll(/\b(rgb|rgba|hsl|hsla|hwb|lab|lch|oklch|oklab|color)\(/g)) out.push(`function ${m[1]}(`);
  for (const m of css.matchAll(/(color|background|border[a-z-]*|outline|box-shadow|fill|stroke)\s*:([^;}]*)/gi)) {
    for (const k of m[2].matchAll(/\b(red|blue|green|black|white|gray|grey|orange|yellow|purple|pink|cyan|magenta|silver|navy|teal|lime|maroon|olive|aqua|fuchsia|gold|brown|crimson|indigo|violet|tomato|coral|salmon)\b/gi)) {
      out.push(`keyword ${k[0]}`);
    }
  }
  return out;
}

/** The var(--x) names a stylesheet uses. */
const usedVars = (css) => [...new Set([...css.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)].map((m) => m[1]))];
/** The custom properties a stylesheet declares. */
const declaredVars = (css) => new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
const TOKENS = () => declaredVars(readSheet('tokens.css'));

/** The font weights a sheet writes that are not 400, 600 or 800 (the vendored Inter weights), as strings. */
function weightProblems(css) {
  const out = [];
  for (const m of css.matchAll(/font-weight\s*:\s*([^;}]*)/gi)) {
    const v = m[1].trim();
    if (!['400', '600', '800'].includes(v)) out.push(`font-weight ${v}`);
  }
  for (const m of css.matchAll(/(?<![a-z-])font\s*:\s*([^;}]*)/gi)) {
    const value = m[1].replace(/var\([^)]*\)/g, '');
    for (const w of value.matchAll(/(?<![\d./#a-z-])(bold|bolder|lighter|[1-9]00)(?![\d.a-z%])/gi)) {
      if (!['400', '600', '800'].includes(w[1])) out.push(`font shorthand weight ${w[1]}`);
    }
  }
  return out;
}

/** Selectors that name a button or a -btn class and whose declarations hold a gradient (U4: solid buttons). */
function gradientButtonProblems(css) {
  return rulesOf(css).filter((r) => /button|-btn/.test(r.selector) && /gradient/i.test(r.body)).map((r) => `gradient in ${r.selector}`);
}

/** Every problem of one stylesheet (comments already removed), against the defined token names. */
function sheetProblems(name, css, tokenNames) {
  const out = [];
  if (name !== 'tokens.css') out.push(...colorProblems(css));
  if (/url\(/i.test(css)) out.push('url(');
  const own = declaredVars(css);
  for (const v of usedVars(css)) if (!tokenNames.has(v) && !own.has(v)) out.push(`undefined ${v}`);
  out.push(...weightProblems(css));
  out.push(...gradientButtonProblems(css));
  return out;
}

describe('styles/', () => {
  test('holds exactly the seven sheets, and next.html links them in order after the vendored fonts', () => {
    assert.deepEqual(sheets(), SHEETS);
    const html = fs.readFileSync(path.join(REPO_ROOT, 'next.html'), 'utf8');
    const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(links, ['vendor/fonts/2026-12-05/fonts.css', ...LINK_ORDER.map((f) => `styles/${f}`)]);
  });

  test('every stylesheet is free of the problems of item 2: colors outside tokens.css, url(, undefined variables, font weights, gradient buttons', () => {
    const tokens = TOKENS();
    for (const name of sheets()) assert.deepEqual(sheetProblems(name, readSheet(name), tokens), [], name);
  });

  test('tokens.css has exactly two rules, :root and :root[data-theme="light"], each variable once per rule', () => {
    const rules = rulesOf(readSheet('tokens.css'));
    assert.deepEqual(rules.map((r) => r.selector), [':root', ':root[data-theme="light"]']);
    const declared = (body) => [...body.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]);
    assert.deepEqual(declared(rules[0].body).sort(), Object.keys(MIDNIGHT).sort());
    assert.deepEqual(declared(rules[1].body).sort(), Object.keys(SOFT_LIGHT).sort());
    assert.equal(new Set(declared(rules[0].body)).size, declared(rules[0].body).length);
    assert.equal(new Set(declared(rules[1].body)).size, declared(rules[1].body).length);
  });

  test("Midnight's and Soft Light's values are F3's, with its contrast nudges, and color-scheme follows the mode", () => {
    const [dark, light] = rulesOf(readSheet('tokens.css'));
    const decl = (body) => Object.fromEntries([...body.matchAll(/(--[a-z0-9-]+|color-scheme)\s*:\s*([^;]*);/g)].map((m) => [m[1], squash(m[2])]));
    const d = decl(dark.body);
    const l = decl(light.body);
    assert.equal(d['color-scheme'], 'dark');
    assert.equal(l['color-scheme'], 'only light');
    for (const [v, value] of Object.entries(MIDNIGHT)) assert.equal(d[v], value, `Midnight ${v}`);
    for (const [v, value] of Object.entries(SOFT_LIGHT)) assert.equal(l[v], value, `Soft Light ${v}`);
  });

  test('every var(--x) used outside tokens.css is defined in tokens.css or declared in the same sheet', () => {
    const tokens = TOKENS();
    let used = 0;
    for (const name of sheets().filter((s) => s !== 'tokens.css')) {
      const css = readSheet(name);
      const own = declaredVars(css);
      for (const v of usedVars(css)) {
        used += 1;
        assert.ok(tokens.has(v) || own.has(v), `${name}: ${v} is not defined`);
      }
    }
    assert.ok(used >= 20, 'it reads the variables the sheets use');
  });

  test('[hidden] is display: none !important in base.css, and nowhere else', () => {
    assert.match(readSheet('base.css'), /\[hidden\]\s*\{[^}]*display:\s*none\s*!important/);
    assert.doesNotMatch(readSheet('preview.css'), /\[hidden\]/);
  });

  test('base.css: thin scrollbars, solid buttons, the primary button from the on-primary token, the focus ring', () => {
    const css = readSheet('base.css');
    assert.match(css, /scrollbar-width:\s*thin/);
    assert.match(css, /::-webkit-scrollbar\s*\{[^}]*width:\s*9px/);
    assert.match(css, /::-webkit-scrollbar-thumb\s*\{[^}]*var\(--ring\)/);
    assert.match(css, /\.primary-btn\s*\{[^}]*background:\s*var\(--primary\)/);
    assert.match(css, /\.primary-btn\s*\{[^}]*color:\s*var\(--on-primary\)/);
    assert.match(css, /:is\(button, a, input, select, textarea, summary, \[tabindex\]\):focus-visible\s*\{[^}]*2px solid var\(--focus\)/);
    assert.equal((css.match(/!important/g) || []).length, 1);
    assert.doesNotMatch(css, /gradient/);
  });

  test('layout.css: one width variable with clamp(), the rail hidden', () => {
    const css = readSheet('layout.css');
    assert.match(css, /#app\s*\{[^}]*--col:\s*clamp\(300px, 92vw, 760px\)/);
    assert.match(css, /grid-template-columns:\s*var\(--col\)/);
    assert.match(css, /\.rail\s*\{[^}]*display:\s*none/);
  });

  test('header.css: the reserved slot, the keyframes, the reduced-motion block, the 380 px title rule and the forced-colors block', () => {
    const css = readSheet('header.css');
    assert.match(css, /\.title-slot\s*\{[^}]*width:\s*calc\(21ch \+ 3px\)/);
    for (const k of ['typing', 'blink', 'glitch-color']) assert.match(css, new RegExp(`@keyframes ${k}\\b`), k);
    const reduced = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?\n\})\s*\n/)[1];
    assert.match(reduced, /\.typing-title\s*\{[^}]*animation:\s*none[^}]*width:\s*calc\(100% - 3px\)/);
    assert.match(css, /@keyframes typing\s*\{\s*from\s*\{[^}]*\}\s*to\s*\{\s*width:\s*calc\(100% - 3px\);/);
    assert.doesNotMatch(css, /\bwidth:\s*21ch\b/);
    assert.match(css, /:root\s*\{\s*--title-size:\s*min\(clamp\([^;]*calc\(\(100vw - 124px\) \/ 11\.34\)\);/);
    assert.match(reduced, /\.glitch-layer\s*\{[^}]*animation:\s*none/);
    assert.match(css, /@media \(max-width: 380px\)\s*\{\s*:root\s*\{\s*--title-size:\s*clamp\(12px, calc\(\(100vw - 124px\) \/ 11\.34\), 1\.35rem\)/);
    assert.match(css, /@media \(forced-colors: active\)\s*\{[^}]*\.b-bar,[^}]*\.prog-fill\s*\{[^}]*forced-color-adjust:\s*none/);
    assert.match(css, /\.typing-title\s*\{[^}]*linear-gradient\(var\(--title-cursor\), var\(--title-cursor\)\)/);
    assert.match(css, /\.glitch-layer\s*\{[^}]*user-select:\s*none/);
  });

  test('preview.css keeps the banner: the --focus focus ring, a solid --primary button with the --on-primary text, the actions row reserve, the real-mode rule', () => {
    const css = readSheet('preview.css');
    assert.match(css, /\.preview-button:focus-visible[^{]*\{[^}]*var\(--focus\)/);
    assert.match(css, /\.preview-button\s*\{[^}]*background:\s*var\(--primary\)/);
    assert.match(css, /\.preview-button\s*\{[^}]*color:\s*var\(--on-primary\)/);
    assert.match(css, /\.preview-button-secondary\s*\{[^}]*color:\s*var\(--text\)/);
    assert.match(css, /\.preview-banner-actions\s*\{[^}]*min-height:\s*calc\(1\.5em \+ 14px\)/);
    assert.match(css, /:root:has\(meta\[name="mp-mode"\]\[content="real"\]\) \.preview-banner\s*\{[^}]*display:\s*none/);
    assert.doesNotMatch(css, /gradient/);
  });
});

describe('the judges, on planted stylesheets (they can fail)', () => {
  const tokens = TOKENS();
  const problems = (name, css) => sheetProblems(name, css, tokens);
  test('colorProblems finds a hex, a function and a keyword', () => {
    assert.deepEqual(colorProblems('a { color: #fff; }'), ['hex #fff']);
    assert.deepEqual(colorProblems('a { background: rgb(1, 2, 3); }'), ['function rgb(']);
    assert.deepEqual(colorProblems('a { border: 1px solid red; }'), ['keyword red']);
    assert.deepEqual(colorProblems('a { color: var(--text); background: var(--bg); }'), []);
  });
  test('a hex in base.css, a color in layout.css, F3\'s data: URL cursor in header.css', () => {
    assert.deepEqual(problems('base.css', 'a { color: #fff; }'), ['hex #fff']);
    assert.ok(problems('layout.css', '.x { color: #fff; }').includes('hex #fff'));
    assert.ok(problems('header.css', ".t { background: url(\"data:image/svg+xml,%3Csvg%3E\") no-repeat; }").includes('url('));
    assert.deepEqual(problems('tokens.css', ':root { --x: #fff; }'), []);
  });
  test('a variable that no sheet defines, and one the same sheet declares', () => {
    assert.deepEqual(problems('base.css', 'a { color: var(--nope); }'), ['undefined --nope']);
    assert.deepEqual(problems('layout.css', '#app { --col: 1px; } a { width: var(--col); }'), []);
  });
  test('font weights: 500, bold and a shorthand 500 fail; 400, 600 and 800 pass', () => {
    assert.deepEqual(problems('base.css', 'a { font-weight: 500; }'), ['font-weight 500']);
    assert.deepEqual(problems('base.css', 'a { font-weight: bold; }'), ['font-weight bold']);
    assert.deepEqual(problems('base.css', 'a { font: 500 14px var(--sans); }'), ['font shorthand weight 500']);
    assert.deepEqual(problems('base.css', 'a { font: 600 14px/1.5 var(--sans); font-weight: 800; } b { font-weight: 400; font: 12px var(--mono); }'), []);
  });
  test('a gradient in a button rule fails, in the title does not', () => {
    assert.deepEqual(problems('base.css', '.primary-btn { background: linear-gradient(var(--primary), var(--accent)); }'), ['gradient in .primary-btn']);
    assert.deepEqual(problems('base.css', 'button:hover { background: linear-gradient(var(--primary), var(--accent)); }'), ['gradient in button:hover']);
    assert.deepEqual(problems('header.css', '.typing-title { background: linear-gradient(var(--text), var(--text)); }'), []);
  });
  test('a third rule in tokens.css and Soft Light with color-scheme: light are seen by the structure checks', () => {
    const three = `${readSheet('tokens.css')}\n:root[data-theme="x"] { --bg: red; }`;
    assert.equal(rulesOf(three).length, 3);
    const lightScheme = readSheet('tokens.css').replace('color-scheme: only light', 'color-scheme: light');
    assert.notEqual(rulesOf(lightScheme)[1].body.match(/color-scheme\s*:\s*([^;]*);/)[1], 'only light');
  });
});
