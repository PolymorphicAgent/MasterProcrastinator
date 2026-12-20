// The task dialog on tasks whose files never moved into storage (v1.3.7, item 14; roadmap section 4.4, B24): Edit on such a card opens the read-only `View task`
// with the reason, and no inline file's bytes are ever in the page. Real mode on /real.html, fixture `v1-classic-legacy-inline`, the file puts made to fail
// (`fakes(page, { putFail: 'files' })`) or held (`holdComplete: 'files'`). The three Chromium projects; WebKit cannot store the Blob that `pre2` needs, so its
// store is read-only and nothing here is reached.
//
// Mutation each test must fail on (shown once in a scratch copy, never committed; the progress Log names it):
//   TI1, TI2  the inline item opened editable (the dialog's title is `Edit task`; the store would refuse the write)

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { STORAGE_SPY } from '../classic/store-support.js';
import { fakes, heldCount, releaseHeld } from '../classic/inline-support.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { TASK_WORDS } from '../../../src/ui/task-model.js';
import { cardOfApp, noWebGL, openEdit, seedApp, storeIdle, taskDialog, waitBooted } from './support.js';
import { taskWrites } from './tabs-support.js';

test.beforeEach(async ({ context, browserName }) => {
  test.skip(browserName === 'webkit', "Playwright's WebKit cannot store a Blob in IndexedDB: the store is read-only there and nothing moves");
  await noWebGL(context);
});

guard();

const FIXTURE = 'v1-classic-legacy-inline';
const ICON_TITLE = 'Inline icon and two attachments';
/** Every inline body of the fixture, base64 (the PNG icon, note.txt, second.txt and only.txt). */
const BODIES = ['iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'aGVsbG8gaW5saW5l', 'c2Vjb25kIGlubGluZQ==', 'b25seSBvbmU='];

const rawList = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];

async function open(page, config) {
  await seedApp(page, FIXTURE);
  await fakes(page, config);
  await page.addInitScript(STORAGE_SPY);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
}

test('TI1. Edit on an inline task opens View task with the reason; no inline file\'s bytes are in the dialog; a forced Ctrl+Enter writes nothing', async ({ page }) => {
  await open(page, { putFail: 'files' });
  const seeded = await rawList(page);
  const dialog = await openEdit(page, ICON_TITLE);
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.viewTitle);
  await expect(dialog.locator('p.task-reason')).toHaveText(WORDS.inline);
  await expect(dialog).toHaveAccessibleDescription(WORDS.inline);
  // the inline entries are their names only, the inline icon is the placeholder
  await expect(dialog.locator('.task-files li')).toHaveCount(2);
  await expect(dialog.locator('.task-files a')).toHaveCount(0);
  await expect(dialog.locator('.task-files')).toContainText('note.txt');
  await expect(dialog.locator('img.task-icon')).toHaveAttribute('src', 'img/placeholder.png');
  await expect(dialog.locator('.task-icon-caption'), 'the placeholder is not the task\'s icon').toHaveText(TASK_WORDS.iconNotShown);

  // every attribute value and text node under the dialog: none holds a body or a data URL
  const seen = await dialog.evaluate((root) => {
    const out = [root.textContent];
    for (const el of [root, ...root.querySelectorAll('*')]) for (const a of el.attributes) out.push(`${a.name}=${a.value}`);
    return out;
  });
  expect(seen.length).toBeGreaterThan(10);
  for (const text of seen) {
    expect(text.includes('data:'), 'no data URL').toBe(false);
    for (const body of BODIES) expect(text.includes(body), 'no inline body').toBe(false);
  }

  // no key saves it: Ctrl+Enter from the title and as an event sent to the dialog itself
  await dialog.getByRole('textbox', { name: 'Title', exact: true }).focus();
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.keyboard.press('Enter');
  await dialog.evaluate((el) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true })));
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).first().click();
  await expect(dialog).toHaveCount(0);
  await storeIdle(page);
  expect(await taskWrites(page)).toEqual([]);
  expect(await rawList(page)).toBe(seeded);
});

test('TI2. while the files move, Edit says so; once they have moved a new Edit opens Edit task', async ({ page }) => {
  await open(page, { holdComplete: 'files' });
  await expect.poll(() => heldCount(page)).toBeGreaterThanOrEqual(1);
  await expect(cardOfApp(page, ICON_TITLE).first().locator('.inline-mark')).toHaveText(WORDS.moving);
  let dialog = await openEdit(page, ICON_TITLE);
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.viewTitle);
  await expect(dialog.locator('p.task-reason')).toHaveText(WORDS.movingReason);
  await dialog.getByRole('button', { name: 'Close', exact: true }).first().click();
  await expect(dialog).toHaveCount(0);

  await releaseHeld(page);
  await expect(cardOfApp(page, ICON_TITLE).first().locator('.inline-mark')).toHaveCount(0);
  dialog = await openEdit(page, ICON_TITLE);
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.editTitle);
  await expect(dialog.locator('p.task-reason')).toHaveCount(0);
  await expect(dialog.locator('.task-files a.attachment-pill')).toHaveCount(2);
  await expect(taskDialog(page)).toHaveCount(1);
});
