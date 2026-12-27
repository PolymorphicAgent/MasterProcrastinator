// Events beside classic 1.1 (v1.4.0, the brief's ET1 to ET8; roadmap sections 4.2, 4.3, 4.4 and 4.6): classic shows an event as a task card and edits, completes and
// date-clears it without touching what it does not know (`kind`, `dueTime`, `endTime`, `location`, `reminders`, unknown fields); the new app takes classic's writes
// from the `storage` event (the Past section, `Dismissed`, an undated event stays an event); its own Dismiss, its Undo and its Clear past & dismissed events leave the
// seal intact, so classic asks nothing; and the two export formats carry every event field in both directions. Two pages of one context: tab A is the app at
// `REAL_URL`, tab B is classic 1.1 at `CLASSIC_URL` (`openClassic`, without WebGL). Real mode; the three Chromium projects (the specs of the rig are not `@smoke`).
//
// **The clock is the context's**: `context.clock.setFixedTime(2026-12-19 10:00)` before tab A opens (`page.clock` is the context's, so classic's tab shares it), so a
// date's section and classic's "due today" and "overdue" read the same in every run. What the fixture `v2-events` puts where at that moment is in events-list.spec.js.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   ET1  the dialog never sending `endTime` (the new event is stored without its end)
//   ET2  the list not redrawn on a store change, which a `storage` event is (the badge and the label stay); ET6b fails on it too
//   ET3  the clock writing `completed: true` on an over event (classic then shows it completed, not overdue)
//   ET4  "event" decided by `due !== ''` (an event whose date classic cleared turns into a task card)
//   ET5  an Undo that writes the whole item (classic's title is overwritten)
//   ET6  a `missing` result that says nothing (no toast)
//   ET7  `clearPastEvents` writing the list without the seal (classic's Put back opens)
//   ET8  an import that drops `endTime`

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { sealOf } from '../../helpers/seal.js';
import { countQuestions } from '../classic/store-support.js';
import { answerDialogs } from '../classic/tasks-support.js';
import { exportJson } from '../classic/files-support.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { DATA_WORDS } from '../../../src/ui/data-model.js';
import { TASK_WORDS } from '../../../src/ui/task-model.js';
import {
  cardOfApp, cardTitles, downloadOf, noWebGL, openData, pastSummary, seedApp, seedList, storedList, storeIdle, taskDialog,
} from './support.js';
import {
  STORAGE_SPY, classicCard, classicEdit, classicTitles, freshContext, openA, openClassic, setChecked, spyLog, storedItem,
} from './tabs-support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NOW = new Date(2026, 11, 19, 10, 0, 0);
const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });
/** An event of the matrix's day (Sat 2026-12-19 10:00): `extra` overrides. */
const event = (id, title, extra = {}) => item(id, title, { kind: 'event', due: '2026-12-19', updatedAt: 1797264000000, completedAt: null, ...extra });
/** The item `Team sync`: today 14:00 to 16:00, a place, `reminders` and a field no version knows. */
const SYNC = () => event('t_sync', 'Team sync', { dueTime: '14:00', endTime: '16:00', location: 'Room 204', reminders: [60, 1440], x_future: { keep: [1, { a: 'b' }] } });
/** Over and not dismissed (18 Dec 09:00 to 10:00), and dismissed and over (10 Dec). */
const OVER = () => event('t_over', 'Office hours', { due: '2026-12-18', dueTime: '09:00', endTime: '10:00', location: 'Room 12' });
const GONE = () => event('t_gone', 'Study group', { due: '2026-12-10', dueTime: '17:00', completed: true, completedAt: 1796000000000 });

const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const undoButton = (page) => page.locator('.toast').getByRole('button', { name: 'Undo', exact: true });
const rawList = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];
const taskWrites = async (page) => (await spyLog(page)).filter((w) => w.key === 'hw.tasks' || w.key === 'hw.tasksSeal');
const titlesAre = (page, section, expected) => expect.poll(() => cardTitles(page, section), { message: `the ${section} cards` }).toEqual(expected);
const dismissOf = (page, title) => page.getByRole('button', { name: WORDS.dismissLabel(title), exact: true });
const restoreOf = (page, title) => page.getByRole('button', { name: WORDS.restoreLabel(title), exact: true });
const without = (obj, ...keys) => Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k)));
const sorted = (list) => [...list].sort();

