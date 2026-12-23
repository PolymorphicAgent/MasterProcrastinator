// tests/unit/core-sort.test.js (v1.3.6, item 3; roadmap section 4.5 "Sort: hw.sort", B27): the sort the page shows (`sortOf`) and the patch of a
// change (`sortPatch`) of src/core/schema.js, and the exported `SORTS` and `SORT_SEED_KEY`. Classic's `hw.sort` seeds the sort until the user's
// first change in the new app; the new app never writes `hw.sort`.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): seeding ignored when `mp.settings`
// has other fields (a stored `sort` read as `'manual'` whenever the object has another key, or classic's key read only for an empty object).
// v1.4.1 (item 1), `showCreatedOf` / `showCreatedPatch` must fail on: `showCreatedOf` true for a truthy string; the patch built from
// `settingsView` (a first write would store the seeded sort and particle values); `on` not checked as a boolean.
// v1.5.0 (item 1), `viewOf` / `viewPatch` must fail on: an unknown stored value written back (the patch built from the stored string instead of the shown
// view); `viewOf` accepting any string.
// v1.5.1 (item 1), `calendarModeOf` / `calendarModePatch` must fail on: `calendarModeOf` accepting any string (or an inherited field); an unknown stored value
// written back (the patch built by comparing the stored string instead of the shown mode); the patch dropping `view` or an unknown field.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import {
  CALENDAR_MODES, FILTER_TYPES, SETTINGS_FIELDS, SORTS, SORT_SEED_KEY, VIEW_CHOICES, calendarModeOf, calendarModePatch, filterTypeOf, filterTypePatch, patchSettings,
  seedSettings, settingsView, showCreatedOf, showCreatedPatch, sortOf, sortPatch, viewOf, viewPatch,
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

// ---------- the created date (v1.4.1, brief item 1; roadmap section 4.5 "showCreated") ----------

describe('showCreatedOf', () => {
  test('a stored boolean is the user\'s (stored: true); nothing stored shows off (stored: false)', () => {
    assert.deepEqual({ ...showCreatedOf({ showCreated: true }) }, { on: true, stored: true });
    assert.deepEqual({ ...showCreatedOf({ showCreated: false }) }, { on: false, stored: true });
    assert.deepEqual({ ...showCreatedOf({}) }, { on: false, stored: false });
    assert.deepEqual({ ...showCreatedOf({ sort: 'title', particles: {} }) }, { on: false, stored: false });
  });

  test('a stored non-boolean shows off, is not stored, and is never an inherited key', () => {
    for (const bad of ['true', 'yes', '', 1, 0, null, [], [true], {}, { on: true }]) {
      assert.deepEqual({ ...showCreatedOf({ showCreated: bad }) }, { on: false, stored: false }, JSON.stringify(bad));
    }
    assert.deepEqual({ ...showCreatedOf(Object.create({ showCreated: true })) }, { on: false, stored: false });
  });

  test('every showCreated case of v2-perm-settings.json: a boolean shows, anything else is off with stored: false', () => {
    const data = JSON.parse(fs.readFileSync(new URL('../fixtures/v2-perm-settings.json', import.meta.url), 'utf8'));
    const cases = data.cases.filter((c) => c.key === 'mp.settings' && /^showCreated:/.test(c.name));
    assert.equal(cases.length, 6);
    for (const c of cases) {
      const v = c.value.showCreated;
      const want = typeof v === 'boolean' ? { on: v, stored: true } : { on: false, stored: false };
      assert.deepEqual({ ...showCreatedOf(c.value) }, want, c.name);
    }
  });

  test('the result is frozen, and a non-object raw is a TypeError naming the function', () => {
    assert.ok(Object.isFrozen(showCreatedOf({})));
    for (const bad of [null, undefined, 'x', 5, []]) assert.throws(() => showCreatedOf(bad), (e) => e instanceof TypeError && /^showCreatedOf: /.test(e.message));
  });
});

