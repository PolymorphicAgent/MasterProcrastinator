// Move to date…, the keyboard's way to give an item another day (v1.5.2, brief items 3 and 4, tests MD1 to MD5): the entry in a live card's ⋯ menu, its dialog
// with one date field, the one store write with its Undo, every refusal with its reason, a second tab while the dialog is open, and where the focus goes. Real
// mode at `/`, lists built here with `seedList`, the Storage spy on, the clock at Wednesday 2026-12-23 10:00.
//
// Playwright's WebKit cannot store a Blob in IndexedDB: the store is read-only there (first-load), so MD1, the only `@smoke` test of the file, runs reduced there
// (an `untestable` annotation, gated on `canStoreBlob`); the other tests run in the three Chromium projects.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   MD1   the dialog's first focus taken from the field; the toast's Undo dropped
//   MD2   `isDate` replaced by a test for a non-empty value; a Cancel that resolves the field's value
//   MD3   the entry's `dateReason` replaced by the move facts' `topReason` (disabled under a search, a filter and a sort)
//   MD4   the write made with `updateItem` (it overwrites the other tab's date); `from` read when the dialog closes instead of when it opened; the dialog closing
//         with the focus left on the body
//   MD5   overlays.css' `min-width: 0` and `overflow-wrap: anywhere` of the dialog heading dropped; the `.mp-move-date` heading's line clamp dropped

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { STORAGE_SPY, spyLog } from '../classic/store-support.js';
import { fakes } from '../classic/inline-support.js';
import { WORDS } from '../../../src/ui/list-model.js';
import {
  canStoreBlob, cardTitles, completedSummary, moreOf, noWebGL, openApp, openCardMenu, pastSummary, seedList, storedList, storeIdle, untestable, waitBooted,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the pre2 fails and the store is read-only (first-load)";
const NOW = new Date(2026, 11, 23, 10, 0, 0);

/** An item as v2 and classic store it. */
const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });
/** A live event today, 14:00 to 15:00 (NOW is 10:00). */
const standup = (id, title) => item(id, title, { kind: 'event', due: '2026-12-23', dueTime: '14:00', endTime: '15:00' });

/** Fix the clock at NOW, then open `/` with the Storage spy on and wait for the ready boot. */
async function openList(page) {
  await page.addInitScript(STORAGE_SPY);
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
}

const rawList = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];
const dueOf = async (page, id) => (await storedList(page)).find((t) => t.id === id).due;
const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const taskWrites = async (page) => (await spyLog(page)).filter((w) => w.key === 'hw.tasks' || w.key === 'hw.tasksSeal');
const dialogFor = (page, title) => page.getByRole('dialog', { name: WORDS.moveDateTitle(title), exact: true });
const fieldOf = (dialog) => dialog.getByLabel(WORDS.moveDateField, { exact: true });
const moveButton = (dialog) => dialog.getByRole('button', { name: WORDS.moveDateConfirm, exact: true });
const entryOf = (menu) => menu.getByRole('menuitem', { name: WORDS.menuMoveDate, exact: true });

/** Open a card's ⋯ menu and Move to date…; resolves the dialog. */
async function openMove(page, title) {
  const menu = await openCardMenu(page, title);
  await entryOf(menu).click();
  const dialog = dialogFor(page, title);
  await expect(dialog).toBeVisible();
  return dialog;
}

/** The due date the page's store holds for `id` (what this tab has heard of another tab's writes). */
const viewDue = (page, id) => page.evaluate(async (wanted) => {
  const b = await (await import('/src/main.js')).boot;
  return b.store.tasks().views.find((v) => v.id === wanted)?.due ?? null;
}, id);

// ---------- MD1: by keyboard alone ----------

