// tests/unit/core-classic-parity.test.js (v1.2.1, part 4): v2's src/core/ against classic 1.1's own functions. Classic is loaded with
// `loadStore()` from tests/helpers/store-vm.js (it reads js/store.js through classicPath) and its functions are run on the same data
// as v2's: the two apps must agree on every key both read and on every item both show. Where a rule is frozen (roadmap §4.4, §4.5,
// §4.12) a difference here is a bug in v2 (or, found by this test, in classic: the owner is told).
//
// Classic gets the same parsed objects as v2: every fixture is parsed with v2's `parseJSON`, so an item with a reserved key compares
// equal, and the values are handed to the vm as JSON text (a vm has its own Array and Object).
// The items of a fixture are `local['hw.tasks']` when it is an array, plus the top-level `tasks` when it is an array (the exports and
// the bug files); the files with neither are skipped by name, below, so a new fixture with items is never skipped silently.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { isFileId } from '../../src/core/ids.js';
import {
  holdsInlineData, inlineIconOf, isInlineAttachment, isObj, itemView, listView, parseJSON, particlesOf, patchItem, readVerdict, seedSettings,
} from '../../src/core/schema.js';
import { loadStore } from '../helpers/store-vm.js';

const FIXTURES = new URL('../fixtures/', import.meta.url);

/** The v1-* and v2-* fixtures with no `local['hw.tasks']` array and no top-level `tasks` array: nothing to compare, and why. */
const NO_ITEMS = {
  'v1-bug-b04-no-version.json': 'a known user without lastLoadedVersion: no list',
  'v1-bug-b10.json': 'settings only: no list',
  'v1-bug-b11.json': 'settings only: no list',
  'v1-classic-corrupt-tasks.json': 'the cases of a corrupt hw.tasks (strings, not lists)',
  'v1-classic-first-visit.json': 'an empty first visit',
  'v1-hostile-themes.json': 'hostile theme values only',
  'v2-perm-settings.json': 'settings and tiles cases: no items',
};

const fixtureNames = fs.readdirSync(FIXTURES).filter((f) => /^v[12]-.*\.json$/.test(f)).sort();

/** [{ file, items }] for every fixture that has items; throws for a fixture with none that isn't in NO_ITEMS. */
function loadFixtureItems() {
  const out = [];
  for (const file of fixtureNames) {
    const data = parseJSON(fs.readFileSync(new URL(file, FIXTURES), 'utf8'));
    const items = [];
    if (isObj(data) && isObj(data.local) && Array.isArray(data.local['hw.tasks'])) items.push(...data.local['hw.tasks']);
    if (isObj(data) && Array.isArray(data.tasks)) items.push(...data.tasks);
    const has = items.length > 0;
    assert.equal(has, !Object.hasOwn(NO_ITEMS, file), `${file}: ${has ? 'has items but is in NO_ITEMS' : 'has no items and is not in NO_ITEMS (a new fixture with items is never skipped silently)'}`);
    if (has) out.push({ file, items: items.filter(isObj) });
  }
  return out;
}

const fixtures = loadFixtureItems();
const classic = loadStore();
const plain = (v) => JSON.parse(JSON.stringify(v));
/** Run `code` in classic's context with `__v` set to `value` (the value as JSON, parsed inside the vm); the result as plain data. */
function inClassic(code, value) {
  classic.sandbox.__text = JSON.stringify(value);
  return classic.plain(classic.run(`(() => { const __v = JSON.parse(__text); return ${code}; })()`));
}

// A tiny seeded generator (mulberry32), so the random strings are the same on every run.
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

describe('isFileId against classic', () => {
  const table = [
    'f_a', 'f_0', 'f_abc123', 'f_' + 'z'.repeat(200), 'f_9x9', '', 'f_', 'f', 'F_abc', 'f_ABC', 'f_UPPER', 'f_abc_def', 'f_known_ico',
    'f_unk_ref', 'b_pre2_17000', 'b_pre2_x', '__proto__', 'toString', 'xf_abc', 'f_abc ', ' f_abc', 'f_abc\n', 'f_a-b', 'f_é', 'f_١',
    'b_pre2_1', 'F_ABC',
  ];

  test('classic\'s table of store-files.test.js, and every non-string it lists', () => {
    for (const id of table) assert.equal(isFileId(id), inClassic('isFileId(__v)', id), JSON.stringify(id));
    for (const v of [null, 0, 42, {}, [], ['f_a'], true, false]) assert.equal(isFileId(v), inClassic('isFileId(__v)', v), JSON.stringify(v));
  });

  test('2,000 seeded random strings, half of them shaped like ids', () => {
    const next = rng(20261214);
    const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789_ABCZ-\n é١';
    let ids = 0;
    for (let i = 0; i < 2000; i++) {
      let s = next() < 0.5 ? 'f_' : '';
      const length = Math.floor(next() * 12);
      for (let j = 0; j < length; j++) s += alphabet[Math.floor(next() * (next() < 0.8 ? 36 : alphabet.length))];
      const v2 = isFileId(s);
      if (v2) ids++;
      assert.equal(v2, inClassic('isFileId(__v)', s), JSON.stringify(s));
    }
    assert.ok(ids > 300, `the corpus holds file ids too (${ids})`);
  });
});

