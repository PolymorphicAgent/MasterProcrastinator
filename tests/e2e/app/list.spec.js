// The new app's list on /real.html (v1.3.6, the brief's L1 to L15): F3's cards drawn from the store, and every action a store write with an Undo toast.
// Real-mode tests on fixture data (no isolation fixture: real storage is the point; the preview's own list test is list-preview.spec.js). Every test
// runs `guard()` with no allowance and without WebGL (file-level `noWebGL`, tests/unit/app-webgl.test.js).
//
// Playwright's WebKit cannot store a Blob in IndexedDB: the `pre2` fails there and the store is read-only (`first-load`, with or without files), so
// the `@smoke` tests that write run reduced there (an `untestable` annotation, gated on `canStoreBlob`, never on the project name): L1 checks the
// shown list, L3 and L4 check that a forced click or the menu's Delete show `WORDS.readOnly['first-load']`, write nothing and leave the checkbox as
// it was; L7 runs whole. The dragging tests (L10, L11) run in the Chromium projects only (the mouse and CDP touch).
//
// A due label is asserted under `page.clock.setFixedTime`, set before the `goto`, so the date is the same on every machine. The words come from
// `WORDS` (src/ui/list-model.js, pure: imported here instead of copied).
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   L3   the Undo closure dropping the result (the card stays in Completed)
//   L4   `undoRemoval` replaced by an add; a delete that deletes its record at once (the f_solo0001 record is gone)
//   L9   the seed read once (the classic change doesn't move the select)
//   L10  a refused drop not redrawn (the card stays at the optimistic place); the re-check in `onDrop` skipped
//   L13  the checkbox reset left to a redraw
//   L14  the old `id#n` keys

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readFiles, readLocal } from '../../helpers/seed.js';
import { STORAGE_SPY, openClassic, plainOriginPage, spyLog, writeKey } from '../classic/store-support.js';
import { fakes, setFake } from '../classic/inline-support.js';
import { openTouch } from '../../helpers/touch.js';
import { WORDS } from '../../../src/ui/list-model.js';
import {
  canStoreBlob, cardOfApp, cardTitles, dragCard, imagesSettled, listState, noWebGL, openCardMenu, sealOf, seedApp, seedList, storedList, storedSettings,
  toastText, untestable, waitBooted,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the pre2 fails and the store is read-only (first-load)";
const NOW = new Date(2026, 11, 19, 10, 0, 0); // the clock of the tests that read a due label or a stamp
const NOW_MS = NOW.getTime();
const DAY_MS = 86_400_000;
const CHROMIUM_ONLY = 'the mouse drag and CDP touch run in the three Chromium projects';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/** Fix the clock (`now`; null leaves the real one), then open /real.html and wait for the ready boot. */
async function openList(page, { now = NOW, spy = false } = {}) {
  if (spy) await page.addInitScript(STORAGE_SPY);
  if (now !== null) await page.clock.setFixedTime(now);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
}

const chkOf = (page, title) => cardOfApp(page, title).first().getByRole('checkbox', { name: WORDS.markComplete(title), exact: true });
const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const undoButton = (page) => page.locator('.toast').getByRole('button', { name: 'Undo', exact: true });
const itemMenu = (menu, name) => menu.getByRole('menuitem', { name, exact: true });
const swatch = (menu, name) => menu.getByRole('menuitemradio', { name, exact: true });
const countOfCards = (page) => page.locator('#list .card');

/** The writes to the task list (its seal too) that the spy of `openList({ spy: true })` recorded. */
async function taskWrites(page) {
  return (await spyLog(page)).filter((w) => w.key === 'hw.tasks' || w.key === 'hw.tasksSeal');
}

/** The stored item with this title (the first). */
async function storedItem(page, title) {
  const list = await storedList(page);
  return list.find((t) => t !== null && typeof t === 'object' && t.title === title);
}

/** The titles of a section, once the page has drawn them (the redraw follows the store's write by a turn: poll, never read at once). */
const titlesAre = (page, section, expected) => expect.poll(() => cardTitles(page, section), { message: `the ${section} cards` }).toEqual(expected);

const rawList = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];

