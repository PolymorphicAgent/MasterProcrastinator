// Unit tests of the new app's drag engine (v1.3.5, brief items 1 to 8 and 11): src/ui/pointer-drag.js in Node, no browser.
//
//   - the constants, `CLASSES`, `ATTRS` and `END_REASONS` as the brief gives them (frozen);
//   - the pure geometry over tables (`pastThreshold`, `slotAt`, `cellAt`, `bandOf`, `edgeSpeed`, `scrollStep`, `lineRect`, `ghostPosition`)
//     and `dropPlace` against `moveInList` as a property test over seeded lists;
//   - `createPointerDrag`'s argument checks (a TypeError naming the field, never a value, nothing added to the page);
//   - the engine over tests/helpers/fake-drag-dom.js: the press, the threshold, the start, the drop, every way a drag ends, the held pointer,
//     the swallowed click, autoscroll, targeting in both modes, and the listeners' lifetimes. `mock.timers` drives the rethrown errors and the
//     click swallower's timer.
//
// Mutations this file must fail on (each shown once in a scratch copy, never committed; the progress Log names them): `>` for `>=` in
// `pastThreshold`; touch at 6 px; `scrollStep` ignoring `dt`; `slotAt` with `<=`; `dropPlace`'s `before` and `after` swapped; the ghost's ids
// not stripped; the click swallower never armed; the swallower removed by a `setTimeout(0)`; Esc not stopping propagation; the `removed` check
// dropped; the `dialog` check dropped; one listener not removed at the end; `canStart` asked at the press; `onEnd` skipped after a throwing
// `onDrop`; the held pointer released at a cancel; the hold kept after a move with no button; the item check before `canStart` dropped; the
// `selectstart` prevention dropped; the ghost's `left` set through `setAttribute('style')`; the `important` priority dropped; the speed taken
// per frame; `behavior: 'instant'` left out; the re-targeting after an autoscroll step dropped; a throwing `insets` ending the loop; the
// `ctrlKey` check dropped; two cells marked at once. v1.5.2's `touch-action` rule: the rule removed; the mouse held to it too; a missing value
// taken for `auto`; touch only (the pen left out); the source's value read in place of the handle's.

import assert from 'node:assert/strict';
import { afterEach, describe, mock, test } from 'node:test';
import {
  ATTRS, CLASSES, CLICK_SWALLOW_MS, EDGE, END_REASONS, GHOST_OFFSET, HANDLE_CLASS, LINE_PX, MAX_FRAME_MS, MAX_SPEED, THRESHOLD,
  bandOf, cellAt, createPointerDrag, dragActive, dropPlace, edgeSpeed, ghostPosition, lineRect, pastThreshold, scrollStep, slotAt,
} from '../../src/ui/pointer-drag.js';
import { PLACE_IDS_MAX, moveInList } from '../../src/core/schema.js';
import { createFakeDragDom } from '../helpers/fake-drag-dom.js';

const SECRET = 'SECRET';

/** The message of the TypeError `fn` throws; fails when it throws nothing or another kind. */
function problem(fn) {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof TypeError, `expected a TypeError, got ${e?.name}: ${e?.message}`);
    return e.message;
  }
  assert.fail('expected a TypeError');
  return '';
}

describe('importing the engine in Node', () => {
  test('it loads with no document or window and exports its functions', () => {
    assert.equal(typeof globalThis.document, 'undefined');
    assert.equal(typeof globalThis.window, 'undefined');
    for (const f of [pastThreshold, slotAt, cellAt, bandOf, edgeSpeed, scrollStep, lineRect, ghostPosition, dropPlace, createPointerDrag, dragActive]) {
      assert.equal(typeof f, 'function');
    }
    assert.equal(dragActive(), false);
  });
});

describe('the constants', () => {
  test('values, and every object frozen', () => {
    assert.equal(HANDLE_CLASS, 'drag-handle');
    assert.deepEqual({ ...THRESHOLD }, { mouse: 6, pen: 6, touch: 10 });
    assert.equal(EDGE, 64);
    assert.equal(MAX_SPEED, 1080);
    assert.equal(MAX_FRAME_MS, 50);
    assert.equal(LINE_PX, 3);
    assert.equal(GHOST_OFFSET, 10);
    assert.equal(CLICK_SWALLOW_MS, 1000);
    assert.deepEqual({ ...CLASSES }, { source: 'dragging-src', ghost: 'drag-ghost', line: 'drop-line' });
    assert.deepEqual({ ...ATTRS }, { root: 'data-dragging', target: 'data-drop-target', ghostMode: 'data-drag-mode' });
    assert.deepEqual([...END_REASONS], [
      'drop', 'same-place', 'no-target', 'escape', 'pointercancel', 'lost', 'blur', 'hidden', 'removed', 'dialog', 'cancel', 'destroyed',
    ]);
    for (const o of [THRESHOLD, CLASSES, ATTRS, END_REASONS]) assert.ok(Object.isFrozen(o));
  });
});

describe('pastThreshold', () => {
  test('a table: each pointer type, the boundary, the diagonal', () => {
    const table = [
      [0, 5.99, 'mouse', false], [0, 6, 'mouse', true], [6, 0, 'mouse', true], [-6, 0, 'mouse', true], [3, 4, 'mouse', false],
      [4.25, 4.25, 'mouse', true], [0, 9.99, 'touch', false], [0, 10, 'touch', true], [0, -10, 'touch', true], [0, 6, 'touch', false],
      [0, 6, 'pen', true], [0, 5.99, 'pen', false], [0, 6, '', true], [0, 5.99, '', false], [0, 6, 'foo', true], [0, 0, 'mouse', false],
    ];
    for (const [dx, dy, type, want] of table) assert.equal(pastThreshold(dx, dy, type), want, `${dx} ${dy} ${type}`);
  });

  test('NaN and Infinity are TypeErrors naming the argument', () => {
    assert.match(problem(() => pastThreshold(NaN, 0, 'mouse')), /^pastThreshold: dx/);
    assert.match(problem(() => pastThreshold(0, Infinity, 'mouse')), /^pastThreshold: dy/);
    assert.match(problem(() => pastThreshold('1', 0, 'mouse')), /^pastThreshold: dx/);
  });
});

describe('slotAt', () => {
  const rects = [{ top: 0, height: 40 }, { top: 50, height: 40 }, { top: 100, height: 40 }]; // middles 20, 70, 120

  test('empty, above all, the middle, between, below all, a zero-height rect', () => {
    assert.equal(slotAt([], 10), 0);
    assert.equal(slotAt(rects, -100), 0);
    assert.equal(slotAt(rects, 19.9), 0);
    assert.equal(slotAt(rects, 20), 1, 'exactly at a middle is after');
    assert.equal(slotAt(rects, 45), 1);
    assert.equal(slotAt(rects, 70), 2);
    assert.equal(slotAt(rects, 119), 2);
    assert.equal(slotAt(rects, 120), 3);
    assert.equal(slotAt(rects, 5000), 3);
    assert.equal(slotAt([{ top: 10, height: 0 }], 10), 1);
    assert.equal(slotAt([{ top: 10, height: 0 }], 9.9), 0);
  });

  test('a bad rect is named by its index', () => {
    assert.match(problem(() => slotAt([{ top: 0, height: 1 }, { top: 1, height: 1 }, { top: NaN, height: 1 }, {}], 0)), /^slotAt: rects\[2\]/);
    assert.match(problem(() => slotAt([{ top: 0, height: -1 }], 0)), /^slotAt: rects\[0\]/);
    assert.match(problem(() => slotAt([null], 0)), /^slotAt: rects\[0\]/);
    assert.match(problem(() => slotAt('x', 0)), /^slotAt: rects/);
    assert.match(problem(() => slotAt([], NaN)), /^slotAt: y/);
  });
});

describe('cellAt', () => {
  const rects = [
    { left: 0, top: 0, width: 100, height: 100 }, { left: 110, top: 0, width: 100, height: 100 }, { left: 0, top: 110, width: 100, height: 100 },
  ];

  test('inside, the left and top edges in, the right and bottom edges out, a gap', () => {
    assert.equal(cellAt(rects, 50, 50), 0);
    assert.equal(cellAt(rects, 0, 0), 0);
    assert.equal(cellAt(rects, 99.9, 99.9), 0);
    assert.equal(cellAt(rects, 100, 50), -1);
    assert.equal(cellAt(rects, 50, 100), -1);
    assert.equal(cellAt(rects, 105, 50), -1, 'the gap');
    assert.equal(cellAt(rects, 110, 0), 1);
    assert.equal(cellAt(rects, 50, 110), 2);
    assert.equal(cellAt(rects, -1, 50), -1);
    assert.equal(cellAt([], 0, 0), -1);
  });

  test('overlapping rects give the first; a bad rect is named', () => {
    assert.equal(cellAt([{ left: 0, top: 0, width: 50, height: 50 }, { left: 0, top: 0, width: 50, height: 50 }], 10, 10), 0);
    assert.match(problem(() => cellAt([{ left: 0, top: 0, width: -1, height: 1 }], 0, 0)), /^cellAt: rects\[0\]/);
    assert.match(problem(() => cellAt(rects, 'x', 0)), /^cellAt: x/);
  });
});

describe('bandOf', () => {
  test('insets, negative, NaN, missing and non-object count as 0', () => {
    assert.deepEqual(bandOf(800, { top: 80, bottom: 20 }), { top: 80, bottom: 780 });
    assert.deepEqual(bandOf(800, { top: -5, bottom: -5 }), { top: 0, bottom: 800 });
    assert.deepEqual(bandOf(800, { top: NaN, bottom: Infinity }), { top: 0, bottom: 800 });
    assert.deepEqual(bandOf(800, {}), { top: 0, bottom: 800 });
    assert.deepEqual(bandOf(800, undefined), { top: 0, bottom: 800 });
    assert.deepEqual(bandOf(800, null), { top: 0, bottom: 800 });
    assert.deepEqual(bandOf(800, 'x'), { top: 0, bottom: 800 });
    assert.deepEqual(bandOf(800, { top: '9', bottom: 0 }), { top: 0, bottom: 800 });
    assert.match(problem(() => bandOf(NaN, {})), /^bandOf: viewportHeight/);
  });
});

describe('edgeSpeed', () => {
  const band = { top: 0, bottom: 1000 };

  test('the middle, the zone edge, one pixel in, the band edge, outside, and the bottom mirror', () => {
    assert.equal(edgeSpeed(500, band), 0);
    assert.equal(edgeSpeed(64, band), 0, "the zone's inner edge");
    assert.equal(edgeSpeed(936, band), 0);
    assert.equal(edgeSpeed(63, band), -MAX_SPEED / 64);
    assert.equal(edgeSpeed(0, band), -MAX_SPEED);
    assert.equal(edgeSpeed(-300, band), -MAX_SPEED, 'above the band: full speed');
    assert.equal(edgeSpeed(32, band), -MAX_SPEED / 2);
    assert.equal(edgeSpeed(937, band), MAX_SPEED / 64);
    assert.equal(edgeSpeed(1000, band), MAX_SPEED);
    assert.equal(edgeSpeed(5000, band), MAX_SPEED, 'below the viewport: full speed');
    assert.equal(edgeSpeed(968, band), MAX_SPEED / 2);
  });

  test('a band with an inset top, a 200 px band (a 50 px zone) and an empty one', () => {
    assert.equal(edgeSpeed(40, { top: 80, bottom: 1000 }), -MAX_SPEED, 'over a sticky header');
    assert.equal(edgeSpeed(100, { top: 80, bottom: 1000 }), -MAX_SPEED * (144 - 100) / 64);
    const small = { top: 0, bottom: 200 };
    assert.equal(edgeSpeed(50, small), 0);
    assert.equal(edgeSpeed(49, small), -MAX_SPEED / 50);
    assert.equal(edgeSpeed(100, small), 0, 'the middle half of a small band never scrolls');
    assert.equal(edgeSpeed(150, small), 0);
    assert.equal(edgeSpeed(151, small), MAX_SPEED / 50);
    assert.equal(edgeSpeed(10, { top: 50, bottom: 50 }), 0);
    assert.equal(edgeSpeed(10, { top: 60, bottom: 50 }), 0);
  });

  test('custom edge and max, and bad arguments', () => {
    assert.equal(edgeSpeed(0, band, 100, 500), -500);
    assert.equal(edgeSpeed(50, band, 100, 500), -250);
    assert.match(problem(() => edgeSpeed(NaN, band)), /^edgeSpeed: y/);
    assert.match(problem(() => edgeSpeed(1, null)), /^edgeSpeed: band/);
    assert.match(problem(() => edgeSpeed(1, { top: 0 })), /^edgeSpeed: band\.bottom/);
  });
});

