// A deploy, seen by open tabs (v1.7.1, the brief's items 1 and 5), in Chromium on a server of the test's own. The sites are stamped copies (tests/helpers/deploy.js);
// `seeDeploy` (support.js) is how a tab hears of one. Every test carries @timing (the second pass, one worker). One tab on a deploy, and every way the
// worker is retired, is app.spec.js'.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   V1   `heard()` without `update()`; a plain reload in a served tab; the dialog rule left out; `onTaken` not called; no channel; no toast rule; the
//        user's work not waited for
//   V2   an activation that keeps the other caches
//   V3   a cache opened before the files are checked; a failed download answered as 'plain'
//   V3b  a failed install deleting the cache of its name
//   V4   only a higher version is another build
//   V4b  no fetch on `same` (the app's own `update()`)
//   V5   `ready()` answering 'failed' when the server can't be asked
//   V6   a waiting worker that does not mark the tab
//   V7   `asked` ignored
//   V8   the notices' Reload as a plain reload
//   V9   a used dialog still exempt

import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '../../helpers/swserver.js';
import { guard } from '../../helpers/guard.js';
import { deploy } from '../../helpers/deploy.js';
import { readLocal } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { parseBlock } from '../../../server/lib/swblock.mjs';
import { UPDATE_WORDS } from '../../../src/ui/update-prompt.js';
import {
  bar, bulk, bulkDeleteDialog, cardOfApp, confirmBulkDelete, noWebGL, seedList, selectCard, selectMode, storeIdle, taskDialog, waitBooted,
} from '../app/support.js';
import {
  buildOf, countUpdates, item, lastOf, navigationsOf, openControlled, openReady, seeDeploy, updatesAsked, verdictOf, waitActive, waitWaiting,
  workerBuild, workerOf,
} from './support.js';

test.use({ serviceWorkers: 'allow' });

const refused = { match: /net::ERR_CONNECTION_REFUSED/, reason: 'the test stops its server on purpose' };
const aborted = { match: /net::ERR_FAILED/, reason: 'the test aborts the check on purpose' };

guard({
  allow: (testInfo) => {
    if (/^V(3|3b|5)\. /.test(testInfo.title)) return [refused];
    if (/^V[67]\. /.test(testInfo.title)) return [aborted];
    return [];
  },
});

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
  await countUpdates(context);
});

/** The edit that makes another build. */
const edited = (root) => fs.appendFileSync(path.join(root, 'src', 'core', 'bus.js'), '// another build\n');

const prompt = (page) => page.locator('#update-prompt');
const promptText = (page) => prompt(page).locator('.update-text');
const reloadButton = (page) => prompt(page).getByRole('button', { name: UPDATE_WORDS.reload, exact: true });

const jsonKey = async (page, key) => JSON.parse((await readLocal(page, [key]))[key] ?? '[]');
const idsStored = async (page) => (await jsonKey(page, 'hw.tasks')).map((t) => t.id);
const cacheOf = (site) => `mp-${site.version}-${site.build}`;
const pendingSaves = (page) => page.evaluate(async () => (await (await import('/src/main.js')).boot).store.pending().save);
const markDocument = (page) => page.evaluate(() => { window.__sameDocument = true; });
const sameDocument = (page) => page.evaluate(() => window.__sameDocument === true);

/** Seed `list`, on a fake clock, and open the app as a controlled page on the site the server serves. `local`: further stored keys. */
async function openSeeded(page, list = [item('t_a', 'Alpha')], local = {}) {
  await page.clock.install();
  await seedList(page, list, { local });
  await openControlled(page);
}

/** A new tab of the context, ready; in a context with an active worker it is controlled. */
async function newTab(context) {
  const page = await context.newPage();
  await openReady(page);
  await storeIdle(page);
  return page;
}

/** Wait until the tab's waiting worker has said `build`. */
const waitWaitingBuild = (page, build) => expect.poll(() => workerBuild(page, 'waiting'), 'the waiting worker').toBe(build);

/** Press the prompt's Reload and wait for the new document. */
async function pressReload(page) {
  await Promise.all([page.waitForEvent('load'), reloadButton(page).click()]);
  expect(await waitBooted(page)).toBe('ready');
}

