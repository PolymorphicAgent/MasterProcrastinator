// Due times, reminder lead times and the date lines beside classic 1.1 (v1.4.1, the brief's DT1 to DT8; roadmap sections 4.2, 4.3, 4.5 and 4.6): classic shows a task with a
// `dueTime` and `reminders` as an ordinary dated card, and edits, completes, date-clears and duplicates it without touching what it does not know (`dueTime`, `reminders`, unknown
// fields); the new app takes classic's writes from the `storage` event (`completed Dec 19` from classic's `completedAt`, `No date` for a task whose date classic cleared, the copy's
// bell); its own save, its Undo and its hold of a checked-off card leave the seal intact and never overwrite what classic did meanwhile; and the two export formats carry both fields in
// both directions. Two pages of one context: tab A is the app at `REAL_URL`, tab B is classic 1.1 at `CLASSIC_URL` (`openClassic`, without WebGL). Real mode; the three Chromium
// projects (the specs of the rig are not `@smoke`).
//
// **The clock is the context's**: `context.clock.setFixedTime(2026-12-19 10:00)` in LOCAL time (`DATES_NOW`) before tab A opens, so a label's "Today", classic's "due today" and a
// stamp classic writes (`completedAt`, `createdAt`) read the same in every run; the fixture's own `t0` is never used (the config pins no time zone). DT8c installs the clock and pauses it (the
// context's, so classic's too; its timers run only when the test moves them: the hold's 0.6 s, classic's 250 ms).
//
// The fixture is `v2-task-dates` (tests/fixtures/v2-task-dates.json; dates-list.spec.js has the table of what it shows at that moment): 20 items, ids `t_td_*`, titles below.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   DT1  the dialog sending every field (A's title edit writes the stored `[1440, 60, 60]` sorted)
//   DT2  the completed line read from the due date, not from `completedAt` (the task due Dec 16 shows `completed Dec 16`)
//   DT3  a time shown without a date (the label of the undated task keeps `2:00 PM`)
//   DT4  the bell dropped from the copy's model
//   DT5  `created` left out of `sameModel` (a setting change draws nothing) or the line shown with the setting off
//   DT6  an Undo that writes the whole item (classic's title is overwritten)
//   DT7  the passed rule off (A says `due today` for the 08:30 task); an import that drops `reminders`
//   DT8  an export that rewrites `reminders` sorted; an Undo that writes an item that is gone; a hold that outlives its deleted item and a timer that touches the gone card

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal } from '../../helpers/seed.js';
import { sealOf } from '../../helpers/seal.js';
import { countQuestions } from '../classic/store-support.js';
import { answerDialogs } from '../classic/tasks-support.js';
import { exportJson } from '../classic/files-support.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { TASK_WORDS } from '../../../src/ui/task-model.js';
import {
  DATES_FIXTURE, DATES_NOW, cardTitles, completedSummary, createdLines, downloadOf, noWebGL, openData, openEdit, seedApp, seedList, storedList, storedSettings, storeIdle, taskDialog,
  toggleCreatedItem,
} from './support.js';
import {
  STORAGE_SPY, classicCard, classicEdit, classicTitles, freshContext, openA, openClassic, setChecked, storedItem, taskWrites, addClassicTask,
} from './tabs-support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NOW = DATES_NOW;

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A's card by its title, in any section (a closed accordion's cards are in the DOM, not in the accessibility tree). */
const aCard = (page, title) => page.locator('#list .card').filter({ has: page.locator('.title', { hasText: new RegExp(`^${escapeRegExp(title)}$`) }) }).first();
const dueOf = (page, title) => aCard(page, title).locator('.due');
const bellOf = (page, title) => aCard(page, title).locator('.rembell');
const bellCount = (page, title) => bellOf(page, title).locator('[aria-hidden="true"]');
const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const undoButton = (page) => page.locator('.toast').getByRole('button', { name: 'Undo', exact: true });
const rawList = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];
const titlesAre = (page, section, expected) => expect.poll(() => cardTitles(page, section), { message: `the ${section} cards` }).toEqual(expected);
const without = (obj, ...keys) => Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k)));
/** Every key of `after` but `skip`: its JSON text is the one of `before`, and no key was added or removed. */
function expectKept(after, before, skip, message) {
  expect(Object.keys(without(after, ...skip)), `${message}: the keys`).toEqual(Object.keys(without(before, ...skip)));
  for (const key of Object.keys(without(before, ...skip))) expect(JSON.stringify(after[key]), `${message}: ${key}`).toBe(JSON.stringify(before[key]));
}

