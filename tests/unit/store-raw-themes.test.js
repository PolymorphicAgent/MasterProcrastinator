// Unit tests of the two other frozen formats that js/store.js holds (v1.1.2, item 13): "Export raw data" (buildRawExport)
// and the custom-theme read-modify-write (mergeThemeOverwrite, themesCommit). The seal and the commit are in store.test.js.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CLASSIC_DIRS } from '../helpers/paths.js';
import { loadStore } from '../helpers/store-vm.js';

const NOW = Date.UTC(2026, 11, 6, 15, 30, 45, 123); // 2026-12-06T15:30:45.123Z

/** buildRawExport over a plain object of raw strings (a missing key reads as null, like localStorage.getItem). */
function rawExport(s, store, now = NOW) {
  s.sandbox.fakeStore = store;
  return s.plain(s.run(`buildRawExport((key) => (key in fakeStore ? fakeStore[key] : null), ${now})`));
}

for (const dir of CLASSIC_DIRS) {
  describe(`classic in ${dir}: "Export raw data" (frozen, brief item 6)`, () => {
    test('a corrupt hw.tasks is exported as its raw string, labelled by key, in the decided file format', () => {
      const s = loadStore({ dir });
      const out = rawExport(s, { 'hw.tasks': '[{"id":"t_1",' });
      assert.equal(out.name, 'master-procrastinator-raw-2026-12-06.json');
      assert.deepEqual(JSON.parse(out.text), { rawExport: 1, exportedAt: '2026-12-06T15:30:45.123Z', keys: { 'hw.tasks': '[{"id":"t_1",' } });
      assert.deepEqual(Object.keys(JSON.parse(out.text)), ['rawExport', 'exportedAt', 'keys']);
    });

    test('values that parse but are not an array are exported too: {}, 5, null, a string; so is invalid JSON', () => {
      const s = loadStore({ dir });
      for (const raw of ['{}', '5', 'null', '"text"', 'true', 'not json', '[1,2', '{"a":']) {
        const out = rawExport(s, { 'hw.tasks': raw });
        assert.deepEqual(JSON.parse(out.text).keys, { 'hw.tasks': raw }, raw);
      }
    });

    test('an empty string and an absent key are not exported (both mean an empty list)', () => {
      const s = loadStore({ dir });
      assert.equal(rawExport(s, { 'hw.tasks': '' }), null);
      assert.equal(rawExport(s, {}), null);
      assert.equal(rawExport(s, { 'hw.tasks': '', 'hw.mp_custom_themes_v1': '' }), null);
    });

    test('nothing when no key is unreadable: readable lists (an empty array, items) give no file', () => {
      const s = loadStore({ dir });
      assert.equal(rawExport(s, { 'hw.tasks': '[]', 'hw.mp_custom_themes_v1': '[]' }), null);
      assert.equal(rawExport(s, { 'hw.tasks': '[{"id":"t_1"}]', 'hw.mp_custom_themes_v1': '[null,5]' }), null);
    });

    test('both keys when both are unreadable; only the unreadable one when one is fine', () => {
      const s = loadStore({ dir });
      const both = rawExport(s, { 'hw.tasks': 'oops', 'hw.mp_custom_themes_v1': '{"x":1}' });
      assert.deepEqual(JSON.parse(both.text).keys, { 'hw.tasks': 'oops', 'hw.mp_custom_themes_v1': '{"x":1}' });
      const one = rawExport(s, { 'hw.tasks': '[]', 'hw.mp_custom_themes_v1': 'oops' });
      assert.deepEqual(JSON.parse(one.text).keys, { 'hw.mp_custom_themes_v1': 'oops' });
    });

    test('never any other key and never mp.reminders*: the device token and the topic stay out, however the keys look', () => {
      const s = loadStore({ dir });
      const secret = JSON.stringify({ token: 'SECRET-TOKEN-123', topic: 'SECRET-TOPIC-456' });
      const out = rawExport(s, {
        'hw.tasks': '[oops',
        'mp.reminders.device': secret,
        'mp.reminders': secret,
        'mp.settings': 'not json',
        'hw.sort': 'manual',
        'hw.tasksSeal': '9:00000000',
        noFirstVisit: 'true',
      });
      assert.deepEqual(Object.keys(JSON.parse(out.text).keys), ['hw.tasks']);
      assert.ok(!out.text.includes('SECRET-TOKEN-123'));
      assert.ok(!out.text.includes('SECRET-TOPIC-456'));
      // and with the tasks fine, a corrupt mp.* key alone gives no file
      assert.equal(rawExport(s, { 'hw.tasks': '[]', 'mp.reminders.device': secret, 'mp.settings': 'not json' }), null);
    });

    test('the raw strings are exported byte for byte, whatever they hold (quotes, newlines, a lone surrogate)', () => {
      const s = loadStore({ dir });
      const raw = '[{"title":"line\nbreak \\ud83d \u2028 \\"q\\""';
      s.sandbox.fakeStore = { 'hw.tasks': raw };
      const text = s.run('buildRawExport((k) => fakeStore[k] ?? null, 0).text');
      assert.equal(JSON.parse(text).keys['hw.tasks'], raw);
    });

    test('it reads through getItem only: it needs no state and no IndexedDB', () => {
      const s = loadStore({ dir, state: { loaded: false } });
      s.run('state = undefined');
      assert.ok(rawExport(s, { 'hw.tasks': '{' }));
    });
  });
}