/** An item as v2 and classic store it (the fields a test names are written out; unknown ones are the caller's). */
const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });

// ---------- L1: the cards ----------

test('L1. the cards show the stored list: titles, due labels, colour, icon, pills, description @smoke', async ({ page }, testInfo) => {
  const { blobs } = await seedApp(page, 'v1-classic-shared-files');
  await openList(page);
  await expect(countOfCards(page)).toHaveCount(3);
  await imagesSettled(page);
  await titlesAre(page, 'active', ['Shares icon and attachment', 'Shares icon and attachment (copy)', 'Shares the icon only']);
  const colors = await page.locator('#list .card').evaluateAll((els) => els.map((el) => el.style.getPropertyValue('--c')));
  expect(colors, 'the strip colour is the stored one').toEqual(['#6d28d9', '#6d28d9', '#10b981']);
  for (const li of await countOfCards(page).all()) {
    await expect(li.locator('.due')).toHaveText('No date');
    await expect(li.locator('.due')).toHaveClass('due');
  }
  const first = cardOfApp(page, 'Shares icon and attachment').first();
  if (blobs) {
    for (const li of await countOfCards(page).all()) await expect(li.locator('img.thumb')).toHaveAttribute('src', /^blob:/);
    const pills = first.locator('a.attachment-pill');
    await expect(pills).toHaveCount(2);
    await expect(pills.nth(0)).toHaveAttribute('download', 'shared.txt');
    await expect(pills.nth(1)).toHaveAttribute('download', 'solo.txt');
    await expect(pills.nth(0)).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(pills.nth(0)).toHaveAttribute('href', /^blob:/);
  } else {
    // no file store here: the icon is the placeholder and every pill is "<name> (unavailable)" with no link
    untestable(testInfo, NO_BLOB);
    for (const li of await countOfCards(page).all()) await expect(li.locator('img.thumb')).toHaveAttribute('src', 'img/placeholder.png');
    await expect(first.locator('span.attachment-pill')).toHaveText([`shared.txt ${WORDS.unavailable}`, `solo.txt ${WORDS.unavailable}`]);
    await expect(first.locator('a.attachment-pill')).toHaveCount(0);
  }
  await expect(page.locator('#list summary')).toHaveText('Completed (0)');
  await expect(page.locator('#list .completed-cards .empty')).toHaveText(WORDS.emptyCompleted);
});

test('L1b. the due label and its class, the stored sort, the sections: v2-classic-edited @smoke', async ({ page }) => {
  await seedApp(page, 'v2-classic-edited', { local: { 'mp.settings': JSON.stringify({ sort: 'dueAsc' }) } });
  await openList(page, { now: new Date(2026, 11, 22, 10, 0, 0) });
  await expect(page.locator('#search-bar')).toBeVisible();
  // mp.settings holds sort `dueAsc`: the search bar is open and Active is in due order, the undated event last
  await titlesAre(page, 'active', [
    'Un-completed by classic 1.0', 'Retitled by classic 1.0', 'Event that classic 1.1 un-completed', 'Event with every v2 field', 'Event whose date classic cleared',
  ]);
  await page.locator('#list summary').click(); // Completed starts closed
  const due = (title) => cardOfApp(page, title).first().locator('.due');
  await expect(due('Un-completed by classic 1.0')).toHaveText('Dec 19, 2026 • overdue 3 days');
  await expect(due('Un-completed by classic 1.0')).toHaveClass('due overdue');
  await expect(due('Retitled by classic 1.0')).toHaveText('Dec 21, 2026 • overdue 1 day');
  await expect(due('Event that classic 1.1 un-completed')).toHaveText('Today • due today');
  await expect(due('Event that classic 1.1 un-completed')).toHaveClass('due today');
  await expect(due('Event with every v2 field')).toHaveText('Dec 23, 2026 • due tomorrow');
  await expect(due('Event with every v2 field')).toHaveClass('due');
  await expect(due('Event whose date classic cleared')).toHaveText('No date');
  // Completed keeps the stored order and shows only the date, whatever the state
  await titlesAre(page, 'completed', ['Completed by classic 1.0', 'Dismissed event with an empty date', 'Task with every v2 field']);
  await expect(due('Completed by classic 1.0')).toHaveText('Dec 18, 2026');
  await expect(due('Completed by classic 1.0')).toHaveClass('due');
  await expect(page.locator('#list summary')).toHaveText('Completed (3)');
  await expect(page.locator('#active-count')).toHaveText('5');
  // a card's colour is its strip's `--c` (the stored one), and an item without a colour has none inline
  expect(await cardOfApp(page, 'Event with every v2 field').first().evaluate((el) => el.style.getPropertyValue('--c'))).toBe('#f59e0b');
});

