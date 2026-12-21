// B11: buttons and Enter in the settings dialog acted on the dialog's own <form method="dialog">.
//  - The About button had no type, so clicking it submitted the form and closed Settings (the About dialog then opened).
//  - Enter in a text field of Settings triggered the form's default button, which is the first button with no type: the
//    particle "reset" button, whose handler reset the particle amount and rebuilt the particles, so typing a theme name and
//    pressing Enter silently reset a setting. (A fix that only added type="button" would have made Enter submit through the
//    Close button and close the dialog, so the tests pin both.)
// Fixed in v1.1.4: every button in Settings has type="button" (the custom tile's cross included, which would become the default
// button once the others have a type), and the settings form's `submit` event is cancelled, so no Enter submits Settings, in a
// text, number, radio or checkbox field. About opens over Settings; closing About returns to Settings. The fields that only
// later items add are in the matrix too (the version radios, patched at the switch-over, v1.3.9: "Open the new version" and "Stay on 1.1"; the Max field of B14).

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { gotoClassic } from './ready.js';
import { fixture, settle } from './bugs1-support.js';
import { spiedWrites, spyWrites, watchDialogs } from './store-support.js';

guard();

async function openSettings(page, extraLocal = {}) {
  const f = fixture('v1-bug-b11.json'); // hw.particlesCount = 1000, a returning user
  await seed(page, { ...f, local: { ...f.local, ...extraLocal } });
  await gotoClassic(page);
  await expect(page.locator('#particleCount')).toHaveValue('1000'); // the control: the stored count is what the field shows
  await page.locator('#settingsBtn').click();
  await expect(page.locator('#settingsModal')).toBeVisible();
}

test('B11: Enter in a settings field keeps the dialog open and the particle amount as it was', { tag: '@smoke' }, async ({ page }) => {
  await openSettings(page);
  await page.locator('#theme-name').fill('Some name');
  await page.locator('#theme-name').press('Enter');
  await settle(page, 300);

  await expect(page.locator('#settingsModal')).toBeVisible();
  await expect(page.locator('#particleCount')).toHaveValue('1000');
  expect(await page.evaluate(() => localStorage.getItem('hw.particlesCount'))).toBe('1000');
});

test('B11: the About button opens About and leaves Settings open; closing About returns to Settings', async ({ page }) => {
  await openSettings(page);
  await page.locator('#settingsInfo').click();
  await expect(page.locator('#readmeModal')).toBeVisible();

  await expect(page.locator('#settingsModal')).toBeVisible();
  await page.locator('#closeReadmeBtn').click();
  await expect(page.locator('#readmeModal')).toBeHidden();
  await expect(page.locator('#settingsModal')).toBeVisible();
  await page.locator('#theme-name').fill('still works'); // Settings is usable again: the focus is not stuck behind About
  await expect(page.locator('#theme-name')).toHaveValue('still works');
});

// Enter in each kind of settings field leaves Settings open and writes only what that field's own `change` writes: a field
// that didn't change writes nothing, whatever Enter does to it.
const FIELDS = [
  ['a text field (#theme-name)', '#theme-name', async (l) => { await l.fill('typed'); }],
  ['the amount field (#particleCount), unchanged', '#particleCount', async () => {}],
  ['the particles checkbox', '#particlesToggle', async () => {}],
  ['a radio (the version choice, "Open the new version")', '#classicMove', async () => {}],
  ['the other radio ("Stay on 1.1")', '#classicStay', async () => {}],
  ['the Max field (#particleMax), unchanged', '#particleMax', async () => {}],
  ['a colour input', 'input[data-var="--text"]', async () => {}],
];
for (const [name, selector, prepare] of FIELDS) {
  test(`B11: Enter in ${name} leaves Settings open and writes nothing`, async ({ page }) => {
    await openSettings(page);
    await spyWrites(page);
    const dialogs = watchDialogs(page);
    const field = page.locator(selector);
    await prepare(field);
    await field.focus();
    await page.keyboard.press('Enter');
    await settle(page, 300);

    await expect(page.locator('#settingsModal')).toBeVisible();
    expect(await spiedWrites(page)).toEqual([]);
    expect(dialogs).toEqual([]);
    await expect(page.locator('#particleCount')).toHaveValue('1000');
  });
}

