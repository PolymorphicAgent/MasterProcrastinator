// The List | Calendar switch (v1.5.0, the brief's CV1 to CV7; roadmap section 7): the choice is stored in `mp.settings.view` on a press only and read once per page,
// nothing in the header moves between the views, what lives in the list takes you to it, and a read-only store switches for the page. Real mode at `REAL_URL`, no
// WebGL, the clock fixed at 2026-12-19 10:00 local. Lists are built here (CV1's and the others' are short: Playwright's WebKit never settles a click's "stable" check
// on a page of 14 or more cards, dates-list.spec.js). Playwright's WebKit cannot store a Blob in IndexedDB, so its store is read-only (first-load): CV1, the only
// `@smoke` test, switches there for the page and stores nothing.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   CV1  the choice never stored (the switch's write left out)
//   CV2  a write at creation of the shown view, with viewPatch comparing the raw stored value (the unknown value replaced at load)
//   CV3  Select and Search hidden by `display: none`; the column widened by `data-view`; the `h2`'s margin put back (`auto` at its right)
//   CV4  no `select.off()` on the way to the calendar
//   CV5  layout.css not hiding the search bar in the calendar
//   CV6  a toast for every failed write (no "once per page")
//   CV7  the view set again in the `mp.settings` hook (an import switches the page at once)

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { STORAGE_SPY, spyLog } from '../classic/store-support.js';
import { CALENDAR_WORDS } from '../../../src/ui/calendar/model.js';
import { VIEW_NOT_SAVED } from '../../../src/ui/sort.js';
import {
  chipOf, noWebGL, openData, seedList, showCalendar, storedSettings, storeIdle, taskDialog, untestable, waitBooted,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NOW = new Date(2026, 11, 19, 10, 0, 0);
const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the pre2 fails and the store is read-only (first-load)";

const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });
/** Two tasks and two events: on the month's days, and one of each without a date. */
const LIST = () => [
  item('t_cv_report', 'Write the report', { due: '2026-12-21', dueTime: '15:00' }),
  item('t_cv_desk', 'Clean the desk'),
  item('t_cv_sync', 'Team sync', { kind: 'event', due: '2026-12-19', dueTime: '14:00', endTime: '16:00' }),
  item('t_cv_party', 'Holiday party', { kind: 'event', due: '2026-12-23', dueTime: '18:00' }),
];

/** Seed `list` with `local`, fix the clock, add the Storage spy and open `/`; resolves `{ blobs }` once the page is ready. */
async function open(page, { list = LIST(), local = {} } = {}) {
  const { blobs } = await seedList(page, list, { local });
  await page.addInitScript(STORAGE_SPY);
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  return { blobs };
}

const switchButton = (page, view) => page.getByRole('group', { name: CALENDAR_WORDS.view, exact: true }).getByRole('button', { name: CALENDAR_WORDS[view], exact: true });
const press = (page, view) => switchButton(page, view).click();
const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const searchBar = (page) => page.locator('#search-bar');
const settingsWrites = async (page) => (await spyLog(page)).filter((w) => w.key === 'mp.settings');
const settingsRaw = async (page) => (await readLocal(page, ['mp.settings']))['mp.settings'] ?? null;

/** The page shows `view`: `#app`'s `data-view`, both buttons' `aria-pressed`, and which of the list and the month is on the screen. */
async function expectView(page, view) {
  await expect(page.locator('#app')).toHaveAttribute('data-view', view);
  await expect(switchButton(page, view)).toHaveAttribute('aria-pressed', 'true');
  await expect(switchButton(page, view === 'list' ? 'calendar' : 'list')).toHaveAttribute('aria-pressed', 'false');
  if (view === 'list') {
    await expect(page.locator('#list')).toBeVisible();
    await expect(page.locator('#calendar')).toBeHidden();
  } else {
    await expect(page.locator('#calendar table.cal-grid')).toBeVisible();
    await expect(page.locator('#list')).toBeHidden();
  }
}

/** Open the toolbar's ⋯ menu; resolves the menu's locator. */
async function openMore(page) {
  await page.locator('#more-button').click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  return menu;
}

// ---------- CV1: the choice is remembered ----------

