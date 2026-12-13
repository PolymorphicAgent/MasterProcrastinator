// I2 (v1.1.4, item 25): no separate decode check before an image is shown. A stored file with a safe image magic gets its typed blob: URL in
// an <img> at once (fileInfo reads the first 32 bytes only); one that doesn't decode ends on its placeholder through the <img>'s own `error`
// (`setStoredImage`, js/utils.js), which counts only for the current draw and the current URL, sets `decodes: false` on the cached info
// object and revokes nothing. This is the one spec that stores such a file: `BROKEN_PNG`, the PNG magic and then no image.
//
// Own spec file because it turns Playwright's tracing off, and allows nothing. The config records a trace of every test
// (`trace: 'retain-on-failure'`), and the trace recorder is what reports a `connect-src` violation for the blob: URL of an image that fails to
// load ("Connecting to 'blob:...' violates ... connect-src 'self'", tests/helpers/README.md, "Tracing"). Without the recorder no browser reports
// anything: the probe that opened this part (chromium, firefox, webkit, an <img> given a blob: URL of this file, the guard with no allowance)
// found no console error and no page error. The CSP stays as it is. No trace-on spec loads such a file (bugs-b21 has none since v1.1.4).
//
// WebKit here can't store a Blob in IndexedDB (canStoreBlob is false, on Windows and on this Linux machine): the @smoke test there runs the
// reduced check, `setStoredImage` on an <img> of a blob made in the page, and says so with an `untestable` annotation.
//
// An init script records, for every <img> whose `src` attribute changes after it is in the document, the whole history of its values (a
// MutationObserver), and counts the createImageBitmap calls (a PNG makes none now).

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { KNOWN, png, waitForApp } from './files-support.js';
import { canStoreBlob, createdURLs, getCounts, liveURLs, releaseGets, watchFiles } from './files-view-support.js';
import { gotoClassic } from './ready.js';

test.use({ trace: 'off' });
guard();

const SMOKE = { tag: '@smoke' };
const BROKEN_PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 1, 2, 3, 4, 5, 6, 7, 8]; // the PNG magic, then no image
const REAL_PNG = png(8, 8, [0, 128, 255]).toString('base64');

const FILES = [
  { id: 'f_ibrk', name: 'broken.png', type: 'image/png', bytes: BROKEN_PNG },
  { id: 'f_ireal', name: 'real.png', type: 'image/png', base64: REAL_PNG },
];
const baseTask = { due: '', description: '', color: '#6d28d9', completed: false, createdAt: 1700000000100 };
const BROKEN_TASK = { ...baseTask, id: 't_ibrk', title: 'Broken', iconId: 'f_ibrk', attachments: [{ id: 'f_ibrk', name: 'broken.png', type: 'image/png' }] };
const REAL_TASK = { ...baseTask, id: 't_ireal', title: 'Real', iconId: 'f_ireal', attachments: [{ id: 'f_ireal', name: 'real.png', type: 'image/png' }] };

/** Init scripts: the history of every <img> src, and the createImageBitmap calls. Add them before the page that is to be watched loads. */
async function watchImages(page) {
  await page.addInitScript(() => {
    window.__bitmapCalls = 0;
    const create = window.createImageBitmap;
    window.createImageBitmap = function (...args) {
      window.__bitmapCalls += 1;
      return create.apply(this, args);
    };
    new MutationObserver((records) => {
      for (const m of records) (m.target.__srcs ||= [m.oldValue]).push(m.target.getAttribute('src'));
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['src'], attributeOldValue: true });
  });
}

/** Every value that the element's `src` attribute has had since it was in the document (the one it had before the first change first), or null if it never changed. */
const history = (locator) => locator.evaluate((el) => el.__srcs ?? null);
const isBlob = (v) => typeof v === 'string' && v.startsWith('blob:');

async function boot(page, { tasks, init = async () => {} }) {
  await seed(page, { local: { ...KNOWN, 'hw.tasks': tasks }, files: FILES });
  await watchFiles(page);
  await watchImages(page);
  await init(page);
  await gotoClassic(page);
  await expect(page.locator('#todoList .todo-item')).toHaveCount(tasks.length);
}

/** Every read has been delivered and the continuations that waited for them have run. */
async function settled(page) {
  await expect.poll(async () => { const c = await getCounts(page); return c.delivered === c.requested && c.held === 0; }).toBe(true);
  await page.evaluate(async () => { for (let i = 0; i < 200; i++) await Promise.resolve(); });
}

