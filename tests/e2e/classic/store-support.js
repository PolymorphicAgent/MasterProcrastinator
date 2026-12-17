// Helpers for the store specs of v1.1.2 (store-*.spec.js): two pages in one context, a tab held stale on purpose, classic 1.0
// as the old writer, a spy on localStorage writes, and the seal. Not a spec itself.

import { expect } from '@playwright/test';
import { readLocal, seed } from '../../helpers/seed.js';
import { sealedLocal } from '../../helpers/seal.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { classicVersion } from '../../helpers/classic-version.js';
import { waitForLoaded } from './ready.js';

export { sealOf, sealedLocal } from '../../helpers/seal.js';
export { waitForLoaded };

export const LOADED = classicVersion(); // classic's VERSION, so no version notes open
// classic 1.0's own VERSION (see tests/e2e/infra/ref-live1.spec.js: a literal on purpose)
export const VERSION_1_0 = { major: 1, minor: 0, ver: 1 };
export const LIVE1_URL = '/__dev/ref/live1.0/';

/** A task as classic's add dialog stores it (the key order of classic 1.0, so that 1.0's own save writes the same text). */
export function task(id, title, extra = {}) {
  return { id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1700000000000, ...extra };
}

export const raw = (list) => JSON.stringify(list);

/** The stored hw.tasks of a page (parsed), or null. */
export const storedTasks = async (page) => {
  const text = (await readLocal(page, ['hw.tasks']))['hw.tasks'];
  return text == null ? null : JSON.parse(text);
};
export const storedRaw = async (page, key = 'hw.tasks') => (await readLocal(page, [key]))[key];
export const storedTitles = async (page) => (await storedTasks(page)).map((t) => t.title);

/**
 * Make `page` a classic page without WebGL: a probe of the page for a webgl context finds none (classic then runs as the `nowebgl`
 * project runs it: no particle background, everything else as ever). The specs that use it are about storage, not about the
 * background, and software WebGL (SwiftShader) on every page made a two-page test take 20 s to 2 min instead of 1 to 3 s when the
 * eight workers share the machine, so the context teardown passed the 60 s limit (measured on this branch: 39 two-page tests in
 * the mobile project, 155 s and 4 timeouts with WebGL, 16 s and none without). Call it before the page's first navigation. Not for
 * classic 1.0 (`openLive1`), which has no such path and needs its particle scene.
 */
export const noWebGL = (page) => page.addInitScript(() => {
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...args) {
    return /webgl/i.test(String(type)) ? null : getContext.call(this, type, ...args);
  };
});

/** Seed a known user with a sealed list (the seal 1.1 would have written), on `page`; classic is not loaded yet. */
export async function seedSealed(page, list, { local = {}, files = [] } = {}) {
  await noWebGL(page);
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: LOADED, ...sealedLocal(list), ...local }, files });
}

/** A same-origin page with no app on it (a stylesheet as a document): for writes to localStorage that no classic code makes. */
export async function plainOriginPage(context) {
  const other = await context.newPage();
  await other.goto(`${CLASSIC_URL}css/styles.css`);
  return other;
}

/** Write a localStorage key from a page that has no app (see plainOriginPage). */
export const writeKey = (page, key, value) => page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, value]);

/** Wait in `page`, with no swallowed timeout, until its localStorage holds exactly `value` under `key`. */
export const untilKey = (page, key, value) => page.waitForFunction(([k, v]) => localStorage.getItem(k) === v, [key, value]);
/** Wait in `page` until hw.tasks contains `text`. */
export const untilTasksInclude = (page, text) => page.waitForFunction((t) => (localStorage.getItem('hw.tasks') || '').includes(t), text);

/** Keep a page's classic from hearing `storage` events: its in-memory list stays stale while its localStorage updates. */
export const holdStale = (page) => page.addInitScript(() => window.addEventListener('storage', (e) => e.stopImmediatePropagation(), true));

/**
 * Keep a tab from hearing `storage` events once `window.__holdStorage` is true (call `holdLater` before the first navigation and `hold`
 * when the events should stop): its question stays open while the stored list changes, and its in-memory state is stale on purpose.
 */
export const holdLater = (page) => page.addInitScript(() => window.addEventListener('storage', (e) => { if (window.__holdStorage) e.stopImmediatePropagation(); }, true));
export const hold = (page) => page.evaluate(() => { window.__holdStorage = true; });

/**
 * The recorder (v1.1.4, B29): a `storage` listener on `window` that comes before the page's own (an init script). While `window.__recording`
 * is true it stops each trusted event (`stopImmediatePropagation`: at the target `stopPropagation` would not stop the page's listener)
 * and records its key, oldValue and newValue; an untrusted event passes (the replay's own). Call `recordLater` before the first
 * navigation, `startRecording` when the events should stop reaching the page, and `replayRecorded` to hand them all over at once, in
 * order, in one synchronous `evaluate`: each as `new StorageEvent('storage', { key, oldValue, newValue, storageArea: localStorage })`.
 * It resolves to the number of events replayed. This is what a tab that was busy, frozen or behind a browser dialog receives in a batch.
 */
