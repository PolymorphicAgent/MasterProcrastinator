// tests/unit/core-schema.test.js (v1.2.1, items 9 to 12): src/core/schema.js. Parsing that drops the reserved keys, the
// verdict per read-modify-write key (the table of item 10 is written out here, not computed), item views and patches
// (the field table, the attachment classes, the guards, restore, remove), the own-key lookups, and the settings and tiles
// schemas. v2 against classic's own functions is tests/unit/core-classic-parity.test.js (part 4).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import {
  DROPPED_KEYS, ITEM_FIELDS, KEYS, KEY_RULES, LEGACY_INLINE, SETTINGS_FIELDS, clampSetting, defaultColorPatch, defaultIconPatch, hex6,
  holdsInlineData, inlineIconOf, isEventOver, isInlineAttachment, isPastEvent, itemView, listView, parseJSON, patchItem, patchSettings,
  patchTiles, readVerdict, seedSettings, settingsView, tilePatch, tilesView, toolbarSearchOf, toolbarSearchPatch,
} from '../../src/core/schema.js';

const fixture = (name) => fs.readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));

// ---------- parseJSON (item 9) ----------

describe('parseJSON', () => {
  test('the three reserved keys are dropped at the top, inside objects, inside arrays of objects and in an id-less nested value', () => {
    const text = '{"__proto__":{"a":1},"constructor":{"x":1},"prototype":2,"keep":1,'
      + '"o":{"__proto__":1,"k":{"constructor":1,"v":2}},"arr":[{"prototype":1,"z":1},[{"__proto__":{}}],3,null],"deep":{"a":{"b":{"__proto__":0}}}}';
    const v = parseJSON(text);
    assert.deepEqual(Object.keys(v), ['keep', 'o', 'arr', 'deep']);
    assert.deepEqual(plain(v), { keep: 1, o: { k: { v: 2 } }, arr: [{ z: 1 }, [{}], 3, null], deep: { a: { b: {} } } });
    assert.deepEqual(DROPPED_KEYS, ['__proto__', 'constructor', 'prototype']);
    assert.equal(Object.isFrozen(DROPPED_KEYS), true);
  });

  test('other keys survive: toString, hasOwnProperty, valueOf, and an id whose value is "__proto__"', () => {
    const v = parseJSON('[{"id":"__proto__","toString":1,"hasOwnProperty":2,"valueOf":3,"__proto__x":4,"constructors":5}]');
    assert.deepEqual(plain(v), [{ id: '__proto__', toString: 1, hasOwnProperty: 2, valueOf: 3, __proto__x: 4, constructors: 5 }]);
  });

  test('a top-level array, string, number, null and boolean parse as JSON does', () => {
    assert.deepEqual(parseJSON('[1,2]'), [1, 2]);
    assert.equal(parseJSON('"x"'), 'x');
    assert.equal(parseJSON('null'), null);
    assert.equal(parseJSON('true'), true);
    assert.equal(parseJSON('7'), 7);
  });

  test('nothing is polluted: parsing v1-hostile-proto.json leaves Object.prototype alone and the objects without the keys', () => {
    const text = fixture('v1-hostile-proto.json');
    const v = parseJSON(text);
    assert.equal(({}).polluted, undefined);
    assert.equal(Object.prototype.polluted, undefined);
    assert.equal(Object.getPrototypeOf(v), Object.prototype);
    assert.equal(Object.hasOwn(v, '__proto__'), false);
    assert.equal(Object.hasOwn(v, 'constructor'), false);
    const text2 = JSON.stringify(v);
    assert.doesNotMatch(text2, /"(?:__proto__|constructor|prototype)":/);
    assert.equal(v.tasks[0].id, 't_p_item'); // the field named __proto__ is gone; the item is intact
    assert.equal(v.tasks[1].id, '__proto__'); // an id whose VALUE is "__proto__" stays
    assert.equal(v.tasks[0].polluted, undefined);
    assert.equal(v.tasks[0].completed, false);
  });

  test('bad JSON throws SyntaxError; a non-string throws TypeError', () => {
    for (const bad of ['', '{', '[1', 'nope', '{"a":}', "{'a':1}", ' ']) assert.throws(() => parseJSON(bad), SyntaxError, JSON.stringify(bad));
    for (const bad of [null, undefined, 1, {}, [], true]) assert.throws(() => parseJSON(bad), { name: 'TypeError', message: /parseJSON/ });
  });

  test('the 5.1 MB hw.tasks of v1-inline-near-quota.json parses in under 3 s', () => {
    const f = JSON.parse(fixture('v1-inline-near-quota.json'));
    const text = JSON.stringify(f.local['hw.tasks']);
    assert.ok(text.length > 4.5e6, `near the quota: ${text.length}`);
    const t0 = Date.now();
    const v = parseJSON(text);
    const ms = Date.now() - t0;
    assert.equal(v.length, f.local['hw.tasks'].length);
    assert.ok(ms < 3000, `parsed in ${ms} ms`);
  });

  test('an array nested 100,000 deep with a __proto__ key at the bottom parses and loses that key (no RangeError)', () => {
    const depth = 100000;
    const text = '['.repeat(depth) + '{"__proto__":{"x":1},"keep":1}' + ']'.repeat(depth);
    const v = parseJSON(text);
    let node = v;
    for (let i = 0; i < depth - 1; i++) node = node[0];
    assert.equal(Array.isArray(node), true);
    assert.deepEqual(plain(node[0]), { keep: 1 });
    assert.equal(Object.hasOwn(node[0], '__proto__'), false);
  });

  test('objects nested 100,000 deep lose a reserved key at the bottom too', () => {
    const depth = 100000;
    const text = '{"a":'.repeat(depth) + '{"constructor":1,"k":2}' + '}'.repeat(depth);
    let node = parseJSON(text);
    for (let i = 0; i < depth; i++) node = node.a;
    assert.deepEqual(Object.keys(node), ['k']);
  });
});

// ---------- keys and the verdict (item 10) ----------

describe('KEYS and KEY_RULES', () => {
  test('the key names are classic\'s and §4.12\'s, frozen', () => {
    assert.deepEqual({ ...KEYS }, {
      tasks: 'hw.tasks', seal: 'hw.tasksSeal', sealBroken: 'hw.tasksSealBroken', themes: 'hw.mp_custom_themes_v1',
      activeTheme: 'hw.mp_active_theme_v1', settings: 'mp.settings', tiles: 'mp.tiles', pendingDeletes: 'mp.pendingDeletes',
      protectedFiles: 'mp.protectedFiles', schema: 'hw.schema', classic: 'mp.classic', sealBrokenHandled: 'mp.sealBrokenHandled',
      // Changes on purpose in v1.2.4: the first-load keys of §4.5 (written whole, in the lock, by migrate.js; none is read-modify-write)
      lastBackupBuild: 'mp.lastBackupBuild', lastBackupVersion: 'mp.lastBackupVersion', lastRollOff: 'mp.lastRollOff',
      // Changes on purpose in v1.3.3: the seen keys (§4.5; one scalar string each, written whole by store.js's tx.markSeen; neither is read-modify-write)
      welcomed: 'mp.welcomed', lastSeenVersion: 'mp.lastSeenVersion',
      // Changes on purpose in v1.7.3: the cleanup's look (§4.5; written whole by cleanup.js; not read-modify-write)
      cleanupCandidates: 'mp.cleanupCandidates',
      // Changes on purpose in v1.8.2: the reminder keys (§4.5; written by core/reminders.js only; no rule row, never exported)
      reminders: 'mp.reminders', remindersDevice: 'mp.reminders.device',
    });
    assert.equal(Object.hasOwn(KEY_RULES, KEYS.reminders), false);
    assert.equal(Object.hasOwn(KEY_RULES, KEYS.remindersDevice), false);
    assert.equal(Object.hasOwn(KEY_RULES, KEYS.cleanupCandidates), false);
    assert.equal(Object.hasOwn(KEY_RULES, KEYS.welcomed), false);
    assert.equal(Object.hasOwn(KEY_RULES, KEYS.lastSeenVersion), false);
    assert.equal(Object.isFrozen(KEYS), true);
    assert.equal(Object.isFrozen(KEY_RULES), true);
  });

  test('the rule table is item 10\'s, written out', () => {
    assert.deepEqual(plain(KEY_RULES), {
      'hw.tasks': { type: 'array', emptyString: 'empty', onUnreadable: 'refuse' },
      'hw.mp_custom_themes_v1': { type: 'array', emptyString: 'empty', onUnreadable: 'refuse' },
      'mp.settings': { type: 'object', emptyString: 'empty', onUnreadable: 'refuse' },
      'mp.tiles': { type: 'object', emptyString: 'empty', onUnreadable: 'refuse' },
      'mp.pendingDeletes': { type: 'array', emptyString: 'empty', onUnreadable: 'replace' },
      'mp.protectedFiles': { type: 'array', emptyString: 'unreadable', onUnreadable: 'recompute' },
    });
  });
});