const decodesOf = (page, id) => page.evaluate(async (fileId) => (await fileInfoCache.get(fileId).info).decodes, id);
const card = (page, title) => page.locator('#todoList .todo-item', { hasText: title });

/** Where a WebKit that can't store a Blob ends the test. Returns true when it ran (the caller returns). */
async function reducedWithoutBlobs(page, testInfo) {
  await seed(page, { local: KNOWN });
  await page.goto(CLASSIC_URL);
  await waitForApp(page);
  if (await canStoreBlob(page)) return false;
  expect(testInfo.project.name, 'only WebKit is known to be unable to store a Blob in IndexedDB here').toBe('webkit');
  testInfo.annotations.push({ type: 'untestable', description: "WebKit: IndexedDB cannot store a Blob here (engine), so a stored broken PNG can't be shown from the store; only setStoredImage on an <img> of a blob made in the page is checked" });
  const out = await page.evaluate(async (bytes) => {
    const blob = new Blob([new Uint8Array(bytes)], { type: 'image/png' });
    const info = await fileInfo('f_reduced', blob);
    const before = info.decodes;
    const img = document.createElement('img');
    document.body.appendChild(img);
    setStoredImage(img, URL.createObjectURL(new Blob([blob], { type: info.kind })), info, PLACEHOLDER_ICON, () => true);
    const start = Date.now();
    while (img.getAttribute('src') !== PLACEHOLDER_ICON && Date.now() - start < 10000) await new Promise((resolve) => setTimeout(resolve, 20));
    return { kind: info.kind, before, after: info.decodes, src: img.getAttribute('src') };
  }, BROKEN_PNG);
  expect(out).toEqual({ kind: 'image/png', before: true, after: false, src: 'img/placeholder.png' });
  return true;
}

test('item 25: a stored PNG that does not decode ends on its placeholders in the list and in the dialog, and nothing calls createImageBitmap', SMOKE, async ({ page }, testInfo) => {
  test.slow();
  if (await reducedWithoutBlobs(page, testInfo)) return;
  await boot(page, { tasks: [BROKEN_TASK, REAL_TASK] });
  const placeholder = await page.evaluate(() => FILE_PLACEHOLDER_SVG);
  const broken = card(page, 'Broken');
  const real = card(page, 'Real');

  // the broken file: its icon was a blob: URL for a moment and ends on img/placeholder.png
  const icon = broken.locator('img.icon');
  await expect(icon).toHaveAttribute('src', 'img/placeholder.png');
  expect((await history(icon)).some(isBlob)).toBe(true);
  // its pill: the href is a blob: URL (waited for first, or the check proves nothing), then the thumbnail ends on the file placeholder
  const pill = broken.locator('a.attachment-pill');
  await expect(pill).toHaveAttribute('href', /^blob:/);
  const thumb = pill.locator('img');
  await expect.poll(async () => { const h = await history(thumb); return h && h.length === 3 && isBlob(h[1]) && h[2] === placeholder; }).toBe(true);
  await expect(thumb).toHaveAttribute('src', placeholder);
  // the pill's href is a live image/png URL (a pill opens the file, whatever the thumbnail does)
  const href = await pill.getAttribute('href');
  expect((await createdURLs(page)).find((c) => c.url === href)?.type).toBe('image/png');
  expect(await liveURLs(page)).toContain(href);

  // the real PNG beside it keeps its blob: URLs
  await expect(real.locator('img.icon')).toHaveAttribute('src', /^blob:/);
  await expect(real.locator('a.attachment-pill img')).toHaveAttribute('src', /^blob:/);

  // the cached info: decodes is false for the broken one and true for the real one, and no bitmap was ever made
  await settled(page);
  expect(await decodesOf(page, 'f_ibrk')).toBe(false);
  expect(await decodesOf(page, 'f_ireal')).toBe(true);
  expect(await page.evaluate(() => window.__bitmapCalls)).toBe(0);

  // the dialog opens after the list's failure: it pins the cached path, where its cards show the placeholders with no blob: in their history
  await broken.locator('.edit-btn').first().click();
  await expect(page.locator('#itemDialog')).toHaveJSProperty('open', true);
  const cards = page.locator('#attachmentPreview .preview-card img');
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0)).toHaveAttribute('src', 'img/placeholder.png');
  await settled(page);
  await expect(cards.nth(1)).toHaveAttribute('src', placeholder);
  for (const i of [0, 1]) expect(((await history(cards.nth(i))) ?? []).some(isBlob), `dialog card ${i}`).toBe(false);
  expect(await page.evaluate(() => window.__bitmapCalls)).toBe(0);
});

