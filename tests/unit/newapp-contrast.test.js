// The contrast of the new app's token pairs (v1.3.2, fix loop 1: FX2-5 and FX2-6; WCAG 2.2 1.4.3 text 4.5:1, 1.4.11 and 2.4.13 the
// focus ring and other non-text parts 3:1). The pairs are computed from styles/tokens.css, in Midnight (`:root`) and Soft Light (`:root`
// with the light rule over it), so a token change that drops a pair under its ratio fails here and names the pair. The tinted menu
// background is read from styles/overlays.css (`color-mix(in oklab, var(--primary) N%, transparent)` is --primary at alpha N% over the
// menu's --surface), and the placeholder rule from styles/forms.css (--muted, and no `opacity` that would weaken it). The judges run on
// planted values too, so they can fail.
//
// v1.3.3 (item 18): the same pairs are judged for each of the ten presets (its `vars`, its button text and its tokens over its mode's rule of
// tokens.css, as the theme engine puts them on the page), plus the Settings dialog's pairs. The settings tints are written here, not read from
// styles/settings.css (which Part 3 of v1.3.3 adds): newapp-css.test.js holds that sheet to these numbers. `--button-bg` is a true oklab mix.
//
// v1.3.4 (Background particles): the switch's box is `color-mix(in oklab, var(--surface-2) 70%, transparent)` (`switchBox`, in forms.css; the same
// reading as the What's new box: --surface-2 at that alpha over --surface), and its text, its hint and the focus ring are judged on it; the range's
// thumb is --accent with a --surface border, judged on the --surface-2 track and on the --surface panel (3:1, non-text). The other pairs the new
// controls use are the existing ones: the switch knob at rest is --muted on the --surface track (the "--muted on --surface" pair), the checked
// knob is --on-primary-500 on --primary-500, and the value bubble is --on-primary on --primary (both in `pairsOf`).
//
// v1.3.5 (Pointer drag, item 9): `dragPairsOf` judges the drag block of overlays.css over each of the ten presets: the drop line (--accent) on
// --bg and on --surface (3:1, non-text), and on the drop cell (`color-mix(in oklab, var(--accent) N%, var(--surface))`, N read from the sheet,
// mixed here in oklab) its --text and --muted (4.5:1) and its --accent outline (3:1). F3's tint is 12%; at 40% --muted fails in Midnight and
// Soft Light, which the planted case shows.
//
// v1.3.6 (Cards, item 15): `cardPairsOf` judges the list's card over each of the ten presets and both modes: `--card-bg` (the mode rule's, over the preset's
// --surface) at the card's alpha (read from list.css: F3's 90%) over --bg; a card inside the Completed box (--surface-2 at the box's alpha over --bg, the
// card over it); and --text, --muted, --link, --danger, --warn and --accent on both (4.5:1), the --focus ring on both (3:1), --text, --muted and the ring on
// the box itself, and a completed title (--muted at the opacity list.css gives it, 1 when none) on the card. F3's `opacity: .85 * .8` on a completed card
// would take --muted under 4.5:1, which the planted case shows.
//
// v1.3.7 (Task dialog, item 17): `taskPairsOf` judges the task dialog over each of the ten presets and both modes: --text, --muted, --link, --danger and --warn
// on the dialog's --surface (4.5:1; --warn is also the reason's left border, 3:1), the --focus ring (3:1), and on an attachment pill (task.css: its base token
// at N% over --surface, read from the sheet) --link, --muted (a removing row is --muted, struck through, with no opacity) and the ring. A `--muted` that is fine
// on the dialog but not on a solid --surface-2 pill would fail, which the planted case shows.
//
// v1.3.8 (Data tab, item 22): `dataPairsOf` judges the notices and the Data panel over each of the ten presets and both modes. A notice is `--surface-2` at the
// alpha data.css gives it (`dataTints`) over the page's --bg; its --text and --muted (4.5:1), its buttons' --danger text (4.5:1), the --focus ring (3:1) and
// its --warn and --danger left borders against the notice and against --bg (3:1, non-text parts). The Data panel's --muted rows, --danger alert and --accent
// meter fill sit on the dialog's --surface and the meter's --surface-2 track (4.5:1, 4.5:1 and 3:1).
//
// v1.4.1 (Task dates, item 12): `datesPairsOf` judges the metaline's "completed Dec 2" text (the token list.css gives `.card .metaline .completed`; --accent in the
// sheet, --text if --accent ever failed) on the card and on a card in the Completed box, and Remind me (task.css): --text and the focus ring on a preset or chip at rest
// (--surface-2) and pressed (`.rem-opt:has(input:checked)`: --accent N% over --surface-2, N read from the sheet), the chip's × (--text; its hover is --surface-2, the rest pair) on the pressed tint, and the pressed
// border (--accent) against the dialog (3:1, non-text), in the ten presets and both modes.
//
// v1.4.2 (item 10): `insertPillPairsOf` judges "＋ New task here" (list.css, `.card .ins .ins-btn`): its text (12 px: 4.5:1) on the pill's own background (--surface)
// and its border (1 px: the identifying boundary, 3:1) against the page's --bg, the three tokens read from the sheet, in the ten presets and both modes. The dashed
// line (hovered, or at 35% on touch screens) is decoration and is not judged; the touch rule's `opacity: 1` on the pill is pinned in newapp-css.test.js (an opacity
// under 1 would take the text under 4.5:1).
//
// v1.4.3 (item 13): `selectPairsOf` judges select mode over each of the ten presets and both modes, reading its numbers from the sheets: the bulk bar
// (list.css, `.bulk`: `color-mix(in oklab, var(--surface) S%, var(--primary) P%)`, opaque) with --text, --muted (the note) and the --focus ring on it, and
// the Delete button's --danger on its own background (--surface: on --button-bg --danger is under 4.5:1 in six presets); a selected card (`body.selecting .card.selected`: its `border-color` token is a non-text part against --bg and
// --surface, 3:1; its background is `color-mix(in oklab, var(--accent) N%, var(--card-bg))`, 6%: F3's 8% takes --warn to 4.49:1 in Soft Light) with --text, --muted, --link, --danger, --warn, --accent and the
// ring on it; and the pressed ☑ Select (header.css: the token it uses for text on `--accent` N% over --bg, and its --accent border, 3:1). The ring
// (`box-shadow`, --accent at 45%) is decoration: at 45% it is under 3:1 against the page in six presets, so the 1 px --accent border and the checked box carry the
// state. F3's pressed text is --accent, which is under 4.5:1 on its 14% wash in Soft Light (4.22) and Arctic Frost (4.11): the sheet uses --text.
//
// v1.4.4 (item 8): `tilePairsOf` judges the saved tiles (task.css) over each of the ten presets and both modes, on the dialog's --surface: the × (its
// color on its own background, 4.5:1), the None tile's text on a tile (4.5:1) and the pressed ring (its outer token against --surface, 3:1), the tokens
// read from the sheet.
//
// v1.5.0 (item 6): `chipPairsOf` judges the calendar (calendar.css) over each of the ten presets and both modes, with its numbers read from the sheet: for every
// item color (fourteen, white and black among them, and the theme's --primary for an item with none) --text on a chip and on an agenda row (--c N% over
// --surface) and --muted on a finished one (4.5:1); --text, --muted and --danger on --surface, on a neighbouring month's cell (its oklab mix) and on the panel
// (--surface-2 at its alpha over --bg), which also covers the dots' --muted rings and --danger outline (4.5:1); and the picked day's ring against its cell (3:1).
// v1.5.1 (item 5): and the week's heading of today (--accent, read from the sheet) on its day's --surface (4.5:1); the week's rows, `free` and the other
// headings are pairs above.
//
// v1.6.0 (item 9): `pickerPairsOf` judges the theme editor's shadow picker over each of the ten presets and both modes, its tokens read from settings.css: the
// line, the arrowhead and center, the circle's edge and the dot against the circle's fill (--surface), 3:1 (non-text parts that carry the direction). F3's
// --primary line is under 3:1 in Midnight and Coffee House and its --border edge in every preset but one, which the planted cases show.
// And `editorPairsOf` judges the editor's group boxes (--surface-2 at the sheet's share over the dialog's --surface): its labels, headings and focus ring, and
// the × of a custom theme's tile on its own fill (task.css).
//
// v1.6.1 (item 4): `forcedPairsOf` judges what `applyTheme` sets while the browser forces its dark colors, over the eight dark presets and a custom theme with a
// pale --primary-500, each color AS PAINTED by the measured rules of Chromium 156's forced dark (a text color with `br < 150` and a background with `br > 205`
// get the lightness `min(110 - L, 100)` in Lab, hue kept): the text on both buttons (3.2:1), the checked knob on its track (3:1), --accent, --link, --muted and
// --text on --surface (4.5:1) and the opened day's ring on it (3:1). And the month grid's lines, `--border` painted as a background, stay as far from a
// day's --surface as the theme has them (or 3:1).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { applyTheme, customThemesOf } from '../../src/theme/engine.js';
import { fdBg } from '../../src/theme/forcedark.js';
import { PRESETS } from '../../src/theme/presets.js';
import { REPO_ROOT } from '../helpers/paths.js';

const STYLES = path.join(REPO_ROOT, 'styles');
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const readSheet = (name) => stripComments(fs.readFileSync(path.join(STYLES, name), 'utf8'));

/** The declarations of the first rule with this exact selector, as a name to value table. */
function declarationsOf(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^{}]*)\\}`).exec(css);
  if (m === null) throw new Error(`no rule for ${selector}`);
  const out = {};
  for (const d of m[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) out[d[1]] = d[2].trim();
  return out;
}

/** The two themes' resolved tokens: Midnight, and Soft Light (the light rule's values over Midnight's). */
export function themesOf(tokensCss) {
  const dark = declarationsOf(tokensCss, ':root');
  const light = { ...dark, ...declarationsOf(tokensCss, ':root[data-theme="light"]') };
  return { Midnight: dark, 'Soft Light': light };
}

const hexOf = (value) => {
  const m = /^#([0-9a-f]{6})$/i.exec(value);
  if (m === null) throw new Error(`not a plain #rrggbb color: ${value}`);
  return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
};

/** A token's color as [r, g, b]; a `var(--x)` alias is followed. */
function colorOf(theme, name, depth = 0) {
  const value = theme[name];
  if (value === undefined) throw new Error(`token ${name} is not defined`);
  const alias = /^var\((--[a-z0-9-]+)\)$/.exec(value);
  if (alias !== null && depth < 5) return colorOf(theme, alias[1], depth + 1);
  return hexOf(value);
}

const linear = (v) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);

