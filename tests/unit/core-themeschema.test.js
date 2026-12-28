// tests/unit/core-themeschema.test.js (v1.2.5, items 2 to 4): src/core/themeschema.js, the theme value validators of §4.7.
// THEME_VARS and PRESET_THEME_IDS follow classic's js/themeSystem.js (read here by a regex over its source, no execution).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import {
  PRESET_THEME_IDS, THEME_ID_MAX, THEME_VALUE_MAX, THEME_VARS, THEME_VAR_NAME_RE, cleanImportedTheme, isParticleValue,
  isThemeColor, isThemeShadow, isThemeValue, isThemeVarName, themeView,
} from '../../src/core/themeschema.js';
import { parseJSON } from '../../src/core/schema.js';
import { classicPath } from '../helpers/paths.js';

const classicSource = fs.readFileSync(classicPath('js', 'themeSystem.js'), 'utf8');
const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8'));
const hostile = fixture('v1-hostile-themes.json');
const v2themes = fixture('v2-themes.json');

/** The text between the first `open` and the `close` that follows it. */
function between(text, open, close) {
  const from = text.indexOf(open);
  assert.ok(from >= 0, `${open} found in classic's source`);
  const to = text.indexOf(close, from);
  assert.ok(to > from, `${close} found after it`);
  return text.slice(from, to);
}

const presetBlock = between(classicSource, 'const PRESET_THEMES = [', '\n];');
const presetColors = [...presetBlock.matchAll(/'(--[a-z0-9-]+)':\s*'([^']+)'/g)].map((m) => [m[1], m[2]]);

describe('names and limits', () => {
  test('THEME_VARS are the variables of classic DEFAULT_CSS_VARS, in its order', () => {
    const block = between(classicSource, 'const DEFAULT_CSS_VARS = {', '};');
    const names = [...block.matchAll(/'(--[a-z0-9-]+)':/g)].map((m) => m[1]);
    assert.equal(names.length, 11);
    assert.deepEqual([...THEME_VARS], names);
  });

  test('PRESET_THEME_IDS are the ids of classic PRESET_THEMES, in its order', () => {
    const ids = [...presetBlock.matchAll(/^ {8}id: '([^']+)'/gm)].map((m) => m[1]);
    assert.equal(ids.length, 10);
    assert.deepEqual([...PRESET_THEME_IDS], ids);
  });

  test('the exports are frozen and the limits are the brief\'s', () => {
    assert.equal(Object.isFrozen(THEME_VARS), true);
    assert.equal(Object.isFrozen(PRESET_THEME_IDS), true);
    assert.equal(THEME_VALUE_MAX, 64);
    assert.equal(THEME_ID_MAX, 200);
    assert.equal(THEME_VAR_NAME_RE.source, '^--[a-z0-9]+(?:-[a-z0-9]+)*$');
  });
});