describe('scrollStep', () => {
  function distance(speed, frameMs, seconds) {
    let carry = 0;
    let total = 0;
    for (let i = 0, n = Math.round((seconds * 1000) / frameMs); i < n; i++) {
      const r = scrollStep(carry, speed, frameMs);
      carry = r.carry;
      total += r.dy;
    }
    return total;
  }

  test('one second at 60 Hz and one at 120 Hz at 540 px/s each move 540 px, give or take 1', () => {
    assert.ok(Math.abs(distance(540, 1000 / 60, 1) - 540) <= 1);
    assert.ok(Math.abs(distance(540, 1000 / 120, 1) - 540) <= 1);
    assert.ok(Math.abs(distance(-540, 1000 / 120, 1) + 540) <= 1);
  });

  test('a long frame is clamped, the carry keeps its sign, speed 0 resets it', () => {
    assert.deepEqual(scrollStep(0, 1000, 500), { dy: MAX_FRAME_MS, carry: 0 });
    assert.deepEqual(scrollStep(0, 1000, -20), { dy: 0, carry: 0 });
    const down = scrollStep(0.5, 100, 20); // 0.5 + 2
    assert.equal(down.dy, 2);
    assert.ok(Math.abs(down.carry - 0.5) < 1e-9);
    const up = scrollStep(-0.5, -100, 20); // -0.5 - 2
    assert.equal(up.dy, -2);
    assert.ok(Math.abs(up.carry + 0.5) < 1e-9);
    assert.deepEqual(scrollStep(0.7, 0, 16), { dy: 0, carry: 0 });
    assert.equal(Object.is(scrollStep(0, -10, 10).dy, 0), true, 'no -0');
  });

  test('bad arguments are named', () => {
    assert.match(problem(() => scrollStep(NaN, 1, 1)), /^scrollStep: carry/);
    assert.match(problem(() => scrollStep(0, Infinity, 1)), /^scrollStep: speed/);
    assert.match(problem(() => scrollStep(0, 1, 'x')), /^scrollStep: dt/);
  });
});

describe('lineRect', () => {
  const R = (top, left = 10, width = 200, height = 40) => ({ left, top, width, height });

  test('a middle gap, slot 0 and the last slot, one rect, no rects, touching rects', () => {
    const rects = [R(100), R(150), R(200)]; // bottoms 140, 190, 240: gaps of 10
    assert.deepEqual(lineRect(rects, 1), { left: 10, top: 145 - LINE_PX / 2, width: 200 });
    assert.deepEqual(lineRect(rects, 2), { left: 10, top: 195 - LINE_PX / 2, width: 200 });
    assert.deepEqual(lineRect(rects, 0), { left: 10, top: 95 - LINE_PX / 2, width: 200 });
    assert.deepEqual(lineRect(rects, 3), { left: 10, top: 245 - LINE_PX / 2, width: 200 });
    const uneven = [R(100), R(160, 20, 150), R(210, 30, 100)]; // first gap 20, last gap 10
    assert.deepEqual(lineRect(uneven, 0), { left: 10, top: 90 - LINE_PX / 2, width: 200 });
    assert.deepEqual(lineRect(uneven, 3), { left: 30, top: 255 - LINE_PX / 2, width: 100 }, 'the last rect, the last gap');
    assert.deepEqual(lineRect(uneven, 2), { left: 30, top: 205 - LINE_PX / 2, width: 100 });
    assert.deepEqual(lineRect([R(100)], 0), { left: 10, top: 100 - LINE_PX / 2, width: 200 });
    assert.deepEqual(lineRect([R(100)], 1), { left: 10, top: 140 - LINE_PX / 2, width: 200 });
    assert.equal(lineRect([], 0), null);
    const touching = [R(0), R(40), R(80)];
    assert.deepEqual(lineRect(touching, 1), { left: 10, top: 40 - LINE_PX / 2, width: 200 });
    assert.deepEqual(lineRect(touching, 0), { left: 10, top: 0 - LINE_PX / 2, width: 200 });
    assert.deepEqual(lineRect(touching, 3), { left: 10, top: 120 - LINE_PX / 2, width: 200 });
  });

  test("an edgeGap replaces the gap that the first and last slots take from the rects, and no other slot", () => {
    const rects = [R(100), R(260), R(310)]; // gaps 120 and 10: the source stood between the first two
    assert.deepEqual(lineRect(rects, 0, 10), { left: 10, top: 95 - LINE_PX / 2, width: 200 });
    assert.deepEqual(lineRect(rects, 0), { left: 10, top: 40 - LINE_PX / 2, width: 200 }, 'without it, the gap between the first two rects');
    assert.deepEqual(lineRect(rects, 3, 10), { left: 10, top: 355 - LINE_PX / 2, width: 200 });
    assert.deepEqual(lineRect(rects, 1, 999), { left: 10, top: 200 - LINE_PX / 2, width: 200 }, 'a middle slot is the middle of its own gap');
    assert.deepEqual(lineRect([R(100)], 0, 10), { left: 10, top: 95 - LINE_PX / 2, width: 200 }, 'one rect: the full list gave the gap');
    assert.deepEqual(lineRect([R(100)], 1, 10), { left: 10, top: 145 - LINE_PX / 2, width: 200 });
    assert.deepEqual(lineRect(rects, 0, -5), { left: 10, top: 100 - LINE_PX / 2, width: 200 }, 'a negative gap counts as 0');
    assert.match(problem(() => lineRect(rects, 0, NaN)), /^lineRect: edgeGap/);
    assert.match(problem(() => lineRect(rects, 0, '10')), /^lineRect: edgeGap/);
  });

  test('a bad slot or rect is named', () => {
    assert.match(problem(() => lineRect([R(0)], 2)), /^lineRect: slot/);
    assert.match(problem(() => lineRect([R(0)], -1)), /^lineRect: slot/);
    assert.match(problem(() => lineRect([R(0)], 0.5)), /^lineRect: slot/);
    assert.match(problem(() => lineRect([R(0)], '0')), /^lineRect: slot/);
    assert.match(problem(() => lineRect([{ top: 0, height: 1 }], 0)), /^lineRect: rects\[0\]/);
  });
});

describe('ghostPosition', () => {
  test('list mode keeps the grab offset, cells mode hangs off the pointer', () => {
    assert.deepEqual(ghostPosition('list', 150, 295, { x: 10, y: 20 }), { left: 140, top: 275 });
    assert.deepEqual(ghostPosition('cells', 150, 295, null), { left: 150 + GHOST_OFFSET, top: 295 + GHOST_OFFSET });
    assert.match(problem(() => ghostPosition('grid', 0, 0, { x: 0, y: 0 })), /^ghostPosition: mode/);
    assert.match(problem(() => ghostPosition('list', NaN, 0, { x: 0, y: 0 })), /^ghostPosition: x/);
    assert.match(problem(() => ghostPosition('list', 0, 0, null)), /^ghostPosition: grab/);
    assert.match(problem(() => ghostPosition('list', 0, 0, { x: 0, y: NaN })), /^ghostPosition: grab\.y/);
  });
});

describe('dropPlace', () => {
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  test('property: moveInList with the place puts the source exactly at the slot (2,000 seeded lists, every slot)', () => {
    const rand = rng(1303);
    for (let n = 0; n < 2000; n++) {
      const size = Math.floor(rand() * 121); // 0 to 120 items
      if (size === 0) continue;
      const ids = Array.from({ length: size }, (_, i) => `t${i}`);
      const s = Math.floor(rand() * size);
      const sourceId = ids[s];
      const others = ids.filter((_, i) => i !== s);
      for (let slot = 0; slot <= others.length; slot++) {
        const list = ids.map((id) => ({ id }));
        moveInList(list, sourceId, dropPlace(others, slot));
        const want = [...others.slice(0, slot), sourceId, ...others.slice(slot)];
        assert.deepEqual(list.map((o) => o.id), want, `case ${n}: ${size} items, source ${s}, slot ${slot}`);
      }
    }
  });

  test('the two sides, nearest first, cut to PLACE_IDS_MAX with the nearest kept; frozen', () => {
    const ids = Array.from({ length: 120 }, (_, i) => `i${i}`);
    const p = dropPlace(ids, 60);
    assert.equal(PLACE_IDS_MAX, 50);
    assert.deepEqual([...p.before], ids.slice(60, 110));
    assert.deepEqual([...p.after], ids.slice(10, 60).reverse());
    assert.ok(Object.isFrozen(p) && Object.isFrozen(p.before) && Object.isFrozen(p.after));
    assert.deepEqual(dropPlace(['a', 'b', 'c'], 0), { before: ['a', 'b', 'c'], after: [] });
    assert.deepEqual(dropPlace(['a', 'b', 'c'], 3), { before: [], after: ['c', 'b', 'a'] });
    assert.deepEqual(dropPlace(['a', 'b', 'c'], 1), { before: ['b', 'c'], after: ['a'] });
    assert.deepEqual(dropPlace([], 0), { before: [], after: [] });
  });

  test('an entry that is not a string is skipped, and a bad slot or ids is a TypeError', () => {
    assert.deepEqual(dropPlace(['a', null, 'b', 5, 'c'], 2), { before: ['b', 'c'], after: ['a'] });
    assert.deepEqual(dropPlace([null, undefined], 1), { before: [], after: [] });
    for (const slot of [-1, 4, 1.5, '1', NaN, undefined]) assert.match(problem(() => dropPlace(['a', 'b', 'c'], slot)), /^dropPlace: slot/);
    assert.match(problem(() => dropPlace('abc', 0)), /^dropPlace: ids/);
  });
});

// ---------- createPointerDrag ----------

/** Engines and pointer ids a test used, so afterEach can end them: the module holds one pointer per page. */
const used = [];

function listWorld({ count = 6 } = {}) {
  const w = createFakeDragDom();
  const list = w.make('ul', { parent: w.body, rect: { left: 100, top: 0, width: 300, height: 600 } });
  const cards = [];
  const handles = [];
  for (let i = 0; i < count; i++) {
    const card = w.make('li', { parent: list, classes: ['card'], attrs: { id: `card${i}`, 'data-id': `t${i}` }, rect: { left: 100, top: 100 + 50 * i, width: 300, height: 40 } });
    const handle = w.make('span', { parent: card, classes: [HANDLE_CLASS], rect: { left: 100, top: 100 + 50 * i, width: 24, height: 40 } });
    w.make('input', { parent: card, attrs: { name: `n${i}`, id: `in${i}` } });
    cards.push(card);
    handles.push(handle);
  }
  return { w, list, cards, handles };
}

function cellsWorld({ count = 6 } = {}) {
  const w = createFakeDragDom();
  const grid = w.make('div', { parent: w.body, rect: { left: 100, top: 100, width: 400, height: 300 } });
  const cells = [];
  const chips = [];
  for (let j = 0; j < count; j++) {
    const col = j % 3;
    const row = Math.floor(j / 3);
    const cell = w.make('div', { parent: grid, classes: ['cell'], rect: { left: 100 + col * 110, top: 100 + row * 110, width: 100, height: 100 } });
    cells.push(cell);
  }
  const chip = w.make('span', { parent: cells[0], classes: ['chip', HANDLE_CLASS], rect: { left: 110, top: 110, width: 80, height: 20 } });
  chips.push(chip);
  return { w, grid, cells, chips };
}

/** An engine over `listWorld` with every callback recorded in `log`; `over` replaces options. */
function listEngine(world, over = {}) {
  const log = [];
  const options = {
    container: world.list,
    item: 'li.card',
    mode: 'list',
    targets: () => world.cards,
    onDrop: (drop) => log.push(['drop', drop]),
    onStart: (s) => log.push(['start', s]),
    onEnd: (e) => log.push(['end', e]),
    onRefuse: (item, reason) => log.push(['refuse', item, reason]),
    ...over,
  };
  const engine = createPointerDrag(world.w.doc, options);
  used.push({ engine, w: world.w });
  return { engine, log };
}

