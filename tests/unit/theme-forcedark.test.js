// tests/unit/theme-forcedark.test.js (v1.6.1, items 1 and 2): the probe for Chromium's forced dark and the three color choices of
// src/theme/forcedark.js, over a fake document. The thresholds are Chromium's: a background is repainted when `br > 205`, a text color when
// `br < 150`, with `br = trunc((299r + 587g + 114b) / 1000)`.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { contrastRatio, rgbOf } from '../../src/theme/color.js';
import { fdBg, fdFg, fdText, isForcedDark } from '../../src/theme/forcedark.js';
import { FORCED_BLACK, SWATCHES, TEXT } from '../../src/theme/presets.js';

// ---------- A fake document ----------

/** What a browser computes for the probe under forced dark. */
const FORCED = Object.freeze({ background: 'rgb(18, 18, 18)', text: 'rgb(0, 0, 0)' });
const PLAIN = Object.freeze({ background: 'rgb(255, 255, 255)', text: 'rgb(255, 255, 255)' });

/**
 * A document whose window answers `(forced-colors: active)` with `forcedColors` and whose computed styles answer `background` and `text`.
 * `children` are the elements attached to `<html>`; `read` records each element that was computed, with whether it was attached then.
 */
function fakeDoc({ background = FORCED.background, text = FORCED.text, forcedColors = false, throws = false } = {}) {
  const children = [];
  const created = [];
  const read = [];
  const queries = [];
  const doc = {
    children,
    created,
    read,
    queries,
    createElement(tag) {
      const props = new Map();
      const el = {
        tag,
        props,
        style: { setProperty: (name, value) => { props.set(name, value); } },
        remove: () => {
          const at = children.indexOf(el);
          if (at !== -1) children.splice(at, 1);
        },
      };
      created.push(el);
      return el;
    },
    documentElement: { append: (el) => { children.push(el); } },
    defaultView: {
      matchMedia: (query) => {
        queries.push(query);
        return { matches: forcedColors && query === '(forced-colors: active)' };
      },
      getComputedStyle: (el) => {
        read.push({ el, attached: children.includes(el) });
        if (throws) throw new Error('no computed style');
        return { backgroundColor: background, color: text };
      },
    },
  };
  return doc;
}

describe('isForcedDark', () => {
  test('true when both system colors of the probe are dark', () => {
    assert.equal(isForcedDark(fakeDoc()), true);
  });

  test('false when neither or only one of the two is dark', () => {
    assert.equal(isForcedDark(fakeDoc(PLAIN)), false);
    assert.equal(isForcedDark(fakeDoc({ background: FORCED.background, text: PLAIN.text })), false, 'only the background');
    assert.equal(isForcedDark(fakeDoc({ background: PLAIN.background, text: FORCED.text })), false, 'only the text');
  });

  test('dark is a first channel below 128', () => {
    assert.equal(isForcedDark(fakeDoc({ background: 'rgb(127, 200, 200)', text: 'rgb(127, 200, 200)' })), true);
    assert.equal(isForcedDark(fakeDoc({ background: 'rgb(128, 0, 0)' })), false);
    assert.equal(isForcedDark(fakeDoc({ text: 'rgb(128, 0, 0)' })), false);
  });

  test('false under forced colors, even when both answers are dark', () => {
    const doc = fakeDoc({ forcedColors: true });
    assert.equal(isForcedDark(doc), false);
    assert.deepEqual(doc.queries, ['(forced-colors: active)']);
    assert.equal(doc.created.length, 0, 'no probe is made');
  });

  test('false without a window', () => {
    for (const view of [undefined, null]) {
      const doc = fakeDoc();
      doc.defaultView = view;
      assert.equal(isForcedDark(doc), false);
      assert.equal(doc.created.length, 0);
    }
  });

  test('the probe is one hidden div with its own only light, attached while it is read and gone afterwards', () => {
    const doc = fakeDoc();
    isForcedDark(doc);
    assert.equal(doc.created.length, 1);
    const [probe] = doc.created;
    assert.equal(probe.tag, 'div');
    assert.deepEqual([...probe.props], [
      ['display', 'none'], ['color-scheme', 'only light'], ['background-color', 'Canvas'], ['color', 'light-dark(white, black)'],
    ]);
    assert.deepEqual(doc.read, [{ el: probe, attached: true }]);
    assert.deepEqual(doc.children, []);
  });

  test('a throwing getComputedStyle is false, and the probe is gone', () => {
    const doc = fakeDoc({ throws: true });
    assert.equal(isForcedDark(doc), false);
    assert.equal(doc.read.length, 1, 'it was reached');
    assert.deepEqual(doc.children, []);
  });

  test('a value that cannot be parsed is not dark, whichever of the two it is', () => {
    for (const value of ['', 'Canvas', 'color(srgb 0 0 0)', undefined]) {
      const background = fakeDoc();
      background.defaultView.getComputedStyle = () => ({ backgroundColor: value, color: FORCED.text });
      assert.equal(isForcedDark(background), false, `background ${value}`);
      const text = fakeDoc();
      text.defaultView.getComputedStyle = () => ({ backgroundColor: FORCED.background, color: value });
      assert.equal(isForcedDark(text), false, `text ${value}`);
    }
  });
});

