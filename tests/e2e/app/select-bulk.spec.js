// The bulk bar's four actions (v1.4.3, the brief's items 1 to 3 and 11, tests BK1 to BK8): ✓ Complete, Move ▾, ● Set color ▾ and Delete, each ONE store write with ONE Undo toast
// that counts what it skipped; the classes of a result (skipped files, events left alone, not active, already that, shared, deleted in another tab); the Undo guard (a second click
// on a bar button that just went disabled never ends the Undo before it); Delete asks first (Keep has the focus); the bar and the toast at 390 and 320 px and at 150% font size.
//
// Real mode at `REAL_URL`, lists built with `seedList` (the mixed list of `support.js`: Alpha, Xray ✓, Bravo, Team standup (an event), Charlie (Blue), Yankee ✓, Delta; BK4 builds
// its own from the shared-files fixture's items; BK5 is the inline seed: one `legacy()` item kept inline by `fakes(page, { putFail: 'files' })` and four plain tasks), the Storage
// spy on, the clock fixed at Sat 2026-12-19 10:00 (so every stamp is `NOW_MS`), no WebGL. The words come from `WORDS` (pure, imported instead of copied). The tests here write, and
// none is @smoke: Playwright's WebKit stores open read-only (no Blob in IndexedDB) and never settles a click on 14 or more cards, so only the Chromium projects run this file.
//
// A toast lasts 6 s and `mouseenter` pauses it: a test that clicks Undo late holds the toast first (`holdToast`).
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   BK1  an event completed (the store's `events` class off); the `already completed` clause dropped (BK1 and BK3); the Undo guard dropped (a forced click on the disabled
//        button replaces the Undo)
//   BK2  the selection moved to the top in click order; Move's sort rule dropped from `bulkReasons` (BK2c)
//   BK3  (v1.4.4) the bar's menu listing the swatches only
//   BK4  the question dropped (Delete at the click); the Undo guard dropped (the second Delete ends the Undo); a freed file queued with `notBefore: now`
//   BK5  the `skipped: files not in storage yet` clause not counted
//   BK7  a fixed 96 px lift of the toast; no `scroll-padding-bottom`; no footer room; `--bulk-room` never set
//   BK8  the selection cleared after a failed write

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readFiles, readLocal } from '../../helpers/seed.js';
import { spyLog } from '../classic/store-support.js';
import { legacy, setFake } from '../classic/inline-support.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { TILE_WORDS } from '../../../src/ui/tile-model.js';
import {
  bar, bulk, bulkDeleteDialog, bulkToast, cardOfApp, cardTitles, completedSummary, completingLog, confirmBulkDelete, fixtureItems, holdToast, mixedList, noWebGL, openSelectList, plainItem,
  selectBoxOf, selectCard, selectMode, selectedTitles, storedList, storeIdle, watchCompleting,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NOW_MS = new Date(2026, 11, 19, 10, 0, 0).getTime();
const DAY_MS = 86_400_000;

const rawList = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];
const taskWrites = async (page) => (await spyLog(page)).filter((w) => w.key === 'hw.tasks' || w.key === 'hw.tasksSeal');
const titlesAre = (page, section, expected) => expect.poll(() => cardTitles(page, section), { message: `the ${section} cards` }).toEqual(expected);
const selectedAre = (page, expected) => expect.poll(() => selectedTitles(page), { message: 'the selected cards' }).toEqual(expected);
const undoButton = (page) => page.locator('.toast').getByRole('button', { name: 'Undo', exact: true });
const toastIs = (page, text) => expect(bulkToast(page)).toHaveText(`${text}Undo`);
const moreButton = (page) => page.getByRole('button', { name: 'More options', exact: true });
const closeBar = (page) => page.getByRole('button', { name: 'Close', exact: true });
/** The stored item with this id. */
const stored = async (page, id) => (await storedList(page)).find((t) => t !== null && typeof t === 'object' && t.id === id);
const storedIds = async (page) => (await storedList(page)).map((t) => (t !== null && typeof t === 'object' ? (t.id ?? null) : null));
/** An item without the stamp an Undo leaves (`updatedAt`) and without `completedAt` (checked on its own): two items that are otherwise the same are equal. */
const bare = (t) => {
  const { updatedAt, completedAt, ...rest } = t;
  return rest;
};
/** The JSON of every entry, sorted: two lists with the same entries in another order are equal (a move stamps nothing and loses nothing). */
const entriesOf = (raw) => JSON.parse(raw).map((t) => JSON.stringify(t)).sort();

