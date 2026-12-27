// The rail right of the list at 1200 px and wider, and below that width the block above the list (v1.5.3, the brief's RL1 to RL9 and RL10 of the review; roadmap section 7): the upcoming
// events and this week as a strip of seven days. It only reads; a press of a row opens the item's dialog, a press of a day opens Calendar > Week on that day, which
// stores `mp.settings.view` and `calendarMode`. Real mode at `REAL_URL`, no WebGL, the clock at Wednesday 2026-12-23 10:00 local unless a test says (RL6 and RL7
// install their own). Below 1200 px (tablet and mobile) `rail(page)` opens the block; the content is the same element. Lists are built here. Playwright's WebKit
// cannot store a Blob in IndexedDB, so its store is read-only (first-load): RL1, the only test that runs there, is reduced and annotated.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   RL1  a closed dialog gives the focus nowhere when its row is gone
//   RL2  the mode not stored; the day's heading not focused; the day not brought into view (mobile); the view set before openWeek (main.js)
//   RL3  ‹ Today › or Month | Week keeping the highlight; hide() keeping it; the forced-colors rule that drops another day's outline left out
//   RL4  no `change` listener on the media query; the query at 1201 px; the bulk bar not moved under the column; dots wider than their button; no max-height on the rail
//   RL5  the block open at load; a `toggle` listener that writes
//   RL6  the rail drawn from the list's clock hook instead of after each draw of the list
//   RL7  the rail drawn from the clock hook too (the row goes under a held card); no `onDrawn`
//   RL8  a rail that follows the search or the type filter; a day press that does not leave select mode
//   RL9  a toast for every failed write; "No events" for an unreadable list
//   RL10 the rail's max-height as it was first written (100vh - 126px); no select-mode rule for it

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal } from '../../helpers/seed.js';
import { isolationDiff } from '../../helpers/isolation-diff.js';
import { snapshot } from '../../helpers/snapshot.js';
import { REAL_URL, SEED_URL } from '../../helpers/urls.js';
import { STORAGE_SPY, spyLog } from '../classic/store-support.js';
import { CALENDAR_WORDS } from '../../../src/ui/calendar/model.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { RAIL_WORDS } from '../../../src/ui/rail-model.js';
import { MODE_NOT_SAVED, VIEW_NOT_SAVED } from '../../../src/ui/sort.js';
import {
  cardOfApp, dayOf, dragCard, noWebGL, rail, scrollToTop, seedList, selectButton, selectMode, storeIdle, storedSettings, taskDialog, untestable, waitBooted,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NOW = new Date(2026, 11, 23, 10, 0, 0); // a Wednesday
const WIDE = 1200;
const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the pre2 fails and the store is read-only (first-load), so the dialog is View and nothing is re-dated";

const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });
const event = (id, title, due, extra = {}) => item(id, title, { kind: 'event', due, ...extra });

/** Three upcoming events (stored out of order), one past and one eight days ahead, and three tasks. */
const LIST = () => [
  event('t_rl_year', 'Year review', '2026-12-30'),
  item('t_rl_report', 'Write the report', { due: '2026-12-21' }),
  event('t_rl_sync', 'Team sync', '2026-12-23', { dueTime: '14:00', endTime: '15:00', location: 'Room 9' }),
  event('t_rl_far', 'Too far', '2026-12-31'),
  event('t_rl_gone', 'Gone by', '2026-12-22', { dueTime: '10:00', endTime: '11:00' }),
  event('t_rl_party', 'Holiday party', '2026-12-24', { dueTime: '18:00' }),
  item('t_rl_desk', 'Clean the desk', { due: '2026-12-25' }),
  item('t_rl_essay', 'Essay'),
];
const UPCOMING = ['Team sync', 'Holiday party', 'Year review'];

/** Two items on every day of the week of Dec 21, so that the stacked days of a phone run past the screen. */
const WEEK_LIST = () => Array.from({ length: 7 }, (_, i) => {
  const date = `2026-12-${21 + i}`;
  return [item(`t_w_a${i}`, `Morning ${i}`, { due: date, dueTime: '09:00' }), item(`t_w_b${i}`, `Evening ${i}`, { due: date, dueTime: '19:00' })];
}).flat();

