// Dragging an item to another day in the calendar (v1.5.2, the brief's items 5 to 7, tests CD1 to CD7; roadmap sections 4.3, 5 and 7): the one write and its Undo in
// Month and Week, every end of a drag that writes nothing, what can be dragged, every refusal with its words, a finger on a phone (scrolling against dragging, the
// grip) and a drag held over midnight. Real mode at `/`, lists built here with `seedList`, the view stored as `calendar`, the Storage spy on, no WebGL, the clock at
// Wednesday 2026-12-23 10:00 (CD6 and CD7 install their own). Every mouse drag goes through `dragChip` (support.js); a finger is `openTouch`'s (Chromium only).
//
// Playwright's WebKit cannot store a Blob in IndexedDB: the store is read-only there (first-load), so CD1, the only `@smoke` test of the file, runs reduced there
// (an `untestable` annotation, gated on `canStoreBlob`); the other tests run in the three Chromium projects.

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL, SEED_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { snapshot } from '../../helpers/snapshot.js';
import { openTouch } from '../../helpers/touch.js';
import { STORAGE_SPY, spyLog } from '../classic/store-support.js';
import { fakes, setFake } from '../classic/inline-support.js';
import { CALENDAR_WORDS } from '../../../src/ui/calendar/model.js';
import { WORDS } from '../../../src/ui/list-model.js';
import {
  bandPoints, cellOf, chipOf, dayOf, dragChip, noWebGL, seedList, showWeek, storeIdle, storedList, taskDialog, untestable, waitBooted,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the pre2 fails and the store is read-only (first-load)";
const NOW = new Date(2026, 11, 23, 10, 0, 0);
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/** An item as v2 and classic store it. */
const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });

/** Seed `list` with the stored view `calendar`, add the Storage spy, fix (or install) the clock at `now` and open `/`; waits for the calendar and the store. */
async function openCalendar(page, list, { mode = 'month', now = NOW, install = false } = {}) {
  const seeded = await seedList(page, list, { local: { 'mp.settings': { view: 'calendar', calendarMode: mode } } });
  await page.addInitScript(STORAGE_SPY);
  if (install) await page.clock.install({ time: now });
  else await page.clock.setFixedTime(now);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await expect(titleOf(page)).toBeVisible();
  await storeIdle(page);
  return seeded;
}

const calendarOf = (page) => page.locator('#calendar');
const titleOf = (page) => calendarOf(page).locator('.cal-title');
const ghost = (page) => page.locator('.drag-ghost');
const toasts = (page) => page.locator('.toast');
const undoButton = (page) => toasts(page).getByRole('button', { name: 'Undo', exact: true });
const overdueNote = (page) => calendarOf(page).locator('.cal-note.overdue');
const undatedNote = (page) => calendarOf(page).locator('.cal-note.undated');
const agendaOf = (page) => calendarOf(page).locator('.day-agenda');
/** The titles in a day of the grid or of the week, in the order they are drawn. */
const titlesIn = (day) => day.locator('.ctt').allTextContents();
const dueOf = async (page, id) => (await storedList(page)).find((t) => t.id === id).due;
const raw = async (page) => readLocal(page, ['hw.tasks', 'hw.tasksSeal']);
const taskWrites = async (page) => (await spyLog(page)).filter((w) => w.key === 'hw.tasks' || w.key === 'hw.tasksSeal');
/** Take the toast away: a later refusal with the same words is then a new one, and no toast lies over a chip. */
const clearToasts = (page) => page.evaluate(() => { document.querySelectorAll('.toast').forEach((t) => t.remove()); });

/** `after` is `before` with these new dates and the stamp; every other item is byte for byte. `moved` is `{ id: date }`. */
function expectOnlyDates(before, after, moved) {
  expect(after.map((t) => t.id)).toEqual(before.map((t) => t.id));
  before.forEach((was, i) => {
    const is = after[i];
    if (!(was.id in moved)) {
      expect(JSON.stringify(is), `${was.title} is as it was`).toBe(JSON.stringify(was));
      return;
    }
    const { updatedAt, due, ...rest } = is;
    const { updatedAt: wasStamp, due: wasDue, ...wasRest } = was;
    expect(due, `${was.title} has the day it was dropped on`).toBe(moved[was.id]);
    expect(updatedAt, `${was.title} is stamped`).toBe(NOW.getTime());
    expect(JSON.stringify(rest), `${was.title}: only due and updatedAt differ`).toBe(JSON.stringify(wasRest));
  });
}