/** Click a button of a card's bar (the bar shows on hover: the card is hovered first). */
async function clickBar(page, title, button) {
  await cardOfApp(page, title).first().hover();
  await button.click();
}

/** Seed `list` (sealed, the seen keys), pin the context's clock, and open tab A (the Storage spy on) and classic (tab B). Resolves `{ b }`. */
async function openBoth(page, context, list, { stale = false } = {}) {
  await seedList(page, list);
  await page.addInitScript(STORAGE_SPY);
  await context.clock.setFixedTime(NOW);
  await openA(page, { stale });
  const b = await openClassic(context);
  await expect(b.locator('.todo-item')).toHaveCount(list.length);
  return { b };
}

// ---------- ET1: classic shows and edits an event made in A ----------

test('ET1. an event made in A is a task card in classic; a classic title edit keeps kind, dueTime, endTime, location, reminders and the unknown fields', async ({ page, context }) => {
  const { b } = await openBoth(page, context, [SYNC(), item('t_task', 'A plain task')]);
  const seeded = await storedItem(page, 't_sync');

  // A makes an event: ＋ Event, the date is today's, times and a place
  await page.getByRole('button', { name: 'New event', exact: true }).click();
  const dialog = taskDialog(page);
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.newEventTitle);
  await dialog.getByRole('textbox', { name: 'Title', exact: true }).fill('Made in A');
  await dialog.getByRole('textbox', { name: 'Location', exact: true }).fill('Lab 3');
  await dialog.getByLabel('Start time', { exact: true }).fill('11:15');
  await dialog.getByLabel('End time', { exact: true }).fill('12:00');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const made = (await storedList(page))[0];
  expect(made).toMatchObject({ kind: 'event', title: 'Made in A', due: '2026-12-19', dueTime: '11:15', endTime: '12:00', location: 'Lab 3' });

  // classic hears it and draws a task card: a checkbox, the title, the date with its relative text, the edit and delete buttons, nothing of an event
  await expect(classicCard(b, 'Made in A')).toBeVisible();
  const card = classicCard(b, 'Made in A');
  await expect(card.locator('.check')).toBeVisible();
  await expect(card.locator('.due')).toHaveText('Dec 19, 2026 • due today');
  await expect(card.locator('.edit-btn')).toBeVisible();
  await expect(card.locator('.delete-btn')).toBeVisible();
  await expect(card.locator('.evmark, .datebadge, .evtag')).toHaveCount(0);
  expect(await classicTitles(b)).toEqual(['Made in A', 'Team sync', 'A plain task']);

  // a title edit in classic keeps every field it does not know, on the seeded event and on the one A made
  const madeBefore = await storedItem(page, made.id);
  await classicEdit(b, 'Team sync', { title: 'Team sync (classic)' });
  await classicEdit(b, 'Made in A', { title: 'Made in A (classic)' });
  for (const [before, title] of [[seeded, 'Team sync (classic)'], [madeBefore, 'Made in A (classic)']]) {
    const after = await storedItem(page, before.id);
    expect(after.title).toBe(title);
    expect(without(after, 'title', 'updatedAt'), `${before.id}: every other field is as it was`).toEqual(without(before, 'title', 'updatedAt'));
    expect(after.updatedAt, 'a content change stamps updatedAt').toBeGreaterThanOrEqual(before.updatedAt);
  }
  expect(Object.keys(await storedItem(page, 't_sync'))).toEqual(expect.arrayContaining(['kind', 'dueTime', 'endTime', 'location', 'reminders', 'x_future']));
  // and A shows the new titles as events
  await expect(cardOfApp(page, 'Team sync (classic)').first().locator('.evtag')).toHaveText('Event');
  await expect(cardOfApp(page, 'Made in A (classic)').first().locator('.evtag')).toHaveText('Event');
});

