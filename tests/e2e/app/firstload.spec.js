// The first-load dialogs of the new app (v1.3.3, the brief's item 25): About for a first-time visitor, "Welcome to the new look" for a returning user,
// What's new after an update, and everything that must NOT open one. Real mode only (`/`); the preview never shows one (themes-preview.spec.js
// P2). These are not preview tests: they use `test` from @playwright/test and need no isolation fixture (real storage is the point).
//
// `firstLoadOf(page)` (support.js) is `await boot.firstLoad` as plain data: the promise settles when the dialog it opened has closed (the keys are
// written then), so a test that sees a dialog closes it before it asks.
//
// Playwright's WebKit cannot store a Blob in IndexedDB: on a non-empty profile the `pre2` fails and the store is read-only (`first-load`), so no dialog
// can open there. F1 (an empty profile, no `pre2`) runs in full in every engine; F2 runs reduced in WebKit (an `untestable` annotation). The rest run
// in the three Chromium projects only (only F1 and F2 are @smoke).
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   F1   `NOT_COUNTED_KEYS` of migrate.js without `mp.lastSeenVersion` (the reload lists a `b_daily_` record); the About body without `tabindex` (caught at the
//        check that the body holds the focus after two Tabs, before PageDown)
//   F2   Welcome's `mark` without `welcomed` (`mp.welcomed` stays absent); (v1.3.8) a fourth paragraph or buttons drawn with no copy (`prepare` offering without the `present` check)
//   F3   `markSeen` not run on close (the reload shows the notes again)
//   F4   row 3 of `firstLoadPlan` removed
//   F5   `returning` read from `lastLoadedVersion` (a parse that throws)
//   F6   `returning` from `noFirstVisit` alone
//   F7   the mark only on the action (a close by Esc or the cross marks nothing)
//   F8   the mark on `'unavailable'`
//   F9   row 2 of `firstLoadPlan` removed (a dialog opens and its mark is refused)
//   F10  row 6 of `firstLoadPlan` removed
//   F11  the `topDialog()` check removed; the menu check removed (the menu variant fails)

import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { REPO_ROOT } from '../../helpers/paths.js';
import { readLocal } from '../../helpers/seed.js';
import { firstLoadOf, noWebGL, realRecordIds, seedApp, stampOf, untestable, waitBooted } from './support.js';

// v1.3.4: no WebGL in this spec (tests/unit/app-webgl.test.js): the particle field is not its subject, a fake clock would step a running
// field once per frame, and every test here then also shows that a page without WebGL logs and throws nothing (guard()).
test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard({
  allow: (testInfo) => (testInfo.title.startsWith('F8')
    ? [{ match: /Failed to load resource|status of 500|500 \(Internal Server Error\)/, kind: 'console.error', reason: 'v1.3.3 F8: the notes fail on purpose (page.route answers 500)' }]
    : []),
});

const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the pre2 fails and the store is read-only (first-load), so no first-load dialog can open";
const SEEN_KEYS = ['mp.welcomed', 'mp.lastSeenVersion'];
const THEME_KEYS = ['hw.mp_active_theme_v1', 'hw.mp_custom_themes_v1', 'mp.settings'];
// v1.4.0: the notes the page fetches last are the stamp's minor's, so the route, the seeded patch version and F3's notes follow `src/version.js` (they hold
// before and after Finalize's stamp: `1.4.0` would turn a seeded `1.3.0` into a new minor; a prerelease of the minor stays below every patch of it)
const MINOR = stampOf().version.split('.').slice(0, 2).join('.');
const NOTES_ROUTE = `**/version-readmes/${MINOR}.md`;

const ABOUT_TITLE = 'About Master Procrastinator';
const WELCOME_TITLE = 'Welcome to the new look';
const WHATSNEW_TITLE = "What's new";

const openReal = async (page) => {
  await page.goto(REAL_URL);
  return waitBooted(page);
};
const dialogNamed = (page, name) => page.getByRole('dialog', { name, exact: true });
const anyDialog = (page) => page.locator('dialog[open]');
/**
 * `firstLoadOf` for a test that expects the dialog NOT to open: if one did open, the promise would wait for a close that nobody makes, so the wait is
 * bounded and says `{ shown: 'still-open' }` (a failing result, in seconds, instead of the 60 s test timeout).
 */
const firstLoadNoDialog = (page) => page.evaluate(async () => {
  const { boot } = await import('/src/main.js');
  const b = await boot;
  const pending = new Promise((resolve) => setTimeout(() => resolve({ shown: 'still-open', why: 'pending', saved: null }), 5000));
  const r = await Promise.race([b.firstLoad, pending]);
  return { shown: r.shown, why: r.why, saved: r.saved };
});
const seenOf = (page) => readLocal(page, SEEN_KEYS);
const themeKeysOf = (page) => readLocal(page, THEME_KEYS);

test('F1. a first visit shows About only, marks the version and takes no backup @smoke', async ({ page }) => {
  // an empty profile: no keys, no database (a first-time visitor)
  expect(await openReal(page)).toBe('ready');
  const dialog = dialogNamed(page, ABOUT_TITLE);
  await expect(dialog).toBeVisible();
  await expect(anyDialog(page), 'About alone').toHaveCount(1);
  expect(await seenOf(page), 'nothing is marked while the dialog is open').toEqual({});
  // a dialog that opens by itself leaves the focus on its title, never on a button
  await expect(dialog.getByRole('heading', { name: ABOUT_TITLE })).toBeFocused();

  // At 390 px the body is the scroller and the keyboard reaches it: Tab from the title goes to the cross and then to the body (item 16).
  await page.setViewportSize({ width: 390, height: 844 });
  const body = dialog.locator('.dlg-body');
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(body).toBeFocused();
  expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight), 'the About text is longer than the 390 px dialog').toBe(true);
  expect(await body.evaluate((el) => el.scrollTop)).toBe(0);
  await page.keyboard.press('PageDown');
  await expect.poll(() => body.evaluate((el) => el.scrollTop), 'PageDown scrolls the focused body').toBeGreaterThan(0);

  await dialog.getByRole('button', { name: 'Get started', exact: true }).click();
  await expect(anyDialog(page)).toHaveCount(0);
  expect(await firstLoadOf(page)).toEqual({ shown: 'about', why: 'first-visit', saved: true });
  const stamp = stampOf();
  expect(await seenOf(page)).toEqual({ 'mp.lastSeenVersion': stamp.version }); // About marks the version only; Welcome sets mp.welcomed

  // a reload shows nothing, and the seen key did not make the profile non-empty (item 3): no backup of nothing
  await page.setViewportSize({ width: 1440, height: 900 });
  expect(await openReal(page)).toBe('ready');
  await expect(anyDialog(page)).toHaveCount(0);
  expect(await firstLoadOf(page)).toEqual({ shown: null, why: 'seen', saved: null });
  // (the store's own `shadow` copy of the empty list is not a backup of anything the profile holds: only pre2, prerelease and daily are judged)
  const kinds = ((await realRecordIds(page)) ?? []).filter((id) => id.startsWith('b_')).map((id) => id.split('_')[1]);
  expect(kinds.filter((k) => k !== 'shadow'), 'no pre2, prerelease or daily backup on an empty profile').toEqual([]);
});