/** Record every state each installing worker of the page's registration reaches, from now on, in `window.__installs`. */
const watchInstalls = (page) => page.evaluate(async () => {
  window.__installs = [];
  const reg = await navigator.serviceWorker.getRegistration();
  reg.addEventListener('updatefound', () => {
    const worker = reg.installing;
    worker.addEventListener('statechange', () => window.__installs.push(worker.state));
  });
});
const installsOf = (page) => page.evaluate(() => window.__installs);

/** At the page's end, the footer's last line is above the prompt. */
async function footerClear(page) {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const bottom = await page.evaluate(() => Math.max(...[...document.querySelectorAll('.app-footer span')].filter((e) => e.getClientRects().length > 0).map((e) => e.getBoundingClientRect().bottom)));
  const top = await prompt(page).evaluate((el) => el.getBoundingClientRect().top);
  expect(bottom, 'the footer\'s last line is above the prompt').toBeLessThanOrEqual(top);
}

test('V1. Reload in one tab brings the new build to every tab, each when it is safe: a dialog, a save and a bulk Delete question hold theirs, an uncontrolled tab follows, classic stays', { tag: '@timing' }, async ({ page: D, context, swServer }, testInfo) => {
  test.setTimeout(150_000);
  const old = await deploy(swServer, testInfo.outputPath('b0'));
  await seedList(D, [item('t_a', 'Alpha'), item('t_b', 'Bravo'), item('t_c', 'Charlie'), item('t_d', 'Delta')]);
  // D, the first page, registers the worker and stays uncontrolled; every tab opened after it is controlled.
  await openReady(D);
  await waitActive(D);
  const A = await context.newPage();
  await A.clock.install();
  await openReady(A);
  await storeIdle(A);
  const B = await newTab(context);
  const C = await newTab(context);
  const F = await newTab(context);
  const E = await context.newPage();
  await E.goto(CLASSIC_URL);
  await expect(E.locator('.todo-item .title', { hasText: 'Alpha' })).toHaveCount(1);
  expect((await workerOf(D)).controlled).toBe(false);
  for (const page of [A, B, C, F]) expect((await workerOf(page)).controlled).toBe(true);
  for (const page of [A, B, C, D, F]) expect(await buildOf(page)).toBe(old.build);
  const went = Object.fromEntries(Object.entries({ A, B, C, D, E, F }).map(([name, page]) => [name, navigationsOf(page)]));

  // B: typed text in a dialog
  await B.keyboard.press('n');
  const dialog = taskDialog(B);
  const title = dialog.getByRole('textbox', { name: 'Title', exact: true });
  await title.fill('typed before the update');
  // F: a bulk Delete question
  await selectMode(F);
  await selectCard(F, 'Charlie');
  await selectCard(F, 'Delta');
  await expect(bar(F).count).toContainText('2');
  await bulk(F, 'delete');
  await expect(bulkDeleteDialog(F, 2)).toBeVisible();

  const next = await deploy(swServer, testInfo.outputPath('b1'), { change: edited });
  expect(next.build).not.toBe(old.build);
  await seeDeploy(A);
  await expect.poll(() => updatesAsked(A), 'the app itself asked for it').toBe(1);
  await waitWaiting(A);
  for (const page of [A, B, C, D, F]) await expect(promptText(page), 'every tab heard of it from the waiting worker').toHaveText(UPDATE_WORDS.available);
  expect(Object.values(went)).toEqual([[], [], [], [], [], []]);

  // C: a save that waits for the lock, which another page of the origin holds
  await E.evaluate(() => new Promise((held) => {
    navigator.locks.request('mp.tasks', () => new Promise((release) => {
      window.__release = release;
      held();
    }));
  }));
  await cardOfApp(C, 'Bravo').getByRole('checkbox', { name: 'Mark complete: Bravo', exact: true }).click();
  await C.mouse.move(0, 0); // the save's Undo toast would hold the reload while the pointer rested on it
  await expect.poll(() => pendingSaves(C)).toBe(1);

  await Promise.all([A.waitForEvent('load'), D.waitForEvent('load'), reloadButton(A).click()]);
  await expect(promptText(C)).toHaveText(UPDATE_WORDS.waiting);
  await expect(dialog.locator('.update-note')).toHaveText(UPDATE_WORDS.note);
  await expect(bulkDeleteDialog(F, 2).locator('.update-note')).toHaveText(UPDATE_WORDS.note);
  expect([went.B, went.C, went.E, went.F], 'none that has a reason to stay went').toEqual([[], [], [], []]);
  await expect(title).toHaveValue('typed before the update');
  expect(await buildOf(B), 'B is still the page it was').toBe(old.build);

  // C's save lands, then C reloads
  await Promise.all([C.waitForEvent('load'), E.evaluate(() => window.__release())]);
  expect(await waitBooted(C)).toBe('ready');
  expect((await jsonKey(C, 'hw.tasks')).find((t) => t.id === 't_b').completed, 'the change is there').toBe(true);
  expect(await waitBooted(A)).toBe('ready');
  expect(await waitBooted(D)).toBe('ready');

  // F: the question is confirmed, then Undo pressed: the tab waits for the toast, and the tasks are back after its reload
  await confirmBulkDelete(F, 2);
  const undo = F.locator('.toast').getByRole('button', { name: 'Undo', exact: true });
  await expect.poll(() => idsStored(F)).toEqual(['t_a', 't_b']);
  expect(went.F, 'the Undo toast holds the reload').toEqual([]);
  await Promise.all([F.waitForEvent('load'), undo.click({ timeout: 5_000 })]);
  expect(await waitBooted(F)).toBe('ready');
  expect((await idsStored(F)).sort()).toEqual(['t_a', 't_b', 't_c', 't_d']);
  await expect(cardOfApp(F, 'Charlie')).toHaveCount(1);
  await expect(cardOfApp(F, 'Delta')).toHaveCount(1);

  // B: when the dialog closes
  await expect(title).toHaveValue('typed before the update');
  await Promise.all([B.waitForEvent('load'), B.keyboard.press('Escape')]);
  expect(await waitBooted(B)).toBe('ready');

  for (const [name, page] of Object.entries({ A, B, C, D, F })) {
    expect(await buildOf(page), `${name} runs the new build`).toBe(next.build);
    await expect(prompt(page), name).toBeEmpty();
    expect(went[name], `${name} reloaded once`).toHaveLength(1);
  }
  expect(await workerOf(A)).toMatchObject({ controlled: true, waiting: null, active: 'activated', caches: [cacheOf(next)] });
  expect(went.E, 'classic is not reloaded').toEqual([]);
  await expect(E.locator('.todo-item .title', { hasText: 'Alpha' })).toHaveCount(1);
});