const wideOf = (page) => page.viewportSize().width >= WIDE;
const aside = (page) => page.locator('aside.rail');
const fold = (page) => page.locator('#app details.rail-fold');
const body = (page) => page.locator('.rail-body');
const titles = (page) => page.locator('.rail-body .up > b');
const rowOf = (page, title) => page.locator('.rail-body button.up').filter({ has: page.locator(`b:text-is(${JSON.stringify(title)})`) });
const dayButton = (page, date) => page.locator(`.rail-body button.mwd[data-date="${date}"]`);
const eventsHeading = (page) => page.locator('.rail-body section.rcard h3').first();
const switchButton = (page, view) => page.getByRole('group', { name: CALENDAR_WORDS.view, exact: true }).getByRole('button', { name: CALENDAR_WORDS[view], exact: true });
const highlighted = (page) => page.locator('#calendar li.wday.hl');
const toastOf = (page) => page.locator('#toasts .toast').first();
const settingsWrites = async (page) => (await spyLog(page)).filter((w) => w.key === 'mp.settings');
const settingsRaw = async (page) => (await readLocal(page, ['mp.settings']))['mp.settings'] ?? null;

/** Seed `list` with `local`, add the Storage spy, fix (or install) the clock at `now` and open `/`; resolves `{ blobs }` once the boot is ready and the store idle. */
async function open(page, { list = LIST(), local = {}, now = NOW, install = false } = {}) {
  const { blobs } = await seedList(page, list, { local });
  await page.addInitScript(STORAGE_SPY);
  if (install) await page.clock.install({ time: now });
  else await page.clock.setFixedTime(now);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
  return { blobs };
}

/** `store[op](...args)` in the page, by the operation the app's own buttons use; the write must be made. */
async function storeWrite(page, op, ...args) {
  const status = await page.evaluate(async ([name, values]) => {
    const { boot } = await import('/src/main.js');
    return (await (await boot).store[name](...values)).status;
  }, [op, args]);
  expect(status, op).toBe('written');
}

/** Back to the list (when the calendar is shown) with the rail's content shown. */
async function toRail(page) {
  if ((await page.locator('#app').getAttribute('data-view')) !== 'list') await switchButton(page, 'list').click();
  await expect(page.locator('#app')).toHaveAttribute('data-view', 'list');
  await rail(page);
}

/** The week is shown with `date` outlined, and only it. */
async function expectOpened(page, date) {
  await expect(page.locator('#app')).toHaveAttribute('data-view', 'calendar');
  await expect(page.locator('#calendar ul.week')).toBeVisible();
  await expect(highlighted(page)).toHaveCount(1);
  await expect(highlighted(page)).toHaveAttribute('data-date', date);
}

/** Press the day button of `date` in the rail (from the list) and wait for the week on it. */
async function openDayOfRail(page, date) {
  await toRail(page);
  await dayButton(page, date).click();
  await expectOpened(page, date);
}

const boxOf = async (locator) => {
  const b = await locator.boundingBox();
  return { x: b.x, y: b.y, width: b.width, height: b.height };
};

/** The boxes (at the top of the page) of what must not move between the views. */
async function shellBoxes(page) {
  await scrollToTop(page);
  const out = [];
  for (const selector of ['.b-strip', '.b-toolbar', '#view-switch', '#view-list', '#view-calendar']) out.push([selector, await boxOf(page.locator(selector))]);
  return out;
}

/** The dots of the day buttons that stick out of their button, as texts (empty when all are inside). */
const dotsOutside = (page) => page.locator('.rail-body button.mwd').evaluateAll((buttons) => buttons.flatMap((btn) => {
  const b = btn.getBoundingClientRect();
  return [...btn.querySelectorAll('.dot')].flatMap((dot, i) => {
    const d = dot.getBoundingClientRect();
    const inside = d.width > 0 && d.left >= b.left - 0.5 && d.right <= b.right + 0.5 && d.top >= b.top - 0.5 && d.bottom <= b.bottom + 0.5;
    return inside ? [] : [`${btn.dataset.date} dot ${i}: ${d.left.toFixed(1)}..${d.right.toFixed(1)} in ${b.left.toFixed(1)}..${b.right.toFixed(1)}`];
  });
}));

// ---------- RL1: the rail ----------

