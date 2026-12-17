// Classic at two paths (v1.3.0, brief item 13). From this version the origin serves classic 1.1 twice, at / and at /v1/ (the
// snapshot of tests/unit/v1-snapshot.test.js), over one storage: localStorage and IndexedDB `masterProcrastinator` are the
// origin's, so the snapshot needs no data of its own and two tabs, one at each path, behave as two classic 1.1 tabs.
//
// This spec is not a characterized one (it names both URLs on purpose; tests/unit/characterization-set.test.js does not list it).
//
//   1  classic at /v1/ is self-contained: with the version notes and About shown, every same-origin request of the page is made
//      under /v1/ (the root classic's files are never fetched from it), and the files that make it work are among them.
//      Runs in every engine (@smoke); the rest only in desktop, tablet and mobile.
//   2  two tabs, one at / and one at /v1/, share one list: a task added in one shows in the other without a reload, a completion
//      goes back, no Put back question is asked in either and the stored seal matches the stored list.
//   3  the version notes show once across both paths: they were shown at /v1/ and recorded, so the page at / asks for nothing.
//   4  a file stored by the page at / shows on the page at /v1/ (an icon: a blob: URL that decodes).
//
// Tests 2 to 4 need two classic paths. At the switch-over CLASSIC_URL becomes '/v1/': their first line fails then, and they are
// rewritten (the new app at / beside classic at /v1/) or retired.

import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import { guard } from '../../helpers/guard.js';
import { classicVersion } from '../../helpers/classic-version.js';
import { V1_DIR, classicPathIn } from '../../helpers/paths.js';
import { sealOf, sealedLocal } from '../../helpers/seal.js';
import { readLocal, seed } from '../../helpers/seed.js';
import { CLASSIC_URL, V1_URL } from '../../helpers/urls.js';
import { addTask, boot as bootWithFiles, card, png } from './files-support.js';
import { notesHeading, notesPath } from './version-notes-support.js';
import {
  VERSION_1_0, cardOf, countQuestions, openClassic, questionsAsked, seedSealed, storedRaw, task, waitForLoaded,
} from './store-support.js';

guard();

const TWO_PATHS = 'two classic paths: the switch-over rewrites this test';
const dialog = (page) => page.locator('#readmeModal');
const OLD_USER = () => ({ noFirstVisit: 'true', lastLoadedVersion: JSON.stringify(VERSION_1_0) });

test('classic at /v1/ is self-contained: the notes, About and every file come from /v1/', { tag: '@smoke' }, async ({ page, baseURL }) => {
  const ABOUT_H1 = /^# (.+)$/m.exec(fs.readFileSync(classicPathIn(V1_DIR, 'ABOUT.md'), 'utf8'))[1].trim();
  // A known user of classic 1.0 with one task that has no icon (so img/placeholder.png is what its card loads); no files.
  await seed(page, { local: { ...OLD_USER(), ...sealedLocal([task('t_c1one', 'One')]) } });

  // The recorder comes after seed() returns: the seed page's own requests are made before it exists, so nothing is excepted.
  const origin = new URL(baseURL).origin;
  const paths = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if ((url.protocol === 'http:' || url.protocol === 'https:') && url.origin === origin) paths.push(url.pathname);
  });

  await page.goto(V1_URL);
  await waitForLoaded(page);
  await expect(dialog(page)).toBeVisible(); // the notes of the upgrade from 1.0
  await expect(page.locator('#readmeDialogTitle')).toHaveText(notesPath());
  await expect(page.locator('#readmeContent h1')).toHaveText(notesHeading());
  await page.locator('#closeReadmeBtn').click();
  await expect(dialog(page)).toBeHidden();
  await page.locator('#settingsBtn').click();
  await expect(page.locator('#settingsModal')).toBeVisible();
  await page.locator('#settingsInfo').click();
  await expect(dialog(page)).toBeVisible();
  await expect(page.locator('#readmeDialogTitle')).toHaveText('ℹ️ About');
  await expect(page.locator('#readmeContent h1')).toHaveText(ABOUT_H1);
  await expect(page.locator('.todo-item .icon')).toHaveAttribute('src', /placeholder\.png$/);

  expect(paths.length, 'the recorder saw the page load').toBeGreaterThan(10);
  expect(paths.filter((p) => !p.startsWith('/v1/')), 'a same-origin request outside /v1/').toEqual([]);
  for (const wanted of ['js/app.js', 'css/styles.css', 'vendor/fonts/2026-12-05/fonts.css', 'version-readmes/1.1.md', 'ABOUT.md', 'img/placeholder.png']) {
    expect(paths, `/v1/${wanted} was requested`).toContain(`/v1/${wanted}`);
  }
});

