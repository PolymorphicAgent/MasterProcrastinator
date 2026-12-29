// The keyboard reorder of the new app's list (v1.4.2, brief items 7 to 9, tests MS1 to MS10): the bar's ↑ Move to top and ⇄ Swap with…, the card ⋯ menu's Move to top, Move to
// bottom and Swap with…, the picker, and every refusal with its reason. Real mode at `/`, lists built here with `seedList` (no fixture of its own), the Storage spy on.
//
// The bar's ↑ and ⇄ are `display: none` at 560 px and narrower (the `mobile` project, 390 px, runs this file too): there every step goes through ⋯ by `support.js`'
// `moveTopOf`, `swapOf` and `pickSwap`, which use the bar where it is shown and ⋯ where it is not, and return the control they used; the focus assertions name that
// control (↑ or ⇄ in desktop and tablet, ⋯ in mobile).
//
// The interleaved list is `Alpha, Xray ✓, Bravo, Yankee ✓, Charlie` (✓ completed): ids `t_a`, `t_x`, `t_b`, `t_y`, `t_c`. A move writes the same objects in a new order: every
// entry's JSON is unchanged, only the order differs ("nothing stamped").
//
// Playwright's WebKit cannot store a Blob in IndexedDB: the store is read-only there (first-load), so MS1, the only `@smoke` test of the file, runs reduced there (an `untestable`
// annotation, gated on `canStoreBlob`); the other tests run in the three Chromium projects.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   MS2   the refocus of `restoreFocus` dropped (the focus falls to the body when the card moves)
//   MS4   the picker built from the drawn view instead of the fresh facts (a held card is listed: MS7 fails too)
//   MS4b  the .menu grid column or the label span's min-width / overflow-wrap or the hint's `flex: none` dropped (a 60-character unbroken title widens the picker, its hints leave the menu)
//   MS5   the sort rule of `moveFacts` dropped (↑ and ⇄ enabled under a due date sort); the dim rule of list.css dropped (opacity 1)
//   MS6   the first twin accepted (`moveRepeated` for the second one only)
//   MS7   `canMove` taken from the section instead of the model (a held card keeps its buttons)
//   MS10  `top` as `before: [first active id]` (bulk299 lands at index 1, after the completed bulk000)
//   MS12  `preventScroll` after a pick only (the wheel step is undone); `preventScroll` on every close (Escape leaves ⋯ behind the header)

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { STORAGE_SPY, spyLog } from '../classic/store-support.js';
import { WORDS } from '../../../src/ui/list-model.js';
import {
  canStoreBlob, cardOfApp, cardTitles, completedSummary, insertButtonOf, insertOf, moreOf, moveTopOf, noWebGL, openCardMenu, pastSummary, pickSwap, seedApp, seedFixtureLocal, seedList,
  storedList, storeIdle, swapButtonOf, swapEntry, swapOf, topButtonOf, untestable, waitBooted,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the pre2 fails and the store is read-only (first-load)";
const NOW = new Date(2026, 11, 19, 10, 0, 0);
const NARROW = 560; // the width at and below which the bar's ↑ and ⇄ are `display: none` (the menu has them)

/** Fix the clock (`now`; null leaves the real one), then open `/` with the Storage spy on and wait for the ready boot. */
async function openList(page, { now = NOW, install = false } = {}) {
  await page.addInitScript(STORAGE_SPY);
  if (install) await page.clock.install({ time: now });
  else if (now !== null) await page.clock.setFixedTime(now);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
}

const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const undoButton = (page) => page.locator('.toast').getByRole('button', { name: 'Undo', exact: true });
const rawList = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];
const titlesAre = (page, section, expected) => expect.poll(() => cardTitles(page, section), { message: `the ${section} cards` }).toEqual(expected);
const idsOfStored = async (page) => (await storedList(page)).map((t) => (t !== null && typeof t === 'object' ? (t.id ?? null) : null));
const storedIdsAre = (page, expected) => expect.poll(() => idsOfStored(page), { message: 'the stored order' }).toEqual(expected);
const itemMenu = (menu, name) => menu.getByRole('menuitem', { name, exact: true });
/** The writes to the task list (its seal too) that the spy recorded. */
const taskWrites = async (page) => (await spyLog(page)).filter((w) => w.key === 'hw.tasks' || w.key === 'hw.tasksSeal');
/** Whether the viewport is wider than the 560 px rule: the bar shows ↑ and ⇄ (else ⋯ holds them). */
const wide = (page) => page.viewportSize().width > NARROW;
/** The JSON of every entry of a stored list, sorted: two lists with the same entries in another order are equal (nothing was stamped, nothing lost or added). */
const entriesOf = (raw) => JSON.parse(raw).map((t) => JSON.stringify(t)).sort();

