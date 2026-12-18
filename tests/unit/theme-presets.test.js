// tests/unit/theme-presets.test.js (v1.3.3, item 7): src/theme/presets.js, the ten preset themes. Their source of truth is read, never copied:
// classic's PRESET_THEMES (js/themeSystem.js, its array evaluated in a vm), F3's `mkT` rows and its `onCol` (proposals/ui-proposals-r2.html, the
// lines evaluated in a vm), and styles/tokens.css's two rules. A change to a value in presets.js that none of them backs fails here.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, test } from 'node:test';
import { PRESET_THEME_IDS, THEME_VARS } from '../../src/core/themeschema.js';
import { DEFAULT_DARK, DEFAULT_LIGHT, PRESETS, TEXT, aboutNudgeLines, presetById } from '../../src/theme/presets.js';
import { REPO_ROOT, classicPath } from '../helpers/paths.js';

const read = (...parts) => fs.readFileSync(path.join(REPO_ROOT, ...parts), 'utf8');

// classic's presets
const classicSource = fs.readFileSync(classicPath('js', 'themeSystem.js'), 'utf8');
const classicStart = classicSource.indexOf('const PRESET_THEMES = [') + 'const PRESET_THEMES = '.length;
const classicEnd = classicSource.indexOf('\n];', classicStart) + 3;
// (JSON round trips turn the vm's objects into this realm's, which deepStrictEqual needs)
const fromVm = (value) => JSON.parse(JSON.stringify(value));
const classic = fromVm(vm.runInNewContext(classicSource.slice(classicStart, classicEnd)));

// F3's presets and its button text rule
const proposal = read('proposals', 'ui-proposals-r2.html');
const f3Start = proposal.indexOf("const VARS=['--bg'");
const f3End = proposal.indexOf('\n];', proposal.indexOf('const PRESETS=[')) + 3;
const helpers = ['const rgbOf=', 'const isLight=', 'const relL=', 'const contrast=', 'const onCol='].map((head) => {
  const from = proposal.indexOf(head);
  assert.ok(from >= 0, head);
  return proposal.slice(from, proposal.indexOf('\n', from));
});
const f3vm = vm.runInNewContext(`${proposal.slice(f3Start, f3End)}\n${helpers.join('\n')}\n({ PRESETS, onCol, isLight })`);
const f3 = { PRESETS: fromVm(f3vm.PRESETS), onCol: f3vm.onCol, isLight: f3vm.isLight };

