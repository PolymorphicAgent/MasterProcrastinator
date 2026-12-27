// The calendar beside classic 1.1 and beside another tab of the new app (v1.5.0, the brief's CT1 to CT4; v1.5.1's CT5 and CT6 for the week; v1.5.2's CT7 to CT9 for the drag; roadmap sections
// 4.3, 4.4 and 4.6): the month takes another tab's writes from the `storage` event and writes nothing itself, so classic is never asked to put its list back; a chip keeps the focus and stays
// the same element while its item changes; each tab keeps its own view; a stale tab's chip of an item that is gone saves nothing. A drag (v1.5.2) is checked against what another tab did
// while the chip was held, while the move waited for the lock, and after it (the Undo). Tab A is the app at `REAL_URL` with the view stored as `calendar`;
// tab B is classic 1.1 at `CLASSIC_URL` (CT1, CT4, CT5, CT7, CT8) or a second tab of the app (CT2, CT3, CT6, CT9). Real mode, no WebGL, the three Chromium projects. CT5 and CT6 open in
// the stored Week and press › once: their strip is Dec 21 to 27, the week after the clock's (Dec 14 to 20).
//
// **The clock is the context's**: `context.clock.setFixedTime(2026-12-19 10:00)` before tab A opens, so both tabs share it.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   CT1  the month not drawn again when the store changes; a time shown on an item whose date classic cleared; a draw that writes to storage
//   CT2  no focus rule (a re-dated chip loses the focus); a changed item's chip built again instead of updated
//   CT3  the switch following the view's control; a page that is shown again taking the stored view
//   CT4  a `missing` save that asks nothing; the focus not back on the chip when its dialog closes
//   CT5  the week not drawn again when the store changes; a day kept from the last draw not filled again; a store change sending the week back to this week
//   CT6  no focus rule (a re-dated row loses the focus); a changed item's row built again instead of updated; the mode taken from the control at each draw
//   CT7  a draw during a drag; no draw after it; the hidden list waiting for any drag; a write that brings the old title back; `from` ignored (both CT7 tests); a deleted item refused without a word
//   CT8  an Undo that ignores a later change; an Undo that brings the old title back; a move that writes nothing
//   CT9  `from` checked against the page's list before the lock only; no one-move-at-a-time rule; no busy sign; an Undo that says nothing about a deleted item

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal } from '../../helpers/seed.js';
import { countQuestions, questionsAsked } from '../classic/store-support.js';
import { CALENDAR_WORDS } from '../../../src/ui/calendar/model.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { TASK_WORDS } from '../../../src/ui/task-model.js';
import { cardOfApp, cardTitles, cellOf, chipOf, dayOf, dragChip, noWebGL, seedList, storeIdle, storedList, storedSettings, taskDialog, waitBooted } from './support.js';
import {
  STORAGE_SPY, addClassicTask, classicCard, classicDelete, classicEdit, openA, openClassic, openV2, pageShown, setChecked, spyLog, storedItem, taskWrites,
} from './tabs-support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NOW = new Date(2026, 11, 19, 10, 0, 0);
const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });
/** A timed task and a timed event, and three date-only tasks, each on its own day of December 2026. */
const LIST = () => [
  item('t_ct_report', 'Timed report', { due: '2026-12-21', dueTime: '15:00' }),
  item('t_ct_sync', 'Team sync', { kind: 'event', due: '2026-12-19', dueTime: '14:00', endTime: '16:00' }),
  item('t_ct_desk', 'Clean the desk', { due: '2026-12-22' }),
  item('t_ct_essay', 'Essay', { due: '2026-12-23' }),
  item('t_ct_call', 'Call the bank', { due: '2026-12-29' }),
];

/** The chips of a day of the grid. */
const chipsIn = (page, date) => cellOf(page, date).locator('button.chip');
const undatedList = (page) => page.locator('#calendar').getByRole('list', { name: CALENDAR_WORDS.undatedNote, exact: true });
const titleOf = (page) => page.locator('#calendar .cal-title');
const switchButton = (page, view) => page.getByRole('group', { name: CALENDAR_WORDS.view, exact: true }).getByRole('button', { name: CALENDAR_WORDS[view], exact: true });
const rawList = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];