test('RL1. from 1200 px the rail is the complementary landmark; the rows, a row\'s dialog and the focus after it @smoke', { tag: '@smoke' }, async ({ page }, testInfo) => {
  const { blobs } = await open(page);
  if (wideOf(page)) {
    await expect(page.getByRole('complementary', { name: RAIL_WORDS.summary, exact: true })).toBeVisible();
    await expect(fold(page)).toBeHidden();
    await expect(aside(page).locator('.rail-body')).toHaveCount(1);
  } else {
    await expect(page.getByRole('complementary', { name: RAIL_WORDS.summary, exact: true })).toHaveCount(0);
    await expect(fold(page).locator(':scope > summary')).toHaveText(RAIL_WORDS.summary);
  }
  await rail(page);

  await expect(body(page).locator('section.rcard h3')).toHaveText([`${RAIL_WORDS.events} ${RAIL_WORDS.eventsNote}`, `${RAIL_WORDS.week} ${RAIL_WORDS.weekNote}`]);
  await expect(body(page).getByRole('list', { name: RAIL_WORDS.events, exact: true }).getByRole('listitem')).toHaveCount(3);
  await expect(titles(page)).toHaveText(UPCOMING);
  await expect(body(page).locator('.up > small')).toHaveText(['Wed, Dec 23 • 2:00 PM – 3:00 PM • Room 9', 'Thu, Dec 24 • 6:00 PM', 'Wed, Dec 30']);
  await expect(body(page).locator('.up-date')).toHaveText(['DEC23', 'DEC24', 'DEC30']);
  await expect(body(page).locator('button.mwd')).toHaveCount(7);
  await expect(body(page).locator('button.mwd[aria-current="date"]')).toHaveAttribute('data-date', '2026-12-23');

  const row = rowOf(page, 'Holiday party');
  await row.click();
  const dialog = taskDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleName(blobs ? 'Edit event' : 'View event');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(row).toBeFocused();

  if (!blobs) {
    untestable(testInfo, NO_BLOB);
    return;
  }
  await row.click();
  await dialog.getByLabel('Date', { exact: true }).fill('2027-01-15');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(titles(page)).toHaveText(['Team sync', 'Year review']);
  await expect(eventsHeading(page)).toBeFocused();
});

// ---------- RL2: a day opens the week ----------

test('RL2. a day by keyboard, from a page in Month: the week, the day outlined and focused and in view; one write for each stored choice that changes; a reload has no outline', async ({ page }) => {
  const settings = { x_first: { deep: [1, 2] }, view: 'list', calendarMode: 'month', x_last: 'kept' };
  await open(page, { list: WEEK_LIST(), local: { 'mp.settings': settings } });
  await rail(page);
  const focusedDay = (date) => dayOf(page, date).locator('h4');
  const inBand = async (date) => {
    const header = await page.locator('.app-header').boundingBox();
    const day = await dayOf(page, date).boundingBox();
    expect(day.y, 'the day is below the header').toBeGreaterThanOrEqual(header.y + header.height - 1);
    expect(day.y + day.height, 'the day is above the bottom of the window').toBeLessThanOrEqual(page.viewportSize().height + 1);
  };

  // the page is in Month and the calendar was never shown: the press goes straight to the week, and the month grid is never built (main.js: openWeek, then the view)
  await expect(page.locator('#calendar table')).toHaveCount(0);
  await page.evaluate(() => {
    window.__grids = 0;
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) if (node.nodeType === 1 && (node.matches('table') || node.querySelector('table') !== null)) window.__grids += 1;
      }
    }).observe(document.getElementById('calendar'), { childList: true, subtree: true });
  });

  let mark = (await settingsWrites(page)).length;
  const sunday = dayButton(page, '2026-12-27');
  await sunday.focus();
  await page.keyboard.press('Enter');
  await expectOpened(page, '2026-12-27');
  await expect(focusedDay('2026-12-27')).toBeFocused();
  await inBand('2026-12-27');
  expect(await page.evaluate(() => window.__grids), 'no month grid on the way to the week').toBe(0);
  await storeIdle(page);
  expect((await settingsWrites(page)).length - mark, 'view and calendarMode').toBe(2);
  expect(await settingsRaw(page), 'the other fields are byte for byte').toBe(JSON.stringify({ ...settings, view: 'calendar', calendarMode: 'week' }));

  // the same day again after List: the week is stored already, so only the view is written
  await toRail(page);
  await storeIdle(page);
  mark = (await settingsWrites(page)).length;
  await dayButton(page, '2026-12-27').focus();
  await page.keyboard.press('Enter');
  await expectOpened(page, '2026-12-27');
  await expect(focusedDay('2026-12-27')).toBeFocused();
  await storeIdle(page);
  expect((await settingsWrites(page)).length - mark).toBe(1);

  // a second day, with the mouse
  await toRail(page);
  await storeIdle(page);
  mark = (await settingsWrites(page)).length;
  await dayButton(page, '2026-12-25').click();
  await expectOpened(page, '2026-12-25');
  await expect(focusedDay('2026-12-25')).toBeFocused();
  await storeIdle(page);
  expect((await settingsWrites(page)).length - mark).toBe(1);

  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  await expect(page.locator('#app')).toHaveAttribute('data-view', 'calendar');
  await expect(page.locator('#calendar ul.week')).toBeVisible();
  await expect(highlighted(page)).toHaveCount(0);
});

