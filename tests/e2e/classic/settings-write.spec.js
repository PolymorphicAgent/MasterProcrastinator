// v1.1.4, item 10: the settings write. Every settings key is written by `writeSetting` (js/utils.js): it writes first, inside
// try/catch, and a handler changes its state only when the write worked. With a localStorage that refuses every write, each settings
// control goes back to the value it showed before, the state, the scene and the list stay as they were, the save-failure message
// shows once for the action, and nothing is logged (the guard fails on a console error). The Max field is here too (and the case of
// a second write that fails after the first worked); the version radios are in settings-version-choice.spec.js.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { gotoClassic, waitForLoaded } from './ready.js';
import { LOADED, answer, sealedLocal, task } from './store-support.js';

guard();

const FULL = "Couldn't save: browser storage is full. Export your tasks now.";
const LIST = () => [task('t_sw1', 'Gamma'), task('t_sw2', 'Alpha'), task('t_sw3', 'Beta')];

async function boot(page, local = {}) { // (hw.particlesCount 1000 unless `local` says otherwise)
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: LOADED, ...sealedLocal(LIST()), 'hw.particlesCount': '1000', ...local } });
  await gotoClassic(page);
  await expect(page.locator('.todo-item')).toHaveCount(3);
  await page.locator('#settingsBtn').click();
  await expect(page.locator('#settingsModal')).toBeVisible();
}

/** From now on every setItem and removeItem of the page throws, as a full storage does; `window.__refused` counts the attempts. */
const refuseWrites = (page) => page.evaluate(() => {
  window.__refused = [];
  for (const name of ['setItem', 'removeItem']) {
    Storage.prototype[name] = function (key) {
      window.__refused.push(`${name} ${key}`);
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    };
  }
});
const refused = (page) => page.evaluate(() => window.__refused);
const titles = (page) => page.locator('.todo-item .title').allTextContents();
/** The scene's particle count, or null when the page has no WebGL renderer. */
const sceneCount = (page) => page.evaluate(() => (renderer && particles ? particles.geometry.attributes.position.count : null));

test('the sort menu: a refused write puts the menu back; state and list stay', async ({ page }) => {
  await boot(page);
  const dialogs = answer(page, true);
  const before = await titles(page);
  await refuseWrites(page);
  await page.selectOption('#sortSelect', 'title');

  await expect(page.locator('#sortSelect')).toHaveValue('manual');
  expect(await page.evaluate(() => state.sort)).toBe('manual');
  expect(await titles(page)).toEqual(before);
  expect(dialogs.map((d) => d.message)).toEqual([FULL]);
  expect((await refused(page)).every((w) => w === 'setItem hw.sort')).toBe(true);
  expect(await refused(page)).toHaveLength(1);
});

test('the particles toggle: a refused write puts the checkbox back; the state, the options and the scene stay', { tag: '@nowebgl' }, async ({ page }) => {
  await boot(page);
  const dialogs = answer(page, true);
  const scene = await sceneCount(page);
  await refuseWrites(page);
  await page.locator('label.styled-checkbox', { has: page.locator('#particlesToggle') }).click();

  await expect(page.locator('#particlesToggle')).toBeChecked();
  expect(await page.evaluate(() => state.particles)).toBe(true);
  await expect(page.locator('#particleOpts')).toBeVisible();
  expect(await sceneCount(page)).toBe(scene);
  expect(dialogs.map((d) => d.message)).toEqual([FULL]);
  expect(await refused(page)).toEqual(['setItem hw.particles']);
});

test('the amount field: a refused write shows the current count again; state and scene stay', { tag: '@nowebgl' }, async ({ page }) => {
  await boot(page);
  const dialogs = answer(page, true);
  const scene = await sceneCount(page);
  await refuseWrites(page);
  await page.locator('#particleCount').fill('800');
  await page.locator('#particleCount').press('Tab');

  await expect(page.locator('#particleCount')).toHaveValue('1000');
  expect(await page.evaluate(() => state.particlesCount)).toBe(1000);
  expect(await sceneCount(page)).toBe(scene);
  expect(dialogs.map((d) => d.message)).toEqual([FULL]);
  expect(await refused(page)).toEqual(['setItem hw.particlesCount']);
});

