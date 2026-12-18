// Helpers for the new app's e2e specs (v1.3.1, tests/e2e/app/): seeding a fixture the way a known classic user's profile looks, reading the
// boot of the page, a raw reader of the preview database, and a few calls on the page's own store. Not a spec itself.
//
// Rules the unit scan tests/unit/preview-isolation.test.js enforces on this folder: a helper that opens the preview takes the URL from its
// caller (never PREVIEW_URL itself), a preview spec imports `test` from tests/helpers/isolation.js, and every page of a preview test is a
// page of the test's own context (`context.newPage()`).

import fs from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { seed } from '../../helpers/seed.js';
import { sealedLocal } from '../../helpers/seal.js';
import { SEED_URL } from '../../helpers/urls.js';
import { REPO_ROOT } from '../../helpers/paths.js';
import { LOADED } from '../classic/store-support.js';

export { sealOf } from '../../helpers/seal.js';

/** `src/version.js`'s values, read from disk (they change at Finalize's stamp: never a literal in a test). */
export function stampOf() {
  const text = fs.readFileSync(path.join(REPO_ROOT, 'src', 'version.js'), 'utf8');
  return {
    version: /export const version = '([^']*)'/.exec(text)[1],
    build: /export const build = '([^']*)'/.exec(text)[1],
  };
}

/** A fixture's `hw.tasks` list and its files (the fixtures are data: tests/fixtures/<name>.json). */
function readFixture(name) {
  const fx = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'tests', 'fixtures', `${name}.json`), 'utf8'));
  const list = fx.local['hw.tasks'];
  if (!Array.isArray(list)) throw new Error(`fixture ${name}: hw.tasks is not a list`);
  return { list, files: fx.files ?? [] };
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
 * `local` adds or overrides keys, `files` adds records (in `seed()`'s file form). Leaves `page` at SEED_URL. Returns `{ blobs, list, files }`.
 */
export async function seedApp(page, fixtureName, { local = {}, files: extra = [] } = {}) {
  const fx = readFixture(fixtureName);
  await seed(page, { local: {} });
  const blobs = await canStoreBlob(page);
  const files = blobs ? [...fx.files, ...extra] : [];
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: LOADED, ...sealedLocal(fx.list), ...local }, files });
  return { blobs, list: fx.list, files };
}

/**
 * The same `localStorage` keys as seedApp, without touching IndexedDB (`seed()` always opens and creates `masterProcrastinator`): `page` goes to
 * SEED_URL the way `seed()` does and the keys are set there. For a boot on a profile that has no `masterProcrastinator`.
 */
export async function seedLocalOnly(page, fixtureName, { local = {} } = {}) {
  const fx = readFixture(fixtureName);
  const entries = { noFirstVisit: 'true', lastLoadedVersion: JSON.stringify(LOADED), ...sealedLocal(fx.list), ...local };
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

/**
 * A new page of the test's context, optionally with an init script, sent where `go(page)` sends it (the spec names its own entry URL:
 * `(p) => p.goto(PREVIEW_URL)`), once its boot has left `booting`.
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

/** The text of `#app-status`. */
export const statusLine = (page) => page.locator('#app-status').textContent();

/** `store.addItem({ title })` in the page; resolves the result's status. */
export const addItem = (page, title) => page.evaluate(async (t) => {
  const { boot } = await import('/src/main.js');
  const b = await boot;
  return (await b.store.addItem({ title: t })).status;
}, title);

/** `preview.flush()` in the page; resolves its status. */
export const flushPreview = (page) => page.evaluate(async () => {
  const { boot } = await import('/src/main.js');
  const b = await boot;
  return (await b.preview.flush()).status;
});

/** `preview.state()` in the page. */
export const previewState = (page) => page.evaluate(async () => {
  const { boot } = await import('/src/main.js');
  const b = await boot;
  return b.preview.state();
});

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

/**
 * The preview database as plain data (`null` when the origin has none; it is opened only when `indexedDB.databases()` lists it, without a
 * version): `{ kv: { key: value }, files: [{ id, name, type, kind, createdAt, addedAt, size }] }`, files sorted by id.
 */
export function readPreview(page) {
  return page.evaluate(async () => {
    const listed = await indexedDB.databases();
    if (!listed.some((d) => d.name === 'mpPreview')) return null;
    const handle = await new Promise((resolve, reject) => {
      const request = indexedDB.open('mpPreview');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const all = (store) => new Promise((resolve, reject) => {
        const request = handle.transaction(store, 'readonly').objectStore(store).getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const kv = {};
      for (const record of await all('kv')) kv[record.key] = record.value;
      const files = (await all('files')).map((r) => ({
        id: r.id, name: r.name, type: r.type, kind: r.kind, createdAt: r.createdAt, addedAt: r.addedAt, size: r.blob instanceof Blob ? r.blob.size : null,
      }));
      files.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      return { kv, files };
    } finally {
      handle.close();
    }
  });
}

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

/** Wait until no tab holds the `mp.preview` lock (asked from `page`, same origin). */
export async function waitPreviewLockFree(page) {
  await expect.poll(() => page.evaluate(async () => (await navigator.locks.query()).held.some((l) => l.name === 'mp.preview'))).toBe(false);
}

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
 * The painted pixel at (x, y) of a PNG screenshot, as [r, g, b]: the PNG is decoded in a new page of the same context made with `setContent` (that page
 * has no CSP, so `fetch` of a `data:` URL works there; classic's smoke.spec.js method). The page is closed again. What a screenshot shows is what the
 * browser painted, so a forced dark mode is in it.
 */
export async function pixelAt(context, png, x, y) {
  const decoder = await context.newPage();
  try {
    await decoder.setContent('<!doctype html><meta charset="utf-8"><title>decode</title>');
    return await decoder.evaluate(async ({ base64, px, py }) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      return Array.from(ctx.getImageData(px, py, 1, 1).data).slice(0, 3);
    }, { base64: png.toString('base64'), px: x, py: y });
  } finally {
    await decoder.close();
  }
}

/** The selectors whose boxes `recordMoves` records, in order (the brief's "recorded boxes"): the header, its buttons, the strip, the toolbar and its buttons. */
export const RECORDED_BOXES = Object.freeze(['.app-header', '.app-header button', '.b-strip', '.b-toolbar', '.b-toolbar button']);

/**
 * Record how the shell moves while it loads (U7: nothing the page does after its first paint moves a box). Call it before `page.goto`. An init script
 * starts a `requestAnimationFrame` loop at document start and, from the first frame in which `.b-toolbar` exists, pushes one sample per frame into
 * `window.__moves`: `{ t: performance.now(), mode: <html data-mp-mode> or null, boot: <html data-mp-boot>, title: <the h1's width>, boxes: [[selector,
 * index, x, y, width, height], ...] }`, until `window.__movesStop` is set. It also notes in `window.__typingDoneAt` the time of the first frame that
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
            boxes.push([selector, index, r.x, r.y, r.width, r.height]);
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