describe('isThemeColor', () => {
  test('every color of every classic preset passes (and there are 110 of them)', () => {
    assert.equal(presetColors.length, 110);
    for (const [name, value] of presetColors) assert.equal(isThemeColor(value), true, `${name} ${value}`);
  });

  test('accepts hex, rgb, rgba, hsl and hsla in the grammar', () => {
    const ok = ['#abc', '#abcd', '#aabbcc', '#aabbcc44', '#ABCDEF', 'rgb(0, 0, 0)', 'rgba(0,0,0,0.35)', 'rgb(10%, 20%, 30%)',
      'rgb(255,255,255)', 'RGB(1.5, 2.5, 3.5)', 'rgb(  1 ,2,  3 )', 'rgba(1, 2, 3, 50%)', 'rgba(1, 2, 3, 1)', 'rgb(1, 2, 3, 0)',
      'hsl(120, 50%, 50%)', 'hsla(120deg, 50%, 50%, 50%)', 'HSL(360, 100%, 0%)', 'hsl(12.5deg, 5.5%, 99%)', 'hsla(0, 0%, 0%, 0.5)',
      'rgb(100%, 100%, 100%, 100%)'];
    for (const v of ok) assert.equal(isThemeColor(v), true, v);
  });

  test('refuses names, other syntaxes, out-of-range numbers, mixed units, nesting and non-strings', () => {
    const bad = ['white', 'transparent', 'currentcolor', 'rgb(256, 0, 0)', 'rgb(0 0 0)', 'rgb(10%, 0, 0)', 'rgb(101%, 0%, 0%)',
      '#ab', '#abcde', '#abcdefa', '#ggg', 'abc', '', ' #abc', '#abc ', '#abc\n', 'url(x)', 'URL (x)', 'image-set(x)',
      'expression(alert(1))', 'red;background:url(x)', 'rgb(0, 0, 0', 'rgb(-1, 0, 0)', 'rgb(1e2, 0, 0)', 'rgb(0, 0, 0, 2)',
      'rgb(0, 0, 0, 101%)', 'rgb(0, 0, 0, -1)', 'rgb(0, 0)', 'rgb(0, 0, 0, 0, 0)', 'hsl(120, 50, 50)', 'hsl(120, 101%, 50%)',
      'hsl(120, 50%, 101%)', 'hsl(120 50% 50%)', 'hsl(120rad, 50%, 50%)', 'rgb(var(--x), 0, 0)', 'calc(1)', 'var(--bg)',
      'rgb(calc(1), 0, 0)', 'hsl(-1, 50%, 50%)', 'rgb(+1, 0, 0)', 'rgb(.5, 0, 0)'];
    for (const v of bad) assert.equal(isThemeColor(v), false, JSON.stringify(v));
    for (const v of [5, null, undefined, {}, [], ['#abc'], true, { toString: () => '#abc' }]) assert.equal(isThemeColor(v), false);
  });

  test('64 characters at most', () => {
    const valid64 = `rgba(0, 0, 0, 0.${'0'.repeat(64 - 'rgba(0, 0, 0, 0.)'.length)})`;
    assert.equal(valid64.length, 64);
    assert.equal(isThemeColor(valid64), true);
    const valid65 = `rgba(0, 0, 0, 0.${'0'.repeat(65 - 'rgba(0, 0, 0, 0.)'.length)})`;
    assert.equal(valid65.length, 65);
    assert.equal(isThemeColor(valid65), false);
    assert.equal(isThemeColor('#' + 'a'.repeat(63)), false); // 64 hex-like characters, not a hex length
    assert.equal(isThemeColor('#' + 'a'.repeat(64)), false); // 65
  });

  test('every vars value of the hostile cssValues group fails; the markup group\'s name and description fail; its vars pass', () => {
    const values = Object.values(hostile.cssValues[0].vars);
    assert.equal(values.length, 7);
    for (const v of values) assert.equal(isThemeColor(v), false, JSON.stringify(v));
    for (const theme of hostile.markup) {
      assert.equal(isThemeColor(theme.name), false);
      assert.equal(isThemeColor(theme.description), false);
      for (const v of Object.values(theme.vars)) assert.equal(isThemeColor(v), true, v);
    }
  });

  test('is a boolean for hostile text, with no throw', () => {
    for (const v of ['rgb(' + '1,'.repeat(10000), '#' + '0'.repeat(100000), 'rgb(' + ' '.repeat(60) + '1', '\u0000', '‮']) {
      assert.equal(typeof isThemeColor(v), 'boolean');
    }
  });
});

