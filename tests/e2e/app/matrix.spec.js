// The screenshot matrix (v1.3.3, roadmap section 6; the brief's item 27; v1.3.4 adds the seventh scene, v1.3.5 the eighth and ninth): every preset in nine
// scenes, in the three Chromium projects, so the parent's look review in Finalize sees all ten presets at 1440, 1024 and 390 px (DoD 5). One test per
// preset per project (30 runs, nine PNGs each: 270), tagged
// @matrix: `npm test` skips it, `npm run test:matrix` runs only it (tests/helpers/passes.js, tests/run-matrix.mjs).
//
// Each scene starts from a fresh seed with the preset as the active theme, goes to `/real.html`, waits for the ready boot, the fonts and the end of every
// finite animation (reduced motion is emulated, so the title is typed in full and nothing loops), and writes
// `<outputDir>/matrix/<preset>-<scene>-<project>.png`. The test asserts only that each scene reached its state (the dialog or tab is shown, the preset
// is the page's theme) and the guard's cleanliness: the PNGs are what it is for.
//
// Scenes: `shell` (seen keys, a fixture list), `settings-appearance`, `settings-particles` (v1.3.4: Appearance scrolled to Background particles),
// `settings-about` (the notes and ABOUT loaded), `welcome` (a returning profile with no seen keys), `whatsnew` (`mp.lastSeenVersion` 1.2.5 with
// `mp.welcomed`) and `about` (an empty profile that holds only the active key). v1.3.5's two scenes are on the drag harness page
// (`tests/harness/drag.html?preset=<id>`, no seed: the harness touches no storage): `drag-list` (a mouse drag of item 3 held over the gap between items
// 5 and 6: the ghost, the faded source and the drop line) and `drag-cells` (the chip `c1` held over day 12: the ghost and the marked cell); each is shot
// mid-drag, then Escape and the mouse up. v1.3.6 may replace `drag-list` with a scene on its real cards and v1.5.2 `drag-cells` with its calendar's.
//
// The particle field (v1.3.4) is in every PNG, and the PNGs are stable: `Math.random` is a fixed-seed generator (mulberry32, seed 1; nothing else in
// `src/` calls it: `ids.js` uses `crypto`, and three.js's own uses only make uuids) that `createField` picks up since it reads it at call time, and every
// scene waits for the field's texture and one frame before the shot (under reduced motion, which is emulated, the field is a static frame, and the
// frame before the texture's `onLoad` would draw blank points with additive blending). The field's layout is the same in every PNG, so the look
// review compares presets and runs.

import path from 'node:path';
import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { seed } from '../../helpers/seed.js';
import { PRESET_THEME_IDS } from '../../../src/core/themeschema.js';
import { presetById } from '../../../src/theme/presets.js';
import { particlesState, seedApp, themeState, waitBooted } from './support.js';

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
    name: 'settings-particles',
    seedIt: (page, id) => seedApp(page, 'v1-classic-shared-files', { local: { [ACTIVE]: id } }),
    reach: async (page) => {
      const dialog = await openSettingsTab(page, 'Appearance');
      const section = dialog.locator('.particle-settings');
      await section.scrollIntoViewIfNeeded();
      await expect(section).toBeVisible();
      await expect(dialog.getByRole('switch', { name: 'Particles', exact: true })).toBeVisible();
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

/**
 * The harness scenes (v1.3.5): `reach(page, id)` loads the harness page with the preset, checks that the preset is the page's theme, and holds a drag in
 * the state of the scene; `finish(page)` ends the drag (Escape, then the mouse up).
 */
const HARNESS_SCENES = [
  {
    name: 'drag-list',
    reach: async (page, id) => {
      await page.goto(`/tests/harness/drag.html?preset=${id}`);
      await expect(page.locator('#status')).toHaveText('ready');
      await expectHarnessTheme(page, id);
      await page.evaluate(() => window.scrollTo(0, 0));
      const handle = await page.locator('#list li').nth(2).locator('.drag-handle').boundingBox();
      const item6 = await page.locator('#list li').nth(5).boundingBox();
      const from = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + 60, item6.y - 4, { steps: 5 });
      await expect(page.locator('.drop-line')).toBeVisible();
      await expect(page.locator('.drag-ghost')).toHaveCount(1);
    },
  },
  {
    name: 'drag-cells',
    reach: async (page, id) => {
      await page.goto(`/tests/harness/drag.html?preset=${id}`);
      await expect(page.locator('#status')).toHaveText('ready');
      await expectHarnessTheme(page, id);
      await page.evaluate(() => {
        const r = document.getElementById('cells').getBoundingClientRect();
        window.scrollBy(0, r.top + r.height / 2 - window.innerHeight / 2);
      });
      const chip = await page.locator('#cells .h-chip[data-id="c1"]').boundingBox();
      const day12 = await page.locator('#cells .h-cell[data-day="12"]').boundingBox();
      const from = { x: chip.x + chip.width / 2, y: chip.y + chip.height / 2 };
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(day12.x + day12.width / 2, day12.y + day12.height / 2, { steps: 6 });
      await expect(page.locator('[data-drop-target]')).toHaveCount(1);
      await expect(page.locator('.drag-ghost')).toHaveCount(1);
    },
  },
];

/** The harness page shows the preset: `<html>`'s mode is the preset's and its computed `--bg` is the preset's. */
async function expectHarnessTheme(page, id) {
  const preset = presetById(id);
  await expect(page.locator('html')).toHaveAttribute('data-theme', preset.mode);
  const bg = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim().toLowerCase());
  expect(bg, `the harness page's --bg is ${id}'s`).toBe(preset.vars['--bg'].toLowerCase());
}

/** The field's first frame: its texture is loaded and a frame was drawn (a static one under reduced motion). */
async function fieldDrawn(page) {
  await expect.poll(async () => {
    const s = await particlesState(page);
    return s !== null && s.textured === true && s.frames >= 1;
  }, { message: 'the particle field drew a textured frame' }).toBe(true);
}

for (const id of PRESET_THEME_IDS) {
  test(`the ${id} preset in nine scenes @matrix`, async ({ page }, testInfo) => {
    // nine scenes of one load each, by design: this is the matrix's budget, not a slow assertion
    test.setTimeout(215_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => {
      let a = 1; // mulberry32, seed 1
      Math.random = () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    });
    for (const scene of SCENES) {
      await scene.seedIt(page, id);
      await page.goto(REAL_URL);
      expect(await waitBooted(page), `${scene.name}: the page is ready`).toBe('ready');
      expect((await themeState(page)).id, `${scene.name}: the preset is the page's theme`).toBe(id);
      await scene.reach(page, id);
      await fieldDrawn(page);
      await settle(page);
      await page.screenshot({ path: path.join(testInfo.project.outputDir, 'matrix', `${id}-${scene.name}-${testInfo.project.name}.png`) });
    }
    for (const scene of HARNESS_SCENES) {
      await scene.reach(page, id);
      await settle(page);
      await page.screenshot({ path: path.join(testInfo.project.outputDir, 'matrix', `${id}-${scene.name}-${testInfo.project.name}.png`) });
      await page.keyboard.press('Escape');
      await page.mouse.up();
    }
  });
}
