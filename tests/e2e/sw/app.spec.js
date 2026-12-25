// The app's service worker (v1.7.1, the brief's items 1 and 4), in real browsers on a server of the test's own whose site is a stamped copy
// (tests/helpers/deploy.js). Every test carries @timing (the second pass, one worker). What an update does is app-update.spec.js'.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   W1   registered at `start()`, before an answer; no `register()`; `/?v2` not served from the cache
//   W2   no navigation answered by the worker (the offline reload fails)
//   W2k  a page that registers though killSW is on; the steps run without their killSW (they wait for a worker)
//   W3   the worker answering `/version.json` itself
//   W4   no strip of the beacon
//   W5   no `onLine` look in classic.js; no toast; the app going to /v1/ when the connection is back
//   W6   a retire that keeps the caches
//   W7   `killSW` not barring the page from registering
//   W8   `gone` never true
//   W8b  a retire without the look at `/`
//   W8c  `gone` never true; classic.js not leaving

import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '../../helpers/swserver.js';
import { createGuard, guard } from '../../helpers/guard.js';
import { deploy, writeSite } from '../../helpers/deploy.js';
import { snapshot } from '../../helpers/snapshot.js';
import { swProdSteps } from '../../helpers/sw-prod.js';
import { APP_PAGE } from '../../helpers/paths.js';
import { readLocal } from '../../helpers/seed.js';
import { CLASSIC_URL, REAL_URL, withQuery } from '../../helpers/urls.js';
import { UPDATE_WORDS } from '../../../src/ui/update-prompt.js';
import { cardOfApp, noWebGL, seedList, storeIdle, toastText, waitBooted } from '../app/support.js';
import {
  buildOf, countRegisters, item, lastOf, openControlled, openReady, registersAsked, seeDeploy, verdictOf, waitActive, workerOf,
} from './support.js';

// firefox and webkit scan this folder under their own `use` (serviceWorkers: 'block' from the config): this file allows them.
test.use({ serviceWorkers: 'allow' });

const beaconBlocked = { match: /cloudflareinsights/, kind: ['console.error', 'csp violation', 'request'], reason: 'W4: the dev fault adds the edge\'s analytics tag, which the app\'s policy blocks on the first load' };
const gone404 = { match: /status of 404|bad HTTP response code \(404\)/, reason: 'the test takes version.json and sw.js, or everything, away from the server: 404s' };

guard({
  allow: (testInfo) => {
    if (testInfo.title.startsWith('W4. ')) return [beaconBlocked];
    if (/^W(6|8|8b|8c)\. /.test(testInfo.title)) return [gone404];
    return [];
  },
});

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

/** Every storage entry and record but `mp.lockGen` (each lock hold writes it). */
async function storageOf(page) {
  const all = await snapshot(page);
  return { ...all, local: all.local.filter(([key]) => key !== 'mp.lockGen') };
}

/** The loads after the first one: a reload, `/?v2`, and (offline, where the page has a worker) a reload of that and `/`. */
const LOADS = Object.freeze([
  (page) => page.reload(),
  (page) => page.goto(withQuery(REAL_URL, 'v2')),
  (page) => page.reload(),
  (page) => page.goto(REAL_URL),
]);
const OFFLINE_FROM = 2;

async function load(page, go) {
  await go(page);
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
}

const NOW = new Date('2026-12-20T12:00:00');