// ---------- RL3: the outline ends ----------

test('RL3. the outlined day stays over a store change and ends at ‹ Today ›, at Month or Week and at List; in forced colors only today keeps an outline', async ({ page }, testInfo) => {
  await open(page, { list: WEEK_LIST() });
  const nav = (name) => page.locator('#calendar').getByRole('button', { name, exact: true });
  const mode = (name) => page.locator('#calendar').getByRole('group', { name: CALENDAR_WORDS.range, exact: true }).getByRole('button', { name, exact: true });
  const date = '2026-12-25';

  await openDayOfRail(page, date);
  await storeWrite(page, 'addItem', { title: 'Added', due: date });
  await expect(dayOf(page, date).locator('button.wev')).toHaveCount(3);
  await expect(highlighted(page), 'a store change keeps it').toHaveAttribute('data-date', date);

  await nav(CALENDAR_WORDS.prevWeek).click();
  await nav(CALENDAR_WORDS.nextWeek).click();
  await expect(dayOf(page, date)).toBeVisible();
  await expect(highlighted(page), 'after ‹ ›').toHaveCount(0);

  await openDayOfRail(page, date);
  await nav(CALENDAR_WORDS.today).click();
  await expect(highlighted(page), 'after Today').toHaveCount(0);

  await openDayOfRail(page, date);
  await mode(CALENDAR_WORDS.week).click();
  await expect(highlighted(page), 'after Week, the shown mode').toHaveCount(0);

  await openDayOfRail(page, date);
  await mode(CALENDAR_WORDS.month).click();
  await mode(CALENDAR_WORDS.week).click();
  await expect(dayOf(page, date)).toBeVisible();
  await expect(highlighted(page), 'after Month and Week').toHaveCount(0);

  await openDayOfRail(page, date);
  await switchButton(page, 'list').click();
  await switchButton(page, 'calendar').click();
  await expect(dayOf(page, date)).toBeVisible();
  await expect(highlighted(page), 'after List and Calendar').toHaveCount(0);

  if (testInfo.project.name !== 'desktop') return;
  await page.emulateMedia({ forcedColors: 'active' });
  const outline = (d) => dayOf(page, d).evaluate((li) => getComputedStyle(li).outlineStyle);
  await openDayOfRail(page, date);
  expect(await outline(date), 'another day: the double line, no outline').toBe('none');
  expect(await outline('2026-12-23'), 'today, not outlined').not.toBe('none');
  await openDayOfRail(page, '2026-12-23');
  expect(await outline('2026-12-23'), 'today keeps one').not.toBe('none');
});

// ---------- RL4: the widths ----------

