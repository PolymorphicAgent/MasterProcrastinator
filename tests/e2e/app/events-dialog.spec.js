// The task dialog as an event dialog (v1.4.0, the brief's ED1 to ED8): ＋ Event and the Task | Event segment, Location and the time row, the errors under
// their controls, what an edit sends (changed fields only, unknown fields and `reminders` byte for byte), switching kinds, the read-only view and the keys.
//
// Real mode at `REAL_URL`, the clock fixed at 2026-12-19 10:00 local (`setFixedTime`, before the `goto`: today's date in a new event and the sections
// follow it). `v2-events` (tests/fixtures) is the profile where a fixture is wanted; ED3 adds fields no version knows to one of its events. WebKit cannot
// store a Blob here, so its store is read-only: the tests that write skip there with the usual reason, ED1 (`@smoke`) runs reduced.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   ED3  every field sent on an edit (the unknown fields and `updatedAt` of the others change, an untouched time is rewritten)
//   ED4  `startNeeded` asked on every save (the end-only event can't save a title change)

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { STORAGE_SPY, spyLog } from '../classic/store-support.js';
import { sealedLocal } from '../../helpers/seal.js';
import { TASK_WORDS } from '../../../src/ui/task-model.js';
import { WORDS } from '../../../src/ui/list-model.js';
import {
  canStoreBlob, cardOfApp, cardTitles, fixtureLocalOf, noWebGL, openEdit, pastSummary, seedApp, seedFixtureLocal, seedList, storedList, taskDialog, untestable, waitBooted,
  withSettings,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const SMOKE = { tag: '@smoke' };
const NOW = new Date(2026, 11, 19, 10, 0, 0);
const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the pre2 fails and the store is read-only (first-load)";

const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });
const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const rawList = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];
const taskWrites = async (page) => (await spyLog(page)).filter((w) => w.key === 'hw.tasks' || w.key === 'hw.tasksSeal');
const newEventButton = (page) => page.getByRole('button', { name: 'New event', exact: true });
const itemOf = async (page, title) => (await storedList(page)).find((t) => t !== null && typeof t === 'object' && t.title === title);
const without = (obj, ...keys) => JSON.stringify(Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k))));

const fieldsOf = (dialog) => ({
  title: dialog.getByRole('textbox', { name: 'Title', exact: true }),
  date: dialog.getByLabel('Date', { exact: true }), // the control's name while Event is pressed
  location: dialog.getByRole('textbox', { name: 'Location', exact: true }),
  start: dialog.getByLabel('Start time', { exact: true }),
  dueTime: dialog.getByLabel('Due time', { exact: true }), // v1.4.1: the same input while Task is pressed
  end: dialog.getByLabel('End time', { exact: true }),
  task: dialog.getByRole('button', { name: 'Task', exact: true }),
  event: dialog.getByRole('button', { name: 'Event', exact: true }),
  color: dialog.getByLabel('Event color', { exact: true }),
  save: dialog.getByRole('button', { name: 'Save', exact: true }),
  cancel: dialog.getByRole('button', { name: 'Cancel', exact: true }),
  errors: dialog.locator('.task-error:visible'),
});

/** Seed `list` (sealed, with the seen keys), pin the clock, add the Storage spy and open `/`; resolves `{ blobs }`. */
async function open(page, list, { local = {} } = {}) {
  const { blobs } = await seedList(page, list, { local });
  await page.addInitScript(STORAGE_SPY);
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  return { blobs };
}

/** `v2-events`, with `extra` fields added to the event titled `title`; resolves `{ blobs, list }` (the seeded items). */
async function openFixture(page, { extra = {}, title = null } = {}) {
  const { list: base } = await seedApp(page, 'v2-events');
  const list = base.map((t) => (title !== null && t.title === title ? { ...t, ...extra } : t));
  const { blobs } = await seedApp(page, 'v2-events', { local: sealedLocal(list) });
  await page.addInitScript(STORAGE_SPY);
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  return { blobs, list };
}

// ---------- ED1: ＋ Event ----------

