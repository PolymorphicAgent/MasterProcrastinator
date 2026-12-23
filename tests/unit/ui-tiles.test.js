// Unit tests of src/ui/tiles.js (v1.4.4, item 7): the tile row, over the fake DOM of tests/helpers/fake-ui-dom.js. The fake is given two behaviours of
// a browser that the focus rules turn on: an element that is removed or moved loses the focus, and `insertBefore` exists.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): no guard for a repeated or modified
// key; Delete not prevented or not stopped; None or the loose tile removable; the × a Tab stop; the focus after a removal going to the first tile, or
// lost after the last one; a redraw that rebuilds the tiles or lets a moved one lose the focus; a blocked pick, × or Delete still acting; no description
// on a blocked tile; a gone tile picking; the file's name left out of the labels; a late handle changing a tile that is gone or a disposed row; the
// focus following a tile that has just turned loose to the end of the row, or leaving a loose tile that had it when that tile moves.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { FakeEl, createFakeUiDom } from '../helpers/fake-ui-dom.js';
import { TILE_WORDS } from '../../src/ui/tile-model.js';
import { createTileRow } from '../../src/ui/tiles.js';

const blur = (el) => {
  const doc = el.ownerDocument;
  if (doc.activeElement !== null && el.contains(doc.activeElement)) doc.activeElement = doc.body;
};
const detach = FakeEl.prototype.remove;
FakeEl.prototype.remove = function remove() {
  blur(this);
  detach.call(this);
};
FakeEl.prototype.insertBefore = function insertBefore(node, ref) {
  if (node.parent !== null) node.remove();
  node.parent = this;
  const i = ref === null ? this.nodes.length : this.nodes.indexOf(ref);
  this.nodes.splice(i, 0, node);
};

const tick = () => new Promise((resolve) => { setImmediate(resolve); });

/** A handle whose pictures are a fixed URL. */
const handle = (name, url = 'blob:x') => ({ name, display: async () => url, markBroken() {} });

function make(options = {}, state = null) {
  const { doc } = createFakeUiDom();
  const calls = [];
  const fallbackEl = doc.createElement('button');
  doc.body.append(fallbackEl);
  const row = createTileRow(doc, {
    kind: 'color',
    label: 'Saved colors',
    handleOf: () => null,
    onPick: (v) => calls.push(['pick', v]),
    onRemove: (v) => calls.push(['remove', v]),
    onBlocked: (r) => calls.push(['blocked', r]),
    fallback: () => fallbackEl.focus(),
    ...options,
  });
  doc.body.append(row.element);
  const draw = (s) => row.draw({ pressed: null, loose: null, blocked: null, ...s });
  if (state !== null) draw(state);
  const tiles = () => row.element.byClass('tile');
  const crosses = () => row.element.byClass('tx');
  const press = (el, key, extra = {}) => {
    const e = { key, repeat: false, ctrlKey: false, metaKey: false, altKey: false, stopped: false, stopPropagation() { this.stopped = true; }, ...extra };
    el.fire('keydown', e);
    return e;
  };
  return { doc, row, draw, tiles, crosses, calls, press, fallbackEl };
}

const [A, B, C] = ['#aa0000', '#00bb00', '#0000cc'];
const COLORS = { values: [A, B, C] };