test('RL4. the rail or the block, never both, with the content in it across live resizes; nothing moves between the views; the dots and the last day stay reachable', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'tablet', 'desktop resizes, mobile checks 320 px: the tablet width lies inside the desktop steps');
  const busy = [1, 2, 3, 4, 5].map((i) => item(`t_busy${i}`, `Busy ${i}`, { due: '2026-12-24' }));
  // enough cards for the page to scroll far below the rail
  const filler = Array.from({ length: 14 }, (_, i) => item(`t_fill${i}`, `Filler ${i}`));
  await open(page, { list: [...LIST(), ...busy, ...filler] });

  if (testInfo.project.name === 'mobile') {
    await page.setViewportSize({ width: 320, height: 700 });
    await rail(page);
    await expect(titles(page).first()).toBeVisible();
    await expect(body(page).locator('button.mwd')).toHaveCount(7);
    const overflow = await page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      const out = [...document.querySelectorAll('.rail-fold, .rail-fold *')].filter((el) => el.getBoundingClientRect().right > width + 0.5).map((el) => el.className);
      return { page: document.documentElement.scrollWidth - width, out };
    });
    expect(overflow, 'nothing is wider than the page').toEqual({ page: 0, out: [] });
    await expect(dayButton(page, '2026-12-24').locator('.dot')).toHaveCount(4);
    expect(await dotsOutside(page)).toEqual([]);
    return;
  }

  /** The content is in the host of the width and only there; its rows and days are visible. */
  async function expectHost(width, rows) {
    await expect(body(page)).toHaveCount(1);
    if (width >= WIDE) {
      await expect(aside(page)).toBeVisible();
      await expect(fold(page)).toBeHidden();
      await expect(aside(page).locator('.rail-body')).toHaveCount(1);
    } else {
      await expect(aside(page)).toBeHidden();
      await expect(fold(page)).toBeVisible();
      await expect(fold(page).locator('.rail-body')).toHaveCount(1);
    }
    await expect(titles(page)).toHaveCount(rows);
    for (let i = 0; i < rows; i += 1) await expect(titles(page).nth(i)).toBeVisible();
    for (let i = 0; i < 7; i += 1) await expect(body(page).locator('button.mwd').nth(i)).toBeVisible();
  }

  /** The strip, the toolbar and the switch hold their boxes in both views; from 1200 px the calendar is 1080 px wide from the column's left edge. */
  async function expectStill(width) {
    await scrollToTop(page);
    const column = await boxOf(page.locator('#list'));
    const before = await shellBoxes(page);
    await switchButton(page, 'calendar').click();
    await expect(page.locator('#app')).toHaveAttribute('data-view', 'calendar');
    await expect(fold(page)).toBeHidden();
    await expect(aside(page)).toBeHidden();
    expect(await shellBoxes(page), `${width}: nothing moves`).toEqual(before);
    if (width >= WIDE) {
      const calendar = await boxOf(page.locator('#calendar'));
      expect(calendar.x, `${width}: the calendar starts at the column's left edge`).toBeCloseTo(column.x, 0);
      expect(calendar.width, `${width}: the column and the rail together`).toBeCloseTo(1080, 0);
    }
    await switchButton(page, 'list').click();
    await expect(page.locator('#app')).toHaveAttribute('data-view', 'list');
  }

  /** The bulk bar is centred under the column. */
  async function expectBulkUnderColumn(width) {
    await selectMode(page, true);
    const bulk = await boxOf(page.locator('.bulk'));
    const column = await boxOf(page.locator('#list'));
    expect(bulk.x + bulk.width / 2, `${width}: the bulk bar's centre is the column's`).toBeCloseTo(column.x + column.width / 2, 0);
    await selectMode(page, false);
  }

  await expect(dayButton(page, '2026-12-24').locator('.dot')).toHaveCount(4);
  expect(await dotsOutside(page), '1440').toEqual([]);
  await expectHost(1440, 3);
  await expectStill(1440);
  await expectBulkUnderColumn(1440);

  await page.setViewportSize({ width: 1200, height: 900 });
  await expectHost(1200, 3);
  await expectStill(1200);
  await expectBulkUnderColumn(1200);

  await page.setViewportSize({ width: 1199, height: 900 });
  await rail(page);
  await expectHost(1199, 3);
  await storeWrite(page, 'addItem', { title: 'Added below 1200', kind: 'event', due: '2026-12-26' });
  await expectHost(1199, 4);
  await expectStill(1199);

  await page.setViewportSize({ width: 1200, height: 900 });
  await expectHost(1200, 4);
  await expect(titles(page)).toContainText(['Added below 1200']);

  // a window lower than the rail: it scrolls inside itself and the last day can be reached
  await page.setViewportSize({ width: 1200, height: 500 });
  await page.evaluate(() => window.scrollTo(0, 600));
  const last = body(page).locator('button.mwd').last();
  await last.focus();
  await expect(last).toBeInViewport({ ratio: 1 });
  expect(await aside(page).evaluate((el) => el.scrollHeight > el.clientHeight), 'the rail scrolls').toBe(true);
});

