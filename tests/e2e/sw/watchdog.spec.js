// The boot watchdog of src/boot/classic.js (v1.7.2, the brief's items 1 and 2) in real browsers: a build that doesn't start, taken by Reload, and the next
// deploy; (B2) the other ways not to start; (B3) two broken builds in a row; (B4) a build that starts is left alone; (B5) a hard refresh into a broken build
// takes nothing over. The sites are stamped copies
// (tests/helpers/deploy.js). Every test carries @timing (the second pass, one worker).
//
// The browser looks at `/sw.js` by itself after a controlled load, so a new build that arrived says nothing about the page: `tabLog` counts the page's own
// `update()`.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   B1   the watchdog without its `update()`, its takeover or its reload; a reload with nothing newer; the guard not cleared at `mp-boot`
//   B2   a module script's error not counted; no `mp-boot-failed`; `run()`'s catch without the unhide of the fallback
//   B3   a reload that doesn't ask the guard; a spent guard stopping the takeover too
//   B4   `mp-boot` not ending the watchdog
//   B5   the watchdog not asking for a controller

import fs from 'node:fs';
import path from 'node:path';
import { deploy } from '../../helpers/deploy.js';
import { guard } from '../../helpers/guard.js';
import { expect, test } from '../../helpers/swserver.js';
import { noWebGL, seedList, storeIdle, storedList, waitBooted } from '../app/support.js';
import {
  buildOf, countSettledUpdates, item, logTab, navigationsOf, openControlled, seeDeploy, stopClock, tabLog, updatesSettled, waitWaiting, workerBuild, workerOf,
} from './support.js';

test.use({ serviceWorkers: 'allow' });

const BROKEN = 'this build does not start';
const thrown = { match: BROKEN, reason: 'the deploy of the test throws in main.js on purpose' };
const absent = { match: /the server responded with a status of 404/, reason: 'B2: the deploy of the test imports a module that the server does not have' };
guard({ allow: (testInfo) => (testInfo.title.startsWith('B2. a missing import') ? [absent] : [thrown]) });

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
  await logTab(context);
});

const TASKS = Object.freeze([item('t_a', 'Alpha'), item('t_b', 'Bravo')]);

/** The deploy's `main.js`, changed: `line` goes in front of the first match of `before`. */
const breaks = (before, line) => (root) => {
  const file = path.join(root, 'src', 'main.js');
  const text = fs.readFileSync(file, 'utf8');
  const broken = text.replace(before, `${line}\n$&`);
  if (broken === text) throw new Error(`main.js has no ${before} to break`);
  fs.writeFileSync(file, broken);
};
const THROW = `throw new Error('${BROKEN}');`;
/** `main.js` throws at its first statement after the imports. */
const throwsAtOnce = breaks(/^export const PERIOD_MS/m, THROW);
const edited = (root) => fs.appendFileSync(path.join(root, 'src', 'core', 'bus.js'), '// another build\n');

const guardOf = (page) => page.evaluate(() => sessionStorage.getItem('mp.bootReload'));
/** The looks for a newer build that a page took while it was not ready: the watchdog's (the app's own come after `ready`). */
const looksOf = async (page) => (await tabLog(page)).filter(([what, boot]) => what === 'update' && boot !== 'ready').length;

const bootOf = (page) => page.evaluate(() => document.documentElement.dataset.mpBoot).catch(() => null);

/** The fallback block of a page that did not start, with its two ways out. */
async function expectFallback(page) {
  const block = page.locator('#boot-fallback');
  await expect(block).toBeVisible();
  await expect(block.getByRole('link')).toHaveCount(2);
  await expect(block.getByRole('link', { name: 'open the classic version', exact: true })).toBeVisible();
  await expect(block.getByRole('link', { name: 'Reload', exact: true })).toBeVisible();
}

/** A controlled, ready page on b0, then the deploy of a build that `change` breaks, waiting to be taken. */
async function brokenWaits(page, swServer, testInfo, change) {
  await deploy(swServer, testInfo.outputPath('b0'));
  await page.clock.install();
  await seedList(page, TASKS);
  await openControlled(page);
  const broken = await deploy(swServer, testInfo.outputPath('b1'), { change });
  await seeDeploy(page);
  await waitWaiting(page);
  return broken;
}

const pressReload = (page) => Promise.all([page.waitForEvent('load'), page.locator('#update-prompt').getByRole('button', { name: 'Reload', exact: true }).click()]);

