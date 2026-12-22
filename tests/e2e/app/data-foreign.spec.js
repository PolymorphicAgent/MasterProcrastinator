// The old-tab question and the one-click restore beside classic 1.0 (v1.3.8, items 14 and 20; roadmap section 4.4; owner decision D30): when a tab of the old
// version replaces the list and the new app cannot save a safety copy first, the page holds the other tab's list unadopted and asks, in a dialog that cannot be
// dismissed, to Put back the tasks it showed, Keep the other tab's list, or Export them; when the copy could be saved the page adopts the list and a notice
// offers a one-click Restore. Real mode at `/` beside classic 1.0 (`openLive1`, /__dev/ref/live1.0/; it has no seal), without WebGL, the console guard with no
// allowance. Desktop project only: classic 1.0 runs in Chromium (list-tabs.spec.js LT7 and store.spec.js say why).
//
// The recipe is LT7's: v2 writes once (the page then holds a list of its own), the safety copies are made to fail (`putFail: 'backups'`, set after that write so
// the first load's own backups passed), classic 1.0 edits a task and saves. `store.resync()` is the page-shown check for a `storage` event that does not arrive.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   F1  the question dismissible (a cross, or Esc closes it); its first focus not the title; Export closing it; Put back not writing the earlier list
//   F2  Keep writing the seal before `hw.tasksSealBroken` (D30's order); Keep not adopting the other list
//   F3  the question not closing when another tab answers; a write by the page that did not answer
//   F4  the notice's Restore not putting the list back, or without its Undo toast; the notice staying after the restore

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal } from '../../helpers/seed.js';
import { REAL_URL } from '../../helpers/urls.js';
import { STORAGE_SPY, openLive1, spyLog } from '../classic/store-support.js';
import { fakes, setFake } from '../classic/inline-support.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { DATA_WORDS } from '../../../src/ui/data-model.js';
import { cardOfApp, downloadOf, noWebGL, seedList, storedList, waitBooted } from './support.js';
import { openA, taskWrites } from './tabs-support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

test.beforeEach(async ({ browserName }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop' || browserName !== 'chromium', 'classic 1.0 runs in Chromium only, in the desktop project (list-tabs.spec.js LT7 and store.spec.js say why)');
});

guard();

const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });
const LIST = () => [item('t_a', 'Alpha'), item('t_b', 'Bravo')];
const EDITED = 'edited by classic 1.0';

const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const undoButton = (page) => page.locator('.toast').getByRole('button', { name: 'Undo', exact: true });
const chkOf = (page, title) => cardOfApp(page, title).first().getByRole('checkbox', { name: WORDS.markComplete(title), exact: true });
const question = (page) => page.locator('dialog.mp-foreign');
const rawList = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];
const pending = (page) => page.evaluate(async () => (await (await import('/src/main.js')).boot).store.state().pendingForeign !== null);
const hasForeignNotice = (page) => page.evaluate(async () => (await (await import('/src/main.js')).boot).store.state().notices.some((n) => n.kind === 'foreign'));
const resync = (page) => page.evaluate(async () => (await (await import('/src/main.js')).boot).store.resync());

/** Classic 1.0 boots on what v2 stored, edits the first task's title and saves it: the list now differs and its seal does not match. */
async function oldTabEdits(context) {
  const old = await openLive1(context);
  await old.evaluate(() => document.querySelector('.todo-item .edit-btn').click());
  await expect(old.locator('#itemDialog')).toBeVisible();
  await old.locator('#titleInput').fill(EDITED);
  await old.evaluate(() => document.getElementById('saveItemBtn').click());
  await expect(old.locator('#itemDialog')).toBeHidden();
  await expect.poll(async () => (await rawList(old)) ?? '').toContain(EDITED);
  return old;
}

/** Wait until `page` knows of the old tab's write (a `storage` event, or after 3 s the page-shown check). */
async function noticedBy(page, predicate) {
  const heard = await expect.poll(() => predicate(page), { timeout: 3000 }).toBe(true).then(() => true, () => false);
  if (!heard) await resync(page);
  await expect.poll(() => predicate(page)).toBe(true);
}

/**
 * Seed `LIST()`, open tab A, complete the first task (so A holds a list of its own and the list on screen is not the seed), then make the copies of safety fail.
 * Resolves the list A shows.
 */
