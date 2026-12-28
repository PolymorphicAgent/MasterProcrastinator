// The task dialog's time row and Remind me field (v1.4.1, the brief's DD1 to DD8): a due time for a task, the lead times (1 day, 1 hour, a custom amount), their
// refusals, what a save writes and leaves alone (an untouched stored list, an invalid stored time), event to task, a read-only store, the keyboard and 320 px.
//
// Real mode at `REAL_URL`, the clock fixed in LOCAL time (`DATES_NOW`, Sat 2026-12-19 10:00; the fixture's own `t0` is never used: the config pins no time zone). DD1,
// DD2, DD7 and DD8 build their own short list; DD3 to DD6 open `v2-task-dates` (tests/fixtures/v2-task-dates.json: the tasks are named by title below). The words
// come from `TASK_WORDS` and `WORDS` (pure modules, imported instead of copied). Playwright's WebKit cannot store a Blob in IndexedDB (the store is read-only there):
// DD1, the only `@smoke` here, runs reduced there (an `untestable` annotation, gated on `canStoreBlob`'s answer, never on the project name).
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   DD1  `dueTime` not sent for a task (EVENT_ONLY as in v1.4.0)
//   DD2  a refused preset check left checked; the duplicate check dropped
//   DD3  every field sent on a save (the untouched `[1440, 60, 60]` is written sorted)
//   DD4  `taskTimeError` asked on every save (the undated task with 09:30 can't save a title)
//   DD5  the start sent as `dueTime` on every kind change
//   DD7  Enter in the amount saving the dialog; the box rebuilt on add (the focus is lost)

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { STORAGE_SPY, spyLog } from '../classic/store-support.js';
import { TASK_WORDS } from '../../../src/ui/task-model.js';
import { WORDS } from '../../../src/ui/list-model.js';
import {
  DATES_NOW, cardOfApp, noWebGL, openDates, openEdit, seedList, storedList, storeIdle, taskDialog, tilesOf, untestable, waitBooted,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the store is read-only (first-load), so ＋ New shows the store's reason and nothing can be saved";

const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const undoButton = (page) => page.locator('.toast').getByRole('button', { name: 'Undo', exact: true });
/** The hostile `x_future` of `Problem set 7` (v2-task-dates.json) is data: nothing ran and none of it is in the page (FX11-8). */
async function expectHostileInert(page, where) {
  expect(await page.evaluate(() => window.__xfuture), `${where}: nothing ran`).toBeUndefined();
  expect(await page.evaluate(() => document.documentElement.outerHTML.includes('__xfuture')), `${where}: none of x_future is in the page`).toBe(false);
}
const rawList = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];
const itemOf = async (page, title) => (await storedList(page)).find((t) => t !== null && typeof t === 'object' && t.title === title);
const newButton = (page) => page.getByRole('button', { name: 'New task', exact: true });
const taskWrites = async (page) => (await spyLog(page)).filter((w) => w.key === 'hw.tasks' || w.key === 'hw.tasksSeal');
/** `item` without the keys that a write of the same item may change, as the JSON text. */
const without = (obj, ...keys) => JSON.stringify(Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k))));
const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });

const fieldsOf = (dialog) => ({
  title: dialog.getByRole('textbox', { name: 'Title', exact: true }),
  due: dialog.getByLabel('Due date', { exact: true }),
  time: dialog.getByLabel('Due time', { exact: true }),
  start: dialog.getByLabel('Start time', { exact: true }),
  task: dialog.getByRole('button', { name: 'Task', exact: true }),
  event: dialog.getByRole('button', { name: 'Event', exact: true }),
  location: dialog.getByRole('textbox', { name: 'Location', exact: true }),
  end: dialog.getByLabel('End time', { exact: true }),
  save: dialog.getByRole('button', { name: 'Save', exact: true }),
  cancel: dialog.getByRole('button', { name: 'Cancel', exact: true }),
  hour1: dialog.getByRole('checkbox', { name: '1 hour before', exact: true }),
  day1: dialog.getByRole('checkbox', { name: '1 day before', exact: true }),
  amount: dialog.getByLabel('Custom amount', { exact: true }),
  unit: dialog.getByRole('combobox', { name: 'Unit', exact: true }),
  add: dialog.getByRole('button', { name: TASK_WORDS.addLead, exact: true }),
  note: dialog.locator('p.rem-note'),
  timeError: dialog.locator('p[id^="task-time-error-"]'),
  chips: dialog.locator('.rem-opt.on'),
});
/** The labels of the chips (the lead times that are not presets), without the × of their button. */
const chipLabels = async (dialog) => (await fieldsOf(dialog).chips.allTextContents()).map((t) => t.replace(/×$/, ''));
const removeOf = (dialog, label) => dialog.getByRole('button', { name: TASK_WORDS.removeLead(label), exact: true });