test('CV1. Calendar is still Calendar after a reload, List still List @smoke', async ({ page }, testInfo) => {
  const { blobs } = await open(page);
  await expectView(page, 'list');
  await press(page, 'calendar');
  await expectView(page, 'calendar');
  await expect(page.locator('#calendar .cal-title')).toHaveText('December 2026');
  if (!blobs) {
    // the store is read-only (first-load): the switch works on this page only, and says so
    untestable(testInfo, NO_BLOB);
    await expect(toastOf(page).locator('.toast-text')).toHaveText(VIEW_NOT_SAVED); // Changes on purpose in v1.9.0: Report this
    await press(page, 'list');
    await expectView(page, 'list');
    return;
  }
  await expect.poll(() => storedSettings(page)).toEqual({ view: 'calendar' });
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  await expectView(page, 'calendar');
  await press(page, 'list');
  await expectView(page, 'list');
  await expect.poll(() => storedSettings(page)).toEqual({ view: 'list' });
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  await expectView(page, 'list');
});

// ---------- CV2: only a press writes ----------

test('CV2. one mp.settings write per press, every other field kept; none for the pressed button, navigation, a day, a dialog or a load', async ({ page }, testInfo) => {
  // Changes on purpose in v1.5.1: the seed stores `calendarMode: 'month'` (v1.5.0 stored 'week', which no page read then). The week's writes are CW2's
  // (calendar-week.spec.js).
  const seeded = { view: 'agenda', calendarMode: 'month', x_other: { keep: [1, 'two'] }, defaultColor: '#336699' };
  await open(page, { local: { 'mp.settings': seeded } });
  const before = await settingsRaw(page);
  // an unknown stored view shows the list, and a load writes nothing
  await storeIdle(page);
  await expectView(page, 'list');
  expect(await settingsWrites(page), 'the load writes no mp.settings').toEqual([]);
  await press(page, 'list'); // the shown view
  await storeIdle(page);
  expect(await settingsWrites(page)).toEqual([]);
  expect(await settingsRaw(page), 'the unknown view stays as it was stored').toBe(before);

  await press(page, 'calendar');
  await expectView(page, 'calendar');
  await expect.poll(() => storedSettings(page)).toEqual({ ...seeded, view: 'calendar' });
  await storeIdle(page);
  expect(await settingsWrites(page)).toHaveLength(1);
  await expect(page.locator('#calendar table.cal-grid')).toHaveAccessibleName('December 2026');

  await press(page, 'calendar'); // the shown view again
  for (const name of [CALENDAR_WORDS.prev, CALENDAR_WORDS.next, CALENDAR_WORDS.next, CALENDAR_WORDS.today]) {
    await page.locator('#calendar').getByRole('button', { name, exact: true }).click();
  }
  // a tap on a day: on a phone its button picks it; elsewhere the cell does nothing
  const day = page.locator('#calendar td[data-date="2026-12-24"]');
  if (testInfo.project.name === 'mobile') {
    await day.locator('button.day').tap();
    await expect(page.locator('#calendar .day-agenda h4')).toHaveText('Thu, Dec 24');
  } else {
    await day.click();
  }
  // a chip's dialog, opened and closed
  await chipOf(page.locator('#calendar td[data-date="2026-12-21"]'), 'Write the report').click();
  await expect(taskDialog(page)).toBeVisible();
  await taskDialog(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(taskDialog(page)).toHaveCount(0);
  await storeIdle(page);
  expect(await settingsWrites(page), 'nothing but the one press wrote').toHaveLength(1);

  await press(page, 'list');
  await expect.poll(() => storedSettings(page)).toEqual({ ...seeded, view: 'list' });
  await press(page, 'calendar');
  await expect.poll(() => storedSettings(page)).toEqual({ ...seeded, view: 'calendar' });
  await storeIdle(page);
  expect(await settingsWrites(page)).toHaveLength(3);

  const stored = await settingsRaw(page);
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  await expectView(page, 'calendar');
  await storeIdle(page);
  expect(await settingsWrites(page), 'a load with a stored Calendar writes nothing').toEqual([]);
  expect(await settingsRaw(page)).toBe(stored);
});

// ---------- CV3: nothing in the header moves ----------

const BOXES = ['.b-strip', '.b-toolbar', '#view-switch', '#view-list', '#view-calendar', '#search-button', '#select-button', '#event-button', '#more-button'];
const SWITCH_BOXES = ['#view-switch', '#view-list', '#view-calendar'];

/** The boxes of `BOXES` in document coordinates, rounded to a hundredth; a hidden element's is all zeros. The pointer is moved off the page's buttons first. */
async function boxesOf(page) {
  await page.mouse.move(0, 0);
  return page.evaluate((selectors) => selectors.map((selector) => {
    const r = document.querySelector(selector).getBoundingClientRect();
    const round = (v) => Math.round(v * 100) / 100;
    const origin = r.width === 0 && r.height === 0 ? [0, 0] : [r.x + window.scrollX, r.y + window.scrollY];
    return [selector, round(origin[0]), round(origin[1]), round(r.width), round(r.height)];
  }), BOXES);
}

/** The boxes of the header in the list, then in the calendar; asserts they are equal and resolves them. */
async function boxesInBothViews(page) {
  await expectView(page, 'list');
  const list = await boxesOf(page);
  await press(page, 'calendar');
  await expectView(page, 'calendar');
  const calendar = await boxesOf(page);
  expect(calendar, 'no box of the strip, the toolbar, the switch or the tools moves with the view').toEqual(list);
  return list;
}

test('CV3. the strip, the toolbar, the switch and the four tools hold their boxes in both views, with Search off and on', async ({ page }, testInfo) => {
  await open(page);
  const off = await boxesInBothViews(page);
  expect(off.find((b) => b[0] === '#search-button'), 'Search is off: it has no box').toEqual(['#search-button', 0, 0, 0, 0]);
  // the calendar is the one thing that is wider than the column
  const calendarWidth = (await page.locator('#calendar').boundingBox()).width;
  expect(calendarWidth, 'the calendar is wider than the strip').toBeGreaterThan(off.find((b) => b[0] === '.b-strip')[3]);

  await seedList(page, LIST(), { local: { 'mp.settings': { toolbarSearch: true } } });
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await expect(page.locator('#search-button')).toBeVisible();
  const on = await boxesInBothViews(page);
  expect(on.find((b) => b[0] === '#search-button')[3], 'Search is on: its box stays in both views').toBeGreaterThan(0);
  // at 1440 and 1024, Search's arrival moves no part of the switch either (at 390 the tools have a row of their own)
  if (testInfo.project.name !== 'mobile') {
    const switchOf = (boxes) => boxes.filter((b) => SWITCH_BOXES.includes(b[0]));
    expect(switchOf(on), 'the switch stands where it stood without Search').toEqual(switchOf(off));
  }
});

// ---------- CV4: what lives in the list ----------

test('CV4. Calendar leaves select mode; ⋯ Select items, Search, Filter and Sort go to the list with one write of view list; Show date created is disabled', async ({ page }) => {
  await open(page, { local: { 'mp.settings': { showCreated: true } } });
  const bulk = page.locator('#bulk-bar');
  await page.locator('#select-button').click();
  await expect(bulk).toBeVisible();
  await press(page, 'calendar');
  await expectView(page, 'calendar');
  await expect(bulk, 'select mode is left').toBeHidden();
  await expect(page.locator('#select-button')).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => document.body.classList.contains('selecting'))).toBe(false);
  await press(page, 'list');
  await expectView(page, 'list');
  await expect(bulk, 'and stays left').toBeHidden();

  const viewWrites = async () => (await settingsWrites(page)).map((w) => JSON.parse(w.value).view);
  const picks = [
    { name: /^Select items/, check: () => expect(bulk).toBeVisible() },
    { name: /^Search tasks…/, check: () => expect(page.getByRole('searchbox', { name: 'Search tasks', exact: true })).toBeFocused() },
    { name: /^Filter…/, check: () => expect(page.getByRole('combobox', { name: 'Filter by type', exact: true })).toBeFocused() },
    { name: /^Sort…/, check: () => expect(page.getByRole('combobox', { name: 'Sort', exact: true })).toBeFocused() },
  ];
  for (const { name, check } of picks) {
    await press(page, 'calendar');
    await expectView(page, 'calendar');
    await storeIdle(page);
    const count = (await viewWrites()).length;
    await (await openMore(page)).getByRole('menuitem', { name }).click();
    await expectView(page, 'list');
    await check();
    await storeIdle(page);
    expect((await viewWrites()).slice(count), `${name}: one write, a press on List`).toEqual(['list']);
  }
  // chosen from the list, the same items write no view
  const count = (await viewWrites()).length;
  for (const name of [/^Search tasks…/, /^Filter…/, /^Sort…/, /^Select items/]) {
    await (await openMore(page)).getByRole('menuitem', { name }).click();
    await storeIdle(page);
  }
  await expectView(page, 'list');
  expect(await viewWrites(), 'no view write from the list').toHaveLength(count);
  await (await openMore(page)).getByRole('menuitem', { name: /^Exit select mode/ }).click();
  await expect(bulk).toBeHidden();

  // Show date created: greyed out in the calendar with its reason, still showing the stored value; in the list it works
  await press(page, 'calendar');
  let menu = await openMore(page);
  let created = menu.getByRole('menuitemcheckbox', { name: 'Show date created' });
  await expect(created).toHaveAttribute('aria-disabled', 'true');
  await expect(created).toHaveAttribute('title', CALENDAR_WORDS.createdReason);
  await expect(created).toHaveAttribute('aria-checked', 'true');
  await created.click({ force: true });
  await storeIdle(page);
  await expect(menu, 'a refused item keeps the menu open').toBeVisible();
  expect((await storedSettings(page)).showCreated).toBe(true);
  await page.keyboard.press('Escape');
  await press(page, 'list');
  await expect(page.locator('#list .created').first()).toBeVisible();
  menu = await openMore(page);
  created = menu.getByRole('menuitemcheckbox', { name: 'Show date created' });
  await expect(created).not.toHaveAttribute('aria-disabled', 'true');
  await created.click();
  await expect(page.locator('#list .created')).toHaveCount(0);
  await expect.poll(async () => (await storedSettings(page)).showCreated).toBe(false);
});