test('BK1. Complete: 2 completed, 1 event left alone, 1 already completed; the note shows first; the event is untouched; no card is held; Undo by the button, by Ctrl+Z; a double-click writes once and keeps the Undo', async ({ page }) => {
  await watchCompleting(page);
  await openSelectList(page, mixedList());
  const seededRaw = await rawList(page);
  const seeded = JSON.parse(seededRaw);
  const b = bar(page);
  await expect(page.locator('#progress-text')).toHaveText('2 / 6 done');

  await selectMode(page, true);
  await completedSummary(page).click();
  for (const title of ['Alpha', 'Xray', 'Team standup', 'Charlie']) await selectCard(page, title);
  await expect(b.count).toHaveText(WORDS.selectedCount(4));
  // the note is there before the click, and Complete is described by it
  await expect(b.note).toBeVisible();
  await expect(b.note).toHaveText(WORDS.bulkEventsNote);
  await expect(b.complete).toHaveAttribute('aria-describedby', 'bulk-note');
  await expect(b.complete).not.toHaveAttribute('aria-disabled', 'true');

  await bulk(page, 'complete');
  await toastIs(page, '2 completed, 1 event left alone, 1 already completed');
  await holdToast(page);
  await titlesAre(page, 'active', ['Bravo', 'Team standup', 'Delta']);
  await expect.poll(async () => (await cardTitles(page, 'completed')).sort(), { message: 'the completed cards' }).toEqual(['Alpha', 'Charlie', 'Xray', 'Yankee']);
  await expect(page.locator('#progress-text')).toHaveText('4 / 6 done');
  expect(await completingLog(page), 'a bulk Complete is not held: no card ever had the completing class').toEqual([]);
  await expect(b.count).toHaveText(WORDS.selectedCount(0)); // Complete clears the selection
  // what was written: Alpha and Charlie completed and stamped (the one lock `now`); Xray (already) and the event (left alone) are byte for byte
  const after = await storedList(page);
  const at = (id) => after.find((t) => t.id === id);
  expect(at('t_a')).toMatchObject({ completed: true, completedAt: NOW_MS, updatedAt: NOW_MS });
  expect(at('t_c')).toMatchObject({ completed: true, completedAt: NOW_MS, updatedAt: NOW_MS });
  for (const id of ['t_x', 't_ev', 't_b', 't_y', 't_d']) expect(at(id), id).toEqual(seeded.find((t) => t.id === id));
  expect(after.map((t) => t.id), 'nothing moved').toEqual(seeded.map((t) => t.id));

  // Undo by its button: both back, stamped, and everything else the seed
  await undoButton(page).click();
  await expect(bulkToast(page)).toHaveCount(0);
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Team standup', 'Charlie', 'Delta']);
  const undone = await storedList(page);
  expect(undone.map(bare)).toEqual(seeded.map(bare));
  for (const id of ['t_a', 't_c']) {
    expect(undone.find((t) => t.id === id).completed).toBe(false);
    expect(undone.find((t) => t.id === id).completedAt ?? null).toBeNull();
    expect(undone.find((t) => t.id === id).updatedAt).toBe(NOW_MS);
  }
  expect(undone.find((t) => t.id === 't_ev')).toEqual(seeded.find((t) => t.id === 't_ev'));

  // Ctrl+Z runs the same Undo (the selection was cleared: select again)
  await selectCard(page, 'Alpha');
  await selectCard(page, 'Charlie');
  await bulk(page, 'complete');
  await toastIs(page, '2 completed');
  await expect.poll(async () => (await cardTitles(page, 'completed')).sort(), { message: 'the completed cards' }).toEqual(['Alpha', 'Charlie', 'Xray', 'Yankee']);
  await page.keyboard.press('ControlOrMeta+z');
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Team standup', 'Charlie', 'Delta']);
  expect((await storedList(page)).map(bare)).toEqual(seeded.map(bare));

  // a double-click on ✓ Complete writes once, and the Undo is still offered: the second click lands on a button that went disabled (no reason toast)
  await storeIdle(page);
  const before = (await taskWrites(page)).length;
  await selectCard(page, 'Alpha');
  await selectCard(page, 'Charlie');
  await b.complete.dblclick();
  await toastIs(page, '2 completed');
  await storeIdle(page);
  expect((await taskWrites(page)).length - before, 'one seal and one list write').toBe(2);
  await expect(b.complete).toHaveAttribute('aria-disabled', 'true');
  await holdToast(page);
  await expect(bulkToast(page), 'the second click did not replace the message').toHaveText('2 completedUndo');
  // and a click on the disabled button now (the double-click's second click may have come before or after the write) answers with nothing while the Undo is open
  await bulk(page, 'complete', null, { force: true });
  await expect(bulkToast(page), 'the reason does not replace the Undo').toHaveText('2 completedUndo');
  await undoButton(page).click();
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Team standup', 'Charlie', 'Delta']);
});