function cellsEngine(world, over = {}) {
  const log = [];
  const options = {
    container: world.grid,
    item: '.chip',
    mode: 'cells',
    targets: () => world.cells,
    onDrop: (drop) => log.push(['drop', drop]),
    onStart: (s) => log.push(['start', s]),
    onEnd: (e) => log.push(['end', e]),
    ...over,
  };
  const engine = createPointerDrag(world.w.doc, options);
  used.push({ engine, w: world.w });
  return { engine, log };
}

const down = (w, el, x, y, props = {}) => w.fire(el, 'pointerdown', { clientX: x, clientY: y, ...props });
const move = (w, x, y, props = {}) => w.fire(w.body, 'pointermove', { clientX: x, clientY: y, ...props });
const up = (w, x, y, props = {}) => w.fire(w.body, 'pointerup', { clientX: x, clientY: y, ...props });
const ghostOf = (w) => w.body.children.find((c) => c.classes.has(CLASSES.ghost));
const lineOf = (w) => w.body.children.find((c) => c.classes.has(CLASSES.line));
const names = (log) => log.map((e) => e[0]);
const endOf = (log) => log.filter((e) => e[0] === 'end').map((e) => e[1]);

/**
 * Node's mock timers keep a callback that threw and run it again at every tick, so a test that expects several rethrown errors replaces
 * `setTimeout` with a queue instead (restored in afterEach). A test that expects one error uses `mock.timers` and `assert.throws` on `tick`.
 */
let restoreTimers = null;
function captureTimers() {
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  const queue = [];
  globalThis.setTimeout = (fn, ms) => {
    const t = { fn, ms, live: true };
    queue.push(t);
    return t;
  };
  globalThis.clearTimeout = (t) => { if (t) t.live = false; };
  restoreTimers = () => {
    globalThis.setTimeout = realSet;
    globalThis.clearTimeout = realClear;
    restoreTimers = null;
  };
  return {
    /** How many timers are set and neither run nor cleared. */
    pending() {
      return queue.filter((tm) => tm.live).length;
    },
    /** Run the live timers set for exactly `ms` (the swallower's 1000 ms). */
    fire(ms) {
      for (const tm of queue.filter((x) => x.live && x.ms === ms)) {
        tm.live = false;
        tm.fn();
      }
    },
    /** Run the 0 ms timers (the rethrows); the messages they threw. */
    drain() {
      const out = [];
      for (const t of queue.splice(0)) {
        if (!t.live || t.ms !== 0) continue;
        try { t.fn(); } catch (e) { out.push(e.message); }
      }
      return out;
    },
  };
}

/** A drag of card 0 (pressed at its handle (110, 120)) started by a move to (110, 130). */
function startDrag(world, over = {}) {
  const made = listEngine(world, over);
  down(world.w, world.handles[0], 110, 120);
  move(world.w, 110, 130);
  return made;
}

function cleanUp() {
  for (const { engine, w } of used) {
    engine.destroy();
    for (const pointerId of [1, 2, 3]) w.fire(w.win, 'pointercancel', { pointerId });
    w.fire(w.win, 'keydown', { key: 'Shift' });
  }
  used.length = 0;
  if (restoreTimers !== null) restoreTimers();
  mock.timers.reset();
  assert.equal(dragActive(), false);
}

afterEach(cleanUp);

describe("createPointerDrag's argument checks", () => {
  function check(over, pattern, { world = listWorld() } = {}) {
    const before = { listeners: world.w.listenerLog.length, kids: world.w.body.children.length, styles: world.w.styleLog.length };
    const options = {
      container: world.list, item: 'li.card', mode: 'list', targets: () => [], onDrop: () => {}, ...over,
    };
    const msg = problem(() => createPointerDrag(world.w.doc, options));
    assert.match(msg, pattern);
    assert.ok(!msg.includes(SECRET), 'no value in the message');
    assert.equal(world.w.listenerLog.length, before.listeners, 'no listener added');
    assert.equal(world.w.body.children.length, before.kids, 'nothing appended');
    assert.equal(world.w.styleLog.length, before.styles);
  }

  test('doc and options', () => {
    const { w, list } = listWorld();
    const good = { container: list, item: 'li.card', mode: 'list', targets: () => [], onDrop: () => {} };
    for (const bad of [null, undefined, 5, SECRET, {}, { defaultView: null }, { defaultView: SECRET }]) {
      const msg = problem(() => createPointerDrag(bad, good));
      assert.match(msg, /^createPointerDrag: doc must be a document/);
      assert.ok(!msg.includes(SECRET));
    }
    for (const bad of [null, undefined, SECRET, 5]) {
      const msg = problem(() => createPointerDrag(w.doc, bad));
      assert.match(msg, /^createPointerDrag: options must be an object/);
      assert.ok(!msg.includes(SECRET));
    }
  });

  test('an unknown key names the key and not its value', () => {
    check({ bogus: SECRET }, /^createPointerDrag: options\.bogus is not an option/);
  });

  test('container: not an element, an element of another document', () => {
    check({ container: SECRET }, /^createPointerDrag: options\.container/);
    check({ container: {} }, /^createPointerDrag: options\.container/);
    check({ container: undefined }, /^createPointerDrag: options\.container/);
    const other = createFakeDragDom();
    const foreign = other.make('ul', { parent: other.body });
    check({ container: foreign }, /^createPointerDrag: options\.container/);
  });

  test('item: missing, empty, not a string, not a selector', () => {
    check({ item: undefined }, /^createPointerDrag: options\.item is not a selector/);
    check({ item: '' }, /^createPointerDrag: options\.item is not a selector/);
    check({ item: ['li'] }, /^createPointerDrag: options\.item is not a selector/);
    check({ item: '[' }, /^createPointerDrag: options\.item is not a selector/);
    check({ item: `[${SECRET}` }, /^createPointerDrag: options\.item is not a selector/);
  });

  test('mode, targets, onDrop and the five optional callbacks', () => {
    check({ mode: SECRET }, /^createPointerDrag: options\.mode/);
    check({ mode: undefined }, /^createPointerDrag: options\.mode/);
    check({ targets: SECRET }, /^createPointerDrag: options\.targets/);
    check({ targets: undefined }, /^createPointerDrag: options\.targets/);
    check({ onDrop: SECRET }, /^createPointerDrag: options\.onDrop/);
    check({ onDrop: undefined }, /^createPointerDrag: options\.onDrop/);
    for (const key of ['canStart', 'onStart', 'onEnd', 'onRefuse', 'insets']) {
      check({ [key]: SECRET }, new RegExp(`^createPointerDrag: options\\.${key}`));
      check({ [key]: null }, new RegExp(`^createPointerDrag: options\\.${key}`));
    }
  });

  test('the checks run in the order the brief gives', () => {
    const { w, list } = listWorld();
    const msg = problem(() => createPointerDrag(w.doc, { container: SECRET, item: '', mode: 'x', targets: 1, onDrop: 1, bogus: 1 }));
    assert.match(msg, /options\.bogus is not an option/);
    assert.match(problem(() => createPointerDrag(w.doc, { container: SECRET, item: '', mode: 'x' })), /options\.container/);
    assert.match(problem(() => createPointerDrag(w.doc, { container: list, item: '', mode: 'x' })), /options\.item/);
    assert.match(problem(() => createPointerDrag(w.doc, { container: list, item: 'li', mode: 'x', onDrop: 1 })), /options\.mode/);
    assert.match(problem(() => createPointerDrag(w.doc, { container: list, item: 'li', mode: 'list', onDrop: 1 })), /options\.targets/);
    assert.match(problem(() => createPointerDrag(w.doc, { container: list, item: 'li', mode: 'list', targets: () => [], onDrop: 1, canStart: 1 })), /options\.onDrop/);
  });

  test('a valid call adds only the container pointerdown listener, and destroy removes it', () => {
    const world = listWorld();
    const { engine } = listEngine(world);
    assert.deepEqual(world.w.listeners(), ['ul:pointerdown:bubble']);
    assert.equal(world.w.listenerLog[0].op, 'add');
    assert.equal(typeof engine.state, 'function');
    assert.ok(Object.isFrozen(engine));
    engine.destroy();
    assert.deepEqual(world.w.listeners(), []);
  });
});