// ---------- ET2: classic edits the date ----------

test('ET2. classic edits the date: A redraws the badge and the label from the storage event and writes nothing', async ({ page, context }) => {
  const { b } = await openBoth(page, context, [SYNC(), item('t_task', 'A plain task')]);
  const card = cardOfApp(page, 'Team sync').first();
  await expect(card.locator('.datebadge span')).toHaveText('19');
  await expect(card.locator('.due')).toHaveText('Sat, Dec 19 • 2:00 PM – 4:00 PM');
  await storeIdle(page);
  const writes = (await taskWrites(page)).length;

  await classicEdit(b, 'Team sync', { due: '2026-12-24' });
  await expect(card.locator('.datebadge span')).toHaveText('24');
  await expect(card.locator('.datebadge b')).toHaveText('DEC');
  await expect(card.locator('.due')).toHaveText('Thu, Dec 24 • 2:00 PM – 4:00 PM');
  await expect(card.locator('.evtag')).toHaveText('Event');
  expect((await storedItem(page, 't_sync')).due).toBe('2026-12-24');
  expect((await taskWrites(page)).length, 'A heard it and wrote nothing').toBe(writes);
});

// ---------- ET3: classic completes and un-completes ----------

test('ET3. classic completes an event: Past, Dismissed, with Restore; un-completes it: Active again; an over event it un-completes stays Past; an over event is an overdue task in classic', async ({ page, context }) => {
  const { b } = await openBoth(page, context, [SYNC(), OVER(), GONE(), item('t_task', 'A plain task')]);
  await titlesAre(page, 'active', ['Team sync', 'A plain task']);
  await titlesAre(page, 'past', ['Office hours', 'Study group']);
  await pastSummary(page).click(); // a closed accordion's cards are out of the accessibility tree
  await expect(cardOfApp(page, 'Office hours').first().locator('.evtag')).toHaveText('Past event');
  await expect(cardOfApp(page, 'Study group').first().locator('.evtag')).toHaveText('Dismissed');
  await expect(restoreOf(page, 'Study group'), 'dismissed and over: no Restore').toHaveCount(0);

  // classic shows the over, undismissed event as an overdue task in its Active list, not completed
  const office = classicCard(b, 'Office hours');
  await expect(office.locator('.due')).toHaveText('Dec 18, 2026 • overdue');
  await expect(office.locator('.check')).not.toBeChecked();
  await expect(b.locator('#todoList').locator('.todo-item', { has: b.locator('.title', { hasText: /^Office hours$/ }) })).toHaveCount(1);

  // classic completes the upcoming event: A shows it in Past as Dismissed, with Restore
  await setChecked(classicCard(b, 'Team sync').locator('.check'), true);
  await titlesAre(page, 'past', ['Team sync', 'Office hours', 'Study group']);
  await titlesAre(page, 'active', ['A plain task']);
  const dismissed = cardOfApp(page, 'Team sync').first();
  await expect(dismissed.locator('.evtag')).toHaveText('Dismissed');
  await expect(dismissed.locator('.evmark')).toHaveText('⊘');
  await expect(restoreOf(page, 'Team sync')).toBeVisible();
  expect((await storedItem(page, 't_sync')).completed).toBe(true);

  // classic un-completes it: back in Active
  await setChecked(classicCard(b, 'Team sync').locator('.check'), false);
  await titlesAre(page, 'active', ['Team sync', 'A plain task']);
  await titlesAre(page, 'past', ['Office hours', 'Study group']);
  await expect(cardOfApp(page, 'Team sync').first().locator('.evtag')).toHaveText('Event');

  // classic un-completes the dismissed over event: it stays in Past, now as a past event, with no Restore
  await setChecked(classicCard(b, 'Study group').locator('.check'), false);
  await expect(cardOfApp(page, 'Study group').first().locator('.evtag')).toHaveText('Past event');
  await titlesAre(page, 'past', ['Office hours', 'Study group']);
  await expect(restoreOf(page, 'Study group')).toHaveCount(0);
  expect((await storedItem(page, 't_gone')).completed).toBe(false);
  // A wrote nothing of its own meanwhile: the over event was never written as completed
  expect((await storedItem(page, 't_over')).completed, 'the clock writes nothing').toBe(false);
  expect(await taskWrites(page)).toEqual([]);
  await expect(office.locator('.due')).toHaveText('Dec 18, 2026 • overdue');
});

