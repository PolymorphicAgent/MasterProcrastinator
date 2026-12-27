// The new app's list with due times, completed and created dates and reminder bells (v1.4.1, the brief's DL1 to DL8): the label of a timed task and its
// overdue moment, the order of one date, the card's metaline (`completed Dec 2`, `🔔 2`, `created Nov 28`), "Show date created" (the toolbar ⋯ item and Settings >
// General's switch), the clock that turns a timed task overdue, the hold of a checked-off task and a read-only store.
//
// Real mode at `REAL_URL` on `v2-task-dates` (tests/fixtures/v2-task-dates.json). Every test sets the clock in LOCAL time (`DATES_NOW`, Sat 2026-12-19 10:00:
// `setFixedTime` where nothing moves, `install` where the timers run), never the fixture's `t0` (`playwright.config.js` pins no time zone). The words come from
// `WORDS`, `CREATED_NOT_SAVED` and `CREATED_SWITCH_LABEL` (pure modules, imported instead of copied). Playwright's WebKit cannot store a Blob in IndexedDB (the
// store is read-only there) and never settles a click on a list this long (WEBKIT_CLICK): its `@smoke` run is DL1, which only reads; the others skip there.
//
// What the fixture puts where at DATES_NOW (Sat 2026-12-19 10:00), in stored order:
//   Active (16)    Problem set 7 (today 14:00, `[60, 1440]`), Morning quiz (today 08:30, passed), Lab notebook (today), Essay draft (Dec 20 23:59), Library book return
//                  (Dec 16 17:00), Call the bank / Gym session (07:15) / Study group (18:00) (all Dec 22), Someday errand (no date, time 09:30 and `[60]` stored),
//                  Odd time entry (Dec 21, time `9:30` is invalid), Untracked task (no createdAt), Old created task (created Oct 5 2025), Gift wrapping (`[1440, 60, 60]`),
//                  Flight check-in (Dec 24 09:00, `[0]`), Holiday dinner prep (`[5, 60, 1440, 2880]`), Concert (an event with `[60]`)
//   Completed (4)  Submit FAFSA (Dec 2), Old completed task (no completedAt), Last year form (Nov 30 2025), Finished with a bell (`[60]`, Dec 17)
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   DL1  the passed rule off (`Morning quiz` says `due today`)
//   DL4  a write of `mp.settings` at load; the patch built from `settingsView` (the sort and the particles are stored too)
//   DL6  the clock waking for events only (the label stays `due today` at 14:00:02)
//   DL7  no hold; the handle removed during the hold; the counts taken from the held sections
//   DL5b `S.created?.refresh()` dropped from `lookAgain` AND the same-tab hook's refresh dropped (either alone passes: `store.resync()` in `lookAgain` raises a `change` of
//        `mp.settings`, so each path covers the other; the two are kept as the brief's item 10 gives them)
//   DL8  `showCreatedOf` ignoring the stored value; the General switch put back on a failed write

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { STORAGE_SPY, spyLog } from '../classic/store-support.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { CREATED_NOT_SAVED } from '../../../src/ui/sort.js';
import {
  DATES_NOW, cardOfApp, cardTitles, completedSummary, createdLines, createdMenuItem, createdSwitch, listState, moreButton, noWebGL, openCardMenu, openDates,
  openSettingsDialog, particlesState, searchSwitch, seedFixtureLocal, settingsWriteLog, storedList, storedSettings, storeIdle, toggleCreatedItem, waitBooted,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the store is read-only (first-load), so nothing can be saved";
// Playwright's WebKit (Linux) never finishes a click's "stable" check on a page of 14 or more cards at `/` (a plain list of 14 hangs, 13 does not; found
// with a scratch spec in v1.4.1): the fixture has 16 Active cards, so the specs that click skip in WebKit with this reason and DL1 (read only) opens the
// accordion without a click.
const WEBKIT_CLICK = "Playwright's WebKit never settles a click's stable check on a page of 14 or more cards (the fixture has 20)";

const ACTIVE = [
  'Problem set 7', 'Morning quiz', 'Lab notebook', 'Essay draft', 'Library book return', 'Call the bank', 'Gym session', 'Study group', 'Someday errand', 'Odd time entry',
  'Untracked task', 'Old created task', 'Gift wrapping', 'Flight check-in', 'Holiday dinner prep', 'Concert',
];
const COMPLETED = ['Submit FAFSA', 'Old completed task', 'Last year form', 'Finished with a bell'];

const due = (page, title) => cardOfApp(page, title).first().locator('.due');
const titlesAre = (page, section, expected) => expect.poll(() => cardTitles(page, section), { message: `the ${section} cards` }).toEqual(expected);
const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const rawOf = async (page, key) => (await readLocal(page, [key]))[key] ?? null;

/** ⋯ > Sort…, then the bar's Sort select set to `value` (`dueAsc`, `dueDesc`). */
async function sortBy(page, value) {
  await moreButton(page).click();
  await page.getByRole('menuitem', { name: /^Sort…/ }).click();
  const select = page.getByRole('combobox', { name: 'Sort', exact: true });
  await expect(select).toBeFocused();
  await select.selectOption(value);
}

// ---------- DL1: the labels ----------

test('DL1. a timed task shows its time and is overdue once it has passed; a date-only task stays due today; a stale or invalid time is not shown @smoke', async ({ page }) => {
  await openDates(page);
  await titlesAre(page, 'active', ACTIVE);
  // today: the time is in the label; at 10:00 the 14:00 task is due today, the 08:30 one has passed (a task is overdue from its minute), a date-only one is due today
  await expect(due(page, 'Problem set 7')).toHaveText('Today 2:00 PM • due today');
  await expect(due(page, 'Problem set 7')).toHaveClass('due today');
  await expect(due(page, 'Morning quiz')).toHaveText('Today 8:30 AM • overdue');
  await expect(due(page, 'Morning quiz')).toHaveClass('due overdue');
  await expect(due(page, 'Lab notebook')).toHaveText('Today • due today');
  await expect(due(page, 'Lab notebook')).toHaveClass('due today');
  // another day: the time follows the date, the relative text is by calendar day
  await expect(due(page, 'Essay draft')).toHaveText('Dec 20, 2026 11:59 PM • due tomorrow');
  await expect(due(page, 'Essay draft')).toHaveClass('due');
  await expect(due(page, 'Library book return')).toHaveText('Dec 16, 2026 5:00 PM • overdue 3 days');
  await expect(due(page, 'Library book return')).toHaveClass('due overdue');
  await expect(due(page, 'Call the bank')).toHaveText('Dec 22, 2026 • due in 3 days');
  await expect(due(page, 'Gym session')).toHaveText('Dec 22, 2026 7:15 AM • due in 3 days');
  await expect(due(page, 'Study group')).toHaveText('Dec 22, 2026 6:00 PM • due in 3 days');
  // an undated task keeps its stored time and does not show it; an invalid time ("9:30") is not a time
  await expect(due(page, 'Someday errand')).toHaveText('No date');
  await expect(due(page, 'Someday errand')).toHaveClass('due');
  await expect(due(page, 'Odd time entry')).toHaveText('Dec 21, 2026 • due in 2 days');
  // an event shows its start time and no relative text
  await expect(due(page, 'Concert')).toHaveText('Wed, Dec 23 • 6:00 PM');
  // Completed shows the date and the time and no state (opened without a click: see WEBKIT_CLICK)
  await page.evaluate(() => { document.querySelector('#list details.b-acc:has(.completed-cards)').open = true; });
  await titlesAre(page, 'completed', COMPLETED);
  await expect(due(page, 'Submit FAFSA')).toHaveText('Dec 3, 2026');
  await expect(due(page, 'Submit FAFSA')).toHaveClass('due');
  await expect(due(page, 'Last year form')).toHaveText('Dec 1, 2025');
});

// ---------- DL2: the order of one date ----------

test('DL2. Sort > Due date: on one date the timed tasks come first in time order and the date-only ones after them; latest first reverses it; undated is last', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await openDates(page);
  await sortBy(page, 'dueAsc');
  await titlesAre(page, 'active', [
    'Library book return', // Dec 16
    'Morning quiz', 'Problem set 7', 'Lab notebook', // Dec 19: 08:30, 14:00, then date-only
    'Essay draft', 'Odd time entry', // Dec 20, Dec 21 (its invalid time counts as none)
    'Gym session', 'Study group', 'Call the bank', // Dec 22: 07:15, 18:00, then date-only (stored first, listed last)
    'Concert', // Dec 23, an event by its start
    'Flight check-in', 'Gift wrapping', // Dec 24: 09:00, then date-only
    'Holiday dinner prep', 'Untracked task', 'Old created task',
    'Someday errand', // no date: last
  ]);
  await sortBy(page, 'dueDesc');
  await titlesAre(page, 'active', [
    'Old created task', 'Untracked task', 'Holiday dinner prep', // the dates, latest first
    'Gift wrapping', 'Flight check-in', // Dec 24 reversed: date-only first, then the time
    'Concert',
    'Call the bank', 'Study group', 'Gym session', // Dec 22 reversed: date-only, 18:00, 07:15
    'Odd time entry', 'Essay draft',
    'Lab notebook', 'Problem set 7', 'Morning quiz',
    'Library book return',
    'Someday errand', // no date: still last
  ]);
});