test('W1. registered after the first good check, controlled after a reload, and offline the app opens with the tasks, at / and at /?v2, from the same build; the storage is what it is without a worker', { tag: ['@timing', '@smoke'] }, async ({ page, context, browser, baseURL, swServer }, testInfo) => {
  test.setTimeout(120_000);
  const site = await deploy(swServer, testInfo.outputPath('b0'));
  const list = [item('t_a', 'Alpha'), item('t_b', 'Bravo')];

  // The same loads with service workers blocked, for the storage they leave.
  const plain = await browser.newContext({ baseURL, serviceWorkers: 'block' });
  const its = createGuard({ origin: swServer.url }).attach(plain);
  await its.ready;
  await noWebGL(plain);
  const other = await plain.newPage();
  await other.clock.setFixedTime(NOW);
  await seedList(other, list);
  await openReady(other);
  await storeIdle(other);
  const afterFirst = await storageOf(other);
  for (const go of LOADS) await load(other, go);
  const afterAll = await storageOf(other);
  its.assertClean();
  await plain.close();

  // The first check is held: until it has answered nothing is registered, and the load's own work is done by then.
  await page.clock.setFixedTime(NOW);
  await seedList(page, list);
  let answer;
  const held = new Promise((resolve) => { answer = resolve; });
  await page.route((url) => url.pathname === '/version.json', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
  expect(await workerOf(page)).toMatchObject({ controlled: false, registered: false, caches: [] });
  answer();
  await waitActive(page);
  await page.unrouteAll({ behavior: 'wait' });
  expect(await verdictOf(page)).toBe('same');
  expect(await workerOf(page), 'the first page stays uncontrolled').toMatchObject({ controlled: false, waiting: null, caches: [`mp-${site.version}-${site.build}`] });
  await storeIdle(page);
  expect(await storageOf(page), 'the worker wrote nothing').toEqual(afterFirst);

  for (const [n, go] of LOADS.entries()) {
    const what = `load ${n + 2}`;
    if (n === OFFLINE_FROM) await context.setOffline(true);
    await load(page, go);
    expect((await workerOf(page)).controlled, what).toBe(true);
    expect(await buildOf(page), what).toBe(site.build);
    await expect(cardOfApp(page, 'Alpha'), what).toHaveCount(1);
    await expect(cardOfApp(page, 'Bravo'), what).toHaveCount(1);
    await expect.poll(() => verdictOf(page), what).toBe(n < OFFLINE_FROM ? 'same' : 'offline');
  }
  expect(await storageOf(page), 'nor did the loads from it').toEqual(afterAll);
  await context.setOffline(false);
});

test('W2. in production mode: registered after the first check, controlled after a reload, and with the server stopped the app opens from the kept files', { tag: '@timing' }, async ({ page, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  const site = writeSite(testInfo.outputPath('b0'));
  await swServer.restart({ dev: false, root: site.root });
  expect(swServer.output(), 'not the dev server, which serves live stamped files').not.toMatch(/^build: /m);
  await swProdSteps({ context, page, version: site.version, build: site.build, stop: () => swServer.stop() });
});

test('W2k. a tree stamped with --kill-sw: the production steps find the app with no registration and no kept copy', { tag: '@timing' }, async ({ page, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  const site = writeSite(testInfo.outputPath('b0'), { killSW: true });
  await swServer.restart({ dev: false, root: site.root });
  await swProdSteps({ context, page, version: site.version, build: site.build, stop: () => swServer.stop(), killSW: true });
});

/** The edit that makes another build. */
const edited = (root) => fs.appendFileSync(path.join(root, 'src', 'core', 'bus.js'), '// another build\n');

test('W3. a controlled page sees a new version.json: the worker leaves it to the network', { tag: '@timing' }, async ({ page, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  const old = await deploy(swServer, testInfo.outputPath('b0'));
  await page.clock.install();
  await seedList(page, [item('t_a', 'Alpha')]);
  await openControlled(page);
  const next = await deploy(swServer, testInfo.outputPath('b1'), { change: edited });
  expect(next.build).not.toBe(old.build);
  await seeDeploy(page);
  expect(await verdictOf(page)).toBe('different');
  expect((await lastOf(page)).build).toBe(next.build);
  expect((await workerOf(page)).controlled).toBe(true);
  await expect(page.locator('#update-prompt .update-text')).toHaveText(UPDATE_WORDS.available);
});

test('W4. Cloudflare\'s beacon in the served page: the worker installs, and the page it keeps is the stamped one', { tag: '@timing' }, async ({ page, swServer }, testInfo) => {
  test.setTimeout(120_000);
  const site = await deploy(swServer, testInfo.outputPath('b0'));
  await swServer.fault('beacon', true);
  // The policy blocks the tag's script before it is sent; were the policy broken, the test still sends nothing off this machine.
  await page.context().route((url) => url.hostname === 'static.cloudflareinsights.com', (route) => route.abort());
  await seedList(page, [item('t_a', 'Alpha')]);
  await openReady(page);
  expect(await page.content(), 'the server added the tag').toContain('cloudflareinsights');
  await waitActive(page);

  const cache = `mp-${site.version}-${site.build}`;
  expect((await workerOf(page)).caches).toEqual([cache]);
  const kept = await page.evaluate(async (name) => (await (await caches.open(name)).match(new URL('index.html', `${location.origin}/`).href)).text(), cache);
  expect(kept).toBe(fs.readFileSync(path.join(site.root, APP_PAGE), 'utf8'));

  const errors = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
  expect((await workerOf(page)).controlled).toBe(true);
  expect(await page.content()).not.toContain('cloudflareinsights');
  expect(errors, 'the kept page logs nothing').toEqual([]);
});

test('W5. "Always open classic": online at /v1/ with nothing registered; offline the new app opens, says why, and stays when the connection is back', { tag: '@timing' }, async ({ page, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  await deploy(swServer, testInfo.outputPath('b0'));
  await seedList(page, [item('t_a', 'Alpha')], { local: { 'mp.classic': '1' } });
  const at = () => new URL(page.url()).pathname;
  await page.goto(REAL_URL);
  await page.waitForURL((url) => url.pathname === CLASSIC_URL);
  await expect(page.locator('.todo-item .title', { hasText: 'Alpha' })).toHaveCount(1);
  expect(await workerOf(page)).toMatchObject({ registered: false, caches: [] });

  await openReady(page, withQuery(REAL_URL, 'v2')); // the new version, once: it registers the worker
  await waitActive(page);
  await context.setOffline(true);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await expect(cardOfApp(page, 'Alpha')).toHaveCount(1);
  await expect.poll(() => toastText(page)).toBe('Classic needs a connection — showing the new version');
  expect(at()).toBe(REAL_URL);
  await page.evaluate(() => { window.__sameDocument = true; });

  await context.setOffline(false);
  await expect(page.locator('.toast'), 'the toast goes').toHaveCount(0);
  expect(await page.evaluate(() => window.__sameDocument === true), 'nothing navigates by itself').toBe(true);
  await page.goto(REAL_URL);
  await page.waitForURL((url) => url.pathname === CLASSIC_URL); // online the choice counts again, from the kept page too
  await expect(page.locator('.todo-item .title', { hasText: 'Alpha' })).toHaveCount(1);
});

/** The prompt's Reload. */
const reloadButton = (page) => page.locator('#update-prompt').getByRole('button', { name: UPDATE_WORDS.reload, exact: true });

test('W6. /sw.js is gone and another build is served: the worker is retired before the reload, which gives the server\'s page', { tag: '@timing' }, async ({ page, swServer }, testInfo) => {
  test.setTimeout(120_000);
  const old = await deploy(swServer, testInfo.outputPath('b0'));
  await page.clock.install();
  await seedList(page, [item('t_a', 'Alpha')]);
  await openControlled(page);

  const next = await deploy(swServer, testInfo.outputPath('b1'), { change: edited });
  await swServer.fault('sw-404', true);
  await seeDeploy(page);
  await expect.poll(() => workerOf(page)).toMatchObject({ registered: false, caches: [] });
  expect(await buildOf(page), 'still the page it was').toBe(old.build);
  await expect(page.locator('#update-prompt .update-text')).toHaveText(UPDATE_WORDS.available);

  await Promise.all([page.waitForEvent('load'), reloadButton(page).click()]);
  expect(await waitBooted(page)).toBe('ready');
  expect(await buildOf(page), 'the server\'s build').toBe(next.build);
  expect((await workerOf(page)).controlled).toBe(false);
  await expect(cardOfApp(page, 'Alpha')).toHaveCount(1);
});

test('W7. killSW retires the worker, and the page does not register again until a deploy without it', { tag: '@timing' }, async ({ page, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  await countRegisters(context);
  const site = await deploy(swServer, testInfo.outputPath('b0'));
  await page.clock.install();
  await seedList(page, [item('t_a', 'Alpha')]);
  await openControlled(page);

  const killed = await deploy(swServer, testInfo.outputPath('kill'), { killSW: true });
  expect(killed.build, 'killSW is no other build').toBe(site.build);
  await seeDeploy(page);
  await expect.poll(() => workerOf(page)).toMatchObject({ registered: false, caches: [] });
  await expect(page.locator('#update-prompt')).toBeEmpty();

  for (const load of [1, 2]) {
    await page.reload();
    expect(await waitBooted(page)).toBe('ready');
    await expect.poll(() => verdictOf(page), `load ${load}`).toBe('same');
    await storeIdle(page);
    expect(await workerOf(page), `load ${load}`).toMatchObject({ controlled: false, registered: false, caches: [] });
    expect(await registersAsked(page), `load ${load}: not registered`).toBe(0);
  }

  await deploy(swServer, testInfo.outputPath('again'));
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  await waitActive(page);
  expect(await registersAsked(page), 'registered again').toBe(1);
});

const HOST_PAGE = '<!doctype html><html lang="en"><meta charset="utf-8"><title>The host</title><p>the server\'s page</p></html>';

test('W8. a host that has a page but no longer the app: the kept app opens once more, drops the worker without a message, and the next load is the host\'s page', { tag: '@timing' }, async ({ page, swServer }, testInfo) => {
  test.setTimeout(120_000);
  const site = await deploy(swServer, testInfo.outputPath('b0'));
  await page.clock.install();
  await seedList(page, [item('t_a', 'Alpha')]);
  await openControlled(page);
  const stored = await readLocal(page, ['hw.tasks']);

  fs.rmSync(path.join(site.root, 'version.json'));
  fs.writeFileSync(path.join(site.root, APP_PAGE), HOST_PAGE);
  await swServer.fault('sw-404', true); // without it the server answers /sw.js with the tombstone

  await page.reload();
  expect(await waitBooted(page), 'the first load is still the app').toBe('ready');
  await expect(cardOfApp(page, 'Alpha')).toHaveCount(1);
  await expect.poll(() => workerOf(page)).toMatchObject({ registered: false, caches: [] });
  await expect(page.locator('#update-prompt'), 'nothing is said').toBeEmpty();

  await page.reload();
  await expect(page).toHaveTitle('The host');
  expect(await readLocal(page, ['hw.tasks'])).toEqual(stored);
});

// What deploy/README.md tells the operator (review O22-1): the kept page leaves for /v1/ before anything checks, so /?v2 is the way out.
test('W8c. the same host, for a browser with "Always open classic": every visit ends on its 404 at /v1/ with the worker kept, until /?v2 is opened once', { tag: '@timing' }, async ({ page, swServer }, testInfo) => {
  test.setTimeout(120_000);
  const site = await deploy(swServer, testInfo.outputPath('b0'));
  await seedList(page, [item('t_a', 'Alpha')], { local: { 'mp.classic': '1' } });
  await openReady(page, withQuery(REAL_URL, 'v2'));
  await waitActive(page);

  fs.rmSync(path.join(site.root, 'version.json'));
  fs.rmSync(path.join(site.root, 'v1'), { recursive: true });
  fs.writeFileSync(path.join(site.root, APP_PAGE), HOST_PAGE);
  await swServer.fault('sw-404', true);

  const at = () => new URL(page.url()).pathname;
  for (const visit of [1, 2]) {
    await page.goto(REAL_URL);
    await page.waitForURL((url) => url.pathname === CLASSIC_URL);
    expect((await fetch(`${swServer.url}${CLASSIC_URL}`)).status, `visit ${visit}: the host has no /v1/`).toBe(404);
    expect(at(), `visit ${visit}`).toBe(CLASSIC_URL);
    expect((await workerOf(page)).registered, `visit ${visit}: the worker stays`).toBe(true);
  }

  await openReady(page, withQuery(REAL_URL, 'v2'));
  await expect.poll(() => workerOf(page)).toMatchObject({ registered: false, caches: [] });
  await page.goto(REAL_URL);
  await expect(page).toHaveTitle('The host');
});

test('W8b. a host that is down, every path a 404: the worker and its cache stay after two checks, and the app opens with the task', { tag: '@timing' }, async ({ page, swServer }, testInfo) => {
  test.setTimeout(120_000);
  const site = await deploy(swServer, testInfo.outputPath('b0'));
  await page.clock.install();
  await seedList(page, [item('t_a', 'Alpha')]);
  await openControlled(page);

  const empty = testInfo.outputPath('empty');
  fs.mkdirSync(empty);
  await swServer.restart({ root: empty });
  await swServer.fault('sw-404', true);
  for (const url of ['/', '/version.json', '/sw.js']) expect((await fetch(`${swServer.url}${url}`)).status, url).toBe(404);

  // Each check that finds nothing looks at `/` too; the second look shows that the first retired nothing (a retired page looks no more).
  for (const check of [1, 2]) {
    const looked = page.waitForResponse((r) => new URL(r.url()).pathname === '/' && !r.request().isNavigationRequest(), { timeout: 10_000 });
    await seeDeploy(page);
    await looked;
    expect(await verdictOf(page), `check ${check}`).toBe('failed');
  }
  const cache = `mp-${site.version}-${site.build}`;
  expect(await workerOf(page)).toMatchObject({ registered: true, caches: [cache] });

  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  await expect(cardOfApp(page, 'Alpha')).toHaveCount(1);
  expect(await workerOf(page)).toMatchObject({ controlled: true, registered: true, caches: [cache] });
});
