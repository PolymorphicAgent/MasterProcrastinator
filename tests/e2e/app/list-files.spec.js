// How the new app's cards show stored files (v1.3.6, item 13; roadmap sections 3 and 7, B21, B30): the icon and the attachment pills come from the blob
// cache, which sniffs a file's kind from its bytes and never from its stored type or name. Real mode at `/` with files seeded into IndexedDB, in the
// three Chromium projects (the engines that run the Blob puts; the shown list's own `@smoke` checks are list.spec.js L1).
//
// What a test sees: an SVG icon is rasterized to a `data:image/png` URL (an off-screen Image, never in the document); a stored "PNG" whose bytes are HTML
// shows `img/placeholder.png` and makes no `blob:` URL for the icon; a pill's `href` is an object URL of a copy typed `application/octet-stream`
// (recorded when it is made: `watchBlobTypes` wraps `URL.createObjectURL`), so every kind downloads, with the stored name; a safe PNG icon's `src` is a
// copy typed `image/png`; a missing record is an `(unavailable)` pill. No test fetches a `blob:` URL (`connect-src 'self'` refuses it).
//
// The whole file runs with tracing off: the trace recorder reports a `connect-src` violation for the revoked `blob:` URL of an image that fails to load
// as an SVG (as `untrusted-svg-error.spec.js` and `files.spec.js` do); nothing is allowed in the guard.
//
// Mutation each test must fail on (shown once in a scratch copy, never committed; the progress Log names it):
//   a pill `href` of a typed copy instead of `application/octet-stream` (the recorded type of the HTML pill)

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { WORDS } from '../../../src/ui/list-model.js';
import {
  blobSizes, blobTypes, cardOfApp, imagesSettled, noWebGL, seedList, waitBooted, watchBlobTypes,
} from './support.js';

test.use({ trace: 'off' });

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#336699"/></svg>';
const HTML = '<!doctype html><html><body><script>window.__pwned = 1</script><h1>not an image</h1></body></html>';
const FAKE = '<!doctype html><html><body><script>window.__pwned = 2</script><h1>a PNG, they said</h1><p>padding</p></body></html>'; // another length than HTML

const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });

const FILES = [
  { id: 'f_svgicon01', name: 'logo.svg', type: 'image/svg+xml', text: SVG },
  { id: 'f_htmlpng01', name: 'fake.png', type: 'image/png', text: FAKE },
  { id: 'f_pngicon01', name: 'dot.png', type: 'image/png', base64: PNG },
  { id: 'f_htmlatt01', name: 'page.html', type: 'text/html', text: HTML },
  { id: 'f_pngatt001', name: 'photo.png', type: 'image/png', base64: PNG },
];

const LIST = [
  item('t_svg', 'SVG icon', { iconId: 'f_svgicon01' }),
  item('t_fake', 'HTML posing as a PNG', { iconId: 'f_htmlpng01' }),
  item('t_png', 'PNG icon', { iconId: 'f_pngicon01' }),
  item('t_att', 'Attachments', {
    attachments: [
      { id: 'f_htmlatt01', name: 'page.html', type: 'text/html' },
      { id: 'f_pngatt001', name: 'photo.png', type: 'image/png' },
      { id: 'f_gone00001', name: 'gone.txt', type: 'text/plain' },
    ],
  }),
];

async function open(page) {
  await seedList(page, LIST, { files: FILES });
  await watchBlobTypes(page);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await expect(page.locator('#list .card')).toHaveCount(4);
  await imagesSettled(page);
}

const thumb = (page, title) => cardOfApp(page, title).first().locator('img.thumb');

test('F1. an SVG icon is shown as a rasterized PNG data URL, never as itself', async ({ page }) => {
  await open(page);
  await expect(thumb(page, 'SVG icon')).toHaveAttribute('src', /^data:image\/png;base64,/);
  expect(await thumb(page, 'SVG icon').evaluate((img) => img.naturalWidth), 'the picture decoded').toBeGreaterThan(0);
  // the rasterizer loads the SVG through an object URL in an off-screen Image; no element of the document ever shows or links one
  const types = await blobTypes(page);
  const shown = await page.locator('#list').evaluate((el) => [...el.querySelectorAll('[src], [href]')].map((n) => n.getAttribute('src') ?? n.getAttribute('href')));
  expect(shown.length).toBeGreaterThan(0);
  for (const url of shown) expect(types[url] ?? null, `${url.slice(0, 40)} is not an SVG object URL`).not.toBe('image/svg+xml');
});

test('F2. a "PNG" whose bytes are HTML shows the placeholder and makes no blob URL for the icon', async ({ page }) => {
  await open(page);
  await expect(thumb(page, 'HTML posing as a PNG')).toHaveAttribute('src', 'img/placeholder.png');
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
  // the bytes of the fake PNG never became an object URL (the icon is the placeholder; a rasterized other image is a data URL, made with no URL)
  expect(Object.values(await blobSizes(page)), 'no object URL holds the fake PNG\'s bytes').not.toContain(Buffer.byteLength(FAKE));
  expect(Object.values(await blobTypes(page)), 'no object URL was typed text/html').not.toContain('text/html');
});

test('F3. a safe PNG icon is a blob URL of a copy typed image/png', async ({ page }) => {
  await open(page);
  const src = await thumb(page, 'PNG icon').getAttribute('src');
  expect(src).toMatch(/^blob:/);
  expect((await blobTypes(page))[src]).toBe('image/png');
  expect(await thumb(page, 'PNG icon').evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
});

test('F4. a pill downloads whatever it holds: its href is a copy typed application/octet-stream, and the file keeps its stored name', async ({ page }) => {
  await open(page);
  const card = cardOfApp(page, 'Attachments').first();
  const html = card.locator('a.attachment-pill[download="page.html"]');
  const png = card.locator('a.attachment-pill[download="photo.png"]');
  await expect(html).toHaveAttribute('rel', 'noopener noreferrer');
  const types = await blobTypes(page);
  const htmlHref = await html.getAttribute('href');
  const pngHref = await png.getAttribute('href');
  expect(htmlHref).toMatch(/^blob:/);
  expect(types[htmlHref], 'the HTML pill\'s copy is typed octet-stream').toBe('application/octet-stream');
  expect(types[pngHref], 'so is the image\'s: a pill never opens a file in a tab').toBe('application/octet-stream');
  const [download] = await Promise.all([page.waitForEvent('download'), html.click()]);
  expect(download.suggestedFilename()).toBe('page.html');
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
  expect(new URL(page.url()).pathname, 'the page stayed where it was').toBe(REAL_URL);
  // the safe image's pill shows its own small picture
  await expect(png.locator('img')).toHaveAttribute('src', /^blob:/);
});

test('F5. a missing record is an (unavailable) pill and the other pills still link', async ({ page }) => {
  await open(page);
  const card = cardOfApp(page, 'Attachments').first();
  await expect(card.locator('span.attachment-pill')).toHaveText(`gone.txt ${WORDS.unavailable}`);
  await expect(card.locator('a.attachment-pill')).toHaveCount(2);
  await expect(card.locator('span.attachment-pill a, span.attachment-pill[href]')).toHaveCount(0);
});