// ---------- RL10: the page's end (the review's U18-3) ----------

test('RL10. a rail taller than the window stays below the header at the end of the page, also in select mode', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the rail is shown from 1200 px; the desktop project resizes over its sizes');
  const many = Array.from({ length: 16 }, (_, i) => event(`t_many${i}`, `Meeting ${i}`, `2026-12-${23 + (i % 7)}`, { location: 'Room 9' }));
  const filler = Array.from({ length: 20 }, (_, i) => item(`t_fill${i}`, `Filler ${i}`));
  await open(page, { list: [...many, ...filler] });

  /** Scrolled to the end of the page: the rail is below the header, with its heading where a pointer reaches it, and still scrolls inside itself. */
  async function expectAtEnd(where) {
    await page.evaluate(() => new Promise((done) => {
      window.scrollTo(0, document.documentElement.scrollHeight);
      requestAnimationFrame(() => requestAnimationFrame(done));
    }));
    const found = await aside(page).evaluate((el) => {
      const head = el.querySelector('h3').getBoundingClientRect();
      const at = document.elementFromPoint(head.left + head.width / 2, head.top + head.height / 2);
      return {
        under: document.querySelector('.app-header').getBoundingClientRect().bottom - el.getBoundingClientRect().top,
        headingReached: el.contains(at),
        scrolls: el.scrollHeight > el.clientHeight,
        atEnd: window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1,
      };
    });
    expect(found.atEnd, `${where}: the page is at its end`).toBe(true);
    expect(found.scrolls, `${where}: the rail is at its greatest height`).toBe(true);
    expect(found.under, `${where}: the header covers none of the rail`).toBeLessThanOrEqual(0);
    expect(found.headingReached, `${where}: the heading is not covered`).toBe(true);
  }

  for (const [width, height] of [[1440, 900], [1200, 500]]) {
    await page.setViewportSize({ width, height });
    await expectAtEnd(`${width} x ${height}`);
    await scrollToTop(page);
    await selectMode(page, true);
    await expectAtEnd(`${width} x ${height}, select mode`);
    await scrollToTop(page);
    await selectMode(page, false);
  }
});

// ---------- RL5: the block ----------

test('RL5. the block is closed at every load, opens by Enter, stays open over Calendar and List, and writes nothing', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'desktop', 'the block is the layout below 1200 px; RL4 covers the rail');
  await open(page);
  const blank = async () => {
    await page.route(`**${SEED_URL}`, (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>blank</title>' }));
    await page.goto(SEED_URL);
    await page.unroute(`**${SEED_URL}`);
  };
  const isOpen = () => fold(page).evaluate((el) => el.open);
  const summary = fold(page).locator(':scope > summary');
  const load = async () => {
    await page.goto(REAL_URL);
    expect(await waitBooted(page)).toBe('ready');
    await storeIdle(page);
  };

  // the first load made its own writes; from here, a load, an open, a close and a resize write nothing
  await blank();
  const before = await snapshot(page);
  await load();
  await expect(summary).toBeVisible();
  expect(await isOpen(), 'closed at load').toBe(false);
  await summary.focus();
  await page.keyboard.press('Enter');
  expect(await isOpen(), 'opened by Enter').toBe(true);
  await expect(titles(page).first()).toBeVisible();
  await page.keyboard.press('Enter');
  expect(await isOpen(), 'closed by Enter').toBe(false);
  const size = page.viewportSize();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(aside(page)).toBeVisible();
  await page.setViewportSize(size);
  await expect(summary).toBeVisible();
  await storeIdle(page);
  await blank();
  // a load makes its own shadow backup (the record's id is the time it was made): nothing else may differ
  expect(isolationDiff(before, await snapshot(page)).filter((line) => !line.includes('files/b_shadow_')), 'nothing written').toEqual([]);

  await load();
  await summary.focus();
  await page.keyboard.press('Enter');
  await switchButton(page, 'calendar').click();
  await expect(fold(page)).toBeHidden();
  await switchButton(page, 'list').click();
  await expect(summary).toBeVisible();
  expect(await isOpen(), 'still open after Calendar and List').toBe(true);

  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  await expect(summary).toBeVisible();
  expect(await isOpen(), 'closed after a reload').toBe(false);
});

