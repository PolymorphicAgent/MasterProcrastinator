// The boot watchdog of src/boot/classic.js (v1.7.2, the brief's items 1 and 2) in real browsers: a build that doesn't start, taken by Reload, and the next
// deploy. The sites are stamped copies (tests/helpers/deploy.js). Every test carries @timing (the second pass, one worker).
//
// The browser looks at `/sw.js` by itself after a controlled load, so a new build that arrived says nothing about the page: `tabLog` counts the page's own
// `update()`.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   B1   the watchdog without its `update()`, its takeover or its reload; a reload with nothing newer; the guard not cleared at `mp-boot`

import fs from 'node:fs';
import path from 'node:path';
import { deploy } from '../../helpers/deploy.js';
import { guard } from '../../helpers/guard.js';
import { expect, test } from '../../helpers/swserver.js';
import { noWebGL, seedList, storedList, waitBooted } from '../app/support.js';
import { buildOf, item, logTab, navigationsOf, openControlled, seeDeploy, tabLog, waitWaiting, workerBuild, workerOf } from './support.js';

test.use({ serviceWorkers: 'allow' });

const BROKEN = 'this build does not start';
guard({ allow: [{ match: BROKEN, reason: 'the deploy of the test throws in main.js on purpose' }] });

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
  await logTab(context);
});

const TASKS = Object.freeze([item('t_a', 'Alpha'), item('t_b', 'Bravo')]);

/** `main.js` throws at its first statement after the imports. */
function throwsAtOnce(root) {
  const file = path.join(root, 'src', 'main.js');
  const text = fs.readFileSync(file, 'utf8');
  const broken = text.replace(/^export const PERIOD_MS/m, `throw new Error('${BROKEN}');\n$&`);
  if (broken === text) throw new Error('main.js has no first statement to break');
  fs.writeFileSync(file, broken);
}
const edited = (root) => fs.appendFileSync(path.join(root, 'src', 'core', 'bus.js'), '// another build\n');

const guardOf = (page) => page.evaluate(() => sessionStorage.getItem('mp.bootReload'));
/** The looks for a newer build that a page took while it had not booted: the watchdog's. */
const looksOf = async (page) => (await tabLog(page)).filter(([what, boot]) => what === 'update' && boot === 'booting').length;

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