/** The WCAG contrast ratio of two [r, g, b] colors. */
export function contrast(a, b) {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** `fg` at `alpha` over `bg`, as [r, g, b] (what `color-mix(in oklab, fg N%, transparent)` paints over bg). */
const over = (fg, alpha, bg) => fg.map((v, i) => v * alpha + bg[i] * (1 - alpha));

/** The tint percentage of the menu's hover and focus rule in overlays.css. */
function menuTint(overlaysCss) {
  const m = /\.menu button:hover,\s*\.menu button:focus-visible\s*\{[^}]*background:\s*color-mix\(in oklab, var\(--primary\) (\d+)%, transparent\)/.exec(overlaysCss);
  if (m === null) throw new Error('the menu hover rule is not color-mix(in oklab, var(--primary) N%, transparent)');
  return Number(m[1]) / 100;
}

/** `.primary-btn kbd`'s fill (tokens.css' --kbd-on-primary: `transparent` or `#rrggbbaa`) as painted over the button's `base`. */
function kbdOver(theme, base) {
  const value = theme['--kbd-on-primary'];
  if (value === 'transparent') return base;
  const m = /^(#[0-9a-f]{6})([0-9a-f]{2})$/i.exec(value);
  if (m === null) throw new Error(`--kbd-on-primary is not transparent or #rrggbbaa: ${value}`);
  return over(hexOf(m[1]), parseInt(m[2], 16) / 255, base);
}

/** Every pair: [label, ratio needed, foreground, background], for one theme. */
export function pairsOf(theme, tint) {
  const c = (name) => colorOf(theme, name);
  const menuHover = over(c('--primary'), tint, c('--surface'));
  const out = [];
  for (const surface of ['--bg', '--surface', '--surface-2']) {
    out.push([`--focus ring on ${surface}`, 3, c('--focus'), c(surface)]);
    out.push([`--text on ${surface}`, 4.5, c('--text'), c(surface)]);
    out.push([`--muted on ${surface}`, 4.5, c('--muted'), c(surface)]);
    out.push([`--link on ${surface}`, 4.5, c('--link'), c(surface)]);
  }
  for (const surface of ['--bg', '--surface']) out.push([`--danger on ${surface}`, 4.5, c('--danger'), c(surface)]);
  out.push(['the placeholder (--muted) on --surface-2', 4.5, c('--muted'), c('--surface-2')]);
  out.push(['--on-primary on --primary', 4.5, c('--on-primary'), c('--primary')]);
  out.push(['--on-primary-500 on --primary-500', 4.5, c('--on-primary-500'), c('--primary-500')]);
  // v2.0.0 (R1-8-5): the `N` hint on ＋ New, the button's text on the hint's own fill, at rest and hovered
  out.push(['the key hint (--on-primary) on --primary', 4.5, c('--on-primary'), kbdOver(theme, c('--primary'))]);
  out.push(['the key hint (--on-primary-500) on --primary-500', 4.5, c('--on-primary-500'), kbdOver(theme, c('--primary-500'))]);
  out.push([`--text on a hovered menu item (--primary ${tint * 100}% over --surface)`, 4.5, c('--text'), menuHover]);
  out.push([`the menu hint (--muted) on a hovered menu item`, 4.5, c('--muted'), menuHover]);
  out.push([`the menu's .danger item on a hovered menu item`, 4.5, c('--danger'), menuHover]);
  out.push([`--focus ring on a hovered menu item`, 3, c('--focus'), menuHover]);
  return out;
}

/** The pairs that miss their ratio, as strings. */
export function failuresOf(themes, tint) {
  const out = [];
  for (const [name, theme] of Object.entries(themes)) {
    for (const [label, need, fg, bg] of pairsOf(theme, tint)) {
      const ratio = contrast(fg, bg);
      if (ratio < need) out.push(`${name}: ${label} is ${ratio.toFixed(2)}:1, under ${need}:1`);
    }
  }
  return out;
}

// ---------- v1.3.3: the ten presets and the Settings dialog's pairs ----------

/** The Settings dialog's tints, as fractions of --primary, --accent and --surface-2 over the surface (item 17; newapp-css.test.js holds the sheet to them). */
export const SETTINGS_TINTS = Object.freeze({ selectedTab: 0.2, pill: 0.12, box: 0.5, switchBox: 0.7 });

/** Every preset as a token table: its mode's rule of tokens.css (Midnight's or Soft Light's), then what the engine sets over it. */
export function presetThemesOf(tokensCss, presets = PRESETS) {
  const base = themesOf(tokensCss);
  const out = {};
  for (const p of presets) {
    const rule = p.mode === 'light' ? base['Soft Light'] : base.Midnight;
    out[p.name] = { ...rule, ...p.vars, '--on-primary': p.onPrimary, '--on-primary-500': p.onPrimary500, ...p.tokens };
  }
  return out;
}

// oklab (Bjorn Ottosson's), for `color-mix(in oklab, A a%, B b%)` of two opaque colors
const toLinear = (v) => linear(v);
const fromLinear = (x) => 255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
function toOklab([r, g, b]) {
  const [lr, lg, lb] = [r, g, b].map(toLinear);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromOklab([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return rgb.map((x) => Math.min(255, Math.max(0, fromLinear(Math.min(1, Math.max(0, x))))));
}
/** `a` at `pa` (a fraction) mixed with `b` in oklab, both opaque. */
export function mixOklab(a, pa, b) {
  const [x, y] = [toOklab(a), toOklab(b)];
  return fromOklab(x.map((v, i) => v * pa + y[i] * (1 - pa)));
}

/** The weights of `--button-bg` in a mode's rule: `color-mix(in oklab, var(--surface) S%, var(--primary) P%)`, as [S, P] fractions. */
export function buttonMixOf(rule) {
  const m = /^color-mix\(in oklab, var\(--surface\) (\d+)%, var\(--primary\) (\d+)%\)$/.exec(rule['--button-bg'] ?? '');
  if (m === null) throw new Error('--button-bg is not color-mix(in oklab, var(--surface) S%, var(--primary) P%)');
  return [Number(m[1]) / 100, Number(m[2]) / 100];
}

/** The Settings dialog's pairs for one theme (`mix` is that mode's --button-bg weights): [label, ratio needed, foreground, background]. */
export function settingsPairsOf(theme, mix, tints = SETTINGS_TINTS) {
  const c = (name) => colorOf(theme, name);
  const tab = over(c('--primary'), tints.selectedTab, c('--surface'));
  const pill = over(c('--accent'), tints.pill, c('--surface'));
  const box = over(c('--surface-2'), tints.box, c('--surface'));
  const switchBox = over(c('--surface-2'), tints.switchBox, c('--surface'));
  const button = mixOklab(c('--surface'), mix[0], c('--primary'));
  return [
    ['tile text (--text) on --surface-2', 4.5, c('--text'), c('--surface-2')],
    ["tile small text (--muted) on --surface-2", 4.5, c('--muted'), c('--surface-2')],
    [`the pill (--text) on --accent ${tints.pill * 100}% over --surface`, 4.5, c('--text'), pill],
    ['the "Custom" badge (--accent) on --surface-2', 4.5, c('--accent'), c('--surface-2')],
    [`--text on the selected tab (--primary ${tints.selectedTab * 100}% over --surface)`, 4.5, c('--text'), tab],
    [`--muted on --surface (an unselected tab, a hint line)`, 4.5, c('--muted'), c('--surface')],
    [`--text on the What's new and Classic boxes (--surface-2 ${tints.box * 100}% over --surface)`, 4.5, c('--text'), box],
    [`--link on the What's new and Classic boxes`, 4.5, c('--link'), box],
    [`--focus ring on the What's new and Classic boxes`, 3, c('--focus'), box],
    ['--text on --button-bg ("Open classic version")', 4.5, c('--text'), button],
    [`--text on the particle switch's box (--surface-2 ${tints.switchBox * 100}% over --surface)`, 4.5, c('--text'), switchBox],
    [`--muted (its hint) on the particle switch's box`, 4.5, c('--muted'), switchBox],
    [`--focus ring on the particle switch's box`, 3, c('--focus'), switchBox],
    ['the range thumb (--accent) on its --surface-2 track', 3, c('--accent'), c('--surface-2')],
    ['the range thumb (--accent) on --surface (the panel)', 3, c('--accent'), c('--surface')],
  ];
}

/** The pairs of the presets that miss their ratio: the token pairs of the menu and the page, then the Settings dialog's. */
export function presetFailuresOf(themes, tokensCss, tint, tints = SETTINGS_TINTS) {
  const dark = declarationsOf(tokensCss, ':root');
  const light = { ...dark, ...declarationsOf(tokensCss, ':root[data-theme="light"]') };
  const out = failuresOf(themes, tint);
  for (const preset of PRESETS) {
    const theme = themes[preset.name];
    if (theme === undefined) continue;
    for (const [label, need, fg, bg] of settingsPairsOf(theme, buttonMixOf(preset.mode === 'light' ? light : dark), tints)) {
      const ratio = contrast(fg, bg);
      if (ratio < need) out.push(`${preset.name}: ${label} is ${ratio.toFixed(2)}:1, under ${need}:1`);
    }
  }
  return out;
}

// ---------- v1.3.5: the pointer drag block ----------

/** The tint of the drop cell in overlays.css (`color-mix(in oklab, var(--accent) N%, var(--surface))`), as a fraction. */
export function dropCellTint(overlaysCss) {
  const m = /:root \[data-drop-target\]\s*\{[^}]*background:\s*color-mix\(in oklab,\s*var\(--accent\)\s+(\d+)%,\s*var\(--surface\)\)/.exec(overlaysCss);
  if (m === null) throw new Error('the drop cell rule is not color-mix(in oklab, var(--accent) N%, var(--surface))');
  return Number(m[1]) / 100;
}

/** The drag block's pairs for one theme: [label, ratio needed, foreground, background]. `tint` is the drop cell's --accent fraction. */
export function dragPairsOf(theme, tint) {
  const c = (name) => colorOf(theme, name);
  const cell = mixOklab(c('--accent'), tint, c('--surface'));
  return [
    ['the drop line (--accent) on --bg', 3, c('--accent'), c('--bg')],
    ['the drop line (--accent) on --surface', 3, c('--accent'), c('--surface')],
    [`--text on the drop cell (--accent ${Math.round(tint * 100)}% over --surface)`, 4.5, c('--text'), cell],
    [`--muted on the drop cell (--accent ${Math.round(tint * 100)}% over --surface)`, 4.5, c('--muted'), cell],
    [`the drop cell's --accent outline on the drop cell`, 3, c('--accent'), cell],
  ];
}

/** The drag pairs of the themes that miss their ratio, as strings. */
export function dragFailuresOf(themes, tint) {
  const out = [];
  for (const [name, theme] of Object.entries(themes)) {
    for (const [label, need, fg, bg] of dragPairsOf(theme, tint)) {
      const ratio = contrast(fg, bg);
      if (ratio < need) out.push(`${name}: ${label} is ${ratio.toFixed(2)}:1, under ${need}:1`);
    }
  }
  return out;
}

describe('the pointer drag block (v1.3.5, item 9)', () => {
  const tokens = readSheet('tokens.css');
  const themes = presetThemesOf(tokens);
  const tint = dropCellTint(readSheet('overlays.css'));

  test("the tint is read from overlays.css (F3's 12%), and the ten presets and the two modes' own tokens pass every drag pair", () => {
    assert.equal(tint, 0.12);
    assert.equal(Object.keys(themes).length, 10);
    assert.deepEqual(dragFailuresOf(themes, tint), []);
    assert.deepEqual(dragFailuresOf(themesOf(tokens), tint), []);
  });

  test("each theme is judged on five pairs (the line twice, the cell's text, hint and outline)", () => {
    for (const theme of Object.values(themes)) assert.equal(dragPairsOf(theme, tint).length, 5);
  });

  test("planted: Arctic Frost with a pale --accent #a5f3fc fails the line pairs by name", () => {
    const f = dragFailuresOf({ 'Arctic Frost': { ...themes['Arctic Frost'], '--accent': '#a5f3fc' } }, tint);
    assert.ok(f.some((l) => l.startsWith('Arctic Frost: the drop line (--accent) on --bg is ')), f.join('\n'));
    assert.ok(f.some((l) => l.startsWith('Arctic Frost: the drop line (--accent) on --surface is ')), f.join('\n'));
  });

  test("planted: a 40% tint takes --muted on the drop cell under 4.5:1 in Midnight (2.51:1) and Soft Light (3.65:1)", () => {
    const f = dragFailuresOf(themesOf(tokens), 0.4);
    assert.ok(f.includes('Midnight: --muted on the drop cell (--accent 40% over --surface) is 2.51:1, under 4.5:1'), f.join('\n'));
    assert.ok(f.includes('Soft Light: --muted on the drop cell (--accent 40% over --surface) is 3.65:1, under 4.5:1'), f.join('\n'));
  });

  test('a sheet whose drop cell is not a --accent over --surface mix throws, so a changed rule is not judged on a stale number', () => {
    assert.throws(() => dropCellTint(':root [data-drop-target] { background: var(--surface-2); }'), /drop cell/);
  });
});

describe('the contrast of the token pairs', () => {
  const tokens = readSheet('tokens.css');
  const themes = themesOf(tokens);

  test('every text pair is at least 4.5:1 and every focus ring at least 3:1, in Midnight and Soft Light', () => {
    assert.deepEqual(Object.keys(themes), ['Midnight', 'Soft Light']);
    assert.deepEqual(failuresOf(themes, menuTint(readSheet('overlays.css'))), []);
  });

  test('the ratio is the WCAG formula (black on white is 21:1, #767676 on white is 4.54:1)', () => {
    assert.equal(Math.round(contrast([0, 0, 0], [255, 255, 255])), 21);
    assert.equal(contrast([0x76, 0x76, 0x76], [255, 255, 255]).toFixed(2), '4.54');
  });

  test('the stylesheets use the tokens the pairs name: the ring is --focus (page and banner), the placeholder is --muted with no opacity', () => {
    assert.match(readSheet('base.css'), /:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--focus\)/);
    assert.match(readSheet('preview.css'), /\.preview-button:focus-visible,\s*\.preview-link:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--focus\)/);
    const placeholder = /input::placeholder,\s*textarea::placeholder\s*\{([^}]*)\}/.exec(readSheet('forms.css'));
    assert.notEqual(placeholder, null);
    assert.match(placeholder[1], /color:\s*var\(--muted\)/);
    assert.doesNotMatch(placeholder[1], /opacity/);
    assert.equal(menuTint(readSheet('overlays.css')), 0.2);
  });

  test('planted: the old values fail, and each failure names its pair (the review of v1.3.2)', () => {
    const oldFocus = { Midnight: { ...themes.Midnight, '--focus': '#7c3aed' }, 'Soft Light': themes['Soft Light'] };
    const f1 = failuresOf(oldFocus, 0.2);
    assert.ok(f1.some((l) => l.startsWith('Midnight: --focus ring on --surface is 2.89:1')), f1.join('\n'));
    assert.ok(f1.some((l) => l.startsWith('Midnight: --focus ring on --surface-2 is 2.53:1')), f1.join('\n'));
    const f2 = failuresOf(themes, 0.28);
    assert.deepEqual(f2.map((l) => l.replace(/ is .*/, '')), [
      "Soft Light: the menu hint (--muted) on a hovered menu item",
      "Soft Light: the menu's .danger item on a hovered menu item",
    ]);
    assert.ok(f2.some((l) => l.includes('is 3.99:1')) && f2.some((l) => l.includes('is 4.08:1')), f2.join('\n'));
    const f3 = failuresOf({ Midnight: themes.Midnight, 'Soft Light': { ...themes['Soft Light'], '--muted': '#8a90a0' } }, 0.2);
    assert.ok(f3.some((l) => l.startsWith('Soft Light: the placeholder (--muted) on --surface-2')), f3.join('\n'));
  });
});

describe('the ten presets (v1.3.3, item 18)', () => {
  const tokens = readSheet('tokens.css');
  const themes = presetThemesOf(tokens);
  const tint = menuTint(readSheet('overlays.css'));

  test('all ten presets are judged, in order, and each is its mode over the mode rule', () => {
    assert.deepEqual(Object.keys(themes), PRESETS.map((p) => p.name));
    assert.equal(Object.keys(themes).length, 10);
    assert.equal(themes['Soft Light']['--bg'], '#f6f7fb');
    assert.equal(themes['Arctic Frost']['--focus'], themes['Soft Light']['--focus'], 'a light preset keeps Soft Light\'s ring');
    assert.equal(themes.Cyberpunk['--focus'], themes.Midnight['--focus']);
    assert.equal(themes['Solar Warm']['--danger'], '#fca5a5');
    assert.equal(themes.Midnight['--danger'], '#f87171');
  });

  test('every text pair is at least 4.5:1 and every ring at least 3:1 in all ten presets, and the Settings dialog\'s pairs too', () => {
    assert.deepEqual(presetFailuresOf(themes, tokens, tint), []);
  });

  test("planted: without its lighter --danger Solar Warm and High Contrast fail the destructive menu item, as the planner's facts say", () => {
    const old = { ...themes };
    old['Solar Warm'] = { ...old['Solar Warm'], '--danger': '#f87171' };
    old['High Contrast'] = { ...old['High Contrast'], '--danger': '#f87171' };
    const f = failuresOf(old, tint);
    assert.deepEqual(f.map((l) => l.replace(/ is .*/, '')), [
      "Solar Warm: the menu's .danger item on a hovered menu item",
      "High Contrast: the menu's .danger item on a hovered menu item",
    ]);
    assert.ok(f[0].includes('is 3.93:1') && f[1].includes('is 3.87:1'), f.join('\n'));
  });

  test("planted: F3's 16% tile tint over --surface-2 takes --muted under 4.5:1 in Soft Light (4.27:1), which is why the tile has no tint", () => {
    const soft = themes['Soft Light'];
    const tinted = over(colorOf(soft, '--primary'), 0.16, colorOf(soft, '--surface-2'));
    assert.equal(contrast(colorOf(soft, '--muted'), tinted).toFixed(2), '4.27');
    assert.ok(contrast(colorOf(soft, '--muted'), colorOf(soft, '--surface-2')) >= 4.5, 'the untinted tile passes');
  });

  test('planted: a heavy tint on the selected tab or the pill fails its pair by name, and the label carries the percentage', () => {
    const tab = presetFailuresOf(themes, tokens, tint, { ...SETTINGS_TINTS, selectedTab: 0.5 });
    assert.equal(tab.length, 2, tab.join('\n'));
    assert.ok(tab.every((l) => l.includes('--text on the selected tab (--primary 50% over --surface)')), tab.join('\n'));
    const pill = presetFailuresOf(themes, tokens, tint, { ...SETTINGS_TINTS, pill: 0.4 });
    assert.equal(pill.length, 1, pill.join('\n'));
    assert.ok(pill[0].includes('the pill (--text) on --accent 40% over --surface'), pill[0]);
    assert.deepEqual(presetFailuresOf(themes, tokens, tint, { ...SETTINGS_TINTS, selectedTab: 0.22 }), [], "F3's 22% would pass too: the brief's 20% is the menu's tint, not a pass/fail line");
    assert.deepEqual(SETTINGS_TINTS, { selectedTab: 0.2, pill: 0.12, box: 0.5, switchBox: 0.7 });
  });

  test("the particle controls' pairs (v1.3.4): the switch box's text, hint and ring, and the range thumb, in all ten presets; planted values fail by name", () => {
    const pairs = (name) => settingsPairsOf(themes[name], buttonMixOf(themesOf(tokens)[PRESETS.find((p) => p.name === name).mode === 'light' ? 'Soft Light' : 'Midnight'])).map((p) => p[0]);
    for (const name of Object.keys(themes)) {
      for (const label of ['--text on the particle switch', '--muted (its hint) on the particle switch', '--focus ring on the particle switch', 'the range thumb (--accent) on its --surface-2', 'the range thumb (--accent) on --surface (the panel)']) {
        assert.ok(pairs(name).some((l) => l.startsWith(label)), `${name}: ${label}`);
      }
    }
    // a pale accent on Soft Light's light surfaces: the thumb pairs fail, and only they
    const pale = presetFailuresOf({ ...themes, 'Soft Light': { ...themes['Soft Light'], '--accent': '#a7f3d0' } }, tokens, tint);
    assert.ok(pale.some((l) => l.startsWith('Soft Light: the range thumb (--accent) on its --surface-2 track')), pale.join('\n'));
    assert.ok(pale.some((l) => l.startsWith('Soft Light: the range thumb (--accent) on --surface (the panel)')), pale.join('\n'));
    // a dim ring and a dim --muted fail the switch pairs
    const dim = presetFailuresOf({ ...themes, Midnight: { ...themes.Midnight, '--focus': '#3a3a5a', '--muted': '#5a5a7a' } }, tokens, tint);
    assert.ok(dim.some((l) => l.startsWith("Midnight: --focus ring on the particle switch's box")), dim.join('\n'));
    assert.ok(dim.some((l) => l.startsWith("Midnight: --muted (its hint) on the particle switch's box")), dim.join('\n'));
  });

  test('planted: a muted value that is too dim fails the new pairs by name', () => {
    const dim = { ...themes, Cyberpunk: { ...themes.Cyberpunk, '--muted': '#6a6a78' } };
    const f = presetFailuresOf(dim, tokens, tint);
    assert.ok(f.some((l) => l.startsWith('Cyberpunk: tile small text (--muted) on --surface-2')), f.join('\n'));
    assert.ok(f.some((l) => l.startsWith('Cyberpunk: --muted on --surface (an unselected tab')), f.join('\n'));
    const link = presetFailuresOf({ ...themes, 'Arctic Frost': { ...themes['Arctic Frost'], '--link': '#5ab4e0' } }, tokens, tint);
    assert.ok(link.some((l) => l.startsWith("Arctic Frost: --link on the What's new and Classic boxes")), link.join('\n'));
  });

  test('the oklab mix: 0% and 100% are the endpoints, and --button-bg of each mode is read from tokens.css', () => {
    const a = [10, 20, 30];
    const b = [200, 100, 50];
    for (const [got, want] of [[mixOklab(a, 1, b), a], [mixOklab(a, 0, b), b]]) got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 0.01, `${got} vs ${want}`));
    const base = themesOf(tokens);
    assert.deepEqual(buttonMixOf(base.Midnight), [0.7, 0.3]);
    assert.deepEqual(buttonMixOf(base['Soft Light']), [0.86, 0.14]);
    assert.throws(() => buttonMixOf({ '--button-bg': '#ffffff' }), /button-bg/);
  });
});


