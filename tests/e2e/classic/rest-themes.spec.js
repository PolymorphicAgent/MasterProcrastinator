// v1.1.2, brief item 7 (roadmap §4.7, frozen behaviour): classic's theme saves are read-modify-write. Save, delete and import
// re-read hw.mp_custom_themes_v1 at the moment of the write and patch by id; an overwrite merges `vars` and keeps every other field
// (v2's `shadow` and `v2` survive); an id that is gone from the fresh list is saved as a new theme; untouched entries stay value for
// value (never classic's in-memory isPreset); nothing is pushed in memory before the write succeeded and no success alert follows
// a failed write; the active theme key is written only when it changes and never for a custom id the stored list no longer has.
//
// Save and Import are unreachable in the page until B1's fix (v1.1.4: the editor's form is nested in the settings form and dropped
// by the parser), so these tests call their read-modify-write cores through page.evaluate: commitThemeSave(edited, targetId),
// commitThemeImport(theme) and handleThemeImport(event). The tile's delete and the tile click are reachable and are driven by their
// events. A tab is held stale on purpose (store-support.js holdStale: its `storage` events stop), so that its in-memory themes are
// old while its localStorage is current; before it acts the test waits in it, with no swallowed timeout, until its localStorage holds
// the other tab's write.
//
// Not here: the unreadable key's refusals and the skipped entries (sync-notices.spec.js), a theme that arrives by a `storage` event
// (sync-storage-events.spec.js), the merge as a pure function (tests/unit/store-raw-themes.test.js).

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { answer, bootA, openClassic, seedSealed, spiedWrites, spyWrites, storedRaw, task, waitForLoaded } from './store-support.js';

guard();

const KEY = 'hw.mp_custom_themes_v1';
const ACTIVE = 'hw.mp_active_theme_v1';
const VARS = (bg) => ({ '--bg': bg, '--text': '#f0f0f0', '--surface': '#202020', '--surface-2': '#181818', '--primary': '#aa00aa', '--accent': '#00aaaa' });
const PARTICLES = { h: 200, s: 1, l: 0.5, opacity: 0.4 };
const theme = (id, name, bg = '#101010', extra = {}) => ({ id, name, description: 'Custom theme', vars: VARS(bg), particles: PARTICLES, ...extra });
const LIST = () => [task('t_th1', 'Alpha')];

const stored = async (page) => JSON.parse(await storedRaw(page, KEY));
const names = (page) => page.evaluate(() => state.themeSystem.customThemes.map((t) => t.name));
const tileNames = (page) => page.locator('#theme-presets .theme-tile .theme-tile-name').evaluateAll((els) => els.map((e) => e.firstChild.textContent));
const edited = (name, bg = '#222222') => ({ name, vars: VARS(bg), particles: { h: 10, s: 0.5, l: 0.5, opacity: 0.2 } });

/** Wait in `page` until its localStorage holds the themes key with `text` in it. */
const untilThemes = (page, text) => page.waitForFunction(([k, t]) => (localStorage.getItem(k) || '').includes(t), [KEY, text]);

async function bootThemes(page, themes, { local = {} } = {}) {
  await bootA(page, LIST(), { local: { [KEY]: themes, ...local } });
}

