// The new app's list at `/` (v1.3.6, the brief's L1 to L15): F3's cards drawn from the store, and every action a store write with an Undo toast.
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
//   L6   (v1.4.4) the menu listing the swatches only
//   L4   `undoRemoval` replaced by an add; a delete that deletes its record at once (the f_solo0001 record is gone)
//   L9   the seed read once (the classic change doesn't move the select)
//   L10  a refused drop not redrawn (the card stays at the optimistic place); the re-check in `onDrop` skipped
//   L13  the checkbox reset left to a redraw
//   L14  the old `id#n` keys

import { test, expect } from '@playwright/test';
import { createGuard, guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readFiles, readLocal } from '../../helpers/seed.js';
import { STORAGE_SPY, openClassic, plainOriginPage, spyLog, writeKey } from '../classic/store-support.js';
import { fakes, setFake } from '../classic/inline-support.js';
import { openTouch } from '../../helpers/touch.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { TILE_WORDS } from '../../../src/ui/tile-model.js';
import {
  addItem, canStoreBlob, cardOfApp, cardTitles, completedSummary, dragCard, fixtureLocalOf, imagesSettled, insertButtonOf, insertOf, listState, noWebGL, openCardMenu, pastSummary, sealOf,
  seedApp, seedList, seedTiles, storedList, storedSettings, storeIdle, swapButtonOf, swapOf, toastText, topButtonOf, untestable, waitBooted, withSettings,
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

/** Fix the clock (`now`; null leaves the real one), then open `/` and wait for the ready boot. */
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
/** Whether the viewport is wider than the 560 px rule: the bar shows ↑ and ⇄ (v1.4.2). */
const wide = (page) => page.viewportSize().width > 560;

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
  await expect(completedSummary(page)).toHaveText('Completed (0)');
  await expect(pastSummary(page)).toHaveText(WORDS.pastSummary(0));
  await expect(page.locator('#list .completed-cards .empty')).toHaveText(WORDS.emptyCompleted);
});

test('L1b. the due label and its class, the stored sort, the sections: v2-classic-edited @smoke', async ({ page }) => {
  // Changes on purpose in v1.4.0: an event's label is its weekday date and times with no relative text and no overdue or today colour (F3), Completed
  // holds completed tasks only and the dismissed undated event is in Past & dismissed events. (seedApp seeds the list only: the fixture's own
  // `filterType: 'events'` is seeded in L1d.)
  // Changes on purpose in v1.4.1: a task's due time shows in its label (the completed task's `dueTime` 17:00 reads `Dec 18, 2026 5:00 PM`).
  await seedApp(page, 'v2-classic-edited', { local: { 'mp.settings': JSON.stringify({ sort: 'dueAsc' }) } });
  await openList(page, { now: new Date(2026, 11, 22, 10, 0, 0) });
  await expect(page.locator('#search-bar')).toBeVisible();
  // mp.settings holds sort `dueAsc`: the search bar is open and Active is in due order, the undated event last
  await titlesAre(page, 'active', [
    'Un-completed by classic 1.0', 'Retitled by classic 1.0', 'Event that classic 1.1 un-completed', 'Event with every v2 field', 'Event whose date classic cleared',
  ]);
  await completedSummary(page).click(); // Completed starts closed
  await pastSummary(page).click();
  const due = (title) => cardOfApp(page, title).first().locator('.due');
  await expect(due('Un-completed by classic 1.0')).toHaveText('Dec 19, 2026 • overdue 3 days');
  await expect(due('Un-completed by classic 1.0')).toHaveClass('due overdue');
  await expect(due('Retitled by classic 1.0')).toHaveText('Dec 21, 2026 • overdue 1 day');
  await expect(due('Event that classic 1.1 un-completed')).toHaveText('Tue, Dec 22 • 2:00 PM – 3:00 PM');
  await expect(due('Event that classic 1.1 un-completed')).toHaveClass('due');
  await expect(due('Event with every v2 field')).toHaveText('Wed, Dec 23 • 6:00 PM – 7:30 PM');
  await expect(due('Event with every v2 field')).toHaveClass('due');
  await expect(due('Event whose date classic cleared')).toHaveText('No date • set a date');
  // Completed keeps the stored order and shows only the date, whatever the state; its events are in Past
  await titlesAre(page, 'completed', ['Completed by classic 1.0', 'Task with every v2 field']);
  await titlesAre(page, 'past', ['Dismissed event with an empty date']);
  await expect(due('Completed by classic 1.0')).toHaveText('Dec 18, 2026 5:00 PM');
  await expect(due('Completed by classic 1.0')).toHaveClass('due');
  await expect(completedSummary(page)).toHaveText('Completed (2)');
  await expect(pastSummary(page)).toHaveText(WORDS.pastSummary(1));
  await expect(page.locator('#active-count')).toHaveText('5');
  // a card's colour is its strip's `--c` (the stored one), and an item without a colour has none inline
  expect(await cardOfApp(page, 'Event with every v2 field').first().evaluate((el) => el.style.getPropertyValue('--c'))).toBe('#f59e0b');
});

