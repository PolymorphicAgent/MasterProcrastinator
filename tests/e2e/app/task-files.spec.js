// How the task dialog shows, stages and downloads files (v1.3.7, items 11 and 12; roadmap sections 3 and 7; B21, B30): a file is shown by its bytes and never by
// its label, nothing opens in a tab, a stored attachment downloads as `application/octet-stream`, and a staged file (not stored yet) has no link and is shown
// through the dialog's own blob cache. Real mode at `/` in the three Chromium projects; TF3 is `@smoke` (Firefox too, and WebKit gated on `canStoreBlob`:
// an `untestable` annotation, since WebKit's store is read-only without Blob storage).
//
// The whole file runs with tracing off: the trace recorder reports a `connect-src` violation for the revoked `blob:` URL of an image that fails to load as an
// SVG (as list-files.spec.js and untrusted-svg-error.spec.js say); nothing is allowed in the guard. The types of the object URLs are recorded when they are made
// (`watchBlobTypes`); no spec fetches a `blob:` URL (`connect-src 'self'`).
//
// The B21 check (v1.1.3's standard, as bugs-b21.spec.js): for each pill click, Enter on a focused pill and a click on the icon's preview, no new page opens in
// the context, no frame of any page is a document typed text/html, application/xhtml+xml or image/svg+xml other than the app's own page, and a pill gives a
// `download` event.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   TF2  a staged picture made with `URL.createObjectURL(file)`;  a staged icon read with `FileReader.readAsDataURL(file)` and given to the icon
//   TF1, TF3  `downloadURL()` of blobs.js making a copy typed by the record instead of `application/octet-stream`
//   TF5  the staged row's ✕ removing the row with no focus move (the focus falls to the page)
//   TF4  classic's `pillBlobType` giving a text file a copy typed text/html (the picked HTML then runs on the origin)
//   TF2  (v1.4.4) "+ Save current" (icon) not blocked with no icon

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readFiles, readLocal } from '../../helpers/seed.js';
import { openClassic } from '../classic/store-support.js';
import { hostileSeed } from '../classic/files-view-support.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { TASK_WORDS } from '../../../src/ui/task-model.js';
import { TILE_WORDS } from '../../../src/ui/tile-model.js';
import fs from 'node:fs';
import {
  blobSizes, blobTypes, canStoreBlob, cardOfApp, imagesSettled, noWebGL, openEdit, pickFiles, saveCurrentIconButton, seedList, storeIdle, storedList, taskDialog, untestable,
  waitBooted, watchBlobTypes,
} from './support.js';

test.use({ trace: 'off' });

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const SMOKE = { tag: '@smoke' };
/** What a page of the site may not be loaded as: a document that can run script. */
const SCRIPTABLE = ['text/html', 'application/xhtml+xml', 'image/svg+xml'];
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PLACEHOLDER = 'img/placeholder.png';
const hostile = JSON.parse(fs.readFileSync(new URL('../../fixtures/v1-hostile-files.json', import.meta.url), 'utf8'));
const b21 = JSON.parse(fs.readFileSync(new URL('../../fixtures/v1-bug-b21.json', import.meta.url), 'utf8'));

const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });
const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const lengthOfDataURL = (url) => Buffer.from(url.slice(url.indexOf(',') + 1), 'base64').length;

/** Seed `list` with `files`, record the blob types and open `/`, ready. Resolves `{ blobs }`. */
async function open(page, list, files) {
  const { blobs } = await seedList(page, list, { files });
  await watchBlobTypes(page);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  return { blobs };
}

/** Every `src` and `href` of the dialog and of the list. */
const shownUrls = (page) => page.evaluate(() => [...document.querySelectorAll('#list [src], #list [href], dialog [src], dialog [href]')].map((n) => n.getAttribute('src') ?? n.getAttribute('href')));

/** The pictures of the dialog and of the list have not changed for five frames in a row (a file read that ends late would show here). */
const picturesSettled = (page) => page.waitForFunction(() => {
  const sign = () => [...document.querySelectorAll('#list img, dialog img')].map((el) => `${el.getAttribute('src')}|${el.complete}`).join('\n');
  const now = sign();
  if (window.__picSig !== now) {
    window.__picSig = now;
    window.__picStable = 0;
    return false;
  }
  window.__picStable = (window.__picStable ?? 0) + 1;
  return window.__picStable >= 5;
}, null, { polling: 'raf', timeout: 30_000 });

