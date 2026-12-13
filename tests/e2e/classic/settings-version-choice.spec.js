// v1.1.4, item 12 (A12, D26): "When the new version replaces this one": two radios in Settings > Functional, "Move me to the new
// version" (the default) and "Stay on 1.1". Opening Settings reads mp.classic and checks "Stay on 1.1" only for exactly '1'; a choice
// is written through the settings write ('1', or the key removed); a load, opening and closing Settings write nothing; a failed write
// puts the radios back to what is stored. The storage listener ignores the key (sync-storage-events pins that), so a second page's
// choice shows when Settings is opened again. Real clicks; a Storage spy of the context counts every write of every page.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { LOADED, answer, sealedLocal, task, waitForLoaded } from './store-support.js';

guard();

const FULL = "Couldn't save: browser storage is full. Export your tasks now.";
const KEY = 'mp.classic';

async function spy(context) {
  const writes = [];
  await context.exposeBinding('__choiceSpy', (_source, op, key) => { writes.push(`${op} ${key}`); });
  await context.addInitScript(() => {
    for (const name of ['setItem', 'removeItem', 'clear']) {
      const original = Storage.prototype[name];
      Storage.prototype[name] = function (...args) {
        try { window.__choiceSpy(name, name === 'clear' ? '' : String(args[0])); } catch (e) { /* the page must not notice the spy */ }
        return original.apply(this, args);
      };
    }
  });
  return writes;
}

async function boot(page, context, local = {}) {
  const writes = await spy(context);
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: LOADED, ...sealedLocal([task('t_vc1', 'Alpha')]), ...local } });
  writes.length = 0; // the seed's own writes
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  return writes;
}

const openSettings = async (page) => {
  await page.locator('#settingsBtn').click();
  await expect(page.locator('#settingsModal')).toBeVisible();
};
const stored = (page) => page.evaluate((k) => localStorage.getItem(k), KEY);
const choice = (page) => page.evaluate(() => ({ move: document.getElementById('classicMove').checked, stay: document.getElementById('classicStay').checked }));
/** Make every setItem and removeItem of the page throw as a full storage does (on), or put the page's own back (off). */
const refuse = (page, on) => page.evaluate((refusing) => {
  if (refusing) {
    window.__real = { setItem: Storage.prototype.setItem, removeItem: Storage.prototype.removeItem };
    for (const name of ['setItem', 'removeItem']) Storage.prototype[name] = () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); };
  } else {
    Object.assign(Storage.prototype, window.__real);
  }
}, on);
const MOVE = { move: true, stay: false };
const STAY = { move: false, stay: true };

test('the question, the two answers and the line under them are on the page', async ({ page, context }) => {
  await boot(page, context);
  await openSettings(page);
  const group = page.locator('fieldset.choice-field');
  await expect(group.locator('legend')).toHaveText('When the new version replaces this one:');
  await expect(group.locator('label')).toHaveText(['Move me to the new version', 'Stay on 1.1']);
  await expect(group.locator('.hint')).toHaveText("The new version isn't out yet. This choice applies to this browser only, and you can change it at any time.");
  expect(await group.locator('input[type="radio"]').evaluateAll((els) => els.map((e) => [e.name, e.id]))).toEqual([['classicChoice', 'classicMove'], ['classicChoice', 'classicStay']]);
  // it sits under "Functional" and looks like classic's other fields: a .field with the theme's variables
  expect(await group.evaluate((f) => f.classList.contains('field') && f.classList.contains('span-2'))).toBe(true);
  expect(await group.evaluate((f) => getComputedStyle(f).borderTopStyle)).toBe('solid');
});

test('with the key absent the default is checked; a load, opening and closing Settings write nothing and the key stays absent', async ({ page, context }) => {
  const writes = await boot(page, context);
  expect(await choice(page)).toEqual(MOVE);
  await openSettings(page);
  expect(await choice(page)).toEqual(MOVE);
  await page.locator('#closeSettingsBtn').click();
  await openSettings(page);
  await page.locator('#closeSettingsBottomBtn').click();
  expect(writes).toEqual([]);
  expect(await stored(page)).toBeNull();
});

test('"Stay on 1.1" writes \'1\' and survives a reload; "Move me" removes the key; neither navigates or closes Settings', async ({ page, context }) => {
  const writes = await boot(page, context);
  const navigations = [];
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) navigations.push(f.url()); });
  await openSettings(page);

  await page.locator('label', { hasText: 'Stay on 1.1' }).click();
  expect(writes).toEqual(['setItem mp.classic']);
  expect(await stored(page)).toBe('1');
  expect(await choice(page)).toEqual(STAY);
  await expect(page.locator('#settingsModal')).toBeVisible();

  await page.reload();
  await waitForLoaded(page);
  await openSettings(page);
  expect(await choice(page)).toEqual(STAY);
  expect(await stored(page)).toBe('1');

  writes.length = 0;
  await page.locator('label', { hasText: 'Move me to the new version' }).click();
  expect(writes).toEqual(['removeItem mp.classic']);
  expect(await stored(page)).toBeNull();
  expect(await choice(page)).toEqual(MOVE);
  await expect(page.locator('#settingsModal')).toBeVisible();
  expect(navigations).toHaveLength(1); // only the reload
});

test('a click on the radio that is already checked is no choice: nothing is written', async ({ page, context }) => {
  const writes = await boot(page, context);
  await openSettings(page);
  await page.locator('label', { hasText: 'Move me to the new version' }).click();
  expect(writes).toEqual([]);
  await page.locator('label', { hasText: 'Stay on 1.1' }).click();
  writes.length = 0;
  await page.locator('label', { hasText: 'Stay on 1.1' }).click();
  expect(writes).toEqual([]);
});