describe('showCreatedPatch', () => {
  test('what the page already shows is null, stored or default', () => {
    assert.equal(showCreatedPatch({}, false), null, 'the default is off: the first write is only for turning it on');
    assert.equal(showCreatedPatch({ showCreated: true }, true), null);
    assert.equal(showCreatedPatch({ showCreated: false }, false), null);
    assert.equal(showCreatedPatch({ showCreated: 'yes' }, false), null, 'a non-boolean shows off');
  });

  test('a first write from nothing is { showCreated: true } and adds nothing else; a seeded sort or particle value is never stored', () => {
    assert.deepEqual(showCreatedPatch({}, true), { showCreated: true });
    assert.deepEqual(Object.keys(showCreatedPatch({}, true)), ['showCreated']);
    const out = showCreatedPatch({ particles: { on: false } }, true);
    assert.deepEqual(out, { particles: { on: false }, showCreated: true });
    assert.equal(Object.hasOwn(out, 'sort'), false);
    assert.equal(Object.hasOwn(out.particles, 'count'), false);
    assert.equal(Object.hasOwn(out.particles, 'max'), false);
  });

  test('another value is the patched settings: showCreated set, every other and unknown field kept, key order kept', () => {
    const raw = { view: 'calendar', unknown: { a: [1] }, sort: 'title', particles: { on: false, extra: true }, showCreated: true };
    const out = showCreatedPatch(raw, false);
    assert.deepEqual(out, { view: 'calendar', unknown: { a: [1] }, sort: 'title', particles: { on: false, extra: true }, showCreated: false });
    assert.deepEqual(Object.keys(out), Object.keys(raw));
    assert.equal(raw.showCreated, true, 'raw is not changed');
    assert.deepEqual(showCreatedPatch({ showCreated: 'yes' }, true), { showCreated: true }, 'an invalid stored value is replaced by a real one');
    assert.deepEqual(showCreatedPatch({ showCreated: true }, false), patchSettings({ showCreated: true }, { showCreated: false }));
    assert.equal(settingsView(showCreatedPatch({}, true)).showCreated, true);
  });

  test('an on that is not a boolean is a TypeError naming the function and not the value; a view is not a raw', () => {
    for (const bad of ['', 'true', 'bogus-value', 1, 0, null, undefined, {}, [true]]) {
      assert.throws(() => showCreatedPatch({}, bad), (e) => e instanceof TypeError && /^showCreatedPatch: /.test(e.message) && !e.message.includes('bogus-value'));
    }
    assert.throws(() => showCreatedPatch(null, true), TypeError);
    assert.throws(() => showCreatedPatch(settingsView({}), true), (e) => e instanceof TypeError && /showCreatedPatch/.test(e.message));
  });
});

// ---------- the view (v1.5.0, brief item 1; roadmap section 4.5 "view") ----------

/** The `view` values of the settings permutations, and of the two future fixtures. */
const viewCases = () => {
  const data = JSON.parse(fs.readFileSync(new URL('../fixtures/v2-perm-settings.json', import.meta.url), 'utf8'));
  const values = data.cases.filter((c) => c.key === 'mp.settings' && /^view:/.test(c.name)).map((c) => c.value.view);
  assert.equal(values.length, 9);
  return [...values, 'agenda', 'List', 'Calendar', ' list'];
};