/** The fields of A's task dialog that these tests use. */
const fieldsOf = (dialog) => ({
  title: dialog.getByRole('textbox', { name: 'Title', exact: true }),
  due: dialog.getByLabel('Due date', { exact: true }),
  time: dialog.getByLabel('Due time', { exact: true }),
  save: dialog.getByRole('button', { name: 'Save', exact: true }),
  hour1: dialog.getByRole('checkbox', { name: '1 hour before', exact: true }),
  day1: dialog.getByRole('checkbox', { name: '1 day before', exact: true }),
  amount: dialog.getByLabel('Custom amount', { exact: true }),
  add: dialog.getByRole('button', { name: TASK_WORDS.addLead, exact: true }),
});

/** Seed the fixture (the seen keys, `local` over it), pin the context's clock, and open tab A (the Storage spy on) and classic (tab B). Resolves `{ b, list }`. */
async function openBoth(page, context, { local = {} } = {}) {
  const { list } = await seedApp(page, DATES_FIXTURE, { local });
  await page.addInitScript(STORAGE_SPY);
  await context.clock.setFixedTime(NOW);
  await openA(page);
  await storeIdle(page);
  const b = await openClassic(context);
  await expect(b.locator('.todo-item')).toHaveCount(list.length);
  return { b, list };
}

// ---------- DT1: classic edits the title of a task with a time, lead times and an unknown field ----------

test('DT1. classic edits the title of a task with dueTime, reminders and x_future: everything else is kept byte for byte and A redraws; A\'s own title edit keeps an unsorted stored list', async ({ page, context }) => {
  const { b } = await openBoth(page, context);
  const timed = await storedItem(page, 't_td_today_1400');
  const gift = await storedItem(page, 't_td_rem_unsorted');
  expect(timed).toMatchObject({ dueTime: '14:00', reminders: [60, 1440], x_future: { keep: [1, 2, 3] } });
  expect(gift.reminders, 'seeded unsorted').toEqual([1440, 60, 60]);

  await classicEdit(b, 'Problem set 7', { title: 'Problem set 7 (classic)' });
  await classicEdit(b, 'Gift wrapping', { title: 'Gift wrapping (classic)' });
  const afterTimed = await storedItem(page, 't_td_today_1400');
  const afterGift = await storedItem(page, 't_td_rem_unsorted');
  expect(afterTimed.title).toBe('Problem set 7 (classic)');
  expect(afterGift.title).toBe('Gift wrapping (classic)');
  expectKept(afterTimed, timed, ['title', 'updatedAt'], 'the timed task after classic\'s edit');
  expect(JSON.stringify(afterTimed.x_future), 'the hostile x_future is kept as data (markup strings, bidi, method-named keys)').toBe(JSON.stringify(timed.x_future));
  expect(JSON.stringify(timed.x_future)).toContain('onerror=');
  expectKept(afterGift, gift, ['title', 'updatedAt'], 'the unsorted list after classic\'s edit');
  expect(afterTimed.updatedAt, 'a content change stamps updatedAt').toBeGreaterThanOrEqual(timed.updatedAt);

  // A redraws from the storage event: the new title, the label with its time, the bell of the cleaned list
  await expect(dueOf(page, 'Problem set 7 (classic)')).toHaveText('Today 2:00 PM • due today');
  await expect(bellCount(page, 'Problem set 7 (classic)')).toHaveText('🔔 2');
  expect(await page.evaluate(() => window.__xfuture), 'nothing of x_future ran in A').toBeUndefined();
  expect(await page.evaluate(() => document.documentElement.outerHTML.includes('__xfuture')), 'none of x_future is in A\'s page').toBe(false);
  await expect(bellCount(page, 'Gift wrapping (classic)')).toHaveText('🔔 2');
  await expect(bellOf(page, 'Gift wrapping (classic)').locator('.rembell-text')).toHaveText('Reminders: 1 hour before, 1 day before');

  // A edits the same title through its dialog: changed fields only, so the stored `[1440, 60, 60]` is not sorted into `[60, 1440]`
  const dialog = await openEdit(page, 'Gift wrapping (classic)');
  const f = fieldsOf(dialog);
  await expect(f.hour1).toBeChecked();
  await expect(f.day1).toBeChecked();
  await f.title.fill('Gift wrapping (A)');
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  const afterA = await storedItem(page, 't_td_rem_unsorted');
  expect(afterA.title).toBe('Gift wrapping (A)');
  expect(JSON.stringify(afterA.reminders), 'the stored list is as it was').toBe('[1440,60,60]');
  expectKept(afterA, gift, ['title', 'updatedAt'], 'the unsorted list after A\'s edit');
  await expect(classicCard(b, 'Gift wrapping (A)')).toBeVisible();
  expect(await classicTitles(b)).toContain('Gift wrapping (A)');
});

