// vendor/fonts/2026-12-05/fonts.css reproduces the saved Google Fonts CSS rule for rule (v1.1.1, item 1): same family, style,
// weight, display and unicode-range, in the same order, with each src a relative url() to a vendored woff2 file.
// Google's CSS is tests/fixtures/vendor-sources/google-fonts/css2.css (saved 2026-12-05).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { REPO_ROOT } from '../helpers/paths.js';

const VENDOR = path.join(REPO_ROOT, 'vendor');
const FONTS_CSS = path.join(VENDOR, 'fonts', '2026-12-05', 'fonts.css');
const GOOGLE_CSS = path.join(REPO_ROOT, 'tests', 'fixtures', 'vendor-sources', 'google-fonts', 'css2.css');

const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/**
 * The @font-face rules of a stylesheet: [{ subset, family, style, weight, display, range, src }]. `subset` is the first word of the
 * comment right before the rule (`/* latin-ext *\/`; fonts.css's exception comment goes on after a full stop), read before the
 * comments are stripped; a rule without such a comment fails here, so every rule has one.
 */
function rules(css) {
  const subsets = [...css.matchAll(/\/\*\s*([a-z-]+)\s*(?:\.[^*]*)?\*\/\s*@font-face\b/g)].map((m) => m[1]);
  const out = [];
  for (const m of stripComments(css).matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const decl = {};
    for (const d of m[1].split(';')) {
      const i = d.indexOf(':');
      if (i > 0) decl[d.slice(0, i).trim()] = d.slice(i + 1).trim();
    }
    out.push({
      subset: subsets[out.length],
      family: decl['font-family'].replace(/['"]/g, ''),
      style: decl['font-style'],
      weight: decl['font-weight'],
      display: decl['font-display'],
      range: decl['unicode-range'],
      src: decl.src,
    });
  }
  assert.equal(subsets.length, out.length, 'every @font-face rule has a `/* subset */` comment right before it');
  return out;
}

// The one named exception (decided by the parent, docs/progress/v1.1.1.md, "Open questions / decisions"): for Inter 400, 600
// and 800 in latin-ext, Google's saved CSS says U+20AD-20C4 and @fontsource/inter 5.3.0's own CSS says U+20AD-20C0 (the rest
// of the range is identical). The vendored files have no glyph for U+20C0 to U+20C4 (their cmap stops at U+20BF), so those
// characters fall back to the next font whatever the range says; the range only decides when the file is downloaded.
// fonts.css therefore carries fontsource's exact string. Any other difference fails.
const FONTSOURCE_INTER_LATIN_EXT_RANGE =
  'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF';
const GOOGLE_INTER_LATIN_EXT_RANGE =
  'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF';
const EXCEPTIONS = [400, 600, 800].map((w) => ({
  family: 'Inter',
  weight: String(w),
  googleRange: GOOGLE_INTER_LATIN_EXT_RANGE,
  range: FONTSOURCE_INTER_LATIN_EXT_RANGE,
  reason: 'fontsource 5.3.0 latin-ext ends at U+20C0, Google at U+20C4; the files have no glyph past U+20BF',
}));

const google = rules(fs.readFileSync(GOOGLE_CSS, 'utf8'));
const mine = rules(fs.readFileSync(FONTS_CSS, 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(VENDOR, 'MANIFEST.json'), 'utf8'));

describe('vendor/fonts/2026-12-05/fonts.css', () => {
  test('the saved Google CSS has the 22 rules the brief says, and so has fonts.css', () => {
    assert.equal(google.length, 22);
    assert.equal(mine.length, 22);
  });

  test('matches the saved Google CSS rule for rule, except the named exception list', () => {
    const excepted = [];
    google.forEach((g, i) => {
      const m = mine[i];
      const label = `rule ${i + 1} (${g.family} ${g.weight})`;
      assert.equal(m.family, g.family, label);
      assert.equal(m.subset, g.subset, `${label}: fonts.css's subset comment is Google's`);
      assert.equal(m.style, g.style, label);
      assert.equal(m.weight, g.weight, label);
      assert.equal(m.display, g.display, label);
      assert.equal(m.display, 'swap', label);
      if (m.range === g.range) return;
      const ex = EXCEPTIONS.find((e) => e.family === g.family && e.weight === g.weight && e.googleRange === g.range);
      assert.ok(ex, `${label}: unicode-range differs from Google's and is not a named exception:\n  google ${g.range}\n  mine   ${m.range}`);
      assert.equal(m.range, ex.range, `${label}: the exception's range must be fontsource's exact string`);
      excepted.push(`${g.family} ${g.weight}`);
    });
    assert.deepEqual(excepted, ['Inter 400', 'Inter 600', 'Inter 800'], 'exactly the three Inter latin-ext rules differ');
  });

  test('the exception states its reason in the stylesheet', () => {
    const css = fs.readFileSync(FONTS_CSS, 'utf8');
    assert.equal(css.match(/@fontsource\/inter 5\.3\.0's own/g)?.length, 3);
  });

  test('each src is one relative url() to a vendored woff2 file that the manifest lists', () => {
    const listed = new Map(manifest.files.map((f) => [f.path, f]));
    const seen = new Set();
    for (const r of mine) {
      const m = /^url\((\.\.\/\.\.\/[^)\s:]+\.woff2)\) format\('woff2'\)$/.exec(r.src);
      assert.ok(m, `src is not a single relative woff2 url(): ${r.src}`);
      const rel = path.posix.normalize(path.posix.join('fonts/2026-12-05', m[1]));
      assert.ok(!rel.startsWith('..'), r.src);
      assert.ok(listed.has(rel), `${rel} is not in the manifest`);
      assert.ok(fs.existsSync(path.join(VENDOR, rel)), `${rel} does not exist`);
      assert.ok(!seen.has(rel), `${rel} is used twice`);
      seen.add(rel);
      // The file belongs to the rule's family and weight.
      // ... and to the rule's own subset (its comment, which the first test ties to Google's): a latin / latin-ext swap fails.
      if (r.family === 'Inter') {
        assert.equal(rel, `@fontsource/inter/5.3.0/files/inter-${r.subset}-${r.weight}-normal.woff2`, `${r.subset} ${r.weight}`);
      } else {
        assert.equal(r.subset, 'latin');
        assert.equal(rel, '@fontsource/share-tech-mono/5.3.0/files/share-tech-mono-latin-400-normal.woff2');
      }
    }
    // Every vendored woff2 is behind a rule: nothing unused ships.
    const woff2 = manifest.files.filter((f) => f.path.endsWith('.woff2')).map((f) => f.path).sort();
    assert.deepEqual([...seen].sort(), woff2);
  });

  test('has no url() to another origin and no @import', () => {
    const css = stripComments(fs.readFileSync(FONTS_CSS, 'utf8'));
    assert.ok(!/https?:|\/\/|@import/.test(css));
  });
});