test('L1c. the description: its link, code and list; a task without an id and a null entry', async ({ page }) => {
  const list = [
    item('t_desc', 'Described', {
      description: 'See [the docs](https://example.com/docs) and `npm test`.\n- first\n- second',
    }),
    null,
    { title: 'No id', due: '', description: '', completed: false },
    item('t_plain', 'Plain'),
  ];
  await seedList(page, list);
  await openList(page);
  await expect(countOfCards(page)).toHaveCount(3);
  await titlesAre(page, 'active', ['Described', 'No id', 'Plain']);
  const desc = cardOfApp(page, 'Described').first().locator('.desc');
  const link = desc.getByRole('link', { name: 'the docs', exact: true });
  await expect(link).toHaveAttribute('href', 'https://example.com/docs');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(desc.locator('code')).toHaveText('npm test');
  await expect(desc.locator('ul > li')).toHaveText(['first', 'second']);
  await expect(desc.locator('a')).toHaveCount(1);
  await expect(cardOfApp(page, 'Plain').first().locator('.desc')).toHaveCount(0);
  await expect(page.locator('#app-status')).toHaveText('Loaded 3 items.');
});

// ---------- L2: long text ----------

for (const [name, fixture] of [['long URLs', 'v1-classic-long-urls'], ['one long URL', 'v1-bug-b03-long-url']]) {
  test(`L2. ${name} never widen the page at 1440, 390 and 320 px`, async ({ page }) => {
    await seedApp(page, fixture);
    await openList(page);
    await expect(countOfCards(page).first()).toBeVisible();
    for (const [width, height] of [[1440, 900], [390, 844], [320, 700]]) {
      await page.setViewportSize({ width, height });
      const m = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth,
        cards: [...document.querySelectorAll('#list .card')].map((el) => ({ right: el.getBoundingClientRect().right, scroll: el.scrollWidth, client: el.clientWidth })),
      }));
      expect(m.scrollWidth, `${width} px: the page scrolls sideways`).toBeLessThanOrEqual(m.clientWidth);
      for (const c of m.cards) {
        expect(c.right, `${width} px: a card runs past the viewport`).toBeLessThanOrEqual(m.clientWidth + 0.5);
        expect(c.scroll, `${width} px: a card's content is wider than the card`).toBeLessThanOrEqual(c.client + 1);
      }
    }
  });
}

// ---------- L3: complete and Undo ----------