test('B11: Enter in the amount field after a change writes only the amount, and leaves Settings open', async ({ page }) => {
  await openSettings(page);
  await spyWrites(page);
  await page.locator('#particleCount').fill('800');
  await page.locator('#particleCount').press('Enter');
  await settle(page, 300);

  await expect(page.locator('#settingsModal')).toBeVisible();
  expect(await spiedWrites(page)).toEqual(['hw.particlesCount']);
  expect(await page.evaluate(() => localStorage.getItem('hw.particlesCount'))).toBe('800');
});

test('B11: Enter in the Max field after a change writes only Max, and leaves Settings open', async ({ page }) => {
  await openSettings(page);
  await spyWrites(page);
  await page.locator('#particleMax').fill('20000');
  await page.locator('#particleMax').press('Enter');
  await settle(page, 300);

  await expect(page.locator('#settingsModal')).toBeVisible();
  expect(await spiedWrites(page)).toEqual(['hw.particlesMax']);
  expect(await page.evaluate(() => localStorage.getItem('hw.particlesMax'))).toBe('20000');
});

test('B11: Enter in #theme-name with a custom theme stored asks nothing, keeps the theme and leaves Settings open', { tag: '@smoke' }, async ({ page }) => {
  const theme = { id: 'custom_b11', name: 'B11 theme', description: 'Custom theme', vars: { '--bg': '#101010', '--text': '#f0f0f0', '--surface': '#202020', '--surface-2': '#181818', '--primary': '#aa00aa', '--accent': '#00aaaa' }, particles: { h: 200, s: 1, l: 0.5, opacity: 0.4 } };
  await openSettings(page, { 'hw.mp_custom_themes_v1': [theme] });
  const stored = await page.evaluate(() => localStorage.getItem('hw.mp_custom_themes_v1'));
  await spyWrites(page);
  const dialogs = watchDialogs(page);
  await expect(page.locator('#theme-presets .theme-tile', { hasText: 'B11 theme' })).toHaveCount(1);
  await page.locator('#theme-name').fill('another');
  await page.locator('#theme-name').press('Enter');
  await settle(page, 300);

  expect(dialogs).toEqual([]); // the first tile's cross never ran: no "Delete this custom theme?"
  await expect(page.locator('#settingsModal')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('hw.mp_custom_themes_v1'))).toBe(stored);
  await expect(page.locator('#theme-presets .theme-tile', { hasText: 'B11 theme' })).toHaveCount(1);
  expect(await spiedWrites(page)).toEqual([]);
});

test('B11: the cross of a custom theme tile is not a submit button, and clicking it asks to delete and leaves Settings open', async ({ page }) => {
  const theme = { id: 'custom_b11x', name: 'B11 cross', description: 'Custom theme', vars: { '--bg': '#101010', '--text': '#f0f0f0' }, particles: { h: 200, s: 1, l: 0.5, opacity: 0.4 } };
  await openSettings(page, { 'hw.mp_custom_themes_v1': [theme] });
  const cross = page.locator('#theme-presets .theme-tile', { hasText: 'B11 cross' }).locator('.theme-tile-delete');
  expect(await cross.evaluate((b) => b.type)).toBe('button');
  const asked = [];
  page.on('dialog', async (d) => { asked.push(d.message()); await d.accept(); });
  await cross.click();
  await expect.poll(() => asked).toEqual(['Delete this custom theme?']);
  await expect(page.locator('#theme-presets .theme-tile', { hasText: 'B11 cross' })).toHaveCount(0);
  await expect(page.locator('#settingsModal')).toBeVisible();
});

test('B11: a submit of the settings form (what an Enter in a form with one field would be) is cancelled: Settings stays open', async ({ page }) => {
  await openSettings(page);
  await spyWrites(page);
  const result = await page.evaluate(() => {
    const form = document.getElementById('settingsItemForm');
    let seen = 0;
    form.addEventListener('submit', (e) => { seen++; }); // runs after the page's own listener, which cancels it
    form.requestSubmit();
    return { seen, open: document.getElementById('settingsModal').open };
  });
  expect(result).toEqual({ seen: 1, open: true });
  await expect(page.locator('#settingsModal')).toBeVisible();
  expect(await spiedWrites(page)).toEqual([]);
});
