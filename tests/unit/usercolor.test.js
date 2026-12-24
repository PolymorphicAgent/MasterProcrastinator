// Unit tests of src/theme/usercolor.js (v1.3.6, item 5): `applyUserColor(el, hex)` and the six SWATCHES (item 6).
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): `--on-c` fixed to white
// (the Mint case fails), `null` not removing `--on-c` (the removal case fails), a check that lets a 4-digit hex through (the TypeError table
// fails), a message that holds the value (the "no value in the message" case fails).

import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { textOn } from '../../src/theme/engine.js';
import { FORCED_BLACK, SWATCHES, TEXT } from '../../src/theme/presets.js';
import { applyUserColor, isUserColor, setUserColorsForced } from '../../src/theme/usercolor.js';

/** An element whose style records every setProperty and removeProperty. */
function fakeEl() {
  const props = new Map();
  const log = [];
  return {
    props,
    log,
    style: {
      setProperty: (name, value) => { props.set(name, value); log.push(['set', name, value]); },
      removeProperty: (name) => { props.delete(name); log.push(['remove', name]); },
    },
  };
}

describe('applyUserColor', () => {
  test('sets --c to the color and --on-c to textOn(color), by setProperty', () => {
    const purple = fakeEl();
    applyUserColor(purple, '#7c3aed');
    assert.equal(purple.props.get('--c'), '#7c3aed');
    assert.equal(purple.props.get('--on-c'), textOn('#7c3aed'));
    assert.equal(purple.props.get('--on-c'), TEXT.white, 'white on Purple');
    assert.deepEqual(purple.log.map((e) => e[0]), ['set', 'set']);
  });

  test('black on Mint, white on Purple: the text color follows the color', () => {
    const mint = fakeEl();
    applyUserColor(mint, '#6ee7b7');
    assert.equal(mint.props.get('--on-c'), TEXT.black);
    assert.equal(mint.props.get('--on-c'), textOn('#6ee7b7'));
  });

  test('a 3-digit hex is accepted, as the stored rule accepts it', () => {
    const el = fakeEl();
    applyUserColor(el, '#fff');
    assert.equal(el.props.get('--c'), '#fff');
    assert.equal(el.props.get('--on-c'), TEXT.black);
    applyUserColor(el, '#000');
    assert.equal(el.props.get('--on-c'), TEXT.white);
  });

  test('every swatch is accepted and gets the text color textOn gives it', () => {
    for (const s of SWATCHES) {
      const el = fakeEl();
      applyUserColor(el, s.value);
      assert.equal(el.props.get('--c'), s.value, s.name);
      assert.equal(el.props.get('--on-c'), textOn(s.value), s.name);
    }
  });

  test('null removes both properties and sets nothing', () => {
    const el = fakeEl();
    applyUserColor(el, '#7c3aed');
    el.log.length = 0;
    applyUserColor(el, null);
    assert.equal(el.props.has('--c'), false);
    assert.equal(el.props.has('--on-c'), false);
    assert.deepEqual(el.log, [['remove', '--c'], ['remove', '--on-c']]);
  });

  test('a 4-digit hex, an 8-digit hex, a name, a function, a stray string, undefined and a number are a TypeError naming the function', () => {
    const bad = ['#abcd', '#aabbccdd', 'red', 'rgb(1,2,3)', '#fff;background:red', 'url(https://example.invalid/x)', ' #fff', '#fff ', '#ggg', '', undefined, 5, {}, []];
    for (const value of bad) {
      const el = fakeEl();
      assert.throws(() => applyUserColor(el, value), (e) => e instanceof TypeError && /^applyUserColor: /.test(e.message), String(value));
      assert.equal(el.log.length, 0, `nothing set for ${String(value)}`);
    }
  });

  test('a bad el is a TypeError', () => {
    for (const el of [null, undefined, {}, { style: null }, { style: {} }, 'x']) assert.throws(() => applyUserColor(el, null), /applyUserColor: el/);
  });

  test('a message never holds the value', () => {
    const secret = 'SECRETVALUE';
    for (const value of [secret, `#${secret}`, { toString: () => secret }]) {
      assert.throws(() => applyUserColor(fakeEl(), value), (e) => e instanceof TypeError && !e.message.includes(secret));
    }
  });
});