// ---------- DT2: classic completes and un-completes a timed task ----------

test('DT2. classic completes a timed task: A shows "completed Dec 19" from classic\'s completedAt; un-completing removes the line; a missing completedAt reads "(date unknown)" and nothing is written', async ({ page, context }) => {
  const { b } = await openBoth(page, context);
  const id = 't_td_today_1400';

  await setChecked(classicCard(b, 'Problem set 7').locator('.check'), true);
  await expect.poll(async () => (await storedItem(page, id)).completed).toBe(true);
  expect((await storedItem(page, id)).completedAt, 'classic stamps its own clock').toBe(NOW.getTime());
  await expect(aCard(page, 'Problem set 7').locator('.metaline .completed')).toHaveText('completed Dec 19');
  await expect(dueOf(page, 'Problem set 7')).toHaveText('Dec 19, 2026 2:00 PM'); // a completed task: the date and the time, no relative text
  await expect(bellOf(page, 'Problem set 7'), 'a completed task has no bell').toHaveCount(0);
  await titlesAre(page, 'completed', ['Problem set 7', 'Submit FAFSA', 'Old completed task', 'Last year form', 'Finished with a bell']);

  // a task due on another day: the completed line is the day classic completed it (Dec 19), never the due date (Dec 16)
  await setChecked(classicCard(b, 'Library book return').locator('.check'), true);
  await expect(aCard(page, 'Library book return').locator('.metaline .completed')).toHaveText('completed Dec 19');
  await expect(dueOf(page, 'Library book return')).toHaveText('Dec 16, 2026 5:00 PM');
  await setChecked(classicCard(b, 'Library book return').locator('.check'), false);
  await expect(aCard(page, 'Library book return').locator('.metaline .completed')).toHaveCount(0);

  await setChecked(classicCard(b, 'Problem set 7').locator('.check'), false);
  await expect.poll(async () => (await storedItem(page, id)).completed).toBe(false);
  expect((await storedItem(page, id)).completedAt, 'classic writes null on un-complete').toBeNull();
  await expect(aCard(page, 'Problem set 7').locator('.metaline .completed')).toHaveCount(0);
  await expect(dueOf(page, 'Problem set 7')).toHaveText('Today 2:00 PM • due today');
  await expect(bellCount(page, 'Problem set 7'), 'the bell is back').toHaveText('🔔 2');
  await titlesAre(page, 'completed', ['Submit FAFSA', 'Old completed task', 'Last year form', 'Finished with a bell']);

  // the fixture's completed task with no completedAt: the date is unknown, and A neither guesses nor stamps one
  await expect(aCard(page, 'Old completed task').locator('.metaline .completed')).toHaveText('completed (date unknown)');
  expect((await storedItem(page, 't_td_done_nostamp')).completedAt).toBeNull();
  expect(await taskWrites(page), 'A wrote nothing').toEqual([]);
});

