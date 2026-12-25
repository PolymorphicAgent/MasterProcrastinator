// Helpers of the app's service worker specs (v1.7.1: app.spec.js, app-update.spec.js; v1.7.2: retire.spec.js, watchdog.spec.js). Not a spec itself. The sites come from tests/helpers/deploy.js; a
// worker is waited for by its state, never for a time. `outdatedOf`, `runToTick`, `logOps` and `seedDue` are copies of tests/e2e/app/updates.spec.js'.

import { expect } from '@playwright/test';
import { writeRef } from '../../helpers/deploy.js';
import { REAL_URL } from '../../helpers/urls.js';
import { seedBackup, seedList, storeIdle, waitBooted } from '../app/support.js';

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

/** What the tag v1.3, the rollback target, says it is. */
export const V13 = Object.freeze({ version: '1.3.9', build: '97bfa05cfd375592' });

/** A rollback: the fixture's server is restarted as the tag v1.3 itself, on the same port. `dest` is an empty folder for its files. */
export async function rollBack(swServer, dest) {
  const old = await writeRef(dest, 'cp2b');
  await swServer.restart({ script: old.script });
}

/** main.js' PERIOD_MS (its module boots the page when imported, so it is not imported here). */
export const PERIOD_MS = 20 * 60 * 1000;

/** Run the page's fake clock past its next 20-minute tick (one only) and wait for the tick's check. */
export async function runToTick(page) {
  const before = await lastAt(page);
  await page.clock.runFor(PERIOD_MS + 1_000);
  await expect.poll(() => lastAt(page), 'the tick checked').toBeGreaterThan(before);
  await storeIdle(page);
}

/** Every put, add and delete of this document's IndexedDB object stores from now on: `opsOf(page)` gives them. */
export const logOps = (page) => page.evaluate(() => {
  window.__ops = [];
  for (const name of ['put', 'add', 'delete']) {
    const original = IDBObjectStore.prototype[name];
    IDBObjectStore.prototype[name] = function (...args) {
      window.__ops.push(`${name} ${name === 'delete' ? args[0] : args[0]?.id}`);
      return original.apply(this, args);
    };
  }
});
export const opsOf = (page) => page.evaluate(() => window.__ops);

/**
 * Seed `list` for work that falls due at the first tick: the page's clock starts at 23:50 today (so a `daily` is due at the tick, not at the load: the load's own
 * backup is today's), `f_orphan01`, which nothing holds, is queued for deletion five minutes later, and yesterday's `daily` is there. Call it before the first
 * navigation; it installs the page's clock. Resolves the day's start.
 */
export async function seedDue(page, list, { files = [] } = {}) {
  const start = new Date();
  start.setHours(23, 50, 0, 0);
  await seedList(page, list, {
    files: [...files, { id: 'f_orphan01', text: 'orphan' }],
    local: { 'mp.pendingDeletes': JSON.stringify([{ id: 'f_orphan01', notBefore: start.getTime() + 5 * 60 * 1000 }]) },
  });
  await seedBackup(page, [{ kind: 'daily', createdAt: start.getTime() - 24 * 3600 * 1000, tasks: list }]);
  await page.clock.install({ time: start });
  return start;
}

/** How many saves of the page's store are waiting or running. */
export const pendingSaves = (page) => page.evaluate(async () => (await (await import('/src/main.js')).boot).store.pending().save);

/** Take the `mp.tasks` lock from `page`, as a slow tab would. Resolves once it is held, with the release. */
export async function holdTasksLock(page) {
  await page.evaluate(() => new Promise((held) => {
    navigator.locks.request('mp.tasks', () => new Promise((release) => {
      window.__release = release;
      held();
    }));
  }));
  return () => page.evaluate(() => window.__release());
}

/** Deliver the oldest held `complete` of inline-support.js' `holdComplete`, which stays on: the next put is held too. */
export const releaseOnePut = (page) => page.evaluate(() => { window.__fake.held.shift()(); });

/** The error of a sabotaged boot: the spec that uses `sabotageBoot` allows it. */
export const SABOTAGE = 'the test sabotages this boot';

/**
 * Every document of the context whose tab has the switch (`sabotage(page, true)`, in its `sessionStorage`) throws as its module starts: main.js' first
 * `querySelector`. The tab's other scripts run.
 */
export const sabotageBoot = (context) => context.addInitScript((message) => {
  if (!location.protocol.startsWith('http') || sessionStorage.getItem('__sabotage') !== '1') return; // about:blank has no sessionStorage
  const { querySelector } = Document.prototype;
  Document.prototype.querySelector = function (selectors) {
    if (String(selectors).includes('mp-mode')) throw new Error(message);
    return querySelector.call(this, selectors);
  };
}, SABOTAGE);
export const sabotage = (page, on) => page.evaluate((v) => {
  if (v) sessionStorage.setItem('__sabotage', '1');
  else sessionStorage.removeItem('__sabotage');
}, on);

/** Count the looks for a new `/sw.js` of each document that are over, however they ended: `updatesSettled(page)` gives the current one's. */
export const countSettledUpdates = (context) => context.addInitScript(() => {
  if (typeof ServiceWorkerRegistration !== 'function') return;
  window.__settled = 0;
  const { update } = ServiceWorkerRegistration.prototype;
  ServiceWorkerRegistration.prototype.update = function (...args) {
    const asked = update.apply(this, args);
    asked.catch(() => {}).then(() => { window.__settled += 1; });
    return asked;
  };
});
export const updatesSettled = (page) => page.evaluate(() => window.__settled);

/**
 * Note, in every document of the context, the boot script's two moments: `window.__booted` once `mp-boot` was sent, `window.__retired` once the app was told
 * of a retire. For a page whose `boot` has not resolved, which `outdatedOf` would wait for.
 */
export const watchBoot = (context) => context.addInitScript(() => {
  if (!location.protocol.startsWith('http')) return; // a new tab's about:blank has no sessionStorage
  window.addEventListener('mp-boot', () => { window.__booted = true; });
  window.addEventListener('mp-retire', () => { window.__retired = true; });
  const log = (...entry) => sessionStorage.setItem('__tabLog', JSON.stringify([...JSON.parse(sessionStorage.getItem('__tabLog') ?? '[]'), entry]));
  log('document', '');
  new MutationObserver(() => log('boot', document.documentElement.dataset.mpBoot)).observe(document, { attributes: true, subtree: true, attributeFilter: ['data-mp-boot'] });
});

/** The types of the messages this document's page got from a service worker, from now on: `messagesOf(page)`. */
export const logMessages = (page) => page.evaluate(() => {
  window.__messages = [];
  navigator.serviceWorker.addEventListener('message', (e) => window.__messages.push(e.data?.type));
});
export const messagesOf = (page) => page.evaluate(() => window.__messages);

/** Hold the page's next document at the server until `release()`: until then the old page stays. `requested` resolves when the browser asks. */
export async function holdDocument(page) {
  let asked;
  let release;
  const requested = new Promise((resolve) => { asked = resolve; });
  const held = new Promise((resolve) => { release = resolve; });
  await page.route((url) => url.pathname === REAL_URL, async (route) => {
    asked();
    await held;
    await route.continue();
  });
  return { requested, release };
}

/** Cut this one page off (Chromium, over CDP): its `navigator.onLine` is false and its requests fail. Resolves a function that reconnects it. */
export async function cutOff(page) {
  const cdp = await page.context().newCDPSession(page);
  const link = (offline) => cdp.send('Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await cdp.send('Network.enable');
  await link(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  return () => link(false);
}
