// The cards of tasks whose files never moved into storage (v1.3.6, item 16; roadmap section 4.4, B24): legacy items hold an icon and attachments inline
// (`iconDataURL`, `attachments[].dataURL`). The store moves them into IndexedDB at ready; where that fails they stay inline, are read-only, and only
// Delete (after its own confirmation, with an Undo) is offered. Real mode at `/`, fixture `v1-classic-legacy-inline`, the file puts made to fail
// (`fakes(page, { putFail: 'files' })`: every put of an `f_` record throws a quota error; the `b_pre2` backup is not one, so the store opens writable)
// or held (`holdComplete: 'files'`). The three Chromium projects; WebKit cannot store the Blob that `pre2` needs, so the store is read-only there and
// none of this would be reached (and its `@smoke` tests are list.spec.js').
//
// An inline file's bytes are never in the page: LI1 collects every attribute value and text node under `#list` and none holds one.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   LI1  the checkbox not blocked for an inline card (its aria-disabled and description fail; the stored JSON stays the seed's because the store refuses)
//   LI2  `confirmedInline` omitted from the delete (the store refuses `refused` / `inline`: the card stays and the error toast shows)
//   LI3  Keep answered like Delete (the card is deleted)
//   LI4  the inline reason given to every card (the plain card is blocked)
//   LI5  the moving texts dropped (the marker and the reason stay the not-stored ones)
//   LI6  (v1.3.8) `onExport` not passed to `createActions` (the question has two buttons); Export closing the question; the focus on Delete; Esc deleting

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readFiles, readLocal } from '../../helpers/seed.js';
import { sealedLocal } from '../../helpers/seal.js';
import { STORAGE_SPY, spyLog } from '../classic/store-support.js';
import { fakeLog, fakes, heldCount, legacy, releaseHeld } from '../classic/inline-support.js';
import { WORDS } from '../../../src/ui/list-model.js';
import {
  cardOfApp, cardTitles, completedSummary, downloadOf, insertButtonOf, noWebGL, openCardMenu, seedApp, storeIdle, storedList, swapButtonOf, swapEntry, swapOf, topButtonOf, waitBooted,
} from './support.js';

test.beforeEach(async ({ context, browserName }) => {
  test.skip(browserName === 'webkit', "Playwright's WebKit cannot store a Blob in IndexedDB: the store is read-only there and nothing moves");
  await noWebGL(context);
});

guard();

const FIXTURE = 'v1-classic-legacy-inline';
const ICON_TITLE = 'Inline icon and two attachments';
const ONLY_TITLE = 'Attachment-only, one dropped';
const PLAIN_TITLE = 'Plain task';
const LIVE_TITLE = 'Live plain task';
const NO_ID = 'Inline file without an id';
/** Every inline body of the fixture, base64 (the PNG icon, note.txt, second.txt and only.txt), and the id-less item's. */
const BODIES = ['iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'aGVsbG8gaW5saW5l', 'c2Vjb25kIGlubGluZQ==', 'b25seSBvbmU=', Buffer.from('no id body').toString('base64')];

const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const undoButton = (page) => page.locator('.toast').getByRole('button', { name: 'Undo', exact: true });
const chkOf = (page, title) => cardOfApp(page, title).first().getByRole('checkbox', { name: WORDS.markComplete(title), exact: true });
const itemMenu = (menu, name) => menu.getByRole('menuitem', { name, exact: true });
const askDialog = (page) => page.getByRole('dialog', { name: WORDS.inlineDeleteTitle, exact: true });
const rawList = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];
const titlesAre = (page, section, expected) => expect.poll(() => cardTitles(page, section), { message: `the ${section} cards` }).toEqual(expected);

/** The id-less inline item: the third inline card. */
function noIdItem() {
  const { id, ...rest } = legacy('x', NO_ID, { atts: [{ name: 'noid.txt', text: 'no id body' }] });
  return rest;
}

/**
 * Seed the fixture (with the id-less item when `withNoId`) and open `/` with `config` for `fakes()`, the storage spy on, once ready. Resolves
 * the seeded list.
 */