// ---------- ET4: classic clears the date ----------

test('ET4. classic clears an event\'s date: A shows an undated event in Active, never a task; a date set in A is a normal save', async ({ page, context }) => {
  const { b } = await openBoth(page, context, [SYNC(), item('t_task', 'A plain task')]);
  await classicEdit(b, 'Team sync', { due: '' });
  expect((await storedItem(page, 't_sync')).due).toBe('');
  const card = cardOfApp(page, 'Team sync').first();
  await expect(card.locator('.due')).toHaveText('No date • set a date');
  await expect(card.locator('.datebadge b')).toHaveText('---');
  await expect(card.locator('.datebadge span')).toHaveText('?');
  await expect(card.locator('.evtag')).toHaveText('Event');
  await expect(card.locator('.evmark')).toHaveText('◷');
  await expect(card.getByRole('checkbox'), 'an event never gets a checkbox').toHaveCount(0);
  await titlesAre(page, 'active', ['Team sync', 'A plain task']);
  await expect(page.locator('#progress-text'), 'an event is not in x / y').toHaveText('0 / 1 done');

  // a date set in A: the dialog asks for it, the save is a normal one (its seal, the other fields kept), and classic shows it
  const dialog = await (async () => {
    await card.hover();
    await card.getByRole('button', { name: 'Edit Team sync', exact: true }).click();
    const d = taskDialog(page);
    await expect(d).toBeVisible();
    return d;
  })();
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.editEventTitle);
  await dialog.getByLabel('Date', { exact: true }).fill('2026-12-26');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const saved = await storedItem(page, 't_sync');
  expect(saved).toMatchObject({ kind: 'event', due: '2026-12-26', dueTime: '14:00', endTime: '16:00', location: 'Room 204', reminders: [60, 1440], x_future: { keep: [1, { a: 'b' }] } });
  const raw = await rawList(page);
  expect((await readLocal(page, ['hw.tasksSeal']))['hw.tasksSeal'], 'the seal of the exact text').toBe(sealOf(raw));
  expect((await readLocal(page, ['hw.tasksSealBroken']))['hw.tasksSealBroken'] ?? null).toBeNull();
  await expect(classicCard(b, 'Team sync').locator('.due')).toHaveText('Dec 26, 2026 • in 7 days');
  await expect(card.locator('.due')).toHaveText('Sat, Dec 26 • 2:00 PM – 4:00 PM');
});

// ---------- ET5: A dismisses, classic edits, A's Undo ----------

test('ET5. A dismisses, classic edits the title, A\'s Undo restores only completed and completedAt: the title stays', async ({ page, context }) => {
  const { b } = await openBoth(page, context, [SYNC(), item('t_task', 'A plain task')]);
  const seeded = await storedItem(page, 't_sync');
  await clickBar(page, 'Team sync', dismissOf(page, 'Team sync'));
  await expect(toastOf(page)).toHaveText(`${WORDS.dismissed('Team sync')}Undo`);
  const dismissed = await storedItem(page, 't_sync');
  expect(dismissed).toMatchObject({ completed: true, completedAt: NOW.getTime() });
  await toastOf(page).hover(); // the pointer rests on the toast: its timer is paused while classic works
  await expect(classicCard(b, 'Team sync').locator('.check')).toBeChecked();

  await classicEdit(b, 'Team sync', { title: 'Team sync (renamed in classic)' });
  await titlesAre(page, 'past', ['Team sync (renamed in classic)']);
  await expect(toastOf(page), 'the toast and its Undo are still there').toHaveText(`${WORDS.dismissed('Team sync')}Undo`);
  const renamed = await storedItem(page, 't_sync');
  expect(renamed.title).toBe('Team sync (renamed in classic)');
  expect(renamed.completed).toBe(true);

  await undoButton(page).click();
  await titlesAre(page, 'active', ['Team sync (renamed in classic)', 'A plain task']);
  await titlesAre(page, 'past', []);
  const back = await storedItem(page, 't_sync');
  expect(back.title, 'classic\'s title is kept').toBe('Team sync (renamed in classic)');
  expect(back.completed).toBe(seeded.completed);
  expect(back.completedAt).toBe(seeded.completedAt);
  expect(without(back, 'updatedAt'), 'every other field is as classic left it').toEqual({ ...without(renamed, 'updatedAt'), completed: seeded.completed, completedAt: seeded.completedAt });
  // classic follows: the card is un-completed and carries its own title
  await expect(classicCard(b, 'Team sync (renamed in classic)').locator('.check')).not.toBeChecked();
});

