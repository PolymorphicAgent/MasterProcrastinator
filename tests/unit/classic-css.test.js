// v1.1.4: pins of classic's stylesheets that a browser can't show. O4: the description's scrollbar uses only theme
// variables. B28: one rule colours `.desc a` and `.desc a:visited` with `var(--link)` (getComputedStyle reports a visited
// link with its unvisited colour in every engine, and visiting a link would load another origin, which the guard fails on,
// so the E2E checks the unvisited colour and this test pins the visited half).
// v1.8.3 (B40): the same pin for the links of About and the version notes (`.markdown-body a`), whose visited half a browser can't show either.
// Since v1.3.0 the rules run over every classic folder (CLASSIC_DIRS: the root and the snapshot v1/).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { CLASSIC_DIRS, classicPathIn } from '../helpers/paths.js';

/** The rules of a stylesheet, as { selectors: [..], body, declarations: Map }, rules inside an @media block included. */
function rulesOf(source) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m; (m = re.exec(source));) {
    const selectors = m[1].split(',').map((s) => s.replace(/@media[^{]*$/, '').trim()).filter(Boolean);
    const declarations = new Map();
    for (const d of m[2].split(';')) {
      const i = d.indexOf(':');
      if (i > 0) declarations.set(d.slice(0, i).trim(), d.slice(i + 1).trim());
    }
    out.push({ selectors, body: m[2], declarations });
  }
  return out;
}

for (const dir of CLASSIC_DIRS) {
  const read = (name) => fs.readFileSync(classicPathIn(dir, 'css', name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''); // without its comments

  describe(`classic in ${dir}: O4: the description textarea`, () => {
    const rules = rulesOf(read('form-grid.css')).filter((r) => r.selectors.some((s) => /^#descInput(::|$)/.test(s)));

    test('has a thin scrollbar in --primary on --surface-2, and the same ::-webkit-scrollbar rules as .presets-grid', () => {
      const plain = rules.find((r) => r.selectors.includes('#descInput'));
      assert.ok(plain, 'no #descInput rule');
      assert.equal(plain.declarations.get('scrollbar-width'), 'thin');
      assert.equal(plain.declarations.get('scrollbar-color'), 'var(--primary) var(--surface-2)');
      for (const part of ['#descInput::-webkit-scrollbar', '#descInput::-webkit-scrollbar-track', '#descInput::-webkit-scrollbar-thumb']) {
        assert.ok(rules.some((r) => r.selectors.includes(part)), `no ${part} rule`);
      }
    });

    test('uses only theme variables: no hex, color function or color keyword', () => {
      assert.ok(rules.length >= 4);
      for (const { selectors, body } of rules) {
        assert.doesNotMatch(body, /#[0-9a-fA-F]{3,8}\b/, `${selectors} has a hex color`);
        assert.doesNotMatch(body, /\b(rgb|rgba|hsl|hsla|hwb|lab|lch|oklch)\(/, `${selectors} has a color function`);
        assert.doesNotMatch(body, /\b(red|blue|green|black|white|gray|grey|orange|yellow|purple|pink|cyan|magenta)\b/i, `${selectors} has a color keyword`);
      }
    });
  });

  describe(`classic in ${dir}: B40: a link in About and in the version notes`, () => {
    const rules = rulesOf(read('readmeModal.css'));
    const only = (a, b) => {
      const found = rules.filter((r) => r.selectors.includes(a) && r.selectors.includes(b));
      assert.equal(found.length, 1, `exactly one rule has both ${a} and ${b}`);
      return found[0].declarations;
    };

    test('one rule colours .markdown-body a and a:visited with var(--text), underlined with var(--link)', () => {
      const d = only('.markdown-body a', '.markdown-body a:visited');
      assert.equal(d.get('color'), 'var(--text)');
      assert.equal(d.get('text-decoration'), 'underline');
      assert.equal(d.get('text-decoration-color'), 'var(--link)');
      assert.equal(d.get('text-underline-offset'), '2px');
    });

    test('the underline is 2 px on hover and on a keyboard focus', () => {
      assert.equal(only('.markdown-body a:hover', '.markdown-body a:focus-visible').get('text-decoration-thickness'), '2px');
    });
  });

  describe(`classic in ${dir}: B28: a link in a description`, () => {
    test('one rule colours .desc a and .desc a:visited with var(--link)', () => {
      const rules = rulesOf(read('todo.css')).filter((r) => r.selectors.includes('.desc a') && r.selectors.includes('.desc a:visited'));
      assert.equal(rules.length, 1, 'exactly one rule has both selectors');
      assert.equal(rules[0].declarations.get('color'), 'var(--link)');
    });

    test('no other rule colours a description link with something else', () => {
      for (const name of ['todo.css', 'styles.css', 'themeSystem.css', 'dialog.css', 'form-grid.css']) {
        for (const r of rulesOf(read(name))) {
          if (r.selectors.includes('.desc a') && r.selectors.includes('.desc a:visited')) continue;
          for (const s of r.selectors) {
            if (/\.desc\s+a\b/.test(s) && r.declarations.has('color')) assert.fail(`${name}: ${s} sets a color`);
          }
        }
      }
    });
  });
}
