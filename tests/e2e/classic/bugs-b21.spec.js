// B21 (roadmap §10): an imported HTML or SVG file, opened from its pill or icon, ran script on the site. The blob URL that classic put
// on an attachment pill (href) and on a task icon (img src) was a same-origin object URL of the stored file's own type, so opened as
// a page, an HTML or SVG file ran with the site's origin. Fixed in v1.1.3 (item 10): a file's kind comes from its bytes and its
// Blob's own type; only a safe list (PNG, JPEG, GIF, WebP, AVIF, PDF, plain text) opens in a tab, every other kind is an
// application/octet-stream copy that downloads, and an icon that is an SVG (or an image/* that its bytes don't back up) is
// rasterized to a PNG.
//
// The user's way to open these URLs in a tab is the browser's own menu ("Open link in new tab"), which a test can't click. The test
// takes the real URL from the page and opens it from the page with a target=_blank link click, which is the same navigation. The
// fixture files' scripts set a localStorage flag; the CSP already keeps it unset, so no test here asserts on it: what is asserted is
// what a document is loaded as (`document.contentType`) and whether a download came instead.
//
// A popup is read from positive evidence only:
//  - the URL is read and opened in one task of the page. classic's render() builds new pills whose href is filled in later (on a tab
//    switch, after a drag or a save) and, from v1.1.4, revokes the URL of a file that no drawn card reads any more, so a read and a click
//    in separate steps can hit a revoked URL or an href that is still empty;
//  - a popup on the site's origin (blob: or http) is a document: it is read inside the popup;
//  - a download means nothing ran; a popup on the browser's error page (a URL revoked in the meantime) is opened again, at most
//    three times, then the test throws. An attempt that gives neither a document nor a download in time is opened again the same way
//    (under eight workers a popup can stay blank for a long while); the tests get three times the default timeout (test.slow()).
// "No URL at all" is the one outcome without a popup (a dangling pill has no href; an icon's `src` is a data: URL or a path).
//
// Engines. The B21 tests are @smoke. Playwright's WebKit on Windows can't store a Blob in IndexedDB, so there they run the reduced
// check (reducedWithoutBlobs): `fileKind` on blobs made in the page, and an octet-stream object URL opened through a target=_blank
// link. The rest is Chromium-family only in what it asserts (the popup of a PDF).

import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { classicVersion } from '../../helpers/classic-version.js';
import { KNOWN, png, waitForApp } from './files-support.js';
import { gotoClassic } from './ready.js';
import { canStoreBlob, createdURLs, getCounts, holdGets, liveURLs, releaseGets, watchFiles } from './files-view-support.js';

guard();

const SMOKE = { tag: '@smoke' };
const fixture = JSON.parse(fs.readFileSync(new URL('../../fixtures/v1-bug-b21.json', import.meta.url), 'utf8'));
const hostile = JSON.parse(fs.readFileSync(new URL('../../fixtures/v1-hostile-files.json', import.meta.url), 'utf8'));
const LOADED = classicVersion(); // classic's VERSION, so no version notes open

const OPEN_TIMEOUT = 15_000; // per attempt: a loaded machine needs this (a 5 s wait once missed a slow popup, a 10 s one did too)
const ATTEMPTS = 3;

/** What a page of the site may not be loaded as: a document that can run script. A download, or an image, is what a fixed app gives. */
const SCRIPTABLE = ['text/html', 'application/xhtml+xml', 'image/svg+xml'];

const PNG_BYTES = png(8, 8, [0, 128, 255]);
const PDF_TEXT = '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n';
const HTML_TEXT = fixture.files[0].text;

/** A stored file of every kind that the page must tell apart, as the task "Every kind" (and the fixture's own two tasks). */
const KINDS = [
  { id: 'f_kpng', name: 'blue.png', type: 'image/png', base64: PNG_BYTES.toString('base64'), copy: 'image/png' },
  { id: 'f_ktxt', name: 'notes.txt', type: 'text/plain', text: 'café notes\n', copy: 'text/plain;charset=utf-8' },
  { id: 'f_kpdf', name: 'doc.pdf', type: 'application/pdf', text: PDF_TEXT, copy: 'application/pdf' },
  { id: 'f_khtml', name: 'page.html', type: 'text/html', text: HTML_TEXT, copy: 'application/octet-stream' },
  { id: 'f_ksvg', name: 'image.svg', type: 'image/svg+xml', text: fixture.files[1].text, copy: 'application/octet-stream' },
  { id: 'f_kbin', name: 'data.bin', type: 'application/octet-stream', bytes: [0, 1, 2, 253, 254, 255], copy: 'application/octet-stream' },
  { id: 'f_kfake', name: 'looks-like-png.png', type: 'image/png', text: HTML_TEXT, copy: 'application/octet-stream' }, // an HTML file labelled as a PNG
  { id: 'f_kmis', name: 'png-as-html.dat', type: 'text/html', base64: PNG_BYTES.toString('base64'), copy: 'image/png' }, // a PNG labelled as HTML: the bytes win
];

const kindsTask = {
  id: 't_kinds',
  title: 'Every kind',
  due: '',
  description: '',
  color: '#6d28d9',
  iconId: null,
  attachments: [...KINDS.map(({ id, name, type }) => ({ id, name, type })), { id: 'f_kgone', name: 'gone.txt', type: 'text/plain' }],
  completed: false,
  createdAt: 1700000000100,
};

/** The two tasks of the fixture, the task with one file of every kind, and a dangling attachment (no record). */
const seedData = () => ({
  local: { ...KNOWN, 'hw.tasks': [...fixture.tasks, kindsTask] },
  files: [...fixture.files, ...KINDS],
});