// ---------- DL3: the metaline ----------

test('DL3. the metaline: completed dates, reminder bells with their text, and no created line by default', async ({ page }) => {
  await openDates(page);
  await completedSummary(page).click();
  const card = (title) => cardOfApp(page, title).first();
  // completed: the stored stamp's date, the year when it isn't this year, "(date unknown)" with no stamp; never on an active card
  await expect(card('Submit FAFSA').locator('.completed')).toHaveText('completed Dec 2');
  await expect(card('Last year form').locator('.completed')).toHaveText('completed Nov 30, 2025');
  await expect(card('Old completed task').locator('.completed')).toHaveText('completed (date unknown)');
  await expect(card('Finished with a bell').locator('.completed')).toHaveText('completed Dec 17');
  await expect(page.locator('#list .completed-cards .card .completed')).toHaveCount(4);
  await expect(page.locator('#list .active-cards .card .completed')).toHaveCount(0);
  // the bells: the count is decoration, the text is the accessible name and the title; the list is shown ascending (the stored `[1440, 60, 60]` too)
  const bells = [
    ['Problem set 7', '🔔 2', 'Reminders: 1 hour before, 1 day before'],
    ['Gift wrapping', '🔔 2', 'Reminders: 1 hour before, 1 day before'],
    ['Flight check-in', '🔔 1', 'Reminders: At the time'],
    ['Holiday dinner prep', '🔔 4', 'Reminders: 5 minutes before, 1 hour before, 1 day before, 2 days before'],
    ['Concert', '🔔 1', 'Reminders: 1 hour before'],
  ];
  for (const [title, count, text] of bells) {
    const bell = card(title).locator('.rembell');
    await expect(bell, `${title}: one bell`).toHaveCount(1);
    await expect(bell.locator('[aria-hidden="true"]')).toHaveText(count);
    await expect(bell.locator('.rembell-text')).toHaveText(text);
    await expect(bell).toHaveAttribute('title', text);
    await expect(bell).toHaveAccessibleName(text);
  }
  // no bell on a completed task (it has `[60]` stored), on an undated one (`[60]` stored) or on a task with no lead time
  for (const title of ['Finished with a bell', 'Someday errand', 'Morning quiz', 'Odd time entry']) await expect(card(title).locator('.rembell'), `${title}: no bell`).toHaveCount(0);
  await expect(page.locator('#list .rembell')).toHaveCount(bells.length);
  // the order inside the metaline: the bell, nothing else
  await expect(card('Problem set 7').locator('.metaline > *')).toHaveCount(1);
  // the created line is off until the setting is on
  await expect(createdLines(page)).toHaveCount(0);
});