// ---------- ET6: a stale A, and a Past event classic deletes ----------

test('ET6. a stale A dismisses an event classic deleted: the item is missing, nothing is written', async ({ page, context }) => {
  const { b } = await openBoth(page, context, [SYNC(), OVER(), GONE(), item('t_task', 'A plain task')], { stale: true });
  const dialogs = answerDialogs(b, true);
  await classicCard(b, 'Team sync').locator('.delete-btn').click();
  await expect.poll(async () => (await storedList(page)).map((t) => t.title)).toEqual(['Office hours', 'Study group', 'A plain task']);
  expect(dialogs.map((d) => d.message)).toEqual(['Delete this task?']);
  const after = await rawList(page);

  await titlesAre(page, 'active', ['Team sync', 'A plain task']); // A heard nothing
  await clickBar(page, 'Team sync', dismissOf(page, 'Team sync'));
  await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.missing); // Changes on purpose in v1.9.0: Report this
  await expect(toastOf(page)).toHaveClass(/toast-error/);
  expect(await taskWrites(page), 'A wrote nothing').toEqual([]);
  expect(await rawList(page), 'the stored list is what classic left').toBe(after);
});

test('ET6b. classic deletes an over event that is in A\'s Past: A\'s count drops by one from the storage event and its cards follow', async ({ page, context }) => {
  const { b } = await openBoth(page, context, [SYNC(), OVER(), GONE(), item('t_task', 'A plain task')]);
  await expect(pastSummary(page)).toHaveText(WORDS.pastSummary(2));
  const dialogs = answerDialogs(b, true);
  await classicCard(b, 'Office hours').locator('.delete-btn').click();
  await expect(pastSummary(page)).toHaveText(WORDS.pastSummary(1));
  await titlesAre(page, 'past', ['Study group']);
  await titlesAre(page, 'active', ['Team sync', 'A plain task']);
  expect(dialogs).toHaveLength(1);
  expect(await taskWrites(page)).toEqual([]);
});

// ---------- ET7: A's Clear past & dismissed events and its Undo; classic's own Clear completed ----------

