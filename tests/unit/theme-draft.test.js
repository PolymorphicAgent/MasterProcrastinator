// tests/unit/theme-draft.test.js (v1.6.0, item 3): src/theme/draft.js, the theme editor's draft and the math of its controls. Classic's own
// code is the oracle: `hexToHsl` and `hslToHex` cut out of js/themeSystem.js, and the whole of js/shadowPicker.js over a fake DOM, each in a vm.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): the hue not taken modulo 360; the
// particle numbers taken through a hex color; a hue of 360 kept; a missing variable always Midnight's; a variable kept as it is stored; the
// clamp left out, in `shadowAt` and in `pointOf`; `inset` lost by `recolor`; the length fallback of `recolor` left out; `isPickerShadow`
// asking for the exact blur, allowing a spread, an inset, or offsets no point of the circle has; `sameLook` without one of its three parts.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import vm from 'node:vm';
import { classicFunctionSource } from '../helpers/classic-fn.js';
import { classicPath } from '../helpers/paths.js';
import { THEME_VARS, isThemeShadow } from '../../src/core/themeschema.js';
import {
  draftOf, hexOf, hexToHsl, hslToHex, isPickerShadow, pointOf, recolor, sameLook, shadowAt, shadowColorOf,
} from '../../src/theme/draft.js';
import { customThemesOf } from '../../src/theme/engine.js';
import { PRESETS, TEXT, presetById } from '../../src/theme/presets.js';

const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8'));
const V2 = fixture('v2-themes.json').local['hw.mp_custom_themes_v1'];
const HOSTILE = fixture('v1-hostile-themes.json');
const HEX6 = /^#[0-9a-f]{6}$/;
const themeOf = (entry) => customThemesOf([{ id: 'custom_x', name: 'X', ...entry }])[0];
const themeError = (fn) => (err) => err instanceof TypeError && err.message.startsWith(`${fn}: `);

// ---------- Classic in a vm ----------

const themeFile = classicPath('js', 'themeSystem.js');
const colorWorld = vm.createContext({});
vm.runInContext(['hexToRgb', 'rgbToHex', 'hexToHsl', 'hslToHex'].map((n) => classicFunctionSource(themeFile, n)).join('\n'), colorWorld);
const classicHsl = (hex) => ({ ...colorWorld.hexToHsl(hex) });

