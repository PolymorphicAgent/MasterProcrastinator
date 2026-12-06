// B14 (roadmap §10): the particle count is unbounded. Fixed in v1.1.4 (classic): the count is an integer from 0 to Max,
// Max (`hw.particlesMax`) defaults to the larger of 10,000 and the stored count, lowering Max clamps the count.
// Today classic stores whatever parseInt gives: -5 crashes the particle setup, and 20,000 is accepted as it is.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal, seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { classicVersion } from '../../helpers/classic-version.js';
import { press } from './mobile-click.js';

// A negative count makes `new Float32Array(count * 3)` in particles.js throw a RangeError (in a change handler when
// the field is edited, and in the start-up chain when it is loaded). That error is the bug's own symptom.
guard({
  allow: [{ match: /Invalid typed array length/, reason: 'B14: a negative particle count reaches new Float32Array(count * 3)' }],
});

const LOADED = classicVersion(); // classic's VERSION, so no version notes open

async function openClassic(page, extraLocal = {}) {
  await seed(page, { local: { 'hw.tasks': [], noFirstVisit: 'true', lastLoadedVersion: LOADED, ...extraLocal } });
  await page.goto(CLASSIC_URL);
  await expect(page.locator('#newItemBtn')).toBeVisible(); // visible at parse time, so this does not wait for loadLocal
  // loadLocal() awaits openDB() and only then sets #particleCount (to the stored count or 3500). A programmatic set
  // after the test typed into the field fires no change event: nothing is stored, the field shows 3500, and
  // expectValidCount() passes with the bug present. openDB() returns one shared promise, and loadLocal's continuation
  // was registered on it first, so once this resolves loadLocal has run its synchronous tail (these fixtures have no
  // tasks, so it has no later await).
  await page.evaluate(() => openDB());
}

/** Type a count into Settings > Particle Amount and leave the field, which fires its `change` handler. */
async function typeCount(page, text) {
  await press(page, '#settingsBtn');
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

test.fail('B14: a negative particle count is not stored', async ({ page }) => {
  await openClassic(page);
  await typeCount(page, '-5');
  await expectValidCount(page); // today the handler stores -5 as it is
});

test.fail('B14: a count above the default maximum (10,000) is not stored', async ({ page }) => {
  await openClassic(page);
  await typeCount(page, '20000');
  await expectValidCount(page); // today the handler stores 20000 as it is
});

test.fail('B14: a negative count saved earlier loads as a valid one', async ({ page }) => {
  // Data an old classic wrote: the field must not show a negative count after loading.
  await openClassic(page, { 'hw.particlesCount': '-5' });
  await press(page, '#settingsBtn');
  await expect(page.locator('#particleCount')).toBeVisible();

  const shown = Number(await page.locator('#particleCount').inputValue());
  expect(shown).toBeGreaterThanOrEqual(0);
});