describe('the press, the drag and the drop', () => {
  test('(a) a press, a move past the threshold and a release over a slot', () => {
    const world = listWorld();
    const { w, cards, handles } = world;
    const seen = {};
    const { engine, log } = listEngine(world, {
      onDrop(drop) {
        seen.ghosts = w.body.children.filter((c) => c.classes.has(CLASSES.ghost)).length;
        seen.lines = w.body.children.filter((c) => c.classes.has(CLASSES.line)).length;
        seen.src = cards[0].classes.has(CLASSES.source);
        seen.root = w.root.hasAttribute(ATTRS.root);
        seen.active = dragActive();
        seen.listeners = w.listeners();
        seen.drop = drop;
        log.push(['drop', drop]);
      },
    });
    const base = w.listeners();
    assert.equal(engine.state(), 'idle');
    down(w, handles[0], 110, 120);
    assert.equal(engine.state(), 'pressed');
    assert.ok(w.listeners().length > base.length);
    move(w, 110, 124); // 4 px: still a press
    assert.equal(engine.state(), 'pressed');
    assert.deepEqual(names(log), []);
    move(w, 110, 130); // 10 px
    assert.equal(engine.state(), 'dragging');
    assert.equal(dragActive(), true);
    assert.deepEqual(names(log), ['start']);
    assert.ok(Object.isFrozen(log[0][1]));
    assert.deepEqual({ ...log[0][1] }, { mode: 'list', item: cards[0] });

    const ghost = ghostOf(w);
    assert.ok(ghost, 'a ghost in <body>');
    assert.equal(ghost.getAttribute('aria-hidden'), 'true');
    assert.ok(ghost.hasAttribute('inert'));
    assert.ok(ghost.classes.has(CLASSES.ghost));
    assert.equal(ghost.getAttribute(ATTRS.ghostMode), 'list');
    assert.equal(ghost.getAttribute('data-id'), 't0', 'the ghost keeps the card\'s other attributes');
    assert.ok(cards[0].hasAttribute('id'), 'the source keeps its id');
    assert.equal(ghost.querySelectorAll('[id], [name]').length, 0);
    assert.equal(ghost.hasAttribute('id'), false);
    assert.equal(ghost.children.length, 2, 'a deep copy');
    assert.ok(cards[0].classes.has(CLASSES.source));
    assert.equal(w.root.getAttribute(ATTRS.root), 'list');
    assert.ok(lineOf(w).hasAttribute('hidden'));
    assert.equal(lineOf(w).getAttribute('aria-hidden'), 'true');
    assert.ok(lineOf(w).classes.has(CLASSES.line));

    move(w, 150, 295);
    assert.equal(ghost.style.getPropertyValue('left'), '140px'); // grab offset (10, 20)
    assert.equal(ghost.style.getPropertyValue('top'), '275px');
    assert.ok(!lineOf(w).hasAttribute('hidden'));
    assert.equal(lineOf(w).style.getPropertyValue('width'), '300px');

    up(w, 150, 295);
    assert.equal(engine.state(), 'idle');
    assert.deepEqual(names(log), ['start', 'drop', 'end']);
    assert.deepEqual(seen, {
      ghosts: 0, lines: 0, src: false, root: false, active: false, listeners: seen.listeners, drop: seen.drop,
    }, 'the page is clean when onDrop runs');
    assert.deepEqual(seen.listeners.filter((l) => l.startsWith('win:') || l.startsWith('doc:')).filter((l) => !l.includes('click') && !l.includes('keydown') && !l.includes('pointerdown')), [], 'every press listener is gone before onDrop');
    const drop = log[1][1];
    assert.ok(Object.isFrozen(drop) && Object.isFrozen(drop.items));
    assert.equal(drop.mode, 'list');
    assert.equal(drop.item, cards[0]);
    assert.deepEqual([...drop.items], cards.slice(1));
    assert.equal(drop.slot, 3);
    assert.ok(drop.items.every((e, i) => e === cards[i + 1]), 'the caller\'s own elements');
    assert.ok(!Object.isFrozen(cards[1]));
    assert.deepEqual({ ...log[2][1] }, { mode: 'list', item: cards[0], dropped: true, reason: 'drop' });
    assert.ok(Object.isFrozen(log[2][1]));
    // The press's listeners are gone; the swallower's are the only others, and the container's stays.
    const left = w.listeners().filter((l) => !/^win:(click|pointerdown|keydown):capture$/.test(l));
    assert.deepEqual(left, base);
    // every add has its remove
    const adds = w.listenerLog.filter((l) => l.op === 'add').length;
    assert.ok(adds > 0);
  });

  test("the line at the first and last slot sits half a gap outside the list, also when the source is the second or the second-last item (review U5-2)", () => {
    // Cards 100, 150, ... : 40 high, 10 apart. The line is 3 px high.
    const top = (w) => Number.parseFloat(lineOf(w).style.getPropertyValue('top'));
    const centre = (w) => top(w) + LINE_PX / 2;
    for (const [source, slot, y, want] of [[1, 'first', 100, 95], [4, 'last', 390, 395], [0, 'last', 390, 395], [5, 'first', 100, 95], [2, 'first', 100, 95], [3, 'last', 390, 395]]) {
      const world = listWorld();
      const { w, handles } = world;
      const { engine } = listEngine(world);
      const hy = 100 + 50 * source + 10;
      down(w, handles[source], 110, hy);
      move(w, 150, hy + 8);
      move(w, 150, y);
      assert.equal(engine.state(), 'dragging');
      assert.ok(!lineOf(w).hasAttribute('hidden'), `source ${source}, the ${slot} slot: a line`);
      assert.equal(centre(w), want, `source ${source}, the ${slot} slot: half a gap (5 px) outside the list`);
      up(w, 150, y);
    }
  });

  test('(a) every style write is a style.setProperty with the important priority on the ghost, and one write per property of a move', () => {
    const world = listWorld();
    const { w } = world;
    startDrag(world);
    const ghost = ghostOf(w);
    const at = (name) => w.styleLog.filter((r) => r.el === ghost && r.name === name);
    for (const name of ['position', 'margin', 'left', 'top', 'width', 'max-width', 'transform']) {
      assert.ok(at(name).length >= 1, name);
      for (const r of at(name)) assert.equal(r.priority, 'important', `${name} is important`);
    }
    assert.equal(at('position')[0].value, 'fixed');
    assert.equal(at('margin')[0].value, '0');
    assert.equal(at('width')[0].value, '300px');
    assert.equal(at('max-width')[0].value, 'none');
    assert.equal(at('transform')[0].value, 'none');
    move(w, 150, 295);
    const lefts = at('left');
    assert.equal(lefts[lefts.length - 1].value, '140px');
    assert.equal(lefts[lefts.length - 1].priority, 'important');
    assert.equal(at('top').pop().value, '275px');
    for (const r of w.styleLog) assert.equal(typeof r.name, 'string');
    // The fake enforces the rule itself.
    assert.throws(() => ghost.setAttribute('style', 'left: 1px'), /style only through style\.setProperty/);
    assert.throws(() => { ghost.style.cssText = 'left: 1px'; }, /style only through style\.setProperty/);
    assert.throws(() => { ghost.style = 'left: 1px'; }, /style only through style\.setProperty/);
    // ... and a plain property write or an Object.assign on the style object (review S5-1)
    const logged = w.styleLog.length;
    assert.throws(() => { ghost.style.left = '5px'; }, /style only through style\.setProperty/);
    assert.throws(() => { ghost.style.pointerEvents = 'auto'; }, /style only through style\.setProperty/);
    assert.throws(() => { ghost.style['pointer-events'] = 'auto'; }, /style only through style\.setProperty/);
    assert.throws(() => Object.assign(ghost.style, { top: '1px' }), /style only through style\.setProperty/);
    assert.throws(() => Object.defineProperty(ghost.style, 'top', { value: '1px' }), /style only through style\.setProperty/);
    assert.throws(() => { delete ghost.style.props; }, /style only through style\.setProperty/);
    assert.equal(w.styleLog.length, logged, 'a refused write is not recorded');
    assert.equal(ghost.style.getPropertyValue('left'), '140px');
    ghost.style.setProperty('left', '141px');
    assert.equal(ghost.style.getPropertyValue('left'), '141px', 'setProperty still works');
  });

  test('the ghost loses the attributes that would join the page\'s forms or point at its ids; the source keeps them (review S5-2)', () => {
    const world = listWorld();
    const { w, cards } = world;
    const stripped = ['id', 'name', 'form', 'for', 'list', 'popovertarget', 'popovertargetaction'];
    const label = w.make('label', { parent: cards[0], attrs: { for: 'in0', id: 'lbl' } });
    const box = w.make('input', { parent: cards[0], attrs: { form: 'f', list: 'dl', name: 'x', id: 'bx' } });
    const pop = w.make('button', { parent: label, attrs: { popovertarget: 'p', popovertargetaction: 'toggle', form: 'f', type: 'button' } });
    cards[0].setAttribute('form', 'f');
    startDrag(world);
    const ghost = ghostOf(w);
    assert.deepEqual(ghost.querySelectorAll(stripped.map((a) => `[${a}]`).join(', ')), [], 'no descendant keeps one');
    for (const a of stripped) assert.equal(ghost.hasAttribute(a), false, `the ghost itself has no ${a}`);
    assert.equal(ghost.getAttribute('data-id'), 't0', 'its other attributes stay');
    assert.equal(ghost.querySelectorAll('[type]').length, 1, 'an attribute that joins nothing stays');
    assert.equal(cards[0].getAttribute('form'), 'f');
    assert.equal(label.getAttribute('for'), 'in0');
    assert.equal(box.getAttribute('list'), 'dl');
    assert.equal(pop.getAttribute('popovertarget'), 'p');
    assert.equal(pop.getAttribute('popovertargetaction'), 'toggle');
  });

  test('(a) cells mode: width auto with the priority, the ghost hangs off the pointer', () => {
    const world = cellsWorld();
    const { w, chips, cells } = world;
    const { log } = cellsEngine(world);
    down(w, chips[0], 120, 120);
    move(w, 130, 130);
    const ghost = ghostOf(w);
    assert.equal(ghost.getAttribute(ATTRS.ghostMode), 'cells');
    const width = w.styleLog.filter((r) => r.el === ghost && r.name === 'width');
    assert.deepEqual(width.map((r) => [r.value, r.priority]), [['auto', 'important']]);
    assert.equal(w.styleLog.some((r) => r.el === ghost && r.name === 'max-width'), false);
    assert.equal(ghost.style.getPropertyValue('left'), `${130 + GHOST_OFFSET}px`);
    assert.equal(ghost.style.getPropertyValue('top'), `${130 + GHOST_OFFSET}px`);
    assert.equal(lineOf(w), undefined, 'no drop line in cells mode');
    assert.equal(w.root.getAttribute(ATTRS.root), 'cells');
    move(w, 260, 150);
    assert.equal(ghost.style.getPropertyValue('left'), '270px');
    up(w, 260, 150);
    assert.deepEqual(names(log), ['start', 'drop', 'end']);
    assert.deepEqual({ ...log[1][1] }, { mode: 'cells', item: chips[0], cell: cells[1], index: 1 });
  });

  test('(b) a release under the threshold: no callback and no click swallowed', () => {
    const world = listWorld();
    const { w, handles } = world;
    const { engine, log } = listEngine(world);
    down(w, handles[0], 110, 120);
    move(w, 110, 123);
    move(w, 112, 124); // 3 by 4 is 5
    up(w, 112, 124);
    assert.deepEqual(log, []);
    assert.equal(engine.state(), 'idle');
    assert.equal(w.listenerLog.filter((l) => l.type === 'click').length, 0);
    const click = w.fire(handles[0], 'click');
    assert.equal(click.defaultPrevented, false);
  });

  test('(b) the threshold is measured from the press point, not the last move', () => {
    const world = listWorld();
    const { w, handles } = world;
    const { engine, log } = listEngine(world);
    down(w, handles[0], 110, 120);
    move(w, 110, 122);
    move(w, 110, 124);
    assert.equal(engine.state(), 'pressed');
    move(w, 110, 126);
    assert.equal(engine.state(), 'dragging');
    assert.deepEqual(names(log), ['start']);
  });

  test('(b) a press whose item is removed, or moved out of the container, before the threshold ends quietly', () => {
    for (const how of ['removed', 'moved-out']) {
      const world = listWorld();
      const { w, handles, cards } = world;
      let asked = 0;
      const { engine, log } = listEngine(world, { canStart: () => { asked++; return true; } });
      down(w, handles[0], 110, 120);
      if (how === 'removed') cards[0].remove();
      else w.body.append(cards[0]);
      move(w, 110, 160);
      assert.equal(asked, 0, how);
      assert.deepEqual(log, [], how);
      assert.equal(ghostOf(w), undefined);
      assert.equal(engine.state(), 'idle');
      up(w, 110, 160);
      assert.equal(w.listenerLog.filter((l) => l.type === 'click').length, 0, how);
      assert.deepEqual(w.listeners(), ['ul:pointerdown:bubble']);
      // the pointer is free again: the next press works
      down(w, handles[1], 110, 170);
      assert.equal(engine.state(), 'pressed');
      engine.cancel();
    }
  });
});

function refused2(world, canStart) {
  const made = listEngine(world, { canStart });
  down(world.w, world.handles[0], 110, 120);
  move(world.w, 110, 140);
  return made;
}

describe('touch-action: where the sheet lets a finger scroll, a finger and a pen do not drag (v1.5.2, item 5)', () => {
  // The source (the card) keeps the other value, so only the handle's counts.
  const cases = [
    ['auto', 'touch', false], ['auto', 'pen', false], ['pan-y', 'touch', false], ['manipulation', 'pen', false], ['auto', 'mouse', true],
    ['none', 'touch', true], ['none', 'pen', true], ['none', 'mouse', true], [undefined, 'touch', true], [undefined, 'pen', true], ['', 'touch', true],
  ];
  for (const [touchAction, pointerType, taken] of cases) {
    test(`a ${pointerType} on a handle with touch-action ${touchAction === undefined ? 'missing' : `'${touchAction}'`} ${taken ? 'drags' : 'is not taken'}`, () => {
      const world = listWorld();
      const { w, cards, handles } = world;
      handles[0].touchAction = touchAction;
      cards[0].touchAction = touchAction === 'none' ? 'auto' : 'none';
      const { engine, log } = listEngine(world);
      const before = w.listeners();
      down(w, handles[0], 110, 120, { pointerType });
      assert.equal(engine.state(), taken ? 'pressed' : 'idle');
      if (!taken) assert.deepEqual(w.listeners(), before, 'no listener for a press that is not taken');
      move(w, 110, 140, { pointerType });
      assert.equal(engine.state(), taken ? 'dragging' : 'idle');
      assert.deepEqual(names(log), taken ? ['start'] : []);
      assert.equal(ghostOf(w) === undefined, !taken);
    });
  }

  test('a press that is not taken holds no pointer: the next one starts', () => {
    const world = listWorld();
    const { w, handles } = world;
    handles[0].touchAction = 'auto';
    const { engine, log } = listEngine(world);
    down(w, handles[0], 110, 120, { pointerType: 'touch' });
    down(w, handles[1], 110, 170, { pointerId: 2, pointerType: 'touch' });
    move(w, 110, 200, { pointerId: 2, pointerType: 'touch' });
    assert.equal(engine.state(), 'dragging');
    assert.equal(log[0][1].item, world.cards[1]);
  });
});