async function boot(page, { watch = false } = {}) {
  // Every document of the context records the CSP violations it gets, so a popup's can be read: the init script runs before the
  // document's own scripts, and the browser (not the page) injects it, so the CSP doesn't block it.
  await page.context().addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__cspViolations.push({ effectiveDirective: e.effectiveDirective, blockedURI: e.blockedURI, disposition: e.disposition });
    });
  });
  await seed(page, seedData());
  if (watch) await watchFiles(page);
  await gotoClassic(page);
  await expect(page.locator('#todoList .todo-item')).toHaveCount(3);
}

/**
 * Where a WebKit that can't store a Blob ends the test: the page is on classic (empty storage), the probe says the engine can't, and
 * the reduced check runs. Returns true when it ran (the caller returns), false when the full test can run.
 */
async function reducedWithoutBlobs(page, testInfo) {
  await seed(page, { local: KNOWN });
  await page.goto(CLASSIC_URL);
  await waitForApp(page);
  if (await canStoreBlob(page)) return false;
  expect(testInfo.project.name, 'only WebKit on Windows is known to be unable to store a Blob in IndexedDB').toBe('webkit');
  testInfo.annotations.push({ type: 'untestable', description: "WebKit: IndexedDB cannot store a Blob here (engine), so classic's own pills and icons can't be built; only fileKind and an octet-stream object URL opened in a tab are checked" });

  const kinds = await page.evaluate(async ({ html, svg }) => {
    const head = async (blob) => new Uint8Array(await blob.slice(0, 32).arrayBuffer());
    const htmlBlob = new Blob([html], { type: 'text/html' });
    const svgBlob = new Blob([svg], { type: 'image/svg+xml' });
    const fakePng = new Blob([html], { type: 'image/png' });
    return [fileKind(htmlBlob.type, await head(htmlBlob)), fileKind(svgBlob.type, await head(svgBlob)), fileKind(fakePng.type, await head(fakePng))];
  }, { html: HTML_TEXT, svg: fixture.files[1].text });
  expect(kinds).toEqual(['unsafe', 'svg', 'other-image']);

  // an application/octet-stream object URL opened through a target=_blank link gives a download and no document
  const popups = [];
  page.on('popup', (popup) => popups.push(popup));
  const download = page.waitForEvent('download', { timeout: OPEN_TIMEOUT }).catch(() => null);
  const popupDownload = new Promise((resolve) => page.on('popup', (popup) => popup.on('download', resolve)));
  await page.evaluate((text) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }));
    a.target = '_blank';
    a.click();
  }, HTML_TEXT);
  const got = await Promise.race([download, popupDownload, new Promise((resolve) => setTimeout(() => resolve(null), OPEN_TIMEOUT))]);
  expect(got, 'an octet-stream URL gives a download').not.toBeNull();
  for (const popup of popups) {
    // a popup that is still about:blank (its origin is "null") is the download that takes its place; a document of the site may not be scriptable
    const where = await popup.evaluate(() => ({ origin: location.origin, contentType: document.contentType })).catch(() => null);
    if (where && where.origin === new URL(page.url()).origin) expect(SCRIPTABLE).not.toContain(where.contentType);
  }
  return true;
}

/**
 * Open the URL of an element in a new tab, from inside the page, in one task. classic's getFileRecord(fileId) is a read queued after
 * the one render() made for the same file, so once it returns the element has its URL if it ever will. The attribute is read and the
 * link clicked with nothing in between, so no render() can revoke the URL first (one that drops the card does). An empty attribute repeats the read (a render() in
 * between made a new element, whose own read was queued before the next one) until it is set or 5 s pass. `index` picks among the
 * elements of the row that match `selector`. Returns the URL, or null for no URL (or one that can't open as a page of the site, such
 * as data:).
 */