for (const dir of CLASSIC_DIRS) {
  describe(`classic in ${dir}: the custom-theme merge (frozen behaviour, brief item 7)`, () => {
    const merge = (s, fresh, edited) => {
      s.sandbox.fresh = JSON.stringify(fresh);
      s.sandbox.edited = JSON.stringify(edited);
      return s.plain(s.run('mergeThemeOverwrite(JSON.parse(fresh), JSON.parse(edited))'));
    };

    test("v2's fields survive an overwrite: top-level shadow and v2, vars keys the editor doesn't know, and untouched fields", () => {
      const s = loadStore({ dir });
      const fresh = {
        id: 'custom_1', name: 'Old name', isPreset: undefined, description: 'kept', shadow: { blur: 4 }, v2: { rail: 'x' },
        vars: { '--bg': '#000000', '--v2-only': '#123456' },
        particles: { hue: 10 },
      };
      const out = merge(s, fresh, { name: 'New name', vars: { '--bg': '#111111', '--text': '#ffffff' }, particles: { hue: 99 } });
      assert.equal(out.name, 'New name');
      assert.equal(out.description, 'kept');
      assert.deepEqual(out.shadow, { blur: 4 });
      assert.deepEqual(out.v2, { rail: 'x' });
      assert.deepEqual(out.vars, { '--bg': '#111111', '--v2-only': '#123456', '--text': '#ffffff' }); // merged key by key
      assert.equal(out.id, 'custom_1');
    });

    test('the edited particles replace the stored ones (no merge); isPreset is never added', () => {
      const s = loadStore({ dir });
      const out = merge(s, { id: 'c', name: 'n', vars: {}, particles: { a: 1, b: 2 } }, { name: 'n', vars: {}, particles: { c: 3 } });
      assert.deepEqual(out.particles, { c: 3 });
      assert.equal('isPreset' in out, false);
    });

    test('a fresh theme whose vars is not an object starts from an empty vars', () => {
      const s = loadStore({ dir });
      for (const vars of [null, 'text', 5, [1, 2], undefined]) {
        const out = merge(s, { id: 'c', name: 'n', vars }, { name: 'n', vars: { '--bg': '#fff' }, particles: {} });
        assert.deepEqual(out.vars, { '--bg': '#fff' });
      }
    });

    test('a theme key named __proto__ in the fresh theme or in the edit stays data and pollutes nothing', () => {
      const s = loadStore({ dir });
      s.sandbox.fresh = '{"id":"c","name":"n","__proto__":{"polluted":1},"vars":{"__proto__":{"polluted":2}}}';
      s.sandbox.edited = '{"name":"n2","vars":{"--bg":"#fff","__proto__":{"polluted":3}}}';
      const out = s.run('JSON.stringify(mergeThemeOverwrite(JSON.parse(fresh), JSON.parse(edited)))');
      assert.equal(s.run('({}).polluted'), undefined);
      assert.equal(JSON.parse(out).name, 'n2');
    });
  });
}

