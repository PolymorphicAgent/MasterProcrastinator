// tests/unit/ui-shadow-picker.test.js (v1.6.0, item 7): src/ui/settings/shadow-picker.js, the theme editor's shadow direction picker, over the fake
// DOM of tests/helpers/fake-ui-dom.js, with `createElementNS`, the svg's box and its pointer capture added here. The words and shadows are the real
// theme-model.js' and draft.js', wired as the editor wires them. The pointer itself, the focus ring and a screen reader are the e2e spec's and the
// owner's.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): a part of the circle left out; one id for two
// pickers; the arrowhead turned the wrong way; `set` not clamping; the client point not scaled to the box, or not clamped; a press of another button
// or of a second finger taken; no capture; a move followed without a press, for another pointer, or after `lostpointercapture`; a drag begun when the
// capture throws; no `preventDefault` or no focus at a press; an arrow's step not 5, or x and y swapped; a step counted from somewhere else than where
// the dot is shown; the rim not clamped, or its key left to scroll the panel; Ctrl, Alt or Meta with an arrow taken; another key prevented; the status
// filled by a load or a drag, left stale by a later `set`, or never filled by an arrow.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { pointOf, shadowAt } from '../../src/theme/draft.js';
import { createShadowPicker } from '../../src/ui/settings/shadow-picker.js';
import { THEME_WORDS, shadowText } from '../../src/ui/settings/theme-model.js';
import { createFakeUiDom } from '../helpers/fake-ui-dom.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const HEX = '#000000';
/** The svg on the page: 140 by 140 px at (10, 20). */
const BOX = Object.freeze({ left: 10, top: 20, width: 140, height: 140 });
/** The client position of a point of the circle's 200 by 200 box. */
const client = (x, y) => ({ clientX: BOX.left + x * 0.7, clientY: BOX.top + y * 0.7 });

const near = (got, want, what = '') => assert.ok(Math.abs(got - want) < 1e-9, `${what} ${got} is not ${want}`);
const dist = (p) => Math.hypot(p.x - 100, p.y - 100);

function world({ onMove, wire = false, capture = true } = {}) {
  const { doc } = createFakeUiDom({ live: true });
  doc.createElementNS = (ns, tag) => {
    const el = doc.createElement(tag);
    el.namespace = ns;
    return el;
  };
  const moves = [];
  const focused = [];
  const captured = [];
  let picker = null;
  picker = createShadowPicker(doc, {
    label: 'Shadow direction',
    onMove: onMove ?? ((point) => {
      moves.push(point);
      if (wire) picker.set(point, shadowText(shadowAt(point.x, point.y, HEX))); // as the editor does
    }),
  });
  doc.body.append(picker.element);
  const svg = picker.element.find((n) => n.getAttribute('role') === 'application')[0];
  const part = (name) => svg.find((n) => n.getAttribute('class') === name)[0];
  const box = { ...BOX };
  svg.getBoundingClientRect = () => box;
  svg.setPointerCapture = (id) => {
    if (!capture) throw new Error('InvalidStateError');
    captured.push(id);
  };
  svg.focus = (opts) => {
    focused.push(opts);
    doc.activeElement = svg;
  };
  const num = (el, name) => Number(el.getAttribute(name));
  return {
    doc, picker, svg, moves, focused, captured, box, part,
    words: picker.element.byClass('shp-value')[0],
    status: picker.element.byClass('shp-status')[0],
    dot: () => ({ x: num(part('shp-dot'), 'cx'), y: num(part('shp-dot'), 'cy') }),
    end: () => ({ x: num(part('shp-line'), 'x2'), y: num(part('shp-line'), 'y2') }),
    press: (x, y, props = {}) => svg.fire('pointerdown', { button: 0, isPrimary: true, pointerId: 1, ...client(x, y), ...props }),
    drag: (x, y, props = {}) => svg.fire('pointermove', { pointerId: 1, ...client(x, y), ...props }),
    lose: (pointerId = 1) => svg.fire('lostpointercapture', { pointerId }),
    key: (key, props = {}) => svg.fire('keydown', { key, ...props }),
  };
}