function clickUrlOf(page, target) {
  return page.evaluate(async ({ rowText, selector, attr, fileId, index = 0 }) => {
    const deadline = Date.now() + 5000;
    for (;;) {
      await getFileRecord(fileId);
      const row = [...document.querySelectorAll('#todoList .todo-item')].find((li) => li.textContent.includes(rowText));
      const url = row?.querySelectorAll(selector)[index]?.getAttribute(attr);
      if (url) {
        if (!/^(blob|https?):/.test(url)) return null;
        const a = document.createElement('a');
        a.href = url;
        a.target = '_blank';
        a.click();
        return url;
      }
      if (Date.now() > deadline) return null;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }, target);
}

/**
 * What a popup turned into: { kind: 'page', contentType, characterSet, violations } for a document on the site's origin,
 * { kind: 'foreign' } for a document elsewhere, { kind: 'dead' } for the browser's error page or a popup that can't be read.
 * A popup that stays blank (a download takes its place) or closes never resolves: the caller's timeout decides.
 */
async function readPopup(popup, origin) {
  const deadline = Date.now() + OPEN_TIMEOUT;
  while (popup.url() === 'about:blank') {
    if (popup.isClosed() || Date.now() > deadline) return new Promise(() => {});
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  if (!/^(blob|https?):/.test(popup.url())) return { kind: 'dead' }; // chrome-error:, or a navigation that was refused
  try {
    await popup.waitForLoadState('load', { timeout: OPEN_TIMEOUT });
    const where = await popup.evaluate(() => ({ protocol: location.protocol, origin: location.origin }));
    if (!/^(blob|https?):$/.test(where.protocol)) return { kind: 'dead' };
    if (where.origin !== origin) return { kind: 'foreign' };
    return { kind: 'page', ...(await popup.evaluate(() => ({ contentType: document.contentType, characterSet: document.characterSet, violations: window.__cspViolations ?? [] }))) };
  } catch {
    return { kind: 'dead' }; // an error page's document can't be evaluated
  }
}

/**
 * Open the element's URL in a new tab and say what came of it: { kind: 'none' } (no URL), { kind: 'download' }, { kind: 'foreign' } or
 * { kind: 'page', contentType, characterSet, violations }. An attempt that gives nothing in time (no document, no download) or a dead
 * URL is repeated with a fresh click; it throws when that happens on every attempt. `documents` collects every document of the site's
 * origin that a popup turned into, for the test that checks them all.
 */
async function openInNewTab(page, target, documents = []) {
  const origin = new URL(page.url()).origin;
  let last = 'dead';
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const popups = [];
    let settle;
    const first = new Promise((resolve) => (settle = resolve));
    const onDownload = () => settle({ kind: 'download' });
    const onPopup = (popup) => {
      popups.push(popup);
      popup.on('download', onDownload); // a download that a popup's navigation starts is reported on the popup
      readPopup(popup, origin).then(settle);
    };
    page.on('download', onDownload);
    page.on('popup', onPopup);
    let timer;
    try {
      const url = await clickUrlOf(page, target);
      if (!url) return { kind: 'none' };
      const outcome = await Promise.race([
        first,
        new Promise((resolve) => (timer = setTimeout(() => resolve({ kind: 'timeout' }), OPEN_TIMEOUT))),
      ]);
      if (outcome.kind !== 'dead' && outcome.kind !== 'timeout') {
        if (outcome.kind === 'page') documents.push({ target: target.fileId, contentType: outcome.contentType });
        return outcome;
      }
      last = outcome.kind === 'timeout' ? `gave neither a document on the site nor a download within ${OPEN_TIMEOUT / 1000} s` : "was dead (the browser's error page)";
    } finally {
      clearTimeout(timer);
      page.off('download', onDownload);
      page.off('popup', onPopup);
      await Promise.all(popups.map((popup) => popup.close().catch(() => {})));
    }
  }
  throw new Error(`B21: opening the URL ${last} on all ${ATTEMPTS} attempts (the last one shown)`);
}

const pillOf = (fileId, index) => ({ rowText: 'Every kind', selector: 'a.attachment-pill', attr: 'href', fileId, index });
const PILL_INDEX = Object.fromEntries(KINDS.map((k, i) => [k.id, i]));
const kindPill = (fileId) => pillOf(fileId, PILL_INDEX[fileId]);
const HTML_PILL = { rowText: 'Has an HTML attachment', selector: 'a.attachment-pill', attr: 'href', fileId: 'f_b21html' };
const SVG_ICON = { rowText: 'Has an SVG icon', selector: 'img.icon', attr: 'src', fileId: 'f_b21svg' };

const loadedAs = (outcome) => (outcome.kind === 'page' ? outcome.contentType : null);

test('B21: opening an imported HTML attachment from its pill does not load it as a page of the site: it downloads', SMOKE, async ({ page }, testInfo) => {
  test.slow(); // up to three attempts of OPEN_TIMEOUT per file, on a loaded machine
  if (await reducedWithoutBlobs(page, testInfo)) return;
  await boot(page);

  const documents = [];
  const outcome = await openInNewTab(page, HTML_PILL, documents);

  expect(SCRIPTABLE).not.toContain(loadedAs(outcome));
  expect(outcome.kind).toBe('download'); // an application/octet-stream copy: the browser saves it
  expect(documents).toEqual([]); // and no document of the site's origin was loaded at all
});

test('B21: opening an imported SVG icon in a tab does not load it as a page of the site: the icon is a PNG', SMOKE, async ({ page }, testInfo) => {
  test.slow();
  if (await reducedWithoutBlobs(page, testInfo)) return;
  await boot(page);
  // Drawn as an <img>, the SVG's script never ran; it was the page it was opened as that was the problem. The icon is now a PNG that
  // the page drew from the SVG, so its source is a data: URL and there is no blob: URL of the SVG to open.
  const icon = page.locator('#todoList .todo-item', { hasText: 'Has an SVG icon' }).locator('img.icon');
  await expect(icon).toHaveAttribute('src', /^data:image\/png/);
  await expect.poll(() => icon.evaluate((el) => el.complete && el.naturalWidth > 0)).toBe(true);

  const documents = [];
  const outcome = await openInNewTab(page, SVG_ICON, documents);

  expect(outcome.kind).toBe('none'); // a data: URL isn't opened as a page of the site
  expect(SCRIPTABLE).not.toContain(loadedAs(outcome));
  expect(documents).toEqual([]);
});

test('B21: every pill has rel="noopener noreferrer", and a dangling pill has no href', SMOKE, async ({ page }, testInfo) => {
  if (await reducedWithoutBlobs(page, testInfo)) return;
  await boot(page);
  const pills = page.locator('#todoList .todo-item', { hasText: 'Every kind' }).locator('a.attachment-pill');
  await expect(pills).toHaveCount(KINDS.length + 1);
  for (const pill of await pills.all()) await expect(pill).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(page.locator('#todoList a.attachment-pill')).toHaveCount(KINDS.length + 2);
  for (const pill of await page.locator('#todoList a.attachment-pill').all()) await expect(pill).toHaveAttribute('rel', 'noopener noreferrer');
  // the last pill points at a record that doesn't exist: no href at all, and its title is its name
  const gone = pills.nth(KINDS.length);
  await expect(gone).toHaveAttribute('title', 'gone.txt');
  await expect(gone).not.toHaveAttribute('href', /.*/);
  expect(await gone.evaluate((el) => el.hasAttribute('href'))).toBe(false);
  // every other pill gets its href once its read is done
  for (const [i] of KINDS.entries()) await expect(pills.nth(i)).toHaveAttribute('href', /^blob:/);
});

test('B21: a pill\'s href is a copy of the file typed by its bytes and its kind: safe kinds keep a type, the rest are octet-stream', SMOKE, async ({ page }, testInfo) => {
  if (await reducedWithoutBlobs(page, testInfo)) return;
  await boot(page, { watch: true });
  const pills = page.locator('#todoList .todo-item', { hasText: 'Every kind' }).locator('a.attachment-pill');
  for (const [i] of KINDS.entries()) await expect(pills.nth(i)).toHaveAttribute('href', /^blob:/);
  const created = await createdURLs(page);
  for (const [i, kind] of KINDS.entries()) {
    const href = await pills.nth(i).getAttribute('href');
    const record = created.find((c) => c.url === href);
    expect(record, `${kind.name}: the href is an object URL that the page made`).toBeTruthy();
    expect(record.type, `${kind.name} (stored as ${kind.type})`).toBe(kind.copy);
    expect(await pills.nth(i).getAttribute('download')).toBe(kind.name); // a plain click still downloads under the file's name
  }
  // the thumbnail is the file itself only for a sniffed safe image kind (the PNG, and the PNG labelled as HTML); the rest get the file placeholder
  const placeholder = await page.evaluate(() => FILE_PLACEHOLDER_SVG);
  const srcs = await pills.locator('img').evaluateAll((imgs) => imgs.map((i) => i.getAttribute('src')));
  for (const [i, kind] of KINDS.entries()) {
    if (kind.copy === 'image/png') expect(srcs[i], kind.name).toMatch(/^blob:/);
    else expect(srcs[i], kind.name).toBe(placeholder);
  }
  expect(srcs[KINDS.length]).toBe(placeholder); // the dangling one
});

test('B21: a plain click on the HTML pill downloads it under its name, and nothing opens', SMOKE, async ({ page }, testInfo) => {
  if (await reducedWithoutBlobs(page, testInfo)) return;
  await boot(page);
  const pill = page.locator('#todoList .todo-item', { hasText: 'Has an HTML attachment' }).locator('a.attachment-pill');
  await expect(pill).toHaveAttribute('href', /^blob:/);
  const [download] = await Promise.all([page.waitForEvent('download'), pill.click()]);
  expect(download.suggestedFilename()).toBe('page.html');
  const chunks = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  expect(Buffer.concat(chunks).toString('utf8')).toBe(HTML_TEXT); // the stored bytes, unchanged
  expect(page.context().pages()).toHaveLength(1);
});

test('B21: the SVG icon\'s src becomes a data:image/png URL, and the SVG attachment is a download', SMOKE, async ({ page }, testInfo) => {
  test.slow();
  if (await reducedWithoutBlobs(page, testInfo)) return;
  await boot(page);
  const icon = page.locator('#todoList .todo-item', { hasText: 'Has an SVG icon' }).locator('img.icon');
  await expect.poll(() => icon.getAttribute('src')).toMatch(/^data:image\/png/); // poll: the raster is made after the read
  await expect.poll(() => icon.evaluate((el) => el.complete && el.naturalWidth)).toBe(200); // the 16 x 16 SVG, drawn at 200 on its longer side
  const documents = [];
  const outcome = await openInNewTab(page, kindPill('f_ksvg'), documents);
  expect(outcome.kind).toBe('download');
  expect(documents).toEqual([]);
});

test('B21: no popup or frame document of the site loads as html, xhtml or svg, whichever kind is opened', SMOKE, async ({ page }, testInfo) => {
  test.slow();
  if (await reducedWithoutBlobs(page, testInfo)) return;
  await boot(page);
  const frames = [];
  page.on('framenavigated', (frame) => { if (frame !== page.mainFrame()) frames.push(frame.url()); });
  const documents = [];
  const outcomes = {};
  for (const kind of KINDS) outcomes[kind.id] = (await openInNewTab(page, kindPill(kind.id), documents)).kind;
  for (const doc of documents) expect(SCRIPTABLE, JSON.stringify(doc)).not.toContain(doc.contentType);
  // the unsafe kinds (HTML, SVG, octet-stream, the HTML labelled as PNG) are downloads, never documents
  for (const id of ['f_khtml', 'f_ksvg', 'f_kbin', 'f_kfake']) expect(outcomes[id], id).toBe('download');
  expect(frames).toEqual([]); // nothing was put in a frame either
});

test('B21: PNG and plain text open in a new tab as documents of their type, text as UTF-8; the PNG labelled as HTML opens as a PNG', SMOKE, async ({ page }, testInfo) => {
  test.slow();
  if (await reducedWithoutBlobs(page, testInfo)) return;
  await boot(page);
  const documents = [];
  const pngOutcome = await openInNewTab(page, kindPill('f_kpng'), documents);
  expect(pngOutcome).toMatchObject({ kind: 'page', contentType: 'image/png' });
  const txtOutcome = await openInNewTab(page, kindPill('f_ktxt'), documents);
  expect(txtOutcome).toMatchObject({ kind: 'page', contentType: 'text/plain', characterSet: 'UTF-8' });
  const mislabelled = await openInNewTab(page, kindPill('f_kmis'), documents);
  expect(mislabelled).toMatchObject({ kind: 'page', contentType: 'image/png' }); // the bytes win over the label text/html
  for (const o of [pngOutcome, txtOutcome, mislabelled]) expect(o.violations).toEqual([]);
});

test('B21: opening the PDF pill never gives a scriptable document', SMOKE, async ({ page }, testInfo) => {
  test.slow();
  if (await reducedWithoutBlobs(page, testInfo)) return;
  await boot(page);
  const documents = [];
  const outcome = await openInNewTab(page, kindPill('f_kpdf'), documents);
  expect(['page', 'download', 'foreign']).toContain(outcome.kind);
  expect(SCRIPTABLE).not.toContain(loadedAs(outcome));
  for (const doc of documents) expect(SCRIPTABLE).not.toContain(doc.contentType);
});

// Chromium's full build (the forcedark project) shows a PDF in its viewer: the popup's document is application/pdf (the parent's
// headed check found the same in headed Chromium; the other engines' viewers are listed under "Untestable here").
test('B21: the PDF pill opens in Chromium\'s viewer as application/pdf', { tag: '@forcedark' }, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'forcedark', 'the full Chromium build only: headless Chromium may download a PDF instead');
  test.slow();
  await boot(page);
  const documents = [];
  const outcome = await openInNewTab(page, kindPill('f_kpdf'), documents);
  expect(outcome).toMatchObject({ kind: 'page', contentType: 'application/pdf' });
});

