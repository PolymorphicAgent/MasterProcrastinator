// Helpers of the app's service worker specs (v1.7.1: app.spec.js, app-update.spec.js; v1.7.2: retire.spec.js, watchdog.spec.js). Not a spec itself. The sites come from tests/helpers/deploy.js; a
// worker is waited for by its state, never for a time.

import { expect } from '@playwright/test';
import { REAL_URL } from '../../helpers/urls.js';
import { storeIdle, waitBooted } from '../app/support.js';

/** One stored task. */
export const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });

/** The page's registration as plain data: `controlled`, whether there is one, each worker's state, and the origin's cache names. */
export const workerOf = (page) => page.evaluate(async () => {
  const reg = await navigator.serviceWorker.getRegistration();
  return {
    controlled: navigator.serviceWorker.controller !== null,
    registered: reg !== undefined,
    installing: reg?.installing?.state ?? null,
    waiting: reg?.waiting?.state ?? null,
    active: reg?.active?.state ?? null,
    caches: (await caches.keys()).sort(),
  };
});

/** The build of the module the page runs. */
export const buildOf = (page) => page.evaluate(async () => (await (await import('/src/main.js')).boot).build);

/** The verdict of the page's last check, or null before the first. */
export const verdictOf = (page) => page.evaluate(async () => (await (await import('/src/main.js')).boot).updates.state().last?.verdict ?? null);

const lastAt = (page) => page.evaluate(async () => (await (await import('/src/main.js')).boot).updates.state().last?.at ?? 0);

/** Open `url` on a seeded page and wait until it is ready and its first check has answered. */
export async function openReady(page, url = REAL_URL) {
  await page.goto(url);
  expect(await waitBooted(page)).toBe('ready');
  await expect.poll(() => verdictOf(page), 'the first check answered').not.toBeNull();
}

/** Wait until the page's registration has an active worker (the first install is over). */
export async function waitActive(page) {
  await expect.poll(async () => (await workerOf(page)).active, 'a worker is active').toBe('activated');
}

/** Open the app twice, so that the second load is a controlled one. */
export async function openControlled(page) {
  await openReady(page);
  await waitActive(page);
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  expect((await workerOf(page)).controlled).toBe(true);
  await expect.poll(() => verdictOf(page), 'the check answered').not.toBeNull();
}

/** The navigations of the page's main frame from now on. */
export function navigationsOf(page) {
  const seen = [];
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) seen.push(request.url());
  });
  return seen;
}

/**
 * The tab looks at the server as it does when the user comes back to it: past the minute between two looks, then a `focus`. The page needs `clock.install()`
 * before its first load. That clock drives worker.js' deadlines too, so call it only while no check, no question to a worker and no takeover is pending; and
 * wait afterwards for what the case expects (`waitWaiting`, or the prompt's sentence). No tab is reloaded or opened between the deploy and that moment: a
 * reload makes the browser look at `/sw.js` by itself, so the test would not show that the app asked. The browser's look after a load made just before the
 * deploy can come late enough to find the new one too, so a case about that asserts `updatesAsked` as well.
 */
export async function seeDeploy(page) {
  await storeIdle(page);
  const before = await lastAt(page);
  await page.clock.runFor(61_000);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => lastAt(page), 'the focus check answered').toBeGreaterThan(before);
}

/** Count the page's own calls of `registration.update()`, on every page of the context from now on: `updatesAsked(page)` gives them. */
export const countUpdates = (context) => context.addInitScript(() => {
  if (typeof ServiceWorkerRegistration !== 'function') return;
  window.__updates = 0;
  const { update } = ServiceWorkerRegistration.prototype;
  ServiceWorkerRegistration.prototype.update = function (...args) {
    window.__updates += 1;
    return update.apply(this, args);
  };
});
export const updatesAsked = (page) => page.evaluate(() => window.__updates);

/** Wait until a new worker waits beside the active one. */
export async function waitWaiting(page) {
  await expect.poll(async () => (await workerOf(page)).waiting, 'a new worker waits').toBe('installed');
}

