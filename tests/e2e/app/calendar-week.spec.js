// The week of the Calendar view (v1.5.1, the brief's CW1 to CW7; roadmap sections 4.4, 4.5, 5 and 7): Month | Week is stored in `mp.settings.calendarMode` on a
// press only and read once per page; the week runs Monday to Sunday, the page follows this week or holds the chosen week's Monday, and a followed week moves on by
// itself when a new one begins; a row opens its item and keeps the focus; nothing in the header moves with the mode or the title. Real mode at `REAL_URL` with the
// view stored as `calendar`, no WebGL, the clock fixed at 2026-12-23 10:00 local, a Wednesday, so this week has days before and after today (CW6 installs its own).
// Playwright's WebKit cannot store a Blob in IndexedDB, so its store is read-only (first-load): CW1, the only `@smoke` test, switches there for the page and stores
// nothing.
//
// Changes on purpose in v1.5.1: weeks start on Monday (the clock, the dates, the titles and CW6's steps).
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   CW1  the pressed mode never stored
//   CW2  a write of the shown mode at creation, with calendarModePatch comparing the raw stored value (the unknown value replaced at load)
//   CW3  the seven days taken from today on; a day's list without its `aria-label`; a row's title put in with `innerHTML`
//   CW4  the `drawnMonth` guard kept for both modes; the overdue note in every week; the week's Today resetting the month too
//   CW5  no focus rule when a row's dialog closes
//   CW6  the month not on the list's clock; the week's Monday held from creation; an offset held in place of the chosen week; a chosen week not followed again
//   CW7  F3's head (`display: flex`, the switch at `margin: 0 auto`); weight 600 on the pressed Month or Week; one column from 900 px down; no forced-colors rule
//        for today's day

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { STORAGE_SPY, spyLog } from '../classic/store-support.js';
import { CALENDAR_WORDS } from '../../../src/ui/calendar/model.js';
import { MODE_NOT_SAVED } from '../../../src/ui/sort.js';
import {
  chipOf, dayOf, noWebGL, seedList, showCalendar, showWeek, storeIdle, storedSettings, taskDialog, untestable, waitBooted,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NOW = new Date(2026, 11, 23, 10, 0, 0);
const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the pre2 fails and the store is read-only (first-load)";
const HOSTILE = '<img src=x onerror="window.__pwned=1">';
const THIS_WEEK = 'Dec 21 – Dec 27';

const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });

/** Seed `list` with `mp.settings` `settings`, add the Storage spy, fix (or install) the clock at `now` and open `/`; waits for the calendar. */
async function open(page, list, { settings = { view: 'calendar', calendarMode: 'week' }, now = NOW, install = false } = {}) {
  const { blobs } = await seedList(page, list, { local: { 'mp.settings': settings } });
  await page.addInitScript(STORAGE_SPY);
  if (install) await page.clock.install({ time: now });
  else await page.clock.setFixedTime(now);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await expect(page.locator('#app')).toHaveAttribute('data-view', 'calendar');
  await expect(titleOf(page)).toBeVisible();
  return { blobs };
}

const calendarOf = (page) => page.locator('#calendar');
const titleOf = (page) => calendarOf(page).locator('.cal-title');
const modeButton = (page, mode) => calendarOf(page).getByRole('group', { name: CALENDAR_WORDS.range, exact: true }).getByRole('button', { name: CALENDAR_WORDS[mode], exact: true });
const pressMode = (page, mode) => modeButton(page, mode).click();
const nav = (page, name) => calendarOf(page).getByRole('button', { name, exact: true });
const days = (page) => calendarOf(page).locator('li.wday');
const rowsOf = (page, date) => dayOf(page, date).locator('button.wev');
const datesShown = (page) => days(page).evaluateAll((els) => els.map((el) => el.dataset.date));
const overdueList = (page) => calendarOf(page).getByRole('list', { name: /overdue:$/ });
const undatedList = (page) => calendarOf(page).getByRole('list', { name: CALENDAR_WORDS.undatedNote, exact: true });
const settingsRaw = async (page) => (await readLocal(page, ['mp.settings']))['mp.settings'] ?? null;
const settingsWrites = async (page) => (await spyLog(page)).filter((w) => w.key === 'mp.settings');

/** The dates from `first` for `n` days. */
function dates(first, n) {
  const [y, m, d] = first.split('-').map(Number);
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10));
}