export const recordLater = (page) => page.addInitScript(() => {
  window.__recorded = [];
  window.addEventListener('storage', (e) => {
    if (!window.__recording || !e.isTrusted) return;
    window.__recorded.push({ key: e.key, oldValue: e.oldValue, newValue: e.newValue });
    e.stopImmediatePropagation();
  });
});
export const startRecording = (page) => page.evaluate(() => { window.__recorded = []; window.__recording = true; });
export const recordedKeys = (page) => page.evaluate(() => window.__recorded.map((e) => e.key));
export const replayRecorded = (page) => page.evaluate(() => {
  window.__recording = false;
  const events = window.__recorded;
  window.__recorded = [];
  for (const e of events) window.dispatchEvent(new StorageEvent('storage', { key: e.key, oldValue: e.oldValue, newValue: e.newValue, storageArea: localStorage }));
  return events.length;
});

/** Record every dialog of a page and answer it: `answer` is true, false, or a function of the message. Returns the list of { type, message }. */
export function answer(page, answerWith = true) {
  const seen = [];
  page.on('dialog', async (dialog) => {
    seen.push({ type: dialog.type(), message: dialog.message() });
    const ok = typeof answerWith === 'function' ? answerWith(dialog.message(), dialog.type()) : answerWith;
    if (ok) await dialog.accept();
    else await dialog.dismiss();
  });
  return seen;
}

export const PUT_BACK = /Another tab running an older version just replaced your tasks\. Put back the tasks shown here\?/;

// ---- The Put back question (v1.1.2, R2): a dialog of the page (#putBackDialog), never a browser confirm() ----

/** Record every browser dialog of a page, and dismiss it as Playwright would. The Put back question is never one: tests assert the list stays empty. */
export function watchDialogs(page) {
  const seen = [];
  page.on('dialog', async (dialog) => {
    seen.push({ type: dialog.type(), message: dialog.message() });
    await dialog.dismiss();
  });
  return seen;
}

export const putBackDialog = (page) => page.locator('#putBackDialog');

/** Wait for the question to be on screen with its exact words, and its two buttons. */
export async function expectQuestion(page) {
  await expect(putBackDialog(page)).toBeVisible();
  await expect(page.locator('#putBackText')).toHaveText(PUT_BACK);
  await expect(page.locator('#putBackPutBtn')).toHaveText('Put back');
  await expect(page.locator('#putBackKeepBtn')).toHaveText("Keep the other tab's list");
}

/** Click "Put back" (true) or "Keep the other tab's list" (false), and wait for the question to close. */
export async function answerQuestion(page, putBack = true) {
  await page.locator(putBack ? '#putBackPutBtn' : '#putBackKeepBtn').click();
  await expect(putBackDialog(page)).toBeHidden();
}

/** Count the times the question opens in a page that has loaded: read with `questionsAsked`. */
export const countQuestions = (page) => page.evaluate(() => {
  window.__questions = 0;
  const open = storeUI.putBackOpen;
  storeUI.putBackOpen = (message) => { window.__questions++; return open(message); };
});
export const questionsAsked = (page) => page.evaluate(() => window.__questions);

/** Open classic 1.1 in a new page of the context (at `base`: CLASSIC_URL, V1_URL or a characterized test's base), wait for its load. */
export async function openClassic(context, { stale = false, base = CLASSIC_URL } = {}) {
  const page = await context.newPage();
  await noWebGL(page);
  if (stale) await holdStale(page);
  await page.goto(base);
  await waitForLoaded(page);
  return page;
}

/**
 * The Storage spy as an init script (v1.1.6): `window.__writes` lists every `setItem`, `removeItem` and `clear` of `localStorage` as
 * `{ op, key, value }` (`key` is null for `clear`, `value` is the string stored, or null), from the page's first script on, so it
 * sees a load-time save that the later `spyWrites` (installed by an `evaluate`) misses. A property assignment such as
 * `localStorage.lastLoadedVersion = ...` goes around `setItem` and is not seen: compare the whole storage as well. Add it with
 * `page.addInitScript` before the first navigation; read it with `spyLog`.
 */
export const STORAGE_SPY = () => {
  window.__writes = [];
  const proto = Storage.prototype;
  for (const name of ['setItem', 'removeItem', 'clear']) {
    const original = proto[name];
    proto[name] = function (...args) {
      if (this === window.localStorage) {
        window.__writes.push({ op: name, key: name === 'clear' ? null : String(args[0]), value: name === 'setItem' ? String(args[1]) : null });
      }
      return original.apply(this, args);
    };
  }
};
/** What the init-script spy (STORAGE_SPY) has recorded in `page` so far: [{ op, key, value }]. */
export const spyLog = (page) => page.evaluate(() => window.__writes);