test('B1. a build that does not start stays without a reload while nothing is newer; the next deploy is taken after one refresh, with one reload by itself, and the tasks are there', { tag: ['@timing', '@smoke'] }, async ({ page, swServer }, testInfo) => {
  test.setTimeout(120_000);
  await deploy(swServer, testInfo.outputPath('b0'));
  await page.clock.install();
  await seedList(page, TASKS);
  await openControlled(page);
  const broken = await deploy(swServer, testInfo.outputPath('b1'), { change: throwsAtOnce });
  await seeDeploy(page);
  await waitWaiting(page);
  const went = navigationsOf(page);
  await Promise.all([page.waitForEvent('load'), page.locator('#update-prompt').getByRole('button', { name: 'Reload', exact: true }).click()]);
  await expect(page.locator('#boot-fallback')).toBeVisible();
  await expect.poll(() => looksOf(page), 'the page looks for a newer build').toBe(1);
  expect(await workerBuild(page, 'controller')).toBe(broken.build);
  await page.waitForTimeout(9_000); // past the page's 8 s too
  expect(went.length, 'nothing newer: only the press reloaded').toBe(1);
  expect(await looksOf(page), 'one look for each load').toBe(1);
  expect(await guardOf(page)).toBeNull();

  const good = await deploy(swServer, testInfo.outputPath('b2'), { change: edited });
  await page.reload();
  await expect.poll(() => went.length, 'the refresh, and one reload by itself').toBe(3);
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.mpBoot).catch(() => null)).toBe('ready');
  expect(await buildOf(page)).toBe(good.build);
  expect(await looksOf(page), "the page's own look brought it").toBe(2);
  expect(await guardOf(page), 'a boot frees the guard').toBeNull();
  expect(await workerOf(page)).toMatchObject({ controlled: true, waiting: null });
  expect(await storedList(page)).toEqual(TASKS);
  await page.waitForTimeout(2_000);
  expect(went.length, 'and no more').toBe(3);
  await expect(page.locator('#boot-fallback')).toBeHidden();
  expect(await waitBooted(page)).toBe('ready');
});

// B2's three ways not to start. `status` is `data-mp-boot` once it has failed: a module that doesn't load never gets to say anything, and a throw in
// `start()` comes after `mp-boot`. The clock stands while the broken build loads, so its 8 s never come: the look comes from the error or from
// `mp-boot-failed`.
const BROKEN_WAYS = [
  { name: 'a missing import', status: 'booting', change: breaks(/^import /m, "import './not-there.js';") },
  { name: 'a throw in start() before the fallback is hidden', status: 'failed', change: breaks(/^ {2}hideFallback\(\);\n {2}setBootStatus\('ready'\);/m, `  ${THROW}`) },
  { name: 'a throw in start() after the fallback was hidden', status: 'failed', change: breaks(/^ {2}S\.select = createSelectMode\(/m, `  ${THROW}`) },
];

for (const way of BROKEN_WAYS) {
  test(`B2. ${way.name}: the fallback shows with its two links and the page looks at once; the next deploy is taken after one refresh, with one reload by itself`, { tag: '@timing' }, async ({ page, swServer }, testInfo) => {
    test.setTimeout(120_000);
    const broken = await brokenWaits(page, swServer, testInfo, way.change);
    const went = navigationsOf(page);
    await stopClock(page);
    await pressReload(page);
    await expect.poll(() => looksOf(page), 'the page looks for a newer build').toBe(1);
    expect(await bootOf(page)).toBe(way.status);
    await expectFallback(page);
    expect(await workerBuild(page, 'controller')).toBe(broken.build);
    expect(went.length, 'nothing newer: only the press reloaded').toBe(1);

    const good = await deploy(swServer, testInfo.outputPath('b2'), { change: edited });
    await page.clock.resume();
    await page.reload();
    await expect.poll(() => went.length, 'the refresh, and one reload by itself').toBe(3);
    await expect.poll(() => bootOf(page)).toBe('ready');
    expect(await buildOf(page)).toBe(good.build);
    expect(await guardOf(page), 'a boot frees the guard').toBeNull();
    expect(await storedList(page)).toEqual(TASKS);
    await expect(page.locator('#boot-fallback')).toBeHidden();
    await page.waitForTimeout(2_000);
    expect(went.length, 'and no more').toBe(3);
  });
}

test('B3. two broken builds in a row: one reload by itself and no second one; a third, good build is still taken over, and the Reload link opens it', { tag: '@timing' }, async ({ page, context, swServer }, testInfo) => {
  test.setTimeout(150_000);
  await countSettledUpdates(context);
  await brokenWaits(page, swServer, testInfo, throwsAtOnce);
  const went = navigationsOf(page);
  await pressReload(page);
  await expect.poll(() => looksOf(page)).toBe(1);

  const second = await deploy(swServer, testInfo.outputPath('b2'), { change: (root) => { throwsAtOnce(root); edited(root); } });
  await page.reload();
  await expect.poll(() => went.length, 'the press, the refresh, and one reload by itself').toBe(3);
  await expect.poll(() => looksOf(page).catch(() => 0), 'the second broken build looks too').toBe(3);
  await expect.poll(() => updatesSettled(page), 'and finds nothing').toBe(1);
  expect(await workerBuild(page, 'controller')).toBe(second.build);
  expect(await guardOf(page), 'spent').toBe('1');

  const good = await deploy(swServer, testInfo.outputPath('b3'), { change: (root) => { edited(root); edited(root); } });
  await page.reload();
  await expect.poll(() => workerBuild(page, 'controller'), 'the good build is taken over').toBe(good.build);
  await expectFallback(page);
  await page.waitForTimeout(3_000);
  expect(went.length, 'no second reload by itself: the refresh was the fourth load').toBe(4);
  expect(await guardOf(page)).toBe('1');
  expect(await workerOf(page)).toMatchObject({ controlled: true, waiting: null });

  await Promise.all([page.waitForEvent('load'), page.locator('#boot-fallback').getByRole('link', { name: 'Reload', exact: true }).click()]);
  await expect.poll(() => bootOf(page)).toBe('ready');
  expect(await buildOf(page)).toBe(good.build);
  expect(went.length).toBe(5);
  expect(await guardOf(page), 'a boot frees the guard').toBeNull();
  expect(await storedList(page)).toEqual(TASKS);
});

test('B4. a build that starts, with a newer one waiting: past the 8 s there is no takeover and no reload', { tag: '@timing' }, async ({ page, swServer }, testInfo) => {
  test.setTimeout(120_000);
  const first = await deploy(swServer, testInfo.outputPath('b0'));
  await page.clock.install();
  await seedList(page, TASKS);
  await openControlled(page);
  await deploy(swServer, testInfo.outputPath('b1'), { change: edited });
  // the test's own look, not the app's: seeDeploy would run this page's clock past its own 8 s before the page under test is there
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((reg) => reg.update()));
  await waitWaiting(page);
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  expect(await workerOf(page), 'a reload alone leaves it waiting').toMatchObject({ controlled: true, waiting: 'installed' });
  await storeIdle(page);
  const went = navigationsOf(page);

  await page.clock.runFor(10_000);
  await page.waitForTimeout(3_000); // a takeover and its reload are not on the page's clock
  expect(went, 'no reload').toEqual([]);
  expect(await workerOf(page)).toMatchObject({ waiting: 'installed' });
  expect(await workerBuild(page, 'controller'), 'no takeover').toBe(first.build);
  expect(await looksOf(page), 'the boot script did not look').toBe(0);
  expect(await guardOf(page)).toBeNull();
});

