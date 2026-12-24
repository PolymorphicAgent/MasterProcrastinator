// The app's service worker (v1.7.1, the brief's items 1 and 4), in real browsers on a server of the test's own whose site is a stamped copy
// (tests/helpers/deploy.js). Every test carries @timing (the second pass, one worker). What an update does is app-update.spec.js'.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   W1   registered at `start()`, before an answer; no `register()`; `/?v2` not served from the cache

import { expect, test } from '../../helpers/swserver.js';
import { createGuard, guard } from '../../helpers/guard.js';
import { deploy } from '../../helpers/deploy.js';
import { snapshot } from '../../helpers/snapshot.js';
import { REAL_URL, withQuery } from '../../helpers/urls.js';
import { cardOfApp, noWebGL, seedList, storeIdle, waitBooted } from '../app/support.js';
import { buildOf, item, openReady, verdictOf, waitActive, workerOf } from './support.js';

// firefox and webkit scan this folder under their own `use` (serviceWorkers: 'block' from the config): this file allows them.
test.use({ serviceWorkers: 'allow' });
guard();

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
