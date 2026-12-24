// tests/unit/theme-library.test.js (v1.6.0, item 4): src/theme/library.js, the UI's one writer of `hw.mp_custom_themes_v1`, over the real store
// with the real adapters and v1.2.1's fakes (tests/helpers/store-world.js), `mock.timers` driving every timer. Another tab's writes are
// `w.set` (an outside writer, as `/v1/` is).
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): each write built from a list read before
// the lock; the list filtered to the shown themes; an overwrite without the `expect` check, with one that only checks its presence, or with the
// draft's values alone; `vars` or `particles` spread unguarded; a readable `shadow` kept or an unreadable one removed; the name taken over the
// id; a `noop` passed on; a target gone that is refused; a delete of the first entry only; an Undo at the end, of the old list, or over the id
// that is back; the size not checked, or checked for an Undo; an import with the file's id, its raw values, the padded name, a hue of 360, a
// number counted wrong; a suffix that passes 200 characters; the bounds of the file; an id, a value or a name from the file in its name.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { finish, item, settle, storeWorld } from '../helpers/store-world.js';
import { sealedLocal } from '../helpers/seal.js';
import { LOCK_TASKS } from '../../src/core/adapters.js';
import { GROUP_SIZE_LIMIT } from '../../src/core/io.js';
import { KEYS } from '../../src/core/schema.js';
import { THEME_VARS } from '../../src/core/themeschema.js';
import { draftOf } from '../../src/theme/draft.js';
import { UNTITLED_THEME, customThemesOf } from '../../src/theme/engine.js';
import {
  THEME_FILE_MAX, THEME_NAME_MAX, importTheme, removeTheme, restoreTheme, saveTheme, themeFile,
} from '../../src/theme/library.js';
import { PRESETS, presetById } from '../../src/theme/presets.js';
import { FILE_NAME_RE } from '../../src/ui/download.js';

const NOW = 1_800_000_000_000;
const KEY = KEYS.themes;
const HEX6 = /^#[0-9a-f]{6}$/;
const NEW_ID = /^custom_1800000000\d{3}_[a-z0-9]{6}$/;
/** The five values of the probe that no writer may touch (section 4.4). */
const MALFORMED = ['{', '{}', '5', '"x"', 'null'];
const V2 = JSON.parse(fs.readFileSync(new URL('../fixtures/v2-themes.json', import.meta.url), 'utf8')).local[KEY];
const TH2 = V2[1];

const MIDNIGHT = draftOf(presetById('midnight'));
const SHADOW = '-2px 4px 16px #10203044';
/** A draft that no preset or fixture has. */
const DRAFT = Object.freeze({
  vars: Object.freeze(Object.fromEntries(THEME_VARS.map((n, i) => [n, `#0a0b${(16 + i).toString(16)}`]))),
  particles: Object.freeze({ h: 12.5, s: 0.25, l: 0.75, opacity: 0.4 }),
  shadow: SHADOW,
});
const PLAIN = Object.freeze({ ...DRAFT, shadow: null });
const theme = (id, name, extra = {}) => ({ id, name, description: 'Custom theme', isPreset: false, vars: { ...MIDNIGHT.vars }, particles: { ...MIDNIGHT.particles }, ...extra });
/** A list with everything a writer must hand back untouched around `th_x`: null, a text, a number, unknown fields, a repeated id, a hostile name. */
const mixed = () => [
  null, theme('th_a', 'Alpha', { future: { deep: [1, null, { x: '' }] }, v2: { radius: 3 } }), 'a text', theme('th_x', 'Target', { shadow: '0 2px 4px #000', v2: { keep: true }, note: 'mine' }), 7,
  theme('th_d', 'Twin'), theme('th_d', 'Twin, second'), [1, 2], theme('th_h', '<img src=x onerror=alert(1)>', { vars: { '--bg': 'url(x)' } }), { name: 'No id' }, theme('midnight', 'Impostor'),
];

const stores = [];
beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW }));
afterEach(async () => {
  const closes = stores.splice(0).map((s) => s.close());
  try {
    await finish(Promise.all(closes), 120000);
  } catch {
    // nothing more to wait for
  }
  mock.timers.reset();
});

/** A world whose themes key holds `themes` (a list, a raw text, or null for none), and a loaded tab's store. */
async function setup(themes = null, initial = {}) {
  const raw = themes === null || typeof themes === 'string' ? themes : JSON.stringify(themes);
  const w = storeWorld({ initial: { ...sealedLocal(JSON.stringify([item('t_a')])), ...(raw === null ? {} : { [KEY]: raw }), ...initial } });
  const { store } = w.tab('A');
  stores.push(store);
  await finish(store.load(), 400);
  await store.idle();
  await settle(0);
  return { w, store, read: () => w.read(KEY), list: () => JSON.parse(w.read(KEY)), put: (list) => w.set(KEY, typeof list === 'string' ? list : JSON.stringify(list)), writes: () => w.writesOf(KEY).length };
}
const run = (promise) => finish(promise, 400);
/** The named fields of a result that are set. */
const pick = (r, ...names) => Object.fromEntries(names.filter((n) => r[n] !== undefined).map((n) => [n, r[n]]));
const typeError = (fn) => (err) => err instanceof TypeError && err.message.startsWith(`${fn}: `);
const save = (t, options) => run(saveTheme(t.store, options));
/** The question answered with Replace: the first call's `exists`, then the save over the very entry it named. */
async function replace(t, options) {
  const asked = await save(t, options);
  assert.equal(asked.status, 'exists');
  return save(t, { ...options, target: asked.id, expect: asked.seen });
}
const file = (themeValue, extra = {}) => JSON.stringify({ version: 1, type: 'mp-theme', exportedAt: '2026-01-01T00:00:00.000Z', theme: themeValue, ...extra });
const without = (list, id) => list.filter((e) => !(e !== null && typeof e === 'object' && e.id === id));