test('L3. complete from the checkbox and Undo, by the button and by Ctrl+Z; the stamps and the focus @smoke', async ({ page }, testInfo) => {
  const { blobs } = await seedApp(page, 'v1-classic-shared-files');
  const seededRaw = (await readLocal(page, ['hw.tasks']))['hw.tasks'];
  await page.addInitScript(STORAGE_SPY);
  await openList(page);
  await expect(countOfCards(page)).toHaveCount(3);

  if (!blobs) {
    // reduced: the store is read-only (first-load): a forced click shows the reason, writes nothing and leaves the box unchecked
    untestable(testInfo, NO_BLOB);
    const box = chkOf(page, 'Shares the icon only');
    await expect(box).toHaveAttribute('aria-disabled', 'true');
    await box.click({ force: true });
    await expect(toastOf(page)).toHaveText(WORDS.readOnly['first-load']);
    await expect(box).not.toBeChecked();
    await box.focus();
    await page.keyboard.press('Space');
    await expect(box).not.toBeChecked();
    expect(await taskWrites(page)).toEqual([]);
    expect(await rawList(page)).toBe(seededRaw);
    return;
  }

  // keyboard: focus the checkbox of the first card and press Space; the card leaves Active and the focus goes to the card that took its place
  const first = 'Shares icon and attachment';
  await chkOf(page, first).focus();
  await page.keyboard.press('Space');
  await expect(toastOf(page)).toHaveText(`${WORDS.completed(first)}Undo`);
  await titlesAre(page, 'active', ['Shares icon and attachment (copy)', 'Shares the icon only']);
  await titlesAre(page, 'completed', [first]);
  await expect(page.locator('#list summary')).toHaveText('Completed (1)');
  await expect(chkOf(page, 'Shares icon and attachment (copy)'), 'the focus is on the same control of the card that took its place').toBeFocused();
  const done = await storedItem(page, first);
  expect(done).toMatchObject({ completed: true, completedAt: NOW_MS, updatedAt: NOW_MS });
  await expect(page.locator('#active-count')).toHaveText('2');

  // Undo by its button: back in Active, un-completed, stamped
  await undoButton(page).click();
  await expect(toastOf(page)).toHaveCount(0);
  await titlesAre(page, 'active', [first, 'Shares icon and attachment (copy)', 'Shares the icon only']);
  await titlesAre(page, 'completed', []);
  const back = await storedItem(page, first);
  expect(back.completed).toBe(false);
  expect(back.completedAt ?? null).toBeNull();
  expect(back.updatedAt).toBe(NOW_MS);
  await expect(chkOf(page, first)).not.toBeChecked();

  // complete again, then Ctrl+Z (outside a field) runs the toast's Undo: completing the same card from Completed's side
  await chkOf(page, 'Shares the icon only').click();
  await expect(toastOf(page)).toHaveText(`${WORDS.completed('Shares the icon only')}Undo`);
  await titlesAre(page, 'completed', ['Shares the icon only']);
  // (the focus is on a checkbox after the click, and toasts.js treats every INPUT as an editable field: the key is pressed with the focus on the page.
  // That a checkbox swallows Ctrl+Z is the progress file's open question)
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('ControlOrMeta+z');
  await expect(toastOf(page)).toHaveCount(0);
  await titlesAre(page, 'completed', []);

  // un-completing from the Completed section says so, with an Undo of its own
  await chkOf(page, 'Shares the icon only').click();
  await expect(page.locator('#list summary')).toHaveText('Completed (1)');
  await page.locator('#list summary').click();
  await chkOf(page, 'Shares the icon only').click();
  await expect(toastOf(page)).toHaveText(`${WORDS.uncompleted}Undo`);
  await titlesAre(page, 'completed', []);
  expect((await storedItem(page, 'Shares the icon only')).completed).toBe(false);
  await undoButton(page).click();
  await titlesAre(page, 'completed', ['Shares the icon only']);
  expect((await storedItem(page, 'Shares the icon only')).completed).toBe(true);
});

// ---------- L4: delete and Undo ----------

