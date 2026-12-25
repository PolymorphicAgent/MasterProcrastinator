// Helpers for the new app's e2e specs (v1.3.1, tests/e2e/app/): seeding a fixture the way a known classic user's profile looks, reading the
// boot of the page, and a few calls on the page's own store. Not a spec itself.
//
// Changes on purpose at the switch-over (v1.3.9, item 19): no page opens the preview any more, so the isolation fixture
// (tests/helpers/isolation.js), the preview scan (preview-isolation.test.js) and the helpers only the retired preview specs used
// (`flushPreview`, `previewState`, `readPreview`, `waitPreviewLockFree`) are gone. `seedPreviewDb` stays: the copy's lifecycle tests seed the
// preview database a user made at CP-2a.

import fs from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { readLocal, seed } from '../../helpers/seed.js';
import { sealOf, sealedLocal } from '../../helpers/seal.js';
import { REAL_URL, SEED_URL } from '../../helpers/urls.js';
import { REPO_ROOT } from '../../helpers/paths.js';
import { readStamp, stampedFiles } from '../../../tools/stamp.mjs';
import { backupFileIds } from '../../../src/core/backups.js';
import { backupIdOf } from '../../../src/core/ids.js';
import { localDate } from '../../../src/core/time.js';
import { LOADED, STORAGE_SPY } from '../classic/store-support.js';
import { fakes } from '../classic/inline-support.js';
import { CREATED_SWITCH_LABEL, SEARCH_SWITCH_LABEL } from '../../../src/ui/settings/dialog.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { TILE_WORDS } from '../../../src/ui/tile-model.js';
import { CALENDAR_WORDS } from '../../../src/ui/calendar/model.js';
import { EDGE } from '../../../src/ui/pointer-drag.js';

export { sealOf } from '../../helpers/seal.js';

/**
 * No WebGL on a page **or a context** (both have `addInitScript`; on a context it covers every page the test opens, classic's included): the
 * rule of the app specs (v1.3.4; `tests/unit/app-webgl.test.js`). The specs that are not about the particle field call it in a file-level
 * `test.beforeEach(async ({ context }) => { await noWebGL(context); })`: four of them run Playwright's fake clock forward, which steps a
 * running field once per frame of fake time, and most open two or three pages, which software WebGL made ten times slower. Call it before the
 * first navigation.
 */
export function noWebGL(target) {
  return target.addInitScript(() => {
    // v1.3.6: classic 1.0 (/__dev/ref/live1.0/, list-tabs.spec.js' LT7) needs its particle scene to boot and keeps its WebGL; every other page has none
    if (location.pathname.startsWith('/__dev/ref/')) return;
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return /webgl/i.test(String(type)) ? null : getContext.call(this, type, ...args);
    };
  });
}

let stamp = null; // computed once per worker process: it hashes every shipped file

/**
 * The version and build the page is served with (never a literal in a test). The --dev server sends `src/version.js` as a stamp of the
 * files on disk would write it (v1.7.1, server/lib/live.mjs), so it is computed the same way: the disk's `src/version.js` is not what a
 * branch serves. The version is `version.json`'s.
 */
export function stampOf() {
  if (stamp === null) {
    const { version, killSW } = readStamp(REPO_ROOT);
    stamp = { version, build: JSON.parse(stampedFiles(REPO_ROOT, version, { killSW })['version.json']).build };
  }
  return { ...stamp };
}

/**
 * The two seen keys of a profile that has dismissed the first-load dialogs (v1.3.3): `mp.welcomed` and `mp.lastSeenVersion` at the stamped version.
 * `seedApp`, `seedLocalOnly`, `seedKeys` and `seedFixtureLocal` add them by default, so no spec that isn't about the dialogs finds one open; a spec
 * of the dialogs passes `seen: false` or its own values.
 */
export function seenLocal() {
  return { 'mp.welcomed': '1', 'mp.lastSeenVersion': stampOf().version };
}

/** `local` with the entries whose value is `null` or `undefined` dropped (`seed()`'s rule: such a key is absent, never the string `'null'`). */
function withoutNulls(local) {
  return Object.fromEntries(Object.entries(local).filter(([, v]) => v !== null && v !== undefined));
}

/** A fixture's `hw.tasks` list and its files (the fixtures are data: tests/fixtures/<name>.json). */
function readFixture(name) {
  const fx = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'tests', 'fixtures', `${name}.json`), 'utf8'));
  const list = fx.local['hw.tasks'];
  if (!Array.isArray(list)) throw new Error(`fixture ${name}: hw.tasks is not a list`);
  return { list, files: fx.files ?? [] };
}

/** A fixture's whole `local` (data: its `mp.settings` and `mp.tiles` are objects; `seed()` stores a non-string as JSON). For `withSettings`. */
export function fixtureLocalOf(name) {
  return JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'tests', 'fixtures', `${name}.json`), 'utf8')).local;
}

/** Can this engine store a Blob in IndexedDB? (Playwright's WebKit cannot.) Probed in a scratch database that is deleted again. */
export async function canStoreBlob(page) {
  return page.evaluate(async () => {
    const name = 'mpAppBlobProbe';
    let ok = false;
    try {
      const handle = await new Promise((resolve, reject) => {
        const request = indexedDB.open(name, 1);
        request.onupgradeneeded = () => request.result.createObjectStore('s', { keyPath: 'id' });
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise((resolve, reject) => {
          const tx = handle.transaction('s', 'readwrite');
          tx.objectStore('s').put({ id: 'p', blob: new Blob(['x'], { type: 'text/plain' }) });
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject(tx.error);
        });
        ok = true;
      } finally {
        handle.close();
      }
    } catch {
      ok = false;
    }
    await new Promise((resolve) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
      request.onblocked = () => resolve();
    });
    return ok;
  });
}

/**
 * Seed a fixture as a known classic user's profile: its list sealed, `noFirstVisit` and classic's own `lastLoadedVersion`, so classic opened later in
 * the same test loads it and writes nothing (the `v2-fixtures.spec.js` precedent). The fixture's files go in only where a Blob can be stored.
 * `local` adds or overrides keys (a `null` omits one), `files` adds records (in `seed()`'s file form), `seen` (default true) adds the seen keys
 * (`seenLocal`; a key of `local` wins). Leaves `page` at SEED_URL. Returns `{ blobs, list, files }`.
 */
export async function seedApp(page, fixtureName, { local = {}, files: extra = [], seen = true } = {}) {
  const fx = readFixture(fixtureName);
  await seed(page, { local: {} });
  const blobs = await canStoreBlob(page);
  const files = blobs ? [...fx.files, ...extra] : [];
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: LOADED, ...(seen ? seenLocal() : {}), ...sealedLocal(fx.list), ...local }, files });
  return { blobs, list: fx.list, files };
}

/**
 * The same `localStorage` keys as seedApp, without touching IndexedDB (`seed()` always opens and creates `masterProcrastinator`): `page` goes to
 * SEED_URL the way `seed()` does and the keys are set there. For a boot on a profile that has no `masterProcrastinator`. A `null` or `undefined` value
 * omits its key, as in `seed()` (this function calls `localStorage.setItem` itself, which would store the string `'null'`); `seen` as in `seedApp`.
 */