// ---------- DL4: Show date created ----------

test('DL4. ⋯ > Show date created: the created lines appear, mp.settings is written once and never at load, a reload keeps it, General\'s switch follows and turns it off @smoke', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', WEBKIT_CLICK);
  await openDates(page);
  expect(await settingsWriteLog(page), 'the load writes no mp.settings').toEqual([]);
  expect(await rawOf(page, 'mp.settings')).toBeNull();
  await moreButton(page).click();
  const item = createdMenuItem(page);
  await expect(item).toHaveAttribute('aria-checked', 'false');
  await item.click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  // the lines appear at once, one per card; an item with no createdAt says so, one from another year says the year
  await expect(createdLines(page)).toHaveCount(ACTIVE.length + COMPLETED.length);
  await expect(createdLines(page).filter({ hasText: 'created (date unknown)' })).toHaveCount(1);
  await expect(cardOfApp(page, 'Untracked task').first().locator('.created')).toHaveText('created (date unknown)');
  await expect(cardOfApp(page, 'Old created task').first().locator('.created')).toHaveText('created Oct 5, 2025');
  await expect(cardOfApp(page, 'Problem set 7').first().locator('.created')).toHaveText('created Nov 28');
  await expect(cardOfApp(page, 'Problem set 7').first().locator('.metaline > *')).toHaveText(['🔔 2Reminders: 1 hour before, 1 day before', 'created Nov 28']);
  await expect.poll(() => storedSettings(page)).toEqual({ showCreated: true });
  await storeIdle(page);
  expect(await settingsWriteLog(page), 'one write, by the change').toHaveLength(1);
  await expect(toastOf(page)).toHaveCount(0);

  // a reload keeps it, writes nothing, and the item shows it checked
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  await expect(createdLines(page)).toHaveCount(ACTIVE.length + COMPLETED.length);
  await moreButton(page).click();
  await expect(createdMenuItem(page)).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await storeIdle(page);
  expect(await settingsWriteLog(page), 'the reload writes nothing').toEqual([]);

  // Settings > General: the same setting, on; off hides the lines and writes false
  const dialog = await openSettingsDialog(page);
  const sw = createdSwitch(dialog);
  await expect(sw).toBeChecked();
  // Changes on purpose in v1.4.3: General has two switches; "Search in the toolbar" beside it stays off and is never part of this write
  await expect(dialog.getByRole('switch')).toHaveCount(2);
  await expect(searchSwitch(dialog)).not.toBeChecked();
  await sw.click();
  await expect(sw).not.toBeChecked();
  await expect(createdLines(page)).toHaveCount(0);
  await expect.poll(() => storedSettings(page)).toEqual({ showCreated: false });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await moreButton(page).click();
  await expect(createdMenuItem(page)).toHaveAttribute('aria-checked', 'false');
});

