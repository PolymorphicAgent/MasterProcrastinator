// The month of the Calendar view (v1.5.0, the brief's CM1 to CM9; roadmap sections 4.4, 5 and 7): the grid and its chips, the navigation, the dialogs a chip opens
// and where the focus goes, the notes, the phone's dots and agenda, what the clock changes, an item that can't change, an unreadable list, 320 px and forced colors.
// Real mode at `REAL_URL` with the view stored as `calendar`, no WebGL, the clock fixed at 2026-12-19 10:00 local (CM7 installs its own). CM1's list is the items
// of the fixtures `v2-task-dates` and `v2-events` (dated around that instant) and four of this spec's; the other lists are built here.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   CM1  date-only items first in a day; a chip's title put in with `innerHTML`
//   CM2  Today not going back to following
//   CM3  no focus rule when a chip's dialog closes; F3's plain `.chip.od` (the overdue outline replaces the focus ring)
//   CM4  the month not drawn again when the store changes (neither its `change` nor its `state` listener)
//   CM5  the overdue note in every month
//   CM6  the dots without their `::after`; a tap on a chip picking the day too
//   CM7  the month not on the list's clock; a chosen month forgotten at the next day
//   CM8  a chip opening an item with no reason to be read-only; the sentence shown whenever the list is unreadable
//   CM9  the dots without `forced-color-adjust: none`; the notes' chips not cut at the page's width; no forced-colors rule for today's number

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL, SEED_URL } from '../../helpers/urls.js';
import { STORAGE_SPY, spyLog } from '../classic/store-support.js';
import { fakes } from '../classic/inline-support.js';
import { CALENDAR_WORDS } from '../../../src/ui/calendar/model.js';
import { WORDS } from '../../../src/ui/list-model.js';
import {
  cellOf, chipOf, fixtureLocalOf, noWebGL, seedList, storeIdle, storedList, taskDialog, waitBooted,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NOW = new Date(2026, 11, 19, 10, 0, 0);
const HOSTILE = '<img src=x onerror="window.__pwned=1">';

const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });

/** Seed `list` with the stored view `calendar` and `local`, add the Storage spy, fix (or install) the clock at `now` and open `/`; waits for the month. */
async function openMonth(page, list, { now = NOW, install = false, local = {} } = {}) {
  await seedList(page, list, { local: { 'mp.settings': { view: 'calendar' }, ...local } });
  await page.addInitScript(STORAGE_SPY);
  if (install) await page.clock.install({ time: now });
  else await page.clock.setFixedTime(now);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await expect(page.locator('#app')).toHaveAttribute('data-view', 'calendar');
  await expect(calendarOf(page).locator('.cal-title')).toBeVisible();
}

const calendarOf = (page) => page.locator('#calendar');
const titleOf = (page) => calendarOf(page).locator('.cal-title');
const cells = (page) => calendarOf(page).locator('td[data-date]');
const nav = (page, name) => calendarOf(page).getByRole('button', { name, exact: true });
const chipsIn = (page, date) => cellOf(page, date).locator('button.chip');
const overdueList = (page) => calendarOf(page).getByRole('list', { name: /overdue:$/ });
const undatedList = (page) => calendarOf(page).getByRole('list', { name: CALENDAR_WORDS.undatedNote, exact: true });
const narrowOf = (testInfo) => testInfo.project.name === 'mobile';
const undoButton = (page) => page.locator('.toast').getByRole('button', { name: 'Undo', exact: true });

/** The dates from `first` for `n` days. */
function dates(first, n) {
  const [y, m, d] = first.split('-').map(Number);
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10));
}

// ---------- CM1: December 2026 ----------

const EXTRAS = () => [
  item('t_cm_nov', 'Thanksgiving leftovers', { due: '2026-11-30', color: '#ffffff' }),
  item('t_cm_black', 'Black ink', { due: '2026-12-04', color: '#000000' }),
  item('t_cm_plain', 'Plain', { due: '2026-12-04', color: '' }),
  item('t_cm_ny', 'New Year brunch', { kind: 'event', due: '2027-01-01', dueTime: '11:00' }),
];