describe('readVerdict', () => {
  // [raw, expected state per key]; the value kinds: A empty array, O empty object, null for none
  const arrays = ['hw.tasks', 'hw.mp_custom_themes_v1', 'mp.pendingDeletes'];
  const objects = ['mp.settings', 'mp.tiles'];
  const cases = [
    [null, 'absent'],
    ['', 'empty'],
    ['  ', 'unreadable'],
    ['[]', 'ok'],
    ['{}', 'ok'],
    ['null', 'unreadable'],
    ['1', 'unreadable'],
    ['"x"', 'unreadable'],
    ['[1', 'unreadable'],
  ];

  function expected(key, raw) {
    if (raw === null) return 'absent';
    if (raw === '') return key === 'mp.protectedFiles' ? 'unreadable' : 'empty';
    if (raw === '[]') return key === 'mp.settings' || key === 'mp.tiles' ? 'unreadable' : 'ok';
    if (raw === '{}') return objects.includes(key) ? 'ok' : 'unreadable';
    return 'unreadable';
  }

  test('every raw against every key, by the table (an array is a non-object for settings and tiles; "null" and "[]" are unreadable there)', () => {
    for (const key of [...arrays, ...objects, 'mp.protectedFiles']) {
      for (const [raw] of cases) {
        const v = readVerdict(key, raw);
        assert.equal(v.state, expected(key, raw), `${key} ${JSON.stringify(raw)}`);
        assert.equal(v.key, key);
        assert.equal(v.raw, raw);
        assert.equal(Object.isFrozen(v), true);
      }
    }
    assert.equal(readVerdict('mp.settings', '[]').state, 'unreadable');
    assert.equal(readVerdict('mp.tiles', 'null').state, 'unreadable');
  });

  test('the values: absent and empty give an empty array or object of the key\'s type, unreadable gives null, ok the parsed value', () => {
    assert.deepEqual(readVerdict('hw.tasks', null).value, []);
    assert.deepEqual(readVerdict('hw.tasks', '').value, []);
    assert.deepEqual(readVerdict('mp.settings', null).value, {});
    assert.deepEqual(readVerdict('mp.tiles', '').value, {});
    assert.equal(readVerdict('mp.protectedFiles', '').value, null);
    assert.equal(readVerdict('hw.tasks', '  ').value, null);
    assert.deepEqual(readVerdict('hw.tasks', '[{"id":"a"}]').value, [{ id: 'a' }]);
    assert.notEqual(readVerdict('hw.tasks', null).value, readVerdict('hw.tasks', null).value, 'a fresh empty value each time');
    assert.equal(readVerdict('mp.protectedFiles', 'null').value, null);
  });

  test('a parse failure carries the SyntaxError; a type mismatch carries none', () => {
    const bad = readVerdict('hw.tasks', '[1');
    assert.equal(bad.state, 'unreadable');
    assert.ok(bad.error instanceof SyntaxError);
    assert.equal(Object.hasOwn(readVerdict('hw.tasks', '{}'), 'error'), false);
    assert.equal(Object.hasOwn(readVerdict('hw.tasks', '[]'), 'error'), false);
  });

  test('a top-level reserved key is dropped from an ok value, and only the top-level type is judged', () => {
    const v = readVerdict('mp.settings', '{"__proto__":{"a":1},"view":"list"}');
    assert.equal(v.state, 'ok');
    assert.deepEqual(plain(v.value), { view: 'list' });
    assert.equal(readVerdict('mp.tiles', '{"colors":"red"}').state, 'ok');
    assert.equal(readVerdict('mp.settings', '{"particles":5}').state, 'ok');
  });

  test('undefined counts as absent; a non-string, non-null raw and a non-key are TypeErrors that name the function', () => {
    assert.equal(readVerdict('hw.tasks', undefined).state, 'absent');
    for (const raw of [1, {}, [], true]) assert.throws(() => readVerdict('hw.tasks', raw), { name: 'TypeError', message: /readVerdict/ });
    for (const key of ['hw.sort', 'hw.tasksSeal', 'hw.schema', '', undefined, null, 5]) {
      assert.throws(() => readVerdict(key, '[]'), { name: 'TypeError', message: /readVerdict/ }, String(key));
    }
  });

  test('a raw that is not a string or null is a TypeError whose message holds neither the value nor its text (fix loop 1, FX1-5)', () => {
    for (const raw of [12345, { secret: 'S3CRET' }, ['S3CRET'], true]) {
      assert.throws(() => readVerdict('hw.tasks', raw), (e) => {
        assert.equal(e.name, 'TypeError');
        assert.match(e.message, /^readVerdict: /);
        assert.doesNotMatch(e.message, /12345|S3CRET|\[object|true/);
        return true;
      });
    }
  });

  test('a list nested 100,000 deep is ok', () => {
    const depth = 100000;
    assert.equal(readVerdict('hw.tasks', '['.repeat(depth) + ']'.repeat(depth)).state, 'ok');
  });
});

// ---------- own-key lookups (item 1) ----------

describe('table lookups are own-property lookups', () => {
  const names = ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'valueOf'];
  const hostile = (name) => JSON.parse(`{${JSON.stringify(name)}:1}`); // an own key, as a parsed file gives

  test('readVerdict, clampSetting', () => {
    for (const name of names) {
      assert.throws(() => readVerdict(name, '[]'), { name: 'TypeError', message: /readVerdict/ }, name);
      assert.throws(() => clampSetting(name, 1), { name: 'TypeError', message: /clampSetting/ }, name);
      assert.throws(() => clampSetting(`particles.${name}`, 1), { name: 'TypeError', message: /clampSetting/ }, name);
    }
    assert.throws(() => clampSetting('particles', {}), { name: 'TypeError', message: /clampSetting/ });
  });

  test('patchItem: patch key, restore key and remove name', () => {
    const raw = { id: 'a', title: 't' };
    for (const name of names) {
      assert.throws(() => patchItem(raw, hostile(name)), { name: 'TypeError', message: /patchItem/ }, `patch ${name}`);
      assert.throws(() => patchItem(raw, {}, { restore: hostile(name) }), { name: 'TypeError', message: /patchItem/ }, `restore ${name}`);
      assert.throws(() => patchItem(raw, {}, { remove: [name] }), { name: 'TypeError', message: /patchItem/ }, `remove ${name}`);
    }
  });

  test('patchSettings (also inside particles) and patchTiles', () => {
    for (const name of names) {
      assert.throws(() => patchSettings({}, hostile(name)), { name: 'TypeError', message: /patchSettings/ }, name);
      assert.throws(() => patchSettings({}, { particles: hostile(name) }), { name: 'TypeError', message: /patchSettings/ }, name);
      assert.throws(() => patchTiles({}, hostile(name)), { name: 'TypeError', message: /patchTiles/ }, name);
    }
  });

  test('the views read a stored field of such a name as nothing: it is not an item field, and never found through the prototype', () => {
    const raw = JSON.parse('{"id":"a","constructor":{"x":1},"toString":"x","hasOwnProperty":1}');
    const v = itemView(raw, 0);
    assert.equal(v.id, 'a');
    assert.deepEqual([...v.unknown], []);
    const s = settingsView(JSON.parse('{"toString":1,"hasOwnProperty":2}'));
    assert.deepEqual([...s.unknown], []);
  });
});

// ---------- items (item 11) ----------

const view = (raw) => itemView(raw, 0);

describe('the item field table', () => {
  // [field, [valid values], [invalid values], default]
  const table = [
    ['id', ['a', 't_1'], ['', 1, null, [], {}, true], null],
    ['kind', ['task', 'event'], ['note', '', null, 1, true, [], {}, 'Task'], 'task'],
    ['title', ['', 'x'], [null, 1, true, [], {}], ''],
    ['description', ['', 'Some *text*'], [null, 1, true, [], {}], ''],
    ['location', ['', 'Room 101'], [null, 1, true, [], {}], ''],
    ['color', ['#6d28d9', '#ABC', '#abc', '#FFFFFF'], ['red', '#6d28d9ff', '', 1, true, [], {}, null, '#12', '6d28d9', 'url(x)', '#6d28d9\n'], null],
    ['iconId', ['f_permicon1', null], ['b_pre2_1', 'F_ABC', 1, true, [], {}], null],
    ['due', ['', '2026-12-20', '2024-02-29', '0001-01-01', '9999-12-31'], ['2026-02-30', '2026-2-3', '20261220', '2026-13-01', '2026-00-10', '2026-12-00', '2025-02-29', '1900-02-29', '0000-01-01', null, 1, true, [], {}, '2026-12-20\n'], ''],
    ['dueTime', ['', '09:30', '00:00', '23:59'], ['24:00', '9:30', '23:60', '12:5', 930, null, true, [], {}, '09:30\n'], ''],
    ['endTime', ['', '17:45'], ['23:60', 1, null, true, [], {}, '7:45'], ''],
    ['importedFrom', ['t_orig1', 'x'], ['', 1, true, [], {}, null], null],
    ['completed', [true, false], ['true', 1, 0, null, [], {}], false],
    ['completedAt', [null, 1797152400000, 0, -1], ['1797152400000', true, [], {}, NaN], null],
    ['createdAt', [null, 1797152400000, 0, -1], ['1797152400000', true, [], {}, Infinity], null],
    ['updatedAt', [1797152400000, 0, -1], ['1797152400000', true, [], {}, null, NaN], null],
  ];

  test('each row: a valid value shows as stored, an invalid one shows the default and is listed in unknown, an absent one is not listed', () => {
    for (const [name, valids, invalids, fallback] of table) {
      assert.equal(Object.hasOwn(ITEM_FIELDS, name), true);
      for (const ok of valids) {
        const raw = { id: 'a', completed: true, [name]: ok };
        if (name === 'id') raw.id = ok;
        assert.equal(ITEM_FIELDS[name].valid(ok), true, `${name} ${JSON.stringify(ok)}`);
        const v = view(raw);
        const shown = name === 'completedAt' ? ok : v[name];
        assert.equal(shown, ok, `${name} ${JSON.stringify(ok)}`);
        assert.equal(v.unknown.includes(name), false, `${name} ${JSON.stringify(ok)} is not unknown`);
      }
      for (const bad of invalids) {
        const raw = { id: 'a', [name]: bad };
        if (name === 'completedAt') raw.completed = true;
        if (name === 'id') raw.title = 'x';
        assert.equal(ITEM_FIELDS[name].valid(bad), false, `${name} ${JSON.stringify(bad)}`);
        const v = view(raw);
        if (name !== 'completed') assert.equal(v[name], fallback, `${name} ${JSON.stringify(bad)} shows the default`);
        assert.equal(v.unknown.includes(name), true, `${name} ${JSON.stringify(bad)} is unknown`);
      }
      const absent = view({ title: 'x' });
      assert.equal(absent.unknown.includes(name), false, `${name} absent is not unknown`);
      if (name !== 'id' && name !== 'title') assert.equal(absent[name], fallback, `${name} absent shows the default`);
    }
  });

  test('iconId of "" counts as absent, not unknown', () => {
    const v = view({ id: 'a', iconId: '' });
    assert.equal(v.iconId, null);
    assert.deepEqual([...v.unknown], []);
  });

  test('the table is frozen, with a default per field', () => {
    assert.equal(Object.isFrozen(ITEM_FIELDS), true);
    for (const name of Object.keys(ITEM_FIELDS)) {
      assert.equal(typeof ITEM_FIELDS[name].valid, 'function');
      assert.equal(Object.hasOwn(ITEM_FIELDS[name], 'default'), true);
      assert.equal(Object.isFrozen(ITEM_FIELDS[name]), true);
    }
    assert.equal(Object.isFrozen(ITEM_FIELDS.attachments.default), true);
    assert.equal(Object.isFrozen(ITEM_FIELDS.reminders.default), true);
  });

  test('reminders: valid entries, de-duplicated and ascending; unknown when that changed anything or the value is not an array', () => {
    assert.deepEqual([...view({ reminders: [60, 1440] }).reminders], [60, 1440]);
    assert.deepEqual([...view({ reminders: [60, 1440] }).unknown], []);
    assert.deepEqual([...view({ reminders: [] }).unknown], []);
    for (const [stored, shown] of [[[1440, 60, 60], [60, 1440]], [[-5, 1.5, '10', null, 30], [30]], [[60, 60], [60]], [[2, 1], [1, 2]]]) {
      const v = view({ reminders: stored });
      assert.deepEqual([...v.reminders], shown, JSON.stringify(stored));
      assert.deepEqual([...v.unknown], ['reminders'], JSON.stringify(stored));
    }
    for (const bad of ['', 1, true, {}, null]) {
      const v = view({ reminders: bad });
      assert.deepEqual([...v.reminders], []);
      assert.deepEqual([...v.unknown], ['reminders']);
    }
    assert.equal(ITEM_FIELDS.reminders.valid([60, 1440]), true);
    assert.equal(ITEM_FIELDS.reminders.valid([1440, 60]), false);
    assert.equal(ITEM_FIELDS.reminders.valid([60, 60]), false);
  });

  // v1.4.1, item 1: the 10-entry and 365-day limits are the dialog's only. A list an import or a hand edit stored (a 0, a value past a year)
  // is valid for the schema, is shown in full and is not marked unknown. Mutation (scratch copy): a 525600 cap in `cleanReminders` and
  // `remindersValid` makes this row fail.
  test('reminders: no upper bound and no count cap in the schema (an imported [0, 600000] and an 11-entry list are kept whole)', () => {
    const eleven = Array.from({ length: 11 }, (_, i) => i + 1);
    for (const stored of [[0, 600000], [0], [525601], eleven]) {
      const v = view({ reminders: stored });
      assert.deepEqual([...v.reminders], stored, JSON.stringify(stored));
      assert.deepEqual([...v.unknown], [], JSON.stringify(stored));
      assert.equal(ITEM_FIELDS.reminders.valid(stored), true, JSON.stringify(stored));
    }
  });
});

