// Select mode and the selection (v1.4.3, the brief's items 10 to 13 and tests SL1 to SL6): ☑ Select in the toolbar and Select items in ⋯ turn it on; the page hides what a card
// shows for acting on one item (the handle, the checkbox, the event mark, the bar, the insert line) and shows a box on every card; a click or a Shift+click selects; the selection
// is by id and holds only what is shown; Esc leaves unless something else uses it; the focus goes where a person was working. Nothing here writes storage.
//
// Real mode at `REAL_URL`, lists built with `seedList` (the mixed list of `support.js`: Alpha, Xray ✓, Bravo, Team standup (an event), Charlie, Yankee ✓, Delta), the Storage spy on,
// the clock fixed at Sat 2026-12-19 10:00, no WebGL. The words come from `WORDS` (pure, imported instead of copied). Selecting writes nothing, so every test here runs in WebKit's
// read-only store too; SL1 (@smoke, 3 cards) is the only one of the file the firefox and webkit projects run. SL6 selects 200 cards: WebKit never settles a click on 14 or more
// cards, so it runs in the three Chromium projects.
//
// Decided inside the brief (Part 6a): the brief says one Tab from #select-button reaches #bulk-complete, but ＋ Event and ⋯ sit between them in the toolbar (the bar is the next
// sibling of `#toolbar`, not of ☑ Select), so SL1 asserts ☑ Select, ＋ Event, ⋯, then the bar's five buttons and only then the first card's box: the bar still comes before every card.
//
// The Tab rows of SL1b run in every project, so they cover the three widths the brief names: 1440 px (desktop, a pointer), 1024 px (tablet) and 390 px with touch (mobile:
// `hasTouch`, `isMobile`, where the card's bar is always shown outside select mode, so its hide must hold there too).
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   SL1  `.acts { visibility: hidden }` of select mode written as F3's opacity-only hide (SL1b: Tab reaches Edit and ⋯); the pressed rule of ☑ Select dropped (the border row); the bar
//        placed after `.f-layout` in index.html (the Tab walk from ⋯ does not reach Complete); the box built only in select mode (the box exists outside it)
//   SL2  the range taken from the stored list instead of the arranged section (SL2 and SL2b: Xray, then the event); the count's live region dropped
//   SL3  a silent click on an id-less card
//   SL4  the pruning dropped after a search; the pruning dropped when an accordion closes
//   SL5  Esc without the text-entry guard; the dialog guard dropped together with `defaultPrevented` (the focus on the dialog's Cancel); `#select-button` always focused on
//        leaving. The menu guard cannot fail here: an open menu's own Esc handler stops the key before the window sees it, so that guard is belt and braces (ui-keyboard.test's)
//   SL6  the draw rebuilding a card's parts at a selection (a marked title or box is replaced; `insertBefore` would count a moved card)

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal } from '../../helpers/seed.js';
import { spyLog } from '../classic/store-support.js';
import { WORDS } from '../../../src/ui/list-model.js';
import {
  bar, cardOfApp, cardTitles, completedSummary, mixedList, noWebGL, openSelectList, plainItem, selectBoxOf, scrollToTop, selectButton, selectCard, selectMode, seedApp, seedList, selectedTitles,
  settingsWriteLog, shiftSelect, storeIdle, untestable, waitBooted,
} from './support.js';
import { STORAGE_SPY } from '../classic/store-support.js';
import { REAL_URL } from '../../helpers/urls.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NOW = new Date(2026, 11, 19, 10, 0, 0);
const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the pre2 fails and the store is read-only (first-load)";

const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const rawList = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];
const taskWrites = async (page) => (await spyLog(page)).filter((w) => w.key === 'hw.tasks' || w.key === 'hw.tasksSeal');
const moreButton = (page) => page.getByRole('button', { name: 'More options', exact: true });
const chkOf = (page, title) => cardOfApp(page, title).first().getByRole('checkbox', { name: WORDS.markComplete(title), exact: true });
const titlesAre = (page, section, expected) => expect.poll(() => cardTitles(page, section), { message: `the ${section} cards` }).toEqual(expected);
const selectedAre = (page, expected) => expect.poll(() => selectedTitles(page), { message: 'the selected cards' }).toEqual(expected);