// ---------- CD1: a drag and its Undo ----------

test('CD1. a chip dragged from Dec 23 to Dec 25, the toast, Undo by its button @smoke', async ({ page }, testInfo) => {
  const { blobs } = await openCalendar(page, [item('t_a', 'Alpha', { due: '2026-12-23' }), item('t_b', 'Bravo', { due: '2026-12-24' })]);
  const before = await storedList(page);
  const from = cellOf(page, '2026-12-23');
  const to = cellOf(page, '2026-12-25');
  if (!blobs) {
    untestable(testInfo, NO_BLOB);
    const stored = await raw(page);
    await dragChip(page, chipOf(from, 'Alpha'), to, { hold: true });
    await expect(toasts(page).locator('.toast-text')).toHaveText(WORDS.readOnly['first-load']); // Changes on purpose in v1.9.0: Report this
    await expect(ghost(page)).toHaveCount(0);
    await page.mouse.up();
    await expect(chipOf(from, 'Alpha')).toBeVisible();
    await expect(taskDialog(page)).toHaveCount(0);
    expect(await raw(page)).toEqual(stored);
    return;
  }
  await dragChip(page, chipOf(from, 'Alpha'), to);
  await expect(toasts(page)).toContainText(WORDS.rescheduled('Alpha', 'Fri, Dec 25'));
  await expect(chipOf(to, 'Alpha')).toBeVisible();
  await expect(chipOf(from, 'Alpha')).toHaveCount(0);
  await expect(ghost(page)).toHaveCount(0);
  await expect(taskDialog(page), 'the release after a drag is no click').toHaveCount(0);
  await storeIdle(page);
  expectOnlyDates(before, await storedList(page), { t_a: '2026-12-25' });
  await undoButton(page).click();
  await expect.poll(() => dueOf(page, 't_a')).toBe('2026-12-23');
  await expect(chipOf(from, 'Alpha')).toBeVisible();
  await expect(chipOf(to, 'Alpha')).toHaveCount(0);
});

// ---------- CD2: Month and Week ----------

const CD2_LIST = () => [
  item('t_night', 'Night shift', { kind: 'event', due: '2026-12-23', dueTime: '22:00', endTime: '02:00', location: 'Lab 4', reminders: [10, 1440], x_other: { keep: [1, 'two'] } }),
  item('t_call', 'Call home', { due: '2026-12-23', dueTime: '15:00', reminders: [30] }),
  item('t_any', 'Anytime', { due: '2026-12-25' }),
  item('t_late', 'Late film', { kind: 'event', due: '2026-12-25', dueTime: '23:00' }),
  item('t_early', 'Early run', { due: '2026-12-25', dueTime: '08:00' }),
];

test('CD2. Month and Week: one write per move, only the date and the stamp, the day and its order, the focus on the chip, Ctrl+Z; by the grip at 900 px', async ({ page }) => {
  await openCalendar(page, CD2_LIST());
  const moves = [
    ['t_night', 'Night shift', ['Early run', 'Night shift', 'Late film', 'Anytime']],
    ['t_call', 'Call home', ['Early run', 'Call home', 'Late film', 'Anytime']],
  ];
  for (const [dayFor, mode] of [[(date) => cellOf(page, date), 'month'], [(date) => dayOf(page, date), 'week']]) {
    if (mode === 'week') await showWeek(page);
    for (const [id, title, order] of moves) {
      await clearToasts(page);
      const written = (await taskWrites(page)).length;
      const before = await storedList(page); // an Undo stamps too: read before each move
      await dragChip(page, chipOf(dayFor('2026-12-23'), title), dayFor('2026-12-25'));
      await expect(toasts(page), `${mode}: ${title}`).toContainText(WORDS.rescheduled(title, 'Fri, Dec 25'));
      await expect(chipOf(dayFor('2026-12-25'), title)).toBeFocused();
      expect(await titlesIn(dayFor('2026-12-25')), `${mode}: the order in the day`).toEqual(order);
      await storeIdle(page);
      const writes = (await taskWrites(page)).slice(written);
      expect(writes.map((w) => w.key).sort(), `${mode}: one write of the list and its seal`).toEqual(['hw.tasks', 'hw.tasksSeal']);
      expectOnlyDates(before, await storedList(page), { [id]: '2026-12-25' });
      await page.keyboard.press('Control+z');
      await expect.poll(() => dueOf(page, id)).toBe('2026-12-23');
      await expect(chipOf(dayFor('2026-12-23'), title)).toBeVisible();
      await expect(chipOf(dayFor('2026-12-25'), title)).toHaveCount(0);
      await storeIdle(page);
    }
  }

  // by the grip, which focuses nothing by itself
  await page.setViewportSize({ width: 900, height: 900 });
  await clearToasts(page);
  const grip = dayOf(page, '2026-12-23').locator('li.cal-item', { hasText: 'Call home' }).locator('.cal-grip');
  await expect(grip).toBeVisible();
  await dragChip(page, grip, dayOf(page, '2026-12-25'));
  await expect.poll(() => dueOf(page, 't_call')).toBe('2026-12-25');
  await expect(chipOf(dayOf(page, '2026-12-25'), 'Call home')).toBeFocused();
  await expect(taskDialog(page)).toHaveCount(0);
});