describe('readVerdict against classic\'s readers', () => {
  const corpus = [
    null, undefined, '', ' ', '  ', '\n', '[]', ' []', '[] ', '{}', 'null', '1', 'true', '"x"', '[1', '[1,2]', '[null]', '[{"a":1}]', '{"a":1}',
    '[{"__proto__":{"x":1}}]', '[{"id":"__proto__"}]', 'undefined', 'NaN', '[,]', '[1,]', "['a']", '[ ]', '﻿[]', '[1]x', '["f_a","f_b"]',
    '["f_a",1,null,{"x":1}]', '[{"id":"f_a","notBefore":1}]',
  ];
  const stateOf = { absent: 'absent', empty: 'empty', list: 'ok', unreadable: 'unreadable' };

  for (const key of ['hw.tasks', 'hw.mp_custom_themes_v1', 'mp.pendingDeletes']) {
    test(`${key}: absent, empty, ok and unreadable agree with parseStoredList on ${corpus.length} raw strings`, () => {
      for (const raw of corpus) {
        classic.sandbox.__raw = raw;
        const theirs = classic.run('parseStoredList(__raw)');
        const mine = readVerdict(key, raw);
        assert.equal(mine.state, stateOf[theirs.kind], `${key} ${JSON.stringify(raw)}`);
        if (theirs.kind === 'list') assert.equal(JSON.stringify(mine.value), JSON.stringify(parseJSON(raw)), 'the list is the same one (reserved keys aside)');
      }
    });
  }

  test('mp.protectedFiles against readProtectedFiles: ok false is unreadable, the empty string included; the ids are its strings', () => {
    for (const raw of corpus) {
      const s = loadStore(raw === null || raw === undefined ? {} : { local: { 'mp.protectedFiles': raw } });
      const theirs = s.plain(s.run('(() => { const r = readProtectedFiles(); return { ok: r.ok, ids: [...r.ids] }; })()'));
      const mine = readVerdict('mp.protectedFiles', raw);
      assert.equal(mine.state === 'unreadable', !theirs.ok, `mp.protectedFiles ${JSON.stringify(raw)}`);
      if (theirs.ok && Array.isArray(mine.value)) assert.deepEqual([...new Set(mine.value.filter((x) => typeof x === 'string'))], theirs.ids);
    }
  });

  test('a list nested 100,000 deep, with a reserved key at the bottom: ok for v2, a list for classic', () => {
    const raw = '['.repeat(100000) + '{"__proto__":1}' + ']'.repeat(100000);
    classic.sandbox.__raw = raw;
    assert.equal(classic.run('parseStoredList(__raw).kind'), 'list');
    for (const key of ['hw.tasks', 'hw.mp_custom_themes_v1', 'mp.pendingDeletes', 'mp.protectedFiles']) assert.equal(readVerdict(key, raw).state, 'ok', key);
  });
});

describe('the inline rules against classic, on every item of every fixture', () => {
  test('there are fixtures with items to compare (the corpus is not empty)', () => {
    assert.ok(fixtures.length >= 38, `${fixtures.length} fixtures with items`);
    assert.ok(fixtures.reduce((n, f) => n + f.items.length, 0) > 550);
  });

  test('inlineIconOf, holdsInlineData and isInlineAttachment (on each attachment entry, non-objects too)', () => {
    let seen = 0;
    let inline = 0;
    for (const { file, items } of fixtures) {
      const theirs = inClassic('__v.map((t) => [inlineIconOf(t), holdsInlineData(t), Array.isArray(t.attachments) ? t.attachments.map((a) => isInlineAttachment(a)) : null])', items);
      items.forEach((raw, i) => {
        const [icon, holds, atts] = theirs[i];
        assert.equal(inlineIconOf(raw), icon, `${file} #${i} inlineIconOf`);
        assert.equal(holdsInlineData(raw), holds, `${file} #${i} holdsInlineData`);
        if (holds) inline++;
        if (atts) assert.deepEqual(raw.attachments.map((a) => isInlineAttachment(a)), atts, `${file} #${i} isInlineAttachment`);
        seen++;
      });
    }
    assert.ok(seen > 550);
    assert.ok(inline > 10, `the fixtures hold inline data (${inline} items)`);
  });

  test('the rules on written-out edge cases: a falsy iconId with iconDataURL, an entry with an id and a dataURL, an array entry', () => {
    const items = [
      { iconId: null, iconDataURL: 'data:x' }, { iconId: '', iconDataURL: 'data:x' }, { iconId: 'f_a', iconDataURL: 'data:x' }, { iconDataURL: 5 },
      { attachments: [{ dataURL: 'data:x' }] }, { attachments: [{ id: 'f_a', dataURL: 'data:x' }] }, { attachments: [{ dataURL: '' }] },
      { attachments: [['dataURL']] }, { attachments: [null, 1, 'x'] }, { attachments: 'dataURL' }, { attachments: { dataURL: 'x' } },
    ];
    const theirs = inClassic('__v.map((t) => [inlineIconOf(t), holdsInlineData(t)])', items);
    items.forEach((raw, i) => {
      assert.equal(inlineIconOf(raw), theirs[i][0], JSON.stringify(raw));
      assert.equal(holdsInlineData(raw), theirs[i][1], JSON.stringify(raw));
    });
  });
});