test('BK2. Move ▾ To top and To bottom of Active: the selection in its list order, nothing stamped, Undo byte for byte, "Already at the top." offers none, completed items are counted as not active', async ({ page }) => {
  await openSelectList(page, mixedList());
  const seededRaw = await rawList(page);
  const b = bar(page);
  await selectMode(page, true);
  await selectCard(page, 'Delta'); // click order is the reverse of list order: the result must not follow it
  await selectCard(page, 'Bravo');

  await bulk(page, 'move', 'top');
  await toastIs(page, '2 moved to the top');
  await holdToast(page);
  await expect.poll(() => storedIds(page)).toEqual(['t_b', 't_d', 't_a', 't_x', 't_ev', 't_c', 't_y']);
  expect(entriesOf(await rawList(page)), 'nothing stamped, nothing lost').toEqual(entriesOf(seededRaw));
  await titlesAre(page, 'active', ['Bravo', 'Delta', 'Alpha', 'Team standup', 'Charlie']);
  await expect(b.count, 'Move keeps the selection').toHaveText(WORDS.selectedCount(2));
  await undoButton(page).click();
  await expect.poll(() => rawList(page)).toBe(seededRaw);

  await bulk(page, 'move', 'bottom');
  await toastIs(page, '2 moved to the bottom');
  await holdToast(page);
  await expect.poll(() => storedIds(page)).toEqual(['t_a', 't_x', 't_ev', 't_c', 't_y', 't_b', 't_d']);
  expect(entriesOf(await rawList(page))).toEqual(entriesOf(seededRaw));
  await undoButton(page).click();
  await expect.poll(() => rawList(page)).toBe(seededRaw);

  // to the top, then again: nothing moves, the message says so and offers no Undo
  await bulk(page, 'move', 'top');
  await toastIs(page, '2 moved to the top');
  await expect.poll(() => storedIds(page)).toEqual(['t_b', 't_d', 't_a', 't_x', 't_ev', 't_c', 't_y']);
  await storeIdle(page);
  const writes = (await taskWrites(page)).length;
  const moved = await rawList(page);
  await bulk(page, 'move', 'top');
  await expect(bulkToast(page)).toHaveText(WORDS.atTop);
  await expect(undoButton(page)).toHaveCount(0);
  await storeIdle(page);
  expect((await taskWrites(page)).length, 'no write').toBe(writes);
  expect(await rawList(page)).toBe(moved);
});

test('BK2b. a completed item in the selection is counted as not active and stays where it is', async ({ page }) => {
  await openSelectList(page, mixedList());
  await selectMode(page, true);
  await completedSummary(page).click();
  for (const title of ['Bravo', 'Delta', 'Xray']) await selectCard(page, title);
  await bulk(page, 'move', 'top');
  await toastIs(page, '2 moved to the top, 1 not active');
  await holdToast(page);
  await expect.poll(() => storedIds(page)).toEqual(['t_b', 't_d', 't_a', 't_x', 't_ev', 't_c', 't_y']);
  await undoButton(page).click(); // (an Undo toast that is open keeps a refused click quiet: close it first)
  await expect(bulkToast(page)).toHaveCount(0);
  // only completed items selected: Move says why it can't work
  await selectMode(page, false, { via: 'cancel' });
  await selectMode(page, true);
  await selectCard(page, 'Xray');
  await selectCard(page, 'Yankee');
  await expect(bar(page).move).toHaveAttribute('aria-disabled', 'true');
  await expect(bar(page).move).toHaveAttribute('title', WORDS.bulkNoneActive);
  await expect(bar(page).move).toHaveAccessibleDescription(WORDS.bulkNoneActive);
  const raw = await rawList(page);
  await bulk(page, 'move', null, { force: true });
  await expect(bulkToast(page).locator('.toast-text')).toHaveText(WORDS.bulkNoneActive); // Changes on purpose in v1.9.0: Report this
  await expect(page.getByRole('menu')).toHaveCount(0);
  expect(await rawList(page)).toBe(raw);
});