// ---------- RL6: the clock ----------

test('RL6. an event ends and its row goes; midnight moves the window and today; Sunday to Monday brings the new week; a draw of the list in the second before the wake counts too', async ({ page }) => {
  await open(page, {
    list: [
      event('t_two', 'Ends at two', '2026-12-23', { dueTime: '13:00', endTime: '14:00' }),
      event('t_later', 'In eight days', '2026-12-31'),
      event('t_half', 'Half second', '2026-12-28', { dueTime: '14:00', endTime: '15:00' }),
    ],
    now: new Date(2026, 11, 23, 13, 59, 30),
    install: true,
  });
  await rail(page);
  const todayDate = () => body(page).locator('button.mwd.today');
  const dates = () => body(page).locator('button.mwd').evaluateAll((buttons) => buttons.map((b) => b.dataset.date));
  await expect(titles(page)).toHaveText(['Ends at two', 'Half second']);
  await expect(todayDate()).toHaveAttribute('data-date', '2026-12-23');
  const baseline = await spyLog(page);

  await page.clock.runFor(32_000); // 14:00:02
  await expect(titles(page)).toHaveText(['Half second']);

  await page.clock.fastForward(new Date(2026, 11, 23, 23, 59, 30) - new Date(2026, 11, 23, 14, 0, 2));
  await page.clock.runFor(60_000); // 00:00:30 on Thursday: Dec 31 is now the seventh day after today
  await expect(todayDate()).toHaveAttribute('data-date', '2026-12-24');
  await expect(todayDate()).toHaveAttribute('aria-current', 'date');
  await expect(titles(page)).toHaveText(['Half second', 'In eight days']);
  expect((await dates())[0]).toBe('2026-12-21');

  await page.clock.fastForward(new Date(2026, 11, 27, 23, 59, 30) - new Date(2026, 11, 24, 0, 0, 30));
  await page.clock.runFor(60_000); // 00:00:30 on Monday the 28th
  await expect(todayDate()).toHaveAttribute('data-date', '2026-12-28');
  expect(await dates()).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
  await storeIdle(page);
  expect(await spyLog(page), 'the clock writes nothing').toEqual(baseline);

  // half a second after an event's end, before the list's timer (a second after it): a search draws the list, which arms its clock anew
  await page.getByRole('button', { name: 'More options', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Search tasks…/ }).click();
  const search = page.getByRole('searchbox', { name: 'Search tasks', exact: true });
  await expect(search).toBeVisible();
  await page.clock.pauseAt(new Date(2026, 11, 28, 14, 59, 55));
  await page.clock.runFor(5_500); // 15:00:00.5
  await expect(titles(page), 'the timer has not fired yet').toContainText(['Half second']);
  await search.fill('nothing like it');
  await page.clock.runFor(5_000);
  await expect(titles(page)).toHaveText(['In eight days']);

  // the same just after midnight, for today's mark
  await page.clock.pauseAt(new Date(2026, 11, 28, 23, 59, 55));
  await page.clock.runFor(5_500); // 00:00:00.5 on Tuesday the 29th
  await expect(todayDate(), 'the timer has not fired yet').toHaveAttribute('data-date', '2026-12-28');
  await search.fill('still nothing');
  await page.clock.runFor(5_000);
  await expect(todayDate()).toHaveAttribute('data-date', '2026-12-29');
});

// ---------- RL7: nothing is drawn while a card is held ----------

