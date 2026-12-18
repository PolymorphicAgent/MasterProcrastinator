// The contrast of the new app's token pairs (v1.3.2, fix loop 1: FX2-5 and FX2-6; WCAG 2.2 1.4.3 text 4.5:1, 1.4.11 and 2.4.13 the
// focus ring and other non-text parts 3:1). The pairs are computed from styles/tokens.css, in Midnight (`:root`) and Soft Light (`:root`
// with the light rule over it), so a token change that drops a pair under its ratio fails here and names the pair. The tinted menu
// background is read from styles/overlays.css (`color-mix(in oklab, var(--primary) N%, transparent)` is --primary at alpha N% over the
// menu's --surface), and the placeholder rule from styles/forms.css (--muted, and no `opacity` that would weaken it). The judges run on
// planted values too, so they can fail.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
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