/** The last answer of the page's update check, as plain data. */
export const lastOf = (page) => page.evaluate(async () => (await (await import('/src/main.js')).boot).updates.state().last);

/** The build the page's controller (`which` 'controller') or waiting worker ('waiting') says it has, or null where there is none. */
export const workerBuild = (page, which) => page.evaluate(async (name) => {
  const worker = name === 'controller' ? navigator.serviceWorker.controller : (await navigator.serviceWorker.getRegistration())?.waiting;
  if (!worker) return null;
  const { port1, port2 } = new MessageChannel();
  const answer = new Promise((resolve) => { port1.onmessage = (e) => resolve(e.data.build); });
  worker.postMessage({ type: 'mp-build' }, [port2]);
  return answer;
}, which);

/** Count the page's own calls of `register()`, on every document of the context from now on: `registersAsked(page)` gives the current document's. */
export const countRegisters = (context) => context.addInitScript(() => {
  if (typeof ServiceWorkerContainer !== 'function') return;
  window.__registers = 0;
  const { register } = ServiceWorkerContainer.prototype;
  ServiceWorkerContainer.prototype.register = function (...args) {
    window.__registers += 1;
    return register.apply(this, args);
  };
});
export const registersAsked = (page) => page.evaluate(() => window.__registers);

/** Whether the tab is outdated: its background maintenance is off. */
export const outdatedOf = (page) => page.evaluate(async () => (await (await import('/src/main.js')).boot).store.state().outdated);

/**
 * Stop the page's clock (it needs `clock.install()`, whose clock runs on in real time). `clock.runFor()` still moves it. Call `clock.resume()` before a reload
 * the test expects: the clock stays stopped over a reload.
 */
export async function stopClock(page) {
  await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 1_000);
}

/** Resolves `ms` after `since` (a `Date.now()` of the test's), or at once when that is over: the tombstone's 10 s are real, whatever the page's clock says. */
export const realTime = (since, ms) => new Promise((resolve) => { setTimeout(resolve, Math.max(0, since + ms - Date.now())); });

/**
 * With the dev fault `tombstone` on: have the page's registration look at `/sw.js`, which installs the tombstone. Resolves the moment it asked. The browser may
 * reject the `update()` of a registration that unregisters itself, and an idle page reloads during it: both are fine.
 */
export async function bringTombstone(page) {
  const asked = Date.now();
  await page.evaluate(() => { navigator.serviceWorker.getRegistration().then((reg) => reg.update()).catch(() => {}); });
  return asked;
}

/**
 * Log what happens in every document of the tab from now on, in the tab's `sessionStorage` (it outlives the reload a test is about): `tabLog(page)` gives
 * `[what, detail]` entries, in order. `dialog`: one was put in the page; `key` and `press`: an input reached the page; `update`: the page called
 * `registration.update()`, with `data-mp-boot`'s value then (`booting`: src/boot/classic.js' own look, since the app has none before it is ready).
 */
export const logTab = (context) => context.addInitScript(() => {
  const log = (...entry) => sessionStorage.setItem('__tabLog', JSON.stringify([...JSON.parse(sessionStorage.getItem('__tabLog') ?? '[]'), entry]));
  new MutationObserver((changes) => {
    for (const node of changes.flatMap((change) => [...change.addedNodes])) if (node.nodeName === 'DIALOG') log('dialog', node.textContent.slice(0, 40));
  }).observe(document, { childList: true, subtree: true });
  window.addEventListener('keydown', (e) => log('key', e.key), true);
  window.addEventListener('pointerdown', () => log('press', ''), true);
  if (typeof ServiceWorkerRegistration !== 'function') return;
  const { update } = ServiceWorkerRegistration.prototype;
  ServiceWorkerRegistration.prototype.update = function (...args) {
    log('update', document.documentElement.dataset.mpBoot);
    return update.apply(this, args);
  };
});
export const tabLog = (page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('__tabLog') ?? '[]'));