/** Fill the custom row and press ＋ Add. */
async function addCustom(dialog, amount, unit = 'minutes') {
  const f = fieldsOf(dialog);
  await f.unit.selectOption(unit);
  await f.amount.fill(amount);
  await f.add.click();
}

/** Seed `list`, fix the clock at `DATES_NOW`, add the spy and open `/` ready. Resolves `{ blobs }`. */
async function open(page, list, { local = {} } = {}) {
  const { blobs } = await seedList(page, list, { local });
  await page.addInitScript(STORAGE_SPY);
  await page.clock.setFixedTime(DATES_NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  return { blobs };
}

// ---------- DD1: a due time and lead times on a new task ----------

test('DD1. ＋ New task: a date, a time, 1 day and a custom 30 minutes are stored and shown on the card @smoke', async ({ page }, testInfo) => {
  const { blobs } = await open(page, [item('t_dd1', 'Alpha')]);
  if (!blobs) {
    untestable(testInfo, NO_BLOB);
    await newButton(page).click();
    await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.readOnly['first-load']); // Changes on purpose in v1.9.0: Report this
    await expect(taskDialog(page)).toHaveCount(0);
    return;
  }
  await newButton(page).click();
  const dialog = taskDialog(page);
  await expect(dialog).toBeVisible();
  const f = fieldsOf(dialog);
  await expect(dialog.getByRole('group', { name: /^Due time/ })).toBeVisible();
  await expect(f.time).toHaveValue('');
  await expect(f.day1).not.toBeChecked();
  await expect(f.hour1).not.toBeChecked();
  await expect(f.amount).toHaveValue('30');
  await f.title.fill('Dated and reminded');
  await f.due.fill('2026-12-21');
  await f.time.fill('15:30');
  await f.day1.check();
  await f.add.click(); // 30 minutes: the box starts at 30 and minutes
  await expect(await chipLabels(dialog)).toEqual(['30 minutes before']);
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toHaveText(`${WORDS.added('Dated and reminded')}Undo`);
  const made = await itemOf(page, 'Dated and reminded');
  expect(made).toMatchObject({ due: '2026-12-21', dueTime: '15:30', reminders: [30, 1440], completed: false });
  const card = cardOfApp(page, 'Dated and reminded').first();
  await expect(card.locator('.due')).toHaveText('Dec 21, 2026 3:30 PM • due in 2 days');
  await expect(card.locator('.rembell [aria-hidden="true"]')).toHaveText('🔔 2');
  await expect(card.locator('.rembell-text')).toHaveText('Reminders: 30 minutes before, 1 day before');
  // Undo gives the list back
  await undoButton(page).click();
  await expect.poll(async () => (await storedList(page)).map((t) => t.title)).toEqual(['Alpha']);
});

// ---------- DD2: the refusals ----------

