// The frozen-format test of classic's settings writers (roadmap §4.12; v1.1.4, items 10 and 12 to 13). Classic writes the shared
// settings keys only through the settings write (`writeSetting` in js/utils.js) and only from the handlers the brief names; each
// key gets only the values its frozen format allows. The scan reads the code of js/ with its comments blanked (tests/helpers/js-code.js).
// Since v1.3.0 the rules run over every classic folder (CLASSIC_DIRS: the root and the snapshot v1/); the scanner's own test runs once.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { stripComments } from '../helpers/js-code.js';
import { loadStore } from '../helpers/store-vm.js';
import { CLASSIC_DIRS, classicPathIn } from '../helpers/paths.js';

/** The code of every file of js/ in classic's folder `dir` (comments blanked), by file name. */
function sourcesOf(dir) {
  const jsDir = path.dirname(classicPathIn(dir, 'js', 'store.js'));
  return Object.fromEntries(fs.readdirSync(jsDir).filter((f) => f.endsWith('.js')).map((f) => [f, stripComments(fs.readFileSync(path.join(jsDir, f), 'utf8'))]));
}

/** Every use of the key as a string literal in `code`: [{ file, kind: 'write' | 'read' | 'other', value, text }]. */
export function usesOf(key, code, file = 'x.js') {
  const out = [];
  const re = new RegExp(`(['"])${key.replace(/\./g, '\\.')}\\1`, 'g');
  for (let m; (m = re.exec(code));) {
    const before = code.slice(Math.max(0, m.index - 40), m.index);
    const after = code.slice(m.index + m[0].length);
    if (/writeSetting\s*\(\s*$/.test(before)) {
      const value = /^\s*,\s*([^;\n]*?)\)\s*[;)\n,]/.exec(after)?.[1] ?? '?';
      out.push({ file, kind: 'write', value: value.trim(), text: m[0] });
    } else if (/getItem\s*\(\s*$/.test(before)) out.push({ file, kind: 'read', text: m[0] });
    else out.push({ file, kind: 'other', text: before.trim().slice(-30) + m[0] });
  }
  return out;
}

describe('the scanner of the settings writes can fail', () => {
  test('the scanner can fail: a direct setItem, a wrong value and a write from another file are found', () => {
    assert.equal(usesOf('mp.classic', "localStorage.setItem('mp.classic', '1');").filter((u) => u.kind === 'other').length, 1);
    assert.equal(usesOf('mp.classic', "localStorage.removeItem(\"mp.classic\");").filter((u) => u.kind === 'other').length, 1);
    assert.deepEqual(usesOf('mp.classic', "writeSetting('mp.classic', 'true');", 'a.js').map((u) => u.value), ["'true'"]);
    assert.deepEqual(usesOf('mp.classic', "writeSetting('mp.classic', null);").map((u) => u.value), ['null']);
    assert.deepEqual(usesOf('mp.classic', "const v = localStorage.getItem('mp.classic');").map((u) => u.kind), ['read']);
    assert.equal(usesOf('mp.classic', stripComments("// writeSetting('mp.classic', '1')\n/* getItem('mp.classic') */")).length, 0);
  });
});