async function openWithOwnList(page, { backups }) {
  await seedList(page, LIST());
  await fakes(page, {});
  await page.addInitScript(STORAGE_SPY);
  await openA(page);
  // Changes on purpose in v1.4.1: a checked-off card is held in Active for 0.6 s; the check-off here only sets the page's own list up, so the hold is
  // switched off (reduced motion moves the card at once)
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await chkOf(page, 'Alpha').click();
  await expect(toastOf(page)).toContainText('Undo');
  await expect.poll(async () => (JSON.parse(await rawList(page)))[0].completed).toBe(true);
  if (!backups) await setFake(page, { putFail: 'backups' });
  return JSON.parse(await rawList(page));
}

test('F1. the question can not be dismissed, has the focus on its title, Export downloads and leaves it open, Put back stores the list the page showed', async ({ page, context }) => {
  const shown = await openWithOwnList(page, { backups: false });
  const old = await oldTabEdits(context);
  await noticedBy(page, pending);
  const ask = question(page);
  await expect(ask).toBeVisible();
  await expect(ask.getByRole('heading', { name: 'An older tab replaced your tasks', exact: true })).toBeFocused();
  await expect(ask).toContainText('Another tab running an older version just replaced your tasks, and no safety copy could be saved (storage is full). Put back the tasks shown here, or keep the other tab\'s list?');
  await expect(ask.getByRole('button')).toHaveText(['Put back the tasks shown here', "Keep the other tab's list", 'Export them']);
  // no cross; Esc twice keeps it; a click on the backdrop keeps it
  await expect(ask.getByRole('button', { name: 'Close', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(ask).toBeVisible();
  await expect(ask.getByRole('heading', { name: 'An older tab replaced your tasks', exact: true })).toBeFocused();
  // the page shows its own list still, and the stored one is the other tab's
  await expect(cardOfApp(page, 'Bravo').first()).toBeVisible();
  await expect(cardOfApp(page, EDITED)).toHaveCount(0); // (Alpha is done: it is in the collapsed section, under the title it had)
  expect(await rawList(page)).toContain(EDITED);

  // Export: the list the page shows (its own), the question stays
  const got = await downloadOf(page, () => ask.getByRole('button', { name: 'Export them', exact: true }).click());
  expect(got.name).toMatch(/^todo-list-\d{4}-\d{2}-\d{2}\.json$/);
  expect(JSON.parse(got.text).tasks.map((t) => t.title), 'the shown list, not the other tab\'s').toEqual(shown.map((t) => t.title));
  expect(got.text).not.toContain(EDITED);
  await expect(ask).toBeVisible();

  // Put back: the list the page showed is stored again, the question closes
  await ask.getByRole('button', { name: 'Put back the tasks shown here', exact: true }).click();
  await expect(ask).toHaveCount(0);
  expect(await rawList(page)).toBe(JSON.stringify(shown));
  expect((await storedList(page)).some((t) => t.title === EDITED)).toBe(false);
  expect(await pending(page)).toBe(false);
  // the page writes again: the checkbox works
  await chkOf(page, 'Bravo').click();
  await expect.poll(async () => (await storedList(page)).find((t) => t.id === 't_b').completed).toBe(true);
  await old.close();
});

test('F2. Keep adopts the other tab\'s list; the marker is written before the seal (D30) and the question closes', async ({ page, context }) => {
  await openWithOwnList(page, { backups: false });
  await oldTabEdits(context);
  await noticedBy(page, pending);
  const ask = question(page);
  await expect(ask).toBeVisible();
  const writesBefore = (await spyLog(page)).length;
  await ask.getByRole('button', { name: "Keep the other tab's list", exact: true }).click();
  await expect(ask).toHaveCount(0);
  const keys = (await spyLog(page)).slice(writesBefore).filter((w) => w.op === 'setItem').map((w) => w.key);
  const marker = keys.indexOf('hw.tasksSealBroken');
  const seal = keys.indexOf('hw.tasksSeal');
  expect(marker, 'the marker was written').toBeGreaterThanOrEqual(0);
  expect(seal, 'the list was sealed').toBeGreaterThanOrEqual(0);
  expect(marker, 'the marker comes before the seal').toBeLessThan(seal);
  expect(keys.includes('hw.tasks'), 'Keep does not rewrite the list').toBe(false);
  const stored = await readLocal(page, ['hw.tasks', 'hw.tasksSeal', 'hw.tasksSealBroken']);
  expect(stored['hw.tasks']).toContain(EDITED);
  expect(stored['hw.tasksSealBroken']).toMatch(/^\d+$/);
  await expect(cardOfApp(page, EDITED).first()).toBeVisible(); // the other tab's list is the page's now
  expect(await pending(page)).toBe(false);
});

/** Tab A (the page) and tab B, both of the new app and both unable to save a copy, then classic 1.0's write: both ask. Resolves B. */
async function twoAsk(page, context) {
  await openWithOwnList(page, { backups: false });
  const b = await context.newPage();
  await fakes(b, { putFail: 'backups' });
  await b.addInitScript(STORAGE_SPY);
  await b.goto(REAL_URL);
  expect(await waitBooted(b)).toBe('ready');
  await expect(cardOfApp(b, 'Bravo').first()).toBeVisible();
  await oldTabEdits(context);
  await noticedBy(page, pending);
  await noticedBy(b, pending);
  await expect(question(page)).toBeVisible();
  await expect(question(b)).toBeVisible();
  return b;
}

const writesOf = async (page, from) => (await spyLog(page)).slice(from).filter((w) => w.op === 'setItem' || w.op === 'removeItem').map((w) => w.key);

test('F3. a second tab of the new app puts back: the first tab\'s question closes by itself and writes nothing', async ({ page, context }) => {
  const b = await twoAsk(page, context);
  const aWrites = (await spyLog(page)).length;
  await question(b).getByRole('button', { name: 'Put back the tasks shown here', exact: true }).click();
  await expect(question(b)).toHaveCount(0);
  // A hears the sealed list and closes its question without a write of its own
  const closed = await expect.poll(async () => (await question(page).count()), { timeout: 3000 }).toBe(0).then(() => true, () => false);
  if (!closed) await resync(page); // no `storage` event in 3 s: the page-shown check
  await expect(question(page)).toHaveCount(0);
  await expect.poll(() => pending(page)).toBe(false);
  expect(await writesOf(page, aWrites), 'A wrote no key').toEqual([]);
  expect(await rawList(page), 'the list B put back').not.toContain(EDITED);
});

// Pinned as it is: B's Keep writes the marker `hw.tasksSealBroken` (D30), and a list written beside a changed marker does not resolve another page's question
// (the store's `isSuspect`), so A's question stays until A answers it too. A's own Keep then writes nothing of the list.
test('F3b. a second tab of the new app keeps the other list: the first tab\'s question stays until it is answered, and its Keep rewrites no list', async ({ page, context }) => {
  const b = await twoAsk(page, context);
  await question(b).getByRole('button', { name: "Keep the other tab's list", exact: true }).click();
  await expect(question(b)).toHaveCount(0);
  await expect.poll(async () => (await readLocal(page, ['hw.tasksSealBroken']))['hw.tasksSealBroken'] ?? null).not.toBeNull();
  await resync(page);
  await expect(question(page), 'the marker B wrote keeps A\'s question open').toBeVisible();
  const aWrites = (await spyLog(page)).length;
  await question(page).getByRole('button', { name: "Keep the other tab's list", exact: true }).click();
  await expect(question(page)).toHaveCount(0);
  expect(await writesOf(page, aWrites)).not.toContain('hw.tasks');
  await expect(cardOfApp(page, EDITED).first()).toBeVisible();
});

test('F4. when the copy was saved: the notice offers Restore, which puts the earlier list back with an Undo', async ({ page, context }) => {
  const shown = await openWithOwnList(page, { backups: true });
  await oldTabEdits(context);
  await noticedBy(page, hasForeignNotice);
  expect(await pending(page), 'the copy was saved, so nothing is asked').toBe(false);
  await expect(question(page)).toHaveCount(0);
  const notice = page.locator('#notices [data-notice^="foreign:"]');
  await expect(notice.locator('.notice-text')).toHaveText('An older tab replaced your tasks. The list shown before is saved as a backup.');
  await expect(notice.getByRole('button')).toHaveText(['Restore', 'Dismiss']);
  await expect(cardOfApp(page, EDITED).first()).toBeVisible(); // the page adopted the other list
  expect(await rawList(page)).toContain(EDITED);

  await notice.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(toastOf(page)).toContainText(DATA_WORDS.putBackDone);
  await expect.poll(() => rawList(page)).toBe(JSON.stringify(shown));
  await expect(notice).toHaveCount(0);
  await expect(cardOfApp(page, EDITED)).toHaveCount(0);
  // Undo gives the other tab's list back
  await undoButton(page).click();
  await expect(toastOf(page)).toHaveText(DATA_WORDS.undone);
  await expect.poll(async () => (await rawList(page)) ?? '').toContain(EDITED);
});
