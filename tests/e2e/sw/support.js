// Helpers of the app's service worker specs (v1.7.1: app.spec.js, app-update.spec.js). Not a spec itself. The sites come from tests/helpers/deploy.js; a
// worker is waited for by its state, never for a time.

import { expect } from '@playwright/test';
import { REAL_URL } from '../../helpers/urls.js';
import { waitBooted } from '../app/support.js';

/** One stored task. */
export const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });

/** The page's registration as plain data: `controlled`, whether there is one, each worker's state, and the origin's cache names. */
export const workerOf = (page) => page.evaluate(async () => {
  const reg = await navigator.serviceWorker.getRegistration();
  return {
    controlled: navigator.serviceWorker.controller !== null,
    registered: reg !== undefined,
    installing: reg?.installing?.state ?? null,
    waiting: reg?.waiting?.state ?? null,
    active: reg?.active?.state ?? null,
    caches: (await caches.keys()).sort(),
  };
});

/** The build of the module the page runs. */
export const buildOf = (page) => page.evaluate(async () => (await (await import('/src/main.js')).boot).build);

/** The verdict of the page's last check, or null before the first. */
export const verdictOf = (page) => page.evaluate(async () => (await (await import('/src/main.js')).boot).updates.state().last?.verdict ?? null);

const lastAt = (page) => page.evaluate(async () => (await (await import('/src/main.js')).boot).updates.state().last?.at ?? 0);

/** Open `url` on a seeded page and wait until it is ready and its first check has answered. */
export async function openReady(page, url = REAL_URL) {
  await page.goto(url);
  expect(await waitBooted(page)).toBe('ready');
  await expect.poll(() => verdictOf(page), 'the first check answered').not.toBeNull();
}

/** Wait until the page's registration has an active worker (the first install is over). */
export async function waitActive(page) {
  await expect.poll(async () => (await workerOf(page)).active, 'a worker is active').toBe('activated');
}

/** Open the app twice, so that the second load is a controlled one. */
export async function openControlled(page) {
  await openReady(page);
  await waitActive(page);
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  expect((await workerOf(page)).controlled).toBe(true);
  await expect.poll(() => verdictOf(page), 'the check answered').not.toBeNull();
}
