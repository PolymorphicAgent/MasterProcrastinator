// B19 (roadmap §10): a stale tab overwrites changes made in another tab. Before v1.1.2 classic kept its list in memory and
// wrote the whole list on render, on visibility changes, on unload and every 20 minutes, and it deleted files based on
// that list. Fixed in v1.1.2 (every write is a read-modify-write through the commit of js/store.js; nothing writes on
// render, focus, visibility or unload) and v1.1.3 (files: deferred deletion).
//
// Every test has two pages in one context, which share localStorage and IndexedDB: A loads, B loads, A edits "Task alpha"
// and saves, and then B does something that used to make classic write its old list.
//
// B is held stale on purpose (brief, "Keeping a tab stale on purpose"): an init script in B stops `storage` events in the
// capture phase, so once classic adopts another tab's list (item 3) B's in-memory list would still be the old one while its
// localStorage holds A's write. Before B acts, the test waits in B, with no swallowed timeout, until B's localStorage holds
// A's edit. Results are read where the write happened: in B, or in a fresh page of the same origin after B was closed.

import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readFiles, readLocal, seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { classicVersion } from '../../helpers/classic-version.js';
import { tap } from './mobile-click.js';
import { waitForLoaded } from './ready.js';
import { noWebGL } from './store-support.js';

guard(); // covers both pages: they are in the same context

const fixture = JSON.parse(fs.readFileSync(new URL('../../fixtures/v1-bug-b19.json', import.meta.url), 'utf8'));
const LOADED = classicVersion(); // classic's VERSION, so no version notes open
const EDITED = 'Alpha edited in tab A';

const storedTasks = async (page) => JSON.parse((await readLocal(page, ['hw.tasks']))['hw.tasks']);
const storedTitles = async (page) => (await storedTasks(page)).map((t) => t.title);

/**
 * Seed, then load classic in tab A (`page`) and in tab B (a new page of the same context); both hold the seeded list. B
 * ignores `storage` events (stale on purpose), and has a fake clock when the test needs the 20-minute tick.
 */
async function twoTabs({ page, context }, data = {}, { clockInB = false } = {}) {
  const tasks = data.tasks ?? fixture.tasks;
  await noWebGL(page); // the spec is about storage; two pages of software WebGL make it slow under load (store-support.js)
  await seed(page, {
    local: { 'hw.tasks': tasks, noFirstVisit: 'true', lastLoadedVersion: LOADED },
    files: data.files ?? [],
  });
  await page.goto(CLASSIC_URL);
  const other = await context.newPage();
  await noWebGL(other);
  await other.addInitScript(() => window.addEventListener('storage', (e) => e.stopImmediatePropagation(), true));
  if (clockInB) await other.clock.install(); // B's setInterval(periodicTasks, 20 min) then runs on a fake clock
  await other.goto(CLASSIC_URL);
  await waitForLoaded(page);
  await waitForLoaded(other);
  await expect(page.locator('#todoList .todo-item')).toHaveCount(tasks.length);
  await expect(other.locator('#todoList .todo-item')).toHaveCount(tasks.length);
  return { a: page, b: other };
}

/** Wait in `b`, with no swallowed timeout, until its localStorage holds `text` in hw.tasks. */
const untilStored = (b, text) => b.waitForFunction((t) => (localStorage.getItem('hw.tasks') || '').includes(t), text);

/** In tab A: rename "Task alpha" through the edit dialog, and wait until it is stored and B's localStorage holds it too. */
async function editAlphaInA(a, b) {
  await tap(a.locator('#todoList .todo-item', { hasText: 'Task alpha' }).locator('.edit-btn'));
  await expect(a.locator('#itemDialog')).toBeVisible();
  await a.locator('#titleInput').fill(EDITED);
  await tap(a.locator('#saveItemBtn')); // a click event on the mobile project (B26), see mobile-click.js
  await expect(a.locator('#itemDialog')).toBeHidden();
  await expect.poll(() => storedTitles(a)).toContain(EDITED);
  await untilStored(b, EDITED);
  // B is stale: it still shows the old title
  await expect(b.locator('#todoList .todo-item .title').first()).toHaveText('Task alpha');
}