test('F2. a returning user is welcomed once @smoke', async ({ page }, testInfo) => {
  const { blobs } = await seedApp(page, 'v1-classic-shared-files', { seen: false });
  const themesBefore = await themeKeysOf(page);
  expect(await openReal(page)).toBe('ready');

  if (!blobs) {
    // The pre2 fails, the store is read-only: no dialog can record that it was seen, so none opens, and nothing of the seen or theme keys is written.
    untestable(testInfo, NO_BLOB);
    await expect(anyDialog(page)).toHaveCount(0);
    expect(await firstLoadOf(page)).toEqual({ shown: null, why: 'read-only', saved: null });
    expect(await seenOf(page)).toEqual({});
    expect(await themeKeysOf(page)).toEqual(themesBefore);
    return;
  }

  const dialog = dialogNamed(page, WELCOME_TITLE);
  await expect(dialog).toBeVisible();
  await expect(anyDialog(page), 'Welcome alone').toHaveCount(1);
  expect(await seenOf(page), 'nothing is marked while the dialog is open').toEqual({});
  // v1.3.8 (item 19): with no preview copy Welcome's body is v1.3.3's, three paragraphs and no offer (data-copy.spec.js C6 has the copy's)
  await expect(dialog.locator('.dlg-body p')).toHaveCount(3);
  // Changes on purpose in v2.0.0 (R1-5-2): the second paragraph said the app "is still being built"
  await expect(dialog.locator('.dlg-body p').nth(1)).toHaveText('The guide is in Settings ⚙️ › About.');
  await expect(dialog).not.toContainText('still being built');
  await expect(dialog.locator('.welcome-copy')).toHaveCount(0);
  await expect(dialog.getByRole('button')).toHaveCount(2); // the cross and Get started: no Export it or Delete it now
  await dialog.getByRole('button', { name: 'Get started', exact: true }).click();
  await expect(anyDialog(page)).toHaveCount(0);
  expect(await firstLoadOf(page)).toEqual({ shown: 'welcome', why: 'returning', saved: true });
  expect(await seenOf(page)).toEqual({ 'mp.welcomed': '1', 'mp.lastSeenVersion': stampOf().version });

  expect(await openReal(page)).toBe('ready');
  await expect(anyDialog(page)).toHaveCount(0);
  expect(await firstLoadOf(page)).toEqual({ shown: null, why: 'seen', saved: null });
});