/** An item as v2 and classic store it. */
const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });
const done = (id, title) => item(id, title, { completed: true, completedAt: 1757450100000 });
/** The interleaved list of the brief: `Alpha, Xray ✓, Bravo, Yankee ✓, Charlie`. */
const INTERLEAVED = () => [item('t_a', 'Alpha'), done('t_x', 'Xray'), item('t_b', 'Bravo'), done('t_y', 'Yankee'), item('t_c', 'Charlie')];
const SEEDED_IDS = ['t_a', 't_x', 't_b', 't_y', 't_c'];
/** An event that is live at NOW (Sat 2026-12-19 10:00): 14:00 to 15:00 that day. */
const standup = (extra = {}) => item('t_s', 'Standup', { kind: 'event', due: '2026-12-19', dueTime: '14:00', endTime: '15:00', ...extra });
/** An event that is over at NOW: it is drawn in Past & dismissed events. */
const retro = () => item('t_r', 'Retro', { kind: 'event', due: '2026-12-18', dueTime: '09:00', endTime: '10:00' });

/** The texts of a card's bar buttons (the DOM order; a `display: none` button is in it) and their accessible names. */
async function barOf(page, title, section = 'active') {
  const ul = { active: 'active-cards', completed: 'completed-cards', past: 'past-cards' }[section];
  const card = page.locator(`#list .${ul} li.card`).filter({ has: page.getByRole('heading', { name: title, exact: true }) }).first();
  return card.locator('.acts button').evaluateAll((els) => els.map((el) => ({ text: el.textContent, label: el.getAttribute('aria-label') })));
}

// ---------- MS1: the bars ----------

test('MS1. a live card has ↑ and ⇄ in its bar, in order; a completed task and a Past event have neither; 560 px and narrower hides them and ⋯ has them @smoke', async ({ page }, testInfo) => {
  const { blobs } = await seedList(page, [item('t_a', 'Alpha'), item('t_b', 'Bravo'), standup(), done('t_d', 'Finished'), retro()]);
  await openList(page);
  await completedSummary(page).click();
  await pastSummary(page).click();

  // the bars, in DOM order (every project: a `display: none` button is still in the DOM)
  expect(await barOf(page, 'Alpha')).toEqual([
    { text: 'Edit', label: 'Edit Alpha' },
    { text: WORDS.moveTop, label: WORDS.moveTopLabel('Alpha') },
    { text: WORDS.swap, label: WORDS.swapLabel('Alpha') },
    { text: '⋯', label: WORDS.moreActions('Alpha') },
  ]);
  expect(await barOf(page, 'Standup')).toEqual([
    { text: 'Edit', label: 'Edit Standup' },
    { text: WORDS.moveTop, label: WORDS.moveTopLabel('Standup') },
    { text: WORDS.swap, label: WORDS.swapLabel('Standup') },
    { text: WORDS.dismiss, label: WORDS.dismissLabel('Standup') },
    { text: '⋯', label: WORDS.moreActions('Standup') },
  ]);
  for (const [title, section] of [['Finished', 'completed'], ['Retro', 'past']]) {
    const names = (await barOf(page, title, section)).map((b) => b.label);
    expect(names.some((n) => /^(Move to top|Swap with…)/.test(n)), `${title} has neither button`).toBe(false);
  }
  await expect(page.locator('#list .completed-cards .move-top, #list .completed-cards .move-swap, #list .past-cards .move-top, #list .past-cards .move-swap')).toHaveCount(0);

  if (!blobs) {
    // reduced: the store is read-only here (first-load), so every move control is disabled with the store's reason (the first card's ↑ says it too: the base reason comes first)
    untestable(testInfo, NO_BLOB);
    for (const title of ['Alpha', 'Bravo', 'Standup']) {
      await expect(topButtonOf(page, title)).toHaveAttribute('aria-disabled', 'true');
      await expect(topButtonOf(page, title)).toHaveAttribute('title', WORDS.readOnly['first-load']);
      await expect(swapButtonOf(page, title)).toHaveAttribute('aria-disabled', 'true');
      await expect(swapButtonOf(page, title)).toHaveAttribute('title', WORDS.readOnly['first-load']);
    }
    return;
  }

  const isWide = wide(page);
  const touch = await page.evaluate(() => matchMedia('(hover: none)').matches);
  for (const title of ['Alpha', 'Bravo', 'Standup']) {
    const top = topButtonOf(page, title);
    const swap = swapButtonOf(page, title);
    await expect(swap).toHaveAttribute('aria-haspopup', 'menu');
    await expect(swap).toHaveAttribute('aria-expanded', 'false');
    if (isWide) {
      await expect(top).toBeVisible();
      await expect(swap).toBeVisible();
    } else {
      await expect(top, '560 px and narrower: ↑ is display none').toBeHidden();
      await expect(swap).toBeHidden();
      expect(await top.evaluate((el) => getComputedStyle(el).display)).toBe('none');
      expect(await swap.evaluate((el) => getComputedStyle(el).display)).toBe('none');
      // the menu has them
      const menu = await openCardMenu(page, title);
      const items = menu.getByRole('menuitem');
      await expect(items.nth(0)).toHaveText('Move to top');
      await expect(items.nth(1)).toHaveText('Move to bottom');
      await expect(items.nth(2)).toHaveText('Swap with…');
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
    }
  }

  // where the pointer hovers, the bar is shown on hover and on focus (a touch screen always shows it: L12)
  if (isWide && !touch) {
    const acts = cardOfApp(page, 'Bravo').first().locator('.acts');
    const opacity = () => acts.evaluate((el) => getComputedStyle(el).opacity);
    await page.mouse.move(0, 0);
    await expect.poll(opacity, 'at rest the bar is invisible').toBe('0');
    await cardOfApp(page, 'Bravo').first().hover();
    await expect.poll(opacity, 'hover shows it, ↑ and ⇄ with it').toBe('1');
    await page.mouse.move(0, 0);
    await topButtonOf(page, 'Bravo').focus();
    await expect.poll(opacity, 'a focused ↑ shows the bar').toBe('1');
    await swapButtonOf(page, 'Bravo').focus();
    await expect.poll(opacity, 'a focused ⇄ shows the bar').toBe('1');
  }

  // the first card's ↑ (its ⋯ › Move to top in mobile) refuses: "Already at the top"; a visible one is dimmed
  const first = topButtonOf(page, 'Alpha');
  await expect(first).toHaveAttribute('aria-disabled', 'true');
  await expect(first).toHaveAttribute('title', WORDS.atTop);
  if (isWide) {
    await expect(first).toHaveAccessibleDescription(WORDS.atTop);
    expect(await first.evaluate((el) => getComputedStyle(el).opacity), 'a blocked bar button is dimmed').toBe('0.5');
    await expect(topButtonOf(page, 'Bravo')).not.toHaveAttribute('aria-disabled', 'true');
    expect(await topButtonOf(page, 'Bravo').evaluate((el) => getComputedStyle(el).opacity), 'an enabled one is not').toBe('1');
  } else {
    const menu = await openCardMenu(page, 'Alpha');
    await expect(itemMenu(menu, 'Move to top')).toHaveAttribute('aria-disabled', 'true');
    await expect(itemMenu(menu, 'Move to top')).toHaveAttribute('title', WORDS.atTop);
    await expect(itemMenu(menu, 'Move to top')).toHaveAccessibleDescription(WORDS.atTop);
    await page.keyboard.press('Escape');
  }
});