test('ED1. ＋ Event opens New event with Event pressed and today\'s date; Save writes the event at the top @smoke', SMOKE, async ({ page }, testInfo) => {
  const { blobs } = await open(page, [item('t_a', 'Alpha'), item('t_b', 'Bravo')]);
  if (!blobs) {
    untestable(testInfo, NO_BLOB);
    await newEventButton(page).click();
    await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.readOnly['first-load']); // Changes on purpose in v1.9.0: Report this
    await expect(taskDialog(page)).toHaveCount(0);
    return;
  }
  await newEventButton(page).click();
  const dialog = taskDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.newEventTitle);
  const f = fieldsOf(dialog);
  await expect(f.title, 'the title keeps the first focus').toBeFocused();
  await expect(dialog.getByRole('button', { name: 'Event', pressed: true })).toHaveCount(1);
  await expect(dialog.getByRole('button', { name: 'Task', pressed: false })).toHaveCount(1);
  await expect(f.date).toHaveValue('2026-12-19');
  await expect(f.date).toHaveAttribute('aria-required', 'true');
  await expect(f.start, 'no time is prefilled').toHaveValue('');
  await expect(f.end).toHaveValue('');
  await expect(f.location).toBeVisible();
  await expect(f.color).toBeVisible();
  await f.title.fill('Team sync');
  await f.location.fill('Room 204');
  await f.start.fill('14:00');
  await f.end.fill('15:30');
  const before = await page.evaluate(() => Date.now());
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toHaveText(`${WORDS.added('Team sync')}Undo`);
  const list = await storedList(page);
  expect(list.map((t) => t.title)).toEqual(['Team sync', 'Alpha', 'Bravo']);
  const made = list[0];
  expect(made).toMatchObject({ kind: 'event', title: 'Team sync', due: '2026-12-19', dueTime: '14:00', endTime: '15:30', location: 'Room 204', completed: false });
  expect(made.id).toMatch(/^t_/);
  expect(made.createdAt).toBe(made.updatedAt);
  expect(made.createdAt).toBeGreaterThanOrEqual(before);
  await expect(cardOfApp(page, 'Team sync').first().locator('.due')).toHaveText('Sat, Dec 19 • 2:00 PM – 3:30 PM');
  await expect(cardOfApp(page, 'Team sync').first().locator('.loc')).toHaveText('📍 Room 204');

  // a second event with nothing but a title: only `kind`, the title and the date are sent
  await newEventButton(page).click();
  await fieldsOf(taskDialog(page)).title.fill('Bare event');
  await fieldsOf(taskDialog(page)).save.click();
  await expect(taskDialog(page)).toHaveCount(0);
  const bare = await itemOf(page, 'Bare event');
  expect(bare).toMatchObject({ kind: 'event', due: '2026-12-19' });
  for (const field of ['dueTime', 'endTime', 'location']) expect(Object.hasOwn(bare, field), `no ${field} is written for an empty one`).toBe(false);
  expect((await storedList(page)).map((t) => t.title)).toEqual(['Bare event', 'Team sync', 'Alpha', 'Bravo']);
});

// ---------- ED2: the errors ----------

test('ED2. an empty date and a new end with no start say so under their controls, mark them invalid, focus the first and write nothing', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await open(page, [item('t_a', 'Alpha')]);
  await newEventButton(page).click();
  const dialog = taskDialog(page);
  const f = fieldsOf(dialog);
  await f.title.fill('Dated event');
  await f.date.fill('');
  await f.save.click();
  await expect(f.errors).toHaveText([TASK_WORDS.dateNeeded]);
  await expect(f.date).toHaveAttribute('aria-invalid', 'true');
  await expect(f.date).toHaveAccessibleDescription(TASK_WORDS.dateNeeded);
  await expect(f.date).toBeFocused();
  await expect(dialog.locator('.task-error:visible')).toHaveAttribute('role', 'alert');
  await expect(dialog).toBeVisible();
  expect(await taskWrites(page)).toEqual([]);
  // typing in the date clears its error
  await f.date.fill('2026-12-21');
  await expect(f.errors).toHaveCount(0);
  await expect(f.date).not.toHaveAttribute('aria-invalid', 'true');

  // an end with no start
  await f.end.fill('10:00');
  await f.save.click();
  await expect(f.errors).toHaveText([TASK_WORDS.startNeeded]);
  await expect(f.start).toHaveAttribute('aria-invalid', 'true');
  await expect(f.start).toHaveAccessibleDescription(TASK_WORDS.startNeeded);
  await expect(f.start).toBeFocused();
  expect(await taskWrites(page)).toEqual([]);
  // either time input clears the time error
  await f.start.fill('09:00');
  await expect(f.errors).toHaveCount(0);

  // the title's error and the date's together: both shown, the focus on the first bad control (the title)
  await f.title.fill('');
  await f.date.fill('');
  await f.save.click();
  await expect(f.errors).toHaveText([TASK_WORDS.eventTitleNeeded, TASK_WORDS.dateNeeded]);
  await expect(f.title).toHaveAttribute('aria-invalid', 'true');
  await expect(f.date).toHaveAttribute('aria-invalid', 'true');
  await expect(f.title).toBeFocused();
  expect(await taskWrites(page)).toEqual([]);
  await f.cancel.click();
  await expect(dialog).toHaveCount(0);
  expect(await taskWrites(page)).toEqual([]);
});

