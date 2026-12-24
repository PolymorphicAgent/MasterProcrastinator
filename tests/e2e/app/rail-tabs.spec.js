// The rail and the block below 1200 px beside another tab of the new app and beside classic 1.1 (v1.5.3, the brief's RT1 and RT2; roadmap sections 4.3, 4.4 and
// 4.6): the rail takes another tab's writes from the `storage` event (through the list's draw) and writes nothing itself, so classic is never asked to put its list
// back; a focused row keeps the focus and stays the same element while its item moves; a stale tab's row of an event that is gone saves nothing. Tab A is the app at
// `REAL_URL` in the list; tab B is a second tab of the app (RT1) or classic 1.1 at `CLASSIC_URL` (RT2). Real mode, no WebGL, the three Chromium projects. Below
// 1200 px (tablet and mobile) `rail(page)` opens the block.
//
// **The clock is the context's**: `context.clock.setFixedTime(2026-12-23 10:00)`, a Wednesday, before tab A opens, so both tabs share it.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   RT1  the rail not drawn after the list's draws; no focus rule for a moved row; a row built again instead of updated; a draw that writes to storage; the mode
//        stored only when this page was in Month
//   RT2  the rail not drawn after the list's draws; a closed dialog taking the focus off the stale tab's row; the focus lost when the row under it goes

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal } from '../../helpers/seed.js';
import { countQuestions, questionsAsked } from '../classic/store-support.js';
import { CALENDAR_WORDS } from '../../../src/ui/calendar/model.js';
import { TASK_WORDS } from '../../../src/ui/task-model.js';
import { noWebGL, rail, seedList, storeIdle, storedList, storedSettings, taskDialog } from './support.js';
import {
  STORAGE_SPY, addClassicTask, classicCard, classicDelete, classicEdit, openA, openClassic, openV2, pageShown, setChecked, spyLog, taskWrites,
} from './tabs-support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NOW = new Date(2026, 11, 23, 10, 0, 0); // a Wednesday
const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });
const event = (id, title, due, extra = {}) => item(id, title, { kind: 'event', due, ...extra });
/** Three events of the coming days and one task. */
const LIST = () => [
  event('t_rt_concert', 'Concert', '2026-12-24'),
  event('t_rt_lecture', 'Lecture', '2026-12-26'),
  event('t_rt_dinner', 'Dinner', '2026-12-28'),
  item('t_rt_essay', 'Essay', { due: '2026-12-23' }),
];

const titles = (page) => page.locator('.rail-body .up > b');
const rowOf = (page, title) => page.locator('.rail-body button.up').filter({ has: page.locator(`b:text-is(${JSON.stringify(title)})`) });
const dayButton = (page, date) => page.locator(`.rail-body button.mwd[data-date="${date}"]`);
const eventsHeading = (page) => page.locator('.rail-body section.rcard h3').first();
const rawList = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];
/** A day button's name: the date and how many items it has. */
const dayName = (date, count) => CALENDAR_WORDS.dayName(date, count, { today: '2026-12-23', year: 2026 });

/** Seed `LIST()` with `local`, fix the context's clock and open tab A (the Storage spy on) in the list with the rail's content shown. */
async function openRail(page, context, { local = {} } = {}) {
  await seedList(page, LIST(), { local });
  await page.addInitScript(STORAGE_SPY);
  await context.clock.setFixedTime(NOW);
  await openA(page);
  await rail(page);
  await expect(titles(page)).toHaveText(['Concert', 'Lecture', 'Dinner']);
}

/** `store[op](...args)` in the page (another tab's write, by the operation its own dialogs and buttons use); the write must be made. */
async function storeWrite(page, op, ...args) {
  const status = await page.evaluate(async ([name, values]) => {
    const { boot } = await import('/src/main.js');
    return (await (await boot).store[name](...values)).status;
  }, [op, args]);
  expect(status, op).toBe('written');
}

// ---------- RT1: a second tab of the app ----------