test.describe("a stale tab does not write its old list over the other tab's edit", () => {
  test('B19: completing a task in a stale tab keeps the edit made in the other tab', async ({ page, context }) => {
    const { a, b } = await twoTabs({ page, context });
    await editAlphaInA(a, b);

    await tap(b.locator('#todoList .todo-item', { hasText: 'Task beta' }).locator('.check'));
    await expect(b.locator('#completedList .todo-item')).toHaveCount(1);

    // Both changes belong in the stored list: B's own, and A's edit that B never saw.
    const tasks = await storedTasks(b);
    expect(tasks.find((t) => t.id === 't_b19beta').completed).toBe(true);
    expect(tasks.map((t) => t.title)).toContain(EDITED);
    expect(tasks).toHaveLength(2);
  });

  test('B19: typing in the title filter of a stale tab (a render) keeps the edit made in the other tab', async ({ page, context }) => {
    const { a, b } = await twoTabs({ page, context });
    await editAlphaInA(a, b);

    // The filter box calls render(), which used to save the list the tab holds.
    await b.locator('#searchInput').fill('task');
    await expect(b.locator('#todoList .todo-item')).toHaveCount(2);

    expect(await storedTitles(b)).toContain(EDITED);
  });

  test('B19: a stale tab that is hidden keeps the edit made in the other tab', async ({ page, context }) => {
    const { a, b } = await twoTabs({ page, context });
    await editAlphaInA(a, b);

    // classic's visibilitychange handler used to save when the document turned hidden.
    await b.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(await storedTitles(b)).toContain(EDITED);
  });

  test('B19: a stale tab that is shown again keeps the edit made in the other tab', async ({ page, context }) => {
    const { a, b } = await twoTabs({ page, context });
    await editAlphaInA(a, b);

    // ...and it called render() (which saved) when it became visible again.
    await b.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(await storedTitles(b)).toContain(EDITED);
  });

  test('B19: closing a stale tab (unload) keeps the edit made in the other tab', async ({ page, context }) => {
    const { a, b } = await twoTabs({ page, context });
    await editAlphaInA(a, b);

    await b.close({ runBeforeUnload: true }); // beforeunload used to save the list the tab holds

    // read in a fresh page of the same origin, after the close (a write by the closing page has landed by now)
    const reader = await context.newPage();
    await noWebGL(reader);
    await reader.goto(CLASSIC_URL);
    expect(await storedTitles(reader)).toContain(EDITED);
  });

  test('B19: the 20-minute tick of a stale tab keeps the edit made in the other tab', async ({ page, context }) => {
    const { a, b } = await twoTabs({ page, context }, {}, { clockInB: true });
    await editAlphaInA(a, b);

    await b.clock.fastForward('20:30'); // periodicTasks() calls render(), which used to save

    expect(await storedTitles(b)).toContain(EDITED);
  });
});

test('B19 (files): deleting a task in a stale tab does not delete a file that a task from the other tab still uses', async ({ page, context }) => {
  const { a, b } = await twoTabs({ page, context }, fixture.withFile);

  // Tab A duplicates the task: two stored tasks now share f_b19file1.
  await tap(a.locator('#todoList .todo-item').locator('.duplicate-btn'));
  await expect(a.locator('#todoList .todo-item')).toHaveCount(2);
  await expect.poll(async () => (await storedTasks(a)).length).toBe(2);
  // B is held stale: it still shows one card, while its localStorage holds A's two tasks.
  await b.waitForFunction(() => JSON.parse(localStorage.getItem('hw.tasks')).length === 2);
  await expect(b.locator('#todoList .todo-item')).toHaveCount(1);

  // Tab B deletes the one task it knows. Before, that looked like freeing the file, so classic deleted the file at once.
  // Now the delete is a patch on the fresh list, and B's list becomes the written list: A's duplicate shows up in B.
  b.once('dialog', (d) => d.accept());
  await tap(b.locator('#todoList .todo-item').locator('.delete-btn'));
  await expect(b.locator('#todoList .todo-item')).toHaveCount(1); // the duplicate from A, adopted from the written list
  await expect(b.locator('#todoList .todo-item .title')).toHaveText('Task with a file (copy)');

  // IndexedDB runs transactions in order, so this read sees the delete if there was one.
  const files = await readFiles(a);
  expect(files.map((f) => f.id)).toContain('f_b19file1');
  expect((await storedTasks(b)).map((t) => t.title)).toEqual(['Task with a file (copy)']);
});