async function open(page, config, { withNoId = false, withLive = false } = {}) {
  const { list: base } = await seedApp(page, FIXTURE);
  // v1.4.2: `withLive` appends an Active task with no files, the card whose picker lists the inline ones
  const live = { id: 't_live_plain', title: LIVE_TITLE, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000 };
  const list = [...base, ...(withNoId ? [noIdItem()] : []), ...(withLive ? [live] : [])];
  if (withNoId || withLive) await seedApp(page, FIXTURE, { local: sealedLocal(list) });
  await fakes(page, config);
  await page.addInitScript(STORAGE_SPY);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  return list;
}

const taskWrites = async (page) => (await spyLog(page)).filter((w) => w.key === 'hw.tasks' || w.key === 'hw.tasksSeal');

/**
 * v1.4.2: an inline card's move controls refuse with `reason` (↑ and ⇄ of the bar, the three ⋯ items), and its entry in another card's picker is disabled with it.
 * Forced clicks on every one of them write nothing (the caller checks the writes). `pickerOwner` is the title of a card whose picker lists `titles`.
 */
async function expectMoveRefused(page, titles, reason, pickerOwner, { quick = false } = {}) {
  // `quick` (LI5, where the files' puts are held and a put's deadline is 10 s): the attributes of the bar's buttons and the picker only, no click and no menu
  for (const title of titles) {
    for (const btn of [topButtonOf(page, title), swapButtonOf(page, title)]) {
      await expect(btn, title).toHaveAttribute('aria-disabled', 'true');
      await expect(btn).toHaveAttribute('title', reason);
      if (!quick && await btn.isVisible()) {
        await cardOfApp(page, title).first().hover();
        await btn.click({ force: true });
        await expect(toastOf(page).locator('.toast-text')).toHaveText(reason); // Changes on purpose in v1.9.0: Report this
      }
    }
    if (quick) continue;
    const menu = await openCardMenu(page, title);
    for (const name of ['Move to top', 'Move to bottom', 'Swap with…']) {
      await expect(itemMenu(menu, name), `${title}: ${name}`).toHaveAttribute('aria-disabled', 'true');
      await expect(itemMenu(menu, name)).toHaveAttribute('title', reason);
      await expect(itemMenu(menu, name)).toHaveAccessibleDescription(reason);
      await itemMenu(menu, name).click({ force: true });
    }
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  }
  // Changes on purpose in v2.0.0: the page keeps the header's room when it scrolls, so the picker can open lower, under the last refusal's message (toasts lie over
  // menus, and a click there would be the message's): it is let go first
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
  const { picker } = await swapOf(page, pickerOwner);
  await expect(picker).toBeVisible();
  for (const title of titles) {
    const entry = swapEntry(picker, title);
    await expect(entry, `${title}'s entry in ${pickerOwner}'s picker`).toHaveAttribute('aria-disabled', 'true');
    await expect(entry).toHaveAttribute('title', reason);
    await expect(entry).toHaveAccessibleDescription(reason);
    if (quick) continue;
    await entry.click({ force: true });
    await expect(picker, 'a disabled entry does not close the picker').toBeVisible();
  }
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
}