test.describe('Save (the core of the editor\'s handler)', () => {
  test('an overwrite merges vars and keeps v2\'s fields; the edited particles replace the stored ones; isPreset is never added; the other entries stay as read', async ({ page }) => {
    const v2 = theme('custom_v2', 'Has v2', '#303030', { shadow: { blur: 4, color: '#000000' }, v2: { rail: 'x' }, vars: { ...VARS('#303030'), '--v2-only': '#123456' }, particles: { h: 1, s: 1, l: 1, opacity: 1, extra: 'old' } });
    const other = theme('custom_other', 'Other', '#404040'); // saved by an old build: no isPreset in it either way
    const withPreset = { ...theme('custom_old1', 'Saved by 1.0', '#505050'), isPreset: false }; // 1.0 stored isPreset: false
    const list = [null, v2, 5, other, { name: 'no id' }, withPreset];
    await bootThemes(page, list);
    const dialogs = answer(page, true);

    const id = await page.evaluate((e) => commitThemeSave(e, 'custom_v2'), edited('Has v2 renamed', '#999999'));
    expect(id).toBe('custom_v2');
    const out = await stored(page);
    expect(out).toHaveLength(6);
    expect(out[0]).toBeNull(); // entries that aren't themes stay in place
    expect(out[2]).toBe(5);
    expect(out[4]).toEqual({ name: 'no id' });
    expect(out[3]).toEqual(other); // value for value: no isPreset added
    expect('isPreset' in out[3]).toBe(false);
    expect(out[5]).toEqual(withPreset);
    expect(out[1]).toEqual({
      ...v2, name: 'Has v2 renamed',
      vars: { ...v2.vars, ...VARS('#999999') }, // merged key by key: '--v2-only' survives
      particles: { h: 10, s: 0.5, l: 0.5, opacity: 0.2 }, // replaced, not merged: 'extra' is gone
    });
    expect(out[1].shadow).toEqual({ blur: 4, color: '#000000' });
    expect(out[1].v2).toEqual({ rail: 'x' });
    expect('isPreset' in out[1]).toBe(false);
    expect(dialogs).toHaveLength(0); // the core asks nothing
    await expect.poll(() => names(page)).toEqual(['Has v2 renamed', 'Other', 'Saved by 1.0']); // memory is refreshed from the written list
  });

  test('Create appends a new theme in the shape classic always stored, with a new id; the others are untouched', async ({ page }) => {
    const first = theme('custom_first', 'First');
    await bootThemes(page, [first]);
    const id = await page.evaluate((e) => commitThemeSave(e, null), edited('Brand new'));
    expect(id).toMatch(/^custom_\d+_[a-z0-9]+$/);
    const out = await stored(page);
    expect(out[0]).toEqual(first);
    expect(out[1]).toEqual({ id, name: 'Brand new', vars: VARS('#222222'), particles: { h: 10, s: 0.5, l: 0.5, opacity: 0.2 }, isPreset: false, description: 'Custom theme' });
    expect(Object.keys(out[1])).toEqual(['id', 'name', 'vars', 'particles', 'isPreset', 'description']);
  });

  test('a stale tab\'s save patches the stored list: the theme another tab added stays, and the tab\'s tiles then show both', async ({ page, context }) => {
    await bootThemes(page, [theme('custom_t1', 'T1')]);
    const b = await openClassic(context, { stale: true });
    await page.evaluate((e) => commitThemeSave(e, null), edited('From A'));
    await untilThemes(b, 'From A');
    expect(await names(b)).toEqual(['T1']); // B is stale

    await b.evaluate((e) => commitThemeSave(e, 'custom_t1'), edited('T1 from B'));
    expect((await stored(b)).map((t) => t.name)).toEqual(['T1 from B', 'From A']); // A's theme was not lost
    expect(await names(b)).toEqual(['T1 from B', 'From A']); // memory is the written list
    await expect.poll(() => names(page)).toEqual(['T1 from B', 'From A']); // and A hears about it
    expect(await tileNames(page)).toEqual(expect.arrayContaining(['T1 from B', 'From A']));
  });

  test('an overwrite whose target another tab deleted is saved as a new theme with a new id; nothing else is lost', async ({ page, context }) => {
    await bootThemes(page, [theme('custom_t1', 'T1'), theme('custom_t2', 'T2')]);
    const b = await openClassic(context, { stale: true });
    answer(page, true);
    await page.evaluate(() => deleteCustomTheme('custom_t1'));
    await expect.poll(async () => (await stored(page)).map((t) => t.id)).toEqual(['custom_t2']);
    await b.waitForFunction(([k]) => !localStorage.getItem(k).includes('custom_t1'), [KEY]);
    expect(await names(b)).toEqual(['T1', 'T2']); // B still has T1

    const id = await b.evaluate((e) => commitThemeSave(e, 'custom_t1'), edited('T1 edited in B'));
    expect(id).not.toBe('custom_t1');
    const out = await stored(b);
    expect(out.map((t) => t.name)).toEqual(['T2', 'T1 edited in B']);
    expect(out[1].id).toBe(id);
    expect(out[1].isPreset).toBe(false);
  });

  test('nothing in memory changes before the write succeeds, and a failed write alerts, returns null and leaves the in-memory list as it was', async ({ page }) => {
    await bootThemes(page, [theme('custom_t1', 'T1')]);
    const dialogs = answer(page, true);
    const before = await storedRaw(page, KEY);
    await page.evaluate((key) => {
      const real = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        if (k === key) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        return real.call(this, k, v);
      };
    }, KEY);

    const id = await page.evaluate((e) => commitThemeSave(e, 'custom_t1'), edited('T1 renamed'));
    expect(id).toBeNull();
    expect(dialogs.map((d) => d.message)).toEqual(["Couldn't save the theme: browser storage is full."]);
    expect(await names(page)).toEqual(['T1']); // the in-memory list is as it was
    expect(await storedRaw(page, KEY)).toBe(before);
    // Changes on purpose in v1.1.2 (R1): the alert above closed less than 250 ms ago, so this commit waits out the settle and its
    // result comes through `done` (commitThemeSave returns undefined while it waits)
    const created = await page.evaluate((e) => new Promise((resolve) => commitThemeSave(e, null, resolve)), edited('New one'));
    expect(created).toBeNull();
    expect(await names(page)).toEqual(['T1']); // nothing was pushed
    expect(dialogs).toHaveLength(2);
  });

  test('theme saves need neither the task list nor the seal: with an unreadable hw.tasks a theme still saves', async ({ page }) => {
    await seedSealed(page, LIST(), { local: { [KEY]: [theme('custom_t1', 'T1')], 'hw.tasks': '[{"id":"t_cut","ti', 'hw.tasksSeal': '1:00000000' } });
    await page.goto(CLASSIC_URL);
    await waitForLoaded(page);
    await expect(page.locator('#notice')).toContainText("couldn't be read");
    const id = await page.evaluate((e) => commitThemeSave(e, 'custom_t1'), edited('Still works'));
    expect(id).toBe('custom_t1');
    expect((await stored(page)).map((t) => t.name)).toEqual(['Still works']);
    expect(await storedRaw(page, 'hw.tasks')).toBe('[{"id":"t_cut","ti'); // and the tasks are untouched
  });
});