describe('VIEW_CHOICES and viewOf', () => {
  test('VIEW_CHOICES is list then calendar, frozen, and what SETTINGS_FIELDS.view accepts', () => {
    assert.deepEqual([...VIEW_CHOICES], ['list', 'calendar']);
    assert.ok(Object.isFrozen(VIEW_CHOICES));
    for (const v of VIEW_CHOICES) assert.equal(SETTINGS_FIELDS.view.valid(v), true, v);
    assert.equal(SETTINGS_FIELDS.view.valid('week'), false);
  });

  test('every view value of the fixtures: list and calendar are the user\'s (stored: true), anything else shows the list (stored: false), nothing else read', () => {
    for (const v of viewCases()) {
      const want = v === 'list' || v === 'calendar' ? { view: v, stored: true } : { view: 'list', stored: false };
      assert.deepEqual({ ...viewOf({ view: v }) }, want, JSON.stringify(v));
    }
    assert.deepEqual({ ...viewOf({}) }, { view: 'list', stored: false });
    assert.deepEqual({ ...viewOf({ calendarMode: 'week', sort: 'title' }) }, { view: 'list', stored: false });
    assert.deepEqual({ ...viewOf(Object.create({ view: 'calendar' })) }, { view: 'list', stored: false });
  });

  test('the result is frozen, and a non-object raw is a TypeError naming the function', () => {
    assert.ok(Object.isFrozen(viewOf({})));
    for (const bad of [null, undefined, 'x', 5, []]) assert.throws(() => viewOf(bad), (e) => e instanceof TypeError && /^viewOf: /.test(e.message));
  });
});

describe('viewPatch', () => {
  test('the view the page already shows is null, stored or default: an unknown stored value is never written back as the list', () => {
    assert.equal(viewPatch({}, 'list'), null);
    assert.equal(viewPatch({ view: 'calendar' }, 'calendar'), null);
    assert.equal(viewPatch({ view: 'list' }, 'list'), null);
    for (const v of viewCases()) {
      if (v === 'calendar') continue;
      assert.equal(viewPatch({ view: v }, 'list'), null, `shows the list, so choosing List writes nothing: ${JSON.stringify(v)}`);
    }
  });

  test('another view is the patched settings: view set, every other field and unknown field kept, key order kept, calendarMode untouched', () => {
    const raw = { calendarMode: 'week', unknown: { a: [1] }, sort: 'title', particles: { on: false, extra: true }, view: 'list' };
    const out = viewPatch(raw, 'calendar');
    assert.deepEqual(out, { calendarMode: 'week', unknown: { a: [1] }, sort: 'title', particles: { on: false, extra: true }, view: 'calendar' });
    assert.deepEqual(Object.keys(out), Object.keys(raw));
    assert.equal(raw.view, 'list', 'raw is not changed');
    assert.deepEqual(viewPatch({}, 'calendar'), { view: 'calendar' });
    assert.deepEqual(viewPatch({ view: 'calendar' }, 'list'), { view: 'list' });
    assert.deepEqual(viewPatch({ view: 'agenda', calendarMode: 'year' }, 'calendar'), { view: 'calendar', calendarMode: 'year' }, 'a pick replaces an unknown value');
    assert.equal(settingsView(viewPatch({}, 'calendar')).view, 'calendar');
  });

  test('a view outside the two is a TypeError naming the function and not the value; a settings view is not a raw', () => {
    for (const bad of ['', 'bogus', 'List', null, undefined, 5, {}, ['list']]) {
      assert.throws(() => viewPatch({}, bad), (e) => e instanceof TypeError && /^viewPatch: /.test(e.message) && !e.message.includes('bogus'));
    }
    assert.throws(() => viewPatch(null, 'calendar'), TypeError);
    assert.throws(() => viewPatch(settingsView({}), 'calendar'), (e) => e instanceof TypeError && /viewPatch/.test(e.message));
  });
});

// ---------- Month | Week (v1.5.1, brief item 1; roadmap section 4.5 "calendarMode") ----------

/** The `calendarMode` values of the settings permutations, and some more unknown ones. */
const modeCases = () => {
  const data = JSON.parse(fs.readFileSync(new URL('../fixtures/v2-perm-settings.json', import.meta.url), 'utf8'));
  const values = data.cases.filter((c) => c.key === 'mp.settings' && /^calendarMode:/.test(c.name)).map((c) => c.value.calendarMode);
  assert.equal(values.length, 5);
  return [...values, 'Week', 'Month', ' week', '', ['week'], {}];
};