export async function seedLocalOnly(page, fixtureName, { local = {}, seen = true } = {}) {
  const fx = readFixture(fixtureName);
  const entries = withoutNulls({ noFirstVisit: 'true', lastLoadedVersion: JSON.stringify(LOADED), ...(seen ? seenLocal() : {}), ...sealedLocal(fx.list), ...local });
  const pattern = `**${SEED_URL}`;
  await page.route(pattern, (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>seed</title>' }));
  try {
    await page.goto(SEED_URL);
    await page.evaluate((kv) => {
      localStorage.clear();
      for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v);
    }, entries);
  } finally {
    await page.unroute(pattern);
  }
  return { list: fx.list };
}

/** Add the seen keys to a profile that is already seeded (`clear: false`, so everything else stays). Leaves `page` at SEED_URL. */
export function seedSeen(page) {
  return seed(page, { local: seenLocal(), clear: false });
}

/** Seed `local` keys with the seen keys (`seen`, default true; a key of `local` wins and a `null` omits it). Leaves `page` at SEED_URL. */
export function seedKeys(page, local, { seen = true } = {}) {
  return seed(page, { local: { ...(seen ? seenLocal() : {}), ...local } });
}

/**
 * Every key of a fixture's `local` (the `v2-themes` shape: tests/fixtures/<name>.json) with the seen keys, the values as the fixture holds them (a
 * non-string is stored as JSON, `seed()`'s rule). `local` adds or overrides keys. Leaves `page` at SEED_URL.
 */
export function seedFixtureLocal(page, name, { seen = true, local = {} } = {}) {
  const fx = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'tests', 'fixtures', `${name}.json`), 'utf8'));
  return seed(page, { local: { ...(seen ? seenLocal() : {}), ...fx.local, ...local } });
}

/**
 * A new page of the test's context, optionally with an init script, sent where `go(page)` sends it (the spec names its own entry URL:
 * `(p) => p.goto(REAL_URL)`), once its boot has left `booting`.
 */
export async function openApp(context, go, { init } = {}) {
  const page = await context.newPage();
  if (init) await page.addInitScript(init);
  await go(page);
  await waitBooted(page);
  return page;
}

/** Wait until `<html data-mp-boot>` has left `booting`; resolves the final status. */
export async function waitBooted(page) {
  await page.waitForFunction(() => document.documentElement.dataset.mpBoot !== 'booting');
  return page.evaluate(() => document.documentElement.dataset.mpBoot);
}

/** `boot`'s result as plain data, from the same module instance the page loaded. */
export function bootOf(page) {
  return page.evaluate(async () => {
    const m = await import('/src/main.js');
    const b = await m.boot;
    return { status: b.status, mode: b.mode, cause: b.cause, version: b.version, build: b.build };
  });
}

/**
 * The page's particle control's state as plain data (`boot.particles.state()`: `{ on, count, max, source, available, reason, running, frames,
 * points, ripples, hue, textured, colors, material }`), or `null` for a page that never got ready.
 */
export function particlesState(page) {
  return page.evaluate(async () => {
    const { boot } = await import('/src/main.js');
    const b = await boot;
    return b.particles ? b.particles.state() : null;
  });
}

/**
 * Seed a known user whose list is `list` (an array or an exact string; sealed) with `files`, in `seed()`'s file form (a profile like `seedApp`'s, for a spec
 * that builds its own items). `local` adds or overrides keys, `seen` (default true) adds the seen keys. Leaves `page` at SEED_URL. Returns `{ blobs }`:
 * the files go in only where a Blob can be stored (Playwright's WebKit cannot).
 */
export async function seedList(page, list, { local = {}, files = [], seen = true } = {}) {
  await seed(page, { local: {} });
  const blobs = await canStoreBlob(page);
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: LOADED, ...(seen ? seenLocal() : {}), ...sealedLocal(list), ...local }, files: blobs ? files : [] });
  return { blobs };
}

/** The `hw.tasks` the page's localStorage holds, parsed (or `null`). */
export async function storedList(page) {
  const raw = (await readLocal(page, ['hw.tasks']))['hw.tasks'];
  return raw === undefined || raw === null ? null : JSON.parse(raw);
}

/** The `mp.settings` the page's localStorage holds, parsed (or `null`). */
export async function storedSettings(page) {
  const raw = (await readLocal(page, ['mp.settings']))['mp.settings'];
  return raw === undefined || raw === null ? null : JSON.parse(raw);
}

/** The card (the `listitem` of the list that holds a `heading` of exactly this name) of a task. A title that repeats gives several: `.first()` or `.nth()` them. */
export const cardOfApp = (page, title) => page.locator('#list').getByRole('listitem').filter({ has: page.getByRole('heading', { name: title, exact: true }) });

/**
 * The titles of the cards of a section (`'active'`, `'completed'` or, from v1.4.0, `'past'`), in the order they are drawn (a closed accordion still has them in the DOM).
 */
export const cardTitles = (page, section = 'active') => page.locator(`#list .${SECTION_UL[section] ?? SECTION_UL.active} .card .title`).allTextContents();
const SECTION_UL = Object.freeze({ active: 'active-cards', completed: 'completed-cards', past: 'past-cards' });

/** The summaries of the list's two accordions (v1.4.0: `#list .b-acc summary` is two elements): Completed's and the Past & dismissed events'. */
export const completedSummary = (page) => page.locator('#list details.b-acc:has(.completed-cards) > summary');
export const pastSummary = (page) => page.locator('#list details.b-acc:has(.past-cards) > summary');

// ---------- the calendar (v1.5.0) ----------

/**
 * Press Calendar in the toolbar's List | Calendar switch and wait until the month is shown; resolves the calendar's section (`#calendar`). A press stores
 * `mp.settings.view`, as a user's does; a page that opens with a stored `view: 'calendar'` is there already (nothing is written by pressing the shown view).
 */
export async function showCalendar(page) {
  await page.getByRole('group', { name: CALENDAR_WORDS.view, exact: true }).getByRole('button', { name: CALENDAR_WORDS.calendar, exact: true }).click();
  await expect(page.locator('#app')).toHaveAttribute('data-view', 'calendar');
  const calendar = page.locator('#calendar');
  await expect(calendar.locator('.cal-title')).toBeVisible();
  return calendar;
}

/**
 * Press Week in the calendar's Month | Week (v1.5.1; the calendar is opened first where the list is shown) and wait until the strip is shown; resolves the
 * calendar's section (`#calendar`). A press of Week stores `mp.settings.calendarMode`, as a user's does; a page that opens with a stored week is there already.
 */
export async function showWeek(page) {
  const calendar = await showCalendar(page);
  await calendar.getByRole('group', { name: CALENDAR_WORDS.range, exact: true }).getByRole('button', { name: CALENDAR_WORDS.week, exact: true }).click();
  await expect(calendar.locator('ul.week')).toBeVisible();
  return calendar;
}

/** The week's day of a date (`'2026-12-19'`): `li.wday[data-date]` of the strip. */
/**
 * The rail's content (v1.5.3): `.rail-body`, in the rail from 1200 px and in the block above the list below that width. The block is opened first (a press on its
 * summary, only when it is closed). Call it in the List view of a booted page.
 */
export async function rail(page) {
  const fold = page.locator('#app details.rail-fold');
  if (await fold.isVisible() && !(await fold.evaluate((el) => el.open))) await fold.locator(':scope > summary').click();
  return page.locator('.rail-body');
}

/**
 * The page at its top, two frames painted (v1.5.3). The closed block above the list pushes the cards down, so on a phone an earlier step can leave the page
 * scrolled; Playwright scrolling back to a toolbar button would then close the menu that button opens (a menu closes on a scroll, and the event comes after the
 * click). Call it before such a press.
 */
export const scrollToTop = (page) => page.evaluate(() => new Promise((done) => {
  window.scrollTo(0, 0);
  requestAnimationFrame(() => requestAnimationFrame(done));
}));

export const dayOf = (page, date) => page.locator(`#calendar li.wday[data-date="${date}"]`);

/** The month grid's cell of a date (`'2026-12-19'`): `td[data-date]`, the neighbouring months' days included. */
export const cellOf = (page, date) => page.locator(`#calendar td[data-date="${date}"]`);

/**
 * The chips of exactly this title within `scope` (the page or a locator, such as `cellOf`'s): the calendar's `button.chip` and the agenda's and the week's `button.wev`. One item
 * can have a chip in several places, and a title that repeats gives several: scope them, or take `.first()`.
 */
export const chipOf = (scope, title) => scope.locator(`:is(button.chip, button.wev):has(> .ctt:text-is(${JSON.stringify(title)}))`);