/** No shown object URL is typed SVG or HTML, no shown data URL is an SVG or HTML, and no object URL of the page is ever typed text/html. */
async function noScriptableUrl(page, what) {
  await picturesSettled(page);
  const types = await blobTypes(page);
  for (const url of await shownUrls(page)) {
    expect(url, `${what}: no data URL of an SVG or HTML`).not.toMatch(/^data:(image\/svg\+xml|text\/html|application\/xhtml)/i);
    const type = types[url] ?? null;
    expect(type, `${what}: ${url.slice(0, 40)} is not an SVG or HTML object URL`).not.toBe('image/svg+xml');
    expect(type, `${what}: ${url.slice(0, 40)}`).not.toBe('text/html');
  }
  expect(Object.values(types), `${what}: no object URL was ever typed text/html`).not.toContain('text/html');
}

/**
 * The B21 check: click each pill (a download event under its stored name when `names` says so), Enter on each focused pill (another), a click on the icon's
 * preview, and then no new page in the context, no document typed as a scriptable one beyond the app's own page, and the page where it was.
 */
async function b21Check(page, context, { pills, icon = null, names = null }) {
  const opened = [];
  const onPage = (p) => opened.push(p);
  context.on('page', onPage);
  const url = page.url();
  try {
    for (let i = 0; i < pills.length; i += 1) {
      const pill = pills[i];
      const [download] = await Promise.all([page.waitForEvent('download'), pill.click()]);
      if (names !== null) expect(download.suggestedFilename()).toBe(names[i]);
      await pill.focus();
      await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
    }
    if (icon !== null) await icon.click();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  } finally {
    context.off('page', onPage);
  }
  expect(opened, 'no page was opened').toHaveLength(0);
  expect(page.url(), 'the page stayed where it was').toBe(url);
  const documents = [];
  for (const p of context.pages()) for (const frame of p.frames()) documents.push({ page: p === page && frame === p.mainFrame(), type: await frame.evaluate(() => document.contentType) });
  for (const d of documents.filter((x) => !x.page)) expect(SCRIPTABLE, 'no frame is a scriptable document').not.toContain(d.type);
  expect(documents.filter((d) => d.page)).toHaveLength(1);
}

const hostileFiles = () => {
  const { local, files } = hostileSeed();
  return { list: local['hw.tasks'], files };
};