test('L1d. v2-classic-edited seeded with its own settings: the bar is open with Events selected and only events show', async ({ page }) => {
  // The fixture stores `filterType: 'events'` (item 19); seeded as it is (every other spec seeds the list only, or `filterType: 'all'`), a stored
  // type opens the bar at load, writes nothing and shows only events (B27's rule: a stored "Events" never hides tasks silently).
  // Changes on purpose in v1.4.1: the fixture also stores `showCreated: true`, which now draws a created line on every card; this test is not about that
  // (dates-list.spec.js DL8 is), so it seeds `showCreated: false`.
  // Changes on purpose in v1.5.0: the fixture also stores `view: 'calendar'`, which now shows the calendar in place of the list, so it seeds `view: 'list'`.
  const local = withSettings(fixtureLocalOf('v2-classic-edited'), { showCreated: false, view: 'list' });
  expect(local['mp.settings'].filterType, 'the fixture is pinned').toBe('events');
  await seedApp(page, 'v2-classic-edited', { local });
  await page.addInitScript(STORAGE_SPY);
  await openList(page, { now: new Date(2026, 11, 22, 10, 0, 0) });
  await expect(page.locator('#search-bar')).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Filter by type', exact: true })).toHaveValue('events');
  await titlesAre(page, 'active', ['Event that classic 1.1 un-completed', 'Event with every v2 field', 'Event whose date classic cleared']);
  await titlesAre(page, 'past', ['Dismissed event with an empty date']);
  await expect(page.locator('#list details.b-acc:has(.completed-cards)')).toBeHidden();
  await expect(page.locator('#list details.b-acc:has(.past-cards)')).toBeVisible();
  // the counts are the sections', not the filter's
  await expect(page.locator('#active-count')).toHaveText('5');
  await storeIdle(page); // a write the load queued has landed
  expect((await spyLog(page)).map((w) => w.key).filter((k) => k === 'mp.settings' || k === 'hw.tasks'), 'the load writes neither the settings nor the list').toEqual([]);
  // All types shows the tasks and the Completed section again
  await page.getByRole('combobox', { name: 'Filter by type', exact: true }).selectOption('all');
  await titlesAre(page, 'active', ['Un-completed by classic 1.0', 'Retitled by classic 1.0', 'Event that classic 1.1 un-completed', 'Event with every v2 field', 'Event whose date classic cleared']);
  await expect(page.locator('#list details.b-acc:has(.completed-cards)')).toBeVisible();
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

// v2.0.0: roadmap section 7 asks for e2e tests of R3, B37 and B18, which had only unit tests. Mutations (scratch copy): the link's shortening off (L1e),
// the shown text's character filter off (L1e), the blob cache handing every draw a new entry (L1f).
test('L1e. a link over 40 code points is shown shortened with the whole address in href and title (R3), and an address with U+202E never shows it (B37)', async ({ page }) => {
  const long = 'https://example.com/some/really/long/path/that/goes/on/and/on/file.html?query=1#top';
  const bidi = 'https://x.com/\u202Efdp.exe'; // read as typed it looks like it ends in .exe.pdf
  const longBidi = `https://example.com/\u202E${'a'.repeat(60)}`;
  await seedList(page, [item('t_long', 'Long link', { description: `See ${long}` }), item('t_bidi', 'Bidi link', { description: bidi }), item('t_lb', 'Long bidi', { description: longBidi })]);
  await openList(page);
  const linkOf = (title) => cardOfApp(page, title).first().locator('.desc a');

  const shown = 'example.com/some/really/long/path/that/\u2026';
  expect([...shown].length, 'the pinned text is 40 code points').toBe(40);
  await expect(linkOf('Long link')).toHaveText(shown);
  await expect(linkOf('Long link')).toHaveAttribute('href', long);
  await expect(linkOf('Long link')).toHaveAttribute('title', long);

  await expect(linkOf('Bidi link')).toHaveText('https://x.com/\ufffdfdp.exe');
  await expect(linkOf('Long bidi')).toHaveText(`example.com/\ufffd${'a'.repeat(26)}\u2026`);
  for (const [title, address] of [['Bidi link', bidi], ['Long bidi', longBidi]]) {
    const href = new URL(address).href;
    await expect(linkOf(title)).toHaveAttribute('href', href);
    await expect(linkOf(title)).toHaveAttribute('title', href);
    const card = await cardOfApp(page, title).first().evaluate((li) => [li.textContent, li.innerText, li.outerHTML].join('\n'));
    expect(card.includes('\u202E'), `${title}: no U+202E anywhere in the card`).toBe(false);
  }
});

test("L1f. redrawing the list several times reads an icon's record once and keeps its URL (B18)", async ({ page }) => {
  await seedList(page, [item('t_a', 'Iconed', { iconId: 'f_icon1' }), item('t_b', 'Twin icon', { iconId: 'f_icon1' }), item('t_c', 'Other')], {
    files: [{ id: 'f_icon1', name: 'dot.png', type: 'image/png', base64: PNG }],
  });
  await page.addInitScript(() => {
    window.__iconReads = 0;
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function read(key) {
      if (this.name === 'files' && key === 'f_icon1') window.__iconReads += 1;
      return get.call(this, key);
    };
  });
  await openList(page);
  const icons = page.locator('#list .card img.thumb[src^="blob:"]');
  await expect(icons).toHaveCount(2);
  const reads = () => page.evaluate(() => window.__iconReads);
  expect(await reads(), 'two cards share the icon: one read').toBe(1);
  const url = await icons.first().getAttribute('src');

  // each step draws the list again
  for (const title of ['New one', 'New two', 'New three']) {
    expect(await addItem(page, title)).toBe('written');
    await expect(cardOfApp(page, title)).toHaveCount(1);
  }
  await chkOf(page, 'Other').click();
  await expect.poll(async () => (await storedItem(page, 'Other')).completed).toBe(true);
  await titlesAre(page, 'completed', ['Other']);
  await undoButton(page).first().click();
  await expect.poll(async () => (await storedItem(page, 'Other')).completed).toBe(false);
  await titlesAre(page, 'completed', []);
  await storeIdle(page);

  await expect(icons).toHaveCount(2);
  expect(await reads(), 'no draw read it again').toBe(1);
  await expect(icons.first()).toHaveAttribute('src', url);
});

// ---------- L2: long text ----------

// Changes on purpose in v1.4.3: ☑ Select joins the toolbar (and 🔍 Search, shown when Settings turns it on): each loop runs once without and once with the setting, and
// both buttons stay inside the viewport at every width (the toolbar's tools sit at the right of their own row at 480 px and narrower).
for (const [name, fixture] of [['long URLs', 'v1-classic-long-urls'], ['one long URL', 'v1-bug-b03-long-url']]) {
  for (const search of [false, true]) {
  test(`L2. ${name} never widen the page at 1440, 390 and 320 px${search ? ' (with the Search button on)' : ''}`, async ({ page }) => {
    await seedApp(page, fixture, search ? { local: { 'mp.settings': { toolbarSearch: true } } } : {});
    await openList(page);
    await expect(countOfCards(page).first()).toBeVisible();
    for (const [width, height] of [[1440, 900], [390, 844], [320, 700]]) {
      await page.setViewportSize({ width, height });
      const m = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth,
        cards: [...document.querySelectorAll('#list .card')].map((el) => ({ right: el.getBoundingClientRect().right, scroll: el.scrollWidth, client: el.clientWidth })),
      }));
      expect(m.scrollWidth, `${width} px: the page scrolls sideways`).toBeLessThanOrEqual(m.clientWidth);
      // v1.4.0: ＋ Event joins the toolbar: both of its buttons stay inside the viewport
      for (const id of ['#event-button', '#more-button', '#new-button', '#select-button', ...(search ? ['#search-button'] : [])]) {
        await expect(page.locator(id), `${width} px: ${id} is shown`).toBeVisible();
        const box = await page.locator(id).boundingBox();
        expect(box.x, `${width} px: ${id} starts inside the viewport`).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, `${width} px: ${id} ends inside the viewport`).toBeLessThanOrEqual(m.clientWidth);
      }
      for (const c of m.cards) {
        expect(c.right, `${width} px: a card runs past the viewport`).toBeLessThanOrEqual(m.clientWidth + 0.5);
        expect(c.scroll, `${width} px: a card's content is wider than the card`).toBeLessThanOrEqual(c.client + 1);
      }
      expect(await page.locator('#search-button').isVisible(), `${width} px: Search shows only with the setting on`).toBe(search);
    }
  });
  }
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
    await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.readOnly['first-load']); // Changes on purpose in v1.9.0: Report this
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
  await expect(completedSummary(page)).toHaveText('Completed (1)');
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
  // (no blur: the focus is on a checkbox right after the click, and Ctrl+Z must reach the toast from there, FX6-1)
  await page.keyboard.press('ControlOrMeta+z');
  await expect(toastOf(page)).toHaveCount(0);
  await titlesAre(page, 'completed', []);

  // un-completing from the Completed section says so, with an Undo of its own
  await chkOf(page, 'Shares the icon only').click();
  await expect(completedSummary(page)).toHaveText('Completed (1)');
  await expect(completedSummary(page), 'the arrow glyph is decoration, not part of the name (FX6-5)').toHaveAccessibleName('Completed (1)');
  await completedSummary(page).click();
  // Changes on purpose in v1.4.1: the card just checked off stays in Active for the 0.6 s hold; wait until it is in Completed, so the click below is on the
  // Completed card (`chkOf` takes the first card of that title) and not on the held one
  await titlesAre(page, 'completed', ['Shares the icon only']);
  await chkOf(page, 'Shares the icon only').click();
  await expect(toastOf(page)).toHaveText(`${WORDS.uncompleted}Undo`);
  await titlesAre(page, 'completed', []);
  expect((await storedItem(page, 'Shares the icon only')).completed).toBe(false);
  await undoButton(page).click();
  await titlesAre(page, 'completed', ['Shares the icon only']);
  expect((await storedItem(page, 'Shares the icon only')).completed).toBe(true);
});

// ---------- L4: delete and Undo ----------