/** Every day of the December 2026 grid that has chips, with their titles in order. */
const DECEMBER = {
  '2026-11-30': ['Thanksgiving leftovers'],
  '2026-12-01': ['Old completed task'],
  '2026-12-03': ['Submit FAFSA'],
  '2026-12-04': ['Black ink', 'Plain'],
  '2026-12-10': ['Study group'],
  '2026-12-15': ['A finished note from a later version'],
  '2026-12-16': ['Library book return'],
  '2026-12-17': ['Return library books'],
  '2026-12-18': ['Office hours', 'Finished with a bell'],
  '2026-12-19': ['Morning quiz', 'Problem set 7', 'Team sync', 'Game night', 'Lab notebook', 'Library day', 'Lab report window'],
  '2026-12-20': [HOSTILE, 'Essay draft'],
  '2026-12-21': ['Odd time entry', 'Finish problem set'],
  '2026-12-22': ['Gym session', 'Career fair', 'Study group', 'Call the bank'],
  '2026-12-23': ['Concert', 'Dinner with Sam'],
  '2026-12-24': ['Flight check-in', 'Gift wrapping', 'A note from a later version'],
  '2026-12-25': ['Holiday dinner prep'],
  '2026-12-26': ['Untracked task'],
  '2026-12-27': ['Old created task'],
  '2026-12-28': ['Conference trip'],
  '2027-01-01': ['New Year brunch'],
};