describe('the item view', () => {
  test('a non-object entry gives null (an array too: classic\'s isObj)', () => {
    for (const e of [null, 1, 'x', [], [{ id: 'a' }], true, undefined]) assert.equal(itemView(e, 0), null);
  });

  test('the view is deep-frozen and carries the index; unknown is sorted', () => {
    const v = itemView({ title: 1, kind: 'x', attachments: [{ id: 'f_a', name: 'n', type: 't' }], reminders: [1] }, 7);
    assert.equal(v.index, 7);
    assert.equal(Object.isFrozen(v), true);
    assert.equal(Object.isFrozen(v.attachments), true);
    assert.equal(Object.isFrozen(v.attachments[0]), true);
    assert.equal(Object.isFrozen(v.unknown), true);
    assert.equal(Object.isFrozen(v.reminders), true);
    assert.deepEqual([...v.unknown], ['kind', 'title']);
    assert.throws(() => { 'use strict'; v.title = 'x'; }, TypeError);
  });

  test('completed shows !!raw.completed, flagged when not a boolean; completedAt shows only when completed', () => {
    assert.equal(view({ completed: true }).completed, true);
    assert.equal(view({ completed: 1 }).completed, true);
    assert.deepEqual([...view({ completed: 1 }).unknown], ['completed']);
    assert.equal(view({ completed: 'true' }).completed, true);
    assert.equal(view({ completed: 0 }).completed, false);
    assert.equal(view({ completed: [] }).completed, true);
    assert.equal(view({ completed: null }).completed, false);
    assert.equal(view({ completed: true, completedAt: 5 }).completedAt, 5);
    assert.equal(view({ completed: false, completedAt: 5 }).completedAt, null);
    assert.equal(view({ completedAt: 5 }).completedAt, null);
    assert.equal(view({ completed: 1, completedAt: 5 }).completedAt, 5);
    assert.equal(view({ completed: true, completedAt: '5' }).completedAt, null);
  });

  test('undated is an event with an empty due', () => {
    assert.equal(view({ kind: 'event', due: '' }).undated, true);
    assert.equal(view({ kind: 'event' }).undated, true);
    assert.equal(view({ kind: 'event', due: '2026-12-20' }).undated, false);
    assert.equal(view({ kind: 'task', due: '' }).undated, false);
    assert.equal(view({ due: '' }).undated, false);
    assert.equal(view({ kind: 'note', due: '' }).undated, false);
  });

  test('clearable is classic\'s Clear completed predicate: completed === true, kind absent or "task", no inline data', () => {
    const inline = { attachments: [{ name: 'a', type: 't', dataURL: 'data:x' }] };
    const kinds = [[undefined, true], ['task', true], ['event', false], ['note', false], [null, false], ['', false], [1, false]];
    for (const [kind, kindOk] of kinds) {
      for (const [completed, cOk] of [[true, true], [1, false], ['true', false], [false, false], [undefined, false]]) {
        const raw = {};
        if (kind !== undefined) raw.kind = kind;
        if (completed !== undefined) raw.completed = completed;
        const v = view(raw);
        assert.equal(v.clearable, kindOk && cOk, `kind ${JSON.stringify(kind)} completed ${JSON.stringify(completed)}`);
        assert.equal(v.clearHeld, false);
      }
    }
    const held = view({ completed: true, ...inline });
    assert.equal(held.clearable, false);
    assert.equal(held.clearHeld, true);
    assert.equal(held.holdsInline, true);
    assert.equal(view({ completed: true, kind: 'event', ...inline }).clearHeld, false);
    assert.equal(view({ completed: 1, ...inline }).clearHeld, false);
    assert.equal(view({ completed: true, kind: 'note' }).clearable, false);
    assert.equal(view({ completed: true, kind: 'note' }).completed, true, 'a note shows as a task under Completed');
    assert.equal(view({ completed: true, kind: 'note' }).kind, 'task');
  });

  test('inlineIcon and holdsInline follow classic: iconId wins over iconDataURL', () => {
    const a = view({ iconDataURL: 'data:image/png;base64,AA' });
    assert.equal(a.inlineIcon, 'data:image/png;base64,AA');
    assert.equal(a.holdsInline, true);
    const b = view({ iconId: 'f_ico', iconDataURL: 'data:image/png;base64,AA' });
    assert.equal(b.inlineIcon, '');
    assert.equal(b.holdsInline, false);
    assert.equal(view({}).inlineIcon, '');
    assert.equal(view({ iconDataURL: 5 }).inlineIcon, '');
    assert.equal(view({ iconDataURL: 5 }).holdsInline, true);
    assert.equal(view({ iconDataURL: '' }).holdsInline, false);
    assert.equal(view({ attachments: [{ dataURL: 'data:x', id: 'f_a' }] }).holdsInline, false, 'an id and dataURL entry is a reference');
  });

  test('the inline rules are classic\'s, word for word', () => {
    assert.equal(inlineIconOf({ iconId: 'f_a', iconDataURL: 'x' }), '');
    assert.equal(inlineIconOf({ iconDataURL: 'x' }), 'x');
    assert.equal(inlineIconOf({}), '');
    assert.equal(isInlineAttachment({ dataURL: 'x' }), true);
    assert.equal(isInlineAttachment({ dataURL: 'x', id: '' }), true);
    assert.equal(isInlineAttachment({ dataURL: 'x', id: 'f_a' }), false);
    assert.equal(isInlineAttachment({ dataURL: '' }), false);
    assert.equal(isInlineAttachment(['x']), false);
    assert.equal(isInlineAttachment(null), false);
    const arr = []; arr.dataURL = 'x';
    assert.equal(isInlineAttachment(arr), false, 'an array is never an attachment object');
    assert.equal(holdsInlineData({ attachments: [null, { dataURL: 'x' }] }), true);
    assert.equal(holdsInlineData({ attachments: 'x' }), false);
    assert.deepEqual([...LEGACY_INLINE], ['iconDataURL', 'iconName', 'iconType']);
  });

  test('color is shown only as a 3- or 6-digit hex color', () => {
    for (const c of ['url(javascript:1)', 'expression(1)', 'red', '#12345', 'var(--x)', '#gggggg']) {
      const v = view({ color: c });
      assert.equal(v.color, null);
      assert.deepEqual([...v.unknown], ['color']);
    }
    assert.equal(view({ color: '#AbC' }).color, '#AbC');
  });

  test('attachments: the four classes', () => {
    const raw = {
      attachments: [
        { id: 'f_knownatt' },                                    // 0: reference with no type
        { id: 'f_odd_ref', name: 'o', type: 't' },              // 1: not a file id, still shown
        { id: 'f_ok1', name: 'n', type: 'text/plain', dataURL: 'data:x' }, // 2: id and dataURL: a reference
        null,                                                    // 3: not shown
        { name: 'x' },                                           // 4: empty, not shown
        { id: 5 },                                               // 5: numeric id, not shown
        { name: 'in.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,AA==' }, // 6: inline
        [],                                                      // 7: an array, not shown
        ['f_x'],                                                 // 8
        { id: '', dataURL: '' },                                 // 9: empty
      ],
    };
    const v = view(raw);
    assert.deepEqual(plain(v.attachments), [
      { at: 0, id: 'f_knownatt', name: '', type: '', fileId: true },
      { at: 1, id: 'f_odd_ref', name: 'o', type: 't', fileId: false },
      { at: 2, id: 'f_ok1', name: 'n', type: 'text/plain', fileId: true },
      { at: 6, inline: true, dataURL: 'data:text/plain;base64,AA==', name: 'in.txt', type: 'text/plain' },
    ]);
    assert.equal(Object.hasOwn(v.attachments[2], 'dataURL'), false, 'a reference has no dataURL in the view');
    assert.deepEqual([...v.unknown], ['attachments']);
    assert.equal(v.holdsInline, true);
  });

  test('attachments is unknown when the value is not an array, when an entry is not shown, or is shown with a non-file id or a non-string name or type', () => {
    assert.deepEqual([...view({ attachments: [] }).unknown], []);
    assert.deepEqual([...view({ attachments: [{ id: 'f_a', name: 'n', type: 't' }] }).unknown], []);
    assert.deepEqual([...view({ attachments: [{ name: 'n', type: 't', dataURL: 'data:x' }] }).unknown], []);
    for (const bad of [null, '', 1, true, {}, 'x']) {
      const v = view({ attachments: bad });
      assert.deepEqual([...v.attachments], []);
      assert.deepEqual([...v.unknown], ['attachments']);
    }
    assert.deepEqual([...view({ attachments: [{ id: 'f_a', name: 5 }] }).unknown], ['attachments']);
    assert.deepEqual([...view({ attachments: [{ id: 'f_a', name: 'n', type: null }] }).unknown], ['attachments']);
    assert.deepEqual([...view({ attachments: [{ id: 'f_a', name: 'n', type: 't' }, 1] }).unknown], ['attachments']);
    assert.deepEqual([...view({ attachments: [{ dataURL: 'data:x', name: 3 }] }).unknown], ['attachments']);
  });

  test('a reference whose only fault is a non-file id is unknown (string name and type); a valid f_ id with string name and type is not (fix loop 1, FX1-5)', () => {
    for (const id of ['x', 'f_', 'f_A', 'b_pre2_1', 'f_a_b', 'F_a']) {
      const v = view({ attachments: [{ id, name: 'n', type: 't' }] });
      assert.deepEqual([...v.unknown], ['attachments'], id);
      assert.equal(v.attachments.length, 1, id);
      assert.equal(v.attachments[0].fileId, false, id);
    }
    const ok = view({ attachments: [{ id: 'f_a1', name: 'n', type: 't' }] });
    assert.deepEqual([...ok.unknown], []);
    assert.equal(ok.attachments[0].fileId, true);
  });

  test('arrays are non-objects: an array attachment entry is not shown', () => {
    const v = view({ attachments: [[], ['f_x'], { id: 'f_a', name: 'n', type: 't' }] });
    assert.equal(v.attachments.length, 1);
    assert.equal(v.attachments[0].at, 2);
  });

  test('a view of a stored object never reads through the prototype and holds no reserved key', () => {
    const v = view(JSON.parse('{"id":"a","__proto__":{"title":"x"}}'));
    assert.equal(v.title, '');
  });
});

describe('listView', () => {
  test('it skips non-objects, keeps indexes, shows two items with one id, and is frozen', () => {
    const list = [null, { id: 'a', title: 'A' }, 5, [], { id: 'a', title: 'B' }, 'x', { title: 'no id' }];
    const v = listView(list);
    assert.deepEqual(v.map((x) => x.index), [1, 4, 6]);
    assert.deepEqual(v.map((x) => x.title), ['A', 'B', 'no id']);
    assert.equal(Object.isFrozen(v), true);
    assert.equal(v[2].id, null);
  });

  test('an array entry of hw.tasks is not shown and not counted; a non-array argument is a TypeError', () => {
    assert.equal(listView([[1], { id: 't_arr', attachments: [[], ['f_x'], { id: 'f_a' }] }]).length, 1);
    for (const bad of [null, {}, 'x', undefined]) assert.throws(() => listView(bad), { name: 'TypeError', message: /listView/ });
  });
});

// ---------- patchItem ----------

describe('patchItem: the copy rule', () => {
  test('an unrelated patch keeps every other key byte for byte and in place; new keys are appended', () => {
    const raw = { id: 'a', zeta: { deep: [1, { x: null }] }, title: 'T', due: '2026-02-3', future: [1], kind: 'note', completed: 1, alpha: 'x' };
    const out = patchItem(raw, { title: 'New', location: 'Room' });
    assert.equal(JSON.stringify(out), JSON.stringify({ ...raw, title: 'New', location: 'Room' }));
    assert.deepEqual(Object.keys(out), ['id', 'zeta', 'title', 'due', 'future', 'kind', 'completed', 'alpha', 'location']);
    assert.equal(out.kind, 'note');
    assert.equal(out.completed, 1);
    assert.equal(out.due, '2026-02-3');
    assert.notEqual(out, raw);
    assert.equal(raw.title, 'T', 'the argument is not changed');
  });

  test('a patched field keeps its position', () => {
    const out = patchItem({ b: 1, title: 'x', a: 2 }, { title: 'y' });
    assert.deepEqual(Object.keys(out), ['b', 'title', 'a']);
    assert.equal(out.title, 'y');
  });

  test('a kind of "note" is kept when the title is patched', () => {
    assert.match(JSON.stringify(patchItem({ id: 'a', kind: 'note', title: 'x' }, { title: 'y' })), /"kind":"note"/);
  });

  test('reserved keys of the raw are never copied, and never written by any route', () => {
    const raw = JSON.parse('{"id":"a","__proto__":{"x":1},"constructor":1,"prototype":2,"title":"t"}');
    const out = patchItem(raw, { title: 'u' });
    assert.deepEqual(Object.keys(out), ['id', 'title']);
    assert.equal(Object.getPrototypeOf(out), Object.prototype);
    assert.equal(({}).x, undefined);
    assert.throws(() => patchItem({}, JSON.parse('{"__proto__":{"title":"x"}}')), TypeError);
    assert.throws(() => patchItem({}, JSON.parse('{"constructor":"x"}')), TypeError);
    assert.throws(() => patchItem({}, {}, { restore: JSON.parse('{"prototype":1}') }), TypeError);
  });

  test('every TypeError names the function and the field and never the value', () => {
    const secret = 'SECRET-USER-TEXT';
    const tries = [
      () => patchItem({}, { nope: secret }),
      () => patchItem({}, { kind: secret }),
      () => patchItem({}, { due: secret }),
      () => patchItem({}, { color: secret }),
      () => patchItem({}, { iconId: secret }),
      () => patchItem({}, { attachments: [secret] }),
      () => patchItem({}, { attachments: secret }),
      () => patchItem({}, {}, { remove: [secret] }),
      () => patchItem({}, { title: 1 }, { restore: { title: secret } }),
      () => patchItem({}, {}, { restore: { id: secret } }),
    ];
    for (const t of tries) {
      assert.throws(t, (e) => e instanceof TypeError && /^patchItem:/.test(e.message) && !e.message.includes(secret));
    }
  });

  test('argument checks: raw, patch, restore must be objects (not arrays, not null); options are typed', () => {
    for (const bad of [null, [], 'x', 1, undefined]) {
      assert.throws(() => patchItem(bad, {}), { name: 'TypeError', message: /patchItem/ });
      assert.throws(() => patchItem({}, bad), { name: 'TypeError', message: /patchItem/ });
    }
    for (const bad of [null, [], 'x', 1]) assert.throws(() => patchItem({}, {}, { restore: bad }), TypeError);
    assert.throws(() => patchItem({}, {}, { remove: 'kind' }), TypeError);
    assert.throws(() => patchItem({}, {}, { removeAttachmentIds: 'f_a' }), TypeError);
    assert.throws(() => patchItem({}, {}, { dropInline: 1 }), TypeError);
    assert.throws(() => patchItem({}, {}, null), TypeError);
  });

  test('each field of the table refuses an invalid value and accepts a valid one', () => {
    for (const [name, bad, ok] of [
      ['kind', 'note', 'event'], ['title', 1, 'x'], ['color', 'red', '#abc'], ['iconId', 'b_pre2_1', 'f_x'], ['due', '2026-02-30', '2026-02-28'],
      ['dueTime', '24:00', '23:59'], ['endTime', '9:30', '09:30'], ['reminders', [60, 60], [60, 120]], ['importedFrom', '', 't_o'], ['completed', 1, true],
      ['completedAt', '5', 5], ['createdAt', NaN, 5], ['updatedAt', null, 5], ['id', '', 'x'], ['location', null, ''], ['description', [], 'd'],
    ]) {
      assert.throws(() => patchItem({ id: 'a' }, { [name]: bad }), { name: 'TypeError', message: new RegExp(name) }, name);
      assert.equal(patchItem({ id: 'a' }, { [name]: ok })[name], ok, name);
    }
  });
});