describe('the markup', () => {
  test('a named group; per value a tile and a × that is no Tab stop; hidden only with no tile', () => {
    const w = make({}, { values: [] });
    assert.equal(w.row.element.getAttribute('role'), 'group');
    assert.equal(w.row.element.getAttribute('aria-label'), 'Saved colors');
    assert.equal(w.row.element.className, 'tiles');
    assert.equal(w.row.element.hidden, true);
    w.draw(COLORS);
    assert.equal(w.row.element.hidden, false);
    assert.equal(w.row.element.children.length, 3);
    assert.deepEqual(w.row.element.children.map((c) => c.className), ['tw', 'tw', 'tw']);
    for (const t of w.tiles()) assert.deepEqual([t.tagName, t.type, t.getAttribute('tabindex')], ['BUTTON', 'button', null]);
    for (const x of w.crosses()) assert.deepEqual([x.tagName, x.type, x.getAttribute('tabindex'), x.textContent], ['BUTTON', 'button', '-1', '×']);
  });

  test('a color tile: the color through the helper, its names, pressed with a ✓ that a screen reader skips', () => {
    const w = make({}, { values: [A, B], pressed: B });
    assert.deepEqual(w.tiles().map((t) => [t.className, t.style.map.get('--c'), t.getAttribute('aria-pressed')]), [['tile sw', A, 'false'], ['tile sw', B, 'true']]);
    assert.deepEqual(w.tiles().map((t) => t.getAttribute('aria-label')), [TILE_WORDS.colorTile(A), TILE_WORDS.colorTile(B)]);
    assert.deepEqual(w.crosses().map((x) => x.getAttribute('aria-label')), [TILE_WORDS.removeColor(A), TILE_WORDS.removeColor(B)]);
    assert.deepEqual(w.tiles().map((t) => t.textContent), ['', '✓']);
    assert.equal(w.tiles()[1].children[0].getAttribute('aria-hidden'), 'true');
    w.draw({ values: [A, B], pressed: A });
    assert.deepEqual(w.tiles().map((t) => [t.textContent, t.getAttribute('aria-pressed')]), [['✓', 'true'], ['', 'false']]);
  });

  test('an icon tile: the picture through the handle, then the file name in the labels and the title; a fallback name is left out', async () => {
    const names = { f_a: 'cat<b>.png', f_b: 'file' };
    const w = make({ kind: 'icon', label: 'Saved icons', handleOf: async (id) => handle(names[id], `blob:${id}`) }, { values: ['f_a', 'f_b'] });
    const imgs = w.row.element.byTag('img');
    assert.deepEqual(imgs.map((i) => [i.src, i.alt]), [['img/placeholder.png', ''], ['img/placeholder.png', '']]);
    assert.deepEqual(w.tiles().map((t) => t.getAttribute('aria-label')), [TILE_WORDS.iconTile(1, ''), TILE_WORDS.iconTile(2, '')]);
    await tick();
    assert.deepEqual(imgs.map((i) => i.src), ['blob:f_a', 'blob:f_b']);
    assert.deepEqual(w.tiles().map((t) => t.getAttribute('aria-label')), [TILE_WORDS.iconTile(1, 'cat<b>.png'), 'Saved icon 2. Press Delete to remove']);
    assert.deepEqual(w.crosses().map((x) => x.getAttribute('aria-label')), ['Remove saved icon 1: cat<b>.png', 'Remove saved icon 2']);
    assert.deepEqual(w.tiles().map((t) => t.getAttribute('title')), ['cat<b>.png', null]);
    assert.equal(w.tiles()[0].textContent, '', 'the name is never text of the tile, nor HTML');
  });

  test('the place in the label follows the tiles before it', async () => {
    const w = make({ kind: 'icon', handleOf: async () => handle('a.png') }, { values: ['f_a', 'f_b'] });
    await tick();
    w.draw({ values: ['f_b'] });
    assert.equal(w.tiles()[0].getAttribute('aria-label'), TILE_WORDS.iconTile(1, 'a.png'));
    assert.equal(w.crosses()[0].getAttribute('aria-label'), 'Remove saved icon 1: a.png');
  });

  test('a picture that is not there: the placeholder, the name says so, it can be removed and a pick says why', async () => {
    const w = make({ kind: 'icon', handleOf: async (id) => (id === 'f_gone' ? null : Promise.reject(new Error('x'))) }, { values: ['f_gone', 'f_bad'] });
    await tick();
    assert.deepEqual(w.tiles().map((t) => t.getAttribute('aria-label')), [TILE_WORDS.iconTileGone(1), TILE_WORDS.iconTileGone(2)]);
    assert.deepEqual(w.row.element.byTag('img').map((i) => i.src), ['img/placeholder.png', 'img/placeholder.png']);
    w.tiles()[0].click();
    w.crosses()[0].click();
    w.press(w.tiles()[1], 'Delete');
    assert.deepEqual(w.calls, [['blocked', TILE_WORDS.tileGone], ['remove', 'f_gone'], ['remove', 'f_bad']]);
  });

  test('a None tile first and a loose tile last: no ×, pressed by their value, Delete and Backspace ignored', async () => {
    const w = make({ kind: 'icon', none: true, handleOf: async () => handle('d.png') }, { values: ['f_a'], loose: 'f_d' });
    await tick();
    const [none, saved, loose] = w.tiles();
    assert.equal(none.textContent, 'None');
    assert.equal(none.getAttribute('aria-pressed'), 'true');
    assert.equal(saved.getAttribute('aria-label'), TILE_WORDS.iconTile(1, 'd.png'), 'None is no saved icon and takes no number');
    assert.equal(loose.getAttribute('aria-label'), TILE_WORDS.looseIcon);
    assert.equal(loose.getAttribute('title'), 'd.png');
    assert.equal(w.crosses().length, 1);
    for (const t of [none, loose]) {
      for (const key of ['Delete', 'Backspace']) assert.equal(w.press(t, key).defaultPrevented, false, key);
    }
    w.draw({ values: ['f_a'], loose: 'f_d', pressed: 'f_d' });
    assert.deepEqual(w.tiles().map((t) => t.getAttribute('aria-pressed')), ['false', 'false', 'true']);
    none.click();
    loose.click();
    assert.deepEqual(w.calls, [['pick', null], ['pick', 'f_d']]);
  });

  test('a gone loose tile has its own name and its own sentence; a loose value that is saved is no second tile and takes its × back', async () => {
    const w = make({ kind: 'icon', handleOf: async () => null }, { values: [], loose: 'f_d' });
    await tick();
    assert.equal(w.tiles()[0].getAttribute('aria-label'), TILE_WORDS.looseIconGone);
    w.tiles()[0].click();
    assert.deepEqual(w.calls, [['blocked', TILE_WORDS.defaultGone]], 'it has no × to remove: the sentence does not say so');
    assert.equal(w.crosses().length, 0);
    w.draw({ values: ['f_d'], loose: 'f_d' });
    assert.equal(w.tiles().length, 1);
    assert.equal(w.crosses().length, 1);
  });
});

