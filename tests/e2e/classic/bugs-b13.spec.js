// B13 (roadmap §10): Duplicate copies `createdAt`. Fixed in v1.1.2 (a duplicate gets a fresh id, createdAt and
// updatedAt, §4.3), so this test turns green then.

import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal, seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { classicVersion } from '../../helpers/classic-version.js';

guard();

const fixture = JSON.parse(fs.readFileSync(new URL('../../fixtures/v1-bug-b13.json', import.meta.url), 'utf8'));
const LOADED = classicVersion(); // classic's VERSION, so no version notes open

test.fail('B13: a duplicate gets its own createdAt, not the original\'s', async ({ page }) => {
  await seed(page, { local: { 'hw.tasks': fixture.tasks, noFirstVisit: 'true', lastLoadedVersion: LOADED } });
  await page.goto(CLASSIC_URL);
  await expect(page.locator('#todoList .todo-item')).toHaveCount(1);

  const before = await page.evaluate(() => Date.now());
  await page.locator('#todoList .todo-item', { hasText: 'Original task' }).locator('.duplicate-btn').click();
  await expect(page.locator('#todoList .todo-item')).toHaveCount(2);

  const tasks = JSON.parse((await readLocal(page, ['hw.tasks']))['hw.tasks']);
  expect(tasks).toHaveLength(2);
  const original = tasks.find((t) => t.id === 't_b13orig1');
  const copy = tasks.find((t) => t.id !== 't_b13orig1');

  // Not part of the bug (these hold today), so the failure below is about createdAt alone.
  expect(copy.title).toBe('Original task (copy)');
  expect(copy.id).not.toBe(original.id);
  expect(original.createdAt).toBe(1700000000000);

  // The bug: the copy carries the original's createdAt. A duplicate is a new task, created just now.
  expect(copy.createdAt).not.toBe(original.createdAt);
  expect(copy.createdAt).toBeGreaterThanOrEqual(before);
});