/** The page shows `mode`: both buttons' `aria-pressed`, and the week or the grid, never both. */
async function expectMode(page, mode) {
  await expect(modeButton(page, mode)).toHaveAttribute('aria-pressed', 'true');
  await expect(modeButton(page, mode === 'week' ? 'month' : 'week')).toHaveAttribute('aria-pressed', 'false');
  await expect(calendarOf(page).locator(mode === 'week' ? 'ul.week' : 'table.cal-grid')).toBeVisible();
  await expect(calendarOf(page).locator(mode === 'week' ? 'table.cal-grid' : 'ul.week')).toHaveCount(0);
  await expect(titleOf(page)).toHaveText(mode === 'week' ? THIS_WEEK : 'December 2026');
}

// ---------- CW1: the choice is remembered ----------

test('CW1. Week is still Week after a reload, Month still Month @smoke', async ({ page }, testInfo) => {
  const { blobs } = await open(page, [item('t_cw1', 'Write the report', { due: '2026-12-21' })], { settings: { view: 'calendar' } });
  await expectMode(page, 'month');
  await showWeek(page);
  await expectMode(page, 'week');
  if (!blobs) {
    // the store is read-only (first-load): the switch works on this page only, and says so
    untestable(testInfo, NO_BLOB);
    await expect(page.locator('#toasts .toast, dialog .toast').first().locator('.toast-text')).toHaveText(MODE_NOT_SAVED); // Changes on purpose in v1.9.0: Report this
    await pressMode(page, 'month');
    await expectMode(page, 'month');
    return;
  }
  await expect.poll(() => storedSettings(page)).toEqual({ view: 'calendar', calendarMode: 'week' });
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  await expectMode(page, 'week');
  await pressMode(page, 'month');
  await expectMode(page, 'month');
  await expect.poll(() => storedSettings(page)).toEqual({ view: 'calendar', calendarMode: 'month' });
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  await expectMode(page, 'month');
});

// ---------- CW2: only a press writes ----------