// ---------- ED3: what an edit sends ----------

test('ED3. Edit event changes only the changed fields and keeps the unknown ones and reminders byte for byte; a kind: "note" item keeps its kind', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const extra = { zzFuture: { nested: [1, 2, { a: 'b' }] }, aaNote: 'keep me' };
  const { list: seeded } = await openFixture(page, { extra, title: 'Dinner with Sam' });
  const before = seeded.find((t) => t.title === 'Dinner with Sam');
  expect(Object.keys(before), 'the event has fields the dialog does not know').toEqual(expect.arrayContaining(['reminders', 'zzFuture', 'aaNote', 'dueTime']));
  let dialog = await openEdit(page, 'Dinner with Sam');
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.editEventTitle);
  let f = fieldsOf(dialog);
  await expect(f.event).toHaveAttribute('aria-pressed', 'true');
  await expect(f.start).toHaveValue('18:00');
  await expect(f.date).toHaveValue('2026-12-23');
  await f.title.fill('Dinner with Sam, renamed');
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toHaveText(`${WORDS.saved('Dinner with Sam, renamed')}Undo`);
  const after = await itemOf(page, 'Dinner with Sam, renamed');
  expect(after.updatedAt, 'a content change stamps updatedAt').toBeGreaterThanOrEqual(NOW.getTime());
  expect(without(after, 'title', 'updatedAt'), 'every other field, reminders and the unknown ones too, byte for byte').toBe(without(before, 'title', 'updatedAt'));
  expect((await storedList(page)).map((t) => t.id)).toEqual(seeded.map((t) => t.id));

  // a time changed alone writes that time and nothing else
  dialog = await openEdit(page, 'Dinner with Sam, renamed');
  f = fieldsOf(dialog);
  await f.start.fill('19:15');
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  const retimed = await itemOf(page, 'Dinner with Sam, renamed');
  expect(retimed.dueTime).toBe('19:15');
  expect(without(retimed, 'dueTime', 'updatedAt')).toBe(without(after, 'dueTime', 'updatedAt'));

  // the kind: "note" item opens as a task (Task pressed) and keeps kind "note" byte for byte
  const note = seeded.find((t) => t.title === 'A note from a later version');
  expect(note.kind).toBe('note');
  dialog = await openEdit(page, 'A note from a later version');
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.editTitle);
  f = fieldsOf(dialog);
  await expect(f.task).toHaveAttribute('aria-pressed', 'true');
  await f.title.fill('A note, renamed');
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  const renamed = await itemOf(page, 'A note, renamed');
  expect(renamed.kind, 'an unknown kind is never written back').toBe('note');
  expect(without(renamed, 'title', 'updatedAt')).toBe(without(note, 'title', 'updatedAt'));
  // ... also after the segment went to Event and back to Task
  dialog = await openEdit(page, 'A note, renamed');
  f = fieldsOf(dialog);
  await f.event.click();
  await f.task.click();
  await f.title.fill('A note, renamed twice');
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  expect((await itemOf(page, 'A note, renamed twice')).kind).toBe('note');
});

