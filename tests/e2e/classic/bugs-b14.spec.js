// B14 (roadmap §10): the particle count was unbounded. Fixed in v1.1.4 (classic): the count is an integer from 0 to Max,
// Max (`hw.particlesMax`) defaults to the larger of 10,000 and the stored count, lowering Max clamps the count (the rest of
// B14's tests are in settings-particle-max.spec.js). Until then classic stored whatever parseInt gave: -5 crashed the particle
// setup, and 20,000 was accepted as it was.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal, seed } from '../../helpers/seed.js';
import { gotoClassic } from './ready.js';
import { classicVersion } from '../../helpers/classic-version.js';

guard(); // a negative count no longer reaches new Float32Array(count * 3): the page logs nothing

const LOADED = classicVersion(); // classic's VERSION, so no version notes open

async function openClassic(page, extraLocal = {}) {
  await seed(page, { local: { 'hw.tasks': [], noFirstVisit: 'true', lastLoadedVersion: LOADED, ...extraLocal } });
  await gotoClassic(page);
  // gotoClassic waited for state.loaded; loadLocal sets #particleCount and the state in its synchronous part (it set the field in its tail
  // until v1.1.4, so a test that typed before that tail ran had its value replaced)
  await expect(page.locator('#newItemBtn')).toBeVisible();
}

/** Type a count into Settings > Particle Amount and leave the field, which fires its `change` handler. */
async function typeCount(page, text) {
  await page.locator('#settingsBtn').click();
  await expect(page.locator('#settingsModal')).toBeVisible();
  const field = page.locator('#particleCount');
  await field.fill(text);
  await field.press('Tab');
}

const storedCount = async (page) => (await readLocal(page, ['hw.particlesCount']))['hw.particlesCount'] ?? null;

/**
 * Right after the change: the stored count is absent or an integer from 0 to 10,000, and so is what the field shows.
 * Classic's change handler runs synchronously, so there is nothing to wait for; the assertion holds for a fix that
 * clamps, one that rejects the value, and one that stores nothing at all.
 */
async function expectValidCount(page) {
  const stored = await storedCount(page);
  if (stored !== null) {
    expect(Number.isInteger(Number(stored)), `stored count ${stored} is an integer`).toBe(true);
    expect(Number(stored)).toBeGreaterThanOrEqual(0);
    expect(Number(stored)).toBeLessThanOrEqual(10000);
  }
  const shown = Number(await page.locator('#particleCount').inputValue());
  expect(Number.isInteger(shown), 'the field shows an integer').toBe(true);
  expect(shown).toBeGreaterThanOrEqual(0);
  expect(shown).toBeLessThanOrEqual(10000);
}

test('B14: a negative particle count is not stored', async ({ page }) => {
  await openClassic(page);
  await typeCount(page, '-5');
  await expectValidCount(page); // today the handler stores -5 as it is
});

test('B14: a count above the default maximum (10,000) is not stored', async ({ page }) => {
  await openClassic(page);
  await typeCount(page, '20000');
  await expectValidCount(page); // today the handler stores 20000 as it is
});

test('B14: a negative count saved earlier loads as a valid one', async ({ page }) => {
  // Data an old classic wrote: the field must not show a negative count after loading.
  await openClassic(page, { 'hw.particlesCount': '-5' });
  await page.locator('#settingsBtn').click();
  await expect(page.locator('#particleCount')).toBeVisible();

  const shown = Number(await page.locator('#particleCount').inputValue());
  expect(shown).toBeGreaterThanOrEqual(0);
});