// ---------- v1.3.6: the list's card ----------

/** `--card-bg` of a theme as [r, g, b]: `var(--surface)` or `color-mix(in oklab, var(--surface) N%, #rrggbb M%)` (the dark modes' rule). */
export function cardBgOf(theme) {
  const value = theme['--card-bg'];
  if (value === undefined) throw new Error('token --card-bg is not defined');
  const alias = /^var\((--[a-z0-9-]+)\)$/.exec(value);
  if (alias !== null) return colorOf(theme, alias[1]);
  const mix = /^color-mix\(in oklab, var\((--[a-z0-9-]+)\) (\d+)%, (#[0-9a-f]{6}) (\d+)%\)$/i.exec(value);
  if (mix === null) throw new Error('--card-bg is not var(--x) or color-mix(in oklab, var(--x) N%, #rrggbb M%)');
  return mixOklab(colorOf(theme, mix[1]), Number(mix[2]) / 100, hexOf(mix[3]));
}

/** The list sheet's numbers: the card's alpha, the Completed box's alpha and the opacity a completed title carries (1 when none), as fractions. */
export function cardTints(listCss) {
  const card = /(?:^|\})\s*\.card\s*\{[^}]*background:\s*color-mix\(in oklab,\s*var\(--card-bg\)\s+(\d+)%,\s*transparent\)/.exec(listCss);
  if (card === null) throw new Error('the .card rule is not color-mix(in oklab, var(--card-bg) N%, transparent)');
  const box = /(?:^|\})\s*\.b-acc\s*\{[^}]*background:\s*color-mix\(in oklab,\s*var\(--surface-2\)\s+(\d+)%,\s*transparent\)/.exec(listCss);
  if (box === null) throw new Error('the .b-acc rule is not color-mix(in oklab, var(--surface-2) N%, transparent)');
  const title = /\.card\.done \.title\s*\{([^}]*)\}/.exec(listCss);
  const opacity = title === null ? null : /opacity:\s*([0-9.]+)/.exec(title[1]);
  return Object.freeze({ card: Number(card[1]) / 100, box: Number(box[1]) / 100, titleOpacity: opacity === null ? 1 : Number(opacity[1]) });
}

/** The list card's pairs for one theme: [label, ratio needed, foreground, background]. */
export function cardPairsOf(theme, tints) {
  const c = (name) => colorOf(theme, name);
  const bg = c('--bg');
  const card = over(cardBgOf(theme), tints.card, bg);
  const box = over(c('--surface-2'), tints.box, bg);
  const inBox = over(cardBgOf(theme), tints.card, box);
  const out = [];
  for (const [where, back] of [['the card', card], ['a card in the Completed box', inBox]]) {
    for (const name of ['--text', '--muted', '--link', '--danger', '--warn', '--accent']) out.push([`${name} on ${where}`, 4.5, c(name), back]);
    out.push([`--focus ring on ${where}`, 3, c('--focus'), back]);
  }
  out.push(['--text on the Completed box', 4.5, c('--text'), box]);
  out.push(['--muted on the Completed box', 4.5, c('--muted'), box]);
  out.push(['--focus ring on the Completed box', 3, c('--focus'), box]);
  out.push([`a completed title (--muted at opacity ${tints.titleOpacity}) on the card`, 4.5, over(c('--muted'), tints.titleOpacity, card), card]);
  out.push([`a completed title (--muted at opacity ${tints.titleOpacity}) on a card in the Completed box`, 4.5, over(c('--muted'), tints.titleOpacity, inBox), inBox]);
  return out;
}

/** The card pairs of the themes that miss their ratio, as strings. */
export function cardFailuresOf(themes, tints) {
  const out = [];
  for (const [name, theme] of Object.entries(themes)) {
    for (const [label, need, fg, bg] of cardPairsOf(theme, tints)) {
      const ratio = contrast(fg, bg);
      if (ratio < need) out.push(`${name}: ${label} is ${ratio.toFixed(2)}:1, under ${need}:1`);
    }
  }
  return out;
}

describe("the list's card (v1.3.6, item 15)", () => {
  const tokens = readSheet('tokens.css');
  const presets = presetThemesOf(tokens);
  const modes = themesOf(tokens);
  const tints = cardTints(readSheet('list.css'));

  test("the sheet's numbers are F3's (card 90%, box 55%, no opacity on a completed title), and the ten presets and both modes pass every card pair", () => {
    assert.deepEqual({ ...tints }, { card: 0.9, box: 0.55, titleOpacity: 1 });
    assert.equal(Object.keys(presets).length, 10);
    assert.deepEqual(cardFailuresOf(presets, tints), []);
    assert.deepEqual(cardFailuresOf(modes, tints), []);
  });

  test('each theme is judged on 19 pairs, and the planner\'s numbers hold (Midnight --muted on the card is at least 6.4:1)', () => {
    for (const theme of Object.values(presets)) assert.equal(cardPairsOf(theme, tints).length, 19);
    const muted = cardPairsOf(modes.Midnight, tints).find((p) => p[0] === '--muted on the card');
    assert.ok(contrast(muted[2], muted[3]) >= 6.4);
  });

  test('--card-bg is read as the mode rule gives it: --surface for a light preset, 85% over black for a dark one', () => {
    assert.deepEqual(cardBgOf(presets['Soft Light']).map(Math.round), colorOf(presets['Soft Light'], '--surface'));
    const dark = cardBgOf(presets.Midnight);
    assert.ok(luminance(dark) < luminance(colorOf(presets.Midnight, '--surface')));
    assert.throws(() => cardBgOf({ '--card-bg': 'red' }), /--card-bg/);
  });

  test('planted: F3\'s opacity of 0.6 on a completed title takes --muted under 4.5:1 in every preset', () => {
    const f = cardFailuresOf(presets, { ...tints, titleOpacity: 0.6 });
    assert.ok(f.length >= 10, f.join('\n'));
    assert.ok(f.some((l) => l.startsWith('Midnight: a completed title (--muted at opacity 0.6) on the card')), f.join('\n'));
  });

  test('planted: a dim --warn and a pale --link fail their card pairs by name', () => {
    const f = cardFailuresOf({ Midnight: { ...presets.Midnight, '--warn': '#6b4a00' }, 'Soft Light': { ...presets['Soft Light'], '--link': '#9ab6f0' } }, tints);
    assert.ok(f.some((l) => l.startsWith('Midnight: --warn on the card')), f.join('\n'));
    assert.ok(f.some((l) => l.startsWith('Soft Light: --link on the card')), f.join('\n'));
  });

  test('a sheet whose card background is not a --card-bg mix throws, so a changed rule is not judged on a stale number', () => {
    assert.throws(() => cardTints('.card { background: var(--surface); } .b-acc { background: color-mix(in oklab, var(--surface-2) 55%, transparent); }'), /\.card rule/);
    assert.throws(() => cardTints('.card { background: color-mix(in oklab, var(--card-bg) 90%, transparent); }'), /\.b-acc rule/);
    assert.equal(cardTints('.card { background: color-mix(in oklab, var(--card-bg) 90%, transparent); } .b-acc { background: color-mix(in oklab, var(--surface-2) 55%, transparent); } .card.done .title { opacity: .8; }').titleOpacity, 0.8);
  });
});

// ---------- v1.3.7: the task dialog ----------

/** The pill's tint of task.css: `{ base: '--surface' | '--surface-2', alpha }` read from `.mp-task .attachment-pill`'s background; a throw for any other rule. */
export function taskTints(taskCss) {
  const m = /\.mp-task \.attachment-pill\s*\{[^}]*background:\s*color-mix\(in oklab, var\((--surface(?:-2)?)\) (\d+)%, transparent\)/.exec(taskCss);
  if (m === null) throw new Error('the .mp-task .attachment-pill rule is not a color-mix of --surface or --surface-2');
  return Object.freeze({ base: m[1], alpha: Number(m[2]) / 100 });
}

/** The task dialog's pairs, for one theme: [label, ratio, foreground, background]. */
export function taskPairsOf(theme, tints) {
  const c = (name) => colorOf(theme, name);
  const dialog = c('--surface');
  const pill = over(c(tints.base), tints.alpha, dialog);
  const out = [];
  for (const name of ['--text', '--muted', '--link', '--danger', '--warn']) out.push([`${name} on the dialog`, 4.5, c(name), dialog]);
  out.push(['--warn (the reason\'s border) as a non-text part on the dialog', 3, c('--warn'), dialog]);
  out.push(['--focus ring on the dialog', 3, c('--focus'), dialog]);
  out.push(['--danger (an invalid field\'s border) as a non-text part on the dialog', 3, c('--danger'), dialog]);
  out.push(['--link on an attachment pill', 4.5, c('--link'), pill]);
  out.push(['--muted on an attachment pill (a file without a link, a removing row)', 4.5, c('--muted'), pill]);
  out.push(['--focus ring on an attachment pill', 3, c('--focus'), pill]);
  return out;
}

/** The task dialog's pairs that miss their ratio, as strings. */
export function taskFailuresOf(themes, tints) {
  const out = [];
  for (const [name, theme] of Object.entries(themes)) {
    for (const [label, need, fg, bg] of taskPairsOf(theme, tints)) {
      const ratio = contrast(fg, bg);
      if (ratio < need) out.push(`${name}: ${label} is ${ratio.toFixed(2)}:1, under ${need}:1`);
    }
  }
  return out;
}