test('CW2. one mp.settings write per press, every other field kept; none for the shown mode, ‹ Today ›, a dialog or a load; an unknown value stays until a press', async ({ page }) => {
  const seeded = { view: 'calendar', calendarMode: 'year', x_other: { keep: [1, 'two'] }, defaultColor: '#336699' };
  await open(page, [item('t_cw2', 'Write the report', { due: '2026-12-21' })], { settings: seeded });
  const before = await settingsRaw(page);
  await storeIdle(page);
  await expectMode(page, 'month');
  expect(await settingsWrites(page), 'the load writes no mp.settings').toEqual([]);

  await pressMode(page, 'month'); // the shown mode
  for (const name of [CALENDAR_WORDS.prev, CALENDAR_WORDS.next, CALENDAR_WORDS.today]) await nav(page, name).click();
  await storeIdle(page);
  expect(await settingsWrites(page)).toEqual([]);
  expect(await settingsRaw(page), 'the unknown mode stays as it was stored').toBe(before);

  await pressMode(page, 'week');
  await expectMode(page, 'week');
  await expect.poll(() => storedSettings(page)).toEqual({ ...seeded, calendarMode: 'week' });
  await storeIdle(page);
  expect(await settingsWrites(page)).toHaveLength(1);

  await pressMode(page, 'week'); // the shown mode again
  for (const name of [CALENDAR_WORDS.prevWeek, CALENDAR_WORDS.nextWeek, CALENDAR_WORDS.nextWeek, CALENDAR_WORDS.today]) await nav(page, name).click();
  await chipOf(dayOf(page, '2026-12-21'), 'Write the report').click();
  await expect(taskDialog(page)).toBeVisible();
  await taskDialog(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(taskDialog(page)).toHaveCount(0);
  await storeIdle(page);
  expect(await settingsWrites(page), 'nothing but the one press wrote').toHaveLength(1);

  await pressMode(page, 'month');
  await expect.poll(() => storedSettings(page)).toEqual({ ...seeded, calendarMode: 'month' });
  await pressMode(page, 'week');
  await expect.poll(() => storedSettings(page)).toEqual({ ...seeded, calendarMode: 'week' });
  await storeIdle(page);
  expect(await settingsWrites(page)).toHaveLength(3);

  const stored = await settingsRaw(page);
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  await expectMode(page, 'week');
  await storeIdle(page);
  expect(await settingsWrites(page), 'a load with a stored Week writes nothing').toEqual([]);
  expect(await settingsRaw(page)).toBe(stored);
});

// ---------- CW3: the week ----------

/** Stored order differs from the order in a day: timed rows first, by time, then date-only ones as stored. Monday the 21st is past, Wednesday the 23rd today. */
const WEEK_LIST = () => [
  item('t_cw_lab', 'Lab notebook', { due: '2026-12-23' }),
  item('t_cw_sync', 'Team sync', { kind: 'event', due: '2026-12-23', dueTime: '14:00', endTime: '16:00' }),
  item('t_cw_quiz', 'Morning quiz', { due: '2026-12-23', dueTime: '08:30' }),
  item('t_cw_html', HOSTILE, { due: '2026-12-24' }),
  item('t_cw_allday', 'Library day', { kind: 'event', due: '2026-12-21' }),
  item('t_cw_black', 'Black ink', { due: '2026-12-21', color: '#000000' }),
  item('t_cw_done', 'Turned in', { due: '2026-12-21', completed: true }),
  item('t_cw_fair', 'Career fair', { kind: 'event', due: '2026-12-21', dueTime: '12:00', endTime: '15:00', completed: true }),
  item('t_cw_gym', 'Gym session', { due: '2026-12-21', dueTime: '07:00', color: '#ffffff' }),
  item('t_cw_plain', 'Plain', { due: '2026-12-25', color: '' }),
  item('t_cw_concert', 'Concert', { kind: 'event', due: '2026-12-27', dueTime: '18:00' }),
  item('t_cw_late', 'Late one', { due: '2026-12-18' }),
  item('t_cw_next', 'Next week', { due: '2026-12-28' }),
  item('t_cw_free', 'Sometime'),
];

/** Each day of the week: its heading, the count in its name and its rows as [text, class]. */
const DAYS = [
  ['2026-12-21', 'Mon 21', 'Monday, December 21, 5 items', [
    ['7amGym session, overdue', 'wev od'], ['◷ 12pm–3pmCareer fair, event, dismissed', 'wev ev done'], ['◷ all dayLibrary day, event, over', 'wev ev done'],
    ['all dayBlack ink, overdue', 'wev od'], ['all dayTurned in, completed', 'wev done'],
  ]],
  ['2026-12-22', 'Tue 22', 'Tuesday, December 22, no items', []],
  ['2026-12-23', 'Wed 23 · today', 'Wednesday, December 23, today, 3 items', [['8:30amMorning quiz, overdue', 'wev od'], ['◷ 2pm–4pmTeam sync, event', 'wev ev'], ['all dayLab notebook', 'wev']]],
  ['2026-12-24', 'Thu 24', 'Thursday, December 24, 1 item', [[`all day${HOSTILE}`, 'wev']]],
  ['2026-12-25', 'Fri 25', 'Friday, December 25, 1 item', [['all dayPlain', 'wev']]],
  ['2026-12-26', 'Sat 26', 'Saturday, December 26, no items', []],
  ['2026-12-27', 'Sun 27', 'Sunday, December 27, 1 item', [['◷ 6pmConcert, event', 'wev ev']]],
];

test('CW3. Monday to Sunday, today third: each row\'s day, order, text, class and color, `free`, the names of the days, both notes; a hostile title is text', async ({ page }) => {
  await open(page, WEEK_LIST());
  const calendar = calendarOf(page);
  await expect(titleOf(page)).toHaveText(THIS_WEEK);
  await expect(calendar.getByRole('list', { name: THIS_WEEK, exact: true })).toBeVisible();
  await expect(days(page)).toHaveCount(7);
  expect(await datesShown(page), 'Monday to Sunday').toEqual(dates('2026-12-21', 7));
  await expect(days(page).locator('h4')).toHaveText(DAYS.map((d) => d[1]));

  for (const [date, , name, rows] of DAYS) {
    const day = dayOf(page, date);
    await expect(day.locator('h4'), date).toHaveAccessibleName(name);
    await expect(rowsOf(page, date), date).toHaveText(rows.map((r) => r[0]));
    if (rows.length === 0) {
      await expect(day.locator('p.wnone'), date).toHaveText(CALENDAR_WORDS.free);
      await expect(day.locator('ul'), date).toHaveCount(0);
    } else {
      await expect(rowsOf(page, date), date).toHaveClass(rows.map((r) => r[1]));
      await expect(day.locator('p.wnone'), date).toHaveCount(0);
      await expect(day.locator('ul.agenda'), date).toHaveAccessibleName(name);
    }
  }

  // today is marked, once, where it falls
  await expect(dayOf(page, '2026-12-23')).toHaveClass('wday today');
  await expect(dayOf(page, '2026-12-23')).toHaveAttribute('aria-current', 'date');
  await expect(calendar.locator('[aria-current="date"]')).toHaveCount(1);
  await expect(calendar.locator('li.wday.today')).toHaveCount(1);

  // a row found through its day's list
  const monday = calendar.getByRole('list', { name: /^Monday, December 21/ });
  await expect(monday.getByRole('button')).toHaveCount(5);
  await expect(monday.getByRole('button', { name: /Gym session/ })).toBeVisible();
  await expect(chipOf(dayOf(page, '2026-12-23'), 'Team sync')).toHaveAttribute('title', 'Team sync • Wed, Dec 23 • 2:00 PM – 4:00 PM');

  // color: the item's own on `--c` and on the row's strip; an item with no color has the theme's
  const paintOf = (locator) => locator.evaluate((el) => [el.style.getPropertyValue('--c'), getComputedStyle(el).borderLeftColor]);
  expect(await paintOf(chipOf(dayOf(page, '2026-12-21'), 'Black ink'))).toEqual(['#000000', 'rgb(0, 0, 0)']);
  expect(await paintOf(chipOf(dayOf(page, '2026-12-21'), 'Gym session'))).toEqual(['#ffffff', 'rgb(255, 255, 255)']);
  const plain = await paintOf(chipOf(dayOf(page, '2026-12-25'), 'Plain'));
  expect(plain[0]).toBe('');
  expect(['rgb(0, 0, 0)', 'rgb(255, 255, 255)']).not.toContain(plain[1]);

  // a hostile title is text, nowhere markup
  await expect(rowsOf(page, '2026-12-24').locator('.ctt')).toHaveText(HOSTILE);
  await expect(calendar.locator('img')).toHaveCount(0);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();

  // the notes stand below the week: the overdue one, oldest first, then the items with no date; the hint is last
  // Changes on purpose in v1.5.2: the hint that items can be dragged
  expect(await calendar.locator(':scope > *').evaluateAll((els) => els.map((el) => el.className))).toEqual(['cal-head', 'week', 'cal-note overdue', 'cal-note undated', 'cal-hint']);
  await expect(overdueList(page)).toHaveAccessibleName(CALENDAR_WORDS.overdueNote(4));
  await expect(overdueList(page).locator('.ctt')).toHaveText(['Late one', 'Gym session', 'Black ink', 'Morning quiz']);
  await expect(undatedList(page).locator('.ctt')).toHaveText(['Sometime']);
});

// ---------- CW4: a page that opens in Week ----------

test('CW4. opened in Week: ‹ › and Today, the title over the year, the overdue note at this week only; Month and Week each keep their place', async ({ page }) => {
  await open(page, [
    item('t_cw4_late', 'Late one', { due: '2026-12-18' }),
    item('t_cw4_free', 'Sometime'),
    item('t_cw4_jan', 'In January', { due: '2027-01-01' }),
  ]);
  const calendar = calendarOf(page);
  const press = async (name, times = 1) => { for (let i = 0; i < times; i++) await nav(page, name).click(); };
  const expectWeek = async (title, first) => {
    await expect(titleOf(page)).toHaveText(title);
    await expect(days(page)).toHaveCount(7);
    expect(await datesShown(page), title).toEqual(dates(first, 7));
  };
  await expectWeek(THIS_WEEK, '2026-12-21');
  await expect(calendar.locator('table'), 'no month was built').toHaveCount(0);
  await expect(overdueList(page).locator('.ctt')).toHaveText(['Late one']);

  // › works before any month was drawn; the title names the year of another year's last day
  await press(CALENDAR_WORDS.nextWeek);
  await expectWeek('Dec 28 – Jan 3, 2027', '2026-12-28');
  await expect(titleOf(page)).toHaveAttribute('aria-live', 'polite');
  await expect(nav(page, CALENDAR_WORDS.nextWeek), 'the button keeps the focus').toBeFocused();
  await expect(chipOf(dayOf(page, '2027-01-01'), 'In January')).toBeVisible();
  await expect(overdueList(page), 'no overdue note in another week').toHaveCount(0);
  await expect(undatedList(page).locator('.ctt')).toHaveText(['Sometime']);
  await expect(calendar.locator('[aria-current="date"]')).toHaveCount(0);
  await press(CALENDAR_WORDS.nextWeek);
  await expectWeek('Jan 4 – Jan 10, 2027', '2027-01-04');

  await press(CALENDAR_WORDS.today);
  await expectWeek(THIS_WEEK, '2026-12-21');
  await expect(overdueList(page).locator('.ctt')).toHaveText(['Late one']);

  // ‹: what was due earlier is in the week before, without the note
  await press(CALENDAR_WORDS.prevWeek);
  await expectWeek('Dec 14 – Dec 20', '2026-12-14');
  await expect(chipOf(dayOf(page, '2026-12-18'), 'Late one')).toBeVisible();
  await expect(overdueList(page)).toHaveCount(0);
  await expect(undatedList(page).locator('.ctt')).toHaveText(['Sometime']);

  // each mode keeps its own place, over Month | Week and List | Calendar
  await pressMode(page, 'month');
  await expect(titleOf(page)).toHaveText('December 2026');
  await press(CALENDAR_WORDS.next, 2);
  await expect(titleOf(page)).toHaveText('February 2027');
  await pressMode(page, 'week');
  await expectWeek('Dec 14 – Dec 20', '2026-12-14');
  await pressMode(page, 'month');
  await expect(titleOf(page)).toHaveText('February 2027');
  const overList = async () => {
    await page.getByRole('group', { name: CALENDAR_WORDS.view, exact: true }).getByRole('button', { name: CALENDAR_WORDS.list, exact: true }).click();
    await expect(page.locator('#calendar')).toBeHidden();
    await showCalendar(page);
  };
  await overList();
  await expect(titleOf(page)).toHaveText('February 2027');
  await pressMode(page, 'week');
  await overList();
  await expectWeek('Dec 14 – Dec 20', '2026-12-14');

  // Today resets only the shown mode's place
  await press(CALENDAR_WORDS.today);
  await expectWeek(THIS_WEEK, '2026-12-21');
  await pressMode(page, 'month');
  await expect(titleOf(page), 'the week\'s Today left the month').toHaveText('February 2027');
  await pressMode(page, 'week');
  await press(CALENDAR_WORDS.nextWeek);
  await pressMode(page, 'month');
  await press(CALENDAR_WORDS.today);
  await expect(titleOf(page)).toHaveText('December 2026');
  await pressMode(page, 'week');
  await expectWeek('Dec 28 – Jan 3, 2027', '2026-12-28');
});

// ---------- CW5: the dialog a row opens ----------

test('CW5. a row opens its dialog by click and by Enter; the focus follows a re-dated row, goes to the title or the undated note; ＋ New lands there too', async ({ page }) => {
  await open(page, [
    item('t_cw5_a', 'Alpha', { due: '2026-12-21' }),
    item('t_cw5_b', 'Bravo', { due: '2026-12-22' }),
  ]);
  const dialog = taskDialog(page);
  const title = dialog.getByRole('textbox', { name: 'Title', exact: true });
  const due = dialog.getByLabel('Due date', { exact: true });
  const save = async () => {
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  };
  const row = chipOf(dayOf(page, '2026-12-21'), 'Alpha');
  await row.click();
  await expect(dialog).toHaveAccessibleName('Edit task');
  await expect(title).toHaveValue('Alpha');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row).toBeFocused();

  // Enter, and a date inside the week: the row moves and has the focus
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveAccessibleName('Edit task');
  await due.fill('2026-12-24');
  await save();
  const moved = chipOf(dayOf(page, '2026-12-24'), 'Alpha');
  await expect(moved).toBeFocused();
  await expect(rowsOf(page, '2026-12-21')).toHaveCount(0);
  await expect(dayOf(page, '2026-12-21').locator('p.wnone')).toHaveText(CALENDAR_WORDS.free);

  // a date outside the week: the focus goes to the title
  await page.keyboard.press('Enter');
  await expect(title).toHaveValue('Alpha');
  await due.fill('2027-01-05');
  await save();
  await expect(chipOf(calendarOf(page), 'Alpha')).toHaveCount(0);
  await expect(titleOf(page)).toBeFocused();

  // a cleared date: the item's chip in the undated note
  await chipOf(dayOf(page, '2026-12-22'), 'Bravo').click();
  await expect(title).toHaveValue('Bravo');
  await due.fill('');
  await save();
  await expect(chipOf(undatedList(page), 'Bravo')).toBeFocused();
  await expect(rowsOf(page, '2026-12-22')).toHaveCount(0);

  // ＋ New has no date: it lands in the note, first as it is first in the stored list
  await page.getByRole('button', { name: 'New task', exact: true }).click();
  await title.fill('Fresh one');
  await save();
  await expect(undatedList(page).locator('.ctt')).toHaveText(['Fresh one', 'Bravo']);
});