test('ET7. A\'s Clear past & dismissed events and its Undo while classic is open: classic shows the stored list, asks nothing, no seal marker; classic\'s Clear completed keeps every event', async ({ page, context }) => {
  const { list } = await seedApp(page, 'v2-events');
  await page.addInitScript(STORAGE_SPY);
  await context.clock.setFixedTime(NOW);
  await openA(page);
  const b = await openClassic(context);
  await expect(b.locator('.todo-item')).toHaveCount(list.length);
  await countQuestions(b);
  const seeded = await rawList(page);
  const gone = ['Office hours', 'Career fair', 'Study group', 'Lab report window']; // the four past or dismissed events of `v2-events` at NOW

  const dialog = await openData(page, 'completed');
  await dialog.getByRole('button', { name: DATA_WORDS.clearEvents, exact: true }).click();
  await expect(toastOf(page)).toContainText('Cleared 4 past or dismissed events');
  const after = await storedList(page);
  expect(after.map((t) => t.title)).toEqual(list.map((t) => t.title).filter((t) => !gone.includes(t)));
  await expect.poll(async () => sorted(await classicTitles(b)), 'classic shows the stored list').toEqual(sorted(after.map((t) => t.title)));
  await expect(b.locator('#putBackDialog')).toBeHidden();
  await storeIdle(page);

  await undoButton(page).click();
  await expect.poll(() => rawList(page), 'the Undo gives the list back byte for byte').toBe(seeded);
  await expect.poll(async () => sorted(await classicTitles(b))).toEqual(sorted(list.map((t) => t.title)));
  await expect(b.locator('#putBackDialog')).toBeHidden();
  expect(await b.evaluate(() => window.__questions), 'classic never asked to put its list back').toBe(0);
  expect((await readLocal(page, ['hw.tasksSealBroken']))['hw.tasksSealBroken'] ?? null, 'no seal marker').toBeNull();
  expect((await readLocal(page, ['hw.tasksSeal']))['hw.tasksSeal']).toBe(sealOf(seeded));

  // classic's own Clear completed removes the completed task and keeps every event (dismissed ones included) and every note
  const dialogs = answerDialogs(b, true);
  await b.locator('#clearCompletedBtn').click();
  await expect.poll(async () => (await storedList(page)).length).toBe(list.length - 1);
  expect(dialogs.map((d) => d.message)).toEqual(['Clear all completed tasks?']);
  const kept = await storedList(page);
  expect(kept.map((t) => t.title)).toEqual(list.map((t) => t.title).filter((t) => t !== 'Return library books'));
  expect(kept.filter((t) => t.kind === 'event').map((t) => t.id)).toEqual(list.filter((t) => t.kind === 'event').map((t) => t.id));
  expect(kept.filter((t) => t.kind === 'event' && t.completed).length, 'the dismissed events are still there').toBe(2);
  expect(b.isClosed()).toBe(false);
  expect(await b.evaluate(() => window.__questions)).toBe(0);
  // A follows classic's clear, and its Past count did not change
  await expect(pastSummary(page)).toHaveText(WORDS.pastSummary(4));
});

// ---------- ET8: export and import, both formats, both directions ----------

/** The titles of A's three sections (Active, Completed, Past), each sorted (a merge may order the stored list differently). */
const sectionsOf = async (page) => ({
  active: sorted(await cardTitles(page, 'active')), completed: sorted(await cardTitles(page, 'completed')), past: sorted(await cardTitles(page, 'past')),
});