test('LI1. inline cards say their files are not in storage and block every control that changes them; only Delete is left', async ({ page }) => {
  // Changes on purpose in v1.4.2: the seed has a fifth card, an Active task with no files (`withLive`), so there is a card whose picker lists the inline ones
  const list = await open(page, { putFail: 'files' }, { withNoId: true, withLive: true });
  const seeded = await rawList(page);
  await expect(page.locator('#list .card')).toHaveCount(5);
  // the fault is the one briefed: the pre2 backup exists and no file record was written
  const ids = (await readFiles(page)).map((f) => f.id);
  expect(ids.some((id) => id.startsWith('b_pre2_'))).toBe(true);
  expect(ids.filter((id) => id.startsWith('f_'))).toEqual([]);
  await expect(page.locator('#app-status')).toHaveText('Loaded 5 items.');

  // the item without an id cannot be deleted here either (first: on a phone it is the card at the bottom, and a toast would cover its bar)
  const card = cardOfApp(page, NO_ID).first();
  await expect(card.locator('.inline-mark')).toHaveText(WORDS.notStored);
  const menu = await openCardMenu(page, NO_ID);
  await expect(itemMenu(menu, 'Delete')).toHaveAttribute('aria-disabled', 'true');
  await expect(itemMenu(menu, 'Delete')).toHaveAttribute('title', WORDS.inlineNoId);
  await expect(itemMenu(menu, 'Delete')).toHaveAccessibleDescription(WORDS.inlineNoId);
  await itemMenu(menu, 'Delete').click({ force: true });
  await expect(askDialog(page), 'no question: the delete is refused outright').toHaveCount(0);
  await page.keyboard.press('Escape');

  for (const title of [ICON_TITLE, ONLY_TITLE]) {
    const card = cardOfApp(page, title).first();
    await expect(card.locator('.inline-mark')).toHaveText(WORDS.notStored);
    const box = chkOf(page, title);
    await expect(box).toHaveAttribute('aria-disabled', 'true');
    await expect(box).toHaveAttribute('title', WORDS.inline);
    await expect(box).toHaveAccessibleDescription(WORDS.inline);
    await expect(card.locator('.drag-handle')).toHaveAttribute('title', WORDS.inline);
    // (v1.3.8: the notice above the list makes the page longer, so the card can be left behind the sticky header by the earlier scroll: bring it to the middle first)
    await box.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await box.click({ force: true });
    await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.inline); // Changes on purpose in v1.9.0: Report this
    await expect(box).not.toBeChecked();
    // Changes on purpose in v1.9.0: with Report this the message is taller on a phone and stays 6 s, so it lies over the menu's swatches: it is let go first
    await page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
    const menu = await openCardMenu(page, title);
    await expect(itemMenu(menu, 'Duplicate')).toHaveAttribute('aria-disabled', 'true');
    await expect(itemMenu(menu, 'Duplicate')).toHaveAttribute('title', WORDS.inline);
    await expect(itemMenu(menu, 'Duplicate')).toHaveAccessibleDescription(WORDS.inline);
    for (const name of ['Purple', 'Mint', 'Blue', 'Amber', 'Pink', 'Red']) {
      await expect(menu.getByRole('menuitemradio', { name, exact: true })).toHaveAttribute('aria-disabled', 'true');
      await menu.getByRole('menuitemradio', { name, exact: true }).click({ force: true });
    }
    await itemMenu(menu, 'Duplicate').click({ force: true });
    await expect(itemMenu(menu, 'Delete'), 'Delete is the one control left').not.toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Escape');
  }

  // Changes on purpose in v1.4.2: their move controls refuse with `moveInline` (an inline item is never moved: roadmap 4.4), also the one with no id, and their entries
  // in the plain card's picker are disabled; the plain card has no such reason; a line is drawn under an inline card that has an id (a new item touches no neighbour)
  await expectMoveRefused(page, [NO_ID, ICON_TITLE, ONLY_TITLE], WORDS.moveInline, LIVE_TITLE);
  await expect(topButtonOf(page, LIVE_TITLE)).not.toHaveAttribute('aria-disabled', 'true');
  await expect(insertButtonOf(page, ICON_TITLE)).toHaveCount(1);
  await expect(cardOfApp(page, NO_ID).first().locator('.ins')).toHaveCount(0);

  // nothing was written, and the page holds no inline body: every attribute value and text node under #list
  expect(await taskWrites(page)).toEqual([]);
  expect(await rawList(page)).toBe(seeded);
  expect(JSON.parse(seeded)).toEqual(list);
  const everything = await page.locator('#list').evaluate((root) => {
    const out = [];
    const walk = (node) => {
      if (node.nodeType === 3) out.push(node.nodeValue);
      if (node.nodeType === 1) {
        for (const a of node.attributes) out.push(a.value);
        for (const c of node.childNodes) walk(c);
      }
    };
    walk(root);
    return out.join('\n');
  });
  for (const body of BODIES) expect(everything, `an inline body (${body.slice(0, 8)}…) is in the page`).not.toContain(body);
  expect(everything).not.toContain('data:');
});

