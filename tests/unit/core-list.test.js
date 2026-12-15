// tests/unit/core-list.test.js (v1.2.3, items 2 and 3): the list-position helpers of src/core/schema.js. `findItemIndex` and
// `moveInList` against classic 1.1's own `findTaskIndex` and `moveTaskInList` (js/store.js, loaded with `loadStore()`), on a
// written-out corpus; `placeOf` and `insertAt` (v2's own record of a removal and its undo); `KEYS.sealBrokenHandled`.
// The corpus is plain JSON, so classic (a vm with its own Array and Object) and v2 get equal data.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { KEYS, PLACE_IDS_MAX, findItemIndex, insertAt, moveInList, placeOf } from '../../src/core/schema.js';
import { loadStore } from '../helpers/store-vm.js';

const classic = loadStore();
const clone = (v) => JSON.parse(JSON.stringify(v));

/** What classic's findTaskIndex answers for (list, target), both handed over as JSON text. */
const classicFind = (list, target) => classic.run(`findTaskIndex(${JSON.stringify(list)}, ${JSON.stringify(target)})`);

/** Classic's moveTaskInList on a copy: { index, list }. */
const classicMove = (list, target, place) => classic.plain(classic.run(
  `(() => { const l = ${JSON.stringify(list)}; const index = moveTaskInList(l, ${JSON.stringify(target)}, ${JSON.stringify(place)}); return { index, list: l }; })()`,
));

const v2Move = (list, target, place) => {
  const l = clone(list);
  const index = moveInList(l, target, place);
  return { index, list: l };
};

const abc = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];

/** The corpus of lists: ids, an id-less item, a numeric id, null and other non-objects, duplicates of one id, an empty list. */
const LISTS = {
  empty: [],
  abcd: abc,
  nulls: [null, { id: 'a' }, 7, 'a', { id: 'b' }, [1], null, { id: 'c' }],
  duplicates: [{ id: 'a', n: 1 }, { id: 'b' }, { id: 'a', n: 2 }, { id: 'c' }],
  idless: [{ id: 'a' }, { title: 'x' }, { id: 'b' }, { title: 'x', n: 1 }, { id: 'c' }],
  numeric: [{ id: 1 }, { id: 'a' }, { id: 2 }, { id: 'b' }],
  single: [{ id: 'only' }],
};

/** Targets: a string id, an object with an id (a stale copy, by id), an id-less object (by its JSON), a numeric id, a non-item. */
const TARGETS = [
  'a', 'b', 'c', 'd', 'gone', '', 'only',
  { id: 'b', title: 'a stale copy' }, { id: 'zzz' }, { id: 1 }, { title: 'x' }, { title: 'x', n: 1 }, { title: 'x', n: 2 }, {},
  null, 7, 1, ['a'], undefined,
];

const PLACES = [
  {}, { before: [], after: [] },
  { before: ['c'] }, { before: ['d', 'c'] }, { before: ['gone', 'b'] }, { before: ['gone'] },
  { after: ['a'] }, { after: ['gone', 'c'] }, { after: ['gone'] },
  // a non-empty `before` whose ids are all gone while an `after` id survives: classic and moveInList put the item at the end
  { before: ['gone'], after: ['a'] }, { before: [], after: ['c', 'a'] }, { before: ['c'], after: ['a'] },
  { before: [{ id: 'b' }] }, { before: [{ title: 'x' }] }, { after: [{ title: 'x', n: 1 }] }, { before: ['a'], after: ['d'] },
];

