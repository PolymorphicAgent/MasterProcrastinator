// Where service workers are blocked the app has none (v1.7.1, item 4): every project but `sw` blocks them (playwright.config.js), so `register()` resolves
// undefined and all other specs run without a worker. This test runs in all seven of those projects.
//
// Mutation it must fail on (shown once in a scratch copy, never committed): `register()`'s result used unchecked.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { noWebGL, seedList, waitBooted } from '../app/support.js';

guard();

test('with service workers blocked the app runs without one: no controller and no registration after a check and a reload, and a clean console', { tag: ['@smoke', '@forcedark', '@nowebgl'] }, async ({ page, context }) => {
  await noWebGL(context);
  const warned = page.waitForEvent('console', (message) => /Service Worker registration blocked/.test(message.text()));
  await seedList(page, []);
  await page.goto(REAL_URL);
  const state = () => page.evaluate(async () => {
    const { updates } = await (await import('/src/main.js')).boot;
    return { verdict: updates.state().last?.verdict ?? null, served: updates.worker().served };
  });
  for (const step of ['the first load', 'after a reload']) {
    if (step === 'after a reload') await page.reload();
    expect(await waitBooted(page), step).toBe('ready');
    await expect.poll(async () => (await state()).verdict, `${step}: the check answered`).toBe('same');
    await warned; // the app asked for the registration, and Playwright said no
    expect((await state()).served).toBe(false);
    expect(await page.evaluate(async () => [navigator.serviceWorker?.controller ?? null, (await navigator.serviceWorker?.getRegistration()) ?? null]), step).toEqual([null, null]);
  }
});