/**
 * Open classic 1.0 (/__dev/ref/live1.0/) in a new page and wait for its own boot signs (it has no state.loaded): loadLocal has
 * run (it ends with a save and the render sets the progress bar) and the particle scene exists.
 *
 * Options (v1.1.6, the compat spec): `spy: true` adds STORAGE_SPY before the first navigation; `before(page)` runs before it too (for
 * listeners that must see the load: `page.on('request')`, `page.on('pageerror')`); `boot: false` returns right after the navigation
 * without waiting for the boot signs, for the tests of a 1.0 that does not boot (the crash pins).
 */
export async function openLive1(context, { spy = false, before = null, boot = true } = {}) {
  const page = await context.newPage();
  if (spy) await page.addInitScript(STORAGE_SPY);
  if (before) await before(page);
  await page.goto('/__dev/ref/live1.0/');
  if (boot) await page.waitForFunction(() => document.getElementById('progressBar')?.style.width !== '' && typeof particles !== 'undefined' && !!particles);
  return page;
}

/** A card of classic 1.1 (or 1.0) by its title. */
export const cardOf = (page, title) => page.locator('.todo-item').filter({ has: page.locator('.title', { hasText: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).first();

/** Seed the sealed list and open tab A (classic 1.1, the page the test came with); `options.base` is the URL (default CLASSIC_URL). */
export async function bootA(page, list, options) {
  const { base = CLASSIC_URL, ...seedOptions } = options ?? {};
  await seedSealed(page, list, seedOptions);
  await page.goto(base);
  await waitForLoaded(page);
  await expect(page.locator('.todo-item')).toHaveCount(list.length);
}

/** Rename a task through the edit dialog of `page`, and wait until it is stored. */
export async function renameIn(page, title, newTitle) {
  await cardOf(page, title).locator('.edit-btn').click();
  await expect(page.locator('#itemDialog')).toBeVisible();
  await page.locator('#titleInput').fill(newTitle);
  await page.locator('#saveItemBtn').click();
  await expect(page.locator('#itemDialog')).toBeHidden();
  await expect.poll(() => storedTitles(page)).toContain(newTitle);
}

// ---- Helpers of the sync part (storage events, the item dialog's hold, drags, notices) ----

/** A 1x1 PNG, for a file that is an image (a dialog preview and a card thumbnail). */
export const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/**
 * Record the keys of the `storage` events that `page` receives, after classic's own listener has run (this one is added later,
 * so it runs after it): `heardKey(page, key)` then waits, with no swallowed timeout, until classic has handled that key's event.
 */
export const listenStorage = (page) => page.evaluate(() => {
  window.__storageKeys = [];
  window.addEventListener('storage', (e) => window.__storageKeys.push(e.key));
});
export const heardKey = (page, key) => page.waitForFunction((k) => window.__storageKeys.includes(k), key);

/**
 * Wait until `page` has taken in another tab's write of hw.tasks: it has heard the event, the seal decision is over (another
 * tab's seal write arrives before its list write, so a first read can see a mismatch that the 250 ms re-read settles), and the
 * tab's last sealed list is the stored one. After that an adoption has happened or is being held back on purpose.
 */
export const settledOnStored = (page) => page.waitForFunction(
  () => window.__storageKeys.includes('hw.tasks') && !storeDeciding && storeLastSealed !== null && storeLastSealed.raw === localStorage.getItem('hw.tasks'),
);

/** The titles of the tasks a page holds in memory (state.tasks), in order. */
export const memoryTitles = (page) => page.evaluate(() => state.tasks.map((t) => t.title));

/** Count the writes a page makes to localStorage from now on (setItem, removeItem and clear), by key. Read with `spiedWrites`. */
export const spyWrites = (page) => page.evaluate(() => {
  window.__writes = [];
  const proto = Storage.prototype;
  for (const name of ['setItem', 'removeItem', 'clear']) {
    const original = proto[name];
    proto[name] = function (...args) {
      window.__writes.push(name === 'clear' ? '(clear)' : String(args[0]));
      return original.apply(this, args);
    };
  }
});
export const spiedWrites = (page) => page.evaluate(() => window.__writes);

/** Dispatch the start of a drag on a card of `page` (what a dragstart of a real drag does); returns the DataTransfer handle. */
export async function startDrag(page, title) {
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  await cardOf(page, title).locator('.drag-handle').dispatchEvent('dragstart', { dataTransfer });
  return dataTransfer;
}
export const endDrag = (page, title, dataTransfer) => cardOf(page, title).locator('.drag-handle').dispatchEvent('dragend', { dataTransfer });