/**
 * Make two points of the page ready for a held pointer (v1.5.2): scroll so that the middle between the centres of the locators `from` and `to` is as near the middle
 * of the band (the header's bottom to `innerHeight`) as the page scrolls, read both boxes again and assert that both centres are at least `EDGE` inside the band, so
 * nothing autoscrolls under the pointer. Resolves the two centres, `{ from: { x, y }, to: { x, y } }`. Each locator must match one element.
 */
export async function bandPoints(page, from, to) {
  const centre = async (locator) => {
    const b = await locator.boundingBox();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const band = () => page.evaluate(() => ({ top: Math.max(0, document.querySelector('.app-header').getBoundingClientRect().bottom), bottom: window.innerHeight }));
  for (let pass = 0; pass < 2; pass += 1) { // twice: the header's bottom can change once the page has scrolled
    const { top, bottom } = await band();
    const by = ((await centre(from)).y + (await centre(to)).y) / 2 - (top + bottom) / 2;
    await page.evaluate((dy) => window.scrollBy({ top: dy, left: 0, behavior: 'instant' }), by);
  }
  const points = { from: await centre(from), to: await centre(to) };
  const { top, bottom } = await band();
  for (const { y } of [points.from, points.to]) {
    expect(y, 'a point of the drag is clear of the top edge zone').toBeGreaterThanOrEqual(top + EDGE);
    expect(y, 'a point of the drag is clear of the bottom edge zone').toBeLessThanOrEqual(bottom - EDGE);
  }
  return points;
}

/**
 * A drag with the mouse in the calendar (v1.5.2): press the middle of `chip` (a locator: a chip, a row or a grip), move to the middle of `day` (a day's cell or
 * `li.wday`) in steps and release; `bandPoints` scrolls first. `{ hold: true }` leaves the button down (the caller ends it). Resolves the drop point `{ x, y }`.
 */
export async function dragChip(page, chip, day, { hold = false } = {}) {
  const { from, to } = await bandPoints(page, chip, day);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  if (!hold) await page.mouse.up();
  return to;
}

/**
 * A seed's `local` with `mp.settings` set to the fixture's own `mp.settings` (an object, or `{}` when it has none) merged with `patch` (v1.4.0; the
 * fixture `v2-classic-edited` stores `filterType: 'events'`, so a spec that is not about the filter seeds `withSettings(fx.local, { filterType: 'all' })`).
 * `fixtureLocal` is a fixture's `local` (as `readFixture(name).local`) or `{}`; the result also carries every other key given in `extra`.
 */
export function withSettings(fixtureLocal, patch, extra = {}) {
  const raw = fixtureLocal?.['mp.settings'];
  const base = typeof raw === 'string' ? JSON.parse(raw) : (raw ?? {});
  return { 'mp.settings': { ...base, ...patch }, ...extra };
}

/**
 * Every picture of the list is settled: all `<img>` are `complete` and the list's pictures and links have not changed for five frames in a row (a card
 * fills its icon and pills as the file reads resolve, so a shot taken before would show a placeholder where the stored file goes).
 */
export function imagesSettled(page) {
  return page.waitForFunction(() => {
    const sign = () => [...document.querySelectorAll('#list img, #list a.attachment-pill')].map((el) => (el.tagName === 'IMG' ? `${el.getAttribute('src')}|${el.complete}` : el.getAttribute('href'))).join('\n');
    const imgs = [...document.querySelectorAll('#list img')];
    if (!imgs.every((i) => i.complete)) return false;
    const w = window;
    const now = sign();
    if (w.__imgSig !== now) {
      w.__imgSig = now;
      w.__imgStable = 0;
      return false;
    }
    w.__imgStable = (w.__imgStable ?? 0) + 1;
    return w.__imgStable >= 5;
  }, null, { polling: 'raf', timeout: 30_000 });
}

/**
 * Open a card's ⋯ menu with the mouse: the action bar shows on hover (and always on a touch screen), so the card is hovered first. Resolves the menu's
 * locator (`role=menu`).
 */
export async function openCardMenu(page, title) {
  const card = cardOfApp(page, title).first();
  // A toast (fixed at the bottom of a phone's screen) can cover the card's bar: Playwright then scrolls to a point the click can hit, and the menu closes on
  // that scroll of the document. A test that opens the menu of a card in the lower half of a phone's screen does it before it shows a toast.
  await card.hover();
  await card.getByRole('button', { name: `More actions for ${title}`, exact: true }).click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  return menu;
}

/**
 * A drag with the mouse (v1.3.5's engine): press the handle of the card `from` (a title), move to the gap before the card `before` (a title; `null`: after the
 * last Active card) in steps and release. `{ hold: true }` leaves the button down (the caller ends it: Escape and `page.mouse.up()`), `{ release: false }` too.
 * Resolves the gap's point `{ x, y }`.
 */
export async function dragCard(page, from, before, { hold = false } = {}) {
  const handle = await cardOfApp(page, from).first().locator('.drag-handle').boundingBox();
  const start = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
  let y;
  if (before === null) {
    const last = await page.locator('#list .active-cards .card').last().boundingBox();
    y = last.y + last.height - 4;
  } else {
    const target = await cardOfApp(page, before).first().boundingBox();
    y = target.y + 4;
  }
  const end = { x: start.x + 20, y };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 8 });
  if (!hold) await page.mouse.up();
  return end;
}

/**
 * Record the type of every Blob that becomes an object URL (an init script: call it after `seed()` and before the first navigation): `window.__blobTypes`
 * maps each URL to its `blob.type` and `window.__blobSizes` to its `blob.size`. `blobTypes(page)` and `blobSizes(page)` read them. (`files-view-support.js`' `watchFiles` records the same; this one has no `get` wrapper.)
 * No test fetches a `blob:` URL: `connect-src 'self'` refuses it.
 */
export async function watchBlobTypes(page) {
  await page.addInitScript(() => {
    const types = (window.__blobTypes = {});
    const sizes = (window.__blobSizes = {});
    const create = URL.createObjectURL;
    URL.createObjectURL = function (blob) {
      const url = create.call(this, blob);
      types[url] = blob && blob.type;
      sizes[url] = blob && blob.size;
      return url;
    };
  });
}

/** What `watchBlobTypes` recorded: `{ [blob: URL]: type }`. */
export const blobTypes = (page) => page.evaluate(() => window.__blobTypes);

/** What `watchBlobTypes` recorded of the sizes: `{ [blob: URL]: bytes }`. */
export const blobSizes = (page) => page.evaluate(() => window.__blobSizes);

/** The text of the shown toast (`#toasts` or the open dialog's host), or `null`. */
export async function toastText(page) {
  const toast = page.locator('.toast');
  return (await toast.count()) === 0 ? null : toast.first().textContent();
}

/** The store's pending work has settled (`store.idle()`): every write the page started has finished. */
export const storeIdle = (page) => page.evaluate(async () => {
  const { boot } = await import('/src/main.js');
  const b = await boot;
  await b.store.idle();
});

/** `window.boot.list.state()` as plain data (the list's `{ query, sort, sortStored, searchOpen, deferred, active, completed }`), or `null`. */
export const listState = (page) => page.evaluate(async () => {
  const { boot } = await import('/src/main.js');
  const b = await boot;
  return b.list === null ? null : b.list.state();
});