test('DD2. the custom amount: 24 hours over a checked 1 day is a duplicate, over an unchecked one it checks it; 1.5, 1e3, empty, 366 days and the 11th are refused', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await open(page, [item('t_dd2', 'Alpha')]);
  await newButton(page).click();
  const dialog = taskDialog(page);
  const f = fieldsOf(dialog);
  await f.day1.check();
  // 24 hours is the 1-day preset: already in the list, no chip, the sentence in the status line
  await addCustom(dialog, '24', 'hours');
  await expect(f.note).toHaveText(TASK_WORDS.leadDuplicate('1 day before'));
  await expect(f.note).toHaveAttribute('role', 'status');
  expect(await chipLabels(dialog)).toEqual([]);
  await expect(f.day1).toBeChecked();
  // over an unchecked one it checks it, with no chip and no sentence
  await f.day1.uncheck();
  await f.add.click();
  await expect(f.day1).toBeChecked();
  await expect(f.note).toHaveText('');
  expect(await chipLabels(dialog)).toEqual([]);
  // refused amounts: the sentence, aria-invalid and the description on the amount; the next change clears them
  for (const bad of ['1.5', '1e3', '']) {
    await f.unit.selectOption('minutes');
    await f.amount.fill(bad);
    await f.add.click();
    await expect(f.note, `"${bad}"`).toHaveText(TASK_WORDS.leadAmount);
    await expect(f.amount).toHaveAttribute('aria-invalid', 'true');
    await expect(f.amount).toHaveAccessibleDescription(TASK_WORDS.leadAmount);
    expect(await chipLabels(dialog), `"${bad}" added nothing`).toEqual([]);
  }
  await f.amount.fill('7');
  await expect(f.note, 'typing clears the sentence').toHaveText('');
  await expect(f.amount).not.toHaveAttribute('aria-invalid', 'true');
  // 365 days is the limit; 366 is refused
  await addCustom(dialog, '366', 'days');
  await expect(f.note).toHaveText(TASK_WORDS.leadFar);
  await expect(f.amount).toHaveAttribute('aria-invalid', 'true');
  await addCustom(dialog, '365', 'days');
  expect(await chipLabels(dialog)).toEqual(['365 days before']);
  await removeOf(dialog, '365 days before').click();
  // the 11th is refused, by ＋ Add and by a preset check, which is unchecked again with the sentence
  await f.day1.uncheck();
  for (let m = 1; m <= 10; m += 1) await addCustom(dialog, String(m), 'minutes');
  expect(await chipLabels(dialog)).toHaveLength(10);
  await addCustom(dialog, '11', 'minutes');
  await expect(f.note).toHaveText(TASK_WORDS.leadTooMany);
  expect(await chipLabels(dialog)).toHaveLength(10);
  await f.hour1.click(); // (`check()` would fail on a box that goes back at once)
  await expect(f.hour1, 'the screen never shows a lead time Save would not write').not.toBeChecked();
  await expect(f.note).toHaveText(TASK_WORDS.leadTooMany);
  // nothing was saved
  await f.cancel.click();
  await expect(dialog).toHaveCount(0);
  expect(await taskWrites(page)).toEqual([]);
});

// ---------- DD3: what a save writes ----------

test('DD3. a title edit keeps a stored [1440, 60, 60] byte for byte; removing a reminder writes the list and Undo puts it back; a chip is removed with its ×', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const { list } = await openDates(page);
  const seeded = list.find((t) => t.title === 'Gift wrapping');
  expect(seeded.reminders, 'the fixture stores it unsorted with a repeat').toEqual([1440, 60, 60]);
  // a title edit: only the title and updatedAt change; the reminders text is the stored one
  let dialog = await openEdit(page, 'Gift wrapping');
  let f = fieldsOf(dialog);
  await expect(f.day1).toBeChecked();
  await expect(f.hour1).toBeChecked();
  await f.title.fill('Gift wrapping, renamed');
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  const renamed = await itemOf(page, 'Gift wrapping, renamed');
  expect(without(renamed, 'title', 'updatedAt'), 'every other field, reminders included, as stored').toBe(without(seeded, 'title', 'updatedAt'));
  expect(JSON.stringify(renamed.reminders)).toBe('[1440,60,60]');
  expect(renamed.updatedAt).toBeGreaterThan(seeded.updatedAt);
  // unchecking one writes the new list; Undo puts the stored value back byte for byte
  dialog = await openEdit(page, 'Gift wrapping, renamed');
  f = fieldsOf(dialog);
  await f.day1.uncheck();
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  expect((await itemOf(page, 'Gift wrapping, renamed')).reminders).toEqual([60]);
  await undoButton(page).click();
  await expect.poll(async () => JSON.stringify((await itemOf(page, 'Gift wrapping, renamed')).reminders)).toBe('[1440,60,60]');
  // a chip's ×: the lead times 5 minutes and 2 days of this task are chips (its 1 hour and 1 day are the presets)
  dialog = await openEdit(page, 'Holiday dinner prep');
  f = fieldsOf(dialog);
  expect(await chipLabels(dialog)).toEqual(['5 minutes before', '2 days before']);
  await removeOf(dialog, '5 minutes before').click();
  expect(await chipLabels(dialog)).toEqual(['2 days before']);
  await expect(removeOf(dialog, '2 days before'), 'the focus goes to the next ×').toBeFocused();
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  expect((await itemOf(page, 'Holiday dinner prep')).reminders).toEqual([60, 1440, 2880]);
});