describe('findItemIndex against classic findTaskIndex', () => {
  test('every corpus list and target gives classic\'s index', () => {
    let n = 0;
    for (const [name, list] of Object.entries(LISTS)) {
      for (const target of TARGETS) {
        if (target === undefined) continue; // JSON text has no undefined; classic is asked the others
        assert.equal(findItemIndex(clone(list), clone(target)), classicFind(list, target), `${name}: ${JSON.stringify(target)}`);
        n++;
      }
    }
    assert.ok(n > 100);
  });

  test('named cases: first object entry by id, non-objects never match, an id-less object by its JSON, not by reference', () => {
    assert.equal(findItemIndex(LISTS.nulls, 'a'), 1); // the string 'a' at index 3 is not an object
    assert.equal(findItemIndex(LISTS.duplicates, 'a'), 0);
    assert.equal(findItemIndex(LISTS.duplicates, { id: 'a', n: 2 }), 0); // an object with a string id: by that id
    assert.equal(findItemIndex(LISTS.idless, { title: 'x' }), 1);
    assert.equal(findItemIndex(LISTS.idless, { title: 'x', n: 1 }), 3);
    const list = [{ title: 'x' }];
    assert.equal(findItemIndex(list, { title: 'x' }), 0, 'a different object with the same JSON is found');
    assert.equal(findItemIndex(LISTS.numeric, { id: 2 }), 2, 'a numeric id is no string id: found by its JSON');
    assert.equal(findItemIndex(LISTS.numeric, { id: 3 }), -1);
    assert.equal(findItemIndex(LISTS.empty, 'a'), -1);
    assert.equal(findItemIndex([null, 7], null), -1);
    assert.throws(() => findItemIndex('a', 'a'), (e) => e instanceof TypeError && /findItemIndex/.test(e.message));
  });
});

describe('moveInList against classic moveTaskInList', () => {
  test('every corpus list, target and place gives classic\'s index and list', () => {
    let n = 0;
    for (const [name, list] of Object.entries(LISTS)) {
      for (const target of TARGETS) {
        if (target === undefined) continue;
        for (const place of PLACES) {
          assert.deepEqual(v2Move(list, clone(target), clone(place)), classicMove(list, target, place),
            `${name}: ${JSON.stringify(target)} ${JSON.stringify(place)}`);
          n++;
        }
      }
    }
    assert.ok(n > 1000);
  });

  test('named cases: before wins, after only when before is empty, a non-empty before whose ids are gone sends it to the end', () => {
    assert.deepEqual(v2Move(abc, 'a', { before: ['c'] }), { index: 1, list: [{ id: 'b' }, { id: 'a' }, { id: 'c' }, { id: 'd' }] });
    assert.deepEqual(v2Move(abc, 'a', { after: ['c'] }), { index: 2, list: [{ id: 'b' }, { id: 'c' }, { id: 'a' }, { id: 'd' }] });
    const gone = v2Move(abc, 'a', { before: ['gone'], after: ['c'] });
    assert.equal(gone.index, 3);
    assert.deepEqual(gone.list.map((e) => e.id), ['b', 'c', 'd', 'a']);
    assert.deepEqual(classicMove(abc, 'a', { before: ['gone'], after: ['c'] }), gone);
    assert.deepEqual(v2Move(abc, 'gone', { before: ['c'] }), { index: -1, list: abc });
  });

  test('it splices the list it is given, in place', () => {
    const list = clone(abc);
    assert.equal(moveInList(list, 'd', { before: ['a'] }), 0);
    assert.deepEqual(list.map((e) => e.id), ['d', 'a', 'b', 'c']);
  });

  test('a caller\'s mistake is a TypeError naming the function', () => {
    assert.throws(() => moveInList('x', 'a'), (e) => e instanceof TypeError && /moveInList/.test(e.message));
    assert.throws(() => moveInList([], 'a', { before: 'c' }), (e) => e instanceof TypeError && /moveInList/.test(e.message));
    assert.throws(() => moveInList([], 'a', null), (e) => e instanceof TypeError && /moveInList/.test(e.message));
  });
});