describe('patchItem: restore', () => {
  test('writes a value read earlier as it was, with no validity check (an undo of a kind change puts "note" back)', () => {
    const out = patchItem({ id: 'a', kind: 'event', completed: true, due: '2026-12-20' }, { title: 'x' }, { restore: { kind: 'note', completed: 1, due: '2026-2-3' } });
    assert.equal(out.kind, 'note');
    assert.equal(out.completed, 1);
    assert.equal(out.due, '2026-2-3');
    assert.equal(out.title, 'x');
    assert.match(JSON.stringify(out), /"kind":"note"/);
  });

  test('refuses id, attachments, a non-field and a key also in patch; a value that is not JSON', () => {
    assert.throws(() => patchItem({}, {}, { restore: { id: 'a' } }), /restore\.id/);
    assert.throws(() => patchItem({}, {}, { restore: { attachments: [] } }), /restore\.attachments/);
    assert.throws(() => patchItem({}, {}, { restore: { nope: 1 } }), /restore\.nope/);
    assert.throws(() => patchItem({}, { kind: 'task' }, { restore: { kind: 'note' } }), /restore\.kind/);
    assert.throws(() => patchItem({}, {}, { restore: { title: undefined } }), /restore\.title/);
    assert.throws(() => patchItem({}, {}, { restore: { title: () => 1 } }), TypeError);
  });

  test('an object value is a clone without the reserved keys; the caller\'s value is untouched', () => {
    const value = JSON.parse('{"__proto__":{"p":1},"k":[{"constructor":1,"v":2}]}');
    const out = patchItem({ id: 'a' }, {}, { restore: { location: value } });
    assert.deepEqual(plain(out.location), { k: [{ v: 2 }] });
    assert.equal(Object.hasOwn(value, '__proto__'), true, 'the caller\'s own object is not changed');
    assert.notEqual(out.location, value);
  });

  test('restore can write null, false and 0, and a restored field the raw did not have is appended', () => {
    const out = patchItem({ id: 'a' }, {}, { restore: { completedAt: null, completed: false, createdAt: 0 } });
    assert.deepEqual(plain(out), { id: 'a', completedAt: null, completed: false, createdAt: 0 });
  });
});

describe('patchItem: remove', () => {
  test('it may name the legacy inline keys and the optional fields', () => {
    // Changes on purpose in v1.2.4: 'color' is removable (the undo of "Set color" on an item that had none)
    const raw = { id: 'a', kind: 'event', dueTime: '09:00', endTime: '10:00', location: 'L', reminders: [1], importedFrom: 'x', completedAt: 5, color: '#abc', iconId: 'f_i', iconDataURL: 'd', iconName: 'n', iconType: 't' };
    const out = patchItem(raw, {}, { remove: ['kind', 'dueTime', 'endTime', 'location', 'reminders', 'importedFrom', 'completedAt', 'color', 'iconDataURL', 'iconName', 'iconType'] });
    assert.deepEqual(Object.keys(out), ['id', 'iconId']);
    assert.equal(patchItem({ id: 'a' }, {}, { remove: ['kind'] }).kind, undefined);
  });

  test('remove: ["color"] deletes the field, leaves every other field and key order, and is refused beside a patched color', () => {
    const raw = { id: 'a', title: 't', color: '#6d28d9', future: 1 };
    const out = patchItem(raw, {}, { remove: ['color'] });
    assert.deepEqual(Object.keys(out), ['id', 'title', 'future']);
    assert.equal(Object.hasOwn(out, 'color'), false);
    assert.equal(patchItem({ id: 'a' }, {}, { remove: ['color'] }).color, undefined, 'an item with no color: nothing to remove, no error');
    assert.throws(() => patchItem(raw, { color: '#abc' }, { remove: ['color'] }), /remove\.color/);
  });

  test('id, attachments, completed, title, an unknown field and any other name are refused', () => {
    for (const name of ['id', 'attachments', 'completed', 'title', 'description', 'due', 'iconId', 'createdAt', 'updatedAt', 'priority', 'future', '']) {
      assert.throws(() => patchItem({ id: 'a', priority: 1, future: 2 }, {}, { remove: [name] }), { name: 'TypeError', message: /patchItem: remove/ }, name);
    }
    assert.throws(() => patchItem({}, {}, { remove: [5] }), TypeError);
  });

  test('remove: ["attachments"] on an item with inline attachments throws', () => {
    assert.throws(() => patchItem({ id: 'a', attachments: [{ dataURL: 'data:x', name: 'n' }] }, {}, { remove: ['attachments'] }), /remove/);
  });

  test('a name in both remove and patch is refused', () => {
    assert.throws(() => patchItem({ id: 'a' }, { kind: 'event' }, { remove: ['kind'] }), /remove\.kind/);
  });
});

describe('patchItem: the icon rule and guards 1 and 2', () => {
  const stored = { id: 'a', iconId: 'f_old', iconDataURL: 'data:image/png;base64,AA', iconName: 'n', iconType: 't', title: 't' };

  test('a new iconId removes the legacy inline names; the same iconId as stored removes nothing', () => {
    const out = patchItem(stored, { iconId: 'f_new' });
    assert.deepEqual(Object.keys(out), ['id', 'iconId', 'title']);
    assert.equal(out.iconId, 'f_new');
    const same = patchItem(stored, { iconId: 'f_old' });
    assert.deepEqual(Object.keys(same), Object.keys(stored));
    const unrelated = patchItem(stored, { title: 'x' });
    assert.equal(unrelated.iconDataURL, 'data:image/png;base64,AA');
  });

  test('a new icon on an item that held an inline icon drops the leftover names too', () => {
    const out = patchItem({ id: 'a', iconDataURL: 'data:x', iconName: 'n' }, { iconId: 'f_new' });
    assert.deepEqual(plain(out), { id: 'a', iconId: 'f_new' });
  });

  test('guard 1: removing an inline icon\'s names without a stored icon throws; with iconId set in the patch it is allowed', () => {
    const inline = { id: 'a', iconDataURL: 'data:x', iconName: 'n', iconType: 't' };
    assert.throws(() => patchItem(inline, {}, { remove: ['iconDataURL'] }), /remove would drop an inline icon/);
    assert.throws(() => patchItem(inline, {}, { remove: ['iconName'] }), TypeError);
    assert.throws(() => patchItem(inline, { iconId: null }, { remove: LEGACY_INLINE }), TypeError);
    assert.deepEqual(plain(patchItem(inline, { iconId: 'f_n' }, { remove: ['iconDataURL', 'iconName', 'iconType'] })), { id: 'a', iconId: 'f_n' });
    // a leftover beside a set iconId may go
    assert.deepEqual(plain(patchItem(stored, {}, { remove: LEGACY_INLINE })), { id: 'a', iconId: 'f_old', title: 't' });
  });

  test('guard 2: clearing iconId while a leftover stays throws; removing the leftover with it is allowed', () => {
    assert.throws(() => patchItem(stored, { iconId: null }), /iconDataURL left/);
    assert.throws(() => patchItem(stored, { iconId: null }, { remove: ['iconName', 'iconType'] }), TypeError);
    const out = patchItem(stored, { iconId: null }, { remove: LEGACY_INLINE });
    assert.deepEqual(plain(out), { id: 'a', iconId: null, title: 't' });
    // no stored icon before: a null iconId beside inline data is the unchanged state, not guard 2's case
    assert.doesNotThrow(() => patchItem({ id: 'a', iconDataURL: 'data:x' }, { iconId: null }));
  });
});