// ---------- CD3: the ends that write nothing ----------

test('CD3. nothing is written: the same day, outside the days, Esc, the window\'s blur, a press under 6 px (it opens the item); after a drop no dialog opens', async ({ page }) => {
  await openCalendar(page, [item('t_a', 'Alpha', { due: '2026-12-23' }), item('t_b', 'Bravo', { due: '2026-12-24' })]);
  const before = await snapshot(page);
  const chip = chipOf(cellOf(page, '2026-12-23'), 'Alpha');
  const hold = async () => {
    await dragChip(page, chip, cellOf(page, '2026-12-25'), { hold: true });
    await expect(ghost(page)).toHaveCount(1);
    await expect(cellOf(page, '2026-12-25')).toHaveAttribute('data-drop-target', '');
  };
  const nothing = async (what) => {
    await expect(ghost(page), what).toHaveCount(0);
    await expect(calendarOf(page).locator('[data-drop-target]'), what).toHaveCount(0);
    await storeIdle(page);
    await expect(taskDialog(page), `${what}: no dialog`).toHaveCount(0);
    await expect(toasts(page), what).toHaveCount(0);
    await expect(chip, what).toBeVisible();
  };

  // the same day: released over the chip itself, where a click would open the item
  await hold();
  const box = await chip.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await nothing('the same day');

  // outside the days
  await hold();
  await page.mouse.move(2, (await page.evaluate(() => window.innerHeight)) / 2, { steps: 6 });
  await expect(calendarOf(page).locator('[data-drop-target]')).toHaveCount(0);
  await page.mouse.up();
  await nothing('outside the days');

  await hold();
  await page.keyboard.press('Escape');
  await expect(ghost(page)).toHaveCount(0);
  await page.mouse.up();
  await nothing('Esc');

  await hold();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(ghost(page)).toHaveCount(0);
  await page.mouse.up();
  await nothing('blur');

  // under the threshold it is a click
  const p = await chip.boundingBox();
  await page.mouse.move(p.x + p.width / 2, p.y + p.height / 2);
  await page.mouse.down();
  await page.mouse.move(p.x + p.width / 2 + 3, p.y + p.height / 2 + 3, { steps: 3 });
  await expect(ghost(page)).toHaveCount(0);
  await page.mouse.up();
  await expect(taskDialog(page)).toHaveAccessibleName('Edit task');
  await taskDialog(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(taskDialog(page)).toHaveCount(0);

  await storeIdle(page);
  expect(await taskWrites(page)).toEqual([]);
  expect(await snapshot(page)).toEqual(before);
});

// ---------- CD4: what can be dragged ----------

const CD4_LIST = () => [
  item('t_od', 'Late essay', { due: '2026-12-10' }),
  item('t_un', 'Someday call', { dueTime: '16:15', reminders: [30] }),
  item('t_out', 'Trip', { due: '2026-12-24' }),
  item('t_fair', 'Fair', { kind: 'event', due: '2026-12-24', dueTime: '12:00', endTime: '15:00' }),
  item('t_errand', 'Errand', { due: '2026-12-24' }),
  item('t_done', 'Turned in', { due: '2026-12-23', completed: true, completedAt: 1757450100000 }),
  item('t_talk', 'Old talk', { kind: 'event', due: '2026-12-23', dueTime: '12:00', endTime: '13:00', completed: true, completedAt: 1757450200000 }),
];

test('CD4. from the two notes, onto a neighbouring month\'s day and onto a past day; a finished item keeps its state', async ({ page }) => {
  await openCalendar(page, CD4_LIST());
  const before = await storedList(page);
  const cell = (date) => cellOf(page, date);
  const move = async (chip, date, id) => {
    await clearToasts(page);
    await dragChip(page, chip, cell(date));
    await expect.poll(() => dueOf(page, id)).toBe(date);
    await storeIdle(page);
  };

  // the overdue note (its target days are in the grid's last two rows, so both points fit one band)
  await move(chipOf(overdueNote(page), 'Late essay'), '2026-12-29', 't_od');
  await expect(chipOf(cell('2026-12-29'), 'Late essay')).toBeFocused();
  await expect(overdueNote(page)).toHaveCount(0);

  // the undated note: the time it still stores shows again
  await move(chipOf(undatedNote(page), 'Someday call'), '2026-12-30', 't_un');
  await expect(chipOf(cell('2026-12-30'), 'Someday call').locator('.ct')).toHaveText('4:15pm');
  await expect(undatedNote(page)).toHaveCount(0);

  // a neighbouring month's day shows the drag's tint, and the month stays
  await clearToasts(page);
  const out = cell('2027-01-01');
  const background = () => out.evaluate((el) => getComputedStyle(el).backgroundColor);
  await expect(out).toHaveClass(/\bout\b/);
  const rest = await background();
  await dragChip(page, chipOf(cell('2026-12-24'), 'Trip'), out, { hold: true });
  await expect(out).toHaveAttribute('data-drop-target', '');
  expect(await background(), 'the tint shows on a day of another month').not.toBe(rest);
  await page.mouse.up();
  await expect.poll(() => dueOf(page, 't_out')).toBe('2027-01-01');
  await expect(toasts(page)).toContainText(WORDS.rescheduled('Trip', 'Fri, Jan 1, 2027'));
  await expect(chipOf(out, 'Trip')).toBeVisible();
  await expect(titleOf(page)).toHaveText('December 2026');

  // past days: the event is struck, the task outlined
  await move(chipOf(cell('2026-12-24'), 'Fair'), '2026-12-21', 't_fair');
  await expect(chipOf(cell('2026-12-21'), 'Fair')).toHaveClass('chip ev done');
  await move(chipOf(cell('2026-12-24'), 'Errand'), '2026-12-22', 't_errand');
  await expect(chipOf(cell('2026-12-22'), 'Errand')).toHaveClass('chip od');

  // finished items move and stay as they are
  await move(chipOf(cell('2026-12-23'), 'Turned in'), '2026-12-28', 't_done');
  await expect(chipOf(cell('2026-12-28'), 'Turned in')).toHaveClass('chip done');
  await move(chipOf(cell('2026-12-23'), 'Old talk'), '2026-12-28', 't_talk');
  await expect(chipOf(cell('2026-12-28'), 'Old talk')).toHaveClass('chip ev done');

  expectOnlyDates(before, await storedList(page), {
    t_od: '2026-12-29', t_un: '2026-12-30', t_out: '2027-01-01', t_fair: '2026-12-21', t_errand: '2026-12-22', t_done: '2026-12-28', t_talk: '2026-12-28',
  });
});

// ---------- CD5: refused ----------

test('CD5. an inline, an id-less and two shared-id items do not start, a full storage and an unreadable list refuse: the words, the chip on its day, nothing written', async ({ page, context }) => {
  const loose = item('x', 'Loose', { due: '2026-12-22' });
  delete loose.id;
  await fakes(page, { putFail: 'files' }); // the inline data stays inline
  await openCalendar(page, [
    item('t_in', 'Old inline', { due: '2026-12-21', iconDataURL: PIXEL, iconName: 'a.png', iconType: 'image/png' }),
    loose,
    item('t_twin', 'Twin one', { due: '2026-12-23' }),
    item('t_twin', 'Twin two', { due: '2026-12-24' }),
    item('t_plain', 'Plain', { due: '2026-12-25' }),
  ]);
  const before = await raw(page);
  const written = await taskWrites(page);
  const hint = calendarOf(page).locator('.cal-hint');
  await expect(hint).toBeVisible();

  /** Drag `title` from `date` and expect the refusal `text` at once: no ghost, the chip on its day, no dialog at the release. */
  const refused = async (title, date, text) => {
    await clearToasts(page);
    await dragChip(page, chipOf(cellOf(page, date), title), cellOf(page, '2026-12-30'), { hold: true });
    await expect(toasts(page).locator('.toast-text'), title).toHaveText(text); // Changes on purpose in v1.9.0: Report this
    await expect(toasts(page), title).toHaveClass(/toast-error/);
    await expect(ghost(page), `${title}: it never leaves its day`).toHaveCount(0);
    await page.mouse.up();
    await storeIdle(page);
    await expect(taskDialog(page), title).toHaveCount(0);
    await expect(chipOf(cellOf(page, date), title)).toBeVisible();
  };

  await refused('Old inline', '2026-12-21', WORDS.moveInline);
  await refused('Loose', '2026-12-22', WORDS.moveNoId);
  await refused('Twin one', '2026-12-23', WORDS.moveRepeated);
  await refused('Twin two', '2026-12-24', WORDS.moveRepeated);
  expect(await raw(page)).toEqual(before);
  expect(await taskWrites(page)).toEqual(written);

  // the write fails: the drag starts, and the chip stays
  await setFake(page, { lsFail: ['hw.tasks'] });
  await clearToasts(page);
  await dragChip(page, chipOf(cellOf(page, '2026-12-25'), 'Plain'), cellOf(page, '2026-12-30'), { hold: true });
  await expect(ghost(page)).toHaveCount(1);
  await page.mouse.up();
  await expect(toasts(page).locator('.toast-text')).toHaveText(WORDS.full); // Changes on purpose in v1.9.0: Report this
  await storeIdle(page);
  await expect(chipOf(cellOf(page, '2026-12-25'), 'Plain')).toBeVisible();
  await expect(chipOf(cellOf(page, '2026-12-30'), 'Plain')).toHaveCount(0);
  expect(await raw(page), 'the list and its seal byte for byte').toEqual(before);
  await setFake(page, { lsFail: null });

  // another tab makes the list unreadable
  const other = await context.newPage();
  await other.route(`**${SEED_URL}`, (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>other</title>' }));
  await other.goto(SEED_URL);
  await other.evaluate(() => localStorage.setItem('hw.tasks', '{"not": "a list"}'));
  await expect(page.locator('#app-status')).toContainText('Read-only (unreadable).');
  await other.close();
  await expect(hint, 'no hint while every drag is refused').toHaveCount(0);
  await refused('Plain', '2026-12-25', WORDS.readOnly.unreadable);
  expect((await raw(page))['hw.tasks']).toBe('{"not": "a list"}');
});

// ---------- CD6: a finger on a phone ----------

const LONG = `Long ${'x'.repeat(90)} and ${'word '.repeat(12)}`.trim();
const CD6_LIST = () => [
  item('t_dot', 'Dot me', { due: '2026-12-23' }),
  item('t_row', 'Row one', { due: '2026-12-23' }),
  item('t_long', LONG, { due: '2026-12-23', dueTime: '14:00' }),
  item('t_note', 'Sometime 0'),
  ...Array.from({ length: 50 }, (_, i) => item(`t_free${i}`, `Sometime ${i + 1}`)),
  ...Array.from({ length: 24 }, (_, i) => item(`t_week${i}`, `Week ${i}`, { due: `2026-12-${[21, 22, 24, 25, 26, 27][i % 6]}` })),
];

test('CD6. a finger: a dot drags and picks no day, a swipe on a row scrolls, the grip drags, a tap opens, the lower edge scrolls, a cancel writes nothing', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'CDP touch runs in the mobile project (hasTouch)');
  await openCalendar(page, CD6_LIST(), { install: true });
  const agenda = agendaOf(page);
  const rowLi = (scope, title) => scope.locator('li.cal-item', { has: chipOf(page, title) });
  const gripOf = (scope, title) => rowLi(scope, title).locator('.cal-grip');
  const touchAction = (locator) => locator.evaluate((el) => getComputedStyle(el).touchAction);
  const scrollY = () => page.evaluate(() => window.scrollY);

  expect(await touchAction(rowLi(agenda, 'Row one')), 'an agenda row').toBe('auto');
  expect(await touchAction(rowLi(undatedNote(page), 'Sometime 0')), 'a note chip').toBe('auto');
  expect(await touchAction(gripOf(agenda, 'Row one')), 'the grip').toBe('none');
  expect(await touchAction(rowLi(cellOf(page, '2026-12-23'), 'Dot me')), 'a dot').toBe('none');

  /** No title runs under the grip. */
  const expectClearOfGrip = async (scope) => {
    const right = await chipOf(scope, LONG).locator('.ctt').evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return Math.max(...[...range.getClientRects()].map((r) => r.right));
    });
    expect(right).toBeLessThanOrEqual((await gripOf(scope, LONG).boundingBox()).x);
  };
  await expectClearOfGrip(agenda);

  /** A tap on `target` opens the item's dialog. */
  const tapOpens = async (target) => {
    await target.tap();
    await expect(taskDialog(page)).toHaveAccessibleName('Edit task');
    await taskDialog(page).getByRole('button', { name: 'Cancel', exact: true }).tap();
    await expect(taskDialog(page)).toHaveCount(0);
  };
  await tapOpens(chipOf(agenda, 'Row one'));
  await tapOpens(gripOf(agenda, 'Row one'));

  const touch = await openTouch(page);
  try {
    /** A swipe up over a row scrolls the page and no drag starts, not even one the browser cancels. */
    const swipeScrolls = async (row) => {
      await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight - window.scrollY), 'the page has room to scroll').toBeGreaterThan(200);
      await page.evaluate(() => {
        window.__dragSeen = 0;
        window.__dragWatch?.disconnect();
        window.__dragWatch = new MutationObserver((records) => { window.__dragSeen += records.length; });
        window.__dragWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-dragging'] });
      });
      const at = await row.boundingBox();
      const from = await scrollY();
      const x = at.x + 60;
      const y = at.y + at.height / 2;
      await touch.down(x, y);
      await touch.move(x, y - 180, { steps: 12 });
      await touch.up();
      await expect.poll(async () => (await scrollY()) - from).toBeGreaterThan(60);
      expect(await page.evaluate(() => window.__dragSeen), 'no drag started').toBe(0);
    };
    /** A drag by a finger from `handle` to `day`, released. */
    const fingerDrag = async (handle, day) => {
      const { from, to } = await bandPoints(page, handle, day);
      await touch.down(from.x, from.y);
      await touch.move(to.x, to.y, { steps: 8 });
      await expect(ghost(page)).toHaveCount(1);
      await touch.up();
    };

    await swipeScrolls(chipOf(agenda, 'Row one'));
    expect(await taskWrites(page)).toEqual([]);

    // a dot: no day is picked by its release
    await fingerDrag(chipOf(cellOf(page, '2026-12-23'), 'Dot me'), cellOf(page, '2026-12-25'));
    await expect.poll(() => dueOf(page, 't_dot')).toBe('2026-12-25');
    await expect(chipOf(cellOf(page, '2026-12-25'), 'Dot me')).toBeFocused();
    await expect(cellOf(page, '2026-12-23').locator('button.day')).toHaveAttribute('aria-pressed', 'true');
    await expect(agenda.locator('h4')).toHaveText('Wed, Dec 23');

    // the grip
    await clearToasts(page);
    await fingerDrag(gripOf(agenda, 'Row one'), cellOf(page, '2026-12-28'));
    await expect.poll(() => dueOf(page, 't_row')).toBe('2026-12-28');
    await expect(chipOf(cellOf(page, '2026-12-28'), 'Row one')).toBeFocused();
    await storeIdle(page);
    await expect(taskDialog(page)).toHaveCount(0);

    // the browser takes the finger away: nothing is written
    await clearToasts(page);
    const written = await taskWrites(page);
    const points = await bandPoints(page, gripOf(agenda, LONG), cellOf(page, '2026-12-28'));
    await touch.down(points.from.x, points.from.y);
    await touch.move(points.to.x, points.to.y, { steps: 8 });
    await expect(ghost(page)).toHaveCount(1);
    await touch.cancel();
    await expect(ghost(page)).toHaveCount(0);
    await storeIdle(page);
    expect(await taskWrites(page)).toEqual(written);
    expect(await dueOf(page, 't_long')).toBe('2026-12-23');

    // the week
    await showWeek(page);
    const day23 = dayOf(page, '2026-12-23');
    expect(await touchAction(rowLi(day23, LONG)), 'a week row').toBe('auto');
    expect(await touchAction(gripOf(day23, LONG))).toBe('none');
    await expectClearOfGrip(day23);
    await swipeScrolls(chipOf(dayOf(page, '2026-12-22'), 'Week 1'));
    expect(await taskWrites(page)).toEqual(written);

    // held at the lower edge of the stacked week, the page scrolls (a fake clock steps the frames)
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.clock.pauseAt(new Date(2026, 11, 23, 10, 10, 0));
    const grip = await gripOf(dayOf(page, '2026-12-21'), 'Week 0').boundingBox();
    const x = grip.x + grip.width / 2;
    await touch.down(x, grip.y + grip.height / 2);
    await touch.move(x, (await page.evaluate(() => window.innerHeight)) - 1, { steps: 6 });
    await expect(ghost(page)).toHaveCount(1);
    const y0 = await scrollY();
    await page.clock.runFor(1000);
    expect((await scrollY()) - y0, 'about a second of edge scrolling').toBeGreaterThan(400);
    await touch.cancel();
    await page.clock.resume();
    await expect(ghost(page)).toHaveCount(0);
    await storeIdle(page);
    expect(await taskWrites(page)).toEqual(written);
  } finally {
    await touch.cancel().catch(() => {});
    await touch.detach().catch(() => {});
  }
});

