// tests/unit/core-sort.test.js (v1.3.6, item 3; roadmap section 4.5 "Sort: hw.sort", B27): the sort the page shows (`sortOf`) and the patch of a
// change (`sortPatch`) of src/core/schema.js, and the exported `SORTS` and `SORT_SEED_KEY`. Classic's `hw.sort` seeds the sort until the user's
// first change in the new app; the new app never writes `hw.sort`.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): seeding ignored when `mp.settings`
// has other fields (a stored `sort` read as `'manual'` whenever the object has another key, or classic's key read only for an empty object).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  FILTER_TYPES, SETTINGS_FIELDS, SORTS, SORT_SEED_KEY, filterTypeOf, filterTypePatch, patchSettings, seedSettings, settingsView, sortOf, sortPatch,
} from '../../src/core/schema.js';

describe('the constants', () => {
  test('SORTS is the four sorts, frozen, and the one list SETTINGS_FIELDS.sort and seedSettings use; SORT_SEED_KEY is hw.sort', () => {
    assert.deepEqual([...SORTS], ['manual', 'dueAsc', 'dueDesc', 'title']);
    assert.ok(Object.isFrozen(SORTS));
    assert.equal(SORT_SEED_KEY, 'hw.sort');
    for (const s of SORTS) {
      assert.equal(SETTINGS_FIELDS.sort.valid(s), true, s);
      assert.equal(seedSettings({ sort: s }).sort, s, s);
    }
    assert.equal(SETTINGS_FIELDS.sort.valid('dueasc'), false);
  });
});

describe('sortOf', () => {
  test('a stored valid sort wins over hw.sort (stored: true), whatever classic holds', () => {
    for (const stored of SORTS) {
      for (const classic of [null, 'title', 'dueDesc', 'manual', 'bogus', '']) {
        const v = sortOf({ sort: stored }, classic);
        assert.deepEqual({ ...v }, { sort: stored, stored: true }, `${stored} over ${classic}`);
      }
    }
  });

  test('no stored sort: seeded from hw.sort when it is one of the four, else manual (stored: false)', () => {
    for (const classic of SORTS) assert.deepEqual({ ...sortOf({}, classic) }, { sort: classic, stored: false }, classic);
    for (const classic of [null, undefined, '', 'bogus', 'DUEASC', 'dueAsc ', 5, {}, []]) {
      assert.deepEqual({ ...sortOf({}, classic) }, { sort: 'manual', stored: false }, JSON.stringify(classic));
    }
  });

  test('an invalid stored value counts as not stored: it is seeded, never shown (a number, null, a wrong case, an object)', () => {
    for (const bad of [5, null, true, 'Manual', 'due', '', {}, ['title']]) {
      assert.deepEqual({ ...sortOf({ sort: bad }, 'title') }, { sort: 'title', stored: false }, JSON.stringify(bad));
      assert.deepEqual({ ...sortOf({ sort: bad }, null) }, { sort: 'manual', stored: false }, JSON.stringify(bad));
    }
  });

  test('other fields in mp.settings change nothing: seeding is per field (mutation: seeding ignored when mp.settings has other fields)', () => {
    const others = { view: 'calendar', showCreated: true, particles: { on: false }, unknown: 1, lastDarkTheme: 'midnight' };
    assert.deepEqual({ ...sortOf(others, 'dueDesc') }, { sort: 'dueDesc', stored: false });
    assert.deepEqual({ ...sortOf({ ...others, sort: 'title' }, 'dueDesc') }, { sort: 'title', stored: true });
  });

  test('the result is frozen, an inherited sort is not stored, and a non-object raw is a TypeError', () => {
    assert.ok(Object.isFrozen(sortOf({}, null)));
    const inherited = Object.create({ sort: 'title' });
    assert.deepEqual({ ...sortOf(inherited, null) }, { sort: 'manual', stored: false }, 'an inherited sort is not the user\'s');
    for (const bad of [null, undefined, 'x', 5, []]) assert.throws(() => sortOf(bad, null), (e) => e instanceof TypeError && /^sortOf: /.test(e.message));
  });
});

describe('sortPatch', () => {
  test('the sort the page already shows is null, stored or seeded', () => {
    assert.equal(sortPatch({ sort: 'title' }, 'dueAsc', 'title'), null, 'the stored one');
    assert.equal(sortPatch({}, 'dueAsc', 'dueAsc'), null, 'the seeded one: the first change writes only a different sort');
    assert.equal(sortPatch({}, null, 'manual'), null);
    assert.equal(sortPatch({ sort: 'bogus' }, 'title', 'title'), null, 'an invalid stored value shows the seed');
  });

  test('another sort is the patched settings: sort set, every other field and unknown field kept, key order kept', () => {
    const raw = { view: 'calendar', unknown: { a: [1] }, particles: { on: false, count: 7, extra: true }, sort: 'title' };
    const out = sortPatch(raw, 'dueAsc', 'dueDesc');
    assert.deepEqual(out, { view: 'calendar', unknown: { a: [1] }, particles: { on: false, count: 7, extra: true }, sort: 'dueDesc' });
    assert.deepEqual(Object.keys(out), Object.keys(raw));
    assert.equal(raw.sort, 'title', 'raw is not changed');
    assert.deepEqual(sortPatch({}, 'title', 'manual'), { sort: 'manual' }, 'back to manual when classic holds another sort is a change');
    assert.deepEqual(sortPatch({ sort: 'bogus' }, null, 'title'), { sort: 'title' });
    assert.equal(settingsView(sortPatch({}, null, 'title')).sort, 'title');
    assert.deepEqual(sortPatch({}, null, 'title'), patchSettings({}, { sort: 'title' }));
  });

  test('a sort that is not one of the four is a TypeError naming the function and not the value; a view is not a raw', () => {
    for (const bad of ['', 'bogus', 'Title', null, undefined, 5, {}, ['title']]) {
      assert.throws(() => sortPatch({}, null, bad), (e) => e instanceof TypeError && /^sortPatch: /.test(e.message) && !e.message.includes('bogus'));
    }
    assert.throws(() => sortPatch(null, null, 'title'), TypeError);
    assert.throws(() => sortPatch(settingsView({}), null, 'title'), (e) => e instanceof TypeError && /sortPatch/.test(e.message));
  });

  test('the new app never writes hw.sort: the patch holds mp.settings fields only', () => {
    const out = sortPatch({}, 'title', 'dueAsc');
    assert.deepEqual(Object.keys(out), ['sort']);
  });
});