test('BK2c. Move ▾ refuses under a search, a type filter and a sort, with their reasons, and writes nothing; closing the bar works again', async ({ page }) => {
  await openSelectList(page, mixedList());
  const seededRaw = await rawList(page);
  await storeIdle(page);
  const writes = (await taskWrites(page)).length;
  const b = bar(page);
  await selectMode(page, true);
  await selectCard(page, 'Bravo');
  await selectCard(page, 'Delta');
  await expect(b.move).not.toHaveAttribute('aria-disabled', 'true');

  const open = async (item) => {
    // ⋯ is at the top of the page: scroll there first and let the scroll events be delivered (a late one from Playwright's own scroll-to-click would close the menu just opened)
    await page.evaluate(() => new Promise((resolve) => {
      window.scrollTo(0, 0);
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    }));
    await moreButton(page).click();
    await page.getByRole('menuitem', { name: item }).click();
  };
  // a search that still shows both
  await open(/^Search tasks…/);
  await page.getByRole('searchbox', { name: 'Search tasks', exact: true }).fill('ta');
  await titlesAre(page, 'active', ['Team standup', 'Delta']);
  await selectedAre(page, ['Delta']); // Bravo has no "ta" in it: dropped
  await expect(b.move).toHaveAttribute('aria-disabled', 'true');
  await expect(b.move).toHaveAttribute('title', WORDS.moveSearch);
  await bulk(page, 'move', null, { force: true });
  await expect(bulkToast(page).locator('.toast-text')).toHaveText(WORDS.moveSearch); // Changes on purpose in v1.9.0: Report this
  await closeBar(page).click();
  await expect(b.move).not.toHaveAttribute('aria-disabled', 'true');

  // the type filter
  await selectCard(page, 'Bravo');
  await open(/^Filter…/);
  await page.getByRole('combobox', { name: 'Filter by type', exact: true }).selectOption('tasks');
  await expect(b.move).toHaveAttribute('aria-disabled', 'true');
  await expect(b.move).toHaveAttribute('title', WORDS.moveFilter);
  await bulk(page, 'move', null, { force: true });
  await expect(bulkToast(page).locator('.toast-text')).toHaveText(WORDS.moveFilter); // Changes on purpose in v1.9.0: Report this
  await closeBar(page).click();
  await expect(b.move).not.toHaveAttribute('aria-disabled', 'true');

  // a sort
  await open(/^Sort…/);
  await page.getByRole('combobox', { name: 'Sort', exact: true }).selectOption('title');
  await expect(b.move).toHaveAttribute('aria-disabled', 'true');
  await expect(b.move).toHaveAttribute('title', WORDS.moveSort);
  await bulk(page, 'move', null, { force: true });
  await expect(bulkToast(page).locator('.toast-text')).toHaveText(WORDS.moveSort); // Changes on purpose in v1.9.0: Report this
  await closeBar(page).click();
  await expect(b.move).not.toHaveAttribute('aria-disabled', 'true');

  await storeIdle(page);
  expect(await taskWrites(page), 'the refusals wrote nothing').toHaveLength(writes);
  expect(await rawList(page)).toBe(seededRaw);
});