// ---------- CV5: the calendar shows every item ----------

test('CV5. with a stored sort and type filter the calendar has no search bar and shows every item; the list has both again', async ({ page }) => {
  await open(page, { local: { 'mp.settings': { sort: 'title', filterType: 'events', view: 'calendar' } } });
  await expectView(page, 'calendar');
  await expect(searchBar(page)).toBeHidden();
  const calendar = page.locator('#calendar');
  for (const title of ['Write the report', 'Clean the desk', 'Team sync', 'Holiday party']) await expect(chipOf(calendar, title).first(), title).toBeVisible();
  await press(page, 'list');
  await expectView(page, 'list');
  await expect(searchBar(page)).toBeVisible();
  await expect(page.locator('#list .card .title')).toHaveText(['Holiday party', 'Team sync']);
  await press(page, 'calendar');
  await expect(searchBar(page)).toBeHidden();
});

// ---------- CV6: a read-only store ----------

test('CV6. a read-only store switches for the page, writes nothing and says so once', async ({ page }) => {
  await open(page, { local: { 'hw.schema': '3', 'mp.settings': { x_keep: 1 } } });
  await expect(page.locator('#app-status')).toContainText('Read-only (schema-newer).');
  const raw = await settingsRaw(page);
  // every toast that says the view was not saved, however short it lives
  await page.evaluate((text) => {
    window.__viewToasts = 0;
    const seen = new WeakSet();
    new MutationObserver(() => {
      for (const toast of document.querySelectorAll('.toast')) {
        if (seen.has(toast) || !toast.textContent.includes(text)) continue;
        seen.add(toast);
        window.__viewToasts += 1;
      }
    }).observe(document.body, { childList: true, subtree: true });
  }, VIEW_NOT_SAVED);
  await press(page, 'calendar');
  await expectView(page, 'calendar');
  await expect(toastOf(page).locator('.toast-text')).toHaveText(VIEW_NOT_SAVED); // Changes on purpose in v1.9.0: Report this
  await storeIdle(page);
  for (const view of ['list', 'calendar', 'list']) {
    await press(page, view);
    await expectView(page, view);
    await storeIdle(page);
  }
  expect(await page.evaluate(() => window.__viewToasts), 'one toast per page').toBe(1);
  expect(await settingsWrites(page)).toEqual([]);
  expect(await settingsRaw(page)).toBe(raw);
});

// ---------- CV7: an imported view ----------

test('CV7. an import with Settings ticked keeps the page in its view; the imported view shows at the next load', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await open(page);
  const file = JSON.stringify({
    format: 'master-procrastinator', version: 2, app: '1.4.4', exportedAt: '2026-12-15T12:00:00.000Z',
    tasks: [item('t_cv_new', 'From the file', { kind: 'task' })], settings: { view: 'calendar' },
  });
  const settings = await openData(page, 'import');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), settings.getByRole('button', { name: 'Import a file…', exact: true }).click()]);
  await chooser.setFiles({ name: 'view.json', mimeType: 'application/json', buffer: Buffer.from(file, 'utf8') });
  const dialog = page.locator('dialog.mp-import');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('checkbox', { name: 'Settings', exact: true }).check();
  await dialog.getByRole('button', { name: 'Merge', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toContainText('Imported:');
  await expect.poll(async () => (await storedSettings(page)).view).toBe('calendar');
  await storeIdle(page);
  await expectView(page, 'list');
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await expectView(page, 'list');
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  await expectView(page, 'calendar');
});