test('item 25: the dialog\'s own failure, in a page where the list never read the file: blob: and then the placeholder, on both cards, and the info is set', async ({ page }) => {
  await boot(page, {
    tasks: [BROKEN_TASK],
    init: (p) => p.addInitScript(() => { window.__gets.holding = true; }), // the load's reads are held
  });
  await expect.poll(async () => (await getCounts(page)).held).toBeGreaterThanOrEqual(2);
  await page.locator('#searchInput').fill('zzz'); // hides the broken task: the held reads are stale
  await expect(page.locator('#todoList .todo-item')).toHaveCount(0);
  await releaseGets(page);
  await settled(page);
  expect(await page.evaluate(() => fileInfoCache.has('f_ibrk'))).toBe(false); // the list never read the file

  const placeholder = await page.evaluate(() => FILE_PLACEHOLDER_SVG);
  await page.evaluate(() => openEditor(state.tasks.find((t) => t.id === 't_ibrk')));
  await expect(page.locator('#itemDialog')).toHaveJSProperty('open', true);
  const cards = page.locator('#attachmentPreview .preview-card img');
  await expect(cards).toHaveCount(2);
  await expect.poll(async () => { const h = await history(cards.nth(0)); return h && h.length === 3 && isBlob(h[1]) && h[2] === 'img/placeholder.png'; }).toBe(true);
  // The thumbnail shares the icon's cached info object (fileInfoCache, one entry per file id). If the icon's decode error lands before
  // the attachment loop's own record read and fileInfo have finished (under load), `decodes` is already false there, and the card keeps
  // its built placeholder with no blob: step (setStoredImage is never called for it). Both orders are right; the user sees the
  // placeholder either way. About 2.5% of repeats took the second order at 6 workers (v1.1.6 Finalize).
  await expect(cards.nth(1)).toHaveAttribute('src', placeholder);
  await expect.poll(async () => { const h = await history(cards.nth(1)); return h === null || (h.length === 3 && isBlob(h[1]) && h[2] === placeholder); }).toBe(true);
  expect(await decodesOf(page, 'f_ibrk')).toBe(false);
  expect(await page.evaluate(() => window.__bitmapCalls)).toBe(0);

  // after that failure, two more draws give the broken icon no blob: src at any moment, and make no new URL for it (the pill's own URL is the one new)
  await page.locator('#cancelItemBtn').click();
  await expect(page.locator('#itemDialog')).toHaveJSProperty('open', false);
  const made = (await createdURLs(page)).length;
  await page.locator('#searchInput').fill('');
  await expect(page.locator('#todoList .todo-item')).toHaveCount(1);
  await expect(page.locator('#todoList a.attachment-pill')).toHaveAttribute('href', /^blob:/);
  await settled(page);
  expect((await createdURLs(page)).length).toBe(made + 1);
  await page.evaluate(() => { render(); render(); });
  await settled(page);
  const icon = page.locator('#todoList img.icon');
  await expect(icon).toHaveAttribute('src', 'img/placeholder.png');
  expect(((await history(icon)) ?? []).some(isBlob)).toBe(false);
  expect((await createdURLs(page)).length).toBe(made + 1);
  expect(((await history(page.locator('#todoList .attachment-pill img'))) ?? []).some(isBlob)).toBe(false);
});