describe('the circle', () => {
  test('is a named application with one tab stop, described by the words, under its caption', () => {
    const w = world();
    assert.equal(w.picker.element.className, 'shadow-picker');
    assert.equal(w.picker.element.children[0].className, 'flabel');
    assert.equal(w.picker.element.children[0].textContent, 'Shadow direction');
    assert.equal(w.svg.getAttribute('tabindex'), '0');
    assert.equal(w.svg.getAttribute('aria-label'), 'Shadow direction');
    assert.equal(w.svg.getAttribute('viewBox'), '0 0 200 200');
    assert.equal(w.svg.getAttribute('aria-describedby'), w.words.id);
    assert.notEqual(w.words.id, '');
    assert.equal(w.words.textContent, '');
    assert.equal(w.words.getAttribute('aria-live'), null, 'the visible words are not live');
    assert.equal(w.status.getAttribute('role'), 'status');
    assert.equal(w.status.textContent, '');
    assert.equal(w.picker.element.find((n) => n.getAttribute('tabindex') !== null).length, 1);
  });

  test("holds F3's circle, center, line, arrowhead and dot as svg elements, with no url()", () => {
    const w = world();
    assert.deepEqual(w.svg.children.map((n) => n.getAttribute('class')), ['shp-circle', 'shp-center', 'shp-line', 'shp-arrow', 'shp-dot']);
    for (const el of [w.svg, ...w.svg.children]) assert.equal(el.namespace, SVG_NS, el.getAttribute('class'));
    for (const el of [w.svg, ...w.svg.children]) for (const [name, value] of el.attrs) assert.doesNotMatch(value, /url\(/, name);
    assert.equal(w.part('shp-circle').getAttribute('r'), '96');
    assert.equal(w.part('shp-dot').getAttribute('r'), '10');
  });

  test("starts with the dot where the default shadow's is", () => {
    const w = world();
    assert.deepEqual(w.dot(), { x: 100, y: 120 });
    assert.deepEqual(w.end(), { x: 100, y: 192 });
  });

  test('two pickers have their own ids', () => {
    assert.notEqual(world().words.id, world().words.id);
  });

  test('a mistake of the caller is a TypeError that names it', () => {
    const { doc } = createFakeUiDom();
    const good = { label: 'Shadow direction', onMove() {} };
    delete doc.createElementNS; // the shared fake has one since the theme editor mounts the picker
    assert.throws(() => createShadowPicker(doc, good), /createShadowPicker: doc/, 'a document without createElementNS');
    doc.createElementNS = (ns, tag) => doc.createElement(tag);
    assert.throws(() => createShadowPicker(doc, null), /createShadowPicker: options/);
    assert.throws(() => createShadowPicker(doc, { ...good, label: '' }), /createShadowPicker: label/);
    assert.throws(() => createShadowPicker(doc, { ...good, onMove: 1 }), /createShadowPicker: onMove/);
    const p = createShadowPicker(doc, good);
    for (const point of [null, {}, { x: 1 }, { x: NaN, y: 1 }, { x: '1', y: 1 }]) assert.throws(() => p.set(point, 'a'), /set: point/);
    assert.throws(() => p.set({ x: 1, y: 1 }, null), /set: text/);
  });
});

describe('set', () => {
  test('puts the dot, the line and the arrowhead, shows the words, and moves nothing of the caller', () => {
    const w = world();
    w.picker.set({ x: 140, y: 100 }, 'right');
    assert.deepEqual(w.dot(), { x: 140, y: 100 });
    assert.deepEqual(w.end(), { x: 192, y: 100 });
    assert.equal(w.part('shp-arrow').getAttribute('transform'), 'translate(192 100) rotate(0)');
    w.picker.set({ x: 100, y: 40 }, 'up');
    assert.equal(w.part('shp-arrow').getAttribute('transform'), 'translate(100 8) rotate(-90)');
    assert.equal(w.words.textContent, 'up');
    assert.equal(w.status.textContent, '');
    assert.deepEqual(w.moves, []);
  });

  test('clamps a point outside the circle', () => {
    const w = world();
    w.picker.set({ x: 500, y: 100 }, 'far');
    assert.deepEqual(w.dot(), { x: 192, y: 100 });
  });
});

describe('the pointer', () => {
  test('a press puts the dot at the pointer, takes the focus and captures the pointer', () => {
    const w = world();
    const e = w.press(150, 60, { pointerId: 7 });
    assert.equal(e.defaultPrevented, true);
    assert.deepEqual(w.captured, [7]);
    assert.deepEqual(w.focused, [{ preventScroll: true }]);
    assert.equal(w.moves.length, 1);
    near(w.moves[0].x, 150, 'x');
    near(w.moves[0].y, 60, 'y');
    assert.ok(Object.isFrozen(w.moves[0]));
    near(w.dot().x, 150, 'dot');
    near(w.dot().y, 60, 'dot');
  });

  test('a press or a drag outside the circle is clamped to it, and gives the shadow the raw point would give', () => {
    const w = world();
    w.press(190, 190);
    w.drag(-400, 30);
    assert.equal(w.moves.length, 2);
    for (const [point, raw] of [[w.moves[0], [190, 190]], [w.moves[1], [-400, 30]]]) {
      near(dist(point), 92, 'radius');
      assert.equal(shadowAt(point.x, point.y, HEX), shadowAt(...raw, HEX));
    }
  });

  test('another button and a second finger are left alone', () => {
    const w = world();
    for (const props of [{ button: 2 }, { button: 1 }, { isPrimary: false, pointerId: 2 }]) {
      const e = w.press(150, 100, props);
      assert.equal(e.defaultPrevented, false, JSON.stringify(props));
      w.drag(160, 100, { pointerId: props.pointerId ?? 1 });
    }
    assert.deepEqual(w.moves, []);
    assert.deepEqual(w.captured, []);
    assert.deepEqual(w.dot(), { x: 100, y: 120 });
  });

  test('a drag follows the pointer that pressed, until the capture is lost', () => {
    const w = world();
    w.drag(150, 100);
    assert.deepEqual(w.moves, [], 'a move without a press');
    w.press(120, 100);
    w.drag(150, 100);
    w.drag(30, 30, { pointerId: 2 });
    w.lose(2);
    w.drag(160, 100);
    assert.equal(w.moves.length, 3);
    near(w.dot().x, 160, 'dot');
    w.lose(1);
    w.drag(30, 30);
    assert.equal(w.moves.length, 3);
    w.press(100, 100);
    w.drag(110, 100);
    assert.equal(w.moves.length, 5, 'a new press drags again');
  });

  test('when the capture fails, the press places the dot and no drag begins', () => {
    const w = world({ capture: false });
    w.press(150, 100);
    w.drag(30, 30);
    assert.equal(w.moves.length, 1);
    near(w.dot().x, 150, 'dot');
  });

  test('an svg with no size takes no press', () => {
    const w = world();
    w.box.width = 0;
    w.box.height = 0;
    const e = w.press(150, 100);
    assert.equal(e.defaultPrevented, false);
    assert.deepEqual(w.moves, []);
  });
});

describe('the keys', () => {
  test('an arrow moves the dot 5 units from where it is shown, and is prevented', () => {
    for (const [key, x, y] of [['ArrowLeft', 135, 110], ['ArrowRight', 145, 110], ['ArrowUp', 140, 105], ['ArrowDown', 140, 115]]) {
      const w = world();
      w.picker.set({ x: 140, y: 110 }, 'shown');
      const e = w.key(key);
      assert.equal(e.defaultPrevented, true, key);
      assert.deepEqual(w.moves, [{ x, y }], key);
      assert.deepEqual(w.dot(), { x, y }, key);
    }
  });

  test("over the default shadow it starts at that dot; presses add up, after a pointer's too", () => {
    const w = world();
    w.picker.set(pointOf(null), THEME_WORDS.defaultShadow);
    w.key('ArrowRight');
    w.key('ArrowRight', { repeat: true });
    assert.deepEqual(w.dot(), { x: 110, y: 120 });
    w.press(60, 100);
    w.lose();
    w.key('ArrowDown');
    near(w.dot().x, 60, 'x');
    near(w.dot().y, 105, 'y');
  });

  test('at the rim the dot stays on the circle and the key is still prevented', () => {
    const w = world();
    w.picker.set({ x: 192, y: 100 }, 'rim');
    for (const key of ['ArrowRight', 'ArrowUp']) {
      const e = w.key(key);
      assert.equal(e.defaultPrevented, true, key);
      near(dist(w.dot()), 92, key);
    }
    assert.equal(w.moves.length, 2);
  });

  test('Ctrl, Alt or Meta with an arrow, and every other key, do nothing and prevent nothing', () => {
    const w = world();
    const presses = [];
    for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) for (const mod of ['ctrlKey', 'altKey', 'metaKey']) presses.push([key, { [mod]: true }]);
    for (const key of ['Escape', 'Enter', ' ', 'Tab', 'Home', 'PageDown', 'a', 'constructor', '__proto__']) presses.push([key, {}]);
    for (const [key, props] of presses) {
      const e = w.key(key, props);
      assert.equal(e.defaultPrevented, false, `${key} ${JSON.stringify(props)}`);
    }
    assert.deepEqual(w.moves, []);
    assert.deepEqual(w.dot(), { x: 100, y: 120 });
  });
});