// ---------- CW6: the clock ----------

test('CW6. the clock strikes an ended event\'s row and outlines a due minute; a new week moves a followed week on, not a chosen one; nothing is written', async ({ page }) => {
  await open(page, [
    item('t_cw6_ev', 'Ends at two', { kind: 'event', due: '2026-12-19', dueTime: '13:00', endTime: '14:00' }),
    item('t_cw6_task', 'Due at two', { due: '2026-12-19', dueTime: '14:00' }),
  ], { now: new Date(2026, 11, 19, 13, 59, 30), install: true }); // a Saturday
  await storeIdle(page);
  await expect(titleOf(page)).toHaveText('Dec 14 – Dec 20');
  const event = chipOf(dayOf(page, '2026-12-19'), 'Ends at two');
  const task = chipOf(dayOf(page, '2026-12-19'), 'Due at two');
  await expect(event).toHaveClass('wev ev');
  await expect(task).toHaveClass('wev');
  await expect(overdueList(page)).toHaveCount(0);
  const baseline = await spyLog(page);

  await page.clock.runFor(32_000); // 14:00:02
  await expect(event).toHaveClass('wev ev done');
  await expect(task).toHaveClass('wev od');
  await expect(overdueList(page).locator('.ctt')).toHaveText(['Due at two']);

  // over a midnight inside the week: the same seven days, today's mark on the last
  await page.clock.fastForward(new Date(2026, 11, 20, 23, 59, 30) - new Date(2026, 11, 19, 14, 0, 2));
  await expect(dayOf(page, '2026-12-20')).toHaveClass('wday today');
  await expect(titleOf(page)).toHaveText('Dec 14 – Dec 20');
  expect(await datesShown(page)).toEqual(dates('2026-12-14', 7));

  // a new week begins: a followed week moves on, with no press
  await page.clock.runFor(60_000); // 00:00:30 on Monday the 21st
  await expect(titleOf(page)).toHaveText('Dec 21 – Dec 27');
  expect(await datesShown(page)).toEqual(dates('2026-12-21', 7));
  await expect(dayOf(page, '2026-12-21')).toHaveClass('wday today');
  await expect(overdueList(page).locator('.ctt')).toHaveText(['Due at two']);

  // a chosen week stays, over a midnight and on to the day it becomes this week
  await nav(page, CALENDAR_WORDS.nextWeek).click();
  await expect(titleOf(page)).toHaveText('Dec 28 – Jan 3, 2027');
  await page.clock.fastForward('24:00:00'); // Tuesday the 22nd
  await expect(titleOf(page)).toHaveText('Dec 28 – Jan 3, 2027');
  expect(await datesShown(page)).toEqual(dates('2026-12-28', 7));
  await expect(overdueList(page)).toHaveCount(0);
  await page.clock.fastForward(6 * 86_400_000); // Monday the 28th: the chosen week is this week
  await expect(dayOf(page, '2026-12-28')).toHaveClass('wday today');
  await expect(titleOf(page)).toHaveText('Dec 28 – Jan 3, 2027');
  await expect(overdueList(page).locator('.ctt')).toHaveText(['Due at two']);

  // so the page follows again
  await page.clock.fastForward(7 * 86_400_000); // Monday 4 January
  await expect(titleOf(page)).toHaveText('Jan 4 – Jan 10');
  expect(await datesShown(page)).toEqual(dates('2027-01-04', 7));
  await expect(dayOf(page, '2027-01-04')).toHaveClass('wday today');
  await storeIdle(page);
  expect(await spyLog(page), 'the clock and ‹ › write nothing').toEqual(baseline);
});

