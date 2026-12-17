// v1.1.2 (brief item 14): the notice and the loading state keep the feel of classic: theme variables only, no hard-coded colors, and
// one notice element in index.html whose buttons get no inline handler. R2: the same for the Put back question's dialog
// (#putBackDialog): the item dialog's look, theme variables only, classic's own button classes, buttons that wire with addEventListener.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { CLASSIC_DIRS, classicPathIn } from '../helpers/paths.js';

/** The declaration blocks of the rules whose selector mentions `.notice` or `body.loading`. */
function rulesFor(source, pattern) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m; (m = re.exec(source));) {
    if (pattern.test(m[1])) out.push({ selector: m[1].trim(), body: m[2] });
  }
  return out;
}

// Since v1.3.0 the rules run over every classic folder (CLASSIC_DIRS: the root and the snapshot v1/).
for (const dir of CLASSIC_DIRS) {
  const css = fs.readFileSync(classicPathIn(dir, 'css', 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''); // without its comments
  const html = fs.readFileSync(classicPathIn(dir, 'index.html'), 'utf8');

  describe(`classic in ${dir}: the notice and the loading state`, () => {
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

  describe(`classic in ${dir}: the Put back dialog (R2)`, () => {
    const dialogCss = fs.readFileSync(classicPathIn(dir, 'css', 'dialog.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = rulesFor(dialogCss, /putBack|\.dialog-text/);
    const dialogHtml = html.match(/<dialog id="putBackDialog"[\s\S]*?<\/dialog>/)[0];

    test('it has rules, and they hard-code no color (the dialog gets its colors from the theme variables of the shared `dialog` rule)', () => {
      assert.ok(rules.some((r) => /#putBackDialog/.test(r.selector)));
      for (const { selector, body } of rules) {
        assert.doesNotMatch(body, /#[0-9a-fA-F]{3,8}\b/, `${selector} has a hex color`);
        assert.doesNotMatch(body, /\b(rgb|rgba|hsl|hsla|hwb|lab|lch|oklch)\(/, `${selector} has a color function`);
        assert.doesNotMatch(body, /(color|background|border[a-z-]*|outline|box-shadow)\s*:[^;]*\b(red|blue|green|black|white|gray|grey|orange|yellow|purple|pink|cyan|magenta)\b/i, `${selector} has a color keyword`);
      }
    });

    test('it has the look of the item dialog: the shared `dialog` rule on the theme variables, and the dialog-header and dialog-actions classes', () => {
      const shared = rulesFor(dialogCss, /^\s*dialog\s*$/).map((r) => r.body).join('\n');
      for (const v of ['--surface', '--text', '--border', '--card-shadow']) assert.ok(shared.includes('var(' + v + ')'), `dialog uses ${v}`);
      assert.match(dialogHtml, /<header class="dialog-header">/);
      assert.match(dialogHtml, /<menu class="dialog-actions">/);
    });

    test('index.html has exactly one, with two type="button" buttons (a primary Put back and a secondary Keep), no form and no inline handler', () => {
      assert.equal((html.match(/id="putBackDialog"/g) || []).length, 1);
      assert.doesNotMatch(dialogHtml, /\son\w+=/i);
      assert.doesNotMatch(dialogHtml, /<form/i);
      const buttons = [...dialogHtml.matchAll(/<button\b[^>]*>[^<]*<\/button>/g)].map((m) => m[0]);
      assert.equal(buttons.length, 2);
      for (const b of buttons) assert.match(b, /type="button"/);
      assert.ok(buttons.some((b) => /class="primary-btn"/.test(b) && />Put back</.test(b)));
      assert.ok(buttons.some((b) => /class="secondary-btn"/.test(b) && />Keep the other tab's list</.test(b)));
    });

    test('app.js wires the buttons with addEventListener, prevents Esc from answering, and opens the dialog again if it closes unanswered', () => {
      const app = fs.readFileSync(classicPathIn(dir, 'js', 'app.js'), 'utf8');
      const wiring = app.slice(app.indexOf('const putBackDialog'), app.indexOf('// The dialog has closed (Save, Cancel'));
      assert.match(wiring, /getElementById\('putBackPutBtn'\)\.addEventListener\('click'/);
      assert.match(wiring, /getElementById\('putBackKeepBtn'\)\.addEventListener\('click'/);
      assert.match(wiring, /addEventListener\('cancel', \(e\) => e\.preventDefault\(\)\)/);
      assert.match(wiring, /addEventListener\('close'[\s\S]*showModal\(\)/);
      assert.doesNotMatch(wiring, /\bconfirm\(/);
    });
  });

  describe(`classic in ${dir}: index.html`, () => {
    test('has exactly one notice element, at the top of the main area, and it has no inline handler', () => {
      assert.equal((html.match(/id="notice"/g) || []).length, 1);
      const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
      const firstTag = main.replace(/^<main[^>]*>\s*(<!--[\s\S]*?-->\s*)*/, '');
      assert.match(firstTag, /^<div id="notice"/);
      assert.doesNotMatch(html.match(/<div id="notice"[^>]*>/)[0], /\son\w+=/i);
    });

    test('the notice\'s buttons are built by utils.js with addEventListener, not with an inline attribute', () => {
      const utils = fs.readFileSync(classicPathIn(dir, 'js', 'utils.js'), 'utf8');
      const render = utils.slice(utils.indexOf('function renderNotice'), utils.indexOf('function exportRawData'));
      assert.match(render, /addEventListener\('click'/);
      assert.doesNotMatch(render, /onclick|setAttribute\(\s*['"]on|innerHTML/);
    });
  });
}