describe('the task dialog (v1.3.7, item 17)', () => {
  const tokens = readSheet('tokens.css');
  const presets = presetThemesOf(tokens);
  const modes = themesOf(tokens);
  const tints = taskTints(readSheet('task.css'));

  test('the pill is --surface at 85% over the dialog, and the ten presets and both modes pass every pair of the dialog', () => {
    assert.deepEqual({ ...tints }, { base: '--surface', alpha: 0.85 });
    assert.equal(Object.keys(presets).length, 10);
    assert.deepEqual(taskFailuresOf(presets, tints), []);
    assert.deepEqual(taskFailuresOf(modes, tints), []);
  });

  test('each theme is judged on 10 pairs', () => {
    for (const theme of Object.values(presets)) assert.equal(taskPairsOf(theme, tints).length, 11);
  });

  test('planted: a --muted that is fine on the dialog but not on a --surface-2 pill fails by name, and passes with the real (--surface) pill', () => {
    const theme = { Midnight: { ...presets.Midnight, '--muted': '#8390a5' } };
    assert.deepEqual(taskFailuresOf(theme, tints), []);
    const f = taskFailuresOf(theme, { base: '--surface-2', alpha: 1 });
    assert.ok(f.some((l) => l.startsWith('Midnight: --muted on an attachment pill')), f.join('\n'));
  });

  test('planted: a dim --warn border and a pale --link fail their pairs by name', () => {
    const f = taskFailuresOf({ Midnight: { ...presets.Midnight, '--warn': '#2a2a2a' }, 'Soft Light': { ...presets['Soft Light'], '--link': '#9ab6f0' } }, tints);
    assert.ok(f.some((l) => l.startsWith('Midnight: --warn (the reason')), f.join('\n'));
    assert.ok(f.some((l) => l.startsWith('Soft Light: --link on the dialog')), f.join('\n'));
  });

  test('planted (fix1): a --danger too close to the dialog fails the invalid field\'s border by name, beside the error text', () => {
    const f = taskFailuresOf({ Midnight: { ...presets.Midnight, '--danger': '#2a3550' } }, tints);
    assert.ok(f.some((l) => l.startsWith('Midnight: --danger (an invalid field')), f.join('\n'));
    assert.ok(f.some((l) => l.startsWith('Midnight: --danger on the dialog')), f.join('\n'));
  });

  test('a sheet whose pill background is not a surface mix throws, so a changed rule is not judged on a stale number', () => {
    assert.throws(() => taskTints('.mp-task .attachment-pill { background: var(--surface); }'), /attachment-pill/);
    assert.deepEqual({ ...taskTints('.mp-task .attachment-pill { background: color-mix(in oklab, var(--surface-2) 50%, transparent); }') }, { base: '--surface-2', alpha: 0.5 });
  });
});

// ---------- v1.3.8: the notices and the Data panel ----------

/** The notice's tint of data.css: `{ base: '--surface-2' | ..., alpha }` read from the `.notice` rule's background; a throw for any other rule. */
export function dataTints(dataCss) {
  const m = /(?:^|\})\s*\.notice\s*\{[^}]*background:\s*color-mix\(in oklab, var\((--[a-z0-9-]+)\) (\d+)%, transparent\)/.exec(dataCss);
  if (m === null) throw new Error('the .notice rule is not a color-mix of a token over transparent');
  return Object.freeze({ base: m[1], alpha: Number(m[2]) / 100 });
}

/** The notices' and the Data panel's pairs, for one theme: [label, ratio, foreground, background]. */
export function dataPairsOf(theme, tints) {
  const c = (name) => colorOf(theme, name);
  const notice = over(c(tints.base), tints.alpha, c('--bg'));
  const out = [];
  for (const name of ['--text', '--muted']) out.push([`${name} on a notice`, 4.5, c(name), notice]);
  out.push(['--danger (a Delete button\'s text) on a notice', 4.5, c('--danger'), notice]);
  out.push(['--focus ring on a notice', 3, c('--focus'), notice]);
  for (const name of ['--warn', '--danger']) {
    out.push([`${name} (the notice's left border) on the notice`, 3, c(name), notice]);
    out.push([`${name} (the notice's left border) on --bg`, 3, c(name), c('--bg')]);
  }
  out.push(['--muted (a .kv row, a backup\'s meta) on the dialog', 4.5, c('--muted'), c('--surface')]);
  out.push(['--danger (an import alert) on the dialog', 4.5, c('--danger'), c('--surface')]);
  out.push(['the meter fill (--accent) on its --surface-2 track', 3, c('--accent'), c('--surface-2')]);
  return out;
}

/** The pairs of the notices and the Data panel that miss their ratio, as strings. */
export function dataFailuresOf(themes, tints) {
  const out = [];
  for (const [name, theme] of Object.entries(themes)) {
    for (const [label, need, fg, bg] of dataPairsOf(theme, tints)) {
      const ratio = contrast(fg, bg);
      if (ratio < need) out.push(`${name}: ${label} is ${ratio.toFixed(2)}:1, under ${need}:1`);
    }
  }
  return out;
}

describe('the notices and the Data panel (v1.3.8, item 22)', () => {
  const tokens = readSheet('tokens.css');
  const presets = presetThemesOf(tokens);
  const modes = themesOf(tokens);
  const tints = dataTints(readSheet('data.css'));

  test('the notice is --surface-2 at 85% over the page, and the ten presets and both modes pass every pair', () => {
    assert.deepEqual({ ...tints }, { base: '--surface-2', alpha: 0.85 });
    assert.equal(Object.keys(presets).length, 10);
    assert.deepEqual(dataFailuresOf(presets, tints), []);
    assert.deepEqual(dataFailuresOf(modes, tints), []);
  });

  test('each theme is judged on 11 pairs', () => {
    for (const theme of Object.values(presets)) assert.equal(dataPairsOf(theme, tints).length, 11);
  });

  test('planted: a --muted that is fine on the dialog but not on the notice fails by name', () => {
    const f = dataFailuresOf({ Midnight: { ...presets.Midnight, '--muted': '#6c7a92' } }, tints);
    assert.ok(f.some((l) => l.startsWith('Midnight: --muted on a notice')), f.join('\n'));
  });

  test('planted: a notice tinted with --primary at 50% fails --text or --muted in some preset', () => {
    const f = dataFailuresOf(presets, { base: '--primary', alpha: 0.5 });
    assert.ok(f.some((l) => / on a notice is /.test(l)), f.join('\n'));
  });

  test('planted: a --warn border too close to the page and a pale meter fill fail by name', () => {
    const f = dataFailuresOf({ Midnight: { ...presets.Midnight, '--warn': '#1c2a45', '--accent': '#1f2d48' } }, tints);
    assert.ok(f.some((l) => l.startsWith("Midnight: --warn (the notice's left border) on --bg")), f.join('\n'));
    assert.ok(f.some((l) => l.startsWith('Midnight: the meter fill (--accent) on its --surface-2 track')), f.join('\n'));
  });

  test('a sheet whose notice background is not a token mix throws, so a changed rule is not judged on a stale number', () => {
    assert.throws(() => dataTints('.notice { background: var(--surface-2); }'), /\.notice rule/);
    assert.deepEqual({ ...dataTints('.x { color: red; } .notice { background: color-mix(in oklab, var(--surface) 60%, transparent); }') }, { base: '--surface', alpha: 0.6 });
  });
});

// ---------- v1.4.0: the event card, the Past tag and the segment ----------
//
// v1.4.0 (Events, item 15): `eventPairsOf` judges the event card over each of the ten presets and both modes at the default event color (`--c` is --primary and
// `--on-c` is --on-primary until the user picks one). The event card is `--c` at the sheet's N% mixed into the opaque `--card-bg` (`.card.event`), the tag is `--c`
// at its M% over the card (`.evtag`; a past card's tag is a lighter tint: --muted over 18% is 4.32:1 in Soft Light and 4.42:1 in Arctic Frost). Judged: --text, --muted, --accent (the ◷ mark) and the --focus ring on the card, the tag's --text and a past tag's --muted
// on the tag tint, the badge month (--on-c on --c) and day (--text on --surface), and the Task | Event segment's rest, hover and pressed text. A past event is
// never faded (no opacity), so the Past tag is --muted over the tint: the pair the brief names.

/** The event rules' tints in list.css: the card's `--c` share over --card-bg, the tag's over the card and the Past tag's (lighter) one, as fractions; a throw for any other rule. */
export function eventTints(listCss) {
  const card = /(?:^|\})\s*\.card\.event\s*\{[^}]*background:\s*color-mix\(in oklab,\s*var\(--c\)\s+(\d+)%,\s*var\(--card-bg\)\)/.exec(listCss);
  if (card === null) throw new Error('the .card.event rule is not color-mix(in oklab, var(--c) N%, var(--card-bg))');
  const tag = /(?:^|\})\s*\.card \.evtag\s*\{[^}]*background:\s*color-mix\(in oklab,\s*var\(--c\)\s+(\d+)%,\s*transparent\)/.exec(listCss);
  if (tag === null) throw new Error('the .card .evtag rule is not color-mix(in oklab, var(--c) N%, transparent)');
  const past = /(?:^|\})\s*\.card\.past \.evtag\s*\{[^}]*background:\s*color-mix\(in oklab,\s*var\(--c\)\s+(\d+)%,\s*transparent\)/.exec(listCss);
  if (past === null) throw new Error('the .card.past .evtag rule is not color-mix(in oklab, var(--c) N%, transparent)');
  return Object.freeze({ card: Number(card[1]) / 100, tag: Number(tag[1]) / 100, pastTag: Number(past[1]) / 100 });
}

/** The event card's pairs for one theme: [label, ratio needed, foreground, background]. */
export function eventPairsOf(theme, tints) {
  const c = (name) => colorOf(theme, name);
  const card = mixOklab(c('--primary'), tints.card, cardBgOf(theme)); // --c is --primary by default
  const tag = over(c('--primary'), tints.tag, card);
  const pastTag = over(c('--primary'), tints.pastTag, card);
  return [
    ['--text on an event card', 4.5, c('--text'), card],
    ['--muted on an event card (the location, a past label)', 4.5, c('--muted'), card],
    ['--accent (the ◷ mark) on an event card', 4.5, c('--accent'), card],
    ['--focus ring on an event card', 3, c('--focus'), card],
    [`the tag (--text) on --c ${tints.tag * 100}% over the event card`, 4.5, c('--text'), tag],
    [`the Past tag (--muted) on --c ${tints.pastTag * 100}% over the event card`, 4.5, c('--muted'), pastTag],
    ['the badge month (--on-c) on --c', 4.5, c('--on-primary'), c('--primary')],
    ['the badge day (--text) on --surface', 4.5, c('--text'), c('--surface')],
    ['the segment at rest (--muted) on its --surface-2 track', 4.5, c('--muted'), c('--surface-2')],
    ['a hovered segment button (--text) on its --surface-2 track', 4.5, c('--text'), c('--surface-2')],
    ['the pressed segment button (--on-primary) on --primary', 4.5, c('--on-primary'), c('--primary')],
    ['the pressed, hovered segment button (--on-primary-500) on --primary-500', 4.5, c('--on-primary-500'), c('--primary-500')],
    ['--focus ring on the segment track (--surface-2)', 3, c('--focus'), c('--surface-2')],
  ];
}

/** The event pairs of the themes that miss their ratio, as strings. */
export function eventFailuresOf(themes, tints) {
  const out = [];
  for (const [name, theme] of Object.entries(themes)) {
    for (const [label, need, fg, bg] of eventPairsOf(theme, tints)) {
      const ratio = contrast(fg, bg);
      if (ratio < need) out.push(`${name}: ${label} is ${ratio.toFixed(2)}:1, under ${need}:1`);
    }
  }
  return out;
}

describe('the event card, the Past tag and the segment (v1.4.0, item 15)', () => {
  const tokens = readSheet('tokens.css');
  const presets = presetThemesOf(tokens);
  const modes = themesOf(tokens);
  const tints = eventTints(readSheet('list.css'));

  test("the sheet's tints are F3's (card 9%, tag 18%), and the ten presets and both modes pass every event pair", () => {
    assert.deepEqual({ ...tints }, { card: 0.09, tag: 0.18, pastTag: 0.08 });
    assert.equal(Object.keys(presets).length, 10);
    assert.deepEqual(eventFailuresOf(presets, tints), []);
    assert.deepEqual(eventFailuresOf(modes, tints), []);
  });

  test('each theme is judged on 13 pairs, the Past tag among them', () => {
    for (const theme of Object.values(presets)) {
      const pairs = eventPairsOf(theme, tints);
      assert.equal(pairs.length, 13);
      assert.ok(pairs.some(([label]) => label.startsWith('the Past tag (--muted)')));
    }
  });

  test('planted: the Past tag on the live tag\'s 18% (the first draft) fails in Soft Light (4.32:1) and Arctic Frost (4.42:1), and 50% fails by name', () => {
    const draft = eventFailuresOf(presets, { ...tints, pastTag: 0.18 });
    assert.ok(draft.includes('Soft Light: the Past tag (--muted) on --c 18% over the event card is 4.32:1, under 4.5:1'), draft.join('\n'));
    assert.ok(draft.includes('Arctic Frost: the Past tag (--muted) on --c 18% over the event card is 4.42:1, under 4.5:1'), draft.join('\n'));
    const f = eventFailuresOf(presets, { ...tints, pastTag: 0.5 });
    assert.ok(f.some((l) => /: the Past tag \(--muted\) on --c 50% over the event card is /.test(l)), f.join('\n'));
  });

  test('planted: a dim --muted and a pale --on-primary fail the location, the segment and the badge pairs by name', () => {
    const f = eventFailuresOf({ Midnight: { ...presets.Midnight, '--muted': '#4a5060' }, 'Soft Light': { ...presets['Soft Light'], '--on-primary': '#c4b5fd' } }, tints);
    assert.ok(f.some((l) => l.startsWith('Midnight: --muted on an event card (the location, a past label) is ')), f.join('\n'));
    assert.ok(f.some((l) => l.startsWith('Midnight: the segment at rest (--muted) on its --surface-2 track is ')), f.join('\n'));
    assert.ok(f.some((l) => l.startsWith('Soft Light: the badge month (--on-c) on --c is ')), f.join('\n'));
    assert.ok(f.some((l) => l.startsWith('Soft Light: the pressed segment button (--on-primary) on --primary is ')), f.join('\n'));
  });

  test('a sheet whose event rules are not token mixes throws, so a changed rule is not judged on a stale number', () => {
    assert.throws(() => eventTints('.card.event { background: var(--card-bg); }'), /\.card\.event rule/);
    assert.throws(() => eventTints('.card.event { background: color-mix(in oklab, var(--c) 9%, var(--card-bg)); }'), /\.evtag rule/);
    const base = '.card.event { background: color-mix(in oklab, var(--c) 12%, var(--card-bg)); } .card .evtag { background: color-mix(in oklab, var(--c) 20%, transparent); }';
    assert.throws(() => eventTints(base), /\.card\.past \.evtag rule/);
    assert.deepEqual({ ...eventTints(`${base} .card.past .evtag { background: color-mix(in oklab, var(--c) 5%, transparent); }`) }, { card: 0.12, tag: 0.2, pastTag: 0.05 });
  });
});