// ---------------------------------------------------------------------------------------------------------------------
// The hostile fixtures (v1-hostile-files.json), seeded as stored files (an import of them is files-fixtures' business: it needs a
// Blob store, and these are @smoke so WebKit runs the reduced check).

/** The hostile fixture's tasks as classic stores them after an import: references, and one record per data URL. */
function hostileSeed() {
  const files = [];
  const tasks = hostile.tasks.map((t, ti) => {
    const out = { ...t, attachments: [] };
    delete out.iconDataURL;
    delete out.iconName;
    delete out.iconType;
    if (t.iconDataURL) {
      const id = `f_hi${ti}`;
      files.push({ id, name: t.iconName || 'icon', type: t.iconType, dataURL: t.iconDataURL });
      out.iconId = id;
    }
    (t.attachments ?? []).forEach((a, ai) => {
      const id = `f_ha${ti}x${ai}`;
      files.push({ id, name: a.name, type: a.type, dataURL: a.dataURL });
      out.attachments.push({ id, name: a.name, type: a.type });
    });
    return out;
  });
  return { local: { ...KNOWN, 'hw.tasks': tasks }, files };
}

async function bootHostile(page, watch = false) {
  await seed(page, hostileSeed());
  if (watch) await watchFiles(page);
  await gotoClassic(page);
  await expect(page.locator('.todo-item')).toHaveCount(5);
}