test('TF1. the hostile fixture in the dialog: pictures only for real images, pills download, nothing opens, names are text', async ({ page, context }) => {
  const { list, files } = hostileFiles();
  await open(page, list, files);
  await imagesSettled(page);
  const HTML_LEN = lengthOfDataURL(hostile.tasks.find((t) => t.id === 't_h_html').attachments[0].dataURL);

  // the SVG icon: a data:image/png (rasterized), the SVG attachment: the placeholder
  let dialog = await openEdit(page, 'SVG attachment and SVG icon');
  await expect(dialog.locator('img.task-icon')).toHaveAttribute('src', /^data:image\/png;base64,/);
  await expect(dialog.locator('.task-files li img')).toHaveAttribute('src', PLACEHOLDER);
  await expect(dialog.locator('.task-files a.attachment-pill')).toHaveCount(1);
  await noScriptableUrl(page, 'SVG icon and attachment');
  await b21Check(page, context, { pills: [dialog.locator('.task-files a.attachment-pill')], icon: dialog.locator('img.task-icon') });
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();

  // the HTML as the icon: the placeholder, and no link
  dialog = await openEdit(page, 'HTML as the icon');
  await expect(dialog.locator('img.task-icon')).toHaveAttribute('src', PLACEHOLDER);
  await expect(dialog.locator('.task-icon-caption')).toHaveText(TASK_WORDS.currentIcon);
  await noScriptableUrl(page, 'HTML as the icon');
  await b21Check(page, context, { pills: [], icon: dialog.locator('img.task-icon') });
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();

  // the HTML attachment downloads under its stored name
  dialog = await openEdit(page, 'HTML attachment');
  const pill = dialog.locator('.task-files a.attachment-pill');
  await expect(pill).toHaveAttribute('download', 'page.html');
  await expect(pill).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(pill).toHaveAttribute('href', /^blob:/);
  await noScriptableUrl(page, 'HTML attachment');
  await b21Check(page, context, { pills: [pill], names: ['page.html'] });
  expect(await page.evaluate(() => window.__pwned), 'no script ran').toBeUndefined();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();

  // markup in a name is text, a long name wraps, a PNG that is HTML gets no picture
  dialog = await openEdit(page, 'Hostile names and types');
  const rows = dialog.locator('.task-files li');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText('<img src=x onerror="window.__pwned=\'name\'">.txt');
  await expect(dialog.locator('img[onerror]')).toHaveCount(0);
  await expect(rows.nth(2).locator('img')).toHaveAttribute('src', PLACEHOLDER);
  const wide = await dialog.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return [...el.querySelectorAll('.task-files li, .task-files li *')].filter((n) => n.getBoundingClientRect().right > box.right + 1).length;
  });
  expect(wide, 'the 300-character name wraps inside the dialog').toBe(0);
  await noScriptableUrl(page, 'hostile names');
  await b21Check(page, context, { pills: await dialog.locator('.task-files a.attachment-pill').all() });
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();

  expect(await page.evaluate(() => window.__pwned), 'no hostile markup or script ran').toBeUndefined();
  // every object URL that holds the HTML bytes is the octet-stream download copy
  const types = await blobTypes(page);
  const holders = Object.entries(await blobSizes(page)).filter(([, size]) => size === HTML_LEN).map(([url]) => types[url]);
  expect(holders.length, 'the HTML bytes were made into download copies').toBeGreaterThan(0);
  for (const type of holders) expect(type).toBe('application/octet-stream');
});

const SVG_SCRIPT = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" onload="window.__pwned=\'svg\'"><script>window.__pwned = \'svg\'</script><rect width="40" height="40" fill="#336699"/></svg>';
const HTML_SCRIPT = '<!doctype html><title>x</title><script>window.__pwned = "html"</script><h1>file</h1>';