// ---------------------------------------------------------------------------------------------------------------------------------
describe('saveTheme: a new theme', () => {
  test("is appended in classic's shape, and every other entry stays as it is, in place", async () => {
    const t = await setup(mixed());
    const r = await save(t, { draft: DRAFT, name: '  Sea  ' });
    assert.deepEqual(pick(r, 'status', 'name'), { status: 'saved', name: 'Sea' });
    assert.ok(Object.isFrozen(r));
    assert.match(r.id, NEW_ID);
    const list = t.list();
    assert.deepEqual(list.slice(0, -1), mixed());
    assert.equal(JSON.stringify(list.at(-1)), JSON.stringify({ id: r.id, name: 'Sea', description: 'Custom theme', isPreset: false, vars: DRAFT.vars, particles: DRAFT.particles, shadow: SHADOW }));
    assert.equal(t.writes(), 1);
  });

  test('has no shadow field when the draft has none; an absent key and an empty text are an empty list', async () => {
    for (const start of [null, '']) {
      const t = await setup(start);
      const r = await save(t, { draft: PLAIN, name: 'Sea' });
      assert.equal(r.status, 'saved');
      assert.equal(t.list().length, 1);
      assert.equal(Object.hasOwn(t.list()[0], 'shadow'), false);
      const i = await setup(start);
      assert.equal((await run(importTheme(i.store, file({ name: 'Sea' })))).status, 'imported', JSON.stringify(start));
      assert.equal(i.list().length, 1);
    }
  });

  test('a name is at most 200 characters, never half a surrogate pair, and the same long name again asks', async () => {
    const t = await setup([]);
    const long = `${'n'.repeat(199)}🌊 and more`;
    const r = await save(t, { draft: PLAIN, name: long });
    assert.equal(r.name, 'n'.repeat(199));
    assert.equal((await save(t, { draft: PLAIN, name: 'm'.repeat(300) })).name.length, THEME_NAME_MAX);
    assert.deepEqual(pick(await save(t, { draft: DRAFT, name: long }), 'status', 'id'), { status: 'exists', id: r.id });
  });

  test("a preset's name, another case of a name, and the name of an entry that isn't shown are free", async () => {
    const t = await setup(mixed());
    for (const name of ['Midnight', 'target', 'Impostor', 'Twin, second', 'No id']) assert.equal((await save(t, { draft: PLAIN, name })).status, 'saved', name);
    assert.deepEqual(t.list().slice(0, mixed().length), mixed());
  });

});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('saveTheme: over a stored theme', () => {
  test('without an expect nothing is written: exists, with the entry of now', async () => {
    const t = await setup(mixed());
    const before = t.read();
    for (const options of [{ draft: DRAFT, name: 'Target' }, { draft: DRAFT, name: ' Target ' }, { draft: DRAFT, name: 'Anything', target: 'th_x' }]) {
      const r = await save(t, options);
      assert.deepEqual(r, {
        status: 'exists', id: 'th_x', name: 'Target', look: draftOf(customThemesOf(mixed()).find((c) => c.id === 'th_x')), seen: JSON.stringify(mixed()[3]), changed: false, unreadable: 0,
      });
    }
    assert.equal(t.read(), before);
    assert.equal(t.writes(), 0);
  });

  test('with the expect it writes the whole look; the name, isPreset, the unknown fields and variables, and the other entries stay', async () => {
    const t = await setup([null, ...V2, 'x']);
    const r = await replace(t, { draft: DRAFT, name: 'Unknown field and extra vars' });
    assert.deepEqual(r, { status: 'saved', id: V2[2].id, name: 'Unknown field and extra vars' });
    const list = t.list();
    assert.deepEqual(list[3], { ...V2[2], vars: { ...V2[2].vars, ...DRAFT.vars }, particles: { ...DRAFT.particles }, shadow: SHADOW });
    assert.equal(list[3].vars['--another-future'], '12px');
    assert.deepEqual([list[0], list[1], list[2], list[4]], [null, V2[0], V2[1], 'x']);
    assert.equal(t.writes(), 1);
  });

  test('v2 stays, an absent isPreset stays absent, an unknown particle field stays, and a readable shadow goes when the draft has none', async () => {
    const { isPreset, ...bare } = TH2;
    const entry = { ...bare, particles: { ...TH2.particles, spin: 2 } };
    const t = await setup([entry]);
    await replace(t, { draft: PLAIN, name: TH2.name });
    const [now] = t.list();
    assert.deepEqual(now.v2, TH2.v2);
    assert.equal(Object.hasOwn(now, 'isPreset'), false);
    assert.equal(Object.hasOwn(now, 'shadow'), false);
    assert.deepEqual(now.particles, { ...DRAFT.particles, spin: 2 });
  });

  test("a shadow this version can't read stays when the draft has none, and is replaced by the draft's", async () => {
    const odd = theme('th_x', 'Odd', { shadow: '0 1px 2px #000, 0 2px 4px #111' });
    const t = await setup([odd]);
    await replace(t, { draft: PLAIN, name: 'Odd' });
    assert.equal(t.list()[0].shadow, odd.shadow);
    await replace(t, { draft: DRAFT, name: 'Odd' });
    assert.equal(t.list()[0].shadow, SHADOW);
  });

  test("over vars or particles that are no objects the draft's are stored alone", async () => {
    for (const bad of ['abc', [], ['#111111'], null, 5]) {
      const t = await setup([{ ...theme('th_x', 'Bad'), vars: bad, particles: bad }]);
      const asked = await save(t, { draft: DRAFT, name: 'Bad' });
      assert.equal(asked.unreadable, 2, JSON.stringify(bad));
      await save(t, { draft: DRAFT, name: 'Bad', target: asked.id, expect: asked.seen });
      assert.equal(JSON.stringify(t.list()[0].vars), JSON.stringify(DRAFT.vars), JSON.stringify(bad));
      assert.equal(JSON.stringify(t.list()[0].particles), JSON.stringify(DRAFT.particles), JSON.stringify(bad));
    }
  });

  test('an expect that no longer matches writes nothing: changed, with the new entry; the answer to that question writes', async () => {
    const t = await setup(mixed());
    const asked = await save(t, { draft: DRAFT, name: 'Target' });
    const changed = mixed();
    changed[3] = { ...changed[3], vars: { ...changed[3].vars, '--accent': '#123456' } };
    t.put(changed);
    const again = await save(t, { draft: DRAFT, name: 'Target', target: 'th_x', expect: asked.seen });
    assert.deepEqual(pick(again, 'status', 'id', 'changed', 'seen'), { status: 'exists', id: 'th_x', changed: true, seen: JSON.stringify(changed[3]) });
    assert.equal(again.look.vars['--accent'], '#123456');
    assert.equal(t.read(), JSON.stringify(changed));
    assert.equal((await save(t, { draft: DRAFT, name: 'Target', target: 'th_x', expect: again.seen })).status, 'saved');
    assert.deepEqual(without(t.list(), 'th_x'), without(changed, 'th_x'));
    assert.equal(t.list()[3].vars['--accent'], DRAFT.vars['--accent']);
  });

  test('the expect of one entry never lets another be replaced', async () => {
    const t = await setup(mixed());
    const asked = await save(t, { draft: DRAFT, name: 'Alpha' });
    const before = t.read();
    const r = await save(t, { draft: DRAFT, name: 'Target', target: 'th_x', expect: asked.seen });
    assert.deepEqual(pick(r, 'status', 'id', 'changed'), { status: 'exists', id: 'th_x', changed: true });
    assert.equal(t.read(), before);
  });

  test('unreadable counts the known values this version skips, not the missing or the unknown ones', async () => {
    const vars = { ...MIDNIGHT.vars, '--bg': 'white', '--text': 'var(--x)', '--future': 'odd value' };
    delete vars['--link'];
    const t = await setup([theme('th_x', 'White', { vars, particles: { h: 'abc', s: 0.5, l: 2, opacity: 0.3, spin: 1 }, shadow: 'odd' })]);
    const r = await save(t, { draft: DRAFT, name: 'White' });
    assert.equal(r.unreadable, 4);
    assert.equal(r.look.vars['--bg'], MIDNIGHT.vars['--bg']);
    assert.equal(JSON.parse(r.seen).vars['--bg'], 'white');
  });

  test('an overwrite with what is stored already is saved, without a write', async () => {
    const t = await setup([null]);
    const made = await save(t, { draft: DRAFT, name: 'Sea' });
    const writes = t.writes();
    assert.deepEqual(await replace(t, { draft: DRAFT, name: 'Sea' }), { status: 'saved', id: made.id, name: 'Sea' });
    assert.equal(t.writes(), writes);
  });

  test('a target that is gone: a new theme without a question, or exists by the name', async () => {
    const t = await setup(mixed());
    const asked = await save(t, { draft: DRAFT, name: 'Target', target: 'th_x' });
    t.put(without(mixed(), 'th_x'));
    const r = await save(t, { draft: DRAFT, name: 'Target', target: 'th_x', expect: asked.seen });
    assert.equal(r.status, 'saved');
    assert.match(r.id, NEW_ID);
    assert.deepEqual(t.list().slice(0, -1), without(mixed(), 'th_x'));
    t.put([theme('th_new', 'Target')]);
    const byName = await save(t, { draft: DRAFT, name: 'Target', target: 'th_x', expect: asked.seen });
    assert.deepEqual(pick(byName, 'status', 'id', 'changed'), { status: 'exists', id: 'th_new', changed: true });
  });

  test('of two themes with one name the target is the one replaced, else the first; of a repeated id, the first entry', async () => {
    const t = await setup([theme('th_1', 'Same'), theme('th_2', 'Same'), theme('th_2', 'Same, repeated')]);
    assert.equal((await save(t, { draft: DRAFT, name: 'Same' })).id, 'th_1');
    const asked = await save(t, { draft: DRAFT, name: 'Same', target: 'th_2' });
    assert.equal(asked.id, 'th_2');
    await save(t, { draft: DRAFT, name: 'Same', target: 'th_2', expect: asked.seen });
    assert.deepEqual(t.list().map((e) => e.vars['--bg'] === DRAFT.vars['--bg']), [false, true, false]);
  });

  test('the name asked about is the one shown: a padded one matches, and one without a name is Untitled theme', async () => {
    const t = await setup([theme('th_p', '  Padded '), theme('th_u', '   ')]);
    assert.deepEqual(pick(await save(t, { draft: DRAFT, name: 'Padded' }), 'status', 'id'), { status: 'exists', id: 'th_p' });
    assert.deepEqual(pick(await save(t, { draft: DRAFT, name: UNTITLED_THEME }), 'status', 'id', 'name'), { status: 'exists', id: 'th_u', name: UNTITLED_THEME });
  });

  test('a mistake of the caller is a TypeError that names the function, and nothing is written', async () => {
    const t = await setup(mixed());
    const good = { draft: DRAFT, name: 'Sea' };
    const noAccent = { ...DRAFT.vars };
    delete noAccent['--accent'];
    const bad = [
      {}, { ...good, draft: null }, { ...good, draft: { vars: {}, particles: {}, shadow: null } }, { ...good, draft: { ...DRAFT, vars: noAccent } },
      { ...good, draft: { ...DRAFT, vars: { ...DRAFT.vars, '--bg': '#fff' } } }, { ...good, draft: { ...DRAFT, vars: { ...DRAFT.vars, '--bg': '#AABBCC' } } },
      { ...good, draft: { ...DRAFT, particles: { ...DRAFT.particles, h: 360 } } }, { ...good, draft: { ...DRAFT, particles: { ...DRAFT.particles, s: NaN } } },
      { ...good, draft: { ...DRAFT, shadow: 'odd' } }, { ...good, draft: { ...DRAFT, shadow: undefined } },
      { ...good, name: ' ' }, { ...good, name: 5 }, { ...good, target: 5 }, { ...good, target: 'midnight' }, { ...good, expect: null },
    ];
    for (const options of bad) await assert.rejects(saveTheme(t.store, options), typeError('saveTheme'));
    await assert.rejects(saveTheme({}, good), typeError('saveTheme'));
    await assert.rejects(removeTheme(t.store, 'midnight'), typeError('removeTheme'));
    await assert.rejects(removeTheme(t.store, null), typeError('removeTheme'));
    await assert.rejects(importTheme(t.store, null), typeError('importTheme'));
    const entry = theme('th_q', 'Q');
    for (const removed of [null, { id: 'th_q' }, { id: 'th_q', entries: [] }, { id: 'th_q', entries: [{ index: -1, entry }] }, { id: 'th_q', entries: [{ index: 0, entry: theme('th_z', 'Z') }] }]) {
      await assert.rejects(restoreTheme(t.store, removed), typeError('restoreTheme'));
    }
    assert.equal(t.read(), JSON.stringify(mixed()));
  });

  test("the draft is copied: what is not a draft's value is never stored", async () => {
    const t = await setup([]);
    await save(t, { draft: { ...DRAFT, vars: { ...DRAFT.vars, '--extra': 'url(x)' }, particles: { ...DRAFT.particles, spin: 1 }, more: 1 }, name: 'Sea' });
    assert.deepEqual(t.list()[0].vars, DRAFT.vars);
    assert.deepEqual(t.list()[0].particles, DRAFT.particles);
    assert.equal(Object.hasOwn(t.list()[0], 'more'), false);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('removeTheme and restoreTheme', () => {
  test('a delete takes every entry with the id and nothing else; the Undo brings the exact text back', async () => {
    for (const id of ['th_x', 'th_d', 'th_h', 'th_a']) {
      const t = await setup(mixed());
      const before = t.read();
      const r = await run(removeTheme(t.store, id));
      assert.equal(r.status, 'removed');
      assert.deepEqual(r.removed, { id, name: mixed().find((e) => e?.id === id).name, entries: mixed().map((entry, index) => ({ index, entry })).filter((e) => e.entry?.id === id) });
      assert.deepEqual(t.list(), without(mixed(), id));
      assert.deepEqual(await run(restoreTheme(t.store, r.removed)), { status: 'restored', id });
      assert.equal(t.read(), before);
      assert.equal(t.writes(), 2);
    }
  });

  test('a missing id is gone, over a list, an empty text and an absent key; nothing is written', async () => {
    for (const start of [mixed(), '', null]) {
      const t = await setup(start);
      assert.deepEqual(await run(removeTheme(t.store, 'th_none')), { status: 'gone', id: 'th_none' });
      assert.equal(t.writes(), 0);
    }
  });

  test('is made from the list as it is then: a theme another tab saved before the delete stays', async () => {
    const t = await setup([theme('th_a', 'Alpha'), theme('th_x', 'Target')]);
    t.put([theme('th_new', 'New'), theme('th_a', 'Alpha'), theme('th_x', 'Target, edited')]);
    const r = await run(removeTheme(t.store, 'th_x'));
    assert.equal(r.removed.name, 'Target, edited');
    assert.deepEqual(t.list(), [theme('th_new', 'New'), theme('th_a', 'Alpha')]);
  });

  test('the Undo moves nothing another tab saved, moved or removed meanwhile, and goes to the end of a shorter list', async () => {
    const t = await setup(mixed());
    const { removed } = await run(removeTheme(t.store, 'th_d'));
    const others = [theme('th_new', 'New'), theme('th_h', 'Moved'), null, theme('th_a', 'Alpha, edited')];
    t.put(others);
    assert.equal((await run(restoreTheme(t.store, removed))).status, 'restored');
    assert.deepEqual(t.list(), [...others, mixed()[5], mixed()[6]]);
    t.put('');
    assert.equal((await run(restoreTheme(t.store, removed))).status, 'restored');
    assert.deepEqual(t.list(), [mixed()[5], mixed()[6]]);
    const more = [1, 2, 3, 4, 5, 6, 7, 8];
    t.put(more);
    await run(restoreTheme(t.store, removed));
    assert.deepEqual(t.list(), [1, 2, 3, 4, 5, mixed()[5], mixed()[6], 6, 7, 8]);
  });

  test('the id back meanwhile: exists, and that entry stays as it is', async () => {
    const t = await setup(mixed());
    const { removed } = await run(removeTheme(t.store, 'th_x'));
    const back = [theme('th_x', 'Another')];
    t.put(back);
    assert.deepEqual(await run(restoreTheme(t.store, removed)), { status: 'exists', id: 'th_x' });
    assert.deepEqual(t.list(), back);
  });

  test('an Undo that was refused works again later, over the same removed entries', async () => {
    const t = await setup(mixed());
    const { removed } = await run(removeTheme(t.store, 'th_x'));
    t.put('{');
    assert.deepEqual(pick(await run(restoreTheme(t.store, removed)), 'status', 'reason'), { status: 'refused', reason: 'malformed' });
    assert.equal(t.read(), '{');
    t.put(without(mixed(), 'th_x'));
    assert.equal((await run(restoreTheme(t.store, removed))).status, 'restored');
    assert.deepEqual(t.list(), mixed());
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('every write is made from the list as it is in the lock', () => {
  /** `start(t)` is called while another tab holds the lock; that tab then writes `after`, and lets go. */
  async function behind(before, after, start) {
    const t = await setup(before);
    let release;
    const holder = navigator.locks.request(LOCK_TASKS, () => new Promise((r) => { release = r; }));
    await settle(0);
    const pending = start(t);
    await settle(100);
    assert.equal(t.writes(), 0, 'nothing is written while another tab holds the lock');
    t.put(after);
    release();
    await holder;
    return { t, r: await run(pending) };
  }
  const before = () => [theme('th_a', 'Alpha'), theme('th_x', 'Target')];
  const after = () => [theme('th_b', 'Beta'), null, theme('th_x', 'Target'), theme('th_a', 'Alpha, renamed')];

  test('a new theme and an import are added to it', async () => {
    for (const start of [(t) => saveTheme(t.store, { draft: PLAIN, name: 'Beta 2' }), (t) => importTheme(t.store, file({ name: 'Beta' }))]) {
      const { t, r } = await behind(before(), after(), start);
      assert.deepEqual(t.list().slice(0, -1), after());
      assert.equal(t.list().at(-1).id, r.id);
      assert.notEqual(r.name, 'Beta', 'the name was looked up in that list too');
    }
  });

  test('an overwrite is checked against it and patches it', async () => {
    const start = (t) => saveTheme(t.store, { draft: DRAFT, name: 'Target', target: 'th_x', expect: JSON.stringify(before()[1]) });
    const { t, r } = await behind(before(), after(), start);
    assert.equal(r.status, 'saved');
    assert.deepEqual(without(t.list(), 'th_x'), without(after(), 'th_x'));
    assert.equal(t.list()[2].shadow, SHADOW);
    const edited = after();
    edited[2].note = 'edited while the save waited';
    const late = await behind(before(), edited, start);
    assert.deepEqual(pick(late.r, 'status', 'changed'), { status: 'exists', changed: true });
    assert.deepEqual(late.t.list(), edited);
  });

  test('a delete takes the entry of now, an Undo looks for the id in it', async () => {
    const { t, r } = await behind(before(), after(), (w) => removeTheme(w.store, 'th_x'));
    assert.deepEqual(r.removed.entries, [{ index: 2, entry: theme('th_x', 'Target') }]);
    assert.deepEqual(t.list(), without(after(), 'th_x'));
    const undo = await behind([theme('th_a', 'Alpha')], after(), (w) => restoreTheme(w.store, r.removed));
    assert.equal(undo.r.status, 'exists');
    assert.deepEqual(undo.t.list(), after());
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('what is never written', () => {
  test('each malformed value refuses every function and keeps its bytes', async () => {
    const t = await setup(mixed());
    const { removed } = await run(removeTheme(t.store, 'th_x'));
    const seen = JSON.stringify(mixed()[1]);
    for (const raw of MALFORMED) {
      t.put(raw);
      const writes = t.writes();
      const calls = [
        saveTheme(t.store, { draft: DRAFT, name: 'Sea' }), saveTheme(t.store, { draft: DRAFT, name: 'Alpha', target: 'th_a', expect: seen }),
        removeTheme(t.store, 'th_a'), restoreTheme(t.store, removed), importTheme(t.store, file({ name: 'Sea', vars: DRAFT.vars, particles: DRAFT.particles })),
      ];
      for (const call of calls) {
        const r = await run(call);
        assert.deepEqual(r, { status: 'refused', reason: 'malformed', key: KEY }, raw);
        assert.ok(Object.isFrozen(r));
      }
      assert.equal(t.read(), raw);
      assert.equal(t.writes(), writes);
    }
  });

  test('a read-only page refuses with its why; a full storage fails with its cause; the bytes stay', async () => {
    const calls = (t, removed) => [
      () => saveTheme(t.store, { draft: DRAFT, name: 'Sea' }), () => saveTheme(t.store, { draft: DRAFT, name: 'Alpha', target: 'th_a', expect: JSON.stringify(mixed()[1]) }),
      () => removeTheme(t.store, 'th_a'), () => restoreTheme(t.store, removed), () => importTheme(t.store, file({ name: 'Sea' })),
    ];
    const removed = { id: 'th_q', name: 'Q', entries: [{ index: 0, entry: theme('th_q', 'Q') }] };
    const readOnly = await setup(mixed(), { 'hw.schema': '3' });
    for (const call of calls(readOnly, removed)) assert.deepEqual(await run(call()), { status: 'refused', reason: 'read-only', why: 'schema-newer' });
    const full = await setup(mixed());
    full.w.origin.failWrites((e) => e.key === KEY);
    for (const call of calls(full, removed)) {
      const r = await run(call());
      assert.deepEqual(pick(r, 'status', 'cause'), { status: 'failed', cause: 'full' });
      assert.equal(Object.hasOwn(r, 'ctx'), false);
    }
    for (const t of [readOnly, full]) assert.equal(t.read(), JSON.stringify(mixed()));
  });

  test('a store that throws, or answers with a word this module does not know, is a failure, never a rejection or a success', async () => {
    for (const mutateKey of [async () => { throw new Error('x'); }, () => { throw new Error('x'); }, async () => ({ status: 'noop', ctx: {} }), async (key, apply) => { apply([], {}); return { status: 'odd' }; }]) {
      assert.deepEqual(pick(await run(saveTheme({ mutateKey }, { draft: DRAFT, name: 'Sea' })), 'status', 'cause'), { status: 'failed', cause: 'unexpected' });
    }
  });

  test('a new theme that takes the list over the size limit is refused; an overwrite, a delete and an Undo are not', async () => {
    const big = theme('th_big', 'Big', { blob: '' });
    const target = theme('th_x', 'Target');
    const room = (extra) => { const list = [big, target]; big.blob = ''; big.blob = 'b'.repeat(GROUP_SIZE_LIMIT - JSON.stringify(list).length - extra); return list; };
    const size = JSON.stringify({ id: 'custom_1800000000000_abcdef', name: 'Sea', description: 'Custom theme', isPreset: false, vars: DRAFT.vars, particles: DRAFT.particles }).length + 1;
    const t = await setup(room(size - 1));
    const before = t.read();
    assert.deepEqual(await save(t, { draft: PLAIN, name: 'Sea' }), { status: 'refused', reason: 'size' });
    assert.deepEqual(await run(importTheme(t.store, file({ name: 'Sea', vars: DRAFT.vars, particles: DRAFT.particles }))), { status: 'refused', reason: 'size' });
    assert.equal(t.read(), before);
    t.put(room(size));
    assert.equal((await save(t, { draft: PLAIN, name: 'Sea' })).status, 'saved');
    assert.equal(t.read().length, GROUP_SIZE_LIMIT);
    t.put(room(0));
    assert.equal((await replace(t, { draft: DRAFT, name: 'Target' })).status, 'saved');
    assert.ok(t.read().length > GROUP_SIZE_LIMIT);
    const over = t.read();
    const { removed } = await run(removeTheme(t.store, 'th_x'));
    assert.equal((await run(restoreTheme(t.store, removed))).status, 'restored');
    assert.equal(t.read(), over);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('importTheme', () => {
  const load = (t, value, extra) => run(importTheme(t.store, file(value, extra)));

  test("classic's own file becomes an entry of classic's shape under a new id, after the others", async () => {
    const t = await setup(mixed());
    const r = await load(t, { name: 'Sea', vars: DRAFT.vars, particles: DRAFT.particles });
    assert.match(r.id, NEW_ID);
    assert.deepEqual(r, { status: 'imported', id: r.id, name: 'Sea', replaced: 0 });
    assert.deepEqual(t.list().slice(0, -1), mixed());
    assert.deepEqual(t.list().at(-1), { id: r.id, name: 'Sea', vars: DRAFT.vars, particles: DRAFT.particles, description: 'Imported theme', isPreset: false });
    assert.equal(t.writes(), 1);
  });

  test("themeFile's file comes back as the same look, the shadow included", async () => {
    const t = await setup([]);
    const r = await run(importTheme(t.store, themeFile(DRAFT, 'Sea', NOW).text));
    assert.equal(r.replaced, 0);
    assert.deepEqual(draftOf(customThemesOf(t.list())[0]), DRAFT);
  });

  test("a file's own id, isPreset and description are not used; its unknown fields are kept, its __proto__ is not", async () => {
    const t = await setup([theme('th_a', 'Alpha')]);
    const text = `{"version":1,"type":"mp-theme","theme":{"__proto__":{"polluted":1},"id":"th_a","name":"Sea","isPreset":true,"description":"<b>","v2":{"radius":2,"__proto__":{"x":1}},"vars":{"__proto__":{"y":1},"--bg":"#fff"}}}`;
    const r = await run(importTheme(t.store, text));
    const [first, added] = t.list();
    assert.deepEqual(first, theme('th_a', 'Alpha'));
    assert.match(added.id, NEW_ID);
    assert.deepEqual(pick(added, 'id', 'name', 'isPreset', 'description', 'v2'), { id: r.id, name: 'Sea', isPreset: false, description: 'Imported theme', v2: { radius: 2 } });
    assert.equal(t.read().includes('__proto__'), false);
    assert.equal({}.polluted, undefined);
  });

  test('values are #rrggbb, a missing or invalid one is from the preset of its --bg, and the result counts what was replaced or left out', async () => {
    const t = await setup([]);
    const vars = { '--bg': '#FFF', '--text': 'rgba(1, 2, 3, 0.5)', '--link': 'url(x)', '--muted': 'white', '--future': '#abc', '--odd': '12px', 'not a name': '#111111' };
    const r = await load(t, { name: 'Mix', vars, particles: { h: 360, s: 0.5, l: 'x', opacity: 0.3 }, shadow: 'odd', note: 1 });
    const [e] = t.list();
    const soft = presetById('soft-light').vars;
    assert.deepEqual(e.vars, { ...soft, '--bg': '#ffffff', '--text': '#010203', '--future': '#abc' });
    assert.deepEqual(e.particles, { h: 0, s: 0.5, l: MIDNIGHT.particles.l, opacity: 0.3 });
    assert.equal(Object.hasOwn(e, 'shadow'), false);
    assert.equal(e.note, 1);
    assert.equal(r.replaced, 9 + 1 + 2 + 1, 'nine colors, one number, two other variables, the shadow');
  });

  test('a theme with nothing in it is Midnight, and every hostile fixture becomes a complete theme', async () => {
    const t = await setup([]);
    const r = await load(t, {});
    assert.deepEqual(pick(r, 'name', 'replaced'), { name: 'Imported theme', replaced: 15 });
    assert.deepEqual(draftOf(customThemesOf(t.list())[0]), MIDNIGHT);
    const hostile = JSON.parse(fs.readFileSync(new URL('../fixtures/v1-hostile-themes.json', import.meta.url), 'utf8'));
    const entries = Object.values(hostile).flatMap((g) => (Array.isArray(g) ? g : [])).concat(hostile.crashers.noVars);
    assert.ok(entries.length > 15);
    for (const entry of entries) {
      assert.equal((await load(t, entry)).status, 'imported', entry.id);
      const added = t.list().at(-1);
      assert.ok(THEME_VARS.every((n) => HEX6.test(added.vars[n])), entry.id);
      assert.ok(['h', 's', 'l', 'opacity'].every((f) => Number.isFinite(added.particles[f])), entry.id);
      assert.notEqual(added.id, entry.id);
      assert.equal(added.name, added.name.trim());
    }
    const names = customThemesOf(t.list()).map((c) => c.name);
    assert.equal(new Set(names).size, entries.length + 1, 'each has a name of its own');
  });

  test('names: trimmed, then (imported), (imported 2) and on when a preset or a shown theme has it', async () => {
    const t = await setup([theme('th_a', ' Alpha '), theme('midnight', 'Impostor')]);
    const nameOf = async (name) => (await load(t, { name })).name;
    assert.equal(await nameOf('  Sea\n'), 'Sea');
    assert.equal(await nameOf('Sea'), 'Sea (imported)');
    assert.equal(await nameOf('Sea '), 'Sea (imported 2)');
    assert.equal(await nameOf('Sea'), 'Sea (imported 3)');
    assert.equal(await nameOf('Alpha'), 'Alpha (imported)');
    assert.equal(await nameOf(PRESETS[3].name), `${PRESETS[3].name} (imported)`);
    assert.equal(await nameOf('Impostor'), 'Impostor');
    assert.equal(await nameOf('   '), 'Imported theme');
    assert.equal(await nameOf(42), 'Imported theme (imported)');
    assert.deepEqual(t.list().slice(2).map((e) => e.name.trim() === e.name), t.list().slice(2).map(() => true));
  });

  test('names: a line break inside becomes one space (a name field would drop it, so the theme could not be saved over)', async () => {
    const t = await setup([]);
    for (const [name, stored] of [['Two\nLines', 'Two Lines'], ['Car\rriage', 'Car riage'], ['Both\r\nEnds\n\n\rhere', 'Both Ends here'], ['\r\nPad\n', 'Pad']]) {
      assert.equal((await load(t, { name })).name, stored, JSON.stringify(name));
      assert.equal(t.list().at(-1).name, stored, JSON.stringify(name));
    }
  });

  test('a taken name of 200 characters is shortened, so that it stays within 200; a longer one is renamed by the cleaner', async () => {
    const t = await setup([]);
    const long = `${'n'.repeat(187)}🌊${'n'.repeat(11)}`;
    assert.equal(long.length, 200);
    assert.equal((await load(t, { name: long })).name, long);
    assert.equal((await load(t, { name: long })).name, `${'n'.repeat(187)}🌊 (imported)`);
    const third = (await load(t, { name: long })).name;
    assert.equal(third, `${'n'.repeat(187)} (imported 2)`, 'never half of the surrogate pair');
    assert.ok(t.list().every((e) => e.name.length <= THEME_NAME_MAX && e.name.isWellFormed()));
    assert.equal((await load(t, { name: 'n'.repeat(201) })).name, 'Imported theme');
  });

  test('a wrong file says why and writes nothing', async () => {
    const t = await setup(mixed());
    const pad = (n) => { const base = file({ name: 'Sea', pad: '' }); return file({ name: 'Sea', pad: 'p'.repeat(n - base.length) }); };
    const rows = [
      ['{', 'not-json'], ['', 'not-json'], ['null', 'not-theme'], ['[]', 'not-theme'], ['{}', 'not-theme'], [JSON.stringify({ type: 'other', theme: {} }), 'not-theme'],
      [file(null), 'not-theme'], [file([]), 'not-theme'], [file('x'), 'not-theme'], [file({}, { version: 2 }), 'newer'], [file(null, { version: 1.5 }), 'newer'],
      [JSON.stringify({ version: 1, tasks: [] }), 'full-export'], [JSON.stringify({ format: 'master-procrastinator', version: 2, tasks: [] }), 'full-export'],
      [JSON.stringify({ format: 'mp-backup', version: 1 }), 'not-theme'], [pad(THEME_FILE_MAX + 1), 'too-large'],
    ];
    for (const [text, reason] of rows) {
      const r = await run(importTheme(t.store, text));
      assert.deepEqual(r, { status: 'refused', reason }, text.slice(0, 60));
      assert.ok(Object.isFrozen(r));
    }
    assert.equal(t.read(), JSON.stringify(mixed()));
    assert.equal(t.writes(), 0);
    assert.equal((await run(importTheme(t.store, pad(THEME_FILE_MAX)))).status, 'imported');
    for (const version of [undefined, '2', 0, 1]) assert.equal((await load(t, { name: 'V' }, { version })).status, 'imported', String(version));
  });

  test('the name is chosen against the list as it is then', async () => {
    const t = await setup([]);
    t.put([theme('th_n', 'Sea')]);
    assert.equal((await load(t, { name: 'Sea' })).name, 'Sea (imported)');
    assert.equal(t.list()[0].id, 'th_n');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('themeFile', () => {
  test("is classic's format, with the shadow only when there is one", () => {
    const { text } = themeFile(PLAIN, ' Sea ', NOW);
    const expected = { version: 1, type: 'mp-theme', exportedAt: new Date(NOW).toISOString(), theme: { name: 'Sea', vars: DRAFT.vars, particles: DRAFT.particles } };
    assert.equal(text, JSON.stringify(expected, null, 2));
    assert.deepEqual(JSON.parse(themeFile(DRAFT, 'Sea', NOW).text).theme, { ...expected.theme, shadow: SHADOW });
    assert.equal(JSON.parse(themeFile(DRAFT, 'Sea').text).exportedAt, new Date(NOW).toISOString());
    assert.throws(() => themeFile({}, 'Sea'), typeError('themeFile'));
    assert.throws(() => themeFile(DRAFT, null), typeError('themeFile'));
    assert.throws(() => themeFile(DRAFT, 'Sea', NaN), typeError('themeFile'));
  });

  test('its file name is one download.js takes, whatever the theme is called', () => {
    const rows = [
      ['Deep Sea 2', 'theme-deep-sea-2.json'], ['🌊🌊', 'theme-custom.json'], ['', 'theme-custom.json'], ['../../etc/passwd', 'theme-etc-passwd.json'], ['C:\\x\\con.json', 'theme-c-x-con-json.json'],
      ['--- a ---', 'theme-a.json'], ['a'.repeat(60), `theme-${'a'.repeat(40)}.json`], [`${'a'.repeat(39)} b`, `theme-${'a'.repeat(39)}.json`], ['\u202egnp.exe', 'theme-gnp-exe.json'],
    ];
    for (const [name, expected] of rows) {
      const { name: got } = themeFile(DRAFT, name, NOW);
      assert.equal(got, expected);
      assert.match(got, FILE_NAME_RE);
    }
    assert.equal(JSON.parse(themeFile(DRAFT, '  ', NOW).text).theme.name, 'Exported Theme');
  });
});
