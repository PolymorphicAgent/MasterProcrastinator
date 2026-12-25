// The retire of a rollback and of the dev fault `tombstone` (v1.7.2): a browser with the app's worker meets a server whose /sw.js is
// the tombstone. Real browsers, a server of the test's own (swserver.js). Every test carries @timing (the second pass, one worker).
//
// R0 is the ground of the rollback cases: the tag v1.3 as it is, served by its own server on the port of the test (writeRef). A
// rollback deploys an old commit exactly, so nothing of this checkout may stand in for it.
// R4 and R8 run on this checkout's own files with the dev fault `tombstone`. "It reloaded" says nothing about the listener of src/boot/classic.js: a booted
// tab also moves 3 s after the `controllerchange`. So R4 stops the page's clock before the tombstone comes.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   R0   writeRef writing another commit's tree; the restart keeping this checkout's server; no sentence for a clone without the tag
//   R4   no `gone()`; no listener; no answer; the dialog rule left out
//   R8   `reloadPage()` without `S.dead`, without the blur, without `inert`, each alone

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { TOMBSTONE_JS } from '../../../server/lib/tombstone.mjs';
import { deploy, writeRef } from '../../helpers/deploy.js';
import { guard } from '../../helpers/guard.js';
import { expect, test } from '../../helpers/swserver.js';
import { REAL_URL } from '../../helpers/urls.js';
import { UPDATE_WORDS } from '../../../src/ui/update-prompt.js';
import { cardOfApp, noWebGL, openSettingsDialog, seedList, storeIdle, storedList, waitBooted } from '../app/support.js';
import {
  bringTombstone, countRegisters, item, logTab, navigationsOf, openControlled, outdatedOf, realTime, registersAsked, seeDeploy, stopClock, tabLog, verdictOf, workerOf,
} from './support.js';

// firefox and webkit scan this folder under their own `use` (serviceWorkers: 'block' from the config): this file allows them.
test.use({ serviceWorkers: 'allow' });

guard();

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

test('R0. the tag v1.3 as it is, on the same origin: its version.json, and the tombstone at /sw.js', { tag: '@timing' }, async ({ swServer }, testInfo) => {
  const origin = swServer.url;
  const read = async (file) => (await fetch(`${swServer.url}${file}`, { signal: AbortSignal.timeout(10_000) })).text();
  expect(await read('/sw.js'), 'before: this checkout serves its own worker').not.toBe(TOMBSTONE_JS);

  // A clone without the tag (a repository with none) fails with a sentence that names it.
  const bare = testInfo.outputPath('no-tag');
  fs.mkdirSync(bare);
  execFileSync('git', ['init', '--quiet'], { cwd: bare });
  await expect(writeRef(testInfo.outputPath('never'), 'cp2b', { cwd: bare })).rejects.toThrow('this clone needs the tag v1.3 (git fetch --tags)');

  const old = await writeRef(testInfo.outputPath('v13'), 'cp2b');
  await swServer.restart({ script: old.script });
  expect(swServer.url, 'the same origin').toBe(origin);
  expect(JSON.parse(await read('/version.json'))).toEqual({ version: '1.3.9', build: '97bfa05cfd375592' });
  expect(await read('/sw.js'), "v1.3 has no sw.js: its server's built-in tombstone, the one this checkout has").toBe(TOMBSTONE_JS);
});

const TASKS = Object.freeze([item('t_a', 'Alpha'), item('t_b', 'Bravo')]);

test('R4. the same build with a retired worker: Settings open, the tab stays, registers nothing and says it is ready; closing Settings reloads it once', { tag: ['@timing', '@smoke'] }, async ({ page, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  await countRegisters(context);
  await deploy(swServer, testInfo.outputPath('b0'));
  await page.clock.install();
  await seedList(page, TASKS);
  await openControlled(page);
  await storeIdle(page);
  const settings = await openSettingsDialog(page);
  const went = navigationsOf(page);

  await stopClock(page);
  await swServer.fault('tombstone', true);
  const asked = await bringTombstone(page);
  await expect.poll(() => outdatedOf(page), 'mp-retire was heard: nothing else marks the tab while its clock stands').toBe(true);
  await expect(settings.locator('.update-note')).toHaveText(UPDATE_WORDS.note);
  await expect.poll(async () => (await workerOf(page)).registered, 'the registration is gone').toBe(false);

  // The check says `same` still: that answer registers a worker in a page that has none (src/net/worker.js), but not in this one.
  await seeDeploy(page);
  expect(await verdictOf(page)).toBe('same');
  await realTime(asked, 15_000);
  expect(await registersAsked(page), 'the page registers nothing').toBe(0);
  expect((await workerOf(page)).registered, 'the retired registration stays gone').toBe(false);
  expect(went, 'past the 10 s of the tombstone: the page answered').toEqual([]);
  await expect(settings).toBeVisible();

  await page.clock.resume();
  await Promise.all([page.waitForEvent('load'), page.keyboard.press('Escape')]);
  expect(await waitBooted(page)).toBe('ready');
  expect(went.length, 'one reload').toBe(1);
  expect((await workerOf(page)).controlled, 'from the network').toBe(false);
  expect(await storedList(page)).toEqual(TASKS);
  expect(await page.evaluate(() => sessionStorage.getItem('mp.bootReload')), 'the app reloaded it, not the boot script').toBeNull();
});

// Between `location.reload()` and the new document the browser leaves the old page usable. The focus is on ⚙️, not on ＋ New: its press asks `S.dead` too, so
// it would not show that the focused button is left.
test('R8. from the reload on the page takes no input: Enter on the focused button, `N`, a click on ＋ New, on a card and on ⚙️ open nothing; then the new page', { tag: '@timing' }, async ({ page, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  await logTab(context);
  await deploy(swServer, testInfo.outputPath('b0'));
  await seedList(page, TASKS);
  await openControlled(page);
  await storeIdle(page);
  const button = page.getByRole('button', { name: 'Open settings', exact: true });
  const spots = [];
  for (const target of [page.locator('#new-button'), cardOfApp(page, 'Alpha').getByRole('heading'), button]) {
    const box = await target.boundingBox();
    spots.push([box.x + box.width / 2, box.y + box.height / 2]);
  }
  await button.focus();
  await expect(button).toBeFocused();
  expect(await tabLog(page), 'nothing yet').toEqual([]);

  // The new document waits until the old page has had its input.
  let asked;
  let release;
  const requested = new Promise((resolve) => { asked = resolve; });
  const held = new Promise((resolve) => { release = resolve; });
  await page.route((url) => url.pathname === REAL_URL, async (route) => {
    asked();
    await held;
    await route.continue();
  });
  const went = navigationsOf(page);
  const loaded = page.waitForEvent('load');
  await swServer.fault('tombstone', true);
  await bringTombstone(page);
  await requested;
  await page.keyboard.press('Enter');
  await page.keyboard.press('n');
  for (const [x, y] of spots) await page.mouse.click(x, y);
  release();
  await loaded;
  expect(await waitBooted(page)).toBe('ready');
  const log = await tabLog(page);
  expect(log.filter(([what]) => what === 'key' || what === 'press').map(([what, detail]) => what + detail), 'the old page got the input').toEqual(['keyEnter', 'keyn', 'press', 'press', 'press']);
  expect(log.filter(([what]) => what === 'dialog'), 'and opened nothing').toEqual([]);
  expect(went.length).toBe(1);
  await expect(page.locator('dialog')).toHaveCount(0);
  await page.keyboard.press('n');
  await expect(page.locator('dialog[open]'), 'the new page takes input').toHaveCount(1);
});