test('DL4b. a first write adds only showCreated: classic\'s hw.sort and hw.particles still seed the sort and the particles', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await openDates(page, { local: { 'hw.sort': 'title', 'hw.particles': '0' } });
  expect(await rawOf(page, 'mp.settings')).toBeNull();
  expect((await listState(page)).sort, 'the sort is classic\'s').toBe('title');
  expect((await particlesState(page)).on, 'particles are off, as classic left them').toBe(false);
  await toggleCreatedItem(page);
  await expect(createdLines(page)).toHaveCount(ACTIVE.length + COMPLETED.length);
  await expect.poll(() => rawOf(page, 'mp.settings')).toBe('{"showCreated":true}');
  await storeIdle(page);
  expect(await rawOf(page, 'hw.sort'), 'classic\'s keys are left alone').toBe('title');
  expect(await rawOf(page, 'hw.particles')).toBe('0');
  // still seeded from classic after a reload (the new app stored neither)
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  const state = await listState(page);
  expect(state.sort).toBe('title');
  expect(state.sortStored, 'the sort is still classic\'s, not stored by the new app').toBe(false);
  expect((await particlesState(page)).on).toBe(false);
  expect(await rawOf(page, 'mp.settings')).toBe('{"showCreated":true}');
});

test('DL4c. a v2 import whose settings say showCreated: true shows the created lines and a checked ⋯ item without a reload, and writes nothing more', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await openDates(page);
  expect(await rawOf(page, 'mp.settings')).toBeNull();
  await expect(createdLines(page)).toHaveCount(0);
  const task = { id: 't_dl4c', title: 'Imported dl4c', due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1700000000000, kind: 'task' };
  const file = { format: 'master-procrastinator', version: 2, app: '1.4.0', exportedAt: '2026-12-15T12:00:00.000Z', tasks: [task], settings: { showCreated: true } };
  // Settings > Data > Import a file…, with Settings ticked
  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settings.getByRole('tab', { name: 'Data', exact: true }).click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), settings.getByRole('button', { name: 'Import a file…', exact: true }).click()]);
  await chooser.setFiles({ name: 'dl4c.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file), 'utf8') });
  const dialog = page.locator('dialog.mp-import');
  await expect(dialog).toBeVisible();
  const box = dialog.getByRole('checkbox', { name: 'Settings', exact: true });
  await expect(dialog.locator('.import-group').filter({ hasText: 'Settings' })).toContainText('Show date created');
  await box.check();
  await dialog.getByRole('button', { name: 'Merge', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toContainText('Imported: 1 new, settings.');
  // no reload: the lines are there (the import is in this tab and raises no storage event) and the item is checked
  await expect(createdLines(page)).toHaveCount(ACTIVE.length + COMPLETED.length + 1);
  await expect.poll(() => storedSettings(page)).toEqual({ showCreated: true });
  await settings.getByRole('tab', { name: 'General', exact: true }).click();
  await expect(createdSwitch(settings), 'General\'s switch shows the imported value').toBeChecked();
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await moreButton(page).click();
  await expect(createdMenuItem(page)).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await storeIdle(page);
  expect(await settingsWriteLog(page), 'one write of mp.settings: the import\'s').toHaveLength(1);
  expect((await storedList(page)).map((t) => t.title)).toContain('Imported dl4c');
});

// ---------- DL5: a second page ----------

test('DL5. another page toggles Show date created: this page\'s cards and its open General switch follow', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await openDates(page);
  const dialog = await openSettingsDialog(page);
  await expect(createdSwitch(dialog)).not.toBeChecked();
  await expect(createdLines(page)).toHaveCount(0);
  // Changes on purpose in v1.4.3: the second switch of General ("Search in the toolbar") does not follow the first one's changes
  await expect(dialog.getByRole('switch')).toHaveCount(2);
  await expect(searchSwitch(dialog)).not.toBeChecked();

  const other = await context.newPage();
  await other.clock.setFixedTime(DATES_NOW);
  await other.goto(REAL_URL);
  expect(await waitBooted(other)).toBe('ready');
  await toggleCreatedItem(other);
  await expect.poll(() => storedSettings(other)).toEqual({ showCreated: true });
  // the first page hears the storage event
  await expect(createdLines(page)).toHaveCount(ACTIVE.length + COMPLETED.length);
  await expect(createdSwitch(dialog), 'the open switch follows').toBeChecked();
  await toggleCreatedItem(other);
  await expect(createdLines(page)).toHaveCount(0);
  await expect(createdSwitch(dialog)).not.toBeChecked();
  await expect(searchSwitch(dialog)).not.toBeChecked();
  expect(await storedSettings(page)).toEqual({ showCreated: false });
  await other.close();
});

test('DL5b. a page shown again (pageshow persisted, visibilitychange) reads mp.settings that changed with no storage event: the created lines, the ⋯ item and General\'s switch follow', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await openDates(page);
  await expect(createdLines(page)).toHaveCount(0);
  // a write made by this page's own script raises no `storage` event here, which is what a page in the back/forward cache is spared too
  await page.evaluate(() => localStorage.setItem('mp.settings', '{"showCreated":true}'));
  await page.waitForTimeout(300); // a negative check: nothing follows by itself
  await expect(createdLines(page)).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(createdLines(page), 'pageshow persisted').toHaveCount(ACTIVE.length + COMPLETED.length);
  await moreButton(page).click();
  await expect(createdMenuItem(page), 'the ⋯ item follows').toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  // and back, through visibilitychange, with Settings open
  const dialog = await openSettingsDialog(page);
  await expect(createdSwitch(dialog)).toBeChecked();
  await page.evaluate(() => localStorage.setItem('mp.settings', '{"showCreated":false}'));
  await page.waitForTimeout(300);
  await expect(createdSwitch(dialog)).toBeChecked();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); // the page is visible
  await expect(createdSwitch(dialog), 'visibilitychange: the switch follows').not.toBeChecked();
  await expect(createdLines(page)).toHaveCount(0);
  // nothing was written by the page: the two values are the test's own
  expect(await storedSettings(page)).toEqual({ showCreated: false });
});