test('RL7. an event that ends while a card is held keeps its row until the card is let go', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'desktop', 'the block above the list is what a row can push the cards with');
  await open(page, {
    list: [
      event('t_two', 'Ends at two', '2026-12-23', { dueTime: '13:00', endTime: '14:00' }),
      item('t_one', 'Task one'),
      item('t_more', 'Task two'),
    ],
    now: new Date(2026, 11, 23, 13, 59, 30),
    install: true,
  });
  await rail(page);
  await expect(titles(page)).toHaveText(['Ends at two']);
  const other = cardOfApp(page, 'Task two').locator('h3').first();
  // the held card in the middle of the window, clear of the engine's edge zones
  await cardOfApp(page, 'Task one').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await dragCard(page, 'Task one', 'Task two', { hold: true });
  const where = await other.boundingBox();

  await page.clock.runFor(32_000); // 14:00:02
  await expect(titles(page), 'the row stays while the card is held').toHaveText(['Ends at two']);
  expect(await other.boundingBox(), 'the cards did not move').toEqual(where);

  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(titles(page)).toHaveCount(0);
  await expect(body(page).locator('p.rail-empty')).toHaveText(RAIL_WORDS.none);
});

// ---------- RL8: the list's search, filter and sort ----------

test('RL8. a search, Tasks only and a sort change nothing in the rail; a day press in select mode leaves select mode', async ({ page }) => {
  await open(page);
  await rail(page);
  const content = () => body(page).evaluate((el) => el.innerHTML);
  const seeded = await content();
  await page.getByRole('button', { name: 'More options', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Search tasks…/ }).click();
  await page.getByRole('searchbox', { name: 'Search tasks', exact: true }).fill('essay');
  await expect(page.locator('#list .active-cards .card')).toHaveCount(1);
  expect(await content(), 'a search').toBe(seeded);

  await page.getByRole('combobox', { name: 'Filter by type', exact: true }).selectOption('tasks');
  await page.getByRole('searchbox', { name: 'Search tasks', exact: true }).fill('');
  await expect(page.locator('#list .active-cards .card')).toHaveCount(3);
  expect(await content(), 'Tasks only').toBe(seeded);

  await page.getByRole('combobox', { name: 'Sort', exact: true }).selectOption('title');
  await expect(page.locator('#list .active-cards .card .title')).toHaveText(['Clean the desk', 'Essay', 'Write the report']);
  expect(await content(), 'a sort').toBe(seeded);

  await selectMode(page, true);
  await expect(page.locator('body')).toHaveClass(/\bselecting\b/);
  await rail(page);
  await dayButton(page, '2026-12-25').click();
  await expectOpened(page, '2026-12-25');
  await switchButton(page, 'list').click();
  await expect(page.locator('body')).not.toHaveClass(/\bselecting\b/);
  await expect(selectButton(page)).toHaveAttribute('aria-pressed', 'false');
});

// ---------- RL9: a store that refuses, and an unreadable list ----------

test('RL9. a store that refuses settings writes opens the week and says each sentence once; an unreadable list shows its line, no "No events" and no day', async ({ page }) => {
  await open(page, { local: { 'hw.schema': '3', 'mp.settings': { x_keep: 1 } } });
  await expect(page.locator('#app-status')).toContainText('Read-only (schema-newer).');
  const raw = await settingsRaw(page);
  await page.evaluate(() => {
    window.__toasts = [];
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1) continue;
          const found = node.matches('.toast') ? [node] : [...node.querySelectorAll('.toast')];
          for (const toast of found) window.__toasts.push(toast.querySelector('.toast-text').textContent); // Changes on purpose in v1.9.0: Report this
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
  await openDayOfRail(page, '2026-12-25');
  await expect(toastOf(page).locator('.toast-text')).toHaveText(VIEW_NOT_SAVED); // Changes on purpose in v1.9.0: Report this
  await storeIdle(page);
  const said = () => page.evaluate(() => [...window.__toasts].sort());
  expect(await said()).toEqual([MODE_NOT_SAVED, VIEW_NOT_SAVED].sort());

  await openDayOfRail(page, '2026-12-26');
  await storeIdle(page);
  expect(await said(), 'once per page each').toEqual([MODE_NOT_SAVED, VIEW_NOT_SAVED].sort());
  expect(await settingsRaw(page)).toBe(raw);

  await seedList(page, 'not a list {');
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await rail(page);
  await expect(body(page).locator('p.rail-empty')).toHaveText(WORDS.unreadableList);
  await expect(body(page).getByText(RAIL_WORDS.none)).toHaveCount(0);
  await expect(body(page).locator('button.mwd')).toHaveCount(0);
  await expect(body(page).locator('section')).toHaveCount(0);
  expect(await settingsWrites(page)).toEqual([]);
  expect(await storedSettings(page)).toBeNull();
});