describe('isThemeShadow', () => {
  test('classic\'s picker output (x, y in -20..20, blur 0..40, #rrggbb44) passes', () => {
    let n = 0;
    for (let x = -20; x <= 20; x++) {
      for (let y = -20; y <= 20; y++) {
        for (let blur = 0; blur <= 40; blur++) {
          const v = `${x}px ${y}px ${blur}px #11223344`;
          assert.equal(isThemeShadow(v), true, v);
          n++;
        }
      }
    }
    assert.equal(n, 41 * 41 * 41);
  });

  test('the shadows of the stylesheet, of v2-themes and with inset, a zero length and a spread pass', () => {
    const ok = ['0 10px 30px #00000059', '0 8px 24px rgba(0, 0, 0, 0.35)', 'inset 0 1px 2px #000', '0 0 0 #000', '1px 2px #000',
      '0px 4px 12px #00000044', '2px 2px 4px -1px #000', '0 0 5.5px 1.5px hsl(10, 20%, 30%)', '-3px -3px 0 #abc'];
    for (const v of ok) assert.equal(isThemeShadow(v), true, v);
    assert.equal(isThemeShadow(v2themes.local['hw.mp_custom_themes_v1'][1].shadow), true);
  });

  test('two shadows, a negative blur, em units, a missing color, a named color, url( and 65 characters fail', () => {
    const bad = ['0 8px 24px #000, 0 1px 2px #000', '0 8px -24px #000', '1em 2px 3px #000', '0 8px 24px', '0 8px', '0 8px 24px red',
      '0 8px 24px url(x)', 'url(x) 0 8px 24px #000', '0 8px 24px #000 url(x)', '0 8px 24px #000 inset', 'inset  0 8px 24px #000',
      '0  8px 24px #000', ' 0 8px 24px #000', '0 8px 24px #000 ', '0 8px 24px\n#000', '0 8px 24px #000000000', '0px', '',
      '0 URL(x) #000', 'image-set(x)', '1 2px 3px #000'];
    for (const v of bad) assert.equal(isThemeShadow(v), false, JSON.stringify(v));
    const long = `0 8px 24px rgba(0, 0, 0, 0.${'0'.repeat(65 - '0 8px 24px rgba(0, 0, 0, 0.)'.length)})`;
    assert.equal(long.length, 65);
    assert.equal(isThemeShadow(long), false);
    const exact = `0 8px 24px rgba(0, 0, 0, 0.${'0'.repeat(64 - '0 8px 24px rgba(0, 0, 0, 0.)'.length)})`;
    assert.equal(exact.length, 64);
    assert.equal(isThemeShadow(exact), true);
    for (const v of [5, null, undefined, {}, ['0 0 0 #000']]) assert.equal(isThemeShadow(v), false);
  });
});

describe('isThemeVarName and isThemeValue', () => {
  test('names are -- and lowercase words, at most 40 characters', () => {
    for (const n of ['--bg', '--surface-2', '--primary-500', '--future-var', '--a', '--' + 'a'.repeat(38)]) assert.equal(isThemeVarName(n), true, n);
    const bad = ['__proto__', 'constructor', 'border-top-width', 'not a name', '--A', '--', '--a--b', '--a-', '-a', '--a b', '',
      '--' + 'a'.repeat(39), '--bg;x', '--bg\n'];
    for (const n of bad) assert.equal(isThemeVarName(n), false, JSON.stringify(n));
    for (const n of [5, null, undefined, {}, ['--bg']]) assert.equal(isThemeVarName(n), false);
  });

  test('the propertyNames group of the hostile fixture: only --bg and the well-formed --extra are names', () => {
    const names = Object.keys(hostile.propertyNames[0].vars);
    assert.deepEqual(names.filter(isThemeVarName), ['--bg', '--extra']);
  });

  test('a known name takes a color only; an unknown well-formed name takes a color or a shadow', () => {
    assert.equal(isThemeValue('--bg', '#123456'), true);
    assert.equal(isThemeValue('--bg', '0 8px 24px #000'), false);
    assert.equal(isThemeValue('--card-shadow-x', '0 8px 24px #000'), true);
    assert.equal(isThemeValue('--future-var', '#123456'), true);
    assert.equal(isThemeValue('--future-var', '12px'), false);
    assert.equal(isThemeValue('--future-var', 'url(x)'), false);
    assert.equal(isThemeValue('border-top-width', '#123456'), false);
    assert.equal(isThemeValue('__proto__', '#123456'), false);
    assert.equal(isThemeValue('constructor', '#123456'), false);
    assert.equal(isThemeValue('not a name', '#123456'), false);
    assert.equal(isThemeValue('--A', '#123456'), false);
    assert.equal(isThemeValue(5, '#123456'), false);
    assert.equal(isThemeValue(undefined, undefined), false);
  });
});

describe('isParticleValue', () => {
  test('h is 0 to 360; s, l and opacity are 0 to 1; finite numbers only; any other field fails', () => {
    for (const [f, v] of [['h', 0], ['h', 360], ['h', 220.5], ['s', 0], ['s', 1], ['l', 0.1], ['opacity', 0.22], ['opacity', 1]]) {
      assert.equal(isParticleValue(f, v), true, `${f} ${v}`);
    }
    for (const [f, v] of [['h', -1], ['h', 361], ['h', NaN], ['h', Infinity], ['h', '10'], ['h', null], ['s', 1.01], ['s', -0.1],
      ['l', 2], ['opacity', 99], ['opacity', -5], ['opacity', undefined], ['x', 0], ['', 0], ['__proto__', 0], ['toString', 0]]) {
      assert.equal(isParticleValue(f, v), false, `${f} ${String(v)}`);
    }
  });
});