describe('placeOf', () => {
  test('before: the string ids after the item, nearest first; after: the ones before it, nearest first', () => {
    assert.deepEqual(placeOf(abc, 1), { before: ['c', 'd'], after: ['a'] });
    assert.deepEqual(placeOf(abc, 0), { before: ['b', 'c', 'd'], after: [] });
    assert.deepEqual(placeOf(abc, 3), { before: [], after: ['c', 'b', 'a'] });
    assert.deepEqual(placeOf([], 0), { before: [], after: [] });
  });

  test('non-object entries and items without a string id are skipped', () => {
    const list = [{ id: 'a' }, null, { id: 5 }, { title: 'x' }, { id: 'b' }, 'c', [1], { id: 'c' }, { id: 'd' }];
    assert.deepEqual(placeOf(list, 4), { before: ['c', 'd'], after: ['a'] });
    assert.deepEqual(placeOf(list, 3), { before: ['b', 'c', 'd'], after: ['a'] });
  });

  test('each side is cut to the nearest PLACE_IDS_MAX (50)', () => {
    assert.equal(PLACE_IDS_MAX, 50);
    const list = Array.from({ length: 300 }, (_, i) => ({ id: `t${i}` }));
    const p = placeOf(list, 150);
    assert.equal(p.before.length, 50);
    assert.equal(p.after.length, 50);
    assert.deepEqual(p.before.slice(0, 2), ['t151', 't152']);
    assert.equal(p.before[49], 't200');
    assert.deepEqual(p.after.slice(0, 2), ['t149', 't148']);
    assert.equal(p.after[49], 't100');
    assert.deepEqual(placeOf(list, 10).after.length, 10);
  });

  test('an index outside the list is a TypeError naming the function', () => {
    for (const bad of [-1, 5, 1.5, '1', null, NaN]) {
      assert.throws(() => placeOf(abc.slice(0, 4), bad === 5 ? 5 : bad), (e) => e instanceof TypeError && /placeOf/.test(e.message), String(bad));
    }
    assert.throws(() => placeOf('x', 0), (e) => e instanceof TypeError && /placeOf/.test(e.message));
  });
});

describe('insertAt', () => {
  const ids = (list) => list.map((e) => e.id);

  test('a removal and its undo put the item back at its index when its neighbours are there', () => {
    for (let i = 0; i < abc.length; i++) {
      const list = clone(abc);
      const place = placeOf(list, i);
      const [item] = list.splice(i, 1);
      assert.equal(insertAt(list, item, place), i);
      assert.deepEqual(list, abc, `index ${i}`);
    }
  });

  test('before its nearest surviving before neighbour, else after its nearest surviving after neighbour, else the end', () => {
    const list = clone(abc);
    const place = placeOf(list, 1); // b: before [c, d], after [a]
    const [b] = list.splice(1, 1);
    list.splice(1, 1); // c is gone too: the nearest surviving before neighbour is d
    const l1 = clone(list);
    assert.equal(insertAt(l1, b, place), 1);
    assert.deepEqual(ids(l1), ['a', 'b', 'd']);
    const l2 = clone(l1.filter((e) => e.id !== 'b' && e.id !== 'd')); // [a]: no before neighbour survives; after is a
    assert.equal(insertAt(l2, b, place), 1);
    assert.deepEqual(ids(l2), ['a', 'b']);
    const l3 = [{ id: 'z' }]; // no neighbour survives: the end
    assert.equal(insertAt(l3, b, place), 1);
    assert.deepEqual(ids(l3), ['z', 'b']);
    const l4 = [];
    assert.equal(insertAt(l4, b, { before: [], after: [] }), 0);
    assert.equal(insertAt([{ id: 'q' }], b), 1);
  });

  test('a non-empty before whose ids are all gone still uses after (not moveInList\'s rule): [a,b,c,d], b removed, then c and d removed, e appended', () => {
    const list = clone(abc);
    const place = placeOf(list, 1);
    const [b] = list.splice(1, 1);
    list.splice(1, 2); // c and d
    list.push({ id: 'e' });
    assert.deepEqual(ids(list), ['a', 'e']);
    assert.equal(insertAt(list, b, place), 1);
    assert.deepEqual(ids(list), ['a', 'b', 'e']);
    // and moveInList, kept for classic's parity, sends the same item to the end
    const l2 = [{ id: 'a' }, { id: 'e' }, clone(b)];
    moveInList(l2, 'b', place);
    assert.deepEqual(ids(l2), ['a', 'e', 'b']);
  });

  test('a caller\'s mistake is a TypeError naming the function', () => {
    assert.throws(() => insertAt('x', {}), (e) => e instanceof TypeError && /insertAt/.test(e.message));
    assert.throws(() => insertAt([], null), (e) => e instanceof TypeError && /insertAt/.test(e.message));
    assert.throws(() => insertAt([], {}, { after: 'a' }), (e) => e instanceof TypeError && /insertAt/.test(e.message));
  });
});

describe('KEYS.sealBrokenHandled', () => {
  test('it is mp.sealBrokenHandled', () => {
    assert.equal(KEYS.sealBrokenHandled, 'mp.sealBrokenHandled');
  });
});