// ---------- the type filter (v1.4.0, brief item 2; roadmap section 4.5 "filterType") ----------

describe('FILTER_TYPES and filterTypeOf', () => {
  test('FILTER_TYPES is All, Tasks, Events, frozen, and the one list SETTINGS_FIELDS.filterType accepts', () => {
    assert.deepEqual([...FILTER_TYPES], ['all', 'tasks', 'events']);
    assert.ok(Object.isFrozen(FILTER_TYPES));
    for (const t of FILTER_TYPES) assert.equal(SETTINGS_FIELDS.filterType.valid(t), true, t);
    assert.equal(SETTINGS_FIELDS.filterType.valid('Events'), false);
  });

  test('a stored valid type is the user\'s (stored: true); nothing stored shows all (stored: false)', () => {
    for (const t of FILTER_TYPES) assert.deepEqual({ ...filterTypeOf({ filterType: t }) }, { type: t, stored: true }, t);
    assert.deepEqual({ ...filterTypeOf({}) }, { type: 'all', stored: false });
    assert.deepEqual({ ...filterTypeOf({ sort: 'title', particles: {} }) }, { type: 'all', stored: false });
  });

  test('an unknown stored value shows all, is not stored, and is never an inherited key', () => {
    for (const bad of ['', 'Events', 'note', 'task', null, 5, true, ['events'], {}]) {
      assert.deepEqual({ ...filterTypeOf({ filterType: bad }) }, { type: 'all', stored: false }, JSON.stringify(bad));
    }
    assert.deepEqual({ ...filterTypeOf(Object.create({ filterType: 'events' })) }, { type: 'all', stored: false });
  });

  test('the result is frozen, and a non-object raw is a TypeError naming the function', () => {
    assert.ok(Object.isFrozen(filterTypeOf({})));
    for (const bad of [null, undefined, 'x', 5, []]) assert.throws(() => filterTypeOf(bad), (e) => e instanceof TypeError && /^filterTypeOf: /.test(e.message));
  });
});

describe('filterTypePatch', () => {
  test('the type the page already shows is null, stored or default', () => {
    assert.equal(filterTypePatch({}, 'all'), null, 'the default: the first change writes only a different type');
    assert.equal(filterTypePatch({ filterType: 'events' }, 'events'), null);
    assert.equal(filterTypePatch({ filterType: 'bogus' }, 'all'), null, 'an invalid stored value shows all');
  });

  test('another type is the patched settings: filterType set, every other field and unknown field kept, key order kept', () => {
    const raw = { view: 'calendar', unknown: { a: [1] }, sort: 'title', particles: { on: false, extra: true }, filterType: 'tasks' };
    const out = filterTypePatch(raw, 'events');
    assert.deepEqual(out, { view: 'calendar', unknown: { a: [1] }, sort: 'title', particles: { on: false, extra: true }, filterType: 'events' });
    assert.deepEqual(Object.keys(out), Object.keys(raw));
    assert.equal(raw.filterType, 'tasks', 'raw is not changed');
    assert.deepEqual(filterTypePatch({}, 'tasks'), { filterType: 'tasks' });
    assert.deepEqual(filterTypePatch({ filterType: 'events' }, 'all'), { filterType: 'all' }, 'back to all is a change when events is stored');
    assert.deepEqual(filterTypePatch({ filterType: 'bogus' }, 'events'), { filterType: 'events' });
    assert.deepEqual(filterTypePatch({}, 'tasks'), patchSettings({}, { filterType: 'tasks' }));
    assert.equal(settingsView(filterTypePatch({}, 'events')).filterType, 'events');
  });

  test('a type outside the three is a TypeError naming the function and not the value; a view is not a raw', () => {
    for (const bad of ['', 'bogus', 'Events', null, undefined, 5, {}, ['events']]) {
      assert.throws(() => filterTypePatch({}, bad), (e) => e instanceof TypeError && /^filterTypePatch: /.test(e.message) && !e.message.includes('bogus'));
    }
    assert.throws(() => filterTypePatch(null, 'events'), TypeError);
    assert.throws(() => filterTypePatch(settingsView({}), 'events'), (e) => e instanceof TypeError && /filterTypePatch/.test(e.message));
  });
});