describe('attachments, Clear completed and the list, against classic, on every fixture item', () => {
  test('patchItem(raw, { attachments: raw.attachments }).attachments is classic\'s normalizeAttachments, entry for entry, and every shown reference is in fileRefsOf', () => {
    let compared = 0;
    for (const { file, items } of fixtures) {
      const withArrays = items.filter((t) => Array.isArray(t.attachments));
      if (!withArrays.length) continue;
      const theirs = inClassic('__v.map((t) => [JSON.stringify(normalizeAttachments(t.attachments)), [...fileRefsOf([t])]])', withArrays);
      withArrays.forEach((raw, i) => {
        const out = patchItem(raw, { attachments: raw.attachments }).attachments;
        assert.equal(JSON.stringify(out), theirs[i][0], `${file}: ${raw.id}`);
        const refs = new Set(theirs[i][1]);
        for (const a of itemView(raw).attachments) if (!a.inline) assert.ok(refs.has(a.id), `${file}: ${raw.id}: shown reference ${a.id} is in fileRefsOf`);
        compared++;
      });
    }
    assert.ok(compared > 150, `${compared} items with an attachments array`);
  });

  test('the cases the brief names are in the corpus: f_knownatt, f_odd_ref, the id and dataURL entry, [{"id":"f_permatt2"}], [{"id":"b_pre2_1",...}], [null,1,"x"]', () => {
    const atts = fixtures.flatMap((f) => f.items).flatMap((t) => (Array.isArray(t.attachments) ? t.attachments : []));
    assert.ok(atts.some((a) => isObj(a) && a.id === 'f_knownatt' && !('type' in a)), 'f_knownatt without a type');
    assert.ok(atts.some((a) => isObj(a) && a.id === 'f_odd_ref'), 'f_odd_ref');
    assert.ok(atts.some((a) => isObj(a) && a.id && a.dataURL), 'an entry with an id and a dataURL');
    assert.ok(atts.some((a) => isObj(a) && a.id === 'f_permatt2' && Object.keys(a).length === 1), '{"id":"f_permatt2"}');
    assert.ok(atts.some((a) => isObj(a) && a.id === 'b_pre2_1' && a.name === 'b'), '{"id":"b_pre2_1",...}');
    assert.ok(atts.some((a) => a === null), 'a null entry');
    assert.ok(atts.some((a) => isObj(a) && !a.id && !a.dataURL), 'an empty entry');
  });

  test('clearable is classic\'s Clear completed predicate, copied from js/app.js (clearCompleted\'s apply) on every item', () => {
    let clearable = 0;
    // js/app.js, clearCompleted: isObj(e) && e.completed === true && (e.kind === undefined || e.kind === 'task'), then holdsInlineData(e) keeps it
    const theirs = (items) => inClassic('__v.map((e) => [isObj(e) && e.completed === true && (e.kind === undefined || e.kind === "task") && !holdsInlineData(e), isObj(e) && e.completed === true && (e.kind === undefined || e.kind === "task") && holdsInlineData(e)])', items);
    for (const { file, items } of fixtures) {
      const expected = theirs(items);
      items.forEach((raw, i) => {
        const view = itemView(raw, i);
        assert.equal(view.clearable, expected[i][0], `${file} #${i} clearable`);
        assert.equal(view.clearHeld, expected[i][1], `${file} #${i} clearHeld`);
        if (view.clearable) clearable++;
      });
    }
    assert.ok(clearable > 5, `the fixtures hold clearable items (${clearable})`);
  });

  test('arrays are non-objects: an array entry of hw.tasks is one classic keeps and does not show, and an array attachment entry is kept as it is', () => {
    const list = [[1], { id: 't_arr', attachments: [[], ['f_x'], { id: 'f_a' }] }];
    classic.sandbox.__l = JSON.parse(JSON.stringify(list));
    assert.equal(classic.run('taskEntries(__l).length'), 1);
    assert.equal(listView(list).length, 1);
    assert.equal(itemView(list[0]), null);
    const out = patchItem(list[1], { attachments: list[1].attachments }).attachments;
    assert.equal(JSON.stringify(out), '[[],["f_x"],{"id":"f_a"}]');
    assert.equal(JSON.stringify(out), inClassic('JSON.stringify(normalizeAttachments(__v[1].attachments))', list));
    assert.deepEqual(itemView(list[1]).attachments.map((a) => a.id), ['f_a'], 'only the reference is shown');
  });
});

