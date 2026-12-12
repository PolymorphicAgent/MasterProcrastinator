// B13 (roadmap §10): Duplicate copies `createdAt`. Fixed in v1.1.2 (§4.3, brief item 8 and B13): a duplicate keeps its
// " (copy)" title suffix and `completed: false`, gets a fresh id, `createdAt = updatedAt = now` and `completedAt: null`, and
// every other field (v2's `kind`, `reminders`, unknown fields) is copied as it is. These are plain tests since the fix.

import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal, seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { classicVersion } from '../../helpers/classic-version.js';
import { waitForLoaded } from './ready.js';

guard();

const fixture = JSON.parse(fs.readFileSync(new URL('../../fixtures/v1-bug-b13.json', import.meta.url), 'utf8'));
const LOADED = classicVersion(); // classic's VERSION, so no version notes open

async function open(page, tasks) {
  await seed(page, { local: { 'hw.tasks': tasks, noFirstVisit: 'true', lastLoadedVersion: LOADED } });
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
}

const stored = async (page) => JSON.parse((await readLocal(page, ['hw.tasks']))['hw.tasks']);

test('B13: a duplicate gets its own createdAt and updatedAt (equal, now), a fresh id and completedAt null', async ({ page }) => {
  await open(page, fixture.tasks);
  await expect(page.locator('#todoList .todo-item')).toHaveCount(1);

  const before = await page.evaluate(() => Date.now());
  await page.locator('#todoList .todo-item', { hasText: 'Original task' }).locator('.duplicate-btn').click();
  await expect(page.locator('#todoList .todo-item')).toHaveCount(2);
  const after = await page.evaluate(() => Date.now());

  const tasks = await stored(page);
  expect(tasks).toHaveLength(2);
  const original = tasks.find((t) => t.id === 't_b13orig1');
  const copy = tasks.find((t) => t.id !== 't_b13orig1');

  expect(copy.title).toBe('Original task (copy)'); // today's suffix stays (pinned in tasks-crud)
  expect(copy.completed).toBe(false);
  expect(copy.id).toMatch(/^t_[a-z0-9]+$/);
  expect(original).toEqual(fixture.tasks[0]); // the original is untouched: no stamp, no new field
  expect(JSON.stringify(tasks[0])).toBe(JSON.stringify(fixture.tasks[0])); // and it is still written as it was

  expect(copy.createdAt).not.toBe(original.createdAt); // the bug: the copy carried the original's createdAt
  expect(copy.createdAt).toBeGreaterThanOrEqual(before);
  expect(copy.createdAt).toBeLessThanOrEqual(after);
  expect(copy.updatedAt).toBe(copy.createdAt);
  expect(copy.completedAt).toBeNull();
  // every other field as the original has it
  const { id: _a, title: _b, createdAt: _c, updatedAt: _d, completedAt: _e, ...copyRest } = copy;
  const { id: _f, title: _g, createdAt: _h, ...origRest } = original;
  expect(copyRest).toEqual(origRest);
});

test('B13: a duplicate of a completed task is active, with no completedAt; v2 fields and unknown fields are copied as they are', async ({ page }) => {
  const done = {
    ...fixture.tasks[0], id: 't_b13done', title: 'Done one', completed: true, completedAt: 1700000500000, updatedAt: 1700000600000,
    kind: 'event', reminders: [10, 60], dueTime: '09:30', importedFrom: 't_elsewhere', nested: { a: [1, 2] }, unknownField: 'kept',
  };
  await open(page, [done]);
  await page.locator('#completedList .todo-item', { hasText: 'Done one' }).locator('.duplicate-btn').click();
  await expect(page.locator('#todoList .todo-item')).toHaveCount(1);

  const tasks = await stored(page);
  const copy = tasks.find((t) => t.id !== 't_b13done');
  expect(tasks.find((t) => t.id === 't_b13done')).toEqual(done); // the original is untouched
  expect(copy.completed).toBe(false);
  expect(copy.completedAt).toBeNull();
  expect(copy.createdAt).toBe(copy.updatedAt);
  expect(copy.createdAt).toBeGreaterThan(done.updatedAt);
  expect(copy).toMatchObject({ kind: 'event', reminders: [10, 60], dueTime: '09:30', importedFrom: 't_elsewhere', nested: { a: [1, 2] }, unknownField: 'kept' });
});