/** How many elements matching `selector` inside the list's cards the person can see (`checkVisibility` with the CSS properties: `visibility: hidden` and `display: none` are not visible). */
const shownCount = (page, selector) => page.locator(`#list .card ${selector}`).evaluateAll((els) => els.filter((el) => el.checkVisibility({ checkVisibilityCSS: true, visibilityProperty: true })).length);

/** The card chrome select mode hides (`.drag-handle`, the `.chk` checkbox, `.evmark`, the card's bar `.acts`, the insert line `.ins`): how many of each are shown. */
async function chromeShown(page) {
  const out = {};
  for (const selector of ['.drag-handle', '.chk', '.evmark', '.acts', '.ins']) out[selector] = await shownCount(page, selector);
  return out;
}

/** ☑ Select's border color at rest: the mouse is moved away first (a hover changes it too) and the button's own color transitions have finished (a read in the middle of one is neither). */
async function borderOf(page) {
  await page.mouse.move(0, 0);
  return selectButton(page).evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((a) => a.finished.catch(() => null)));
    return getComputedStyle(el).borderTopColor;
  });
}

test('SL1. ☑ Select and ⋯ › Select items turn select mode on, Cancel, ⋯, ☑ Select and Esc turn it off; the page hides the card chrome, shows a box on every card, and writes nothing @smoke', async ({ page, browserName }, testInfo) => {
  const list = [plainItem('t_a', 'Alpha'), plainItem('t_ev', 'Team standup', { kind: 'event', due: '2026-12-19', dueTime: '14:00', endTime: '15:00' }), plainItem('t_c', 'Charlie')];
  const { blobs } = await openSelectList(page, list);
  const seeded = await rawList(page);
  const b = bar(page);

  // off: the bar is hidden, ☑ Select is not pressed, the cards show their chrome and the box is in the card but not drawn
  await expect(selectButton(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(selectButton(page)).toHaveAccessibleName('Select items');
  await expect(selectButton(page)).toHaveText(WORDS.selectButton);
  await expect(b.root).toBeHidden();
  await expect(page.locator('body')).not.toHaveClass(/\bselecting\b/);
  await expect(selectBoxOf(page, 'Alpha')).toBeHidden();
  const before = await chromeShown(page);
  expect(before['.chk'], 'two task cards show their checkbox').toBe(2);
  expect(before['.evmark'], 'the event card shows its mark').toBe(1);
  expect(before['.drag-handle'], 'the handles are drawn').toBeGreaterThan(0);
  const unpressed = await borderOf(page);

  // ☑ Select on
  await selectMode(page, true);
  await expect(page.locator('body')).toHaveClass(/\bselecting\b/);
  await expect(b.count).toHaveText(WORDS.selectedCount(0));
  expect(await chromeShown(page), 'no handle, checkbox, event mark, card bar or insert line').toEqual({ '.drag-handle': 0, '.chk': 0, '.evmark': 0, '.acts': 0, '.ins': 0 });
  for (const title of ['Alpha', 'Team standup', 'Charlie']) await expect(selectBoxOf(page, title)).toBeVisible();
  expect(await borderOf(page), 'the pressed ☑ Select has its own border color').not.toBe(unpressed);
  // the bar's buttons are named by WORDS; with nothing selected each says why it can't act
  await expect(b.complete).toHaveText(WORDS.bulkComplete);
  await expect(b.move).toHaveText(WORDS.bulkMove);
  await expect(b.color).toHaveText(WORDS.bulkColor);
  await expect(b.remove).toHaveText(WORDS.bulkDelete);
  await expect(b.cancel).toHaveText(WORDS.bulkCancel);
  for (const button of [b.complete, b.move, b.color, b.remove]) await expect(button).toHaveAttribute('aria-disabled', 'true');
  if (blobs) {
    await expect(b.complete).toHaveAttribute('title', WORDS.selectFirst);
  } else {
    // reduced: WebKit's store is read-only here (first-load), and the store's reason comes before "select first"
    untestable(testInfo, NO_BLOB);
    await expect(b.complete).toHaveAttribute('title', WORDS.readOnly['first-load']);
  }

  // the Tab order: ☑ Select, ＋ Event, ⋯ (the rest of the toolbar), then (the search bar being closed) the bar's buttons, and only then the first card's box
  await selectButton(page).focus();
  for (const id of ['event-button', 'more-button']) {
    await page.keyboard.press('Tab');
    await expect(page.locator(`#${id}`)).toBeFocused();
  }
  await page.keyboard.press('Tab');
  await expect(b.complete, 'Tab from the toolbar reaches the bar before any card').toBeFocused();
  // (WebKit's Tab skips checkboxes, as Safari's does without Full Keyboard Access: its walk ends at Cancel)
  // Changes on purpose in v1.5.3: below 1200 px the block above the list stays in select mode, and its summary is one more stop between the bar and the first card
  const summary = page.viewportSize().width < 1200 ? [page.locator('details.rail-fold > summary')] : [];
  for (const next of [b.move, b.color, b.remove, b.cancel, ...summary, ...(browserName === 'webkit' ? [] : [selectBoxOf(page, 'Alpha')])]) {
    await page.keyboard.press('Tab');
    await expect(next).toBeFocused();
  }

  // Cancel
  await selectMode(page, false, { via: 'cancel' });
  await expect(page.locator('body')).not.toHaveClass(/\bselecting\b/);
  expect(await chromeShown(page), 'the chrome is back').toEqual(before);
  await expect(selectBoxOf(page, 'Alpha')).toBeHidden();
  // ⋯ › Select items on, ⋯ says Exit select mode while it is on, and ⋯ › Exit off
  await selectMode(page, true, { via: 'menu' });
  await moreButton(page).click();
  const menu = page.getByRole('menu', { name: 'More options', exact: true });
  await expect(menu.getByRole('menuitem').first()).toHaveText(`${WORDS.menuSelectExit}${WORDS.menuSelectHint}`);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await selectMode(page, false, { via: 'menu' });
  // ☑ Select again, then Esc, then the button on and off
  await selectMode(page, true);
  await selectMode(page, false, { via: 'esc' });
  await selectMode(page, true);
  await selectMode(page, false);
  expect(await chromeShown(page)).toEqual(before);
  expect(await borderOf(page), 'unpressed again').toBe(unpressed);

  // nothing was written: not the list, not mp.settings
  await storeIdle(page);
  expect(await rawList(page)).toBe(seeded);
  expect(await taskWrites(page)).toEqual([]);
  expect(await settingsWriteLog(page)).toEqual([]);
});

test('SL1b. with a box focused, Tab goes to the next card\'s box: no Edit or ⋯ is focusable or visible in select mode (1440, 1024 and 390 px with touch)', async ({ page }) => {
  await openSelectList(page, mixedList());
  await selectMode(page, true);
  // no card button is visible, and none can take the focus
  const hidden = await page.locator('#list .card .acts button').evaluateAll((els) => els.map((el) => el.checkVisibility({ checkVisibilityCSS: true, visibilityProperty: true })));
  expect(hidden.length, 'the cards have bars').toBeGreaterThan(0);
  expect(hidden.every((v) => v === false), 'every card button is hidden').toBe(true);
  // Tab from Alpha's box lands on Bravo's, then the event's, then Charlie's, then Delta's: box to box
  await selectBoxOf(page, 'Alpha').focus();
  for (const next of ['Bravo', 'Team standup', 'Charlie', 'Delta']) {
    await page.keyboard.press('Tab');
    await expect(selectBoxOf(page, next), `Tab reaches ${next}'s box`).toBeFocused();
  }
  // and back with Shift+Tab
  await page.keyboard.press('Shift+Tab');
  await expect(selectBoxOf(page, 'Charlie')).toBeFocused();
  // touch devices: the card's bar is always shown outside select mode (the `(hover: none)` rule): the same must hold there
  if (await page.evaluate(() => matchMedia('(hover: none)').matches)) {
    await selectMode(page, false, { via: 'cancel' });
    expect(await shownCount(page, '.acts'), 'outside select mode a touch screen shows the bar').toBeGreaterThan(0);
    await selectMode(page, true);
    expect(await shownCount(page, '.acts'), 'in select mode it is gone').toBe(0);
  }
});

test('SL2. a click and Space select, Shift+click adds the range in Active and a Shift+click in Completed toggles one; the count is a polite live region', async ({ page }) => {
  await openSelectList(page, mixedList());
  await selectMode(page, true);
  const b = bar(page);
  await expect(b.count).toHaveAttribute('aria-live', 'polite');
  await expect(b.count).toHaveAttribute('aria-atomic', 'true');

  // a click on a box, and on the card itself (its title)
  await selectCard(page, 'Alpha');
  await expect(selectBoxOf(page, 'Alpha')).toBeChecked();
  await expect(cardOfApp(page, 'Alpha').first()).toHaveClass(/\bselected\b/);
  await expect(b.count).toHaveText(WORDS.selectedCount(1));
  await expect(b.count.locator('b')).toHaveText('1');
  await selectCard(page, 'Alpha', { via: 'card' });
  await expect(selectBoxOf(page, 'Alpha')).not.toBeChecked();
  await expect(b.count).toHaveText(WORDS.selectedCount(0));
  // Space on a focused box toggles it
  await selectBoxOf(page, 'Bravo').focus();
  await page.keyboard.press('Space');
  await expect(selectBoxOf(page, 'Bravo')).toBeChecked();
  await expect(b.count).toHaveText(WORDS.selectedCount(1));
  await page.keyboard.press('Space');
  await expect(selectBoxOf(page, 'Bravo')).not.toBeChecked();
  await expect(b.count).toHaveText(WORDS.selectedCount(0));

  // Alpha then a Shift+click on Charlie: Alpha, Bravo, the event and Charlie (Active only; Delta is outside the range, and so is Xray, which sits between Alpha and Bravo in the
  // stored list and is shown, selectable, in the open Completed accordion)
  await completedSummary(page).click();
  await expect(selectBoxOf(page, 'Xray')).toBeVisible();
  await selectCard(page, 'Alpha');
  await shiftSelect(page, 'Charlie');
  await selectedAre(page, ['Alpha', 'Bravo', 'Team standup', 'Charlie']);
  await expect(b.count).toHaveText(WORDS.selectedCount(4));
  await expect(selectBoxOf(page, 'Delta')).not.toBeChecked();
  await expect(selectBoxOf(page, 'Xray')).not.toBeChecked();
  // a Shift+click on a card that is selected unselects only that card (a range never removes the others)
  await shiftSelect(page, 'Bravo');
  await selectedAre(page, ['Alpha', 'Team standup', 'Charlie']);
  // the range runs from the last card clicked: Bravo is the anchor now, so Shift+Delta adds Bravo (again), Team standup, Charlie and Delta
  await shiftSelect(page, 'Delta');
  await selectedAre(page, ['Alpha', 'Bravo', 'Team standup', 'Charlie', 'Delta']);
  await expect(b.count).toHaveText(WORDS.selectedCount(5));

  // Completed: a plain click selects, a Shift+click toggles that one card (no range outside Active)
  await selectMode(page, false, { via: 'cancel' });
  await selectMode(page, true);
  await selectCard(page, 'Xray');
  await expect(selectBoxOf(page, 'Xray')).toBeChecked();
  await shiftSelect(page, 'Yankee');
  await selectedAre(page, ['Xray', 'Yankee']);
  await shiftSelect(page, 'Yankee');
  await selectedAre(page, ['Xray']);
  // a range from an Active anchor to a Completed card is no range either: only the card
  await selectCard(page, 'Delta');
  await shiftSelect(page, 'Yankee');
  await selectedAre(page, ['Delta', 'Xray', 'Yankee']);
});

test('SL2b. the range follows the arranged Active section: under a title sort Alpha to Charlie is Alpha, Bravo and Charlie, not the event that sits between them in the stored list', async ({ page }) => {
  await openSelectList(page, mixedList());
  // Title A-Z (the bar's sort select): Alpha, Bravo, Charlie, Delta, Team standup
  await moreButton(page).click();
  await page.getByRole('menuitem', { name: /^Sort…/ }).click();
  await page.getByRole('combobox', { name: 'Sort', exact: true }).selectOption('title');
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Team standup']);
  await selectMode(page, true);
  await selectCard(page, 'Alpha');
  await shiftSelect(page, 'Charlie');
  await selectedAre(page, ['Alpha', 'Bravo', 'Charlie']);
  await expect(bar(page).count).toHaveText(WORDS.selectedCount(3));
  // and from the last back to the first, either direction
  await selectMode(page, false, { via: 'cancel' });
  await selectMode(page, true);
  await selectCard(page, 'Team standup');
  await shiftSelect(page, 'Charlie');
  await selectedAre(page, ['Charlie', 'Delta', 'Team standup']);
});

test('SL3. a card with no id and both cards of a repeated id have a disabled box with the reason; a click on the box or on the card says why and selects nothing; a card whose id looks like a key is its own', async ({ page }) => {
  const anon = { title: 'No id', due: '', description: '', completed: false };
  // L14e's seed: `At three` has the id `@3`, which is also the key of the card with no id at that place
  await seedList(page, [plainItem('dup', 'Dup first'), plainItem('dup', 'Dup second'), plainItem('dup#2', 'Hash two'), anon, plainItem('@3', 'At three')]);
  await page.addInitScript(STORAGE_SPY);
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const seeded = await rawList(page);
  await selectMode(page, true);

  for (const [title, reason] of [['No id', WORDS.selectNoId], ['Dup first', WORDS.selectRepeated], ['Dup second', WORDS.selectRepeated]]) {
    const box = selectBoxOf(page, title);
    await expect(box, title).toHaveAttribute('aria-disabled', 'true');
    await expect(box).toHaveAttribute('title', reason);
    await expect(box).toHaveAccessibleDescription(reason);
  }
  for (const title of ['Hash two', 'At three']) await expect(selectBoxOf(page, title), title).not.toHaveAttribute('aria-disabled', 'true');

  // the chain alternates the two reasons, so each toast is the answer to the click just made
  await selectCard(page, 'No id', { via: 'card' });
  await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.selectNoId); // Changes on purpose in v1.9.0: Report this
  await selectCard(page, 'Dup first', { force: true });
  await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.selectRepeated); // Changes on purpose in v1.9.0: Report this
  // Changes on purpose in v1.5.0: on a phone the toolbar's first row is as tall as the List | Calendar switch, which puts this card's box under the toast, and a
  // forced click hits whatever lies on top. The card is scrolled to the middle of the screen, clear of it.
  await cardOfApp(page, 'No id').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await selectCard(page, 'No id', { force: true });
  await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.selectNoId); // Changes on purpose in v1.9.0: Report this
  await selectCard(page, 'Dup second', { via: 'card' });
  await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.selectRepeated); // Changes on purpose in v1.9.0: Report this
  await expect(bar(page).count).toHaveText(WORDS.selectedCount(0));
  await selectedAre(page, []);
  for (const title of ['No id', 'Dup first', 'Dup second']) await expect(selectBoxOf(page, title)).not.toBeChecked();
  // a Shift+click on a card that can't be selected does nothing either
  await selectCard(page, 'Hash two');
  await shiftSelect(page, 'Dup second', { force: true });
  await selectedAre(page, ['Hash two']);

  // the selection is by id: `At three` (id `@3`) is the only one selected, never the card with no id whose key is `@3`
  await selectCard(page, 'Hash two');
  await selectCard(page, 'At three');
  await selectedAre(page, ['At three']);
  await expect(bar(page).count).toHaveText(WORDS.selectedCount(1));
  await expect(selectBoxOf(page, 'No id')).not.toBeChecked();
  await storeIdle(page);
  expect(await rawList(page)).toBe(seeded);
  expect(await taskWrites(page)).toEqual([]);
});