describe('patchItem: attachments', () => {
  const ref = { id: 'f_a', name: 'a.txt', type: 'text/plain' };
  const known = { id: 'f_knownatt' };
  const odd = { id: 'f_odd_ref', name: 'o', type: 't' };
  const both = { id: 'f_both', name: 'b', type: 't', dataURL: 'data:x', extra: 1 };
  const inline = { name: 'in.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,AA==', extra: 'kept' };
  const empty = { name: 'x' };
  const attachments = [ref, known, odd, both, inline, null, empty, 5, 'x', [], ['f_x']];
  const raw = { id: 't', attachments };

  test('raw entries passed back by identity are written as classic\'s normalizer writes them', () => {
    const out = patchItem(raw, { attachments: attachments.slice() }, { dropInline: false });
    assert.equal(JSON.stringify(out.attachments), JSON.stringify([
      { id: 'f_a', name: 'a.txt', type: 'text/plain' },
      { id: 'f_knownatt' },                                   // a member that is absent stays out
      { id: 'f_odd_ref', name: 'o', type: 't' },
      both,                                                    // an id and dataURL entry whole
      inline,                                                  // an inline entry whole
      null,
      5, 'x', [], ['f_x'],                                     // the empty entry is left out
    ]));
    assert.equal(out.attachments[3], both);
    assert.equal(out.attachments[4], inline);
  });

  test('a reference with unknown members is rebuilt as { id, name, type } in that order', () => {
    const r = { type: 't', extra: 1, name: 'n', id: 'f_z' };
    const out = patchItem({ attachments: [r] }, { attachments: [r] });
    assert.equal(JSON.stringify(out.attachments), '[{"id":"f_z","name":"n","type":"t"}]');
  });

  test('a new reference is accepted; one with a dataURL, no id, a non-string name or an extra non-object is refused', () => {
    const out = patchItem({ attachments: [] }, { attachments: [{ id: 'f_new', name: 'n', type: 't' }, { id: 'b_pre2_1' }] });
    assert.equal(JSON.stringify(out.attachments), '[{"id":"f_new","name":"n","type":"t"},{"id":"b_pre2_1"}]');
    for (const bad of [{ id: 'f_n', dataURL: 'data:x' }, { id: 'f_n', dataURL: '' }, { name: 'n' }, { id: '' }, { id: 5 }, { id: 'f_n', name: 5 }, { id: 'f_n', type: null }, null, 5, 'x', [], { id: 'f_n', name: 'n' }.id]) {
      assert.throws(() => patchItem({ attachments: [] }, { attachments: [bad] }), { name: 'TypeError', message: /patchItem/ }, JSON.stringify(bad));
    }
    assert.throws(() => patchItem({}, { attachments: 'x' }), TypeError);
    assert.throws(() => patchItem({}, { attachments: {} }), TypeError);
  });

  test('a raw entry passed twice is refused when it cannot be a new reference (each raw entry matches at most once)', () => {
    // a plain reference passed twice: the second use is a new reference with the same id (allowed; the store dedupes)
    assert.equal(patchItem({ attachments: [ref] }, { attachments: [ref, ref] }).attachments.length, 2);
    assert.throws(() => patchItem({ attachments: [inline] }, { attachments: [inline, inline] }), TypeError);
    assert.throws(() => patchItem({ attachments: [null] }, { attachments: [null, null] }), TypeError);
  });

  test('guard 3: leaving out an inline entry throws unless dropInline is true', () => {
    const r = { attachments: [inline, ref] };
    assert.throws(() => patchItem(r, { attachments: [ref] }), /inline data/);
    assert.throws(() => patchItem(r, { attachments: [ref] }, { removeAttachmentIds: ['f_a'] }), /inline data/);
    const out = patchItem(r, { attachments: [ref] }, { dropInline: true });
    assert.equal(JSON.stringify(out.attachments), '[{"id":"f_a","name":"a.txt","type":"text/plain"}]');
    assert.doesNotThrow(() => patchItem(r, { attachments: [inline, ref] }));
  });

  test('guard 4: leaving out a non-object, f_knownatt, f_odd_ref or an id and dataURL entry throws; with its id in removeAttachmentIds it may go', () => {
    for (const entry of [known, odd, both, null, 5, 'x', [], ['f_x']]) {
      const r = { attachments: [entry, ref] };
      assert.throws(() => patchItem(r, { attachments: [ref] }), /patchItem: patch\.attachments would drop/, JSON.stringify(entry));
    }
    for (const entry of [known, odd, both]) {
      const r = { attachments: [entry, ref] };
      const out = patchItem(r, { attachments: [ref] }, { removeAttachmentIds: [entry.id] });
      assert.equal(out.attachments.length, 1);
      assert.equal(out.attachments[0].id, 'f_a');
    }
    // a non-object has no id to name: it can never be dropped
    assert.throws(() => patchItem({ attachments: [null, ref] }, { attachments: [ref] }, { removeAttachmentIds: ['null', null, 'x'] }), TypeError);
    // an entry whose id isn't a string can never be named
    assert.throws(() => patchItem({ attachments: [{ id: 5 }, ref] }, { attachments: [ref] }, { removeAttachmentIds: [5, '5'] }), TypeError);
  });

  test('only an empty entry may be left out unnamed', () => {
    const out = patchItem({ attachments: [empty, { id: '', dataURL: '' }, ref] }, { attachments: [ref] });
    assert.equal(out.attachments.length, 1);
  });

  test('a patch that names attachments on an item whose attachments is not an array replaces it (no raw entries to protect)', () => {
    assert.deepEqual(plain(patchItem({ attachments: 'x' }, { attachments: [] })), { attachments: [] });
    assert.deepEqual(plain(patchItem({}, { attachments: [] })), { attachments: [] });
  });

  test('a patch that does not name attachments keeps them as they were (identity, unknown members and all)', () => {
    const out = patchItem(raw, { title: 'x' });
    assert.equal(out.attachments, attachments);
  });

  test('the written attachments equal classic\'s normalizeAttachments rule for rule (JSON.stringify), on a spread of shapes', () => {
    const shapes = [
      [{ id: 'f_1', name: 'n', type: 't' }],
      [{ id: 'f_1' }],
      [{ id: 'f_1', name: undefined, type: 't' }],
      [{ id: 'f_1', name: null, type: null }],
      [{ id: 'f_1', dataURL: 'data:x', name: 'n' }],
      [{ dataURL: 'data:x' }],
      [{ name: 'only' }, { id: 'f_2', name: 'k', extra: 1 }],
      [null, 5, 'x'],
    ];
    const classic = (list) => {
      const out = [];
      for (const a of list) {
        if (!(a !== null && typeof a === 'object' && !Array.isArray(a))) out.push(a);
        else if (a.dataURL) out.push(a);
        else if (a.id) out.push({ id: a.id, name: a.name, type: a.type });
      }
      return out;
    };
    for (const list of shapes) {
      const out = patchItem({ attachments: list }, { attachments: list });
      assert.equal(JSON.stringify(out.attachments), JSON.stringify(classic(list)), JSON.stringify(list));
    }
  });
});

// ---------- settings (item 12) ----------