test('B21: the hostile fixtures: no <img> of the list has a blob: URL, and looks-like-png.png\'s pill is an octet-stream download', SMOKE, async ({ page }, testInfo) => {
  test.slow();
  if (await reducedWithoutBlobs(page, testInfo)) return;
  await bootHostile(page, true);
  const names = page.locator('#todoList .todo-item', { hasText: 'Hostile names and types' }).locator('.attachment-pill');
  await expect(names).toHaveCount(4);
  for (const pill of await names.all()) await expect(pill).toHaveAttribute('href', /^blob:/);
  await expect(page.locator('#todoList .todo-item', { hasText: 'SVG attachment and SVG icon' }).locator('.icon')).toHaveAttribute('src', /^data:image\/png/);
  expect(await page.locator('#todoList img[src^="blob:"]').count()).toBe(0);
  // looks-like-png.png has no PNG magic, so its kind is other-image, which isn't safe: its href is an octet-stream copy
  const created = await createdURLs(page);
  const href = await names.nth(2).getAttribute('href');
  expect(created.find((c) => c.url === href)?.type).toBe('application/octet-stream');
  const documents = [];
  const outcome = await openInNewTab(page, { rowText: 'Hostile names and types', selector: 'a.attachment-pill', attr: 'href', fileId: 'f_ha3x2', index: 2 }, documents);
  expect(outcome.kind).toBe('download');
  expect(documents).toEqual([]);
});