/** js/shadowPicker.js over a fake DOM: `at(x, y, hex)` presses the circle there and gives the `--card-shadow` it set and its dot. */
function classicPicker() {
  const element = () => {
    const attrs = {};
    const handlers = {};
    return {
      attrs, value: TEXT.black, setAttribute: (k, v) => { attrs[k] = v; }, getAttribute: (k) => attrs[k],
      addEventListener: (type, fn) => { (handlers[type] ??= []).push(fn); }, fire: (type, e) => handlers[type].forEach((fn) => fn(e)),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }), setPointerCapture() {}, releasePointerCapture() {},
    };
  };
  const ids = Object.fromEntries(['svg', 'dragDot', 'shaft', 'markerPath', 'shadowPicker', 'preview'].map((id) => [id, element()]));
  let shadow = null;
  const document = {
    getElementById: (id) => ids[id], addEventListener() {},
    documentElement: { style: { setProperty: (name, value) => { assert.equal(name, '--card-shadow'); shadow = value; } } },
  };
  vm.runInContext(fs.readFileSync(classicPath('js', 'shadowPicker.js'), 'utf8'), vm.createContext({ document }));
  return {
    read: () => ({ shadow, x: Number(ids.dragDot.attrs.cx), y: Number(ids.dragDot.attrs.cy) }),
    at(x, y, hex) {
      ids.shadowPicker.value = hex;
      ids.svg.fire('pointerdown', { target: ids.svg, clientX: x, clientY: y, pointerId: 1 });
      return this.read();
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------
describe('colors', () => {
  const steps = [0, 1, 17, 51, 85, 127, 128, 170, 204, 254, 255];
  const grid = steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`)));

  test("hexToHsl and hslToHex give classic's results over a grid, and every color comes back", () => {
    assert.equal(grid.length, 1331);
    for (const hex of grid) {
      const hsl = hexToHsl(hex);
      assert.deepEqual(hsl, classicHsl(hex), hex);
      assert.equal(hslToHex(hsl.h, hsl.s, hsl.l), hex);
      assert.equal(hslToHex(hsl.h, hsl.s, hsl.l), colorWorld.hslToHex(hsl.h, hsl.s, hsl.l), hex);
    }
    for (let h = 0; h < 360; h += 7.5) assert.equal(hslToHex(h, 0.65, 0.4), colorWorld.hslToHex(h, 0.65, 0.4), String(h));
  });

  test("the ten presets' particle colors are classic's", () => {
    for (const { id, particles: p } of PRESETS) assert.equal(hslToHex(p.h, p.s, p.l), colorWorld.hslToHex(p.h, p.s, p.l), id);
  });

  test('a hue of 360 is the color of 0, where classic gives black; a text that is no color is all 0, as classic', () => {
    const red = hslToHex(0, 1, 0.5);
    assert.equal(red, colorWorld.hslToHex(0, 1, 0.5));
    assert.equal(hslToHex(360, 1, 0.5), red);
    assert.equal(hslToHex(-360, 1, 0.5), red);
    assert.equal(hslToHex(480, 1, 0.5), hslToHex(120, 1, 0.5));
    assert.equal(colorWorld.hslToHex(360, 1, 0.5), TEXT.black);
    for (const bad of ['white', '', '#fff']) assert.deepEqual(hexToHsl(bad), classicHsl(bad));
    assert.throws(() => hslToHex(NaN, 1, 1), themeError('hslToHex'));
  });

  test('hexOf: every form of a theme color as lower-case #rrggbb without its alpha, else null', () => {
    const rows = [
      ['#ABC', '#aabbcc'], ['#abcd', '#aabbcc'], ['#A1B2C3', '#a1b2c3'], ['#a1b2c344', '#a1b2c3'], ['rgb(1, 2, 3)', '#010203'],
      ['rgba(255, 0, 16, 0.5)', '#ff0010'], ['rgb(100%, 0%, 50%)', '#ff0080'], ['hsl(120, 100%, 50%)', '#00ff00'], ['hsla(360, 100%, 50%, 0.2)', '#ff0000'],
    ];
    for (const [color, hex] of rows) assert.equal(hexOf(color), hex, color);
    for (const bad of ['white', 'var(--x)', '', null, undefined, 5, 'rgb(1 2 3)']) assert.equal(hexOf(bad), null, String(bad));
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('draftOf', () => {
  test("a preset's draft holds its values, frozen, the particle numbers untouched and no shadow", () => {
    for (const preset of PRESETS) {
      const draft = draftOf(preset);
      assert.deepEqual(draft, { vars: { ...preset.vars }, particles: { ...preset.particles }, shadow: null }, preset.id);
      assert.equal(JSON.stringify(draft.particles), JSON.stringify(preset.particles), preset.id);
      assert.ok([draft, draft.vars, draft.particles].every(Object.isFrozen));
    }
  });

  test('of every v2 and hostile theme: exactly the eleven variables as #rrggbb, four finite numbers, and a valid shadow or null', () => {
    const groups = Object.values(HOSTILE).flatMap((g) => (Array.isArray(g) ? g : Object.values(g).filter(Array.isArray).flat()));
    const entries = [...V2, ...groups].filter((e) => e !== null && typeof e === 'object');
    assert.ok(entries.length > 20);
    for (const entry of entries) {
      const draft = draftOf(themeOf({ ...entry, id: 'custom_x' }));
      assert.deepEqual(Object.keys(draft.vars), [...THEME_VARS], entry.id);
      assert.ok(Object.values(draft.vars).every((v) => HEX6.test(v)), entry.id);
      assert.deepEqual(Object.keys(draft.particles), ['h', 's', 'l', 'opacity'], entry.id);
      assert.ok(Object.values(draft.particles).every(Number.isFinite), entry.id);
      assert.ok(draft.shadow === null || isThemeShadow(draft.shadow), entry.id);
    }
  });

  test("a missing variable is the mode's preset's; other forms become #rrggbb", () => {
    const dark = draftOf(themeOf({ vars: { '--bg': '#111', '--text': 'rgba(1, 2, 3, 0.5)' } }));
    assert.equal(dark.vars['--bg'], '#111111');
    assert.equal(dark.vars['--text'], '#010203');
    assert.equal(dark.vars['--surface'], presetById('midnight').vars['--surface']);
    const light = draftOf(themeOf({ vars: { '--bg': '#fff', '--accent': 'white' } }));
    assert.equal(light.vars['--surface-2'], presetById('soft-light').vars['--surface-2']);
    assert.equal(light.vars['--accent'], presetById('soft-light').vars['--accent']);
  });

  test('the particle numbers and the shadow stay as stored; a hue of 360 is 0', () => {
    const particles = { h: 219.123456789, s: 0.8765, l: 0.1234, opacity: 0.333 };
    const shadow = 'inset 0 8px 24px rgba(0, 0, 0, 0.35)';
    const draft = draftOf(themeOf({ particles, shadow }));
    assert.equal(JSON.stringify(draft.particles), JSON.stringify(particles));
    assert.equal(draft.shadow, shadow);
    assert.equal(draftOf(themeOf({ particles: { ...particles, h: 360 } })).particles.h, 0);
  });

  test('what is not a theme is a TypeError', () => {
    for (const bad of [null, [], {}, { vars: {} }, { particles: {} }]) assert.throws(() => draftOf(bad), themeError('draftOf'));
  });

  test('sameLook: equal values, whatever the object; one value apart, one particle number apart, a shadow apart', () => {
    const a = draftOf(presetById('midnight'));
    assert.equal(sameLook(a, draftOf(presetById('midnight'))), true);
    for (const name of THEME_VARS) assert.equal(sameLook(a, { ...a, vars: { ...a.vars, [name]: '#123456' } }), false, name);
    for (const f of ['h', 's', 'l', 'opacity']) assert.equal(sameLook(a, { ...a, particles: { ...a.particles, [f]: 0.777 } }), false, f);
    assert.equal(sameLook(a, { ...a, shadow: '0px 4px 14px #00000044' }), false);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the shadow', () => {
  /** Every point of the picker's box on a grid, the ones outside the circle included. */
  const points = [];
  for (let x = -20; x <= 220; x += 2.5) for (let y = -20; y <= 220; y += 2.5) points.push([x, y]);

  test("shadowAt is js/shadowPicker.js' shadow, inside the circle and out of it; the default dot is classic's", () => {
    const picker = classicPicker();
    assert.deepEqual(picker.read(), { shadow: shadowAt(100, 120, TEXT.black), ...pointOf(null) });
    for (const [x, y] of points) assert.equal(shadowAt(x, y, '#a1b2c3'), picker.at(x, y, '#a1b2c3').shadow, `${x} ${y}`);
  });

  test('its result is always a valid theme shadow, without -0, and pointOf leads back to within half a step', () => {
    for (const [x, y] of points) {
      const shadow = shadowAt(x, y, '#a1b2c3');
      assert.ok(isThemeShadow(shadow) && !shadow.includes('-0px'), shadow);
      const back = pointOf(shadow);
      const dist = Math.hypot(x - 100, y - 100);
      const k = dist > 92 ? 92 / dist : 1;
      assert.ok(Math.abs(back.x - (100 + (x - 100) * k)) <= 5 && Math.abs(back.y - (100 + (y - 100) * k)) <= 5, `${x} ${y}`);
      assert.ok(Math.hypot(back.x - 100, back.y - 100) <= 92 + 1e-9);
    }
    assert.throws(() => shadowAt(NaN, 0, TEXT.black), themeError('shadowAt'));
    assert.throws(() => shadowAt(0, 0, 'white'), themeError('shadowAt'));
  });

  test('pointOf: offsets times 5, clamped to the circle; (100, 120) for null', () => {
    assert.deepEqual(pointOf(null), { x: 100, y: 120 });
    assert.deepEqual(pointOf('-2px 4px 14px #00000044'), { x: 90, y: 120 });
    assert.deepEqual(pointOf('0 8px 24px rgba(0, 0, 0, 0.35)'), { x: 100, y: 140 });
    assert.deepEqual(pointOf('100px 0 #000'), { x: 192, y: 100 });
    assert.throws(() => pointOf('4px'), themeError('pointOf'));
    assert.throws(() => pointOf(undefined), themeError('pointOf'));
  });

  test('shadowColorOf: the color without its alpha; black for null', () => {
    assert.equal(shadowColorOf(null), TEXT.black);
    assert.equal(shadowColorOf('inset 1px 2px 3px 4px rgba(10, 20, 30, 0.5)'), '#0a141e');
    assert.equal(shadowColorOf('0 0 #ABC4'), '#aabbcc');
  });

  test('recolor: the lengths and inset stay as they are, the color becomes hex44; null gives the default dot', () => {
    assert.equal(recolor(null, '#a1b2c3'), '0px 4px 14px #a1b2c344');
    assert.equal(recolor('inset 1px -2px 3px #000', '#A1B2C3'), 'inset 1px -2px 3px #a1b2c344');
    assert.equal(recolor('0 8px 24px 1.5px rgba(0, 0, 0, 0.35)', '#a1b2c3'), '0 8px 24px 1.5px #a1b2c344');
    assert.equal(recolor('3px 4px rgb(1, 2, 3)', '#a1b2c3'), '3px 4px #a1b2c344');
    assert.throws(() => recolor(null, 'white'), themeError('recolor'));
  });

  test('recolor of a shadow that would pass 64 characters gives the one of its dot, never an invalid one', () => {
    const long = `1.${'0'.repeat(25)}px 2.${'0'.repeat(24)}px #000`;
    assert.ok(isThemeShadow(long));
    assert.equal(recolor(long, '#a1b2c3'), shadowAt(105, 110, '#a1b2c3'));
  });

  test("isPickerShadow: every shadow the circle can give, and classic's rgb() twin of one", () => {
    let exact = 0;
    for (const [x, y] of points) {
      const shadow = shadowAt(x, y, TEXT.black);
      assert.equal(isPickerShadow(shadow), true, shadow);
      const back = pointOf(shadow);
      if (shadowAt(back.x, back.y, TEXT.black) === shadow) exact += 1;
    }
    assert.ok(exact < points.length, 'some shadows differ in blur from the one of their own dot, so the tolerance is needed');
    assert.equal(isPickerShadow('-2px 4px 14px rgb(1, 2, 3)'), true);
  });

  test('isPickerShadow: not null, an inset, a spread, two lengths, part pixels, another blur, or offsets outside the circle', () => {
    for (const other of [
      null, 'inset -2px 4px 14px #000', '-2px 4px 14px 1px #000', '-2px 4px 14px 0 #000', '-2px 4px #000', '-2.5px 4px 14px #000', '-2px 4.5px 14px #000', '-2px 4px 24px #000',
      '-2px 4px 0 #000', '40px 0 21px #000', '14px 14px 21px #000',
    ]) assert.equal(isPickerShadow(other), false, String(other));
  });
});