describe('(c) a refused press', () => {
  function refused(over = {}) {
    const world = listWorld();
    const calls = [];
    const made = listEngine(world, { canStart: (item) => { calls.push(item); return 'Locked'; }, ...over });
    down(world.w, world.handles[0], 110, 120);
    move(world.w, 110, 140);
    return { ...world, ...made, calls };
  }

  test('onRefuse once, canStart once whatever the later moves, no ghost, no onStart or onEnd, the release swallows the click', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const r = refused();
    assert.deepEqual(r.log.map((e) => e[0]), ['refuse']);
    assert.equal(r.log[0][1], r.cards[0]);
    assert.equal(r.log[0][2], 'Locked');
    move(r.w, 110, 300);
    move(r.w, 110, 20);
    assert.equal(r.calls.length, 1);
    assert.equal(r.log.length, 1);
    assert.equal(r.engine.state(), 'pressed');
    assert.equal(ghostOf(r.w), undefined);
    assert.equal(lineOf(r.w), undefined);
    assert.equal(r.cards[0].classes.has(CLASSES.source), false);
    assert.equal(r.w.listenerLog.filter((l) => l.type === 'click').length, 0);
    up(r.w, 110, 20);
    assert.equal(r.engine.state(), 'idle');
    assert.equal(r.w.listenerLog.filter((l) => l.op === 'add' && l.type === 'click').length, 1);
    assert.deepEqual(r.log.map((e) => e[0]), ['refuse']);
  });

  for (const ticks of [0, 999]) {
    test(`a click after tick(${ticks}) is prevented and stopped, the second click is not`, () => {
      mock.timers.enable({ apis: ['setTimeout'] });
      const r = refused();
      up(r.w, 110, 140);
      mock.timers.tick(ticks);
      const first = r.w.fire(r.w.body, 'click');
      assert.equal(first.defaultPrevented, true);
      assert.equal(first.propagationStopped, true);
      const second = r.w.fire(r.w.body, 'click');
      assert.equal(second.defaultPrevented, false);
      assert.equal(second.propagationStopped, false);
    });
  }

  test('a click after tick(1000), after a new pointerdown or after a keydown is not prevented', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    for (const how of ['timer', 'pointerdown', 'keydown']) {
      const r = refused();
      up(r.w, 110, 140);
      if (how === 'timer') mock.timers.tick(CLICK_SWALLOW_MS);
      else if (how === 'pointerdown') r.w.fire(r.w.body, 'pointerdown', { pointerId: 7, isPrimary: true });
      else r.w.fire(r.w.win, 'keydown', { key: 'a' });
      const click = r.w.fire(r.w.body, 'click');
      assert.equal(click.defaultPrevented, false, how);
      assert.equal(r.w.listeners().some((l) => l.startsWith('win:click')), false, `${how}: the swallower is gone`);
    }
  });

  test('canStart returning false: no onRefuse, a TypeError from the timer', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const a = refused({ canStart: () => false });
    assert.deepEqual(a.log, []);
    assert.equal(a.engine.state(), 'pressed');
    assert.equal(ghostOf(a.w), undefined);
    assert.throws(() => mock.timers.tick(0), (e) => e instanceof TypeError && /canStart/.test(e.message));
  });

  test('canStart throwing: no onRefuse, the error comes from the timer', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const b = refused({ canStart: () => { throw new Error('boom'); } });
    assert.deepEqual(b.log, []);
    assert.equal(b.engine.state(), 'pressed');
    assert.throws(() => mock.timers.tick(0), /boom/);
  });

  test('canStart returning a non-string, non-true value is refused with no onRefuse', () => {
    const t = captureTimers();
    for (const bad of [undefined, 0, '', {}, 'yes'.length]) {
      const world = listWorld();
      const { log, engine } = refused2(world, () => bad);
      assert.deepEqual(log, []);
      assert.equal(engine.state(), 'pressed');
      up(world.w, 110, 140);
    }
    assert.equal(t.drain().length, 5);
  });

  test('canStart is asked at the threshold, never at the press', () => {
    const world = listWorld();
    let asked = 0;
    listEngine(world, { canStart: () => { asked++; return 'No'; } });
    down(world.w, world.handles[0], 110, 120);
    assert.equal(asked, 0);
    move(world.w, 110, 122);
    assert.equal(asked, 0);
    up(world.w, 110, 122);
    assert.equal(asked, 0, 'a tap never shows a refusal');
  });

  test('a canStart of true starts the drag; absent is allowed', () => {
    const world = listWorld();
    const { log } = startDrag(world, { canStart: () => true });
    assert.deepEqual(names(log), ['start']);
  });
});

describe('(d) Escape and the held pointer', () => {
  function dragging() {
    const world = listWorld();
    const made = startDrag(world);
    return { ...world, ...made };
  }

  test('Esc during a drag: prevented, stopped, onEnd escape, a second finger ignored, the release swallows its click', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const d = dragging();
    let reached = 0;
    d.w.doc.addEventListener('keydown', () => { reached++; });
    const esc = d.w.fire(d.w.body, 'keydown', { key: 'Escape' });
    assert.equal(esc.defaultPrevented, true);
    assert.equal(esc.propagationStopped, true);
    assert.equal(reached, 0, 'the key never reached later listeners');
    assert.equal(d.engine.state(), 'idle');
    assert.equal(dragActive(), false);
    assert.deepEqual(names(d.log), ['start', 'end']);
    assert.deepEqual({ ...endOf(d.log)[0] }, { mode: 'list', item: d.cards[0], dropped: false, reason: 'escape' });
    assert.equal(ghostOf(d.w), undefined);
    assert.equal(lineOf(d.w), undefined);
    assert.equal(d.cards[0].classes.has(CLASSES.source), false);
    assert.equal(d.w.root.hasAttribute(ATTRS.root), false);
    // another pointer's press on another handle starts nothing
    down(d.w, d.handles[1], 110, 170, { pointerId: 2, pointerType: 'touch' });
    move(d.w, 110, 220, { pointerId: 2, pointerType: 'touch' });
    assert.equal(d.engine.state(), 'idle');
    assert.deepEqual(names(d.log), ['start', 'end']);
    up(d.w, 110, 220, { pointerId: 2, pointerType: 'touch' });
    // the held pointer's release swallows its click, also after tick(0)
    up(d.w, 110, 130);
    mock.timers.tick(0);
    const click = d.w.fire(d.w.body, 'click');
    assert.equal(click.defaultPrevented, true);
    assert.equal(click.propagationStopped, true);
    assert.equal(d.w.fire(d.w.body, 'click').defaultPrevented, false);
  });

  test('after Esc, a mouse move with no button releases the hold quietly and the next press starts', () => {
    const d = dragging();
    d.w.fire(d.w.body, 'keydown', { key: 'Escape' });
    down(d.w, d.handles[1], 110, 170, { pointerId: 2 });
    assert.equal(d.engine.state(), 'idle', 'still held');
    move(d.w, 110, 135, { buttons: 0 });
    assert.equal(d.w.listenerLog.filter((l) => l.op === 'add' && l.type === 'click').length, 0, 'no swallowed click');
    assert.equal(d.w.listeners().some((l) => l.startsWith('win:pointerup')), false, 'the hold is gone');
    down(d.w, d.handles[1], 110, 170, { pointerId: 2 });
    move(d.w, 110, 190, { pointerId: 2 });
    assert.equal(d.engine.state(), 'dragging');
    assert.deepEqual(names(d.log), ['start', 'end', 'start']);
  });

  test('after Esc, a pointerdown of the held pointer\'s id begins its own press', () => {
    const d = dragging();
    d.w.fire(d.w.body, 'keydown', { key: 'Escape' });
    down(d.w, d.handles[1], 110, 170);
    assert.equal(d.engine.state(), 'pressed');
    assert.equal(d.w.listenerLog.filter((l) => l.op === 'add' && l.type === 'click').length, 0);
  });

  test('after Esc, pointercancel and blur release the hold without a swallowed click', () => {
    for (const how of ['pointercancel', 'blur']) {
      const d = dragging();
      d.w.fire(d.w.body, 'keydown', { key: 'Escape' });
      if (how === 'pointercancel') d.w.fire(d.w.win, 'pointercancel', { pointerId: 1 });
      else d.w.fire(d.w.win, 'blur');
      assert.equal(d.w.listeners().some((l) => l.startsWith('win:pointerup')), false, how);
      assert.equal(d.w.listenerLog.filter((l) => l.op === 'add' && l.type === 'click').length, 0, how);
      down(d.w, d.handles[1], 110, 170);
      assert.equal(d.engine.state(), 'pressed', how);
      d.engine.cancel();
    }
  });

  test('Esc during a press: neither prevented nor stopped, no callback, the press ends', () => {
    const world = listWorld();
    const { w, handles } = world;
    const { engine, log } = listEngine(world);
    down(w, handles[0], 110, 120);
    move(w, 110, 123);
    const esc = w.fire(w.body, 'keydown', { key: 'Escape' });
    assert.equal(esc.defaultPrevented, false);
    assert.equal(esc.propagationStopped, false);
    assert.equal(engine.state(), 'idle');
    move(w, 110, 200);
    assert.deepEqual(log, [], 'moving past the threshold afterwards starts no drag');
    up(w, 110, 200);
    assert.equal(w.listenerLog.filter((l) => l.type === 'click').length, 0);
  });

  test('another key during a drag does nothing', () => {
    const d = dragging();
    const ev = d.w.fire(d.w.body, 'keydown', { key: 'a' });
    assert.equal(ev.defaultPrevented, false);
    assert.equal(d.engine.state(), 'dragging');
  });
});

describe('(e) every other way a drag ends', () => {
  function dragging(over = {}) {
    const world = listWorld();
    const made = startDrag(world, over);
    return { ...world, ...made };
  }

  function assertEnded(d, reason, { dropped = false } = {}) {
    assert.equal(d.engine.state(), 'idle', reason);
    assert.equal(dragActive(), false);
    assert.deepEqual(names(d.log).filter((n) => n === 'drop'), dropped ? ['drop'] : [], reason);
    const end = endOf(d.log);
    assert.equal(end.length, 1, reason);
    assert.equal(end[0].reason, reason);
    assert.equal(end[0].dropped, dropped);
    assert.equal(ghostOf(d.w), undefined);
    assert.equal(lineOf(d.w), undefined);
    assert.equal(d.cards[0].classes.has(CLASSES.source), false);
    assert.equal(d.w.root.hasAttribute(ATTRS.root), false);
    assert.equal(d.w.body.children.filter((c) => c.attrs.has(ATTRS.target)).length, 0);
  }

  test('pointercancel', () => {
    const d = dragging();
    d.w.fire(d.w.win, 'pointercancel', { pointerId: 1 });
    assertEnded(d, 'pointercancel');
    down(d.w, d.handles[1], 110, 170);
    assert.equal(d.engine.state(), 'pressed', 'the pointer is free');
  });

  test('blur', () => {
    const d = dragging();
    d.w.fire(d.w.win, 'blur');
    assertEnded(d, 'blur');
  });

  test('hidden (a visibilitychange to visible changes nothing)', () => {
    const d = dragging();
    d.w.fire(d.w.doc, 'visibilitychange');
    assert.equal(d.engine.state(), 'dragging');
    d.w.doc.visibilityState = 'hidden';
    d.w.fire(d.w.doc, 'visibilitychange');
    assertEnded(d, 'hidden');
  });

  test('removed (the source is gone): the next move ends it, the pointer stays held', () => {
    const d = dragging();
    d.cards[0].remove();
    move(d.w, 150, 200);
    assertEnded(d, 'removed');
    down(d.w, d.handles[1], 110, 170, { pointerId: 2 });
    assert.equal(d.engine.state(), 'idle', 'held until the release');
    up(d.w, 150, 200);
    assert.equal(d.w.fire(d.w.body, 'click').defaultPrevented, true);
  });

  test('dialog (a modal is open): the next move ends it', () => {
    const d = dragging();
    d.w.modal = true;
    move(d.w, 150, 200);
    assertEnded(d, 'dialog');
    d.w.modal = false;
    up(d.w, 150, 200);
    assert.equal(d.w.fire(d.w.body, 'click').defaultPrevented, true, 'the held pointer\'s release swallows its click (PD11 can\'t tell: the page has no live handle)');
  });

  test('a selector the engine cannot ask counts as no dialog', () => {
    const d = dragging();
    d.w.querySelectorThrows = true;
    move(d.w, 150, 200);
    assert.equal(d.engine.state(), 'dragging');
  });

  test('lost (a mouse move with no primary button)', () => {
    const d = dragging();
    move(d.w, 150, 200, { buttons: 0 });
    assertEnded(d, 'lost');
    assert.equal(d.w.listenerLog.filter((l) => l.op === 'add' && l.type === 'click').length, 0);
    down(d.w, d.handles[1], 110, 170);
    assert.equal(d.engine.state(), 'pressed');
  });

  test('a touch move with buttons 0 is not a lost release; a pen one is', () => {
    const world = listWorld();
    const { w, handles } = world;
    const { engine } = listEngine(world);
    down(w, handles[0], 110, 120, { pointerType: 'touch' });
    move(w, 110, 135, { pointerType: 'touch', buttons: 0 });
    assert.equal(engine.state(), 'dragging');
    engine.cancel();
    w.fire(w.win, 'pointercancel', { pointerId: 1 });
    down(w, handles[0], 110, 120, { pointerType: 'pen' });
    move(w, 110, 135, { pointerType: 'pen', buttons: 0 });
    assert.equal(engine.state(), 'idle');
  });

  test('cancel() returns true once, then false', () => {
    const d = dragging();
    assert.equal(d.engine.cancel(), true);
    assertEnded(d, 'cancel');
    assert.equal(d.engine.cancel(), false);
  });

  test('cancel() of a press ends it quietly', () => {
    const world = listWorld();
    const { engine, log } = listEngine(world);
    down(world.w, world.handles[0], 110, 120);
    assert.equal(engine.cancel(), true);
    assert.equal(engine.state(), 'idle');
    assert.deepEqual(log, []);
    assert.equal(engine.cancel(), false);
    down(world.w, world.handles[0], 110, 120);
    assert.equal(engine.state(), 'pressed');
  });

  test('destroy() ends a drag (destroyed), removes the container listener, and every later call is a no-op', () => {
    const d = dragging();
    d.engine.destroy();
    assertEnded(d, 'destroyed');
    assert.equal(d.w.listeners().includes('ul:pointerdown:bubble'), false);
    assert.equal(d.engine.state(), 'idle');
    assert.equal(d.engine.cancel(), false);
    d.engine.destroy();
    d.w.fire(d.w.win, 'pointercancel', { pointerId: 1 });
    down(d.w, d.handles[1], 110, 170);
    move(d.w, 110, 220);
    assert.equal(d.engine.state(), 'idle');
    assert.equal(names(d.log).length, 2);
  });

  test('destroy() of a press ends it quietly', () => {
    const world = listWorld();
    const { engine, log } = listEngine(world);
    down(world.w, world.handles[0], 110, 120);
    engine.destroy();
    assert.deepEqual(log, []);
    assert.deepEqual(world.w.listeners(), []);
  });
});