// ---------- ED4: switching kinds ----------

test('ED4. event to task keeps location and times stored; task to event needs a date; an end-only event saves a title change and keeps its end', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const { list: seeded } = await openFixture(page);
  await pastSummary(page).click(); // the end-only event is over: it is in Past (a closed accordion's cards are out of the accessibility tree)

  // event -> task: only `kind` is sent; the hidden event fields are kept and come back when the segment returns
  const team = seeded.find((t) => t.title === 'Team sync');
  let dialog = await openEdit(page, 'Team sync');
  let f = fieldsOf(dialog);
  await f.task.click();
  await expect(f.location).toBeHidden();
  // Changes on purpose in v1.4.1: the event's start shows as the task's `Due time` (kept, never sent unless changed); the end input stays hidden
  await expect(f.start).toHaveCount(0);
  await expect(f.dueTime).toBeVisible();
  await expect(f.dueTime).toHaveValue('14:00');
  await expect(f.end).toBeHidden();
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.editTitle);
  await f.event.click();
  await expect(f.location, 'switching back shows the stored values').toHaveValue('Room 204, Engineering Hall');
  await expect(f.start).toHaveValue('14:00');
  await expect(f.end).toHaveValue('16:00');
  await f.task.click();
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  const asTask = await itemOf(page, 'Team sync');
  expect(asTask.kind).toBe('task');
  expect(without(asTask, 'kind', 'updatedAt'), 'location and times stay stored').toBe(without(team, 'kind', 'updatedAt'));
  await expect(cardOfApp(page, 'Team sync').first().getByRole('checkbox')).toHaveCount(1);
  await expect(cardOfApp(page, 'Team sync').first().getByRole('button', { name: 'Edit Team sync', exact: true }), 'FX10-1: the card was rebuilt, the focus is on its new Edit, not #list').toBeFocused();

  // task -> event: an undated task needs a date first
  const desk = seeded.find((t) => t.title === 'Clean the desk');
  expect(desk.due).toBe('');
  dialog = await openEdit(page, 'Clean the desk');
  f = fieldsOf(dialog);
  await expect(f.task).toHaveAttribute('aria-pressed', 'true');
  await f.event.click();
  await f.save.click();
  await expect(f.errors).toHaveText([TASK_WORDS.dateNeeded]);
  await expect(f.date).toBeFocused();
  const untouched = await itemOf(page, 'Clean the desk');
  expect(untouched.due, 'nothing written').toBe('');
  expect(Object.hasOwn(untouched, 'kind')).toBe(false);
  await f.date.fill('2026-12-30');
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  expect(await itemOf(page, 'Clean the desk')).toMatchObject({ kind: 'event', due: '2026-12-30' });
  await expect(cardOfApp(page, 'Clean the desk').first().getByRole('button', { name: 'Edit Clean the desk', exact: true }), 'FX10-1: task to event, the focus is on the rebuilt Edit').toBeFocused();
  // the date moves to the past: the card goes to Past and the focus is on its Edit there
  dialog = await openEdit(page, 'Clean the desk');
  f = fieldsOf(dialog);
  await f.date.fill('2026-12-01');
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  await expect(cardOfApp(page, 'Clean the desk').first().getByRole('button', { name: 'Edit Clean the desk', exact: true }), 'FX10-1: an event moved to Past keeps the focus on its Edit').toBeFocused();
  expect(await cardTitles(page, 'past')).toContain('Clean the desk');

  // FX10-9: with the Past accordion closed, the Edit of a card moved into Past cannot take the focus: #list does, never the body
  await pastSummary(page).click();
  dialog = await openEdit(page, 'Spring kickoff');
  f = fieldsOf(dialog);
  await f.date.fill('2026-12-01');
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  expect(await cardTitles(page, 'past')).toContain('Spring kickoff');
  await expect(page.locator('#list'), 'FX10-9: Past is closed, the Edit cannot take the focus: #list does').toBeFocused();
  await pastSummary(page).click();

  // the end-only event: a title change saves and keeps the end byte for byte; a changed end alone asks for a start
  const endOnly = seeded.find((t) => t.title === 'Lab report window');
  expect(endOnly).toMatchObject({ endTime: '09:00' });
  expect(Object.hasOwn(endOnly, 'dueTime')).toBe(false);
  dialog = await openEdit(page, 'Lab report window');
  f = fieldsOf(dialog);
  await expect(f.start).toHaveValue('');
  await expect(f.end).toHaveValue('09:00');
  await f.end.fill('09:30');
  await f.save.click();
  await expect(f.errors).toHaveText([TASK_WORDS.startNeeded]);
  await f.end.fill('09:00'); // back to the stored end: untouched
  await f.title.fill('Lab report window, renamed');
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toHaveText(`${WORDS.saved('Lab report window, renamed')}Undo`);
  const renamed = await itemOf(page, 'Lab report window, renamed');
  expect(renamed.endTime).toBe('09:00');
  expect(without(renamed, 'title', 'updatedAt'), 'the end and every other field byte for byte').toBe(without(endOnly, 'title', 'updatedAt'));
});