test('the arrow keys choose too, through the same write', async ({ page, context }) => {
  const writes = await boot(page, context);
  await openSettings(page);
  await page.locator('#classicMove').focus();
  await page.keyboard.press('ArrowDown');
  expect(writes).toEqual(['setItem mp.classic']);
  expect(await choice(page)).toEqual(STAY);
  await page.keyboard.press('ArrowUp');
  expect(writes).toEqual(['setItem mp.classic', 'removeItem mp.classic']);
  expect(await choice(page)).toEqual(MOVE);
});

test('a second page sets \'1\' while Settings is closed: opening Settings in the first page shows "Stay on 1.1" without a reload', async ({ page, context }) => {
  const writes = await boot(page, context);
  await openSettings(page);
  await page.locator('#closeSettingsBtn').click();
  const other = await context.newPage();
  await other.goto(CLASSIC_URL);
  await waitForLoaded(other);
  await other.evaluate(() => localStorage.setItem('mp.classic', '1'));
  expect(await choice(page)).toEqual(MOVE); // closed Settings is not re-read: the storage listener ignores the key
  writes.length = 0;
  await openSettings(page);
  expect(await choice(page)).toEqual(STAY);
  expect(writes).toEqual([]); // reading writes nothing
  await other.evaluate(() => localStorage.removeItem('mp.classic'));
  await page.locator('#closeSettingsBtn').click();
  await openSettings(page);
  expect(await choice(page)).toEqual(MOVE);
});

test('a stored value other than \'1\' shows the default and stays until a choice is made', async ({ page, context }) => {
  const writes = await boot(page, context, { [KEY]: 'true' });
  await openSettings(page);
  expect(await choice(page)).toEqual(MOVE);
  await page.locator('#closeSettingsBtn').click();
  expect(await stored(page)).toBe('true');
  expect(writes).toEqual([]);
  await openSettings(page);
  await page.locator('label', { hasText: 'Stay on 1.1' }).click();
  expect(await stored(page)).toBe('1');
});

test('a stored \'1\' shows "Stay on 1.1" after the load, and a load writes nothing', async ({ page, context }) => {
  const writes = await boot(page, context, { [KEY]: '1' });
  await openSettings(page);
  expect(await choice(page)).toEqual(STAY);
  expect(writes).toEqual([]);
});

test('a refused write puts the radios back to what is stored, and the message shows once', { tag: '@nowebgl' }, async ({ page, context }) => {
  await boot(page, context);
  const dialogs = answer(page, true);
  await openSettings(page);
  await refuse(page, true);
  await page.locator('label', { hasText: 'Stay on 1.1' }).click();
  expect(await choice(page)).toEqual(MOVE);
  expect(dialogs.map((d) => d.message)).toEqual([FULL]);
  await expect(page.locator('#settingsModal')).toBeVisible();

  // and the other way: the stored value is '1' (written before storage filled up), so a refused "Move me" shows "Stay on 1.1" again
  await refuse(page, false);
  await page.evaluate(() => localStorage.setItem('mp.classic', '1'));
  await refuse(page, true);
  await page.locator('#closeSettingsBtn').click();
  await openSettings(page);
  expect(await choice(page)).toEqual(STAY);
  await page.locator('label', { hasText: 'Move me to the new version' }).click();
  expect(await choice(page)).toEqual(STAY);
  expect(dialogs.map((d) => d.message)).toEqual([FULL, FULL]);
});

// LY-3 (v1.1.4 review): the Amount and Max boxes of one card have the same width (a number input's intrinsic width follows its max's digits),
// and the question's legend is the fieldset's first line inside its border, not on it (a wrapped legend at 360 and 320 px straddled the border).
for (const width of [1440, 390, 360, 320]) {
  test(`at ${width} px the Amount and Max inputs are equally wide and the question sits inside the choice's border`, async ({ page, context }, testInfo) => {
    test.skip({ desktop: width !== 1440, mobile: width === 1440, tablet: true }[testInfo.project.name] ?? true, `${width} px is measured in another project`);
    await page.setViewportSize({ width, height: 844 });
    await boot(page, context, { 'hw.particles': '1' });
    await openSettings(page);
    await expect(page.locator('#particleOpts')).toBeVisible();
    const m = await page.evaluate(() => {
      const box = (el) => el.getBoundingClientRect();
      const fs = box(document.querySelector('.choice-field'));
      const legend = box(document.querySelector('.choice-field legend'));
      const dialog = document.getElementById('settingsModal');
      return {
        amount: box(document.getElementById('particleCount')).width,
        max: box(document.getElementById('particleMax')).width,
        legendTopInside: legend.top - fs.top,
        legendRightInside: fs.right - legend.right,
        legendLeftInside: legend.left - fs.left,
        dialogScroll: dialog.scrollWidth - dialog.clientWidth,
      };
    });
    expect(Math.abs(m.amount - m.max), `Amount ${m.amount} and Max ${m.max}`).toBeLessThan(0.5);
    expect(m.legendTopInside, 'the legend starts on the border').toBeGreaterThan(4);
    expect(m.legendLeftInside).toBeGreaterThan(0);
    expect(m.legendRightInside).toBeGreaterThanOrEqual(0);
    expect(m.dialogScroll, 'Settings scrolls sideways').toBeLessThanOrEqual(0);
  });
}