test('SL4. the selection holds only what is shown: a search drops what it hides (and clearing it brings nothing back), closing Completed drops its cards', async ({ page }) => {
  await openSelectList(page, mixedList());
  await selectMode(page, true);
  const b = bar(page);
  for (const title of ['Alpha', 'Bravo', 'Charlie']) await selectCard(page, title);
  await expect(b.count).toHaveText(WORDS.selectedCount(3));

  // a search for Bravo hides Alpha and Charlie: they leave the selection
  await scrollToTop(page); // v1.5.3: the block above the list
  await moreButton(page).click();
  await page.getByRole('menuitem', { name: /^Search tasks…/ }).click();
  const field = page.getByRole('searchbox', { name: 'Search tasks', exact: true });
  await expect(field).toBeFocused();
  await field.fill('Bravo');
  await titlesAre(page, 'active', ['Bravo']);
  await expect(b.count).toHaveText(WORDS.selectedCount(1));
  await selectedAre(page, ['Bravo']);
  // clearing the search shows them again, unselected
  await field.fill('');
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Team standup', 'Charlie', 'Delta']);
  await expect(b.count).toHaveText(WORDS.selectedCount(1));
  await selectedAre(page, ['Bravo']);
  await expect(selectBoxOf(page, 'Alpha')).not.toBeChecked();
  await expect(selectBoxOf(page, 'Charlie')).not.toBeChecked();

  // Completed: select Xray and Yankee in the open accordion, close it: both leave the selection; reopening does not bring them back
  await completedSummary(page).click();
  await selectCard(page, 'Xray');
  await selectCard(page, 'Yankee');
  await expect(b.count).toHaveText(WORDS.selectedCount(3));
  await completedSummary(page).click();
  await expect(b.count).toHaveText(WORDS.selectedCount(1));
  await completedSummary(page).click();
  await expect(selectBoxOf(page, 'Xray')).not.toBeChecked();
  await expect(selectBoxOf(page, 'Yankee')).not.toBeChecked();
  await selectedAre(page, ['Bravo']);
});