// ---------- ED5: an undated event ----------

test('ED5. the undated event can be saved only with a date or as a task', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const { list: seeded } = await openFixture(page);
  const coffee = seeded.find((t) => t.title === 'Coffee with Alex');
  expect(coffee.due).toBe('');
  const dialog = await openEdit(page, 'Coffee with Alex');
  const f = fieldsOf(dialog);
  await expect(f.date).toHaveValue('');
  await f.title.fill('Coffee with Alex, renamed');
  await f.save.click();
  await expect(f.errors).toHaveText([TASK_WORDS.dateNeeded]);
  await expect(f.date).toBeFocused();
  await expect(dialog).toBeVisible();
  expect(await taskWrites(page)).toEqual([]);
  // as a task: no date needed, and the event fields stay stored
  await f.task.click();
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  const asTask = await itemOf(page, 'Coffee with Alex, renamed');
  expect(asTask).toMatchObject({ kind: 'task', due: '', dueTime: '09:30', location: 'Cafe Nero' });
  // ... and back to an event: the date is asked for again, and a date saves it
  const again = await openEdit(page, 'Coffee with Alex, renamed');
  await fieldsOf(again).event.click();
  await fieldsOf(again).save.click();
  await expect(fieldsOf(again).errors).toHaveText([TASK_WORDS.dateNeeded]);
  await fieldsOf(again).date.fill('2026-12-22');
  await fieldsOf(again).save.click();
  await expect(again).toHaveCount(0);
  expect(await itemOf(page, 'Coffee with Alex, renamed')).toMatchObject({ kind: 'event', due: '2026-12-22', dueTime: '09:30', location: 'Cafe Nero' });
  await expect(cardOfApp(page, 'Coffee with Alex, renamed').first().locator('.due')).toHaveText('Tue, Dec 22 • 9:30 AM');
});

// ---------- ED6: a read-only store ----------

test('ED6. a newer schema opens View event with the segment disabled and every control read-only', async ({ page }) => {
  // Changes on purpose in v1.4.1: `v2-future` stores `showCreated: true` (created lines on every card); ED6 is not about it, so it seeds `false`
  await seedFixtureLocal(page, 'v2-future', { local: withSettings(fixtureLocalOf('v2-future'), { showCreated: false }) });
  await page.addInitScript(STORAGE_SPY);
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const seeded = await rawList(page);
  const dialog = await openEdit(page, 'Item whose attachment has unknown fields');
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.viewEventTitle);
  const f = fieldsOf(dialog);
  await expect(dialog.locator('p.task-reason')).toHaveText(WORDS.readOnly['schema-newer']);
  await expect(f.task).toBeDisabled();
  await expect(f.event).toBeDisabled();
  await expect(f.event).toHaveAttribute('aria-pressed', 'true');
  for (const field of [f.title, f.location, f.date, f.start, f.end]) await expect(field).toHaveJSProperty('readOnly', true);
  await expect(f.start).toHaveValue('10:00');
  await expect(f.end).toHaveValue('11:00');
  await expect(f.save).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toHaveCount(2);
  await f.title.focus();
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).first().click();
  await expect(dialog).toHaveCount(0);
  expect(await rawList(page)).toBe(seeded);
  expect(await taskWrites(page)).toEqual([]);
});