// ---------- DL6: the clock ----------

test('DL6. the clock: a task due at 14:00 turns overdue at 14:00:02 with no storage write', async ({ page }) => {
  await openDates(page, { now: new Date(2026, 11, 19, 13, 59, 30), install: true });
  await expect(due(page, 'Problem set 7')).toHaveText('Today 2:00 PM • due today');
  await expect(due(page, 'Problem set 7')).toHaveClass('due today');
  await expect(due(page, 'Morning quiz'), 'the passed one is overdue already').toHaveText('Today 8:30 AM • overdue');
  const baseline = await spyLog(page);
  await page.clock.runFor(32_000); // 14:00:02: past the minute and the second after it
  await expect(due(page, 'Problem set 7')).toHaveText('Today 2:00 PM • overdue');
  await expect(due(page, 'Problem set 7')).toHaveClass('due overdue');
  await expect(due(page, 'Lab notebook'), 'a date-only task is due today until the day ends').toHaveText('Today • due today');
  await storeIdle(page);
  expect(await spyLog(page), 'the clock writes nothing, of any key').toEqual(baseline);
});

// ---------- DL7: the hold ----------

test('DL7. checking a task off: it stays in Active for 0.6 s with its place kept, the counts move at once, then it moves to Completed and the focus follows', async ({ page, browserName }, testInfo) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  test.skip(testInfo.project.name === 'tablet', 'the geometry is checked at the two widths that differ most: desktop and mobile');
  await openDates(page, { now: DATES_NOW, install: true });
  await page.clock.pauseAt(new Date(2026, 11, 19, 10, 1, 0));
  const title = 'Lab notebook';
  const card = cardOfApp(page, title).first();
  const box = card.getByRole('checkbox', { name: WORDS.markComplete(title), exact: true });
  await expect(page.locator('#active-count')).toHaveText(String(ACTIVE.length));
  await expect(completedSummary(page)).toHaveText(`Completed (${COMPLETED.length})`);
  // FX11-1: the held card keeps its whole layout, so its box, the checkbox, the title and the next card are measured on both axes
  const next = page.locator('#list li.card').filter({ has: page.locator('.title', { hasText: 'Essay draft' }) }).first();
  // the checkbox's centre, not its top edge: its pop scales it about its left-centre
  const xOf = async () => {
    const [c, k, t, n] = await Promise.all([card.boundingBox(), box.boundingBox(), card.locator('.title').boundingBox(), next.boundingBox()]);
    return { chk: k.x, chkY: k.y + k.height / 2, title: t.x, titleY: t.y, cardY: c.y, cardH: c.height, nextY: n.y };
  };
  const before = await xOf();
  await box.focus();
  await box.click();
  // the write lands (the store's promises run under the paused clock) and the page shows it; the card is still where it was, under its hold
  await expect.poll(async () => (await storedList(page)).find((t) => t.title === title).completed).toBe(true);
  await expect(card).toHaveClass(/\bdone\b/);
  await expect(card).toHaveClass(/\bcompleting\b/);
  await expect(card.locator('.drag-handle'), 'the handle keeps its place for the hold').toHaveCount(1);
  // Changes on purpose in v1.4.2: a held card is completed, so it has neither ↑ nor ⇄, no insert line, and its menu holds no move item
  await expect(card.locator('.move-top, .move-swap, .ins'), 'a held card is not live').toHaveCount(0);
  await expect(card.locator('.acts button')).toHaveText(['Edit', '⋯']);
  {
    const menu = await openCardMenu(page, title);
    for (const name of ['Move to top', 'Move to bottom', 'Swap with…']) await expect(menu.getByRole('menuitem', { name, exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await box.focus(); // the menu gave the focus back to ⋯; the focus rule below starts from the checkbox
  }
  expect(await cardTitles(page, 'active'), 'still in Active under the hold').toContain(title);
  await expect(page.locator('#active-count'), 'the counts moved at once').toHaveText(String(ACTIVE.length - 1));
  await expect(completedSummary(page)).toHaveText(`Completed (${COMPLETED.length + 1})`);
  await expect(page.locator('#progress-text')).toHaveText(/^5 \/ \d+ done$/);
  await page.clock.runFor(500);
  const during = await xOf();
  expect(Math.abs(during.chk - before.chk), 'the checkbox did not move under the pointer').toBeLessThanOrEqual(0.5);
  expect(Math.abs(during.title - before.title), 'the title did not move').toBeLessThanOrEqual(0.5);
  for (const k of ['chkY', 'titleY', 'cardY', 'cardH', 'nextY']) expect(Math.abs(during[k] - before[k]), `${k}: nothing of the held card or the next card moved (before ${before[k]}, during ${during[k]})`).toBeLessThanOrEqual(0.5);
  await expect(card.locator('.completed'), 'no completed line during the hold').toHaveCount(0);
  expect(await cardTitles(page, 'active'), 'the hold lasts 0.6 s: 0.5 s in, it is still in Active').toContain(title);
  await page.clock.runFor(700);
  await titlesAre(page, 'completed', [title, ...COMPLETED]);
  expect(await cardTitles(page, 'active')).not.toContain(title);
  await expect(page.locator('#list li.card.completing'), 'the class goes with the hold').toHaveCount(0);
  // the v1.4.0 focus rule: the focus was on the card's checkbox, so it goes to the same control of the card that took its place (the next one, Essay draft)
  await expect(cardOfApp(page, 'Essay draft').first().getByRole('checkbox', { name: WORDS.markComplete('Essay draft'), exact: true })).toBeFocused();
});

test('DL7c. FX11-10: a held card keeps its bell for the whole hold, in the same place; it goes when the hold ends', async ({ page, browserName }, testInfo) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  test.skip(testInfo.project.name === 'tablet', 'the geometry is checked at the two widths that differ most: desktop and mobile');
  await openDates(page, { now: DATES_NOW, install: true });
  await page.clock.pauseAt(new Date(2026, 11, 19, 10, 1, 0));
  const title = 'Problem set 7';
  const card = cardOfApp(page, title).first();
  const bell = card.locator('.rembell');
  const box = card.getByRole('checkbox', { name: WORDS.markComplete(title), exact: true });
  const geometry = async () => {
    const [b, c] = await Promise.all([bell.boundingBox(), card.boundingBox()]);
    return { x: b.x, y: b.y, cardH: c.height };
  };
  await expect(bell.locator('[aria-hidden="true"]')).toHaveText('🔔 2');
  const before = await geometry();
  await box.click();
  await expect.poll(async () => (await storedList(page)).find((t) => t.title === title).completed).toBe(true);
  await expect(card).toHaveClass(/\bcompleting\b/);
  await page.clock.runFor(500);
  await expect(bell, 'the bell stays under the hold').toHaveCount(1);
  await expect(bell.locator('[aria-hidden="true"]')).toHaveText('🔔 2');
  await expect(bell.locator('.rembell-text')).toHaveText('Reminders: 1 hour before, 1 day before');
  const during = await geometry();
  for (const k of ['x', 'y', 'cardH']) expect(Math.abs(during[k] - before[k]), `${k}: the bell and the card did not move (before ${before[k]}, during ${during[k]})`).toBeLessThanOrEqual(0.5);
  await page.clock.runFor(700);
  await titlesAre(page, 'completed', [title, ...COMPLETED]);
  await expect(cardOfApp(page, title).first().locator('.rembell'), 'a completed card has no bell').toHaveCount(0);
});

test('DL7b. with reduced motion a checked-off task moves to Completed at once and no card ever gets the completing class', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    // every `completing` class added to a card, however briefly (a card built with it, or a class change)
    window.__completing = [];
    const note = (el) => {
      if (el instanceof Element && el.matches('li.card') && el.classList.contains('completing')) window.__completing.push(el.textContent.slice(0, 20));
    };
    new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'attributes') note(r.target);
        for (const added of r.addedNodes) {
          note(added);
          if (added instanceof Element) added.querySelectorAll('li.card').forEach(note);
        }
      }
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  });
  await openDates(page, { now: DATES_NOW, install: true });
  await page.clock.pauseAt(new Date(2026, 11, 19, 10, 1, 0));
  const title = 'Lab notebook';
  const box = cardOfApp(page, title).first().getByRole('checkbox', { name: WORDS.markComplete(title), exact: true });
  await box.click();
  // no `runFor`: the clock is paused, so only a hold that never began can have let it move
  await titlesAre(page, 'completed', [title, ...COMPLETED]);
  expect(await cardTitles(page, 'active')).not.toContain(title);
  await expect(page.locator('#active-count')).toHaveText(String(ACTIVE.length - 1));
  expect(await page.evaluate(() => window.__completing), 'no card was ever marked completing').toEqual([]);
});

