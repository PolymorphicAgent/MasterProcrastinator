// Themes and the first-load dialogs on the preview page (v1.3.3, the brief's item 26): `/next.html` works on a copy of the real profile, so a theme
// pick must reach `mpPreview` only, no first-load dialog opens there, and About says so. Every test runs under the isolation fixture
// (tests/helpers/isolation.js): `page` is the seed and snapshot page and stays at SEED_URL, each preview page is another page of the context. The
// fixture's call spy and snapshots judge that no real storage was written; P1 also reads the real keys back by hand.
//
// Playwright's WebKit cannot store a Blob in IndexedDB: the copy's `pre2` fails and the preview store is read-only (`first-load`), so P1 runs
// reduced there (the pick shows on the page and says `THEME_NOT_SAVED`; a reload shows the copy's own theme).
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   P1   `theme.attach(adapters.local)` in preview mode (the reload shows Cyberpunk in Chromium: the engine reads the real storage)
//   P2   row 1 of `firstLoadPlan` removed (a dialog opens in the preview, or `why` is not 'preview')
//   P3   the real text used in both modes (About names no preview)

import { guard } from '../../helpers/guard.js';
import { test, expect } from '../../helpers/isolation.js';
import { PREVIEW_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import {
  firstLoadOf, flushPreview, noWebGL, openApp, readPreview, seedApp, themeState, untestable, waitBooted,
} from './support.js';

// v1.3.4: no WebGL in this spec (tests/unit/app-webgl.test.js): the particle field is not its subject, a fake clock would step a running
// field once per frame, and every test here then also shows that a page without WebGL logs and throws nothing (guard()).
test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the copy's pre2 fails, the preview store is read-only (first-load) and a pick says so instead of being stored";
const REAL_KEYS = ['hw.mp_active_theme_v1', 'hw.mp_custom_themes_v1', 'mp.settings', 'mp.welcomed', 'mp.lastSeenVersion'];
const openPreview = (context) => openApp(context, (p) => p.goto(PREVIEW_URL));

/** The Settings dialog of `p` on `tab`. */
async function openSettingsTab(p, tab) {
  await p.getByRole('button', { name: 'Open settings', exact: true }).click();
  const dialog = p.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('tab', { name: tab, exact: true }).click();
  return dialog;
}

test('P1. a pick in the preview reaches the preview copy and nothing real @smoke', async ({ page, context, isolation }, testInfo) => {
  const { blobs } = await seedApp(page, 'v1-classic-shared-files', { local: { 'hw.mp_active_theme_v1': 'cyberpunk' } });
  const realBefore = await readLocal(page, REAL_KEYS);
  expect(realBefore['hw.mp_active_theme_v1']).toBe('cyberpunk');
  await isolation.begin(page);

  const p = await openPreview(context);
  expect((await themeState(p)).id, 'the copy carries the real active theme').toBe('cyberpunk');

  const dialog = await openSettingsTab(p, 'Appearance');
  const tile = dialog.locator('.theme-tile[data-theme-id="coffee-house"]');
  await expect(tile).toHaveAttribute('aria-pressed', 'false');
  await tile.click();
  await expect(tile).toHaveAttribute('aria-pressed', 'true');
  expect((await themeState(p)).id, 'the page shows the pick at once').toBe('coffee-house');

  if (blobs) {
    await expect.poll(async () => {
      await flushPreview(p);
      return (await readPreview(p)).kv['hw.mp_active_theme_v1'] ?? null;
    }, 'the preview copy holds the pick').toBe('coffee-house');
    await expect(p.locator('.toast'), 'a stored pick says nothing').toHaveCount(0);
  } else {
    // Read-only (first-load): the pick applies to the page and says it was not saved.
    untestable(testInfo, NO_BLOB);
    const words = await p.evaluate(async () => (await import('/src/theme/engine.js')).THEME_NOT_SAVED);
    await expect(p.locator('.toast')).toHaveText(words);
  }

  // the real keys are what they were (the fixture's snapshots judge the rest of real storage when the test ends)
  expect(await readLocal(page, REAL_KEYS)).toEqual(realBefore);

  await p.reload();
  expect(await waitBooted(p)).toBe('ready');
  expect((await themeState(p)).id, blobs ? 'the reload shows the copy\'s pick' : 'the copy never took the pick: the reload shows the real profile\'s theme').toBe(blobs ? 'coffee-house' : 'cyberpunk');
  expect(await readLocal(page, REAL_KEYS)).toEqual(realBefore);
});

// P2: the preview shows no first-load dialog, whatever the copy looks like. Each shape is its own test, since a preview copy is made once per profile.
for (const shape of ['first-visit', 'returning']) {
  test(`P2. the preview opens no first-load dialog on a ${shape}-shaped copy @smoke`, async ({ page, context, isolation }) => {
    if (shape === 'returning') await seedApp(page, 'v1-classic-shared-files', { seen: false }); // no seen keys: row 4 cannot be what stops it
    await isolation.begin(page); // first-visit: an empty profile
    const p = await openPreview(context);
    await expect(p.locator('dialog[open]')).toHaveCount(0);
    expect(await firstLoadOf(p)).toMatchObject({ shown: null, why: 'preview' });
    await flushPreview(p);
    const kv = (await readPreview(p)).kv;
    expect(kv['mp.welcomed'], 'no seen key in the copy').toBeUndefined();
    expect(kv['mp.lastSeenVersion'], 'no seen key in the copy').toBeUndefined();
    await expect(p.locator('dialog[open]')).toHaveCount(0);
  });
}

test('P3. About in the preview says it works on a copy, never that its changes reach classic @smoke', async ({ page, context, isolation }) => {
  await seedApp(page, 'v1-classic-shared-files');
  await isolation.begin(page);
  const p = await openPreview(context);
  const words = await p.evaluate(async () => {
    const m = await import('/src/ui/settings/about.js');
    return { note: m.ABOUT_PREVIEW_NOTE, preview: m.CLASSIC_TEXT_PREVIEW, real: m.CLASSIC_TEXT_REAL };
  });
  const dialog = await openSettingsTab(p, 'About');
  const panel = dialog.getByRole('tabpanel', { name: 'About', exact: true });
  await expect(panel.locator('.classic')).toBeVisible(); // the panel is built (its fetches are done) before it is read
  await expect(panel.getByText(words.note, { exact: true })).toBeVisible();
  await expect(panel.getByText(words.preview, { exact: true })).toBeVisible();
  await expect(panel.getByText(words.real, { exact: true })).toHaveCount(0);
  expect(words.preview).toContain('works on a copy');
  expect(words.preview).toContain('never reach');
});