test('DD3b. clearing a timed task\'s time writes an empty string and keeps every other field; the card loses the time', async ({ page, browserName }, testInfo) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const { list } = await openDates(page);
  const seeded = list.find((t) => t.title === 'Problem set 7');
  expect(JSON.stringify(seeded.x_future), 'the fixture holds hostile data').toContain('onerror=');
  const dialog = await openEdit(page, 'Problem set 7');
  const f = fieldsOf(dialog);
  await expect(f.time).toHaveValue('14:00');
  await expectHostileInert(page, 'the open dialog');
  if (browserName === 'chromium' && testInfo.project.name !== 'mobile') {
    // the keyboard, a segment at a time (a time input's own Backspace; the mobile project's time field is the touch picker, which a keyboard does not clear)
    // Changes on purpose in v2.0.0: → moves between the segments. Tab is the dialog's trap and leaves the field, which cleared the hour only; that half time was
    // saved as "no time" before, and is now refused (R1-7-1, task-dialog.spec.js' D15).
    await f.time.focus();
    for (let i = 0; i < 3; i += 1) {
      await page.keyboard.press('Backspace');
      if (i < 2) await page.keyboard.press('ArrowRight');
    }
  } else {
    await f.time.fill('');
  }
  await expect(f.time).toHaveValue('');
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  const stored = await itemOf(page, 'Problem set 7');
  expect(stored.dueTime, 'an empty string, the key is not removed').toBe('');
  expect(without(stored, 'dueTime', 'updatedAt'), 'x_future and the reminders are untouched').toBe(without(seeded, 'dueTime', 'updatedAt'));
  expect(JSON.stringify(stored.x_future), 'the hostile x_future is kept as data, byte for byte').toBe(JSON.stringify(seeded.x_future));
  await expectHostileInert(page, 'after the save');
  await expect(cardOfApp(page, 'Problem set 7').first().locator('.due')).toHaveText('Today • due today');
  await undoButton(page).click();
  await expect.poll(async () => (await itemOf(page, 'Problem set 7')).dueTime).toBe('14:00');
});

// ---------- DD4: a time needs a date ----------

test('DD4. a new time with no date is refused under the time row; a stored time on an undated task never blocks a title edit', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const { list } = await openDates(page);
  const seeded = await rawList(page);
  // New: a time and no date
  await newButton(page).click();
  let dialog = taskDialog(page);
  let f = fieldsOf(dialog);
  await f.title.fill('Time only');
  await f.time.fill('09:00');
  await f.save.click();
  await expect(f.timeError).toHaveText(TASK_WORDS.timeNeedsDate);
  await expect(f.time).toHaveAttribute('aria-invalid', 'true');
  await expect(f.time).toBeFocused();
  await expect(dialog, 'the dialog stays open').toBeVisible();
  expect(await rawList(page), 'nothing was written').toBe(seeded);
  // a date answers it: Save writes the task with its time
  await f.due.fill('2026-12-20');
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  expect(await itemOf(page, 'Time only')).toMatchObject({ due: '2026-12-20', dueTime: '09:00' });
  await undoButton(page).click();
  await expect.poll(async () => (await storedList(page)).length).toBe(list.length);

  // the undated task that classic left a time on: a title edit saves, and the time and its reminders stay
  const errand = list.find((t) => t.title === 'Someday errand');
  expect(errand).toMatchObject({ due: '', dueTime: '09:30', reminders: [60] });
  dialog = await openEdit(page, 'Someday errand');
  f = fieldsOf(dialog);
  await expect(f.time, 'the stored time is shown in the dialog').toHaveValue('09:30');
  await f.title.fill('Someday errand, renamed');
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  const after = await itemOf(page, 'Someday errand, renamed');
  expect(without(after, 'title', 'updatedAt')).toBe(without(errand, 'title', 'updatedAt'));
  // but changing the time of it (a new value, still no date) is refused
  dialog = await openEdit(page, 'Someday errand, renamed');
  f = fieldsOf(dialog);
  await f.time.fill('10:45');
  await f.save.click();
  await expect(f.timeError).toHaveText(TASK_WORDS.timeNeedsDate);
  await f.cancel.click();
  await expect(dialog).toHaveCount(0);
});

// ---------- DD5: event to task ----------