describe('patchItem: attachments are matched in linear time (fix loop 1, FX1-3)', () => {
  const refs = (n) => Array.from({ length: n }, (_, i) => ({ id: `f_r${i}`, name: `n${i}`, type: 't' }));

  test('an item with 100,000 references, one removed: the patch takes under 1 s (fastest of three)', () => {
    const n = 100000;
    const raw = { id: 't', attachments: refs(n) };
    const kept = raw.attachments.filter((_, i) => i !== n - 1);
    let fastest = Infinity;
    let out;
    for (let run = 0; run < 3; run++) {
      const t0 = performance.now();
      out = patchItem(raw, { attachments: kept }, { removeAttachmentIds: [`f_r${n - 1}`] });
      fastest = Math.min(fastest, performance.now() - t0);
    }
    assert.equal(out.attachments.length, n - 1);
    assert.equal(out.attachments[n - 2].id, `f_r${n - 2}`);
    assert.ok(fastest < 1000, `fastest of three: ${fastest.toFixed(0)} ms`);
  });

  test('removing the first of many (the whole tail then matches in order) and a large removed-id list stay linear too', () => {
    const n = 50000;
    const raw = { id: 't', attachments: refs(n) };
    const ids = raw.attachments.slice(0, 20000).map((a) => a.id);
    const t0 = performance.now();
    const out = patchItem(raw, { attachments: raw.attachments.slice(20000) }, { removeAttachmentIds: ids });
    const ms = performance.now() - t0;
    assert.equal(out.attachments.length, n - 20000);
    assert.ok(ms < 1000, `${ms.toFixed(0)} ms`);
  });

  test('the first unmatched equal entry still wins: two equal primitives match in turn, and one patch entry leaves the second unmatched', () => {
    const r = { attachments: ['x', 'x', { id: 'f_a', name: 'n', type: 't' }] };
    assert.deepEqual(plain(patchItem(r, { attachments: ['x', r.attachments[2], 'x'] }).attachments), ['x', { id: 'f_a', name: 'n', type: 't' }, 'x']);
    assert.throws(() => patchItem(r, { attachments: ['x', r.attachments[2]] }), /would drop an entry that is not an object/);
    assert.throws(() => patchItem(r, { attachments: ['x', 'x', 'x', r.attachments[2]] }), /neither one of the item's own nor a new reference/);
  });
});

describe('settingsView', () => {
  test('an empty object shows every default', () => {
    const v = settingsView({});
    assert.deepEqual(plain(v), {
      view: 'list', calendarMode: 'month', showCreated: false, defaultColor: null, defaultIconId: null,
      particles: { on: true, count: 5000, max: 10000 }, lastLightTheme: null, lastDarkTheme: null, sort: 'manual', filterType: 'all',
      toolbarSearch: false, includeAttachments: true, unknown: [],
    });
    assert.equal(Object.isFrozen(v), true);
    assert.equal(Object.isFrozen(v.particles), true);
  });

  // [field, valid values, invalid values]
  const rows = [
    ['view', ['list', 'calendar'], ['agenda', '', null, 1, true, [], {}]],
    ['calendarMode', ['month', 'week'], ['year', null, 1, '', []]],
    ['showCreated', [true, false], ['true', 1, 0, null, [], {}]],
    ['toolbarSearch', [true, false], ['true', 1, 0, null]],
    ['includeAttachments', [true, false], ['true', 1, 0, null]],
    ['defaultColor', ['#6d28d9', '#abc', null], ['red', '', 1, '#ABCD', {}]],
    ['defaultIconId', ['f_permicon1', null], ['b_pre2_1', '', 1, 'F_X']],
    ['lastLightTheme', ['softlight', 'custom_1_abc', 'a'.repeat(200), null], ['', 'a'.repeat(201), 1, [], true]],
    ['lastDarkTheme', ['midnight', null, 'x'], ['', 'a'.repeat(201), 1]],
    ['sort', ['manual', 'dueAsc', 'dueDesc', 'title'], ['priority', '', null, 1, 'Title']],
    ['filterType', ['all', 'tasks', 'events'], ['notes', null, 1, '']],
  ];

  test('each row: a valid value is shown, an invalid one shows the default and is listed, an absent one is not', () => {
    for (const [name, valids, invalids] of rows) {
      const def = settingsView({})[name];
      for (const ok of valids) {
        const v = settingsView({ [name]: ok });
        assert.equal(v[name], ok, `${name} ${JSON.stringify(ok)}`);
        assert.deepEqual([...v.unknown], [], `${name} ${JSON.stringify(ok)}`);
        assert.equal(SETTINGS_FIELDS[name].valid(ok), true);
      }
      for (const bad of invalids) {
        const v = settingsView({ [name]: bad });
        assert.equal(v[name], def, `${name} ${JSON.stringify(bad)}`);
        assert.deepEqual([...v.unknown], [name], `${name} ${JSON.stringify(bad)}`);
        assert.equal(SETTINGS_FIELDS[name].valid(bad), false);
      }
    }
  });

  test('particles: shown clamped, not flagged; a wrong type is replaced by the default and listed with its dotted name', () => {
    const p = (raw) => settingsView({ particles: raw });
    assert.deepEqual(plain(p({ on: true, count: 3000, max: 9000 }).particles), { on: true, count: 3000, max: 9000 });
    assert.deepEqual([...p({ on: true, count: 3000, max: 9000 }).unknown], []);
    assert.deepEqual(plain(p({ count: -5 }).particles), { on: true, count: 0, max: 10000 });
    assert.deepEqual([...p({ count: -5 }).unknown], []);
    assert.deepEqual(plain(p({ count: 2000000 }).particles), { on: true, count: 1000000, max: 1000000 });
    assert.deepEqual([...p({ count: 2000000 }).unknown], []);
    assert.deepEqual(plain(p({ count: 1.5 }).particles), { on: true, count: 5000, max: 10000 });
    assert.deepEqual([...p({ count: 1.5 }).unknown], ['particles.count']);
    assert.deepEqual(plain(p({ max: 0 }).particles), { on: true, count: 0, max: 0 });
    assert.deepEqual([...p({ max: 0 }).unknown], []);
    assert.deepEqual(plain(p({ max: 2000000, count: 1500000 }).particles), { on: true, count: 1000000, max: 1000000 });
    assert.deepEqual(plain(p({ count: 20000 }).particles), { on: true, count: 20000, max: 20000 }, 'max defaults to the larger of 10,000 and the count');
    assert.deepEqual(plain(p({ count: 900, max: 400 }).particles), { on: true, count: 400, max: 400 }, 'count is clamped to max');
    assert.deepEqual(plain(p({ on: 'yes' }).particles), { on: true, count: 5000, max: 10000 });
    assert.deepEqual([...p({ on: 'yes' }).unknown], ['particles.on']);
    assert.deepEqual(plain(p({ on: false }).particles), { on: false, count: 5000, max: 10000 });
    for (const bad of [null, 1, [], 'x', true]) {
      const v = p(bad);
      assert.deepEqual(plain(v.particles), { on: true, count: 5000, max: 10000 });
      assert.deepEqual([...v.unknown], ['particles']);
    }
    assert.deepEqual([...settingsView({ particles: { count: 'x', max: null, on: 1, future: 1 }, view: 'agenda' }).unknown], ['particles.count', 'particles.max', 'particles.on', 'view']);
  });

  test('raw must be an object: an array, null and a string are TypeErrors', () => {
    for (const bad of [null, [], 'x', 1, undefined]) assert.throws(() => settingsView(bad), { name: 'TypeError', message: /settingsView/ });
  });
});

describe('patchSettings', () => {
  test('it keeps unknown fields and unknown values (view "agenda" survives a showCreated patch) and the key order', () => {
    const raw = { view: 'agenda', future: { a: 1 }, showCreated: false, particles: { on: true, future: 2 } };
    const out = patchSettings(raw, { showCreated: true });
    assert.equal(JSON.stringify(out), JSON.stringify({ view: 'agenda', future: { a: 1 }, showCreated: true, particles: { on: true, future: 2 } }));
    assert.equal(raw.showCreated, false);
  });

  test('particles are merged into the stored object (its unknown fields kept) or into {} when it is not an object', () => {
    assert.equal(JSON.stringify(patchSettings({ particles: { on: true, future: 2 } }, { particles: { count: 100 } })), '{"particles":{"on":true,"future":2,"count":100}}');
    assert.equal(JSON.stringify(patchSettings({ particles: 'x' }, { particles: { on: false } })), '{"particles":{"on":false}}');
    assert.equal(JSON.stringify(patchSettings({}, { particles: { max: 0 } })), '{"particles":{"max":0}}');
    assert.equal(JSON.stringify(patchSettings({ particles: { on: true } }, { particles: {} })), '{"particles":{"on":true}}');
  });

  test('a field must be a settings field with a valid value; numbers are safe integers within 0..1,000,000', () => {
    for (const [name, bad] of [['view', 'agenda'], ['sort', 'priority'], ['showCreated', 1], ['defaultColor', 'red'], ['lastLightTheme', ''], ['calendarMode', 'year'], ['filterType', 'notes'], ['particles', null], ['particles', 5], ['particles', []], ['nope', 1], ['particles.on', true]]) {
      assert.throws(() => patchSettings({}, { [name]: bad }), { name: 'TypeError', message: /patchSettings/ }, name);
    }
    for (const bad of [{ count: -1 }, { count: 1000001 }, { count: 1.5 }, { count: '5' }, { max: NaN }, { max: Infinity }, { on: 'x' }, { nope: 1 }, { count: null }]) {
      assert.throws(() => patchSettings({}, { particles: bad }), { name: 'TypeError', message: /patchSettings/ }, JSON.stringify(bad));
    }
    assert.deepEqual(plain(patchSettings({}, { particles: { count: 0, max: 1000000 } })), { particles: { count: 0, max: 1000000 } });
    assert.throws(() => patchSettings([], {}), TypeError);
    assert.throws(() => patchSettings({}, []), TypeError);
    assert.throws(() => patchSettings({}, { view: 'x'.repeat(5) }), (e) => !e.message.includes('xxxxx'));
  });

  test('a reserved key of the raw settings or its particles is dropped on the copy', () => {
    const raw = JSON.parse('{"__proto__":{"a":1},"particles":{"constructor":1,"on":true},"view":"list"}');
    const out = patchSettings(raw, { particles: { count: 5 } });
    assert.equal(JSON.stringify(out), '{"particles":{"on":true,"count":5},"view":"list"}');
  });
});

describe('clampSetting', () => {
  test('a safe integer is clamped into its range; a valid value is returned as is; anything else is undefined', () => {
    assert.equal(clampSetting('particles.count', 2000000), 1000000);
    assert.equal(clampSetting('particles.count', -5), 0);
    assert.equal(clampSetting('particles.max', 7), 7);
    assert.equal(clampSetting('particles.max', 0), 0);
    assert.equal(clampSetting('particles.count', 1.5), undefined);
    assert.equal(clampSetting('particles.count', '5'), undefined);
    assert.equal(clampSetting('particles.max', NaN), undefined);
    assert.equal(clampSetting('particles.max', Infinity), undefined);
    assert.equal(clampSetting('particles.max', Number.MAX_SAFE_INTEGER + 1), undefined);
    assert.equal(clampSetting('particles.on', true), true);
    assert.equal(clampSetting('particles.on', 'true'), undefined);
    assert.equal(clampSetting('sort', 'dueAsc'), 'dueAsc');
    assert.equal(clampSetting('sort', 'priority'), undefined);
    assert.equal(clampSetting('view', 'agenda'), undefined);
    assert.equal(clampSetting('defaultColor', null), null);
    assert.equal(clampSetting('lastLightTheme', 'a'.repeat(201)), undefined);
    assert.equal(clampSetting('includeAttachments', false), false);
  });

  test('"particles" itself, an unknown name and a non-string are TypeErrors', () => {
    for (const bad of ['particles', 'nope', 'particles.nope', '', undefined, null, 5]) assert.throws(() => clampSetting(bad, 1), { name: 'TypeError', message: /clampSetting/ }, String(bad));
  });
});

describe('seedSettings', () => {
  // classic's table (tests/unit/classic-settings.test.js): [rawCount, rawMax] -> { count, max }
  const classic = [
    [null, null, 5000, 10000], ['', '', 5000, 10000], ['abc', 'abc', 5000, 10000], ['12abc', null, 5000, 10000], ['2.7', null, 5000, 10000],
    ['-5', null, 5000, 10000], [' 7', null, 5000, 10000], ['1e3', null, 5000, 10000], ['0', null, 0, 10000], ['007', null, 7, 10000],
    ['20000', null, 20000, 20000], ['9999', null, 9999, 10000], ['900', '400', 400, 400], ['300', '400', 300, 400], [null, '300', 300, 300],
    [null, '0', 0, 0], ['5000', '-1', 5000, 10000], ['1000000', null, 1000000, 1000000], ['1000001', null, 1000000, 1000000],
    ['99999999999999999999', null, 1000000, 1000000], ['5000', '99999999999', 5000, 1000000], ['2000000', '3000000', 1000000, 1000000],
  ];

  test('the particle count and Max follow classic\'s particleSettingsOf on its own table', () => {
    for (const [rawCount, rawMax, count, max] of classic) {
      const s = seedSettings({ sort: null, particles: null, particlesCount: rawCount, particlesMax: rawMax });
      assert.deepEqual(s.particles, { on: true, count, max }, `${JSON.stringify(rawCount)} ${JSON.stringify(rawMax)}`);
    }
  });

  test('sort is the stored value when it is one of the four, else "manual"; on is true unless particles is "0"', () => {
    for (const sort of ['manual', 'dueAsc', 'dueDesc', 'title']) assert.equal(seedSettings({ sort }).sort, sort);
    for (const sort of [null, undefined, '', 'priority', 'Title', 'constructor', '__proto__', 'toString']) assert.equal(seedSettings({ sort }).sort, 'manual', String(sort));
    assert.equal(seedSettings({ particles: '0' }).particles.on, false);
    for (const p of ['1', null, undefined, '', 'false', 'true']) assert.equal(seedSettings({ particles: p }).particles.on, true, String(p));
    assert.deepEqual(seedSettings({}), { sort: 'manual', particles: { on: true, count: 5000, max: 10000 } });
    assert.throws(() => seedSettings(null), { name: 'TypeError', message: /seedSettings/ });
    assert.throws(() => seedSettings([]), TypeError);
  });

  test('what it makes is a valid settings object: patchSettings accepts it and settingsView shows it unflagged', () => {
    const s = seedSettings({ sort: 'dueAsc', particles: '0', particlesCount: '300', particlesMax: '400' });
    const raw = patchSettings({}, s);
    const v = settingsView(raw);
    assert.deepEqual([...v.unknown], []);
    assert.equal(v.sort, 'dueAsc');
    assert.deepEqual(plain(v.particles), { on: false, count: 300, max: 400 });
  });
});

describe('tiles', () => {
  test('tilesView: valid entries, de-duplicated in first-seen order; a field is unknown when it is not an array or lost an entry', () => {
    assert.deepEqual(plain(tilesView({})), { colors: [], icons: [], unknown: [] });
    assert.deepEqual(plain(tilesView({ colors: ['#6d28d9', '#ABC'], icons: ['f_permicon1'] })), { colors: ['#6d28d9', '#ABC'], icons: ['f_permicon1'], unknown: [] });
    assert.deepEqual(plain(tilesView({ colors: ['red', '#6d28d9', '#6d28d9'] })), { colors: ['#6d28d9'], icons: [], unknown: ['colors'] });
    assert.deepEqual(plain(tilesView({ icons: ['b_pre2_1', 'f_ok1', 1, 'f_ok1'] })), { colors: [], icons: ['f_ok1'], unknown: ['icons'] });
    assert.deepEqual(plain(tilesView({ colors: 'red', icons: null })), { colors: [], icons: [], unknown: ['colors', 'icons'] });
    assert.deepEqual(plain(tilesView({ colors: [], icons: [], future: 1 })), { colors: [], icons: [], unknown: [] });
    const v = tilesView({ colors: ['#abc'] });
    assert.equal(Object.isFrozen(v), true);
    assert.equal(Object.isFrozen(v.colors), true);
    for (const bad of [null, [], 'x']) assert.throws(() => tilesView(bad), { name: 'TypeError', message: /tilesView/ });
  });

  test('patchTiles keeps unknown fields and unknown values and the order; arrays must be valid and distinct', () => {
    const raw = { future: 1, colors: 'red', icons: ['b_x'] };
    const out = patchTiles(raw, { colors: ['#abc', '#def'] });
    assert.equal(JSON.stringify(out), '{"future":1,"colors":["#abc","#def"],"icons":["b_x"]}');
    assert.equal(JSON.stringify(patchTiles({}, { icons: ['f_a'], colors: [] })), '{"icons":["f_a"],"colors":[]}');
    for (const bad of [{ colors: ['red'] }, { colors: ['#abc', '#abc'] }, { icons: ['b_pre2_1'] }, { icons: 'f_a' }, { colors: null }, { nope: [] }, { icons: [1] }]) {
      assert.throws(() => patchTiles({}, bad), { name: 'TypeError', message: /patchTiles/ }, JSON.stringify(bad));
    }
    assert.throws(() => patchTiles([], {}), TypeError);
    const list = ['#abc'];
    assert.notEqual(patchTiles({}, { colors: list }).colors, list, 'the written array is a copy');
  });
});

// ---------- views build their own frozen parts and never walk a stored value (fix loop 1, FX1-1) ----------

describe('a view freezes only what it builds', () => {
  const depth = 100000;
  const nestedList = () => parseJSON('[{"id":"a","attachments":[{"name":"n","type":"t","dataURL":' + '['.repeat(depth) + ']'.repeat(depth)
    + '}]},{"id":"b","title":"second"}]');

  test('an inline attachment whose dataURL is nested 100,000 deep: listView gives both items (no RangeError)', () => {
    const list = nestedList();
    const views = listView(list);
    assert.equal(views.length, 2);
    assert.equal(views[0].id, 'a');
    assert.equal(views[0].holdsInline, true);
    assert.equal(views[1].title, 'second');
    // shown as stored: the very value of the raw entry, not a copy
    assert.equal(views[0].attachments[0].dataURL, list[0].attachments[0].dataURL);
  });

  test('the stored raw entry and its dataURL are not frozen afterwards', () => {
    const list = nestedList();
    listView(list);
    const entry = list[0].attachments[0];
    assert.equal(Object.isFrozen(list), false);
    assert.equal(Object.isFrozen(list[0]), false);
    assert.equal(Object.isFrozen(list[0].attachments), false);
    assert.equal(Object.isFrozen(entry), false);
    assert.equal(Object.isFrozen(entry.dataURL), false);
    assert.equal(Object.isFrozen(entry.dataURL[0]), false);
  });

  test('the view\'s own parts are frozen: the view, attachments, each shown entry, reminders and unknown', () => {
    const v = listView(nestedList())[0];
    for (const part of [v, v.attachments, v.attachments[0], v.reminders, v.unknown]) assert.equal(Object.isFrozen(part), true);
    const w = itemView({ title: 3, reminders: [5, 5, 1], attachments: [{ id: 'f_a', name: 'n', type: 't' }, 'x'] }, 0);
    for (const part of [w, w.attachments, w.attachments[0], w.reminders, w.unknown]) assert.equal(Object.isFrozen(part), true);
    assert.deepEqual([...w.reminders], [1, 5]);
    const bare = itemView({ id: 'x', reminders: 'no', attachments: 'no' }, 0);
    for (const part of [bare.attachments, bare.reminders, bare.unknown]) assert.equal(Object.isFrozen(part), true);
  });

  test('settingsView and tilesView freeze their own parts (the view, particles, each array, unknown)', () => {
    const s = settingsView({ particles: { on: true, count: 5 }, sort: 'x' });
    for (const part of [s, s.particles, s.unknown]) assert.equal(Object.isFrozen(part), true);
    const t = tilesView({ colors: ['#fff', 5], icons: 'no' });
    for (const part of [t, t.colors, t.icons, t.unknown]) assert.equal(Object.isFrozen(part), true);
  });
});

// ---------- a view is never written (fix loop 1, FX1-2) ----------

describe('the patch functions refuse a view as raw', () => {
  const makers = {
    itemView: () => itemView({ id: 'a', title: 'S3CRET' }, 0),
    'listView item': () => listView([{ id: 'a', title: 'S3CRET' }])[0],
    settingsView: () => settingsView({ sort: 'title' }),
    tilesView: () => tilesView({ colors: ['#fff'] }),
  };
  const patchers = {
    patchItem: (raw) => patchItem(raw, { title: 'x' }),
    patchSettings: (raw) => patchSettings(raw, { showCreated: true }),
    patchTiles: (raw) => patchTiles(raw, { colors: [] }),
  };

  for (const [maker, make] of Object.entries(makers)) {
    for (const [name, patcher] of Object.entries(patchers)) {
      test(`${name} given the ${maker} throws "${name}: raw is a view", with no value in the message`, () => {
        assert.throws(() => patcher(make()), (e) => {
          assert.equal(e.name, 'TypeError');
          assert.equal(e.message, `${name}: raw is a view`);
          return true;
        });
      });
    }
  }

  test('a raw value the caller froze on purpose is still accepted', () => {
    assert.deepEqual(plain(patchItem(Object.freeze({ id: 'a' }), { title: 'x' })), { id: 'a', title: 'x' });
    assert.deepEqual(plain(patchSettings(Object.freeze({ sort: 'title' }), { showCreated: true })), { sort: 'title', showCreated: true });
    assert.deepEqual(plain(patchTiles(Object.freeze({ colors: [] }), { icons: ['f_a'] })), { colors: [], icons: ['f_a'] });
  });
});

// ---------- a view is never written back ----------

describe('a view is not a raw value', () => {
  test('patchItem on a raw item with unknown values never writes a view\'s default: only the patched field changes', () => {
    const raw = { id: 'a', kind: 'note', title: 1, completed: 'true', due: '2026-2-3', reminders: [60, 60], color: 'red', future: { a: [1] } };
    const out = patchItem(raw, { location: 'x' });
    assert.equal(JSON.stringify(out), JSON.stringify({ ...raw, location: 'x' }));
  });

  test('the fixtures: every item of the classic fixtures with a hw.tasks list views without throwing', () => {
    for (const name of fs.readdirSync(new URL('../fixtures/', import.meta.url)).filter((f) => f.startsWith('v1-') && f.endsWith('.json'))) {
      const f = JSON.parse(fixture(name));
      const items = Array.isArray(f?.local?.['hw.tasks']) ? f.local['hw.tasks'] : Array.isArray(f?.tasks) ? f.tasks : [];
      for (const raw of items) {
        const v = itemView(raw, 0);
        if (v === null) continue;
        assert.equal(Object.isFrozen(v), true, name);
        assert.equal(holdsInlineData(raw), v.holdsInline, name);
      }
    }
  });
});

// ---------- events: over and past (v1.4.0, brief item 2) ----------
//
// Mutations this block must fail on (shown once in a scratch copy, never committed): `>` for `>=` (the `now === end` row);
// events found by `raw.kind !== 'task'` (the `kind: 'note'` rows: here, the view's own kind).

describe('isEventOver and isPastEvent', () => {
  const at = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
  const ev = (fields) => itemView({ id: 'e', title: 'E', kind: 'event', ...fields }, 0);

  test('an event is over from its end: now === end is over, one millisecond earlier is not', () => {
    const timed = ev({ due: '2026-12-19', dueTime: '14:00', endTime: '16:00' });
    assert.equal(isEventOver(timed, at(2026, 12, 19, 16, 0)), true);
    assert.equal(isEventOver(timed, at(2026, 12, 19, 16, 0) - 1), false);
    assert.equal(isEventOver(timed, at(2026, 12, 19, 16, 0) + 1), true);
    const startOnly = ev({ due: '2026-12-19', dueTime: '14:00' });
    assert.equal(isEventOver(startOnly, at(2026, 12, 19, 14, 0)), true);
    assert.equal(isEventOver(startOnly, at(2026, 12, 19, 14, 0) - 1), false);
    const endOnly = ev({ due: '2026-12-19', endTime: '09:00' });
    assert.equal(isEventOver(endOnly, at(2026, 12, 19, 10, 0)), true);
    assert.equal(isEventOver(endOnly, at(2026, 12, 19, 8, 59)), false);
    const dateOnly = ev({ due: '2026-12-19' });
    assert.equal(isEventOver(dateOnly, at(2026, 12, 20, 0, 0)), true);
    assert.equal(isEventOver(dateOnly, at(2026, 12, 20, 0, 0) - 1), false);
    assert.equal(isEventOver(dateOnly, at(2026, 12, 19, 23, 59)), false);
  });

  test('an overnight event is over at the next day\'s end time, not before it starts', () => {
    const night = ev({ due: '2026-12-19', dueTime: '22:00', endTime: '01:00' });
    assert.equal(isEventOver(night, at(2026, 12, 19, 22, 30)), false);
    assert.equal(isEventOver(night, at(2026, 12, 20, 0, 59)), false);
    assert.equal(isEventOver(night, at(2026, 12, 20, 1, 0)), true);
  });

  test('an undated event is never over, a date past 9999-12-31 has no end, and past means dismissed once an event is dismissed', () => {
    const undated = ev({ due: '', dueTime: '09:30' });
    assert.equal(undated.undated, true);
    assert.equal(isEventOver(undated, at(2030, 1, 1)), false);
    assert.equal(isPastEvent(undated, at(2030, 1, 1)), false);
    assert.equal(isPastEvent(ev({ due: '', completed: true, completedAt: 5 }), 0), true, 'a dismissed undated event is past');
    assert.equal(isEventOver(ev({ due: '9999-12-31' }), at(2030, 1, 1)), false, 'no next day, no end');
    assert.equal(isPastEvent(ev({ due: '9999-12-31', completed: true }), 0), true);
  });

  test('isPastEvent: dismissed or over; a future event that is not dismissed is not past', () => {
    const now = at(2026, 12, 19, 10, 0);
    assert.equal(isPastEvent(ev({ due: '2026-12-22' }), now), false);
    assert.equal(isPastEvent(ev({ due: '2026-12-22', completed: true, completedAt: 1 }), now), true, 'dismissed upcoming');
    assert.equal(isPastEvent(ev({ due: '2026-12-18', dueTime: '09:00', endTime: '10:00' }), now), true, 'over');
    assert.equal(isPastEvent(ev({ due: '2026-12-10', completed: true }), now), true, 'dismissed and over');
    assert.equal(isPastEvent(ev({ due: '2026-12-19', dueTime: '14:00', endTime: '16:00' }), now), false);
  });

  test('a task, an unknown kind and a completed task are never over or past', () => {
    const now = at(2030, 1, 1);
    for (const raw of [
      { kind: 'task', due: '2020-01-01' }, { due: '2020-01-01' }, { kind: 'task', due: '2020-01-01', completed: true },
      { kind: 'note', due: '2020-01-01' }, { kind: 'note', due: '2020-01-01', completed: true }, { kind: null, due: '2020-01-01', completed: true },
    ]) {
      const v = itemView({ id: 'x', ...raw }, 0);
      assert.equal(v.kind, 'task', JSON.stringify(raw));
      assert.equal(isEventOver(v, now), false, JSON.stringify(raw));
      assert.equal(isPastEvent(v, now), false, JSON.stringify(raw));
    }
  });

  test('only the view kind \'event\' is an event: a hand-made view of another kind is not (the rule is not "not a task")', () => {
    const now = at(2030, 1, 1);
    for (const kind of ['note', '', null, undefined, 'Event', 5]) {
      const v = { kind, due: '2020-01-01', dueTime: '', endTime: '', completed: true };
      assert.equal(isEventOver(v, now), false, String(kind));
      assert.equal(isPastEvent(v, now), false, String(kind));
    }
  });

  test('a time that is no time counts as absent, as the view shows it', () => {
    const v = ev({ due: '2026-12-19', dueTime: '9:30', endTime: '25:00' });
    assert.equal(isEventOver(v, at(2026, 12, 19, 23, 59)), false);
    assert.equal(isEventOver(v, at(2026, 12, 20, 0, 0)), true);
  });

  test('a non-object view or a now that is no finite number is a TypeError naming the function and the argument', () => {
    const v = ev({ due: '2026-12-19' });
    for (const [name, fn] of [['isEventOver', isEventOver], ['isPastEvent', isPastEvent]]) {
      for (const bad of [null, undefined, 'x', 5, [], [v]]) {
        assert.throws(() => fn(bad, 0), (e) => e instanceof TypeError && e.message.startsWith(`${name}: view`), `${name} view ${typeof bad}`);
      }
      for (const bad of [undefined, null, '5', NaN, Infinity, -Infinity, {}, [], true, 10n]) {
        assert.throws(() => fn(v, bad), (e) => e instanceof TypeError && e.message.startsWith(`${name}: now`), `${name} now ${typeof bad}`);
      }
    }
  });

  test('itemView is unchanged: no over or past field, and the key set is the one before v1.4.0', () => {
    assert.deepEqual(Object.keys(itemView({ kind: 'event' }, 0)), [
      'id', 'kind', 'title', 'description', 'location', 'color', 'iconId', 'due', 'dueTime', 'endTime', 'reminders', 'importedFrom', 'completed',
      'completedAt', 'createdAt', 'updatedAt', 'attachments', 'unknown', 'index', 'inlineIcon', 'holdsInline', 'undated', 'clearable', 'clearHeld',
    ]);
  });
});

// ---------- the toolbar's Search switch (v1.4.3, item 5; roadmap section 4.5 "toolbarSearch") ----------
// Mutations these rows must fail on (shown once in a scratch copy, never committed; the Log names them): `toolbarSearchOf` true for a truthy string; the patch
// built from `settingsView` (a first write would store the seeded sort and particle values); `on` not checked as a boolean; the patch not `null` for what is shown.

describe('toolbarSearchOf (v1.4.3)', () => {
  test('a stored boolean is the user\'s (stored: true); nothing stored shows off (stored: false)', () => {
    assert.deepEqual({ ...toolbarSearchOf({ toolbarSearch: true }) }, { on: true, stored: true });
    assert.deepEqual({ ...toolbarSearchOf({ toolbarSearch: false }) }, { on: false, stored: true });
    assert.deepEqual({ ...toolbarSearchOf({}) }, { on: false, stored: false });
    assert.deepEqual({ ...toolbarSearchOf({ showCreated: true, sort: 'title' }) }, { on: false, stored: false }, 'showCreated is another switch');
  });

  test('a stored non-boolean shows off, is not stored, and is never an inherited key', () => {
    for (const bad of ['true', 'yes', '', 1, 0, null, [], [true], {}, { on: true }]) {
      assert.deepEqual({ ...toolbarSearchOf({ toolbarSearch: bad }) }, { on: false, stored: false }, JSON.stringify(bad));
    }
    assert.deepEqual({ ...toolbarSearchOf(Object.create({ toolbarSearch: true })) }, { on: false, stored: false });
  });

  test('every toolbarSearch case of v2-perm-settings.json: a boolean shows, anything else is off with stored: false', () => {
    const data = JSON.parse(fixture('v2-perm-settings.json'));
    const cases = data.cases.filter((c) => c.key === 'mp.settings' && /^toolbarSearch:/.test(c.name));
    assert.equal(cases.length, 6);
    for (const c of cases) {
      const v = c.value.toolbarSearch;
      const want = typeof v === 'boolean' ? { on: v, stored: true } : { on: false, stored: false };
      assert.deepEqual({ ...toolbarSearchOf(c.value) }, want, c.name);
    }
  });

  test('the result is frozen, and a non-object raw is a TypeError naming the function', () => {
    assert.ok(Object.isFrozen(toolbarSearchOf({})));
    for (const bad of [null, undefined, 'x', 5, []]) assert.throws(() => toolbarSearchOf(bad), (e) => e instanceof TypeError && /^toolbarSearchOf: /.test(e.message));
  });
});

describe('toolbarSearchPatch (v1.4.3)', () => {
  test('what the page already shows is null, stored or default', () => {
    assert.equal(toolbarSearchPatch({}, false), null, 'the default is off: the first write is only for turning it on');
    assert.equal(toolbarSearchPatch({ toolbarSearch: true }, true), null);
    assert.equal(toolbarSearchPatch({ toolbarSearch: false }, false), null);
    assert.equal(toolbarSearchPatch({ toolbarSearch: 'yes' }, false), null, 'a non-boolean shows off');
  });

  test('a first write from nothing is { toolbarSearch: true } and adds nothing else; a seeded sort or particle value is never stored', () => {
    assert.deepEqual(toolbarSearchPatch({}, true), { toolbarSearch: true });
    assert.deepEqual(Object.keys(toolbarSearchPatch({}, true)), ['toolbarSearch']);
    const out = toolbarSearchPatch({ particles: { on: false } }, true);
    assert.deepEqual(out, { particles: { on: false }, toolbarSearch: true });
    assert.equal(Object.hasOwn(out, 'sort'), false);
    assert.equal(Object.hasOwn(out.particles, 'count'), false);
  });

  test('another value is the patched settings: toolbarSearch set, every other and unknown field kept, key order kept', () => {
    const raw = { view: 'calendar', unknown: { a: [1] }, sort: 'title', showCreated: true, particles: { on: false, extra: true }, toolbarSearch: true };
    const out = toolbarSearchPatch(raw, false);
    assert.deepEqual(out, { view: 'calendar', unknown: { a: [1] }, sort: 'title', showCreated: true, particles: { on: false, extra: true }, toolbarSearch: false });
    assert.deepEqual(Object.keys(out), Object.keys(raw));
    assert.equal(raw.toolbarSearch, true, 'raw is not changed');
    assert.deepEqual(toolbarSearchPatch({ toolbarSearch: 'yes' }, true), { toolbarSearch: true }, 'an invalid stored value is replaced by a real one');
    assert.deepEqual(toolbarSearchPatch({ toolbarSearch: true }, false), patchSettings({ toolbarSearch: true }, { toolbarSearch: false }));
    assert.equal(settingsView(toolbarSearchPatch({}, true)).toolbarSearch, true);
  });

  test('an on that is not a boolean is a TypeError naming the function and not the value; a view is not a raw', () => {
    for (const bad of ['', 'true', 'bogus-value', 1, 0, null, undefined, {}, [true]]) {
      assert.throws(() => toolbarSearchPatch({}, bad), (e) => e instanceof TypeError && /^toolbarSearchPatch: /.test(e.message) && !e.message.includes('bogus-value'));
    }
    assert.throws(() => toolbarSearchPatch(null, true), TypeError);
    assert.throws(() => toolbarSearchPatch(settingsView({}), true), (e) => e instanceof TypeError && /toolbarSearchPatch/.test(e.message));
  });
});

// ---------- saved tiles and defaults (v1.4.4, brief item 1) ----------
//
// Mutations this block must fail on (shown once in a scratch copy, never committed): the default patches built from `settingsView`; "nothing
// to write" decided by comparing with the view; `tilePatch` patched from the view.

describe('hex6 (v1.4.4)', () => {
  test('3 and 6 digit hex colors become 6 digits, lower case', () => {
    for (const [from, to] of [['#abc', '#aabbcc'], ['#ABC', '#aabbcc'], ['#AaBbCc', '#aabbcc'], ['#6d28d9', '#6d28d9'], ['#000', '#000000']]) {
      assert.equal(hex6(from), to, from);
    }
  });

  test('anything else is a TypeError naming the function and not the value', () => {
    for (const bad of ['abc', '#abcd', '#gggggg', 'red', '', null, undefined, 5, {}, ['#abc'], '#abc\n']) {
      assert.throws(() => hex6(bad), (e) => e instanceof TypeError && /^hex6: /.test(e.message) && !e.message.includes('gggggg'), String(bad));
    }
  });
});

describe('defaultColorPatch and defaultIconPatch (v1.4.4)', () => {
  const ID = 'f_default00001';

  test('a first write adds only its field: no seeded sort or particle values', () => {
    assert.deepEqual(defaultColorPatch({}, '#abc'), { defaultColor: '#aabbcc' });
    assert.deepEqual(defaultIconPatch({}, ID), { defaultIconId: ID });
    const raw = { particles: { on: false }, unknown: [1], sort: 'bogus' };
    assert.deepEqual(defaultColorPatch(raw, '#6d28d9'), { ...raw, defaultColor: '#6d28d9' });
    assert.deepEqual(Object.keys(defaultIconPatch(raw, ID)), ['particles', 'unknown', 'sort', 'defaultIconId']);
    assert.equal(Object.hasOwn(raw, 'defaultColor'), false, 'raw is not changed');
  });

  test('null clears a stored value; "None" writes null', () => {
    assert.deepEqual(defaultColorPatch({ defaultColor: '#abc', sort: 'title' }, null), { defaultColor: null, sort: 'title' });
    assert.deepEqual(defaultIconPatch({ defaultIconId: ID }, null), { defaultIconId: null });
  });

  test('nothing to write: the raw field already holds that value, or null is asked and it is absent or null', () => {
    assert.equal(defaultColorPatch({ defaultColor: '#aabbcc' }, '#aabbcc'), null);
    assert.equal(defaultColorPatch({ defaultColor: '#ABC' }, '#aabbcc'), null, 'the same color in another spelling');
    assert.equal(defaultIconPatch({ defaultIconId: ID }, ID), null);
    for (const patch of [defaultColorPatch, defaultIconPatch]) {
      assert.equal(patch({}, null), null);
      assert.equal(patch({ defaultColor: null, defaultIconId: null }, null), null);
    }
    assert.deepEqual(defaultColorPatch({ defaultColor: '#000000' }, '#fff'), { defaultColor: '#ffffff' });
    assert.deepEqual(defaultIconPatch({ defaultIconId: ID }, 'f_other0000001'), { defaultIconId: 'f_other0000001' });
  });

  test('a stored value the schema refuses is replaced by the pick, null included', () => {
    assert.deepEqual(defaultIconPatch({ defaultIconId: 'x' }, null), { defaultIconId: null });
    assert.deepEqual(defaultColorPatch({ defaultColor: 'red' }, null), { defaultColor: null });
    assert.deepEqual(defaultIconPatch({ defaultIconId: 5 }, ID), { defaultIconId: ID });
    assert.deepEqual(defaultColorPatch({ defaultColor: 'red' }, '#123456'), { defaultColor: '#123456' });
  });

  test('a wrong argument is a TypeError naming the function and not the value; a view is not a raw', () => {
    for (const bad of ['bogus-value', '', undefined, 5, {}]) {
      assert.throws(() => defaultColorPatch({}, bad), (e) => e instanceof TypeError && /^defaultColorPatch: /.test(e.message) && !e.message.includes('bogus'));
      assert.throws(() => defaultIconPatch({}, bad), (e) => e instanceof TypeError && /^defaultIconPatch: /.test(e.message) && !e.message.includes('bogus'));
    }
    assert.throws(() => defaultColorPatch(null, null), /defaultColorPatch/);
    assert.throws(() => defaultIconPatch(settingsView({}), null), /defaultIconPatch: raw is a view/);
  });
});

describe('tilePatch (v1.4.4)', () => {
  const A = 'f_tile00000001';
  const B = 'f_tile00000002';
  const C = 'f_tile00000003';
  const out = (r) => ({ next: r.next, why: r.why, index: r.index });

  test('add goes to the end, or to min(index, length); a color is added as hex6; the other keys are kept in order', () => {
    assert.deepEqual(out(tilePatch({}, 'colors', { add: '#ABC' })), { next: { colors: ['#aabbcc'] }, why: null, index: 0 });
    const raw = { future: 1, icons: [A, B], colors: 'red' };
    assert.equal(JSON.stringify(tilePatch(raw, 'icons', { add: C }).next), JSON.stringify({ future: 1, icons: [A, B, C], colors: 'red' }));
    assert.deepEqual(tilePatch(raw, 'icons', { add: C, index: 0 }).next.icons, [C, A, B]);
    assert.deepEqual(out(tilePatch(raw, 'icons', { add: C, index: 1 })), { next: { future: 1, icons: [A, C, B], colors: 'red' }, why: null, index: 1 });
    assert.deepEqual(out(tilePatch(raw, 'icons', { add: C, index: 99 })), { next: { future: 1, icons: [A, B, C], colors: 'red' }, why: null, index: 2 });
    assert.deepEqual(raw.icons, [A, B], 'raw is not changed');
    assert.equal(Object.isFrozen(tilePatch(raw, 'icons', { add: C })), true);
  });

  test('present: the same id, or the same color in any spelling', () => {
    assert.deepEqual(out(tilePatch({ icons: [A, B] }, 'icons', { add: B })), { next: null, why: 'present', index: 1 });
    assert.deepEqual(out(tilePatch({ colors: ['#AABBCC'] }, 'colors', { add: '#abc' })), { next: null, why: 'present', index: 0 });
    assert.equal(tilePatch({ colors: ['#abc'] }, 'colors', { add: '#AaBbCc' }).why, 'present');
    assert.equal(tilePatch({ colors: ['#abc'] }, 'colors', { add: '#aabbcd' }).why, null);
  });

  test('remove takes every entry of the same color out, and says where the first was; absent is absent', () => {
    const raw = { colors: ['#111111', '#abc', '#222222', '#AABBCC'] };
    assert.deepEqual(out(tilePatch(raw, 'colors', { remove: '#ABC' })), { next: { colors: ['#111111', '#222222'] }, why: null, index: 1 });
    assert.deepEqual(out(tilePatch({ icons: [A, B, C] }, 'icons', { remove: B })), { next: { icons: [A, C] }, why: null, index: 1 });
    assert.deepEqual(out(tilePatch({ icons: [A] }, 'icons', { remove: B })), { next: null, why: 'absent', index: -1 });
    assert.equal(tilePatch({}, 'colors', { remove: '#abc' }).why, 'absent');
  });

  test('a field with a refused entry is never rewritten; the other field still works, and its unknown entries are kept', () => {
    for (const icons of [[A, 'b_pre2_1'], [A, A], 'no', null]) {
      for (const op of [{ add: B }, { remove: A }]) {
        assert.deepEqual(out(tilePatch({ icons, colors: [] }, 'icons', op)), { next: null, why: 'unknown', index: -1 }, JSON.stringify(icons));
      }
      assert.deepEqual(tilePatch({ icons, colors: [] }, 'colors', { add: '#fff' }).next, { icons, colors: ['#ffffff'] });
    }
    assert.equal(tilePatch({ colors: ['red'] }, 'colors', { add: '#fff' }).why, 'unknown');
    assert.deepEqual(tilePatch({ colors: ['red'] }, 'icons', { add: A }).next, { colors: ['red'], icons: [A] });
  });

  test('a wrong argument is a TypeError naming the function and not the value', () => {
    const bad = [
      ['things', { add: A }], ['icons', null], ['icons', {}], ['icons', { add: A, remove: A }], ['icons', { remove: A, index: 0 }], ['icons', { index: 0 }],
      ['icons', { add: A, at: 0 }], ['icons', { add: 'bogus-value' }], ['icons', { remove: '#fff' }], ['colors', { add: A }], ['colors', { add: 'bogus-value' }],
      ['icons', { add: A, index: -1 }], ['icons', { add: A, index: 1.5 }], ['icons', { add: A, index: '0' }], ['icons', { add: undefined }],
    ];
    for (const [name, op] of bad) {
      assert.throws(() => tilePatch({}, name, op), (e) => e instanceof TypeError && /^tilePatch: /.test(e.message) && !e.message.includes('bogus'), `${name} ${JSON.stringify(op)}`);
    }
    assert.throws(() => tilePatch(tilesView({}), 'icons', { add: A }), /tilePatch: raw is a view/);
    assert.throws(() => tilePatch(null, 'icons', { add: A }), /tilePatch/);
  });
});