// ---------- DT3: classic clears the date of a timed task ----------

test('DT3. classic clears the date of a timed task: A shows "No date" with no time and no bell, dueTime and reminders stay stored; a date set in A shows the time and the bell again', async ({ page, context }) => {
  const { b } = await openBoth(page, context);
  const id = 't_td_today_1400';
  const seeded = await storedItem(page, id);

  await classicEdit(b, 'Problem set 7', { due: '' });
  await expect.poll(async () => (await storedItem(page, id)).due).toBe('');
  const cleared = await storedItem(page, id);
  expect(cleared.dueTime, 'classic leaves the time').toBe('14:00');
  expect(cleared.reminders, 'and the lead times').toEqual([60, 1440]);
  await expect(dueOf(page, 'Problem set 7')).toHaveText('No date');
  await expect(bellOf(page, 'Problem set 7'), 'lead times of an undated task cannot fire: no bell').toHaveCount(0);
  await expect(classicCard(b, 'Problem set 7').locator('.due'), 'classic shows no text for an undated task').toHaveText('');
  expect(await taskWrites(page), 'A wrote nothing').toEqual([]);

  // a date set in A: the stored time is the dialog's value, so the label and the bell come back, and the save changes the date alone
  const dialog = await openEdit(page, 'Problem set 7');
  const f = fieldsOf(dialog);
  await expect(f.due).toHaveValue('');
  await expect(f.time).toHaveValue('14:00');
  await f.due.fill('2026-12-21');
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  const back = await storedItem(page, id);
  expect(back).toMatchObject({ due: '2026-12-21', dueTime: '14:00', reminders: [60, 1440] });
  expectKept(back, cleared, ['due', 'updatedAt'], 'only the date changed');
  await expect(dueOf(page, 'Problem set 7')).toHaveText('Dec 21, 2026 2:00 PM • due in 2 days');
  await expect(bellCount(page, 'Problem set 7')).toHaveText('🔔 2');
  await expect(classicCard(b, 'Problem set 7').locator('.due')).toHaveText('Dec 21, 2026 • in 2 days');
});

// ---------- DT4: classic duplicates a task with lead times ----------

test('DT4. classic duplicates the timed task: A shows the copy with its time and "🔔 2"', async ({ page, context }) => {
  const { b, list } = await openBoth(page, context);
  const original = await storedItem(page, 't_td_today_1400');

  await classicCard(b, 'Problem set 7').locator('.duplicate-btn').click();
  await expect(b.locator('.todo-item')).toHaveCount(list.length + 1);
  const copy = (await storedList(page)).find((t) => t.title === 'Problem set 7 (copy)');
  expect(copy, 'the copy is stored').toBeTruthy();
  expect(copy.id).not.toBe(original.id);
  expect(copy).toMatchObject({ dueTime: '14:00', reminders: [60, 1440], x_future: original.x_future, completed: false, completedAt: null });
  expect(copy.createdAt, 'the copy has its own createdAt').toBe(NOW.getTime());

  await expect(dueOf(page, 'Problem set 7 (copy)')).toHaveText('Today 2:00 PM • due today');
  await expect(bellCount(page, 'Problem set 7 (copy)')).toHaveText('🔔 2');
  await expect(bellOf(page, 'Problem set 7 (copy)').locator('.rembell-text')).toHaveText('Reminders: 1 hour before, 1 day before');
  await expect(bellCount(page, 'Problem set 7'), 'the original is as it was').toHaveText('🔔 2');
  expect(await taskWrites(page), 'A wrote nothing').toEqual([]);
});

// ---------- DT5: a task classic creates, and "Show date created" ----------