test('V2. a change in sw.js\'s own code alone is a new build: the prompt, another cache name, and the old cache is gone after Reload', { tag: '@timing' }, async ({ page, swServer }, testInfo) => {
  test.setTimeout(120_000);
  const old = await deploy(swServer, testInfo.outputPath('b0'));
  await openSeeded(page);
  expect((await workerOf(page)).caches).toEqual([cacheOf(old)]);
  // The browser looks at /sw.js by itself about a second after a controlled load, and would find a build deployed before that. Its look that finds nothing
  // leaves no trace to wait for, so the deploy waits it out: what is found then is found by the app's own update().
  await page.waitForTimeout(3_000);

  const next = await deploy(swServer, testInfo.outputPath('b1'), { change: (root) => fs.appendFileSync(path.join(root, 'sw.js'), '// only the worker changed\n') });
  expect(next.version).toBe(old.version);
  expect(cacheOf(next)).not.toBe(cacheOf(old));
  await seeDeploy(page);
  await expect.poll(() => updatesAsked(page), 'the app itself asked for it').toBe(1);
  await waitWaiting(page);
  await expect(promptText(page)).toHaveText(UPDATE_WORDS.available);
  await pressReload(page);
  expect(await buildOf(page)).toBe(next.build);
  await expect.poll(() => workerOf(page)).toMatchObject({ controlled: true, waiting: null, active: 'activated', caches: [cacheOf(next)] });
});