for (const dir of CLASSIC_DIRS) {
  const sources = sourcesOf(dir);
  const all = (key) => Object.entries(sources).flatMap(([file, code]) => usesOf(key, code, file));

  describe(`classic in ${dir}: mp.classic (A12): the version choice`, () => {
    test('it is written only through the settings write, from js/triggers.js, and only as \'1\' or a removal', () => {
      const uses = all('mp.classic');
      assert.deepEqual(uses.filter((u) => u.kind === 'other'), [], 'no write that bypasses writeSetting, no other use');
      const writes = uses.filter((u) => u.kind === 'write');
      // three writes since the switch-over (v1.3.9): "Stay on 1.1" ('1'), "Open the new version" (null) and the two "Try the new version" links' one click handler (null)
      assert.deepEqual(writes.map((u) => u.file), ['triggers.js', 'triggers.js', 'triggers.js']);
      assert.deepEqual(writes.map((u) => u.value).sort(), ["'1'", 'null', 'null']);
      assert.ok(uses.some((u) => u.kind === 'read' && u.file === 'triggers.js'), 'Settings reads it when it opens');
    });
  });

  // v1.8.2 (A12, D26; roadmap section 4.12): classic's whole part in the reminders is one read of one field, for the line under the version choice.
  describe(`classic in ${dir}: the reminders (v1.8.2): one field read, nothing written, nothing sent`, () => {
    const page = () => fs.readFileSync(classicPathIn(dir, 'index.html'), 'utf8');

    test('mp.reminders is used once, read by js/triggers.js, and never written', () => {
      assert.deepEqual(all('mp.reminders').map((u) => [u.file, u.kind]), [['triggers.js', 'read']]);
      for (const [file, code] of Object.entries(sources)) assert.equal(code.split('mp.reminders').length - 1, file === 'triggers.js' ? 1 : 0, file);
      assert.match(sources['triggers.js'], /try \{ enabled = JSON\.parse\(localStorage\.getItem\('mp\.reminders'\)\)\?\.enabled === true; \} catch/);
    });

    test('neither the script nor the page names the device key or a reminder route', () => {
      for (const [file, text] of [...Object.entries(sources), ['index.html', page()]]) {
        assert.doesNotMatch(text, /mp\.reminders\.device|remindersDevice/, `${file}: the device key`);
        assert.doesNotMatch(text, /api\/reminders|Authorization/, `${file}: a request of the reminders`);
      }
    });

    test('the line is a hidden paragraph with the roadmap\'s sentence and a link that keeps the choice: no try-new, label or hint', () => {
      const line = /<p id="classicReminders"([^>]*)>([\s\S]*?)<\/p>/.exec(page());
      assert.ok(line, 'the paragraph');
      assert.equal(line[1], ' class="reminders-line" hidden');
      assert.equal(line[2], 'Reminders are set up in the new version, and they don\'t update while you stay on 1.1. Unless they\'re paused, they keep firing on their '
        + 'last schedule. To pause, resume or turn them off, open the new version and go to Settings › Notifications. <a href="../?v2">Open the new version without changing this choice</a>');
      // under the choice's own link, inside the fieldset
      assert.match(page(), /<a id="classicTryNew"[^\n]*\n\s*<p id="classicReminders"[^\n]*\n\s*<\/fieldset>/);
      assert.doesNotMatch(sources['triggers.js'], /classicReminders[\s\S]{0,80}chooseNewVersion/, 'the link is never wired to the handler that clears the choice');
    });

    test('its CSS rule has no display, so the hidden attribute hides it, and it wraps', () => {
      const css = fs.readFileSync(classicPathIn(dir, 'css', 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      const rules = [...css.matchAll(/([^{}]*\.reminders-line[^{}]*)\{([^}]*)\}/g)];
      assert.ok(rules.length >= 1, 'a rule');
      for (const [, selector, body] of rules) assert.doesNotMatch(body, /(^|;)\s*display\s*:|white-space\s*:\s*nowrap/, selector.trim());
    });
  });

  describe(`classic in ${dir}: the settings write`, () => {
    test('writeSetting is the only function of js/ that sets or removes a settings key, and it catches', () => {
      const code = sources['utils.js'];
      const body = /function writeSetting\([^)]*\)\s*\{([\s\S]*?)\n\}/.exec(code)?.[1] ?? '';
      assert.match(body, /try\s*\{[\s\S]*localStorage\.removeItem\(key\)[\s\S]*localStorage\.setItem\(key, String\(value\)\)[\s\S]*\}\s*catch/);
      assert.match(body, /return true/);
      assert.match(body, /return false/);
      assert.doesNotMatch(body, /console\./, 'a failed write logs nothing');
      // no other file writes a key that starts with hw.sort, hw.particles or mp. directly
      for (const [file, text] of Object.entries(sources)) {
        for (const m of text.matchAll(/localStorage\.(?:setItem|removeItem)\(\s*(['"])(hw\.sort|hw\.particles\w*|mp\.\w+)\1/g)) {
          assert.fail(`${file} writes ${m[2]} directly`);
        }
      }
    });
  });

  describe(`classic in ${dir}: hw.particlesCount and hw.particlesMax (B14)`, () => {
    const settings = (rawCount, rawMax) => {
      const s = loadStore({ dir });
      return s.plain(s.run(`particleSettingsOf(${JSON.stringify(rawCount)}, ${JSON.stringify(rawMax)})`));
    };

    test('particleSettingsOf gives §4.5\'s values for absent, empty, text, a suffix, a fraction, a negative, zero, a big value, Max below the count and the cap', () => {
      assert.deepEqual(settings(null, null), { count: 5000, max: 10000 }); // absent
      assert.deepEqual(settings('', ''), { count: 5000, max: 10000 });
      assert.deepEqual(settings('abc', 'abc'), { count: 5000, max: 10000 });
      assert.deepEqual(settings('12abc', null), { count: 5000, max: 10000 }); // not a decimal integer string: the default, not parseInt's 12
      assert.deepEqual(settings('2.7', null), { count: 5000, max: 10000 });
      assert.deepEqual(settings('-5', null), { count: 5000, max: 10000 });
      assert.deepEqual(settings(' 7', null), { count: 5000, max: 10000 });
      assert.deepEqual(settings('1e3', null), { count: 5000, max: 10000 });
      assert.deepEqual(settings('0', null), { count: 0, max: 10000 }); // 0 is a count (`|| 3500` made it the default)
      assert.deepEqual(settings('007', null), { count: 7, max: 10000 });
      assert.deepEqual(settings('20000', null), { count: 20000, max: 20000 }); // Max: the larger of 10,000 and the count
      assert.deepEqual(settings('9999', null), { count: 9999, max: 10000 });
      assert.deepEqual(settings('900', '400'), { count: 400, max: 400 }); // Max below the count: the count is clamped
      assert.deepEqual(settings('300', '400'), { count: 300, max: 400 });
      assert.deepEqual(settings(null, '300'), { count: 300, max: 300 }); // the default count 5,000 is clamped to a Max below it
      assert.deepEqual(settings(null, '0'), { count: 0, max: 0 });
      assert.deepEqual(settings('5000', '-1'), { count: 5000, max: 10000 }); // a Max that isn't one reads as absent
      assert.deepEqual(settings('1000000', null), { count: 1000000, max: 1000000 });
      assert.deepEqual(settings('1000001', null), { count: 1000000, max: 1000000 }); // above the cap: both are capped
      assert.deepEqual(settings('99999999999999999999', null), { count: 1000000, max: 1000000 });
      assert.deepEqual(settings('5000', '99999999999'), { count: 5000, max: 1000000 });
      assert.deepEqual(settings('2000000', '3000000'), { count: 1000000, max: 1000000 });
    });

    test('it reads no storage and writes none: the same values from the same strings, and no write in the log', () => {
      const s = loadStore({ local: { 'hw.particlesCount': '123', 'hw.particlesMax': '456' }, dir });
      assert.deepEqual(s.plain(s.run("particleSettingsOf(null, null)")), { count: 5000, max: 10000 }); // it takes the strings it is given only
      assert.deepEqual(s.log, []);
    });

    test('the two keys are written only through the settings write, from js/particles.js, and read only by js/utils.js\'s load', () => {
      for (const key of ['hw.particlesCount', 'hw.particlesMax']) {
        const uses = all(key);
        assert.deepEqual(uses.filter((u) => u.kind === 'other'), [], `${key}: no write that bypasses writeSetting`);
        assert.ok(uses.filter((u) => u.kind === 'write').every((u) => u.file === 'particles.js'), `${key} is written from js/particles.js only`);
        assert.deepEqual(uses.filter((u) => u.kind === 'read').map((u) => u.file), ['utils.js'], `${key} is read by the load only`);
      }
      // hw.particlesMax: one handler, writing the clamped Max; hw.particlesCount: setParticleCount (every count change and Reset) and the Max handler's clamp
      assert.deepEqual(all('hw.particlesMax').filter((u) => u.kind === 'write').map((u) => u.value), ['max']);
      assert.deepEqual(all('hw.particlesCount').filter((u) => u.kind === 'write').map((u) => u.value).sort(), ['max', 'next']);
    });

    test('the load calls particleSettingsOf and no code parses the stored count with parseInt or `|| 3500`', () => {
      assert.match(sources['utils.js'], /particleSettingsOf\(localStorage\.getItem\('hw\.particlesCount'\), localStorage\.getItem\('hw\.particlesMax'\)\)/);
      for (const [file, code] of Object.entries(sources)) {
        assert.doesNotMatch(code, /parseInt\([^)]*particles/, `${file}: no parseInt of the particle keys`);
        assert.doesNotMatch(code, /\b3500\b/, `${file}: the old default is gone`);
      }
      assert.match(sources['globals.js'], /particlesCount: 5000,/);
      assert.match(sources['globals.js'], /particlesMax: 10000,/);
      assert.doesNotMatch(sources['globals.js'], /localStorage\.getItem\(["']hw\.particles/, 'globals.js reads no particle key: it runs before js/store.js');
    });

    test('the markup: the count has min 0, step 1 and max, Max has min 0, step 1 and max 1,000,000, and no 3500 is left', () => {
      const html = fs.readFileSync(classicPathIn(dir, 'index.html'), 'utf8');
      assert.match(html, /<input type="number" id="particleCount" min="0" step="1" max="10000" value="5000">/);
      assert.match(html, /<input type="number" id="particleMax" min="0" step="1" max="1000000" value="10000">/);
      assert.doesNotMatch(html, /3500/);
    });
  });
}
