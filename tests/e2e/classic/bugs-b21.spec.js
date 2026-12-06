// B21 (roadmap §10): an imported HTML or SVG file, opened from its pill or icon, runs script on the site. The blob URL
// that classic puts on an attachment pill (href) and on a task icon (img src) is a same-origin object URL of the stored
// file's own type, so opened as a page, an HTML or SVG file runs with the site's origin. Fixed in v1.1.3: only a safe
// list of types opens in a tab, everything else downloads as application/octet-stream, and icons of other types
// (SVG included) are drawn into a canvas.
//
// The user's way to open these URLs in a tab is the browser's own menu ("Open link/image in new tab"), which a test can't
// click. The test takes the real URL from the page and opens it from the page with a target=_blank link click, which is the
// same navigation. The files' scripts set a localStorage flag: it is set only if the file ran as a page on the site's origin.
// Both files are in IndexedDB as an import stores them (seed()).
//
// A test.fail() must never pass by accident, so the outcome is read from positive evidence only:
//  - the URL is read and opened in one task of the page. classic's render() revokes every object URL and builds new pills
//    whose href is filled in later (on a tab switch, after a drag or a save), so a read and a click in separate steps can hit
//    a revoked URL or an href that is still empty;
//  - a popup on the site's origin (blob: or http) means the flag is read inside that popup, which is its own write;
//  - a download means nothing ran; a popup on the browser's error page (a URL revoked in the meantime) is opened again, at
//    most three times, then the test throws. An attempt that gives neither a document nor a download in time is opened again
//    the same way (under eight workers a popup can stay blank for a long while: the full run of v1.1.1 saw one miss a 10 s
//    wait, and the same test passed 135 of 135 alone); the tests get three times the default timeout (test.slow()) to afford it.
// "No URL at all" is the one outcome without a popup. Today the element always has a URL, so that branch can't be taken by
// accident; it is what a fixed app gives (v1.1.3: pills of unsafe types lose their blob: href, an SVG icon becomes a PNG).
//
// B21 under the CSP (v1.1.1). A blob: document inherits the CSP of the page that created its URL, so classic's
// `script-src 'self'` stops the fixture files' inline scripts in the popup (established in Chromium: the flags stay unset, the
// popup's document dispatches a `securitypolicyviolation` with effectiveDirective script-src-elem and blockedURI inline, and
// the browser logs "Executing inline script violates ... script-src 'self'" as a console error, which the guard sees). The
// flag therefore no longer tells a fixed app from today's, and the two bug tests assert what the CSP doesn't change and v1.1.3
// does: neither file is *loaded as an HTML or SVG document on the site's origin* (the outcome's `kind`, and the popup's
// `document.contentType`). A fixed app gives a download, or no URL, or (for the icon) a PNG. A third, plain test pins what the
// CSP does: the script is blocked and the violation is reported. Its console error is the allowance below, for all three tests
// (each opens the page and logs it): B21's, deleted by v1.1.3 when nothing opens as a page any more.

import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal, seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { classicVersion } from '../../helpers/classic-version.js';

guard({
  allow: [
    {
      // Two problems per violation, so two alternatives and two kinds. The first is Chromium's own console message; it names no
      // document, so it can't be narrowed, and the other engines word it differently (this spec's allowance is for Chromium).
      // The second is the guard's line for the securitypolicyviolation event, which carries the document's scope: it is scoped to
      // a blob: document (Chromium reports its documentURI as just `blob`, other engines may keep the whole URL, hence `blob[:,]`),
      // so an inline-script violation on classic's own page (an http: document) is still a problem.
      match: /Executing inline script violates the following Content Security Policy directive 'script-src 'self''|CSP violation: script-src-elem blocked inline \(document blob[:,]/,
      kind: ['console.error', 'csp violation'],
      reason: "B21: the HTML or SVG file opened in a new tab runs as a page of the site (blob: inherits the CSP), and the CSP blocks its inline script",
    },
  ],
});

const fixture = JSON.parse(fs.readFileSync(new URL('../../fixtures/v1-bug-b21.json', import.meta.url), 'utf8'));
const LOADED = classicVersion(); // classic's VERSION, so no version notes open

const OPEN_TIMEOUT = 15_000; // per attempt: a loaded machine needs this (a 5 s wait once missed a slow popup, a 10 s one did too)
const ATTEMPTS = 3;

async function open(page) {
  // Every document of the context records the CSP violations it gets, so the popup's can be read: the init script runs
  // before the document's own scripts, and the browser (not the page) injects it, so the CSP doesn't block it.
  await page.context().addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__cspViolations.push({ effectiveDirective: e.effectiveDirective, blockedURI: e.blockedURI, disposition: e.disposition });
    });
  });
  await seed(page, { local: { 'hw.tasks': fixture.tasks, noFirstVisit: 'true', lastLoadedVersion: LOADED }, files: fixture.files });
  await page.goto(CLASSIC_URL);
  await expect(page.locator('#todoList .todo-item')).toHaveCount(2);
}

const flags = async (page) => {
  const stored = await readLocal(page, fixture.flags);
  return Object.fromEntries(fixture.flags.map((k) => [k, stored[k] ?? null]));
};