test('L4. delete and Undo: the file records stay and are queued for 24 hours; Undo restores the list byte for byte @smoke', async ({ page }, testInfo) => {
  const { blobs } = await seedApp(page, 'v1-classic-shared-files');
  const seededRaw = (await readLocal(page, ['hw.tasks']))['hw.tasks'];
  await page.addInitScript(STORAGE_SPY);
  await openList(page);
  await expect(countOfCards(page)).toHaveCount(3);
  const title = 'Shares icon and attachment';

  if (!blobs) {
    untestable(testInfo, NO_BLOB);
    const menu = await openCardMenu(page, title);
    const del = itemMenu(menu, 'Delete');
    await expect(del).toHaveAttribute('aria-disabled', 'true');
    await expect(del).toHaveAttribute('title', WORDS.readOnly['first-load']);
    await expect(del).toHaveAccessibleDescription(WORDS.readOnly['first-load']);
    await del.click({ force: true });
    expect(await cardTitles(page, 'active')).toHaveLength(3);
    expect(await taskWrites(page)).toEqual([]);
    expect(await rawList(page)).toBe(seededRaw);
    return;
  }

  const menu = await openCardMenu(page, title);
  await itemMenu(menu, 'Delete').click();
  await expect(toastOf(page)).toHaveText(`${WORDS.deleted(title)}Undo`);
  await titlesAre(page, 'active', ['Shares icon and attachment (copy)', 'Shares the icon only']);
  await expect(page.locator('dialog[open]'), 'a delete asks nothing: the Undo toast replaces the question').toHaveCount(0);
  expect((await storedList(page)).map((t) => t.id)).toEqual(['t_shared002', 't_shared003']);
  // the records are kept: `f_solo0001` is held by no other task, yet it is queued for later and not deleted
  expect((await readFiles(page)).map((f) => f.id)).toEqual(expect.arrayContaining(['f_solo0001', 'f_sharedatt', 'f_sharedico']));
  const queue = JSON.parse((await readLocal(page, ['mp.pendingDeletes']))['mp.pendingDeletes']);
  expect(queue.map((q) => q.id)).toEqual(['f_solo0001']);
  expect(queue[0].notBefore).toBeGreaterThanOrEqual(NOW_MS + DAY_MS);

  await undoButton(page).click();
  await expect(toastOf(page)).toHaveCount(0);
  expect(await rawList(page), 'the list is byte for byte the seed').toBe(seededRaw);
  await titlesAre(page, 'active', ['Shares icon and attachment', 'Shares icon and attachment (copy)', 'Shares the icon only']);
  await imagesSettled(page);
  await expect(cardOfApp(page, title).first().locator('a.attachment-pill[download="solo.txt"]'), 'the pill is drawn from the same record').toHaveAttribute('href', /^blob:/);
  expect((await readFiles(page)).map((f) => f.id)).toContain('f_solo0001');
});

// ---------- L5: duplicate ----------

test('L5. duplicate puts the copy right after the original; classic reads it; Undo removes it', async ({ page, context }) => {
  const list = [
    item('t_d1', 'First'),
    item('t_d2', 'Second', { due: '2026-12-30', description: 'with `code`', color: '#10b981', reminders: [60], note: { keep: true }, completed: false, updatedAt: 1757450001000 }),
    item('t_d3', 'Third'),
  ];
  await seedList(page, list);
  await page.addInitScript(STORAGE_SPY);
  await openList(page);
  const before = await rawList(page);
  const menu = await openCardMenu(page, 'Second');
  await itemMenu(menu, 'Duplicate').click();
  await expect(toastOf(page)).toHaveText(`${WORDS.duplicated('Second (copy)')}Undo`);
  await titlesAre(page, 'active', ['First', 'Second', 'Second (copy)', 'Third']);
  const stored = await storedList(page);
  expect(stored.map((t) => t.title)).toEqual(['First', 'Second', 'Second (copy)', 'Third']);
  const [, original, copy] = stored;
  expect(original, 'the original is untouched').toEqual(list[1]);
  expect(copy.id).toMatch(/^t_[a-z0-9]{12}$/);
  expect(copy.id).not.toBe('t_d2');
  expect(copy).toMatchObject({
    title: 'Second (copy)', due: '2026-12-30', description: 'with `code`', color: '#10b981', reminders: [60], note: { keep: true }, completed: false,
    createdAt: NOW_MS, updatedAt: NOW_MS, completedAt: null,
  });
  // classic's seal check passes and it shows the copy
  const classic = await openClassic(context);
  await expect(classic.locator('.todo-item')).toHaveCount(4);
  await expect(classic.locator('.todo-item .title').nth(2)).toHaveText('Second (copy)');
  const local = await readLocal(classic, ['hw.tasks', 'hw.tasksSeal', 'hw.tasksSealBroken']);
  expect(local['hw.tasksSeal']).toBe(sealOf(local['hw.tasks']));
  expect(local['hw.tasksSealBroken']).toBeUndefined();
  await classic.close();

  await undoButton(page).click();
  await expect(toastOf(page)).toHaveCount(0);
  await titlesAre(page, 'active', ['First', 'Second', 'Third']);
  expect(await rawList(page), 'the list is byte for byte what it was before the duplicate').toBe(before);
});

