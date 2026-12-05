// B19 (roadmap §10): a stale tab overwrites changes made in another tab. Classic keeps its list in memory and writes the
// whole list on render, on visibility changes, on unload and every 20 minutes, and it deletes files based on that
// list. Fixed in v1.1.2 (read-modify-write, no saves on render, focus, visibility or unload) and v1.1.3 (files).
//
// Every test has two pages in one context, which share localStorage and IndexedDB: A loads, B loads, A edits "Task alpha"
// and saves, and then B (which still holds the old list) does something that makes classic write.

import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readFiles, readLocal, seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';

guard(); // covers both pages: they are in the same context

const fixture = JSON.parse(fs.readFileSync(new URL('../../fixtures/v1-bug-b19.json', import.meta.url), 'utf8'));
const LOADED = { major: 1, minor: 0, ver: 1 }; // classic's VERSION, so no version notes open
const EDITED = 'Alpha edited in tab A';

const storedTasks = async (page) => JSON.parse((await readLocal(page, ['hw.tasks']))['hw.tasks']);
const storedTitles = async (page) => (await storedTasks(page)).map((t) => t.title);

/** Seed, then load classic in tab A (`page`) and in tab B (a new page of the same context); both hold the seeded list. */
async function twoTabs({ page, context }, data = {}, { clockInB = false } = {}) {
  const tasks = data.tasks ?? fixture.tasks;
  await seed(page, {
    local: { 'hw.tasks': tasks, noFirstVisit: 'true', lastLoadedVersion: LOADED },
    files: data.files ?? [],
  });
  await page.goto(CLASSIC_URL);
  const other = await context.newPage();
  if (clockInB) await other.clock.install(); // B's setInterval(periodicTasks, 20 min) then runs on a fake clock
  await other.goto(CLASSIC_URL);
  await expect(page.locator('#todoList .todo-item')).toHaveCount(tasks.length);
  await expect(other.locator('#todoList .todo-item')).toHaveCount(tasks.length);
  return { a: page, b: other };
}

/**
 * localStorage written by another tab's renderer reaches this tab's renderer a moment later. A read from tab A right after
 * tab B wrote can therefore still see the old value, which would let a test.fail() pass by accident (it did, once, in a
 * repeat run). Start listening in A before B acts; `settled(a)` then waits (up to 3 s) for the storage event of a write to
 * hw.tasks. Where B writes nothing or the same text (a fixed app), no event comes and the 3 s pass.
 */
async function listenForTasksWrite(a) {
  await a.evaluate(() => {
    window.__tasksWrites = 0;
    window.addEventListener('storage', (e) => {
      if (e.key === 'hw.tasks') window.__tasksWrites++;
    });
  });
}
async function settled(a) {
  await a.waitForFunction(() => window.__tasksWrites > 0, null, { timeout: 3000 }).catch(() => {});
}

/** In tab A: rename "Task alpha" through the edit dialog and wait until it is stored. */
async function editAlphaInA(a) {
  await a.locator('#todoList .todo-item', { hasText: 'Task alpha' }).locator('.edit-btn').click();
  await expect(a.locator('#itemDialog')).toBeVisible();
  await a.locator('#titleInput').fill(EDITED);
  // At 390 px the dialog's Save button is covered by the dialog itself for Playwright's pointer events (classic's layout
  // is not responsive), so the mobile project submits with a click event on the button; the same handler runs.
  if (test.info().project.name === 'mobile') await a.locator('#saveItemBtn').dispatchEvent('click');
  else await a.locator('#saveItemBtn').click();
  await expect(a.locator('#itemDialog')).toBeHidden();
  await expect.poll(() => storedTitles(a)).toContain(EDITED);
  await listenForTasksWrite(a);
}

test.describe("a stale tab writes its old list over the other tab's edit", () => {
  test.fail('B19: completing a task in a stale tab keeps the edit made in the other tab', async ({ page, context }) => {
    const { a, b } = await twoTabs({ page, context });
    await editAlphaInA(a);

    await b.locator('#todoList .todo-item', { hasText: 'Task beta' }).locator('.check').click(); // click, not check(): render() replaces the card
    await expect(b.locator('#completedList .todo-item')).toHaveCount(1);

    // Both changes belong in the stored list. Today it is B's whole list, so "Task alpha" is back.
    await settled(a);
    const tasks = await storedTasks(a);
    expect(tasks.find((t) => t.id === 't_b19beta').completed).toBe(true); // B's own change (holds today)
    expect(tasks.map((t) => t.title)).toContain(EDITED);
  });

  test.fail('B19: typing in the title filter of a stale tab (a render) keeps the edit made in the other tab', async ({ page, context }) => {
    const { a, b } = await twoTabs({ page, context });
    await editAlphaInA(a);

    // The filter box calls render(), and render() saves the list the tab holds.
    await b.locator('#searchInput').fill('task');
    await expect(b.locator('#todoList .todo-item')).toHaveCount(2);

    await settled(a);
    expect(await storedTitles(a)).toContain(EDITED);
  });

  test.fail('B19: a stale tab that is hidden keeps the edit made in the other tab', async ({ page, context }) => {
    const { a, b } = await twoTabs({ page, context });
    await editAlphaInA(a);

    // classic's visibilitychange handler saves when the document turns hidden.
    await b.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await settled(a);
    expect(await storedTitles(a)).toContain(EDITED);
  });

  test.fail('B19: a stale tab that is shown again keeps the edit made in the other tab', async ({ page, context }) => {
    const { a, b } = await twoTabs({ page, context });
    await editAlphaInA(a);

    // ...and calls render() (which saves) when it becomes visible again.
    await b.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await settled(a);
    expect(await storedTitles(a)).toContain(EDITED);
  });

  test.fail('B19: closing a stale tab (unload) keeps the edit made in the other tab', async ({ page, context }) => {
    const { a, b } = await twoTabs({ page, context });
    await editAlphaInA(a);

    await b.close({ runBeforeUnload: true }); // beforeunload saves the list the tab holds

    await settled(a);
    expect(await storedTitles(a)).toContain(EDITED);
  });

  test.fail('B19: the 20-minute tick of a stale tab keeps the edit made in the other tab', async ({ page, context }) => {
    const { a, b } = await twoTabs({ page, context }, {}, { clockInB: true });
    await editAlphaInA(a);

    await b.clock.fastForward('20:30'); // periodicTasks() calls render(), which saves

    await settled(a);
    expect(await storedTitles(a)).toContain(EDITED);
  });
});

test.fail('B19 (files): deleting a task in a stale tab does not delete a file that a task from the other tab still uses', async ({ page, context }) => {
  const { a, b } = await twoTabs({ page, context }, fixture.withFile);

  // Tab A duplicates the task: two stored tasks now share f_b19file1.
  await a.locator('#todoList .todo-item').locator('.duplicate-btn').click();
  await expect(a.locator('#todoList .todo-item')).toHaveCount(2);
  await expect.poll(async () => (await storedTasks(a)).length).toBe(2);

  // Tab B still holds one task. Deleting it looks like freeing the file, so classic deletes the file at once.
  b.once('dialog', (d) => d.accept());
  await b.locator('#todoList .todo-item').locator('.delete-btn').click();
  await expect(b.locator('#todoList .todo-item')).toHaveCount(0);

  // IndexedDB runs transactions in order, so this read sees the delete if there was one.
  const files = await readFiles(a);
  expect(files.map((f) => f.id)).toContain('f_b19file1');
});