/** Open Settings (⚙️) and its Appearance tab; resolves the dialog's locator. */
export async function openAppearance(page) {
  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(dialog).toBeVisible();
  await page.getByRole('tab', { name: 'Appearance', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Appearance', exact: true })).toHaveAttribute('aria-selected', 'true');
  return dialog;
}

/** The four particle controls of an open Appearance panel, by role and name. */
export function particleControls(dialog) {
  return {
    toggle: dialog.getByRole('switch', { name: 'Particles', exact: true }),
    amount: dialog.getByRole('slider', { name: 'Amount', exact: true }),
    max: dialog.getByRole('spinbutton', { name: 'Max', exact: true }),
    reset: dialog.getByRole('button', { name: 'Reset to 5,000', exact: true }),
  };
}

/**
 * The page's theme as plain data: `{ id, source, mode, scheme, meta, props, shown, forced }` from `boot.theme.current()` and `<html>`: `mode` is
 * `data-theme`, `scheme` the computed `color-scheme`, `meta` the `color-scheme` meta's content and `props` every managed property that `<html>`
 * carries inline (`ENGINE_PROPS`: name to value, an absent one is `null`). `shown` (v1.6.1) is the id of the theme on the page (`theme.shown()`:
 * the fallback while forced dark hides a light one) and `forced` the engine's `forced()`.
 */
export function themeState(page) {
  return page.evaluate(async () => {
    const { boot } = await import('/src/main.js');
    const b = await boot;
    const { ENGINE_PROPS } = await import('/src/theme/engine.js');
    const cur = b.theme.current();
    const root = document.documentElement;
    const props = {};
    for (const name of ENGINE_PROPS) {
      const v = root.style.getPropertyValue(name);
      props[name] = v === '' ? null : v;
    }
    return {
      id: cur.theme.id,
      source: cur.source,
      mode: root.dataset.theme ?? null,
      scheme: getComputedStyle(root).colorScheme,
      meta: document.querySelector('meta[name="color-scheme"]')?.content ?? null,
      props,
      shown: b.theme.shown().id,
      forced: b.theme.forced(),
    };
  });
}

/**
 * The first-load dialogs' result as plain data (`{ shown, why, saved }`), or `null` for a page that never got ready. The promise settles when the
 * dialog it opened has closed (the keys are written then), so a test that sees a dialog closes it first and then asks.
 */
export function firstLoadOf(page) {
  return page.evaluate(async () => {
    const { boot } = await import('/src/main.js');
    const b = await boot;
    if (b.firstLoad === null) return null;
    const r = await b.firstLoad;
    return { shown: r.shown, why: r.why, saved: r.saved };
  });
}

/** The text of `#app-status`. */
export const statusLine = (page) => page.locator('#app-status').textContent();

/** `store.addItem({ title })` in the page; resolves the result's status. */
export const addItem = (page, title) => page.evaluate(async (t) => {
  const { boot } = await import('/src/main.js');
  const b = await boot;
  return (await b.store.addItem({ title: t })).status;
}, title);

/** The titles the page's store shows, in order. */
export const titlesOf = (page) => page.evaluate(async () => {
  const { boot } = await import('/src/main.js');
  const b = await boot;
  return b.store.tasks().views.map((v) => v.title);
});

/** The ids the page's store shows, in order. */
export const idsOf = (page) => page.evaluate(async () => {
  const { boot } = await import('/src/main.js');
  const b = await boot;
  return b.store.tasks().views.map((v) => v.id);
});

/** The record ids of `masterProcrastinator`'s `files` store (`null` when the origin has no such database; never creates it). */
export function realRecordIds(page) {
  return page.evaluate(async () => {
    const listed = await indexedDB.databases();
    if (!listed.some((d) => d.name === 'masterProcrastinator')) return null;
    const handle = await new Promise((resolve, reject) => {
      const request = indexedDB.open('masterProcrastinator');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const request = handle.transaction('files', 'readonly').objectStore('files').getAllKeys();
        request.onsuccess = () => resolve([...request.result].sort());
        request.onerror = () => reject(request.error);
      });
    } finally {
      handle.close();
    }
  });
}

/** The names of the origin's databases. */
export const databaseNames = (page) => page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name).sort());

/** Annotate a reduced check as untestable here (listed under "Untestable here" in the progress file). */
export function untestable(testInfo, text) {
  testInfo.annotations.push({ type: 'untestable', description: text });
}

/** The new-app CSP, spelled out (as tests/server/csp.test.js spells it); the e2e server pins CSP_MODE to enforce. */
export const NEWAPP_CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self'",
  "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'none'", "worker-src 'self'",
  "manifest-src 'self'", "require-trusted-types-for 'script'", 'trusted-types mp-md mp-sw',
].join('; ');

/**
 * Decode a PNG once, in a new page of the same context made with `setContent` (that page has no CSP, so `fetch` of a `data:` URL works there;
 * classic's smoke.spec.js method), and read what `job` asks for: `{ points }` (the pixel at each `[x, y]`) or `{ extreme }` (-1: the darkest pixel,
 * 1: the brightest, by `299r + 587g + 114b`). The page is closed again.
 */
async function readPng(context, png, job) {
  const decoder = await context.newPage();
  try {
    await decoder.setContent('<!doctype html><meta charset="utf-8"><title>decode</title>');
    return await decoder.evaluate(async ({ base64, points, extreme }) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      const at = (i) => [data[i], data[i + 1], data[i + 2]];
      if (points !== undefined) {
        return points.map(([x, y]) => {
          const px = Math.floor(x);
          const py = Math.floor(y);
          if (px < 0 || py < 0 || px >= bitmap.width || py >= bitmap.height) throw new Error(`no pixel at ${px}, ${py} of a ${bitmap.width} x ${bitmap.height} picture`);
          return at((py * bitmap.width + px) * 4);
        });
      }
      let best = 0;
      let bestWeight = null;
      for (let i = 0; i < data.length; i += 4) {
        const weight = (299 * data[i] + 587 * data[i + 1] + 114 * data[i + 2]) * extreme;
        if (bestWeight === null || weight > bestWeight) {
          best = i;
          bestWeight = weight;
        }
      }
      return at(best);
    }, { base64: png.toString('base64'), ...job });
  } finally {
    await decoder.close();
  }
}

/**
 * The painted pixel at (x, y) of a PNG screenshot, as [r, g, b]; with a list of `[x, y]` points in place of `x`, the pixel of each, from one decode.
 * What a screenshot shows is what the browser painted, so a forced dark mode is in it.
 */
export async function pixelAt(context, png, x, y) {
  const many = Array.isArray(x);
  const pixels = await readPng(context, png, { points: many ? x : [[x, y]] });
  return many ? pixels : pixels[0];
}

/** The darkest painted pixel of a PNG (crop it first: an element's screenshot), as [r, g, b]. */
export const darkestIn = (context, png) => readPng(context, png, { extreme: -1 });

/** The brightest painted pixel of a PNG, as [r, g, b]. */
export const brightestIn = (context, png) => readPng(context, png, { extreme: 1 });

/** The selectors whose boxes `recordMoves` records, in order (the brief's "recorded boxes"): the header, its buttons, the strip, the toolbar and its buttons. */
export const RECORDED_BOXES = Object.freeze(['.app-header', '.app-header button', '.b-strip', '.b-toolbar', '.b-toolbar button']);

/**
 * Record how the shell moves while it loads (U7: nothing the page does after its first paint moves a box). Call it before `page.goto`. An init script
 * starts a `requestAnimationFrame` loop at document start and, from the first frame in which `.b-toolbar` exists, pushes one sample per frame into
 * `window.__moves`: `{ t: performance.now(), mode: <html data-mp-mode> or null, boot: <html data-mp-boot>, title: <the h1's width>, boxes: [[selector,
 * index, x, y, width, height, id], ...] }` (v1.4.3: the element's `id`, so a test can leave one box out), until `window.__movesStop` is set. It also notes in `window.__typingDoneAt` the time of the first frame that
 * saw the title's `typing` animation finished. `src/main.js` is held back `holdMs` before it is served, so frames are painted before the module ran
 * (`mode` is null until the module sets `data-mp-mode` at its start).
 */