describe('CALENDAR_MODES and calendarModeOf', () => {
  test('CALENDAR_MODES is month then week, frozen, and what SETTINGS_FIELDS.calendarMode accepts', () => {
    assert.deepEqual([...CALENDAR_MODES], ['month', 'week']);
    assert.ok(Object.isFrozen(CALENDAR_MODES));
    for (const m of CALENDAR_MODES) assert.equal(SETTINGS_FIELDS.calendarMode.valid(m), true, m);
    assert.equal(SETTINGS_FIELDS.calendarMode.valid('year'), false);
  });

  test('every calendarMode value of the fixtures: month and week are the user\'s (stored: true), anything else shows the month (stored: false), nothing else read', () => {
    for (const v of modeCases()) {
      const want = v === 'month' || v === 'week' ? { mode: v, stored: true } : { mode: 'month', stored: false };
      assert.deepEqual({ ...calendarModeOf({ calendarMode: v }) }, want, JSON.stringify(v));
    }
    assert.deepEqual({ ...calendarModeOf({}) }, { mode: 'month', stored: false });
    assert.deepEqual({ ...calendarModeOf({ view: 'calendar', sort: 'title' }) }, { mode: 'month', stored: false });
    assert.deepEqual({ ...calendarModeOf(Object.create({ calendarMode: 'week' })) }, { mode: 'month', stored: false });
  });

  test('the result is frozen, and a non-object raw is a TypeError naming the function', () => {
    assert.ok(Object.isFrozen(calendarModeOf({})));
    assert.ok(Object.isFrozen(calendarModeOf({ calendarMode: 'week' })));
    for (const bad of [null, undefined, 'x', 5, []]) assert.throws(() => calendarModeOf(bad), (e) => e instanceof TypeError && /^calendarModeOf: /.test(e.message));
  });
});

describe('calendarModePatch', () => {
  test('the mode the page already shows is null, stored or default: an unknown stored value is never written back as the month', () => {
    assert.equal(calendarModePatch({}, 'month'), null);
    assert.equal(calendarModePatch({ calendarMode: 'month' }, 'month'), null);
    assert.equal(calendarModePatch({ calendarMode: 'week' }, 'week'), null);
    for (const v of modeCases()) {
      if (v === 'week') continue;
      assert.equal(calendarModePatch({ calendarMode: v }, 'month'), null, `shows the month, so choosing Month writes nothing: ${JSON.stringify(v)}`);
    }
  });

  test('another mode is the patched settings: calendarMode set, every other field and unknown field kept, key order kept, view untouched', () => {
    const raw = { view: 'calendar', unknown: { a: [1] }, sort: 'title', particles: { on: false, extra: true }, calendarMode: 'month' };
    const out = calendarModePatch(raw, 'week');
    assert.deepEqual(out, { view: 'calendar', unknown: { a: [1] }, sort: 'title', particles: { on: false, extra: true }, calendarMode: 'week' });
    assert.deepEqual(Object.keys(out), Object.keys(raw));
    assert.equal(raw.calendarMode, 'month', 'raw is not changed');
    assert.deepEqual(calendarModePatch({}, 'week'), { calendarMode: 'week' });
    assert.deepEqual(calendarModePatch({ calendarMode: 'week' }, 'month'), { calendarMode: 'month' });
    assert.deepEqual(calendarModePatch({ calendarMode: 'year', view: 'agenda' }, 'week'), { calendarMode: 'week', view: 'agenda' }, 'a pick replaces an unknown value');
    assert.equal(settingsView(calendarModePatch({}, 'week')).calendarMode, 'week');
  });

  test('a mode outside the two is a TypeError naming the function and not the value; a settings view is not a raw', () => {
    for (const bad of ['', 'bogus', 'Week', 'year', null, undefined, 5, {}, ['week']]) {
      assert.throws(() => calendarModePatch({}, bad), (e) => e instanceof TypeError && /^calendarModePatch: /.test(e.message) && !e.message.includes('bogus'));
    }
    assert.throws(() => calendarModePatch(null, 'week'), TypeError);
    assert.throws(() => calendarModePatch(settingsView({}), 'week'), (e) => e instanceof TypeError && /calendarModePatch/.test(e.message));
  });
});