for (const fault of ['precache-mixed', 'precache-fail']) {
  test(`V3. ${fault}: the new build can't be installed, the old one serves on and Reload says so; with the fault off the next check gets it`, { tag: '@timing' }, async ({ page, swServer }, testInfo) => {
    test.setTimeout(120_000);
    const old = await deploy(swServer, testInfo.outputPath('b0'));
    await openSeeded(page);
    const next = await deploy(swServer, testInfo.outputPath('b1'), { change: edited });
    await swServer.fault(fault, true);
    await watchInstalls(page);
    await seeDeploy(page);
    await expect.poll(() => installsOf(page), 'the install failed').toContain('redundant');
    await expect(promptText(page)).toHaveText(UPDATE_WORDS.available);

    await page.setViewportSize({ width: 390, height: 844 });
    await reloadButton(page).click();
    await expect(promptText(page)).toHaveText(UPDATE_WORDS.notDownloaded);
    await expect(prompt(page).getByRole('button')).toHaveCount(2);
    await footerClear(page);
    expect(await workerOf(page), 'no cache of the new build').toMatchObject({ installing: null, waiting: null, caches: [cacheOf(old)] });
    expect(await workerBuild(page, 'controller')).toBe(old.build);

    // the old build serves on: with the server gone there is nothing but what the worker kept
    await swServer.stop();
    await page.reload();
    expect(await waitBooted(page)).toBe('ready');
    expect(await buildOf(page)).toBe(old.build);
    await expect(cardOfApp(page, 'Alpha')).toHaveCount(1);
    await expect.poll(() => verdictOf(page)).not.toBeNull();

    await swServer.restart({ root: next.root }); // the fault is off with the new process
    await seeDeploy(page);
    await waitWaiting(page);
    await pressReload(page);
    expect(await buildOf(page)).toBe(next.build);
    await expect.poll(() => workerOf(page)).toMatchObject({ caches: [cacheOf(next)] });
  });
}

test('V3b. B1 waits, the server goes back to B0 and that install fails: B0\'s cache is whole, and the page opens with the server stopped', { tag: '@timing' }, async ({ page, swServer }, testInfo) => {
  test.setTimeout(120_000);
  const old = await deploy(swServer, testInfo.outputPath('b0'));
  await openSeeded(page);
  await deploy(swServer, testInfo.outputPath('b1'), { change: edited });
  await seeDeploy(page);
  await waitWaiting(page);

  const back = await deploy(swServer, testInfo.outputPath('back'));
  expect(back.build).toBe(old.build);
  await swServer.fault('precache-fail', true);
  await watchInstalls(page);
  await seeDeploy(page);
  await expect.poll(() => installsOf(page), 'B0 was installed again, and failed').toContain('redundant');

  const list = parseBlock(fs.readFileSync(path.join(back.root, 'sw.js'), 'utf8')).precache.files;
  const kept = await page.evaluate(async ([name, urls]) => {
    const cache = await caches.open(name);
    return Promise.all(urls.map(async (url) => {
      const hit = await cache.match(new URL(url, `${location.origin}/`).href);
      if (!hit) return null;
      const digest = await crypto.subtle.digest('SHA-256', await hit.arrayBuffer());
      return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    }));
  }, [cacheOf(old), list.map((f) => f.url)]);
  expect(kept, 'every file of B0 is there with its bytes').toEqual(list.map((f) => f.sha256));

  await swServer.stop();
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  expect(await buildOf(page)).toBe(old.build);
  await expect(cardOfApp(page, 'Alpha')).toHaveCount(1);
});