test('TF2. picked files: no link before Save; an SVG icon is a PNG data URL; an HTML or SVG attachment shows the placeholder; a PNG labelled text/html shows its bytes as image/png; the records keep the labels', async ({ page, context }) => {
  await open(page, [item('t_pick', 'Picked')], []);
  const dialog = await openEdit(page, 'Picked');
  const f = (name) => dialog.getByRole('button', { name, exact: true });
  // Changes on purpose in v1.4.4: the Icon field has "+ Save current", blocked (and saying why) while there is no icon to save
  const saveIcon = saveCurrentIconButton(dialog);
  await expect(saveIcon).toHaveAttribute('aria-disabled', 'true');
  await expect(saveIcon).toHaveAttribute('title', TILE_WORDS.chooseIcon);
  await pickFiles(page, TASK_WORDS.upload, { name: 'icon.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(SVG_SCRIPT) });
  await expect(saveIcon).not.toHaveAttribute('aria-disabled', 'true');
  await pickFiles(page, TASK_WORDS.addFiles, [
    { name: 'page.html', mimeType: 'text/html', buffer: Buffer.from(HTML_SCRIPT) },
    { name: 'image.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(SVG_SCRIPT) },
    { name: 'png-as-html.dat', mimeType: 'text/html', buffer: Buffer.from(PNG, 'base64') },
  ]);
  const rows = dialog.locator('.task-file.new');
  await expect(rows).toHaveCount(3);
  await expect(dialog.locator('.task-icon-caption')).toHaveText('icon.svg');
  // no link: nothing of a staged file is stored, so nothing can be downloaded
  await expect(dialog.locator('.task-files a')).toHaveCount(0);
  await expect(dialog.locator('[href]')).toHaveCount(0);
  await expect(dialog.locator('img.task-icon')).toHaveAttribute('src', /^data:image\/png;base64,/);
  await expect(rows.nth(0).locator('img')).toHaveAttribute('src', PLACEHOLDER);
  await expect(rows.nth(1).locator('img')).toHaveAttribute('src', PLACEHOLDER);
  const fake = rows.nth(2).locator('img');
  await expect(fake).toHaveAttribute('src', /^blob:/);
  const types = await blobTypes(page);
  expect(types[await fake.getAttribute('src')], 'the PNG is shown from a copy typed by its bytes').toBe('image/png');
  await noScriptableUrl(page, 'staged files');
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();

  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(toastOf(page)).toHaveText(`${WORDS.saved('Picked')}Undo`);
  await storeIdle(page);
  const stored = (await storedList(page)).find((t) => t.id === 't_pick');
  expect(stored.attachments.map((a) => [a.name, a.type])).toEqual([['page.html', 'text/html'], ['image.svg', 'image/svg+xml'], ['png-as-html.dat', 'text/html']]);
  const records = await readFiles(page);
  const byId = Object.fromEntries(records.map((r) => [r.id, r]));
  expect(byId[stored.iconId]).toMatchObject({ name: 'icon.svg', type: 'image/svg+xml' });
  for (const a of stored.attachments) expect(byId[a.id], a.name).toMatchObject({ name: a.name, type: a.type });
  // the card: the raster and three download pills, none of them a scriptable document
  await imagesSettled(page);
  const card = cardOfApp(page, 'Picked').first();
  await expect(card.locator('img.thumb')).toHaveAttribute('src', /^data:image\/png;base64,/);
  const pills = card.locator('a.attachment-pill');
  await expect(pills).toHaveCount(3);
  const tab = await blobTypes(page);
  for (const pill of await pills.all()) expect(tab[await pill.getAttribute('href')], 'a download copy').toBe('application/octet-stream');
  await noScriptableUrl(page, 'the saved card');
  await b21Check(page, context, { pills: await pills.all() });
  expect(await readLocal(page, ['B21_html_ran', 'B21_svg_ran'])).toEqual({});
});

test('TF3. the v1.1.3 hostile pair through open, preview and download: nothing opens, nothing runs @smoke', SMOKE, async ({ page, context }, testInfo) => {
  const { blobs } = await open(page, b21.tasks, b21.files);
  if (!blobs) {
    untestable(testInfo, "Playwright's WebKit cannot store a Blob in IndexedDB: the store is read-only (first-load) and the files cannot be seeded, so the dialog's preview and download of a stored file cannot be run here (proven in Chromium and Firefox)");
    expect(await canStoreBlob(page)).toBe(false);
    return;
  }
  await imagesSettled(page);
  // the card first, then the dialog of each task
  const cardPill = cardOfApp(page, 'Has an HTML attachment').first().locator('a.attachment-pill');
  await expect(cardPill).toHaveAttribute('href', /^blob:/);
  await b21Check(page, context, { pills: [cardPill] });

  let dialog = await openEdit(page, 'Has an HTML attachment');
  const pill = dialog.locator('.task-files a.attachment-pill');
  await expect(pill).toHaveAttribute('download', 'page.html');
  await b21Check(page, context, { pills: [pill], names: ['page.html'] });
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();

  dialog = await openEdit(page, 'Has an SVG icon');
  await expect(dialog.locator('img.task-icon')).toHaveAttribute('src', /^data:image\/png;base64,/);
  await b21Check(page, context, { pills: [], icon: dialog.locator('img.task-icon') });
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(taskDialog(page)).toHaveCount(0);

  await noScriptableUrl(page, 'the v1-bug-b21 pair');
  expect(await readLocal(page, ['B21_html_ran', 'B21_svg_ran']), 'neither file ran on the origin').toEqual({});
});

test('TF5. ✕ on a staged file with the keyboard keeps the focus in the dialog: the next row\'s button, else the previous row\'s, else Add files…', async ({ page }) => {
  await open(page, [item('t_focus', 'Focus')], []);
  const dialog = await openEdit(page, 'Focus');
  await pickFiles(page, TASK_WORDS.addFiles, [1, 2, 3].map((n) => ({ name: `f${n}.txt`, mimeType: 'text/plain', buffer: Buffer.from(`f${n}`) })));
  await expect(dialog.locator('.task-file.new')).toHaveCount(3);
  const x = (n) => dialog.getByRole('button', { name: TASK_WORDS.removeFile(`f${n}.txt`), exact: true });
  await x(2).focus();
  await page.keyboard.press('Enter');
  await expect(dialog.locator('.task-file.new')).toHaveCount(2);
  await expect(x(3), 'the next row').toBeFocused();
  await page.keyboard.press('Enter');
  await expect(x(1), 'no next row: the previous one').toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog.locator('.task-file.new')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: TASK_WORDS.addFiles, exact: true }), 'no row left').toBeFocused();
});

