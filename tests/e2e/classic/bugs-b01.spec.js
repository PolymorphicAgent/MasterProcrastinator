// B1: the theme editor is dead. <form id="theme-editor"> is nested inside the settings <form>, so the HTML parser drops
// it, getElementById('theme-editor') is null, and setupThemeEditorListeners() returns before it attaches anything.
// Fixed in v1.1.4 (the nested form becomes a <div>); each test is a test.fail() until then.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { fixture, tap } from './bugs1-support.js';

guard();

async function openSettings(page) {
  await seed(page, fixture('v1-bug-b10.json')); // a returning user with no tasks: no About dialog, no version notes
  await page.goto(CLASSIC_URL);
  await tap(page.locator('#settingsBtn'));
  await expect(page.locator('#settingsModal')).toBeVisible();
}

test.fail('B1: changing a colour in the theme editor previews it live', async ({ page }) => {
  await openSettings(page);
  const bg = () => page.evaluate(() => document.documentElement.style.getPropertyValue('--bg'));
  expect(await bg()).toBe('#0b1220'); // the active preset (midnight) is applied inline

  await page.locator('input[data-var="--bg"]').fill('#ff0000');
  await expect.poll(bg).toBe('#ff0000');
});

test.fail('B1: "Save as Custom Theme" saves the edited theme', async ({ page }) => {
  page.on('dialog', (d) => d.accept()); // "Theme ... saved successfully!"
  await openSettings(page);
  await page.locator('input[data-var="--primary"]').fill('#00aa44');
  await page.locator('#theme-name').fill('B1 theme');
  await tap(page.locator('#save-theme'));

  await expect(page.locator('#theme-presets .theme-tile', { hasText: 'B1 theme' })).toHaveCount(1);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('hw.mp_custom_themes_v1') || '[]'));
  expect(stored.map((t) => t.name)).toEqual(['B1 theme']);
  expect(stored[0].vars['--primary']).toBe('#00aa44');
});

test.fail('B1: "Export Theme" downloads the edited theme', async ({ page }) => {
  await openSettings(page);
  await page.locator('#theme-name').fill('B1 export');
  const download = page.waitForEvent('download', { timeout: 3000 });
  await tap(page.locator('#export-theme'));
  expect((await download).suggestedFilename()).toBe('theme-b1-export.json');
});
