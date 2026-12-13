// v1.1.6 (brief item 17): classic 1.0 (/__dev/ref/live1.0/, the code the Oracle host serves and a rollback would serve) over what
// classic 1.1 wrote. Chromium only (desktop, tablet, mobile): 1.0 has no path without WebGL (B5), so its page keeps its WebGL and is
// never `noWebGL`; the 1.1 page of the round trip is.
//
// The fixture (tests/fixtures/v1-classic-11-written.json) is what 1.1 leaves in storage, written as 1.0's `saveLocal` would write it
// (JSON.stringify's own output, attachments `{id, name, type}`, no `iconDataURL`), so 1.0's rewrite of the same list is the same
// string and the seal still matches. It holds every 1.1 field and key, five pending deletions (D due and unreferenced; P due and
// protected; R due and referenced; S due 10 minutes after T0; F due 48 hours after T0) and a record for every id. Its times are
// relative to T0, the instant the context clock starts at (`context.clock.install({ time: T0 })` before any page opens).
//
// Three groups:
//   - Every writer of 1.0 over the fixture: one test each, through `openSeeded` and `expectStorage`, which compare ALL of storage
//     (every key, every IndexedDB record) with the seed except what that writer may change, while the init-script spy of
//     `openLive1({ spy: true })` records every setItem and removeItem by key (it sees 1.0's load-time save), and each test asserts a
//     write of every key its writer owns with its expected value, so a writer that never runs cannot pass.
//   - The round trip with classic 1.1: (a) live, both pages open; (b) a 1.1 load over what 1.0 left.
//   - Pins of what 1.0 does differently from 1.1 (each with its B-id where roadmap section 10 has one, else "live1.0"). They are
//     pins of 1.0, not bugs to fix: the rollback note of deploy/README.md lists them.
// 1.0 is driven through `page.evaluate` and `element.click()` where it clicks: its header covers its buttons at narrow widths (B26).

import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readFiles, readLocal, seed } from '../../helpers/seed.js';
import { sealOf, sealedLocal } from '../../helpers/seal.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import {
  answer, answerQuestion, countQuestions, expectQuestion, noWebGL, openLive1, putBackDialog, questionsAsked, spyLog, storedRaw,
  waitForLoaded, watchDialogs,
} from './store-support.js';

const FX = JSON.parse(fs.readFileSync(new URL('../../fixtures/v1-classic-11-written.json', import.meta.url), 'utf8'));
const T0 = FX.t0;
const HOUR = 3600e3;
const asStored = (local) => Object.fromEntries(Object.entries(local).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
const SEED = asStored(FX.local); // what seed() stores: strings, objects through JSON.stringify
const TASKS = FX.local['hw.tasks'];
const TASKS_TEXT = SEED['hw.tasks'];
const THEMES = FX.local['hw.mp_custom_themes_v1'];
const PENDING = FX.local['mp.pendingDeletes'];
const FILE_IDS = FX.files.map((f) => f.id).sort();
const [ALPHA, BETA, GAMMA, DELTA, EPSILON] = TASKS;
const ID = { D: 'f_cmpdead0', P: 'f_cmpprot0', R: 'f_cmprefd0', S: 'f_cmpsoon0', F: 'f_cmpfar00', ICON: 'f_cmpicon1', SHARED: 'f_cmpatt01', SOLO: 'f_cmpatt02' };
const entryOf = (id) => PENDING.find((e) => e.id === id);
const SEAL_BROKEN_NOTICE = 'Another tab running an older version changed your tasks';

/** hw.tasks as 1.0 would store the fixture's list after `title` of one task changed (the other keys and the order stay). */
const withTitle = (list, id, title) => JSON.stringify(list.map((t) => (t && t.id === id ? { ...t, title } : t)));

// ---- Reading all of storage, and what changed ----

/** All of storage as the app's origin sees it: every localStorage key and every IndexedDB record (bytes included). */
const stateOf = async (reader) => ({ local: await readLocal(reader), files: await readFiles(reader) });

/** The sorted names of what differs: a localStorage key, or `file:<id>` for a record that differs, appeared or went. */
function changedKeys(before, after) {
  const keys = new Set([...Object.keys(before.local), ...Object.keys(after.local)]);
  const out = [...keys].filter((k) => before.local[k] !== after.local[k]);
  const ids = new Set([...before.files, ...after.files].map((f) => f.id));
  for (const id of ids) {
    const b = before.files.find((f) => f.id === id);
    const a = after.files.find((f) => f.id === id);
    if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`file:${id}`);
  }
  return out.sort();
}

/** All of storage equals the seed's except the keys in `mayChange` (and `file:<id>` entries): nothing else may differ. */
function expectStorage(before, after, mayChange = []) {
  const unexpected = changedKeys(before, after).filter((k) => !mayChange.includes(k));
  expect(unexpected, 'storage changed outside what this writer may change').toEqual([]);
}

const writesOf = (log, key, op = 'setItem') => log.filter((w) => w.op === op && w.key === key);