export async function recordMoves(page, { holdMs = 500 } = {}) {
  await page.addInitScript((selectors) => {
    window.__moves = [];
    window.__movesStop = false;
    window.__typingDoneAt = null;
    let started = false;
    const frame = () => {
      if (window.__movesStop) return;
      const now = performance.now();
      if (!started && document.querySelector('.b-toolbar') !== null) started = true;
      if (started) {
        if (window.__typingDoneAt === null && document.getAnimations().some((a) => a.animationName === 'typing' && a.playState === 'finished')) window.__typingDoneAt = now;
        const boxes = [];
        for (const selector of selectors) {
          document.querySelectorAll(selector).forEach((el, index) => {
            const r = el.getBoundingClientRect();
            boxes.push([selector, index, r.x, r.y, r.width, r.height, el.id]);
          });
        }
        const title = document.querySelector('.typing-title');
        window.__moves.push({
          t: now,
          mode: document.documentElement.dataset.mpMode ?? null,
          boot: document.documentElement.dataset.mpBoot ?? null,
          title: title === null ? null : title.getBoundingClientRect().width,
          boxes,
        });
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }, RECORDED_BOXES);
  await page.route('**/src/main.js', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, holdMs));
    await route.continue();
  });
}

/**
 * The samples `recordMoves` took, once the window has closed: the title's `typing` animation has finished, 1000 ms more have passed and the page's own
 * clock is at 5500 ms or more (two half-cycles of the 2.5 s glitch, with a margin). It waits on the page's clock for an event the page recorded, never
 * a sleep, then stops the loop and returns the samples.
 */
export async function movesOf(page) {
  await page.waitForFunction(() => window.__typingDoneAt !== null && performance.now() >= window.__typingDoneAt + 1000 && performance.now() >= 5500, null, { timeout: 30_000 });
  return page.evaluate(() => {
    window.__movesStop = true;
    return window.__moves;
  });
}

/**
 * The open task dialog (v1.3.7; v1.4.0 adds the event's titles): New, Edit or View a task or an event (`mp-task`; the question "This item was deleted" is another dialog).
 * Changes on purpose in v1.4.2: the heading of a dialog opened from an insert line names its place (`New task at position 2`), so the pattern takes `at position N`.
 */
export const taskDialog = (page) => page.getByRole('dialog', { name: /^(New|Edit|View) (task|event)( at position \d+)?$/ });

/**
 * Open a card's Edit dialog with the mouse: the bar shows on hover (and always on a touch screen), so the card is hovered first. `title` is the card's title;
 * `nth` picks among cards that repeat it. Resolves the dialog's locator (`taskDialog`), shown.
 */
export async function openEdit(page, title, { nth = 0 } = {}) {
  const card = cardOfApp(page, title).nth(nth);
  await card.hover();
  await card.getByRole('button', { name: `Edit ${title}`, exact: true }).click();
  const dialog = taskDialog(page);
  await expect(dialog).toBeVisible();
  return dialog;
}

/**
 * Pick files through the file chooser that the visible button of the task dialog opens (its `<input type="file">` is hidden; probe 3: a hidden input clicked
 * from a visible button's handler raises Playwright's `filechooser` in all three engines). `buttonName` is `Upload…` or `Add files…`, `files` Playwright's
 * `{ name, mimeType, buffer }` (or paths). Resolves once the chooser has been given the files.
 */
export async function pickFiles(page, buttonName, files) {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    taskDialog(page).getByRole('button', { name: buttonName, exact: true }).click(),
  ]);
  await chooser.setFiles(files);
}

// ---------- v1.3.8: the Data tab's helpers ----------

/** Run `fn(page)` on the blank seed page (`seed()`'s route), then take the route away again. Leaves `page` at SEED_URL. */
async function onSeedPage(page, fn) {
  const pattern = `**${SEED_URL}`;
  await page.route(pattern, (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>seed</title>' }));
  try {
    await page.goto(SEED_URL);
    return await fn(page);
  } finally {
    await page.unroute(pattern);
  }
}

/**
 * Put raw backup records into `masterProcrastinator`'s `files` store (§4.9's fields, the blob a JSON copy of `keys`), as the app wrote them. Call it after `seedApp`
 * (its `seed()` clears the store) and before the first navigation; no app page is running. Each record: `{ kind, createdAt, app = '1.3.6', build = 'seed-build',
 * keys = {}, tasks, fileIds }`: `tasks` (a list) is the shorthand for `keys['hw.tasks']` (the list's JSON) and its seal; a non-string value of `keys` is stored as JSON;
 * `fileIds` defaults to what `backupFileIds(keys)` computes (the app's own rule). `raw` (an object) is put as it is instead, for a record the app can't read
 * (`{ id: 'b_daily_1', blob: 'not a blob' }`). Where a Blob can't be stored (Playwright's WebKit) nothing is put. Resolves `{ blobs, ids }` (the ids in the order given;
 * `ids` is empty without blobs). Leaves `page` at SEED_URL.
 */
export async function seedBackup(page, records) {
  if (!Array.isArray(records)) throw new TypeError('seedBackup: records must be an array');
  const planned = records.map((r) => {
    if (r.raw !== undefined) return { raw: r.raw };
    const { kind, createdAt, app = '1.3.6', build = 'seed-build', keys = {}, tasks, fileIds } = r;
    const text = {};
    for (const [k, v] of Object.entries(keys)) text[k] = typeof v === 'string' ? v : JSON.stringify(v);
    if (tasks !== undefined) {
      text['hw.tasks'] = typeof tasks === 'string' ? tasks : JSON.stringify(tasks);
      text['hw.tasksSeal'] = sealOf(text['hw.tasks']);
    }
    const json = JSON.stringify({ format: 'mp-backup', version: 1, kind, createdAt, app, build, keys: text });
    return {
      id: backupIdOf(kind, createdAt),
      json,
      name: `todo-backup-${kind}-${localDate(createdAt)}.json`,
      type: 'application/json',
      kind,
      createdAt,
      app,
      build,
      size: Buffer.byteLength(json, 'utf8'),
      fileIds: fileIds ?? backupFileIds(text),
    };
  });
  return onSeedPage(page, async (p) => {
    if (!(await canStoreBlob(p))) return { blobs: false, ids: [] };
    await p.evaluate(async (list) => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('masterProcrastinator', 1);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains('files')) request.result.createObjectStore('files', { keyPath: 'id' });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction('files', 'readwrite');
        const os = tx.objectStore('files');
        for (const r of list) {
          if (r.raw !== undefined) os.put(r.raw);
          else {
            const { json, ...rest } = r;
            os.put({ ...rest, blob: new Blob([json], { type: 'application/json' }) });
          }
        }
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    }, planned);
    return { blobs: true, ids: planned.map((r) => (r.raw !== undefined ? r.raw.id : r.id)) };
  });
}

/**
 * Create the preview database `mpPreview` (the stores of adapters.js' layout: `kv` by `key`, `files` by `id`) and fill it, the way a preview page left it: `kv` a
 * `{ key: value }` object of strings (`'hw.tasks'`, `'hw.tasksSeal'`, the groups, and the meta keys `'preview.copiedAt'` and `'preview.deleteAfter'`), `files` records in `seed()`'s
 * file form (`{ id, name, type, text | base64 | bytes | dataURL }`; each stored as `{ id, blob, name, type }`). It takes no URL (a helper never names the
 * preview page): the page goes to SEED_URL, as `seed()` does. Where a Blob can't be stored the `files` are left out. Resolves `{ blobs }`. Leaves `page` at SEED_URL.
 */
export async function seedPreviewDb(page, { kv = {}, files = [] } = {}) {
  const records = Object.entries(kv).map(([key, value]) => {
    if (typeof value !== 'string') throw new TypeError('seedPreviewDb: every kv value must be a string');
    return { key, value };
  });
  const filePlans = files.map((f) => {
    if (typeof f.id !== 'string') throw new TypeError('seedPreviewDb: every file needs a string id');
    const bytes = typeof f.base64 === 'string' ? Buffer.from(f.base64, 'base64')
      : typeof f.text === 'string' ? Buffer.from(f.text, 'utf8')
        : Array.isArray(f.bytes) || f.bytes instanceof Uint8Array ? Buffer.from(f.bytes)
          : typeof f.dataURL === 'string' ? Buffer.from(f.dataURL.slice(f.dataURL.indexOf(',') + 1), 'base64') : Buffer.alloc(0);
    const type = f.type ?? (typeof f.dataURL === 'string' ? /^data:([^;,]*)/.exec(f.dataURL)?.[1] : undefined) ?? 'application/octet-stream';
    return { id: f.id, name: f.name ?? f.id, type, base64: bytes.toString('base64') };
  });
  return onSeedPage(page, async (p) => {
    const blobs = await canStoreBlob(p);
    await p.evaluate(async ({ kvRecords, fileRecords }) => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('mpPreview', 1);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains('kv')) request.result.createObjectStore('kv', { keyPath: 'key' });
          if (!request.result.objectStoreNames.contains('files')) request.result.createObjectStore('files', { keyPath: 'id' });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction(['kv', 'files'], 'readwrite');
        for (const r of kvRecords) tx.objectStore('kv').put(r);
        for (const f of fileRecords) {
          const bytes = Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0));
          tx.objectStore('files').put({ id: f.id, blob: new Blob([bytes], { type: f.type }), name: f.name, type: f.type });
        }
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    }, { kvRecords: records, fileRecords: blobs ? filePlans : [] });
    return { blobs };
  });
}

