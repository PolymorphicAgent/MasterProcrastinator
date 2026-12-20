// The shell on the preview page (v1.3.2): /next.html works on a copy of the real profile, so the shell's controls must reach no real storage
// (the isolation fixture's call spy and snapshots), and a page that never becomes ready answers only the theme button. Both tests run under the
// isolation fixture (tests/helpers/isolation.js); `page` is the seed and snapshot page and stays at SEED_URL, each preview page is another page of
// the context. The real-mode shell tests are shell.spec.js.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   1   an `onToggleTheme` that also writes `localStorage.setItem('mp.theme', themeMode)` (the spy reports `Storage.setItem`)
//   2   `shell.ready` called before the boot's end (B shows a toast)
//   1 (v1.3.3)  the preview's 🌗 pick written with the real `localStorage` (the spy reports `Storage.setItem`); the menu's Settings item opening
//       nothing (the dialog's role and name fail); the Settings dialog left open (the later toast is not alone)

import { guard } from '../../helpers/guard.js';
import { test, expect } from '../../helpers/isolation.js';
import { PREVIEW_URL } from '../../helpers/urls.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { flushPreview, noWebGL, openApp, readPreview, seedApp, taskDialog, untestable, waitBooted } from './support.js';

// v1.3.4: no WebGL in this spec (tests/unit/app-webgl.test.js): the particle field is not its subject, a fake clock would step a running
// field once per frame, and every test here then also shows that a page without WebGL logs and throws nothing (guard()).
test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const openPreview = (context, options) => openApp(context, (p) => p.goto(PREVIEW_URL), options);

test('1. the shell in preview writes nothing real @smoke', async ({ page, context, isolation }, testInfo) => {
  const { list, blobs } = await seedApp(page, 'v1-classic-shared-files');
  await isolation.begin(page);

  // the expected counts, from the fixture's list by the brief's rules (a task unless `kind` is 'event'; done when `completed === true`)
  const objects = list.filter((x) => x !== null && typeof x === 'object' && !Array.isArray(x));
  const tasks = objects.filter((x) => x.kind !== 'event');
  const done = tasks.filter((x) => x.completed === true).length;
  const active = objects.filter((x) => x.completed !== true).length;

  const p = await openPreview(context);
  expect(await waitBooted(p)).toBe('ready');
  await expect(p.locator('#progress-text')).toHaveText(`${done} / ${tasks.length} done`);
  await expect(p.locator('#active-count')).toHaveText(String(active));
  expect([tasks.length, active, done], 'the fixture is the one the brief names: three tasks, none done').toEqual([3, 3, 0]);

  const words = await p.evaluate(async () => {
    const { THEME_NOT_SAVED } = await import('/src/theme/engine.js');
    return { THEME_NOT_SAVED };
  });
  // B12 in the preview: the pick is written to the preview's copy (mpPreview) and to nothing real (the fixture's spy and snapshots judge that).
  // Where the copy's pre2 fails (Playwright's WebKit cannot store a Blob) the preview store is read-only (first-load), the pick stays on the page
  // and says so with THEME_NOT_SAVED.
  const toggle = p.getByRole('button', { name: 'Toggle light or dark theme', exact: true });
  const savedTheme = async () => {
    await flushPreview(p);
    return (await readPreview(p)).kv['hw.mp_active_theme_v1'] ?? null;
  };
  await toggle.click();
  await expect(p.locator('html')).toHaveAttribute('data-theme', 'light');
  if (blobs) {
    await expect.poll(savedTheme, 'the first 🌗 reaches the preview copy').toBe('soft-light');
  } else {
    untestable(testInfo, "Playwright's WebKit cannot store a Blob in IndexedDB: the copy's pre2 fails, the preview store is read-only (first-load) and the pick says so instead of being stored");
    await expect(p.locator('#toasts .toast')).toHaveText(words.THEME_NOT_SAVED);
  }
  await toggle.click();
  await expect(p.locator('html')).toHaveAttribute('data-theme', 'dark');
  if (blobs) {
    await expect.poll(savedTheme, 'the second 🌗 reaches the preview copy').toBe('midnight');
    await expect(p.locator('.toast'), 'a stored pick says nothing').toHaveCount(0);
  } else {
    await expect(p.locator('#toasts .toast')).toHaveText(words.THEME_NOT_SAVED);
    await expect(p.locator('.toast')).toHaveCount(1);
  }

  // the menu's Settings item opens the dialog (v1.3.3), which Esc closes; no toast is made by it
  const more = p.getByRole('button', { name: 'More options', exact: true });
  await more.click();
  await expect(p.locator('.menu')).toHaveCount(1);
  await p.getByRole('menuitem', { name: 'Settings', exact: true }).click();
  await expect(p.locator('.menu')).toHaveCount(0);
  const dialog = p.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(dialog).toBeVisible();
  await p.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // "New task" (v1.3.7) opens the New dialog on a writable copy, and Esc closes it again (it writes nothing: the fixture's snapshots judge that). Where the
  // copy is read-only (WebKit's first-load) it shows the store's reason as a toast instead and opens no dialog; the toasts replace one another.
  await p.getByRole('button', { name: 'New task', exact: true }).click();
  if (blobs) {
    await expect(taskDialog(p)).toBeVisible();
    await expect(p.locator('.toast')).toHaveCount(0);
    await p.keyboard.press('Escape');
    await expect(taskDialog(p)).toHaveCount(0);
  } else {
    await expect(taskDialog(p)).toHaveCount(0);
    await expect(p.locator('#toasts .toast')).toHaveText(WORDS.readOnly['first-load']);
    await expect(p.locator('.toast')).toHaveCount(1);
  }
  // the fixture's teardown judges the snapshots and the spy's reports
});

test('2. a page that never gets ready answers only the theme button @smoke', async ({ page, context, isolation }) => {
  await seedApp(page, 'v1-classic-shared-files');
  await isolation.begin(page);

  const A = await openPreview(context);
  expect(await waitBooted(A)).toBe('ready');
  const B = await openPreview(context);
  expect(await waitBooted(B)).toBe('second-tab');

  // the handlers run in the click's task, so what a click did is there when the click has returned: no wait is needed
  const answered = () => B.evaluate(() => ({ toasts: document.querySelectorAll('.toast').length, menus: document.querySelectorAll('.menu').length }));
  await B.getByRole('button', { name: 'New task', exact: true }).click();
  expect(await answered(), 'New task before ready').toEqual({ toasts: 0, menus: 0 });
  await B.getByRole('button', { name: 'Open settings', exact: true }).click();
  expect(await answered(), 'the settings button before ready').toEqual({ toasts: 0, menus: 0 });
  const more = B.getByRole('button', { name: 'More options', exact: true });
  await more.click();
  expect(await answered(), 'the menu button before ready').toEqual({ toasts: 0, menus: 0 });
  await more.focus();
  await B.keyboard.press('ArrowDown');
  expect(await answered(), 'ArrowDown on the menu button before ready').toEqual({ toasts: 0, menus: 0 });
  await expect(more).toHaveAttribute('aria-expanded', 'false');

  await B.getByRole('button', { name: 'Toggle light or dark theme', exact: true }).click();
  await expect(B.locator('html')).toHaveAttribute('data-theme', 'light');
});