test('MD1. by keyboard alone: ⋯, Move to date…, the date typed, Enter: one write, the toast, the focus on ⋯, Ctrl+Z @smoke', async ({ page }, testInfo) => {
  const { blobs } = await seedList(page, [item('t_a', 'Alpha', { due: '2026-12-23', dueTime: '09:00' }), item('t_b', 'Bravo')]);
  await openList(page);
  const before = await storedList(page);
  const more = moreOf(page, 'Alpha');
  await more.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  const entry = entryOf(menu);
  // the menu's first entry has the focus: Move to top, Move to bottom, Swap with…, then Move to date…
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
  await expect(entry).toBeFocused();
  if (!blobs) {
    untestable(testInfo, NO_BLOB);
    await expect(entry).toHaveAttribute('aria-disabled', 'true');
    await expect(entry).toHaveAttribute('title', WORDS.readOnly['first-load']);
    await page.keyboard.press('Enter');
    await expect(dialogFor(page, 'Alpha')).toHaveCount(0);
    return;
  }
  await page.keyboard.press('Enter');
  const dialog = dialogFor(page, 'Alpha');
  await expect(dialog).toBeVisible();
  const field = fieldOf(dialog);
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('2026-12-23');
  await page.keyboard.type('12252026');
  if ((await field.inputValue()) !== '2026-12-25') {
    testInfo.annotations.push({ type: 'note', description: 'this engine did not take a typed date: filled instead' });
    await field.fill('2026-12-25');
  }
  await expect(field).toHaveValue('2026-12-25');
  expect(await taskWrites(page), 'nothing is written while the dialog is open').toEqual([]);
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toContainText(WORDS.rescheduled('Alpha', 'Fri, Dec 25'));
  await expect.poll(() => dueOf(page, 't_a')).toBe('2026-12-25');
  await storeIdle(page);
  const writes = await taskWrites(page);
  expect(writes.map((w) => w.key).sort(), 'one write of the list and its seal').toEqual(['hw.tasks', 'hw.tasksSeal']);
  const after = await storedList(page);
  const { updatedAt, ...rest } = after[0];
  expect(updatedAt, 'stamped').toBe(NOW.getTime());
  expect({ ...rest, due: before[0].due }, 'only due and updatedAt differ').toEqual(before[0]);
  expect(after[1]).toEqual(before[1]);
  await expect(more).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect.poll(() => dueOf(page, 't_a')).toBe('2026-12-23');
});

// ---------- MD2: no date ----------

test('MD2. an empty or a six-digit year shows the error; Cancel, Esc and the same date write nothing', async ({ page }) => {
  await seedList(page, [item('t_a', 'Alpha', { due: '2026-12-24' })]);
  await openList(page);
  const before = await rawList(page);

  const dialog = await openMove(page, 'Alpha');
  const field = fieldOf(dialog);
  const alert = dialog.getByRole('alert');
  await field.fill('');
  await moveButton(dialog).click();
  await expect(alert).toHaveText(WORDS.moveDateNeeded);
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toBeFocused();
  await expect(dialog).toBeVisible();
  await field.fill('102026-12-25'); // a date input takes a year of six digits: it is not a date of this app
  await expect(alert).toHaveCount(0);
  await expect(field).not.toHaveAttribute('aria-invalid', 'true');
  await field.press('Enter');
  await expect(alert).toHaveText(WORDS.moveDateNeeded);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const second = await openMove(page, 'Alpha');
  await expect(fieldOf(second)).toHaveValue('2026-12-24');
  await fieldOf(second).fill('2026-12-30');
  await page.keyboard.press('Escape');
  await expect(second).toHaveCount(0);

  const third = await openMove(page, 'Alpha');
  await fieldOf(third).press('Enter'); // the date as it was
  await expect(third).toHaveCount(0);
  await storeIdle(page);
  await expect(page.locator('#toasts .toast')).toHaveCount(0);
  expect(await rawList(page)).toBe(before);
  expect(await taskWrites(page)).toEqual([]);
});

// ---------- MD3: where the entry is, and when it is refused ----------