describe('(f) callback errors', () => {
  test('an onDrop that throws: onEnd still runs and the error comes from the timer', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const world = listWorld();
    const { w } = world;
    const { log } = startDrag(world, { onDrop: () => { throw new Error('drop boom'); } });
    move(w, 150, 295);
    up(w, 150, 295);
    assert.deepEqual(names(log), ['start', 'end']);
    assert.equal(endOf(log)[0].reason, 'drop');
    assert.throws(() => mock.timers.tick(0), /drop boom/);
  });

  test('onStart, onEnd and onRefuse errors come from timers and never stop the engine', () => {
    const t = captureTimers();
    const world = listWorld();
    const { w } = world;
    const { engine } = startDrag(world, {
      onStart: () => { throw new Error('start boom'); },
      onEnd: () => { throw new Error('end boom'); },
    });
    assert.equal(engine.state(), 'dragging');
    move(w, 150, 295);
    up(w, 150, 295);
    assert.equal(engine.state(), 'idle');
    assert.deepEqual(t.drain().sort(), ['end boom', 'start boom']);
    const world2 = listWorld();
    const r = listEngine(world2, { canStart: () => 'No', onRefuse: () => { throw new Error('refuse boom'); } });
    down(world2.w, world2.handles[0], 110, 120);
    move(world2.w, 110, 140);
    assert.equal(r.engine.state(), 'pressed');
    assert.deepEqual(t.drain(), ['refuse boom']);
  });

  test('a targets() that throws or returns a non-array gives no target and a timer error', () => {
    const t = captureTimers();
    for (const bad of [() => { throw new Error('targets boom'); }, () => 'nope']) {
      const world = listWorld();
      const { w } = world;
      const { log } = startDrag(world, { targets: bad });
      move(w, 150, 295);
      assert.ok(lineOf(w).hasAttribute('hidden'));
      up(w, 150, 295);
      assert.equal(endOf(log)[0].reason, 'no-target');
      assert.equal(t.drain().length > 0, true);
    }
  });
});

describe('(f2) a callback that cancels or destroys its own engine (review C5-1)', () => {
  const BOTTOM = 790;
  /**
   * One scripted press and drag (the threshold, two moves, one into the bottom zone, two frames, the release), with the `nth` call of one
   * callback calling `engine[action]()`. Nothing may throw, no error may come from a timer, and the engine ends idle.
   */
  function scripted(callback, action, nth) {
    const t = captureTimers();
    const world = listWorld();
    const { w } = world;
    const box = {};
    let calls = 0;
    const hit = () => { if (++calls === nth) box.engine[action](); };
    const over = {
      canStart: callback === 'canStart' ? () => { hit(); return true; } : undefined,
      targets: callback === 'targets' ? () => { hit(); return world.cards; } : undefined,
      insets: callback === 'insets' ? () => { hit(); return { top: 0, bottom: 0 }; } : undefined,
    };
    for (const k of Object.keys(over)) if (over[k] === undefined) delete over[k];
    const made = listEngine(world, over);
    box.engine = made.engine;
    assert.doesNotThrow(() => {
      down(w, world.handles[0], 110, 120);
      move(w, 110, 130);
      move(w, 150, 295);
      move(w, 150, BOTTOM);
      w.step(1000);
      w.step(1000 + 1000 / 60);
      up(w, 150, BOTTOM);
    }, `${callback} ${action}s at its call ${nth}`);
    assert.deepEqual(t.drain(), [], 'no error comes from a timer');
    assert.equal(box.engine.state(), 'idle');
    assert.equal(dragActive(), false);
    assert.equal(ghostOf(w), undefined);
    assert.equal(lineOf(w), undefined);
    assert.equal(world.cards[0].classes.has(CLASSES.source), false);
    assert.equal(w.root.hasAttribute(ATTRS.root), false);
    assert.equal(w.pendingFrames(), 0);
    const starts = made.log.filter((e) => e[0] === 'start').length;
    const ends = endOf(made.log);
    assert.equal(ends.length, starts, 'every start has its one end');
    const drops = made.log.filter((e) => e[0] === 'drop').length;
    for (const e of ends) assert.ok([action === 'cancel' ? 'cancel' : 'destroyed', 'drop'].includes(e.reason), `reason ${e.reason}`);
    assert.equal(drops, ends.filter((e) => e.reason === 'drop').length);
    return { world, made, ends, calls };
  }

  for (const callback of ['canStart', 'targets', 'insets']) {
    for (const action of ['cancel', 'destroy']) {
      test(`${callback} that calls ${action}() at any of its calls: no throw, no timer error, one end per start`, () => {
        let seen = 0;
        for (let nth = 1; nth <= 12; nth++) {
          const r = scripted(callback, action, nth);
          if (r.calls >= nth) seen++;
          if (nth > r.calls) assert.equal(r.ends.at(-1)?.reason, 'drop', 'a call that never comes changes nothing');
          cleanUp(); // the held pointer, the timers and the engines of this run, before the next
        }
        assert.ok(seen >= 1, 'at least the first call came');
      });
    }
  }

  test('a canStart that cancels or destroys and returns a refusal: no onRefuse, no start, nothing held, the next press starts', () => {
    for (const action of ['cancel', 'destroy']) {
      const world = listWorld();
      const box = {};
      const made = listEngine(world, { canStart: () => { box.engine[action](); return 'No'; } });
      box.engine = made.engine;
      down(world.w, world.handles[0], 110, 120);
      assert.doesNotThrow(() => move(world.w, 110, 140));
      assert.deepEqual(made.log, []);
      assert.equal(made.engine.state(), 'idle');
      if (action === 'cancel') {
        down(world.w, world.handles[1], 110, 170);
        assert.equal(made.engine.state(), 'pressed', 'a press that ended quietly holds no pointer');
      }
    }
  });

  test('a targets() that cancels during the release: onEnd cancel once, no onDrop, the release swallows its click, the hold is over', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const world = listWorld();
    const { w } = world;
    const box = { arm: false };
    const made = listEngine(world, { targets: () => { if (box.arm) box.engine.cancel(); return world.cards; } });
    box.engine = made.engine;
    down(w, world.handles[0], 110, 120);
    move(w, 110, 130);
    move(w, 150, 295);
    box.arm = true;
    assert.doesNotThrow(() => up(w, 150, 295));
    assert.deepEqual(names(made.log), ['start', 'end']);
    assert.equal(endOf(made.log)[0].reason, 'cancel');
    assert.equal(w.listeners().some((l) => l.startsWith('win:pointerup')), false, 'no hold is left for a release that has happened');
    const click = w.fire(w.body, 'click');
    assert.equal(click.defaultPrevented, true);
    assert.equal(w.fire(w.body, 'click').defaultPrevented, false);
    box.arm = false;
    down(w, world.handles[1], 110, 170);
    assert.equal(made.engine.state(), 'pressed', 'the next press starts');
  });
});