test('LI2. a confirmed Delete removes the inline card with an Undo that brings it back byte for byte', async ({ page }) => {
  await open(page, { putFail: 'files' });
  const seeded = await rawList(page);
  const seededItem = JSON.stringify(JSON.parse(seeded).find((t) => t.title === ICON_TITLE));
  const menu = await openCardMenu(page, ICON_TITLE);
  await itemMenu(menu, 'Delete').click();
  const dialog = askDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(WORDS.inlineDelete);
  await expect(dialog.getByRole('button', { name: WORDS.inlineDeleteCancel, exact: true })).toBeFocused(); // the safe answer holds the focus
  // Changes on purpose in v1.3.8: Export joins the question as its middle button (Keep and Delete were the two)
  await expect(dialog.locator('.dlg-actions button')).toHaveText([WORDS.inlineDeleteCancel, 'Export', WORDS.inlineDeleteConfirm]);
  expect(await rawList(page), 'nothing is deleted before the answer').toBe(seeded);
  await dialog.getByRole('button', { name: WORDS.inlineDeleteConfirm, exact: true }).click();
  await expect(toastOf(page)).toHaveText(`${WORDS.deleted(ICON_TITLE)}Undo`);
  await titlesAre(page, 'active', [ONLY_TITLE]);
  expect((await storedList(page)).map((t) => t.title)).toEqual([ONLY_TITLE, PLAIN_TITLE]);
  await undoButton(page).click();
  await titlesAre(page, 'active', [ICON_TITLE, ONLY_TITLE]);
  expect(await rawList(page), 'the list is the seed again').toBe(seeded);
  expect(JSON.stringify((await storedList(page)).find((t) => t.title === ICON_TITLE)), 'the item\'s JSON equals the seed\'s').toBe(seededItem);
  await expect(cardOfApp(page, ICON_TITLE).first().locator('.inline-mark')).toHaveText(WORDS.notStored);
});

test('LI3. Keep deletes nothing; a confirmed Delete without Undo is gone after a reload', async ({ page }) => {
  await open(page, { putFail: 'files' });
  const seeded = await rawList(page);
  let menu = await openCardMenu(page, ONLY_TITLE);
  await itemMenu(menu, 'Delete').click();
  await askDialog(page).getByRole('button', { name: WORDS.inlineDeleteCancel, exact: true }).click();
  await expect(askDialog(page)).toHaveCount(0);
  await storeIdle(page); // a delete that Keep wrongly started would be written by now
  expect(await rawList(page)).toBe(seeded);
  await titlesAre(page, 'active', [ICON_TITLE, ONLY_TITLE]);
  await expect(toastOf(page), 'Keep says nothing').toHaveCount(0);

  menu = await openCardMenu(page, ONLY_TITLE);
  await itemMenu(menu, 'Delete').click();
  await askDialog(page).getByRole('button', { name: WORDS.inlineDeleteConfirm, exact: true }).click();
  await expect(toastOf(page)).toHaveText(`${WORDS.deleted(ONLY_TITLE)}Undo`);
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  await titlesAre(page, 'active', [ICON_TITLE]);
  expect((await storedList(page)).map((t) => t.title)).toEqual([ICON_TITLE, PLAIN_TITLE]);
});

test('LI4. another card of the same list changes and is stored; the inline cards stay byte for byte', async ({ page }) => {
  await open(page, { putFail: 'files' });
  const seeded = JSON.parse(await rawList(page));
  await completedSummary(page).click();
  await expect(chkOf(page, PLAIN_TITLE)).toBeChecked();
  await chkOf(page, PLAIN_TITLE).click({ timeout: 5000 });
  await expect(toastOf(page)).toHaveText(`${WORDS.uncompleted}Undo`);
  await titlesAre(page, 'active', [ICON_TITLE, ONLY_TITLE, PLAIN_TITLE]);
  let stored = await storedList(page);
  expect(stored.find((t) => t.title === PLAIN_TITLE).completed).toBe(false);
  expect(JSON.stringify(stored[0])).toBe(JSON.stringify(seeded[0]));
  expect(JSON.stringify(stored[1])).toBe(JSON.stringify(seeded[1]));
  await chkOf(page, PLAIN_TITLE).click();
  await expect(toastOf(page)).toHaveText(`${WORDS.completed(PLAIN_TITLE)}Undo`);
  await titlesAre(page, 'completed', [PLAIN_TITLE]);
  stored = await storedList(page);
  expect(stored.find((t) => t.title === PLAIN_TITLE).completed).toBe(true);
  expect(JSON.stringify(stored[0])).toBe(JSON.stringify(seeded[0]));
  expect(JSON.stringify(stored[1])).toBe(JSON.stringify(seeded[1]));
});