test('B21: the hostile fixtures: no <img> of an open dialog has a blob: URL', SMOKE, async ({ page }, testInfo) => {
  if (await reducedWithoutBlobs(page, testInfo)) return;
  await bootHostile(page);
  for (const title of ['SVG attachment and SVG icon', 'HTML attachment', 'HTML as the icon', 'Hostile names and types']) {
    await page.locator('#todoList .todo-item', { hasText: title }).locator('.edit-btn').first().click();
    await expect(page.locator('#itemDialog')).toHaveJSProperty('open', true);
    await expect(page.locator('#attachmentPreview .preview-card').first()).toBeVisible();
    await expect(page.locator('#attachmentPreview .preview-card')).toHaveCount({ 'SVG attachment and SVG icon': 2, 'HTML attachment': 1, 'HTML as the icon': 1, 'Hostile names and types': 4 }[title]);
    expect(await page.locator('#attachmentPreview img[src^="blob:"]').count(), title).toBe(0);
    await page.locator('#cancelItemBtn').click();
    await expect(page.locator('#itemDialog')).toHaveJSProperty('open', false);
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// ---------------------------------------------------------------------------------------------------------------------
// An image/* file that isn't a sniffed safe image (a BMP: no magic on the list) is rasterized from its decoded bitmap. A safe image whose
// bytes don't decode (a PNG's magic and then garbage) is shown from its own bytes, and its <img>'s error swaps in the placeholder: since
// v1.1.4 (item 25) that case is in untrusted-broken-image.spec.js, which turns tracing off (the trace recorder reports the failed blob:
// image as a connect-src violation, and no allowance may silence it).

/** A w x h, 24-bit BMP: a header, then rows of w pixels padded to four bytes (blue, green, red, white, repeated; the same on every row). */
function bmp(w, h) {
  const rowSize = (w * 3 + 3) & ~3;
  const header = Buffer.alloc(54);
  header.write('BM', 0, 'latin1');
  header.writeUInt32LE(54 + rowSize * h, 2);
  header.writeUInt32LE(54, 10);
  header.writeUInt32LE(40, 14);
  header.writeInt32LE(w, 18);
  header.writeInt32LE(h, 22);
  header.writeUInt16LE(1, 26);
  header.writeUInt16LE(24, 28);
  header.writeUInt32LE(rowSize * h, 34);
  const colors = [[0xff, 0, 0], [0, 0xff, 0], [0, 0, 0xff], [0xff, 0xff, 0xff]]; // BGR
  const rows = [];
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(rowSize);
    for (let x = 0; x < w; x++) Buffer.from(colors[(x + y) % 4]).copy(row, x * 3);
    rows.push(row);
  }
  return Buffer.concat([header, ...rows]);
}

const IMAGE_FILES = [
  { id: 'f_ibmp', name: 'four-by-two.bmp', type: 'image/bmp', base64: bmp(4, 2).toString('base64') },
  { id: 'f_ibmp2', name: 'six-by-three.bmp', type: 'image/bmp', base64: bmp(6, 3).toString('base64') }, // another size: a per-file count tells the two apart
];
const imageTasks = [
  { ...kindsTask, id: 't_ibmp', title: 'BMP icon and file', iconId: 'f_ibmp', attachments: [{ id: 'f_ibmp', name: 'four-by-two.bmp', type: 'image/bmp' }] },
];

test('B21: a BMP icon is rasterized to a PNG from its decoded bitmap: no blob: URL on any <img>, in the list and in the dialog', SMOKE, async ({ page }, testInfo) => {
  test.slow();
  await seed(page, { local: { ...KNOWN }, files: [] });
  await page.goto(CLASSIC_URL);
  await waitForApp(page);
  if (!(await canStoreBlob(page))) {
    expect(testInfo.project.name, 'only WebKit on Windows is known to be unable to store a Blob in IndexedDB').toBe('webkit');
    testInfo.annotations.push({ type: 'untestable', description: 'WebKit: IndexedDB cannot store a Blob here (engine), so the rasterized BMP icon cannot be shown from the store' });
    return;
  }
  await seed(page, { local: { ...KNOWN, 'hw.tasks': imageTasks }, files: IMAGE_FILES });
  await gotoClassic(page);
  await expect(page.locator('#todoList .todo-item')).toHaveCount(1);
  const card = (title) => page.locator('#todoList .todo-item', { hasText: title });
  const placeholder = await page.evaluate(() => FILE_PLACEHOLDER_SVG);

  // the list
  const bmpIcon = card('BMP icon and file').locator('img.icon');
  await expect.poll(() => bmpIcon.getAttribute('src')).toMatch(/^data:image\/png/);
  await expect.poll(() => bmpIcon.evaluate((el) => [el.complete && el.naturalWidth, el.naturalHeight])).toEqual([200, 100]); // 4 x 2 scaled to 200 on its longer side
  // the pill: the BMP's copy is a download, and it doesn't show itself as its thumbnail (it is not a safe image)
  await expect(card('BMP icon and file').locator('a.attachment-pill')).toHaveAttribute('href', /^blob:/);
  await expect(card('BMP icon and file').locator('a.attachment-pill img')).toHaveAttribute('src', placeholder);
  expect(await page.locator('#todoList img[src^="blob:"]').count()).toBe(0);

  // the dialog
  await card('BMP icon and file').locator('.edit-btn').first().click();
  await expect(page.locator('#attachmentPreview .preview-card')).toHaveCount(2);
  await expect(page.locator('#attachmentPreview .preview-card').first().locator('img')).toHaveAttribute('src', /^data:image\/png/);
  await expect(page.locator('#attachmentPreview .preview-card').nth(1).locator('img')).toHaveAttribute('src', placeholder);
  expect(await page.locator('#attachmentPreview img[src^="blob:"]').count()).toBe(0);
  await page.locator('#cancelItemBtn').click();
  await expect(page.locator('#itemDialog')).toHaveJSProperty('open', false);
});

// Decoding: one raster per file however often the list is drawn (the cache is keyed by file id and holds promises), one raster at a time, and
// every ImageBitmap closed after use. Since v1.1.4 (item 25) a PNG makes no createImageBitmap call at all: fileInfo reads the head only and
// the <img> decodes its own file, so the only calls left are the rasters of an image/* that isn't a sniffed safe image (the BMPs).
// An init script wraps createImageBitmap and ImageBitmap.close.
test('B21: each file is rasterized once however often the list is drawn, one at a time, and every bitmap is closed; a PNG makes no call', async ({ page }) => {
  await seed(page, {
    local: {
      ...KNOWN,
      'hw.tasks': [
        { ...kindsTask, id: 't_d1', title: 'First', iconId: 'f_kpng', attachments: [{ id: 'f_kpng', name: 'blue.png', type: 'image/png' }, { id: 'f_ibmp', name: 'four-by-two.bmp', type: 'image/bmp' }] },
        { ...kindsTask, id: 't_d2', title: 'Second', iconId: 'f_ibmp', attachments: [{ id: 'f_ibmp', name: 'four-by-two.bmp', type: 'image/bmp' }] },
        { ...kindsTask, id: 't_d3', title: 'Third', iconId: 'f_ibmp2', attachments: [] },
      ],
    },
    files: [KINDS[0], ...IMAGE_FILES],
  });
  await watchFiles(page);
  await page.addInitScript(() => {
    const stats = (window.__bitmaps = { calls: 0, closed: 0, resolved: 0, inFlight: 0, maxInFlight: 0 });
    const create = window.createImageBitmap;
    window.createImageBitmap = function (...args) {
      stats.calls += 1;
      stats.inFlight += 1;
      stats.maxInFlight = Math.max(stats.maxInFlight, stats.inFlight);
      const p = create.apply(this, args);
      p.then((b) => { stats.inFlight -= 1; if (b) stats.resolved += 1; }, () => { stats.inFlight -= 1; });
      return p;
    };
    const close = ImageBitmap.prototype.close;
    ImageBitmap.prototype.close = function () { stats.closed += 1; return close.call(this); };
  });
  await gotoClassic(page);
  await expect(page.locator('#todoList .todo-item')).toHaveCount(3);
  const first = page.locator('#todoList .todo-item', { hasText: 'First' });
  await expect(first.locator('img.icon')).toHaveAttribute('src', /^blob:/); // the PNG, shown from its own bytes
  await expect(first.locator('a.attachment-pill').nth(1)).toHaveAttribute('href', /^blob:/);
  // the cards share ids, and the list is drawn more than once before the reads resolve: a second and a third draw of the whole list
  await page.evaluate(() => { render(); render(); });
  await expect(first.locator('img.icon')).toHaveAttribute('src', /^blob:/);
  await expect(page.locator('#todoList .todo-item', { hasText: 'Second' }).locator('img.icon')).toHaveAttribute('src', /^data:image\/png/); // the BMP's raster
  await expect(page.locator('#todoList .todo-item', { hasText: 'Third' }).locator('img.icon')).toHaveAttribute('src', /^data:image\/png/); // the other BMP's
  // every read of the three draws has been delivered, then the decode chain is drained (nothing is waiting in it any more)
  await expect.poll(async () => { const c = await getCounts(page); return c.delivered === c.requested && c.held === 0; }).toBe(true);
  await page.evaluate(async () => { let chain; do { chain = decodeChain; await chain; } while (chain !== decodeChain); });
  const bitmaps = () => page.evaluate(() => ({ ...window.__bitmaps }));
  const stats = await bitmaps();
  // two files need a bitmap: the two BMPs (the raster); each is made once, and the PNG makes no call
  expect(stats.calls).toBe(2);
  expect(stats.resolved).toBe(2);
  expect(stats.closed).toBe(2); // every bitmap that was made is closed
  expect(stats.maxInFlight).toBe(1); // one raster at a time
  expect(stats.inFlight).toBe(0);
});

// B36 (found in v1.1.3's Finalize, fixed in v1.1.4, item 22): a raster that passed its deadline went on, and the next draw started another
// raster of the same file while the first still ran. Now the file's entry keeps the deadline's rejection until the raster it started has
// settled; the deadline still frees the queue for the next file. The clock is Playwright's (page.clock: installed, time moves only when the
// test moves it), and an init script wraps createImageBitmap: it counts the calls and the calls in flight per file (by the blob's size: the two
// BMPs differ in size) and holds the first call that is made until the test releases it.
test('B21: B36: a raster that passed its deadline is not started again before it has settled, and the queue goes on at the deadline', async ({ page }) => {
  const SIZE = { f_ibmp: bmp(4, 2).length, f_ibmp2: bmp(6, 3).length };
  expect(SIZE.f_ibmp).not.toBe(SIZE.f_ibmp2);
  await seed(page, {
    local: {
      ...KNOWN,
      'hw.tasks': [
        { ...kindsTask, id: 't_h1', title: 'First BMP', iconId: 'f_ibmp', attachments: [] },
        { ...kindsTask, id: 't_h2', title: 'Second BMP', iconId: 'f_ibmp2', attachments: [] },
      ],
    },
    files: IMAGE_FILES,
  });
  await watchFiles(page); // for the reads of a draw: when they are all delivered, a raster that the draw would start has been started
  await page.addInitScript(() => {
    const stats = (window.__held = { calls: {}, inFlight: {}, maxInFlight: {}, totalInFlight: 0, maxTotalInFlight: 0, heldSize: null, release: null });
    const create = window.createImageBitmap;
    window.createImageBitmap = function (...args) {
      const size = args[0] && args[0].size;
      stats.calls[size] = (stats.calls[size] || 0) + 1;
      stats.inFlight[size] = (stats.inFlight[size] || 0) + 1;
      stats.maxInFlight[size] = Math.max(stats.maxInFlight[size] || 0, stats.inFlight[size]);
      stats.totalInFlight += 1;
      stats.maxTotalInFlight = Math.max(stats.maxTotalInFlight, stats.totalInFlight);
      const done = () => { stats.inFlight[size] -= 1; stats.totalInFlight -= 1; };
      let p;
      if (stats.heldSize === null) { // the first call of the page is held until the test releases it
        stats.heldSize = size;
        p = new Promise((resolve) => { stats.release = () => resolve(); }).then(() => create.apply(this, args));
      } else {
        p = create.apply(this, args);
      }
      p.then(done, done);
      return p;
    };
  });
  await page.clock.install(); // time moves only when the test moves it: the deadline is then the test's to pass
  await gotoClassic(page);
  await expect(page.locator('#todoList .todo-item')).toHaveCount(2);
  const stats = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__held)));
  await expect.poll(async () => (await stats()).heldSize).not.toBeNull(); // the first raster is under way, and held
  const heldSize = (await stats()).heldSize;
  const heldId = Object.keys(SIZE).find((id) => SIZE[id] === heldSize);
  const otherId = Object.keys(SIZE).find((id) => id !== heldId);
  const iconOf = (id) => page.locator('#todoList .todo-item', { hasText: id === 'f_ibmp' ? 'First BMP' : 'Second BMP' }).locator('img.icon');
  expect((await stats()).calls).toEqual({ [heldSize]: 1 }); // one raster at a time: the other file waits behind it

  // the deadline: the held file shows what it shows at the deadline, and the queue goes on to the other file
  await page.clock.fastForward(10_100);
  await expect(iconOf(otherId)).toHaveAttribute('src', /^data:image\/png/);
  await expect(iconOf(heldId)).toHaveAttribute('title', 'Unavailable');
  await expect(iconOf(heldId)).toHaveAttribute('src', '');
  let now = await stats();
  expect(now.calls[SIZE[otherId]]).toBe(1);
  expect(now.maxTotalInFlight).toBe(2); // the held raster still runs while the next file's is made: the queue moved on, as decided

  // two more draws and another deadline: the held file starts no second raster
  const readsDone = () => expect.poll(async () => { const c = await getCounts(page); return c.delivered === c.requested && c.held === 0; }).toBe(true);
  await readsDone();
  const requested = (await getCounts(page)).requested;
  await page.evaluate(() => { render(); render(); });
  await expect.poll(async () => (await getCounts(page)).requested).toBe(requested + 4); // two draws, two icons
  await readsDone();
  await page.evaluate(async () => { for (let i = 0; i < 200; i++) await Promise.resolve(); }); // and the continuations of those reads have run
  await page.clock.fastForward(10_100);
  await page.evaluate(async () => { let chain; do { chain = decodeChain; await chain; } while (chain !== decodeChain); });
  now = await stats();
  expect(now.calls[heldSize]).toBe(1); // no second raster while the first is held
  expect(now.maxInFlight[heldSize]).toBe(1);
  expect(now.calls[SIZE[otherId]]).toBe(1); // and the other one's raster is cached
  await expect(iconOf(otherId)).toHaveAttribute('src', /^data:image\/png/);
  await expect(iconOf(heldId)).toHaveAttribute('title', 'Unavailable');

  // the test releases the held call: its raster settles, the entry is dropped, and the next draw rasterizes the file once more
  await page.evaluate(() => window.__held.release());
  await expect.poll(() => page.evaluate((id) => fileInfoCache.get(id).png === null, heldId)).toBe(true); // (a boolean: the promise itself is the rejection)
  await page.evaluate(() => render());
  await expect(iconOf(heldId)).toHaveAttribute('src', /^data:image\/png/);
  await page.evaluate(async () => { let chain; do { chain = decodeChain; await chain; } while (chain !== decodeChain); });
  now = await stats();
  expect(now.calls[heldSize]).toBe(2);
  expect(now.maxInFlight[heldSize]).toBe(1); // never two rasters of one file at once
  expect(now.calls[SIZE[otherId]]).toBe(1);
});