// ---------- MS2 to MS4: the moves ----------

test('MS2. Move to top: the stored order, nothing stamped, the toast, the focus stays on the control used, Undo by the button and by Ctrl+Z restores the list byte for byte', async ({ page }) => {
  await seedList(page, INTERLEAVED());
  await openList(page);
  const seeded = await rawList(page);
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Charlie']);

  const control = await moveTopOf(page, 'Charlie');
  await expect(toastOf(page)).toHaveText(`${WORDS.movedTop('Charlie')}Undo`);
  await expect(toastOf(page)).toHaveText('Moved “Charlie” to the top' + 'Undo'); // the sentence itself, not only `WORDS`
  await storedIdsAre(page, ['t_c', 't_a', 't_x', 't_b', 't_y']);
  await titlesAre(page, 'active', ['Charlie', 'Alpha', 'Bravo']);
  expect(entriesOf(await rawList(page)), 'the same entries, none of them stamped').toEqual(entriesOf(seeded));
  // the focus stays on the control that was used, which has moved with its card (probe 3: `insertBefore` would have dropped it to the body)
  await expect(control, wide(page) ? '↑ keeps the focus' : '⋯ keeps the focus').toBeFocused();
  if (wide(page)) {
    // and Charlie is first now, so its ↑ refuses, and it is not handed to Edit
    await expect(control).toHaveAttribute('aria-disabled', 'true');
    await expect(control).toHaveAttribute('title', WORDS.atTop);
    await expect(control).toBeFocused();
  } else {
    const menu = await openCardMenu(page, 'Charlie');
    await expect(itemMenu(menu, 'Move to top')).toHaveAttribute('aria-disabled', 'true');
    await expect(itemMenu(menu, 'Move to top')).toHaveAttribute('title', WORDS.atTop);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  }

  // Undo by its button
  await undoButton(page).click();
  await storedIdsAre(page, SEEDED_IDS);
  expect(await rawList(page), 'the list is byte for byte the seed').toBe(seeded);
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Charlie']);

  // a redo by the same control, and Ctrl+Z (the focus is on the control, not in a field)
  const again = await moveTopOf(page, 'Charlie');
  await expect(toastOf(page)).toHaveText(`${WORDS.movedTop('Charlie')}Undo`);
  await storedIdsAre(page, ['t_c', 't_a', 't_x', 't_b', 't_y']);
  await expect(again).toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await storedIdsAre(page, SEEDED_IDS);
  expect(await rawList(page), 'the list is byte for byte the seed').toBe(seeded);
  await expect(toastOf(page)).toHaveCount(0);
});