// A hard refresh (Ctrl+Shift+R) passes the worker by: the page is not controlled and runs the server's build. What waits is then that same build, and to let it
// take over would delete the kept build that works and move every other tab onto the broken one. Chromium only: the refresh is asked over CDP.
test('B5. a hard refresh into a broken build beside a healthy tab: no takeover, the kept build stays, and an ordinary refresh opens it', { tag: '@timing' }, async ({ page: T, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  const broken = await brokenWaits(T, swServer, testInfo, throwsAtOnce);
  const kept = await buildOf(T);
  const before = await workerOf(T);
  const X = await context.newPage();
  await X.goto('/');
  expect(await waitBooted(X)).toBe('ready');
  const went = navigationsOf(T);

  const cdp = await context.newCDPSession(X);
  await Promise.all([X.waitForEvent('load'), cdp.send('Page.reload', { ignoreCache: true })]);
  expect(await bootOf(X), 'the server\'s build, which does not start').toBe('booting');
  expect((await workerOf(X)).controlled, 'a hard refresh came from the network').toBe(false);
  await expectFallback(X);
  await X.waitForTimeout(8_000); // a takeover, and the 3 s a healthy tab waits after it
  expect(went, 'the healthy tab is not navigated').toEqual([]);
  expect(await bootOf(T)).toBe('ready');
  expect(await buildOf(T)).toBe(kept);
  expect(await workerBuild(T, 'controller'), 'no takeover').toBe(kept);
  expect(await workerBuild(T, 'waiting')).toBe(broken.build);
  expect((await workerOf(T)).caches, 'the kept cache is there').toEqual(before.caches);
  expect(await looksOf(X), 'the boot script did not look').toBe(0);
  expect(await guardOf(X)).toBeNull();

  await X.reload();
  expect(await waitBooted(X), 'an ordinary refresh').toBe('ready');
  expect(await buildOf(X)).toBe(kept);
  expect(await storedList(X)).toEqual(TASKS);
});
