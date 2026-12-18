// The screenshot matrix (v1.3.3, roadmap section 6; the brief's item 27): every preset in six scenes, in the three Chromium projects, so the parent's
// look review in Finalize sees all ten presets at 1440, 1024 and 390 px (DoD 5). One test per preset per project (30 runs, six PNGs each: 180), tagged
// @matrix: `npm test` skips it, `npm run test:matrix` runs only it (tests/helpers/passes.js, tests/run-matrix.mjs).
//
// Each scene starts from a fresh seed with the preset as the active theme, goes to `/real.html`, waits for the ready boot, the fonts and the end of every
// finite animation (reduced motion is emulated, so the title is typed in full and nothing loops), and writes
// `<outputDir>/matrix/<preset>-<scene>-<project>.png`. The test asserts only that each scene reached its state (the dialog or tab is shown, the preset
// is the page's theme) and the guard's cleanliness: the PNGs are what it is for.
//
// Scenes: `shell` (seen keys, a fixture list), `settings-appearance`, `settings-about` (the notes and ABOUT loaded), `welcome` (a returning profile with
// no seen keys), `whatsnew` (`mp.lastSeenVersion` 1.2.5 with `mp.welcomed`) and `about` (an empty profile that holds only the active key).

import path from 'node:path';
import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { seed } from '../../helpers/seed.js';
import { PRESET_THEME_IDS } from '../../../src/core/themeschema.js';
import { seedApp, themeState, waitBooted } from './support.js';

guard();

const ACTIVE = 'hw.mp_active_theme_v1';

const dialogNamed = (page, name) => page.getByRole('dialog', { name, exact: true });

/** Every font loaded and every finite animation finished (an infinite one is stopped by reduced motion; one that is not is left alone). */
async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const finite = document.getAnimations().filter((a) => a.effect !== null && a.effect.getComputedTiming().iterations !== Infinity);
    await Promise.allSettled(finite.map((a) => a.finished));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

async function openSettingsTab(page, tab) {
  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  const dialog = dialogNamed(page, 'Settings');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('tab', { name: tab, exact: true }).click();
  return dialog;
}

/** The scenes: `seedIt(page, id)` seeds a fresh profile with `id` active, `reach(page, id)` brings the page to the scene and asserts it got there. */
const SCENES = [
  {
    name: 'shell',
    seedIt: (page, id) => seedApp(page, 'v1-classic-shared-files', { local: { [ACTIVE]: id } }),
    reach: async (page) => {
      await expect(page.locator('#app')).toHaveAttribute('data-count', /^[1-9][0-9]*$/);
      await expect(page.locator('dialog[open]')).toHaveCount(0);
    },
  },
  {
    name: 'settings-appearance',
    seedIt: (page, id) => seedApp(page, 'v1-classic-shared-files', { local: { [ACTIVE]: id } }),
    reach: async (page, id) => {
      const dialog = await openSettingsTab(page, 'Appearance');
      await expect(dialog.getByRole('tabpanel', { name: 'Appearance', exact: true })).toBeVisible();
      await expect(dialog.locator(`.theme-tile[data-theme-id="${id}"]`)).toHaveAttribute('aria-pressed', 'true');
      await expect(dialog.locator('.theme-tile')).toHaveCount(PRESET_THEME_IDS.length);
    },
  },
  {
    name: 'settings-about',
    seedIt: (page, id) => seedApp(page, 'v1-classic-shared-files', { local: { [ACTIVE]: id } }),
    reach: async (page) => {
      const dialog = await openSettingsTab(page, 'About');
      const panel = dialog.getByRole('tabpanel', { name: 'About', exact: true });
      await expect(panel.locator('.about-head')).toBeVisible();
      await expect(panel.locator('details.whatsnew')).toBeVisible(); // the notes are loaded
      await expect(panel.locator('.classic')).toBeVisible(); // and so is ABOUT: this block follows it
      await expect(panel.locator('.md-doc')).toHaveCount(2);
    },
  },
  {
    name: 'welcome',
    seedIt: (page, id) => seedApp(page, 'v1-classic-shared-files', { seen: false, local: { [ACTIVE]: id } }),
    reach: async (page) => {
      await expect(dialogNamed(page, 'Welcome to the new look')).toBeVisible();
    },
  },
  {
    name: 'whatsnew',
    seedIt: (page, id) => seedApp(page, 'v1-classic-shared-files', { seen: false, local: { [ACTIVE]: id, 'mp.welcomed': '1', 'mp.lastSeenVersion': '1.2.5' } }),
    reach: async (page) => {
      const dialog = dialogNamed(page, "What's new");
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('.md-doc')).toHaveCount(1);
    },
  },
  {
    name: 'about',
    seedIt: (page, id) => seed(page, { local: { [ACTIVE]: id } }),
    reach: async (page) => {
      const dialog = dialogNamed(page, 'About Master Procrastinator');
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('.md-doc')).toHaveCount(1);
    },
  },
];

for (const id of PRESET_THEME_IDS) {
  test(`the ${id} preset in six scenes @matrix`, async ({ page }, testInfo) => {
    // six scenes of one load each, by design: this is the matrix's budget, not a slow assertion
    test.setTimeout(150_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const scene of SCENES) {
      await scene.seedIt(page, id);
      await page.goto(REAL_URL);
      expect(await waitBooted(page), `${scene.name}: the page is ready`).toBe('ready');
      expect((await themeState(page)).id, `${scene.name}: the preset is the page's theme`).toBe(id);
      await scene.reach(page, id);
      await settle(page);
      await page.screenshot({ path: path.join(testInfo.project.outputDir, 'matrix', `${id}-${scene.name}-${testInfo.project.name}.png`) });
    }
  });
}