test('BK3. Set color gives every selected item, an event too, the swatch\'s value: Charlie already has Blue; the cards are painted; the selection stays; Undo puts an absent color back as absent', async ({ page }) => {
  // Delta has no color key at all
  const list = mixedList().map((t) => (t.id === 't_d' ? (({ color, ...rest }) => rest)(t) : t));
  // Changes on purpose in v1.4.4: the saved colors follow the six swatches in the bar's menu; one that is a swatch in another spelling is not listed twice
  await openSelectList(page, list, { local: { 'mp.tiles': { colors: ['#60A5FA', '#123456'], icons: [] } } });
  const seeded = JSON.parse(await rawList(page));
  expect(Object.hasOwn(seeded.find((t) => t.id === 't_d'), 'color'), 'the seed has no color for Delta').toBe(false);
  const b = bar(page);
  await selectMode(page, true);
  for (const title of ['Bravo', 'Team standup', 'Charlie', 'Delta']) await selectCard(page, title);

  await b.color.click();
  const listed = ['Purple', 'Mint', 'Blue', 'Amber', 'Pink', 'Red', TILE_WORDS.menuColor('#123456')];
  await expect(page.getByRole('menuitemradio')).toHaveCount(listed.length);
  for (const [i, name] of listed.entries()) await expect(page.getByRole('menuitemradio').nth(i)).toHaveAccessibleName(name);
  await page.getByRole('menuitemradio', { name: 'Blue', exact: true }).click();
  await toastIs(page, 'Color set for 3 items, 1 already that color');
  await holdToast(page);
  await expect(b.count, 'Set color keeps the selection').toHaveText(WORDS.selectedCount(4));
  const after = await storedList(page);
  for (const id of ['t_b', 't_ev', 't_d']) expect(after.find((t) => t.id === id), id).toMatchObject({ color: '#60a5fa', updatedAt: NOW_MS });
  expect(after.find((t) => t.id === 't_ev').kind, 'the event is still an event').toBe('event');
  expect(after.find((t) => t.id === 't_b').completed, 'a color is not a completion').toBe(false);
  expect(Object.hasOwn(after.find((t) => t.id === 't_b'), 'completedAt')).toBe(false);
  expect(after.find((t) => t.id === 't_c'), 'already Blue: not written').toEqual(seeded.find((t) => t.id === 't_c'));
  for (const id of ['t_a', 't_x', 't_y']) expect(after.find((t) => t.id === id), id).toEqual(seeded.find((t) => t.id === id));
  for (const title of ['Bravo', 'Team standup', 'Charlie', 'Delta']) {
    await expect.poll(() => cardOfApp(page, title).first().evaluate((el) => el.style.getPropertyValue('--c')), { message: `${title} is painted` }).toBe('#60a5fa');
  }
  await expect(cardOfApp(page, 'Alpha').first()).not.toHaveCSS('--c', '#60a5fa');

  await undoButton(page).click();
  await expect(bulkToast(page)).toHaveCount(0);
  await expect.poll(async () => (await storedList(page)).map(bare), { message: 'the Undo restored the list' }).toEqual(seeded.map(bare));
  const back = await storedList(page);
  expect(Object.hasOwn(back.find((t) => t.id === 't_d'), 'color'), 'the absent color is removed again').toBe(false);
  await expect.poll(() => cardOfApp(page, 'Delta').first().evaluate((el) => el.style.getPropertyValue('--c'))).toBe('');
  await expect(b.count).toHaveText(WORDS.selectedCount(4));
});

test('BK4. Delete asks first (Keep has the focus; Keep writes nothing), then deletes with one Undo; the freed files are queued for 24 hours, never one an unselected task shares; a second click on the disabled Delete leaves the Undo alone', async ({ page }) => {
  // the shared-files fixture's three items (an icon and an attachment each shares, and one file of its own), and a fourth that keeps `f_sharedatt` in use
  const fx = fixtureItems('v1-classic-shared-files');
  const keeper = plainItem('t_keeper', 'Keeper', { attachments: [{ id: 'f_sharedatt', name: 'shared.txt', type: 'text/plain' }] });
  await openSelectList(page, [...fx.list, keeper], { files: fx.files });
  const seededRaw = await rawList(page);
  const titles = fx.list.map((t) => t.title);
  const b = bar(page);
  await selectMode(page, true);
  for (const title of titles) await selectCard(page, title);
  await expect(b.count).toHaveText(WORDS.selectedCount(3));

  // the question: Keep has the focus, Keep closes it and writes nothing, the selection stays
  await bulk(page, 'delete');
  const ask = bulkDeleteDialog(page, 3);
  await expect(ask).toBeVisible();
  await expect(ask).toContainText(WORDS.bulkDeleteText(0));
  await expect(ask.getByRole('button', { name: WORDS.bulkDeleteCancel, exact: true })).toBeFocused();
  await confirmBulkDelete(page, 3, { keep: true });
  await storeIdle(page);
  expect(await rawList(page)).toBe(seededRaw);
  expect(await taskWrites(page)).toEqual([]);
  await expect(b.count).toHaveText(WORDS.selectedCount(3));
  await expect(bulkToast(page)).toHaveCount(0);

  // Delete
  await bulk(page, 'delete');
  await confirmBulkDelete(page, 3);
  await toastIs(page, '3 deleted');
  await holdToast(page);
  await titlesAre(page, 'active', ['Keeper']);
  expect(await storedIds(page)).toEqual(['t_keeper']);
  await expect(b.count, 'Delete clears the selection').toHaveText(WORDS.selectedCount(0));
  // the records are kept: queued for 24 hours, except the one `Keeper` still uses
  const ids = (await readFiles(page)).map((f) => f.id);
  expect(ids).toEqual(expect.arrayContaining(['f_solo0001', 'f_sharedatt', 'f_sharedico']));
  const queue = JSON.parse((await readLocal(page, ['mp.pendingDeletes']))['mp.pendingDeletes']);
  expect(queue.map((q) => q.id).sort()).toEqual(['f_sharedico', 'f_solo0001']);
  for (const q of queue) expect(q.notBefore).toBeGreaterThanOrEqual(NOW_MS + DAY_MS);

  // Delete again: the button went disabled, the click answers with nothing while the Undo is open and the message stays
  await expect(b.remove).toHaveAttribute('aria-disabled', 'true');
  await expect(b.remove).toHaveAttribute('title', WORDS.selectFirst);
  await bulk(page, 'delete', null, { force: true });
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(bulkToast(page)).toHaveText('3 deletedUndo');
  await undoButton(page).click();
  await titlesAre(page, 'active', [...titles, 'Keeper']);
  expect(await rawList(page), 'the list is byte for byte the seed').toBe(seededRaw);
});