// ---------- CD7: held over midnight, and a key ----------

test('CD7. a drag held over midnight draws nothing in the calendar while the hidden list moves on; a key on › ends a drag and the month moves', async ({ page }) => {
  await openCalendar(page, [
    item('t_stays', 'Stays', { due: '2026-12-23' }), item('t_moves', 'Mover', { due: '2026-12-23' }), item('t_eve', 'Eve', { due: '2026-12-30' }),
  ], { now: new Date(2026, 11, 23, 23, 50, 0), install: true });
  const todayCell = () => page.evaluate(() => document.querySelector('#calendar [aria-current="date"]').closest('td').dataset.date);
  const listDue = page.locator('#list .card', { has: page.locator('.title', { hasText: 'Stays' }) }).locator('.due');
  await page.clock.pauseAt(new Date(2026, 11, 23, 23, 59, 30));
  expect(await todayCell()).toBe('2026-12-23');
  await expect(listDue).not.toHaveClass(/\boverdue\b/);

  await dragChip(page, chipOf(cellOf(page, '2026-12-23'), 'Mover'), cellOf(page, '2026-12-25'), { hold: true });
  await expect(ghost(page)).toHaveCount(1);
  await page.clock.runFor(60_000); // 00:00:30
  await expect(listDue, 'the list behind the calendar has moved on').toHaveClass(/\boverdue\b/);
  expect(await todayCell(), 'nothing is drawn during the drag').toBe('2026-12-23');
  await expect(cellOf(page, '2026-12-25')).toHaveAttribute('data-drop-target', '');
  await page.clock.resume();
  await page.mouse.up();
  await expect.poll(() => dueOf(page, 't_moves')).toBe('2026-12-25');
  await expect.poll(todayCell, 'then today moves').toBe('2026-12-24');
  await expect(chipOf(cellOf(page, '2026-12-25'), 'Mover')).toBeVisible();
  await storeIdle(page);

  // a keyboard reaches › while a chip is held: a chip of a day that January's grid shows too, so only the press can end the drag
  await clearToasts(page);
  const written = await taskWrites(page);
  await dragChip(page, chipOf(cellOf(page, '2026-12-30'), 'Eve'), cellOf(page, '2026-12-31'), { hold: true });
  await expect(ghost(page)).toHaveCount(1);
  await calendarOf(page).getByRole('button', { name: CALENDAR_WORDS.next, exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(titleOf(page)).toHaveText('January 2027');
  await expect(chipOf(cellOf(page, '2026-12-30'), 'Eve')).toBeVisible();
  await expect(ghost(page)).toHaveCount(0);
  await expect(page.locator('html')).not.toHaveAttribute('data-dragging');
  await page.mouse.up();
  await storeIdle(page);
  await expect(taskDialog(page)).toHaveCount(0);
  expect(await taskWrites(page)).toEqual(written);
  expect(await dueOf(page, 't_eve')).toBe('2026-12-30');
});