// ---------- v1.4.1: the metaline's completed text and Remind me ----------

/** The token of `.card .metaline .completed`'s color in list.css; a throw for any other rule. */
export function completedTokenOf(listCss) {
  const m = /\.card \.metaline \.completed\s*\{[^}]*color:\s*var\((--[a-z0-9-]+)\)/.exec(listCss);
  if (m === null) throw new Error('the .card .metaline .completed rule is not a color of a token');
  return m[1];
}

/** The pressed preset's tint of task.css: `{ mixed, alpha, base }` read from `.rem-opt:has(input:checked), .rem-opt.on`'s background; a throw for any other rule. */
export function remTintOf(taskCss) {
  const m = /\.rem-opt:has\(input:checked\),\s*\.rem-opt\.on\s*\{[^}]*background:\s*color-mix\(in oklab, var\((--[a-z0-9-]+)\) (\d+)%, var\((--[a-z0-9-]+)\)\)/.exec(taskCss);
  if (m === null) throw new Error('the pressed .rem-opt rule is not a color-mix of two tokens');
  return Object.freeze({ mixed: m[1], alpha: Number(m[2]) / 100, base: m[3] });
}

/** The token of the chip's × color in task.css (`.rem-opt.on .icon-btn`); a throw for any other rule. */
export function crossTokenOf(taskCss) {
  const m = /\.rem-opt\.on \.icon-btn\s*\{[^}]*color:\s*var\((--[a-z0-9-]+)\)/.exec(taskCss);
  if (m === null) throw new Error('the .rem-opt.on .icon-btn rule is not a color of a token');
  return m[1];
}

/** The dates pairs for one theme: [label, ratio needed, foreground, background]. `card` is the list's tints, `rem` the pressed tint, `completed` and `cross` the tokens. */
export function datesPairsOf(theme, card, rem, completed, cross) {
  const c = (name) => colorOf(theme, name);
  const bg = c('--bg');
  const onCard = over(cardBgOf(theme), card.card, bg);
  const box = over(c('--surface-2'), card.box, bg);
  const inBox = over(cardBgOf(theme), card.card, box);
  const dialog = c('--surface');
  const rest = c('--surface-2');
  const pressed = over(c(rem.mixed), rem.alpha, c(rem.base));
  return [
    [`the completed text (${completed}) on the card`, 4.5, c(completed), onCard],
    [`the completed text (${completed}) on a card in the Completed box`, 4.5, c(completed), inBox],
    ['--text on a preset or a chip at rest (--surface-2)', 4.5, c('--text'), rest],
    [`--text on a pressed preset or a chip (${rem.mixed} ${rem.alpha * 100}% over ${rem.base})`, 4.5, c('--text'), pressed],
    [`the chip's × (${cross}) on the pressed tint (--muted fails there in five presets)`, 4.5, c(cross), pressed],
    ['--focus ring on a preset at rest', 3, c('--focus'), rest],
    ['--focus ring on a pressed preset', 3, c('--focus'), pressed],
    ['the pressed border (--accent) as a non-text part on the dialog', 3, c('--accent'), dialog],
  ];
}

/** The dates pairs of the themes that miss their ratio, as strings. */
export function datesFailuresOf(themes, card, rem, completed, cross) {
  const out = [];
  for (const [name, theme] of Object.entries(themes)) {
    for (const [label, need, fg, bg] of datesPairsOf(theme, card, rem, completed, cross)) {
      const ratio = contrast(fg, bg);
      if (ratio < need) out.push(`${name}: ${label} is ${ratio.toFixed(2)}:1, under ${need}:1`);
    }
  }
  return out;
}

describe('the metaline and Remind me (v1.4.1, item 12)', () => {
  const tokens = readSheet('tokens.css');
  const presets = presetThemesOf(tokens);
  const modes = themesOf(tokens);
  const card = cardTints(readSheet('list.css'));
  const rem = remTintOf(readSheet('task.css'));
  const completed = completedTokenOf(readSheet('list.css'));
  const cross = crossTokenOf(readSheet('task.css'));

  test('the completed text is --accent on the card, and the ten presets and both modes pass every pair (so one rule serves them all)', () => {
    assert.equal(completed, '--accent');
    assert.equal(cross, '--text');
    assert.deepEqual({ ...rem }, { mixed: '--accent', alpha: 0.14, base: '--surface-2' });
    assert.equal(Object.keys(presets).length, 10);
    assert.deepEqual(datesFailuresOf(presets, card, rem, completed, cross), []);
    assert.deepEqual(datesFailuresOf(modes, card, rem, completed, cross), []);
  });

  test('each theme is judged on 8 pairs', () => {
    for (const theme of Object.values(presets)) assert.equal(datesPairsOf(theme, card, rem, completed, cross).length, 8);
  });

  test('planted: a pale completed text and a --text that is lost on the pressed tint fail by name', () => {
    const dim = datesFailuresOf({ 'Soft Light': { ...presets['Soft Light'], '--accent': '#8fe3c0' } }, card, rem, completed, cross);
    assert.ok(dim.some((l) => l.startsWith('Soft Light: the completed text (--accent) on the card is ')), dim.join('\n'));
    assert.ok(dim.some((l) => l.startsWith('Soft Light: the pressed border (--accent) as a non-text part on the dialog is ')), dim.join('\n'));
    const tint = datesFailuresOf({ Midnight: { ...presets.Midnight, '--text': '#6d7a90' } }, card, { ...rem, alpha: 0.5 }, completed, cross);
    assert.ok(tint.some((l) => l.startsWith('Midnight: --text on a pressed preset or a chip (--accent 50% over --surface-2) is ')), tint.join('\n'));
  });

  test('a sheet whose completed rule or pressed rule is not a token throws, so a changed rule is not judged on a stale number', () => {
    assert.throws(() => completedTokenOf('.card .metaline .completed { color: #123456; }'), /completed rule/);
    assert.equal(completedTokenOf('.card .metaline .completed { color: var(--text); }'), '--text');
    assert.throws(() => remTintOf('.rem-opt:has(input:checked), .rem-opt.on { background: var(--surface-2); }'), /pressed \.rem-opt rule/);
    assert.throws(() => crossTokenOf('.rem-opt.on .icon-btn { color: #888; }'), /icon-btn rule/);
    assert.equal(crossTokenOf('.rem-opt.on .icon-btn { color: var(--muted); }'), '--muted');
    assert.deepEqual({ ...remTintOf('.rem-opt:has(input:checked), .rem-opt.on { background: color-mix(in oklab, var(--accent) 20%, var(--surface)); }') }, { mixed: '--accent', alpha: 0.2, base: '--surface' });
  });
});

// ---------- v1.4.2: the insert line's pill ----------

/** The tokens of `.card .ins .ins-btn` in list.css: `{ text, border, fill }`; a throw for any other rule (a literal or a mix would be judged on a stale pair). */
export function insertPillOf(listCss) {
  const m = /\.card \.ins \.ins-btn\s*\{([^}]*)\}/.exec(listCss);
  if (m === null) throw new Error('the .card .ins .ins-btn rule is missing');
  const token = (property) => {
    const d = new RegExp(`(?:^|[;\\s])${property}:\\s*(?:1px solid )?var\\((--[a-z0-9-]+)\\)\\s*;`).exec(m[1]);
    if (d === null) throw new Error(`the .ins-btn ${property} is not a token`);
    return d[1];
  };
  return Object.freeze({ text: token('color'), border: token('border'), fill: token('background') });
}

/** The pill's pairs for one theme: [label, ratio needed, foreground, background]. */
export function insertPillPairsOf(theme, pill) {
  const c = (name) => colorOf(theme, name);
  return [
    [`the pill's text (${pill.text}, 12 px) on its background (${pill.fill})`, 4.5, c(pill.text), c(pill.fill)],
    [`the pill's border (${pill.border}) as a non-text part on the page (--bg)`, 3, c(pill.border), c('--bg')],
  ];
}

/** The pill's pairs of the themes that miss their ratio, as strings. */
export function insertPillFailuresOf(themes, pill) {
  const out = [];
  for (const [name, theme] of Object.entries(themes)) {
    for (const [label, need, fg, bg] of insertPillPairsOf(theme, pill)) {
      const ratio = contrast(fg, bg);
      if (ratio < need) out.push(`${name}: ${label} is ${ratio.toFixed(2)}:1, under ${need}:1`);
    }
  }
  return out;
}

describe('the insert line pill (v1.4.2, item 10)', () => {
  const tokens = readSheet('tokens.css');
  const presets = presetThemesOf(tokens);
  const modes = themesOf(tokens);
  const pill = insertPillOf(readSheet('list.css'));

  test('the pill is --accent on --surface with an --accent border, and the ten presets and both modes pass both pairs', () => {
    assert.deepEqual({ ...pill }, { text: '--accent', border: '--accent', fill: '--surface' });
    assert.equal(Object.keys(presets).length, 10);
    assert.deepEqual(insertPillFailuresOf(presets, pill), []);
    assert.deepEqual(insertPillFailuresOf(modes, pill), []);
  });

  test('each theme is judged on 2 pairs', () => {
    for (const theme of Object.values(presets)) assert.equal(insertPillPairsOf(theme, pill).length, 2);
  });

  test('planted: a pale --accent fails the text and the border pair by name, and a --muted pill text fails where it is under 4.5:1', () => {
    const f = insertPillFailuresOf({ 'Soft Light': { ...presets['Soft Light'], '--accent': '#8fe3c0' } }, pill);
    assert.ok(f.some((l) => l.startsWith("Soft Light: the pill's text (--accent, 12 px) on its background (--surface) is ")), f.join('\n'));
    assert.ok(f.some((l) => l.startsWith("Soft Light: the pill's border (--accent) as a non-text part on the page (--bg) is ")), f.join('\n'));
    const g = insertPillFailuresOf({ Midnight: { ...presets.Midnight, '--accent': '#4a5568' } }, pill);
    assert.ok(g.length >= 1, g.join('\n'));
  });

  test('a sheet whose pill is not made of tokens throws, so a changed rule is not judged on a stale pair', () => {
    assert.throws(() => insertPillOf('.card .ins .ins-btn { color: #0a0; border: 1px solid var(--accent); background: var(--surface); }'), /color is not a token/);
    assert.throws(() => insertPillOf('.card .ins .ins-btn { color: var(--accent); border: 1px solid var(--accent); background: color-mix(in oklab, var(--surface) 80%, transparent); }'), /background is not a token/);
    assert.throws(() => insertPillOf('.card .x { color: var(--accent); }'), /rule is missing/);
    assert.deepEqual({ ...insertPillOf('.card .ins .ins-btn { color: var(--text); border: 1px solid var(--muted); background: var(--surface-2); }') }, { text: '--text', border: '--muted', fill: '--surface-2' });
  });
});

// ---------- v1.4.3: select mode ----------