// ---- Opening 1.0 ----

/** Fix the clock at T0, seed `local` and `files` on the test's page (a blank page of the app's origin: it stays the reader), open 1.0. */
async function openSeeded({ page, context }, { local = FX.local, files = FX.files, ...open } = {}) {
  await context.clock.install({ time: T0 });
  await seed(page, { local, files });
  const seedState = await stateOf(page);
  const old = await openLive1(context, { spy: true, ...open });
  return { old, reader: page, seedState };
}

/** The boot signs of roadmap section 6: the stored active custom theme applied on <html>, the particle scene, loadLocal's first render. */
async function expectBooted(old, { cards = TASKS.length, theme = THEMES[0] } = {}) {
  await expect.poll(() => old.evaluate(() => document.documentElement.style.getPropertyValue('--primary'))).toBe(theme.vars['--primary']);
  expect(await old.evaluate(() => ({
    canvas: !!document.getElementById('three-canvas'),
    renderer: renderer !== null,
    scene: !!particles,
    rendered: document.getElementById('progressBar').style.width !== '',
  }))).toEqual({ canvas: true, renderer: true, scene: true, rendered: true });
  await expect(old.locator('.todo-item')).toHaveCount(cards);
}

/** Edit a task of 1.0 through its dialog (evaluate and element.click(): B26). `title` is typed when given; the rest is the form as 1.0 fills it. */
async function editIn10(old, id, { title } = {}) {
  await old.evaluate((i) => document.querySelector(`.todo-item[data-id="${i}"] .edit-btn`).click(), id);
  await expect(old.locator('#itemDialog')).toBeVisible();
  if (title !== undefined) await old.locator('#titleInput').fill(title);
  await old.evaluate(() => document.getElementById('saveItemBtn').click());
  await expect(old.locator('#itemDialog')).toBeHidden();
}

const hide = (old) => old.evaluate(() => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  document.dispatchEvent(new Event('visibilitychange'));
});

// ============================================================================================================
// The fixture itself
// ============================================================================================================

