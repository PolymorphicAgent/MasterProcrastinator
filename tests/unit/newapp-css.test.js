// The new app's stylesheets (v1.3.1, item 4; v1.3.2, items 2 to 7): theme variables only. Every color of the new app is defined once, in
// styles/tokens.css (Midnight and Soft Light, the F3 values); no other stylesheet of styles/ has a hex color, a color function or a color
// keyword (the pattern of notice-css.test.js, which this copies), none has a url(), every var(--x) it uses is defined in tokens.css or
// declared in the same sheet, the font weights are the vendored ones (400, 600, 800), a button is never a gradient (U4), and [hidden] hides.
//
// Changes on purpose in v1.3.2: v1.3.1's one-rule tokens.css (Midnight from classic's preset, `--muted` #8892a6) is now two rules with F3's values
// (`--muted` #9aa4b8 in Midnight) and the derived tokens; styles/ holds seven sheets; the [hidden] rule and the body rule moved to base.css.
// Changes on purpose in fix loop 1 of v1.3.2: the focus ring is the new `--focus` token (Midnight #a78bfa, Soft Light #7c3aed), not
// `--primary-500`, and the banner's ring too; the contrast of every pair is judged in newapp-contrast.test.js.
// Changes on purpose in v1.3.3: styles/ holds eight sheets (`settings.css`, linked right after `overlays.css`), and the rules of `settings.css` the
// brief's item 17 fixes are asserted below: the selected tab's tint is the menu's (read from `overlays.css`), no tile tint, the pressed tile's
// ring without an `outline`, the box tints `newapp-contrast.test.js` judges, the dialog width, the unselected tab's transparent background and
// the forced-colors block.
// Changes on purpose in v1.3.4: forms.css holds the number input, F3's field labels, the switch, the range with its value bubble, the disabled rule and
// the reduced-motion and forced-colors blocks of those controls, settings.css the particle section's grid and the `.sl` padding that holds the widest
// bubble, and layout.css the `.particles` canvas rule; `particleCssProblems` below asserts them, on planted sheets too.
// Changes on purpose in v1.3.5: overlays.css ends with the "Pointer drag (v1.3.5)" block (item 9: the handle, the faded source, the ghost, the
// drop line, the drop cell, the forced-colors rules); `dragCssProblems` below asserts it, on planted sheets too.
// Changes on purpose in v1.3.6 (Part 2): overlays.css holds the `.menu .sws` rules of the menus' swatch items (item 15), before the toasts;
// `swatchCssProblems` below asserts them, on planted sheets too.
// Changes on purpose in v1.3.6 (Part 3): styles/ holds nine sheets (`list.css`, linked after `forms.css` and before `overlays.css`: the card, its action
// bar, the Completed accordion, the empty texts and the search bar) and `listCssProblems` below asserts its rules, on planted sheets too; layout.css makes
// `.app-status` visually hidden.
// Changes on purpose in v1.3.7: styles/ holds ten sheets (`task.css`, linked after `list.css` and before `overlays.css`: the task dialog's form grid, color input,
// icon and attachment rows) and `taskCssProblems` below asserts its rules, on planted sheets too.
// Changes on purpose in v1.3.8: styles/ holds eleven sheets (`data.css`, linked after `settings.css` and before `preview.css`: the Data tab's `.kv` rows and
// `.meter`, the backup rows, the notices, the import and restore dialogs' lines) and `dataCssProblems` below asserts its rules, on planted sheets too.
// Changes on purpose in v1.4.0 (item 15): list.css holds the event card (`.card.event`, `.evmark`, the date badge, `.evtag`, `.loc`, the past card without an `opacity`
// and the 560 px badge lines) and task.css the Task | Event segment, the time row and the forced-colors rule of the pressed button; `eventCssProblems` below asserts
// them, on planted sheets too.
// Changes on purpose in v1.4.1 (item 12): list.css holds the metaline's pieces (`.completed` in --accent, `.rembell`, the visually hidden `.rembell-text`), the check-off
// animation (`.card.completing`, its two keyframes with `transform` and `box-shadow` only, no `opacity`, 600 ms at most, `animation: none` in the one reduced-motion block,
// the hidden but placed handle) and task.css a task's time row beside the date and Remind me (`.rem-box`, `.rem-opt`, `.rem-custom`, `.rem-note`); `datesCssProblems` below
// asserts them, on planted sheets too.
// Changes on purpose in v1.4.2 (item 10): list.css holds the insert line (`.card .ins`, its dashed `::before`, the `.ins-btn` pill, the `lines` room under the last card, no chrome during
// a drag), `.card:focus-within`'s z-index, the dim rule of a bar button with `aria-disabled` (this also dims a blocked Dismiss or Restore, undimmed before), the two bar buttons
// hidden at 560 px, and the touch block's always-shown line with its pill at the left (centred again at 560 px); `moveCssProblems` below asserts them, on planted sheets too.
// Changes on purpose in v1.4.3 (item 13): list.css holds select mode (the selection box, the card's handle, checkbox, event mark and insert line hidden by `display`, the
// action bar hidden by `visibility`, the selected card, the bulk bar) and header.css the pressed Select and the toolbar's 480 px `margin-left: auto`; overlays.css and
// layout.css read `--bulk-room` (the toast's lift, the footer's room, the scroll padding); `selectCssProblems` below asserts them, on planted sheets too, and the
// cascade of the `.acts` hide is computed (a specificity and source-order check against the five rules that show the bar).
// Changes on purpose in v1.4.4 (item 8): task.css holds the saved tiles (`.tiles`, `.tile`, `.tw`, `.tx`) for the dialog and Settings › General; `tileCssProblems`
// below asserts them, on planted sheets too, and computes that a tile's centre is never under its × and a × never reaches the next tile.
// Changes on purpose in v1.4.4 (item 11): settings.css holds the row of General's default color and icon; `defaultsCssProblems` asserts that it wraps at 320 px.
// Changes on purpose in v1.5.0 (item 6): styles/ holds twelve sheets (`calendar.css`, linked after `task.css`: the calendar's panel, grid, chips, notes and the
// phone's dots); `calendarCssProblems` below asserts it, on planted sheets too.
// Changes on purpose in v1.6.0 (item 7): settings.css holds the theme editor's shadow picker (the 140 px circle, the only `touch-action: none` of the sheet,
// its tokens, the visually hidden status and the forced-colors rules); `pickerCssProblems` below asserts it, on planted sheets too.
// (item 9): and the editor's boxes, sample card and name; `editorCssProblems` asserts one column at 320 px, no fixed width, and the classes of theme-editor.js.
// Changes on purpose in v1.5.0 (item 7): header.css keeps the title's width (`min-width: 116px`, `margin: 0`), puts the switch at the left (`.b-toolbar .seg`) and gives
// the tools a row from 640 px down (the 480 px title row is gone); layout.css shows and hides by `#app[data-view]` alone and widens only #calendar (`--wide`);
// `switchCssProblems` below asserts them, on planted sheets too.
// Changes on purpose in v1.7.0 (item 5): overlays.css holds the update prompt (the toast's looks and place, no box while empty, hidden while a toast shows, above the
// bulk bar) and layout.css the room the page keeps for it; `promptCssProblems` below asserts them, on planted sheets too.
// The judges run on planted sheets too, so they can fail.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { APP_PAGE, REPO_ROOT } from '../helpers/paths.js';
import { HANDLE_CLASS, LINE_PX } from '../../src/ui/pointer-drag.js';

const STYLES = path.join(REPO_ROOT, 'styles');
const SHEETS = ['base.css', 'calendar.css', 'data.css', 'forms.css', 'header.css', 'layout.css', 'list.css', 'overlays.css', 'preview.css', 'rail.css', 'settings.css', 'task.css', 'tokens.css'];
/** The order index.html links them in (after the vendored fonts.css): tokens first, preview last so the banner's rules win ties. */
const LINK_ORDER = ['tokens.css', 'base.css', 'layout.css', 'header.css', 'forms.css', 'list.css', 'task.css', 'calendar.css', 'rail.css', 'overlays.css', 'settings.css', 'data.css', 'preview.css'];

const MIDNIGHT = {
  '--bg': '#0b1220', '--text': '#e6eef8', '--surface': '#151f32', '--surface-2': '#1c2a42', '--link': '#60a5fa', '--muted': '#9aa4b8',
  '--primary': '#6d28d9', '--primary-500': '#7c3aed', '--accent': '#6ee7b7', '--ring': '#6d28d9', '--focus': '#a78bfa', '--border': '#2e3a50',
  '--on-primary': '#ffffff', '--on-primary-500': '#ffffff', '--danger': '#f87171', '--warn': '#fbbf24',
  // v1.6.1: the checked switch's knob and the opened day's ring, each as the expression its rule had; only the engine sets them, under forced dark
  '--knob-on': 'var(--on-primary-500)',
  '--day-ring': 'color-mix(in oklab, var(--primary-500) 60%, var(--text))',
  '--card-bg': 'color-mix(in oklab, var(--surface) 85%, #000000 15%)',
  '--card-shadow': '0 10px 30px #00000059',
  '--button-bg': 'color-mix(in oklab, var(--surface) 70%, var(--primary) 30%)',
  '--popover-shadow': '0 18px 50px #00000088',
  '--toast-shadow': '0 12px 40px #00000088',
  '--dialog-shadow': '0 30px 80px #00000099',
  '--backdrop': 'rgba(3, 6, 20, 0.6)',
  '--kbd-on-primary': 'transparent', // Changes on purpose in v2.0.0: F3's #00000022 took the `N` hint under 4.5:1 in two presets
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
/**
 * v1.4.3: the variables a sheet may use without declaring: `--col` is #app's (layout.css; list.css and, v1.5.3, rail.css read it), `--bulk-room` is set on <html>
 * by src/ui/select-mode.js and, v2.0.0, `--header-room` by src/ui/header.js, each used only with a fallback. rail.css' `--rail` and `--wide` are declared in that sheet.
 */
const ELSEWHERE = new Set(['--col', '--bulk-room', '--header-room']);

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
  for (const v of usedVars(css)) if (!tokenNames.has(v) && !own.has(v) && !ELSEWHERE.has(v)) out.push(`undefined ${v}`);
  out.push(...weightProblems(css));
  out.push(...gradientButtonProblems(css));
  return out;
}

describe('styles/', () => {
  // Changes on purpose in v1.5.3: rail.css is the thirteenth.
  test('holds exactly the thirteen sheets, and index.html links them in order after the vendored fonts', () => {
    assert.deepEqual(sheets(), SHEETS);
    const html = fs.readFileSync(path.join(REPO_ROOT, APP_PAGE), 'utf8');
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
        assert.ok(tokens.has(v) || own.has(v) || ELSEWHERE.has(v), `${name}: ${v} is not defined`);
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

/** The tint percentage of the menu's hover and focus rule in overlays.css (`color-mix(in oklab, var(--primary) N%, transparent)`), or null. */
function menuTintOf(overlays) {
  const rule = rulesOf(overlays).find((r) => /^\.menu button:hover,\s*\.menu button:focus-visible$/.test(r.selector));
  const m = rule && /background:\s*color-mix\(in oklab,\s*var\(--primary\)\s+(\d+)%,\s*transparent\)/.exec(rule.body);
  return m ? Number(m[1]) : null;
}

/** The rules of styles/settings.css that the brief's item 17 fixes: [] when all hold. `menuTint` is the number the selected tab must equal. */
function settingsProblems(css, menuTint) {
  const out = [];
  const rules = rulesOf(css);
  const bodyOf = (selector) => rules.filter((r) => squash(r.selector) === selector).map((r) => squash(r.body)).join(' ');
  const tab = /background:\s*color-mix\(in oklab,\s*var\(--primary\)\s+(\d+)%,\s*transparent\)/.exec(bodyOf('.stabs [role="tab"][aria-selected="true"]'));
  if (!tab) out.push('the selected tab has no primary tint');
  else if (Number(tab[1]) !== menuTint) out.push(`the selected tab's tint is ${tab[1]}%, the menu's is ${menuTint}%`);
  if (!/background:\s*transparent/.test(bodyOf('.stabs [role="tab"]'))) out.push('an unselected tab is not background: transparent');
  for (const r of rules) {
    if (/\.theme-tile/.test(r.selector) && /background[^;]*color-mix/.test(r.body)) out.push(`a tile tint in ${squash(r.selector)}`);
  }
  if (/outline/.test(bodyOf('.theme-tile[aria-pressed="true"]'))) out.push('the pressed tile rule declares an outline');
  const pressed = bodyOf('.theme-tile[aria-pressed="true"]');
  if (!/border-color:\s*var\(--focus\)/.test(pressed) || !/box-shadow:\s*inset 0 0 0 1px var\(--focus\)/.test(pressed)) out.push('the pressed tile is not the --focus border and inset ring');
  const box = 'background: color-mix(in oklab, var(--surface-2) 50%, transparent)';
  for (const sel of ['.whatsnew', '.classic']) if (!bodyOf(sel).includes(box)) out.push(`${sel} background is not 50% --surface-2`);
  if (!bodyOf('.pill').includes('background: color-mix(in oklab, var(--accent) 12%, transparent)')) out.push('the pill is not 12% --accent');
  if (!/(^|\n)\s*dialog\.mp-settings\s*\{[^}]*width:\s*min\(880px, 94vw\)/.test(css)) out.push('dialog.mp-settings does not hold the width');
  const forced = /@media \(forced-colors: active\)\s*\{([\s\S]*?\n\})\s*\n/.exec(css);
  if (!forced || !/\.sw4\s*\{[^}]*forced-color-adjust:\s*none/.test(forced[1]) || !/aria-selected="true"\]\s*\{[^}]*border-left-color:\s*Highlight/.test(forced[1])) {
    out.push('the forced-colors block is missing or incomplete');
  }
  return out;
}

describe('styles/settings.css (v1.3.3, item 17)', () => {
  const overlays = readSheet('overlays.css');
  const css = readSheet('settings.css');

  test("the menu's tint is the number the selected tab must equal (20)", () => {
    assert.equal(menuTintOf(overlays), 20);
  });

  test('the rules of item 17 hold: tab tint, no tile tint, the pressed ring with no outline, the box and pill tints, the width, forced colors', () => {
    assert.deepEqual(settingsProblems(css, menuTintOf(overlays)), []);
  });

  test('the frame, the tabs and the 640 px layout of item 17', () => {
    assert.match(css, /dialog\.mp-settings \.dlg-body\s*\{[^}]*padding:\s*0;[^}]*overflow:\s*hidden;[^}]*display:\s*flex;[^}]*flex-direction:\s*column/);
    assert.match(css, /\.settings-wrap\s*\{[^}]*height:\s*min\(520px, 70dvh\)/);
    assert.doesNotMatch(css, /\.settings-wrap\s*\{[^}]*min-height:\s*min\(/);
    assert.match(css, /\.stabs\s*\{[^}]*width:\s*180px;[^}]*overflow-y:\s*auto/);
    assert.match(css, /\.spanel\s*\{[^}]*overflow:\s*auto/);
    assert.match(css, /\.spanel\[hidden\]\s*\{[^}]*display:\s*none/);
    assert.match(css, /\.spanel:focus-visible\s*\{[^}]*outline-offset:\s*-2px/);
    const narrow = /@media \(max-width: 640px\)\s*\{([\s\S]*?\n\})\s*\n/.exec(css)[1];
    assert.match(narrow, /\.settings-wrap\s*\{[^}]*flex-direction:\s*column/);
    assert.match(narrow, /\.stabs\s*\{[^}]*flex-direction:\s*row;[^}]*flex-wrap:\s*wrap/);
    assert.match(narrow, /aria-selected="true"\]\s*\{[^}]*border-bottom-color:\s*var\(--accent\)/);
  });

  test('the tiles: a 140px grid, no tick but on the pressed tile, hover cancels the brightness', () => {
    assert.match(css, /\.presets\s*\{[^}]*repeat\(auto-fill, minmax\(140px, 1fr\)\)/);
    assert.match(css, /\.theme-tile \.tick\s*\{[^}]*display:\s*none/);
    assert.match(css, /\.theme-tile\[aria-pressed="true"\] \.tick\s*\{[^}]*display:\s*inline/);
    assert.match(css, /\.theme-tile:not\(\[aria-pressed="true"\]\):hover\s*\{[^}]*filter:\s*none/);
  });

  test("a custom theme's wrapper (v1.6.0) takes the grid cell, the tile fills it, and its × stays inside the grid's gap", () => {
    assert.match(css, /\n\.theme-tw\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*minmax\(0, 1fr\);[^}]*min-width:\s*0;/);
    const gap = Number(/\.presets\s*\{[^}]*\bgap:\s*(\d+)px/.exec(css)[1]);
    const past = -Number(/\n\.tx\s*\{[^}]*right:\s*(-\d+)px/.exec(readSheet('task.css'))[1]);
    assert.ok(past > 0 && past < gap, `the × reaches ${past} px past its tile, the gap is ${gap} px`);
  });

  test('the focusable bodies of the About and What\'s new dialogs have their ring inside', () => {
    assert.match(css, /\.mp-about \.dlg-body:focus-visible,\s*\.mp-whatsnew \.dlg-body:focus-visible\s*\{[^}]*outline-offset:\s*-2px/);
  });
});