test('L5b. a duplicate of a completed task is an active one', async ({ page }) => {
  await seedList(page, [item('t_c1', 'Finished', { completed: true, completedAt: 1757450001000 })]);
  await openList(page);
  await page.locator('#list summary').click();
  const menu = await openCardMenu(page, 'Finished');
  await itemMenu(menu, 'Duplicate').click();
  await expect(toastOf(page)).toHaveText(`${WORDS.duplicated('Finished (copy)')}Undo`);
  await titlesAre(page, 'active', ['Finished (copy)']);
  await titlesAre(page, 'completed', ['Finished']);
  expect(await storedItem(page, 'Finished (copy)')).toMatchObject({ completed: false, completedAt: null });
});

// ---------- L6: set colour ----------

test('L6. set colour from the swatches and Undo: a colour that was absent is removed again', async ({ page }) => {
  const plain = item('t_k1', 'Colourless');
  delete plain.color;
  await seedList(page, [plain, item('t_k2', 'Purple one')]);
  await openList(page);
  const card = cardOfApp(page, 'Colourless').first();
  expect(await card.evaluate((el) => el.style.getPropertyValue('--c')), 'no colour, nothing inline').toBe('');
  let menu = await openCardMenu(page, 'Colourless');
  for (const name of ['Purple', 'Mint', 'Blue', 'Amber', 'Pink', 'Red']) await expect(swatch(menu, name)).toHaveAttribute('aria-checked', 'false');
  await swatch(menu, 'Blue').click();
  await expect(toastOf(page)).toHaveText(`${WORDS.colorSet}Undo`);
  expect(await card.evaluate((el) => el.style.getPropertyValue('--c'))).toBe('#60a5fa');
  expect(await storedItem(page, 'Colourless')).toMatchObject({ color: '#60a5fa', updatedAt: NOW_MS });
  menu = await openCardMenu(page, 'Colourless');
  await expect(swatch(menu, 'Blue')).toHaveAttribute('aria-checked', 'true');
  await expect(swatch(menu, 'Purple')).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Escape');

  await undoButton(page).click();
  await expect(toastOf(page)).toHaveCount(0);
  const back = await storedItem(page, 'Colourless');
  expect(Object.hasOwn(back, 'color'), 'the key is absent again').toBe(false);
  expect(await card.evaluate((el) => el.style.getPropertyValue('--c'))).toBe('');
});

// ---------- L7: the toolbar menu ----------