test('DD5. event to task: the start shows as Due time, nothing but the kind is sent, and the reminders stay', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const { list } = await openDates(page);
  const concert = list.find((t) => t.title === 'Concert');
  let dialog = await openEdit(page, 'Concert');
  let f = fieldsOf(dialog);
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.editEventTitle);
  await expect(f.start).toHaveValue('18:00');
  await expect(f.time).toHaveCount(0);
  await f.task.click();
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.editTitle);
  await expect(f.start, 'the same input, now named Due time').toHaveCount(0);
  await expect(f.time).toHaveValue('18:00');
  await expect(f.location).toBeHidden();
  await expect(f.end).toBeHidden();
  await expect(f.hour1).toBeChecked();
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  const asTask = await itemOf(page, 'Concert');
  expect(asTask.kind).toBe('task');
  expect(without(asTask, 'kind', 'updatedAt'), 'only the kind (and updatedAt) changed').toBe(without(concert, 'kind', 'updatedAt'));
  await expect(cardOfApp(page, 'Concert').first().locator('.due')).toHaveText('Dec 23, 2026 6:00 PM • due in 4 days');
  await expect(cardOfApp(page, 'Concert').first().getByRole('checkbox')).toHaveCount(1);
  // back to an event: the time is the start again
  dialog = await openEdit(page, 'Concert');
  f = fieldsOf(dialog);
  await f.event.click();
  await expect(f.start).toHaveValue('18:00');
  await f.cancel.click();
  await expect(dialog).toHaveCount(0);
});

// ---------- DD6: view mode ----------

test('DD6. a store that can\'t be written opens View task: the time read-only, the presets disabled, the chips without ×, no custom row', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  // Changes on purpose in v1.4.4: a color is saved as a tile, and View still offers no tile and no "+ Save current"
  await openDates(page, { local: { 'hw.schema': '3', 'mp.tiles': { colors: ['#123456'], icons: [] } } });
  const seeded = await rawList(page);
  let dialog = await openEdit(page, 'Holiday dinner prep');
  let f = fieldsOf(dialog);
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.viewTitle);
  await expect(dialog.locator('p.task-reason')).toHaveText(WORDS.readOnly['schema-newer']);
  await expect(f.time).toHaveJSProperty('readOnly', true);
  await expect(f.day1).toBeChecked();
  await expect(f.day1).toBeDisabled();
  await expect(f.hour1).toBeChecked();
  await expect(f.hour1).toBeDisabled();
  expect(await chipLabels(dialog)).toEqual(['5 minutes before', '2 days before']);
  await expect(dialog.locator('.rem-opt.on button')).toHaveCount(0);
  await expect(f.amount).toBeHidden();
  await expect(f.add).toBeHidden();
  await expect(f.save).toHaveCount(0);
  await expect(tilesOf(dialog)).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: /^Save current/ })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close', exact: true }).first().click();
  await expect(dialog).toHaveCount(0);
  // a timed task shows its time
  dialog = await openEdit(page, 'Flight check-in');
  f = fieldsOf(dialog);
  await expect(f.time).toHaveValue('09:00');
  await expect(f.time).toHaveJSProperty('readOnly', true);
  await expect(dialog.getByText('At the time', { exact: true })).toHaveCount(1); // the stored 0 is a chip, shown in full
  await dialog.getByRole('button', { name: 'Close', exact: true }).first().click();
  expect(await rawList(page)).toBe(seeded);
});

// ---------- DD7: the keyboard ----------