test('LI5. while the files move the cards say so and refuse with that reason; once they have moved the cards are writable with no reload', async ({ page }) => {
  await open(page, { holdComplete: 'files' }, { withLive: true }); // v1.4.2: with an Active task with no files, whose picker lists the others
  const first = cardOfApp(page, ICON_TITLE).first();
  await expect(first.locator('.inline-mark')).toHaveText(WORDS.moving);
  await expect.poll(() => heldCount(page)).toBeGreaterThanOrEqual(1);
  // while the puts are held: the reason is the moving one
  const box = chkOf(page, ICON_TITLE);
  await expect(box).toHaveAttribute('aria-disabled', 'true');
  await expect(box).toHaveAccessibleDescription(WORDS.movingReason);
  await box.click({ force: true });
  await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.movingReason); // Changes on purpose in v1.9.0: Report this
  // Changes on purpose in v1.4.2: the move controls say the same while the files move, and the cards' picker entries are disabled with it
  await expectMoveRefused(page, [ICON_TITLE, ONLY_TITLE], WORDS.movingReason, LIVE_TITLE, { quick: true });
  // release at once (a put's deadline is 10 s), and the move finishes
  await releaseHeld(page);
  await expect(first.locator('.inline-mark')).toHaveCount(0);
  await expect(box).not.toHaveAttribute('aria-disabled', 'true');
  const stored = await storedList(page);
  expect(JSON.stringify(stored), 'the data moved out of the list').not.toContain('dataURL');
  expect(stored[0].iconId).toMatch(/^f_[a-z0-9]+$/);
  // v1.4.2: the move controls are writable too, with no reload: the first card's ↑ is only "Already at the top", ⇄ lists the plain card
  await expect(topButtonOf(page, ONLY_TITLE)).not.toHaveAttribute('aria-disabled', 'true');
  await expect(swapButtonOf(page, ICON_TITLE)).not.toHaveAttribute('aria-disabled', 'true');
  await expect(topButtonOf(page, ICON_TITLE)).toHaveAttribute('title', WORDS.atTop);
  // writable without a reload
  await box.click();
  await expect(toastOf(page)).toHaveText(`${WORDS.completed(ICON_TITLE)}Undo`);
  await titlesAre(page, 'completed', [ICON_TITLE, PLAIN_TITLE]);
  expect((await fakeLog(page, 'deletes')).filter((id) => String(id).startsWith('f_')), 'the move deleted no file record').toEqual([]);
});

test('LI6. the question has Export: it downloads every task with its files and the question stays open, Keep keeps the focus, Esc deletes nothing (v1.3.8)', async ({ page }) => {
  await open(page, { putFail: 'files' });
  const seeded = await rawList(page);
  const menu = await openCardMenu(page, ICON_TITLE);
  await itemMenu(menu, 'Delete').click();
  const dialog = askDialog(page);
  await expect(dialog).toBeVisible();
  const keep = dialog.getByRole('button', { name: WORDS.inlineDeleteCancel, exact: true });
  await expect(keep).toBeFocused();
  // Export: a download of the whole list, the inline files included (they were never in storage), and the question is still there with the focus where it was left
  const got = await downloadOf(page, () => dialog.getByRole('button', { name: 'Export', exact: true }).click());
  expect(got.name).toMatch(/^todo-list-\d{4}-\d{2}-\d{2}\.json$/);
  const exported = JSON.parse(got.text);
  expect(exported.tasks.map((t) => t.title)).toEqual(JSON.parse(seeded).map((t) => t.title));
  await expect(dialog, 'Export leaves the question open').toBeVisible();
  await expect(toastOf(page)).toContainText('Exported todo-list-');
  expect(await rawList(page), 'nothing is deleted by Export').toBe(seeded);
  // Esc is the safe answer: nothing is deleted
  await keep.focus();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await storeIdle(page);
  expect(await rawList(page)).toBe(seeded);
  await titlesAre(page, 'active', [ICON_TITLE, ONLY_TITLE]);
});