describe('the custom-theme read-modify-write (themesCommit)', () => {
  const KEY = 'hw.mp_custom_themes_v1';
  const themes = [
    { id: 'custom_a', name: 'A', vars: { '--bg': '#000000' } },
    { id: 'custom_b', name: 'B', vars: {}, shadow: { x: 1 } },
  ];

  test('re-reads at the moment of the write and patches by id: a theme another tab added is kept', () => {
    const s = loadStore({ local: { [KEY]: JSON.stringify(themes) } });
    // this tab's in-memory list is stale: it never saw custom_b. The patch is by id on the fresh list.
    const out = s.plain(s.run(`themesCommit((list, ctx) => {
      const i = list.findIndex(t => isObj(t) && t.id === 'custom_a');
      if (i < 0) return null;
      list[i] = mergeThemeOverwrite(list[i], { name: 'A2', vars: { '--text': '#fff' }, particles: { hue: 1 } });
      return list;
    })`));
    assert.equal(out.status, 'written');
    const stored = JSON.parse(s.stored(KEY));
    assert.deepEqual(stored.map((x) => x.id), ['custom_a', 'custom_b']);
    assert.equal(stored[0].name, 'A2');
    assert.deepEqual(stored[0].vars, { '--bg': '#000000', '--text': '#fff' });
    assert.deepEqual(stored[1], themes[1]); // untouched entries stay value for value (no isPreset, no rebuilt vars)
  });

  test('a vanished id: the caller saves the edited theme as a new one on the fresh list', () => {
    const s = loadStore({ local: { [KEY]: JSON.stringify([themes[1]]) } });
    const out = s.plain(s.run(`themesCommit((list) => {
      if (list.findIndex(t => isObj(t) && t.id === 'custom_a') >= 0) return null;
      list.push({ id: 'custom_new', name: 'A2', vars: {}, particles: {} });
      return list;
    })`));
    assert.equal(out.status, 'written');
    assert.deepEqual(JSON.parse(s.stored(KEY)).map((x) => x.id), ['custom_b', 'custom_new']);
  });

  test('entries that are not themes are written back as read', () => {
    const raw = '[null,{"id":"custom_a","name":"A"},5,{"name":"no id"},"x"]';
    const s = loadStore({ local: { [KEY]: raw } });
    s.run(`themesCommit((list) => { const i = list.findIndex(t => isObj(t) && typeof t.id === 'string'); list[i] = { ...list[i], name: 'A2' }; return list; })`);
    assert.equal(s.stored(KEY), '[null,{"id":"custom_a","name":"A2"},5,{"name":"no id"},"x"]');
  });

  test('an unreadable key is never overwritten: the commit refuses and nothing is written', () => {
    for (const raw of ['{"id":"custom_a"}', '5', 'null', '[{"id":', 'garbage']) {
      const s = loadStore({ local: { [KEY]: raw } });
      const out = s.plain(s.run(`themesCommit((list) => { list.push({ id: 'x' }); return list; })`));
      assert.equal(out.status, 'unreadable', raw);
      assert.equal(s.stored(KEY), raw, raw);
      assert.deepEqual(s.log, [], raw);
    }
  });

  test('absent and empty-string keys are empty lists: the first save writes a list', () => {
    for (const local of [{}, { [KEY]: '' }]) {
      const s = loadStore({ local });
      s.run(`themesCommit((list) => { list.push({ id: 'custom_a', name: 'A', vars: {} }); return list; })`);
      assert.deepEqual(JSON.parse(s.stored(KEY)).map((x) => x.id), ['custom_a']);
    }
  });

  test('a failed write reports failed and leaves the stored list as it was; no tasks key or seal is touched', () => {
    const s = loadStore({ local: { [KEY]: JSON.stringify(themes) } });
    s.storage.failSetItem((key) => key === KEY);
    const out = s.plain(s.run(`themesCommit((list) => { list.push({ id: 'x' }); return list; })`));
    assert.equal(out.status, 'failed');
    assert.equal(s.stored(KEY), JSON.stringify(themes));
    assert.ok(s.log.every((e) => e.key === KEY));
  });

  test('a patch with nothing to change writes nothing', () => {
    const s = loadStore({ local: { [KEY]: JSON.stringify(themes) } });
    assert.equal(s.plain(s.run('themesCommit(() => null)')).status, 'noop');
    assert.deepEqual(s.log, []);
  });
});