test('V4. a rollback, a lower version, reaches two tabs', { tag: '@timing' }, async ({ page: A, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  const newer = await deploy(swServer, testInfo.outputPath('new'), { version: '9.1.0', change: edited });
  // the first load is of 9.1.0, so its notes are the seen ones: "What's new" (the tree's notes above its own stamp) would cover Reload
  await openSeeded(A, undefined, { 'mp.lastSeenVersion': newer.version });
  const B = await newTab(context);
  for (const page of [A, B]) expect(await buildOf(page)).toBe(newer.build);

  const rollback = await deploy(swServer, testInfo.outputPath('old'), { version: '9.0.0' });
  expect(rollback.build).not.toBe(newer.build);
  await seeDeploy(A);
  await waitWaiting(A);
  for (const page of [A, B]) await expect(promptText(page)).toHaveText(UPDATE_WORDS.available);
  await Promise.all([B.waitForEvent('load'), pressReload(A)]);
  expect(await waitBooted(B)).toBe('ready');
  for (const page of [A, B]) {
    expect(await buildOf(page)).toBe(rollback.build);
    expect(await page.evaluate(async () => (await (await import('/src/main.js')).boot).version)).toBe('9.0.0');
  }
  await expect.poll(() => workerOf(A)).toMatchObject({ caches: [cacheOf(rollback)] });
});

test('V4b. B1 waits in two tabs and the server goes back to B0: B1 is replaced; Reload, and closing and opening every tab, end on B0, and B1 never controls a page', { tag: '@timing' }, async ({ page: A, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  // every controller a page ever has, and every activation, as the pages see them
  const seen = [];
  await context.exposeBinding('__saw', (source, what) => seen.push(what));
  await context.addInitScript(() => {
    if (navigator.serviceWorker === undefined) return;
    const ask = () => {
      const worker = navigator.serviceWorker.controller;
      if (worker === null) return;
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = (e) => window.__saw(`controller ${e.data.build}`);
      worker.postMessage({ type: 'mp-build' }, [port2]);
    };
    ask();
    navigator.serviceWorker.addEventListener('controllerchange', ask);
    new BroadcastChannel('mp-update').addEventListener('message', (e) => window.__saw(`activated ${e.data.build}`));
  });

  const old = await deploy(swServer, testInfo.outputPath('b0'));
  await openSeeded(A);
  const B = await newTab(context);
  const next = await deploy(swServer, testInfo.outputPath('b1'), { change: edited });
  await seeDeploy(A);
  await waitWaitingBuild(A, next.build);
  await expect(promptText(B)).toHaveText(UPDATE_WORDS.available);

  const back = await deploy(swServer, testInfo.outputPath('back'));
  expect(back.build).toBe(old.build);
  const asked = await updatesAsked(A);
  await seeDeploy(A);
  expect(await verdictOf(A)).toBe('same');
  // the browser's own look after tab B's load can replace B1 as well, so the app's asking is what this case is about
  await expect.poll(() => updatesAsked(A), 'the app asked on `same`').toBeGreaterThan(asked);
  await waitWaitingBuild(A, old.build); // B1 is gone

  for (const page of [A, B]) {
    await pressReload(page);
    expect(await buildOf(page)).toBe(old.build);
    await expect.poll(() => verdictOf(page)).toBe('same');
    await expect(prompt(page), 'a waiting worker of the page\'s own build marks nothing').toBeEmpty();
  }

  await A.close();
  await B.close();
  for (let n = 0; n < 2; n += 1) {
    const page = await newTab(context);
    expect(await buildOf(page)).toBe(old.build);
    await expect.poll(() => workerOf(page)).toMatchObject({ controlled: true, waiting: null, active: 'activated', caches: [cacheOf(old)] });
    await expect(prompt(page)).toBeEmpty();
  }
  expect(seen, 'the pages report their controllers').toContain(`controller ${old.build}`);
  expect(seen.filter((what) => what.endsWith(next.build)), 'B1 never controlled a page or became active').toEqual([]);
});

test('V5. the new build waits and the server is stopped: Reload still brings it', { tag: '@timing' }, async ({ page, swServer }, testInfo) => {
  test.setTimeout(120_000);
  await deploy(swServer, testInfo.outputPath('b0'));
  await openSeeded(page);
  const next = await deploy(swServer, testInfo.outputPath('b1'), { change: edited });
  await seeDeploy(page);
  await waitWaiting(page);
  await expect(promptText(page)).toHaveText(UPDATE_WORDS.available);
  await swServer.stop();
  await pressReload(page);
  expect(await buildOf(page)).toBe(next.build);
  await expect(cardOfApp(page, 'Alpha')).toHaveCount(1);
});

test('V6. a waiting worker marks the tab though every check fails', { tag: '@timing' }, async ({ page, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  await deploy(swServer, testInfo.outputPath('b0'));
  await openSeeded(page);
  await context.route((url) => url.pathname === '/version.json', (route) => route.abort());
  const next = await deploy(swServer, testInfo.outputPath('b1'), { change: edited });
  await page.reload(); // on purpose: the browser looks at /sw.js by itself at a navigation
  expect(await waitBooted(page)).toBe('ready');
  await expect.poll(() => verdictOf(page)).toBe('failed');
  await waitWaitingBuild(page, next.build);
  await expect(promptText(page)).toHaveText(UPDATE_WORDS.available);
  expect(await page.evaluate(async () => (await (await import('/src/main.js')).boot).store.state().outdated)).toBe(true);
  expect((await lastOf(page)).build, 'no check answered').toBeNull();
});

test('V7. a first registration beside an older open tab that registered nothing: that tab gets the prompt and is not reloaded', { tag: '@timing' }, async ({ page: A, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  const old = await deploy(swServer, testInfo.outputPath('b0'));
  await seedList(A, [item('t_a', 'Alpha')]);
  await A.route((url) => url.pathname === '/version.json', (route) => route.abort());
  await openReady(A);
  expect(await verdictOf(A)).toBe('failed');
  await storeIdle(A);
  expect(await workerOf(A)).toMatchObject({ registered: false, caches: [] });
  await markDocument(A);
  const wentA = navigationsOf(A);

  const next = await deploy(swServer, testInfo.outputPath('b1'), { change: edited });
  const B = await context.newPage();
  await openReady(B);
  expect(await buildOf(B)).toBe(next.build);
  await waitActive(B);

  await expect(promptText(A)).toHaveText(UPDATE_WORDS.available);
  await A.waitForTimeout(2_000);
  expect(await sameDocument(A), 'the older tab is the same document').toBe(true);
  expect(wentA).toEqual([]);
  expect(await buildOf(A)).toBe(old.build);
});

test('V8. "A newer version of the app saved your tasks": its Reload ends on the new build', { tag: '@timing' }, async ({ page, swServer }, testInfo) => {
  test.setTimeout(120_000);
  const old = await deploy(swServer, testInfo.outputPath('b0'));
  await openSeeded(page);
  await page.evaluate(() => localStorage.setItem('hw.schema', '99'));
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  const notice = page.locator('#notices').getByText('A newer version of the app saved your tasks.', { exact: false });
  await expect(notice).toBeVisible();
  await expect.poll(() => verdictOf(page)).toBe('same');
  expect(await buildOf(page)).toBe(old.build);

  const next = await deploy(swServer, testInfo.outputPath('b1'), { change: edited });
  await Promise.all([page.waitForEvent('load'), page.locator('#notices').getByRole('button', { name: 'Reload', exact: true }).click()]);
  expect(await waitBooted(page)).toBe('ready');
  expect(await buildOf(page)).toBe(next.build);
});

test('V9. a color typed in the theme editor while Reload downloads: the new worker takes over, the page stays with the draft and reloads at the close', { tag: '@timing' }, async ({ page, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  const old = await deploy(swServer, testInfo.outputPath('b0'));
  await openSeeded(page);
  // the worker's own requests (`?b=`) are held, so the download is still running when the editor is used
  const held = [];
  let release;
  const released = new Promise((resolve) => { release = resolve; });
  await context.route((url) => url.searchParams.has('b'), async (route) => {
    held.push(route.request().url());
    await released;
    await route.continue();
  });
  const next = await deploy(swServer, testInfo.outputPath('b1'), { change: edited });
  await seeDeploy(page);
  await expect.poll(() => held.length, 'the download is held').toBeGreaterThan(0);
  await expect(promptText(page)).toHaveText(UPDATE_WORDS.available);
  await markDocument(page);
  const went = navigationsOf(page);

  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  await page.getByRole('tab', { name: 'About', exact: true }).click();
  await page.locator('#settings-panel-about .about-update button').click();
  await expect(promptText(page)).toHaveText(UPDATE_WORDS.getting);
  await page.getByRole('tab', { name: 'Appearance', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  const color = settings.locator('.theme-editor').getByRole('textbox', { name: 'Background', exact: true });
  await color.fill('#123456');
  expect(await workerBuild(page, 'controller'), 'still the old worker').toBe(old.build);

  release();
  await expect.poll(() => workerBuild(page, 'controller'), 'the new worker took over').toBe(next.build);
  await expect(settings.locator('.update-note')).toHaveText(UPDATE_WORDS.note);
  await expect(color).toHaveValue('#123456');
  expect(await sameDocument(page), 'the draft was not reloaded away').toBe(true);
  expect(went).toEqual([]);

  await Promise.all([page.waitForEvent('load'), page.keyboard.press('Escape')]);
  expect(await waitBooted(page)).toBe('ready');
  expect(await buildOf(page)).toBe(next.build);
});