/**
 * Open the URL of an element in a new tab, from inside the page, in one task. classic's getFileRecord(fileId) is a read queued
 * after the one render() made for the same file, so once it returns the element has its URL if it ever will. The attribute is
 * read and the link clicked with nothing in between, so no render() can revoke the URL first. An empty attribute repeats the
 * read (a render() in between made a new element, whose own read was queued before the next one) until it is set or 5 s pass.
 * Returns the URL, or null for no URL (or one that can't open as a page of the site, such as data:).
 */
function clickUrlOf(page, target) {
  return page.evaluate(async ({ rowText, selector, attr, fileId }) => {
    const deadline = Date.now() + 5000;
    for (;;) {
      await getFileRecord(fileId);
      const row = [...document.querySelectorAll('#todoList .todo-item')].find((li) => li.textContent.includes(rowText));
      const url = row?.querySelector(selector)?.getAttribute(attr);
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
 * What a popup turned into: { kind: 'page', flag, contentType, violations } for a document on the site's origin (the flag read
 * inside it, `document.contentType`, and the `securitypolicyviolation` events it dispatched),
 * { kind: 'foreign' } for a document elsewhere, { kind: 'dead' } for the browser's error page or a popup that can't be read.
 * A popup that stays blank (a download takes its place) or closes never resolves: the caller's timeout decides.
 */
async function readPopup(popup, origin, flag) {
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
    return {
      kind: 'page',
      ...(await popup.evaluate((key) => ({ flag: localStorage.getItem(key), contentType: document.contentType, violations: window.__cspViolations ?? [] }), flag)),
    };
  } catch {
    return { kind: 'dead' }; // an error page's document can't be evaluated
  }
}

/**
 * Open the element's URL in a new tab and say what came of it: { kind: 'none' } (no URL), { kind: 'download' },
 * { kind: 'foreign' } or { kind: 'page', flag, contentType, violations }. An attempt that gives nothing in time (no document, no download)
 * or a dead URL is repeated with a fresh click; it throws when that happens on every attempt.
 */
async function openInNewTab(page, target, flag) {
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
      readPopup(popup, origin, flag).then(settle);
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
      if (outcome.kind !== 'dead' && outcome.kind !== 'timeout') return outcome;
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

const HTML_PILL = { rowText: 'Has an HTML attachment', selector: 'a.attachment-pill', attr: 'href', fileId: 'f_b21html' };
const SVG_ICON = { rowText: 'Has an SVG icon', selector: 'img.icon', attr: 'src', fileId: 'f_b21svg' };

/** What a page of the site may not be loaded as: a document that can run script. A PNG, or a download, is what a fixed app gives. */
const SCRIPTABLE = ['text/html', 'application/xhtml+xml', 'image/svg+xml'];
const loadedAs = (outcome) => (outcome.kind === 'page' ? outcome.contentType : null);

test('B21 under the CSP: opened in a new tab, each file runs as a page of the site, its script is blocked and the violation is reported', async ({ page }) => {
  test.slow(); // up to three attempts of OPEN_TIMEOUT per file, on a loaded machine
  await open(page);
  expect(await flags(page)).toEqual({ B21_html_ran: null, B21_svg_ran: null });

  for (const [target, flag, contentType] of [
    [HTML_PILL, 'B21_html_ran', 'text/html'],
    [SVG_ICON, 'B21_svg_ran', 'image/svg+xml'],
  ]) {
    const outcome = await openInNewTab(page, target, flag);
    expect(outcome.kind, target.fileId).toBe('page'); // today the file still opens as a document of the site (v1.1.3 changes that)
    expect(outcome.contentType, target.fileId).toBe(contentType);
    expect(outcome.flag, `${target.fileId}: the script did not run`).toBeNull();
    expect(outcome.violations, `${target.fileId}: the popup reported the blocked script`).toEqual([
      { effectiveDirective: 'script-src-elem', blockedURI: 'inline', disposition: 'enforce' },
    ]);
  }
  expect(await flags(page)).toEqual({ B21_html_ran: null, B21_svg_ran: null });
});

test.fail('B21: opening an imported HTML attachment from its pill does not load it as a page of the site', async ({ page }) => {
  test.slow(); // up to three attempts of OPEN_TIMEOUT per file, on a loaded machine
  await open(page);
  expect(await flags(page)).toEqual({ B21_html_ran: null, B21_svg_ran: null });

  const outcome = await openInNewTab(page, HTML_PILL, 'B21_html_ran');

  expect(outcome.kind === 'page' ? outcome.flag : null).toBeNull(); // the CSP already keeps this true
  expect(SCRIPTABLE).not.toContain(loadedAs(outcome)); // today: text/html
});

test.fail('B21: opening an imported SVG icon in a tab does not load it as a page of the site', async ({ page }) => {
  test.slow(); // up to three attempts of OPEN_TIMEOUT per file, on a loaded machine
  await open(page);
  // Drawn as an <img>, the SVG's script never runs; it is the page it is opened as that is the problem.
  const icon = page.locator('#todoList .todo-item', { hasText: 'Has an SVG icon' }).locator('img.icon');
  await expect.poll(() => icon.evaluate((el) => el.complete && el.naturalWidth > 0)).toBe(true);
  expect(await flags(page)).toEqual({ B21_html_ran: null, B21_svg_ran: null });

  const outcome = await openInNewTab(page, SVG_ICON, 'B21_svg_ran');

  expect(outcome.kind === 'page' ? outcome.flag : null).toBeNull();
  expect(SCRIPTABLE).not.toContain(loadedAs(outcome)); // today: image/svg+xml
});