/**
 * Replace `navigator.storage` with a fake (an init script: call it before the first navigation; `window.__storageCalls` counts `estimate`, `persisted` and `persist`,
 * `storageCalls(page)` reads them). `spec`: `usage` and `quota` (bytes, what `estimate()` answers), `persisted` (what `persisted()` answers), `persist` (what `persist()`
 * answers; default `false`, a real headless browser's answer). Each of `estimate`, `persisted` and `persist` may instead be `'never'` (a promise that never settles: Firefox's
 * `persist()` waits for a prompt), `'reject'` (rejects) or `'absent'` (the function is missing); `absent: true` removes `navigator.storage` altogether (a non-secure origin).
 */
export async function fakeStorage(page, spec = {}) {
  await page.addInitScript((s) => {
    const calls = (window.__storageCalls = { estimate: 0, persisted: 0, persist: 0 });
    const answer = (name, mode, value) => {
      if (mode === 'absent') return undefined;
      return () => {
        calls[name] += 1;
        if (mode === 'never') return new Promise(() => {});
        if (mode === 'reject') return Promise.reject(new Error('refused'));
        return Promise.resolve(value);
      };
    };
    const modeOf = (v) => (v === 'never' || v === 'reject' || v === 'absent' ? v : null);
    const fake = {};
    const estimate = answer('estimate', modeOf(s.estimate), { usage: s.usage ?? 0, quota: s.quota ?? 0 });
    const persisted = answer('persisted', modeOf(s.persisted), s.persisted === true);
    const persist = answer('persist', modeOf(s.persist), s.persist === true);
    if (estimate) fake.estimate = estimate;
    if (persisted) fake.persisted = persisted;
    if (persist) fake.persist = persist;
    Object.defineProperty(Navigator.prototype, 'storage', { configurable: true, get: () => (s.absent === true ? undefined : fake) });
  }, spec);
}

/** What `fakeStorage` counted: `{ estimate, persisted, persist }` (the number of calls the page made). */
export const storageCalls = (page) => page.evaluate(() => ({ ...window.__storageCalls }));

// Changes on purpose in v1.7.3: 'files' (the Stored files section)
const DATA_SECTIONS = Object.freeze(['storage', 'export', 'import', 'completed', 'backups', 'files', 'copy']);

/**
 * Open Settings (⚙️) on its Data tab (a click on the tab, as a user does) and, with `section` (`'storage'`, `'export'`, `'import'`, `'completed'`, `'backups'`, `'files'`, `'copy'`), wait
 * for that section's heading (`#data-<section>`) to be shown. Resolves the dialog's locator.
 */
export async function openData(page, section) {
  if (section !== undefined && !DATA_SECTIONS.includes(section)) throw new TypeError('openData: section must be one of the Data tab\'s sections');
  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(dialog).toBeVisible();
  await page.getByRole('tab', { name: 'Data', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Data', exact: true })).toHaveAttribute('aria-selected', 'true');
  if (section !== undefined) await expect(dialog.locator(`#data-${section}`)).toBeVisible();
  return dialog;
}

/**
 * Run `run()` (the click or key press that exports) and wait for the download it starts: resolves `{ name, text }`, the suggested file name and the file's text
 * (`JSON.parse(text)` is the export). A run that starts no download times out at the test's expect timeout.
 */
export async function downloadOf(page, run) {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 10_000 }), run()]);
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return { name: download.suggestedFilename(), text: Buffer.concat(chunks).toString('utf8') };
}

// ---------- v1.4.1: the dates specs' helpers (dates-list.spec.js, dates-dialog.spec.js, dates-tabs.spec.js) ----------

/** The fixture of the dates specs (tests/fixtures/v2-task-dates.json: dated around 2026-12-19; its `t0` is only `firstload-fixtures`'). */
export const DATES_FIXTURE = 'v2-task-dates';
/** The local clock the dates specs read the fixture at: Sat 2026-12-19 10:00 (never the fixture's own `t0`: the config pins no time zone). */
export const DATES_NOW = new Date(2026, 11, 19, 10, 0, 0);

/**
 * Seed `fixture` (default `DATES_FIXTURE`; `local` adds or overrides keys, a `null` omits one), put the Storage spy on, set the clock and open `/` ready.
 * `install: true` installs the clock (its timers run, and the test moves them with `runFor` and `pauseAt`); the default fixes it (`setFixedTime`, nothing moves).
 * `now` is a Date. Resolves `{ blobs, list }` (`blobs`: whether this engine can store a Blob; where not, the store is read-only here, WebKit's case).
 */
export async function openDates(page, { fixture = DATES_FIXTURE, local = {}, now = DATES_NOW, install = false, spy = true } = {}) {
  const { blobs, list } = await seedApp(page, fixture, { local });
  if (spy) await page.addInitScript(STORAGE_SPY);
  if (install) await page.clock.install({ time: now });
  else await page.clock.setFixedTime(now);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
  return { blobs, list };
}

/** The toolbar's ⋯ button, and its "Show date created" checkbox item (shown while the menu is open). */
export const moreButton = (page) => page.getByRole('button', { name: 'More options', exact: true });
export const createdMenuItem = (page) => page.getByRole('menu', { name: 'More options', exact: true }).getByRole('menuitemcheckbox', { name: 'Show date created', exact: true });

/** Open ⋯ and click "Show date created" (the menu closes on a select). */
export async function toggleCreatedItem(page) {
  await moreButton(page).click();
  await createdMenuItem(page).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
}