test('L3b. a redraw leaves the focus on a link inside a card that stays: Ctrl+Z from the link undoes another card\'s completion and the link keeps the focus (FX6-6)', async ({ page }) => {
  await seedList(page, [item('t_a', 'Alpha', { description: 'see [docs](https://example.com/x)' }), item('t_b', 'Bravo')]);
  await openList(page);
  await chkOf(page, 'Bravo').click();
  await titlesAre(page, 'completed', ['Bravo']);
  const link = cardOfApp(page, 'Alpha').first().getByRole('link', { name: 'docs', exact: true });
  await link.focus();
  await expect(link).toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await titlesAre(page, 'active', ['Alpha', 'Bravo']);
  await expect(link, 'the draw of the Undo did not move the focus to the checkbox').toBeFocused();
});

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
  await titlesAre(page, 'active', ['Shares icon and attachment', 'Shares icon and attachment (copy)', 'Shares the icon only']);
  expect(await rawList(page), 'the list is byte for byte the seed').toBe(seededRaw);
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
  await completedSummary(page).click();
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
  // Changes on purpose in v1.4.4: the saved colors follow the six swatches in the menu; one that is a swatch in another spelling is not listed twice
  await seedTiles(page, { colors: ['#123456', '#7C3AED'] });
  await openList(page);
  const card = cardOfApp(page, 'Colourless').first();
  expect(await card.evaluate((el) => el.style.getPropertyValue('--c')), 'no colour, nothing inline').toBe('');
  let menu = await openCardMenu(page, 'Colourless');
  const listed = ['Purple', 'Mint', 'Blue', 'Amber', 'Pink', 'Red', TILE_WORDS.menuColor('#123456')];
  await expect(menu.getByRole('menuitemradio')).toHaveCount(listed.length);
  for (const [i, name] of listed.entries()) await expect(menu.getByRole('menuitemradio').nth(i)).toHaveAccessibleName(name);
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
  await expect.poll(() => card.evaluate((el) => el.style.getPropertyValue('--c')), { message: 'the card has no colour again' }).toBe('');
  const back = await storedItem(page, 'Colourless');
  expect(Object.hasOwn(back, 'color'), 'the key is absent again').toBe(false);
});

// ---------- L7: the toolbar menu ----------