test('B21: the dialog opens first, and its previews fill in as they are ready: a read held across two dialogs draws only for the second', async ({ page }) => {
  const tasks = [
    { ...kindsTask, id: 't_a', title: 'Task A', attachments: [{ id: 'f_kpng', name: 'blue.png', type: 'image/png' }] },
    { ...kindsTask, id: 't_b', title: 'Task B', attachments: [{ id: 'f_kmis', name: 'png-as-html.dat', type: 'text/html' }, { id: 'f_ktxt', name: 'notes.txt', type: 'text/plain' }] },
  ];
  await seed(page, { local: { ...KNOWN, 'hw.tasks': tasks }, files: KINDS });
  await watchFiles(page);
  await gotoClassic(page);
  await expect(page.locator('#todoList .todo-item')).toHaveCount(2);
  await expect.poll(async () => (await getCounts(page)).delivered).toBeGreaterThanOrEqual(3);
  const card = (title) => page.locator('#todoList .todo-item', { hasText: title });
  const urlsBefore = (await createdURLs(page)).length;

  await holdGets(page);
  await card('Task A').locator('.edit-btn').first().click();
  await expect(page.locator('#itemDialog')).toHaveJSProperty('open', true); // the dialog opened before its previews: its read is held
  await expect.poll(async () => (await getCounts(page)).held).toBe(1);
  // Changes on purpose in v1.1.3 (R11): the cards are built before the dialog is shown, so the held read leaves a card with its caption and the placeholder (it was 0 cards)
  await expect(page.locator('#attachmentPreview .preview-card')).toHaveCount(1);
  await expect(page.locator('#attachmentPreview .preview-card div')).toHaveText('blue.png');
  await expect(page.locator('#attachmentPreview .preview-card img')).toHaveAttribute('src', await page.evaluate(() => FILE_PLACEHOLDER_SVG));
  await page.locator('#cancelItemBtn').click();
  await expect(page.locator('#itemDialog')).toHaveJSProperty('open', false);

  await card('Task B').locator('.edit-btn').first().click();
  await expect(page.locator('#itemDialog')).toHaveJSProperty('open', true);
  await expect.poll(async () => (await getCounts(page)).held).toBe(2);
  await releaseGets(page); // A's read is delivered first, then B's
  await expect(page.locator('#attachmentPreview .preview-card')).toHaveCount(2);
  await expect(page.locator('#attachmentPreview .preview-card div').filter({ hasText: /^(png-as-html\.dat|notes\.txt)$/ })).toHaveCount(2);
  expect(await page.locator('#attachmentPreview .preview-card div').filter({ hasText: 'blue.png' }).count()).toBe(0); // none of A's

  // the URLs made for the dialog: B's PNG (the label says HTML, the bytes say PNG) is the only image, so one URL; none of A's is left
  const created = await createdURLs(page);
  const mine = created.slice(urlsBefore).map((c) => c.url);
  expect(mine).toHaveLength(1);
  await page.locator('#cancelItemBtn').click();
  await expect(page.locator('#itemDialog')).toHaveJSProperty('open', false);
  expect((await liveURLs(page)).filter((u) => mine.includes(u))).toEqual([]); // closing the dialog revoked it
});

test('B21: rasterizing works without WebGL', { tag: ['@nowebgl', '@forcedark'] }, async ({ page }) => {
  await boot(page);
  const icon = page.locator('#todoList .todo-item', { hasText: 'Has an SVG icon' }).locator('img.icon');
  await expect(icon).toHaveAttribute('src', /^data:image\/png/);
  await expect.poll(() => icon.evaluate((el) => el.complete && el.naturalWidth)).toBeGreaterThan(0);
});
