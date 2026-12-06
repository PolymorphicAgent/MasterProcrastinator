// B20 (roadmap §10): a failed save (browser storage full) is silently ignored. saveLocal() catches the exception and
// only logs it, so the user keeps working on a list that is not being stored. Fixed in v1.1.2: classic shows
// "Couldn't save: browser storage is full. Export your tasks now." (an alert).

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { classicVersion } from '../../helpers/classic-version.js';

// Today the failure only reaches console.error('saveLocal failed', err); that line is the "silent" part of the bug.
guard({ allow: [{ match: /saveLocal failed/, reason: 'B20: classic only logs a failed save' }] });

const LOADED = classicVersion(); // classic's VERSION, so no version notes open
const task = { id: 't_b20one', title: 'Save me', due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1700000000000 };

test.fail('B20: when storage is full the user is told that the change was not saved', async ({ page }) => {
  const dialogs = [];
  page.on('dialog', async (d) => {
    dialogs.push(d.message());
    await d.accept();
  });

  await seed(page, { local: { 'hw.tasks': [task], noFirstVisit: 'true', lastLoadedVersion: LOADED } });
  await page.goto(CLASSIC_URL);
  await expect(page.locator('#todoList .todo-item')).toHaveCount(1);
  expect(dialogs).toEqual([]); // nothing was wrong while storage worked

  // Storage is full from now on: every write throws QuotaExceededError, as a full origin does.
  await page.evaluate(() => {
    Storage.prototype.setItem = function () {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    };
  });

  // A normal change: complete the task (render() then calls saveLocal()).
  await page.locator('#todoList .todo-item .check').click();
  await expect(page.locator('#completedList .todo-item')).toHaveCount(1); // the page itself carries on

  // The user must hear about it. Today there is no alert (and no other message).
  await expect.poll(() => dialogs.some((m) => /couldn.?t save/i.test(m)), { timeout: 3000 }).toBe(true);
});