// tokens.css's two rules
function rule(css, selector) {
  const from = css.indexOf(`${selector} {`);
  assert.ok(from >= 0, selector);
  const body = css.slice(from, css.indexOf('}', from));
  return Object.fromEntries([...body.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}
const tokens = read('styles', 'tokens.css');
const dark = rule(tokens, ':root');
const light = { ...dark, ...rule(tokens, ':root[data-theme="light"]') };

const lines = read('src', 'ABOUT.md').split('\n');

describe('the ten presets against their sources', () => {
  test('ids and order are PRESET_THEME_IDS, classic\'s and F3\'s', () => {
    assert.deepEqual(PRESETS.map((p) => p.id), [...PRESET_THEME_IDS]);
    assert.deepEqual(classic.map((p) => p.id), [...PRESET_THEME_IDS]);
    assert.deepEqual(f3.PRESETS.map((p) => p.id), [...PRESET_THEME_IDS]);
  });

  test("name, description and particles are classic's PRESET_THEMES", () => {
    PRESETS.forEach((p, i) => {
      assert.equal(p.name, classic[i].name, p.id);
      assert.equal(p.description, classic[i].description, p.id);
      assert.deepEqual({ ...p.particles }, classic[i].particles, p.id);
    });
  });

  test("vars are F3's mkT rows and classic's with the nudges applied; each nudge's from is classic's value", () => {
    PRESETS.forEach((p, i) => {
      assert.deepEqual({ ...p.vars }, f3.PRESETS[i].v, `${p.id}: F3`);
      assert.deepEqual(Object.keys(p.vars), [...THEME_VARS], `${p.id}: the order of THEME_VARS`);
      const expected = { ...classic[i].vars };
      for (const n of p.nudges) {
        assert.equal(expected[n.name], n.from, `${p.id}: ${n.name} from`);
        expected[n.name] = n.to;
      }
      assert.deepEqual({ ...p.vars }, expected, `${p.id}: classic with nudges`);
      assert.deepEqual(p.nudges.map((n) => [n.name, n.from, n.to]), f3.PRESETS[i].adj, `${p.id}: F3's adj list and order`);
    });
  });

  test("mode follows classic's isLightColor of --bg: light for soft-light and arctic-frost only", () => {
    for (const p of PRESETS) assert.equal(p.mode, f3.isLight(p.vars['--bg']) ? 'light' : 'dark', p.id);
    assert.deepEqual(PRESETS.filter((p) => p.mode === 'light').map((p) => p.id), ['soft-light', 'arctic-frost']);
  });

  test("onPrimary and onPrimary500 are F3's onCol, and the brief's table", () => {
    for (const p of PRESETS) {
      assert.equal(p.onPrimary, f3.onCol(p.vars['--primary']), `${p.id} onPrimary`);
      assert.equal(p.onPrimary500, f3.onCol(p.vars['--primary-500']), `${p.id} onPrimary500`);
    }
    const table = {
      midnight: ['white', 'white'], 'soft-light': ['white', 'white'], 'coffee-house': ['white', 'white'],
      'rose-garden': ['white', 'black'], 'arctic-frost': ['white', 'black'],
      'solar-warm': ['black', 'black'], 'ocean-depths': ['black', 'black'], 'forest-night': ['black', 'black'],
      cyberpunk: ['black', 'black'], 'high-contrast': ['black', 'black'],
    };
    for (const p of PRESETS) assert.deepEqual([p.onPrimary, p.onPrimary500], table[p.id].map((k) => TEXT[k]), p.id);
  });

  test("tokens: --danger #fca5a5 for solar-warm and high-contrast only, nothing else for the rest", () => {
    for (const p of PRESETS) {
      const lighter = p.id === 'solar-warm' || p.id === 'high-contrast';
      assert.deepEqual({ ...p.tokens }, lighter ? { '--danger': '#fca5a5' } : {}, p.id);
    }
  });

  test("Midnight's and Soft Light's vars, button text and defaults are tokens.css's two rules", () => {
    const [midnight, soft] = [presetById('midnight'), presetById('soft-light')];
    for (const [preset, tk] of [[midnight, dark], [soft, light]]) {
      for (const name of THEME_VARS) assert.equal(preset.vars[name], tk[name], `${preset.id} ${name}`);
      assert.equal(preset.onPrimary, tk['--on-primary'] ?? dark['--on-primary'], `${preset.id} --on-primary`);
      assert.equal(preset.onPrimary500, tk['--on-primary-500'] ?? dark['--on-primary-500'], `${preset.id} --on-primary-500`);
    }
    assert.equal(DEFAULT_DARK, 'midnight');
    assert.equal(DEFAULT_LIGHT, 'soft-light');
  });

  test('every entry is frozen part by part, and the exported list too', () => {
    assert.ok(Object.isFrozen(PRESETS));
    for (const p of PRESETS) {
      for (const part of [p, p.vars, p.tokens, p.particles, p.nudges, ...p.nudges]) assert.ok(Object.isFrozen(part), p.id);
    }
    assert.throws(() => { 'use strict'; PRESETS[0].vars['--bg'] = 'x'; }, TypeError);
  });

  test('presetById is an own-property lookup: ids give their preset, anything else undefined', () => {
    for (const p of PRESETS) assert.equal(presetById(p.id), p);
    for (const bad of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'nope', '', 'Midnight', null, undefined, 7, {}]) {
      assert.equal(presetById(bad), undefined, String(bad));
    }
  });
});

describe('aboutNudgeLines and src/ABOUT.md', () => {
  const nudgeLines = aboutNudgeLines(PRESETS);

  test("the generated lines are the brief's: one per preset with nudges, the button line and the danger line", () => {
    assert.equal(nudgeLines.length, 10);
    assert.equal(nudgeLines[0], '- **Midnight** `--muted`: `#8892a6` → `#9aa4b8`');
    assert.equal(nudgeLines[1], '- **Soft Light** `--muted`: `#6b7280` → `#565d6b`; `--link`: `#2563eb` → `#2460e4`; `--accent`: `#10b981` → `#047857`');
    assert.equal(nudgeLines[8], '- Buttons use black text where white text is below 4.5:1: Solar Warm (rest + hover); Ocean Depths (rest + hover); Forest Night (rest + hover); Rose Garden (hover); Cyberpunk (rest + hover); Arctic Frost (hover); High Contrast (rest + hover).');
    assert.equal(nudgeLines[9], '- The color of delete and other destructive actions is lighter in Solar Warm and High Contrast: `#f87171` → `#fca5a5`.');
  });

  test('src/ABOUT.md holds them as one block, in order, under "Preset theme adjustments"', () => {
    const at = lines.indexOf(nudgeLines[0]);
    assert.ok(at > 0, 'the first line is in src/ABOUT.md');
    assert.deepEqual(lines.slice(at, at + nudgeLines.length), nudgeLines);
    assert.equal(lines[at - 2], '## Preset theme adjustments');
  });

  test('planted: a changed nudge, a swapped onPrimary and a dropped --danger token change the lines (so the file would fail)', () => {
    const edit = (fn) => aboutNudgeLines(PRESETS.map((p) => fn({ ...p, nudges: p.nudges.map((n) => ({ ...n })), tokens: { ...p.tokens } })));
    assert.notDeepEqual(edit((p) => { if (p.id === 'midnight') p.nudges[0].to = '#9aa4b9'; return p; }), nudgeLines);
    assert.notDeepEqual(edit((p) => { if (p.id === 'midnight') p.onPrimary = TEXT.black; return p; }), nudgeLines);
    assert.notDeepEqual(edit((p) => { if (p.id === 'solar-warm') p.tokens = {}; return p; }), nudgeLines);
    assert.deepEqual(edit((p) => p), nudgeLines);
  });
});