/** The numbers and tokens of select mode in list.css and header.css; a throw for a rule of another shape (a stale number is never judged). */
export function selectTokensOf(listCss, headerCss) {
  const bar = /(?:^|\})\s*\.bulk\s*\{([^}]*)\}/.exec(listCss);
  if (bar === null) throw new Error('the .bulk rule is missing');
  const mix = /background:\s*color-mix\(in oklab,\s*var\(--surface\)\s+(\d+)%,\s*var\(--primary\)\s+(\d+)%\)/.exec(bar[1]);
  if (mix === null) throw new Error('the .bulk background is not color-mix(in oklab, var(--surface) S%, var(--primary) P%)');
  const sel = /body\.selecting \.card\.selected\s*\{([^}]*)\}/.exec(listCss);
  if (sel === null) throw new Error('the body.selecting .card.selected rule is missing');
  const border = /border-color:\s*var\((--[a-z0-9-]+)\)\s*;/.exec(sel[1]);
  if (border === null) throw new Error('the selected card border-color is not a token');
  const wash = /background:\s*color-mix\(in oklab,\s*var\(--accent\)\s+(\d+)%,\s*var\(--card-bg\)\)/.exec(sel[1]);
  if (wash === null) throw new Error('the selected card background is not color-mix(in oklab, var(--accent) N%, var(--card-bg))');
  // two rules name it: the forced-colors block's (system colors) and the pressed look's, the one with a `background`
  const del = /\.bulk \.danger-btn\s*\{[^}]*background:\s*var\((--[a-z0-9-]+)\)\s*;/.exec(listCss);
  if (del === null) throw new Error('the .bulk .danger-btn background is not a token');
  const pressed = [...headerCss.matchAll(/#select-button\[aria-pressed="true"\]\s*\{([^}]*)\}/g)].find((m) => /background:/.test(m[1])) ?? null;
  if (pressed === null) throw new Error('the pressed #select-button rule is missing');
  const text = /(?:^|[;\s])color:\s*var\((--[a-z0-9-]+)\)\s*;/.exec(pressed[1]);
  const pBorder = /border-color:\s*var\((--[a-z0-9-]+)\)\s*;/.exec(pressed[1]);
  const pWash = /background:\s*color-mix\(in oklab,\s*var\(--accent\)\s+(\d+)%,\s*transparent\)/.exec(pressed[1]);
  if (text === null || pBorder === null || pWash === null) throw new Error('the pressed #select-button rule is not tokens and color-mix(in oklab, var(--accent) N%, transparent)');
  return Object.freeze({ barSurface: Number(mix[1]) / 100, barPrimary: Number(mix[2]) / 100, selectedBorder: border[1], selectedWash: Number(wash[1]) / 100, deleteFill: del[1],
    pressedText: text[1], pressedBorder: pBorder[1], pressedWash: Number(pWash[1]) / 100 });
}

/** Select mode's pairs for one theme: [label, ratio needed, foreground, background]. */
export function selectPairsOf(theme, tokens) {
  const c = (name) => colorOf(theme, name);
  const bar = mixOklab(c('--surface'), tokens.barSurface, c('--primary'));
  const card = mixOklab(c('--accent'), tokens.selectedWash, cardBgOf(theme));
  const pressed = over(c('--accent'), tokens.pressedWash, c('--bg'));
  const out = [
    [`--text on the bulk bar (--surface ${Math.round(tokens.barSurface * 100)}% / --primary ${Math.round(tokens.barPrimary * 100)}%)`, 4.5, c('--text'), bar],
    ['--muted (the note) on the bulk bar', 4.5, c('--muted'), bar],
    ['--focus ring on the bulk bar', 3, c('--focus'), bar],
    [`--danger (the Delete button) on its background (${tokens.deleteFill})`, 4.5, c('--danger'), c(tokens.deleteFill)],
    [`the selected card's border (${tokens.selectedBorder}) as a non-text part on --bg`, 3, c(tokens.selectedBorder), c('--bg')],
    [`the selected card's border (${tokens.selectedBorder}) as a non-text part on --surface`, 3, c(tokens.selectedBorder), c('--surface')],
    [`--focus ring on a selected card (--accent ${Math.round(tokens.selectedWash * 100)}% over --card-bg)`, 3, c('--focus'), card],
    [`${tokens.pressedText} on the pressed Select (--accent ${Math.round(tokens.pressedWash * 100)}% over --bg)`, 4.5, c(tokens.pressedText), pressed],
    [`the pressed Select's border (${tokens.pressedBorder}) as a non-text part on --bg`, 3, c(tokens.pressedBorder), c('--bg')],
    ['--focus ring on the pressed Select', 3, c('--focus'), pressed],
  ];
  for (const name of ['--text', '--muted', '--link', '--danger', '--warn', '--accent']) out.push([`${name} on a selected card (--accent ${Math.round(tokens.selectedWash * 100)}% over --card-bg)`, 4.5, c(name), card]);
  return out;
}

/** Select mode's pairs of the themes that miss their ratio, as strings. */
export function selectFailuresOf(themes, tokens) {
  const out = [];
  for (const [name, theme] of Object.entries(themes)) {
    for (const [label, need, fg, bg] of selectPairsOf(theme, tokens)) {
      const ratio = contrast(fg, bg);
      if (ratio < need) out.push(`${name}: ${label} is ${ratio.toFixed(2)}:1, under ${need}:1`);
    }
  }
  return out;
}

describe('select mode: the bulk bar, a selected card and the pressed Select (v1.4.3, item 13)', () => {
  const tokensCss = readSheet('tokens.css');
  const presets = presetThemesOf(tokensCss);
  const modes = themesOf(tokensCss);
  const sheetTokens = selectTokensOf(readSheet('list.css'), readSheet('header.css'));

  test("the sheets' numbers are F3's (bar 82/18, pressed 14%; the wash is 6%, F3's 8% takes --warn under 4.5:1), the border and the pressed border are --accent, and the pressed text is --text", () => {
    assert.deepEqual({ ...sheetTokens }, { barSurface: 0.82, barPrimary: 0.18, selectedBorder: '--accent', selectedWash: 0.06, deleteFill: '--surface', pressedText: '--text', pressedBorder: '--accent', pressedWash: 0.14 });
  });

  test('the ten presets and both modes pass every select-mode pair', () => {
    assert.equal(Object.keys(presets).length, 10);
    assert.deepEqual(selectFailuresOf(presets, sheetTokens), []);
    assert.deepEqual(selectFailuresOf(modes, sheetTokens), []);
  });

  test('each theme is judged on 16 pairs', () => {
    for (const theme of Object.values(presets)) assert.equal(selectPairsOf(theme, sheetTokens).length, 16);
  });

  test("planted: F3's --accent text on the pressed Select fails Soft Light (4.22:1) and Arctic Frost (4.11:1) by name", () => {
    const f = selectFailuresOf(presets, { ...sheetTokens, pressedText: '--accent' });
    assert.ok(f.some((l) => l.startsWith('Soft Light: --accent on the pressed Select')), f.join('\n'));
    assert.ok(f.some((l) => l.startsWith('Arctic Frost: --accent on the pressed Select')), f.join('\n'));
  });

  test("planted: a --border (not --accent) selected border fails as a non-text part, and a 45% bar tint takes --muted under 4.5:1 somewhere", () => {
    const f = selectFailuresOf(presets, { ...sheetTokens, selectedBorder: '--border' });
    assert.ok(f.some((l) => /the selected card's border \(--border\) as a non-text part on --bg/.test(l)), f.join('\n'));
    const g = selectFailuresOf(presets, { ...sheetTokens, barSurface: 0.55, barPrimary: 0.45 });
    assert.ok(g.some((l) => / --muted \(the note\) on the bulk bar/.test(l) || / --text on the bulk bar/.test(l)), g.join('\n'));
  });

  test("planted: a pale --danger and a heavy 40% selected wash fail by name", () => {
    const f = selectFailuresOf({ Midnight: { ...presets.Midnight, '--danger': '#7f1d1d' } }, sheetTokens);
    assert.ok(f.some((l) => l.startsWith('Midnight: --danger (the Delete button) on its background')), f.join('\n'));
    const g = selectFailuresOf(presets, { ...sheetTokens, selectedWash: 0.9 });
    assert.ok(g.length >= 1, 'a 90% wash fails some pair');
  });

  test('a sheet whose bar, selected card or pressed rule is not made of tokens throws, so a changed rule is not judged on a stale number', () => {
    const list = readSheet('list.css');
    const header = readSheet('header.css');
    assert.throws(() => selectTokensOf('.card { color: red; }', header), /\.bulk rule is missing/);
    assert.throws(() => selectTokensOf(list.replace(/color-mix\(in oklab, var\(--surface\) 82%, var\(--primary\) 18%\)/, 'var(--surface)'), header), /\.bulk background/);
    assert.throws(() => selectTokensOf(list.replace('border-color: var(--accent);\n  box-shadow: 0 0 0 2px', 'border-color: #0a0;\n  box-shadow: 0 0 0 2px'), header), /border-color is not a token/);
    assert.throws(() => selectTokensOf(list.replace(/background: color-mix\(in oklab, var\(--accent\) 6%, var\(--card-bg\)\)/, 'background: var(--card-bg)'), header), /selected card background/);
    assert.throws(() => selectTokensOf(list, header.replace(/color: var\(--text\);\n  background: color-mix\(in oklab, var\(--accent\) 14%/, 'color: #fff;\n  background: color-mix(in oklab, var(--accent) 14%')), /pressed #select-button rule is not tokens/);
    assert.throws(() => selectTokensOf(list, ''), /pressed #select-button rule is missing/);
  });
});

// ---------- v1.4.4: the saved tiles (item 8) ----------

/** The tokens of task.css' tiles, or a throw when a rule is gone or not made of tokens (a changed rule is not judged on a stale name). */
export function tileTokensOf(taskCss) {
  const body = (selector) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^{}]*)\\}`).exec(taskCss);
    if (m === null) throw new Error(`no rule for ${selector}`);
    return m[1];
  };
  const token = (selector, prop) => {
    const m = new RegExp(`(?:^|[;\\s])${prop}:\\s*var\\((--[a-z0-9-]+)\\)\\s*;`).exec(body(selector));
    if (m === null) throw new Error(`${selector} ${prop} is not a token`);
    return m[1];
  };
  const ring = /box-shadow:\s*0 0 0 2px var\((--[a-z0-9-]+)\), 0 0 0 4px var\((--[a-z0-9-]+)\)\s*;/.exec(body('.tile[aria-pressed="true"]'));
  if (ring === null) throw new Error('the pressed ring is not two token shadows');
  return Object.freeze({
    cross: token('.tx', 'color'), crossFill: token('.tx', 'background'), text: token('.tile', 'color'), fill: token('.tile', 'background'), gap: ring[1], ring: ring[2],
  });
}

/** The tiles' pairs of the themes that miss their ratio, as strings. */
export function tileFailuresOf(themes, tokens) {
  const out = [];
  for (const [name, theme] of Object.entries(themes)) {
    const c = (t) => colorOf(theme, t);
    for (const [label, need, fg, bg] of [
      [`${tokens.cross} (the ×) on ${tokens.crossFill}`, 4.5, c(tokens.cross), c(tokens.crossFill)],
      [`${tokens.text} (None) on a tile (${tokens.fill})`, 4.5, c(tokens.text), c(tokens.fill)],
      [`the pressed ring (${tokens.ring}) against its gap (${tokens.gap})`, 3, c(tokens.ring), c(tokens.gap)],
      [`the pressed ring (${tokens.ring}) against --surface`, 3, c(tokens.ring), c('--surface')],
    ]) {
      const ratio = contrast(fg, bg);
      if (ratio < need) out.push(`${name}: ${label} is ${ratio.toFixed(2)}:1, under ${need}:1`);
    }
  }
  return out;
}

describe('the saved tiles (v1.4.4, item 8)', () => {
  const tokensCss = readSheet('tokens.css');
  const presets = presetThemesOf(tokensCss);
  const modes = themesOf(tokensCss);
  const sheet = tileTokensOf(readSheet('task.css'));

  test('the × is --danger on --surface and the pressed ring --accent outside a --surface gap', () => {
    assert.deepEqual({ ...sheet }, { cross: '--danger', crossFill: '--surface', text: '--text', fill: '--surface-2', gap: '--surface', ring: '--accent' });
  });

  test('the ten presets and both modes pass every tile pair', () => {
    assert.equal(Object.keys(presets).length, 10);
    assert.deepEqual(tileFailuresOf(presets, sheet), []);
    assert.deepEqual(tileFailuresOf(modes, sheet), []);
  });

  test('planted: a --border ring, a --border × and a pale --danger fail by name; a sheet without the rules throws', () => {
    const f = tileFailuresOf(presets, { ...sheet, ring: '--border' });
    assert.ok(f.some((l) => /the pressed ring \(--border\) against --surface/.test(l)), f.join('\n'));
    assert.ok(tileFailuresOf(presets, { ...sheet, cross: '--border' }).some((l) => /--border \(the ×\) on --surface/.test(l)));
    assert.ok(tileFailuresOf({ Midnight: { ...presets.Midnight, '--danger': '#7f1d1d' } }, sheet).some((l) => l.startsWith('Midnight: --danger (the ×)')));
    const task = readSheet('task.css');
    assert.throws(() => tileTokensOf(''), /no rule for/);
    assert.throws(() => tileTokensOf(task.replace('color: var(--danger);\n  font-size: 16px;', 'color: #fff;\n  font-size: 16px;')), /\.tx color is not a token/);
    assert.throws(() => tileTokensOf(task.replace('0 0 0 4px var(--accent)', '0 0 0 4px #0a0')), /pressed ring/);
  });
});

// ---------- v1.5.0: the calendar (item 6) ----------

/** Item colors the calendar is judged with: white, black, the pure hues and six common ones. Each theme's --primary (an item with no color) is added. */
export const CHIP_COLORS = Object.freeze(['#ffffff', '#000000', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#00ffff', '#ff00ff',
  '#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899']);

/**
 * The numbers of calendar.css, or a throw when a rule is gone or not made of them (a changed rule is not judged on a stale number). The opened day's
 * outline is `--day-ring` (v1.6.1), so its mix is read from `tokensCss`' `:root`.
 */
export function calendarTokensOf(css, tokensCss = readSheet('tokens.css')) {
  const body = (selector) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^{}]*)\\}`).exec(css);
    if (m === null) throw new Error(`no rule for ${selector}`);
    return m[1];
  };
  const part = (selector, re) => {
    const m = re.exec(body(selector));
    if (m === null) throw new Error(`${selector} is not ${re.source}`);
    return m[1];
  };
  const chipMix = /background:\s*color-mix\(in oklab, var\(--c\) (\d+)%, var\(--surface\)\)\s*;/;
  const ring = /\.cal-grid td\.sel\s*\{\s*box-shadow:\s*inset 0 0 0 2px var\((--[a-z0-9-]+)\)\s*;/.exec(css);
  if (ring === null) throw new Error("the picked day's ring is not one inset token shadow");
  if (!/outline:\s*2px solid var\(--day-ring\)\s*;/.test(body('.wday.hl:not([data-drop-target])'))) throw new Error('.wday.hl:not([data-drop-target]) is not outlined in --day-ring');
  const dayRing = /^color-mix\(in oklab, var\(--primary-500\) (\d+)%, var\(--text\)\)$/.exec(declarationsOf(tokensCss, ':root')['--day-ring'] ?? '');
  if (dayRing === null) throw new Error('--day-ring is not color-mix(in oklab, var(--primary-500) N%, var(--text))');
  return Object.freeze({
    chip: Number(part('.chip', chipMix)) / 100,
    row: Number(part('.wev', chipMix)) / 100,
    done: Number(part('.chip.done,\n.wev.done', chipMix)) / 100,
    outSurface: Number(part('.cal-grid td.out:not([data-drop-target])', /background:\s*color-mix\(in oklab, var\(--surface\) (\d+)%, var\(--surface-2\)\)\s*;/)) / 100,
    panel: Number(part('.cal', /background:\s*color-mix\(in oklab, var\(--surface-2\) (\d+)%, transparent\)\s*;/)) / 100,
    ring: ring[1],
    today: part('.wday.today h4', /color:\s*var\((--[a-z0-9-]+)\)\s*;/),
    grip: part('.agenda .cal-grip', /color:\s*var\((--[a-z0-9-]+)\)\s*;/),
    hint: part('.cal-hint', /color:\s*var\((--[a-z0-9-]+)\)\s*;/),
    // v1.5.3: the share of --primary-500 in the opened day's outline (the rest is --text)
    hl: Number(dayRing[1]) / 100,
  });
}

/** The calendar's pairs for one theme: [label, ratio needed, foreground, background]. */
export function chipPairsOf(theme, tokens) {
  const c = (name) => colorOf(theme, name);
  const surface = c('--surface');
  const pct = (v) => `${Math.round(v * 100)}%`;
  const out = [];
  for (const color of [...CHIP_COLORS.map(hexOf), c('--primary')]) {
    const label = `#${color.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    out.push([`--text on a ${label} chip (${pct(tokens.chip)} over --surface)`, 4.5, c('--text'), mixOklab(color, tokens.chip, surface)]);
    out.push([`--text on a ${label} agenda row (${pct(tokens.row)} over --surface)`, 4.5, c('--text'), mixOklab(color, tokens.row, surface)]);
    out.push([`--muted on a finished ${label} chip (${pct(tokens.done)} over --surface)`, 4.5, c('--muted'), mixOklab(color, tokens.done, surface)]);
    // v1.5.2: a row's grip stands on its tint
    out.push([`the grip (${tokens.grip}) on a ${label} row`, 4.5, c(tokens.grip), mixOklab(color, tokens.row, surface)]);
    out.push([`the grip (${tokens.grip}) on a finished ${label} row`, 4.5, c(tokens.grip), mixOklab(color, tokens.done, surface)]);
  }
  const cells = [
    ['--surface', surface],
    ["a neighbouring month's cell", mixOklab(surface, tokens.outSurface, c('--surface-2'))],
  ];
  for (const [where, bg] of [...cells, ['the panel', over(c('--surface-2'), tokens.panel, c('--bg'))]]) {
    for (const name of ['--text', '--muted', '--danger']) out.push([`${name} on ${where}`, 4.5, c(name), bg]);
  }
  for (const [where, bg] of cells) out.push([`the picked day's ring (${tokens.ring}) on ${where}`, 3, c(tokens.ring), bg]);
  out.push([`the week's heading of today (${tokens.today}) on --surface`, 4.5, c(tokens.today), surface]);
  out.push([`the drag's hint (${tokens.hint}) on the panel`, 4.5, c(tokens.hint), over(c('--surface-2'), tokens.panel, c('--bg'))]);
  // v1.5.3: the opened day's outline is inside its box, over --surface, with the panel outside
  const outline = mixOklab(c('--primary-500'), tokens.hl, c('--text'));
  out.push([`the opened day's outline on --surface`, 3, outline, surface]);
  out.push([`the opened day's outline on the panel`, 3, outline, over(c('--surface-2'), tokens.panel, c('--bg'))]);
  return out;
}

/** The calendar's pairs of the themes that miss their ratio, as strings. */
export function chipFailuresOf(themes, tokens) {
  const out = [];
  for (const [name, theme] of Object.entries(themes)) {
    for (const [label, need, fg, bg] of chipPairsOf(theme, tokens)) {
      const ratio = contrast(fg, bg);
      if (ratio < need) out.push(`${name}: ${label} is ${ratio.toFixed(2)}:1, under ${need}:1`);
    }
  }
  return out;
}

describe('the calendar (v1.5.0, item 6; v1.5.1, item 5; v1.5.3, item 4)', () => {
  const tokensCss = readSheet('tokens.css');
  const presets = presetThemesOf(tokensCss);
  const modes = themesOf(tokensCss);
  const sheet = calendarTokensOf(readSheet('calendar.css'));

  test("the sheet's numbers are F3's (chip 22%, row 20%, the cell 70/30, the panel 55%), a finished tint of 8%, the picked day's ring and today's heading in the week are --accent, a row's grip --text and the hint --muted", () => {
    // Changes on purpose in v1.5.3: the opened day's outline
    assert.deepEqual({ ...sheet }, { chip: 0.22, row: 0.2, done: 0.08, outSurface: 0.7, panel: 0.55, ring: '--accent', today: '--accent', grip: '--text', hint: '--muted', hl: 0.6 });
  });

  test('the ten presets and both modes pass every calendar pair, for every item color', () => {
    assert.equal(Object.keys(presets).length, 10);
    assert.deepEqual(chipFailuresOf(presets, sheet), []);
    assert.deepEqual(chipFailuresOf(modes, sheet), []);
  });

  // Changes on purpose in v1.5.3: the opened day's outline on two grounds
  test("each theme is judged on 90 pairs: five for each of 15 colors, nine on the three grounds, the ring twice, today's heading, the drag's hint and the opened day twice", () => {
    for (const theme of Object.values(presets)) assert.equal(chipPairsOf(theme, sheet).length, 90);
  });

  test("planted: F3's plain --primary-500 outline of the opened day is under 3:1 in Midnight; a sheet without --day-ring or its mix throws", () => {
    const f = chipFailuresOf(presets, { ...sheet, hl: 1 });
    assert.ok(f.some((l) => l.startsWith("Midnight: the opened day's outline on --surface is 2.89:1")), f.join('\n'));
    const css = readSheet('calendar.css');
    assert.throws(() => calendarTokensOf(css.replace('var(--day-ring)', 'var(--primary-500)')), /\.wday\.hl:not\(\[data-drop-target\]\) is not/);
    const plain = tokensCss.replace('color-mix(in oklab, var(--primary-500) 60%, var(--text))', 'var(--primary-500)');
    assert.throws(() => calendarTokensOf(css, plain), /--day-ring is not color-mix/);
  });

  test("planted: --muted on a chip's own 22% tint fails, and F3's --primary-500 ring is under 3:1 in Midnight", () => {
    const f = chipFailuresOf(presets, { ...sheet, done: sheet.chip });
    assert.ok(f.some((l) => /: --muted on a finished #ffffff chip \(22% over --surface\) is 3\.\d\d:1/.test(l)), f.join('\n'));
    const g = chipFailuresOf(presets, { ...sheet, ring: '--primary-500' });
    assert.ok(g.some((l) => l.startsWith("Midnight: the picked day's ring (--primary-500) on --surface is 2.89:1")), g.join('\n'));
  });

  test("planted: today's heading in --primary-500 is under 4.5:1 in Midnight; a sheet whose heading is not a token throws", () => {
    const f = chipFailuresOf(presets, { ...sheet, today: '--primary-500' });
    assert.ok(f.some((l) => l.startsWith("Midnight: the week's heading of today (--primary-500) on --surface is 2.89:1")), f.join('\n'));
    const css = readSheet('calendar.css');
    assert.throws(() => calendarTokensOf(css.replace('.wday.today h4 {\n  color: var(--accent);', '.wday.today h4 {\n  color: #0f0;')), /\.wday\.today h4 is not/);
    assert.throws(() => calendarTokensOf(css.replace('.wday.today h4 {', '.wday.now h4 {')), /no rule for \.wday\.today h4/);
  });

  test("planted: a grip in --muted on a 70% row and a hint in --primary-500 fail by name", () => {
    const grip = chipFailuresOf(presets, { ...sheet, grip: '--muted', row: 0.7 });
    assert.ok(grip.some((l) => /: the grip \(--muted\) on a #[0-9a-f]{6} row is/.test(l)), grip.join('\n'));
    const hint = chipFailuresOf(presets, { ...sheet, hint: '--primary-500' });
    assert.ok(hint.some((l) => l.startsWith("Midnight: the drag's hint (--primary-500) on the panel is")), hint.join('\n'));
  });

  test('planted: a heavy chip tint, a dim --muted and a pale --danger fail by name; a sheet without the rules throws', () => {
    assert.ok(chipFailuresOf(presets, { ...sheet, chip: 0.7 }).some((l) => /--text on a #[0-9a-f]{6} chip \(70% over --surface\)/.test(l)));
    const dim = chipFailuresOf({ Midnight: { ...presets.Midnight, '--muted': '#5b6478', '--danger': '#7f1d1d' } }, sheet);
    for (const where of ['--surface', "a neighbouring month's cell", 'the panel']) {
      assert.ok(dim.some((l) => l.startsWith(`Midnight: --muted on ${where}`)), where);
      assert.ok(dim.some((l) => l.startsWith(`Midnight: --danger on ${where}`)), where);
    }
    const css = readSheet('calendar.css');
    assert.throws(() => calendarTokensOf(''), /ring is not one inset token shadow|no rule for/);
    assert.throws(() => calendarTokensOf(css.replace('var(--c) 22%, var(--surface)', 'var(--c) 22%, transparent')), /\.chip is not/);
    assert.throws(() => calendarTokensOf(css.replace('var(--surface-2) 55%, transparent', 'var(--surface-2) 55%, var(--bg)')), /\.cal is not/);
    assert.throws(() => calendarTokensOf(css.replace('inset 0 0 0 2px var(--accent)', 'inset 0 0 0 2px #0f0')), /ring/);
    assert.throws(() => calendarTokensOf(css.replace('.cal-grid td.out:not([data-drop-target]) {', '.cal-grid td.away {')), /no rule for \.cal-grid td\.out/);
    assert.throws(() => calendarTokensOf(css.replace('.agenda .cal-grip {', '.agenda .cal-hold {')), /no rule for \.agenda \.cal-grip/);
  });
});

// ---------- v1.5.3: the rail and the block (item 4) ----------

/** The numbers of rail.css, or a throw when a rule is gone or not made of them (a changed rule is not judged on a stale number). */
export function railTokensOf(css) {
  const body = (selector) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^{}]*)\\}`).exec(css);
    if (m === null) throw new Error(`no rule for ${selector}`);
    return m[1];
  };
  const part = (selector, re) => {
    const m = re.exec(body(selector));
    if (m === null) throw new Error(`${selector} is not ${re.source}`);
    return m[1];
  };
  return Object.freeze({
    box: Number(part('.rcard', /background:\s*color-mix\(in oklab, var\(--surface-2\) (\d+)%, transparent\)\s*;/)) / 100,
    hover: Number(part('.up:hover', /background:\s*color-mix\(in oklab, var\(--c\) (\d+)%, transparent\)\s*;/)) / 100,
    hovered: part('.up:hover small', /color:\s*var\((--[a-z0-9-]+)\)\s*;/),
    day: part('.mwd', /background:\s*var\((--[a-z0-9-]+)\)\s*;/),
    ring: part('.mwd .dot', /box-shadow:\s*inset 0 0 0 1px var\((--[a-z0-9-]+)\)\s*;/),
    today: part('.mwd.today', /border-color:\s*var\((--[a-z0-9-]+)\)\s*;/),
  });
}

/**
 * The rail's pairs for one theme: [label, ratio needed, foreground, background]. A box is --surface-2 at its alpha over --bg, in the rail and in the block (the
 * block's own tint is the same, and its boxes have none); a hovered row is the item's color at the hover alpha over the box.
 */
export function railPairsOf(theme, tokens) {
  const c = (name) => colorOf(theme, name);
  const box = over(c('--surface-2'), tokens.box, c('--bg'));
  const day = c(tokens.day);
  const out = [
    ['--text on a rail box', 4.5, c('--text'), box],
    ['--muted on a rail box', 4.5, c('--muted'), box],
    ['--focus ring on a rail box', 3, c('--focus'), box],
    ['--focus ring on a day button', 3, c('--focus'), day],
    ['--muted on a day button', 4.5, c('--muted'), day],
    ['--text on a day button', 4.5, c('--text'), day],
    [`a dot's ring (${tokens.ring}) on a day button`, 3, c(tokens.ring), day],
    [`today's border (${tokens.today}) on a rail box`, 3, c(tokens.today), box],
    [`today's border (${tokens.today}) on the day button`, 3, c(tokens.today), day],
  ];
  for (const color of [...CHIP_COLORS.map(hexOf), c('--primary')]) {
    const label = `#${color.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    const tint = over(color, tokens.hover, box);
    out.push([`--text on a row hovered in ${label}`, 4.5, c('--text'), tint]);
    out.push([`a hovered row's small text (${tokens.hovered}) on ${label}`, 4.5, c(tokens.hovered), tint]);
  }
  return out;
}

/** The rail's pairs of the themes that miss their ratio, as strings. */
export function railFailuresOf(themes, tokens) {
  const out = [];
  for (const [name, theme] of Object.entries(themes)) {
    for (const [label, need, fg, bg] of railPairsOf(theme, tokens)) {
      const ratio = contrast(fg, bg);
      if (ratio < need) out.push(`${name}: ${label} is ${ratio.toFixed(2)}:1, under ${need}:1`);
    }
  }
  return out;
}

describe('the rail and the block (v1.5.3, item 4)', () => {
  const tokensCss = readSheet('tokens.css');
  const presets = presetThemesOf(tokensCss);
  const sheet = railTokensOf(readSheet('rail.css'));

  test("the sheet's numbers: a box 55%, a hover 10% with --text small text, a day on --surface, a --muted dot ring and an --accent today", () => {
    assert.deepEqual({ ...sheet }, { box: 0.55, hover: 0.1, hovered: '--text', day: '--surface', ring: '--muted', today: '--accent' });
  });

  test('the ten presets and both modes pass every rail pair, for every item color', () => {
    assert.equal(Object.keys(presets).length, 10);
    assert.deepEqual(railFailuresOf(presets, sheet), []);
    assert.deepEqual(railFailuresOf(themesOf(tokensCss), sheet), []);
  });

  test('each theme is judged on 39 pairs: nine on the boxes and the strip, two for each of 15 hover colors', () => {
    for (const theme of Object.values(presets)) assert.equal(railPairsOf(theme, sheet).length, 39);
  });

  test("planted: a hovered row's small text left --muted is 4.40:1 in Coffee House; a --border ring and today fail; a heavy box and hover fail", () => {
    const muted = railFailuresOf(presets, { ...sheet, hovered: '--muted' });
    assert.ok(muted.some((l) => /^Coffee House: a hovered row's small text \(--muted\) on #[0-9a-f]{6} is 4\.40:1/.test(l)), muted.join('\n'));
    const border = railFailuresOf(presets, { ...sheet, ring: '--border', today: '--border' });
    assert.ok(border.some((l) => /a dot's ring \(--border\)/.test(l)), border.join('\n'));
    assert.ok(border.some((l) => /today's border \(--border\)/.test(l)), border.join('\n'));
    const heavy = railFailuresOf(presets, { ...sheet, hover: 0.6 });
    assert.ok(heavy.some((l) => /--text on a row hovered in/.test(l)), heavy.join('\n'));
  });

  test('a sheet whose box, hover or dot is not made of tokens throws, so a changed rule is not judged on a stale number', () => {
    const css = readSheet('rail.css');
    assert.throws(() => railTokensOf(css.replace('var(--c) 10%, transparent', 'var(--c) 10%, var(--surface)')), /\.up:hover is not/);
    assert.throws(() => railTokensOf(css.replace('.up:hover small {', '.up:hover em {')), /no rule for \.up:hover small/);
    assert.throws(() => railTokensOf(css.replace('var(--surface-2) 55%, transparent', 'var(--surface-2) 55%, var(--bg)')), /\.rcard is not/);
  });
});

// ---------- v1.6.0: the theme editor's shadow picker ----------

/** The tokens of the picker's parts, as settings.css names them; a part that is not a token throws, so a changed rule is not judged on a stale name. */
export function pickerTokensOf(css) {
  const token = (selector, property) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/, /g, ',\\s*');
    const rule = new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^{}]*)\\}`).exec(css);
    if (rule === null) throw new Error(`no rule for ${selector}`);
    const m = new RegExp(`(?:^|;)\\s*${property}:\\s*var\\((--[a-z0-9-]+)\\)\\s*;`).exec(rule[1]);
    if (m === null) throw new Error(`${selector} has no ${property} of a token`);
    return m[1];
  };
  return Object.freeze({
    fill: token('.shp-circle', 'fill'),
    edge: token('.shp-circle', 'stroke'),
    line: token('.shp-line', 'stroke'),
    head: token('.shp-center, .shp-arrow', 'fill'),
    dot: token('.shp-dot', 'fill'),
  });
}

/** The picker's pairs for one theme: [label, ratio needed, foreground, background]. */
export function pickerPairsOf(theme, sheet) {
  const c = (name) => colorOf(theme, name);
  const back = c(sheet.fill);
  return [['line', sheet.line], ['arrowhead and center', sheet.head], ['edge', sheet.edge], ['dot', sheet.dot]]
    .map(([part, token]) => [`the picker's ${part} (${token}) on ${sheet.fill}`, 3, c(token), back]);
}

/** The picker pairs of the themes that miss their ratio, as strings. */
export function pickerFailuresOf(themes, sheet) {
  const out = [];
  for (const [name, theme] of Object.entries(themes)) {
    for (const [label, need, fg, bg] of pickerPairsOf(theme, sheet)) {
      const ratio = contrast(fg, bg);
      if (ratio < need) out.push(`${name}: ${label} is ${ratio.toFixed(2)}:1, under ${need}:1`);
    }
  }
  return out;
}

describe("the theme editor's shadow picker (v1.6.0, item 9)", () => {
  const tokens = readSheet('tokens.css');
  const presets = presetThemesOf(tokens);
  const css = readSheet('settings.css');
  const sheet = pickerTokensOf(css);

  test("the sheet's tokens: a --surface circle with a --muted edge, a --text line, arrowhead and center, and an --accent dot", () => {
    assert.deepEqual({ ...sheet }, { fill: '--surface', edge: '--muted', line: '--text', head: '--text', dot: '--accent' });
  });

  test('the ten presets and both modes pass every picker pair', () => {
    assert.equal(Object.keys(presets).length, 10);
    assert.deepEqual(pickerFailuresOf(presets, sheet), []);
    assert.deepEqual(pickerFailuresOf(themesOf(tokens), sheet), []);
  });

  test("the brief's margins: the line and the edge are at least 6.1:1 in all ten presets, the dot at least 5.3:1", () => {
    for (const [name, theme] of Object.entries(presets)) {
      const [line, head, edge, dot] = pickerPairsOf(theme, sheet).map(([, , fg, bg]) => contrast(fg, bg));
      const tenth = (r) => Number(r.toFixed(1)); // the brief's numbers are to one decimal (Arctic Frost's dot is 5.30)
      assert.ok(tenth(line) >= 6.1 && tenth(head) >= 6.1 && tenth(edge) >= 6.1 && tenth(dot) >= 5.3, `${name}: ${[line, head, edge, dot].map((r) => r.toFixed(2))}`);
    }
  });

  test("planted: F3's --primary line fails in Midnight (2.32:1) and Coffee House (2.75:1), and its --border edge in the presets", () => {
    const primary = pickerFailuresOf(presets, { ...sheet, line: '--primary' });
    assert.ok(primary.includes("Midnight: the picker's line (--primary) on --surface is 2.32:1, under 3:1"), primary.join('\n'));
    assert.ok(primary.includes("Coffee House: the picker's line (--primary) on --surface is 2.75:1, under 3:1"), primary.join('\n'));
    const border = pickerFailuresOf(presets, { ...sheet, edge: '--border' });
    assert.ok(border.filter((l) => l.includes("the picker's edge (--border)")).length >= 9, border.join('\n'));
  });

  test('a sheet whose line is not a token, or whose rule is gone, throws', () => {
    assert.throws(() => pickerTokensOf(css.replace('stroke: var(--text);', 'stroke: CanvasText;')), /\.shp-line has no stroke of a token/);
    assert.throws(() => pickerTokensOf(css.replaceAll('.shp-line {', '.shp-ray {')), /no rule for \.shp-line/);
  });
});

// ---------- v1.6.0: the theme editor's group boxes and the × on a theme's tile ----------

/** The share of --surface-2 in a group box of settings.css; a changed rule throws, so it is not judged on a stale number. */
export function boxShareOf(css) {
  const m = /(?:^|\})\s*\.egrp\s*\{[^{}]*background:\s*color-mix\(in oklab, var\(--surface-2\) (\d+)%, transparent\)\s*;/.exec(css);
  if (m === null) throw new Error('.egrp has no --surface-2 tint');
  return Number(m[1]) / 100;
}

/** The editor's pairs for one theme: [label, ratio needed, foreground, background]. The dialog under a box is --surface. */
export function editorPairsOf(theme, share, tile) {
  const c = (name) => colorOf(theme, name);
  const box = over(c('--surface-2'), share, c('--surface'));
  return [
    ['--text on a group box', 4.5, c('--text'), box],
    ['--muted on a group box', 4.5, c('--muted'), box],
    ['the focus ring on a group box', 3, c('--focus'), box],
    [`the theme tile's × (${tile.cross}) on ${tile.crossFill}`, 4.5, c(tile.cross), c(tile.crossFill)],
  ];
}

/** The editor pairs of the themes that miss their ratio, as strings. */
export function editorFailuresOf(themes, share, tile) {
  const out = [];
  for (const [name, theme] of Object.entries(themes)) {
    for (const [label, need, fg, bg] of editorPairsOf(theme, share, tile)) {
      const ratio = contrast(fg, bg);
      if (ratio < need) out.push(`${name}: ${label} is ${ratio.toFixed(2)}:1, under ${need}:1`);
    }
  }
  return out;
}

describe("the theme editor's group boxes and the × on a theme tile (v1.6.0, item 9)", () => {
  const tokens = readSheet('tokens.css');
  const presets = presetThemesOf(tokens);
  const css = readSheet('settings.css');
  const tile = tileTokensOf(readSheet('task.css'));
  const share = boxShareOf(css);

  test('a box is half --surface-2, and the ten presets and both modes pass every editor pair', () => {
    assert.equal(share, 0.5);
    assert.equal(Object.keys(presets).length, 10);
    assert.deepEqual(editorFailuresOf(presets, share, tile), []);
    assert.deepEqual(editorFailuresOf(themesOf(tokens), share, tile), []);
  });

  test('planted: a --border × and a box under pale text fail by name; a box with no tint throws', () => {
    assert.ok(editorFailuresOf(presets, share, { ...tile, cross: '--border' }).some((l) => /the theme tile's × \(--border\)/.test(l)));
    const pale = { Midnight: { ...presets.Midnight, '--surface-2': '#8a94a8' } };
    const failures = editorFailuresOf(pale, share, tile);
    assert.ok(failures.some((l) => l.startsWith('Midnight: --muted on a group box')), failures.join('\n'));
    assert.throws(() => boxShareOf(css.replace('var(--surface-2) 50%, transparent', 'var(--surface-2) 50%, var(--bg)')), /\.egrp has no --surface-2 tint/);
  });
});

// ---------- v1.6.1: forced dark (item 4) ----------

/** CIELAB with a D50 white, as Chromium's repaint uses it (fitted on 1200 colors in v1.6.1's planning), of [r, g, b], and back. */
const WHITE_D50 = [0.96422, 1, 0.82521];
const times = (m, v) => m.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
function toLab(rgb) {
  const xyz = times([[0.4360747, 0.3850649, 0.1430804], [0.2225045, 0.7168786, 0.0606169], [0.0139322, 0.0971045, 0.7141733]], rgb.map(linear));
  const [x, y, z] = xyz.map((v, i) => v / WHITE_D50[i]).map((t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116));
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
function fromLab([L, a, b]) {
  const fy = (L + 16) / 116;
  const xyz = [fy + a / 500, fy, fy - b / 200].map((t, i) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787) * WHITE_D50[i]);
  return times([[3.1338561, -1.6168667, -0.4906146], [-0.9787684, 1.9161415, 0.033454], [0.0719453, -0.2289914, 1.4052427]], xyz)
    .map((v) => Math.round(Math.min(255, Math.max(0, fromLinear(Math.max(0, v))))));
}

const brOf = ([r, g, b]) => Math.trunc((299 * r + 587 * g + 114 * b) / 1000);
const inverted = (rgb) => {
  const [L, a, b] = toLab(rgb);
  return fromLab([Math.min(110 - L, 100), a, b]);
};
/** A color as forced dark paints it, by what it is used for. */
const asText = (rgb) => (brOf(rgb) < 150 ? inverted(rgb) : rgb);
const asBackground = (rgb) => (brOf(rgb) > 205 ? inverted(rgb) : rgb);

/** What `applyTheme` sets on the page for `theme` while forcing: a token table. */
function forcedValuesOf(theme) {
  const values = new Map();
  const doc = {
    documentElement: { dataset: {}, style: { setProperty: (n, v) => values.set(n, v), removeProperty: (n) => values.delete(n) } },
    querySelector: () => ({ content: '' }),
  };
  applyTheme(doc, theme, true);
  return { ...themesOf(readSheet('tokens.css')).Midnight, ...Object.fromEntries(values) };
}

const forcedThemes = () => Object.fromEntries([
  ...PRESETS.filter((p) => p.mode === 'dark'),
  ...customThemesOf([{ id: 'pale', name: 'Pale buttons', vars: { '--primary-500': '#fde68a' } }]),
].map((t) => [t.name, forcedValuesOf(t)]));

/** The pairs of one forced theme as painted: [label, ratio needed, foreground, background]. */
function forcedPairsOf(theme) {
  const c = (name) => colorOf(theme, name);
  const surface = asBackground(c('--surface'));
  return [
    ['the text on --primary', 3.2, asText(c('--on-primary')), asBackground(c('--primary'))],
    ['the text on --primary-500', 3.2, asText(c('--on-primary-500')), asBackground(c('--primary-500'))],
    ['the checked knob on its track', 3, asBackground(c('--knob-on')), asBackground(c('--primary-500'))],
    ...['--accent', '--link', '--muted', '--text'].map((name) => [`${name} as text on --surface`, 4.5, asText(c(name)), surface]),
    ["the opened day's ring on --surface", 3, asBackground(c('--day-ring')), surface],
  ];
}

const forcedFailuresOf = (themes) => Object.entries(themes).flatMap(([name, theme]) => forcedPairsOf(theme)
  .filter(([, need, fg, bg]) => contrast(fg, bg) < need)
  .map(([label, need, fg, bg]) => `${name}: ${label} is ${contrast(fg, bg).toFixed(2)}:1, under ${need}:1`));

describe('forced dark: the values as painted (v1.6.1, item 4)', () => {
  const themes = forcedThemes();

  test("the model of the repaint gives the measured colors: orange and pure green text are darkened, forced black is dark green", () => {
    const near = (got, want) => got.every((v, i) => Math.abs(v - hexOf(want)[i]) <= 6);
    for (const [set, painted] of [['#f97316', '#bd4000'], ['#00ff00', '#004700'], ['#00fa00', '#004b00']]) {
      assert.ok(near(asText(hexOf(set)), painted), `${set} is painted ${asText(hexOf(set))}, measured ${painted}`);
    }
    assert.deepEqual(asText(hexOf('#ffffff')), [255, 255, 255]);
    assert.deepEqual(asBackground(hexOf('#cdcdcd')), [205, 205, 205]);
  });

  test('the eight dark presets and a custom theme with a pale --primary-500 pass every pair', () => {
    assert.equal(Object.keys(themes).length, 9);
    for (const theme of Object.values(themes)) assert.equal(forcedPairsOf(theme).length, 8);
    assert.deepEqual(forcedFailuresOf(themes), []);
  });

  // The month grid draws its lines as `--border` behind the 1 px spacing between the cells: a background there, a border everywhere else.
  test("the month grid lines stay: --border as a painted background is as far from a day's --surface as the theme has it, or 3:1", () => {
    const sheet = readSheet('calendar.css');
    assert.match(sheet, /\.cal-grid \{[^{}]*background: var\(--border\);/);
    assert.match(sheet, /\.cal-grid td \{[^{}]*background: var\(--surface\);/);
    const darkRoot = themesOf(readSheet('tokens.css')).Midnight;
    const lost = (name, painted, declared) => {
      const line = contrast(asBackground(colorOf(painted, '--border')), asBackground(colorOf(painted, '--surface')));
      const own = contrast(colorOf(declared, '--border'), colorOf(declared, '--surface'));
      return line < Math.min(3, own) ? [`${name}: the grid line is ${line.toFixed(2)}:1`] : [];
    };
    const dark = PRESETS.filter((p) => p.mode === 'dark');
    assert.deepEqual(dark.flatMap((p) => lost(p.name, themes[p.name], { ...darkRoot, ...p.vars })), []);
    const high = PRESETS.find((p) => p.id === 'high-contrast');
    assert.equal(themes[high.name]['--border'], '#cdcdcd');
    // planted: the white border left as the theme has it is repainted as dark as the cell
    const planted = lost(high.name, { ...themes[high.name], '--border': high.vars['--border'] }, high.vars);
    assert.equal(planted.length, 1);
    assert.match(planted[0], /^High Contrast: the grid line is 1\.0\d:1$/);
  });

  test('planted: a light gray knob on every track, and accent text left as the theme has it, fail by name', () => {
    const coffee = themes['Coffee House'];
    const knob = forcedFailuresOf({ 'Coffee House': { ...coffee, '--knob-on': fdBg('#ffffff') } });
    assert.deepEqual(knob, ['Coffee House: the checked knob on its track is 2.88:1, under 3:1']);
    const solar = PRESETS.find((p) => p.id === 'solar-warm');
    const accent = forcedFailuresOf({ 'Solar Warm': { ...themes['Solar Warm'], '--accent': solar.vars['--accent'] } });
    assert.equal(accent.length, 1, accent.join('\n'));
    assert.match(accent[0], /^Solar Warm: --accent as text on --surface is 2\.[89]\d:1/);
  });
});