describe('themeView', () => {
  test('each v2-themes theme: unknown vars skipped, the shadow kept, id and name', () => {
    const [classicOnly, withV2, extra] = v2themes.local['hw.mp_custom_themes_v1'];
    const a = themeView(classicOnly);
    assert.equal(a.id, 'custom_1797152400000_th1');
    assert.equal(a.name, 'Classic only');
    assert.deepEqual(Object.keys(a.vars), [...THEME_VARS]);
    assert.deepEqual(a.particles, { h: 200, s: 0.8, l: 0.4, opacity: 0.3 });
    assert.equal(a.shadow, null);
    assert.deepEqual([...a.skipped], []);

    const b = themeView(withV2);
    assert.equal(b.shadow, '0 8px 24px rgba(0, 0, 0, 0.35)');
    assert.deepEqual(Object.keys(b.vars), ['--bg', '--text', '--surface', '--primary', '--accent']);
    assert.deepEqual([...b.skipped], []);

    const c = themeView(extra);
    assert.deepEqual([...c.skipped], ['vars.--another-future', 'vars.--future-var']);
    assert.deepEqual(Object.keys(c.vars), ['--bg', '--text', '--surface', '--primary', '--accent']);
    assert.equal(Object.hasOwn(c.vars, '--future-var'), false);
  });

  test('the vars come out in THEME_VARS order whatever the stored order; the view is frozen, member by member', () => {
    const v = themeView({ id: 'x', name: 'n', vars: { '--accent': '#111', '--bg': '#222', '--text': '#333' } });
    assert.deepEqual(Object.keys(v.vars), ['--bg', '--text', '--accent']);
    for (const o of [v, v.vars, v.particles, v.skipped]) assert.equal(Object.isFrozen(o), true);
  });

  test('a view of every group of the hostile fixture is frozen, holds only valid entries and never throws', () => {
    let n = 0;
    for (const [group, themes] of Object.entries(hostile)) {
      if (group === '_note') continue;
      const list = group === 'crashers' ? Object.values(themes).flat() : themes;
      for (const raw of list) {
        if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
          assert.throws(() => themeView(raw), (e) => e instanceof TypeError && /themeView/.test(e.message), group);
          continue;
        }
        const v = themeView(raw);
        n++;
        assert.equal(Object.isFrozen(v), true, group);
        for (const [name, value] of Object.entries(v.vars)) {
          assert.equal(THEME_VARS.includes(name), true);
          assert.equal(isThemeValue(name, value), true);
        }
        for (const [field, value] of Object.entries(v.particles)) assert.equal(isParticleValue(field, value), true);
        assert.equal(typeof v.name, 'string');
        assert.ok(v.id === null || (typeof v.id === 'string' && v.id.length >= 1 && v.id.length <= THEME_ID_MAX));
      }
    }
    assert.ok(n >= 17, `views made: ${n}`);
  });

  test('the cssValues theme keeps no var and lists all seven; the particle-values theme keeps none of its four', () => {
    const v = themeView(hostile.cssValues[0]);
    assert.deepEqual({ ...v.vars }, {});
    assert.equal(v.skipped.length, 7);
    assert.ok(v.skipped.every((s) => s.startsWith('vars.--')));
    const p = themeView(hostile.particleValues[0]);
    assert.deepEqual({ ...p.particles }, {});
    assert.deepEqual([...p.skipped], ['particles.h', 'particles.l', 'particles.opacity', 'particles.s']);
    assert.deepEqual(Object.keys(p.vars), ['--bg', '--text']);
  });

  test('a vars, particles or shadow that is the wrong kind of value is listed whole', () => {
    const a = themeView({ id: 'a', vars: 'x', particles: [1], shadow: 5 });
    assert.deepEqual([...a.skipped], ['particles', 'shadow', 'vars']);
    assert.deepEqual({ ...a.vars }, {});
    assert.equal(a.shadow, null);
    const b = themeView({ id: 'a', vars: null, particles: 'x', shadow: 'url(x) 0 0 #000' });
    assert.deepEqual([...b.skipped], ['particles', 'shadow', 'vars']);
    assert.deepEqual([...themeView({ id: 'a' }).skipped], []);
  });

  test('id and name: a string id of 1 to 200 characters, any string name; else null and empty', () => {
    assert.equal(themeView({ id: 'a'.repeat(200) }).id, 'a'.repeat(200));
    for (const id of ['', 'a'.repeat(201), 5, null, {}]) assert.equal(themeView({ id }).id, null);
    assert.equal(themeView({}).id, null);
    assert.equal(themeView({ name: 42 }).name, '');
    assert.equal(themeView({ name: '' }).name, '');
    assert.equal(themeView({ name: '<b>x</b>' }).name, '<b>x</b>');
  });

  test('themeView(null), an array and a string are a TypeError that names the function and holds no value', () => {
    for (const bad of [null, undefined, [], 'secret-text', 5]) {
      assert.throws(() => themeView(bad), (e) => e instanceof TypeError && /^themeView:/.test(e.message) && !/secret-text/.test(e.message));
    }
  });

  test('never writes back: the raw theme is the same after a view, and a __proto__ var gives no prototype', () => {
    const raw = { id: 'x', vars: { '--bg': 'nope', '--text': '#fff' }, particles: { h: 1 }, shadow: 'x' };
    const before = JSON.stringify(raw);
    themeView(raw);
    assert.equal(JSON.stringify(raw), before);
    const parsed = parseJSON('{"id":"p","vars":{"__proto__":{"polluted":true},"--bg":"#fff"}}');
    const v = themeView(parsed);
    assert.equal(Object.getPrototypeOf(v.vars), Object.prototype);
    assert.equal({}.polluted, undefined);
    assert.deepEqual([...v.skipped], []);
  });
});

