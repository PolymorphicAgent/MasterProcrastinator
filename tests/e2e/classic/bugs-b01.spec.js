// B1: the theme editor is dead. <form id="theme-editor"> is nested inside the settings <form>, so the HTML parser drops
// it, getElementById('theme-editor') is null, and setupThemeEditorListeners() returns before it attaches anything.
// Fixed in v1.1.4 (the nested form becomes a <div>): the three tests of the bug are plain tests, and the rest of the editor's
// buttons (Import Theme through the file chooser, Reset to Current) and the bottom Close are clicked through for real.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { gotoClassic } from './ready.js';
import { fixture } from './bugs1-support.js';
import { answer } from './store-support.js';

guard();

async function openSettings(page) {
  await seed(page, fixture('v1-bug-b10.json')); // a returning user with no tasks: no About dialog, no version notes
  await gotoClassic(page);
  await page.locator('#settingsBtn').click();
  await expect(page.locator('#settingsModal')).toBeVisible();
}

test('B1: changing a colour in the theme editor previews it live', async ({ page }) => {
  await openSettings(page);
  const bg = () => page.evaluate(() => document.documentElement.style.getPropertyValue('--bg'));
  expect(await bg()).toBe('#0b1220'); // the active preset (midnight) is applied inline

  await page.locator('input[data-var="--bg"]').fill('#ff0000');
  await expect.poll(bg).toBe('#ff0000');
});

test('B1: "Save as Custom Theme" saves the edited theme', async ({ page }) => {
  page.on('dialog', (d) => d.accept()); // "Theme ... saved successfully!"
  await openSettings(page);
  await page.locator('input[data-var="--primary"]').fill('#00aa44');
  await page.locator('#theme-name').fill('B1 theme');
  await page.locator('#save-theme').click();

  await expect(page.locator('#theme-presets .theme-tile', { hasText: 'B1 theme' })).toHaveCount(1);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('hw.mp_custom_themes_v1') || '[]'));
  expect(stored.map((t) => t.name)).toEqual(['B1 theme']);
  expect(stored[0].vars['--primary']).toBe('#00aa44');
});

test('B1: "Export Theme" downloads the edited theme', async ({ page }) => {
  await openSettings(page);
  await page.locator('#theme-name').fill('B1 export');
  const download = page.waitForEvent('download', { timeout: 3000 });
  await page.locator('#export-theme').click();
  expect((await download).suggestedFilename()).toBe('theme-b1-export.json');
});

const THEME_FILE = (name, bg = '#123456') => ({
  name: 'b1-theme.json',
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify({
    version: 1, type: 'mp-theme', exportedAt: '2026-12-12T00:00:00.000Z',
    theme: { name, vars: { '--bg': bg, '--text': '#f0f0f0', '--surface': '#202020', '--surface-2': '#181818', '--primary': '#aa00aa', '--accent': '#00aaaa' }, particles: { h: 200, s: 1, l: 0.5, opacity: 0.4 } },
  })),
});

/** Click Import Theme and choose `file` in the chooser it opens. */
async function importThroughChooser(page, file) {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#import-theme-btn').click();
  await (await chooser).setFiles(file);
}

const storedThemes = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('hw.mp_custom_themes_v1') || '[]'));

test('B1: Import Theme through the file chooser stores the theme, selects it and says so', async ({ page }) => {
  const dialogs = answer(page, true);
  await openSettings(page);
  await importThroughChooser(page, THEME_FILE('B1 imported'));

  await expect(page.locator('#theme-presets .theme-tile', { hasText: 'B1 imported' })).toHaveCount(1);
  expect((await storedThemes(page)).map((t) => t.name)).toEqual(['B1 imported']);
  expect(dialogs.map((d) => d.message)).toEqual(['Theme "B1 imported" imported successfully!']);
  await expect(page.locator('#settingsModal')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--bg'))).toBe('#123456'); // the imported theme is applied
});

test('B1: Import Theme asks for another name when the name exists, and stores the theme under the answer', async ({ page }) => {
  await openSettings(page);
  const seen = [];
  page.on('dialog', async (d) => {
    seen.push({ type: d.type(), message: d.message(), default: d.defaultValue() });
    if (d.type() === 'prompt') await d.accept('B1 second');
    else await d.accept();
  });
  await importThroughChooser(page, THEME_FILE('Midnight')); // a preset's name: it exists
  await expect(page.locator('#theme-presets .theme-tile', { hasText: 'B1 second' })).toHaveCount(1);

  expect(seen[0]).toEqual({ type: 'prompt', message: 'A theme named "Midnight" already exists. Enter a new name:', default: 'Midnight (imported)' });
  expect(seen[1].message).toBe('Theme "B1 second" imported successfully!');
  expect((await storedThemes(page)).map((t) => t.name)).toEqual(['B1 second']);
});

test('B1: Import Theme with a name prompt that is cancelled stores nothing', async ({ page }) => {
  await openSettings(page);
  const seen = answer(page, false);
  await importThroughChooser(page, THEME_FILE('Midnight'));
  await expect.poll(() => seen.length).toBe(1);
  expect(seen[0].type).toBe('prompt');
  expect(await storedThemes(page)).toEqual([]);
});

test('B1: Reset to Current puts the active theme back in the editor and on the page', async ({ page }) => {
  await openSettings(page);
  await page.locator('input[data-var="--bg"]').fill('#ff0000');
  await page.locator('#theme-name').fill('half typed');
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--bg'))).toBe('#ff0000');

  await page.locator('#delete-theme').click();
  await expect(page.locator('input[data-var="--bg"]')).toHaveValue('#0b1220');
  await expect(page.locator('#theme-name')).toHaveValue('');
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--bg'))).toBe('#0b1220');
  await expect(page.locator('#settingsModal')).toBeVisible();
});

test('B1: Export Theme downloads the edited colours as an mp-theme file', async ({ page }) => {
  await openSettings(page);
  await page.locator('#theme-name').fill('B1 export');
  await page.locator('input[data-var="--primary"]').fill('#00aa44');
  const download = page.waitForEvent('download');
  await page.locator('#export-theme').click();
  const file = await download;
  const text = await (await import('node:fs')).promises.readFile(await file.path(), 'utf8');
  const data = JSON.parse(text);
  expect(data.type).toBe('mp-theme');
  expect(data.theme.name).toBe('B1 export');
  expect(data.theme.vars['--primary']).toBe('#00aa44');
});

test('B1: the bottom Close closes Settings', { tag: '@smoke' }, async ({ page }) => {
  await openSettings(page);
  await page.locator('#closeSettingsBottomBtn').click();
  await expect(page.locator('#settingsModal')).toBeHidden();
});