test.describe('delete (the tile\'s cross)', () => {
  test('a stale tab\'s delete removes only its theme from the fresh list: another tab\'s new theme stays', async ({ page, context }) => {
    await bootThemes(page, [theme('custom_t1', 'T1'), theme('custom_t2', 'T2')]);
    const b = await openClassic(context, { stale: true });
    await page.evaluate((e) => commitThemeSave(e, null), edited('T3 from A'));
    await untilThemes(b, 'T3 from A');
    expect(await names(b)).toEqual(['T1', 'T2']);

    await b.locator('#settingsBtn').click(); // the tiles are in Settings: a real click needs them open
    answer(b, true);
    await b.locator('#theme-presets .theme-tile', { hasText: 'T1' }).locator('.theme-tile-delete').click();
    await expect.poll(async () => (await stored(b)).map((t) => t.name)).toEqual(['T2', 'T3 from A']);
    expect(await names(b)).toEqual(['T2', 'T3 from A']);
  });
});

test.describe('Import (handleThemeImport)', () => {
  const importFile = (page, themeData) => page.evaluate(async (data) => {
    const file = new File([JSON.stringify({ version: 1, type: 'mp-theme', theme: data })], 'theme.json', { type: 'application/json' });
    await handleThemeImport({ target: { files: [file], value: 'x' } });
  }, themeData);

  test('a stale tab\'s import appends to the fresh list; the imported theme becomes the active one; one success alert', async ({ page, context }) => {
    await bootThemes(page, [theme('custom_t1', 'T1')]);
    const b = await openClassic(context, { stale: true });
    await page.evaluate((e) => commitThemeSave(e, null), edited('T2 from A'));
    await untilThemes(b, 'T2 from A');
    const dialogs = answer(b, true);

    await importFile(b, { name: 'Imported', vars: VARS('#abcdef'), particles: PARTICLES });
    const out = await stored(b);
    expect(out.map((t) => t.name)).toEqual(['T1', 'T2 from A', 'Imported']);
    const imported = out[2];
    expect(imported).toEqual({ id: imported.id, name: 'Imported', description: 'Imported theme', isPreset: false, vars: VARS('#abcdef'), particles: PARTICLES });
    expect(await storedRaw(b, ACTIVE)).toBe(imported.id);
    expect(dialogs.map((d) => d.message)).toEqual(['Theme "Imported" imported successfully!']);
    expect(await names(b)).toEqual(['T1', 'T2 from A', 'Imported']);
  });

  test('a failed write: one "storage is full" alert, no success alert, no theme in memory, the active theme key not written', async ({ page }) => {
    await bootThemes(page, [theme('custom_t1', 'T1')]);
    const dialogs = answer(page, true);
    const before = await storedRaw(page, KEY);
    await page.evaluate((key) => {
      const real = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        if (k === key) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        return real.call(this, k, v);
      };
    }, KEY);
    await importFile(page, { name: 'Never saved', vars: VARS('#abcdef'), particles: PARTICLES });
    expect(dialogs.map((d) => d.message)).toEqual(["Couldn't save the theme: browser storage is full."]);
    expect(await names(page)).toEqual(['T1']);
    expect(await storedRaw(page, KEY)).toBe(before);
    expect(await storedRaw(page, ACTIVE)).toBeUndefined();
  });

  test('an unreadable themes key: the export question and nothing else (no selection, no success alert), the stored text untouched', async ({ page }) => {
    await seedSealed(page, LIST(), { local: { [KEY]: '{"not":"a list"}' } });
    await page.goto(CLASSIC_URL);
    await waitForLoaded(page);
    const dialogs = answer(page, false); // No to the export question
    await importFile(page, { name: 'Refused', vars: VARS('#abcdef'), particles: PARTICLES });
    expect(dialogs.map((d) => d.message)).toEqual(["Your saved custom themes couldn't be read, so this change wasn't saved. Export the raw data?"]);
    expect(await storedRaw(page, KEY)).toBe('{"not":"a list"}');
    expect(await storedRaw(page, ACTIVE)).toBeUndefined();
  });
});