test('TF4. (B21 across the apps) an HTML file picked as text/plain and an SVG with script picked as image/svg+xml, saved here, do not run when classic opens them', async ({ page, context }) => {
  const FLAG_HTML = '<!doctype html><title>f</title><script>localStorage.setItem("B21_html_ran", "1")</script><h1>file</h1>';
  const FLAG_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><script>localStorage.setItem("B21_svg_ran", "1")</script><rect width="40" height="40" fill="#336699"/></svg>';
  await open(page, [item('t_x', 'Across')], []);
  const dialog = await openEdit(page, 'Across');
  await pickFiles(page, TASK_WORDS.upload, { name: 'icon.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(FLAG_SVG) });
  await pickFiles(page, TASK_WORDS.addFiles, { name: 'notes.html', mimeType: 'text/plain', buffer: Buffer.from(FLAG_HTML) });
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(toastOf(page)).toHaveText(`${WORDS.saved('Across')}Undo`);
  await storeIdle(page);
  const stored = (await storedList(page)).find((t) => t.id === 't_x');
  expect(stored.attachments.map((a) => [a.name, a.type])).toEqual([['notes.html', 'text/plain']]);

  const classic = await openClassic(context);
  const row = classic.locator('#todoList .todo-item', { hasText: 'Across' });
  await expect(row).toHaveCount(1);
  const pill = row.locator('a.attachment-pill');
  await expect(pill).toHaveCount(1);
  await expect(pill).toHaveAttribute('href', /^blob:/);
  const icon = row.locator('img.icon');
  await expect(icon).toHaveAttribute('src', /^data:image\/png/);

  // opened from its pill by a click (a download) and as a link in a new tab; the icon is a data URL, which has nothing to open
  const opened = [];
  context.on('page', (p) => opened.push(p));
  const [download] = await Promise.all([classic.waitForEvent('download'), pill.click()]);
  expect(download.suggestedFilename()).toBe('notes.html');
  const href = await pill.getAttribute('href');
  const outcome = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ kind: 'timeout' }), 15_000);
    const done = (value) => { clearTimeout(timer); resolve(value); };
    const onDownload = () => done({ kind: 'download' });
    classic.on('download', onDownload);
    context.on('page', (popup) => {
      popup.on('download', onDownload);
      popup.waitForLoadState('load').then(() => popup.evaluate(() => ({ origin: location.origin, contentType: document.contentType }))).then((where) => done({ kind: 'page', ...where }), () => done({ kind: 'dead' }));
    });
    classic.evaluate((h) => { const a = document.createElement('a'); a.href = h; a.target = '_blank'; a.click(); }, href);
  });
  if (outcome.kind === 'page') expect(SCRIPTABLE, 'a page of the site is never a scriptable document').not.toContain(outcome.contentType);
  expect(outcome.kind, 'an octet-stream copy is saved, not shown').not.toBe('timeout');
  await classic.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  for (const p of context.pages()) for (const frame of p.frames()) {
    if (p === classic || p === page) { if (frame === p.mainFrame()) continue; }
    expect(SCRIPTABLE, 'no scriptable document in the context').not.toContain(await frame.evaluate(() => document.contentType).catch(() => 'closed'));
  }
  expect(await readLocal(classic, ['B21_html_ran', 'B21_svg_ran']), 'neither file ran on the origin').toEqual({});
  expect(await classic.evaluate(() => window.__pwned)).toBeUndefined();
});