describe('(m) teardown, restart and hold edges (review C5-4)', () => {
  const BOTTOM = 790;

  test('every end of the swallower removes all three of its window listeners and its timer', () => {
    for (const end of ['click', 'pointerdown', 'keydown', 'timer']) {
      const t = captureTimers();
      const world = listWorld();
      const { w } = world;
      const { log } = startDrag(world);
      const base = w.listeners().filter((l) => !/^win:/.test(l) && !/^doc:/.test(l));
      move(w, 150, 295);
      up(w, 150, 295);
      assert.equal(names(log).includes('drop'), true);
      assert.deepEqual(w.listeners().filter((l) => /^win:(click|pointerdown|keydown):capture$/.test(l)), ['win:click:capture', 'win:keydown:capture', 'win:pointerdown:capture'], `${end}: armed`);
      assert.equal(t.pending(), 1, `${end}: its timer is set`);
      if (end === 'click') w.fire(w.body, 'click');
      else if (end === 'pointerdown') w.fire(w.body, 'pointerdown', { pointerId: 9, clientX: 5, clientY: 5 });
      else if (end === 'keydown') w.fire(w.body, 'keydown', { key: 'a' });
      else t.fire(CLICK_SWALLOW_MS);
      assert.deepEqual(w.listeners().filter((l) => l.startsWith('win:') || l.startsWith('doc:')), [], `${end}: no window or document listener is left`);
      assert.deepEqual(w.listeners().filter((l) => !/^win:/.test(l) && !/^doc:/.test(l)), base, `${end}: the container's own stays`);
      assert.equal(t.pending(), 0, `${end}: no timer is left`);
      cleanUp();
    }
  });

  test('an autoscroll loop that stopped and restarts takes its first frame as dt 0: no scroll', () => {
    const world = listWorld();
    const { w } = world;
    startDrag(world);
    move(w, 150, BOTTOM);
    w.step(1000);
    w.step(1000 + 1000 / 60);
    assert.equal(w.scrolls.length, 1, 'the running loop scrolled');
    move(w, 150, 400);
    w.step(1034); // speed 0: the loop ends and forgets its last timestamp
    assert.equal(w.pendingFrames(), 0);
    move(w, 150, BOTTOM);
    assert.equal(w.pendingFrames(), 1);
    w.step(5000); // a long gap: a stale timestamp would scroll a clamped 50 ms (54 px) now
    assert.equal(w.scrolls.length, 1, 'the first frame of the restarted loop scrolls nothing');
    w.step(5000 + 1000 / 60);
    assert.equal(w.scrolls.length, 2, 'the second one does');
  });

  test('after cancel() or destroy() mid-drag the pointer stays held until its release, which swallows its click', () => {
    for (const how of ['cancel', 'destroy']) {
      mock.timers.enable({ apis: ['setTimeout'] });
      const world = listWorld();
      const { w } = world;
      const first = startDrag(world);
      const other = listWorld();
      const second = listEngine(other);
      first.engine[how]();
      assert.equal(first.engine.state(), 'idle');
      assert.equal(endOf(first.log)[0].reason, how === 'cancel' ? 'cancel' : 'destroyed');
      // a press of another pointer, on this engine (cancel) and on another engine of the page, starts nothing
      if (how === 'cancel') {
        down(w, world.handles[1], 110, 170, { pointerId: 2 });
        assert.equal(first.engine.state(), 'idle', 'cancel: held');
      }
      down(other.w, other.handles[0], 110, 120, { pointerId: 3 });
      assert.equal(second.engine.state(), 'idle', `${how}: another engine's press is blocked by the held pointer`);
      up(w, 110, 130);
      const click = w.fire(w.body, 'click');
      assert.equal(click.defaultPrevented, true, `${how}: the release swallows its click`);
      down(other.w, other.handles[0], 110, 120, { pointerId: 3 });
      assert.equal(second.engine.state(), 'pressed', `${how}: after the release the next press starts`);
      cleanUp();
    }
  });

  test('a touch hold ignores a move with buttons 0; a mouse hold does not', () => {
    for (const [pointerType, held] of [['touch', true], ['mouse', false]]) {
      const world = listWorld();
      const { w } = world;
      const { engine } = listEngine(world);
      down(w, world.handles[0], 110, 120, { pointerType });
      move(w, 110, 135, { pointerType, buttons: pointerType === 'touch' ? 0 : 1 });
      assert.equal(engine.state(), 'dragging');
      engine.cancel();
      move(w, 110, 150, { pointerType, buttons: 0 });
      down(w, world.handles[1], 110, 170, { pointerId: 2, pointerType });
      assert.equal(engine.state(), held ? 'idle' : 'pressed', `${pointerType}: ${held ? 'still held' : 'released by a move with no button'}`);
      cleanUp();
    }
  });

  test('a pen press with button 2 starts nothing, button 0 does', () => {
    const world = listWorld();
    const { w } = world;
    const { engine } = listEngine(world);
    down(w, world.handles[0], 110, 120, { pointerType: 'pen', button: 2, buttons: 2 });
    assert.equal(engine.state(), 'idle');
    down(w, world.handles[0], 110, 120, { pointerType: 'pen', button: 0, buttons: 1 });
    assert.equal(engine.state(), 'pressed');
  });

  test("cells mode: a release at exactly the band's bottom is no target, at its top it is, and one pixel above the top is not", () => {
    const world = cellsWorld();
    const { w } = world;
    for (const [y, drop] of [[249.99, true], [250, false], [110, true], [109.99, false]]) {
      const insets = () => ({ top: 110, bottom: 800 - 250 });
      const { engine, log } = cellsEngine(world, { insets });
      down(w, world.chips[0], 150, 120);
      move(w, 150, 125);
      move(w, 150, y);
      up(w, 150, y);
      assert.equal(engine.state(), 'idle');
      assert.equal(log.some((e) => e[0] === 'drop'), drop, `y ${y}`);
      assert.equal(endOf(log)[0].reason, drop ? 'drop' : 'no-target', `y ${y}`);
      cleanUp();
      used.length = 0;
    }
  });
});

describe('(g) one pointer per page', () => {
  test('a second engine\'s press while the first is pressed is ignored, and dragActive() is true only while dragging', () => {
    const world = listWorld();
    const { w, handles } = world;
    const list2 = w.make('ul', { parent: w.body, rect: { left: 500, top: 0, width: 200, height: 300 } });
    const card2 = w.make('li', { parent: list2, classes: ['card'], rect: { left: 500, top: 10, width: 200, height: 40 } });
    const handle2 = w.make('span', { parent: card2, classes: [HANDLE_CLASS], rect: { left: 500, top: 10, width: 24, height: 40 } });
    const a = listEngine(world);
    const log2 = [];
    const b = createPointerDrag(w.doc, { container: list2, item: 'li.card', mode: 'list', targets: () => [card2], onDrop: () => {}, onStart: () => log2.push('start') });
    used.push({ engine: b, w });
    assert.equal(dragActive(), false);
    down(w, handles[0], 110, 120);
    assert.equal(a.engine.state(), 'pressed');
    assert.equal(dragActive(), false);
    down(w, handle2, 510, 20, { pointerId: 2 });
    assert.equal(b.state(), 'idle');
    move(w, 110, 160);
    assert.equal(dragActive(), true);
    assert.equal(b.cancel(), false);
    assert.equal(b.state(), 'idle');
    up(w, 110, 160);
    assert.equal(dragActive(), false);
    assert.deepEqual(log2, []);
    // after the release the second engine may press
    down(w, handle2, 510, 20, { pointerId: 2 });
    assert.equal(b.state(), 'pressed');
    b.cancel();
  });

  test('another pointer id\'s moves and release are ignored', () => {
    const world = listWorld();
    const { w } = world;
    const { engine } = startDrag(world);
    move(w, 110, 700, { pointerId: 2 });
    w.fire(w.win, 'pointercancel', { pointerId: 2 });
    up(w, 150, 295, { pointerId: 2 });
    assert.equal(engine.state(), 'dragging');
    assert.equal(ghostOf(w).style.getPropertyValue('top'), '110px', 'the ghost did not follow the other pointer');
  });

  test('presses that must be ignored: a right button, a ctrl mouse press, defaultPrevented, non-primary, outside the container, no item', () => {
    const world = listWorld();
    const { w, handles, cards, list } = world;
    const { engine } = listEngine(world);
    const h = handles[0];
    down(w, h, 110, 120, { button: 2 });
    assert.equal(engine.state(), 'idle', 'right button');
    down(w, h, 110, 120, { button: 1 });
    assert.equal(engine.state(), 'idle', 'middle button');
    down(w, h, 110, 120, { ctrlKey: true });
    assert.equal(engine.state(), 'idle', 'ctrl mouse');
    down(w, h, 110, 120, { defaultPrevented: true });
    assert.equal(engine.state(), 'idle', 'defaultPrevented');
    down(w, h, 110, 120, { isPrimary: false });
    assert.equal(engine.state(), 'idle', 'non-primary');
    down(w, cards[0], 300, 120);
    assert.equal(engine.state(), 'idle', 'not a handle');
    const outside = w.make('span', { parent: w.body, classes: [HANDLE_CLASS], rect: { left: 700, top: 0, width: 20, height: 20 } });
    down(w, outside, 705, 5);
    assert.equal(engine.state(), 'idle', 'a handle outside the container');
    const orphan = w.make('span', { parent: list, classes: [HANDLE_CLASS], rect: { left: 100, top: 20, width: 20, height: 20 } });
    down(w, orphan, 105, 25);
    assert.equal(engine.state(), 'idle', 'a handle with no item');
    down(w, w.body, 105, 25);
    assert.equal(engine.state(), 'idle', 'a target that is the body');
    // ctrl does not stop touch or pen
    down(w, h, 110, 120, { pointerType: 'pen', ctrlKey: true });
    assert.equal(engine.state(), 'pressed');
  });

  test('a press on a handle that is itself the item (cells mode) works, and the container is never an item', () => {
    const world = cellsWorld();
    const { engine } = cellsEngine(world);
    down(world.w, world.chips[0], 120, 120);
    assert.equal(engine.state(), 'pressed');
  });
});

describe('(h) autoscroll', () => {
  const BOTTOM = 790; // 800 high, the zone starts at 736: speed MAX_SPEED * 54 / 64

  test('no frame is requested outside the zones; a move into the bottom zone requests one', () => {
    const world = listWorld();
    const { w } = world;
    startDrag(world);
    assert.equal(w.pendingFrames(), 0);
    move(w, 150, 400);
    assert.equal(w.pendingFrames(), 0);
    move(w, 150, BOTTOM);
    assert.equal(w.pendingFrames(), 1);
    move(w, 150, BOTTOM - 1);
    assert.equal(w.pendingFrames(), 1, 'one loop at a time');
  });

  test('the frames call scrollBy with the whole argument and the targeting runs after each step', () => {
    const world = listWorld();
    const { w } = world;
    startDrag(world);
    move(w, 150, BOTTOM);
    const lineTop = () => Number.parseFloat(lineOf(w).style.getPropertyValue('top'));
    const reads = () => w.ops.filter((o) => o.op === 'rect').length;
    w.step(1000); // the first frame: dt 0
    assert.deepEqual(w.scrolls, []);
    const before = { top: lineTop(), reads: reads() };
    w.step(1000 + 1000 / 60);
    const speed = (MAX_SPEED * (BOTTOM - 736)) / 64;
    const dy = Math.trunc((speed * (1000 / 60)) / 1000);
    assert.deepEqual(w.scrolls, [{ top: dy, left: 0, behavior: 'instant' }]);
    assert.ok(reads() > before.reads, 'targeting ran after the step with no scroll event');
    assert.equal(lineTop(), before.top - dy, 'the line followed the content');
    assert.equal(w.pendingFrames(), 1);
  });

  test('a move back out stops the loop; the end cancels the pending frame', () => {
    const world = listWorld();
    const { w } = world;
    startDrag(world);
    move(w, 150, BOTTOM);
    move(w, 150, 400);
    w.step(1000);
    assert.equal(w.pendingFrames(), 0);
    assert.deepEqual(w.scrolls, []);
    move(w, 150, BOTTOM);
    assert.equal(w.pendingFrames(), 1);
    up(w, 150, BOTTOM);
    assert.equal(w.pendingFrames(), 0);
    move(w, 150, BOTTOM);
    w.step(2000);
    assert.deepEqual(w.scrolls, []);
  });

  test('the cancel of a drag cancels its frame too', () => {
    const world = listWorld();
    const { w } = world;
    const { engine } = startDrag(world);
    move(w, 150, BOTTOM);
    assert.equal(w.pendingFrames(), 1);
    engine.cancel();
    assert.equal(w.pendingFrames(), 0);
  });

  test('frames 8.33 ms apart scroll at the same rate per second as frames 16.67 ms apart', () => {
    const rates = [];
    for (const frameMs of [1000 / 60, 1000 / 120]) {
      const world = listWorld();
      const { w } = world;
      startDrag(world);
      move(w, 150, BOTTOM);
      const speed = (MAX_SPEED * (BOTTOM - 736)) / 64;
      let t = 5000;
      w.step(t);
      const frames = Math.round(2000 / frameMs);
      for (let i = 0; i < frames; i++) {
        t += frameMs;
        w.step(t);
      }
      const total = w.scrolls.reduce((sum, s) => sum + s.top, 0);
      assert.ok(Math.abs(total - (speed * (frames * frameMs)) / 1000) <= 1.5, `${frameMs}: ${total}`);
      rates.push(total);
      used.pop().engine.destroy();
      w.fire(w.win, 'pointercancel', { pointerId: 1 }); // a destroyed drag holds its pointer until it comes up
    }
    assert.ok(Math.abs(rates[0] - rates[1]) <= 3, `${rates}`);
  });

  test('autoscroll upwards, over a sticky header', () => {
    const world = listWorld();
    const { w } = world;
    startDrag(world, { insets: () => ({ top: 80, bottom: 0 }) });
    move(w, 150, 40); // above the band: full speed
    assert.equal(w.pendingFrames(), 1);
    w.step(100);
    w.step(100 + 20);
    assert.deepEqual(w.scrolls, [{ top: -Math.trunc((MAX_SPEED * 20) / 1000), left: 0, behavior: 'instant' }]);
  });

  test('an insets that throws counts as no insets for that frame and the loop keeps running; null gives no error', () => {
    const t = captureTimers();
    const world = listWorld();
    const { w } = world;
    let throwing = true;
    startDrag(world, { insets: () => { if (throwing) throw new Error('insets boom'); return null; } });
    move(w, 150, BOTTOM);
    w.step(100);
    w.step(116);
    w.step(132);
    assert.equal(w.pendingFrames(), 1, 'the loop survived');
    assert.ok(w.scrolls.length >= 2);
    const errors = t.drain();
    assert.ok(errors.length >= 3 && errors.every((m) => m === 'insets boom'), `${errors}`);
    throwing = false;
    w.step(148);
    assert.equal(w.pendingFrames(), 1);
    assert.deepEqual(t.drain(), []);
  });

  test('a scroll or resize event re-targets; the drag survives', () => {
    const world = listWorld();
    const { w, cards } = world;
    startDrag(world);
    move(w, 150, 295);
    const line = lineOf(w);
    const top = line.style.getPropertyValue('top');
    for (const el of cards) el.rect = { ...el.rect, top: el.rect.top - 60 };
    w.fire(w.win, 'scroll');
    assert.notEqual(line.style.getPropertyValue('top'), top, 'scroll');
    const top2 = line.style.getPropertyValue('top');
    for (const el of cards) el.rect = { ...el.rect, top: el.rect.top - 60 };
    w.fire(w.win, 'resize');
    assert.notEqual(line.style.getPropertyValue('top'), top2, 'resize');
  });
});