describe('cleanImportedTheme', () => {
  const good = () => ({
    id: 'custom_1', name: 'Mine', description: 'D', isPreset: true, futureField: { n: [1, 2, { deep: null }] },
    vars: { '--bg': '#101010', '--extra': 'url(x)', '--text': 'white', '--future-var': '#123456', '--card': '0 1px 2px #000', 'bad name': '#fff' },
    particles: { h: 10, s: 0.5, l: 0.2, opacity: 0.3, extra: 'kept' },
    shadow: '0 8px 24px rgba(0, 0, 0, 0.35)',
    zzz: 1,
  });

  test('keeps unknown top-level fields and the key order; drops invalid vars; keeps a valid shadow and sets isPreset false', () => {
    const out = cleanImportedTheme(good());
    assert.deepEqual(Object.keys(out), ['id', 'name', 'description', 'isPreset', 'futureField', 'vars', 'particles', 'shadow', 'zzz']);
    assert.equal(out.isPreset, false);
    assert.deepEqual(out.futureField, { n: [1, 2, { deep: null }] });
    assert.deepEqual(out.vars, { '--bg': '#101010', '--future-var': '#123456', '--card': '0 1px 2px #000' });
    assert.equal(out.shadow, '0 8px 24px rgba(0, 0, 0, 0.35)');
    assert.deepEqual(out.particles, { h: 10, s: 0.5, l: 0.2, opacity: 0.3, extra: 'kept' });
    assert.equal(out.zzz, 1);
  });

  test('a description that is not a string is left out, since classic makes it a tile\'s title and throws on some (B39, v2.0.0)', () => {
    for (const description of [{ toString: 1, valueOf: 1 }, ['a'], 5, true, null]) {
      const out = cleanImportedTheme({ ...good(), description });
      assert.equal(Object.hasOwn(out, 'description'), false, JSON.stringify(description));
    }
    assert.equal(cleanImportedTheme({ ...good(), description: '' }).description, '', 'a string is kept as it is');
  });

  test('returns a new object and does not change the source', () => {
    const raw = good();
    const before = JSON.stringify(raw);
    const out = cleanImportedTheme(raw);
    assert.notEqual(out, raw);
    assert.equal(JSON.stringify(raw), before);
  });

  test('an invalid shadow is removed', () => {
    for (const shadow of ['url(x) 0 0 #000', '1em 1em #000', 5, null, '0 0 -1px #000']) {
      const out = cleanImportedTheme({ ...good(), shadow });
      assert.equal(Object.hasOwn(out, 'shadow'), false, String(shadow));
    }
  });

  test('particles are kept whole or not at all, so no stored theme gives classic\'s setHSL a NaN', () => {
    for (const particles of [{ h: 400, s: 0.5, l: 0.2, opacity: 0.3 }, { h: 10, s: 0.5, l: 0.2 }, { s: 0.5, l: 0.2, opacity: 0.3 },
      { h: 10, s: null, l: 0.2, opacity: 0.3 }, 'x', null, [], 5, { h: 'abc', s: null, l: -5, opacity: 99 }]) {
      const out = cleanImportedTheme({ id: 'a', name: 'n', particles });
      assert.equal(Object.hasOwn(out, 'particles'), false, JSON.stringify(particles));
    }
    const out = cleanImportedTheme({ id: 'a', particles: { h: 0, s: 0, l: 1, opacity: 1 } });
    assert.deepEqual(out.particles, { h: 0, s: 0, l: 1, opacity: 1 });
  });

  test('a name that is not a string, over 200 characters, empty after trim or absent becomes Imported theme, in its place', () => {
    assert.equal(cleanImportedTheme({ id: 'a', name: 42 }).name, 'Imported theme');
    assert.equal(cleanImportedTheme({ id: 'a', name: 'x'.repeat(201) }).name, 'Imported theme');
    assert.equal(cleanImportedTheme({ id: 'a', name: null }).name, 'Imported theme');
    assert.equal(cleanImportedTheme({ id: 'a', name: 'x'.repeat(200) }).name, 'x'.repeat(200));
    // Changes on purpose in v1.2.5 fix loop 1 (FX5-5): an empty or blank name (classic stores neither: `||` and `trim() ||`) is replaced too.
    for (const blank of ['', ' ', '   ', '\t\n']) assert.equal(cleanImportedTheme({ id: 'a', name: blank }).name, 'Imported theme', JSON.stringify(blank));
    assert.equal(cleanImportedTheme({ id: 'a', name: ' x ' }).name, ' x ', 'a name with a visible character is kept as it is');
    // Changes on purpose in v1.6.0 (B39): a theme without `vars` gets an empty one as its last key.
    assert.deepEqual(Object.keys(cleanImportedTheme({ id: 'a', z: 1, name: 5, y: 2 })), ['id', 'z', 'name', 'y', 'isPreset', 'vars']);
    const absent = cleanImportedTheme({ id: 'a', z: 1 });
    assert.deepEqual(Object.keys(absent), ['id', 'z', 'name', 'isPreset', 'vars']);
    assert.equal(absent.name, 'Imported theme');
  });

  test('isPreset is false in place, or appended', () => {
    // Changes on purpose in v1.6.0 (B39): the empty `vars` of a theme that had none is the last key.
    assert.deepEqual(Object.keys(cleanImportedTheme({ id: 'a', isPreset: true, name: 'n', q: 1 })), ['id', 'isPreset', 'name', 'q', 'vars']);
    for (const isPreset of [true, 'yes', 1, null]) assert.equal(cleanImportedTheme({ id: 'a', isPreset }).isPreset, false);
    assert.equal(cleanImportedTheme({ id: 'a' }).isPreset, false);
  });

  // Changes on purpose in v1.6.0 (B39): an absent vars was left absent, and classic throws at every load over such a theme.
  test('vars that is not an object becomes {}; an absent vars becomes {} as the last key (B39)', () => {
    for (const vars of ['x', null, [], 5]) assert.deepEqual(cleanImportedTheme({ id: 'a', vars }).vars, {}, JSON.stringify(vars));
    assert.deepEqual(cleanImportedTheme({ id: 'a' }).vars, {});
    // after the other appended keys, whether `name` and `isPreset` were there or not
    assert.deepEqual(Object.keys(cleanImportedTheme({ id: 'a', z: 1 })), ['id', 'z', 'name', 'isPreset', 'vars']);
    assert.deepEqual(Object.keys(cleanImportedTheme({ id: 'a', isPreset: true, name: 'n', q: 1 })), ['id', 'isPreset', 'name', 'q', 'vars']);
    // a vars that is there keeps its place
    assert.deepEqual(Object.keys(cleanImportedTheme({ id: 'a', vars: 5, name: 'n' })), ['id', 'vars', 'name', 'isPreset']);
  });

  test('null without a string id of 1 to 200 characters, or when raw is not an object', () => {
    for (const raw of [null, undefined, [], 'x', 5, {}, { id: '' }, { id: 5 }, { id: null }, { id: 'a'.repeat(201) }]) {
      assert.equal(cleanImportedTheme(raw), null, JSON.stringify(raw));
    }
    assert.notEqual(cleanImportedTheme({ id: 'a'.repeat(200) }), null);
  });

  test('a __proto__ key in the parsed source never reaches the output\'s prototype', () => {
    const parsed = parseJSON('{"id":"p","__proto__":{"polluted":true},"vars":{"__proto__":{"x":1},"--bg":"#fff"},"constructor":"c"}');
    const out = cleanImportedTheme(parsed);
    assert.equal(Object.getPrototypeOf(out), Object.prototype);
    assert.equal(out.polluted, undefined);
    assert.equal({}.polluted, undefined);
    assert.deepEqual(out.vars, { '--bg': '#fff' });
    // an object that still carries an own __proto__ key (not from parseJSON) is copied as data, never as a prototype
    const own = JSON.parse('{"id":"p","__proto__":{"polluted":true}}');
    const out2 = cleanImportedTheme(own);
    assert.equal(Object.getPrototypeOf(out2), Object.prototype);
    assert.equal(out2.polluted, undefined);
  });

  test('every group of the hostile fixture, cleaned, passes themeView with nothing skipped', () => {
    let n = 0;
    for (const [group, themes] of Object.entries(hostile)) {
      if (group === '_note') continue;
      const list = group === 'crashers' ? Object.values(themes).flat() : themes;
      for (const raw of list) {
        const out = cleanImportedTheme(raw);
        if (out === null) continue;
        n++;
        const view = themeView(out);
        assert.deepEqual([...view.skipped], [], `${group} ${JSON.stringify(out.id)}`);
        assert.equal(out.isPreset, false);
        assert.equal(typeof out.name, 'string');
      }
    }
    assert.ok(n >= 15, `themes cleaned: ${n}`);
  });

  test('a stored theme from a file never holds a value the validators refuse', () => {
    const out = cleanImportedTheme(hostile.cssValues[0]);
    assert.deepEqual(out.vars, {});
    assert.equal(JSON.stringify(out).includes('url('), false);
    assert.equal(JSON.stringify(out).includes('<script'), false);
  });
});