test("F3. What's new shows once", async ({ page }) => {
  await seedApp(page, 'v1-classic-shared-files', { local: { 'mp.welcomed': '1', 'mp.lastSeenVersion': '1.2.5' } });
  expect(await openReal(page)).toBe('ready');
  const dialog = dialogNamed(page, WHATSNEW_TITLE);
  await expect(dialog).toBeVisible();
  await expect(anyDialog(page), "What's new alone").toHaveCount(1);
  await expect(dialog.getByRole('heading', { name: 'The new look' })).toBeVisible(); // the 1.3 notes
  // v1.4.0: and the notes of the stamp's minor (1.3's own before the stamp, 1.4's after it): their first `##` heading
  const first = /^## (.+)$/m.exec(fs.readFileSync(`${REPO_ROOT}/version-readmes/${MINOR}.md`, 'utf8'))[1].trim();
  await expect(dialog.getByRole('heading', { name: first, exact: true }).first()).toBeVisible();
  expect((await seenOf(page))['mp.lastSeenVersion'], 'nothing is marked while the dialog is open').toBe('1.2.5');
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(anyDialog(page)).toHaveCount(0);
  expect(await firstLoadOf(page)).toEqual({ shown: 'whatsnew', why: 'update', saved: true });
  expect(await seenOf(page)).toEqual({ 'mp.welcomed': '1', 'mp.lastSeenVersion': stampOf().version });

  expect(await openReal(page)).toBe('ready');
  await expect(anyDialog(page)).toHaveCount(0);
  expect(await firstLoadOf(page)).toEqual({ shown: null, why: 'seen', saved: null });
});

test('F4. a rollback shows nothing and leaves the key', async ({ page }) => {
  await seedApp(page, 'v1-classic-shared-files', { local: { 'mp.welcomed': '1', 'mp.lastSeenVersion': '99.0.0' } });
  expect(await openReal(page)).toBe('ready');
  await expect(anyDialog(page)).toHaveCount(0);
  expect(await firstLoadOf(page)).toEqual({ shown: null, why: 'rollback', saved: null });
  expect(await seenOf(page)).toEqual({ 'mp.welcomed': '1', 'mp.lastSeenVersion': '99.0.0' });
});

// B4: classic's `lastLoadedVersion` is read by nobody here; a missing or unparseable one must not stop the returning user's Welcome.
for (const [label, value] of [['absent', null], ['unparseable', '{']]) {
  test(`F5. B4: Welcome shows with lastLoadedVersion ${label}`, async ({ page }) => {
    await seedApp(page, 'v1-classic-shared-files', { seen: false, local: { lastLoadedVersion: value } });
    const stored = await readLocal(page, ['noFirstVisit', 'lastLoadedVersion']);
    expect(stored.noFirstVisit).toBe('true');
    expect(stored.lastLoadedVersion).toBe(value === null ? undefined : value);
    expect(await openReal(page)).toBe('ready');
    await expect(dialogNamed(page, WELCOME_TITLE)).toBeVisible(); // a page error would fail the guard
    await expect(anyDialog(page)).toHaveCount(1);
  });
}

test('F6. a returning user by tasks only (no noFirstVisit) is welcomed', async ({ page }) => {
  await seedApp(page, 'v1-classic-shared-files', { seen: false, local: { noFirstVisit: null } });
  expect((await readLocal(page, ['noFirstVisit'])).noFirstVisit).toBeUndefined();
  expect(await openReal(page)).toBe('ready');
  await expect(dialogNamed(page, WELCOME_TITLE)).toBeVisible(); // About would be the first-time visitor's
  await expect(anyDialog(page)).toHaveCount(1);
});

// Esc and the cross close a dialog as the action does: the seen keys are written when it closes, by any way.
for (const way of ['Esc', 'the cross']) {
  test(`F7. ${way} closes Welcome and marks it as the action does`, async ({ page }) => {
    await seedApp(page, 'v1-classic-shared-files', { seen: false });
    expect(await openReal(page)).toBe('ready');
    const dialog = dialogNamed(page, WELCOME_TITLE);
    await expect(dialog).toBeVisible();
    if (way === 'Esc') await page.keyboard.press('Escape');
    else await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(anyDialog(page)).toHaveCount(0);
    expect(await firstLoadOf(page)).toEqual({ shown: 'welcome', why: 'returning', saved: true });
    expect(await seenOf(page)).toEqual({ 'mp.welcomed': '1', 'mp.lastSeenVersion': stampOf().version });
  });
}

