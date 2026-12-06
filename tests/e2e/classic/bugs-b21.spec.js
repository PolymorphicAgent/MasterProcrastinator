// B21 (roadmap §10): an imported HTML or SVG file, opened from its pill or icon, runs script on the site. The blob URL
// that classic puts on an attachment pill (href) and on a task icon (img src) is a same-origin object URL of the stored
// file's own type, so opened as a page, an HTML or SVG file runs with the site's origin. Fixed in v1.1.3: only a safe
// list of types opens in a tab, everything else downloads as application/octet-stream, and icons of other types
// (SVG included) are drawn into a canvas.
//
// The user's way to open these URLs in a tab is the browser's own menu ("Open link/image in new tab"), which a test can't
// click. The test takes the real URL from the page and opens it from the page with a target=_blank link click, which is the same
// navigation. The files' scripts set a localStorage flag: it is set only if the file ran as a page on the site's origin.
// Both files are in IndexedDB as an import stores them (seed()).

import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal, seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { classicVersion } from '../../helpers/classic-version.js';

guard();

const fixture = JSON.parse(fs.readFileSync(new URL('../../fixtures/v1-bug-b21.json', import.meta.url), 'utf8'));
const LOADED = classicVersion(); // classic's VERSION, so no version notes open

async function open(page) {
  await seed(page, { local: { 'hw.tasks': fixture.tasks, noFirstVisit: 'true', lastLoadedVersion: LOADED }, files: fixture.files });
  await page.goto(CLASSIC_URL);
  await expect(page.locator('#todoList .todo-item')).toHaveCount(2);
}

const flags = async (page) => {
  const stored = await readLocal(page, fixture.flags);
  return Object.fromEntries(fixture.flags.map((k) => [k, stored[k] ?? null]));
};

/**
 * Wait (up to 3 s) for the flag `key` to appear in the opener's localStorage, then return it. A write made by the popup's
 * renderer reaches another renderer's localStorage a moment later, so a read straight after the popup's 'load' can still
 * see null (it did, once in a repeat run). Where the file does not run (a fixed app), the 3 s pass and the flag is null.
 */
async function flagAfterOpen(page, key) {
  await expect
    .poll(async () => (await flags(page))[key], { timeout: 3000 })
    .not.toBeNull()
    .catch(() => {});
  return (await flags(page))[key];
}

/**
 * Open `url` in a new tab from the page (same navigation as the browser's "open in new tab"), and let it load.
 * The outcome is a popup page (a document the site would run), a download, or nothing; the first of the two events ends the
 * wait (up to 10 s, which a loaded machine needs: a 5 s wait once missed a slow popup and the test passed by accident).
 * The popup event fires for the initial about:blank, so the wait is for its real URL, and then for 'load', by which time
 * its inline scripts have run.
 */
async function openInNewTab(page, url) {
  const first = Promise.race([
    page.waitForEvent('popup', { timeout: 10_000 }).then((popup) => ({ popup })),
    page.waitForEvent('download', { timeout: 10_000 }).then((download) => ({ download })),
  ]).catch(() => ({}));
  await page.evaluate((u) => {
    const a = document.createElement('a');
    a.href = u;
    a.target = '_blank';
    a.click();
  }, url);
  const { popup } = await first;
  if (popup) {
    await popup.waitForURL(/^(blob|https?|data):/, { timeout: 10_000 }).catch(() => {}); // a download never gets a URL
    await popup.waitForLoadState('load').catch(() => {});
  }
  return popup ?? null;
}

test.fail('B21: opening an imported HTML attachment from its pill does not run its script on the site', async ({ page }) => {
  await open(page);
  const pill = page.locator('#todoList .todo-item', { hasText: 'Has an HTML attachment' }).locator('a.attachment-pill');
  // classic fills href in once it has read the file from IndexedDB (a later version may leave it empty or use another kind of
  // URL). A read of the same record through classic's own getFileRecord comes after theirs in IndexedDB's queue, so once it
  // returns, the href is there if it ever will be. (A fixed 3 s wait for it once ran out on a loaded machine, the click was
  // skipped, and the test passed by accident.)
  await page.evaluate(() => getFileRecord('f_b21html'));
  await expect.poll(() => pill.getAttribute('href'), { timeout: 3000 }).not.toBeNull().catch(() => {});
  expect(await flags(page)).toEqual({ B21_html_ran: null, B21_svg_ran: null });

  const href = await pill.getAttribute('href');
  if (href) await openInNewTab(page, href);

  expect(await flagAfterOpen(page, 'B21_html_ran')).toBeNull(); // today the file runs as a page of the site
});

test.fail('B21: opening an imported SVG icon in a tab does not run its script on the site', async ({ page }) => {
  await open(page);
  const icon = page.locator('#todoList .todo-item', { hasText: 'Has an SVG icon' }).locator('img.icon');
  await expect.poll(() => icon.getAttribute('src'), { timeout: 3000 }).toMatch(/^(blob|data):/);
  // Drawn as an <img>, the SVG's script never runs; it is the page it is opened as that is the problem.
  await expect.poll(() => icon.evaluate((el) => el.complete && el.naturalWidth > 0)).toBe(true);
  expect(await flags(page)).toEqual({ B21_html_ran: null, B21_svg_ran: null });

  const src = await icon.getAttribute('src');
  await openInNewTab(page, src);

  expect(await flagAfterOpen(page, 'B21_svg_ran')).toBeNull();
});