// ---------- ED7: the keys ----------

test('ED7. Esc discards; Enter in Location and in a time input and Ctrl+Enter save', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await open(page, [item('t_a', 'Alpha')]);
  const seeded = await rawList(page);
  // Esc discards what was typed
  await newEventButton(page).click();
  let dialog = taskDialog(page);
  let f = fieldsOf(dialog);
  await f.title.fill('Never saved');
  await f.location.fill('Nowhere');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(newEventButton(page), 'the focus is back on the opener').toBeFocused();
  expect(await rawList(page)).toBe(seeded);
  expect(await taskWrites(page)).toEqual([]);

  // Enter in Location saves
  await newEventButton(page).click();
  dialog = taskDialog(page);
  f = fieldsOf(dialog);
  await f.title.fill('By Enter in Location');
  await f.location.fill('Room 1');
  await f.location.press('Enter');
  await expect(dialog).toHaveCount(0);
  expect(await itemOf(page, 'By Enter in Location')).toMatchObject({ kind: 'event', location: 'Room 1' });

  // Enter in a time input saves
  await newEventButton(page).click();
  dialog = taskDialog(page);
  f = fieldsOf(dialog);
  await f.title.fill('By Enter in a time');
  await f.start.fill('18:30');
  await f.start.press('Enter');
  await expect(dialog).toHaveCount(0);
  expect(await itemOf(page, 'By Enter in a time')).toMatchObject({ kind: 'event', dueTime: '18:30' });

  // Ctrl+Enter saves from Location
  await newEventButton(page).click();
  dialog = taskDialog(page);
  f = fieldsOf(dialog);
  await f.title.fill('By Ctrl+Enter');
  await f.location.fill('Hall');
  await f.location.press('ControlOrMeta+Enter');
  await expect(dialog).toHaveCount(0);
  expect(await itemOf(page, 'By Ctrl+Enter')).toMatchObject({ kind: 'event', location: 'Hall' });
  expect((await storedList(page)).map((t) => t.title)).toEqual(['By Ctrl+Enter', 'By Enter in a time', 'By Enter in Location', 'Alpha']);
  expect(await cardTitles(page, 'active')).toEqual(['By Ctrl+Enter', 'By Enter in a time', 'By Enter in Location', 'Alpha']);
});

// ---------- ED8: 320 px ----------

test('ED8. a long title and location and both times: no horizontal overflow in the event dialog at 390 and 320 px', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await open(page, [item('t_a', 'Alpha')]);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 });
    await newEventButton(page).click();
    const dialog = taskDialog(page);
    const f = fieldsOf(dialog);
    await f.title.fill('W'.repeat(300));
    await f.location.fill(`${'L'.repeat(150)} ${'M'.repeat(150)}`);
    await f.start.fill('12:00');
    await f.end.fill('13:00');
    await f.save.evaluate((el) => el.scrollIntoView());
    const over = await dialog.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const body = el.querySelector('.dlg-body');
      const wide = [...el.querySelectorAll('*')].filter((n) => n.getBoundingClientRect().right > box.right + 1 && getComputedStyle(n).position !== 'fixed').map((n) => n.className || n.tagName);
      return { scroll: el.scrollWidth - el.clientWidth, body: body.scrollWidth - body.clientWidth, page: Math.max(0, document.documentElement.scrollWidth - window.innerWidth), wide };
    });
    expect(over, `no overflow at ${width}px`).toEqual({ scroll: 0, body: 0, page: 0, wide: [] });
    // the time row's two inputs and the word between them are inside the dialog
    const [dlg, a, b] = await Promise.all([dialog, f.start, f.end].map((l) => l.boundingBox()));
    for (const box of [a, b]) {
      expect(box.x, `${width} px: a time input starts inside the dialog`).toBeGreaterThanOrEqual(dlg.x);
      expect(box.x + box.width, `${width} px: a time input ends inside the dialog`).toBeLessThanOrEqual(dlg.x + dlg.width);
    }
    await f.cancel.click();
    await expect(dialog).toHaveCount(0);
  }
});