// ---------- CW7: nothing moves; narrow pages and forced colors ----------

const HEAD_BOXES = [
  '.app-header', '.b-strip', '.b-toolbar', '#calendar .cal-head .seg', '#calendar .cal-head .seg button:nth-child(1)', '#calendar .cal-head .seg button:nth-child(2)',
  '#calendar .cal-nav', '#calendar .cal-nav button:nth-child(1)', '#calendar .cal-nav button:nth-child(2)', '#calendar .cal-nav button:nth-child(3)',
];

/** The boxes of `HEAD_BOXES` in document coordinates, rounded to a hundredth. The pointer is moved off the page's buttons first. */
async function boxesOf(page) {
  await page.mouse.move(0, 0);
  return page.evaluate(async (selectors) => {
    await document.fonts.ready;
    const round = (v) => Math.round(v * 100) / 100;
    return selectors.map((selector) => {
      const r = document.querySelector(selector).getBoundingClientRect();
      return [selector, round(r.x + window.scrollX), round(r.y + window.scrollY), round(r.width), round(r.height)];
    });
  }, HEAD_BOXES);
}

/** How far the document can scroll sideways, in px. */
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
/** The week's columns and rows (distinct left and top edges of its days) and the heights of their headings. */
const layoutOf = (page) => days(page).evaluateAll((els) => ({
  columns: new Set(els.map((el) => Math.round(el.getBoundingClientRect().x))).size,
  rows: new Set(els.map((el) => Math.round(el.getBoundingClientRect().y))).size,
  headings: els.map((el) => el.querySelector('h4').getBoundingClientRect().height),
}));