// ---------- DL8: a read-only store ----------

test('DL8. a read-only store that stores showCreated: true: the lines show at load, unchecking is for this page only with a toast, and nothing is written', async ({ page }) => {
  // v2-future (hw.schema 3) stores `showCreated: true` in its own mp.settings; the profile is seeded whole, the spy and the clock set before the page opens
  await seedFixtureLocal(page, 'v2-future');
  await page.addInitScript(STORAGE_SPY);
  await page.clock.setFixedTime(DATES_NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
  const seeded = await rawOf(page, 'mp.settings');
  expect(JSON.parse(seeded).showCreated, 'the fixture stores it on').toBe(true);
  const cards = await page.locator('#list .card').count();
  expect(cards).toBeGreaterThan(0);
  await expect(createdLines(page), 'a stored true shows at load').toHaveCount(cards);
  await moreButton(page).click();
  await expect(createdMenuItem(page)).toHaveAttribute('aria-checked', 'true');
  // unchecking: this page only; the toast says so
  await createdMenuItem(page).click();
  await expect(createdLines(page)).toHaveCount(0);
  await expect(toastOf(page).locator('.toast-text')).toHaveText(CREATED_NOT_SAVED); // Changes on purpose in v1.9.0: Report this
  await expect(toastOf(page)).toHaveClass(/toast-error/);
  await moreButton(page).click();
  await expect(createdMenuItem(page), 'the item shows the page\'s value').toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Escape');
  await expect(toastOf(page)).toHaveCount(0); // (the toast times out)

  // Settings > General shows the switch off (the page's value); on shows the lines again and writes nothing (the stored value already says on: no toast)
  const dialog = await openSettingsDialog(page);
  const sw = createdSwitch(dialog);
  await expect(sw).not.toBeChecked();
  await sw.click();
  await expect(sw).toBeChecked();
  await expect(createdLines(page)).toHaveCount(cards);
  await page.waitForTimeout(300); // (a toast, if any, would be shown by now: the result is asynchronous)
  await expect(toastOf(page), 'switching on is `unchanged`: no toast').toHaveCount(0);
  // off there: the lines hide and the toast says it again
  await sw.click();
  await expect(sw).not.toBeChecked();
  await expect(createdLines(page)).toHaveCount(0);
  await expect(toastOf(page).locator('.toast-text')).toHaveText(CREATED_NOT_SAVED); // Changes on purpose in v1.9.0: Report this
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await storeIdle(page);
  expect(await settingsWriteLog(page), 'nothing was written, of mp.settings').toEqual([]);
  expect(await rawOf(page, 'mp.settings'), 'byte for byte').toBe(seeded);
  // a reload shows the stored value again
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  await expect(createdLines(page)).toHaveCount(cards);
});