test('item 25: an error counts only for the current draw and the current URL, in the list and in the dialog', async ({ page }) => {
  await boot(page, { tasks: [REAL_TASK] });
  const icon = () => page.locator('#todoList img.icon');
  await expect(icon()).toHaveAttribute('src', /^blob:/);
  await settled(page);

  // an <img> that a render() replaced
  const stale = await icon().elementHandle();
  await page.evaluate(() => render());
  await expect(icon()).toHaveAttribute('src', /^blob:/);
  await settled(page);
  await stale.evaluate((el) => el.dispatchEvent(new Event('error')));
  expect(await decodesOf(page, 'f_ireal')).toBe(true);
  await expect(icon()).toHaveAttribute('src', /^blob:/);

  // an <img> whose src is no longer its URL
  const url = await icon().getAttribute('src');
  await icon().evaluate((el) => { el.setAttribute('src', 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='); el.dispatchEvent(new Event('error')); });
  expect(await decodesOf(page, 'f_ireal')).toBe(true);
  await expect(icon()).toHaveAttribute('src', /^data:image\/gif/); // not swapped
  await page.evaluate(() => render());
  await expect(icon()).toHaveAttribute('src', url); // the next draw shows the picture again, with the one URL

  // a dialog card after the dialog closed, and after it opened again
  await card(page, 'Real').locator('.edit-btn').first().click();
  const dialogIcon = () => page.locator('#attachmentPreview .preview-card img').first();
  await expect(dialogIcon()).toHaveAttribute('src', /^blob:/);
  const first = await dialogIcon().elementHandle();
  await page.locator('#cancelItemBtn').click();
  await expect(page.locator('#itemDialog')).toHaveJSProperty('open', false);
  await first.evaluate((el) => el.dispatchEvent(new Event('error')));
  expect(await decodesOf(page, 'f_ireal')).toBe(true);
  await card(page, 'Real').locator('.edit-btn').first().click();
  await expect(page.locator('#itemDialog')).toHaveJSProperty('open', true);
  await expect(dialogIcon()).toHaveAttribute('src', /^blob:/);
  await first.evaluate((el) => el.dispatchEvent(new Event('error'))); // the old card, while a new dialog is open
  expect(await decodesOf(page, 'f_ireal')).toBe(true);
  await expect(dialogIcon()).toHaveAttribute('src', /^blob:/);
  expect(await page.evaluate(() => window.__bitmapCalls)).toBe(0);
});

test('item 25: the same event on the current <img> with its URL sets decodes false and shows the placeholder, and revokes nothing', async ({ page }) => {
  await boot(page, { tasks: [REAL_TASK] });
  const icon = page.locator('#todoList img.icon');
  const thumb = page.locator('#todoList a.attachment-pill img');
  const pill = page.locator('#todoList a.attachment-pill');
  await expect(icon).toHaveAttribute('src', /^blob:/);
  await expect(thumb).toHaveAttribute('src', /^blob:/);
  await settled(page);
  const href = await pill.getAttribute('href');
  const revoked = () => page.evaluate(() => window.__urls.revoked.length);
  const revokedBefore = await revoked();
  const placeholder = await page.evaluate(() => FILE_PLACEHOLDER_SVG);

  await icon.evaluate((el) => el.dispatchEvent(new Event('error')));
  await expect(icon).toHaveAttribute('src', 'img/placeholder.png');
  expect(await decodesOf(page, 'f_ireal')).toBe(false);
  // the pill (the same URL) is untouched: the error of one <img> revokes nothing
  expect(await revoked()).toBe(revokedBefore);
  expect(await liveURLs(page)).toContain(href);
  await expect(pill).toHaveAttribute('href', href);
  await expect(thumb).toHaveAttribute('src', href); // its own <img> hasn't failed

  // the thumbnail's error: the file placeholder
  await thumb.evaluate((el) => el.dispatchEvent(new Event('error')));
  await expect(thumb).toHaveAttribute('src', placeholder);
  expect(await revoked()).toBe(revokedBefore);

  // every later draw of the page shows the placeholders with no blob: URL on an <img>
  await page.evaluate(() => render());
  await settled(page);
  await expect(page.locator('#todoList img.icon')).toHaveAttribute('src', 'img/placeholder.png');
  await expect(page.locator('#todoList a.attachment-pill img')).toHaveAttribute('src', placeholder);
  expect(await page.locator('#todoList img[src^="blob:"]').count()).toBe(0);
  expect(await page.locator('#todoList a.attachment-pill').getAttribute('href')).toBe(href); // the pill still opens the file
  expect(await liveURLs(page)).toContain(href);
});

test('item 25: the .icon box keeps its size (44 x 44; 36 x 36 in the narrow layout) before and after the swap to the placeholder', async ({ page }, testInfo) => {
  await boot(page, { tasks: [BROKEN_TASK], init: (p) => p.addInitScript(() => { window.__gets.holding = true; }) });
  const icon = page.locator('#todoList img.icon');
  await expect.poll(async () => (await getCounts(page)).held).toBeGreaterThanOrEqual(2);
  await expect(icon).toHaveAttribute('src', '');
  const box = () => icon.evaluate((el) => { const r = el.getBoundingClientRect(); return [r.width, r.height]; });
  const size = testInfo.project.name === 'mobile' ? [36, 36] : [44, 44]; // B26's narrow layout makes the icon 36 px
  expect(await box()).toEqual(size);
  await releaseGets(page);
  await expect(icon).toHaveAttribute('src', 'img/placeholder.png');
  expect(await box()).toEqual(size);
});