test('DT5. a task classic creates has no created line until "Show date created" is on; then it shows "created Dec 19" and the setting is the only write', async ({ page, context }) => {
  const { b, list } = await openBoth(page, context);
  await addClassicTask(b, { title: 'Made in classic' });
  await expect(aCard(page, 'Made in classic')).toBeVisible();
  const made = (await storedList(page)).find((t) => t.title === 'Made in classic');
  expect(made.createdAt, 'classic stamps its own clock').toBe(NOW.getTime());
  await expect(createdLines(page), 'the setting is off: no created line').toHaveCount(0);
  await storeIdle(page);

  await toggleCreatedItem(page);
  await expect(aCard(page, 'Made in classic').locator('.metaline .created')).toHaveText('created Dec 19');
  await expect(createdLines(page)).toHaveCount(list.length + 1);
  await expect(aCard(page, 'Untracked task').locator('.metaline .created'), 'no createdAt: unknown, never a guess').toHaveText('created (date unknown)');
  await expect(aCard(page, 'Old created task').locator('.metaline .created'), 'another year: the year shows').toHaveText('created Oct 5, 2025');
  expect(await storedSettings(page)).toEqual({ showCreated: true });
  expect(await taskWrites(page), 'the list is not written by the setting').toEqual([]);
  // classic does not read the setting, and its list is the one it had
  await expect(b.locator('.todo-item')).toHaveCount(list.length + 1);
  expect(await classicTitles(b)).toContain('Made in classic');
});

// ---------- DT6: A saves a time and lead times, classic edits the title, A's Undo ----------

test('DT6. A saves a time and lead times, classic edits the title, A\'s Undo restores only the two fields: the title stays and classic never asks to put back', async ({ page, context }) => {
  const { b } = await openBoth(page, context);
  const id = 't_td_today_untimed';
  const seeded = await storedItem(page, id);
  expect(seeded.dueTime).toBeUndefined();
  expect(seeded.reminders).toBeUndefined();
  await countQuestions(b);

  const dialog = await openEdit(page, 'Lab notebook');
  const f = fieldsOf(dialog);
  await f.time.fill('16:45');
  await f.hour1.check();
  await f.amount.fill('30');
  await f.add.click();
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toHaveText(`${WORDS.saved('Lab notebook')}Undo`);
  const saved = await storedItem(page, id);
  expect(saved).toMatchObject({ dueTime: '16:45', reminders: [30, 60] });
  expect(Object.keys(without(saved, 'dueTime', 'reminders', 'updatedAt')), 'no other field moved').toEqual(Object.keys(without(seeded, 'updatedAt')));
  await toastOf(page).hover(); // the pointer rests on the toast: its timer is paused while classic works
  await expect(dueOf(page, 'Lab notebook')).toHaveText('Today 4:45 PM • due today');
  await expect(bellCount(page, 'Lab notebook')).toHaveText('🔔 2');

  await classicEdit(b, 'Lab notebook', { title: 'Lab notebook (classic)' });
  await expect(aCard(page, 'Lab notebook (classic)')).toBeVisible();
  await expect(toastOf(page), 'the toast and its Undo are still there').toHaveText(`${WORDS.saved('Lab notebook')}Undo`);
  const renamed = await storedItem(page, id);
  expect(renamed).toMatchObject({ title: 'Lab notebook (classic)', dueTime: '16:45', reminders: [30, 60] });

  await undoButton(page).click();
  await expect(dueOf(page, 'Lab notebook (classic)')).toHaveText('Today • due today');
  const back = await storedItem(page, id);
  expect(back.title, 'classic\'s title is kept').toBe('Lab notebook (classic)');
  expect('dueTime' in back, 'the key the save added is removed').toBe(false);
  expect('reminders' in back, 'the key the save added is removed').toBe(false);
  expect(without(back, 'updatedAt'), 'every other field is as classic left it').toEqual(without(renamed, 'dueTime', 'reminders', 'updatedAt'));
  await expect(bellOf(page, 'Lab notebook (classic)')).toHaveCount(0);

  // classic asked nothing: the seal is of the exact text, no marker, the Put back dialog never opened
  await expect(b.locator('#putBackDialog')).toBeHidden();
  expect(await b.evaluate(() => window.__questions), 'classic never asked to put its list back').toBe(0);
  expect((await readLocal(page, ['hw.tasksSeal']))['hw.tasksSeal']).toBe(sealOf(await rawList(page)));
  expect((await readLocal(page, ['hw.tasksSealBroken']))['hw.tasksSealBroken'] ?? null, 'no seal marker').toBeNull();
  await expect(classicCard(b, 'Lab notebook (classic)')).toBeVisible();
});