describe('the settings judge, on planted sheets (it can fail)', () => {
  const good = readSheet('settings.css');
  const problems = (css) => settingsProblems(css, 20);
  test('the real sheet passes', () => {
    assert.deepEqual(problems(good), []);
  });
  test('a 22% tab tint, a 16% tile tint, an outline on the pressed tile, a dropped forced-colors block, the bare .mp-settings width', () => {
    assert.ok(problems(good.replace('var(--primary) 20%, transparent', 'var(--primary) 22%, transparent'))[0].startsWith("the selected tab's tint is 22%"));
    assert.ok(problems(`${good}\n.theme-tile[aria-pressed="true"]:hover { background: color-mix(in oklab, var(--primary) 16%, var(--surface-2)); }`).includes('a tile tint in .theme-tile[aria-pressed="true"]:hover'));
    assert.ok(problems(good.replace('box-shadow: inset 0 0 0 1px var(--focus);', 'box-shadow: inset 0 0 0 1px var(--focus);\n  outline: 2px solid var(--focus);')).includes('the pressed tile rule declares an outline'));
    assert.ok(problems(good.replace('forced-color-adjust: none', 'forced-color-adjust: auto')).includes('the forced-colors block is missing or incomplete'));
    assert.ok(problems(good.replace('dialog.mp-settings {', '.mp-settings {')).includes('dialog.mp-settings does not hold the width'));
    assert.ok(problems(good.replace('background: transparent;\n  border: 0;', 'background: var(--surface);\n  border: 0;')).includes('an unselected tab is not background: transparent'));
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

// ---------- v1.3.4: Background particles ----------

/** The `@media <query> { ... }` blocks of a sheet (comments removed) whose condition is exactly `query`, as the text between the braces. */
function mediaBlocks(css, query) {
  const out = [];
  const head = `@media ${query}`;
  let at = css.indexOf(head);
  while (at !== -1) {
    const open = css.indexOf('{', at);
    let depth = 0;
    let i = open;
    for (; i < css.length; i += 1) {
      if (css[i] === '{') depth += 1;
      else if (css[i] === '}') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    out.push(css.slice(open + 1, i));
    at = css.indexOf(head, i);
  }
  return out;
}

/** What the brief's item 7 fixes in forms.css, settings.css and layout.css for the particle controls: [] when all hold. */
function particleCssProblems(forms, settings, layout) {
  const out = [];
  const rules = (css) => rulesOf(css);
  const bodyOf = (css, selector) => rules(css).filter((r) => squash(r.selector) === selector).map((r) => squash(r.body)).join(' ');
  const need = (css, selector, re, message) => {
    if (!re.test(bodyOf(css, selector))) out.push(message ?? `${selector}: ${re}`);
  };

  // the number input joins the text-input list
  const textRule = rules(forms).find((r) => /input\[type="text"\]/.test(r.selector));
  if (!textRule || !/input\[type="number"\]/.test(textRule.selector)) out.push('input[type="number"] is not in the text-input selector list');

  // F3's field labels
  need(forms, '.field', /display: grid;/, '.field is not a grid');
  need(forms, '.field', /gap: 6px;/);
  need(forms, '.field', /font-size: 13px;/);
  need(forms, '.field', /color: var\(--muted\);/);
  need(forms, '.field', /min-width: 0;/);
  need(forms, '.field', /align-content: start;/);
  const label = '.field > span:first-child, .flabel';
  need(forms, label, /font-size: 12px;/, 'the .flabel rule is missing or not 12px');
  need(forms, label, /letter-spacing: \.04em;/, 'the .flabel rule has no letter-spacing');
  need(forms, label, /color: var\(--muted\);/, 'the .flabel rule is not --muted');

  // the switch
  need(forms, '.switch', /background: color-mix\(in oklab, var\(--surface-2\) 70%, transparent\);/, 'the switch box is not the 70% --surface-2 tint');
  need(forms, '.switch', /border: 1px solid var\(--border\);/);
  need(forms, '.switch small', /color: var\(--muted\);/);
  need(forms, '.switch input', /background: var\(--surface\);/, 'the switch track at rest is not --surface');
  need(forms, '.switch input', /appearance: none;/);
  need(forms, '.switch input', /width: 40px;/);
  need(forms, '.switch input', /height: 22px;/);
  need(forms, '.switch input::after', /background: var\(--muted\);/, 'the knob at rest is not --muted');
  need(forms, '.switch input::after', /width: 16px;/);
  need(forms, '.switch input:checked', /background: var\(--primary-500\);/, 'the checked track is not --primary-500');
  need(forms, '.switch input:checked::after', /background: var\(--knob-on\);/, 'the checked knob is not --knob-on');
  need(forms, '.switch input:checked::after', /translateX\(18px\)/);

  // the range: a 16 px thumb in both engines, --accent with a --surface border
  need(forms, 'input[type="range"]', /appearance: none;/);
  need(forms, 'input[type="range"]', /height: 6px;/);
  for (const pseudo of ['::-webkit-slider-thumb', '::-moz-range-thumb']) {
    const sel = `input[type="range"]${pseudo}`;
    need(forms, sel, /width: 16px;/, `${pseudo} is not 16px wide`);
    need(forms, sel, /height: 16px;/, `${pseudo} is not 16px high`);
    need(forms, sel, /box-sizing: border-box;/, `${pseudo} is not border-box`);
    need(forms, sel, /background: var\(--accent\);/, `${pseudo} is not --accent`);
    need(forms, sel, /border: 2px solid var\(--surface\);/, `${pseudo} has no --surface border`);
  }

  // the bubble and its slider
  need(forms, '.sl', /display: grid;/);
  need(forms, '.slw', /position: relative;/);
  need(forms, '.slw', /padding-top: 30px;/);
  need(forms, '.slv', /background: var\(--primary\);/, 'the bubble is not --primary');
  need(forms, '.slv', /color: var\(--on-primary\);/, 'the bubble text is not --on-primary');
  need(forms, '.slv', /font-size: 12px;/);
  need(forms, '.slv', /font-weight: 600;/);
  need(forms, '.slv', /position: absolute;/);
  if (/opacity/.test(bodyOf(forms, '.slv'))) out.push('the bubble has an opacity (it is always shown)');
  need(forms, '.slw:hover .slv, .slw:focus-within .slv', /scale\(1\.08\)/, 'the bubble does not scale on hover and focus');
  need(forms, '.slinfo', /color: var\(--muted\);/);
  need(forms, '.slinfo', /font-size: 11px;/);
  need(forms, 'input:disabled', /opacity: \.45;/, 'input:disabled has no opacity .45');
  need(forms, 'input:disabled', /cursor: not-allowed;/);

  // reduced motion and forced colors
  const reduced = mediaBlocks(forms, '(prefers-reduced-motion: reduce)').join('\n');
  if (!/\.switch input,\s*\.switch input::after,\s*\.slv\s*\{[^}]*transition:\s*none/.test(reduced)) out.push('the reduced-motion block does not remove the switch and bubble transitions');
  const forced = mediaBlocks(forms, '(forced-colors: active)').join('\n');
  if (!/\.switch input,\s*input\[type="range"\]\s*\{[^}]*appearance:\s*auto/.test(forced)) out.push('the forced-colors block does not give the switch and the range appearance: auto');
  if (!/\.switch input::after\s*\{[^}]*content:\s*none/.test(forced)) out.push('the forced-colors block keeps the switch knob');
  if (!/select\s*\{[^}]*appearance:\s*auto/.test(forced)) out.push("the select's forced-colors rule is gone");

  // settings.css: the section and the padding that holds the widest bubble
  need(settings, '.particle-settings', /display: grid;/);
  need(settings, '.particle-settings', /gap: 12px;/);
  need(settings, '.particle-row', /display: flex;/);
  need(settings, '.particle-row', /flex-wrap: wrap;/);
  need(settings, '.particle-row', /align-items: end;/);
  need(settings, '.particle-row .field', /width: 14ch;/, 'Max is not 14ch wide');
  need(settings, '.sl > .flabel', /margin-inline: -24px;/, 'the Amount caption is not pulled back over the .sl padding');
  need(settings, '.sl', /padding-inline: 24px;/, '.sl does not hold the widest bubble (padding-inline: 24px)');

  // layout.css: the canvas
  for (const [re, message] of [
    [/position: fixed;/, '.particles is not fixed'], [/inset: 0;/, '.particles has no inset'], [/width: 100%;/, '.particles is not 100% wide'],
    [/height: 100%;/, '.particles is not 100% high'], [/z-index: -1;/, '.particles z-index is not -1'], [/pointer-events: none;/, '.particles takes pointer events'],
  ]) need(layout, '.particles', re, message);
  return out;
}

describe('the particle controls (v1.3.4, item 7)', () => {
  const forms = readSheet('forms.css');
  const settings = readSheet('settings.css');
  const layout = readSheet('layout.css');

  test('forms.css, settings.css and layout.css hold every rule of item 7', () => {
    assert.deepEqual(particleCssProblems(forms, settings, layout), []);
  });

  test('the knob, the thumb and the bubble are tokens: no color in the new rules, no url(), no gradient on the switch or the range', () => {
    const from = forms.indexOf('.field {');
    assert.ok(from > 0);
    const added = forms.slice(from);
    assert.deepEqual(colorProblems(added), []);
    assert.doesNotMatch(added, /url\(/);
    assert.doesNotMatch(added, /gradient/);
    assert.doesNotMatch(added, /#fff/i);
  });

  test('the bubble formula of bubbleLeft assumes a 16 px thumb, and both thumbs are 16 px', () => {
    assert.equal((forms.match(/width: 16px;\s*height: 16px;\s*box-sizing: border-box;/g) ?? []).length, 2);
  });
});

describe('the particle judge, on planted sheets (it can fail)', () => {
  const forms = readSheet('forms.css');
  const settings = readSheet('settings.css');
  const layout = readSheet('layout.css');
  const problems = (f = forms, s = settings, l = layout) => particleCssProblems(f, s, l);
  test('the real sheets pass', () => {
    assert.deepEqual(problems(), []);
  });
  test('a #fff knob when checked', () => {
    assert.deepEqual(problems(forms.replace('background: var(--knob-on);\n}', 'background: #fff;\n}')), ['the checked knob is not --knob-on']);
  });
  test('the forced-colors block dropped, and the reduced-motion block dropped', () => {
    const noForced = forms.replace(/@media \(forced-colors: active\) \{\n  \.switch input,[\s\S]*$/, '');
    assert.notEqual(noForced, forms);
    assert.deepEqual(problems(noForced), [
      'the forced-colors block does not give the switch and the range appearance: auto', 'the forced-colors block keeps the switch knob',
    ]);
    assert.deepEqual(problems(forms.replace('.switch input::after,\n  .slv {\n    transition: none;', '.switch input::after {\n    transition: none;')), [
      'the reduced-motion block does not remove the switch and bubble transitions',
    ]);
  });
  test('z-index 0 on the canvas', () => {
    assert.deepEqual(problems(forms, settings, layout.replace('z-index: -1;', 'z-index: 0;')), ['.particles z-index is not -1']);
  });
  test('the .flabel rule dropped', () => {
    const dropped = forms.replace(/\.field > span:first-child,\s*\.flabel \{[^}]*\}/, '');
    assert.notEqual(dropped, forms);
    assert.deepEqual(problems(dropped), ['the .flabel rule is missing or not 12px', 'the .flabel rule has no letter-spacing', 'the .flabel rule is not --muted']);
  });
  test('.sl without its inline padding, and a 18 px thumb in one engine', () => {
    assert.deepEqual(problems(forms, settings.replace('padding-inline: 24px;', 'padding-inline: 12px;')), ['.sl does not hold the widest bubble (padding-inline: 24px)']);
    assert.deepEqual(problems(forms.replace('input[type="range"]::-webkit-slider-thumb {\n  appearance: none;\n  -webkit-appearance: none;\n  width: 16px;', 'input[type="range"]::-webkit-slider-thumb {\n  appearance: none;\n  -webkit-appearance: none;\n  width: 18px;')), [
      '::-webkit-slider-thumb is not 16px wide',
    ]);
  });
  test('the number input out of the text-input list, the thumb color, the bubble color, the switch box tint', () => {
    assert.deepEqual(problems(forms.replace('input[type="number"],\n', '')), ['input[type="number"] is not in the text-input selector list']);
    assert.ok(problems(forms.replace(/(::-moz-range-thumb \{[^}]*)background: var\(--accent\)/, '$1background: var(--primary)')).includes('::-moz-range-thumb is not --accent'));
    assert.ok(problems(forms.replace('background: var(--primary);\n  color: var(--on-primary);\n  padding: 3px 9px', 'background: var(--accent);\n  color: var(--on-primary);\n  padding: 3px 9px')).includes('the bubble is not --primary'));
    assert.ok(problems(forms.replace('var(--surface-2) 70%, transparent', 'var(--surface-2) 50%, transparent')).includes('the switch box is not the 70% --surface-2 tint'));
  });
});

// ---------- v1.3.5: Pointer drag ----------

/** What the brief's item 9 fixes in overlays.css for the pointer drag block: [] when all hold. `linePx` and `handleClass` come from the module. */
function dragCssProblems(css, linePx, handleClass) {
  const out = [];
  // The forced-colors block that holds the drop line's rule is cut out first, so a selector in it never joins the main rule's body.
  const forcedBlocks = mediaBlocks(css, '(forced-colors: active)').filter((b) => b.includes('.drop-line'));
  let main = css;
  for (const b of forcedBlocks) main = main.replace(b, '');
  const mainRules = rulesOf(main);
  const bodyOf = (rules, selector) => rules.filter((r) => squash(r.selector) === selector).map((r) => squash(r.body)).join(' ');
  const need = (rules, selector, decls, where = '') => {
    const body = bodyOf(rules, selector);
    if (body === '') {
      out.push(`${where}${selector} has no rule`);
      return;
    }
    for (const d of decls) if (!body.includes(`${d};`)) out.push(`${where}${selector} lacks ${d}`);
  };
  need(mainRules, `.${handleClass}`, ['touch-action: none', 'cursor: grab', 'user-select: none', '-webkit-user-select: none', '-webkit-touch-callout: none']);
  need(mainRules, `.${handleClass}, .${handleClass} *`, ['-webkit-user-drag: none']);
  need(mainRules, ':root[data-dragging], :root[data-dragging] *', ['cursor: grabbing', 'user-select: none', '-webkit-user-select: none']);
  need(mainRules, '.dragging-src', ['opacity: 0.35']);
  need(mainRules, '.drag-ghost', ['position: fixed', 'margin: 0', 'list-style: none']);
  need(mainRules, ':root .drag-ghost[data-drag-mode]', ['z-index: 700', 'pointer-events: none', 'opacity: 0.95', 'box-shadow: var(--popover-shadow)']);
  need(mainRules, ':root .drag-ghost[data-drag-mode="cells"]', ['max-width: 210px', 'transform: rotate(-2deg)', 'box-shadow: var(--card-shadow)']);
  need(mainRules, '.drop-line', ['position: fixed', 'z-index: 710', `height: ${linePx}px`, 'border-radius: 2px', 'background: var(--accent)', 'pointer-events: none']);
  need(mainRules, ':root [data-drop-target]', ['outline: 2px dashed var(--accent)', 'outline-offset: -3px', 'background: color-mix(in oklab, var(--accent) 12%, var(--surface))']);
  // The class whose rule holds touch-action: none is the module's handle class (a handle with another name would scroll the page under a touch).
  const touchClasses = mainRules.filter((r) => /touch-action:\s*none/.test(r.body) && /^\.[a-z-]+$/.test(squash(r.selector))).map((r) => squash(r.selector).slice(1));
  if (!touchClasses.includes(handleClass)) out.push(`no class rule with touch-action: none is .${handleClass}`);
  if (forcedBlocks.length !== 1) out.push('the forced-colors block of the drop line is missing or repeated');
  else {
    const forced = rulesOf(forcedBlocks[0]);
    need(forced, '.drop-line', ['forced-color-adjust: none', 'background: Highlight'], 'forced-colors: ');
    need(forced, '.drag-ghost', ['outline: 2px solid CanvasText'], 'forced-colors: ');
    need(forced, ':root [data-drop-target]', ['outline-color: Highlight'], 'forced-colors: ');
  }
  if (/!important/.test(css)) out.push('overlays.css has an !important');
  return out;
}

describe('the pointer drag block (v1.3.5, item 9)', () => {
  const overlays = readSheet('overlays.css');

  test('overlays.css holds every declaration of item 9, with the line as high as LINE_PX and the handle class the module names', () => {
    assert.deepEqual(dragCssProblems(overlays, LINE_PX, HANDLE_CLASS), []);
  });

  test('the block comes after the toasts, at the end of overlays.css', () => {
    assert.ok(overlays.indexOf('.toast-action') < overlays.indexOf('.drag-handle'));
    assert.ok(overlays.indexOf('.drag-handle') > 0 && overlays.trimEnd().endsWith('}'));
  });

  test('the thirteen sheets are in name and order, and the block adds no color literal, url( or gradient', () => {
    assert.deepEqual(sheets(), SHEETS);
    const html = fs.readFileSync(path.join(REPO_ROOT, APP_PAGE), 'utf8');
    assert.deepEqual([...html.matchAll(/<link rel="stylesheet" href="styles\/([^"]+)"/g)].map((m) => m[1]), LINK_ORDER);
    const block = overlays.slice(overlays.indexOf('.drag-handle'));
    assert.deepEqual(colorProblems(block), []);
    assert.doesNotMatch(block, /url\(|gradient|#[0-9a-f]{3}/i);
  });
});

describe('the pointer drag judge, on planted sheets (it can fail)', () => {
  const good = readSheet('overlays.css');
  const problems = (css, line = LINE_PX, handle = HANDLE_CLASS) => dragCssProblems(css, line, handle);
  test('the real sheet passes', () => {
    assert.deepEqual(problems(good), []);
  });
  test('without touch-action: none the handle is named', () => {
    const planted = good.replace('  touch-action: none;\n  cursor: grab;', '  cursor: grab;');
    assert.notEqual(planted, good);
    assert.deepEqual(problems(planted), ['.drag-handle lacks touch-action: none', 'no class rule with touch-action: none is .drag-handle']);
  });
  test('a handle class the module renames is seen', () => {
    assert.deepEqual(problems(good, LINE_PX, 'grip'), ['.grip has no rule', '.grip, .grip * has no rule', 'no class rule with touch-action: none is .grip']);
  });
  test('the forced-colors block dropped, and one rule of it dropped', () => {
    const noForced = good.replace(/@media \(forced-colors: active\) \{\n  \.drop-line \{[\s\S]*?\n\}\n/, '');
    assert.notEqual(noForced, good);
    assert.deepEqual(problems(noForced), ['the forced-colors block of the drop line is missing or repeated']);
    const noGhost = good.replace('  .drag-ghost {\n    outline: 2px solid CanvasText;\n  }\n\n', '');
    assert.notEqual(noGhost, good);
    assert.deepEqual(problems(noGhost), ['forced-colors: .drag-ghost has no rule']);
  });
  test("the line's background changed to --primary, its height out of step with LINE_PX", () => {
    const line = good.replace('  border-radius: 2px;\n  background: var(--accent);', '  border-radius: 2px;\n  background: var(--primary);');
    assert.notEqual(line, good);
    assert.deepEqual(problems(line), ['.drop-line lacks background: var(--accent)']);
    assert.deepEqual(problems(good, 4), ['.drop-line lacks height: 4px']);
  });
  test('a #000a shadow on the ghost fails the colour rule, and an !important fails the block', () => {
    const shadow = good.replace('box-shadow: var(--popover-shadow);\n}\n\n:root .drag-ghost[data-drag-mode="cells"]', 'box-shadow: 0 10px 30px #000a;\n}\n\n:root .drag-ghost[data-drag-mode="cells"]');
    assert.notEqual(shadow, good);
    assert.deepEqual(colorProblems(shadow.slice(shadow.indexOf('.drag-handle'))), ['hex #000a']);
    assert.ok(problems(shadow).includes(':root .drag-ghost[data-drag-mode] lacks box-shadow: var(--popover-shadow)'));
    assert.deepEqual(problems(good.replace('opacity: 0.35;', 'opacity: 0.35 !important;')), ['.dragging-src lacks opacity: 0.35', 'overlays.css has an !important']);
  });
  test("the ghost's look at the weight of a card rule (a bare .drag-ghost) fails, and so does the popover shadow on the chip", () => {
    const light = good.replace(':root .drag-ghost[data-drag-mode] {', '.drag-ghost {');
    assert.notEqual(light, good);
    assert.ok(problems(light).includes(':root .drag-ghost[data-drag-mode] has no rule'));
    const smudge = good.replace('transform: rotate(-2deg);\n  box-shadow: var(--card-shadow);', 'transform: rotate(-2deg);');
    assert.notEqual(smudge, good);
    assert.deepEqual(problems(smudge), [':root .drag-ghost[data-drag-mode="cells"] lacks box-shadow: var(--card-shadow)']);
  });
  test('the drop cell tint changed to 40% and its outline dropped', () => {
    assert.ok(problems(good.replace('var(--accent) 12%, var(--surface)', 'var(--accent) 40%, var(--surface)')).includes(
      ':root [data-drop-target] lacks background: color-mix(in oklab, var(--accent) 12%, var(--surface))'));
    assert.ok(problems(good.replace('outline: 2px dashed var(--accent);', '')).includes(':root [data-drop-target] lacks outline: 2px dashed var(--accent)'));
  });
});

// ---------- v1.3.6: the swatch rows of the menus ----------

/** What the brief's item 15 fixes in overlays.css for `.menu .sws` and its swatch buttons: [] when all hold. `css` has its comments removed. */
function swatchCssProblems(css) {
  const out = [];
  const rules = rulesOf(css.replace(/@media \(forced-colors: active\) \{[\s\S]*?\n\}\n/g, (m) => (m.includes('.sws') ? '' : m)));
  const bodyOf = (selector) => rules.filter((r) => squash(r.selector) === selector).map((r) => squash(r.body)).join(' ');
  const need = (selector, decls) => {
    const body = bodyOf(selector);
    if (body === '') {
      out.push(`${selector} has no rule`);
      return;
    }
    for (const d of decls) if (!body.includes(`${d};`)) out.push(`${selector} lacks ${d}`);
  };
  need('.menu .sws', ['display: flex', 'gap: 8px', 'flex-wrap: wrap', 'padding: 8px 10px']);
  need('.menu .sws button', [
    '--c: var(--primary)', '--on-c: var(--on-primary)', 'width: 26px', 'height: 26px', 'padding: 0', 'border-radius: 50%', 'background: var(--c)',
    'border: 2px solid var(--surface)',
    // v1.4.4: a saved color near --surface keeps an edge, as in the dialog's tiles
    'box-shadow: 0 0 0 1px var(--border)',
  ]);
  // The menu's own hover and focus tint must never cover the color: the swatch keeps its background there (and comes later in the sheet).
  need('.menu .sws button:hover, .menu .sws button:focus-visible', ['background: var(--c)']);
  need('.menu .sws .sw-mark', ['color: var(--on-c)']);
  need('.menu .sws .sw-mark.off', ['visibility: hidden']);
  const at = (needle) => css.indexOf(needle);
  if (!(at('.menu .sws button {') > at('.menu button:hover'))) out.push('the swatch rule comes before the menu hover rule');
  // The focus ring of base.css stays: nothing here removes an outline.
  for (const r of rules.filter((x) => x.selector.includes('.sws'))) {
    if (/outline\s*:\s*(none|0)\b/.test(r.body)) out.push(`${squash(r.selector)} removes the outline`);
    if (/\bopacity\s*:/.test(r.body)) out.push(`${squash(r.selector)} sets an opacity`);
  }
  const forced = mediaBlocks(css, '(forced-colors: active)').filter((b) => b.includes('.sws'));
  if (forced.length !== 1) out.push('the forced-colors block of the swatches is missing or repeated');
  else {
    const body = squash(rulesOf(forced[0]).filter((r) => squash(r.selector) === '.menu .sws button').map((r) => r.body).join(' '));
    for (const d of ['forced-color-adjust: none', 'border-color: CanvasText']) if (!body.includes(`${d};`)) out.push(`forced-colors: .menu .sws button lacks ${d}`);
  }
  return out;
}

describe('the menus\' swatch rows (v1.3.6, item 15)', () => {
  const overlays = readSheet('overlays.css');

  test('overlays.css holds every declaration of the swatch rules', () => {
    assert.deepEqual(swatchCssProblems(overlays), []);
  });

  test('the swatch rules add no color literal, url( or gradient, and the sheet is still free of every problem of item 2', () => {
    const block = overlays.slice(overlays.indexOf('.menu .sws {'), overlays.indexOf('.toast {'));
    assert.ok(block.length > 100);
    assert.deepEqual(colorProblems(block), []);
    assert.doesNotMatch(block, /url\(|gradient|#[0-9a-f]{3}/i);
    assert.deepEqual(sheetProblems('overlays.css', overlays, TOKENS()), []);
  });

  test('--c and --on-c are declared in overlays.css itself (the sheet need not borrow them)', () => {
    const own = declaredVars(overlays);
    assert.ok(own.has('--c') && own.has('--on-c'));
  });
});

describe('the swatch judge, on planted sheets (it can fail)', () => {
  const good = readSheet('overlays.css');
  const problems = (css) => swatchCssProblems(css);
  test('the real sheet passes', () => {
    assert.deepEqual(problems(good), []);
  });
  test('without --on-c declared on the button, and without --c', () => {
    const noOn = good.replace('  --on-c: var(--on-primary);\n  display: grid;', '  display: grid;');
    assert.notEqual(noOn, good);
    assert.deepEqual(problems(noOn), ['.menu .sws button lacks --on-c: var(--on-primary)']);
    const noC = good.replace('  --c: var(--primary);\n  --on-c', '  --on-c');
    assert.notEqual(noC, good);
    assert.deepEqual(problems(noC), ['.menu .sws button lacks --c: var(--primary)']);
  });
  test('a size other than 26 px, a square button and a border that is not the surface ring', () => {
    assert.ok(problems(good.replace('  width: 26px;', '  width: 24px;')).includes('.menu .sws button lacks width: 26px'));
    assert.ok(problems(good.replace('  border-radius: 50%;\n  background: var(--c);', '  border-radius: 6px;\n  background: var(--c);')).includes('.menu .sws button lacks border-radius: 50%'));
    assert.ok(problems(good.replace(/border: 2px solid var\(--surface\);(?=\s*box-shadow: 0 0 0 1px)/, 'border: 2px solid var(--border);')).includes('.menu .sws button lacks border: 2px solid var(--surface)'));
  });
  test('a swatch without its edge', () => {
    const flat = good.replace('  box-shadow: 0 0 0 1px var(--border);\n}\n\n.menu .sws button:hover', '}\n\n.menu .sws button:hover');
    assert.notEqual(flat, good);
    assert.deepEqual(problems(flat), ['.menu .sws button lacks box-shadow: 0 0 0 1px var(--border)']);
  });
  test('the hover rule that no longer keeps the color is found', () => {
    const planted = good.replace('.menu .sws button:focus-visible {\n  background: var(--c);\n}', '.menu .sws button:focus-visible {\n  filter: none;\n}');
    assert.notEqual(planted, good);
    assert.deepEqual(problems(planted), ['.menu .sws button:hover, .menu .sws button:focus-visible lacks background: var(--c)']);
  });
  test('an outline: none, an opacity, and the mark shown when unchecked', () => {
    const outline = good.replace('var(--border);\n}\n\n.menu .sws button:hover', 'var(--border);\n  outline: none;\n}\n\n.menu .sws button:hover');
    assert.notEqual(outline, good);
    assert.deepEqual(problems(outline), ['.menu .sws button removes the outline']);
    const opacity = good.replace('  line-height: 1;\n  font-weight: 600;', '  line-height: 1;\n  opacity: 0.8;\n  font-weight: 600;');
    assert.notEqual(opacity, good);
    assert.deepEqual(problems(opacity), ['.menu .sws .sw-mark sets an opacity']);
    assert.deepEqual(problems(good.replace('visibility: hidden;\n}\n\n@media (forced-colors: active) {\n  .menu .sws', 'visibility: visible;\n}\n\n@media (forced-colors: active) {\n  .menu .sws')),
      ['.menu .sws .sw-mark.off lacks visibility: hidden']);
  });
  test('the forced-colors block dropped, and its border color dropped', () => {
    const none = good.replace(/@media \(forced-colors: active\) \{\n  \.menu \.sws button \{[\s\S]*?\n\}\n/, '');
    assert.notEqual(none, good);
    assert.deepEqual(problems(none), ['the forced-colors block of the swatches is missing or repeated']);
    const noBorder = good.replace('    border-color: CanvasText;\n', '');
    assert.notEqual(noBorder, good);
    assert.deepEqual(problems(noBorder), ['forced-colors: .menu .sws button lacks border-color: CanvasText']);
  });
  test('a swatch rule placed before the menu hover rule loses the cascade tie and is found', () => {
    const moved = good.replace('.menu button:hover,\n.menu button:focus-visible {', '.menu .sws button {\n  display: grid;\n}\n\n.menu button:hover,\n.menu button:focus-visible {');
    assert.notEqual(moved, good);
    assert.deepEqual(problems(moved), ['the swatch rule comes before the menu hover rule']);
  });
  test('a #fff background on the swatch fails the colour rule', () => {
    const planted = good.replace('  background: var(--c);\n  color: var(--on-c);', '  background: #fff;\n  color: var(--on-c);');
    assert.notEqual(planted, good);
    assert.deepEqual(colorProblems(planted.slice(planted.indexOf('.menu .sws {'), planted.indexOf('.toast {'))), ['hex #fff']);
  });
});

// ---------- v1.3.6: the list's sheet ----------

/** What the brief's item 15 fixes in list.css: [] when all hold. `css` has its comments removed. */
function listCssProblems(css) {
  const out = [];
  const rules = rulesOf(css);
  const plain = rulesOf(css.replace(/@media [^{]*\{[\s\S]*?\n\}\n/g, ''));
  const bodyOf = (list, selector) => list.filter((r) => squash(r.selector) === selector).map((r) => squash(r.body)).join(' ');
  const need = (selector, decls) => {
    const body = bodyOf(plain, selector);
    if (body === '') {
      out.push(`${selector} has no rule`);
      return;
    }
    for (const d of decls) if (!body.includes(`${d};`)) out.push(`${selector} lacks ${d}`);
  };
  for (const r of rules) if (/#app\b/.test(r.selector)) out.push(`${squash(r.selector)} is scoped to #app`);
  need('.card', ['--c: var(--primary)', '--on-c: var(--on-primary)', 'min-width: 0', 'overflow-wrap: anywhere', 'backdrop-filter: blur(4px)',
    'background: color-mix(in oklab, var(--card-bg) 90%, transparent)']);
  need('.card .strip', ['background: var(--c)']);
  need('.card .content', ['min-width: 0']);
  need('.card .row', ['min-width: 0']);
  need('.card .title', ['min-width: 0', 'overflow-wrap: anywhere']);
  need('.card .desc', ['min-width: 0', 'overflow-wrap: anywhere']);
  need('.card .attachment-pill', ['min-width: 0', 'overflow-wrap: anywhere']);
  need('.card .due.overdue', ['color: var(--danger)', 'font-weight: 600']);
  need('.card .due.today', ['color: var(--warn)', 'font-weight: 600']);
  need('.card.done .title', ['text-decoration: line-through', 'color: var(--muted)']);
  need('.card .acts', ['position: absolute', 'top: -15px', 'right: 14px', 'opacity: 0', 'pointer-events: none']);
  need('.b-acc .card .acts', ['bottom: -15px']);
  need('.card:hover .acts, .card:focus-within .acts', ['opacity: 1', 'pointer-events: auto']);
  // FX6-5: the bar stays while its own menu is open (its own rule, so a browser without :has() keeps the hover rule), and no hover chrome shows in a drag
  need('.card .acts:has(button[aria-expanded="true"])', ['opacity: 1', 'pointer-events: auto']);
  need('[data-dragging] .card .acts', ['opacity: 0', 'pointer-events: none']);
  need('[data-dragging] .card:hover', ['border-color: var(--border)']);
  // the accordion's arrow is decoration: the plain declaration first (the fallback), then the same glyph with an empty alternative text
  const arrow = bodyOf(plain, '.b-acc summary::after');
  const plainAt = arrow.indexOf('content: "▸";');
  const altAt = arrow.indexOf('content: "▸" / "";');
  if (plainAt < 0 || altAt < 0 || plainAt > altAt) out.push('.b-acc summary::after lacks content: "▸" followed by content: "▸" / ""');
  need('.card .inline-mark', ['font-size: 12px', 'color: var(--warn)', 'border: 1px dashed var(--border)']);
  need('.b-acc summary', ['font-weight: 600']);
  need('.empty', ['color: var(--muted)', 'text-align: center']);
  need('.searchbar', ['display: flex', 'flex-wrap: wrap']);
  need('html', ['scrollbar-gutter: stable']);
  const handle = /width:\s*(\d+)px/.exec(bodyOf(plain, '.card .drag-handle'));
  if (handle === null || Number(handle[1]) < 24) out.push('the handle is under 24 px wide');
  // A completed card is never faded: no opacity on it or on a part of it (an opacity takes --muted under 4.5:1).
  for (const r of rules) {
    if (/\.done\b/.test(r.selector) && /\bopacity\s*:/.test(r.body)) out.push(`${squash(r.selector)} sets an opacity`);
    if (/\.drag-handle\b/.test(r.selector) && /\bopacity\s*:/.test(r.body)) out.push(`${squash(r.selector)} sets an opacity`);
  }
  const mq = (q) => mediaBlocks(css, q);
  if (mq('(prefers-reduced-motion: reduce)').length !== 1) out.push('the reduced-motion block is missing or repeated');
  else {
    const body = squash(rulesOf(mq('(prefers-reduced-motion: reduce)')[0]).map((r) => r.body).join(' '));
    if (!body.includes('transition: none;')) out.push('the reduced-motion block does not end the transitions');
  }
  const forced = mq('(forced-colors: active)');
  if (forced.length !== 1) out.push('the forced-colors block is missing or repeated');
  else {
    const strip = squash(rulesOf(forced[0]).filter((r) => squash(r.selector) === '.card .strip').map((r) => r.body).join(' '));
    if (!strip.includes('forced-color-adjust: none;')) out.push('forced-colors: .card .strip lacks forced-color-adjust: none');
    const card = squash(rulesOf(forced[0]).filter((r) => squash(r.selector) === '.card').map((r) => r.body).join(' '));
    if (!card.includes('border-color: CanvasText;')) out.push('forced-colors: .card lacks border-color: CanvasText');
  }
  // the shown-at-hover rule also holds where there is no hover
  const touch = mq('(hover: none)');
  if (touch.length !== 1 || !squash(touch[0]).includes('opacity: 1;')) out.push('the (hover: none) block does not show the action bar');
  return out;
}

describe('the list sheet (v1.3.6, item 15)', () => {
  const list = readSheet('list.css');

  test('list.css holds every rule of the brief, and is free of the problems of item 2', () => {
    assert.deepEqual(listCssProblems(list), []);
    assert.deepEqual(sheetProblems('list.css', list, TOKENS()), []);
  });

  test('no weight 500, no url(, no gradient, no color literal; the card background is a token mix', () => {
    assert.doesNotMatch(list, /font-weight\s*:\s*500|url\(|gradient/);
    assert.deepEqual(colorProblems(list.replace(/CanvasText/g, '')), []);
  });

  test('overlays.css makes the swatch circles 26 px (the menus half) and list.css does not repeat them', () => {
    assert.doesNotMatch(list, /\.sws/);
  });

  test('layout.css makes .app-status visually hidden and keeps it in the accessibility tree', () => {
    const body = squash(rulesOf(readSheet('layout.css')).filter((r) => squash(r.selector) === '.app-status').map((r) => r.body).join(' '));
    for (const d of ['position: absolute', 'width: 1px', 'height: 1px', 'overflow: hidden', 'clip-path: inset(50%)']) assert.ok(body.includes(`${d};`), d);
    assert.doesNotMatch(body, /display:\s*none|visibility:\s*hidden/);
  });
});

describe('the list judge, on planted sheets (it can fail)', () => {
  const good = readSheet('list.css');
  const problems = (css) => listCssProblems(css);
  const swap = (from, to) => {
    assert.ok(good.includes(from), `the sheet holds ${from}`);
    return good.replace(from, to);
  };

  test('a card selector scoped to #app fails', () => {
    assert.deepEqual(problems(swap('.card:hover {', '#app .card:hover {')), ['#app .card:hover is scoped to #app']);
  });

  test('--c or --on-c no longer declared on the card fails', () => {
    assert.deepEqual(problems(swap('  --c: var(--primary);\n  --on-c: var(--on-primary);\n  position: relative;', '  position: relative;')),
      ['.card lacks --c: var(--primary)', '.card lacks --on-c: var(--on-primary)']);
  });

  test('an opacity on a completed card (the F3 fade) fails', () => {
    assert.deepEqual(problems(swap('.card.done .title {', '.card.done {\n  opacity: .85;\n}\n\n.card.done .title {')), ['.card.done sets an opacity']);
  });

  test('an opacity on the handle fails, and a handle under 24 px fails', () => {
    assert.ok(problems(swap('  width: 24px;\n  margin: -4px 0;', '  width: 18px;\n  margin: -4px 0;')).includes('the handle is under 24 px wide'));
    assert.ok(problems(swap('  margin: -4px 0;\n  color: var(--muted);', '  margin: -4px 0;\n  opacity: .7;\n  color: var(--muted);')).includes('.card .drag-handle sets an opacity'));
  });

  test('an action bar that is hit-testable at rest fails', () => {
    assert.ok(problems(swap('  opacity: 0;\n  pointer-events: none;\n  transition: opacity .15s;', '  opacity: 0;\n  transition: opacity .15s;')).includes('.card .acts lacks pointer-events: none'));
  });

  test('FX6-5: the bar rule of an open menu, the drag rules and the accordion arrow\'s empty alternative text are pinned', () => {
    assert.ok(problems(swap('.card .acts:has(button[aria-expanded="true"]) {\n  opacity: 1;\n  pointer-events: auto;', '.card .acts:has(button[aria-expanded="true"]) {\n  pointer-events: auto;')).includes('.card .acts:has(button[aria-expanded="true"]) lacks opacity: 1'));
    assert.ok(problems(swap('[data-dragging] .card .acts {', '[data-dragging] .card .actions {')).includes('[data-dragging] .card .acts has no rule'));
    assert.ok(problems(swap('[data-dragging] .card:hover {\n  border-color: var(--border);', '[data-dragging] .card:hover {\n  border-color: var(--primary);')).includes('[data-dragging] .card:hover lacks border-color: var(--border)'));
    const noAlt = problems(swap('  content: "▸" / "";\n', ''));
    assert.deepEqual(noAlt, ['.b-acc summary::after lacks content: "▸" followed by content: "▸" / ""']);
    assert.deepEqual(problems(swap('  content: "▸";\n  content: "▸" / "";\n', '  content: "▸" / "";\n  content: "▸";\n')), ['.b-acc summary::after lacks content: "▸" followed by content: "▸" / ""'], 'the fallback goes first');
  });

  test('scrollbar-gutter dropped, the reduced-motion block dropped and the forced-colors block dropped fail', () => {
    assert.ok(problems(swap('  scrollbar-gutter: stable;\n', '  overflow-y: scroll;\n')).includes('html lacks scrollbar-gutter: stable'));
    assert.ok(problems(good.replace(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\n\}\n/, '')).includes('the reduced-motion block is missing or repeated'));
    assert.ok(problems(good.replace(/@media \(forced-colors: active\) \{[\s\S]*?\n\}\n/, '')).includes('the forced-colors block is missing or repeated'));
  });

  test('a long word that can widen the card (min-width or overflow-wrap dropped) fails', () => {
    assert.ok(problems(swap('.card .title {\n  margin: 0;\n  min-width: 0;', '.card .title {\n  margin: 0;')).includes('.card .title lacks min-width: 0'));
    assert.ok(problems(swap('  overflow-wrap: anywhere;\n  text-decoration: none;', '  text-decoration: none;')).includes('.card .attachment-pill lacks overflow-wrap: anywhere'));
  });

  test('the weight 500 of F3 and a color literal fail the sheet judge', () => {
    assert.deepEqual(sheetProblems('list.css', swap('font-weight: 600;\n}\n\n.card .due.today', 'font-weight: 500;\n}\n\n.card .due.today'), TOKENS()), ['font-weight 500']);
    assert.ok(sheetProblems('list.css', swap('color: var(--warn);\n  border: 1px dashed', 'color: #f59e0b;\n  border: 1px dashed'), TOKENS()).some((p) => /hex #f59e0b/.test(p)));
  });
});

// ---------- v1.3.7: the task dialog's sheet ----------

/** What the brief's item 17 fixes in task.css: [] when all hold. `css` has its comments removed. */
function taskCssProblems(css) {
  const out = [];
  const rules = rulesOf(css);
  const plain = rulesOf(css.replace(/@media [^{]*\{[\s\S]*?\n\}\n/g, ''));
  const bodyOf = (list, selector) => list.filter((r) => squash(r.selector) === selector).map((r) => squash(r.body)).join(' ');
  const need = (selector, decls) => {
    const body = bodyOf(plain, selector);
    if (body === '') {
      out.push(`${selector} has no rule`);
      return;
    }
    for (const d of decls) if (!body.includes(`${d};`)) out.push(`${selector} lacks ${d}`);
  };
  need('.fgrid', ['display: grid', 'grid-template-columns: 1fr 1fr', 'gap: 14px']);
  need('.span2', ['grid-column: 1 / -1']);
  // O4: the textarea's bounds; base.css' thin scrollbar applies, so no scrollbar rule of its own (F3's ::-webkit-scrollbar block is not ported)
  need('.mp-task textarea', ['min-height: 96px', 'max-height: 260px', 'resize: vertical', 'overflow-y: auto', 'line-height: 1.45']);
  if (/::-webkit-scrollbar|scrollbar-width|scrollbar-color/.test(css)) out.push('task.css sets a scrollbar of its own');
  // a long name wraps instead of widening the dialog (a 300-character name at 320 px)
  need('.mp-task .fgrid > *, .mp-task .task-files li, .mp-task .attachment-pill, .mp-task .row-inline > *', ['min-width: 0', 'overflow-wrap: anywhere']);
  need('.task-icon', ['width: 34px', 'height: 34px']);
  need('.task-files .icon-btn', ['min-width: 28px', 'min-height: 28px']);
  need('.task-error', ['color: var(--danger)']);
  // fix1 (U7-1, U7-3, U7-4): an invalid field has a token border; an attachment row is one line (the pill sized to its name and ellipsized, the note and the
  // button at the end); read-only text has no resize grip
  need('.mp-task [aria-invalid="true"]', ['border-color: var(--danger)']);
  need('.task-files li', ['display: flex', 'flex-wrap: nowrap']);
  need('.task-files li > .attachment-pill', ['display: block', 'flex: 0 1 auto', 'min-width: 0', 'overflow: hidden', 'white-space: nowrap', 'text-overflow: ellipsis']);
  need('.task-files li > .task-file-note', ['margin-left: auto']);
  need('.mp-task input[readonly], .mp-task textarea[readonly]', ['resize: none']);
  need('.task-reason', ['color: var(--text)', 'border-left: 3px solid var(--warn)']);
  for (const sel of ['.task-files .icon-btn']) {
    const m = /min-width:\s*(\d+)px/.exec(bodyOf(plain, sel));
    const h = /min-height:\s*(\d+)px/.exec(bodyOf(plain, sel));
    if (m === null || h === null || Number(m[1]) < 24 || Number(h[1]) < 24) out.push(`${sel} is under 24 px`);
  }
  const mq = (q) => mediaBlocks(css, q);
  const narrow = mq('(max-width: 560px)');
  if (narrow.length !== 1) out.push('the 560 px block is missing or repeated');
  else if (!squash(rulesOf(narrow[0]).filter((r) => squash(r.selector) === '.fgrid').map((r) => r.body).join(' ')).includes('grid-template-columns: 1fr;')) {
    out.push('the 560 px block does not make one column');
  }
  const motion = mq('(prefers-reduced-motion: reduce)');
  if (motion.length !== 1) out.push('the reduced-motion block is missing or repeated');
  else if (!squash(motion[0]).includes('transition: none;')) out.push('the reduced-motion block does not end the transitions');
  const forced = mq('(forced-colors: active)');
  if (forced.length !== 1) out.push('the forced-colors block is missing or repeated');
  else if (!squash(forced[0]).includes('forced-color-adjust: none;')) out.push('the forced-colors block lacks forced-color-adjust: none');
  for (const r of rules) if (/#app\b/.test(r.selector)) out.push(`${squash(r.selector)} is scoped to #app`);
  return out;
}

describe('the task sheet (v1.3.7, item 17)', () => {
  const task = readSheet('task.css');

  test('task.css holds every rule of the brief, and is free of the problems of item 2', () => {
    assert.deepEqual(taskCssProblems(task), []);
    assert.deepEqual(sheetProblems('task.css', task, TOKENS()), []);
  });

  test('no weight 500, no url(, no gradient, no color literal (system colors aside)', () => {
    assert.doesNotMatch(task, /font-weight\s*:\s*500|url\(|gradient/);
    assert.deepEqual(colorProblems(task.replace(/CanvasText/g, '')), []);
  });
});

describe('the task judge, on planted sheets (it can fail)', () => {
  const good = readSheet('task.css');
  const swap = (from, to) => {
    assert.ok(good.includes(from), `the sheet holds ${from}`);
    return good.replace(from, to);
  };

  test('a textarea without its bounds, or with a scrollbar rule of its own, fails', () => {
    assert.ok(taskCssProblems(swap('  max-height: 260px;\n', '')).includes('.mp-task textarea lacks max-height: 260px'));
    assert.ok(taskCssProblems(swap('  min-height: 96px;\n', '  min-height: 40px;\n')).includes('.mp-task textarea lacks min-height: 96px'));
    assert.ok(taskCssProblems(`${good}\ntextarea::-webkit-scrollbar { width: 8px; }\n`).includes('task.css sets a scrollbar of its own'));
    assert.ok(taskCssProblems(swap('  overflow-y: auto;\n  line-height', '  line-height')).includes('.mp-task textarea lacks overflow-y: auto'));
  });

  test('the one-column rule at 560 px, the gap and the 24 px targets are pinned', () => {
    assert.ok(taskCssProblems(swap(/@media \(max-width: 560px\) \{\n {2}\.fgrid \{[\s\S]*?\n\}\n/.exec(readSheet('task.css'))[0], '')).includes('the 560 px block is missing or repeated'));
    assert.ok(taskCssProblems(swap('  gap: 14px;\n}\n\n.span2', '  gap: 10px;\n}\n\n.span2')).includes('.fgrid lacks gap: 14px'));
    assert.ok(taskCssProblems(swap('  min-width: 28px;\n  min-height: 28px;', '  min-width: 20px;\n  min-height: 20px;')).includes('.task-files .icon-btn is under 24 px'));
  });

  test('a long word that can widen the dialog (min-width or overflow-wrap dropped), and a missing reduced-motion or forced-colors block, fail', () => {
    assert.ok(taskCssProblems(swap('  min-width: 0;\n  overflow-wrap: anywhere;\n}\n\n.row-inline', '  overflow-wrap: anywhere;\n}\n\n.row-inline'))
      .includes('.mp-task .fgrid > *, .mp-task .task-files li, .mp-task .attachment-pill, .mp-task .row-inline > * lacks min-width: 0'));
    assert.ok(taskCssProblems(good.replace(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\n\}\n/, '')).includes('the reduced-motion block is missing or repeated'));
    assert.ok(taskCssProblems(good.replace(/@media \(forced-colors: active\) \{[\s\S]*?\n\}\n/, '')).includes('the forced-colors block is missing or repeated'));
  });

  test('an invalid field with no token border, an attachment row that wraps or whose pill grows or does not ellipsize, and read-only text with a resize grip, fail (fix1)', () => {
    assert.ok(taskCssProblems(swap('[aria-invalid="true"] {\n  border-color: var(--danger);', '[aria-invalid="true"] {\n  border-color: var(--border);')).includes('.mp-task [aria-invalid="true"] lacks border-color: var(--danger)'));
    assert.ok(taskCssProblems(good.replace('[aria-invalid="true"] {', '[aria-invalidx="true"] {')).includes('.mp-task [aria-invalid="true"] has no rule'));
    assert.ok(taskCssProblems(swap('  flex-wrap: nowrap;\n  gap: 8px;', '  flex-wrap: wrap;\n  gap: 8px;')).includes('.task-files li lacks flex-wrap: nowrap'));
    assert.ok(taskCssProblems(swap('  flex: 0 1 auto;\n  min-width: 0;\n  overflow: hidden;', '  flex: 1 1 auto;\n  min-width: 0;\n  overflow: hidden;')).includes('.task-files li > .attachment-pill lacks flex: 0 1 auto'));
    assert.ok(taskCssProblems(swap('  text-overflow: ellipsis;\n}\n\n.task-files li > .attachment-pill img', '}\n\n.task-files li > .attachment-pill img')).includes('.task-files li > .attachment-pill lacks text-overflow: ellipsis'));
    assert.ok(taskCssProblems(swap('.task-files li > .task-file-note {\n  margin-left: auto;\n}', '.task-files li > .task-file-note {\n  color: var(--muted);\n}')).includes('.task-files li > .task-file-note lacks margin-left: auto'));
    assert.ok(taskCssProblems(swap('  border-style: dashed;\n  resize: none;', '  border-style: dashed;')).includes('.mp-task input[readonly], .mp-task textarea[readonly] lacks resize: none'));
  });

  test('a color literal fails the sheet judge', () => {
    assert.ok(sheetProblems('task.css', swap('color: var(--danger);\n  font-size: 13px;', 'color: #f87171;\n  font-size: 13px;'), TOKENS()).some((p) => /hex #f87171/.test(p)));
  });
});

// ---------- v1.3.8: the Data tab, the notices and the data dialogs ----------

/** The rules of styles/data.css that the brief's item 22 fixes: [] when all hold. */
function dataCssProblems(css) {
  const out = [];
  const rules = rulesOf(css);
  const plain = rulesOf(css.replace(/@media [^{]*\{[\s\S]*?\n\}\n/g, ''));
  const bodyOf = (list, selector) => list.filter((r) => squash(r.selector) === selector).map((r) => squash(r.body)).join(' ');
  const need = (selector, decls) => {
    const body = bodyOf(plain, selector);
    if (body === '') {
      out.push(`${selector} has no rule`);
      return;
    }
    for (const d of decls) if (!body.includes(`${d};`)) out.push(`${selector} lacks ${d}`);
  };
  // F3's rows and meter, on tokens
  need('.kv', ['display: flex', 'justify-content: space-between', 'border-bottom: 1px dashed var(--border)', 'min-width: 0']);
  need('.kv > span:first-child', ['color: var(--muted)']);
  need('.meter', ['height: 8px', 'background: var(--surface-2)', 'overflow: hidden']);
  need('.meter i', ['display: block', 'background: var(--accent)']);
  // a long name, cause or count wraps instead of widening the panel or the page
  need('.kv > span', ['min-width: 0', 'overflow-wrap: anywhere']);
  need('.completed-text, .copy-text', ['min-width: 0', 'overflow-wrap: anywhere']);
  need('.backup-main', ['min-width: 0', 'overflow-wrap: anywhere']);
  need('.notice-text, .notice-note', ['min-width: 0', 'overflow-wrap: anywhere']);
  need('.import-lines p, .import-body p', ['overflow-wrap: anywhere']);
  // a control disabled with a reason is dimmed and shows the not-allowed cursor, in the panel, the notices and the data dialogs; the hover does not brighten it
  need('.data-panel button[aria-disabled="true"], .data-panel .switch input[aria-disabled="true"], .notice button[aria-disabled="true"], .notice a[aria-disabled="true"], .mp-dialog .dlg-actions button[aria-disabled="true"]',
    ['opacity: .5', 'cursor: not-allowed', 'filter: none']);
  // a backup row is one line that wraps at a narrow width
  need('.backup-row', ['display: flex', 'flex-wrap: wrap']);
  // the notice: classic's translucent panel with a 4 px --warn left border, --danger for a write failure
  need('.notice', ['border-left: 4px solid var(--warn)', 'color: var(--text)']);
  if (!/color-mix\(in oklab, var\(--surface-2\) \d+%, transparent\)/.test(bodyOf(plain, '.notice'))) out.push('.notice is not a --surface-2 color-mix');
  need('.notice.danger', ['border-left-color: var(--danger)']);
  need('.import-alert, .foreign-alert', ['color: var(--danger)', 'border-left: 3px solid var(--danger)']);
  // every button of the sheet is a target of at least 24 px
  for (const sel of ['.kv button', '.backup-actions button', '.notice-actions button, .notice-backup button, .notice a.ghost-btn', '.welcome-copy button']) {
    const h = /min-height:\s*(\d+)px/.exec(bodyOf(plain, sel));
    if (h === null || Number(h[1]) < 24) out.push(`${sel} is under 24 px`);
  }
  const mq = (q) => mediaBlocks(css, q);
  const motion = mq('(prefers-reduced-motion: reduce)');
  if (motion.length !== 1) out.push('the reduced-motion block is missing or repeated');
  else if (!squash(motion[0]).includes('transition: none;')) out.push('the reduced-motion block does not end the transitions');
  const forced = mq('(forced-colors: active)');
  if (forced.length !== 1) out.push('the forced-colors block is missing or repeated');
  else if (!squash(forced[0]).includes('.meter i { background: Highlight;')) out.push('the forced-colors block does not repaint the meter fill');
  else if (!squash(forced[0]).includes('color: GrayText; border-color: GrayText;')) out.push('the forced-colors block does not repaint a disabled control');
  const narrow = mq('(max-width: 640px)');
  if (narrow.length !== 1) out.push('the 640 px block is missing or repeated');
  for (const r of rules) if (/#app\b/.test(r.selector)) out.push(`${squash(r.selector)} is scoped to #app`);
  return out;
}

describe('the data sheet (v1.3.8, item 22)', () => {
  const data = readSheet('data.css');

  test('data.css holds every rule of the brief, and is free of the problems of item 2', () => {
    assert.deepEqual(dataCssProblems(data), []);
    assert.deepEqual(sheetProblems('data.css', data, TOKENS()), []);
  });

  test('no weight 500, no url(, no gradient, no color literal (system colors aside)', () => {
    assert.doesNotMatch(data, /font-weight\s*:\s*500|url\(|gradient/);
    assert.deepEqual(colorProblems(data.replace(/CanvasText|Highlight|Mark|GrayText/g, '')), []);
  });

  test('every class the Data tab, the notices and the dialogs emit has a rule (the sheet and the modules agree)', () => {
    const src = (f) => fs.readFileSync(path.join(REPO_ROOT, 'src', 'ui', f), 'utf8');
    const emitted = new Set();
    for (const f of ['settings/data.js', 'notices.js', 'import.js', 'foreign.js', 'firstload.js']) {
      for (const m of src(f).matchAll(/make\('[a-z0-9]+', '([a-z0-9 -]+)'/g)) for (const c of m[1].split(' ')) emitted.add(c);
      for (const m of src(f).matchAll(/className = '([a-z0-9 -]+)'/g)) for (const c of m[1].split(' ')) emitted.add(c);
    }
    // classes of other sheets (buttons, forms, the hint line) and ones the module sets only as a marker
    const elsewhere = new Set(['ghost-btn', 'small', 'danger-btn', 'hint-line', 'check', 'switch', 'btn-text', 'file-name', 'notices-live', 'data-panel', 'sec-title']);
    const missing = [...emitted].filter((c) => !elsewhere.has(c) && !new RegExp(`\\.${c}(?![a-z0-9-])`).test(data));
    assert.deepEqual(missing, []);
  });
});

describe('the data judge, on planted sheets (it can fail)', () => {
  const good = readSheet('data.css');
  const swap = (from, to) => {
    assert.ok(good.includes(from), `the sheet holds ${from}`);
    return good.replace(from, to);
  };

  test('a row without its dashed border, a meter fill without --accent, and a notice border that is not --warn fail', () => {
    assert.ok(dataCssProblems(swap('  border-bottom: 1px dashed var(--border);\n  min-width: 0;\n}\n\n.kv > span {', '  min-width: 0;\n}\n\n.kv > span {')).includes('.kv lacks border-bottom: 1px dashed var(--border)'));
    assert.ok(dataCssProblems(swap('  background: var(--accent);\n  transition', '  background: var(--primary);\n  transition')).includes('.meter i lacks background: var(--accent)'));
    assert.ok(dataCssProblems(swap('border-left: 4px solid var(--warn);', 'border-left: 4px solid var(--border);')).includes('.notice lacks border-left: 4px solid var(--warn)'));
    assert.ok(dataCssProblems(swap('.notice.danger {\n  border-left-color: var(--danger);', '.notice.danger {\n  border-left-color: var(--warn);')).includes('.notice.danger lacks border-left-color: var(--danger)'));
  });

  test('a notice that is not a translucent --surface-2 mix fails', () => {
    assert.ok(dataCssProblems(swap('background: color-mix(in oklab, var(--surface-2) 85%, transparent);', 'background: var(--surface-2);')).includes('.notice is not a --surface-2 color-mix'));
  });

  test('a long word that can widen the panel (min-width or overflow-wrap dropped on a text cell) fails', () => {
    assert.ok(dataCssProblems(swap('.kv > span {\n  min-width: 0;\n  overflow-wrap: anywhere;\n}', '.kv > span {\n  min-width: 0;\n}')).includes('.kv > span lacks overflow-wrap: anywhere'));
    assert.ok(dataCssProblems(swap('.backup-main {\n  display: grid;\n  gap: 1px;\n  min-width: 0;', '.backup-main {\n  display: grid;\n  gap: 1px;')).includes('.backup-main lacks min-width: 0'));
    assert.ok(dataCssProblems(swap('.notice-text,\n.notice-note {\n  margin: 0;\n  min-width: 0;', '.notice-text,\n.notice-note {\n  margin: 0;')).includes('.notice-text, .notice-note lacks min-width: 0'));
  });

  test('a backup row that does not wrap, and buttons under 24 px, fail', () => {
    assert.ok(dataCssProblems(swap('  align-items: center;\n  flex-wrap: wrap;\n  gap: 8px 10px;', '  align-items: center;\n  gap: 8px 10px;')).includes('.backup-row lacks flex-wrap: wrap'));
    assert.ok(dataCssProblems(swap('.backup-actions button {\n  min-height: 28px;', '.backup-actions button {\n  min-height: 20px;')).includes('.backup-actions button is under 24 px'));
    assert.ok(dataCssProblems(swap('.kv button {\n  min-height: 28px;', '.kv button {\n  color: var(--text);')).includes('.kv button is under 24 px'));
  });

  test('a missing reduced-motion, forced-colors or 640 px block, and a rule scoped to #app, fail', () => {
    assert.ok(dataCssProblems(good.replace(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\n\}\n/, '')).includes('the reduced-motion block is missing or repeated'));
    assert.ok(dataCssProblems(good.replace(/@media \(forced-colors: active\) \{[\s\S]*?\n\}\n/, '')).includes('the forced-colors block is missing or repeated'));
    assert.ok(dataCssProblems(good.replace(/@media \(max-width: 640px\) \{[\s\S]*?\n\}\n/, '')).includes('the 640 px block is missing or repeated'));
    assert.ok(dataCssProblems(`${good}\n#app .kv { color: var(--text); }\n`).includes('#app .kv is scoped to #app'));
  });

  test('a color literal, a url( and a weight 500 fail the sheet judge', () => {
    assert.ok(sheetProblems('data.css', swap('color: var(--danger);\n  border-left: 3px solid var(--danger);', 'color: #f87171;\n  border-left: 3px solid var(--danger);'), TOKENS()).some((p) => /hex #f87171/.test(p)));
    assert.ok(sheetProblems('data.css', `${good}\n.x { background: url(a.png); }\n`, TOKENS()).includes('url('));
    assert.ok(sheetProblems('data.css', swap('.backup-label {\n  font-weight: 600;', '.backup-label {\n  font-weight: 500;'), TOKENS()).includes('font-weight 500'));
  });
});

// ---------- v1.4.0: the event card, the Past section's look, the segment and the time row ----------

/** What item 15 fixes in list.css and task.css: [] when all hold. Both arguments have their comments removed. */
function eventCssProblems(list, task) {
  const out = [];
  const bodyIn = (css, selector) => rulesOf(css.replace(/@media [^{]*\{[\s\S]*?\n\}\n/g, '')).filter((r) => squash(r.selector) === selector).map((r) => squash(r.body)).join(' ');
  const need = (css, name, selector, decls) => {
    const body = bodyIn(css, selector);
    if (body === '') {
      out.push(`${name}: ${selector} has no rule`);
      return;
    }
    // a whole declaration: `width: 0;` is not found inside `min-width: 0;`
    for (const d of decls) if (!` ${body}`.includes(` ${d};`)) out.push(`${name}: ${selector} lacks ${d}`);
  };
  need(list, 'list.css', '.card .evmark', ['display: grid', 'width: 20px', 'height: 20px', 'color: var(--accent)']);
  need(list, 'list.css', '.card .datebadge', ['overflow: hidden', 'background: var(--surface)', 'border-color: color-mix(in oklab, var(--c) 60%, var(--border))']);
  // F3's #111 month text is a literal that fails on a dark color: the month is the card's own --on-c over --c
  need(list, 'list.css', '.card .datebadge b', ['background: var(--c)', 'color: var(--on-c)', 'font: 600 9px/14px var(--sans)']);
  need(list, 'list.css', '.card .datebadge span', ['color: var(--text)', 'font: 600 17px/26px var(--sans)']);
  need(list, 'list.css', '.card .loc', ['min-width: 0', 'overflow-wrap: anywhere', 'color: var(--muted)']);
  need(list, 'list.css', '.card .evtag', ['border: 1px solid var(--c)', 'background: color-mix(in oklab, var(--c) 18%, transparent)', 'color: var(--text)', 'text-transform: uppercase']);
  need(list, 'list.css', '.card.event', ['background: color-mix(in oklab, var(--c) 9%, var(--card-bg))', 'border-style: dashed', 'border-color: color-mix(in oklab, var(--c) 45%, var(--border))']);
  need(list, 'list.css', '.card.past .due, .card.past .evtag', ['color: var(--muted)']);
  // the event rule follows the hover rule (the same specificity): the hover keeps the tint
  if (list.indexOf('.card.event {') < list.indexOf('.card:hover {')) out.push('list.css: .card.event comes before .card:hover');
  // a past or completed card is never faded: an opacity takes --muted under 4.5:1
  for (const r of rulesOf(list)) {
    if (/\.(past|done|event)\b/.test(r.selector) && /\bopacity\s*:/.test(r.body)) out.push(`list.css: ${squash(r.selector)} sets an opacity`);
  }
  // the badge's lines fit its box: 14 + 26 px in the 42 px inside a 44 px thumb, 12 + 22 px in the 34 px inside the 36 px one at 560 px
  const wide = [/font: 600 9px\/(\d+)px/.exec(bodyIn(list, '.card .datebadge b')), /font: 600 17px\/(\d+)px/.exec(bodyIn(list, '.card .datebadge span'))];
  const thumb = /width: (\d+)px/.exec(bodyIn(list, '.card .thumb'));
  if (wide.includes(null) || thumb === null) out.push('list.css: the badge lines or the thumb size are missing');
  else if (Number(wide[0][1]) + Number(wide[1][1]) > Number(thumb[1]) - 2) out.push('list.css: the badge lines do not fit the thumb');
  const narrow = mediaBlocks(list, '(max-width: 560px)');
  if (narrow.length !== 1) out.push('list.css: the 560 px block is missing or repeated');
  else {
    const inner = rulesOf(narrow[0]);
    const of = (sel) => inner.filter((r) => squash(r.selector) === sel).map((r) => squash(r.body)).join(' ');
    const size = /width: (\d+)px/.exec(of('.card .thumb'));
    const month = /line-height: (\d+)px/.exec(of('.card .datebadge b'));
    const day = /line-height: (\d+)px/.exec(of('.card .datebadge span'));
    if (size === null) out.push('list.css: the 560 px block lacks the thumb size');
    else if (month === null || day === null) out.push('list.css: the 560 px block lacks the badge lines');
    else if (Number(month[1]) + Number(day[1]) > Number(size[1]) - 2) out.push('list.css: the 560 px badge lines clip the day');
    if (!of('.card .datebadge span').includes('font-size: 15px;')) out.push('list.css: the 560 px block lacks the day at 15px');
  }
  need(task, 'task.css', '.seg', ['display: inline-flex', 'background: var(--surface-2)', 'border: 1px solid var(--border)']);
  need(task, 'task.css', '.seg button', ['background: transparent', 'color: var(--muted)']);
  need(task, 'task.css', '.seg button[aria-pressed="true"]', ['background: var(--primary)', 'color: var(--on-primary)']);
  need(task, 'task.css', '.seg button[aria-pressed="true"]:hover', ['background: var(--primary-500)', 'color: var(--on-primary-500)']);
  need(task, 'task.css', '.mp-task .time-row', ['flex-wrap: nowrap']);
  // width 0 and a zero flex basis: a time input's own width would be the grid track's minimum and push the row out of the dialog at 320 px
  need(task, 'task.css', '.mp-task .time-row input', ['min-width: 0', 'flex: 1 1 0', 'width: 0']);
  const tight = mediaBlocks(task, '(max-width: 400px)');
  if (tight.length !== 1) out.push('task.css: the 400 px block is missing or repeated');
  else {
    const inputs = squash(rulesOf(tight[0]).filter((r) => squash(r.selector) === '.mp-task .time-row input').map((r) => r.body).join(' '));
    for (const d of ['padding-inline: 6px', 'font-size: 13px']) if (!inputs.includes(`${d};`)) out.push(`task.css: the 400 px time inputs lack ${d}`);
  }
  const forced = mediaBlocks(task, '(forced-colors: active)');
  if (forced.length !== 1) out.push('task.css: the forced-colors block is missing or repeated');
  else {
    const pressed = squash(rulesOf(forced[0]).filter((r) => squash(r.selector) === '.seg button[aria-pressed="true"]').map((r) => r.body).join(' '));
    for (const d of ['forced-color-adjust: none', 'background: Highlight', 'color: HighlightText']) {
      if (!pressed.includes(`${d};`)) out.push(`task.css: forced-colors: the pressed segment button lacks ${d}`);
    }
  }
  return out;
}

describe('the event sheets (v1.4.0, item 15)', () => {
  const list = readSheet('list.css');
  const task = readSheet('task.css');

  test('list.css and task.css hold every rule of item 15', () => {
    assert.deepEqual(eventCssProblems(list, task), []);
  });

  test('the new rules add no color literal, url(, gradient or weight outside 400, 600 and 800 (system colors aside)', () => {
    assert.deepEqual(sheetProblems('list.css', list, TOKENS()), []);
    assert.deepEqual(sheetProblems('task.css', task, TOKENS()), []);
    assert.deepEqual(colorProblems(task.replace(/CanvasText|Highlight|HighlightText/g, '')), []);
    assert.doesNotMatch(list, /#111|font-weight\s*:\s*500|gradient/);
    assert.doesNotMatch(task, /gradient/, 'U4: a solid pressed segment');
  });

  test('the badge and the segment use only tokens: --on-c over --c, --on-primary over --primary', () => {
    for (const name of usedVars(bodyOfRules(list, ['.card .datebadge b', '.card .datebadge span']))) assert.ok(TOKENS().has(name) || ['--c', '--on-c'].includes(name), name);
  });
});

/** The concatenated bodies of the rules of `css` with one of the selectors. */
function bodyOfRules(css, selectors) {
  return rulesOf(css).filter((r) => selectors.includes(squash(r.selector))).map((r) => r.body).join('\n');
}

describe('the event judge, on planted sheets (it can fail)', () => {
  const goodList = readSheet('list.css');
  const goodTask = readSheet('task.css');
  const swapList = (from, to) => {
    assert.ok(goodList.includes(from), `list.css holds ${from}`);
    return goodList.replace(from, to);
  };
  const swapTask = (from, to) => {
    assert.ok(goodTask.includes(from), `task.css holds ${from}`);
    return goodTask.replace(from, to);
  };
  const problems = (list, task) => eventCssProblems(list, task);

  test('the real sheets pass', () => {
    assert.deepEqual(problems(goodList, goodTask), []);
  });

  test("F3's #111 month text instead of --on-c, and a month that is not on --c, fail", () => {
    assert.ok(problems(swapList('  background: var(--c);\n  color: var(--on-c);', '  background: var(--c);\n  color: var(--text);'), goodTask)
      .includes('list.css: .card .datebadge b lacks color: var(--on-c)'));
    assert.ok(problems(swapList('  background: var(--c);\n  color: var(--on-c);', '  background: var(--surface);\n  color: var(--on-c);'), goodTask)
      .includes('list.css: .card .datebadge b lacks background: var(--c)'));
  });

  test('the 560 px badge rule dropped, or with lines that clip the day, fails', () => {
    const dropped = goodList.replace(/  \.card \.datebadge b \{\n    line-height: 12px;\n  \}\n\n  \.card \.datebadge span \{[^}]*\}\n\n/, '');
    assert.notEqual(dropped, goodList, 'the plant removed the block');
    assert.ok(problems(dropped, goodTask).some((p) => /560 px block lacks the badge lines/.test(p)));
    assert.ok(problems(swapList('    line-height: 22px;', '    line-height: 26px;'), goodTask).includes('list.css: the 560 px badge lines clip the day'));
    assert.ok(problems(swapList('    line-height: 12px;', '    line-height: 14px;'), goodTask).includes('list.css: the 560 px badge lines clip the day'));
    assert.ok(problems(swapList('  font: 600 17px/26px var(--sans);', '  font: 600 17px/30px var(--sans);'), goodTask).includes('list.css: the badge lines do not fit the thumb'));
  });

  test('an opacity on a past card, and the past rule dropped, fail', () => {
    assert.ok(problems(swapList('.card.past .due,', '.card.past {\n  opacity: .92;\n}\n\n.card.past .due,'), goodTask).includes('list.css: .card.past sets an opacity'));
    assert.ok(problems(swapList('.card.past .evtag {\n  color: var(--muted);', '.card.past .evtag {\n  color: var(--text);'), goodTask)
      .includes('list.css: .card.past .due, .card.past .evtag lacks color: var(--muted)'));
  });

  test('the event card without its dashed tint, and placed before the hover rule, fail', () => {
    assert.ok(problems(swapList('  border-style: dashed;\n', ''), goodTask).includes('list.css: .card.event lacks border-style: dashed'));
    assert.ok(problems(swapList('background: color-mix(in oklab, var(--c) 9%, var(--card-bg));', 'background: var(--card-bg);'), goodTask)
      .includes('list.css: .card.event lacks background: color-mix(in oklab, var(--c) 9%, var(--card-bg))'));
    const moved = goodList.replace('.card.event {', '.cardX.event {').replace('.card:hover {', '.card.event {\n  border-style: dashed;\n}\n\n.card:hover {');
    assert.ok(problems(moved, goodTask).includes('list.css: .card.event comes before .card:hover'));
  });

  test('the location that can widen the card (overflow-wrap dropped), the tag without its color and the ◷ mark without its size fail', () => {
    assert.ok(problems(swapList('.card .loc {\n  min-width: 0;\n  font-size: 13px;\n  color: var(--muted);\n  overflow-wrap: anywhere;', '.card .loc {\n  min-width: 0;\n  font-size: 13px;\n  color: var(--muted);'), goodTask)
      .includes('list.css: .card .loc lacks overflow-wrap: anywhere'));
    assert.ok(problems(swapList('  border: 1px solid var(--c);\n', ''), goodTask).includes('list.css: .card .evtag lacks border: 1px solid var(--c)'));
    assert.ok(problems(swapList('  width: 20px;\n  height: 20px;\n  color: var(--accent);', '  width: 20px;\n  color: var(--accent);'), goodTask).includes('list.css: .card .evmark lacks height: 20px'));
  });

  test('the segment: a gradient pressed button, the primary text dropped, the forced-colors rule dropped and the time row wrapping fail', () => {
    assert.ok(problems(goodList, swapTask('  background: var(--primary);\n  color: var(--on-primary);\n  font-weight: 600;', '  background: var(--primary-500);\n  color: var(--on-primary);\n  font-weight: 600;'))
      .includes('task.css: .seg button[aria-pressed="true"] lacks background: var(--primary)'));
    assert.ok(problems(goodList, swapTask('  background: var(--primary);\n  color: var(--on-primary);\n  font-weight: 600;', '  background: var(--primary);\n  color: var(--text);\n  font-weight: 600;'))
      .includes('task.css: .seg button[aria-pressed="true"] lacks color: var(--on-primary)'));
    assert.ok(problems(goodList, goodTask.replace(/  \.seg button\[aria-pressed="true"\] \{\n    forced-color-adjust: none;[^}]*\}\n\n/, '')).some((p) => /forced-colors: the pressed segment button lacks/.test(p)));
    assert.ok(problems(goodList, swapTask('    background: Highlight;\n    color: HighlightText;', '    background: Highlight;')).includes('task.css: forced-colors: the pressed segment button lacks color: HighlightText'));
    assert.ok(problems(goodList, swapTask('.mp-task .time-row {\n  flex-wrap: nowrap;', '.mp-task .time-row {\n  flex-wrap: wrap;')).includes('task.css: .mp-task .time-row lacks flex-wrap: nowrap'));
    assert.ok(problems(goodList, swapTask('  flex: 1 1 0;\n  width: 0;\n  min-width: 0;', '  flex: 1 1 0;\n  width: 0;')).includes('task.css: .mp-task .time-row input lacks min-width: 0'));
    assert.ok(problems(goodList, swapTask('  flex: 1 1 0;\n  width: 0;\n  min-width: 0;', '  flex: 1 1 0;\n  width: auto;\n  min-width: 0;')).includes('task.css: .mp-task .time-row input lacks width: 0'));
    assert.ok(problems(goodList, swapTask('    padding-inline: 6px;\n    font-size: 13px;', '    padding-inline: 6px;')).includes('task.css: the 400 px time inputs lack font-size: 13px'));
    assert.ok(problems(goodList, goodTask.replace(/@media \(max-width: 400px\) \{[\s\S]*?\n\}\n/, '')).includes('task.css: the 400 px block is missing or repeated'));
  });

  test('a color literal in the event rules fails the sheet judge', () => {
    assert.ok(sheetProblems('list.css', swapList('  background: var(--c);\n  color: var(--on-c);', '  background: var(--c);\n  color: #111111;'), TOKENS()).some((p) => /hex #111111/.test(p)));
  });
});

// ---------- v1.4.1: the metaline, the check-off animation, a task's time row and Remind me ----------

/** The text between the braces of `@keyframes <name> { ... }`, or null. */
function keyframesOf(css, name) {
  const found = new RegExp(`@keyframes ${name}\\s*\\{`).exec(css);
  if (found === null) return null;
  const at = found.index;
  const open = css.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(open + 1, i);
    }
  }
  return null;
}

/** What item 12 fixes in list.css and task.css: [] when all hold. Both arguments have their comments removed. */
function datesCssProblems(list, task) {
  const out = [];
  const bodyIn = (css, selector) => rulesOf(css.replace(/@media [^{]*\{[\s\S]*?\n\}\n/g, '').replace(/@keyframes [^{]*\{[\s\S]*?\n\}\n/g, '')).filter((r) => squash(r.selector) === selector).map((r) => squash(r.body)).join(' ');
  const need = (css, name, selector, decls) => {
    const body = bodyIn(css, selector);
    if (body === '') {
      out.push(`${name}: ${selector} has no rule`);
      return;
    }
    for (const d of decls) if (!` ${body}`.includes(` ${d};`)) out.push(`${name}: ${selector} lacks ${d}`);
  };
  need(list, 'list.css', '.card .metaline', ['display: inline-flex', 'flex-wrap: wrap', 'font-size: 12px', 'color: var(--muted)']);
  need(list, 'list.css', '.card .metaline .completed', ['color: var(--accent)']);
  need(list, 'list.css', '.card .metaline .rembell', ['white-space: nowrap']);
  // the bell's text is visually hidden with the declarations of `.app-status`, in a rule of its own
  need(list, 'list.css', '.card .metaline .rembell-text', ['position: absolute', 'width: 1px', 'height: 1px', 'margin: -1px', 'padding: 0', 'overflow: hidden', 'clip-path: inset(50%)', 'white-space: nowrap', 'border: 0']);
  // the check-off animation: tokens only, 600 ms at most, `transform` and `box-shadow` only, never `opacity` or a layout property
  for (const sel of ['.card.completing', '.card.completing .chk']) {
    const body = bodyIn(list, sel);
    const m = /animation: ([\w-]+) (\d+)ms ease-out 1;/.exec(body);
    if (m === null) out.push(`list.css: ${sel} has no one-time animation`);
    else if (Number(m[2]) > 600) out.push(`list.css: ${sel} runs ${m[2]} ms, over the 600 ms hold`);
  }
  for (const name of ['completing-pop', 'completing-glow']) {
    const frames = keyframesOf(list, name);
    if (frames === null) {
      out.push(`list.css: @keyframes ${name} is missing`);
      continue;
    }
    const props = new Set([...frames.matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]));
    for (const prop of props) if (!['transform', 'box-shadow'].includes(prop)) out.push(`list.css: @keyframes ${name} sets ${prop}`);
  }
  for (const r of rulesOf(list.replace(/@media [^{]*\{[\s\S]*?\n\}\n/g, ''))) {
    if (/\.completing\b/.test(r.selector) && /\b(opacity|width|height|margin|padding|top|left|right|bottom|display|position|border-width)\s*:/.test(r.body)) out.push(`list.css: ${squash(r.selector)} sets a layout property or an opacity`);
  }
  // the handle keeps its place (no `display`) and takes no pointer
  need(list, 'list.css', '.card.completing .drag-handle', ['visibility: hidden', 'pointer-events: none']);
  const reduced = mediaBlocks(list, '(prefers-reduced-motion: reduce)');
  if (reduced.length !== 1) out.push('list.css: the reduced-motion block is missing or repeated');
  else {
    const inner = rulesOf(reduced[0]).filter((r) => squash(r.selector).includes('.card.completing'));
    if (!inner.some((r) => /animation: none;/.test(r.body) && squash(r.selector).includes('.card.completing .chk') && squash(r.selector).split(',').some((x) => x.trim() === '.card.completing'))) {
      out.push('list.css: the reduced-motion block does not end the check-off animation');
    }
  }
  // a task's time row sits in one column beside the date; the full width stays the event's
  need(task, 'task.css', '.mp-task[data-kind="task"] .fgrid > .field.span2:has(> .time-row)', ['grid-column: auto']);
  need(task, 'task.css', '.rem-box', ['display: flex', 'flex-wrap: wrap', 'min-width: 0']);
  need(task, 'task.css', '.rem-opt', ['border: 1px solid var(--border)', 'border-radius: 99px', 'background: var(--surface-2)', 'color: var(--text)']);
  need(task, 'task.css', '.rem-opt:has(input:checked), .rem-opt.on', ['border-color: var(--accent)', 'background: color-mix(in oklab, var(--accent) 14%, var(--surface-2))']);
  // FX11-6: a chip is not pressable, a disabled preset does not look pressed or pressable, and its rule comes after the pressed rule (equal specificity)
  need(task, 'task.css', '.rem-opt.on', ['cursor: default']);
  need(task, 'task.css', '.rem-opt:has(input:disabled)', ['border-color: var(--border)', 'background: var(--surface-2)', 'cursor: not-allowed']);
  need(task, 'task.css', '.rem-opt.on .icon-btn', ['cursor: pointer']);
  const order = rulesOf(task).map((r) => squash(r.selector));
  if (!(order.indexOf('.rem-opt:has(input:disabled)') > order.indexOf('.rem-opt:has(input:checked), .rem-opt.on'))) out.push('task.css: .rem-opt:has(input:disabled) comes before the pressed rule');
  need(task, 'task.css', '.rem-custom', ['display: inline-flex', 'flex-wrap: wrap', 'min-width: 0']);
  need(task, 'task.css', '.rem-custom input[type="number"]', ['width: 76px']);
  need(task, 'task.css', '.rem-note', ['color: var(--danger)']);
  return out;
}

describe('the dates sheets (v1.4.1, item 12)', () => {
  const list = readSheet('list.css');
  const task = readSheet('task.css');

  test('list.css and task.css hold every rule of item 12', () => {
    assert.deepEqual(datesCssProblems(list, task), []);
  });

  test('the reduced-motion block of list.css is still one, and ends the animation next to the transitions', () => {
    const blocks = mediaBlocks(list, '(prefers-reduced-motion: reduce)');
    assert.equal(blocks.length, 1);
    assert.match(squash(blocks[0]), /transition: none;/);
    assert.match(squash(blocks[0]), /\.card\.completing, \.card\.completing \.chk \{ animation: none;/);
    assert.equal((list.match(/animation\s*:\s*none/g) ?? []).length, 1, 'no animation: none outside that block');
  });

  test('no opacity in `.completing` or its keyframes, and the hidden handle keeps its place (no display)', () => {
    for (const name of ['completing-pop', 'completing-glow']) assert.doesNotMatch(keyframesOf(list, name), /opacity/);
    const handle = rulesOf(list).filter((r) => squash(r.selector) === '.card.completing .drag-handle').map((r) => r.body).join('');
    assert.doesNotMatch(handle, /display\s*:/);
    assert.doesNotMatch(list.slice(list.indexOf('.card.completing {'), list.indexOf('/* ---------- motion')), /opacity/);
  });

  test('the new rules add no color literal, url(, gradient or weight outside 400, 600 and 800', () => {
    assert.deepEqual(sheetProblems('list.css', list, TOKENS()), []);
    assert.deepEqual(sheetProblems('task.css', task, TOKENS()), []);
    assert.doesNotMatch(list, /font-weight\s*:\s*500|gradient/);
  });
});

describe('the dates judge, on planted sheets (it can fail)', () => {
  const goodList = readSheet('list.css');
  const goodTask = readSheet('task.css');
  const swapList = (from, to) => {
    assert.ok(goodList.includes(from), `list.css holds ${from}`);
    return goodList.replace(from, to);
  };
  const swapTask = (from, to) => {
    assert.ok(goodTask.includes(from), `task.css holds ${from}`);
    return goodTask.replace(from, to);
  };
  const problems = (list, task) => datesCssProblems(list, task);

  test('the real sheets pass', () => {
    assert.deepEqual(problems(goodList, goodTask), []);
  });

  test('the animation outside the reduced-motion block, or a second block, fails', () => {
    const dropped = goodList.replace('\n  .card.completing,\n  .card.completing .chk {\n    animation: none;\n  }\n', '\n');
    assert.notEqual(dropped, goodList);
    assert.ok(problems(dropped, goodTask).includes('list.css: the reduced-motion block does not end the check-off animation'));
    const twice = `${goodList}\n@media (prefers-reduced-motion: reduce) {\n  .card.completing {\n    animation: none;\n  }\n}\n`;
    assert.ok(problems(twice, goodTask).includes('list.css: the reduced-motion block is missing or repeated'));
  });

  test('an opacity or a layout property in the keyframes or in `.completing` fails', () => {
    assert.ok(problems(swapList('  35% {\n    box-shadow: 0 0 0 2px', '  35% {\n    opacity: .5;\n    box-shadow: 0 0 0 2px'), goodTask).includes('list.css: @keyframes completing-glow sets opacity'));
    assert.ok(problems(swapList('    transform: scale(1.3);', '    transform: scale(1.3);\n    margin-left: 4px;'), goodTask).includes('list.css: @keyframes completing-pop sets margin-left'));
    assert.ok(problems(swapList('.card.completing {\n  animation:', '.card.completing {\n  opacity: .9;\n  animation:'), goodTask).includes('list.css: .card.completing sets a layout property or an opacity'));
  });

  test('an animation over 600 ms, a missing animation and a missing keyframes fail', () => {
    assert.ok(problems(swapList('animation: completing-glow 560ms', 'animation: completing-glow 900ms'), goodTask).includes('list.css: .card.completing runs 900 ms, over the 600 ms hold'));
    assert.ok(problems(swapList('animation: completing-pop 560ms ease-out 1;', ''), goodTask).includes('list.css: .card.completing .chk has no one-time animation'));
    assert.ok(problems(swapList('@keyframes completing-pop', '@keyframes completing-popX'), goodTask).includes('list.css: @keyframes completing-pop is missing'));
  });

  test('the held handle shown, or removed from the layout, fails', () => {
    assert.ok(problems(swapList('.card.completing .drag-handle {\n  visibility: hidden;\n  pointer-events: none;', '.card.completing .drag-handle {\n  pointer-events: none;'), goodTask).includes('list.css: .card.completing .drag-handle lacks visibility: hidden'));
    assert.ok(problems(swapList('.card.completing .drag-handle {\n  visibility: hidden;\n  pointer-events: none;', '.card.completing .drag-handle {\n  visibility: hidden;'), goodTask).includes('list.css: .card.completing .drag-handle lacks pointer-events: none'));
    assert.ok(problems(swapList('.card.completing .drag-handle {\n  visibility: hidden;', '.card.completing .drag-handle {\n  display: none;\n  visibility: hidden;'), goodTask).includes('list.css: .card.completing .drag-handle sets a layout property or an opacity'));
  });

  test('the bell text that is not hidden, the completed text that is not --accent and the metaline without its size fail', () => {
    assert.ok(problems(swapList('  clip-path: inset(50%);\n', ''), goodTask).includes('list.css: .card .metaline .rembell-text lacks clip-path: inset(50%)'));
    assert.ok(problems(swapList('.card .metaline .completed {\n  color: var(--accent);', '.card .metaline .completed {\n  color: var(--muted);'), goodTask).includes('list.css: .card .metaline .completed lacks color: var(--accent)'));
    assert.ok(problems(swapList('  gap: 8px 10px;\n  min-width: 0;\n  font-size: 12px;', '  gap: 8px 10px;\n  min-width: 0;'), goodTask).includes('list.css: .card .metaline lacks font-size: 12px'));
  });

  test('FX11-6: a disabled preset that looks pressed or pressable, a chip with a pointer cursor, and a disabled rule before the pressed one fail', () => {
    assert.ok(problems(goodList, swapTask('.rem-opt:has(input:disabled) {\n  border-color: var(--border);', '.rem-opt:has(input:disabled) {\n  border-color: var(--accent);')).includes('task.css: .rem-opt:has(input:disabled) lacks border-color: var(--border)'));
    assert.ok(problems(goodList, swapTask('  background: var(--surface-2);\n  cursor: not-allowed;', '  background: var(--surface-2);\n  cursor: pointer;')).includes('task.css: .rem-opt:has(input:disabled) lacks cursor: not-allowed'));
    assert.ok(problems(goodList, swapTask('.rem-opt.on {\n  cursor: default;', '.rem-opt.on {\n  cursor: pointer;')).includes('task.css: .rem-opt.on lacks cursor: default'));
    const moved = goodTask.replace(/\.rem-opt:has\(input:disabled\) \{[^}]*\}\n\n/, '').replace('.rem-opt:has(input:checked),', '.rem-opt:has(input:disabled) {\n  border-color: var(--border);\n  background: var(--surface-2);\n  cursor: not-allowed;\n}\n\n.rem-opt:has(input:checked),');
    assert.ok(problems(goodList, moved).includes('task.css: .rem-opt:has(input:disabled) comes before the pressed rule'));
  });

  test("a task's time row that stays full width, a Remind me box that cannot wrap, a pressed preset without --accent and an amount not 76 px fail", () => {
    assert.ok(problems(goodList, swapTask('  grid-column: auto;', '  grid-column: 1 / -1;')).includes('task.css: .mp-task[data-kind="task"] .fgrid > .field.span2:has(> .time-row) lacks grid-column: auto'));
    assert.ok(problems(goodList, swapTask('.rem-box {\n  display: flex;\n  flex-wrap: wrap;', '.rem-box {\n  display: flex;\n  flex-wrap: nowrap;')).includes('task.css: .rem-box lacks flex-wrap: wrap'));
    assert.ok(problems(goodList, swapTask('  border-color: var(--accent);\n  background: color-mix(in oklab, var(--accent) 14%', '  border-color: var(--border);\n  background: color-mix(in oklab, var(--accent) 14%')).includes('task.css: .rem-opt:has(input:checked), .rem-opt.on lacks border-color: var(--accent)'));
    assert.ok(problems(goodList, swapTask('  width: 76px;', '  width: 100%;')).includes('task.css: .rem-custom input[type="number"] lacks width: 76px'));
    assert.ok(problems(goodList, swapTask('.rem-custom {\n  display: inline-flex;\n  flex-wrap: wrap;', '.rem-custom {\n  display: inline-flex;\n  flex-wrap: nowrap;')).includes('task.css: .rem-custom lacks flex-wrap: wrap'));
  });

  test('a color literal and a url( in the new rules fail the sheet judge', () => {
    assert.ok(sheetProblems('task.css', swapTask('  color: var(--danger);\n  font-size: 13px;', '  color: #ff0000;\n  font-size: 13px;'), TOKENS()).some((p) => /hex #ff0000/.test(p)));
    assert.ok(sheetProblems('list.css', swapList('box-shadow: 0 0 0 2px var(--accent)', 'box-shadow: 0 0 0 2px red'), TOKENS()).length > 0);
  });
});

// ---------- v1.4.2: the move controls' and the insert line's rules in list.css ----------

/** What item 10 fixes in list.css: [] when all hold. `css` has its comments removed. */
function moveCssProblems(css) {
  const out = [];
  const plain = rulesOf(css.replace(/@media [^{]*\{[\s\S]*?\n\}\n/g, ''));
  const bodyOf = (list, selector) => list.filter((r) => squash(r.selector) === selector).map((r) => squash(r.body)).join(' ');
  const need = (list, where, selector, decls) => {
    const body = bodyOf(list, selector);
    if (body === '') {
      out.push(`${where}${selector} has no rule`);
      return;
    }
    // a declaration counts only whole: "color: GrayText;" is not found inside "border-color: GrayText;"
    for (const d of decls) if (!` ${body}`.includes(` ${d};`)) out.push(`${where}${selector} lacks ${d}`);
  };
  if (/!important/.test(css)) out.push('list.css has an !important');
  need(plain, '', '.card:hover', ['z-index: 6']);
  need(plain, '', '.card:focus-within', ['z-index: 6']);
  need(plain, '', '.card .acts button[aria-disabled="true"]', ['opacity: .5', 'cursor: not-allowed', 'filter: none']);
  need(plain, '', '.card .ins', ['position: absolute', 'left: 0', 'right: 0', 'top: 100%', 'height: 16px', 'display: flex', 'justify-content: center', 'align-items: center']);
  need(plain, '', '.card .ins::before', ['border-top: 2px dashed transparent']);
  need(plain, '', '.card .ins:hover::before, .card .ins:focus-within::before', ['border-color: var(--accent)']);
  need(plain, '', '.card .ins .ins-btn', ['opacity: 0', 'transform: scale(.9)', 'padding: 2px 12px', 'font-size: 12px', 'border: 1px solid var(--accent)', 'border-radius: 99px',
    'background: var(--surface)', 'color: var(--accent)', 'pointer-events: none']);
  need(plain, '', '.card .ins:hover .ins-btn, .card .ins:focus-within .ins-btn', ['opacity: 1', 'transform: none', 'pointer-events: auto']);
  need(plain, '', 'ul.active-cards.lines', ['padding-bottom: 16px']);
  need(plain, '', '[data-dragging] .ins', ['visibility: hidden']);
  const mq = (q) => mediaBlocks(css, q);
  const inBlock = (q, label, fn) => {
    const blocks = mq(q);
    if (blocks.length !== 1) out.push(`the ${label} block is missing or repeated`);
    else fn(rulesOf(blocks[0]), blocks[0]);
  };
  inBlock('(max-width: 560px)', '560 px', (rules) => {
    need(rules, '560 px: ', '.card .acts .move-top, .card .acts .move-swap', ['display: none']);
    need(rules, '560 px: ', '.card .ins', ['justify-content: center', 'padding-left: 0']);
  });
  inBlock('(hover: none)', '(hover: none)', (rules) => {
    need(rules, 'touch: ', 'ul.active-cards', ['gap: 28px']);
    need(rules, 'touch: ', 'ul.active-cards.lines', ['padding-bottom: 28px']);
    need(rules, 'touch: ', '.card .ins', ['height: 28px', 'justify-content: flex-start', 'padding-left: 20px']);
    need(rules, 'touch: ', '.card .ins::before', ['border-color: color-mix(in oklab, var(--accent) 35%, transparent)']);
    need(rules, 'touch: ', '.card .ins .ins-btn', ['opacity: 1', 'pointer-events: auto', 'transform: none']);
    // the pill is at least 24 px tall (WCAG 2.5.8) and fits the 28 px gap; an opacity under 1 would take its text under 4.5:1
    const pill = bodyOf(rules, '.card .ins .ins-btn');
    const min = /min-height:\s*(\d+)px/.exec(pill);
    if (min === null || Number(min[1]) < 24 || Number(min[1]) > 28) out.push('touch: the pill is not 24 to 28 px tall');
    for (const r of rules) {
      if (!/\.ins-btn/.test(r.selector)) continue;
      for (const m of r.body.matchAll(/opacity:\s*([^;]+);/g)) if (m[1].trim() !== '1') out.push(`touch: ${squash(r.selector)} sets an opacity under 1`);
    }
  });
  inBlock('(prefers-reduced-motion: reduce)', 'reduced-motion', (rules) => {
    const transition = rules.filter((r) => /transition: none;/.test(r.body)).map((r) => squash(r.selector)).join(' ');
    for (const sel of ['.card .ins::before', '.card .ins .ins-btn']) if (!transition.includes(sel)) out.push(`reduced motion: ${sel} keeps its transition`);
    need(rules, 'reduced motion: ', '.card .ins .ins-btn', ['transform: none']);
  });
  inBlock('(forced-colors: active)', 'forced-colors', (rules) => {
    need(rules, 'forced colors: ', '.card .acts button[aria-disabled="true"]', ['color: GrayText', 'border-color: GrayText']);
  });
  return out;
}

describe('the move controls and the insert line in list.css (v1.4.2, item 10)', () => {
  const list = readSheet('list.css');

  test('list.css holds every rule of item 10, and is free of the problems of item 2', () => {
    assert.deepEqual(moveCssProblems(list), []);
    assert.deepEqual(listCssProblems(list), []);
    assert.deepEqual(sheetProblems('list.css', list, TOKENS()), []);
  });

  test('there is no !important, one (hover: none) block, one 560 px block and one reduced-motion block', () => {
    assert.doesNotMatch(list, /!important/);
    assert.equal(mediaBlocks(list, '(hover: none)').length, 1);
    assert.equal(mediaBlocks(list, '(max-width: 560px)').length, 1);
    assert.equal(mediaBlocks(list, '(prefers-reduced-motion: reduce)').length, 1);
  });

  test('the 560 px block comes after the touch block (so phones centre the pill again) and both after the base rules', () => {
    const base = list.indexOf('.card .ins {');
    const touch = list.indexOf('@media (hover: none)');
    const narrow = list.indexOf('@media (max-width: 560px)');
    assert.ok(base !== -1 && touch !== -1 && narrow !== -1);
    assert.ok(base < touch && touch < narrow, 'the order is base, touch, 560 px');
  });
});

describe('the move judge, on planted sheets (it can fail)', () => {
  const good = readSheet('list.css');
  const problems = moveCssProblems;
  const swap = (from, to) => {
    assert.ok(good.includes(from), `the sheet holds ${from}`);
    return good.replace(from, to);
  };

  test('the focus-within z-index dropped fails (the next card would hide a focused pill)', () => {
    assert.ok(problems(swap('.card:focus-within {\n  z-index: 6;\n}', '.card:focus-within {\n  z-index: auto;\n}')).includes('.card:focus-within lacks z-index: 6'));
    assert.ok(problems(swap('.card:focus-within {\n  z-index: 6;\n}', '')).includes('.card:focus-within has no rule'));
  });

  test('the dim rule of a blocked bar button dropped, and its forced-colors rule dropped, fail', () => {
    assert.ok(problems(swap('.card .acts button[aria-disabled="true"] {\n  opacity: .5;', '.card .acts button[aria-disabled="true"] {\n  opacity: 1;')).includes('.card .acts button[aria-disabled="true"] lacks opacity: .5'));
    assert.ok(problems(swap('  .card .acts button[aria-disabled="true"] {\n    color: GrayText;', '  .card .acts button[aria-disabled="true"] {\n    color: CanvasText;')).includes('forced colors: .card .acts button[aria-disabled="true"] lacks color: GrayText'));
  });

  test('the two bar buttons that stay at 560 px, and a pill that is not centred there again, fail', () => {
    assert.ok(problems(swap('  .card .acts .move-top,\n  .card .acts .move-swap {\n    display: none;', '  .card .acts .move-top,\n  .card .acts .move-swap {\n    display: inline-block;')).some((l) => l.startsWith('560 px: .card .acts .move-top, .card .acts .move-swap lacks display: none')));
    assert.ok(problems(swap('    justify-content: center;\n    padding-left: 0;', '    padding-left: 0;')).includes('560 px: .card .ins lacks justify-content: center'));
  });

  test('a touch pill that is centred, faded or under 24 px, and a touch line that is not always shown, fail', () => {
    assert.ok(problems(swap('    justify-content: flex-start;\n    padding-left: 20px;', '    justify-content: center;\n    padding-left: 20px;')).includes('touch: .card .ins lacks justify-content: flex-start'));
    assert.ok(problems(swap('    opacity: 1;\n    transform: none;\n    pointer-events: auto;\n    min-height: 24px;', '    opacity: .85;\n    transform: none;\n    pointer-events: auto;\n    min-height: 24px;')).includes('touch: .card .ins .ins-btn lacks opacity: 1'));
    assert.ok(problems(swap('    opacity: 1;\n    transform: none;\n    pointer-events: auto;\n    min-height: 24px;', '    opacity: .85;\n    transform: none;\n    pointer-events: auto;\n    min-height: 24px;')).includes('touch: .card .ins .ins-btn sets an opacity under 1'));
    assert.ok(problems(swap('    min-height: 24px;', '    min-height: 20px;')).includes('touch: the pill is not 24 to 28 px tall'));
    assert.ok(problems(swap('    pointer-events: auto;\n    min-height: 24px;', '    min-height: 24px;')).includes('touch: .card .ins .ins-btn lacks pointer-events: auto'));
    assert.ok(problems(swap('  ul.active-cards.lines {\n    padding-bottom: 28px;', '  ul.active-cards.lines {\n    padding-bottom: 16px;')).includes('touch: ul.active-cards.lines lacks padding-bottom: 28px'));
  });

  test('a line that is not hidden at rest, an !important, and a reduced-motion block that keeps the pill\'s transition fail', () => {
    assert.ok(problems(swap('  opacity: 0;\n  transform: scale(.9);', '  opacity: 1;\n  transform: scale(.9);')).includes('.card .ins .ins-btn lacks opacity: 0'));
    assert.ok(problems(swap('  pointer-events: none;\n  transition: opacity .15s, transform .15s;', '  pointer-events: auto;\n  transition: opacity .15s, transform .15s;')).includes('.card .ins .ins-btn lacks pointer-events: none'));
    assert.ok(problems(swap('  height: 16px;\n  display: flex;', '  height: 16px !important;\n  display: flex;')).includes('list.css has an !important'));
    assert.ok(problems(swap('  .card .ins .ins-btn,\n  .b-acc summary::after,\n  .bulk,', '  .b-acc summary::after,\n  .bulk,')).includes('reduced motion: .card .ins .ins-btn keeps its transition'));
    assert.ok(problems(swap('[data-dragging] .ins {\n  visibility: hidden;', '[data-dragging] .ins {\n  visibility: visible;')).includes('[data-dragging] .ins lacks visibility: hidden'));
  });
});

// ---------- v1.4.4: the saved tiles (item 8) ----------

/** What item 8 fixes in task.css: [] when all hold. `css` has its comments removed. */
function tileCssProblems(css) {
  const out = [];
  const plain = rulesOf(css.replace(/@media [^{]*\{[\s\S]*?\n\}\n/g, ''));
  const bodyOf = (list, selector) => list.filter((r) => squash(r.selector) === selector).map((r) => squash(r.body)).join(' ');
  const need = (where, list, selector, decls) => {
    const body = bodyOf(list, selector);
    if (body === '') {
      out.push(`${where}${selector} has no rule`);
      return;
    }
    for (const d of decls) if (!` ${body}`.includes(` ${d};`)) out.push(`${where}${selector} lacks ${d}`);
  };
  need('', plain, '.tiles', ['display: flex', 'flex-wrap: wrap', 'gap: 12px', 'min-width: 0', 'padding: 8px 8px 4px 4px']);
  need('', plain, '.tw', ['position: relative', 'display: inline-flex']);
  need('', plain, '.tile', ['width: 34px', 'height: 34px', 'padding: 0', 'overflow: hidden', 'border-radius: 11px']);
  need('', plain, '.tile img', ['width: 100%', 'height: 100%', 'object-fit: cover']);
  need('', plain, '.tile.sw, .tile.sw:hover', ['background: var(--c)', 'color: var(--on-c)', 'forced-color-adjust: none']);
  need('', plain, '.tile[aria-pressed="true"]', ['box-shadow: 0 0 0 2px var(--surface), 0 0 0 4px var(--accent)']);
  // v1.4.4 Part 4: a color near --surface keeps an edge, and the pressed ring (same specificity) comes after it
  need('', plain, '.tile.sw', ['box-shadow: 0 0 0 1px var(--border)']);
  const order = plain.map((r) => squash(r.selector));
  if (order.indexOf('.tile.sw') > order.indexOf('.tile[aria-pressed="true"]')) out.push('the color tile\'s edge overrides the pressed ring');
  if (/outline\s*:/.test(bodyOf(plain, '.tile[aria-pressed="true"]'))) out.push('the pressed ring takes the outline, which is the focus ring\'s');
  need('', plain, '.tx', ['position: absolute', 'top: -8px', 'right: -8px', 'display: none', 'width: 24px', 'height: 24px', 'padding: 0',
    'color: var(--danger)', 'background: var(--surface)', 'border: 1px solid var(--border)']);
  need('', plain, '.tw:hover .tx, .tw:focus-within .tx', ['display: grid']);
  need('', plain, '.tile[aria-disabled="true"], .tx[aria-disabled="true"]', ['opacity: .5', 'cursor: not-allowed']);
  for (const r of plain) if (/\.(tiles|tile|tw|tx)\b/.test(r.selector) && /\.mp-task/.test(r.selector)) out.push(`${squash(r.selector)} is scoped to the task dialog`);

  const block = (query) => mediaBlocks(css, query).flatMap((b) => rulesOf(b));
  const touch = block('(hover: none)');
  need('touch: ', touch, '.tile', ['width: 44px', 'height: 44px']);
  need('touch: ', touch, '.tx', ['display: grid']);
  const forced = block('(forced-colors: active)');
  need('forced colors: ', forced, '.tile[aria-pressed="true"], .tile.sw[aria-pressed="true"]:hover', ['border: 3px solid Highlight']);
  need('forced colors: ', forced, '.tile.sw:focus-visible', ['outline-color: Highlight']);
  need('forced colors: ', forced, '.tx', ['border-color: ButtonText']);
  need('forced colors: ', forced, '.tile[aria-disabled="true"], .tx[aria-disabled="true"]', ['border-color: GrayText', 'color: GrayText']);

  // the geometry, from the sheet's own numbers: the × reaches `-right` px past its tile and is `cross` px wide
  const px = (list, selector, prop) => Number(new RegExp(`(?:^| )${prop}: (-?\\d+)px;`).exec(bodyOf(list, selector))?.[1] ?? NaN);
  const cross = px(plain, '.tx', 'width');
  const past = -px(plain, '.tx', 'right');
  const gap = px(plain, '.tiles', 'gap');
  if (!(cross >= 24)) out.push('the × is under 24 px');
  if (!(past < gap)) out.push('a × reaches the next tile');
  for (const [where, size] of [['', px(plain, '.tile', 'width')], ['touch: ', px(touch, '.tile', 'width')]]) {
    // the ×'s left edge is at size + past - cross: the tile's centre (size / 2) must be left of it
    if (!(size / 2 < size + past - cross)) out.push(`${where}the × covers the tile's centre`);
    if (where !== '' && !(size + past - cross >= 28)) out.push(`${where}less than 28 px of a tile stay free of its ×`);
  }
  return out;
}

describe('the saved tiles (v1.4.4, item 8)', () => {
  const task = readSheet('task.css');

  test('task.css holds every rule of the item, the × clear of the centre at 34 and 44 px', () => {
    assert.deepEqual(tileCssProblems(task), []);
  });

  test('planted: a small or far × , a narrow gap, a small touch tile, an outline ring, a missing touch or forced rule and a scoped dimming fail', () => {
    const planted = (from, to) => {
      assert.ok(task.includes(from), `the sheet holds ${from}`);
      return tileCssProblems(task.replace(from, to));
    };
    assert.ok(planted('  width: 24px;\n  height: 24px;\n  padding: 0;', '  width: 18px;\n  height: 18px;\n  padding: 0;').includes('the × is under 24 px'));
    assert.ok(planted('  gap: 12px;\n  min-width: 0;', '  gap: 8px;\n  min-width: 0;').includes('a × reaches the next tile'));
    assert.ok(planted('  top: -8px;\n  right: -8px;', '  top: -8px;\n  right: -2px;').includes("the × covers the tile's centre"));
    assert.ok(planted('    width: 44px;\n    height: 44px;', '    width: 34px;\n    height: 34px;').includes('touch: less than 28 px of a tile stay free of its ×'));
    assert.ok(planted('  box-shadow: 0 0 0 2px var(--surface), 0 0 0 4px var(--accent);', '  outline: 2px solid var(--accent);')
      .includes("the pressed ring takes the outline, which is the focus ring's"));
    assert.ok(planted('  .tx {\n    display: grid;\n  }', '').includes('touch: .tx has no rule'));
    assert.ok(planted('    border: 3px solid Highlight;', '').includes('forced colors: .tile[aria-pressed="true"], .tile.sw[aria-pressed="true"]:hover has no rule'));
    assert.ok(planted(',\n  .tile.sw[aria-pressed="true"]:hover {', ' {').includes('forced colors: .tile[aria-pressed="true"], .tile.sw[aria-pressed="true"]:hover has no rule'));
    assert.ok(planted('    outline-color: Highlight;', '').includes('forced colors: .tile.sw:focus-visible has no rule'));
    assert.ok(planted('  forced-color-adjust: none;\n}\n\n.tile[aria-pressed', '}\n\n.tile[aria-pressed').includes('.tile.sw, .tile.sw:hover lacks forced-color-adjust: none'));
    assert.ok(planted('\n.tile[aria-disabled="true"],\n.tx[aria-disabled="true"] {\n  opacity', '\n.mp-task .tile[aria-disabled="true"] {\n  opacity')
      .includes('.mp-task .tile[aria-disabled="true"] is scoped to the task dialog'));
    assert.ok(planted('.tw:hover .tx,\n.tw:focus-within .tx {', '.tw:hover .tx {').includes('.tw:hover .tx, .tw:focus-within .tx has no rule'));
    assert.ok(planted('  box-shadow: 0 0 0 1px var(--border);\n}', '}').includes('.tile.sw has no rule') || planted('  box-shadow: 0 0 0 1px var(--border);\n}', '}').includes('.tile.sw lacks box-shadow: 0 0 0 1px var(--border)'));
    const edge = '.tile.sw {\n  box-shadow: 0 0 0 1px var(--border);\n}\n\n';
    assert.ok(tileCssProblems(`${task.replace(edge, '')}\n${edge}`).includes("the color tile's edge overrides the pressed ring"));
  });
});

// ---------- v1.4.3: select mode (item 13) ----------

/** The specificity [ids, classes, elements] of one selector (no commas). `:is`, `:not` and `:has` count their most specific argument, `:where` nothing. */
function specificityOf(selector) {
  const sum = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const larger = (a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] !== b[1] ? a[1] - b[1] : a[2] - b[2]);
  let total = [0, 0, 0];
  let rest = selector;
  for (;;) {
    const m = /:(is|not|has|where)\(/.exec(rest);
    if (m === null) break;
    let depth = 0;
    let end = m.index + m[0].length - 1;
    for (; end < rest.length; end += 1) {
      if (rest[end] === '(') depth += 1;
      else if (rest[end] === ')') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    const inner = rest.slice(m.index + m[0].length, end);
    if (m[1] !== 'where') {
      const parts = inner.split(',').map((x) => specificityOf(x.trim()));
      total = sum(total, parts.reduce((a, b) => (larger(a, b) >= 0 ? a : b)));
    }
    rest = rest.slice(0, m.index) + rest.slice(end + 1);
  }
  total = sum(total, [(rest.match(/#[\w-]+/g) ?? []).length, 0, 0]);
  const attrs = (rest.match(/\[[^\]]*\]/g) ?? []).length;
  const noAttrs = rest.replace(/\[[^\]]*\]/g, '');
  const pseudoClasses = (noAttrs.match(/(?<!:):[\w-]+/g) ?? []).length;
  const pseudoElements = (noAttrs.match(/::[\w-]+/g) ?? []).length;
  const classes = (noAttrs.match(/\.[\w-]+/g) ?? []).length;
  const elements = (noAttrs.replace(/[#.][\w-]+|::?[\w-]+|[>+~*]/g, ' ').match(/[a-zA-Z][\w-]*/g) ?? []).length;
  return sum(total, [0, classes + attrs + pseudoClasses, elements + pseudoElements]);
}

/** Every rule of a sheet with its position: { selectors, body, at } (a selector list is split). Rules of @media blocks are included, at their place in the file. */
function positionedRules(css) {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selectors: m[1].replace(/^\s*@media[^{]*$/, '').split(',').map((x) => squash(x)).filter(Boolean), body: squash(m[2]), at: m.index }));
}

/** Whether the rule `hide` wins `property` over `other` for the same element: more specific, or as specific and later in the file. */
function winsOver(hide, other) {
  const a = hide.spec;
  const b = other.spec;
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] > b[i];
  return hide.at > other.at;
}

/** What item 13 fixes in list.css, header.css, overlays.css and layout.css: [] when all hold. Every sheet has its comments removed. */
function selectCssProblems({ list, header, overlays, layout }) {
  const out = [];
  const bodyOf = (css, selector) => positionedRules(css).filter((r) => r.selectors.length === 1 && r.selectors[0] === selector).map((r) => r.body).join(' ');
  const need = (where, css, selector, decls) => {
    const body = bodyOf(css, selector);
    if (body === '') {
      out.push(`${where}${selector} has no rule`);
      return;
    }
    for (const d of decls) if (!` ${body}`.includes(` ${d};`)) out.push(`${where}${selector} lacks ${d}`);
  };
  for (const [name, css] of [['list.css', list], ['header.css', header], ['overlays.css', overlays], ['layout.css', layout]]) if (/!important/.test(css)) out.push(`${name} has an !important`);
  // the box
  need('', list, '.selbox', ['display: none', 'flex: none']);
  need('', list, 'body.selecting .selbox', ['display: inline-flex']);
  need('', list, '.selbox input', ['width: 20px', 'height: 20px', 'accent-color: var(--accent)']);
  // the card's other controls
  const hidden = positionedRules(list).find((r) => r.selectors.includes('body.selecting .card .drag-handle'));
  for (const sel of ['body.selecting .card .drag-handle', 'body.selecting .card .chk', 'body.selecting .card .evmark', 'body.selecting .card .ins']) {
    if (hidden === undefined || !hidden.selectors.includes(sel) || !` ${hidden.body}`.includes(' display: none;')) out.push(`${sel} is not display: none in select mode`);
  }
  need('', list, 'body.selecting .card', ['cursor: pointer', 'user-select: none', '-webkit-user-select: none']);
  // the action bar: hidden by `visibility` (out of the tab order), and the hide beats every rule that shows it
  need('', list, 'body.selecting .card .acts', ['visibility: hidden', 'pointer-events: none']);
  const rules = positionedRules(list);
  // the rule that hides the bar is found by what it does, so a weaker selector is judged (and fails) rather than "not found"
  const hide = rules.find((r) => r.selectors.some((x) => /\.acts\b/.test(x)) && /(^| )visibility: hidden;/.test(r.body) && !r.selectors.some((x) => /completing/.test(x)));
  if (hide !== undefined) {
    const weakest = hide.selectors.map(specificityOf).reduce((a, b) => (winsOver({ spec: a, at: 1 }, { spec: b, at: 0 }) ? b : a));
    const h = { spec: weakest, at: hide.at };
    const showers = [
      ['.card:hover .acts', ['.card:hover .acts', '.card:focus-within .acts']],
      ['.card:focus-within .acts', ['.card:hover .acts', '.card:focus-within .acts']],
      ['.card .acts:has(button[aria-expanded="true"])', ['.card .acts:has(button[aria-expanded="true"])']],
    ];
    const seen = new Set();
    for (const [label] of showers) {
      const r = rules.find((x) => x.selectors.includes(label));
      if (r === undefined) out.push(`the rule of ${label} is gone (the hide is judged against it)`);
      else if (!winsOver(h, { spec: specificityOf(label), at: r.at })) out.push(`the select-mode hide does not beat ${label}`);
      seen.add(label);
    }
    for (const [query, label] of [['(hover: none)', 'the (hover: none) rule'], ['(max-width: 560px)', 'the 560 px rule']]) {
      const blocks = mediaBlocks(list, query);
      const start = blocks.length === 1 ? list.indexOf(blocks[0]) : -1;
      const inner = blocks.length === 1 ? positionedRules(blocks[0]).find((x) => x.selectors.includes('.card .acts')) : undefined;
      if (inner === undefined) out.push(`${label} of .card .acts is gone (the hide is judged against it)`);
      else if (!winsOver(h, { spec: specificityOf('.card .acts'), at: start + inner.at })) out.push(`the select-mode hide does not beat ${label}`);
    }
    // nothing makes the bar visible again
    for (const r of rules) if (/visibility:\s*visible/.test(r.body) && r.selectors.some((x) => /\.acts/.test(x))) out.push(`${r.selectors.join(', ')} sets visibility: visible`);
  }
  // the selected card
  need('', list, 'body.selecting .card.selected', ['border-color: var(--accent)', 'box-shadow: 0 0 0 2px color-mix(in oklab, var(--accent) 45%, transparent), var(--card-shadow)']);
  if (!/body\.selecting \.card\.selected\s*\{[^}]*background:\s*color-mix\(in oklab, var\(--accent\) \d+%, var\(--card-bg\)\)/.test(list)) out.push('the selected card has no --accent wash over --card-bg');
  const selected = positionedRules(list).find((x) => x.selectors.some((y) => /\.selected\b/.test(y)) && /border-color:/.test(x.body));
  if (selected !== undefined) {
    const mine = { spec: specificityOf(selected.selectors[0]), at: selected.at };
    for (const other of ['.card.event', '.card:hover', '.b-acc .card']) {
      const r = positionedRules(list).find((x) => x.selectors.includes(other));
      if (r !== undefined && winsOver({ spec: specificityOf(other), at: r.at }, mine)) out.push(`${other} beats the selected card`);
    }
  }
  // the bar
  need('', list, '.bulk', ['position: fixed', 'left: 50%', 'bottom: 16px', 'transform: translateX(-50%)', 'z-index: 120', 'display: flex', 'flex-wrap: wrap', 'width: min(var(--col), 94vw)',
    'border: 1px solid color-mix(in oklab, var(--primary-500) 60%, var(--border))', 'border-radius: 18px', 'background: color-mix(in oklab, var(--surface) 82%, var(--primary) 18%)',
    'box-shadow: var(--popover-shadow)', 'backdrop-filter: blur(8px)']);
  need('', list, '.bulk-count', ['white-space: nowrap']);
  need('', list, '.bulk-note', ['color: var(--muted)']);
  need('', list, '.bulk .grow', ['flex: 1']);
  need('', list, '.bulk button[aria-disabled="true"]', ['opacity: .5', 'cursor: not-allowed', 'filter: none']);
  need('', list, '.bulk .danger-btn', ['background: var(--surface)']);
  // the toolbar's pressed Select and its narrow row
  need('', header, '#select-button[aria-pressed="true"]', ['border-color: var(--accent)', 'color: var(--text)', 'background: color-mix(in oklab, var(--accent) 14%, transparent)']);
  const narrow = mediaBlocks(header, '(max-width: 480px)');
  if (narrow.length !== 1 || bodyOf(narrow[0], '.b-tools') === '' || !bodyOf(narrow[0], '.b-tools').includes('margin-left: auto;')) out.push('header.css: the 480 px block lacks .b-tools { margin-left: auto }');
  // the bar's room, measured live (--bulk-room)
  need('', overlays, 'body.selecting .toast', ['bottom: var(--bulk-room, 112px)']);
  need('', layout, 'body.selecting .app-footer', ['padding-bottom: var(--bulk-room, 112px)']);
  need('', layout, ':root', ['scroll-padding-bottom: var(--bulk-room, 0px)']);
  // one block each of motion and forced colors, with select mode's rules
  const one = (css, name, query, fn) => {
    const blocks = mediaBlocks(css, query);
    if (blocks.length !== 1) out.push(`${name}: the ${query} block is missing or repeated`);
    else fn(blocks[0]);
  };
  one(list, 'list.css', '(prefers-reduced-motion: reduce)', (b) => {
    const transition = positionedRules(b).filter((r) => /transition: none;/.test(r.body)).flatMap((r) => r.selectors);
    for (const sel of ['.bulk', '.bulk button', '.selbox input']) if (!transition.includes(sel)) out.push(`reduced motion: ${sel} keeps its transition`);
  });
  one(list, 'list.css', '(forced-colors: active)', (b) => {
    need('forced colors: ', b, 'body.selecting .card.selected', ['outline: 2px solid Highlight']);
    need('forced colors: ', b, '.bulk', ['border-color: CanvasText']);
    need('forced colors: ', b, '.bulk button[aria-disabled="true"]', ['color: GrayText', 'border-color: GrayText']);
  });
  one(header, 'header.css', '(forced-colors: active)', (b) => need('forced colors: ', b, '#select-button[aria-pressed="true"]', ['border-color: Highlight', 'outline: 2px solid Highlight']));
  // --bulk-room is read in these three rules and nowhere else
  const users = [];
  for (const [name, css] of [['list.css', list], ['header.css', header], ['overlays.css', overlays], ['layout.css', layout]]) {
    for (const r of positionedRules(css)) if (/--bulk-room/.test(r.body)) users.push(`${name}: ${r.selectors.join(', ')}`);
  }
  // Changes on purpose in v1.7.0 (item 5): the update prompt rides above the bar as the toast does, and its room adds to the bar's.
  const want = ['overlays.css: body.selecting .toast', 'layout.css: body.selecting .app-footer', 'layout.css: :root', 'overlays.css: body.selecting .update-prompt',
    'layout.css: :root:has(#update-prompt:not(:empty))', 'layout.css: :root:has(#update-prompt:not(:empty)) body.selecting .app-footer',
    'layout.css: :root:has(#update-prompt.is-long:not(:empty))', 'layout.css: :root:has(#update-prompt.is-long:not(:empty)) body.selecting .app-footer'];
  if (users.slice().sort().join('|') !== want.slice().sort().join('|')) out.push(`--bulk-room is used by ${users.join(' and ') || 'nobody'}, not by ${want.join(', ')}`);
  return out;
}

describe('select mode (v1.4.3, item 13)', () => {
  const sheets4 = () => ({ list: readSheet('list.css'), header: readSheet('header.css'), overlays: readSheet('overlays.css'), layout: readSheet('layout.css') });

  test('the sheets hold every rule of item 13, and every sheet is free of the problems of item 2', () => {
    assert.deepEqual(selectCssProblems(sheets4()), []);
    for (const name of ['list.css', 'header.css', 'overlays.css', 'layout.css']) assert.deepEqual(sheetProblems(name, readSheet(name), TOKENS()), [], name);
  });

  test('the only !important of styles/ is the [hidden] rule, and the new rules add no gradient, url( or weight outside 400, 600 and 800', () => {
    const all = fs.readdirSync(STYLES).filter((f) => f.endsWith('.css')).flatMap((f) => [...readSheet(f).matchAll(/[^{}]*\{[^{}]*!important[^{}]*\}/g)].map((m) => `${f}: ${squash(m[0])}`));
    assert.equal(all.length, 1, all.join('\n'));
    assert.match(all[0], /^base\.css: \[hidden\]/);
  });

  test('--bulk-room and --col are declared where the sheets say: --col on #app in layout.css, --bulk-room by src/ui/select-mode.js (CSSOM)', () => {
    assert.match(readSheet('layout.css'), /#app\s*\{[^}]*--col:\s*clamp\(/);
    const src = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/select-mode.js'), 'utf8');
    assert.match(src, /setProperty\('--bulk-room'/);
    assert.match(src, /removeProperty\('--bulk-room'\)/);
  });

  test('the hide of .acts has the specificity (0,3,1), after the open-menu rule that has the same, and the five showing rules are below it', () => {
    assert.deepEqual(specificityOf('body.selecting .card .acts'), [0, 3, 1]);
    assert.deepEqual(specificityOf('.card:hover .acts'), [0, 3, 0]);
    assert.deepEqual(specificityOf('.card .acts:has(button[aria-expanded="true"])'), [0, 3, 1]);
    assert.deepEqual(specificityOf('.card .acts'), [0, 2, 0]);
    assert.deepEqual(specificityOf(':where(.a) .b'), [0, 1, 0]);
    assert.deepEqual(specificityOf('#select-button[aria-pressed="true"]'), [1, 1, 0]);
    assert.deepEqual(specificityOf('.a:not(.b, #c)'), [1, 1, 0]);
  });
});

describe('the select-mode judge, on planted sheets (it can fail)', () => {
  const real = () => ({ list: readSheet('list.css'), header: readSheet('header.css'), overlays: readSheet('overlays.css'), layout: readSheet('layout.css') });
  const plant = (sheet, from, to) => {
    const all = real();
    assert.ok(all[sheet].includes(from), `${sheet} holds ${from}`);
    return { ...all, [sheet]: all[sheet].replace(from, to) };
  };

  test('the real sheets pass', () => {
    assert.deepEqual(selectCssProblems(real()), []);
  });

  test("F3's opacity-only hide of the action bar fails (Edit and the menu button would stay in the Tab order)", () => {
    const f = selectCssProblems(plant('list', 'body.selecting .card .acts {\n  visibility: hidden;\n  pointer-events: none;', 'body.selecting .card .acts {\n  opacity: 0;\n  pointer-events: none;'));
    assert.ok(f.includes('body.selecting .card .acts lacks visibility: hidden'), f.join('\n'));
  });

  test('the hide placed before the open-menu rule (an equal specificity, an earlier place) fails, and so does a hide that is less specific than the touch rule', () => {
    const all = real();
    const hideRule = /body\.selecting \.card \.acts \{[^}]*\}\n\n/.exec(all.list)[0];
    const moved = { ...all, list: hideRule + all.list.replace(hideRule, '') };
    const f = selectCssProblems(moved);
    assert.ok(f.includes('the select-mode hide does not beat .card .acts:has(button[aria-expanded="true"])'), f.join('\n'));
    const weak = selectCssProblems(plant('list', 'body.selecting .card .acts {\n  visibility', '.card .acts {\n  visibility'));
    assert.ok(weak.some((l) => /does not beat/.test(l) || /has no rule/.test(l)), weak.join('\n'));
  });

  test('a hide that no longer beats the 560 px rule or the touch rule fails (a weaker selector placed before them)', () => {
    const all = real();
    const weakened = all.list.replace('body.selecting .card .acts {\n  visibility: hidden;\n  pointer-events: none;\n}\n\n', '');
    const f = selectCssProblems({ ...all, list: '.card .acts {\n  visibility: hidden;\n  pointer-events: none;\n}\n\n' + weakened });
    assert.ok(f.some((l) => /does not beat/.test(l)), f.join('\n'));
  });

  test('the card controls left in select mode, the box without its size, and the selected card without its ring or wash fail', () => {
    assert.ok(selectCssProblems(plant('list', 'body.selecting .card .evmark,\n', '')).includes('body.selecting .card .evmark is not display: none in select mode'));
    assert.ok(selectCssProblems(plant('list', 'body.selecting .card .ins {\n  display: none;', 'body.selecting .card .ins {\n  display: block;')).includes('body.selecting .card .ins is not display: none in select mode'));
    assert.ok(selectCssProblems(plant('list', '  width: 20px;\n  height: 20px;\n  margin: 0;\n  accent-color', '  width: 16px;\n  height: 20px;\n  margin: 0;\n  accent-color')).includes('.selbox input lacks width: 20px'));
    assert.ok(selectCssProblems(plant('list', '0 0 0 2px color-mix(in oklab, var(--accent) 45%, transparent)', '0 0 0 2px color-mix(in oklab, var(--accent) 20%, transparent)')).some((l) => /body\.selecting \.card\.selected lacks box-shadow/.test(l)));
    assert.ok(selectCssProblems(plant('list', 'background: color-mix(in oklab, var(--accent) 6%, var(--card-bg))', 'background: var(--card-bg)')).includes('the selected card has no --accent wash over --card-bg'));
  });

  test('a selected card that a hover, an event or a Completed box rule would repaint fails (the selector outweighs them)', () => {
    const f = selectCssProblems(plant('list', 'body.selecting .card.selected {\n  border-color', '.card.selected {\n  border-color'));
    assert.ok(f.includes('.b-acc .card beats the selected card'), f.join('\n'));
  });

  test('the bar: not fixed, not centred, a z-index under the menus (400) or without its border, and a Delete without its own fill fail', () => {
    assert.ok(selectCssProblems(plant('list', '  position: fixed;\n  left: 50%;\n  bottom: 16px;', '  position: absolute;\n  left: 50%;\n  bottom: 16px;')).includes('.bulk lacks position: fixed'));
    assert.ok(selectCssProblems(plant('list', 'z-index: 120;', 'z-index: 20;')).includes('.bulk lacks z-index: 120'));
    assert.ok(selectCssProblems(plant('list', '  border: 1px solid color-mix(in oklab, var(--primary-500) 60%, var(--border));', '  border: 0;')).some((l) => /^\.bulk lacks border: 1px solid/.test(l)));
    assert.ok(selectCssProblems(plant('list', '.bulk .danger-btn {\n  background: var(--surface);', '.bulk .danger-btn {\n  color: var(--danger);')).includes('.bulk .danger-btn lacks background: var(--surface)'));
    assert.ok(selectCssProblems(plant('list', '.bulk button[aria-disabled="true"] {\n  opacity: .5;', '.bulk button[aria-disabled="true"] {\n  opacity: 1;')).includes('.bulk button[aria-disabled="true"] lacks opacity: .5'));
  });

  test("the bar's room: a fixed 96 px lift, no footer room and no scroll padding fail (the measured --bulk-room is the one source)", () => {
    assert.ok(selectCssProblems(plant('overlays', 'bottom: var(--bulk-room, 112px);', 'bottom: 96px;')).some((l) => /body\.selecting \.toast lacks bottom/.test(l)));
    assert.ok(selectCssProblems(plant('layout', 'padding-bottom: var(--bulk-room, 112px);', 'padding-bottom: 120px;')).some((l) => /body\.selecting \.app-footer lacks padding-bottom/.test(l)));
    assert.ok(selectCssProblems(plant('layout', 'scroll-padding-bottom: var(--bulk-room, 0px);', 'scroll-padding-bottom: 0px;')).includes(':root lacks scroll-padding-bottom: var(--bulk-room, 0px)'));
    const extra = selectCssProblems(plant('list', '.bulk-count {\n  margin-right: 4px;', '.bulk-count {\n  margin-bottom: var(--bulk-room, 1px);\n  margin-right: 4px;'));
    assert.ok(extra.some((l) => /^--bulk-room is used by/.test(l)), extra.join('\n'));
  });

  test('the pressed Select without its rule or with F3 accent text, the 480 px row not at the right, and the forced-colors edges dropped fail', () => {
    assert.ok(selectCssProblems(plant('header', '  color: var(--text);\n  background: color-mix(in oklab, var(--accent) 14%', '  color: var(--accent);\n  background: color-mix(in oklab, var(--accent) 14%')).includes('#select-button[aria-pressed="true"] lacks color: var(--text)'));
    assert.ok(selectCssProblems(plant('header', '  .b-tools {\n    margin-left: auto;\n  }', '  .b-tools {\n    margin-left: 0;\n  }')).includes('header.css: the 480 px block lacks .b-tools { margin-left: auto }'));
    assert.ok(selectCssProblems(plant('header', '    border-color: Highlight;\n    outline: 2px solid Highlight;', '    border-color: Highlight;')).some((l) => /^forced colors: #select-button\[aria-pressed="true"\] lacks outline/.test(l)));
    assert.ok(selectCssProblems(plant('list', '  body.selecting .card.selected {\n    outline: 2px solid Highlight;', '  body.selecting .card.selected {\n    outline: 0;')).some((l) => /^forced colors: body\.selecting \.card\.selected lacks outline/.test(l)));
    assert.ok(selectCssProblems(plant('list', '  .bulk {\n    border-color: CanvasText;', '  .bulk {\n    border-color: Canvas;')).includes('forced colors: .bulk lacks border-color: CanvasText'));
  });

  test('a transition kept under reduced motion on the bar or the box, and an !important, fail', () => {
    assert.ok(selectCssProblems(plant('list', '  .bulk,\n  .bulk button,\n  .selbox input {', '  .selbox input {')).some((l) => /^reduced motion: \.bulk keeps its transition/.test(l)));
    assert.ok(selectCssProblems(plant('list', 'accent-color: var(--accent);\n  cursor: pointer;', 'accent-color: var(--accent) !important;\n  cursor: pointer;')).includes('list.css has an !important'));
  });

  test('a color literal in the bar fails the sheet judge', () => {
    const bad = real().list.replace('box-shadow: var(--popover-shadow);\n  backdrop-filter', 'box-shadow: 0 18px 50px #000a;\n  backdrop-filter');
    assert.ok(sheetProblems('list.css', bad, TOKENS()).some((p) => /#000a/.test(p)));
  });
});

// ---------- v1.4.4: General's default color and icon (item 11) ----------

/** What item 11 fixes in settings.css for General's two groups: [] when all hold. The captions are forms.css' `.field` labels, the tiles task.css'. */
function defaultsCssProblems(settings) {
  const out = [];
  const rules = rulesOf(settings);
  const need = (selector, decls) => {
    const body = rules.filter((r) => squash(r.selector) === selector).map((r) => squash(r.body)).join(' ');
    if (body === '') {
      out.push(`${selector} has no rule`);
      return;
    }
    for (const d of decls) if (!body.includes(`${d};`)) out.push(`${selector} lacks ${d}`);
  };
  need('.defaults-row', ['display: flex', 'flex-wrap: wrap', 'align-items: center', 'gap: 10px', 'min-width: 0']);
  need('.defaults-row > *', ['min-width: 0']);
  return out;
}

describe('General\'s default color and icon (v1.4.4, item 11)', () => {
  const css = readSheet('settings.css');

  test('the row of the default color wraps and nothing in it holds it wider than the panel', () => {
    assert.deepEqual(defaultsCssProblems(css), []);
  });

  test('a row that does not wrap, one that can\'t shrink, and a dropped rule fail', () => {
    const plant = (from, to) => {
      assert.ok(css.includes(from), from);
      return defaultsCssProblems(css.replace(from, to));
    };
    assert.ok(plant('.defaults-row {\n  display: flex;\n  flex-wrap: wrap;', '.defaults-row {\n  display: flex;\n  flex-wrap: nowrap;').includes('.defaults-row lacks flex-wrap: wrap'));
    assert.ok(plant('.defaults-row > * {\n  min-width: 0;', '.defaults-row > * {\n  min-width: auto;').includes('.defaults-row > * lacks min-width: 0'));
    assert.ok(plant('.defaults-row > * {', '.defaults-row > span {').includes('.defaults-row > * has no rule'));
  });
});

// ---------- v1.5.0: the calendar's sheet ----------

/** The bodies of the `@media` blocks whose condition is exactly `query` (mediaBlocks also takes a longer condition that starts with it). */
const exactMediaBlocks = (css, query) => {
  const marked = css.split(`@media ${query} {`).length - 1;
  return mediaBlocks(css, `${query} {`).slice(0, marked);
};

/** What the briefs of v1.5.0 (item 6), v1.5.1 (item 5), v1.5.2 (item 7) and v1.5.3 (item 4) fix in calendar.css: [] when all hold. `css` has its comments removed. */
function calendarCssProblems(css) {
  const out = [];
  const rules = rulesOf(css);
  const plain = rulesOf(css.replace(/@media [^{]*\{[\s\S]*?\n\}\n/g, ''));
  const narrowBlocks = exactMediaBlocks(css, '(max-width: 640px)');
  const forcedBlocks = exactMediaBlocks(css, '(forced-colors: active)');
  const dotBlocks = exactMediaBlocks(css, '(forced-colors: active) and (max-width: 640px)');
  const weekBlocks = exactMediaBlocks(css, '(max-width: 960px)');
  const needIn = (list, where, selector, decls) => {
    const body = list.filter((r) => squash(r.selector) === selector).map((r) => squash(r.body)).join(' ');
    if (body === '') {
      out.push(`${where}${selector} has no rule`);
      return;
    }
    for (const d of decls) if (!` ${body}`.includes(` ${d};`)) out.push(`${where}${selector} lacks ${d}`);
  };

  // no opacity anywhere: finished is --muted and struck through, a neighbouring month's number is full --muted
  for (const r of rules) if (/(?<![a-z-])opacity\s*:/.test(r.body)) out.push(`${squash(r.selector)} sets an opacity`);
  // an outline on a chip, a row or a dot never replaces the focus ring
  for (const r of rules) {
    if (!/(?<![a-z-])outline(-style|-width|-color)?\s*:/.test(r.body)) continue;
    for (const part of squash(r.selector).split(',')) {
      if (/\.(chip|wev)(?![\w-])/.test(part) && !part.includes(':not(:focus-visible)')) out.push(`${part.trim()} sets an outline over the focus ring`);
    }
  }

  // the panel and the grid
  needIn(plain, '', '.cal', ['min-width: 0', 'padding: 18px', 'border: 1px solid var(--border)', 'border-radius: 20px',
    'background: color-mix(in oklab, var(--surface-2) 55%, transparent)', 'box-shadow: var(--card-shadow)']);
  // v1.5.2: `.cal-item .vh` too, or the drag's ghost in <body> shows the hidden states
  needIn(plain, '', '.cal .vh, .cal-item .vh', ['position: absolute', 'width: 1px', 'height: 1px', 'overflow: hidden', 'clip-path: inset(50%)']);
  needIn(plain, '', '.cal-grid', ['width: 100%', 'table-layout: fixed']);
  needIn(plain, '', '.cal-grid td', ['height: 112px', 'vertical-align: top', 'background: var(--surface)']);
  needIn(plain, '', '.cal-grid td.out:not([data-drop-target])', ['background: color-mix(in oklab, var(--surface) 70%, var(--surface-2))']);
  needIn(plain, '', '.dn', ['height: 22px', 'min-width: 22px', 'color: var(--text)']);
  needIn(plain, '', '.cal-cell.out .dn', ['color: var(--muted)']);
  needIn(plain, '', '.cal-cell.today .dn', ['background: var(--primary-500)', 'color: var(--on-primary-500)']);
  const order = plain.map((r) => squash(r.selector));
  if (!(order.indexOf('.cal-cell.today .dn') > order.indexOf('.cal-cell.out .dn'))) out.push('.cal-cell.today .dn comes before .cal-cell.out .dn');

  // chips and rows: position: relative keeps a long title's hidden states from widening the page
  needIn(plain, '', '.chip, .wev', ['--c: var(--primary)', 'position: relative', 'min-height: 24px', 'border-left: 3px solid var(--c)', 'color: var(--text)',
    'box-shadow: inset 0 0 0 1px var(--border)']);
  needIn(plain, '', '.chip', ['overflow: hidden', 'white-space: nowrap', 'text-overflow: ellipsis', 'background: color-mix(in oklab, var(--c) 22%, var(--surface))']);
  needIn(plain, '', '.wev', ['background: color-mix(in oklab, var(--c) 20%, var(--surface))', 'overflow-wrap: anywhere']);
  needIn(plain, '', '.chip:hover, .wev:hover', ['border-color: var(--c)']);
  needIn(plain, '', '.chip.done, .wev.done', ['background: color-mix(in oklab, var(--c) 8%, var(--surface))', 'color: var(--muted)', 'text-decoration: line-through']);
  needIn(plain, '', '.chip.od:not(:focus-visible), .wev.od:not(:focus-visible)', ['outline: 1px solid var(--danger)', 'outline-offset: -1px']);
  needIn(plain, '', '.wev small', ['color: var(--text)']);
  needIn(plain, '', '.cal-note.overdue .cal-note-label', ['color: var(--danger)']);
  needIn(plain, '', '.cal-note', ['color: var(--muted)']);
  needIn(plain, '', '.day-agenda h4', ['text-transform: uppercase']);

  // v1.5.1: the head's outer columns are equal, so neither Month | Week nor the nav moves with the title, and a pressed segment is no wider
  needIn(plain, '', '.cal-head', ['display: grid', 'grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr)', 'align-items: center']);
  needIn(plain, '', '.cal-head .seg', ['justify-self: center']);
  needIn(plain, '', '.cal-head .seg button[aria-pressed]', ['font-weight: 400']);
  needIn(plain, '', '.cal-nav', ['justify-self: end']);

  // v1.5.1: the week
  needIn(plain, '', '.week', ['display: grid', 'grid-template-columns: repeat(7, minmax(0, 1fr))', 'gap: 8px', 'margin: 0', 'padding: 0', 'list-style: none']);
  needIn(plain, '', '.wday', ['min-width: 0', 'min-height: 150px', 'padding: 8px', 'border: 1px solid var(--border)', 'border-radius: 12px',
    'background: var(--surface)', 'scroll-margin: 8px 0 16px']); // Changes on purpose in v2.0.0: the page's scroll-padding-top clears the sticky header
  needIn(plain, '', '.wday.today', ['border-color: var(--accent)', 'box-shadow: 0 0 0 1px var(--accent)']);
  // v1.5.3: the opened day; a held drag's day shows the drag's own look
  needIn(plain, '', '.wday.hl:not([data-drop-target])', ['outline: 2px solid var(--day-ring)', 'outline-offset: -2px']);
  needIn(plain, '', '.wday h4', ['margin: 0', 'color: var(--muted)', 'font: 13px var(--mono)', 'text-transform: uppercase']);
  needIn(plain, '', '.wday.today h4', ['color: var(--accent)']);
  needIn(plain, '', '.week .wev small', ['white-space: normal']);
  for (const r of rules) if (/\.wday/.test(r.selector) && /letter-spacing\s*:/.test(r.body)) out.push(`${squash(r.selector)} sets a letter spacing`);
  if (weekBlocks.length !== 1) out.push('the 960 px block is missing or repeated');
  else {
    const stacked = rulesOf(weekBlocks[0]);
    needIn(stacked, '960 px: ', '.week', ['grid-template-columns: minmax(0, 1fr)']);
    needIn(stacked, '960 px: ', '.wday', ['min-height: 0']);
    // v1.5.2: a finger scrolls from a row and a note's chip; the row's grip drags it
    needIn(stacked, '960 px: ', '.agenda .cal-item, .cal-note .cal-item', ['touch-action: auto']);
    needIn(stacked, '960 px: ', '.agenda .cal-item', ['position: relative']);
    needIn(stacked, '960 px: ', '.agenda .wev', ['padding-right: 48px']);
    needIn(stacked, '960 px: ', '.agenda .cal-grip', ['position: absolute', 'top: 0', 'right: 0', 'bottom: 0', 'display: grid', 'width: 44px', 'color: var(--text)']);
    needIn(stacked, '960 px: ', '.cal-hint-wide', ['display: none']);
    needIn(stacked, '960 px: ', '.cal-hint-stacked', ['display: inline']);
    // `.cal-hint-stacked` has the weight of the rule that hides it: it has to come after it
    if (css.indexOf('@media (max-width: 960px)') < css.indexOf('.cal-grip,\n.cal-hint-stacked {')) out.push('the 960 px block comes before the rule that hides the stacked hint');
    // the same weight as the rules it changes: it has to come after them
    if (css.indexOf('@media (max-width: 960px)') < css.search(/\n\.wday \{/)) out.push('the 960 px block comes before the rules it changes');
  }

  // v1.5.2 (item 7): the drag
  needIn(plain, '', '.cal-grip, .cal-hint-stacked', ['display: none']);
  needIn(plain, '', '.cal-item > button', ['cursor: grab']);
  needIn(plain, '', '.cal.busy, .cal.busy .drag-handle, .cal.busy .cal-item > button', ['cursor: progress']);
  needIn(plain, '', '.cal-hint', ['color: var(--muted)']);
  // overlays.css comes later with `.drag-handle { touch-action: none }`: a rule here that changes touch-action stands in the stacked block only, and has two
  // classes or more in every selector (with one, it loses and a phone can't scroll from a row)
  const touching = (list) => list.filter((r) => /(?<![a-z-])touch-action\s*:/.test(r.body));
  if (touching(rules).length !== weekBlocks.reduce((n, b) => n + touching(rulesOf(b)).length, 0)) out.push('a touch-action stands outside the 960 px block');
  for (const r of touching(rules)) {
    for (const part of squash(r.selector).split(',')) {
      if ((part.match(/\.[a-z][a-z0-9-]*/g) ?? []).length < 2) out.push(`${part.trim()} sets touch-action with less weight than two classes`);
    }
  }

  // the phone
  if (narrowBlocks.length !== 1) out.push('the 640 px block is missing or repeated');
  else {
    const narrow = rulesOf(narrowBlocks[0]);
    const at = '640 px: ';
    needIn(narrow, at, '.cal', ['padding: 10px 6px']);
    needIn(narrow, at, '.cal-head', ['grid-template-columns: auto minmax(0, 1fr)']);
    needIn(narrow, at, '.cal-title', ['grid-column: 1 / -1']);
    needIn(narrow, at, '.cal-head .seg', ['justify-self: start']);
    needIn(narrow, at, '.cal-grid td', ['height: 54px']);
    needIn(narrow, at, '.cal-grid td.sel', ['box-shadow: inset 0 0 0 2px var(--accent)']);
    needIn(narrow, at, '.cal-grid td.sel[data-drop-target]', ['box-shadow: none']);
    needIn(narrow, at, '.cal-grid button.day', ['width: 100%', 'height: 26px', 'border: 0', 'background: transparent', 'filter: none']);
    needIn(narrow, at, '.cal-grid button.day:focus-visible', ['outline-offset: -2px']);
    needIn(narrow, at, '.cal-grid .chips', ['grid-template-columns: repeat(2, minmax(0, 1fr))', 'gap: 14px 0', 'padding-top: 7px']);
    needIn(narrow, at, '.cal-grid .chips li', ['height: 12px']);
    needIn(narrow, at, '.cal-grid .chip', ['width: 12px', 'height: 12px', 'min-height: 0', 'padding: 0', 'border: 0', 'border-radius: 50%', 'overflow: visible',
      'background: var(--c)', 'box-shadow: inset 0 0 0 1px var(--muted)', 'font-size: 0']);
    needIn(narrow, at, '.cal-grid .chip::after', ['content: ""', 'position: absolute', 'inset: -7px']);
    needIn(narrow, at, '.cal-grid .chip.done', ['background: var(--surface)', 'box-shadow: inset 0 0 0 1px var(--muted), inset 0 0 0 3px var(--c)']);
    needIn(narrow, at, '.cal-grid .chip.done::before', ['position: absolute', 'height: 2px', 'background: var(--muted)']);
    needIn(narrow, at, '.cal-grid .chip.od:not(:focus-visible)', ['outline: 2px solid var(--danger)', 'outline-offset: 1px']);
  }

  // forced colors
  if (forcedBlocks.length !== 1) out.push('the forced-colors block is missing or repeated');
  else {
    const forced = rulesOf(forcedBlocks[0]);
    const at = 'forced colors: ';
    needIn(forced, at, '.chip, .wev', ['border: 1px solid CanvasText']);
    needIn(forced, at, '.chip.od:not(:focus-visible), .wev.od:not(:focus-visible)', ['outline: 2px solid CanvasText', 'outline-offset: 1px']);
    needIn(forced, at, '.cal-grid th, .cal-grid td', ['outline: 1px solid CanvasText']);
    needIn(forced, at, '.cal-grid td.sel:not([data-drop-target])', ['outline: 2px solid Highlight']);
    needIn(forced, at, '.cal-cell.today .dn', ['forced-color-adjust: none', 'background: Highlight', 'color: HighlightText']);
    needIn(forced, at, '.wday.today', ['outline: 2px solid Highlight']);
    // v1.5.3: the opened day is a double line; today keeps an outline of its own
    needIn(forced, at, '.wday.hl', ['padding: 6px', 'border: 3px double CanvasText']);
    needIn(forced, at, '.wday.hl:not(.today):not([data-drop-target])', ['outline: none']);
    needIn(forced, at, '.wday.today.hl:not([data-drop-target])', ['outline: 2px solid Highlight', 'outline-offset: 0']);
    const inOrder = forced.map((r) => squash(r.selector));
    if (inOrder.indexOf('.wday.hl') < inOrder.indexOf('.wday.today')) out.push('forced colors: .wday.hl comes before .wday.today');
  }
  if (dotBlocks.length !== 1) out.push('the forced-colors block of the dots is missing or repeated');
  else {
    needIn(rulesOf(dotBlocks[0]), 'forced colors, dots: ', '.cal-grid .chip',
      ['forced-color-adjust: none', '--muted: CanvasText', '--surface: Canvas', '--danger: CanvasText', '--focus: Highlight']);
  }
  return out;
}

// ---------- v1.5.0: the List | Calendar switch and the two views (item 7) ----------

/** The problems of item 7's rules in header.css and layout.css: [] when all hold. */
function switchCssProblems({ header, layout }) {
  const out = [];
  const bodies = (css, selector) => rulesOf(css).filter((r) => squash(r.selector) === selector).map((r) => squash(r.body));
  const need = (where, css, selector, decls) => {
    const found = bodies(css, selector);
    if (found.length === 0) {
      out.push(`${where}${selector} has no rule`);
      return;
    }
    for (const d of decls) if (!` ${found.join(' ')}`.includes(` ${d};`)) out.push(`${where}${selector} lacks ${d}`);
  };

  // the header row: the title keeps its width before the count is filled, the switch stands after it at the left
  need('', header, '.b-toolbar h2', ['margin: 0', 'min-width: 116px']);
  need('', header, '.b-toolbar .seg', ['margin-right: auto']);
  // one weight for both states: task.css's 600 on the pressed segment would widen it, and the other button would move at every switch
  need('', header, '.b-toolbar .seg button[aria-pressed]', ['font-weight: 400']);
  const phone = exactMediaBlocks(header, '(max-width: 640px)');
  if (phone.length !== 1) out.push('header.css: the 640 px block is missing or repeated');
  else need('640 px: ', phone[0], '.b-tools', ['width: 100%', 'justify-content: flex-end']);
  const small = exactMediaBlocks(header, '(max-width: 480px)');
  if (small.length === 1 && bodies(small[0], '.b-toolbar h2').length > 0) out.push('header.css: the 480 px block still gives the title a row');
  if (/data-view/.test(header)) out.push('header.css changes with the view: nothing in the header may move');

  // the views, by #app[data-view] alone; only the calendar is wider than the column
  need('', layout, '#app', ['--col: clamp(300px, 92vw, 760px)', '--wide: min(1100px, 94vw)']);
  const views = [
    ['#app:not([data-view="calendar"]) #calendar', 'display: none;'],
    ['#calendar', 'width: var(--wide); justify-self: center;'],
    ['#app[data-view="calendar"] #list, #app[data-view="calendar"] #search-bar', 'display: none;'],
    ['#app[data-view="calendar"] #select-button, #app[data-view="calendar"] #search-button', 'visibility: hidden;'],
  ];
  for (const [selector, body] of views) {
    if (bodies(layout, selector).join(' ') !== body) out.push(`layout.css: ${selector} is not { ${body} }`);
  }
  for (const r of rulesOf(layout)) {
    const selector = squash(r.selector);
    if (/data-view/.test(selector) && !views.some(([s]) => s === selector)) out.push(`layout.css: ${selector} is another rule of the views`);
    if (/var\(--wide\)/.test(r.body) && selector !== '#calendar') out.push(`layout.css: ${selector} takes the calendar's width`);
  }
  return out;
}

describe('the switch and the views (v1.5.0, item 7)', () => {
  const sheetsOf = () => ({ header: readSheet('header.css'), layout: readSheet('layout.css') });

  test('header.css and layout.css hold every rule of item 7', () => {
    assert.deepEqual(switchCssProblems(sheetsOf()), []);
  });

  test('planted: the old h2 margin, no min-width, no 640 px row, the 480 px title row, the calendar widening the column and a tool hidden by display fail', () => {
    const real = sheetsOf();
    const plant = (name, from, to) => {
      assert.ok(real[name].includes(from), `${name} holds ${from}`);
      return { ...real, [name]: real[name].replace(from, to) };
    };
    const cases = [
      [plant('header', '  margin: 0;\n  min-width: 116px;', '  margin: 0 auto 0 0;\n  min-width: 116px;'), /\.b-toolbar h2 lacks margin: 0$/],
      [plant('header', '  min-width: 116px;\n', ''), /lacks min-width: 116px/],
      [plant('header', '.b-toolbar .seg {\n  margin-right: auto;', '.b-toolbar .seg {\n  margin-right: 0;'), /\.seg lacks margin-right: auto/],
      [plant('header', '.b-toolbar .seg button[aria-pressed] {', '.b-toolbar .seg button[aria-pressed="false"] {'), /button\[aria-pressed\] has no rule/],
      [plant('header', '@media (max-width: 640px) {\n  .b-tools {', '@media (max-width: 600px) {\n  .b-tools {'), /640 px block is missing/],
      [plant('header', '@media (max-width: 480px) {\n', '@media (max-width: 480px) {\n  .b-toolbar h2 {\n    width: 100%;\n  }\n\n'), /480 px block still gives/],
      [plant('layout', '#calendar {\n  width: var(--wide);', '#app[data-view="calendar"] .f-layout {\n  grid-template-columns: var(--wide);\n}\n\n#calendar {\n  width: var(--wide);'), /another rule of the views/],
      [plant('layout', '  visibility: hidden;\n}', '  display: none;\n}'), /#search-button is not/],
      [plant('layout', '#app[data-view="calendar"] #list,\n', ''), /#search-bar is not/],
      [plant('layout', '  --wide: min(1100px, 94vw);', '  --wide: 1100px;'), /lacks --wide/],
    ];
    for (const [sheetSet, re] of cases) {
      const problems = switchCssProblems(sheetSet);
      assert.ok(problems.some((p) => re.test(p)), `${re}: ${JSON.stringify(problems)}`);
    }
  });
});

describe('the calendar sheet (v1.5.0, item 6; v1.5.1, item 5)', () => {
  const calendar = readSheet('calendar.css');

  test("calendar.css holds every rule of the two items (no opacity, the focus ring kept, the head's grid, the week, one 960 px block), with no problem of v1.3.1's item 2", () => {
    assert.deepEqual(calendarCssProblems(calendar), []);
    assert.deepEqual(sheetProblems('calendar.css', calendar, TOKENS()), []);
  });
});

describe('the calendar judge, on planted sheets (it can fail)', () => {
  const good = readSheet('calendar.css');
  const problems = (css) => calendarCssProblems(css);
  const swap = (from, to) => {
    assert.ok(good.includes(from), `the sheet holds ${from}`);
    return good.replace(from, to);
  };

  test("F3's plain .chip.od, an outline on a dot without :not(:focus-visible) and F3's .55 opacity fail", () => {
    assert.ok(problems(`${good}\n.chip.od { outline: 1px solid var(--danger); }\n`).includes('.chip.od sets an outline over the focus ring'));
    assert.ok(problems(swap('  .cal-grid .chip.od:not(:focus-visible) {', '  .cal-grid .chip.od {')).includes('.cal-grid .chip.od sets an outline over the focus ring'));
    assert.ok(problems(`${good}\n.wev:focus-visible { outline-color: var(--danger); }\n`).includes('.wev:focus-visible sets an outline over the focus ring'));
    assert.ok(problems(swap('  text-decoration: line-through;\n}', '  text-decoration: line-through;\n  opacity: .55;\n}')).includes('.chip.done, .wev.done sets an opacity'));
    assert.ok(problems(`${good}\n.cal-cell.out .dn { opacity: .5; }\n`).includes('.cal-cell.out .dn sets an opacity'));
  });

  test("F3's 84 px cells, a phone cell without 54 px, the hit area dropped, a chip that can widen the page and a day ring outside the frame fail", () => {
    assert.ok(problems(swap('  height: 112px;', '  height: 84px;')).includes('.cal-grid td lacks height: 112px'));
    assert.ok(problems(swap('    height: 54px;', '    height: 44px;')).includes('640 px: .cal-grid td lacks height: 54px'));
    assert.ok(problems(swap('    inset: -7px;', '    inset: 0;')).includes('640 px: .cal-grid .chip::after lacks inset: -7px'));
    assert.ok(problems(swap('  position: relative;\n  display: block;', '  display: block;')).includes('.chip, .wev lacks position: relative'));
    assert.ok(problems(swap('    outline-offset: -2px;', '    outline-offset: 2px;')).includes('640 px: .cal-grid button.day:focus-visible lacks outline-offset: -2px'));
    assert.ok(problems(swap('    border: 0;\n    border-radius: 50%;', '    border: 1px solid var(--muted);\n    border-radius: 50%;')).includes('640 px: .cal-grid .chip lacks border: 0'));
  });

  test("F3's chip without an edge (a white item would not show on a light theme's cell) fails", () => {
    assert.ok(problems(swap('  box-shadow: inset 0 0 0 1px var(--border);\n  text-align: left;', '  box-shadow: none;\n  text-align: left;'))
      .includes('.chip, .wev lacks box-shadow: inset 0 0 0 1px var(--border)'));
  });

  test('a hollow dot without its line, a sel ring of --primary-500, a today circle before .out and a dropped forced-colors rule fail', () => {
    assert.ok(problems(swap('  .cal-grid .chip.done::before {', '  .cal-grid .chip.done::selection {')).includes('640 px: .cal-grid .chip.done::before has no rule'));
    assert.ok(problems(swap('inset 0 0 0 2px var(--accent)', 'inset 0 0 0 2px var(--primary-500)')).includes('640 px: .cal-grid td.sel lacks box-shadow: inset 0 0 0 2px var(--accent)'));
    const todayFirst = swap('.cal-cell.out .dn {\n  color: var(--muted);\n}', '').replace('.chips {\n  display: grid;', '.cal-cell.out .dn {\n  color: var(--muted);\n}\n\n.chips {\n  display: grid;');
    assert.ok(problems(todayFirst).includes('.cal-cell.today .dn comes before .cal-cell.out .dn'));
    assert.ok(problems(swap('    forced-color-adjust: none;\n  }\n}', '  }\n}')).includes('forced colors, dots: .cal-grid .chip lacks forced-color-adjust: none'));
    assert.ok(problems(good.replace(/@media \(forced-colors: active\) \{[\s\S]*?\n\}\n/, '')).includes('the forced-colors block is missing or repeated'));
    assert.ok(problems(good.replace(/@media \(max-width: 640px\) \{[\s\S]*?\n\}\n/, '')).includes('the 640 px block is missing or repeated'));
  });

  test("F3's flex head with `margin: 0 auto`, a pressed segment of weight 600 and a phone title beside the switch fail", () => {
    const flex = swap('  display: grid;\n  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);', '  display: flex;\n  justify-content: space-between;');
    assert.ok(problems(flex).includes('.cal-head lacks grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr)'));
    assert.ok(problems(swap('  justify-self: center;', '  margin: 0 auto;')).includes('.cal-head .seg lacks justify-self: center'));
    assert.ok(problems(swap('.cal-head .seg button[aria-pressed] {\n  font-weight: 400;', '.cal-head .seg button[aria-pressed] {\n  font-weight: 600;'))
      .includes('.cal-head .seg button[aria-pressed] lacks font-weight: 400'));
    assert.ok(problems(swap('  justify-self: end;\n', '')).includes('.cal-nav lacks justify-self: end'));
    assert.ok(problems(swap('    grid-column: 1 / -1;\n', '')).includes('640 px: .cal-title has no rule'));
    assert.ok(problems(swap('    grid-template-columns: auto minmax(0, 1fr);\n', '')).includes('640 px: .cal-head has no rule'));
  });

  test("F3's 900 px, a second 960 px block, one before its rules, a letter spacing, a time that is cut off and today without its forced-colors outline fail", () => {
    assert.ok(problems(swap('@media (max-width: 960px) {', '@media (max-width: 900px) {')).includes('the 960 px block is missing or repeated'));
    assert.ok(problems(`${good}\n@media (max-width: 960px) {\n  .week {\n    gap: 4px;\n  }\n}\n`).includes('the 960 px block is missing or repeated'));
    const block = /@media \(max-width: 960px\) \{[\s\S]*?\n\}\n/.exec(good)[0];
    assert.ok(problems(`${block}${good.replace(block, '')}`).includes('the 960 px block comes before the rules it changes'));
    assert.ok(problems(swap('  .wday {\n    min-height: 0;\n  }\n', '')).includes('960 px: .wday has no rule'));
    assert.ok(problems(swap('  font: 13px var(--mono);\n  text-transform: uppercase;\n}\n\n.wday.today h4', '  font: 13px var(--mono);\n  letter-spacing: .05em;\n  text-transform: uppercase;\n}\n\n.wday.today h4'))
      .includes('.wday h4 sets a letter spacing'));
    assert.ok(problems(swap('.week .wev small {\n  white-space: normal;', '.week .wev small {\n  white-space: nowrap;')).includes('.week .wev small lacks white-space: normal'));
    assert.ok(problems(swap('  grid-template-columns: repeat(7, minmax(0, 1fr));', '  grid-template-columns: repeat(7, 1fr);'))
      .includes('.week lacks grid-template-columns: repeat(7, minmax(0, 1fr))'));
    assert.ok(problems(swap('  min-height: 150px;\n', '')).includes('.wday lacks min-height: 150px'));
    assert.ok(problems(swap('  box-shadow: 0 0 0 1px var(--accent);\n', '')).includes('.wday.today lacks box-shadow: 0 0 0 1px var(--accent)'));
    // Changes on purpose in v1.5.3: the opened day's rules follow it, so it is no longer the block's last
    assert.ok(problems(swap('  .wday.today {\n    outline: 2px solid Highlight;\n  }\n', '')).includes('forced colors: .wday.today has no rule'));
  });

  test("v1.5.3: a day without its margin, an opened day in plain --primary-500 or over a drag's look, and a forced-colors rule that is lost or first fail", () => {
    assert.ok(problems(swap('  scroll-margin: 8px 0 16px;\n', '')).includes('.wday lacks scroll-margin: 8px 0 16px'));
    assert.ok(problems(swap('outline: 2px solid var(--day-ring);', 'outline: 2px solid var(--primary-500);'))
      .includes('.wday.hl:not([data-drop-target]) lacks outline: 2px solid var(--day-ring)'));
    assert.ok(problems(swap('.wday.hl:not([data-drop-target]) {\n  outline', '.wday.hl {\n  outline')).includes('.wday.hl:not([data-drop-target]) has no rule'));
    assert.ok(problems(swap('    border: 3px double CanvasText;\n', '')).includes('forced colors: .wday.hl lacks border: 3px double CanvasText'));
    assert.ok(problems(swap('    outline: none;\n', '')).includes('forced colors: .wday.hl:not(.today):not([data-drop-target]) has no rule'));
    assert.ok(problems(swap('    outline-offset: 0;\n', '')).includes('forced colors: .wday.today.hl:not([data-drop-target]) lacks outline-offset: 0'));
    const hl = '  .wday.hl {\n    padding: 6px;\n    border: 3px double CanvasText;\n  }\n\n';
    const first = swap(hl, '').replace('  .wday.today {\n    outline: 2px solid Highlight;', `${hl}  .wday.today {\n    outline: 2px solid Highlight;`);
    assert.ok(problems(first).includes('forced colors: .wday.hl comes before .wday.today'));
  });

  test('v1.5.2: a one-class touch-action rule, one outside the 960 px block, a grip or a row that loses its rule and a ghost that shows the hidden states fail', () => {
    const rows = '  .agenda .cal-item,\n  .cal-note .cal-item {\n    touch-action: auto;';
    assert.ok(problems(swap(rows, '  .cal-item {\n    touch-action: auto;')).includes('.cal-item sets touch-action with less weight than two classes'));
    assert.ok(problems(swap(rows, '  .agenda li,\n  .cal-note li {\n    touch-action: auto;')).includes('.agenda li sets touch-action with less weight than two classes'));
    assert.ok(problems(`${good}\n.agenda .cal-item { touch-action: auto; }\n`).includes('a touch-action stands outside the 960 px block'));
    assert.ok(problems(swap('    width: 44px;', '    width: 20px;')).includes('960 px: .agenda .cal-grip lacks width: 44px'));
    assert.ok(problems(swap('  .agenda .wev {\n    padding-right: 48px;\n  }\n', '')).includes('960 px: .agenda .wev has no rule'));
    assert.ok(problems(swap('  .cal-hint-wide {\n    display: none;', '  .cal-hint-wide {\n    display: inline;')).includes('960 px: .cal-hint-wide lacks display: none'));
    assert.ok(problems(swap('.cal-grip,\n.cal-hint-stacked {\n  display: none;', '.cal-grip,\n.cal-hint-stacked {\n  display: block;'))
      .includes('.cal-grip, .cal-hint-stacked lacks display: none'));
    const hidden = /\.cal-grip,\n\.cal-hint-stacked \{\n  display: none;\n\}\n/.exec(good)[0];
    assert.ok(problems(`${good.replace(hidden, '')}${hidden}`).includes('the 960 px block comes before the rule that hides the stacked hint'));
    assert.ok(problems(swap('.cal .vh,\n.cal-item .vh {', '.cal .vh {')).includes('.cal .vh, .cal-item .vh has no rule'));
    assert.ok(problems(swap('.cal-item > button {\n  cursor: grab;', '.cal-item > button {\n  cursor: pointer;')).includes('.cal-item > button lacks cursor: grab'));
    assert.ok(problems(swap('.cal.busy .drag-handle,\n', '')).includes('.cal.busy, .cal.busy .drag-handle, .cal.busy .cal-item > button has no rule'));
  });

  test("v1.5.2: a neighbouring month's number or the picked day that keeps its own look under a held chip fails", () => {
    assert.ok(problems(swap('.cal-grid td.out:not([data-drop-target]) {', '.cal-grid td.out {')).includes('.cal-grid td.out:not([data-drop-target]) has no rule'));
    assert.ok(problems(swap('  .cal-grid td.sel[data-drop-target] {\n    box-shadow: none;\n  }\n', '')).includes('640 px: .cal-grid td.sel[data-drop-target] has no rule'));
    assert.ok(problems(swap('  .cal-grid td.sel:not([data-drop-target]) {', '  .cal-grid td.sel {'))
      .includes('forced colors: .cal-grid td.sel:not([data-drop-target]) has no rule'));
  });
});

// ---------- v1.5.3: the rail's layout (item 4, Part 2a: the tracks, what shows where, the calendar's edge and the bulk bar) ----------

/** What the brief's item 4 fixes in rail.css for the layout: [] when all hold. `css` has its comments removed. */
function railLayoutProblems(css) {
  const out = [];
  const need = (where, list, selector, decls) => {
    const found = rulesOf(list).filter((r) => squash(r.selector) === selector).map((r) => squash(r.body));
    if (found.length === 0) {
      out.push(`${where}${selector} has no rule`);
      return;
    }
    for (const d of decls) if (!` ${found.join(' ')}`.includes(` ${d};`)) out.push(`${where}${selector} lacks ${d}`);
  };
  const wide = exactMediaBlocks(css, '(min-width: 1200px)');
  if (wide.length !== 1) out.push('the 1200 px block is missing or repeated');
  const block = wide.join('\n');
  need('1200 px: ', block, '#app', ['--rail: 300px', '--wide: calc(var(--col) + 20px + var(--rail))']);
  need('1200 px: ', block, '.f-layout', ['grid-template-columns: var(--col) var(--rail)']);
  // Changes on purpose at v1.5.3's Finalize (review U18-3; the brief's item 4 had calc(100vh - 126px)): the rail leaves the footer's height free below it, so
  // at the page's end, where its grid ends above the footer, it isn't pushed up under the sticky header. In select mode the footer's room is the bulk bar's.
  need('1200 px: ', block, '.rail', ['display: block', 'position: sticky', 'top: 110px', 'align-self: start', 'max-height: calc(100vh - 110px - 120px)', 'overflow-y: auto']);
  need('1200 px: ', block, 'body.selecting .rail', ['max-height: calc(100vh - 110px - 72px - var(--bulk-room, 112px))']);
  need('1200 px: ', block, '.rail-fold', ['display: none']);
  need('1200 px: ', block, '#calendar', ['justify-self: start']);
  need('1200 px: ', block, '.bulk', ['left: calc(50% - (var(--rail) + 20px) / 2)']);
  // Both views: the tracks don't depend on the view (F3's rule would move the strip and the toolbar at every switch); the one rule that names the view hides both.
  const hidden = '#app[data-view="calendar"] :is(.rail, .rail-fold)';
  const outside = css.replace(/@media [^{]*\{[\s\S]*?\n\}\n/g, '');
  need('', outside, hidden, ['display: none']);
  for (const r of rulesOf(css)) {
    const selector = squash(r.selector);
    if (/data-view/.test(selector) && selector !== hidden) out.push(`${selector} is another rule of the views`);
    if (/grid-template-columns/.test(r.body) && /\.f-layout/.test(selector) && selector !== '.f-layout') out.push(`${selector} takes the tracks`);
  }
  return out;
}

describe('the rail sheet\'s layout (v1.5.3, item 4)', () => {
  const good = readSheet('rail.css');
  const swap = (from, to) => {
    assert.ok(good.includes(from), `the sheet holds ${from}`);
    return good.replace(from, to);
  };

  test('rail.css holds the two tracks from 1200 px in both views, what shows where, the calendar\'s edge and the bulk bar', () => {
    assert.deepEqual(railLayoutProblems(good), []);
    assert.deepEqual(sheetProblems('rail.css', good, TOKENS()), []);
    assert.doesNotMatch(good, /(?<![a-z-])opacity\s*:/);
  });

  test('planted: F3\'s tracks under data-view, another query, a rail that is not sticky, the calendar centred and a lost view rule fail', () => {
    const cases = [
      [swap('  .f-layout {\n', '  #app[data-view="list"] .f-layout {\n'), /\.f-layout has no rule/, /takes the tracks/, /another rule of the views/],
      [swap('@media (min-width: 1200px)', '@media (min-width: 1100px)'), /1200 px block is missing/],
      [swap('    position: sticky;\n', '    position: static;\n'), /\.rail lacks position: sticky/],
      [swap('    max-height: calc(100vh - 110px - 120px);', '    max-height: calc(100vh - 126px);'), /^1200 px: \.rail lacks max-height/],
      [swap('  body.selecting .rail {', '  body.picking .rail {'), /body\.selecting \.rail has no rule/],
      [swap('    justify-self: start;', '    justify-self: center;'), /#calendar lacks justify-self: start/],
      [swap('    left: calc(50% - (var(--rail) + 20px) / 2);', '    left: 50%;'), /\.bulk lacks left/],
      [swap('#app[data-view="calendar"] :is(.rail, .rail-fold) {', '#app[data-view="calendar"] .rail {'), /rail-fold\) has no rule/, /another rule of the views/],
      [swap('    --wide: calc(var(--col) + 20px + var(--rail));\n', ''), /lacks --wide/],
    ];
    for (const [css, ...res] of cases) {
      const problems = railLayoutProblems(css);
      for (const re of res) assert.ok(problems.some((p) => re.test(p)), `${re}: ${JSON.stringify(problems)}`);
    }
  });
});

// ---------- v1.5.3: the rail's looks (item 4, Part 2b) ----------

/** What the brief's item 4 fixes in rail.css for the boxes, rows, badge and strip: [] when all hold. `css` has its comments removed. */
function railLookProblems(css) {
  const out = [];
  const outside = css.replace(/@media [^{]*\{[\s\S]*?\n\}\n/g, '');
  const plain = rulesOf(outside);
  const forced = rulesOf(exactMediaBlocks(css, '(forced-colors: active)').join('\n'));
  const need = (where, list, selector, decls) => {
    const found = list.filter((r) => squash(r.selector) === selector).map((r) => squash(r.body));
    if (found.length === 0) {
      out.push(`${where}${selector} has no rule`);
      return;
    }
    for (const d of decls) if (!` ${found.join(' ')}`.includes(` ${d};`)) out.push(`${where}${selector} lacks ${d}`);
  };
  for (const r of rulesOf(css)) if (/(?<![a-z-])opacity\s*:/.test(r.body)) out.push(`${squash(r.selector)} sets an opacity`);

  need('', plain, '.rail-body', ['display: grid', 'grid-template-columns: minmax(0, 1fr)', 'gap: 14px']);
  need('', plain, '.rcard', ['min-width: 0', 'border: 1px solid var(--border)', 'border-radius: 16px', 'background: color-mix(in oklab, var(--surface-2) 55%, transparent)']);
  need('', plain, '.rcard h3', ['color: var(--muted)', 'text-transform: uppercase', 'font-size: 12px']);
  need('', plain, '.rcard h3 small', ['text-transform: none', 'letter-spacing: 0']);
  need('', plain, '.rail-empty', ['color: var(--muted)']);
  // the unreadable line fills the rail, which scrolls (overflow: auto) and would clip a ring outside the line
  need('', plain, '.rail-body > .rail-empty:focus-visible', ['outline-offset: -2px']);
  need('', plain, '.ups', ['margin: 0', 'padding: 0', 'list-style: none']);
  need('', plain, '.up', ['--c: var(--primary)', '--on-c: var(--on-primary)', 'grid-template-columns: 40px minmax(0, 1fr)', 'width: 100%', 'border: 0',
    'border-bottom: 1px dashed var(--border)', 'background: transparent', 'text-align: left']);
  need('', plain, '.ups > li:last-child > .up', ['border-bottom: 0']);
  // over base.css's `button:hover`: its border color and its brightness
  need('', plain, '.up:hover', ['border-color: var(--border)', 'filter: none', 'background: color-mix(in oklab, var(--c) 10%, transparent)']);
  need('', plain, '.up:hover small', ['color: var(--text)']);
  need('', plain, '.up-date', ['grid-row: span 2', 'width: 40px', 'height: 40px', 'background: var(--surface)']);
  need('', plain, '.up-date > span:first-child', ['background: var(--c)', 'color: var(--on-c)']);
  need('', plain, '.up-date > span:last-child', ['color: var(--text)']);
  need('', plain, '.up > b', ['min-width: 0', 'overflow-wrap: anywhere']);
  need('', plain, '.up > small', ['color: var(--muted)', 'overflow-wrap: anywhere']);

  // seven columns that can shrink, and dots that fit: four of 6 px, 2 px apart, take 30 px
  need('', plain, '.mw', ['display: grid', 'grid-template-columns: repeat(7, minmax(0, 1fr))', 'gap: 4px']);
  need('', plain, '.mwd', ['min-width: 0', 'padding: 6px 0', 'border: 1px solid var(--border)', 'background: var(--surface)']);
  need('', plain, '.mwd small', ['color: var(--muted)']);
  need('', plain, '.mwd.today', ['border-color: var(--accent)']);
  need('', plain, '.mwd .dots', ['display: flex', 'gap: 2px', 'height: 6px']);
  need('', plain, '.mwd .dot', ['--c: var(--primary)', 'width: 6px', 'height: 6px', 'border-radius: 50%', 'background: var(--c)', 'box-shadow: inset 0 0 0 1px var(--muted)']);
  need('', plain, '.mwd .dot.done', ['background: var(--surface)']);

  // the block: no extra margin, frameless boxes
  need('', plain, '.rail-fold', ['margin-top: 0']);
  need('', plain, '.rail-fold .rail-body', ['padding: 0 12px 12px']);
  need('', plain, '.rail-fold .rcard', ['border: 0', 'background: transparent']);

  need('forced colors: ', forced, '.mwd.today', ['border: 2px solid Highlight', 'padding: 5px 0']);
  need('forced colors: ', forced, '.mwd .dot', ['--muted: CanvasText', '--surface: Canvas', 'forced-color-adjust: none']);
  return out;
}

describe('the rail sheet\'s looks (v1.5.3, item 4)', () => {
  const good = readSheet('rail.css');
  const swap = (from, to) => {
    assert.ok(good.includes(from), `the sheet holds ${from}`);
    return good.replace(from, to);
  };

  test('rail.css holds F3\'s boxes, rows, badge and strip with the departures the brief names, and the forced-colors block', () => {
    assert.deepEqual(railLookProblems(good), []);
  });

  test('planted: an opacity, the block\'s 10 px margin, a hover that base.css recolors, a --muted hovered small and a fifth dot\'s room fail', () => {
    const cases = [
      [swap('  letter-spacing: 0;\n  text-transform: none;\n', '  letter-spacing: 0;\n  text-transform: none;\n  opacity: .85;\n'), /sets an opacity/],
      [swap('  margin-top: 0;\n', ''), /\.rail-fold (has no rule|lacks margin-top: 0)/],
      [swap('  outline-offset: -2px;\n', '  outline-offset: 2px;\n'), /\.rail-empty:focus-visible lacks outline-offset/],
      [swap('  border-color: var(--border);\n  background: color-mix(in oklab, var(--c) 10%, transparent);\n  filter: none;\n', '  background: color-mix(in oklab, var(--c) 10%, transparent);\n'), /\.up:hover lacks border-color/, /\.up:hover lacks filter: none/],
      [swap('.up:hover small {\n  color: var(--text);\n}\n', ''), /\.up:hover small has no rule/],
      [swap('  grid-template-columns: repeat(7, minmax(0, 1fr));', '  grid-template-columns: repeat(7, 1fr);'), /\.mw lacks grid-template-columns/],
      [swap('  width: 6px;\n  height: 6px;\n', '  width: 8px;\n  height: 8px;\n'), /\.mwd \.dot lacks width: 6px/],
      [swap('  box-shadow: inset 0 0 0 1px var(--muted);\n', ''), /\.mwd \.dot lacks box-shadow/],
      [swap('.ups > li:last-child > .up {', '.up:last-child {'), /last-child > \.up has no rule/],
      [swap('  .mwd.today {\n    padding: 5px 0;\n    border: 2px solid Highlight;\n  }\n', ''), /forced colors: \.mwd\.today has no rule/],
      [swap('    forced-color-adjust: none;\n', ''), /forced colors: \.mwd \.dot lacks forced-color-adjust/],
    ];
    for (const [css, ...res] of cases) {
      const problems = railLookProblems(css);
      for (const re of res) assert.ok(problems.some((p) => re.test(p)), `${re}: ${JSON.stringify(problems)}`);
    }
  });
});

// ---------- v1.6.0: the theme editor's shadow picker ----------

/** What item 7 fixes in settings.css for the shadow direction picker: [] when all hold. `css` has its comments removed. */
function pickerCssProblems(css) {
  const out = [];
  const forcedBlocks = mediaBlocks(css, '(forced-colors: active)').filter((b) => b.includes('.shp-'));
  let main = css;
  for (const b of forcedBlocks) main = main.replace(b, '');
  const rules = rulesOf(main);
  const need = (list, selector, decls, where = '') => {
    const body = list.filter((r) => squash(r.selector) === selector).map((r) => squash(r.body)).join(' ');
    if (body === '') {
      out.push(`${where}${selector} has no rule`);
      return;
    }
    for (const d of decls) if (!`; ${body}`.includes(`; ${d};`)) out.push(`${where}${selector} lacks ${d}`);
  };
  need(rules, '.shadow-picker', ['position: relative', 'min-width: 0']);
  need(rules, '.shp-svg', ['width: 140px', 'height: 140px', 'touch-action: none']);
  need(rules, '.shp-circle', ['fill: var(--surface)', 'stroke: var(--muted)', 'stroke-width: 2']);
  need(rules, '.shp-center, .shp-arrow', ['fill: var(--text)']);
  need(rules, '.shp-line', ['stroke: var(--text)', 'stroke-width: 2']);
  need(rules, '.shp-dot', ['fill: var(--accent)']);
  need(rules, '.shp-status', ['position: absolute', 'width: 1px', 'height: 1px', 'overflow: hidden', 'clip-path: inset(50%)', 'white-space: nowrap']);
  for (const r of rulesOf(css)) {
    if (/touch-action\s*:/.test(r.body) && squash(r.selector) !== '.shp-svg') out.push(`touch-action in ${squash(r.selector)}`);
    if (/\.shp-status/.test(r.selector) && /display\s*:\s*none|visibility\s*:\s*hidden/.test(r.body)) out.push('the status is taken out of the accessibility tree');
    if (/\.shp-svg:focus/.test(r.selector) && /outline\s*:\s*(none|0)/.test(r.body)) out.push('the focus ring of the circle is removed');
  }
  if (forcedBlocks.length !== 1) out.push('the forced-colors rules of the picker are missing or repeated');
  else {
    const forced = rulesOf(forcedBlocks[0]);
    need(forced, '.shp-circle', ['fill: Canvas', 'stroke: CanvasText'], 'forced colors: ');
    need(forced, '.shp-line', ['stroke: CanvasText'], 'forced colors: ');
    need(forced, '.shp-center, .shp-arrow', ['fill: CanvasText'], 'forced colors: ');
    need(forced, '.shp-dot', ['fill: Highlight'], 'forced colors: ');
    need(forced, '.shp-svg:focus-visible', ['outline-color: Highlight'], 'forced colors: ');
  }
  return out;
}

describe("the theme editor's shadow picker (v1.6.0, item 7)", () => {
  const css = readSheet('settings.css');

  test('settings.css holds the 140px circle, its tokens, the hidden status and the forced colors', () => {
    assert.deepEqual(pickerCssProblems(css), []);
  });

  test('every class the sheet styles for the picker is one the module sets, and the other way round', () => {
    const module = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/settings/shadow-picker.js'), 'utf8');
    const styled = [...new Set([...css.matchAll(/\.(shp-[a-z]+|shadow-picker)\b/g)].map((m) => m[1]))].sort();
    const set = [...new Set([...module.matchAll(/(?:class: |html\('[a-z]+', )'(shp-[a-z]+|shadow-picker)'/g)].map((m) => m[1]))].sort();
    assert.deepEqual(styled, set);
    assert.equal(set.length, 9);
  });
});

describe('the shadow picker judge, on planted sheets (it can fail)', () => {
  const good = readSheet('settings.css');
  const swap = (from, to) => {
    const out = good.replace(from, to);
    assert.notEqual(out, good, from);
    return out;
  };

  test('each planted fault is named', () => {
    const cases = [
      [swap('  touch-action: none;\n  cursor: crosshair;', '  cursor: crosshair;'), '.shp-svg lacks touch-action: none'],
      [swap('  width: 140px;\n  height: 140px;', '  width: 132px;\n  height: 132px;'), '.shp-svg lacks width: 140px'],
      [`${good}\n.shadow-picker { touch-action: none; }`, 'touch-action in .shadow-picker'],
      [swap('  stroke: var(--text);\n  stroke-width: 2;', '  stroke: var(--primary);\n  stroke-width: 2;'), '.shp-line lacks stroke: var(--text)'],
      [swap('  stroke: var(--muted);', '  stroke: var(--border);'), '.shp-circle lacks stroke: var(--muted)'],
      [swap('.shp-center,\n.shp-arrow {\n  fill: var(--text);', '.shp-center,\n.shp-arrow {\n  fill: var(--primary);'), '.shp-center, .shp-arrow lacks fill: var(--text)'],
      [swap('  fill: var(--accent);\n  cursor: grab;', '  fill: var(--primary);\n  cursor: grab;'), '.shp-dot lacks fill: var(--accent)'],
      [swap('  clip-path: inset(50%);', '  display: none;'), 'the status is taken out of the accessibility tree'],
      [`${good}\n.shp-svg:focus-visible { outline: none; }`, 'the focus ring of the circle is removed'],
      [swap('    fill: Canvas;\n    stroke: CanvasText;', '    stroke: CanvasText;'), 'forced colors: .shp-circle lacks fill: Canvas'],
      [swap('  .shp-line {\n    stroke: CanvasText;\n  }\n\n', ''), 'forced colors: .shp-line has no rule'],
      [swap('    fill: Highlight;', '    fill: CanvasText;'), 'forced colors: .shp-dot lacks fill: Highlight'],
      [swap('    outline-color: Highlight;', '    outline-color: CanvasText;'), 'forced colors: .shp-svg:focus-visible lacks outline-color: Highlight'],
    ];
    for (const [css, problem] of cases) assert.ok(pickerCssProblems(css).includes(problem), `${problem}: ${JSON.stringify(pickerCssProblems(css))}`);
  });

  test('without its forced-colors rules the picker is named', () => {
    const planted = good.replace(/\n  \.shp-circle \{\n    fill: Canvas;[\s\S]*?outline-color: Highlight;\n  \}/, '');
    assert.notEqual(planted, good);
    assert.deepEqual(pickerCssProblems(planted), ['the forced-colors rules of the picker are missing or repeated']);
  });
});

// ---------- v1.6.0: the theme editor ----------

/** The editor's selectors of settings.css, the picker's aside (`pickerCssProblems` judges those). */
const EDITOR_CLASS = /\.(theme-editor|theme-name|egroups|egrp|fx|fxcol|ecol|pv|pvc)\b/;

/** What item 9 fixes in settings.css for the theme editor: [] when all hold. `css` has its comments removed. */
function editorCssProblems(css) {
  const out = [];
  const rules = rulesOf(css);
  const need = (selector, decls) => {
    const body = rules.filter((r) => squash(r.selector) === selector).map((r) => squash(r.body)).join(' ');
    if (body === '') {
      out.push(`${selector} has no rule`);
      return;
    }
    for (const d of decls) if (!`; ${body}`.includes(`; ${d};`)) out.push(`${selector} lacks ${d}`);
  };
  const columns = 'grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr))';
  // a long unbroken theme name stays inside the panel: the one column takes no width from its content, and the hint lines wrap anywhere
  need('.theme-editor, .theme-name', ['display: grid', 'min-width: 0', 'grid-template-columns: minmax(0, 1fr)']);
  need('.theme-editor .hint-line', ['overflow-wrap: anywhere']);
  // a blocked Save or Import looks disabled, as every control that is disabled with a reason
  const blocked = '.theme-editor button[aria-disabled="true"]';
  need(blocked, ['opacity: .5', 'cursor: not-allowed', 'filter: none']);
  const forced = rulesOf(mediaBlocks(css, '(forced-colors: active)').join(' ')).filter((r) => squash(r.selector) === blocked).map((r) => squash(r.body)).join(' ');
  for (const d of ['color: GrayText', 'border-color: GrayText']) if (!`; ${forced}`.includes(`; ${d};`)) out.push(`forced-colors: ${blocked} lacks ${d}`);
  need('.egroups', ['display: grid', columns]);
  need('.egrp', ['min-width: 0', 'background: color-mix(in oklab, var(--surface-2) 50%, transparent)']);
  need('.egrp.fx', ['grid-column: 1 / -1', columns]);
  need('.fxcol', ['min-width: 0']);
  need('.fxcol > .sl', ['justify-self: stretch']);
  need('.ecol', ['min-width: 0', 'color: var(--text)']);
  need('.ecol input[type="color"]', ['flex: none']);
  need('.pv', ['min-width: 0', 'background: var(--bg)', 'color: var(--text)']);
  need('.pvc', ['background: var(--surface)', 'box-shadow: var(--card-shadow)']);
  need('.pvc small', ['color: var(--muted)']);
  need('.pvc a', ['color: var(--link)']);
  for (const r of rules) {
    // a fixed width wider than the narrow panel would make it scroll sideways
    if (EDITOR_CLASS.test(r.selector) && /(^|;)\s*(width|min-width)\s*:\s*[1-9]/.test(r.body)) out.push(`a fixed width in ${squash(r.selector)}`);
  }
  return out;
}

describe("the theme editor's looks (v1.6.0, item 9)", () => {
  const css = readSheet('settings.css');

  test('settings.css holds the boxes (one column where 200 px do not fit twice), the sample card and no fixed width', () => {
    assert.deepEqual(editorCssProblems(css), []);
  });

  test('every class the sheet styles for the editor is one theme-editor.js sets', () => {
    const module = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/settings/theme-editor.js'), 'utf8');
    const styled = [...new Set([...css.matchAll(new RegExp(EDITOR_CLASS, 'g'))].map((m) => m[1]))].sort();
    const set = [...module.matchAll(/(?:node\('[a-z0-9]+', |groupOf\([^,]+, )'([a-z -]+)'/g)].flatMap((m) => m[1].split(' '));
    assert.equal(styled.length, 9);
    for (const name of styled) assert.ok(set.includes(name), name);
  });

  test('the color inputs keep their fill in forced colors (task.css)', () => {
    const forced = mediaBlocks(readSheet('task.css'), '(forced-colors: active)').join(' ');
    assert.ok(rulesOf(forced).some((r) => squash(r.selector).endsWith('input[type="color"]') && squash(r.body).includes('forced-color-adjust: none')));
  });
});

describe('the theme editor judge, on planted sheets (it can fail)', () => {
  const good = readSheet('settings.css');
  const swap = (from, to) => {
    const out = good.replace(from, to);
    assert.notEqual(out, good, from);
    return out;
  };

  test('each planted fault is named', () => {
    const cases = [
      [swap('minmax(min(200px, 100%), 1fr));\n  gap: 12px;', 'minmax(200px, 1fr));\n  gap: 12px;'), '.egroups lacks grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr))'],
      [swap('.egrp.fx {\n  grid-column: 1 / -1;', '.egrp.fx {'), '.egrp.fx lacks grid-column: 1 / -1'],
      [swap('.ecol input[type="color"] {\n  flex: none;', '.ecol input[type="color"] {\n  flex: 1;'), '.ecol input[type="color"] lacks flex: none'],
      [swap('  box-shadow: var(--card-shadow);\n  font-size: 13px;', '  font-size: 13px;'), '.pvc lacks box-shadow: var(--card-shadow)'],
      [swap('  background: var(--bg);\n  color: var(--text);', '  background: var(--surface);\n  color: var(--text);'), '.pv lacks background: var(--bg)'],
      [swap('.pvc a {', '.pvc em {'), '.pvc a has no rule'],
      [swap('  grid-template-columns: minmax(0, 1fr);\n  gap: 14px;', '  gap: 14px;'), '.theme-editor, .theme-name lacks grid-template-columns: minmax(0, 1fr)'],
      [swap('.theme-editor .hint-line {\n  overflow-wrap: anywhere;', '.theme-editor .hint-line {\n  overflow-wrap: normal;'), '.theme-editor .hint-line lacks overflow-wrap: anywhere'],
      [swap('.theme-editor button[aria-disabled="true"] {\n  opacity: .5;', '.theme-editor button[aria-disabled="true"] {\n  opacity: 1;'), '.theme-editor button[aria-disabled="true"] lacks opacity: .5'],
      [swap('    color: GrayText;\n    border-color: GrayText;', '    border-color: GrayText;'), 'forced-colors: .theme-editor button[aria-disabled="true"] lacks color: GrayText'],
      [`${good}\n.egrp { min-width: 240px; }`, 'a fixed width in .egrp'],
      [`${good}\n.pv .x { width: 600px; }`, 'a fixed width in .pv .x'],
    ];
    for (const [css, problem] of cases) assert.ok(editorCssProblems(css).includes(problem), `${problem}: ${JSON.stringify(editorCssProblems(css))}`);
  });
});

// ---------- v1.7.0: the update prompt and its room (item 5) ----------

const HAS_PROMPT = ':root:has(#update-prompt:not(:empty))';
const HAS_LONG = ':root:has(#update-prompt.is-long:not(:empty))';

/** The problems of the prompt's rules in overlays.css and of its room in layout.css: [] when all hold. */
function promptCssProblems({ overlays, layout }) {
  const out = [];
  const need = (css, selector, declarations) => {
    const bodies = positionedRules(css).filter((r) => r.selectors.join(', ') === selector).map((r) => r.body);
    if (bodies.length !== 1) out.push(`${selector}: ${bodies.length} rules`);
    else for (const d of declarations) if (!bodies[0].split(';').map(squash).includes(d)) out.push(`${selector} lacks ${d}`);
  };
  need(overlays, '.update-prompt', ['position: fixed', 'left: 50%', 'bottom: 24px', 'transform: translateX(-50%)', 'z-index: 350', 'display: flex', 'flex-wrap: wrap', 'width: max-content',
    'max-width: 92vw', 'background: var(--surface)', 'color: var(--text)', 'border: 1px solid var(--accent)', 'border-radius: 14px', 'box-shadow: var(--toast-shadow)']);
  need(overlays, '.update-prompt:empty', ['padding: 0', 'border: 0', 'box-shadow: none', 'background: none']);
  need(overlays, '#toasts:not(:empty) + .update-prompt', ['display: none']);
  need(overlays, 'body.selecting .update-prompt', ['bottom: var(--bulk-room, 112px)']);
  // empty, it keeps its place in the tree: a live region that appears with its text is not always heard
  if (positionedRules(overlays).some((r) => r.selectors.includes('.update-prompt:empty') && /display: none|visibility: hidden/.test(r.body))) out.push('the empty prompt leaves the tree');
  const narrow = mediaBlocks(overlays, '(max-width: 359px)');
  if (narrow.length !== 1) out.push('overlays.css: the 359 px block is missing or repeated');
  else need(narrow[0], '.update-text', ['flex-basis: 100%']);
  need(layout, HAS_PROMPT, ['scroll-padding-bottom: calc(var(--bulk-room, 0px) + 112px)']);
  need(layout, `${HAS_PROMPT} .app-footer`, ['padding-bottom: 112px']);
  need(layout, `${HAS_PROMPT} body.selecting .app-footer`, ['padding-bottom: calc(var(--bulk-room, 112px) + 88px)']);
  // Changes on purpose in v1.7.1 (item 5): the offline sentence and the one of a failed download are a line longer on a phone: `is-long`, not `is-offline`
  need(layout, HAS_LONG, ['scroll-padding-bottom: calc(var(--bulk-room, 0px) + 136px)']);
  need(layout, `${HAS_LONG} .app-footer`, ['padding-bottom: 136px']);
  need(layout, `${HAS_LONG} body.selecting .app-footer`, ['padding-bottom: calc(var(--bulk-room, 112px) + 112px)']);
  return out;
}

describe('the "Update ready" line in a dialog (v1.7.1, item 5)', () => {
  const problems = (css) => {
    const bodies = positionedRules(css).filter((r) => r.selectors.join(', ') === '.update-note').map((r) => r.body);
    if (bodies.length !== 1) return [`${bodies.length} rules`];
    const has = bodies[0].split(';').map(squash);
    const out = ['flex: none', 'margin: 0', 'color: var(--muted)', 'text-align: center'].filter((d) => !has.includes(d)).map((d) => `lacks ${d}`);
    if (/position|display|z-index/.test(bodies[0])) out.push('out of the flow');
    return out;
  };

  test('overlays.css keeps it in the dialog\'s flow, whole, never over Save; empty it takes no padding', () => {
    const css = readSheet('overlays.css');
    assert.deepEqual(problems(css), []);
    assert.ok(positionedRules(css).some((r) => r.selectors.includes('.update-note:empty') && squash(r.body).includes('padding: 0')));
    assert.deepEqual(problems(css.replace('.update-note {', '.update-note {\n  position: fixed;')), ['out of the flow']);
    assert.deepEqual(problems(css.replace('.update-note {\n  flex: none;', '.update-note {')), ['lacks flex: none']);
  });
});

describe('About\'s answer for a screen reader (v1.7.0)', () => {
  test('settings.css hides .about-answer from sight only', () => {
    const bodies = rulesOf(readSheet('settings.css')).filter((r) => squash(r.selector) === '.about-update .about-answer').map((r) => squash(r.body));
    assert.equal(bodies.length, 1);
    for (const d of ['position: absolute', 'width: 1px', 'height: 1px', 'overflow: hidden', 'clip-path: inset(50%)', 'white-space: nowrap']) assert.ok(bodies[0].includes(`${d};`), d);
    assert.doesNotMatch(bodies[0], /display:\s*none|visibility:\s*hidden/);
  });
});

describe('the update prompt\'s looks and room (v1.7.0, item 5)', () => {
  const sheets2 = () => ({ overlays: readSheet('overlays.css'), layout: readSheet('layout.css') });

  test('overlays.css and layout.css hold every rule, and both stay free of the problems of item 2', () => {
    assert.deepEqual(promptCssProblems(sheets2()), []);
    for (const name of ['overlays.css', 'layout.css']) assert.deepEqual(sheetProblems(name, readSheet(name), TOKENS()), [], name);
  });

  test('planted: a shown-over toast, a box while empty, an empty prompt out of the tree, no scroll padding and no footer room are named', () => {
    const plant = (name, from, to) => {
      const s = sheets2();
      assert.ok(s[name].includes(from), from);
      return { ...s, [name]: s[name].replace(from, to) };
    };
    const cases = [
      [plant('overlays', '#toasts:not(:empty) + .update-prompt', '#toasts + .nothing'), '#toasts:not(:empty) + .update-prompt: 0 rules'],
      [plant('overlays', '.update-prompt:empty {\n  padding: 0;', '.update-prompt:empty {\n  padding: 4px;'), '.update-prompt:empty lacks padding: 0'],
      [plant('overlays', '.update-prompt:empty {', '.update-prompt:empty {\n  display: none;'), 'the empty prompt leaves the tree'],
      [plant('overlays', 'z-index: 350;', 'z-index: 600;'), '.update-prompt lacks z-index: 350'],
      [plant('overlays', 'flex-basis: 100%;', 'flex-basis: auto;'), '.update-text lacks flex-basis: 100%'],
      [plant('layout', 'scroll-padding-bottom: calc(var(--bulk-room, 0px) + 112px);', ''), `${HAS_PROMPT} lacks scroll-padding-bottom: calc(var(--bulk-room, 0px) + 112px)`],
      [plant('layout', 'padding-bottom: 112px;', 'padding-bottom: 60px;'), `${HAS_PROMPT} .app-footer lacks padding-bottom: 112px`],
      [plant('layout', 'padding-bottom: calc(var(--bulk-room, 112px) + 88px);', 'padding-bottom: 112px;'), `${HAS_PROMPT} body.selecting .app-footer lacks padding-bottom: calc(var(--bulk-room, 112px) + 88px)`],
      [plant('layout', 'padding-bottom: 136px;', 'padding-bottom: 112px;'), `${HAS_LONG} .app-footer lacks padding-bottom: 136px`],
      [plant('layout', 'scroll-padding-bottom: calc(var(--bulk-room, 0px) + 136px);', ''), `${HAS_LONG} lacks scroll-padding-bottom: calc(var(--bulk-room, 0px) + 136px)`],
      [plant('layout', 'padding-bottom: calc(var(--bulk-room, 112px) + 112px);', 'padding-bottom: 112px;'), `${HAS_LONG} body.selecting .app-footer lacks padding-bottom: calc(var(--bulk-room, 112px) + 112px)`],
    ];
    for (const [sheets, problem] of cases) assert.ok(promptCssProblems(sheets).includes(problem), `${problem}: ${JSON.stringify(promptCssProblems(sheets))}`);
  });
});