/** The page shows the month: `#app`'s `data-view`, the pressed button, the grid on the screen and the list not. */
async function expectCalendar(page) {
  await expect(page.locator('#app')).toHaveAttribute('data-view', 'calendar');
  await expect(switchButton(page, 'calendar')).toHaveAttribute('aria-pressed', 'true');
  await expect(switchButton(page, 'list')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#calendar table.cal-grid')).toBeVisible();
  await expect(page.locator('#list')).toBeHidden();
}

/** Seed `list` with the stored view `calendar`, fix the context's clock and open tab A (the Storage spy on) on the month. */
async function openCalendar(page, context, list, { stale = false } = {}) {
  await seedList(page, list, { local: { 'mp.settings': { view: 'calendar' } } });
  await page.addInitScript(STORAGE_SPY);
  await context.clock.setFixedTime(NOW);
  await openA(page, { stale });
  await expectCalendar(page);
}

/** `store[op](...args)` in the page (another tab's write, by the operation its own dialogs and buttons use); the write must be made. */
async function storeWrite(page, op, ...args) {
  const status = await page.evaluate(async ([name, values]) => {
    const { boot } = await import('/src/main.js');
    return (await (await boot).store[name](...values)).status;
  }, [op, args]);
  expect(status, op).toBe('written');
}

// ---------- CT1: classic writes, the month follows ----------

test('CT1. classic adds, retitles, re-dates, completes, deletes and clears a date: the chips follow, this tab writes nothing and classic asks nothing', async ({ page, context }) => {
  await openCalendar(page, context, LIST());
  const b = await openClassic(context);
  await expect(b.locator('.todo-item')).toHaveCount(LIST().length);
  await countQuestions(b);
  await storeIdle(page);
  const written = (await spyLog(page)).length;
  await expect(chipsIn(page, '2026-12-21')).toHaveText(['3pm Timed report']);

  await addClassicTask(b, { title: 'Added in classic', due: '2026-12-24' });
  await expect(chipsIn(page, '2026-12-24')).toHaveText(['Added in classic']);

  await classicEdit(b, 'Timed report', { title: 'Report (classic)' });
  await expect(chipsIn(page, '2026-12-21')).toHaveText(['3pm Report (classic)']);

  await classicEdit(b, 'Report (classic)', { due: '2026-12-28' });
  await expect(chipsIn(page, '2026-12-28')).toHaveText(['3pm Report (classic)']);
  await expect(chipsIn(page, '2026-12-21')).toHaveCount(0);

  await setChecked(classicCard(b, 'Essay').locator('.check'), true);
  await expect(chipsIn(page, '2026-12-23')).toHaveText(['Essay, completed']);
  await expect(chipsIn(page, '2026-12-23')).toHaveClass('chip done');

  const dialogs = await classicDelete(b, 'Clean the desk');
  await expect(chipsIn(page, '2026-12-22')).toHaveCount(0);
  await expect(chipOf(page.locator('#calendar'), 'Clean the desk')).toHaveCount(0);

  // a cleared date: the chip goes to the undated note without its time (classic leaves `dueTime` and `endTime` in the item), a task's and an event's
  await classicEdit(b, 'Report (classic)', { due: '' });
  await expect(undatedList(page).locator('button.chip')).toHaveText(['Report (classic)']);
  await expect(chipsIn(page, '2026-12-28')).toHaveCount(0);
  await classicEdit(b, 'Team sync', { due: '' });
  await expect(undatedList(page).locator('button.chip'), 'in stored order').toHaveText(['Report (classic)', '◷ Team sync, event']);
  await expect(chipsIn(page, '2026-12-19')).toHaveCount(0);
  const stored = await storedList(page);
  expect(stored.find((t) => t.id === 't_ct_report')).toMatchObject({ due: '', dueTime: '15:00' });
  expect(stored.find((t) => t.id === 't_ct_sync')).toMatchObject({ kind: 'event', due: '', dueTime: '14:00', endTime: '16:00' });

  await storeIdle(page);
  expect((await spyLog(page)).slice(written), 'this tab wrote nothing').toEqual([]);
  expect(dialogs.map((d) => d.message)).toEqual(['Delete this task?']);
  expect(await questionsAsked(b), 'classic never asked to put its list back').toBe(0);
  await expect(b.locator('#putBackDialog')).toBeHidden();
});

// ---------- CT2: a second tab of the app, and the focus ----------

test('CT2. another tab of the app writes: the chips follow, this tab writes nothing, and the focused chip keeps the focus and stays the same element', async ({ page, context }) => {
  await openCalendar(page, context, LIST());
  const b = await openV2(context);
  await storeIdle(page);
  const written = (await spyLog(page)).length;

  const chip = chipOf(cellOf(page, '2026-12-23'), 'Essay');
  await chip.focus();
  await expect(chip).toBeFocused();
  const held = await chip.elementHandle();
  const stillFocused = () => held.evaluate((el) => el.isConnected && el.ownerDocument.activeElement === el);

  // writes to other items
  await storeWrite(b, 'addItem', { title: 'Added in B', due: '2026-12-23', dueTime: '09:00' });
  await expect(chipsIn(page, '2026-12-23'), 'the timed item comes first').toHaveText(['9am Added in B', 'Essay']);
  expect(await stillFocused(), 'after an add before it').toBe(true);
  await storeWrite(b, 'removeItems', ['t_ct_desk']);
  await expect(chipsIn(page, '2026-12-22')).toHaveCount(0);
  expect(await stillFocused(), 'after another item was deleted').toBe(true);

  // writes to the focused item
  await storeWrite(b, 'updateItem', 't_ct_essay', { title: 'Essay (B)' });
  await expect(chipsIn(page, '2026-12-23')).toHaveText(['9am Added in B', 'Essay (B)']);
  expect(await stillFocused(), 'after a retitle').toBe(true);
  await storeWrite(b, 'updateItem', 't_ct_essay', { due: '2026-12-28' });
  await expect(chipsIn(page, '2026-12-28')).toHaveText(['Essay (B)']);
  await expect(chipsIn(page, '2026-12-23')).toHaveText(['9am Added in B']);
  expect(await stillFocused(), 'after a move to another day').toBe(true);
  await storeWrite(b, 'updateItem', 't_ct_essay', { completed: true });
  await expect(chipsIn(page, '2026-12-28')).toHaveClass('chip done');
  expect(await stillFocused(), 'after it was completed').toBe(true);

  // a cleared date takes it to another place: the focus goes to its chip there
  await storeWrite(b, 'updateItem', 't_ct_essay', { completed: false, due: '' });
  const undated = chipOf(undatedList(page), 'Essay (B)');
  await expect(undated).toBeFocused();
  await expect(chipsIn(page, '2026-12-28')).toHaveCount(0);
  await storeWrite(b, 'removeItems', ['t_ct_essay']);
  await expect(undatedList(page)).toHaveCount(0);
  await expect(titleOf(page)).toBeFocused();

  await storeIdle(page);
  expect((await spyLog(page)).slice(written), 'this tab wrote nothing').toEqual([]);
});

// ---------- CT3: each tab keeps its own view ----------

test('CT3. the other tab picks List: this page stays in Calendar, also when it is hidden and shown again; its reload shows the list', async ({ page, context }) => {
  // a getter for `document.visibilityState` the test steers (an init script: the page's own listeners see it)
  await page.addInitScript(() => {
    window.__visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => window.__visibility });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__visibility !== 'visible' });
  });
  const show = (state) => page.evaluate((next) => {
    window.__visibility = next;
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
  await openCalendar(page, context, LIST());
  const b = await openV2(context);
  await expectCalendar(b);
  await switchButton(b, 'list').click();
  await expect(b.locator('#app')).toHaveAttribute('data-view', 'list');
  await expect.poll(() => storedSettings(page)).toEqual({ view: 'list' });

  // The storage events come in order: once this tab's list (which draws while hidden) has the later retitle, the page has heard the view too.
  await storeWrite(b, 'updateItem', 't_ct_essay', { title: 'Essay (B)' });
  await expect.poll(() => cardTitles(page)).toContain('Essay (B)');
  await expectCalendar(page);
  await expect(chipsIn(page, '2026-12-23')).toHaveText(['Essay (B)']);

  await show('hidden');
  await storeWrite(b, 'updateItem', 't_ct_essay', { title: 'Essay (B, again)' });
  await expect.poll(() => cardTitles(page)).toContain('Essay (B, again)');
  await show('visible');
  await expectCalendar(page);
  await expect(chipsIn(page, '2026-12-23')).toHaveText(['Essay (B, again)']);
  await pageShown(page); // and as a page restored from the back/forward cache
  await storeIdle(page);
  await expectCalendar(page);
  expect((await spyLog(page)).filter((w) => w.key === 'mp.settings'), 'this tab never wrote the view').toEqual([]);
  expect(await storedSettings(page)).toEqual({ view: 'list' });

  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  await expect(page.locator('#app')).toHaveAttribute('data-view', 'list');
  await expect(switchButton(page, 'list')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#list')).toBeVisible();
  await expect(page.locator('#calendar')).toBeHidden();
});

// ---------- CT4: a chip of an item that is gone ----------

// A chip opens its item as the card's Edit button does (item 4): from what this page holds. A page that heard nothing still holds a deleted item, so the dialog
// opens, and Save, which reads the stored list, finds it gone. (`openItem`'s own `WORDS.missing`, for a key the page no longer holds, cannot be reached from a
// chip: the month is drawn again in the same step as the page's list changes. tests/unit/ui-list.test.js covers it.)
test('CT4. a stale tab\'s chip of an item classic deleted opens what the page holds; Save says it was deleted and Discard writes nothing', async ({ page, context }) => {
  await openCalendar(page, context, LIST(), { stale: true });
  const b = await openClassic(context);
  await classicDelete(b, 'Clean the desk');
  await expect.poll(async () => (await storedList(page)).map((t) => t.id)).not.toContain('t_ct_desk');
  const after = await rawList(page);

  const chip = chipOf(cellOf(page, '2026-12-22'), 'Clean the desk'); // tab A heard nothing
  await expect(chip).toHaveCount(1);
  await chip.click();
  const dialog = taskDialog(page);
  const title = dialog.getByRole('textbox', { name: 'Title', exact: true });
  await expect(title).toHaveValue('Clean the desk');
  await title.fill('Clean the desk (A)');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  const question = page.getByRole('dialog', { name: TASK_WORDS.questionTitle, exact: true });
  await expect(question).toContainText(TASK_WORDS.questionText);
  await question.getByRole('button', { name: TASK_WORDS.discard, exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(dialog).toHaveCount(0);

  await storeIdle(page);
  expect(await taskWrites(page), 'this tab wrote nothing').toEqual([]);
  expect(await rawList(page), 'the stored list is what classic left').toBe(after);
  // the page still holds what it held (as the list's cards do): the focus is back on the chip, until the page looks at storage again
  await expect(chip).toBeFocused();
  await pageShown(page);
  await expect(chipOf(page.locator('#calendar'), 'Clean the desk')).toHaveCount(0);
  await expect(titleOf(page)).toBeFocused();
  expect(await taskWrites(page)).toEqual([]);
});

// ---------- CT5 and CT6: the week (v1.5.1) ----------

const WEEK = 'Dec 21 – Dec 27'; // the week after the clock's
const rowsOn = (page, date) => dayOf(page, date).locator('button.wev');
const modeButton = (page, mode) => page.locator('#calendar').getByRole('group', { name: CALENDAR_WORDS.range, exact: true }).getByRole('button', { name: CALENDAR_WORDS[mode], exact: true });

/** The page shows the week of Dec 21: the pressed button, the strip and no grid, the title. */
async function expectNextWeek(page) {
  await expect(modeButton(page, 'week')).toHaveAttribute('aria-pressed', 'true');
  await expect(modeButton(page, 'month')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#calendar ul.week')).toBeVisible();
  await expect(page.locator('#calendar table.cal-grid')).toHaveCount(0);
  await expect(titleOf(page)).toHaveText(WEEK);
}

/** Seed `LIST()` with the stored view `calendar` and mode `week`, open tab A (the Storage spy on) and press › once. */
async function openNextWeek(page, context) {
  await seedList(page, LIST(), { local: { 'mp.settings': { view: 'calendar', calendarMode: 'week' } } });
  await page.addInitScript(STORAGE_SPY);
  await context.clock.setFixedTime(NOW);
  await openA(page);
  await page.locator('#calendar').getByRole('button', { name: CALENDAR_WORDS.nextWeek, exact: true }).click();
  await expectNextWeek(page);
}

test('CT5. Week: classic adds, re-dates into and out of the strip, completes, deletes and clears a date: the rows follow, this tab writes nothing and classic asks nothing', async ({ page, context }) => {
  await openNextWeek(page, context);
  const b = await openClassic(context);
  await expect(b.locator('.todo-item')).toHaveCount(LIST().length);
  await countQuestions(b);
  await storeIdle(page);
  const written = (await spyLog(page)).length;
  await expect(rowsOn(page, '2026-12-21')).toHaveText(['3pmTimed report']);
  await expect(rowsOn(page, '2026-12-22')).toHaveText(['all dayClean the desk']);
  await expect(rowsOn(page, '2026-12-23')).toHaveText(['all dayEssay']);
  await expect(rowsOn(page, '2026-12-26')).toHaveCount(0);

  await addClassicTask(b, { title: 'Added in classic', due: '2026-12-24' });
  await expect(rowsOn(page, '2026-12-24')).toHaveText(['all dayAdded in classic']);

  await classicEdit(b, 'Call the bank', { due: '2026-12-26' }); // into the strip, from the week after
  await expect(rowsOn(page, '2026-12-26')).toHaveText(['all dayCall the bank']);
  await classicEdit(b, 'Timed report', { due: '2026-12-28' }); // out of it
  await expect(rowsOn(page, '2026-12-21')).toHaveCount(0);
  await expect(dayOf(page, '2026-12-21').locator('p.wnone')).toHaveText(CALENDAR_WORDS.free);
  await expect(chipOf(page.locator('#calendar'), 'Timed report')).toHaveCount(0);

  await setChecked(classicCard(b, 'Essay').locator('.check'), true);
  await expect(rowsOn(page, '2026-12-23')).toHaveText(['all dayEssay, completed']);
  await expect(rowsOn(page, '2026-12-23')).toHaveClass('wev done');

  const dialogs = await classicDelete(b, 'Clean the desk');
  await expect(rowsOn(page, '2026-12-22')).toHaveCount(0);
  await expect(chipOf(page.locator('#calendar'), 'Clean the desk')).toHaveCount(0);

  await classicEdit(b, 'Call the bank', { due: '' }); // a cleared date: out of the strip, into the undated note
  await expect(undatedList(page).locator('button.chip')).toHaveText(['Call the bank']);
  await expect(rowsOn(page, '2026-12-26')).toHaveCount(0);

  await expectNextWeek(page);
  await storeIdle(page);
  expect((await spyLog(page)).slice(written), 'this tab wrote nothing').toEqual([]);
  expect(dialogs.map((d) => d.message)).toEqual(['Delete this task?']);
  expect(await questionsAsked(b), 'classic never asked to put its list back').toBe(0);
  await expect(b.locator('#putBackDialog')).toBeHidden();
});

test('CT6. Week: another tab re-dates the focused row (the same element, still focused) and picks Month: this page stays in Week; its reload shows Month', async ({ page, context }) => {
  await openNextWeek(page, context);
  const b = await openV2(context);
  await expect(modeButton(b, 'week')).toHaveAttribute('aria-pressed', 'true');
  await storeIdle(page);
  const written = (await spyLog(page)).length;

  const row = chipOf(dayOf(page, '2026-12-23'), 'Essay');
  await row.focus();
  await expect(row).toBeFocused();
  const held = await row.elementHandle();
  const stillFocused = () => held.evaluate((el) => el.isConnected && el.ownerDocument.activeElement === el);

  await storeWrite(b, 'updateItem', 't_ct_essay', { due: '2026-12-25' });
  await expect(rowsOn(page, '2026-12-25')).toHaveText(['all dayEssay']);
  await expect(rowsOn(page, '2026-12-23')).toHaveCount(0);
  expect(await stillFocused(), 'after a move to another day of the strip').toBe(true);

  await modeButton(b, 'month').click();
  await expect(b.locator('#calendar table.cal-grid')).toBeVisible();
  await expect.poll(() => storedSettings(page)).toEqual({ view: 'calendar', calendarMode: 'month' });
  // The storage events come in order: once this tab's rows have the later retitle, the page has heard the mode too.
  await storeWrite(b, 'updateItem', 't_ct_essay', { title: 'Essay (B)' });
  await expect(rowsOn(page, '2026-12-25')).toHaveText(['all dayEssay (B)']);
  await expectNextWeek(page);
  expect(await stillFocused(), 'after the other tab picked Month').toBe(true);
  await pageShown(page); // and as a page restored from the back/forward cache
  await storeIdle(page);
  await expectNextWeek(page);
  expect((await spyLog(page)).slice(written), 'this tab wrote nothing').toEqual([]);

  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  await expect(modeButton(page, 'month')).toHaveAttribute('aria-pressed', 'true');
  await expect(modeButton(page, 'week')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#calendar table.cal-grid')).toBeVisible();
  await expect(page.locator('#calendar ul.week')).toHaveCount(0);
  await expect(titleOf(page)).toHaveText('December 2026');
});

// ---------- CT7 to CT9: a drag beside another tab (v1.5.2) ----------

const ghost = (page) => page.locator('.drag-ghost');
const toasts = (page) => page.locator('.toast');
const undoButton = (page) => toasts(page).getByRole('button', { name: 'Undo', exact: true });
/** Take the toasts away, so that the next toast is the next step's. */
const clearToasts = (page) => page.evaluate(() => { document.querySelectorAll('.toast').forEach((t) => t.remove()); });
/** The date the page's store holds for this item (not what storage says); null when it holds no such item. */
const viewDue = (page, id) => page.evaluate(async (i) => {
  const { boot } = await import('/src/main.js');
  return (await boot).store.tasks().views.find((v) => v.id === i)?.due ?? null;
}, id);

/** Hold the chip of `title` on `from` over the day `to`: the ghost shows and the day is marked. */
async function holdOver(page, title, from, to) {
  await clearToasts(page);
  await dragChip(page, chipOf(cellOf(page, from), title), cellOf(page, to), { hold: true });
  await expect(ghost(page)).toHaveCount(1);
  await expect(cellOf(page, to)).toHaveAttribute('data-drop-target', '');
}

/** The chip is still held over `to`, and these days still show what they did: `{ date: [chip texts] }`. */
async function expectHeld(page, to, days) {
  for (const [date, texts] of Object.entries(days)) await expect(chipsIn(page, date), date).toHaveText(texts);
  await expect(ghost(page)).toHaveCount(1);
  await expect(cellOf(page, to)).toHaveAttribute('data-drop-target', '');
}

test('CT7. classic writes during a held drag: nothing is drawn under it; retitled, the date moves and the title stays; re-dated and deleted are refused; Esc shows the change in the calendar and in the list', async ({ page, context }) => {
  await openCalendar(page, context, LIST());
  const b = await openClassic(context);
  await expect(b.locator('.todo-item')).toHaveCount(LIST().length);
  await countQuestions(b);
  await storeIdle(page);

  // retitled: the drop still moves the date, and classic's title stays
  await holdOver(page, 'Essay', '2026-12-23', '2026-12-24');
  await classicEdit(b, 'Essay', { title: 'Essay (classic)' });
  await expect.poll(() => cardTitles(page), 'this page has heard it: the hidden list is drawn').toContain('Essay (classic)');
  await expectHeld(page, '2026-12-24', { '2026-12-23': ['Essay'] });
  await page.mouse.up();
  await expect(toasts(page)).toContainText(WORDS.rescheduled('Essay (classic)', 'Thu, Dec 24'));
  await storeIdle(page);
  expect(await storedItem(page, 't_ct_essay')).toMatchObject({ due: '2026-12-24', title: 'Essay (classic)' });
  await expect(chipsIn(page, '2026-12-24')).toHaveText(['Essay (classic)']);
  await expect(chipsIn(page, '2026-12-23')).toHaveCount(0);
  const moved = (await taskWrites(page)).length;

  // re-dated: the drop is refused and classic's date stays
  await holdOver(page, 'Clean the desk', '2026-12-22', '2026-12-23');
  await classicEdit(b, 'Clean the desk', { due: '2026-12-28' });
  await expect.poll(() => viewDue(page, 't_ct_desk')).toBe('2026-12-28');
  await expectHeld(page, '2026-12-23', { '2026-12-22': ['Clean the desk'] });
  await expect(chipsIn(page, '2026-12-28')).toHaveCount(0);
  await page.mouse.up();
  await expect(toasts(page).locator('.toast-text')).toHaveText(WORDS.dateChanged); // Changes on purpose in v1.9.0: Report this
  await storeIdle(page);
  expect((await storedItem(page, 't_ct_desk')).due).toBe('2026-12-28');
  await expect(chipsIn(page, '2026-12-28'), 'the draw that waited for the drag to end').toHaveText(['Clean the desk']);
  await expect(chipsIn(page, '2026-12-22')).toHaveCount(0);

  // deleted: the drop is refused
  await holdOver(page, 'Call the bank', '2026-12-29', '2026-12-30');
  await classicDelete(b, 'Call the bank');
  await expect.poll(() => cardTitles(page)).not.toContain('Call the bank');
  await expectHeld(page, '2026-12-30', { '2026-12-29': ['Call the bank'] });
  await page.mouse.up();
  await expect(toasts(page).locator('.toast-text')).toHaveText(WORDS.missing); // Changes on purpose in v1.9.0: Report this
  await storeIdle(page);
  expect(await storedItem(page, 't_ct_call')).toBeUndefined();
  await expect(chipsIn(page, '2026-12-29')).toHaveCount(0);
  await expect(chipsIn(page, '2026-12-30')).toHaveCount(0);

  // a write during a drag that ends by Esc shows afterwards, in the calendar and in the list
  await holdOver(page, 'Timed report', '2026-12-21', '2026-12-22');
  await addClassicTask(b, { title: 'Added during a drag', due: '2026-12-31' });
  await expect.poll(() => cardTitles(page)).toContain('Added during a drag');
  await expect(chipsIn(page, '2026-12-31')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(ghost(page)).toHaveCount(0);
  await page.mouse.up();
  await expect(chipsIn(page, '2026-12-31')).toHaveText(['Added during a drag']);
  await expect(chipsIn(page, '2026-12-21')).toHaveText(['3pm Timed report']);
  await switchButton(page, 'list').click();
  await expect(cardOfApp(page, 'Added during a drag')).toBeVisible();

  await storeIdle(page);
  expect((await taskWrites(page)).length, 'the one move is this tab\'s only write of the list').toBe(moved);
  expect(await questionsAsked(b), 'classic never asked to put its list back').toBe(0);
  await expect(b.locator('#putBackDialog')).toBeHidden();
});

test('CT7, a tab that heard nothing: classic re-dates during a held drag, the drop is refused by what storage holds', async ({ page, context }) => {
  await openCalendar(page, context, LIST(), { stale: true });
  const b = await openClassic(context);
  await countQuestions(b);
  await storeIdle(page);

  await holdOver(page, 'Clean the desk', '2026-12-22', '2026-12-23');
  await classicEdit(b, 'Clean the desk', { due: '2026-12-28' });
  await expect.poll(async () => (await storedItem(page, 't_ct_desk')).due).toBe('2026-12-28');
  expect(await viewDue(page, 't_ct_desk'), 'the page still holds the old date').toBe('2026-12-22');
  const after = await rawList(page);
  await page.mouse.up();
  await expect(toasts(page).locator('.toast-text')).toHaveText(WORDS.dateChanged); // Changes on purpose in v1.9.0: Report this
  await storeIdle(page);
  expect(await rawList(page), 'the stored list is what classic left').toBe(after);
  expect(await taskWrites(page), 'this tab wrote nothing').toEqual([]);
  expect(await questionsAsked(b)).toBe(0);
});

test('CT8. after a move classic shows the new date and asks nothing; Undo after classic re-dated says so; Undo after classic retitled puts the date back and keeps the title', async ({ page, context }) => {
  await openCalendar(page, context, LIST());
  const b = await openClassic(context);
  await expect(b.locator('.todo-item')).toHaveCount(LIST().length);
  await countQuestions(b);
  await storeIdle(page);
  const classicDue = (title) => classicCard(b, title).locator('.due');
  const shownAs = (date) => b.evaluate((d) => formatDue(d), date); // classic's own wording of a date

  /** Move in tab A, hold the toast's timer by the pointer, and wait until the write is done. */
  const move = async (title, from, to) => {
    await clearToasts(page);
    await dragChip(page, chipOf(cellOf(page, from), title), cellOf(page, to));
    await expect(undoButton(page)).toBeVisible();
    await toasts(page).hover();
    await storeIdle(page);
  };

  await move('Essay', '2026-12-23', '2026-12-24');
  await expect(classicDue('Essay')).toHaveText(await shownAs('2026-12-24'));
  expect(await questionsAsked(b), 'classic asks nothing').toBe(0);
  await expect(b.locator('#putBackDialog')).toBeHidden();

  // classic re-dates it: the Undo writes nothing and says so
  await classicEdit(b, 'Essay', { due: '2026-12-28' });
  await expect.poll(() => viewDue(page, 't_ct_essay')).toBe('2026-12-28');
  const after = await rawList(page);
  await undoButton(page).click();
  await expect(toasts(page).filter({ hasText: WORDS.undoChanged })).toHaveCount(1);
  await storeIdle(page);
  expect(await rawList(page), 'classic\'s date stays').toBe(after);

  // classic retitles: the Undo puts the date back and keeps the title
  await move('Clean the desk', '2026-12-22', '2026-12-23');
  await classicEdit(b, 'Clean the desk', { title: 'Desk (classic)' });
  await expect.poll(() => cardTitles(page)).toContain('Desk (classic)');
  await undoButton(page).click();
  await expect.poll(() => viewDue(page, 't_ct_desk')).toBe('2026-12-22');
  await storeIdle(page);
  expect(await storedItem(page, 't_ct_desk')).toMatchObject({ due: '2026-12-22', title: 'Desk (classic)' });
  await expect(chipsIn(page, '2026-12-22')).toHaveText(['Desk (classic)']);
  await expect(classicDue('Desk (classic)')).toHaveText(await shownAs('2026-12-22'));
  expect(await questionsAsked(b), 'classic never asked to put its list back').toBe(0);
  await expect(b.locator('#putBackDialog')).toBeHidden();
});

test('CT9. a move that waits for the lock: the chip stays, the calendar is busy, a second drag waits; another tab\'s date wins; an Undo after that tab re-dated or deleted writes nothing', async ({ page, context }) => {
  await openCalendar(page, context, LIST());
  const b = await openV2(context);
  await storeIdle(page);
  await storeIdle(b);
  const written = (await taskWrites(page)).length;
  const calendar = page.locator('#calendar');
  const waiting = () => b.evaluate(async () => (await navigator.locks.query()).pending.filter((l) => l.name === 'mp.tasks').length);

  // tab B holds the lock, and its own write of a new date waits for it
  await b.evaluate(() => new Promise((granted) => {
    navigator.locks.request('mp.tasks', () => {
      granted();
      return new Promise((release) => { window.__release = release; });
    });
  }));
  await b.evaluate(() => {
    window.__write = import('/src/main.js').then(async ({ boot }) => (await (await boot).store.updateItem('t_ct_essay', { due: '2026-12-25' })).status);
  });
  await expect.poll(waiting).toBe(1);

  // tab A drops the chip on a third day: its write queues behind B's
  await dragChip(page, chipOf(cellOf(page, '2026-12-23'), 'Essay'), cellOf(page, '2026-12-24'));
  await expect.poll(waiting).toBe(2);
  await expect(calendar).toHaveAttribute('aria-busy', 'true');
  await expect(calendar).toHaveClass(/\bbusy\b/);
  await expect(chipsIn(page, '2026-12-23'), 'the chip stays until the move is saved').toHaveText(['Essay']);
  await expect(chipsIn(page, '2026-12-24')).toHaveCount(0);

  // a second drag of it does not start
  await clearToasts(page);
  await dragChip(page, chipOf(cellOf(page, '2026-12-23'), 'Essay'), cellOf(page, '2026-12-24'), { hold: true });
  await expect(toasts(page).locator('.toast-text')).toHaveText(WORDS.datePending); // Changes on purpose in v1.9.0: Report this
  await expect(ghost(page)).toHaveCount(0);
  await page.mouse.up();
  await expect(taskDialog(page)).toHaveCount(0);

  await clearToasts(page);
  await b.evaluate(() => window.__release());
  expect(await b.evaluate(() => window.__write)).toBe('written');
  await expect(toasts(page).locator('.toast-text')).toHaveText(WORDS.dateChanged); // Changes on purpose in v1.9.0: Report this
  await storeIdle(page);
  expect((await storedItem(page, 't_ct_essay')).due, 'B\'s date stays').toBe('2026-12-25');
  expect((await taskWrites(page)).length, 'no list write by A').toBe(written);
  await expect(chipsIn(page, '2026-12-25')).toHaveText(['Essay']);
  await expect(calendar).not.toHaveAttribute('aria-busy');
  await expect(calendar).not.toHaveClass(/\bbusy\b/);

  /** A moves an item, B does `theirs`, A presses Undo: it says `text` and neither writes nor changes what B left. */
  const undoAfter = async ([title, from, to], theirs, heard, text) => {
    await clearToasts(page);
    await dragChip(page, chipOf(cellOf(page, from), title), cellOf(page, to));
    await expect(undoButton(page)).toBeVisible();
    await toasts(page).hover(); // the toast's timer waits while the other tab writes
    await storeIdle(page);
    const mine = (await taskWrites(page)).length;
    await storeWrite(b, ...theirs);
    await expect.poll(heard[0]).toBe(heard[1]);
    const after = await rawList(page);
    await undoButton(page).click();
    await expect(toasts(page).filter({ hasText: text })).toHaveCount(1);
    await storeIdle(page);
    expect(await rawList(page), text).toBe(after);
    expect((await taskWrites(page)).length, `${text}: the Undo wrote nothing`).toBe(mine);
  };

  await undoAfter(['Clean the desk', '2026-12-22', '2026-12-23'], ['updateItem', 't_ct_desk', { due: '2026-12-28' }], [() => viewDue(page, 't_ct_desk'), '2026-12-28'], WORDS.undoChanged);
  await undoAfter(['Timed report', '2026-12-21', '2026-12-22'], ['removeItems', ['t_ct_report']], [() => viewDue(page, 't_ct_report'), null], WORDS.undoMissing);
});