test('MD3. enabled under a search, a filter and a sort; disabled with its reason for an inline, an id-less and a shared-id card; absent on Completed and Past', async ({ page }) => {
  const inline = item('t_i', 'Inline', { attachments: [{ name: 'in.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,QQ==' }] });
  const loose = item('x', 'Loose');
  delete loose.id;
  await seedList(page, [item('t_a', 'Alpha'), inline, loose, item('t_r', 'Twin one'), item('t_r', 'Twin two'), item('t_d', 'Finished', { completed: true, completedAt: 1757450100000 }),
    item('t_p', 'Retro', { kind: 'event', due: '2026-12-18', dueTime: '09:00', endTime: '10:00' })]);
  await fakes(page, { putFail: 'files' }); // the inline data stays inline
  // a scroll of the page closes an open menu, and its event can come late: in a viewport that holds the whole page nothing scrolls
  await page.setViewportSize({ width: page.viewportSize().width, height: 3000 });
  await openList(page);
  const before = await rawList(page);

  for (const [title, reason] of [['Inline', WORDS.moveInline], ['Loose', WORDS.moveNoId], ['Twin one', WORDS.moveRepeated], ['Twin two', WORDS.moveRepeated]]) {
    const menu = await openCardMenu(page, title);
    await expect(entryOf(menu), title).toHaveAttribute('aria-disabled', 'true');
    await expect(entryOf(menu), title).toHaveAttribute('title', reason);
    await entryOf(menu).click({ force: true });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.keyboard.press('Escape');
  }

  await completedSummary(page).click();
  await pastSummary(page).click();
  for (const title of ['Finished', 'Retro']) {
    const menu = await openCardMenu(page, title);
    await expect(menu.getByRole('menuitem', { name: 'Duplicate', exact: true })).toBeVisible();
    await expect(entryOf(menu), title).toHaveCount(0);
    await page.keyboard.press('Escape');
  }

  await page.getByRole('button', { name: 'More options', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Search tasks…/ }).click();
  await page.getByRole('searchbox', { name: 'Search tasks', exact: true }).fill('al');
  await page.getByRole('combobox', { name: 'Sort', exact: true }).selectOption('dueAsc');
  await page.getByRole('combobox', { name: 'Filter by type', exact: true }).selectOption('tasks');
  await expect.poll(() => cardTitles(page, 'active')).toEqual(['Alpha']);
  const menu = await openCardMenu(page, 'Alpha');
  await expect(menu.getByRole('menuitem', { name: 'Move to top', exact: true }), 'a move in the list is refused here').toHaveAttribute('aria-disabled', 'true');
  await expect(entryOf(menu)).not.toHaveAttribute('aria-disabled', 'true');
  await entryOf(menu).click();
  await expect(dialogFor(page, 'Alpha')).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await rawList(page)).toBe(before);
});

// ---------- MD4: another tab, a re-sort, Past ----------

test('MD4. another tab re-dates or deletes the item while the dialog is open: refused; the date left as it was writes and says nothing', async ({ page, context }) => {
  await seedList(page, [item('t_a', 'Alpha', { due: '2026-12-24' }), item('t_b', 'Bravo', { due: '2026-12-24' }), item('t_c', 'Charlie', { due: '2026-12-24' })]);
  await openList(page);
  const other = await openApp(context, async (p) => {
    await p.clock.setFixedTime(NOW);
    await p.goto(REAL_URL);
  });
  const redate = (id, due) => other.evaluate(async ([i, d]) => (await (await (await import('/src/main.js')).boot).store.updateItem(i, { due: d })).status, [id, due]);

  // re-dated: a new date is refused
  let dialog = await openMove(page, 'Alpha');
  expect(await redate('t_a', '2026-12-28')).toBe('written');
  await expect.poll(() => viewDue(page, 't_a')).toBe('2026-12-28');
  await fieldOf(dialog).fill('2026-12-30');
  await moveButton(dialog).click();
  await expect(toastOf(page)).toContainText(WORDS.dateChanged);
  expect(await dueOf(page, 't_a')).toBe('2026-12-28');

  // re-dated, the date left as the dialog opened: nothing is written, nothing said
  dialog = await openMove(page, 'Bravo');
  expect(await redate('t_b', '2026-12-29')).toBe('written');
  await expect.poll(() => viewDue(page, 't_b')).toBe('2026-12-29');
  await expect(toastOf(page)).toBeVisible();
  await page.evaluate(() => { document.querySelectorAll('.toast').forEach((t) => t.remove()); });
  await fieldOf(dialog).press('Enter');
  await expect(dialog).toHaveCount(0);
  await storeIdle(page);
  await expect(page.locator('.toast')).toHaveCount(0);
  expect(await dueOf(page, 't_b')).toBe('2026-12-29');

  // deleted: said so
  dialog = await openMove(page, 'Charlie');
  expect(await other.evaluate(async () => (await (await (await import('/src/main.js')).boot).store.deleteItems(['t_c'])).status)).toBe('written');
  await expect.poll(() => viewDue(page, 't_c')).toBeNull();
  await fieldOf(dialog).fill('2026-12-30');
  await moveButton(dialog).click();
  await expect(toastOf(page)).toContainText(WORDS.missing);
  expect((await storedList(page)).map((t) => t.id)).toEqual(['t_a', 't_b']);
  await expect(page.locator('#list')).toBeFocused();
});