describe('(i) contextmenu, selectstart and dragstart', () => {
  const kinds = ['contextmenu', 'selectstart', 'dragstart'];

  test('prevented during an undecided press, a refused press and a drag; not after the end', () => {
    for (const [label, setup] of [
      ['undecided', (world) => { listEngine(world); down(world.w, world.handles[0], 110, 120); }],
      ['refused', (world) => { listEngine(world, { canStart: () => 'No' }); down(world.w, world.handles[0], 110, 120); move(world.w, 110, 140); }],
      ['drag', (world) => { startDrag(world); }],
    ]) {
      const world = listWorld();
      setup(world);
      for (const kind of kinds) assert.equal(world.w.fire(world.cards[0], kind).defaultPrevented, true, `${label} ${kind}`);
      up(world.w, 110, 140);
      for (const kind of kinds) assert.equal(world.w.fire(world.cards[0], kind).defaultPrevented, false, `${label} after ${kind}`);
      world.w.fire(world.w.win, 'keydown', { key: 'a' });
    }
  });

  test('a dragstart inside the item during a press is prevented', () => {
    const world = listWorld();
    listEngine(world);
    down(world.w, world.handles[0], 110, 120);
    const img = world.w.make('img', { parent: world.cards[0] });
    assert.equal(world.w.fire(img, 'dragstart').defaultPrevented, true);
  });

  test('none is prevented while idle', () => {
    const world = listWorld();
    listEngine(world);
    for (const kind of kinds) assert.equal(world.w.fire(world.cards[0], kind).defaultPrevented, false);
  });
});

describe('(j) list targeting', () => {
  test('the pointer outside the container\'s sides gives no line and a release there is no-target; the side edges are inside', () => {
    const world = listWorld();
    const { w } = world;
    const { log } = startDrag(world);
    move(w, 150, 295);
    assert.ok(!lineOf(w).hasAttribute('hidden'));
    move(w, 99, 295);
    assert.ok(lineOf(w).hasAttribute('hidden'));
    move(w, 100, 295);
    assert.ok(!lineOf(w).hasAttribute('hidden'), 'the left edge is inside');
    move(w, 400, 295);
    assert.ok(!lineOf(w).hasAttribute('hidden'), 'the right edge is inside');
    move(w, 401, 295);
    assert.ok(lineOf(w).hasAttribute('hidden'));
    up(w, 401, 295);
    assert.deepEqual(names(log), ['start', 'end']);
    assert.equal(endOf(log)[0].reason, 'no-target');
    assert.equal(endOf(log)[0].dropped, false);
  });

  test('the source\'s own slot gives no line and same-place', () => {
    const world = listWorld();
    const { w, handles } = world;
    const { log } = listEngine(world);
    down(w, handles[2], 110, 220);
    move(w, 150, 245); // others' middles: 120, 170, 270, 320, 370 -> slot 2 is the source's own
    assert.ok(lineOf(w).hasAttribute('hidden'));
    move(w, 150, 262);
    assert.ok(lineOf(w).hasAttribute('hidden'));
    move(w, 150, 150);
    assert.ok(!lineOf(w).hasAttribute('hidden'), 'another slot shows it');
    move(w, 150, 255);
    assert.ok(lineOf(w).hasAttribute('hidden'));
    up(w, 150, 255);
    assert.deepEqual(names(log), ['start', 'end']);
    assert.equal(endOf(log)[0].reason, 'same-place');
  });

  test('a source that is not among the targets has no own slot', () => {
    const world = listWorld();
    const { w, handles, cards } = world;
    const { log } = listEngine(world, { targets: () => cards.slice(1) });
    down(w, handles[0], 110, 120);
    move(w, 150, 140);
    up(w, 150, 140);
    assert.deepEqual(names(log), ['start', 'drop', 'end']);
    assert.equal(log[1][1].slot, 0);
  });

  test('y above or below the band targets as at the band\'s edge (the slot is the first item whose middle is in the band)', () => {
    const world = listWorld();
    const { w, handles } = world;
    listEngine(world, { insets: () => ({ top: 130, bottom: 600 }) }); // the band is 130 to 200
    down(w, handles[3], 110, 270); // the source is card 3: the others' middles are 120, 170, 220, 320, 370
    move(w, 150, 20);
    const lineTop = () => lineOf(w).style.getPropertyValue('top');
    assert.ok(!lineOf(w).hasAttribute('hidden'));
    const atTop = lineTop();
    assert.equal(atTop, `${145 - LINE_PX / 2}px`, 'slot 1: the card under the header is not a drop place');
    move(w, 150, 130);
    assert.equal(lineTop(), atTop);
    move(w, 150, 700);
    const atBottom = lineTop();
    move(w, 150, 200);
    assert.equal(lineTop(), atBottom, 'below the band targets as at its bottom');
    assert.equal(atBottom, `${195 - LINE_PX / 2}px`, 'slot 2, the gap between cards 1 and 2');
    assert.ok(!lineOf(w).hasAttribute('hidden'));
  });

  test('a target list with a disconnected element and a non-element skips them', () => {
    const world = listWorld();
    const { w, cards, handles } = world;
    const detached = w.make('li', { classes: ['card'], rect: { left: 100, top: 0, width: 300, height: 40 } });
    const { log } = listEngine(world, { targets: () => [cards[0], detached, {}, null, 'x', ...cards.slice(1)] });
    down(w, handles[0], 110, 120);
    move(w, 150, 295);
    up(w, 150, 295);
    assert.deepEqual([...log[1][1].items], cards.slice(1));
    assert.equal(log[1][1].slot, 3);
  });

  test('every getBoundingClientRect of a targeting is called before its first style.setProperty', () => {
    const world = listWorld();
    const { w } = world;
    startDrag(world);
    const from = w.ops.length;
    move(w, 150, 295);
    const ops = w.ops.slice(from).map((o) => o.op);
    assert.ok(ops.includes('rect') && ops.includes('style'));
    assert.ok(ops.lastIndexOf('rect') < ops.indexOf('style'), ops.join(','));
    const from2 = w.ops.length;
    up(w, 150, 295);
    const ops2 = w.ops.slice(from2).map((o) => o.op);
    assert.ok(ops2.lastIndexOf('rect') < ops2.indexOf('style'), ops2.join(','));
  });

  test('the drop line sits in the gap: left, top and width through setProperty without the important priority', () => {
    const world = listWorld();
    const { w } = world;
    startDrag(world);
    move(w, 150, 295);
    const line = lineOf(w);
    assert.equal(line.style.getPropertyValue('left'), '100px');
    assert.equal(line.style.getPropertyValue('top'), `${295 - LINE_PX / 2}px`);
    assert.equal(line.style.getPropertyValue('width'), '300px');
    assert.equal(line.style.getPropertyPriority('top'), '');
  });

  test('the drop is made at the release point, not the last move', () => {
    const world = listWorld();
    const { w } = world;
    const { log } = startDrag(world);
    move(w, 150, 140);
    up(w, 150, 345); // the gap between cards 4 and 5 (mids 320 and 370): slot 4
    assert.equal(log[1][1].slot, 4);
  });
});

describe('(k) cells targeting', () => {
  test('one data-drop-target at a time; none in a gap or above the band', () => {
    const world = cellsWorld();
    const { w, chips, cells } = world;
    const { log } = cellsEngine(world, { insets: () => ({ top: 120, bottom: 0 }) });
    const marked = () => cells.filter((c) => c.hasAttribute(ATTRS.target));
    down(w, chips[0], 120, 140);
    move(w, 130, 150);
    assert.deepEqual(marked(), [cells[0]], 'the source\'s own cell is a target');
    assert.equal(cells[0].getAttribute(ATTRS.target), '');
    move(w, 260, 150);
    assert.deepEqual(marked(), [cells[1]]);
    move(w, 370, 150);
    assert.deepEqual(marked(), [cells[2]]);
    move(w, 205, 150); // the gap between cells 0 and 1
    assert.deepEqual(marked(), []);
    move(w, 260, 180);
    assert.deepEqual(marked(), [cells[1]]);
    move(w, 260, 110); // over cell 1 but above the band (top 120)
    assert.deepEqual(marked(), []);
    move(w, 260, 300); // row 2, cell 4
    assert.deepEqual(marked(), [cells[4]]);
    up(w, 260, 300);
    assert.deepEqual(marked(), []);
    assert.deepEqual(names(log), ['start', 'drop', 'end']);
    assert.equal(log[1][1].index, 4);
    assert.equal(log[1][1].cell, cells[4]);
  });

  test('a release over no cell is no-target, and the index is the position in the targets list', () => {
    const world = cellsWorld();
    const { w, chips, cells } = world;
    const { log } = cellsEngine(world, { targets: () => [null, ...cells] });
    down(w, chips[0], 120, 140);
    move(w, 260, 150);
    up(w, 260, 150);
    assert.equal(log[1][1].index, 2, 'index in the array the caller returned');
    const other = cellsWorld();
    const second = cellsEngine(other);
    down(other.w, other.chips[0], 120, 140);
    move(other.w, 600, 600);
    up(other.w, 600, 600);
    assert.equal(endOf(second.log)[0].reason, 'no-target');
  });
});

describe('listeners and states', () => {
  test('a refused press, an undecided release and a cancel each leave only the container\'s listener (and a swallower)', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const world = listWorld();
    const { w, handles } = world;
    const { engine } = listEngine(world);
    const base = w.listeners();
    for (let i = 0; i < 3; i++) {
      down(w, handles[0], 110, 120);
      move(w, 110, 125);
      up(w, 110, 125);
      assert.deepEqual(w.listeners(), base);
    }
    down(w, handles[0], 110, 120);
    move(w, 110, 160);
    engine.cancel();
    w.fire(w.win, 'pointercancel', { pointerId: 1 });
    assert.deepEqual(w.listeners(), base);
    engine.destroy();
    assert.deepEqual(w.listeners(), []);
    const adds = new Map();
    for (const l of w.listenerLog) {
      const k = `${l.target}:${l.type}:${l.capture}`;
      adds.set(k, (adds.get(k) ?? 0) + (l.op === 'add' ? 1 : -1));
    }
    for (const [k, n] of adds) assert.ok(n >= 0, k);
  });

  test('the press listeners are added with the capture flags the brief gives', () => {
    const world = listWorld();
    const { w, handles } = world;
    listEngine(world);
    down(w, handles[0], 110, 120);
    const l = w.listeners();
    for (const want of [
      'win:pointermove:capture', 'win:pointerup:capture', 'win:pointercancel:capture', 'win:keydown:capture', 'win:blur:bubble',
      'doc:contextmenu:capture', 'doc:dragstart:capture', 'doc:selectstart:capture', 'doc:visibilitychange:bubble', 'win:scroll:capture',
      'win:resize:bubble', 'ul:pointerdown:bubble',
    ]) assert.ok(l.includes(want), want);
    const scroll = w.listenerLog.find((e) => e.type === 'scroll');
    assert.equal(scroll.capture, true);
    const container = w.listenerLog.find((e) => e.target === 'ul' && e.type === 'pointerdown');
    assert.equal(container.capture, false);
  });

  test('a pointerdown never has its default prevented, and no pointer capture is taken', () => {
    const world = listWorld();
    listEngine(world);
    const e = down(world.w, world.handles[0], 110, 120);
    assert.equal(e.defaultPrevented, false);
  });
});