// ---------- DT7: the passed rule is A's alone; classic's export imported by A ----------

/** Pick `text` as a file in the Data tab's import (Settings is opened when it is not) and resolve the import dialog. */
async function pickImport(page, text) {
  const panel = (await page.getByRole('dialog', { name: 'Settings', exact: true }).count()) === 0 ? await openData(page, 'import') : page.getByRole('dialog', { name: 'Settings', exact: true });
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), panel.getByRole('button', { name: 'Import a file…', exact: true }).click()]);
  await chooser.setFiles({ name: 'todo-list.json', mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') });
  const dlg = page.locator('dialog.mp-import');
  await expect(dlg).toBeVisible();
  return dlg;
}

test('DT7. classic says "due today" for the passed timed task where A says "overdue" (pinned); classic\'s v1 export imported by A in a fresh context keeps dueTime and reminders', async ({ page, context, browser }, testInfo) => {
  const { b, list } = await openBoth(page, context);
  // 08:30 has passed at 10:00: A is overdue from the minute, classic reads dates only
  await expect(dueOf(page, 'Morning quiz')).toHaveText('Today 8:30 AM • overdue');
  await expect(classicCard(b, 'Morning quiz').locator('.due')).toHaveText('Dec 19, 2026 • due today');
  await expect(dueOf(page, 'Problem set 7')).toHaveText('Today 2:00 PM • due today');
  await expect(classicCard(b, 'Problem set 7').locator('.due')).toHaveText('Dec 19, 2026 • due today');
  // classic shows no time and no bell anywhere
  await expect(b.locator('.todo-item .due', { hasText: /\d:\d\d [AP]M/ })).toHaveCount(0);

  const exported = await exportJson(b);
  expect(exported.json.version).toBe(1);
  expect(exported.json.tasks).toHaveLength(list.length);
  const fileOf = (id) => exported.json.tasks.find((t) => t.id === id);
  expect(fileOf('t_td_today_1400')).toMatchObject({ dueTime: '14:00', reminders: [60, 1440], x_future: { keep: [1, 2, 3], nested: { a: null } } });
  expect(JSON.stringify(fileOf('t_td_rem_unsorted').reminders), 'classic exports what it holds').toBe('[1440,60,60]');
  expect(fileOf('t_td_bad_time').dueTime).toBe('9:30');

  const second = await freshContext(browser, testInfo, NOW);
  try {
    const one = await second.context.newPage();
    await seedList(one, []);
    await openA(one);
    await expect(one.locator('#app')).toHaveAttribute('data-count', '0');
    const dlg = await pickImport(one, exported.text);
    await dlg.getByRole('button', { name: 'Merge', exact: true }).click();
    await expect(dlg).toHaveCount(0);
    await expect(toastOf(one)).toContainText(`Imported: ${list.length} new.`);
    const imported = await storedList(one);
    expect(imported).toHaveLength(list.length);
    for (const task of exported.json.tasks) {
      const got = imported.find((t) => t.id === task.id);
      expect(got, `${task.id} is stored`).toBeTruthy();
      expect(got, `${task.id}: the stored item equals the file's`).toEqual(task);
    }
    for (const id of ['t_td_today_1400', 't_td_rem_unsorted', 't_td_rem_zero', 't_td_undated_time', 't_td_bad_time', 't_td_event_bell']) {
      const got = imported.find((t) => t.id === id);
      for (const field of ['dueTime', 'reminders', 'x_future']) expect(JSON.stringify(got[field]), `${id}.${field}`).toBe(JSON.stringify(fileOf(id)[field]));
    }
    // and the fresh app shows them: the label, the bell, the passed rule
    await expect(dueOf(one, 'Problem set 7')).toHaveText('Today 2:00 PM • due today');
    await expect(bellCount(one, 'Problem set 7')).toHaveText('🔔 2');
    await expect(dueOf(one, 'Morning quiz')).toHaveText('Today 8:30 AM • overdue');
    await expect(dueOf(one, 'Someday errand')).toHaveText('No date');
    await expect(bellCount(one, 'Flight check-in')).toHaveText('🔔 1');
    second.guard.assertClean();
  } finally {
    await second.context.close();
  }
});

// ---------- DT8: A's v2 export imported by classic; the Undo and the hold of a task classic deleted ----------

test('DT8. A\'s v2 export imported by classic (Replace): every item is as exported, and A redraws the label, the bell and "No date"', async ({ page, context }) => {
  const { b, list } = await openBoth(page, context);
  const dialog = await openData(page, 'export');
  const got = await downloadOf(page, () => dialog.getByRole('button', { name: /^Export all tasks/ }).click());
  const file = JSON.parse(got.text);
  expect(file).toMatchObject({ format: 'master-procrastinator', version: 2 });
  expect(file.tasks).toHaveLength(list.length);
  const fileOf = (id) => file.tasks.find((t) => t.id === id);
  expect(fileOf('t_td_today_1400')).toMatchObject({ dueTime: '14:00', reminders: [60, 1440], x_future: { keep: [1, 2, 3] } });
  expect(JSON.stringify(fileOf('t_td_rem_unsorted').reminders)).toBe('[1440,60,60]');
  expect(fileOf('t_td_bad_time').dueTime).toBe('9:30');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // classic deletes three of the items (A follows), then imports the file over what is left
  const dialogs = answerDialogs(b, true);
  for (const title of ['Problem set 7', 'Odd time entry', 'Gift wrapping']) {
    await classicCard(b, title).locator('.delete-btn').click();
    await expect.poll(async () => (await storedList(page)).some((t) => t.title === title), { message: `${title} is deleted` }).toBe(false);
  }
  await expect(aCard(page, 'Problem set 7')).toHaveCount(0);
  await expect(aCard(page, 'Gift wrapping')).toHaveCount(0);
  await b.setInputFiles('#importFile', { name: 'todo-list.json', mimeType: 'application/json', buffer: Buffer.from(got.text, 'utf8') });
  await expect(b.locator('.todo-item')).toHaveCount(list.length);
  expect(dialogs.map((d) => d.message)).toEqual(['Delete this task?', 'Delete this task?', 'Delete this task?', 'Importing will OVERWRITE your current tasks. This is not reversible. Continue?']);

  const replaced = await storedList(page);
  expect(replaced).toHaveLength(list.length);
  for (const task of file.tasks) {
    const stored = replaced.find((t) => t.id === task.id);
    expect(stored, `${task.id} is stored`).toBeTruthy();
    expect(JSON.stringify(stored), `${task.id}: as exported, byte for byte`).toBe(JSON.stringify(task));
  }
  // A redraws from the storage event
  await expect(dueOf(page, 'Problem set 7')).toHaveText('Today 2:00 PM • due today');
  await expect(bellCount(page, 'Problem set 7')).toHaveText('🔔 2');
  await expect(bellCount(page, 'Gift wrapping')).toHaveText('🔔 2');
  await expect(dueOf(page, 'Odd time entry'), 'the invalid time `9:30` is kept and never shown').toHaveText('Dec 21, 2026 • due in 2 days');
  await expect(dueOf(page, 'Someday errand')).toHaveText('No date');
  await expect(bellOf(page, 'Someday errand')).toHaveCount(0);
  expect(await taskWrites(page), 'A wrote nothing').toEqual([]);
});

test('DT8b. A saves new lead times, classic deletes the task, A\'s Undo says the item is gone and writes nothing', async ({ page, context }) => {
  const { b } = await openBoth(page, context);
  const id = 't_td_rem_unsorted';
  const dialog = await openEdit(page, 'Gift wrapping');
  const f = fieldsOf(dialog);
  await f.day1.uncheck();
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toHaveText(`${WORDS.saved('Gift wrapping')}Undo`);
  expect((await storedItem(page, id)).reminders).toEqual([60]);
  await toastOf(page).hover();
  await storeIdle(page);

  const dialogs = answerDialogs(b, true);
  await classicCard(b, 'Gift wrapping').locator('.delete-btn').click();
  await expect.poll(async () => (await storedList(page)).some((t) => t.id === id)).toBe(false);
  expect(dialogs.map((d) => d.message)).toEqual(['Delete this task?']);
  await expect(aCard(page, 'Gift wrapping')).toHaveCount(0);
  await expect(toastOf(page), 'the toast and its Undo are still there').toHaveText(`${WORDS.saved('Gift wrapping')}Undo`);
  const before = await rawList(page);
  const writes = (await taskWrites(page)).length;
  expect(writes, 'A wrote its own save and nothing since').toBeGreaterThan(0);

  await undoButton(page).click();
  await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.undoMissing); // Changes on purpose in v1.9.0: Report this
  expect(await rawList(page), 'the stored list is what classic left').toBe(before);
  expect((await taskWrites(page)).length, 'A wrote nothing').toBe(writes);
  expect((await storedList(page)).some((t) => t.id === id), 'the deleted item is not written back').toBe(false);
});