test('ET8. classic\'s export (v1 format) imported by A, and A\'s export (v2) imported by classic: every event field survives, and each event is in the section the clock gives it', async ({ page, context, browser }, testInfo) => {
  const { list } = await seedApp(page, 'v2-events');
  await context.clock.setFixedTime(NOW);
  await openA(page);
  const sections = await sectionsOf(page);
  expect(sections.past, 'the four past or dismissed events').toEqual(sorted(['Office hours', 'Career fair', 'Study group', 'Lab report window']));
  expect(sections.completed).toEqual(sorted(['A finished note from a later version', 'Return library books']));
  expect(sections.active).toHaveLength(11);
  const events = list.filter((t) => t.kind === 'event');
  expect(events).toHaveLength(12);

  // classic exports the list (v1 format): the download is kept
  const b = await openClassic(context);
  await expect(b.locator('.todo-item')).toHaveCount(list.length);
  const exported = await exportJson(b);
  expect(exported.json.version).toBe(1);
  expect(exported.json.tasks.filter((t) => t.kind === 'event').map((t) => t.id)).toEqual(events.map((t) => t.id));

  // a fresh context holds nothing: A imports the file (Merge), and a second import adds nothing
  const second = await freshContext(browser, testInfo, NOW);
  let v2Text;
  try {
    const one = await second.context.newPage();
    await seedList(one, []);
    await openA(one);
    await expect(one.locator('#app')).toHaveAttribute('data-count', '0');
    const pick = async (text) => {
      const panel = (await one.getByRole('dialog', { name: 'Settings', exact: true }).count()) === 0 ? await openData(one, 'import') : one.getByRole('dialog', { name: 'Settings', exact: true });
      const [chooser] = await Promise.all([one.waitForEvent('filechooser'), panel.getByRole('button', { name: 'Import a file…', exact: true }).click()]);
      await chooser.setFiles({ name: 'todo-list.json', mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') });
      const dlg = one.locator('dialog.mp-import');
      await expect(dlg).toBeVisible();
      return dlg;
    };
    const dlg = await pick(exported.text);
    await dlg.getByRole('button', { name: 'Merge', exact: true }).click();
    await expect(dlg).toHaveCount(0);
    await expect(toastOf(one)).toContainText(`Imported: ${list.length} new.`);
    const imported = await storedList(one);
    expect(imported).toHaveLength(list.length);
    for (const e of events) {
      const got = imported.find((t) => t.id === e.id);
      expect(got, `${e.id} is stored`).toBeTruthy();
      // every field of the file is stored as it is in the file (the same values as classic held)
      expect(got, `${e.id}: the stored event equals the file's`).toEqual(exported.json.tasks.find((t) => t.id === e.id));
      for (const field of ['kind', 'due', 'dueTime', 'endTime', 'location', 'reminders', 'completed', 'completedAt', 'x_future']) {
        expect(got[field], `${e.id}.${field}`).toEqual(e[field]);
      }
    }
    expect(await sectionsOf(one), 'each event is in the section the clock gives it').toEqual(sections);

    const stored = await rawList(one);
    const again = await pick(exported.text);
    await expect(again).toContainText('Merge: ' + list.length + ' unchanged.');
    await again.getByRole('button', { name: 'Merge', exact: true }).click();
    await expect(again).toHaveCount(0);
    await expect(toastOf(one)).toHaveText('Nothing to import: your tasks already match this file.');
    expect(await rawList(one), 'a second Merge adds nothing').toBe(stored);

    // A's own export (v2), from the Settings dialog that is still open
    const dataDialog = one.getByRole('dialog', { name: 'Settings', exact: true });
    const got = await downloadOf(one, () => dataDialog.getByRole('button', { name: /^Export all tasks/ }).click());
    const file = JSON.parse(got.text);
    expect(file.version).toBe(2);
    v2Text = got.text;
    for (const e of events) expect(file.tasks.find((t) => t.id === e.id), `${e.id} is in A's export`).toEqual(imported.find((t) => t.id === e.id));
    expect(imported.length).toBe(file.tasks.length);
    second.guard.assertClean();
  } finally {
    await second.context.close();
  }

  // a third context holds an older list: classic imports A's v2 file over it (Replace), and A then shows the same sections
  const third = await freshContext(browser, testInfo, NOW);
  try {
    const c = await third.context.newPage();
    await seedList(c, [item('t_old', 'An old task')]);
    await c.goto(CLASSIC_URL);
    await expect(c.locator('.todo-item')).toHaveCount(1);
    const dialogs = answerDialogs(c, true);
    await c.setInputFiles('#importFile', { name: 'todo-list.json', mimeType: 'application/json', buffer: Buffer.from(v2Text, 'utf8') });
    await expect(c.locator('.todo-item')).toHaveCount(list.length);
    expect(dialogs.map((d) => d.message)).toEqual(['Importing will OVERWRITE your current tasks. This is not reversible. Continue?']);
    const replaced = await storedList(c);
    expect(sorted(replaced.map((t) => t.id)), 'every item arrives (the order is the file\'s: A\'s merge placed them)').toEqual(sorted(list.map((t) => t.id)));
    for (const e of events) {
      const got = replaced.find((t) => t.id === e.id);
      for (const field of ['kind', 'due', 'dueTime', 'endTime', 'location', 'reminders', 'completed', 'completedAt', 'x_future']) {
        expect(got[field], `classic's import keeps ${e.id}.${field}`).toEqual(e[field]);
      }
    }
    const aThird = await third.context.newPage();
    await openA(aThird);
    expect(await sectionsOf(aThird), 'A shows the same sections after classic\'s import').toEqual(sections);
    third.guard.assertClean();
  } finally {
    await third.context.close();
  }
});