/** Open Settings (⚙️); the General tab is the first one a page opens. Resolves the dialog's locator. */
export async function openSettingsDialog(page) {
  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** General's "Show date created on cards" switch of an open Settings dialog. */
export const createdSwitch = (dialog) => dialog.getByRole('switch', { name: CREATED_SWITCH_LABEL, exact: true });

/** General's "Search in the toolbar" switch of an open Settings dialog (v1.4.3, the second switch). */
export const searchSwitch = (dialog) => dialog.getByRole('switch', { name: SEARCH_SWITCH_LABEL, exact: true });

/** The created lines of the list (every card's `span.created`, the Completed ones too: a closed accordion keeps them in the DOM). */
export const createdLines = (page) => page.locator('#list .card .metaline .created');

/** The writes of `mp.settings` that the Storage spy has seen (`openDates` puts the spy on). */
export async function settingsWriteLog(page) {
  return (await page.evaluate(() => window.__writes)).filter((w) => w.key === 'mp.settings');
}

// ---------- v1.4.2: the move controls and the insert line ----------

const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The card's ↑ Move to top button of the bar (in the DOM on every live card; `display: none` at 560 px and narrower, so the locator includes hidden elements: use `isVisible()` to ask). */
export const topButtonOf = (page, title) => cardOfApp(page, title).first().getByRole('button', { name: `Move to top: ${title}`, exact: true, includeHidden: true });

/** The card's ⇄ Swap with… button of the bar (same visibility as ↑). */
export const swapButtonOf = (page, title) => cardOfApp(page, title).first().getByRole('button', { name: `Swap with… for ${title}`, exact: true, includeHidden: true });

/** The card's ⋯ button. */
export const moreOf = (page, title) => cardOfApp(page, title).first().getByRole('button', { name: `More actions for ${title}`, exact: true });

/** The card's insert line's pill (`＋ New task here`): in the card, hit-testable only while the line is hovered or focused (or always on a touch screen). */
export const insertButtonOf = (page, title) => cardOfApp(page, title).first().locator('.ins .ins-btn');

/** The card's ⋯ menu (`role=menu`), opened by the mouse. */
async function openMore(page, title) {
  const card = cardOfApp(page, title).first();
  await card.hover();
  const more = moreOf(page, title);
  await more.click();
  const menu = page.getByRole('menu', { name: `More actions for ${title}`, exact: true });
  await expect(menu).toBeVisible();
  return { more, menu };
}

/**
 * Move a card to the top with the mouse: the bar's ↑ where it is shown (the card is hovered first), else ⋯ then Move to top (the `mobile` project, 390 px, hides ↑
 * and ⇄: the menu has them). `{ force: true }` clicks a control that is `aria-disabled` (it takes the click and answers with its reason). Resolves the control that was
 * used (↑, or ⋯ in the menu path), for the focus assertions.
 */
export async function moveTopOf(page, title, { force = false } = {}) {
  const card = cardOfApp(page, title).first();
  await card.hover();
  const top = topButtonOf(page, title);
  if (await top.isVisible()) {
    await top.click({ force });
    return top;
  }
  const { more, menu } = await openMore(page, title);
  await menu.getByRole('menuitem', { name: 'Move to top', exact: true }).click({ force });
  return more;
}

/**
 * Open a card's Swap picker (the menu `Swap “title” with…`) with the mouse: the bar's ⇄ where it is shown, else ⋯ then Swap with…. Resolves `{ control, picker }`: the
 * control that was used (⇄, or ⋯) and the picker's locator. `{ force: true }` clicks a control that is `aria-disabled` (no picker opens then).
 */
export async function swapOf(page, title, { force = false } = {}) {
  const card = cardOfApp(page, title).first();
  await card.hover();
  const swap = swapButtonOf(page, title);
  const picker = page.getByRole('menu', { name: `Swap “${title}” with…`, exact: true });
  if (await swap.isVisible()) {
    await swap.click({ force });
    return { control: swap, picker };
  }
  const { more, menu } = await openMore(page, title);
  await menu.getByRole('menuitem', { name: 'Swap with…', exact: true }).click({ force });
  return { control: more, picker };
}

/** A picker entry by its card's title (its name is `title #n` or `title #n · event`: the label and the hint, one space). */
export const swapEntry = (picker, title) => picker.getByRole('menuitem', { name: new RegExp(`^${escapeRe(title)} #\\d+( · event)?$`) });

/** Swap `title` with `other`: `swapOf`, then the entry of `other`. Resolves the control that opened the picker (⇄, or ⋯ in the menu path). */
export async function pickSwap(page, title, other) {
  const { control, picker } = await swapOf(page, title);
  await expect(picker).toBeVisible();
  await swapEntry(picker, other).click();
  return control;
}

/**
 * Open the insert line under a card with the mouse (the line's gap is hovered: the pill is shown and hit-testable then; on a touch screen it is always there) and click its pill.
 * Resolves the pill's locator.
 */
export async function insertOf(page, title) {
  const card = cardOfApp(page, title).first();
  // the pointer and the focus start away from every card: a hovered or focused card's bar (an event's five buttons) can sit over the line above it, and Playwright
  // checks what is under the target point before it moves the mouse there
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.activeElement?.blur());
  await card.locator('.ins').hover();
  const pill = insertButtonOf(page, title);
  await pill.click();
  return pill;
}

// ---------- v1.4.3: select mode and the bulk bar ----------

/**
 * The bulk bar's parts as locators (`#bulk-bar`, F3's `.bulk`): the bar, its live count, the note, and the four actions and Cancel by their accessible names
 * (`WORDS.bulk*Label`, exact). `count.locator('b')` is the number. The bar is `hidden` outside select mode.
 */
export function bar(page) {
  const root = page.locator('#bulk-bar');
  const named = (name) => root.getByRole('button', { name, exact: true });
  return {
    root,
    count: page.locator('#bulk-count'),
    note: page.locator('#bulk-note'),
    complete: named(WORDS.bulkCompleteLabel),
    move: named(WORDS.bulkMoveLabel),
    color: named(WORDS.bulkColorLabel),
    remove: named(WORDS.bulkDeleteLabel),
    cancel: named(WORDS.bulkCancelLabel),
  };
}

/** The toolbar's ☑ Select button (its accessible name is `Select items`; `aria-pressed` follows select mode). */
export const selectButton = (page) => page.locator('#select-button');

/**
 * Turn select mode on or off the way a person does and wait for the page to follow (the bar shown or hidden, ☑ Select pressed or not). `via`: `'button'` (☑ Select,
 * the default), `'menu'` (⋯ then its `Select items` or `Exit select mode` item), `'cancel'` (the bar's Cancel; off only) or `'esc'` (the Escape key; off only).
 */
export async function selectMode(page, on = true, { via = 'button' } = {}) {
  if (via === 'button') {
    await selectButton(page).click();
  } else if (via === 'menu') {
    await page.getByRole('button', { name: 'More options', exact: true }).click();
    await page.getByRole('menu', { name: 'More options', exact: true }).getByRole('menuitem', { name: on ? /^Select items/ : /^Exit select mode/ }).click();
  } else if (via === 'cancel') {
    await bar(page).cancel.click();
  } else if (via === 'esc') {
    await page.keyboard.press('Escape');
  } else {
    throw new Error(`selectMode: unknown via ${via}`);
  }
  await expect(selectButton(page)).toHaveAttribute('aria-pressed', on ? 'true' : 'false');
  if (on) await expect(bar(page).root).toBeVisible();
  else await expect(bar(page).root).toBeHidden();
}

/** A card's selection box (the checkbox named `Select <title>`; the first card of that title, or `nth`). */
export const selectBoxOf = (page, title, { nth = 0 } = {}) => cardOfApp(page, title).nth(nth).getByRole('checkbox', { name: WORDS.selectBox(title), exact: true });

/**
 * Click a card to select or deselect it: its box (the default), or the card's title (`via: 'card'`: a click on the card that is not on a control). `shift` holds Shift
 * (the range). `force` clicks a box that is `aria-disabled`. Resolves nothing: the caller asserts the box, the count and the bar.
 */
export async function selectCard(page, title, { shift = false, via = 'box', nth = 0, force = false } = {}) {
  const modifiers = shift ? ['Shift'] : [];
  if (via === 'card') await cardOfApp(page, title).nth(nth).locator('.title').click({ modifiers, force });
  else await selectBoxOf(page, title, { nth }).click({ modifiers, force }); // `force`: the box of a card that can't be selected is `aria-disabled` and takes the click to answer with its reason
}

/** A Shift+click on a card's box: the range from the last card clicked to this one is added (Active only). */
export const shiftSelect = (page, title, options = {}) => selectCard(page, title, { ...options, shift: true });

/** The titles of the cards whose box is checked, in the DOM order of the three sections (Active, Completed, Past). */
export const selectedTitles = (page) => page.locator('#list li.card.selected .title').allTextContents();

/**
 * Press one of the bulk bar's actions. `'complete'`; `'move'` with `choice` `'top'` or `'bottom'` (opens Move ▾ and clicks `To top` or `To bottom of Active`);
 * `'color'` with `choice` a swatch name (`'Blue'`: opens Set color ▾ and clicks it); `'delete'` clicks Delete only (it asks: `confirmBulkDelete` answers).
 * `force` clicks a button that is `aria-disabled` (the click is answered with its reason).
 */