test('BK5. the inline seed: each action skips the item whose files are not in storage yet, says so, and leaves it byte for byte; Delete names it in the question and only that card selected disables Delete', async ({ page }) => {
  const inline = legacy('t_inl', 'Inline card', { atts: [{ name: 'kept.txt', text: 'inline body' }] });
  const list = [plainItem('t_p1', 'Plain one'), plainItem('t_p2', 'Plain two'), inline, plainItem('t_p3', 'Plain three'), plainItem('t_p4', 'Plain four')];
  await openSelectList(page, list, { config: { putFail: 'files' } });
  await expect(cardOfApp(page, 'Inline card').first().locator('.inline-mark')).toHaveText(WORDS.notStored);
  const seededRaw = await rawList(page);
  const inlineJson = JSON.stringify(await stored(page, 't_inl'));
  const b = bar(page);
  const all = ['Plain one', 'Plain two', 'Inline card', 'Plain three', 'Plain four'];
  const pick = async () => {
    for (const title of all) if (!(await selectBoxOf(page, title).isChecked())) await selectCard(page, title);
    await expect(b.count).toHaveText(WORDS.selectedCount(5));
  };
  const inlineIntact = async () => {
    expect(JSON.stringify(await stored(page, 't_inl')), 'the inline item is byte for byte').toBe(inlineJson);
    expect(Object.hasOwn(await stored(page, 't_inl'), 'iconId')).toBe(false);
    await expect(cardOfApp(page, 'Inline card').first().locator('.inline-mark')).toHaveText(WORDS.notStored);
  };
  await selectMode(page, true);
  await pick();

  await bulk(page, 'color', 'Blue');
  await toastIs(page, 'Color set for 4 items, 1 skipped: files not in storage yet');
  await holdToast(page);
  await inlineIntact();
  await expect(b.count, 'Set color keeps the selection, the skipped card included').toHaveText(WORDS.selectedCount(5));
  await undoButton(page).click();
  await expect(bulkToast(page)).toHaveCount(0);

  await bulk(page, 'move', 'top');
  await toastIs(page, '4 moved to the top, 1 skipped: files not in storage yet');
  await holdToast(page);
  await expect.poll(() => storedIds(page)).toEqual(['t_p1', 't_p2', 't_p3', 't_p4', 't_inl']);
  await inlineIntact();
  await undoButton(page).click();
  // (the Set color before it was undone too, which stamped the four plain items: the list is the seed but for `updatedAt`)
  await expect.poll(async () => (await storedList(page)).map(bare)).toEqual(JSON.parse(seededRaw).map(bare));
  expect((await storedList(page)).map((t) => t.id)).toEqual(['t_p1', 't_p2', 't_inl', 't_p3', 't_p4']);

  await bulk(page, 'complete');
  await toastIs(page, '4 completed, 1 skipped: files not in storage yet');
  await holdToast(page);
  await titlesAre(page, 'active', ['Inline card']);
  await inlineIntact();
  await undoButton(page).click();
  await titlesAre(page, 'active', all);
  await pick();

  // Delete: the question counts the 4 that can go and names the 1 that stays; the inline item is never removed
  await bulk(page, 'delete');
  await expect(bulkDeleteDialog(page, 4)).toBeVisible();
  await expect(bulkDeleteDialog(page, 4)).toContainText(WORDS.bulkDeleteText(1));
  await confirmBulkDelete(page, 4);
  await toastIs(page, '4 deleted, 1 skipped: files not in storage yet');
  await holdToast(page);
  await titlesAre(page, 'active', ['Inline card']);
  expect(await storedIds(page)).toEqual(['t_inl']);
  await inlineIntact();
  await undoButton(page).click();
  await titlesAre(page, 'active', all);
  expect(await storedIds(page)).toEqual(['t_p1', 't_p2', 't_inl', 't_p3', 't_p4']);

  // only the inline card selected: Delete is disabled with its reason (the others are not)
  await selectMode(page, false, { via: 'cancel' });
  await selectMode(page, true);
  await selectCard(page, 'Inline card');
  await expect(b.remove).toHaveAttribute('aria-disabled', 'true');
  await expect(b.remove).toHaveAttribute('title', WORDS.bulkOnlyInline);
  await expect(b.remove).toHaveAccessibleDescription(WORDS.bulkOnlyInline);
  await expect(b.color).not.toHaveAttribute('aria-disabled', 'true');
  await bulk(page, 'delete', null, { force: true });
  await expect(bulkToast(page).locator('.toast-text')).toHaveText(WORDS.bulkOnlyInline); // Changes on purpose in v1.9.0: Report this
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await inlineIntact();
});

