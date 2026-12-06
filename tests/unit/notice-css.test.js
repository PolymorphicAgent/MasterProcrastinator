// v1.1.2 (brief item 14): the notice and the loading state keep the feel of classic: theme variables only, no hard-coded colors, and
// one notice element in index.html whose buttons get no inline handler.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { classicPath } from '../helpers/paths.js';

const css = fs.readFileSync(classicPath('css', 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''); // without its comments
const html = fs.readFileSync(classicPath('index.html'), 'utf8');

/** The declaration blocks of the rules whose selector mentions `.notice` or `body.loading`. */
function rulesFor(source, pattern) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m; (m = re.exec(source));) {
    if (pattern.test(m[1])) out.push({ selector: m[1].trim(), body: m[2] });
  }
  return out;
}

describe('the notice and the loading state', () => {
  const rules = rulesFor(css, /\.notice|body\.loading|body\.busy/);

  test('there are rules for them', () => {
    assert.ok(rules.some((r) => /\.notice\b/.test(r.selector)));
    assert.ok(rules.some((r) => /body\.loading/.test(r.selector)));
  });

  test('they hard-code no color: no hex, rgb(), hsl() or color keyword, only theme variables', () => {
    for (const { selector, body } of rules) {
      assert.doesNotMatch(body, /#[0-9a-fA-F]{3,8}\b/, `${selector} has a hex color`);
      assert.doesNotMatch(body, /\b(rgb|rgba|hsl|hsla|hwb|lab|lch|oklch)\(/, `${selector} has a color function`);
      assert.doesNotMatch(body, /(color|background|border[a-z-]*|outline|box-shadow)\s*:[^;]*\b(red|blue|green|black|white|gray|grey|orange|yellow|purple|pink|cyan|magenta)\b/i, `${selector} has a color keyword`);
    }
  });

  test('the notice panel is built from the theme variables --surface-2, --text, --border, --accent and --card-shadow', () => {
    const body = rules.filter((r) => /^\.notice$/.test(r.selector)).map((r) => r.body).join('\n');
    for (const v of ['--surface-2', '--text', '--border', '--accent', '--card-shadow']) assert.ok(body.includes('var(' + v + ')'), `.notice uses ${v}`);
  });
});

describe('index.html', () => {
  test('has exactly one notice element, at the top of the main area, and it has no inline handler', () => {
    assert.equal((html.match(/id="notice"/g) || []).length, 1);
    const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
    const firstTag = main.replace(/^<main[^>]*>\s*(<!--[\s\S]*?-->\s*)*/, '');
    assert.match(firstTag, /^<div id="notice"/);
    assert.doesNotMatch(html.match(/<div id="notice"[^>]*>/)[0], /\son\w+=/i);
  });

  test('the notice\'s buttons are built by utils.js with addEventListener, not with an inline attribute', () => {
    const utils = fs.readFileSync(classicPath('js', 'utils.js'), 'utf8');
    const render = utils.slice(utils.indexOf('function renderNotice'), utils.indexOf('function exportRawData'));
    assert.match(render, /addEventListener\('click'/);
    assert.doesNotMatch(render, /onclick|setAttribute\(\s*['"]on|innerHTML/);
  });
});