test('CW7. the header, Month | Week and ‹ Today › hold their boxes in both modes and over the weeks; one column up to 960 px, forced colors, 320 px', async ({ page }, testInfo) => {
  const long = 'L'.repeat(200);
  await open(page, [
    item('t_cw7_long', `Long ${long}`, { due: '2026-12-23', dueTime: '09:30' }),
    item('t_cw7_ev', 'Workshop', { kind: 'event', due: '2026-12-22', dueTime: '09:30', endTime: '11:45' }),
    item('t_cw7_free', `Free ${long}`),
  ], { settings: { view: 'calendar' } });
  await expect(titleOf(page)).toHaveText('December 2026');
  const month = await boxesOf(page);
  const same = async (title) => {
    await expect(titleOf(page)).toHaveText(title);
    expect(await boxesOf(page), `${title}: nothing moved`).toEqual(month);
  };
  await pressMode(page, 'week');
  await same(THIS_WEEK);
  await nav(page, CALENDAR_WORDS.nextWeek).click();
  await same('Dec 28 – Jan 3, 2027');
  await nav(page, CALENDAR_WORDS.nextWeek).click();
  await same('Jan 4 – Jan 10, 2027');
  await nav(page, CALENDAR_WORDS.today).click();
  await nav(page, CALENDAR_WORDS.prevWeek).click();
  await same('Dec 14 – Dec 20');
  await pressMode(page, 'month');
  await same('December 2026');

  if (testInfo.project.name !== 'desktop') return; // the widths are swept once
  await pressMode(page, 'week');
  await nav(page, CALENDAR_WORDS.today).click();
  await expect(titleOf(page)).toHaveText(THIS_WEEK);
  for (const width of [390, 960]) {
    await page.setViewportSize({ width, height: 900 });
    const { columns, rows } = await layoutOf(page);
    expect({ columns, rows }, `${width} px: the days under each other`).toEqual({ columns: 1, rows: 7 });
  }
  await page.setViewportSize({ width: 961, height: 900 });
  const wide = await layoutOf(page);
  expect({ columns: wide.columns, rows: wide.rows }, '961 px: seven columns').toEqual({ columns: 7, rows: 1 });
  expect(wide.headings, 'today\'s heading is as high as the others\'').toEqual(Array(7).fill(wide.headings[1]));

  await page.setViewportSize({ width: 320, height: 700 });
  await expect(chipOf(dayOf(page, '2026-12-23'), `Long ${long}`)).toBeVisible();
  expect(await sideways(page), 'no sideways scroll at 320 px').toBeLessThanOrEqual(0);

  // forced colors drop the ring's shadow: today's day has an outline
  await page.emulateMedia({ forcedColors: 'active' });
  const highlight = await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.setProperty('forced-color-adjust', 'none');
    probe.style.setProperty('background-color', 'Highlight');
    document.body.append(probe);
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return color;
  });
  const outlines = await days(page).evaluateAll((els) => els.map((el) => {
    const s = getComputedStyle(el);
    return s.outlineStyle === 'none' ? 'none' : `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`;
  }));
  expect(outlines, 'today is the third day').toEqual(['none', 'none', `solid 2px ${highlight}`, ...Array(4).fill('none')]);
});