test('DT8c. a card held after a check-off that classic deletes leaves the list and writes nothing at the timer', async ({ page, context }) => {
  // The clock is the context's, so classic runs under it too: `install` and `pauseAt` after both pages are ready, and the test moves it in small steps (classic's
  // 250 ms settle after its confirm needs 300) that stay under the hold's 600 ms.
  const { list } = await seedApp(page, DATES_FIXTURE);
  await page.addInitScript(STORAGE_SPY);
  await page.clock.install({ time: NOW });
  await openA(page);
  await storeIdle(page);
  const b = await openClassic(context);
  await expect(b.locator('.todo-item')).toHaveCount(list.length);
  await page.clock.pauseAt(new Date(2026, 11, 19, 10, 1, 0));

  const title = 'Lab notebook';
  const id = 't_td_today_untimed';
  await aCard(page, title).getByRole('checkbox', { name: WORDS.markComplete(title), exact: true }).click();
  await expect.poll(async () => (await storedItem(page, id)).completed).toBe(true);
  await expect(aCard(page, title)).toHaveClass(/\bcompleting\b/);
  expect(await cardTitles(page, 'active'), 'held in Active').toContain(title);
  const writes = (await taskWrites(page)).length;
  expect(writes).toBeGreaterThan(0);

  // classic deletes the task from the list it has drawn (it reads the stored one at the write); the clock moves in steps of 50 ms, never past the hold's 600 ms, until A
  // has read the deletion and drawn it (the paused clock gates A's own read of a storage event, so the draw happens while the hold still runs)
  const dialogs = answerDialogs(b, true);
  await classicCard(b, title).locator('.delete-btn').click();
  let spent = 0;
  const step = async () => {
    await page.clock.runFor(50);
    spent += 50;
    await page.waitForTimeout(100);
  };
  while ((await storedList(page)).some((t) => t.id === id) && spent < 400) await step();
  expect((await storedList(page)).some((t) => t.id === id), `classic deleted the task within ${spent} ms of the clock`).toBe(false);
  while ((await aCard(page, title).count()) > 0 && spent < 550) await step();
  expect(await aCard(page, title).count(), `A drew the deletion within ${spent} ms of the clock, under the hold`).toBe(0);
  expect(dialogs.map((d) => d.message)).toEqual(['Delete this task?']);
  const after = await rawList(page);

  // the card is gone (A drew the deletion while the hold ran: the hold of a gone key ends), the timer finds nothing and nothing throws (the guard fails the test on a page
  // error), no write
  await page.clock.runFor(700);
  await expect(aCard(page, title)).toHaveCount(0);
  await expect(page.locator('#list li.card.completing')).toHaveCount(0);
  await expect(page.locator('#active-count')).toHaveText(String(list.filter((t) => !t.completed).length - 1));
  await expect(completedSummary(page)).toHaveText(`Completed (${list.filter((t) => t.completed).length})`);
  expect((await taskWrites(page)).length, 'A wrote nothing since the check-off').toBe(writes);
  expect(await rawList(page), 'the stored list is what classic left').toBe(after);
});