test('RT1. another tab of the app adds, re-dates and deletes events: the rows follow, a focused row keeps the focus and its node, and this tab writes nothing; a day press stores Week again', async ({ page, context }) => {
  await openRail(page, context, { local: { 'mp.settings': { calendarMode: 'week' } } });
  const b = await openV2(context);
  await storeIdle(page);
  const written = (await spyLog(page)).length;

  const row = rowOf(page, 'Lecture');
  await row.focus();
  await expect(row).toBeFocused();
  const held = await row.elementHandle();
  const stillFocused = () => held.evaluate((el) => el.isConnected && el.ownerDocument.activeElement === el);

  await storeWrite(b, 'addItem', { title: 'Added in B', kind: 'event', due: '2026-12-23', dueTime: '12:00' });
  await expect(titles(page)).toHaveText(['Added in B', 'Concert', 'Lecture', 'Dinner']);
  expect(await stillFocused(), 'after an add before it').toBe(true);
  await storeWrite(b, 'updateItem', 't_rt_dinner', { due: '2026-12-24', dueTime: '08:00' });
  await expect(titles(page)).toHaveText(['Added in B', 'Dinner', 'Concert', 'Lecture']); // a timed event before the date-only one of its day
  expect(await stillFocused(), 'after another row moved past it').toBe(true);
  await storeWrite(b, 'updateItem', 't_rt_lecture', { due: '2026-12-23', dueTime: '11:00', title: 'Lecture (B)' }); // the focused row itself moves to the top of the list
  await expect(titles(page)).toHaveText(['Lecture (B)', 'Added in B', 'Dinner', 'Concert']);
  expect(await stillFocused(), 'after it moved and was retitled').toBe(true);
  await storeWrite(b, 'removeItems', ['t_rt_concert']);
  await expect(titles(page)).toHaveText(['Lecture (B)', 'Added in B', 'Dinner']);
  expect(await stillFocused(), 'after another event was deleted').toBe(true);
  await storeWrite(b, 'removeItems', ['t_rt_lecture']);
  await expect(titles(page)).toHaveText(['Added in B', 'Dinner']);
  await expect(eventsHeading(page)).toBeFocused();
  await storeIdle(page);
  expect((await spyLog(page)).slice(written), 'this tab wrote nothing').toEqual([]);

  // B picks Month; this page is still in Week, so its day press has to store Week again
  await b.getByRole('group', { name: CALENDAR_WORDS.view, exact: true }).getByRole('button', { name: CALENDAR_WORDS.calendar, exact: true }).click();
  await b.locator('#calendar').getByRole('group', { name: CALENDAR_WORDS.range, exact: true }).getByRole('button', { name: CALENDAR_WORDS.month, exact: true }).click();
  await expect.poll(async () => (await storedSettings(page)).calendarMode).toBe('month');
  await dayButton(page, '2026-12-25').click();
  await expect(page.locator('#calendar li.wday.hl')).toHaveAttribute('data-date', '2026-12-25');
  await storeIdle(page);
  await expect.poll(async () => (await storedSettings(page)).calendarMode).toBe('week');
  // the settings, under the lock (`mp.lockGen` is the lock's own): no item, group or seen key
  expect([...new Set((await spyLog(page)).slice(written).map((w) => w.key))].sort(), 'this tab wrote only the settings').toEqual(['mp.lockGen', 'mp.settings']);
});

// ---------- RT2: classic writes, and a stale tab ----------

test('RT2. classic retitles, re-dates, completes and deletes an event: the rows follow and this tab writes nothing; a stale tab\'s row of a deleted event saves nothing', async ({ page, context }) => {
  await openRail(page, context);
  const b = await openClassic(context);
  await expect(b.locator('.todo-item')).toHaveCount(LIST().length);
  await countQuestions(b);
  await storeIdle(page);
  const written = (await spyLog(page)).length;

  await classicEdit(b, 'Concert', { title: 'Concert (classic)' });
  await expect(titles(page)).toHaveText(['Concert (classic)', 'Lecture', 'Dinner']);
  await classicEdit(b, 'Lecture', { due: '2026-12-23' });
  await expect(titles(page)).toHaveText(['Lecture', 'Concert (classic)', 'Dinner']);
  await setChecked(classicCard(b, 'Concert (classic)').locator('.check'), true);
  await expect(titles(page), 'a completed event is dismissed').toHaveText(['Lecture', 'Dinner']);

  await expect(dayButton(page, '2026-12-25')).toHaveAccessibleName(dayName('2026-12-25', 0));
  await addClassicTask(b, { title: 'Added in classic', due: '2026-12-25' });
  await expect(dayButton(page, '2026-12-25'), 'a task shows in the strip').toHaveAccessibleName(dayName('2026-12-25', 1));
  await expect(dayButton(page, '2026-12-25').locator('.dot')).toHaveCount(1);
  await expect(titles(page), 'and only there').toHaveText(['Lecture', 'Dinner']);

  // a third tab that hears nothing from here on
  const stale = await openV2(context, { stale: true, spy: true });
  await rail(stale);
  await expect(titles(stale)).toHaveText(['Lecture', 'Dinner']);
  await storeIdle(stale);

  const dialogs = await classicDelete(b, 'Dinner');
  await expect(titles(page)).toHaveText(['Lecture']);
  await storeIdle(page);
  expect((await spyLog(page)).slice(written), 'this tab wrote nothing').toEqual([]);
  expect(dialogs.map((d) => d.message)).toEqual(['Delete this task?']);
  expect(await questionsAsked(b), 'classic never asked to put its list back').toBe(0);
  await expect(b.locator('#putBackDialog')).toBeHidden();

  // the stale tab's row opens what that page holds; Save finds the event gone
  expect((await storedList(page)).map((t) => t.id)).not.toContain('t_rt_dinner');
  const after = await rawList(page);
  const row = rowOf(stale, 'Dinner');
  await row.click();
  const dialog = taskDialog(stale);
  const title = dialog.getByRole('textbox', { name: 'Title', exact: true });
  await expect(title).toHaveValue('Dinner');
  await title.fill('Dinner (stale)');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  const question = stale.getByRole('dialog', { name: TASK_WORDS.questionTitle, exact: true });
  await expect(question).toContainText(TASK_WORDS.questionText);
  await question.getByRole('button', { name: TASK_WORDS.discard, exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(dialog).toHaveCount(0);

  await storeIdle(stale);
  expect(await taskWrites(stale), 'the stale tab wrote nothing').toEqual([]);
  expect(await rawList(page), 'the stored list is what classic left').toBe(after);
  await expect(row).toBeFocused();
  await pageShown(stale);
  await expect(titles(stale)).toHaveText(['Lecture']);
  await expect(eventsHeading(stale)).toBeFocused();
  expect(await taskWrites(stale)).toEqual([]);
});