test('F8. notes that fail to load show nothing and mark nothing, and What\'s new comes back on a later load', async ({ page }) => {
  await seedApp(page, 'v1-classic-shared-files', { local: { 'mp.welcomed': '1', 'mp.lastSeenVersion': '1.2.5' } });
  await page.route(NOTES_ROUTE, (route) => route.fulfill({ status: 500, contentType: 'text/plain', body: 'no' }));
  expect(await openReal(page)).toBe('ready');
  expect(await firstLoadOf(page)).toEqual({ shown: null, why: 'unavailable', saved: null });
  await expect(anyDialog(page)).toHaveCount(0);
  expect(await seenOf(page)).toEqual({ 'mp.welcomed': '1', 'mp.lastSeenVersion': '1.2.5' });

  await page.unroute(NOTES_ROUTE);
  expect(await openReal(page)).toBe('ready');
  await expect(dialogNamed(page, WHATSNEW_TITLE)).toBeVisible();
});

test('F9. a read-only store opens no dialog and writes no seen or theme key', async ({ page }) => {
  // a returning profile with no seen keys, so row 4 ("seen") cannot be what stops the dialog: only row 2 does
  await seedApp(page, 'v1-classic-shared-files', { seen: false, local: { 'hw.schema': '3' } });
  const themesBefore = await themeKeysOf(page);
  expect(await openReal(page)).toBe('ready');
  await expect(page.locator('#app-status')).toHaveText(/Read-only \(schema-newer\)\.$/);
  await expect(anyDialog(page)).toHaveCount(0);
  expect(await firstLoadOf(page)).toEqual({ shown: null, why: 'read-only', saved: null });
  expect(await seenOf(page)).toEqual({});
  expect(await themeKeysOf(page)).toEqual(themesBefore);
});

test('F10. a patch raises the key silently', async ({ page }) => {
  await seedApp(page, 'v1-classic-shared-files', { local: { 'mp.welcomed': '1', 'mp.lastSeenVersion': `${MINOR}.0-rc.1` } });
  expect(await openReal(page)).toBe('ready');
  await expect(anyDialog(page)).toHaveCount(0);
  expect(await firstLoadOf(page)).toEqual({ shown: null, why: 'patch', saved: true });
  expect(await seenOf(page)).toEqual({ 'mp.welcomed': '1', 'mp.lastSeenVersion': stampOf().version });
});

// F11: the notes arrive after the user has opened Settings, or the menu: a modal over either would be wrong, so nothing opens and nothing is marked.
for (const holder of ['Settings', 'the menu']) {
  test(`F11. busy: ${holder} is open when the notes arrive`, async ({ page }) => {
    await seedApp(page, 'v1-classic-shared-files', { local: { 'mp.welcomed': '1', 'mp.lastSeenVersion': '1.2.5' } });
    let release;
    const released = new Promise((resolve) => { release = resolve; });
    let held;
    const requested = new Promise((resolve) => { held = resolve; });
    await page.route(NOTES_ROUTE, async (route) => {
      held();
      await released;
      await route.continue();
    });
    expect(await openReal(page)).toBe('ready');
    await requested; // the request is on its way and held: the dialog cannot open before the test has opened its own

    if (holder === 'Settings') {
      await page.getByRole('button', { name: 'Open settings', exact: true }).click();
      await expect(dialogNamed(page, 'Settings')).toBeVisible();
    } else {
      await page.getByRole('button', { name: 'More options', exact: true }).click();
      await expect(page.locator('.menu[role="menu"]')).toHaveCount(1);
    }
    release();

    expect(await firstLoadNoDialog(page)).toEqual({ shown: null, why: 'busy', saved: null });
    expect((await seenOf(page))['mp.lastSeenVersion']).toBe('1.2.5');
    await expect(dialogNamed(page, WHATSNEW_TITLE)).toHaveCount(0);
    if (holder === 'Settings') {
      await expect(anyDialog(page)).toHaveCount(1);
      await expect(dialogNamed(page, 'Settings')).toBeVisible();
    } else {
      await expect(anyDialog(page)).toHaveCount(0);
      await expect(page.locator('.menu[role="menu"]'), 'the menu is still open').toHaveCount(1);
    }
  });
}
