// B22 (roadmap §10): in classic, dragging a task while the title filter is on deletes every task the filter hides (the
// drop handler rebuilds the list from the visible cards), and a drop in a sorted view overwrites the manual order with
// the sorted one. Fixed in v1.1.2: drag is off while filtered or sorted, and a drop is a by-id move on the fresh list.
//
// What the two tests below pin: a real drag attempted in a filtered or a sorted view moves and deletes nothing. Drag is off in
// both views, so the attempt does nothing, and the tests would pass whether or not the by-id move works. The by-id move itself
// (a drop moves exactly one task, by id, on the fresh list) is pinned by rest-drag.spec.js, which also tests the disabling
// (the attributes, the handlers, cancelling).
//
// The assertions hold for either fix: "all tasks are still there" and "the tasks the drag did not touch keep their
// manual order", whether the drag is disabled or moves exactly one task.

import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal, seed } from '../../helpers/seed.js';
import { gotoClassic } from './ready.js';
import { classicVersion } from '../../helpers/classic-version.js';

guard();

const fixture = JSON.parse(fs.readFileSync(new URL('../../fixtures/v1-bug-b22.json', import.meta.url), 'utf8'));
const LOADED = classicVersion(); // classic's VERSION, so no version notes open
const MANUAL = ['t_b22a1', 't_b22b1', 't_b22a2', 't_b22b2'];

async function open(page) {
  await seed(page, { local: { 'hw.tasks': fixture.tasks, noFirstVisit: 'true', lastLoadedVersion: LOADED } });
  await gotoClassic(page);
  await expect(page.locator('#todoList .todo-item')).toHaveCount(4);
}

const storedIds = async (page) => JSON.parse((await readLocal(page, ['hw.tasks']))['hw.tasks']).map((t) => t.id);

/** Drag the card titled `from` by its handle onto the upper half of the card titled `onto` (HTML5 drag and drop). */
async function dragBefore(page, from, onto) {
  const handle = page.locator('#todoList .todo-item', { hasText: from }).locator('.drag-handle');
  const target = page.locator('#todoList .todo-item', { hasText: onto });
  await handle.dragTo(target, { force: true, targetPosition: { x: 40, y: 4 } }); // force: a fix may disable the drag through CSS; the test measures storage after the attempt
}

/** The ids in `order` that are in `subset`, in that order. */
const only = (order, subset) => order.filter((id) => subset.includes(id));

test('B22: dragging a task while the title filter is on keeps every task, and the order of the hidden ones', async ({ page }) => {
  await open(page);
  await page.locator('#searchInput').fill('alpha');
  await expect(page.locator('#todoList .todo-item')).toHaveCount(2); // Beta one and Beta two are hidden

  await dragBefore(page, 'Alpha two', 'Alpha one');
  await page.waitForTimeout(300); // the drop handler runs synchronously; this only lets a rebuild settle

  const ids = await storedIds(page);
  expect([...ids].sort()).toEqual([...MANUAL].sort()); // before v1.1.2 the two hidden tasks were gone
  expect(only(ids, ['t_b22b1', 't_b22b2'])).toEqual(['t_b22b1', 't_b22b2']);
});

test('B22: a drop in a sorted view does not overwrite the manual order', async ({ page }) => {
  await open(page);
  await page.locator('#sortSelect').selectOption('dueAsc');
  // Sorted by due date: Beta two, Alpha two, Alpha one, Beta one.
  await expect(page.locator('#todoList .todo-item .title')).toHaveText(['Beta two', 'Alpha two', 'Alpha one', 'Beta one']);

  await dragBefore(page, 'Beta one', 'Beta two'); // Beta one to the top of the sorted view
  await page.waitForTimeout(300);

  const ids = await storedIds(page);
  expect([...ids].sort()).toEqual([...MANUAL].sort()); // nothing lost (holds today)
  // The tasks that were not dragged keep their manual order. Before v1.1.2 the sorted order became the stored one.
  expect(only(ids, ['t_b22a1', 't_b22a2', 't_b22b2'])).toEqual(['t_b22a1', 't_b22a2', 't_b22b2']);
});