test.describe('the active theme key (a scalar: last writer wins)', () => {
  const bgOf = (page) => page.evaluate(() => document.documentElement.style.getPropertyValue('--bg'));
  const tile = (page, id) => page.locator(`#theme-presets .theme-tile[data-theme-id="${id}"]`);

  test('it is written only when it changes: the active theme\'s own tile writes nothing, another one writes once', async ({ page }) => {
    await bootThemes(page, [theme('custom_t1', 'T1', '#123456')], { local: { [ACTIVE]: 'soft-light' } });
    await spyWrites(page);
    await page.locator('#settingsBtn').click(); // the tiles are in Settings: a real click needs them open
    await tile(page, 'soft-light').click(); // already active
    expect(await spiedWrites(page)).toEqual([]);
    await tile(page, 'custom_t1').click();
    expect(await spiedWrites(page)).toEqual([ACTIVE]);
    expect(await storedRaw(page, ACTIVE)).toBe('custom_t1');
    expect(await bgOf(page)).toBe('#123456');
    await tile(page, 'custom_t1').click();
    expect(await spiedWrites(page)).toEqual([ACTIVE]); // no second write
  });

  test('a custom theme that the stored list no longer has is never written as the active theme: Midnight shows, the tiles are refreshed', async ({ page, context }) => {
    await bootThemes(page, [theme('custom_t1', 'T1', '#123456'), theme('custom_t2', 'T2', '#654321')], { local: { [ACTIVE]: 'soft-light' } });
    const b = await openClassic(context, { stale: true });
    await b.locator('#settingsBtn').click(); // B's Settings are open, so its stale tile can be clicked for real
    answer(page, true);
    await page.evaluate(() => deleteCustomTheme('custom_t1')); // A deletes T1; B still has its tile
    await b.waitForFunction(([k]) => !localStorage.getItem(k).includes('custom_t1'), [KEY]);
    await expect(tile(b, 'custom_t1')).toHaveCount(1);
    await spyWrites(b);

    await tile(b, 'custom_t1').click(); // the stale tile
    expect(await spiedWrites(b)).toEqual([]); // nothing was written
    expect(await storedRaw(b, ACTIVE)).toBe('soft-light');
    const midnight = await b.evaluate(() => PRESET_THEMES.find((t) => t.id === 'midnight').vars['--bg']);
    expect(await bgOf(b)).toBe(midnight);
    await expect(tile(b, 'custom_t1')).toHaveCount(0); // the tiles come from the stored list again
    await expect(tile(b, 'custom_t2')).toHaveCount(1);
  });

  test('a load writes no active theme, even for an id that no theme has (§4.7: Midnight shows, the key stays)', async ({ page, context }) => {
    const writes = [];
    await context.exposeBinding('__themeSpy', (_source, op, key) => { writes.push(`${op} ${key}`); });
    await context.addInitScript(() => {
      for (const name of ['setItem', 'removeItem', 'clear']) {
        const original = Storage.prototype[name];
        Storage.prototype[name] = function (...args) {
          try { window.__themeSpy(name, name === 'clear' ? '' : String(args[0])); } catch (e) { /* the page must not notice the spy */ }
          return original.apply(this, args);
        };
      }
    });
    await seedSealed(page, LIST(), { local: { [ACTIVE]: 'custom_nobody_has_this', [KEY]: [theme('custom_t1', 'T1')] } });
    writes.length = 0; // the seed's own writes
    await page.goto(CLASSIC_URL);
    await waitForLoaded(page);
    expect(writes.filter((w) => w.includes('mp_'))).toEqual([]);
    expect(await storedRaw(page, ACTIVE)).toBe('custom_nobody_has_this');
    const midnight = await page.evaluate(() => PRESET_THEMES.find((t) => t.id === 'midnight').vars['--bg']);
    expect(await bgOf(page)).toBe(midnight);
  });
});