describe('the words', () => {
  test('the default shadow, a shadow of the circle and a custom one', () => {
    const w = world({ wire: true });
    w.picker.set(pointOf(null), shadowText(null));
    assert.equal(w.words.textContent, 'Default shadow');
    w.key('ArrowRight');
    assert.equal(w.words.textContent, '4 px down, 1 px right, blur 14 px');
    const custom = 'inset 2px 2px 4px #000000';
    w.picker.set(pointOf(custom), shadowText(custom));
    assert.equal(w.words.textContent, 'Custom shadow, kept until you move the dot');
  });

  test('the status is empty after a load and a drag, and filled after an arrow', () => {
    const w = world({ wire: true });
    w.picker.set(pointOf(null), shadowText(null));
    assert.equal(w.status.textContent, '', 'a load');
    w.press(100, 130);
    w.drag(100, 150);
    w.lose();
    assert.equal(w.status.textContent, '', 'a drag');
    w.key('ArrowUp');
    assert.equal(w.status.textContent, w.words.textContent);
    assert.notEqual(w.status.textContent, '');
    w.press(150, 150);
    assert.equal(w.status.textContent, '', 'a press after an arrow');
  });

  test("a press that gives the arrow's words again leaves the status empty", () => {
    const w = world({ wire: true });
    w.key('ArrowRight');
    const said = w.status.textContent;
    w.press(105, 120);
    assert.equal(w.words.textContent, said);
    assert.equal(w.status.textContent, '');
  });

  test("a later set of the caller's clears older words and never says new ones", () => {
    const w = world({ wire: true });
    w.key('ArrowRight');
    const said = w.status.textContent;
    w.picker.set(w.dot(), said);
    assert.equal(w.status.textContent, said, 'the same words again (a repaint) change nothing');
    w.picker.set(pointOf(null), shadowText(null));
    assert.equal(w.status.textContent, '', 'a reset');
  });

  test('a caller that throws in onMove leaves no later set said', () => {
    const w = world({ onMove: () => { throw new Error('boom'); } });
    assert.throws(() => w.key('ArrowRight'), /boom/);
    w.picker.set({ x: 100, y: 100 }, 'loaded');
    assert.equal(w.status.textContent, '');
  });
});