describe('picking and removing', () => {
  test('a click picks, a click on × removes; Delete and Backspace on a tile remove it, prevented and stopped', () => {
    const w = make({}, COLORS);
    w.tiles()[0].click();
    w.crosses()[1].click();
    const del = w.press(w.tiles()[2], 'Delete');
    const back = w.press(w.tiles()[0], 'Backspace');
    for (const e of [del, back]) assert.deepEqual([e.defaultPrevented, e.stopped], [true, true]);
    assert.deepEqual(w.calls, [['pick', A], ['remove', B], ['remove', C], ['remove', A]]);
    const other = w.press(w.tiles()[0], 'Enter');
    assert.deepEqual([other.defaultPrevented, other.stopped], [false, false]);
    assert.equal(w.calls.length, 4);
  });

  test('a repeated or modified key is prevented and stopped but removes nothing: a held Delete takes one tile', () => {
    const w = make({}, COLORS);
    w.tiles()[0].focus();
    w.press(w.tiles()[0], 'Delete');
    w.draw({ values: [B, C] });
    assert.equal(w.doc.activeElement, w.tiles()[0]);
    for (const extra of [{ repeat: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      const e = w.press(w.doc.activeElement, 'Delete', extra);
      assert.deepEqual([e.defaultPrevented, e.stopped], [true, true], JSON.stringify(extra));
    }
    assert.deepEqual(w.calls, [['remove', A]]);
  });

  test('blocked: every pick, × and Delete is aria-disabled, says the reason as title and description, and only calls onBlocked', async () => {
    const w = make({ kind: 'icon', none: true, handleOf: async () => handle('a.png') }, { values: ['f_a'], loose: 'f_d' });
    await tick();
    w.draw({ values: ['f_a'], loose: 'f_d', blocked: { reason: 'Down.', describedBy: 'why-1' } });
    const controls = [...w.tiles(), ...w.crosses()];
    assert.equal(controls.length, 4);
    for (const c of controls) assert.deepEqual([c.getAttribute('aria-disabled'), c.getAttribute('title'), c.getAttribute('aria-describedby')], ['true', 'Down.', 'why-1']);
    for (const c of controls) c.click();
    w.press(w.tiles()[1], 'Delete');
    assert.deepEqual(w.calls, Array(5).fill(['blocked', 'Down.']));
    w.draw({ values: ['f_a'], loose: 'f_d', blocked: null });
    for (const c of controls) assert.deepEqual([c.getAttribute('aria-disabled'), c.getAttribute('aria-describedby')], [null, null]);
    assert.deepEqual(w.tiles().map((t) => t.getAttribute('title')), [null, 'a.png', 'a.png']);
    assert.equal(w.crosses()[0].getAttribute('title'), null);
  });
});

describe('the focus', () => {
  const focusedIndex = (w) => w.tiles().indexOf(w.doc.activeElement);

  for (const [label, at, left, expected] of [
    ['the first', 0, [B, C], 0],
    ['the middle', 1, [A, C], 1],
    ['the last', 2, [A, B], 1],
  ]) {
    test(`after ${label} tile goes, the focus is on the tile now at its place, else the last`, () => {
      const w = make({}, COLORS);
      w.tiles()[at].focus();
      w.draw({ values: left });
      assert.equal(focusedIndex(w), expected);
    });
  }

  test('a focused tile that turns loose counts as gone: the tile now at its place takes the focus; a loose tile that had it keeps it', () => {
    for (const on of ['tiles', 'crosses']) {
      const w = make({}, COLORS);
      w[on]()[0].focus();
      w.draw({ values: [B, C], loose: A }); // General between the two writes of a removal of the default's tile
      assert.equal(focusedIndex(w), 0, on);
      w.tiles()[2].focus();
      w.draw({ values: [B, C], loose: A, pressed: A });
      assert.equal(focusedIndex(w), 2, `${on}: the loose tile keeps it`);
      w.draw({ values: [B, C, '#777777'], loose: A, pressed: A }); // a tile comes in before it (another tab)
      assert.equal(focusedIndex(w), 3, `${on}: the loose tile keeps it as it moves`);
    }
  });

  test('the × that had the focus goes with its tile: the tile at that place takes it', () => {
    const w = make({}, COLORS);
    w.crosses()[0].focus();
    w.draw({ values: [B, C] });
    assert.equal(focusedIndex(w), 0);
  });

  test('after the last tile of the row goes, fallback() takes the focus; with a None tile, None does', () => {
    const w = make({}, { values: [A] });
    w.tiles()[0].focus();
    w.draw({ values: [] });
    assert.equal(w.doc.activeElement, w.fallbackEl);
    assert.equal(w.row.element.hidden, true);

    const n = make({ kind: 'icon', none: true, handleOf: async () => handle('a') }, { values: ['f_a'] });
    n.tiles()[1].focus();
    n.draw({ values: [] });
    assert.equal(n.doc.activeElement, n.tiles()[0]);
  });

  test('a redraw keeps the same element focused, also when a tile comes in before it (an Undo, another tab)', () => {
    const w = make({}, { values: [B, C] });
    const kept = w.tiles()[1];
    kept.focus();
    w.draw({ values: [B, C], pressed: C });
    assert.equal(w.tiles()[1], kept);
    w.draw({ values: [A, B, C] });
    assert.equal(w.tiles()[2], kept);
    assert.equal(w.doc.activeElement, kept);
    assert.deepEqual(w.tiles().map((t) => t.style.map.get('--c')), [A, B, C]);
  });

  test('a moved tile that had the focus keeps it', () => {
    const w = make({}, { values: [A, B] });
    const moved = w.tiles()[1];
    moved.focus();
    w.draw({ values: [B, A] });
    assert.equal(w.tiles()[0], moved);
    assert.equal(w.doc.activeElement, moved);
  });

  test('a removal elsewhere in the row, or with the focus outside it, moves nothing', () => {
    const w = make({}, COLORS);
    w.fallbackEl.focus();
    w.draw({ values: [B, C] });
    assert.equal(w.doc.activeElement, w.fallbackEl);
    w.tiles()[0].focus();
    w.draw({ values: [B] });
    assert.equal(w.doc.activeElement, w.tiles()[0]);
  });

  test('focusValue focuses that tile and says whether it could', () => {
    const w = make({}, COLORS);
    assert.equal(w.row.focusValue(B), true);
    assert.equal(w.doc.activeElement, w.tiles()[1]);
    assert.equal(w.row.focusValue('#123456'), false);
    assert.equal(w.doc.activeElement, w.tiles()[1]);
    w.row.dispose();
    assert.equal(w.row.focusValue(A), false);
  });
});

describe('dispose and mistakes', () => {
  test('after dispose a click, a key, a draw and a late handle change nothing', async () => {
    let give;
    const w = make({ kind: 'icon', handleOf: () => new Promise((resolve) => { give = resolve; }) }, { values: ['f_a'] });
    const tile = w.tiles()[0];
    w.row.dispose();
    give(handle('late.png'));
    await tick();
    assert.equal(tile.getAttribute('aria-label'), TILE_WORDS.iconTile(1, ''));
    assert.equal(w.row.element.byTag('img')[0].src, 'img/placeholder.png');
    tile.click();
    w.crosses()[0].click();
    w.press(tile, 'Delete');
    w.draw({ values: [] });
    assert.deepEqual(w.calls, []);
    assert.equal(w.tiles().length, 1);
  });

  test('a handle that arrives after its tile went changes nothing', async () => {
    let give;
    const w = make({ kind: 'icon', handleOf: () => new Promise((resolve) => { give = resolve; }) }, { values: ['f_a'] });
    const tile = w.tiles()[0];
    const img = w.row.element.byTag('img')[0];
    w.draw({ values: [] });
    give(handle('late.png'));
    await tick();
    assert.equal(tile.getAttribute('aria-label'), TILE_WORDS.iconTile(1, ''));
    assert.equal(img.src, 'img/placeholder.png');
  });

  test('a caller\'s mistake is a TypeError that names the function, never a value', () => {
    const { doc } = createFakeUiDom();
    const good = { kind: 'color', label: 'l', onPick() {}, onRemove() {}, onBlocked() {}, fallback() {} };
    const bad = [{ kind: 'x' }, { label: 1 }, { kind: 'icon' }, { onPick: null }, { onRemove: null }, { onBlocked: null }, { fallback: null }];
    for (const extra of bad) assert.throws(() => createTileRow(doc, { ...good, ...extra }), { name: 'TypeError', message: /^createTileRow: / }, JSON.stringify(extra));
    assert.throws(() => createTileRow(null, good), { name: 'TypeError', message: /^createTileRow: / });
    const row = createTileRow(doc, good);
    for (const state of [null, {}, { values: [1], pressed: null }, { values: [], pressed: 1 }, { values: [], pressed: null, loose: 1 }, { values: [], pressed: null, blocked: {} }]) {
      assert.throws(() => row.draw(state), { name: 'TypeError', message: /^createTileRow: state/ }, JSON.stringify(state));
    }
  });
});
