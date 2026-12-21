// The switch-over's fault test (v1.3.9, Part 5, S10): a browser that chose classic, and a /v1/ that does not answer. On the test's own server (the
// `swServer` fixture of tests/helpers/swserver.js, outside the `sw` project, so its pages stay uncontrolled) `/__dev/fault`'s `v1-missing` makes every
// request under /v1/ a 404, which the server answers with its fixed page (server/lib/v1page.mjs): "The classic version isn't available right now" and a
// link, "Open the new version", to `/?v2`. A browser that chose classic must always have a way back (D26):
//
//   S10  with the choice '1' and `v1-missing` on, the root lands on the /v1/ page; its link opens the new app (`?v2`, `ready`); About's "Always open
//        classic" is on, and turning it off removes the key; with the fault off /v1/ is classic again.
//
// Mutations it must fail on (shown once in a scratch copy, never committed; the progress Log names them): the `v1-missing` hook removed from
// create-server.mjs (the root lands on classic, no page); the page's link href `/` (no `?v2`: the boot script bounces the new app away again).

import { test, expect } from '../../helpers/swserver.js';
import { guard } from '../../helpers/guard.js';
import { readLocal } from '../../helpers/seed.js';
import { REAL_URL, V1_URL } from '../../helpers/urls.js';
import { V1_PAGE_LINK_HREF, V1_PAGE_LINK_TEXT } from '../../../server/lib/v1page.mjs';
import { ALWAYS_CLASSIC_TEXT } from '../../../src/ui/settings/about.js';
import { waitForLoaded } from '../classic/ready.js';
import { noWebGL, seedApp, waitBooted } from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

// The /v1/ page is a 404 on purpose: the browser logs a main-frame 404 as a console error.
guard({
  allow: [{ match: /Failed to load resource: the server responded with a status of 404/, kind: 'console.error', reason: "S10's /v1/ answers 404 on purpose" }],
});

const KEY = 'mp.classic';
const stored = async (page) => (await readLocal(page, [KEY]))[KEY] ?? null;
const here = (page) => new URL(page.url());

test('S10. the choice \'1\' and a /v1/ that is missing: the root lands on the /v1/ page, its link opens the new app, About\'s switch off removes the key, and with the fault off /v1/ is classic again', async ({ page, swServer }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop only (the brief)');
  await seedApp(page, 'v1-classic-shared-files', { local: { [KEY]: '1' } });
  await swServer.fault('v1-missing', true);

  // the root bounces to /v1/, which is missing: the server's page, a 404
  await page.goto(REAL_URL);
  await page.waitForURL((u) => u.pathname === V1_URL);
  await expect(page.getByRole('heading', { name: "The classic version isn't available right now", exact: true })).toBeVisible();
  await expect(page.locator('body')).toContainText("This page of the classic version couldn't be loaded. Your tasks are safe in this browser.");
  expect(await page.evaluate(async () => (await fetch(location.href, { cache: 'no-store' })).status), 'the page is the server\'s 404 answer').toBe(404);
  expect(await page.locator('script').count(), 'the page has no script').toBe(0);
  expect(await stored(page), 'nothing changed the choice').toBe('1');

  // its link opens the new app
  const link = page.getByRole('link', { name: V1_PAGE_LINK_TEXT, exact: true });
  await expect(link).toHaveAttribute('href', V1_PAGE_LINK_HREF);
  await link.click();
  await page.waitForURL((u) => u.pathname === REAL_URL && u.searchParams.has('v2'));
  expect(await waitBooted(page)).toBe('ready');
  expect(await stored(page), 'the page\'s link is not the choice').toBe('1');

  // About's switch is on (the choice is '1'); off removes the key
  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(dialog).toBeVisible();
  await page.getByRole('tab', { name: 'About', exact: true }).click();
  const choice = dialog.getByRole('switch', { name: ALWAYS_CLASSIC_TEXT, exact: true });
  await expect(choice).toBeChecked();
  await choice.click();
  await expect(choice).not.toBeChecked();
  await expect.poll(() => stored(page)).toBeNull();

  // the fault off: /v1/ is classic again
  await swServer.fault('v1-missing', false);
  await page.goto(V1_URL);
  await waitForLoaded(page);
  expect(here(page).pathname).toBe(V1_URL);
  await expect(page.locator('.todo-item')).toHaveCount(3);
});