describe('the url( pre-check is its own guard', () => {
  const stripped = fs.readFileSync(new URL('../../src/core/themeschema.js', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/([^:'"`])\/\/.*$/gm, '$1');

  /** The body of `export function name(...) {` up to the next top-level function. */
  function bodyOf(name) {
    const from = stripped.indexOf(`export function ${name}(`);
    assert.ok(from >= 0, `${name} found`);
    const next = stripped.indexOf('\nexport function', from + 1);
    const nextConst = stripped.indexOf('\n/**', from + 1);
    const ends = [next, nextConst].filter((i) => i > from);
    return stripped.slice(from, ends.length ? Math.min(...ends) : undefined);
  }

  test('the pattern of §4.7 exists once and is applied before the grammar in isThemeColor and isThemeShadow', () => {
    const pattern = stripped.match(/const (\w+) = \/\(\?:url\|image-set\)\\s\*\\\(\/i;/);
    assert.ok(pattern, 'the banned-function pattern is declared with its exact text');
    const name = pattern[1];
    for (const fn of ['isThemeColor', 'isThemeShadow']) {
      const body = bodyOf(fn);
      const check = body.indexOf(`${name}.test(`);
      assert.ok(check >= 0, `${fn} applies the pre-check`);
      for (const grammar of ['HEX_RE.test(', 'RGB_RE.exec(', 'HSL_RE.exec(', 'SHADOW_RE.exec(', 'isThemeColor(']) {
        const at = body.indexOf(grammar);
        if (at >= 0 && grammar !== 'isThemeColor(') assert.ok(check < at, `${fn}: the pre-check comes before ${grammar}`);
        if (grammar === 'isThemeColor(' && fn === 'isThemeShadow') assert.ok(check < at, `${fn}: the pre-check comes before its color check`);
      }
      assert.match(body.slice(check, check + 80), /return false/, `${fn}: the pre-check refuses`);
    }
  });

  test('url( and image-set( are refused in any letter case and with spaces before the parenthesis', () => {
    for (const v of ['url(x)', 'URL(x)', 'Url (x)', 'url\t(x)', 'image-set(x)', 'IMAGE-SET (x)']) {
      assert.equal(isThemeColor(v), false, v);
      assert.equal(isThemeShadow(`0 1px 2px ${v}`), false, v);
      assert.equal(isThemeShadow(`${v} 0 1px 2px #000`), false, v);
    }
  });
});