describe('under forced dark (v1.6.1)', () => {
  // The forcing flag is the module's: every test ends with it off.
  afterEach(() => setUserColorsForced(false));

  const colorsOf = (el) => [el.props.get('--c'), el.props.get('--on-c')];
  const sets = (el) => el.log.filter((e) => e[0] === 'set').length;

  test('--c is the color as the browser can paint it and --on-c the text for that', () => {
    setUserColorsForced(true);
    const [white, mint, purple] = [fakeEl(), fakeEl(), fakeEl()];
    applyUserColor(white, '#ffffff');
    applyUserColor(mint, '#6ee7b7');
    applyUserColor(purple, '#7c3aed');
    assert.deepEqual(colorsOf(white), ['#cdcdcd', FORCED_BLACK.set]);
    assert.deepEqual(colorsOf(mint), ['#6ee7b7', FORCED_BLACK.set]);
    assert.deepEqual(colorsOf(purple), ['#7c3aed', TEXT.white]);
  });

  test('on, off and on again repaints from the raw color', () => {
    const el = fakeEl();
    applyUserColor(el, '#fff');
    setUserColorsForced(true);
    assert.deepEqual(colorsOf(el), ['#cdcdcd', FORCED_BLACK.set]);
    setUserColorsForced(false);
    assert.deepEqual(colorsOf(el), ['#fff', TEXT.black]);
    setUserColorsForced(true);
    assert.deepEqual(colorsOf(el), ['#cdcdcd', FORCED_BLACK.set]);
  });

  test('a color given while forcing is raw again afterwards', () => {
    setUserColorsForced(true);
    const el = fakeEl();
    applyUserColor(el, '#fef9c3');
    setUserColorsForced(false);
    assert.deepEqual(colorsOf(el), ['#fef9c3', TEXT.black]);
  });

  test('an element outside the document is repainted too', () => {
    const el = { ...fakeEl(), isConnected: false };
    applyUserColor(el, '#ffffff');
    setUserColorsForced(true);
    assert.equal(el.props.get('--c'), '#cdcdcd');
  });

  test('the last color given is the one repainted', () => {
    const el = fakeEl();
    applyUserColor(el, '#7c3aed');
    applyUserColor(el, '#ffffff');
    setUserColorsForced(true);
    assert.equal(el.props.get('--c'), '#cdcdcd');
  });

  test('null takes the element out: a change then sets nothing', () => {
    const el = fakeEl();
    applyUserColor(el, '#ffffff');
    applyUserColor(el, null);
    el.log.length = 0;
    setUserColorsForced(true);
    assert.deepEqual(el.log, []);
    setUserColorsForced(false);
    assert.deepEqual(el.log, []);
    applyUserColor(el, '#ffffff'); // and it can come back
    el.log.length = 0;
    setUserColorsForced(true);
    assert.equal(sets(el), 2);
  });

  test('two calls for one element are one repaint', () => {
    const el = fakeEl();
    applyUserColor(el, '#ffffff');
    applyUserColor(el, '#ffffff');
    el.log.length = 0;
    setUserColorsForced(true);
    assert.equal(sets(el), 2, '--c and --on-c, once');
  });

  test('the same value again repaints nothing', () => {
    const el = fakeEl();
    applyUserColor(el, '#ffffff');
    el.log.length = 0;
    setUserColorsForced(false);
    assert.deepEqual(el.log, []);
    setUserColorsForced(true);
    el.log.length = 0;
    setUserColorsForced(true);
    assert.deepEqual(el.log, []);
  });

  test('anything but a boolean is a TypeError naming the function', () => {
    for (const bad of [undefined, null, 1, 'true']) {
      assert.throws(() => setUserColorsForced(bad), (e) => e instanceof TypeError && /^setUserColorsForced: /.test(e.message), String(bad));
    }
  });
});

describe('isUserColor', () => {
  test('3 and 6 hex digits, either case, and nothing else', () => {
    for (const ok of ['#abc', '#ABC', '#aBc123', '#7c3aed']) assert.equal(isUserColor(ok), true, ok);
    for (const no of ['#abcd', '#abcde', '#abcdef0', 'abc', 'red', null, 5]) assert.equal(isUserColor(no), false, String(no));
  });
});

describe('SWATCHES (item 6)', () => {
  test('the six of F3, in order, frozen, each a stored color', () => {
    assert.deepEqual(SWATCHES.map((s) => [s.name, s.value]), [
      ['Purple', '#7c3aed'], ['Mint', '#6ee7b7'], ['Blue', '#60a5fa'], ['Amber', '#f59e0b'], ['Pink', '#f472b6'], ['Red', '#f87171'],
    ]);
    assert.equal(Object.isFrozen(SWATCHES), true);
    for (const s of SWATCHES) {
      assert.equal(Object.isFrozen(s), true, s.name);
      assert.equal(isUserColor(s.value), true, s.name);
    }
    assert.throws(() => { 'use strict'; SWATCHES.push({ name: 'x', value: '#000' }); }, TypeError);
  });
});