test('Reset: a refused write leaves the count, the field and the scene as they were', { tag: '@nowebgl' }, async ({ page }) => {
  await boot(page);
  const dialogs = answer(page, true);
  const scene = await sceneCount(page);
  await refuseWrites(page);
  await page.locator('#particle-reset').click();

  await expect(page.locator('#particleCount')).toHaveValue('1000');
  expect(await page.evaluate(() => state.particlesCount)).toBe(1000);
  expect(await sceneCount(page)).toBe(scene);
  expect(dialogs.map((d) => d.message)).toEqual([FULL]);
  expect(await refused(page)).toEqual(['setItem hw.particlesCount']);
  await expect(page.locator('#settingsModal')).toBeVisible();
});

test('a write that works changes the state after it: the sort menu stores and applies the sort', async ({ page }) => {
  await boot(page);
  await page.selectOption('#sortSelect', 'title');
  expect(await page.evaluate(() => [state.sort, localStorage.getItem('hw.sort')])).toEqual(['title', 'title']);
  expect(await titles(page)).toEqual(['Alpha', 'Beta', 'Gamma']);
});

test('the Max field: a refused write puts Max back; the count, the state and the scene stay', { tag: '@nowebgl' }, async ({ page }) => {
  await boot(page);
  const dialogs = answer(page, true);
  const scene = await sceneCount(page);
  await refuseWrites(page);
  await page.locator('#particleMax').fill('300'); // below the count of 1000: nothing of it may happen
  await page.locator('#particleMax').press('Tab');

  await expect(page.locator('#particleMax')).toHaveValue('10000');
  await expect(page.locator('#particleCount')).toHaveValue('1000');
  expect(await page.evaluate(() => [state.particlesCount, state.particlesMax])).toEqual([1000, 10000]);
  expect(await page.locator('#particleCount').getAttribute('max')).toBe('10000');
  expect(await sceneCount(page)).toBe(scene);
  expect(dialogs.map((d) => d.message)).toEqual([FULL]);
  expect(await refused(page)).toEqual(['setItem hw.particlesMax']); // the count's write is never tried
});

test('a Max change below the count whose second write fails: Max is stored, the count shows Max, and the message shows once', { tag: '@nowebgl' }, async ({ page }) => {
  await boot(page);
  const dialogs = answer(page, true);
  await page.evaluate(() => {
    const real = Storage.prototype.setItem;
    window.__attempts = [];
    Storage.prototype.setItem = function (key, value) {
      window.__attempts.push(key);
      if (key === 'hw.particlesCount') throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      return real.call(this, key, value);
    };
  });
  await page.locator('#particleMax').fill('300');
  await page.locator('#particleMax').press('Tab');

  await expect(page.locator('#particleMax')).toHaveValue('300');
  await expect(page.locator('#particleCount')).toHaveValue('300');
  expect(await page.evaluate(() => [state.particlesCount, state.particlesMax])).toEqual([300, 300]);
  expect(await page.evaluate(() => [localStorage.getItem('hw.particlesMax'), localStorage.getItem('hw.particlesCount')])).toEqual(['300', '1000']);
  expect(await page.evaluate(() => window.__attempts)).toEqual(['hw.particlesMax', 'hw.particlesCount']);
  expect(dialogs.map((d) => d.message)).toEqual([FULL]);
  if ((await sceneCount(page)) !== null) expect(await sceneCount(page)).toBe(300);
  // a reload shows what the memory showed: the stored count (1000) clamped to the stored Max (300)
  await page.reload();
  await waitForLoaded(page);
  expect(await page.evaluate(() => [document.getElementById('particleCount').value, document.getElementById('particleMax').value])).toEqual(['300', '300']);
});
