// Shared by the bugs-b01 .. bugs-b11, bugs-o2 and bugs-o3 specs (the bugs1 part of v1.1.0).

import fs from 'node:fs';
import { test } from '@playwright/test';

/** A fixture from tests/fixtures/ (data, never code): `{ local, files }` for seed(), or an export file. */
export const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), 'utf8'));

/** The raw bytes of a fixture (for setInputFiles). */
export const fixtureBuffer = (name) => fs.readFileSync(new URL(`../../fixtures/${name}`, import.meta.url));

/**
 * Click an element. On the mobile project classic's layout is about 879 px wide on the 390 px screen (the header's buttons
 * sit outside the header's own box) and Playwright's pointer clicks there land on whatever overlaps the button (the
 * header's brand, the dialog's own box). So on mobile the click event is dispatched on the element itself; elsewhere a
 * real click is made. Specs that test the keyboard don't use it.
 */
export function tap(locator) {
  return test.info().project.name === 'mobile' ? locator.dispatchEvent('click') : locator.click();
}

/** Let pending work, and any error it throws, arrive. */
export const settle = (page, ms = 300) => page.evaluate((t) => new Promise((r) => setTimeout(r, t)), ms);

/** A valid 1x1 PNG. */
export const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