describe('seedSettings against particleSettingsOf', () => {
  const classicParticles = (count, max) => {
    classic.sandbox.__c = count;
    classic.sandbox.__m = max;
    return classic.plain(classic.run('particleSettingsOf(__c, __m)'));
  };
  const v2Particles = (count, max) => {
    const { particles } = seedSettings({ sort: null, particles: null, particlesCount: count, particlesMax: max });
    return { count: particles.count, max: particles.max };
  };
  // v1.3.4: particlesOf with nothing stored is the same seeding, read per field
  const v2Of = (count, max) => {
    const { count: c, max: m } = particlesOf({}, { particles: null, particlesCount: count, particlesMax: max });
    return { count: c, max: m };
  };

  test('classic\'s table of classic-settings.test.js', () => {
    const rows = [
      [null, null], ['', ''], ['abc', 'abc'], ['12abc', null], ['2.7', null], ['-5', null], [' 7', null], ['1e3', null], ['0', null], ['007', null],
      ['20000', null], ['9999', null], ['900', '400'], ['300', '400'], [null, '300'], [null, '0'], ['5000', '-1'], ['1000000', null],
      ['1000001', null], ['99999999999999999999', null], ['5000', '99999999999'], ['2000000', '3000000'],
    ];
    for (const [count, max] of rows) {
      assert.deepEqual(v2Particles(count, max), classicParticles(count, max), JSON.stringify([count, max]));
      assert.deepEqual(v2Of(count, max), classicParticles(count, max), `particlesOf ${JSON.stringify([count, max])}`);
    }
  });

  test('particlesOf\'s `on` is classic\'s load rule (hw.particles !== \'0\') and its count and max are classic\'s on 500 random pairs', () => {
    for (const raw of [null, '', '0', '1', 'x', '00', ' 0']) {
      classic.sandbox.__p = raw;
      const theirs = classic.run('__p !== \'0\'');
      assert.equal(particlesOf({}, { particles: raw, particlesCount: null, particlesMax: null }).on, theirs, JSON.stringify(raw));
    }
    const next = rng(1334);
    const pick = () => [null, '', '0', '007', '5000', '20000', '12.5', 'abc', '-1', '1000000', '2000000', String(Math.floor(next() * 30000))][Math.floor(next() * 12)];
    for (let i = 0; i < 500; i++) {
      const count = pick();
      const max = pick();
      assert.deepEqual(v2Of(count, max), classicParticles(count, max), JSON.stringify([count, max]));
    }
  });

  test('500 seeded random pairs of strings (decimal, signed, fractional, spaced, huge, empty, absent)', () => {
    const next = rng(1214);
    const pick = () => {
      const r = next();
      if (r < 0.1) return null;
      if (r < 0.15) return '';
      if (r < 0.55) return String(Math.floor(next() * 30000));
      if (r < 0.65) return String(Math.floor(next() * 5000000));
      if (r < 0.7) return '0'.repeat(Math.floor(next() * 4)) + String(Math.floor(next() * 100));
      if (r < 0.75) return '9'.repeat(10 + Math.floor(next() * 15));
      if (r < 0.8) return `-${Math.floor(next() * 100)}`;
      if (r < 0.85) return `${Math.floor(next() * 100)}.${Math.floor(next() * 10)}`;
      if (r < 0.9) return ` ${Math.floor(next() * 100)}`;
      if (r < 0.95) return `${Math.floor(next() * 100)}abc`;
      return ['1e3', '0x10', '١', '1_000', '+5'][Math.floor(next() * 5)];
    };
    for (let i = 0; i < 500; i++) {
      const count = pick();
      const max = pick();
      assert.deepEqual(v2Particles(count, max), classicParticles(count, max), JSON.stringify([count, max]));
    }
  });
});