test('L7. the toolbar menu: Search, Filter, Sort, Export all tasks and Settings, by mouse and by keyboard @smoke', async ({ page }) => {
  await seedApp(page, 'v1-classic-shared-files');
  await openList(page);
  const more = page.getByRole('button', { name: 'More options', exact: true });
  const menu = page.getByRole('menu', { name: 'More options', exact: true });
  const item = (name) => menu.getByRole('menuitem', { name });
  // Changes on purpose in v1.4.1: the menu starts with "Show date created", a checkbox item (`menuitemcheckbox`, not counted among the five
  // `menuitem`s), so Enter and Home open and land on it, and the items after it are one ArrowDown further.
  const created = menu.getByRole('menuitemcheckbox', { name: 'Show date created', exact: true });
  // Changes on purpose in v1.4.3: the menu starts with "Select items" (a `menuitem`: six, five before), so Enter and Home land on it, "Show date created" is the
  // second stop and every item after it is one ArrowDown further than in v1.4.1.
  const selectItem = item(/^Select items/);
  const input = page.getByRole('searchbox', { name: 'Search tasks', exact: true });
  const sortSelect = page.getByRole('combobox', { name: 'Sort', exact: true });
  const typeSelect = page.getByRole('combobox', { name: 'Filter by type', exact: true });
  const bar = page.locator('#search-bar');
  await expect(bar).toBeHidden();

  // the mouse
  await more.click();
  await expect(menu).toBeVisible();
  // Changes on purpose in v1.3.8: Export all tasks (with its Ctrl+S hint) joins the menu before Settings (four items before)
  await expect(menu.getByRole('menuitemcheckbox')).toHaveCount(1);
  await expect(created).toHaveAttribute('aria-checked', 'false');
  // Changes on purpose in v1.9.0: Send feedback is the last item (seven, six before)
  await expect(menu.getByRole('menuitem')).toHaveCount(7);
  await expect(menu.getByRole('menuitem')).toHaveText(['Select itemsmulti-select', 'Search tasks…search bar', 'Filter…by type', 'Sort…manual by default', 'Export all tasksCtrl+S', 'Settings', 'Send feedback']);
  await expect(menu.getByRole('group', { name: 'Where did these go?' })).toBeVisible();
  await expect(item(/^Search tasks…/)).toHaveText('Search tasks…search bar');
  // Changes on purpose in v1.4.0: Filter… says "by type" and focuses the bar's type select (the text is the Search item's)
  await expect(item(/^Filter…/)).toHaveText('Filter…by type');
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
  await expect(typeSelect).toBeFocused();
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

  // the keyboard: Enter opens with the first item (Select items) focused, two ArrowDowns reach Search and Enter selects; ArrowUp opens with the last
  // (Send feedback, v1.9.0; Settings before), End reaches it from the first
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(selectItem).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(created).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(item(/^Search tasks…/)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(input).toBeFocused();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await more.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(item(/^Filter…/)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(typeSelect).toBeFocused();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await more.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(item(/^Sort…/)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(sortSelect).toBeFocused();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await more.focus();
  await page.keyboard.press('ArrowUp');
  await expect(item('Send feedback')).toBeFocused(); // Changes on purpose in v1.9.0: the last item
  await page.keyboard.press('ArrowUp');
  await expect(item('Settings')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(item(/^Export all tasks/)).toBeFocused(); // v1.3.8: the item before Settings
  await page.keyboard.press('ArrowDown');
  await expect(item('Settings')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(selectItem).toBeFocused();
  await page.keyboard.press('End');
  await expect(item('Send feedback')).toBeFocused(); // Changes on purpose in v1.9.0
  await page.keyboard.press('ArrowUp');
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
  await completedSummary(page).click(); // open Completed
  await input.fill('milk');
  await titlesAre(page, 'active', ['Buy milk', 'Call Bob']);
  await titlesAre(page, 'completed', ['Milk run']);
  // the counts are the sections', not the matches'
  await expect(page.locator('#active-count')).toHaveText('3');
  await expect(completedSummary(page)).toHaveText('Completed (2)');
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

test('L8b. the query matches an event\'s location, in Active and Past, and never a task\'s stored location', async ({ page }) => {
  // Changes on purpose in v1.4.0: the text filter also matches an event's location and filters Past (§5). Fixed clock: the sections follow it.
  await seedList(page, [
    item('t_e1', 'Planning', { kind: 'event', due: '2026-12-21', dueTime: '14:00', location: 'The Cobalt Room' }),
    item('t_e2', 'Retro', { kind: 'event', due: '2026-12-18', dueTime: '09:00', endTime: '10:00', location: 'cobalt annex' }),
    item('t_e3', 'Standup', { kind: 'event', due: '2026-12-21', dueTime: '09:00', location: 'Atrium' }),
    item('t_t1', 'Errand', { location: 'Cobalt Street' }), // a task's stored location is never shown, so never matched
    item('t_t2', 'Cobalt paint', {}),
  ]);
  await openList(page, { now: new Date(2026, 11, 19, 10, 0, 0) });
  await page.getByRole('button', { name: 'More options', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Search tasks…/ }).click();
  await pastSummary(page).click();
  const input = page.getByRole('searchbox', { name: 'Search tasks', exact: true });
  await expect(input).toHaveAttribute('placeholder', 'Search tasks and events…');
  await titlesAre(page, 'active', ['Planning', 'Standup', 'Errand', 'Cobalt paint']);
  await titlesAre(page, 'past', ['Retro']);
  await input.fill('cobalt');
  await titlesAre(page, 'active', ['Planning', 'Cobalt paint']);
  await titlesAre(page, 'past', ['Retro']);
  await input.fill('atrium');
  await titlesAre(page, 'active', ['Standup']);
  await expect(page.locator('#list .past-cards .empty')).toHaveText(WORDS.noMatches);
  // the counts are the sections', not the matches'
  await expect(page.locator('#active-count')).toHaveText('4');
  await expect(pastSummary(page)).toHaveText(WORDS.pastSummary(1));
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await titlesAre(page, 'past', ['Retro']);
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

test('L9d. a change of the type writes mp.settings only; Close writes All types back; a stored type opens the bar and is never written at load', async ({ page }) => {
  // The type's rule is the sort's (§5, item 11): shown at once, one `mp.settings` write per change, none at load, Close resets it.
  await seedList(page, [item('t_a', 'Task A'), item('t_e', 'Event E', { kind: 'event', due: '2026-12-25' })], { local: { 'mp.settings': { filterType: 'events' } } });
  await openList(page, { spy: true });
  const select = page.getByRole('combobox', { name: 'Filter by type', exact: true });
  await expect(page.locator('#search-bar'), 'a stored type is never hidden (B27)').toBeVisible();
  await expect(select).toHaveValue('events');
  await expect(select.locator('option:checked')).toHaveText('Events');
  await titlesAre(page, 'active', ['Event E']);
  await storeIdle(page); // a write the load queued has landed
  expect((await spyLog(page)).map((w) => w.key).filter((k) => k === 'mp.settings'), 'the load writes no mp.settings').toEqual([]);
  const mark = (await spyLog(page)).length;
  await select.selectOption('tasks');
  await titlesAre(page, 'active', ['Task A']);
  await expect.poll(async () => (await storedSettings(page))?.filterType ?? null).toBe('tasks');
  expect((await spyLog(page)).slice(mark).map((w) => w.key).filter((k) => k !== 'mp.lockGen'), 'only mp.settings is written').toEqual(['mp.settings']);
  expect(await listState(page)).toMatchObject({ type: 'tasks' });
  await select.selectOption('tasks'); // the same value again writes nothing
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('#search-bar')).toBeHidden();
  await titlesAre(page, 'active', ['Task A', 'Event E']);
  await expect.poll(async () => (await storedSettings(page))?.filterType ?? null).toBe('all');
  expect(await taskWrites(page), 'a filter never writes the list').toEqual([]);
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

// ---------- L10: drag with the mouse ----------

const ABCD = () => [item('t_a', 'Alpha'), item('t_b', 'Bravo'), item('t_c', 'Charlie'), item('t_d', 'Delta')];
const storedTitles = async (page) => (await storedList(page)).map((t) => t.title);
/** The stored titles, once the write of a drop has landed (the card moves at once, the store's write follows). */
const storedTitlesAre = (page, expected) => expect.poll(() => storedTitles(page), { message: 'the stored list' }).toEqual(expected);

test('L10. a drag moves a card and Undo moves it back; nothing else is stamped', async ({ page }) => {
  await seedList(page, ABCD());
  await openList(page);
  const seeded = await rawList(page);
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Charlie', 'Delta']);
  await dragCard(page, 'Alpha', 'Delta');
  await expect(toastOf(page)).toHaveText(`${WORDS.moved}Undo`);
  await titlesAre(page, 'active', ['Bravo', 'Charlie', 'Alpha', 'Delta']);
  await storedTitlesAre(page, ['Bravo', 'Charlie', 'Alpha', 'Delta']);
  expect((await storedItem(page, 'Alpha')).updatedAt, 'a reorder stamps nothing').toBeUndefined();
  await expect.poll(() => listState(page).then((s) => s.deferred)).toBe(false);
  await undoButton(page).click();
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Charlie', 'Delta']);
  expect(await rawList(page), 'the list is byte for byte the seed').toBe(seeded);
  // the other way: to the end of the list
  await dragCard(page, 'Bravo', null);
  await titlesAre(page, 'active', ['Alpha', 'Charlie', 'Delta', 'Bravo']);
  await storedTitlesAre(page, ['Alpha', 'Charlie', 'Delta', 'Bravo']);
});

test('L10b. a drag is refused under a query and under a sort: a toast and nothing written', async ({ page }) => {
  await seedList(page, ABCD());
  await openList(page, { spy: true });
  const seeded = await rawList(page);
  await page.getByRole('button', { name: 'More options', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Search tasks…/ }).click();
  await page.getByRole('searchbox', { name: 'Search tasks', exact: true }).fill('a'); // Alpha, Bravo, Charlie and Delta all hold an `a`
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Charlie', 'Delta']);
  await expect(cardOfApp(page, 'Alpha').first().locator('.drag-handle')).toHaveAttribute('title', WORDS.dragHandle);
  await dragCard(page, 'Alpha', 'Delta');
  await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.dragSearch); // Changes on purpose in v1.9.0: Report this
  await expect(toastOf(page)).toHaveClass(/toast-error/);
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Charlie', 'Delta']);
  expect(await rawList(page)).toBe(seeded);
  expect(await taskWrites(page)).toEqual([]);
  // a sort: Close clears the query, then the select is set to a sort other than manual
  await page.getByRole('searchbox', { name: 'Search tasks', exact: true }).fill('');
  await page.getByRole('combobox', { name: 'Sort', exact: true }).selectOption('title');
  await expect.poll(async () => (await storedSettings(page))?.sort ?? null).toBe('title');
  await dragCard(page, 'Alpha', 'Delta');
  await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.dragSort); // Changes on purpose in v1.9.0: Report this
  expect(await rawList(page)).toBe(seeded);
  expect(await taskWrites(page)).toEqual([]);
  // v1.4.0: a type other than All types refuses a drag as well (a manual sort and no query, so only the type is in the way)
  await page.getByRole('combobox', { name: 'Sort', exact: true }).selectOption('manual');
  await page.getByRole('combobox', { name: 'Filter by type', exact: true }).selectOption('tasks');
  await expect.poll(async () => (await storedSettings(page))?.filterType ?? null).toBe('tasks');
  await dragCard(page, 'Alpha', 'Delta');
  await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.dragFilter); // Changes on purpose in v1.9.0: Report this
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Charlie', 'Delta']);
  expect(await rawList(page)).toBe(seeded);
  expect(await taskWrites(page)).toEqual([]);
});

test('L10c. the shown-subset rule: completed items between the two keep their places', async ({ page }) => {
  await seedList(page, [
    item('t_a', 'Alpha'), item('t_x', 'Xray', { completed: true }), item('t_b', 'Bravo'), item('t_y', 'Yankee', { completed: true }), item('t_c', 'Charlie'),
  ]);
  await openList(page);
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Charlie']);
  await dragCard(page, 'Charlie', 'Bravo');
  await titlesAre(page, 'active', ['Alpha', 'Charlie', 'Bravo']);
  await storedTitlesAre(page, ['Alpha', 'Xray', 'Charlie', 'Bravo', 'Yankee']);
  await undoButton(page).click();
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Charlie']);
  await storedTitlesAre(page, ['Alpha', 'Xray', 'Bravo', 'Yankee', 'Charlie']);
});

test('L10d. the sort changed by a second page during the drag: the drop is refused and the list is unchanged', async ({ page, context }) => {
  await seedList(page, [item('t_c', 'Charlie'), item('t_a', 'Alpha'), item('t_b', 'Bravo')]);
  await openList(page, { spy: true });
  const seeded = await rawList(page);
  await dragCard(page, 'Charlie', 'Bravo', { hold: true });
  await expect(page.locator('.drag-ghost')).toHaveCount(1);
  const other = await plainOriginPage(context);
  await writeKey(other, 'hw.sort', 'title'); // no stored sort here: the shown one is seeded from classic's key, so it follows
  await expect.poll(() => listState(page).then((s) => s.sort)).toBe('title');
  expect((await listState(page)).deferred, 'nothing is drawn mid-drag: the redraw is held back').toBe(true);
  await titlesAre(page, 'active', ['Charlie', 'Alpha', 'Bravo']);
  await page.mouse.up();
  await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.dragSort); // Changes on purpose in v1.9.0: Report this
  expect(await rawList(page), 'the drop wrote nothing').toBe(seeded);
  expect(await taskWrites(page)).toEqual([]);
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Charlie']); // the held redraw, once, in the new sort
  await expect(page.locator('#search-bar')).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Sort', exact: true })).toHaveValue('title');
  await expect(page.locator('.drag-ghost')).toHaveCount(0);
  await other.close();
});

test('L10e. a drop the store does not write goes back to its place, with the error', async ({ page }) => {
  await seedList(page, ABCD());
  await fakes(page, {});
  await openList(page);
  const seeded = await rawList(page);
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Charlie', 'Delta']);
  await setFake(page, { lsFail: ['hw.tasks'] });
  await dragCard(page, 'Alpha', 'Delta');
  await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.full); // Changes on purpose in v1.9.0: Report this
  await expect(toastOf(page)).toHaveClass(/toast-error/);
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Charlie', 'Delta']); // not left at the optimistic place
  expect(await rawList(page)).toBe(seeded);
  await expect.poll(() => listState(page).then((s) => s.deferred)).toBe(false);
});

// ---------- L11: touch and autoscroll ----------

test('L11. a touch drag of the handle moves a card (the mobile project, CDP touch)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'CDP touch runs in the mobile project (hasTouch)');
  await seedList(page, ABCD());
  await openList(page);
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Charlie', 'Delta']);
  const handle = await cardOfApp(page, 'Alpha').first().locator('.drag-handle').boundingBox();
  const target = await cardOfApp(page, 'Delta').first().boundingBox();
  const touch = await openTouch(page);
  try {
    await touch.down(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await touch.move(handle.x + handle.width / 2 + 10, target.y + 4, { steps: 6 });
    await expect(page.locator('.drag-ghost')).toHaveCount(1);
    expect(await page.evaluate(() => window.scrollY), 'the handle\'s touch-action keeps the page still').toBe(0);
    await touch.up();
  } finally {
    await touch.cancel().catch(() => {});
    await touch.detach().catch(() => {});
  }
  await expect(toastOf(page)).toHaveText(`${WORDS.moved}Undo`);
  await titlesAre(page, 'active', ['Bravo', 'Charlie', 'Alpha', 'Delta']);
  await storedTitlesAre(page, ['Bravo', 'Charlie', 'Alpha', 'Delta']);
});

test('L11b. a card held at the bottom edge scrolls the list and drops below the fold (a fake clock steps the frames)', async ({ page }) => {
  await seedApp(page, 'v1-classic-300-tasks');
  await page.clock.install({ time: new Date('2026-12-19T12:00:00Z') });
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await expect(page.locator('#app')).toHaveAttribute('data-count', '300');
  await expect(page.locator('#list .active-cards .card').first()).toBeVisible();
  await page.clock.pauseAt(new Date('2026-12-19T12:01:00Z'));
  const H = await page.evaluate(() => window.innerHeight);
  const fold = await page.evaluate(() => [...document.querySelectorAll('#list .active-cards .card')]
    .filter((li) => li.getBoundingClientRect().top >= window.innerHeight).map((li) => li.querySelector('.title').textContent));
  expect(fold.length, 'there are cards below the fold').toBeGreaterThan(5);
  const first = (await cardTitles(page, 'active'))[0];
  const handle = await cardOfApp(page, first).first().locator('.drag-handle').boundingBox();
  const x = handle.x + handle.width / 2;
  await page.mouse.move(x, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(x + 20, H - 1, { steps: 6 });
  const y0 = await page.evaluate(() => window.scrollY);
  await page.clock.runFor(1000);
  const moved = (await page.evaluate(() => window.scrollY)) - y0;
  expect(moved, 'about a second of edge scrolling').toBeGreaterThan(600);
  await expect(page.locator('.drop-line')).toBeVisible();
  await page.mouse.up();
  await page.clock.resume();
  await expect(toastOf(page)).toHaveText(`${WORDS.moved}Undo`);
  const active = await cardTitles(page, 'active');
  const at = active.indexOf(first);
  expect(at, 'the card moved down the list').toBeGreaterThan(5);
  expect(fold, 'it was dropped before a card that was below the fold').toContain(active[at + 1]);
});

// ---------- L12: the action bar ----------

test('L12. the action bar is hidden and cannot be hit at rest, shows on hover and on focus, and is always shown on a touch screen', async ({ page }, testInfo) => {
  await seedList(page, [item('t_a', 'Alpha'), item('t_b', 'Bravo')]);
  await openList(page);
  const mobile = testInfo.project.name === 'mobile';
  const card = cardOfApp(page, 'Alpha').first();
  const acts = card.locator('.acts');
  const more = card.getByRole('button', { name: 'More actions for Alpha', exact: true });
  // v1.3.7: the bar's first button is Edit (before ⋯), and it is the one `read` measures
  await expect(acts.getByRole('button').first()).toHaveAccessibleName('Edit Alpha');
  // Changes on purpose in v1.4.2: a live card's bar is Edit, ↑ Move to top, ⇄ Swap with…, ⋯ (the two new ones are `display: none` at 560 px and narrower)
  expect(await acts.locator('button').evaluateAll((els) => els.map((el) => el.textContent))).toEqual(['Edit', '↑ Move to top', '⇄ Swap with…', '⋯']);
  const read = () => acts.evaluate((el) => {
    const cs = getComputedStyle(el);
    const btn = el.querySelector('button').getBoundingClientRect();
    const hit = document.elementFromPoint(btn.x + btn.width / 2, btn.y + btn.height / 2);
    return { opacity: cs.opacity, events: cs.pointerEvents, reachable: hit !== null && el.contains(hit) };
  });
  await page.mouse.move(0, 0);
  if (mobile) {
    expect(await read()).toEqual({ opacity: '1', events: 'auto', reachable: true });
    return;
  }
  expect(await read(), 'at rest: invisible, no pointer events, not what a click would reach').toEqual({ opacity: '0', events: 'none', reachable: false });
  await card.hover();
  await expect.poll(read).toEqual({ opacity: '1', events: 'auto', reachable: true });
  await page.mouse.move(0, 0);
  await expect.poll(read).toMatchObject({ opacity: '0', reachable: false });
  await more.focus();
  await expect.poll(read, 'a focused ⋯ shows its bar').toEqual({ opacity: '1', events: 'auto', reachable: true });
  await cardOfApp(page, 'Bravo').first().getByRole('checkbox').focus();
  await expect.poll(read).toMatchObject({ opacity: '0' });
});

test('L12b. the card\'s bar stays shown while its own menu is open, by the mouse and by the keyboard, and rests again when it closes (FX6-5)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'mobile', 'the bar is always shown on a touch screen (L12)');
  await seedList(page, [item('t_a', 'Alpha'), item('t_b', 'Bravo')]);
  await openList(page);
  const card = cardOfApp(page, 'Alpha').first();
  const acts = card.locator('.acts');
  const opacity = () => acts.evaluate((el) => getComputedStyle(el).opacity);
  const more = card.getByRole('button', { name: 'More actions for Alpha', exact: true });
  // the mouse: the menu is a child of body and the pointer leaves the card for it
  const menu = await openCardMenu(page, 'Alpha');
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await itemMenu(menu, 'Duplicate').hover();
  await page.mouse.move(2, 2);
  await expect.poll(opacity, 'the card has neither hover nor focus; its open menu keeps the bar').toBe('1');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await cardOfApp(page, 'Bravo').first().getByRole('checkbox').focus();
  await page.mouse.move(2, 2);
  await expect.poll(opacity, 'closed: at rest again').toBe('0');
  // the keyboard
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu')).toBeVisible();
  await expect.poll(opacity).toBe('1');
  await expect(card.locator('.acts button[aria-expanded="true"]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  // Changes on purpose in v1.4.2: the picker of ⇄ is a menu of the same card: the bar stays shown while it is open (⇄ is `aria-expanded`), and rests when it closes
  await cardOfApp(page, 'Bravo').first().getByRole('checkbox').focus();
  await page.mouse.move(2, 2);
  await expect.poll(opacity, 'at rest before the picker').toBe('0');
  if (wide(page)) {
    const { picker } = await swapOf(page, 'Alpha');
    await expect(picker).toBeVisible();
    await expect(swapButtonOf(page, 'Alpha')).toHaveAttribute('aria-expanded', 'true');
    await page.mouse.move(2, 2);
    await expect.poll(opacity, 'the card has neither hover nor focus; its open picker keeps the bar').toBe('1');
    await page.keyboard.press('Escape');
    await expect(picker).toHaveCount(0);
    await cardOfApp(page, 'Bravo').first().getByRole('checkbox').focus();
    await page.mouse.move(2, 2);
    await expect.poll(opacity, 'closed: at rest again').toBe('0');
  }
});

test('L12c. no hover chrome during a drag: the card under the pointer shows no bar and no hover border (FX6-5)', async ({ page }) => {
  await seedList(page, ABCD());
  await openList(page);
  const border = (title) => cardOfApp(page, title).first().evaluate((el) => getComputedStyle(el).borderTopColor);
  const bar = (title) => cardOfApp(page, title).first().locator('.acts').evaluate((el) => getComputedStyle(el).opacity);
  const at = await dragCard(page, 'Alpha', 'Charlie', { hold: true });
  await expect(page.locator('html[data-dragging]')).toHaveCount(1);
  // Changes on purpose in v1.4.2: no insert line is drawn during a drag (`[data-dragging] .ins { visibility: hidden }`), and they are back when it ends
  const lines = () => page.locator('#list .ins').evaluateAll((els) => els.map((el) => getComputedStyle(el).visibility));
  expect(await lines(), 'one line per card, every one hidden').toEqual(['hidden', 'hidden', 'hidden', 'hidden']);
  await page.mouse.move(at.x, at.y + 12); // inside Charlie's box, off the gap line
  const rest = await border('Delta');
  await expect.poll(() => bar('Charlie'), 'the card under the pointer').toBe('0');
  await expect.poll(() => border('Charlie'), 'its border is the resting one').toBe(rest);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('html[data-dragging]')).toHaveCount(0);
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Charlie', 'Delta']);
  expect(await lines(), 'the lines are back').toEqual(['visible', 'visible', 'visible', 'visible']);
  await cardOfApp(page, 'Charlie').first().hover();
  await expect.poll(() => bar('Charlie'), 'after the drag the hover shows the bar again').toBe('1');
});

// Changes on purpose in v2.0.0 (R1-11-1): on a touch screen wider than 560 px the cards give the always-shown bar its own room, so it lies over no text.
for (const [width, height] of [[768, 1024], [844, 390], [667, 375], [1024, 768]]) {
  test(`L12d. a touch screen of ${width} x ${height}: no card's action bar lies over the text of a card`, async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'the context sets its own size and touch, so one Chromium project runs it (Firefox rejects isMobile)');
    const { baseURL, locale } = testInfo.project.use;
    const context = await browser.newContext({ baseURL, viewport: { width, height }, hasTouch: true, isMobile: true, locale, deviceScaleFactor: 1 });
    const handle = createGuard({ origin: baseURL }).attach(context);
    await handle.ready;
    await noWebGL(context);
    try {
      const page = await context.newPage();
      const long = 'A rather long title that reaches the right edge of its card, where the action bar is, on a tablet held upright or sideways';
      await seedList(page, [
        item('t_a', long, { due: '2026-12-21' }),
        item('t_e', long.replace('title', 'event'), { kind: 'event', due: '2026-12-22', dueTime: '10:00', endTime: '11:00' }),
        item('t_b', 'Bravo'),
        item('t_d', long.replace('title', 'done task'), { completed: true, completedAt: NOW_MS - DAY_MS }),
        item('t_p', long.replace('title', 'past event'), { kind: 'event', due: '2026-12-01' }),
      ]);
      await openList(page);
      await completedSummary(page).tap();
      await pastSummary(page).tap();
      await expect(countOfCards(page).filter({ visible: true })).toHaveCount(5);
      expect(await page.evaluate(() => matchMedia('(hover: none)').matches), 'a touch screen').toBe(true);
      // a card's text flows anywhere in its `.content` box (the bar is absolute, out of that flow), so no bar, its own card's or a neighbour's, may reach into one
      const covered = await page.evaluate(() => {
        const name = (el) => el.closest('.card').querySelector('.title').textContent.slice(-24);
        const out = [];
        for (const content of document.querySelectorAll('#list .card .content')) {
          const t = content.getBoundingClientRect();
          for (const bar of document.querySelectorAll('#list .card .acts')) {
            const r = bar.getBoundingClientRect();
            if (t.right > r.left && t.left < r.right && t.bottom > r.top && t.top < r.bottom) out.push(`the bar of "${name(bar)}" over the text of "${name(content)}" by ${Math.round(Math.min(t.bottom, r.bottom) - Math.max(t.top, r.top))} px`);
          }
        }
        return out;
      });
      expect(covered, 'text under a bar').toEqual([]);
    } finally {
      await context.close();
      handle.assertClean();
    }
  });
}

// ---------- L13: failures ----------

test('L13. a failed write shows the error and the checkbox goes back', async ({ page }) => {
  await seedList(page, [item('t_a', 'Alpha'), item('t_b', 'Bravo')]);
  await fakes(page, { lsFail: ['hw.tasks'] });
  await openList(page, { spy: true });
  const seeded = await rawList(page);
  const box = chkOf(page, 'Alpha');
  await box.click();
  await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.full); // Changes on purpose in v1.9.0: Report this
  await expect(toastOf(page)).toHaveClass(/toast-error/);
  await expect(page.locator('.toast').getByRole('button')).toHaveText(['Report this']); // Changes on purpose in v1.9.0: Report this
  await expect(box, 'the browser toggled the box; nothing was stored, so it is put back').not.toBeChecked();
  await titlesAre(page, 'active', ['Alpha', 'Bravo']);
  expect(await rawList(page)).toBe(seeded);
  // the same for a keyboard toggle, and the next try works once the write does
  await setFake(page, { lsFail: null });
  await box.click();
  await expect(toastOf(page)).toHaveText(`${WORDS.completed('Alpha')}Undo`);
  await titlesAre(page, 'completed', ['Alpha']);
});

test('L13b. a read-only store blocks every control with its reason and a forced click writes nothing', async ({ page }) => {
  await seedApp(page, 'v1-classic-shared-files', { local: { 'hw.schema': '3' } });
  await openList(page, { spy: true });
  const seeded = await rawList(page);
  const reason = WORDS.readOnly['schema-newer'];
  await expect(page.locator('#app-status')).toHaveText('Loaded 3 items. Read-only (schema-newer).');
  const title = 'Shares icon and attachment';
  const card = cardOfApp(page, title).first();
  const box = chkOf(page, title);
  await expect(box).toHaveAttribute('aria-disabled', 'true');
  await expect(box).toHaveAttribute('title', reason);
  await expect(box).toHaveAccessibleDescription(reason);
  await expect(card.locator('.drag-handle')).toHaveAttribute('title', reason);
  await box.click({ force: true });
  await expect(toastOf(page).locator('.toast-text')).toHaveText(reason); // Changes on purpose in v1.9.0: Report this
  await expect(box).not.toBeChecked();
  await box.focus();
  await page.keyboard.press('Space');
  await expect(box).not.toBeChecked();
  const menu = await openCardMenu(page, title);
  for (const name of ['Duplicate', 'Delete']) {
    await expect(itemMenu(menu, name)).toHaveAttribute('aria-disabled', 'true');
    await expect(itemMenu(menu, name)).toHaveAttribute('title', reason);
    await expect(itemMenu(menu, name)).toHaveAccessibleDescription(reason);
  }
  for (const name of ['Purple', 'Mint', 'Blue', 'Amber', 'Pink', 'Red']) await expect(swatch(menu, name)).toHaveAttribute('aria-disabled', 'true');
  await itemMenu(menu, 'Duplicate').click({ force: true });
  await swatch(menu, 'Red').click({ force: true });
  await itemMenu(menu, 'Delete').click({ force: true });
  // Changes on purpose in v1.4.2: the move controls refuse with the store's reason too (the base reason comes before "Already at the top"), in the bar and in the menu,
  // and the line's click toasts it and opens no dialog
  for (const name of ['Move to top', 'Move to bottom', 'Swap with…']) {
    await expect(itemMenu(menu, name)).toHaveAttribute('aria-disabled', 'true');
    await expect(itemMenu(menu, name)).toHaveAttribute('title', reason);
    await expect(itemMenu(menu, name)).toHaveAccessibleDescription(reason);
    await itemMenu(menu, name).click({ force: true });
  }
  await page.keyboard.press('Escape');
  for (const btn of [topButtonOf(page, title), swapButtonOf(page, title)]) {
    await expect(btn).toHaveAttribute('aria-disabled', 'true');
    await expect(btn).toHaveAttribute('title', reason);
    if (await btn.isVisible()) {
      await card.hover();
      await btn.click({ force: true });
      await expect(toastOf(page).locator('.toast-text')).toHaveText(reason); // Changes on purpose in v1.9.0: Report this
    }
  }
  await expect(insertButtonOf(page, title), 'the line is drawn').toHaveCount(1);
  await insertOf(page, title);
  await expect(toastOf(page).locator('.toast-text')).toHaveText(reason); // Changes on purpose in v1.9.0: Report this
  await expect(page.locator('dialog[open]'), 'the line opens nothing').toHaveCount(0);
  await dragCard(page, title, 'Shares the icon only');
  await expect(toastOf(page).locator('.toast-text')).toHaveText(reason); // Changes on purpose in v1.9.0: Report this
  await titlesAre(page, 'active', ['Shares icon and attachment', 'Shares icon and attachment (copy)', 'Shares the icon only']);

  // Changes on purpose in v1.4.3: select mode works on a read-only store (nothing is written to turn it on or to select), but every button of the bulk bar is
  // `aria-disabled` with the store's reason (also with a selection) and a forced click toasts the reason and writes nothing
  await page.getByRole('button', { name: WORDS.selectLabel, exact: true }).click();
  await expect(page.locator('#bulk-bar')).toBeVisible();
  await page.getByRole('checkbox', { name: WORDS.selectBox(title), exact: true }).check();
  await expect(page.locator('#bulk-count')).toHaveText(WORDS.selectedCount(1));
  for (const label of [WORDS.bulkCompleteLabel, WORDS.bulkMoveLabel, WORDS.bulkColorLabel, WORDS.bulkDeleteLabel]) {
    const button = page.locator('#bulk-bar').getByRole('button', { name: label, exact: true });
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    await expect(button).toHaveAttribute('title', reason);
    await expect(button).toHaveAccessibleDescription(reason);
    await button.click({ force: true });
    await expect(toastOf(page).locator('.toast-text')).toHaveText(reason); // Changes on purpose in v1.9.0: Report this
  }
  await expect(page.locator('dialog[open]'), 'Delete asks nothing on a read-only store').toHaveCount(0);
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(page.locator('#bulk-count')).toHaveText(WORDS.selectedCount(1));
  await expect(page.locator('#bulk-bar').getByRole('button', { name: WORDS.bulkCancelLabel, exact: true })).not.toHaveAttribute('aria-disabled', 'true');
  expect(await rawList(page)).toBe(seeded);
  expect(await taskWrites(page)).toEqual([]);
});

// ---------- L14: hostile input ----------

test('L14. raw HTML in a description is text: no element, no handler', async ({ page }) => {
  await seedApp(page, 'v1-bug-b06-html');
  await openList(page);
  await expect(countOfCards(page)).toHaveCount(1);
  expect(await page.evaluate(() => window.__b06)).toBeUndefined();
  await expect(page.locator('#b06-injected')).toHaveCount(0);
  await expect(page.locator('#b06-img')).toHaveCount(0);
  const desc = page.locator('#list .desc');
  const tags = await desc.evaluate((el) => [...el.querySelectorAll('*')].map((n) => n.tagName.toLowerCase()));
  expect(tags.filter((t) => !['a', 'code', 'strong', 'em', 'ul', 'li', 'br'].includes(t)), 'only the Markdown tags are elements').toEqual([]);
  expect(await desc.evaluate((el) => el.textContent)).toContain('<b id="b06-injected">bold</b>');
  expect(await desc.evaluate((el) => el.textContent)).toContain('onload="window.__b06 = 1"');
});

test('L14b. markup in a title, a description and a pill name never runs', async ({ page }) => {
  const hostile = (n) => `<img src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==" onload="window.__pwned=${n}" onerror="window.__pwned=${n}">`;
  await seedList(page, [
    item('t_h1', hostile(1), { description: `${hostile(2)} <svg onload="window.__pwned=3"></svg> <script>window.__pwned = 4</script>`, attachments: [{ id: 'f_missing1', name: hostile(5), type: 'text/plain' }] }),
  ]);
  await openList(page);
  await expect(countOfCards(page)).toHaveCount(1);
  await imagesSettled(page);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
  const card = countOfCards(page).first();
  expect(await card.evaluate((el) => el.querySelectorAll('svg, script, img:not(.thumb)').length), 'no element came out of the text').toBe(0);
  await expect(card.locator('.title')).toHaveText(hostile(1));
  await expect(card.locator('.desc')).toContainText('<svg onload="window.__pwned=3"></svg>');
  await expect(card.locator('.attachment-pill')).toHaveText(`${hostile(5)} ${WORDS.unavailable}`);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
});

test('L14c. ids that are names (__proto__, a selector) are deleted and duplicated from their own menu', async ({ page }) => {
  await seedList(page, [item('__proto__', 'Proto'), item('a"] b', 'Quote'), item('t_ok', 'Fine')]);
  await openList(page);
  const seeded = await rawList(page);
  await titlesAre(page, 'active', ['Proto', 'Quote', 'Fine']);
  let menu = await openCardMenu(page, 'Proto');
  await itemMenu(menu, 'Delete').click();
  await expect(toastOf(page)).toHaveText(`${WORDS.deleted('Proto')}Undo`);
  await titlesAre(page, 'active', ['Quote', 'Fine']);
  expect((await storedList(page)).map((t) => t.id)).toEqual(['a"] b', 't_ok']);
  await undoButton(page).click();
  await titlesAre(page, 'active', ['Proto', 'Quote', 'Fine']);
  expect(await rawList(page)).toBe(seeded);
  menu = await openCardMenu(page, 'Quote');
  await itemMenu(menu, 'Duplicate').click();
  await expect(toastOf(page)).toHaveText(`${WORDS.duplicated('Quote (copy)')}Undo`);
  await titlesAre(page, 'active', ['Proto', 'Quote', 'Quote (copy)', 'Fine']);
  const ids = (await storedList(page)).map((t) => t.id);
  expect(ids.slice(0, 2)).toEqual(['__proto__', 'a"] b']);
  expect(ids[2]).toMatch(/^t_[a-z0-9]{12}$/);
  expect(ids[3]).toBe('t_ok');
  // the right item changes: complete 'Quote' only
  await chkOf(page, 'Quote').click();
  await titlesAre(page, 'completed', ['Quote']);
  expect((await storedItem(page, 'Proto')).completed).toBe(false);
});

test('L14e. repeated ids and ids that look like keys give distinct cards; a repeated id acts on its first item and cannot be dragged', async ({ page }) => {
  await seedList(page, [
    item('dup', 'Dup first'), item('dup', 'Dup second'), item('dup#2', 'Hash two'), { title: 'No id', due: '', description: '', completed: false }, item('@3', 'At three'),
  ]);
  await openList(page);
  await expect(countOfCards(page), 'every item has its own card').toHaveCount(5);
  await titlesAre(page, 'active', ['Dup first', 'Dup second', 'Hash two', 'No id', 'At three']);
  const keys = await page.locator('#list .card').evaluateAll((els) => els.map((el) => el.getAttribute('data-key')));
  expect(new Set(keys).size, 'the keys are all different').toBe(5);
  await expect(cardOfApp(page, 'Dup first').first().locator('.drag-handle')).toHaveAttribute('title', WORDS.dragHandle);
  // a press on the handle of the second 'dup' or of the item without an id is refused with its own sentence (a toast), and nothing is written
  const seeded = await rawList(page);
  await dragCard(page, 'Dup second', 'At three');
  await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.repeatedId); // Changes on purpose in v1.9.0: Report this
  await dragCard(page, 'No id', 'Dup first');
  await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.noId); // Changes on purpose in v1.9.0: Report this
  await titlesAre(page, 'active', ['Dup first', 'Dup second', 'Hash two', 'No id', 'At three']);
  expect(await rawList(page)).toBe(seeded);
  // the second card of a repeated id acts on the first item with that id (classic's rule), and its toast names that item
  await chkOf(page, 'Dup second').click();
  await expect(toastOf(page)).toHaveText(`${WORDS.completed('Dup first')}Undo`);
  await titlesAre(page, 'completed', ['Dup first']);
  await expect(chkOf(page, 'Dup second'), 'the clicked box shows the item it stands for, which is still active (FX6-3)').not.toBeChecked();
  const list = await storedList(page);
  expect(list.map((t) => [t.title, t.completed])).toEqual([['Dup first', true], ['Dup second', false], ['Hash two', false], ['No id', false], ['At three', false]]);
  // the others are their own items
  await chkOf(page, 'Hash two').click();
  await titlesAre(page, 'completed', ['Dup first', 'Hash two']);
  await chkOf(page, 'No id').click();
  await titlesAre(page, 'completed', ['Dup first', 'Hash two', 'No id']);
  expect((await storedItem(page, 'No id')).completed).toBe(true);
  expect((await storedItem(page, 'At three')).completed).toBe(false);
});

test('L14f. a card of a repeated id (either one) and an id-less card with an exact twin cannot be deleted: the menu item is disabled with its reason (FX6-2)', async ({ page }) => {
  const anon = { title: 'Twin', due: '', description: '', completed: false };
  await seedList(page, [item('dup', 'Dup first'), item('dup', 'Dup second'), anon, { ...anon }, { title: 'Lone', due: '', description: '', completed: false }, item('t_solo', 'Solo')]);
  await openList(page);
  const seeded = await rawList(page);
  for (const [title, reason] of [['Dup first', WORDS.repeatedId], ['Dup second', WORDS.repeatedId], ['Twin', WORDS.identicalTwin]]) {
    const menu = await openCardMenu(page, title);
    await expect(itemMenu(menu, 'Delete')).toHaveAttribute('aria-disabled', 'true');
    await expect(itemMenu(menu, 'Delete')).toHaveAttribute('title', reason);
    await expect(itemMenu(menu, 'Delete')).toHaveAccessibleDescription(reason);
    await expect(itemMenu(menu, 'Duplicate'), 'Duplicate is not refused').not.toHaveAttribute('aria-disabled', 'true');
    await itemMenu(menu, 'Delete').click({ force: true });
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  }
  expect(await rawList(page), 'nothing was written').toBe(seeded);
  // the others are deleted as before, and their Undo brings them back
  for (const title of ['Lone', 'Solo']) {
    const menu = await openCardMenu(page, title);
    await expect(itemMenu(menu, 'Delete')).not.toHaveAttribute('aria-disabled', 'true');
    await itemMenu(menu, 'Delete').click();
    await expect(toastOf(page)).toHaveText(`${WORDS.deleted(title)}Undo`);
    await undoButton(page).click();
    await expect(toastOf(page)).toHaveCount(0);
    // (where an Undo puts the item among repeated ids is the store's business; here it is back and nothing else moved off)
    await expect.poll(async () => (await storedList(page)).map((t) => t.title).sort(), { message: 'the Undo put it back' }).toEqual(['Dup first', 'Dup second', 'Lone', 'Solo', 'Twin', 'Twin']);
  }
});

test('L14d. a stored colour that is not a hex colour shows the default and leaves nothing inline', async ({ page }) => {
  await seedList(page, [
    item('t_c1', 'Url colour', { color: 'url(https://example.invalid/x)' }),
    item('t_c2', 'Named colour', { color: 'red' }),
    item('t_c3', 'Injected colour', { color: '#fff;background:red' }),
    item('t_c4', 'Good colour', { color: '#10b981' }),
  ]);
  await openList(page);
  await titlesAre(page, 'active', ['Url colour', 'Named colour', 'Injected colour', 'Good colour']);
  const rows = await page.locator('#list .card').evaluateAll((els) => {
    const primary = getComputedStyle(document.documentElement).getPropertyValue('--primary').trim();
    return els.map((el) => ({ inline: el.getAttribute('style'), c: getComputedStyle(el).getPropertyValue('--c').trim(), primary }));
  });
  for (const r of rows.slice(0, 3)) {
    expect(r.inline, 'no inline style at all').toBeNull();
    expect(r.c, 'the sheet\'s default, the theme\'s primary').toBe(r.primary);
  }
  expect(rows[3].c).toBe('#10b981');
  // the guard (this spec's) sees no request to example.invalid: the url() value was never applied
});

// ---------- L15: the day change ----------

test.describe('the day change', () => {
  test.use({ timezoneId: 'America/New_York' });

  test('L15. the due labels follow local midnight', async ({ page }) => {
    await seedList(page, [item('t_n1', 'Due the 19th', { due: '2026-12-19' }), item('t_n2', 'Due the 20th', { due: '2026-12-20' })]);
    await page.clock.install({ time: '2026-12-19T23:59:00-05:00' });
    await page.goto(REAL_URL);
    expect(await waitBooted(page)).toBe('ready');
    const due = (title) => cardOfApp(page, title).first().locator('.due');
    await expect(due('Due the 19th')).toHaveText('Today • due today');
    await expect(due('Due the 19th')).toHaveClass('due today');
    await expect(due('Due the 20th')).toHaveText('Dec 20, 2026 • due tomorrow');
    await page.clock.runFor(120_000);
    await expect(due('Due the 19th')).toHaveText('Dec 19, 2026 • overdue 1 day');
    await expect(due('Due the 19th')).toHaveClass('due overdue');
    await expect(due('Due the 20th')).toHaveText('Today • due today');
    await expect(due('Due the 20th')).toHaveClass('due today');
    // a second midnight, by the re-armed timer
    await page.clock.fastForward('24:00:00');
    await expect(due('Due the 20th')).toHaveText('Dec 20, 2026 • overdue 1 day');
  });
});