test('SL5. Esc leaves select mode only when nothing else uses it (a menu, the search field, a dialog); from a box the focus goes to that card\'s checkbox and the page keeps its scroll; from the bar to ☑ Select', async ({ page }) => {
  // fillers above and below Charlie, so the page scrolls and Charlie is not at its end (leaving select mode takes the bar's room from the page's end, which would clamp it)
  const filler = (from) => Array.from({ length: 14 }, (_, i) => plainItem(`t_f${from + i}`, `Filler ${String(from + i).padStart(2, '0')}`));
  await openSelectList(page, [...filler(0), ...mixedList(), ...filler(14)]);
  await selectMode(page, true);
  const b = bar(page);
  await selectCard(page, 'Filler 00');

  // an open ⋯ menu closes first and the mode stays
  await moreButton(page).click();
  const menu = page.getByRole('menu', { name: 'More options', exact: true });
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(b.root).toBeVisible();
  await expect(selectButton(page)).toHaveAttribute('aria-pressed', 'true');
  // a focused search field clears itself and the mode stays
  await moreButton(page).click();
  await page.getByRole('menuitem', { name: /^Search tasks…/ }).click();
  const field = page.getByRole('searchbox', { name: 'Search tasks', exact: true });
  await field.fill('Filler');
  await expect(field).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(field).toHaveValue('');
  await expect(b.root).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('#search-bar')).toBeHidden();
  // the task dialog (N) open: Esc closes it and the mode stays
  await page.locator('body').click({ position: { x: 1, y: 1 } });
  await page.keyboard.press('n');
  const dialog = page.getByRole('dialog', { name: 'New task', exact: true });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(b.root).toBeVisible();
  await expect(selectButton(page)).toHaveAttribute('aria-pressed', 'true');
  // the same with the focus on a button of the dialog (the title field's own guard is not what keeps the mode: Cancel is not a text entry)
  await page.keyboard.press('n');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).focus();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(b.root).toBeVisible();
  await expect(selectButton(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(b.count).toHaveText(WORDS.selectedCount(1)); // the selection survived all of it

  // Esc from Charlie's box leaves: the focus is on Charlie's checkbox and the page did not scroll
  await selectBoxOf(page, 'Charlie').scrollIntoViewIfNeeded();
  await selectBoxOf(page, 'Charlie').focus({ preventScroll: true });
  const scrollY = await page.evaluate(() => window.scrollY);
  expect(scrollY, 'the page is scrolled, so "unchanged" means something').toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(selectButton(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(b.root).toBeHidden();
  await expect(chkOf(page, 'Charlie')).toBeFocused();
  expect(await page.evaluate(() => window.scrollY), 'the scroll position is unchanged').toBe(scrollY);

  // Esc from inside the bar leaves with the focus on ☑ Select
  await selectMode(page, true);
  await b.complete.focus();
  await expect(b.complete).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(selectButton(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(selectButton(page)).toBeFocused();
  // Esc with select mode off does nothing (and the focus stays)
  await page.keyboard.press('Escape');
  await expect(selectButton(page)).toBeFocused();
});

test('SL6. Shift+click from the first to the last live card of 300 tasks selects 200 in one draw: no card is rebuilt and nothing is inserted', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'WebKit never settles a click on 14 or more cards');
  await seedApp(page, 'v1-classic-300-tasks');
  await page.addInitScript(STORAGE_SPY);
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
  const titles = await cardTitles(page, 'active');
  expect(titles.length, 'the fixture holds 200 live tasks').toBe(200);
  await selectMode(page, true);

  await selectCard(page, titles[0]);
  await expect(bar(page).count).toHaveText(WORDS.selectedCount(1));
  // mark every card element and count the DOM insertions, then the Shift+click
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('#list li.card, #list li.card .title, #list li.card .selbox input')) el.dataset.mark = 'kept';
    window.__inserts = 0;
    const insertBefore = Node.prototype.insertBefore;
    Node.prototype.insertBefore = function (...args) {
      window.__inserts += 1;
      return insertBefore.apply(this, args);
    };
  });
  await shiftSelect(page, titles[titles.length - 1]);
  await expect(bar(page).count).toHaveText(WORDS.selectedCount(200));
  expect(await page.locator('#list .active-cards li.card.selected').count(), '200 cards are drawn selected').toBe(200);
  expect(await page.locator('#list li.card:not([data-mark="kept"]), #list li.card .title:not([data-mark="kept"]), #list li.card .selbox input:not([data-mark="kept"])').count(), 'no card and no part of one was rebuilt').toBe(0);
  expect(await page.evaluate(() => window.__inserts), 'the draw inserted nothing').toBe(0);
  // one more click: still one card updated, nothing rebuilt
  await selectCard(page, titles[5]);
  await expect(bar(page).count).toHaveText(WORDS.selectedCount(199));
  expect(await page.locator('#list li.card:not([data-mark="kept"]), #list li.card .title:not([data-mark="kept"]), #list li.card .selbox input:not([data-mark="kept"])').count()).toBe(0);
  expect(await page.evaluate(() => window.__inserts)).toBe(0);
  await storeIdle(page);
  expect(await taskWrites(page)).toEqual([]);
});