test('DD7. Enter in the amount adds the reminder and does not save; the focus stays on the control used; Ctrl+Enter saves; Esc discards', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await open(page, [item('t_dd7', 'Alpha')]);
  await newButton(page).click();
  let dialog = taskDialog(page);
  let f = fieldsOf(dialog);
  await f.title.fill('Keyboard reminders');
  await f.amount.fill('45');
  await f.amount.press('Enter');
  await expect(dialog, 'Enter did not save').toBeVisible();
  expect(await chipLabels(dialog)).toEqual(['45 minutes before']);
  await expect(f.amount, 'the focus stays on the amount').toBeFocused();
  expect(await taskWrites(page), 'nothing was written').toEqual([]);
  // ＋ Add by the mouse keeps the focus on the button; a preset keeps it on the preset
  await f.amount.fill('2');
  await f.unit.selectOption('hours');
  await f.add.click();
  await expect(f.add).toBeFocused();
  expect(await chipLabels(dialog)).toEqual(['45 minutes before', '2 hours before']);
  await f.hour1.focus();
  await f.hour1.press('Space');
  await expect(f.hour1).toBeChecked();
  await expect(f.hour1).toBeFocused();
  // a refused amount by Enter: the sentence, the dialog still open
  await f.amount.fill('0');
  await f.amount.press('Enter');
  await expect(f.note).toHaveText(TASK_WORDS.leadAmount);
  await expect(dialog).toBeVisible();
  // × moves the focus to the next ×, else the amount
  await removeOf(dialog, '45 minutes before').click();
  await expect(removeOf(dialog, '2 hours before')).toBeFocused();
  await removeOf(dialog, '2 hours before').click();
  await expect(f.amount).toBeFocused();
  await f.unit.selectOption('minutes');
  await f.amount.fill('45');
  await f.amount.press('Enter');
  // Ctrl+Enter saves, from the amount too (a typed amount that was not added is not saved: it is empty here)
  await f.amount.press('ControlOrMeta+Enter');
  await expect(dialog).toHaveCount(0);
  expect(await itemOf(page, 'Keyboard reminders')).toMatchObject({ reminders: [45, 60] });
  expect(await taskWrites(page)).not.toEqual([]);

  // Esc discards what was added: nothing is written and no toast
  const before = await rawList(page);
  await newButton(page).click();
  dialog = taskDialog(page);
  f = fieldsOf(dialog);
  await f.title.fill('Discarded');
  await f.amount.fill('15');
  await f.amount.press('Enter');
  expect(await chipLabels(dialog)).toEqual(['15 minutes before']);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(await rawList(page)).toBe(before);
  await expect(toastOf(page)).toHaveCount(0);
  // a typed amount that was not added is not saved
  await newButton(page).click();
  dialog = taskDialog(page);
  f = fieldsOf(dialog);
  await f.title.fill('Typed only');
  await f.amount.fill('20');
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  const typed = await itemOf(page, 'Typed only');
  expect(Object.hasOwn(typed, 'reminders'), 'no lead time was added, so none is stored').toBe(false);
  await storeIdle(page);
});

// ---------- DD8: 320 px ----------

test('DD8. at 320 px the time row and Remind me, with many reminders, have no horizontal overflow', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await page.setViewportSize({ width: 320, height: 700 });
  await open(page, [item('t_dd8', 'Alpha', { due: '2026-12-24', dueTime: '09:00', reminders: [5, 60, 1440, 2880] })]);
  const dialog = await openEdit(page, 'Alpha');
  const f = fieldsOf(dialog);
  const overflow = () => dialog.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const body = el.querySelector('.dlg-body');
    const wide = [...el.querySelectorAll('*')].filter((n) => n.getBoundingClientRect().right > box.right + 1 && getComputedStyle(n).position !== 'fixed').map((n) => n.className || n.tagName);
    return { scroll: el.scrollWidth - el.clientWidth, body: body.scrollWidth - body.clientWidth, page: Math.max(0, document.documentElement.scrollWidth - window.innerWidth), wide };
  });
  expect(await overflow(), 'the stored lead times').toEqual({ scroll: 0, body: 0, page: 0, wide: [] });
  for (const [amount, unit] of [['364', 'days'], ['23', 'hours'], ['59', 'minutes'], ['3', 'days'], ['90', 'minutes']]) await addCustom(dialog, amount, unit);
  expect(await chipLabels(dialog)).toHaveLength(7);
  await f.amount.fill('0');
  await f.add.click();
  await expect(f.note).toHaveText(TASK_WORDS.leadAmount);
  expect(await overflow(), 'more chips and a refusal').toEqual({ scroll: 0, body: 0, page: 0, wide: [] });
  // the time input and the date input are inside the dialog too
  for (const field of [f.due, f.time, f.amount, f.unit, f.add]) {
    const [dlg, box] = await Promise.all([dialog.boundingBox(), field.boundingBox()]);
    expect(box.x, 'inside the dialog on the left').toBeGreaterThanOrEqual(dlg.x - 1);
    expect(box.x + box.width, 'inside the dialog on the right').toBeLessThanOrEqual(dlg.x + dlg.width + 1);
  }
  await f.cancel.click();
  await expect(dialog).toHaveCount(0);
});