test('two tabs, one at / and one at /v1/, share one list; neither asks to put anything back', async ({ page, context }) => {
  expect(CLASSIC_URL, TWO_PATHS).not.toBe(V1_URL);
  // The origin's storage is the context's: seeding on the test's own page seeds both tabs (openClassic doesn't seed).
  await seedSealed(page, [task('t_c2one', 'Alpha')]);
  const a = await openClassic(context, { base: CLASSIC_URL });
  const b = await openClassic(context, { base: V1_URL });
  expect(new URL(a.url()).pathname).toBe('/');
  expect(new URL(b.url()).pathname).toBe('/v1/');
  await countQuestions(a);
  await countQuestions(b);
  await expect(a.locator('#todoList .todo-item .title')).toHaveText(['Alpha']);
  await expect(b.locator('#todoList .todo-item .title')).toHaveText(['Alpha']);

  // B (/v1/) adds a task through New Task; A (/) shows it without a reload (the storage events of a 1.1 pair)
  await addTask(b, { title: 'Bravo' });
  await expect(a.locator('#todoList .todo-item .title')).toHaveText(['Bravo', 'Alpha']); // a new task goes first

  // A completes it; B shows it completed
  await cardOf(a, 'Bravo').locator('.check').click();
  await expect(a.locator('#completedList .todo-item .title')).toHaveText(['Bravo']);
  await expect(b.locator('#completedList .todo-item .title')).toHaveText(['Bravo']);
  await expect(b.locator('#todoList .todo-item .title')).toHaveText(['Alpha']);

  expect(await questionsAsked(a), 'the tab at / asked to put back').toBe(0);
  expect(await questionsAsked(b), 'the tab at /v1/ asked to put back').toBe(0);
  const list = await storedRaw(a);
  expect(JSON.parse(list).map((t) => [t.title, t.completed]).sort()).toEqual([['Alpha', false], ['Bravo', true]]);
  expect(await storedRaw(a, 'hw.tasksSeal'), 'the stored seal matches the stored list').toBe(sealOf(list));
});

test('the version notes show once across both paths', async ({ page, context }) => {
  expect(CLASSIC_URL, TWO_PATHS).not.toBe(V1_URL);
  await seed(page, { local: OLD_USER() });
  const notesRequests = [];
  page.on('request', (r) => { const p = new URL(r.url()).pathname; if (p.includes('version-readmes/')) notesRequests.push(p); });
  await page.goto(V1_URL);
  await waitForLoaded(page);
  await expect(dialog(page)).toBeVisible();
  await expect(page.locator('#readmeDialogTitle')).toHaveText(notesPath());
  expect(notesRequests).toEqual(['/v1/version-readmes/1.1.md']);
  await page.locator('#closeReadmeBtn').click();
  await expect(dialog(page)).toBeHidden();
  const recorded = JSON.stringify(classicVersion()); // what onPageLoad writes: JSON.stringify(VERSION), not '1.1'
  expect((await readLocal(page, ['lastLoadedVersion'])).lastLoadedVersion).toBe(recorded);

  // The page at /: its onPageLoad decides in the same synchronous step that prints `currentVersion:`, so that line is the fixed
  // point after which a started notes request would exist; one evaluate round trip then lets its event arrive.
  const root = await context.newPage();
  const rootRequests = [];
  root.on('request', (r) => { const p = new URL(r.url()).pathname; if (p.includes('version-readmes/')) rootRequests.push(p); });
  const decided = new Promise((resolve) => root.on('console', (m) => { if (m.text().startsWith('currentVersion:')) resolve(); }));
  await root.goto(CLASSIC_URL);
  await waitForLoaded(root);
  await decided;
  await root.evaluate(() => 0);
  expect(rootRequests, 'the page at / asked for the notes').toEqual([]);
  expect(await dialog(root).evaluate((d) => d.open)).toBe(false);
  expect((await readLocal(root, ['lastLoadedVersion'])).lastLoadedVersion).toBe(recorded);
});

test('a file stored by the page at / shows on the page at /v1/', async ({ page, context }) => {
  expect(CLASSIC_URL, TWO_PATHS).not.toBe(V1_URL);
  await bootWithFiles(page, { base: CLASSIC_URL });
  await addTask(page, { title: 'With icon', icon: { name: 'red.png', mimeType: 'image/png', buffer: png(8, 8, [220, 38, 38]) } });
  await expect(card(page, 'With icon').locator('.icon')).toHaveAttribute('src', /^blob:/);

  const v1 = await context.newPage();
  await v1.goto(V1_URL);
  await waitForLoaded(v1);
  const icon = card(v1, 'With icon').locator('.icon');
  await expect(icon).toHaveAttribute('src', /^blob:/);
  await expect.poll(() => icon.evaluate((i) => i.naturalWidth), { message: 'the icon decodes' }).toBeGreaterThan(0);
});
