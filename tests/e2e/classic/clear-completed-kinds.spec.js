// v1.1.3, item 5 (roadmap §4.6 and §4.12, frozen): classic's Clear completed removes only completed items whose `kind` is absent or
// 'task'. An item with kind 'event' (completed or not: a v2 dismissed event is completed), a kind that a later version adds (here
// 'note'), and kind null stay, and are never counted. The removed items' files are queued in mp.pendingDeletes (§4.8), not deleted.
// (The inline items that Clear completed skips and counts are in inline-readonly.spec.js.)
//
// Project choice: desktop, tablet and mobile run everything.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { fixture } from './files-support.js';
import { cardOf, storedTasks } from './store-support.js';
import { fileIds, pastTheDay, queuedIds } from './queue-support.js';
import { bootWith, dialogsOf } from './inline-support.js';

guard();

test('Clear completed removes only completed items of kind absent or task; events, notes and kind null stay, and only the removed items\' files are queued', async ({ page }) => {
  const fx = fixture('v1-classic-events.json');
  await bootWith(page, fx.local['hw.tasks'], { files: fx.files, clock: true });
  const seen = dialogsOf(page, true);
  await page.locator('#clearCompletedBtn').click();
  await expect.poll(async () => (await storedTasks(page)).length).toBe(5);
  expect(seen.map((d) => [d.type, d.message])).toEqual([['confirm', 'Clear all completed tasks?']]); // no alert: nothing was skipped for inline data

  const stored = await storedTasks(page);
  expect(stored.map((t) => t.id)).toEqual(['t_ev_event_done', 't_ev_event_open', 't_ev_note', 't_ev_null', 't_ev_open']);
  // the survivors are exactly as they were
  for (const t of stored) expect(t).toEqual(fx.local['hw.tasks'].find((x) => x.id === t.id));
  await expect(cardOf(page, 'Event, completed')).toBeVisible();
  await expect(cardOf(page, 'Done, no kind')).toHaveCount(0);

  // the removed items' files are queued (24 h ahead), the survivors' are not, and nothing was deleted yet
  expect((await queuedIds(page)).sort()).toEqual(['f_evdoneatt', 'f_evdoneico']);
  expect((await fileIds(page)).sort()).toEqual(['f_evdoneatt', 'f_evdoneico', 'f_eveventatt']);

  // a day later the queued files go, the event's stays
  await pastTheDay(page);
  await expect.poll(() => fileIds(page)).toEqual(['f_eveventatt']);
});

test('a list with only events and notes completed: Clear completed changes nothing', async ({ page }) => {
  const fx = fixture('v1-classic-events.json');
  const keep = fx.local['hw.tasks'].filter((t) => ['t_ev_event_done', 't_ev_event_open', 't_ev_note', 't_ev_null'].includes(t.id));
  await bootWith(page, keep, { files: fx.files });
  const raw = await page.evaluate(() => localStorage.getItem('hw.tasks'));
  const seen = dialogsOf(page, true);
  await page.locator('#clearCompletedBtn').click();
  await expect.poll(() => seen.length).toBe(1);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => localStorage.getItem('hw.tasks'))).toBe(raw);
  expect(seen).toHaveLength(1); // the confirm only: no alert, nothing counted
  await expect(page.locator('.todo-item')).toHaveCount(4);
});