test('MS3. ⋯ › Move to bottom: the stored order; the last card\'s item is disabled; a forced click on a disabled item writes nothing', async ({ page }) => {
  await seedList(page, INTERLEAVED());
  await openList(page);
  const seeded = await rawList(page);
  // Charlie is last in Active (and in the list): "Already at the bottom", and a forced click writes nothing
  let menu = await openCardMenu(page, 'Charlie');
  await expect(itemMenu(menu, 'Move to bottom')).toHaveAttribute('aria-disabled', 'true');
  await expect(itemMenu(menu, 'Move to bottom')).toHaveAttribute('title', WORDS.atBottom);
  await expect(itemMenu(menu, 'Move to bottom')).toHaveAccessibleDescription(WORDS.atBottom);
  await expect(itemMenu(menu, 'Move to top')).not.toHaveAttribute('aria-disabled', 'true');
  await itemMenu(menu, 'Move to bottom').click({ force: true });
  await storeIdle(page);
  expect(await taskWrites(page), 'a disabled item writes nothing').toEqual([]);
  expect(await rawList(page)).toBe(seeded);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  // the menu opens on its three move items, then a separator (the order the brief gives)
  menu = await openCardMenu(page, 'Alpha');
  await expect(menu.getByRole('menuitem').nth(0)).toHaveText('Move to top');
  await expect(menu.getByRole('menuitem').nth(1)).toHaveText('Move to bottom');
  await expect(menu.getByRole('menuitem').nth(2)).toHaveText('Swap with…');
  await expect(menu.getByRole('separator').first()).toBeVisible();
  await expect(itemMenu(menu, 'Move to top'), 'Alpha is first').toHaveAttribute('aria-disabled', 'true');
  await itemMenu(menu, 'Move to bottom').click();
  await expect(toastOf(page)).toHaveText(`${WORDS.movedBottom('Alpha')}Undo`);
  await storedIdsAre(page, ['t_x', 't_b', 't_y', 't_c', 't_a']);
  await titlesAre(page, 'active', ['Bravo', 'Charlie', 'Alpha']);
  expect(entriesOf(await rawList(page)), 'nothing stamped').toEqual(entriesOf(seeded));
  await undoButton(page).click();
  await expect.poll(() => rawList(page), { message: 'Undo restores the list byte for byte' }).toBe(seeded);
});