test.describe('the fixture', () => {
  guard();

  test('the fixture is what 1.0 would write: its own JSON.stringify, its seal, every 1.1 field, key and record', () => {
    // 1.0's saveLocal writes JSON.stringify(list) with each attachment as {id, name, type} and no iconDataURL
    expect(SEED['hw.tasks']).toBe(JSON.stringify(JSON.parse(SEED['hw.tasks'])));
    for (const t of TASKS) {
      expect('iconDataURL' in t).toBe(false);
      expect(Array.isArray(t.attachments)).toBe(true);
      for (const a of t.attachments) expect(Object.keys(a)).toEqual(['id', 'name', 'type']);
      expect(t.color).toMatch(/^#[0-9a-f]{6}$/);
      expect(typeof t.due).toBe('string');
      expect(typeof t.description).toBe('string');
    }
    expect(SEED['hw.tasksSeal']).toBe(sealOf(TASKS_TEXT));
    // every 1.1 field: iconId and attachments (one file shared by two tasks), updatedAt, completedAt as a number and as null, unknown fields
    expect(TASKS.filter((t) => t.iconId).length).toBeGreaterThanOrEqual(2);
    expect(new Set(TASKS.filter((t) => t.iconId).map((t) => t.iconId)).size).toBe(1);
    expect(TASKS.filter((t) => t.attachments.some((a) => a.id === ID.SHARED)).length).toBe(2);
    expect(TASKS.every((t) => typeof t.updatedAt === 'number')).toBe(true);
    expect(TASKS.some((t) => typeof t.completedAt === 'number')).toBe(true);
    expect(TASKS.some((t) => t.completedAt === null)).toBe(true);
    expect(TASKS.some((t) => typeof t.kind === 'string')).toBe(true);
    expect(TASKS.some((t) => typeof t.future === 'string')).toBe(true);
    expect(TASKS.some((t) => t.meta && typeof t.meta === 'object')).toBe(true);
    // the keys
    for (const key of ['hw.tasks', 'hw.tasksSeal', 'hw.tasksSealBroken', 'hw.sort', 'hw.particles', 'hw.particlesCount', 'hw.particlesMax', 'hw.autosaveAttachments', 'mp.classic',
      'mp.pendingDeletes', 'mp.protectedFiles', 'hw.mp_custom_themes_v1', 'hw.mp_active_theme_v1', 'noFirstVisit', 'lastLoadedVersion']) expect(SEED, key).toHaveProperty([key]);
    expect(SEED['hw.autosaveAttachments']).toBe('0');
    expect(SEED['mp.classic']).toBe('1');
    expect(Number(SEED['hw.tasksSealBroken'])).toBeLessThan(T0 - 24 * HOUR); // a marker more than 24 hours old
    expect(JSON.parse(SEED.lastLoadedVersion)).toEqual({ major: 1, minor: 1, ver: 1.1 });
    // two custom themes with unknown fields, the first the active one
    expect(THEMES).toHaveLength(2);
    expect(THEMES.every((t) => t.v2 && typeof t.v2 === 'object')).toBe(true);
    expect(SEED['hw.mp_active_theme_v1']).toBe(THEMES[0].id);
    // the five pending entries, relative to T0
    expect(PENDING.map((e) => e.id)).toEqual([ID.D, ID.P, ID.R, ID.S, ID.F]);
    expect(entryOf(ID.D).notBefore).toBeLessThan(T0);
    expect(entryOf(ID.P).notBefore).toBeLessThan(T0);
    expect(entryOf(ID.R).notBefore).toBeLessThan(T0);
    expect(entryOf(ID.S).notBefore).toBe(T0 + 10 * 60e3);
    expect(entryOf(ID.F).notBefore).toBe(T0 + 48 * HOUR);
    const refs = new Set(TASKS.flatMap((t) => [t.iconId, ...t.attachments.map((a) => a.id)]).filter(Boolean));
    expect(refs.has(ID.D)).toBe(false); // D: referenced by nothing
    expect(JSON.parse(SEED['mp.protectedFiles'])).toEqual([ID.P]); // P: protected
    expect(refs.has(ID.P)).toBe(false);
    expect(refs.has(ID.R)).toBe(true); // R: still referenced
    expect(refs.has(ID.S) || refs.has(ID.F)).toBe(false);
    // a record for every id: the references, the queue and the protected file
    const wanted = new Set([...refs, ...PENDING.map((e) => e.id), ...JSON.parse(SEED['mp.protectedFiles'])]);
    expect([...wanted].sort()).toEqual(FILE_IDS);
  });
});

// ============================================================================================================
// Every writer of 1.0 over the fixture
// ============================================================================================================

test.describe('classic 1.0 over 1.1-written data: each writer keeps every field, key and record', () => {
  guard();

  test('the load: it saves the same list, writes no lastLoadedVersion and fetches no notes', async ({ page, context }) => {
    const requests = [];
    const { old, reader, seedState } = await openSeeded({ page, context }, {
      before: (p) => p.on('request', (r) => { const path = new URL(r.url()).pathname; if (path.startsWith('/version-readmes/') || path === '/README.md') requests.push(path); }),
    });
    await expectBooted(old);
    const dialogs = watchDialogs(old);
    const log = await spyLog(old);
    // 1.0's saveLocal writes four keys, every one of them with the value that was already there
    expect([...new Set(log.map((w) => `${w.op} ${w.key}`))].sort()).toEqual(['setItem hw.autosaveAttachments', 'setItem hw.particles', 'setItem hw.sort', 'setItem hw.tasks']);
    expect(writesOf(log, 'hw.tasks').length).toBeGreaterThanOrEqual(1);
    for (const w of writesOf(log, 'hw.tasks')) expect(w.value).toBe(TASKS_TEXT);
    expect(writesOf(log, 'hw.sort').map((w) => w.value)).toEqual(Array(writesOf(log, 'hw.sort').length).fill('dueAsc'));
    expect(new Set(writesOf(log, 'hw.autosaveAttachments').map((w) => w.value))).toEqual(new Set(['0']));
    expect(new Set(writesOf(log, 'hw.particles').map((w) => w.value))).toEqual(new Set(['1']));
    expectStorage(seedState, await stateOf(reader), []); // nothing differs: the seal still matches the list 1.0 rewrote
    expect((await readLocal(reader, ['lastLoadedVersion'])).lastLoadedVersion).toBe(SEED.lastLoadedVersion); // 1.0 writes none; a stored 1.1 is newer than its 1
    expect(requests).toEqual([]);
    expect(dialogs).toEqual([]);
  });

  test('the edit through its dialog: only the title changes, updatedAt is not stamped and the seal is left stale on purpose', async ({ page, context }) => {
    const { old, reader, seedState } = await openSeeded({ page, context });
    await expectBooted(old);
    const mark = (await spyLog(old)).length;
    const title = 'Alpha, retitled in 1.0';
    await editIn10(old, ALPHA.id, { title });
    const edited = withTitle(TASKS, ALPHA.id, title);
    const writes = (await spyLog(old)).slice(mark);
    expect(writesOf(writes, 'hw.tasks').length).toBeGreaterThanOrEqual(1);
    for (const w of writesOf(writes, 'hw.tasks')) expect(w.value).toBe(edited); // the form's other fields are the list's own: 1.0 rewrites them as they were
    const after = await stateOf(reader);
    expectStorage(seedState, after, ['hw.tasks']);
    expect(changedKeys(seedState, after)).toEqual(['hw.tasks']);
    expect(after.local['hw.tasks']).toBe(edited);
    const stored = JSON.parse(after.local['hw.tasks']);
    expect(stored.find((t) => t.id === ALPHA.id).updatedAt).toBe(ALPHA.updatedAt); // 1.0 doesn't stamp
    expect(stored.find((t) => t.id === ALPHA.id).iconId).toBe(ID.ICON);
    expect(stored.find((t) => t.id === ALPHA.id).attachments).toEqual(ALPHA.attachments);
    expect(after.local['hw.tasksSeal']).toBe(SEED['hw.tasksSeal']); // stale: it is the seal of the list before the edit
    expect(after.local['hw.tasksSeal']).not.toBe(sealOf(edited));
  });

  test('visibilitychange to hidden saves the list', async ({ page, context }) => {
    const { old, reader, seedState } = await openSeeded({ page, context });
    await expectBooted(old);
    const mark = (await spyLog(old)).length;
    await hide(old);
    const writes = (await spyLog(old)).slice(mark);
    expect(writesOf(writes, 'hw.tasks').map((w) => w.value)).toEqual([TASKS_TEXT]);
    expectStorage(seedState, await stateOf(reader), []);
  });

  test('beforeunload saves the list (the event, and then the tab really closing)', async ({ page, context }) => {
    const { old, reader, seedState } = await openSeeded({ page, context });
    await expectBooted(old);
    const mark = (await spyLog(old)).length;
    await old.evaluate(() => window.dispatchEvent(new Event('beforeunload')));
    const writes = (await spyLog(old)).slice(mark);
    expect(writesOf(writes, 'hw.tasks').map((w) => w.value)).toEqual([TASKS_TEXT]);
    // the real close: the spy dies with the page, so the proof is the stored list: another page puts a sentinel there and the unload writes it back
    await reader.evaluate(() => localStorage.setItem('hw.tasks', '[]'));
    expect(await storedRaw(reader)).toBe('[]');
    await old.close({ runBeforeUnload: true });
    await expect.poll(() => storedRaw(reader)).toBe(TASKS_TEXT);
    expectStorage(seedState, await stateOf(reader), []);
  });

  test('the 20-minute tick on a fake clock: its render saves, exactly one hw.tasks write', async ({ page, context }) => {
    const { old, reader, seedState } = await openSeeded({ page, context });
    await expectBooted(old);
    const mark = (await spyLog(old)).length;
    await context.clock.fastForward('20:30');
    const writes = (await spyLog(old)).slice(mark);
    expect(writesOf(writes, 'hw.tasks').map((w) => w.value)).toEqual([TASKS_TEXT]);
    expectStorage(seedState, await stateOf(reader), []);
  });

  test('the theme writer: its theme import adds a theme and selects it, and a tile\'s cross deletes only that theme', async ({ page, context }) => {
    const { old, reader, seedState } = await openSeeded({ page, context });
    await expectBooted(old);
    const dialogs = answer(old, true); // the import's alert and the delete's confirm are accepted
    const imported = {
      version: 1, type: 'mp-theme', exportedAt: '2026-12-13T00:00:00.000Z',
      theme: { name: 'Imported in 1.0', vars: { '--bg': '#101010', '--text': '#f0f0f0', '--primary': '#c2185b', '--accent': '#00e676' }, particles: { h: 300, s: 0.7, l: 0.35, opacity: 0.28 } },
    };
    const mark = (await spyLog(old)).length;
    await old.evaluate(async (data) => {
      const file = new File([JSON.stringify(data)], 'theme.json', { type: 'application/json' });
      await handleThemeImport({ target: { files: [file], value: '' } });
    }, imported);
    expect(dialogs.filter((d) => /^Failed to/.test(d.message))).toEqual([]);
    expect(dialogs).toEqual([{ type: 'alert', message: 'Theme "Imported in 1.0" imported successfully!' }]);
    const writes = (await spyLog(old)).slice(mark);
    const afterImport = await stateOf(reader);
    expectStorage(seedState, afterImport, ['hw.mp_custom_themes_v1', 'hw.mp_active_theme_v1']);
    const stored = JSON.parse(afterImport.local['hw.mp_custom_themes_v1']);
    // 1.0 marks every loaded theme isPreset: false and writes that back; every unknown field survives
    expect(stored.slice(0, 2)).toEqual(THEMES.map((t) => ({ ...t, isPreset: false })));
    expect(stored).toHaveLength(3);
    // pinned (live1.0): the new theme has 1.0's own shape, with isPreset: false
    expect(stored[2]).toEqual({ id: expect.stringMatching(/^custom_\d+_[a-z0-9]+$/), name: 'Imported in 1.0', description: 'Imported theme', isPreset: false, vars: imported.theme.vars, particles: imported.theme.particles });
    expect(afterImport.local['hw.mp_active_theme_v1']).toBe(stored[2].id);
    expect(writesOf(writes, 'hw.mp_custom_themes_v1').map((w) => w.value)).toEqual([afterImport.local['hw.mp_custom_themes_v1']]);
    expect(writesOf(writes, 'hw.mp_active_theme_v1').map((w) => w.value)).toEqual([stored[2].id]);

    // the delete: the second custom theme's tile cross (its confirm accepted): only that theme leaves, the active theme is not rewritten
    const mark2 = (await spyLog(old)).length;
    await old.evaluate((id) => document.querySelector(`.theme-tile[data-theme-id="${id}"] .theme-tile-delete`).click(), THEMES[1].id);
    expect(dialogs[1]).toEqual({ type: 'confirm', message: 'Delete this custom theme?' });
    const afterDelete = await stateOf(reader);
    expect(JSON.parse(afterDelete.local['hw.mp_custom_themes_v1'])).toEqual([{ ...THEMES[0], isPreset: false }, stored[2]]);
    expect(changedKeys(afterImport, afterDelete)).toEqual(['hw.mp_custom_themes_v1']);
    const writes2 = (await spyLog(old)).slice(mark2);
    expect(writesOf(writes2, 'hw.mp_custom_themes_v1')).toHaveLength(1);
    expect(writesOf(writes2, 'hw.mp_active_theme_v1')).toEqual([]);
  });

  test('the particle count: its change event writes hw.particlesCount "777", and Reset writes "3500"; Max and mp.classic are untouched', async ({ page, context }) => {
    const { old, reader, seedState } = await openSeeded({ page, context });
    await expectBooted(old);
    const mark = (await spyLog(old)).length;
    await old.evaluate(() => {
      const el = document.getElementById('particleCount');
      el.value = '777';
      el.dispatchEvent(new Event('change'));
    });
    const afterCount = await stateOf(reader);
    expect(writesOf((await spyLog(old)).slice(mark), 'hw.particlesCount').map((w) => w.value)).toEqual(['777']);
    expect(afterCount.local['hw.particlesCount']).toBe('777');
    expectStorage(seedState, afterCount, ['hw.particlesCount']);

    const mark2 = (await spyLog(old)).length;
    await old.evaluate(() => document.getElementById('particle-reset').click());
    const afterReset = await stateOf(reader);
    expect(writesOf((await spyLog(old)).slice(mark2), 'hw.particlesCount').map((w) => w.value)).toEqual(['3500']);
    expect(afterReset.local['hw.particlesCount']).toBe('3500');
    expectStorage(seedState, afterReset, ['hw.particlesCount']);
    expect(afterReset.local['hw.particlesMax']).toBe(SEED['hw.particlesMax']);
    expect(afterReset.local['mp.classic']).toBe('1');
  });
});

// ============================================================================================================
// The round trip with classic 1.1
// ============================================================================================================

test.describe('classic 1.0 and classic 1.1 over one storage: the round trip', () => {
  guard();

  test('(a) live: 1.1 loads first and deletes only D; 1.0 edits a title; Keep reseals and writes the marker; the tick that follows deletes nothing', async ({ page, context }) => {
    await context.clock.install({ time: T0 });
    await noWebGL(page);
    await seed(page, { local: FX.local, files: FX.files });
    const seedState = await stateOf(page);
    await page.goto(CLASSIC_URL);
    await waitForLoaded(page);
    await expect(page.locator('.todo-item')).toHaveCount(TASKS.length);

    // 1.1's load-time processor: D (due, referenced by nothing) goes with its entry; P (protected) and R (referenced) are due but their
    // records stay and the processor is done with their entries; S and F are not due: their records and entries stay
    await expect.poll(async () => (await readFiles(page)).map((f) => f.id)).not.toContain(ID.D);
    const afterLoad = await stateOf(page);
    expect(afterLoad.files.map((f) => f.id)).toEqual(FILE_IDS.filter((id) => id !== ID.D));
    expect(JSON.parse(afterLoad.local['mp.pendingDeletes'])).toEqual([entryOf(ID.S), entryOf(ID.F)]);
    expect(changedKeys(seedState, afterLoad)).toEqual(['file:' + ID.D, 'mp.pendingDeletes']);

    const dialogs = watchDialogs(page);
    await countQuestions(page);
    const old = await openLive1(context);
    await expectBooted(old);
    expect(await storedRaw(page)).toBe(TASKS_TEXT); // 1.0's own load wrote the same text: nothing for 1.1 to say
    const title = 'Alpha, retitled in 1.0 (live)';
    await editIn10(old, ALPHA.id, { title });
    const oldsList = withTitle(TASKS, ALPHA.id, title);

    // 1.1 sees a list whose seal doesn't match, and asks once, in its own dialog
    await expectQuestion(page);
    await answerQuestion(page, false); // "Keep the other tab's list"
    expect(await questionsAsked(page)).toBe(1);
    expect(dialogs).toEqual([]); // no browser dialog
    await expect(page.locator('#notice')).toContainText(SEAL_BROKEN_NOTICE);
    await expect.poll(() => storedRaw(page)).toBe(oldsList);
    await expect.poll(() => storedRaw(page, 'hw.tasksSeal')).toBe(sealOf(oldsList));
    await expect(page.locator('.todo-item')).toHaveCount(TASKS.length); // every task shows
    await expect(page.locator('.todo-item .title').filter({ hasText: title })).toHaveCount(1);
    // Keep that reseals writes the marker (v1.1.4, B33): a time newer than the seed's
    const marker = Number(await storedRaw(page, 'hw.tasksSealBroken'));
    expect(marker).toBeGreaterThan(Number(SEED['hw.tasksSealBroken']));
    expect(marker).toBeGreaterThanOrEqual(T0);
    // no field, key or record is lost: what differs from the seed is the list, its seal, the marker, the queue and D
    const afterKeep = await stateOf(page);
    expect(changedKeys(seedState, afterKeep)).toEqual(['file:' + ID.D, 'hw.tasks', 'hw.tasksSeal', 'hw.tasksSealBroken', 'mp.pendingDeletes']);
    expect(JSON.parse(afterKeep.local['hw.tasks'])).toEqual(TASKS.map((t) => (t.id === ALPHA.id ? { ...t, title } : t))); // every field of every task

    // the 1.0 page is closed before the clock moves (its own tick would write on the shared clock); 1.1's tick then deletes nothing,
    // though S is due by then: the 24-hour hold after the marker (R6)
    await old.close();
    await page.evaluate(() => {
      window.__runs = [];
      const run = processDueDeletes; // periodicTasks calls it by name
      processDueDeletes = () => { const p = run(); window.__runs.push(p); return p; };
    });
    await context.clock.fastForward('20:30');
    await expect.poll(() => page.evaluate(() => window.__runs.length)).toBeGreaterThanOrEqual(1); // the tick asked the processor
    await page.evaluate(() => Promise.all(window.__runs));
    const afterTick = await stateOf(page);
    expect(afterTick.files.map((f) => f.id)).toContain(ID.S);
    expect(afterTick.files).toEqual(afterKeep.files);
    expect(afterTick.local['mp.pendingDeletes']).toBe(afterKeep.local['mp.pendingDeletes']);
    expect(afterTick.local['hw.tasksSealBroken']).toBe(String(marker));
    expect(await questionsAsked(page)).toBe(1);
  });

  test('(b) reload: 1.0 edits and closes; the 1.1 load asks nothing, shows the notice, writes the marker, reseals and deletes nothing for 24 hours', async ({ page, context }) => {
    await context.clock.install({ time: T0 });
    await seed(page, { local: FX.local, files: FX.files });
    const seedState = await stateOf(page);
    const old = await openLive1(context);
    await expectBooted(old);
    const title = 'Alpha, retitled in 1.0 (reload)';
    await editIn10(old, ALPHA.id, { title });
    await old.close({ runBeforeUnload: true });
    const oldsList = withTitle(TASKS, ALPHA.id, title);
    await expect.poll(() => storedRaw(page)).toBe(oldsList);
    expect(await storedRaw(page, 'hw.tasksSeal')).toBe(SEED['hw.tasksSeal']); // stale, as 1.0 leaves it

    // a 1.1 load: the question's dialog must never open, so an observer of its `open` attribute is there from the first script on
    await noWebGL(page);
    await page.addInitScript(() => {
      window.__putBackOpened = false;
      new MutationObserver(() => { if (document.getElementById('putBackDialog')?.hasAttribute('open')) window.__putBackOpened = true; })
        .observe(document, { subtree: true, attributes: true, attributeFilter: ['open'] });
    });
    const dialogs = watchDialogs(page);
    await page.goto(CLASSIC_URL);
    await waitForLoaded(page);
    await countQuestions(page);
    await expect(page.locator('#notice')).toContainText(SEAL_BROKEN_NOTICE);
    await expect(page.locator('.todo-item')).toHaveCount(TASKS.length);
    await page.evaluate(() => processDueDeletes()); // the load's own run, or one of this test's: either must delete nothing
    expect(await page.evaluate(() => window.__putBackOpened)).toBe(false);
    expect(await questionsAsked(page)).toBe(0);
    await expect(putBackDialog(page)).toBeHidden();
    expect(dialogs).toEqual([]);
    const marker = Number(await storedRaw(page, 'hw.tasksSealBroken'));
    expect(marker).toBeGreaterThan(Number(SEED['hw.tasksSealBroken']));
    expect(marker).toBeGreaterThanOrEqual(T0);
    expect(await storedRaw(page)).toBe(oldsList); // it reseals to 1.0's string and never rewrites the list
    expect(await storedRaw(page, 'hw.tasksSeal')).toBe(sealOf(oldsList));
    const afterLoad = await stateOf(page);
    expect(changedKeys(seedState, afterLoad)).toEqual(['hw.tasks', 'hw.tasksSeal', 'hw.tasksSealBroken']); // no field, key or record lost; D stays with its record and entry
    expect(afterLoad.files).toEqual(seedState.files);
    expect(JSON.parse(afterLoad.local['hw.tasks'])).toEqual(TASKS.map((t) => (t.id === ALPHA.id ? { ...t, title } : t)));

    // the tick deletes nothing either
    await context.clock.fastForward('20:30');
    await page.evaluate(() => processDueDeletes());
    const afterTick = await stateOf(page);
    expect(afterTick.files).toEqual(seedState.files);
    expect(afterTick.local['mp.pendingDeletes']).toBe(seedState.local['mp.pendingDeletes']);

    // 24 hours and a minute after the marker: the next load deletes exactly D and S (records and entries). F is not due and stays; P
    // (protected) and R (referenced) are due, so their records stay; the processor is done with their entries too (as in (a))
    await context.clock.setSystemTime(marker + 24 * HOUR + 60e3);
    await page.reload();
    await waitForLoaded(page);
    await expect.poll(async () => (await readFiles(page)).map((f) => f.id)).toEqual(FILE_IDS.filter((id) => id !== ID.D && id !== ID.S));
    await expect.poll(async () => JSON.parse(await storedRaw(page, 'mp.pendingDeletes'))).toEqual([entryOf(ID.F)]);
    expect(await storedRaw(page, 'hw.tasksSealBroken')).toBe(String(marker)); // the load leaves the marker as it is
    await expect(page.locator('.todo-item')).toHaveCount(TASKS.length);
  });
});

// ============================================================================================================
// Pins of what 1.0 does differently from 1.1
// ============================================================================================================

/** The fixture's storage with another list under hw.tasks, sealed (the seed for a pin). */
const seedWith = (list, extra = {}) => ({ ...FX.local, ...sealedLocal(list), ...extra });

test.describe('pins: what 1.0 does differently from 1.1, which a rollback to the Oracle host brings back', () => {
  guard();

  test('B8: a Delete removes the file record at once, ignoring mp.pendingDeletes and mp.protectedFiles (1.1 queues it for 24 hours)', async ({ page, context }) => {
    const protectedToo = JSON.stringify([ID.P, ID.R]); // R is referenced by Delta only, and now protected as well
    const { old, reader, seedState } = await openSeeded({ page, context }, { local: { ...FX.local, 'mp.protectedFiles': protectedToo } });
    await expectBooted(old);
    answer(old, true); // 'Delete this task?'
    await old.evaluate((id) => document.querySelector(`.todo-item[data-id="${id}"] .delete-btn`).click(), DELTA.id);
    await expect.poll(async () => (await readFiles(reader)).map((f) => f.id)).not.toContain(ID.R);
    const after = await stateOf(reader);
    expect(JSON.parse(after.local['hw.tasks']).map((t) => t.id)).toEqual(TASKS.filter((t) => t.id !== DELTA.id).map((t) => t.id));
    expect(after.local['mp.pendingDeletes']).toBe(seedState.local['mp.pendingDeletes']); // nothing was queued
    expect(after.files.map((f) => f.id)).toEqual(FILE_IDS.filter((id) => id !== ID.R)); // only the record that nothing used any more
    expect(changedKeys(seedState, after)).toEqual(['file:' + ID.R, 'hw.tasks']);
  });

  test('live1.0: an attachment with neither an id nor a dataURL is dropped from every item at 1.0\'s load (1.1 drops it only from an item it writes)', async ({ page, context }) => {
    const orphan = (name) => ({ name, type: 'text/plain' });
    const list = [
      { ...ALPHA, attachments: [orphan('orphan-a.txt'), ...ALPHA.attachments] },
      { ...EPSILON, attachments: [orphan('orphan-e.txt')] },
    ];
    const { old, reader } = await openSeeded({ page, context }, { local: seedWith(list) });
    await expectBooted(old, { cards: 2 });
    const stored = JSON.parse(await storedRaw(reader));
    expect(stored.map((t) => t.attachments)).toEqual([ALPHA.attachments, []]); // the orphan entries are gone from both items, the real ones stay
  });

  test('live1.0: an item with an iconId and a leftover iconDataURL gets a new record, which replaces its iconId', async ({ page, context }) => {
    const leftover = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAADklEQVR4nGP4z8AAQv8BD/kD/YURmXYAAAAASUVORK5CYII=';
    const list = [{ ...ALPHA, iconDataURL: leftover, iconName: 'leftover.png', iconType: 'image/png' }];
    const { old, reader, seedState } = await openSeeded({ page, context }, { local: seedWith(list) });
    await expectBooted(old, { cards: 1 });
    const [stored] = JSON.parse(await storedRaw(reader));
    expect(stored.iconId).not.toBe(ID.ICON); // the iconId that 1.1 had written is replaced
    expect(stored.iconId).toMatch(/^f_[a-z0-9]+$/);
    expect('iconDataURL' in stored || 'iconName' in stored || 'iconType' in stored).toBe(false);
    const after = await stateOf(reader);
    const added = after.files.filter((f) => !seedState.files.some((s) => s.id === f.id));
    expect(added.map((f) => [f.id, f.name, f.type])).toEqual([[stored.iconId, 'leftover.png', 'image/png']]);
    expect(after.files.some((f) => f.id === ID.ICON)).toBe(true); // the old record is not deleted by 1.0 either
  });

  test('live1.0: an unreadable hw.tasks (seeded as `{`) becomes [] at 1.0\'s first load (1.1 refuses to write it)', async ({ page, context }) => {
    const { old, reader } = await openSeeded({ page, context }, { local: { ...FX.local, 'hw.tasks': '{' } });
    await expectBooted(old, { cards: 0 });
    expect(await storedRaw(reader)).toBe('[]');
    expect(await storedRaw(reader, 'hw.tasksSeal')).toBe(SEED['hw.tasksSeal']); // left behind, and no longer the seal of the list
    expect(await storedRaw(reader, 'hw.sort')).toBe('manual'); // the failed read also skips 1.0's read of the sort, so its save writes the default
  });

  test('live1.0: 1.0\'s Save stores a #6D28D9 color as #6d28d9', async ({ page, context }) => {
    const list = TASKS.map((t) => (t.id === ALPHA.id ? { ...t, color: '#6D28D9' } : t));
    const { old, reader } = await openSeeded({ page, context }, { local: seedWith(list) });
    await expectBooted(old);
    expect(JSON.parse(await storedRaw(reader)).find((t) => t.id === ALPHA.id).color).toBe('#6D28D9'); // the load keeps it as typed
    await editIn10(old, ALPHA.id); // Save with the form as it opened
    expect(JSON.parse(await storedRaw(reader)).find((t) => t.id === ALPHA.id).color).toBe('#6d28d9');
    expect(JSON.parse(await storedRaw(reader)).find((t) => t.id === BETA.id).color).toBe(BETA.color); // the other items are not touched
  });

  test('B1: the theme editor\'s Save writes nothing (#theme-editor is parsed away, so it alerts that it could not read the editor)', async ({ page, context }) => {
    const { old, reader, seedState } = await openSeeded({ page, context });
    await expectBooted(old);
    const dialogs = answer(old, true);
    const mark = (await spyLog(old)).length;
    await old.evaluate(() => saveCurrentThemeFromEditor());
    expect(dialogs).toEqual([{ type: 'alert', message: 'Failed to read theme data from editor.' }]);
    const writes = (await spyLog(old)).slice(mark);
    expect(writes.filter((w) => w.key && w.key.startsWith('hw.mp_'))).toEqual([]);
    expectStorage(seedState, await stateOf(reader), []);
  });
});

// The two crash pins: 1.0 does not start. Its async start-up throws, so there is no render and no particle scene, and the page error
// is what the guard is told to expect (these are live1.0's own errors, not ours).
test.describe('pins: a 1.0 that does not start (live1.0)', () => {
  guard({
    allow: [
      { match: /Cannot read properties of null/, reason: 'live1.0: a null entry (in hw.tasks or in an attachments list) throws in 1.0\'s loadLocal, so its start-up promise rejects' },
      { match: /saveLocal failed/, reason: 'live1.0: with a null attachment in memory, every saveLocal throws inside its own try and logs this error' },
    ],
  });

  /** Open 1.0 with `list` under hw.tasks and collect its page errors; it never boots, so no boot signs are waited for. */
  async function openCrashing({ page, context }, list) {
    const errors = [];
    const opened = await openSeeded({ page, context }, {
      local: seedWith(list), boot: false, before: (p) => p.on('pageerror', (e) => errors.push(e.message)),
    });
    await expect.poll(() => errors.length).toBeGreaterThan(0);
    expect(errors[0]).toMatch(/Cannot read properties of null/);
    return { ...opened, errors };
  }

  const notBooted = async (old) => {
    expect(await old.evaluate(() => ({ rendered: document.getElementById('progressBar').style.width !== '', scene: typeof particles !== 'undefined' && !!particles }))).toEqual({ rendered: false, scene: false });
    await expect(old.locator('.todo-item')).toHaveCount(0);
  };

  test('live1.0: a null task entry crashes 1.0\'s load: no render, no scene, nothing written', async ({ page, context }) => {
    const { old, reader, seedState } = await openCrashing({ page, context }, [null, EPSILON]);
    await notBooted(old);
    expect(await spyLog(old)).toEqual([]); // the load throws before its save
    expectStorage(seedState, await stateOf(reader), []);
  });

  test('live1.0: a null attachment stops 1.0\'s start (no render) and its saves write nothing', async ({ page, context }) => {
    const { old, reader, seedState, errors } = await openCrashing({ page, context }, [{ ...EPSILON, attachments: [null] }]);
    await notBooted(old);
    // its saves are still wired (visibilitychange, beforeunload, the tick): the first two throw inside saveLocal's own try and log it,
    // the tick's render() throws on the null attachment before it reaches its save (a rejected promise: one more page error)
    const logged = [];
    old.on('console', (m) => { if (m.type() === 'error' && /saveLocal failed/.test(m.text())) logged.push(m.text()); });
    await hide(old);
    await old.evaluate(() => window.dispatchEvent(new Event('beforeunload')));
    await expect.poll(() => logged.length).toBe(2);
    const before = errors.length;
    await context.clock.fastForward('20:30');
    await expect.poll(() => errors.length).toBeGreaterThan(before);
    expect(errors.at(-1)).toMatch(/Cannot read properties of null/);
    expect(await spyLog(old)).toEqual([]);
    expectStorage(seedState, await stateOf(reader), []);
  });
});