// ---------- The three choices ----------

const hex = (channels) => `#${channels.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
/** `br` before it is truncated, times 1000. */
const weight = (color) => {
  const [r, g, b] = rgbOf(color);
  return 299 * r + 587 * g + 114 * b;
};
const br = (color) => Math.trunc(weight(color) / 1000);
/** Every fifth step of each channel, 0 to 255. */
const GRID = [];
for (let r = 0; r < 256; r += 5) for (let g = 0; g < 256; g += 5) for (let b = 0; b < 256; b += 5) GRID.push(hex([r, g, b]));
/** The color the browser paints for a text color that fdFg returns. */
const painted = (text) => (text === FORCED_BLACK.set ? FORCED_BLACK.painted : text);

describe('FORCED_BLACK', () => {
  test('frozen; the set color has br 146, under the threshold of 150', () => {
    assert.deepEqual(FORCED_BLACK, { set: '#00fa00', painted: '#004b00' });
    assert.equal(Object.isFrozen(FORCED_BLACK), true);
    assert.equal(br(FORCED_BLACK.set), 146);
  });
});

describe('fdBg', () => {
  test('a background with br 205 or less comes back as the same string; 206 is scaled to 205', () => {
    for (const same of ['#cdcdcd', '#999', '#7c3aed', '#000000', 'rgb(10, 20, 30)', 'rgba(205, 205, 205, 0.5)']) assert.equal(fdBg(same), same);
    assert.equal(fdBg('#cecece'), '#cdcdcd');
  });

  test('a lighter color keeps its hue: each channel floor(c * 205 / br)', () => {
    assert.equal(fdBg('#ffffff'), '#cdcdcd');
    assert.equal(fdBg('#fff'), '#cdcdcd');
    assert.equal(fdBg('#fef9c3'), '#d5d0a3');
    assert.equal(fdBg('#ffff00'), '#e7e700');
  });

  test('over the RGB grid br is at most 205, and a scaled color is so even before br is truncated', () => {
    for (const color of GRID) {
      const out = fdBg(color);
      assert.ok(br(out) <= 205, `${color} gives ${out}`);
      if (out !== color) assert.ok(weight(out) <= 205000, `${color} gives ${out}: a channel was rounded up`);
    }
  });
});

describe('fdFg', () => {
  test('on the six swatches: white on Purple, forced black on the other five', () => {
    const got = Object.fromEntries(SWATCHES.map((s) => [s.name, fdFg(s.value)]));
    assert.deepEqual(got, {
      Purple: TEXT.white, Mint: FORCED_BLACK.set, Blue: FORCED_BLACK.set, Amber: FORCED_BLACK.set, Pink: FORCED_BLACK.set, Red: FORCED_BLACK.set,
    });
  });

  test('white on a background over 205, which the browser paints dark', () => {
    for (const light of ['#cecece', '#ffffff', '#fef9c3']) assert.equal(fdFg(light), TEXT.white, light);
    assert.equal(fdFg('#cdcdcd'), FORCED_BLACK.set, '205 is painted as set');
  });

  test('over the RGB grid of backgrounds as fdBg leaves them, the painted text reaches 3.2:1', () => {
    for (const color of GRID) {
      const background = fdBg(color);
      const ratio = contrastRatio(painted(fdFg(background)), background);
      assert.ok(ratio >= 3.2, `${background}: ${ratio.toFixed(2)}`);
    }
  });
});

describe('fdText', () => {
  test('a saturated mid tone is mixed toward white until br is 150', () => {
    assert.equal(fdText('#f97316'), '#fa7b22');
    assert.equal(br(fdText('#f97316')), 150);
  });

  test('the same string from br 150 up: the browser leaves it', () => {
    for (const same of ['#969696', '#96af9a', '#ffffff', '#fff', 'rgb(150, 150, 150)']) assert.equal(fdText(same), same);
    assert.equal(fdText('#959595'), '#969696', 'br 149 is changed');
  });

  test('the same string at a luminance of 0.23 or less: the browser lightens it', () => {
    for (const same of ['#838383', '#7c3aed', '#000000', 'rgb(1, 2, 3)']) assert.equal(fdText(same), same);
    assert.equal(fdText('#848484'), '#969696', 'a luminance just over 0.23 is changed');
  });

  test('over the RGB grid a changed color has br 150 to 152', () => {
    let changed = 0;
    for (const color of GRID) {
      const out = fdText(color);
      if (out === color) continue;
      changed += 1;
      assert.ok(br(out) >= 150 && br(out) <= 152, `${color} gives ${out}, br ${br(out)}`);
    }
    assert.ok(changed > 1000, `the grid holds colors that change (${changed})`);
  });
});

describe('a caller\'s mistake', () => {
  test('fdBg, fdFg and fdText throw a TypeError that names the function and not the value', () => {
    for (const [name, fn] of [['fdBg', fdBg], ['fdFg', fdFg], ['fdText', fdText]]) {
      for (const bad of ['SECRETVALUE', '', null, undefined, 5]) {
        assert.throws(() => fn(bad), (e) => e instanceof TypeError && e.message.startsWith(`${name}: `) && !e.message.includes('SECRETVALUE'), `${name}(${String(bad)})`);
      }
    }
  });
});