test('BK6. an empty selection disables the four actions with "Select at least one item first."; only events selected disables Complete with its reason; a click on a disabled button answers with the reason and writes nothing', async ({ page }) => {
  await openSelectList(page, mixedList());
  const seededRaw = await rawList(page);
  await storeIdle(page);
  const writes = (await taskWrites(page)).length;
  const b = bar(page);
  await selectMode(page, true);
  for (const button of [b.complete, b.move, b.color, b.remove]) {
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    await expect(button).toHaveAttribute('title', WORDS.selectFirst);
    await expect(button).toHaveAccessibleDescription(WORDS.selectFirst);
  }
  await bulk(page, 'complete', null, { force: true });
  await expect(bulkToast(page).locator('.toast-text')).toHaveText(WORDS.selectFirst); // Changes on purpose in v1.9.0: Report this
  await expect(bulkToast(page)).toHaveClass(/toast-error/);
  await bulk(page, 'delete', null, { force: true });
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await bulk(page, 'color', null, { force: true });
  await expect(page.getByRole('menu')).toHaveCount(0);

  // only the event: Complete leaves events alone, so it refuses; the other three work
  await selectCard(page, 'Team standup');
  await expect(b.complete).toHaveAttribute('aria-disabled', 'true');
  await expect(b.complete).toHaveAttribute('title', WORDS.bulkOnlyEvents);
  await expect(b.complete).toHaveAccessibleDescription(WORDS.bulkOnlyEvents);
  for (const button of [b.move, b.color, b.remove]) await expect(button).not.toHaveAttribute('aria-disabled', 'true');
  await expect(b.note, 'the note is for a mix of tasks and events').toBeHidden();
  await bulk(page, 'complete', null, { force: true });
  await expect(bulkToast(page).locator('.toast-text')).toHaveText(WORDS.bulkOnlyEvents); // Changes on purpose in v1.9.0: Report this
  await storeIdle(page);
  expect((await taskWrites(page)).length).toBe(writes);
  expect(await rawList(page)).toBe(seededRaw);
});