test('CM1. December 2026: the cells, today, each day\'s chips in order with their text, class and color; a hostile title is text; the days\' names', async ({ page }, testInfo) => {
  const list = [...fixtureLocalOf('v2-task-dates')['hw.tasks'], ...fixtureLocalOf('v2-events')['hw.tasks'], ...EXTRAS()];
  await openMonth(page, list);
  const narrow = narrowOf(testInfo);
  const calendar = calendarOf(page);
  await expect(titleOf(page)).toHaveText('December 2026');
  await expect(calendar.getByRole('table', { name: 'December 2026', exact: true })).toBeVisible();
  const headers = calendar.getByRole('columnheader');
  // Changes on purpose in v1.5.1: weeks start on Monday
  await expect(headers).toHaveText(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
  for (let i = 0; i < 7; i++) await expect(headers.nth(i)).toHaveAccessibleName(CALENDAR_WORDS.weekdays[i]);

  const grid = dates('2026-11-30', 35);
  expect(await cells(page).evaluateAll((els) => els.map((el) => el.dataset.date)), 'five weeks, Monday first').toEqual(grid);
  for (const date of grid) {
    await expect(chipsIn(page, date).locator('.ctt'), date).toHaveText(DECEMBER[date] ?? []);
    await expect(cellOf(page, date).locator('.dn'), date).toHaveText(String(Number(date.slice(8))));
  }
  await expect(cellOf(page, '2026-11-30')).toHaveClass(/\bout\b/);
  await expect(cellOf(page, '2026-12-01')).not.toHaveClass(/\bout\b/);
  await expect(cellOf(page, '2027-01-03')).toHaveClass(/\bout\b/);

  // today: one `aria-current`, on the cell, or on the day's button on a phone
  await expect(cellOf(page, '2026-12-19')).toHaveClass(/\btoday\b/);
  await expect(calendar.locator('[aria-current="date"]')).toHaveCount(1);
  await expect(narrow ? cellOf(page, '2026-12-19').locator('button.day') : cellOf(page, '2026-12-19')).toHaveAttribute('aria-current', 'date');

  // the names of a day: a neighbouring month's, an empty one, today's, and one of another year
  const names = {
    '2026-11-30': 'Monday, November 30, 1 item',
    '2026-12-30': 'Wednesday, December 30, no items',
    '2026-12-19': 'Saturday, December 19, today, 7 items',
    '2027-01-01': 'Friday, January 1, 2027, 1 item',
  };
  for (const [date, name] of Object.entries(names)) {
    await expect(cellOf(page, date).locator('span.vh').first(), date).toHaveText(name);
    if (narrow) await expect(cellOf(page, date).locator('button.day'), date).toHaveAccessibleName(name);
  }

  // text and class
  const rows = [
    ['2026-12-19', 0, '8:30am Morning quiz, overdue', 'chip od'],
    ['2026-12-19', 1, '2pm Problem set 7', 'chip'],
    ['2026-12-19', 2, '◷ 2pm Team sync, event', 'chip ev'],
    ['2026-12-19', 3, '◷ 10pm Game night, event', 'chip ev'],
    ['2026-12-19', 4, 'Lab notebook', 'chip'],
    ['2026-12-19', 5, '◷ Library day, event', 'chip ev'],
    ['2026-12-19', 6, '◷ Lab report window, event, over', 'chip ev done'],
    ['2026-12-03', 0, 'Submit FAFSA, completed', 'chip done'],
    ['2026-12-10', 0, '◷ 7pm Study group, event, dismissed', 'chip ev done'],
    ['2026-12-18', 0, '◷ 9am Office hours, event, over', 'chip ev done'],
    ['2026-12-22', 1, '◷ 12pm Career fair, event, dismissed', 'chip ev done'],
    ['2026-12-16', 0, '5pm Library book return, overdue', 'chip od'],
    ['2026-11-30', 0, 'Thanksgiving leftovers, overdue', 'chip od'],
  ];
  for (const [date, i, text, className] of rows) {
    await expect(chipsIn(page, date).nth(i)).toHaveText(text);
    await expect(chipsIn(page, date).nth(i)).toHaveClass(className);
  }
  await expect(chipsIn(page, '2026-12-19').nth(2)).toHaveAttribute('title', 'Team sync • Sat, Dec 19 • 2:00 PM – 4:00 PM');
  await expect(chipsIn(page, '2026-12-21').nth(1)).toHaveAttribute('title', 'Finish problem set • Dec 21, 2026 • due in 2 days');

  // color: the item's own on `--c` (a wide chip's strip, a phone's dot), none for an item with no color
  const paintOf = (locator) => locator.evaluate((el, phone) => [el.style.getPropertyValue('--c'), getComputedStyle(el)[phone ? 'backgroundColor' : 'borderLeftColor']], narrow);
  expect(await paintOf(chipOf(cellOf(page, '2026-12-04'), 'Black ink'))).toEqual(['#000000', 'rgb(0, 0, 0)']);
  expect(await paintOf(chipOf(cellOf(page, '2026-11-30'), 'Thanksgiving leftovers'))).toEqual(['#ffffff', 'rgb(255, 255, 255)']);
  const plain = await paintOf(chipOf(cellOf(page, '2026-12-04'), 'Plain'));
  expect(plain[0]).toBe('');
  expect(['rgb(0, 0, 0)', 'rgb(255, 255, 255)']).not.toContain(plain[1]);

  // a hostile title is text, nowhere markup
  await expect(chipsIn(page, '2026-12-20').first().locator('.ctt')).toHaveText(HOSTILE);
  await expect(calendar.locator('img')).toHaveCount(0);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
});

// ---------- CM2: the navigation ----------

test('CM2. ‹, Today and › move the month: six weeks in August 2026, the year\'s edge, and Today goes back to following', async ({ page }) => {
  await openMonth(page, [item('t_cm2', 'Alpha', { due: '2026-12-21' })]);
  const press = async (name, times = 1) => { for (let i = 0; i < times; i++) await nav(page, name).click(); };
  const first = () => cells(page).first();
  const last = () => cells(page).last();
  await expect(titleOf(page)).toHaveText('December 2026');
  await expect(cells(page)).toHaveCount(35);

  await press(CALENDAR_WORDS.next);
  await expect(titleOf(page)).toHaveText('January 2027');
  await expect(titleOf(page)).toHaveAttribute('aria-live', 'polite');
  // Changes on purpose in v1.5.1: weeks start on Monday
  await expect(first()).toHaveAttribute('data-date', '2026-12-28');
  await expect(last()).toHaveAttribute('data-date', '2027-01-31');
  await expect(cellOf(page, '2026-12-31')).toHaveClass(/\bout\b/);
  await expect(cellOf(page, '2026-12-31').locator('span.vh').first()).toHaveText('Thursday, December 31, 2026, no items');
  await expect(calendarOf(page).locator('[aria-current="date"]'), 'today is not in this grid').toHaveCount(0);
  await expect(chipOf(calendarOf(page), 'Alpha')).toHaveCount(0);

  await press(CALENDAR_WORDS.today);
  await expect(titleOf(page)).toHaveText('December 2026');
  await expect(calendarOf(page).locator('[aria-current="date"]')).toHaveCount(1);

  await press(CALENDAR_WORDS.prev, 4);
  await expect(titleOf(page)).toHaveText('August 2026');
  await expect(cells(page)).toHaveCount(42);
  await expect(calendarOf(page).locator('tbody tr')).toHaveCount(6);
  await expect(first()).toHaveAttribute('data-date', '2026-07-27'); // Changes on purpose in v1.5.1: weeks start on Monday
  await expect(last()).toHaveAttribute('data-date', '2026-09-06');
  await expect(nav(page, CALENDAR_WORDS.prev), 'the button keeps the focus').toBeFocused();

  // › back to December: the page follows today again, and Today changes nothing
  await press(CALENDAR_WORDS.next, 4);
  await expect(titleOf(page)).toHaveText('December 2026');
  await expect(chipOf(cellOf(page, '2026-12-21'), 'Alpha')).toBeVisible();
  await press(CALENDAR_WORDS.today);
  await expect(titleOf(page)).toHaveText('December 2026');
});

// ---------- CM3: the dialog a chip opens ----------

/** The computed ring of the focused element and the color of `var(--focus)` here. */
const ringOf = (locator) => locator.evaluate((el) => {
  const probe = document.createElement('span');
  probe.style.color = 'var(--focus)';
  el.ownerDocument.body.append(probe);
  const focus = getComputedStyle(probe).color;
  probe.remove();
  const s = getComputedStyle(el);
  return { style: s.outlineStyle, width: s.outlineWidth, color: s.outlineColor, focus };
});

/** Focus `locator` and come back to it by the keyboard, so `:focus-visible` matches. */
async function keyboardFocus(page, locator) {
  await locator.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(locator).toBeFocused();
}

test('CM3. a chip opens its dialog by click and by Enter; the focus follows a moved chip, comes back after Cancel and goes to the title after a deletion', async ({ page }) => {
  await openMonth(page, [
    item('t_cm3_a', 'Alpha', { due: '2026-12-21' }),
    item('t_cm3_b', 'Bravo', { due: '2026-12-22' }),
    item('t_cm3_od', 'Late one', { due: '2026-12-10' }),
  ]);
  const chip = chipOf(cellOf(page, '2026-12-21'), 'Alpha');
  const dialog = taskDialog(page);
  await chip.click();
  await expect(dialog).toHaveAccessibleName('Edit task');
  await expect(dialog.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('Alpha');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(chip).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(dialog).toHaveAccessibleName('Edit task');
  await dialog.getByLabel('Due date', { exact: true }).fill('2026-12-28');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const moved = chipOf(cellOf(page, '2026-12-28'), 'Alpha');
  await expect(moved).toBeFocused();
  await expect(chipsIn(page, '2026-12-21')).toHaveCount(0);

  // deleted while its dialog is open: the focus goes to the month's title
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  const status = await page.evaluate(async () => (await (await (await import('/src/main.js')).boot).store.removeItems(['t_cm3_a'])).status);
  expect(status).toBe('written');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(titleOf(page)).toBeFocused();
  await expect(chipOf(calendarOf(page), 'Alpha')).toHaveCount(0);

  // an overdue chip focused by the keyboard has the focus ring, not the overdue outline: in the grid and in the note
  for (const overdue of [chipOf(cellOf(page, '2026-12-10'), 'Late one'), chipOf(overdueList(page), 'Late one')]) {
    await expect(overdue).toHaveClass(/\bod\b/);
    await keyboardFocus(page, overdue);
    const ring = await ringOf(overdue);
    expect(ring).toEqual({ style: 'solid', width: '2px', color: ring.focus, focus: ring.focus });
  }
});

// ---------- CM4: new items ----------

test('CM4. ＋ New, N and ＋ Event land in the undated note or on their day, and Undo takes each out', async ({ page }) => {
  await openMonth(page, [item('t_cm4', 'Existing', { due: '2026-12-22' })]);
  const dialog = taskDialog(page);
  const save = async (title) => {
    await dialog.getByRole('textbox', { name: 'Title', exact: true }).fill(title);
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  };
  const undo = async (title) => {
    await undoButton(page).click();
    await expect(chipOf(calendarOf(page), title)).toHaveCount(0);
    await expect.poll(async () => (await storedList(page)).map((t) => t.title)).toEqual(['Existing']);
  };

  await page.getByRole('button', { name: 'New task', exact: true }).click();
  await save('No date task');
  await expect(chipOf(undatedList(page), 'No date task')).toBeVisible();
  await undo('No date task');
  await expect(undatedList(page)).toHaveCount(0);

  await page.keyboard.press('n');
  await dialog.getByLabel('Due date', { exact: true }).fill('2026-12-28');
  await save('Keyed task');
  await expect(chipOf(cellOf(page, '2026-12-28'), 'Keyed task')).toBeVisible();
  await undo('Keyed task');

  await page.getByRole('button', { name: 'New event', exact: true }).click();
  await expect(dialog).toHaveAccessibleName('New event');
  await save('Fresh event');
  const event = chipOf(cellOf(page, '2026-12-19'), 'Fresh event');
  await expect(event).toHaveClass(/\bev\b/);
  await undo('Fresh event');
});

// ---------- CM5: the notes ----------

test('CM5. the overdue note, oldest first, and the undated note; only the undated one stays in another month', async ({ page }) => {
  await openMonth(page, [
    item('t_cm5_today', 'This morning', { due: '2026-12-19', dueTime: '08:30' }),
    item('t_cm5_free', 'Sometime'),
    item('t_cm5_tenth', 'The tenth', { due: '2026-12-10' }),
    item('t_cm5_done', 'Done, no date', { completed: true }),
    item('t_cm5_gone', 'Dismissed, no date', { kind: 'event', completed: true }),
    item('t_cm5_first', 'The first', { due: '2026-12-01' }),
    item('t_cm5_call', 'Call Sam', { kind: 'event' }),
    item('t_cm5_late', 'Old event', { kind: 'event', due: '2026-12-02' }),
  ]);
  const overdue = overdueList(page);
  await expect(overdue).toHaveAccessibleName(CALENDAR_WORDS.overdueNote(3));
  await expect(overdue.locator('.ctt')).toHaveText(['The first', 'The tenth', 'This morning']);
  await expect(overdue.locator('button.chip.od')).toHaveCount(3);
  await expect(undatedList(page).locator('.ctt'), 'live items with no date, in stored order').toHaveText(['Sometime', 'Call Sam']);
  // a note's chip opens its item
  await chipOf(overdue, 'The tenth').click();
  await expect(taskDialog(page).getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('The tenth');
  await taskDialog(page).getByRole('button', { name: 'Cancel', exact: true }).click();

  for (const [button, title] of [[CALENDAR_WORDS.next, 'January 2027'], [CALENDAR_WORDS.prev, 'November 2026']]) {
    await nav(page, CALENDAR_WORDS.today).click();
    await nav(page, button).click();
    await expect(titleOf(page)).toHaveText(title);
    await expect(overdue, `${title}: no overdue note`).toHaveCount(0);
    await expect(undatedList(page).locator('.ctt')).toHaveText(['Sometime', 'Call Sam']);
  }
  await nav(page, CALENDAR_WORDS.today).click();
  await expect(overdue.locator('.ctt')).toHaveText(['The first', 'The tenth', 'This morning']);
});

// ---------- CM6: the phone ----------

/** The box of the screen around a dot's centre where a tap still hits it, measured by `elementFromPoint` in quarter pixels. */
const hitArea = (dot) => dot.evaluate((el) => {
  el.scrollIntoView({ block: 'center' });
  const r = el.getBoundingClientRect();
  const cx = r.x + r.width / 2;
  const cy = r.y + r.height / 2;
  const STEP = 0.25;
  const hits = (x, y) => document.elementFromPoint(x, y) === el;
  if (!hits(cx, cy)) return null;
  const reach = (dx, dy) => {
    let k = 0;
    while (k < 200 && hits(cx + dx * (k + 1) * STEP, cy + dy * (k + 1) * STEP)) k += 1;
    return k * STEP;
  };
  return { width: reach(-1, 0) + reach(1, 0) + STEP, height: reach(0, -1) + reach(0, 1) + STEP };
});

test('CM6. on a phone the dots are tap targets, a day is picked by its number or the empty part of its cell, and the agenda lists it', async ({ page }, testInfo) => {
  test.skip(!narrowOf(testInfo), 'the phone layout: dots and the agenda at 390 px (the other widths show text chips)');
  const day = (id, title, due, extra = {}) => item(id, title, { due, ...extra });
  await openMonth(page, [
    day('t_cm6_1', 'One', '2026-12-19', { dueTime: '09:00' }),
    day('t_cm6_2', 'Two', '2026-12-19', { kind: 'event', dueTime: '13:00', endTime: '16:00' }),
    day('t_cm6_3', 'Three', '2026-12-19'),
    day('t_cm6_4', 'Four', '2026-12-19'),
    day('t_cm6_5', 'Five', '2026-12-19'),
    day('t_cm6_6', 'Solo', '2026-12-21'),
    // Changes on purpose in v1.5.1: weeks start on Monday, so these two are the grid's last and first columns
    day('t_cm6_7', 'Sunday end', '2026-12-27'),
    day('t_cm6_8', 'Monday start', '2026-12-28'),
    day('t_cm6_9', 'Fair', '2026-12-23', { kind: 'event', dueTime: '12:00', endTime: '15:00', completed: true }),
  ]);
  const calendar = calendarOf(page);
  const agenda = calendar.locator('.day-agenda');
  const heading = agenda.locator('h4');
  const rows = agenda.locator('.wev');

  const column = (date) => cellOf(page, date).evaluate((el) => el.cellIndex);
  expect([await column('2026-12-27'), await column('2026-12-28')], 'the last column and the first').toEqual([6, 0]);

  // every dot's centre hits it, and its hit area is at least 24 px both ways
  const dots = calendar.locator('table button.chip');
  await expect(dots).toHaveCount(9);
  for (let i = 0; i < 9; i++) {
    const dot = dots.nth(i);
    const name = await dot.locator('.ctt').textContent();
    expect((await dot.boundingBox()).width, `${name} is a dot`).toBe(12);
    const area = await hitArea(dot);
    expect(area, `${name}: the centre of the dot is the dot`).not.toBeNull();
    expect(area.width, `${name}: the hit area's width`).toBeGreaterThanOrEqual(24);
    expect(area.height, `${name}: the hit area's height`).toBeGreaterThanOrEqual(24);
  }

  // today's agenda at first
  await expect(heading).toHaveText('Sat, Dec 19');
  await expect(heading).toHaveAttribute('aria-label', 'Saturday, December 19, today, 5 items');
  await expect(rows.locator('.ctt')).toHaveText(['One', 'Two', 'Three', 'Four', 'Five']);
  await expect(rows.locator('small > span:last-child')).toHaveText(['9am', '1pm–4pm', 'all day', 'all day', 'all day']);
  await expect(cellOf(page, '2026-12-19').locator('button.day')).toHaveAttribute('aria-current', 'date');
  await expect(cellOf(page, '2026-12-19')).not.toHaveAttribute('aria-current', 'date');

  // the day number picks the day; one button is pressed and its cell is ringed
  await cellOf(page, '2026-12-23').locator('button.day').tap();
  await expect(heading).toHaveText('Wed, Dec 23');
  await expect(rows).toHaveText(['◷ 12pm–3pmFair, event, dismissed']);
  await expect(rows).toHaveClass('wev ev done');
  await expect(cellOf(page, '2026-12-23').locator('button.day')).toHaveAttribute('aria-pressed', 'true');
  await expect(calendar.locator('button.day[aria-pressed="true"]')).toHaveCount(1);
  await expect(cellOf(page, '2026-12-23')).toHaveClass(/\bsel\b/);

  // the empty part of a cell picks it: an empty day, and one with a dot. A click at the point, not a tap: Chromium's touch adjustment snaps a tap near a day's
  // button to the button, which would test the button instead of the cell.
  const clickLowerRight = async (date) => {
    const cell = cellOf(page, date);
    const box = await cell.boundingBox();
    await cell.click({ position: { x: box.width - 4, y: box.height - 4 } });
  };
  await clickLowerRight('2026-12-30');
  await expect(heading).toHaveText('Wed, Dec 30');
  await expect(agenda.locator('.wnone')).toHaveText(CALENDAR_WORDS.free);
  await expect(rows).toHaveCount(0);
  await clickLowerRight('2026-12-21');
  await expect(heading).toHaveText('Mon, Dec 21');
  await expect(rows.locator('.ctt')).toHaveText(['Solo']);

  // a dot opens its item and leaves the picked day
  await chipOf(cellOf(page, '2026-12-23'), 'Fair').tap();
  await expect(taskDialog(page).getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('Fair');
  await taskDialog(page).getByRole('button', { name: 'Cancel', exact: true }).tap();
  await expect(taskDialog(page)).toHaveCount(0);
  await expect(heading).toHaveText('Mon, Dec 21');

  // an agenda row opens its item, and the focus comes back to the row
  await rows.first().tap();
  await expect(taskDialog(page).getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('Solo');
  await taskDialog(page).getByRole('button', { name: 'Cancel', exact: true }).tap();
  await expect(rows.first()).toBeFocused();

  // another month drops the picked day: the 1st there, today again back in this month
  await nav(page, CALENDAR_WORDS.next).tap();
  await expect(heading).toHaveText('Fri, Jan 1');
  await nav(page, CALENDAR_WORDS.prev).tap();
  await expect(heading).toHaveText('Sat, Dec 19');
});

// ---------- CM7: the clock ----------

test('CM7. the clock strikes an ended event and outlines a due minute with nothing written; midnight moves today, and the month only of a following page', async ({ page }) => {
  await openMonth(page, [
    item('t_cm7_ev', 'Ends at two', { kind: 'event', due: '2026-12-19', dueTime: '13:00', endTime: '14:00' }),
    item('t_cm7_task', 'Due at two', { due: '2026-12-19', dueTime: '14:00' }),
  ], { now: new Date(2026, 11, 19, 13, 59, 30), install: true });
  await storeIdle(page);
  const cell = cellOf(page, '2026-12-19');
  const event = chipOf(cell, 'Ends at two');
  const task = chipOf(cell, 'Due at two');
  await expect(event).toHaveClass('chip ev');
  await expect(task).toHaveClass('chip');
  await expect(overdueList(page)).toHaveCount(0);
  const baseline = await spyLog(page);

  await page.clock.runFor(32_000); // 14:00:02
  await expect(event).toHaveClass('chip ev done');
  await expect(task).toHaveClass('chip od');
  await expect(overdueList(page).locator('.ctt')).toHaveText(['Due at two']);
  await storeIdle(page);
  expect(await spyLog(page), 'the clock writes nothing').toEqual(baseline);

  // a following page goes on to the next month
  await page.clock.fastForward(new Date(2026, 11, 31, 23, 59, 30) - new Date(2026, 11, 19, 14, 0, 2));
  await expect(titleOf(page)).toHaveText('December 2026');
  await expect(cellOf(page, '2026-12-31')).toHaveClass(/\btoday\b/);
  await page.clock.runFor(60_000); // 00:00:30 on 1 January
  await expect(titleOf(page)).toHaveText('January 2027');
  await expect(cellOf(page, '2027-01-01')).toHaveClass(/\btoday\b/);
  await expect(calendarOf(page).locator('td.today')).toHaveCount(1);

  // a chosen month stays; today moves inside it, and past it
  await nav(page, CALENDAR_WORDS.prev).click();
  await expect(titleOf(page)).toHaveText('December 2026');
  await expect(cellOf(page, '2027-01-01')).toHaveClass(/\btoday\b/);
  await page.clock.fastForward('24:00:00');
  await expect(cellOf(page, '2027-01-02')).toHaveClass(/\btoday\b/);
  await expect(titleOf(page)).toHaveText('December 2026');
  // Changes on purpose in v1.5.1: weeks start on Monday, so 3 January is in December's grid and 4 January is not
  await page.clock.fastForward('24:00:00');
  await expect(cellOf(page, '2027-01-03')).toHaveClass(/\btoday\b/);
  await page.clock.fastForward('24:00:00');
  await expect(calendarOf(page).locator('td.today')).toHaveCount(0);
  await expect(titleOf(page)).toHaveText('December 2026');
  await nav(page, CALENDAR_WORDS.today).click();
  await expect(titleOf(page)).toHaveText('January 2027');
  await expect(cellOf(page, '2027-01-04')).toHaveClass(/\btoday\b/);
});

// ---------- CM8: what can't change ----------

const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('CM8. an inline item opens read-only; an unreadable list shows the sentence, and one made unreadable while the calendar shows keeps its chips', async ({ page, context }) => {
  // the move of the inline data fails at its file put, so the item stays inline
  await fakes(page, { putFail: 'files' });
  await openMonth(page, [
    item('t_cm8_in', 'Old inline', { due: '2026-12-21', iconDataURL: PIXEL, iconName: 'a.png', iconType: 'image/png' }),
    item('t_cm8_b', 'Plain one', { due: '2026-12-22' }),
  ]);
  await storeIdle(page);
  const dialog = taskDialog(page);
  await chipOf(cellOf(page, '2026-12-21'), 'Old inline').click();
  await expect(dialog).toHaveAccessibleName('View task');
  await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
  await dialog.locator('button:text-is("Close")').click();
  await expect(dialog).toHaveCount(0);
  await chipOf(cellOf(page, '2026-12-22'), 'Plain one').click();
  await expect(dialog).toHaveAccessibleName('Edit task');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();

  // another tab makes the list unreadable: this page keeps its chips, without the sentence
  const other = await context.newPage();
  await other.route(`**${SEED_URL}`, (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>other</title>' }));
  await other.goto(SEED_URL);
  await other.evaluate(() => localStorage.setItem('hw.tasks', '{"not": "a list"}'));
  await expect(page.locator('#app-status')).toContainText('Read-only (unreadable).');
  await expect(chipOf(cellOf(page, '2026-12-21'), 'Old inline')).toBeVisible();
  await expect(chipOf(cellOf(page, '2026-12-22'), 'Plain one')).toBeVisible();
  await expect(calendarOf(page).locator('.cal-empty')).toHaveCount(0);
  await other.close();

  // a load with that list shows the sentence in place of the grid and the notes
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  await expect(calendarOf(page).locator('.cal-empty')).toHaveText(WORDS.unreadableList);
  await expect(calendarOf(page).locator('table, .cal-note, .day-agenda')).toHaveCount(0);
  await expect(titleOf(page)).toHaveText('December 2026');
});

// ---------- CM9: 320 px and forced colors ----------

/** How far the document can scroll sideways, in px. */
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const styleOf = (locator, names, pseudo = null) => locator.evaluate((el, [list, p]) => Object.fromEntries(list.map((n) => [n, getComputedStyle(el, p)[n]])), [names, pseudo]);
/** The computed color of the system's Highlight as a background, from a probe that keeps it in forced colors. */
const highlightOf = (page) => page.evaluate(() => {
  const probe = document.createElement('div');
  probe.style.setProperty('forced-color-adjust', 'none');
  probe.style.setProperty('background-color', 'Highlight');
  document.body.append(probe);
  const color = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return color;
});

test('CM9. at 320 px there is no sideways scroll, and in forced colors the states of dots and chips still show', async ({ page }, testInfo) => {
  const long = 'L'.repeat(200);
  await openMonth(page, [
    item('t_cm9_od', `Late ${long}`, { due: '2026-12-10' }),
    item('t_cm9_done', `Done ${long}`, { due: '2026-12-11', completed: true, color: '#ffffff' }),
    item('t_cm9_free', `Free ${long}`),
    item('t_cm9_live', 'Live', { due: '2026-12-22' }),
  ]);
  const late = chipOf(cellOf(page, '2026-12-10'), `Late ${long}`);
  const done = chipOf(cellOf(page, '2026-12-11'), `Done ${long}`);
  const todayNumber = cellOf(page, '2026-12-19').locator('.dn');
  const seeThrough = 'rgba(0, 0, 0, 0)';

  // the project's own width, in forced colors: a chip keeps a border, an overdue one a second line
  await page.emulateMedia({ forcedColors: 'active' });
  if (!narrowOf(testInfo)) {
    const chip = await styleOf(chipOf(cellOf(page, '2026-12-22'), 'Live'), ['borderTopStyle', 'borderTopWidth']);
    expect(chip).toEqual({ borderTopStyle: 'solid', borderTopWidth: '1px' });
    expect(await styleOf(late, ['outlineStyle', 'outlineWidth'])).toEqual({ outlineStyle: 'solid', outlineWidth: '2px' });
    expect((await styleOf(done, ['textDecorationLine'])).textDecorationLine).toBe('line-through');
  }
  await page.emulateMedia({ forcedColors: 'none' });

  await page.setViewportSize({ width: 320, height: 700 });
  await expect(late).toBeVisible();
  expect((await late.boundingBox()).width, 'a dot at 320 px').toBe(12);
  expect(await sideways(page), 'no sideways scroll').toBeLessThanOrEqual(0);
  await page.emulateMedia({ forcedColors: 'active' });
  expect(await sideways(page), 'no sideways scroll in forced colors').toBeLessThanOrEqual(0);
  // the dots keep their rings, the finished one its line across, the overdue one its second ring; today's number is filled
  const live = await styleOf(chipOf(cellOf(page, '2026-12-22'), 'Live'), ['boxShadow']);
  expect(live.boxShadow, 'a dot keeps its ring').not.toBe('none');
  expect((await styleOf(done, ['boxShadow'])).boxShadow, 'a finished dot keeps its two rings').toContain('inset');
  const line = await styleOf(done, ['height', 'backgroundColor'], '::before');
  expect(line.height).toBe('2px');
  expect(line.backgroundColor, 'the line across shows').not.toBe(seeThrough);
  expect(await styleOf(late, ['outlineStyle', 'outlineWidth'])).toEqual({ outlineStyle: 'solid', outlineWidth: '2px' });
  expect((await styleOf(todayNumber, ['backgroundColor'])).backgroundColor, 'today\'s number is filled').toBe(await highlightOf(page));
});
