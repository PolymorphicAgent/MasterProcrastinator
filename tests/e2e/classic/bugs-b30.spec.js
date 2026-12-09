// B30 (found in v1.1.2's Finalize, fixed in v1.1.3): a file read that resolves after the list was drawn again made an object URL for a
// card that was already gone, and kept it until the draw after that. Every load draws the list at least twice before any file read
// resolves (loadLocal's first draw and initApp's), so a load kept twice the object URLs it showed; a load that moves inline data also
// draws at the move's commit. Now each render() takes a generation, and a continuation of an older generation draws nothing and makes
// no URL.
//
// An init script (files-view-support.js) records URL.createObjectURL and URL.revokeObjectURL, and counts the `get` requests on the
// `files` store whose handler the page has been given. The checks: the URLs created minus those revoked are exactly the blob: URLs
// that the document shows. Before the fix a plain load had 4 live and 2 shown.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { KNOWN, png, task, waitForApp } from './files-support.js';
import { createdURLs, getCounts, holdGets, liveURLs, releaseGets, shownURLs, watchFiles } from './files-view-support.js';

guard();

const PNG_BYTES = png(8, 8, [0, 128, 255]);
const PNG_DATA = `data:image/png;base64,${PNG_BYTES.toString('base64')}`;
const png64 = PNG_BYTES.toString('base64');

async function open(page, { tasks, files = [] }) {
  await seed(page, { local: { ...KNOWN, 'hw.tasks': tasks }, files });
  await watchFiles(page);
  await page.goto(CLASSIC_URL);
  await waitForApp(page);
}

const icon = (page) => page.locator('.todo-item .icon');
const pill = (page) => page.locator('.todo-item .attachment-pill');

/** The URLs the document shows are blob: URLs on the icon and on the pill, and these are all of them. */
async function expectLiveEqualsShown(page, expectedCount) {
  await expect.poll(async () => [...(await liveURLs(page))].sort(), { message: 'the live object URLs are exactly the ones in the document' }).toEqual([...(await shownURLs(page))].sort());
  expect((await shownURLs(page)).length).toBe(expectedCount);
}

test('B30: a plain load keeps exactly the object URLs it shows (2), not 4', async ({ page }) => {
  await open(page, {
    tasks: [task('t_b30', 'One', { iconId: 'f_b30ico', attachments: [{ id: 'f_b30att', name: 'a.png', type: 'image/png' }] })],
    files: [{ id: 'f_b30ico', name: 'i.png', type: 'image/png', base64: png64 }, { id: 'f_b30att', name: 'a.png', type: 'image/png', base64: png64 }],
  });
  await expect(icon(page)).toHaveAttribute('src', /^blob:/);
  await expect(pill(page)).toHaveAttribute('href', /^blob:/);
  // two reads per draw (the icon's and the pill's), two draws before any read resolves: wait until every one has been delivered
  await expect.poll(async () => (await getCounts(page)).delivered).toBeGreaterThanOrEqual(4);
  expect((await getCounts(page)).held).toBe(0);
  await expectLiveEqualsShown(page, 2);
  expect(await liveURLs(page)).toHaveLength(2); // the fix of B30: today (before it) 4 live, 2 shown
  expect((await createdURLs(page)).length).toBeLessThanOrEqual(2); // the draws of an older generation made none
});

test('B30: a load that moves inline data keeps exactly the object URLs it shows', async ({ page }) => {
  await open(page, {
    tasks: [task('t_b30inl', 'Legacy', { iconDataURL: PNG_DATA, iconName: 'i.png', iconType: 'image/png', attachments: [{ name: 'a.png', type: 'image/png', dataURL: PNG_DATA }] })],
  });
  // the move's commit draws the list, and so does initApp's draw: both read the icon and the attachment
  await expect(icon(page)).toHaveAttribute('src', /^blob:/);
  await expect(pill(page)).toHaveAttribute('href', /^blob:/);
  await expect.poll(async () => (await getCounts(page)).delivered).toBeGreaterThanOrEqual(4);
  await expectLiveEqualsShown(page, 2);
  expect(await liveURLs(page)).toHaveLength(2);
});

test('B30: reads held across two renders: the first draw makes no URL when they are released', async ({ page }) => {
  await open(page, {
    tasks: [task('t_b30h', 'Held', { iconId: 'f_b30ico', attachments: [{ id: 'f_b30att', name: 'a.png', type: 'image/png' }] })],
    files: [{ id: 'f_b30ico', name: 'i.png', type: 'image/png', base64: png64 }, { id: 'f_b30att', name: 'a.png', type: 'image/png', base64: png64 }],
  });
  await expect(pill(page)).toHaveAttribute('href', /^blob:/);
  await expect.poll(async () => (await getCounts(page)).delivered).toBeGreaterThanOrEqual(4);
  const before = (await getCounts(page)).requested;

  await holdGets(page);
  await page.evaluate(() => render()); // draw A: its two reads are held
  await expect.poll(async () => (await getCounts(page)).requested).toBe(before + 2);
  await page.evaluate(() => { window.__gets.holding = false; }); // disarm
  await page.evaluate(() => render()); // draw B: its reads are delivered at once
  // the second draw's elements have their final src and href (the first draw's continuations were registered first on the same reads
  // and cache promises, so they have run by the time these have)
  await expect(icon(page)).toHaveAttribute('src', /^blob:/);
  await expect(pill(page)).toHaveAttribute('href', /^blob:/);
  await expect.poll(async () => (await getCounts(page)).held).toBe(2);
  const shown = await shownURLs(page);
  await releaseGets(page);
  await expect.poll(async () => (await getCounts(page)).held).toBe(0);
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100))); // the released continuations have run
  expect(await shownURLs(page)).toEqual(shown); // draw B is what is still shown
  expect((await liveURLs(page)).sort()).toEqual([...shown].sort());
});
