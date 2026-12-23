// The calendar beside classic 1.1 and beside another tab of the new app (v1.5.0, the brief's CT1 to CT4; v1.5.1's CT5 and CT6 for the week; roadmap sections 4.3, 4.4 and 4.6): the month takes another
// tab's writes from the `storage` event and writes nothing itself, so classic is never asked to put its list back; a chip keeps the focus and stays the same element
// while its item changes; each tab keeps its own view; a stale tab's chip of an item that is gone saves nothing. Tab A is the app at `REAL_URL` with the view stored as `calendar`;
// tab B is classic 1.1 at `CLASSIC_URL` (CT1, CT4, CT5) or a second tab of the app (CT2, CT3, CT6). Real mode, no WebGL, the three Chromium projects. CT5 and CT6 open in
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

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal } from '../../helpers/seed.js';
import { countQuestions, questionsAsked } from '../classic/store-support.js';
import { CALENDAR_WORDS } from '../../../src/ui/calendar/model.js';
import { TASK_WORDS } from '../../../src/ui/task-model.js';
import { cardTitles, cellOf, chipOf, dayOf, noWebGL, seedList, storeIdle, storedList, storedSettings, taskDialog, waitBooted } from './support.js';
import {
  STORAGE_SPY, addClassicTask, classicCard, classicDelete, classicEdit, openA, openClassic, openV2, pageShown, setChecked, spyLog, taskWrites,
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