for (const [width, height, scale] of [[390, 844, null], [320, 700, null], [390, 844, '150%']]) {
  test(`BK7. at ${width} px${scale === null ? '' : ` and ${scale} font size`} the toast is above the bar and its Undo is reachable, the last card scrolls clear of the bar, and Tab to a box keeps it above the bar`, async ({ page }) => {
    const fillers = Array.from({ length: 24 }, (_, i) => plainItem(`t_f${i}`, `Filler ${String(i).padStart(2, '0')}`));
    await page.setViewportSize({ width, height });
    await openSelectList(page, [...mixedList(), ...fillers]);
    if (scale !== null) await page.evaluate((size) => { document.documentElement.style.fontSize = size; }, scale);
    const b = bar(page);
    await selectMode(page, true);
    // tasks and an event selected: the bar has its note, the tallest it gets at this width
    await selectCard(page, 'Alpha');
    await selectCard(page, 'Team standup');
    await expect(b.note).toBeVisible();
    await bulk(page, 'color', 'Blue');
    await expect(bulkToast(page)).toContainText('Color set for 2 items');
    const undo = undoButton(page);
    await expect(undo).toBeVisible();
    // the toast's box is above the bar's box, and the Undo is what a tap at its centre reaches
    const geometry = await page.evaluate(() => {
      const rect = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; };
      const toast = document.querySelector('.toast');
      const barEl = document.querySelector('#bulk-bar');
      const u = [...toast.querySelectorAll('button')].find((x) => x.textContent === 'Undo');
      const ur = u.getBoundingClientRect();
      const hit = document.elementFromPoint(ur.left + ur.width / 2, ur.top + ur.height / 2);
      return { toast: rect(toast), bar: rect(barEl), hitIsUndo: hit === u || u.contains(hit), room: getComputedStyle(document.documentElement).getPropertyValue('--bulk-room'), width: document.documentElement.clientWidth, scrollW: document.documentElement.scrollWidth };
    });
    expect(geometry.toast.bottom, 'the toast ends above the bar').toBeLessThanOrEqual(geometry.bar.top);
    expect(geometry.hitIsUndo, 'Undo is hit-testable at its centre').toBe(true);
    expect(geometry.room, 'the bar set its room').toMatch(/^\d+px$/);
    expect(geometry.scrollW, 'the page does not scroll sideways').toBeLessThanOrEqual(geometry.width);
    await holdToast(page);
    await undo.click();
    await expect(bulkToast(page)).toHaveCount(0);

    // the last card, and the footer under it, scroll fully above the bar
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const last = cardOfApp(page, 'Filler 23').first();
    const footerLine = page.locator('.app-footer > span').last();
    await expect.poll(async () => {
      const [card, foot, barBox] = await Promise.all([last.boundingBox(), footerLine.boundingBox(), b.root.boundingBox()]);
      return card.y + card.height <= barBox.y && foot.y + foot.height <= barBox.y;
    }, { message: 'the last card and the footer end above the bar' }).toBe(true);

    // Tab walks box to box from the top: each focused box ends above the bar (scroll-padding-bottom)
    await page.evaluate(() => window.scrollTo(0, 0));
    await selectBoxOf(page, 'Alpha').focus();
    for (let i = 0; i < 16; i += 1) {
      await page.keyboard.press('Tab');
      const clear = await page.evaluate(() => {
        const el = document.activeElement;
        const r = el.getBoundingClientRect();
        return { isBox: el.matches('.selbox input'), bottom: r.bottom, barTop: document.querySelector('#bulk-bar').getBoundingClientRect().top };
      });
      expect(clear.isBox, `Tab ${i + 1} is on a box`).toBe(true);
      expect(clear.bottom, `Tab ${i + 1}: the focused box ends above the bar`).toBeLessThanOrEqual(clear.barTop);
    }
  });
}

test('BK8. a write that fails (storage full) says so, writes nothing, keeps the selection and offers no Undo, for each action; the next try works', async ({ page }) => {
  // every failure toast has the same text, so the test counts the toasts it has seen: the n-th action's answer is the n-th toast, never the one before it
  await page.addInitScript(() => {
    window.__toastsSeen = 0;
    new MutationObserver((records) => {
      for (const r of records) for (const added of r.addedNodes) if (added instanceof Element && added.matches('.toast')) window.__toastsSeen += 1;
    }).observe(document, { subtree: true, childList: true });
  });
  await openSelectList(page, mixedList(), { config: { lsFail: ['hw.tasks'] } });
  const seededRaw = await rawList(page);
  const b = bar(page);
  await selectMode(page, true);
  await selectCard(page, 'Alpha');
  await selectCard(page, 'Bravo');
  let seen = 0;
  const failed = async () => {
    seen += 1;
    await page.waitForFunction((n) => window.__toastsSeen >= n, seen);
    await storeIdle(page);
    await expect(bulkToast(page).locator('.toast-text')).toHaveText(WORDS.full); // Changes on purpose in v1.9.0: Report this
    await expect(bulkToast(page)).toHaveClass(/toast-error/);
    await expect(undoButton(page)).toHaveCount(0);
    await expect(b.count, 'the selection is kept').toHaveText(WORDS.selectedCount(2));
    expect(await rawList(page)).toBe(seededRaw);
  };
  await bulk(page, 'complete');
  await failed();
  await bulk(page, 'color', 'Blue');
  await failed();
  await bulk(page, 'move', 'bottom');
  await failed();
  await bulk(page, 'delete');
  await confirmBulkDelete(page, 2);
  await failed();
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Team standup', 'Charlie', 'Delta']);
  await expect(b.count).toHaveText(WORDS.selectedCount(2));

  // once the write works, the same action goes through
  await setFake(page, { lsFail: null });
  await bulk(page, 'complete');
  await toastIs(page, '2 completed');
  await titlesAre(page, 'active', ['Team standup', 'Charlie', 'Delta']);
});