export async function bulk(page, action, choice = null, { force = false } = {}) {
  const b = bar(page);
  if (action === 'complete') {
    await b.complete.click({ force });
  } else if (action === 'move') {
    await b.move.click({ force });
    if (force) return;
    const menu = page.getByRole('menu').filter({ has: page.getByRole('menuitem', { name: WORDS.bulkToTop, exact: true }) });
    await menu.getByRole('menuitem', { name: choice === 'bottom' ? WORDS.bulkToBottom : WORDS.bulkToTop, exact: true }).click();
  } else if (action === 'color') {
    await b.color.click({ force });
    if (force) return;
    await page.getByRole('menuitemradio', { name: choice, exact: true }).click();
  } else if (action === 'delete') {
    await b.remove.click({ force });
  } else {
    throw new Error(`bulk: unknown action ${action}`);
  }
}

/** The bulk Delete question (an in-page dialog named `Delete <n> selected item(s)?`; Keep has the focus). */
export const bulkDeleteDialog = (page, n) => page.getByRole('dialog', { name: WORDS.bulkDeleteTitle(n), exact: true });

/** Answer the bulk Delete question for `n` items: Delete, or Keep with `keep: true`; waits for the question to close. */
export async function confirmBulkDelete(page, n, { keep = false } = {}) {
  const dialog = bulkDeleteDialog(page, n);
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: keep ? WORDS.bulkDeleteCancel : WORDS.bulkDeleteConfirm, exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

/** The shown toast, and a hover on it: `mouseenter` pauses its 6 s timer, so a test that reads or clicks Undo late does not race it. */
export const bulkToast = (page) => page.locator('.toast').first();
export async function holdToast(page) {
  await bulkToast(page).hover();
}

/** The clock of the select specs (Sat 2026-12-19 10:00 local): the mixed list's event is live at it. */
export const SELECT_NOW = new Date(2026, 11, 19, 10, 0, 0);

/** An item as v2 and classic store it (the select specs' lists). */
export const plainItem = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });

/**
 * The mixed list of the select specs, in stored order: `Alpha` (`t_a`), `Xray` (`t_x`, completed), `Bravo` (`t_b`), `Team standup` (`t_ev`, an event today at 14:00, live at
 * `SELECT_NOW`), `Charlie` (`t_c`, the Blue swatch's color), `Yankee` (`t_y`, completed), `Delta` (`t_d`). Active shows Alpha, Bravo, Team standup, Charlie, Delta; Completed Xray, Yankee.
 */
export const mixedList = () => [
  plainItem('t_a', 'Alpha'),
  plainItem('t_x', 'Xray', { completed: true, completedAt: 1757450100000 }),
  plainItem('t_b', 'Bravo'),
  plainItem('t_ev', 'Team standup', { kind: 'event', due: '2026-12-19', dueTime: '14:00', endTime: '15:00' }),
  plainItem('t_c', 'Charlie', { color: '#60a5fa' }),
  plainItem('t_y', 'Yankee', { completed: true, completedAt: 1757450200000 }),
  plainItem('t_d', 'Delta'),
];

/**
 * Seed `list` (`seedList`) and open `/` at `now` (the fixed clock; null leaves the real one) with the Storage spy and, when `config` is given, `fakes(page, config)` (the
 * inline seed's `{ putFail: 'files' }`), then wait for the ready boot and an idle store. Resolves `{ blobs }`.
 */
export async function openSelectList(page, list, { now = SELECT_NOW, config = null, local = {}, files = [] } = {}) {
  const { blobs } = await seedList(page, list, { local, files });
  if (config !== null) await fakes(page, config);
  await page.addInitScript(STORAGE_SPY);
  if (now !== null) await page.clock.setFixedTime(now);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
  return { blobs };
}

/** A fixture's list and files, read from disk (`{ list, files }`): for a spec that builds its own list from a fixture's items with `seedList`. */
export const fixtureItems = (name) => readFixture(name);

/**
 * Record every `completing` class a card ever gets (an init script: call it before the first navigation; v1.4.1's check-off hold sets it): `completingLog(page)` is the
 * list of the texts of those cards, empty when no card was ever held.
 */
export function watchCompleting(page) {
  return page.addInitScript(() => {
    window.__completing = [];
    const note = (el) => {
      if (el instanceof Element && el.matches('li.card') && el.classList.contains('completing')) window.__completing.push(el.textContent.slice(0, 20));
    };
    new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'attributes') note(r.target);
        for (const added of r.addedNodes) {
          note(added);
          if (added instanceof Element) added.querySelectorAll('li.card').forEach(note);
        }
      }
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  });
}

export const completingLog = (page) => page.evaluate(() => window.__completing);

// ---------- v1.4.4: saved tiles and defaults ----------
// The locators take the dialog that holds the rows (the task dialog, or Settings on General). A row with nothing to show is `hidden`, so no role query
// finds it.

/** The row of saved colors and the row of saved icons (`role=group`). */
export const savedColors = (scope) => scope.getByRole('group', { name: TILE_WORDS.savedColors, exact: true });
export const savedIcons = (scope) => scope.getByRole('group', { name: TILE_WORDS.savedIcons, exact: true });

/** The tiles of a row, in order, without their ×. */
export const tilesOf = (row) => row.locator('button.tile');

/** A saved color's tile and its × (`color` as `#rrggbb`, lower case). */
export const colorTile = (scope, color) => savedColors(scope).getByRole('button', { name: TILE_WORDS.colorTile(color), exact: true });
export const colorCross = (scope, color) => savedColors(scope).getByRole('button', { name: TILE_WORDS.removeColor(color), exact: true });

/** The tile and the × of the saved icon at place `n` (from 1) whose file is named `name` (`''`: a record without a name). */
export const iconTile = (scope, n, name = '') => savedIcons(scope).getByRole('button', { name: TILE_WORDS.iconTile(n, name), exact: true });
export const iconCross = (scope, n, name = '') => savedIcons(scope).getByRole('button', { name: TILE_WORDS.removeIcon(n, name), exact: true });

/** The task dialog's two "+ Save current" buttons. */
export const saveCurrentColorButton = (scope) => scope.getByRole('button', { name: TILE_WORDS.saveCurrentColor, exact: true });
export const saveCurrentIconButton = (scope) => scope.getByRole('button', { name: TILE_WORDS.saveCurrentIcon, exact: true });

/** General's two groups, the None tile of the default icon's row and the default color's "Use theme color". */
export const defaultColorGroup = (scope) => scope.getByRole('group', { name: TILE_WORDS.defaultColor, exact: true });
export const defaultIconGroup = (scope) => scope.getByRole('group', { name: TILE_WORDS.defaultIcon, exact: true });
export const noneTile = (scope) => savedIcons(scope).getByRole('button', { name: TILE_WORDS.noneIcon, exact: true });
export const useThemeColorButton = (scope) => scope.getByRole('button', { name: TILE_WORDS.useTheme, exact: true });

/**
 * Add saved tiles and defaults to a profile that is already seeded (call it after `seedList` or `seedApp` and before the first navigation to the app):
 * `mp.tiles` (`colors`: hex colors, `icons`: file ids, both replaced), the two default fields merged into `mp.settings` (only those given; `null` is
 * stored as `null`) and `files` (the records the ids name, in `seed()`'s file form). The records go in only where a Blob can be stored (`blobs`).
 * Leaves `page` at SEED_URL.
 */
export async function seedTiles(page, { colors = [], icons = [], defaultColor, defaultIconId, files = [] } = {}) {
  await seed(page, { local: {}, clear: false });
  const blobs = await canStoreBlob(page);
  const local = { 'mp.tiles': { colors, icons } };
  const defaults = Object.fromEntries(Object.entries({ defaultColor, defaultIconId }).filter(([, v]) => v !== undefined));
  if (Object.keys(defaults).length > 0) {
    const raw = (await readLocal(page, ['mp.settings']))['mp.settings'];
    local['mp.settings'] = { ...(raw === undefined ? {} : JSON.parse(raw)), ...defaults };
  }
  await seed(page, { local, files: blobs ? files : [], clear: false });
  return { blobs };
}