test('MS4. ⇄ opens the picker (ArrowDown), its heading, name and entries; a pick swaps the two places in the whole list; Undo; Esc returns the focus; ⋯ › Swap with… too', async ({ page }) => {
  await seedList(page, INTERLEAVED());
  await openList(page);
  const seeded = await rawList(page);
  const swap = swapButtonOf(page, 'Alpha');
  const picker = page.getByRole('menu', { name: 'Swap “Alpha” with…', exact: true });
  let control;
  if (wide(page)) {
    // the keyboard: ArrowDown on ⇄ opens it with its first entry focused
    await cardOfApp(page, 'Alpha').first().hover();
    await swap.focus();
    await page.keyboard.press('ArrowDown');
    control = swap;
    await expect(swap).toHaveAttribute('aria-expanded', 'true');
  } else {
    ({ control } = await swapOf(page, 'Alpha'));
  }
  await expect(picker).toBeVisible();
  await expect(picker.getByRole('group', { name: WORDS.swapHeading, exact: true })).toBeVisible();
  const entries = picker.getByRole('menuitem');
  await expect(entries, 'the other live cards, in list order: no completed item, not Alpha itself').toHaveCount(2);
  // the name keeps the space between the label and the hint
  await expect(entries.nth(0)).toHaveAccessibleName(/^Bravo\s+#2$/);
  await expect(entries.nth(1)).toHaveAccessibleName(/^Charlie\s+#3$/);
  await expect(picker.getByRole('menuitem', { name: /^Bravo\s+#2$/ })).toHaveCount(1);
  await expect(entries.first(), 'ArrowDown or the click focuses the first entry').toBeFocused();
  // Esc returns the focus to the control that opened it
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(control).toBeFocused();
  expect(await taskWrites(page)).toEqual([]);

  // a pick: Alpha and Charlie exchange their places in the whole list (Xray, Bravo and Yankee stay where they are)
  await pickSwap(page, 'Alpha', 'Charlie');
  await expect(toastOf(page)).toHaveText(`${WORDS.swapped('Alpha', 'Charlie')}Undo`);
  await storedIdsAre(page, ['t_c', 't_x', 't_b', 't_y', 't_a']);
  await titlesAre(page, 'active', ['Charlie', 'Bravo', 'Alpha']);
  expect(entriesOf(await rawList(page)), 'nothing stamped').toEqual(entriesOf(seeded));
  expect((await taskWrites(page)).map((w) => w.key), 'one write: the seal, then the list').toEqual(['hw.tasksSeal', 'hw.tasks']);
  await undoButton(page).click();
  await storedIdsAre(page, SEEDED_IDS);
  expect(await rawList(page), 'Undo restores the list byte for byte').toBe(seeded);

  // ⋯ › Swap with… opens the picker with ⋯ as its anchor, and Esc returns to ⋯
  const more = moreOf(page, 'Alpha');
  await cardOfApp(page, 'Alpha').first().hover();
  await more.click();
  const menu = page.getByRole('menu', { name: 'More actions for Alpha', exact: true });
  await itemMenu(menu, 'Swap with…').click();
  await expect(picker).toBeVisible();
  await expect(picker.getByRole('menuitem')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(more).toBeFocused();
  expect(await rawList(page)).toBe(seeded);
});

test('MS4b. the picker with a long unbroken title: it does not scroll sideways, the title wraps inside it and every #n hint stays inside the menu', async ({ page }) => {
  const long = `https://docs.example.org/document/d/${'W'.repeat(24)}/edit`.slice(0, 60);
  expect(long).toHaveLength(60);
  await seedList(page, [item('t_a', 'Alpha'), item('t_l', long), item('t_c', 'Charlie')]);
  await openList(page);
  const { picker } = await swapOf(page, 'Alpha');
  await expect(picker).toBeVisible();
  const entries = picker.getByRole('menuitem');
  await expect(entries).toHaveCount(2);
  const metrics = await picker.evaluate((menu) => {
    const box = menu.getBoundingClientRect();
    return {
      scrollWidth: menu.scrollWidth,
      clientWidth: menu.clientWidth,
      hints: [...menu.querySelectorAll('.hint')].map((h) => {
        const r = h.getBoundingClientRect();
        return { text: h.textContent, left: r.left - box.left, right: box.right - r.right };
      }),
    };
  });
  expect(metrics.scrollWidth, 'no sideways scroll').toBeLessThanOrEqual(metrics.clientWidth);
  expect(metrics.hints.map((h) => h.text)).toEqual(['#2', '#3']);
  for (const h of metrics.hints) {
    expect(h.left, `the hint ${h.text} starts inside the menu`).toBeGreaterThanOrEqual(0);
    expect(h.right, `the hint ${h.text} ends inside the menu`).toBeGreaterThanOrEqual(0);
  }
  await expect(entries.nth(0)).toHaveAccessibleName(new RegExp(`^${long.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+#2$`));
});

// ---------- MS5: the refusals under a sort, a search and a type ----------

const MODES = [
  { name: 'a due date sort', reason: WORDS.moveSort, set: async (page) => { await page.getByRole('combobox', { name: 'Sort', exact: true }).selectOption('dueAsc'); } },
  { name: 'a search', reason: WORDS.moveSearch, set: async (page) => { await page.getByRole('searchbox', { name: 'Search tasks', exact: true }).fill('a'); } },
  { name: 'the Events type', reason: WORDS.moveFilter, set: async (page) => { await page.getByRole('combobox', { name: 'Filter by type', exact: true }).selectOption('events'); } },
];

for (const mode of MODES) {
  test(`MS5. under ${mode.name} every move control is disabled with its reason and dimmed, no insert line is drawn, forced clicks write nothing`, async ({ page }) => {
    await seedList(page, [item('t_a', 'Alpha'), standup({ title: 'Standup a' }), item('t_b', 'Bravo'), standup({ id: 't_s2', title: 'Standup b' })]);
    await openList(page);
    const seeded = await rawList(page);
    await page.getByRole('button', { name: 'More options', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Search tasks…/ }).click();
    await expect(page.locator('#search-bar')).toBeVisible();
    // before: the lines are there (Manual order, no query, All types)
    await expect(page.locator('#list .ins')).toHaveCount(4);
    await mode.set(page);
    await expect.poll(async () => (await cardTitles(page, 'active')).length, { message: 'the cards the mode leaves' }).toBeGreaterThan(0);
    const titles = await cardTitles(page, 'active');
    await expect(page.locator('#list .ins'), 'no insert line while the order has no meaning').toHaveCount(0);
    for (const title of titles) {
      const card = cardOfApp(page, title).first();
      for (const [btn, label] of [[topButtonOf(page, title), 'Move to top'], [swapButtonOf(page, title), 'Swap with…']]) {
        await expect(btn, `${title}: ${label}`).toHaveAttribute('aria-disabled', 'true');
        await expect(btn).toHaveAttribute('title', mode.reason);
        if (wide(page)) {
          expect(await btn.evaluate((el) => getComputedStyle(el).opacity), `${title}: ${label} is dimmed`).toBe('0.5');
          await card.hover();
          await btn.click({ force: true });
          await expect(toastOf(page).locator('.toast-text')).toHaveText(mode.reason); // Changes on purpose in v1.9.0: Report this
          await expect(toastOf(page)).toHaveClass(/toast-error/);
        }
      }
      // the menu has the three, each with the reason (the bar's first card does not say "already at the top" here: the base reason comes first)
      const menu = await openCardMenu(page, title);
      for (const name of ['Move to top', 'Move to bottom', 'Swap with…']) {
        await expect(itemMenu(menu, name), `${title}: ${name}`).toHaveAttribute('aria-disabled', 'true');
        await expect(itemMenu(menu, name)).toHaveAttribute('title', mode.reason);
        await expect(itemMenu(menu, name)).toHaveAccessibleDescription(mode.reason);
        await itemMenu(menu, name).click({ force: true });
        await expect(menu, 'a disabled item does not close the menu').toBeVisible();
      }
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
    }
    expect(await taskWrites(page), 'nothing was written').toEqual([]);
    expect(await rawList(page)).toBe(seeded);
  });
}

// ---------- MS6: no id, a shared id ----------

test('MS6. both cards of a repeated id and an id-less card refuse with their reasons, are disabled picker entries and have no insert line', async ({ page }) => {
  const anon = { title: 'No id', due: '', description: '', completed: false };
  await seedList(page, [item('dup', 'Dup first'), item('dup', 'Dup second'), anon, item('t_solo', 'Solo'), item('t_b', 'Bravo')]);
  await openList(page);
  const seeded = await rawList(page);
  await titlesAre(page, 'active', ['Dup first', 'Dup second', 'No id', 'Solo', 'Bravo']);
  for (const [title, reason] of [['Dup first', WORDS.moveRepeated], ['Dup second', WORDS.moveRepeated], ['No id', WORDS.moveNoId]]) {
    await expect(topButtonOf(page, title)).toHaveAttribute('aria-disabled', 'true');
    await expect(topButtonOf(page, title)).toHaveAttribute('title', reason);
    await expect(swapButtonOf(page, title)).toHaveAttribute('aria-disabled', 'true');
    await expect(swapButtonOf(page, title)).toHaveAttribute('title', reason);
    await expect(cardOfApp(page, title).first().locator('.ins'), `${title}: no insert line`).toHaveCount(0);
    const menu = await openCardMenu(page, title);
    for (const name of ['Move to top', 'Move to bottom', 'Swap with…']) {
      await expect(itemMenu(menu, name)).toHaveAttribute('aria-disabled', 'true');
      await expect(itemMenu(menu, name)).toHaveAttribute('title', reason);
      await itemMenu(menu, name).click({ force: true });
    }
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  }
  await expect(cardOfApp(page, 'Solo').first().locator('.ins')).toHaveCount(1);
  await expect(cardOfApp(page, 'Bravo').first().locator('.ins')).toHaveCount(1);
  expect(await page.locator('#list .ins').count(), 'a line under the two unique cards only').toBe(2);

  // the picker of a unique card lists them, disabled with their reasons; a forced click on one writes nothing
  const { picker } = await swapOf(page, 'Solo');
  await expect(picker).toBeVisible();
  for (const [title, reason] of [['Dup first', WORDS.moveRepeated], ['Dup second', WORDS.moveRepeated], ['No id', WORDS.moveNoId]]) {
    const entry = swapEntry(picker, title);
    await expect(entry).toHaveAttribute('aria-disabled', 'true');
    await expect(entry).toHaveAttribute('title', reason);
    await expect(entry).toHaveAccessibleDescription(reason);
    await entry.click({ force: true });
    await expect(picker, 'a disabled entry does not close the picker').toBeVisible();
  }
  await expect(swapEntry(picker, 'Bravo')).not.toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  expect(await taskWrites(page)).toEqual([]);
  expect(await rawList(page)).toBe(seeded);
});

// ---------- MS7: a held card ----------

test('MS7. a card held after being checked off has neither button, no move item in its menu and is not a picker entry', async ({ page }) => {
  await seedList(page, INTERLEAVED());
  await openList(page, { install: true });
  await page.clock.pauseAt(new Date(2026, 11, 19, 10, 1, 0));
  const bravo = cardOfApp(page, 'Bravo').first();
  await bravo.getByRole('checkbox', { name: WORDS.markComplete('Bravo'), exact: true }).click();
  await expect.poll(async () => (await storedList(page)).find((t) => t.title === 'Bravo').completed).toBe(true);
  await expect(bravo).toHaveClass(/\bcompleting\b/);
  await page.clock.runFor(300);
  expect(await cardTitles(page, 'active'), 'still in Active under the hold').toContain('Bravo');
  // the held card is completed: neither button, no move item
  await expect(bravo.locator('.move-top, .move-swap')).toHaveCount(0);
  await expect(bravo.locator('.ins'), 'no insert line under it').toHaveCount(0);
  const menu = await openCardMenu(page, 'Bravo');
  for (const name of ['Move to top', 'Move to bottom', 'Swap with…']) await expect(itemMenu(menu, name)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  // and the picker of another card does not list it
  const { picker } = await swapOf(page, 'Alpha');
  await expect(picker).toBeVisible();
  await expect(picker.getByRole('menuitem')).toHaveCount(1);
  await expect(swapEntry(picker, 'Charlie')).toHaveCount(1);
  await expect(picker.getByRole('menuitem', { name: /^Bravo/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await page.clock.runFor(700);
  await titlesAre(page, 'completed', ['Xray', 'Bravo', 'Yankee']);
});

// ---------- MS8: a read-only store ----------

test('MS8. a read-only store: every move control is disabled with the read-only reason, a line\'s click toasts it and opens nothing, nothing is written', async ({ page }) => {
  await seedFixtureLocal(page, 'v2-future');
  await openList(page);
  const seeded = await rawList(page);
  const reason = WORDS.readOnly['schema-newer'];
  await expect(page.locator('#app-status')).toHaveText('Loaded 2 items. Read-only (schema-newer).');
  for (const title of ['Item with unknown fields', 'Item whose attachment has unknown fields']) {
    await expect(topButtonOf(page, title)).toHaveAttribute('aria-disabled', 'true');
    await expect(topButtonOf(page, title)).toHaveAttribute('title', reason);
    await expect(swapButtonOf(page, title)).toHaveAttribute('aria-disabled', 'true');
    await expect(swapButtonOf(page, title)).toHaveAttribute('title', reason);
    if (wide(page)) {
      await cardOfApp(page, title).first().hover();
      await topButtonOf(page, title).click({ force: true });
      await expect(toastOf(page).locator('.toast-text')).toHaveText(reason); // Changes on purpose in v1.9.0: Report this
    }
    const menu = await openCardMenu(page, title);
    for (const name of ['Move to top', 'Move to bottom', 'Swap with…']) {
      await expect(itemMenu(menu, name)).toHaveAttribute('aria-disabled', 'true');
      await expect(itemMenu(menu, name)).toHaveAttribute('title', reason);
      await itemMenu(menu, name).click({ force: true });
    }
    await page.keyboard.press('Escape');
  }
  // the line: drawn, its click toasts the reason and opens no dialog
  await expect(insertButtonOf(page, 'Item with unknown fields')).toHaveCount(1);
  await insertOf(page, 'Item with unknown fields');
  await expect(toastOf(page).locator('.toast-text')).toHaveText(reason); // Changes on purpose in v1.9.0: Report this
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  expect(await taskWrites(page)).toEqual([]);
  expect(await rawList(page)).toBe(seeded);
});

// ---------- MS9: an event ----------

test('MS9. an Active event is swapped with a task (its picker entry says event) and has a working ↑', async ({ page }) => {
  await seedList(page, [item('t_a', 'Alpha'), standup(), item('t_b', 'Bravo')]);
  await openList(page);
  const seeded = await rawList(page);
  await titlesAre(page, 'active', ['Alpha', 'Standup', 'Bravo']);
  const { control, picker } = await swapOf(page, 'Alpha');
  await expect(picker).toBeVisible();
  await expect(picker.getByRole('menuitem').nth(0)).toHaveAccessibleName(/^Standup\s+#2 · event$/);
  await expect(picker.getByRole('menuitem').nth(1)).toHaveAccessibleName(/^Bravo\s+#3$/);
  await swapEntry(picker, 'Standup').click();
  await expect(toastOf(page)).toHaveText(`${WORDS.swapped('Alpha', 'Standup')}Undo`);
  await storedIdsAre(page, ['t_s', 't_a', 't_b']);
  await titlesAre(page, 'active', ['Standup', 'Alpha', 'Bravo']);
  await expect(control).toBeFocused();
  await undoButton(page).click();
  await storedIdsAre(page, ['t_a', 't_s', 't_b']);
  expect(await rawList(page)).toBe(seeded);
  // the event's own ↑
  await moveTopOf(page, 'Standup');
  await expect(toastOf(page)).toHaveText(`${WORDS.movedTop('Standup')}Undo`);
  await storedIdsAre(page, ['t_s', 't_a', 't_b']);
  expect(entriesOf(await rawList(page))).toEqual(entriesOf(seeded));
});

// ---------- MS10: 300 tasks ----------

test('MS10. 300 stored tasks, 200 live cards: the picker lists 199 in list order and End reaches the last; the swap is one write; Move to top lands before a completed first item', async ({ page }) => {
  await seedApp(page, 'v1-classic-300-tasks');
  await openList(page);
  const seededRaw = await rawList(page);
  const seeded = JSON.parse(seededRaw);
  expect(seeded).toHaveLength(300);
  expect(seeded.filter((t) => t.completed)).toHaveLength(100);
  expect(seeded[0].completed, 'the first stored entry is completed').toBe(true);
  await expect.poll(() => page.locator('#list .active-cards .card').count()).toBe(200);

  const { picker } = await swapOf(page, 'Bulk task 001');
  await expect(picker).toBeVisible();
  const entries = picker.getByRole('menuitem');
  await expect(entries).toHaveCount(199);
  await expect(entries.nth(0)).toHaveAccessibleName(/^Bulk task 002\s+#2$/);
  await expect(entries.nth(1)).toHaveAccessibleName(/^Bulk task 004\s+#3$/);
  await page.keyboard.press('End');
  const last = entries.nth(198);
  await expect(last).toBeFocused();
  await expect(last).toHaveAccessibleName(/^Bulk task 299\s+#200$/);
  expect(await taskWrites(page)).toEqual([]);
  await page.keyboard.press('Enter');
  await expect(toastOf(page)).toHaveText(`${WORDS.swapped('Bulk task 001', 'Bulk task 299')}Undo`);
  await storeIdle(page);
  expect((await taskWrites(page)).map((w) => w.key), 'one write: the seal, then the list').toEqual(['hw.tasksSeal', 'hw.tasks']);
  const after = JSON.parse(await rawList(page));
  expect(after).toHaveLength(300);
  expect(after[1].id).toBe('t_bulk299');
  expect(after[299].id).toBe('t_bulk001');
  expect(after.map((t, i) => (i === 1 || i === 299 ? null : JSON.stringify(t))), 'everything else byte for byte').toEqual(seeded.map((t, i) => (i === 1 || i === 299 ? null : JSON.stringify(t))));

  // Undo puts bulk299 back at index 299; Move to top then stores it at index 0, before the completed first entry (after the swap it was the first live card)
  await undoButton(page).click();
  await expect.poll(async () => (await idsOfStored(page))[299]).toBe('t_bulk299');
  expect(await rawList(page), 'the Undo restored the list byte for byte').toBe(seededRaw);
  await moveTopOf(page, 'Bulk task 299');
  await expect(toastOf(page)).toHaveText(`${WORDS.movedTop('Bulk task 299')}Undo`);
  await expect.poll(async () => (await idsOfStored(page))[0]).toBe('t_bulk299');
  const top = await idsOfStored(page);
  expect(top[1], 'the completed bulk000 follows it').toBe('t_bulk000');
  expect(top).toHaveLength(300);
  expect(new Set(top).size).toBe(300);
});

// v2.0.0 (R1-8-1): the page keeps the sticky header's room for the focus, so a ⋯ under the header must not scroll the page as its menu hands on to the picker:
// that scroll closed the picker at once.
test('MS11. ⋯ › Swap with… with ⋯ just under the header, or partly behind it, keeps the picker open and the page where it is', async ({ page }) => {
  await seedList(page, Array.from({ length: 30 }, (_, i) => item(`t_${i}`, `Task ${i}`)));
  await openList(page);
  const more = moreOf(page, 'Task 12');
  const frames = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  // how far ⋯'s top lies above the header's bottom edge: fully shown inside the header's room, and partly covered
  for (const under of [-4, 10]) {
    // the event of this scroll must have come before the menu opens, or it would close it: under load it can come later than two frames, so it is awaited itself
    await more.evaluate(
      (el, by) =>
        new Promise((done) => {
          const from = window.scrollY;
          document.addEventListener('scroll', () => done(), { once: true });
          window.scrollBy(0, el.getBoundingClientRect().top - (document.querySelector('.app-header').getBoundingClientRect().bottom - by));
          if (window.scrollY === from) done(); // nothing moved: no event will come
        }),
      under
    );
    await frames();
    const box = await more.boundingBox();
    // the mouse at a point, never the locator's click: that one scrolls the button clear first
    await page.mouse.click(box.x + box.width / 2, box.y + box.height - 3);
    const swap = itemMenu(page.getByRole('menu'), 'Swap with…');
    await expect(swap).toBeVisible();
    const at = await page.evaluate(() => window.scrollY);
    const point = await swap.boundingBox();
    await page.mouse.click(point.x + 20, point.y + point.height / 2);
    // two frames: the scroll event of a focus() would have come by then
    await frames();
    await expect(page.getByRole('menu', { name: 'Swap “Task 12” with…', exact: true }), `under ${under}`).toBeVisible();
    expect(await page.evaluate(() => window.scrollY), `under ${under}: the page stays`).toBe(at);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
  }
});

// v2.0.0 (R2-13-1): a scroll closes the menu and gives ⋯ the focus, which must not scroll the page back to it: with the header's room (R1-8-1) one wheel step
// that left ⋯ under the header threw the page up. After Escape the focus still brings ⋯ clear of the header.
test('MS12. a wheel step with the ⋯ menu open closes it and moves the page by the step and no more; Escape brings ⋯ clear of the header', async ({ page }) => {
  await seedList(page, Array.from({ length: 30 }, (_, i) => item(`t_${i}`, `Task ${i}`)));
  await openList(page);
  const more = moreOf(page, 'Task 12');
  const { height } = page.viewportSize();
  const menu = page.getByRole('menu', { name: 'More actions for Task 12', exact: true });
  const scrollY = () => page.evaluate(() => window.scrollY);
  const headerBottom = () => page.evaluate(() => document.querySelector('.app-header').getBoundingClientRect().bottom);
  const frames = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  /** Scroll until ⋯'s top lies `below` px under the header's bottom edge (negative: partly behind it), then open its menu. */
  const openAt = async (below) => {
    // as in MS11: the event of this scroll is awaited itself, before the menu opens
    await more.evaluate(
      (el, by) =>
        new Promise((done) => {
          const from = window.scrollY;
          document.addEventListener('scroll', () => done(), { once: true });
          window.scrollBy(0, el.getBoundingClientRect().top - (document.querySelector('.app-header').getBoundingClientRect().bottom + by));
          if (window.scrollY === from) done(); // nothing moved: no event will come
        }),
      below
    );
    await frames();
    const box = await more.boundingBox();
    // the mouse at a point, never the locator's click: that one scrolls the button clear first
    await page.mouse.click(box.x + box.width / 2, box.y + box.height - 3);
    await expect(menu).toBeVisible();
  };

  // one step leaves ⋯ behind the header; the other takes it out of the view
  for (const step of [60, height]) {
    await openAt(40);
    const at = await scrollY();
    await page.mouse.move(3, height / 2); // left of the menu: the wheel is the page's
    await page.mouse.wheel(0, step);
    await expect(menu).toHaveCount(0);
    await expect.poll(scrollY, { message: `wheel ${step}: the page moves by the step` }).toBe(at + step);
    await frames();
    expect(await scrollY(), `wheel ${step}: and stays`).toBe(at + step);
    await expect(more).toBeFocused();
    await more.evaluate((el) => el.blur());
  }

  await openAt(-10);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(more).toBeFocused();
  const box = await more.boundingBox();
  expect(box.y, 'after Escape ⋯ is clear of the header').toBeGreaterThanOrEqual(await headerBottom());
});
