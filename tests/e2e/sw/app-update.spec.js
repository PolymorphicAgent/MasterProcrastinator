// A deploy, seen by open tabs (v1.7.1, the brief's item 5), in Chromium on a server of the test's own. The sites are stamped copies (tests/helpers/deploy.js);
// `seeDeploy` (support.js) is how a tab hears of one. Every test carries @timing (the second pass, one worker).
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   V1   `heard()` without `update()`; a plain reload in a served tab; the dialog rule left out; `onTaken` not called

import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '../../helpers/swserver.js';
import { guard } from '../../helpers/guard.js';
import { deploy } from '../../helpers/deploy.js';
import { REAL_URL } from '../../helpers/urls.js';
import { UPDATE_WORDS } from '../../../src/ui/update-prompt.js';
import { noWebGL, seedList, taskDialog, waitBooted } from '../app/support.js';
import {
  buildOf, countUpdates, item, navigationsOf, openControlled, openReady, seeDeploy, updatesAsked, waitWaiting, workerOf,
} from './support.js';

test.use({ serviceWorkers: 'allow' });
guard();

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
  await countUpdates(context);
});

/** The edit that makes another build. */
const edited = (root) => fs.appendFileSync(path.join(root, 'src', 'core', 'bus.js'), '// another build\n');

const prompt = (page) => page.locator('#update-prompt');
const reloadButton = (page) => prompt(page).getByRole('button', { name: UPDATE_WORDS.reload, exact: true });

test('V1. Reload in one tab brings the new build to every tab, each when it is safe: a tab with typed text in a dialog reloads when that closes', { tag: '@timing' }, async ({ page: A, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  const old = await deploy(swServer, testInfo.outputPath('b0'));
  await A.clock.install();
  await seedList(A, [item('t_a', 'Alpha')]);
  await openControlled(A);
  const B = await context.newPage();
  await openReady(B, REAL_URL);
  expect((await workerOf(B)).controlled).toBe(true);
  for (const page of [A, B]) expect(await buildOf(page)).toBe(old.build);
  const wentA = navigationsOf(A);
  const wentB = navigationsOf(B);

  await B.keyboard.press('n');
  const dialog = taskDialog(B);
  const title = dialog.getByRole('textbox', { name: 'Title', exact: true });
  await title.fill('typed before the update');

  const next = await deploy(swServer, testInfo.outputPath('b1'), { change: edited });
  expect(next.build).not.toBe(old.build);
  await seeDeploy(A);
  await expect.poll(() => updatesAsked(A), 'the app itself asked for it').toBe(1);
  await waitWaiting(A);
  await expect(prompt(A).locator('.update-text')).toHaveText(UPDATE_WORDS.available);
  await expect(prompt(B).locator('.update-text'), 'B heard of it from the waiting worker').toHaveText(UPDATE_WORDS.available);
  expect([wentA, wentB]).toEqual([[], []]);

  await Promise.all([A.waitForEvent('load'), reloadButton(A).click()]);
  expect(await waitBooted(A)).toBe('ready');
  expect(await buildOf(A), 'A runs the new build').toBe(next.build);
  expect(await workerOf(A)).toMatchObject({ controlled: true, waiting: null, active: 'activated', caches: [`mp-${next.version}-${next.build}`] });

  await expect(dialog.locator('.update-note')).toHaveText(UPDATE_WORDS.note);
  await expect(title).toHaveValue('typed before the update');
  expect(await buildOf(B), 'B is still the page it was').toBe(old.build);
  expect(wentB).toEqual([]);
  await Promise.all([B.waitForEvent('load'), B.keyboard.press('Escape')]);
  expect(await waitBooted(B)).toBe('ready');
  expect(await buildOf(B)).toBe(next.build);
  await expect(prompt(B)).toBeEmpty();
  expect(wentA, 'each reloaded once').toHaveLength(1);
  expect(wentB).toHaveLength(1);
});