test('MD4b. under Due date order the card moves and ⋯ keeps the focus; an event moved to a past day goes to Past and the focus is on the next Active card\'s ⋯, else #list', async ({ page }) => {
  await seedList(page, [item('t_a', 'Alpha', { due: '2026-12-24' }), item('t_b', 'Bravo', { due: '2026-12-26' }), item('t_c', 'Charlie', { due: '2026-12-28' })],
    { local: { 'mp.settings': { sort: 'dueAsc' } } });
  await openList(page);
  await expect.poll(() => cardTitles(page, 'active')).toEqual(['Alpha', 'Bravo', 'Charlie']);
  const dialog = await openMove(page, 'Charlie');
  await fieldOf(dialog).fill('2026-12-25');
  await fieldOf(dialog).press('Enter');
  await expect.poll(() => cardTitles(page, 'active')).toEqual(['Alpha', 'Charlie', 'Bravo']);
  await expect(moreOf(page, 'Charlie')).toBeFocused();

  await seedList(page, [standup('t_s', 'Standup'), standup('t_l', 'Lunch')]);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const first = await openMove(page, 'Standup');
  await fieldOf(first).fill('2026-12-21');
  await fieldOf(first).press('Enter');
  await expect.poll(() => cardTitles(page, 'past')).toEqual(['Standup']);
  await expect(moreOf(page, 'Lunch')).toBeFocused();
  const second = await openMove(page, 'Lunch');
  await fieldOf(second).fill('2026-12-21');
  await fieldOf(second).press('Enter');
  await expect.poll(() => cardTitles(page, 'active')).toEqual([]);
  await expect(page.locator('#list')).toBeFocused();
});

// ---------- MD5: a long title in the heading ----------

/** The boxes of the open dialog, its ✕ Close and its date field, and how far the dialog and its heading overflow sideways. */
const dialogBoxes = (dialog) => dialog.evaluate((el) => {
  const box = (n) => {
    const r = n.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width };
  };
  const heading = el.querySelector('h2');
  return {
    dialog: box(el), close: box(el.querySelector('[aria-label="Close"]')), field: box(el.querySelector('input[type="date"]')),
    overDialog: el.scrollWidth - el.clientWidth, overHeading: heading.scrollWidth - heading.clientWidth, overPage: document.documentElement.scrollWidth - innerWidth,
  };
});

test('MD5. at 320 px a long title, unbroken or spaced, keeps ✕ Close and the date field inside the dialog', async ({ page }) => {
  const titles = ['Short', 'Supercalifragilisticexpialidocious'.repeat(4), Array.from({ length: 80 }, (_, i) => `word${i}`).join(' ')];
  await seedList(page, titles.map((title, i) => item(`t_${i}`, title)));
  await page.setViewportSize({ width: 320, height: 568 });
  await openList(page);
  let closeWidth = 0;
  for (const title of titles) {
    const more = moreOf(page, title);
    await more.focus();
    // the focus may scroll the page, and a late scroll event closes an open menu: two frames let it pass first
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await page.keyboard.press('Enter');
    await entryOf(page.getByRole('menu')).press('Enter');
    const dialog = dialogFor(page, title); // the heading's name stays the whole title
    await expect(dialog).toBeVisible();
    await expect(fieldOf(dialog)).toBeFocused();
    const b = await dialogBoxes(dialog);
    const label = title.slice(0, 20);
    if (title === 'Short') closeWidth = b.close.width;
    expect(b.close.width, `${label}: ✕ is not squeezed`).toBeCloseTo(closeWidth, 0);
    for (const part of ['close', 'field']) {
      expect(b[part].left, `${label}: ${part} left`).toBeGreaterThanOrEqual(b.dialog.left);
      expect(b[part].top, `${label}: ${part} top`).toBeGreaterThanOrEqual(b.dialog.top);
      expect(b[part].right, `${label}: ${part} right`).toBeLessThanOrEqual(b.dialog.right);
      expect(b[part].bottom, `${label}: ${part} bottom`).toBeLessThanOrEqual(b.dialog.bottom);
    }
    expect([b.overDialog, b.overHeading], `${label}: nothing overflows sideways`).toEqual([0, 0]);
    expect(b.overPage, `${label}: the page is no wider than the window`).toBeLessThanOrEqual(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  }
});
