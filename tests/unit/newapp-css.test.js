// The new app's stylesheets (v1.3.1, item 4): theme variables only. Every color of the new app is defined once, in
// styles/tokens.css; no other stylesheet of styles/ has a hex color, a color function or a color keyword (the pattern of
// notice-css.test.js, which this copies), every var(--x) it uses is defined in tokens.css, and [hidden] hides.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { REPO_ROOT } from '../helpers/paths.js';

const STYLES = path.join(REPO_ROOT, 'styles');
const VARS = ['--bg', '--text', '--surface', '--surface-2', '--link', '--muted', '--primary', '--primary-500', '--accent', '--ring', '--border'];

const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const readSheet = (name) => stripComments(fs.readFileSync(path.join(STYLES, name), 'utf8'));
const sheets = () => fs.readdirSync(STYLES).filter((f) => f.endsWith('.css')).sort();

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

describe('styles/', () => {
  test('holds tokens.css and preview.css', () => {
    assert.deepEqual(sheets(), ['preview.css', 'tokens.css']);
  });

  test('every stylesheet but tokens.css hard-codes no color: no hex, no color function, no color keyword', () => {
    for (const name of sheets().filter((s) => s !== 'tokens.css')) assert.deepEqual(colorProblems(readSheet(name)), [], name);
  });

  test('tokens.css defines each of the 11 variables exactly once, on :root', () => {
    const css = readSheet('tokens.css');
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    assert.equal(rules.length, 1);
    assert.equal(rules[0][1].trim(), ':root');
    for (const v of VARS) {
      assert.equal((rules[0][2].match(new RegExp(`(^|[;\\s])${v}\\s*:`, 'g')) || []).length, 1, v);
    }
    assert.equal((rules[0][2].match(/--[a-z0-9-]+\s*:/g) || []).length, VARS.length);
    assert.match(rules[0][2], /color-scheme:\s*dark/);
  });

  test("Midnight's values, as classic's preset has them", () => {
    const css = readSheet('tokens.css');
    const want = {
      '--bg': '#0b1220', '--text': '#e6eef8', '--surface': '#151f32', '--surface-2': '#1c2a42', '--link': '#60a5fa', '--muted': '#8892a6',
      '--primary': '#6d28d9', '--primary-500': '#7c3aed', '--accent': '#6ee7b7', '--ring': '#6d28d9', '--border': '#2e3a50',
    };
    for (const [v, value] of Object.entries(want)) assert.match(css, new RegExp(`${v}:\\s*${value};`), v);
  });

  test('every var(--x) used in preview.css is defined in tokens.css', () => {
    const defined = new Set([...readSheet('tokens.css').matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
    const used = usedVars(readSheet('preview.css'));
    assert.ok(used.length >= 6, 'it reads the variables it uses');
    for (const v of used) assert.ok(defined.has(v), `${v} is not defined in tokens.css`);
  });

  test('[hidden] is display: none', () => {
    assert.match(readSheet('preview.css'), /\[hidden\]\s*\{[^}]*display:\s*none\s*!important/);
  });

  test('the banner has a visible focus ring from --ring and solid buttons from --primary', () => {
    const css = readSheet('preview.css');
    assert.match(css, /\.preview-button:focus-visible[^{]*\{[^}]*var\(--ring\)/);
    assert.match(css, /\.preview-button\s*\{[^}]*background:\s*var\(--primary\)/);
    assert.doesNotMatch(css, /gradient/);
  });
});

describe('the judges, on planted stylesheets (they can fail)', () => {
  test('colorProblems finds a hex, a function and a keyword', () => {
    assert.deepEqual(colorProblems('a { color: #fff; }'), ['hex #fff']);
    assert.deepEqual(colorProblems('a { background: rgb(1, 2, 3); }'), ['function rgb(']);
    assert.deepEqual(colorProblems('a { border: 1px solid red; }'), ['keyword red']);
    assert.deepEqual(colorProblems('a { color: var(--text); background: var(--bg); }'), []);
  });
  test('usedVars finds a variable that tokens.css lacks', () => {
    const defined = new Set([...readSheet('tokens.css').matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
    assert.ok(usedVars('a { color: var(--nope); }').some((v) => !defined.has(v)));
  });
});