test('L7. the toolbar menu: Search, Filter, Sort and Settings, by mouse and by keyboard @smoke', async ({ page }) => {
  await seedApp(page, 'v1-classic-shared-files');
  await openList(page);
  const more = page.getByRole('button', { name: 'More options', exact: true });
  const menu = page.getByRole('menu', { name: 'More options', exact: true });
  const item = (name) => menu.getByRole('menuitem', { name });
  const input = page.getByRole('searchbox', { name: 'Search tasks', exact: true });
  const sortSelect = page.getByRole('combobox', { name: 'Sort', exact: true });
  const bar = page.locator('#search-bar');
  await expect(bar).toBeHidden();

  // the mouse
  await more.click();
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem')).toHaveCount(4);
  await expect(menu.getByRole('group', { name: 'Where did these go?' })).toBeVisible();
  await expect(item(/^Search tasks…/)).toHaveText('Search tasks…search bar');
  await expect(item(/^Filter…/)).toHaveText('Filter…by text');
  await expect(item(/^Sort…/)).toHaveText('Sort…manual by default');
  await item(/^Search tasks…/).click();
  await expect(bar).toBeVisible();
  await expect(input).toBeFocused();
  await expect(menu).toHaveCount(0);

  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(bar).toBeHidden();
  await more.click();
  await item(/^Filter…/).click();
  await expect(bar).toBeVisible();
  await expect(input).toBeFocused();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await more.click();
  await item(/^Sort…/).click();
  await expect(bar).toBeVisible();
  await expect(sortSelect).toBeFocused();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(bar).toBeHidden();
  await more.click();
  await item('Settings').click();
  await expect(page.getByRole('dialog', { name: 'Settings', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();

  // the keyboard: Enter opens with the first item focused, Enter selects; ArrowUp opens with the last (Settings), End reaches it from the first
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(item(/^Search tasks…/)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(input).toBeFocused();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await more.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await expect(item(/^Filter…/)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(input).toBeFocused();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await more.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(item(/^Sort…/)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(sortSelect).toBeFocused();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await more.focus();
  await page.keyboard.press('ArrowUp');
  await expect(item('Settings')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(item(/^Search tasks…/)).toBeFocused();
  await page.keyboard.press('End');
  await expect(item('Settings')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Settings', exact: true })).toBeVisible();
});

// ---------- L8: the query ----------

test('L8. the query filters both sections, says No matches., and Close clears it', async ({ page }) => {
  await seedList(page, [
    item('t_q1', 'Buy milk', { description: 'from the shop' }),
    item('t_q2', 'Call Bob', { description: 'about the MILK order' }),
    item('t_q3', 'Water the plants'),
    item('t_q4', 'Milk run', { completed: true }),
    item('t_q5', 'Old chore', { completed: true }),
  ]);
  await openList(page);
  await page.getByRole('button', { name: 'More options', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Search tasks…/ }).click();
  const input = page.getByRole('searchbox', { name: 'Search tasks', exact: true });
  await page.locator('#list summary').click(); // open Completed
  await input.fill('milk');
  await titlesAre(page, 'active', ['Buy milk', 'Call Bob']);
  await titlesAre(page, 'completed', ['Milk run']);
  // the counts are the sections', not the matches'
  await expect(page.locator('#active-count')).toHaveText('3');
  await expect(page.locator('#list summary')).toHaveText('Completed (2)');
  await input.fill('  MILK  ');
  await titlesAre(page, 'active', ['Buy milk', 'Call Bob']);
  // no RegExp is built from the text
  await input.fill('.*');
  await titlesAre(page, 'active', []);
  await expect(page.locator('#list .active-cards .empty')).toHaveText(WORDS.noMatches);
  await expect(page.locator('#list .completed-cards .empty')).toHaveText(WORDS.noMatches);
  await input.fill('(');
  await expect(page.locator('#list .active-cards .empty')).toHaveText(WORDS.noMatches);
  expect((await listState(page)).query).toBe('(');
  // a match in one section only
  await input.fill('chore');
  await expect(page.locator('#list .active-cards .empty')).toHaveText(WORDS.noMatches);
  await titlesAre(page, 'completed', ['Old chore']);

  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('#search-bar')).toBeHidden();
  await expect(page.locator('#search-input')).toHaveValue('');
  await titlesAre(page, 'active', ['Buy milk', 'Call Bob', 'Water the plants']);
  await titlesAre(page, 'completed', ['Milk run', 'Old chore']);
  await expect(page.locator('#list .active-cards .empty')).toBeHidden();
  expect(await listState(page)).toMatchObject({ query: '', sort: 'manual', searchOpen: false });
});

// ---------- L9: the sort ----------

test('L9. a stored sort opens the bar and orders Active; a change writes mp.settings only; Close writes manual', async ({ page }) => {
  const list = [
    item('t_s1', 'Beta', { due: '2026-12-30' }),
    item('t_s2', 'Undated'),
    item('t_s3', 'alpha', { due: '2026-12-21' }),
    item('t_s4', 'Zulu', { due: '2027-01-02' }),
    item('t_s5', 'Done', { completed: true, due: '2026-12-01' }),
  ];
  await seedList(page, list, { local: { 'hw.sort': 'dueAsc' } });
  await openList(page, { spy: true });
  const select = page.getByRole('combobox', { name: 'Sort', exact: true });
  await expect(page.locator('#search-bar'), 'a stored sort is never hidden (B27)').toBeVisible();
  await expect(select).toHaveValue('dueAsc');
  await expect(select.locator('option:checked')).toHaveText('Due date, soonest first');
  await titlesAre(page, 'active', ['alpha', 'Beta', 'Zulu', 'Undated']);
  await titlesAre(page, 'completed', ['Done']);
  expect(await listState(page)).toMatchObject({ sort: 'dueAsc', sortStored: false, searchOpen: true });
  const keysWritten = async () => (await spyLog(page)).map((w) => w.key);
  expect((await keysWritten()).filter((k) => k === 'mp.settings' || k === 'hw.sort'), 'the load writes neither the sort nor classic\'s key').toEqual([]);
  expect(await storedSettings(page)).toBeNull();

  const mark = (await spyLog(page)).length;
  await select.selectOption('title');
  await titlesAre(page, 'active', ['alpha', 'Beta', 'Undated', 'Zulu']);
  await expect.poll(async () => (await storedSettings(page))?.sort ?? null).toBe('title');
  const written = (await spyLog(page)).slice(mark).map((w) => w.key);
  expect(written.filter((k) => k !== 'mp.lockGen'), 'only mp.settings is written (no hw.sort, no hw.tasks)').toEqual(['mp.settings']);
  expect((await readLocal(page, ['hw.sort']))['hw.sort'], 'the new app never writes classic\'s key').toBe('dueAsc');
  expect(await listState(page)).toMatchObject({ sort: 'title', sortStored: true });
  await select.selectOption('dueDesc');
  await titlesAre(page, 'active', ['Zulu', 'Beta', 'alpha', 'Undated']);
  await expect.poll(async () => (await storedSettings(page))?.sort ?? null).toBe('dueDesc');

  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('#search-bar')).toBeHidden();
  await titlesAre(page, 'active', ['Beta', 'Undated', 'alpha', 'Zulu']);
  await expect.poll(async () => (await storedSettings(page))?.sort ?? null).toBe('manual');
  expect(await taskWrites(page), 'a sort never writes the list').toEqual([]);
});

test('L9b. a change of classic\'s sort moves the new app\'s until its first own change, and not after it', async ({ page, context }) => {
  await seedList(page, [item('t_a', 'Aaa', { due: '2026-12-30' }), item('t_b', 'Bbb', { due: '2026-12-21' })], { local: { 'hw.sort': 'dueAsc' } });
  await openList(page);
  const select = page.getByRole('combobox', { name: 'Sort', exact: true });
  await expect(select).toHaveValue('dueAsc');
  const other = await plainOriginPage(context);
  await writeKey(other, 'hw.sort', 'dueDesc');
  await expect(select, 'before any own change the seeded value follows classic').toHaveValue('dueDesc');
  await titlesAre(page, 'active', ['Aaa', 'Bbb']);
  await select.selectOption('title');
  await expect.poll(async () => (await storedSettings(page))?.sort ?? null).toBe('title');
  await writeKey(other, 'hw.sort', 'dueAsc');
  // another change of classic's key must not move it now: give the page a turn, then look
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(select).toHaveValue('title');
  expect((await storedSettings(page)).sort).toBe('title');
  await other.close();
});

test('L9c. a change of classic\'s sort while the bar is hidden opens it with that sort selected', async ({ page, context }) => {
  await seedList(page, [item('t_a', 'Bbb'), item('t_b', 'Aaa')]);
  await openList(page);
  await expect(page.locator('#search-bar')).toBeHidden();
  const other = await plainOriginPage(context);
  await writeKey(other, 'hw.sort', 'title');
  await expect(page.locator('#search-bar')).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Sort', exact: true })).toHaveValue('title');
  await expect(page.getByRole('combobox', { name: 'Sort', exact: true }).locator('option:checked')).toHaveText('Title A\u2013Z');
  await titlesAre(page, 'active', ['Aaa', 'Bbb']);
  // the page's focus stays where it was: a followed change focuses nothing
  await expect(page.getByRole('searchbox', { name: 'Search tasks', exact: true })).not.toBeFocused();
  await other.close();
});
