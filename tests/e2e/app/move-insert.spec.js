// The insert line of the new app's list (v1.4.2, brief items 6, 7, 9 and 10, tests MI1 to MI7): `＋ New task here` under each live card, the dialog it opens ("New task at
// position N") and where the new item goes. Real mode at `/`, lists built here with `seedList`, the Storage spy on.
//
// The interleaved list is `Alpha, Xray ✓, Bravo, Yankee ✓, Charlie` (✓ completed): ids `t_a`, `t_x`, `t_b`, `t_y`, `t_c`. `insertAt` tries `before` first: a task made under
// Alpha lands right before Bravo in the stored list (after the completed Xray) and shows right after Alpha.
//
// Playwright's WebKit cannot store a Blob in IndexedDB: the store is read-only there, so MI1, the only `@smoke` test, only reads the lines (it writes nothing). The two
// touch tests (MI5's custom contexts) are Chromium only: Firefox rejects `isMobile`, and WebKit has no touch emulation here.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   MI1  the lines drawn under a sort; the `.card:focus-within` z-index dropped (the next card paints over a focused pill)
//   MI2  `{ top: true }` kept instead of the line's place (the task goes first); `insertPlace` with `after` tried first (stored `t_a, Delta, t_x, ...`)
//   MI4  `dropPlace` instead of `insertPlace`
//   MI5  the touch rule outside `(hover: none)`; the pill centred on touch (the next card's bar covers it at 1024 x 768)

import { test, expect } from '@playwright/test';
import { guard, createGuard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { STORAGE_SPY, spyLog } from '../classic/store-support.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { TASK_WORDS } from '../../../src/ui/task-model.js';
import {
  cardOfApp, cardTitles, completedSummary, insertButtonOf, insertOf, moreOf, noWebGL, pastSummary, scrollToTop, seedList, storedList, storeIdle, taskDialog, untestable, waitBooted,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the pre2 fails and the store is read-only (first-load)";
const NOW = new Date(2026, 11, 19, 10, 0, 0);

async function openList(page, { now = NOW } = {}) {
  await page.addInitScript(STORAGE_SPY);
  await page.clock.setFixedTime(now);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
}

const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const undoButton = (page) => page.locator('.toast').getByRole('button', { name: 'Undo', exact: true });
const rawList = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];
const titlesAre = (page, section, expected) => expect.poll(() => cardTitles(page, section), { message: `the ${section} cards` }).toEqual(expected);
// a seeded entry is named by its id (`t_a`), a new task or an id-less one by its title
const storedIdsAre = (page, expected) => expect.poll(async () => (await storedList(page)).map((t) => (t !== null && typeof t === 'object' ? (/^t_[a-z]{1,2}$/.test(t.id) ? t.id : t.title) : null)), { message: 'the stored order' }).toEqual(expected);
const taskWrites = async (page) => (await spyLog(page)).filter((w) => w.key === 'hw.tasks' || w.key === 'hw.tasksSeal');
const isTouch = (page) => page.evaluate(() => matchMedia('(hover: none)').matches);
const fieldsOf = (dialog) => ({
  title: dialog.getByRole('textbox', { name: 'Title', exact: true }),
  save: dialog.getByRole('button', { name: 'Save', exact: true }),
  cancel: dialog.getByRole('button', { name: 'Cancel', exact: true }),
  event: dialog.getByRole('button', { name: 'Event', exact: true }),
});

const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });
const done = (id, title) => item(id, title, { completed: true, completedAt: 1757450100000 });
const INTERLEAVED = () => [item('t_a', 'Alpha'), done('t_x', 'Xray'), item('t_b', 'Bravo'), done('t_y', 'Yankee'), item('t_c', 'Charlie')];
const standup = (extra = {}) => item('t_s', 'Standup', { kind: 'event', due: '2026-12-19', dueTime: '14:00', endTime: '15:00', ...extra });
const retro = () => item('t_r', 'Retro', { kind: 'event', due: '2026-12-18', dueTime: '09:00', endTime: '10:00' });

/** What a point of the page is, as the line's pill sees it: `{ box, centreHit, hitAt(x, y) }` for the pill of a card's line. */
async function pillOf(page, title) {
  return insertButtonOf(page, title).evaluate((btn) => {
    const r = btn.getBoundingClientRect();
    const ins = btn.closest('.ins').getBoundingClientRect();
    const card = btn.closest('li.card').getBoundingClientRect();
    return {
      x: r.x, y: r.y, width: r.width, height: r.height, insTop: ins.top, insBottom: ins.bottom, cardX: card.x, cardWidth: card.width,
      centre: { x: r.x + r.width / 2, y: r.y + r.height / 2 },
    };
  });
}

/** Whether the element at the viewport point is (inside) the card's pill. */
const pillHit = (page, title, x, y) => insertButtonOf(page, title).evaluate((btn, p) => {
  const hit = document.elementFromPoint(p.x, p.y);
  return hit !== null && btn.contains(hit);
}, { x, y });

// ---------- MI1: the lines ----------

test('MI1. one line under each live unique card, shown on hover and on Tab focus (always on a touch screen), above the next card when focused; none under other cards or in a sorted, searched or filtered list @smoke', async ({ page }, testInfo) => {
  const { blobs } = await seedList(page, [item('t_a', 'Alpha'), item('t_b', 'Bravo'), item('t_c', 'Charlie'), done('t_d', 'Finished'), retro()]);
  await openList(page);
  if (!blobs) untestable(testInfo, NO_BLOB); // the lines are drawn and shown in a read-only store too; nothing below writes
  await completedSummary(page).click();
  await pastSummary(page).click();
  await expect(page.locator('#list .active-cards .ins'), 'one per live unique card').toHaveCount(3);
  for (const title of ['Alpha', 'Bravo', 'Charlie']) {
    const btn = insertButtonOf(page, title);
    await expect(btn).toHaveCount(1);
    await expect(btn).toHaveText(WORDS.insertHere);
    await expect(btn).toHaveAccessibleName(WORDS.insertLabel(title));
  }
  await expect(page.locator('#list .completed-cards .ins, #list .past-cards .ins'), 'none under a completed task or a Past event').toHaveCount(0);

  const touch = await isTouch(page);
  const pill = insertButtonOf(page, 'Bravo');
  const line = cardOfApp(page, 'Bravo').first().locator('.ins');
  const opacity = () => pill.evaluate((el) => getComputedStyle(el).opacity);
  await page.mouse.move(0, 0);
  if (touch) {
    // no hover on this screen: the lines are shown at rest and hit (MI5 owns the touch sizes)
    await expect.poll(opacity).toBe('1');
    const p = await pillOf(page, 'Bravo');
    expect(await pillHit(page, 'Bravo', p.centre.x, p.centre.y), 'a shown line is hit').toBe(true);
  } else {
    await expect.poll(opacity, 'at rest the pill is invisible').toBe('0');
    const p = await pillOf(page, 'Bravo');
    expect(await pillHit(page, 'Bravo', p.centre.x, p.centre.y), 'and not what a click would reach').toBe(false);
    await line.hover();
    await expect.poll(opacity, 'hovering the line shows it').toBe('1');
    const q = await pillOf(page, 'Bravo');
    expect(await pillHit(page, 'Bravo', q.centre.x, q.centre.y), 'and it can be hit').toBe(true);
    await page.mouse.move(0, 0);
    await expect.poll(opacity).toBe('0');
  }

  // Tab focus (no hover): ⋯ is the last control of the bar, the line's pill the next stop; `:focus-within` shows it
  await moreOf(page, 'Bravo').focus();
  await page.keyboard.press('Tab');
  await expect(pill).toBeFocused();
  await expect.poll(opacity, 'a focused pill is shown').toBe('1');
  // and the focused card paints over the next one: the pill's lowest pixel is the pill, not Charlie's card (item 10's z-index)
  const p = await pillOf(page, 'Bravo');
  expect(await pillHit(page, 'Bravo', p.centre.x, p.y + p.height - 1), 'the bottom of a focused pill is not hidden by the next card').toBe(true);

  // a sort, a search or a type removes the lines (the order has no meaning there)
  await page.mouse.move(0, 0);
  await scrollToTop(page); // v1.5.3: the block above the list
  await page.getByRole('button', { name: 'More options', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Search tasks…/ }).click();
  await expect(page.locator('#search-bar')).toBeVisible();
  await page.getByRole('combobox', { name: 'Sort', exact: true }).selectOption('title');
  await expect(page.locator('#list .ins'), 'a sort').toHaveCount(0);
  await page.getByRole('combobox', { name: 'Sort', exact: true }).selectOption('manual');
  await expect(page.locator('#list .active-cards .ins')).toHaveCount(3);
  await page.getByRole('searchbox', { name: 'Search tasks', exact: true }).fill('a');
  await expect(page.locator('#list .ins'), 'a search').toHaveCount(0);
  await page.getByRole('searchbox', { name: 'Search tasks', exact: true }).fill('');
  await expect(page.locator('#list .active-cards .ins')).toHaveCount(3);
  await page.getByRole('combobox', { name: 'Filter by type', exact: true }).selectOption('tasks');
  await expect(page.locator('#list .ins'), 'a type').toHaveCount(0);
  expect(await taskWrites(page), 'looking at the lines writes nothing').toEqual([]);
});

// ---------- MI2 to MI4: the place of the new task ----------

test('MI2. the line under Alpha: "New task at position 2", Save puts Delta before Bravo in the list and right after Alpha on screen; the focus returns to the line; Undo', async ({ page }) => {
  await seedList(page, INTERLEAVED());
  await openList(page);
  const seeded = await rawList(page);
  await insertOf(page, 'Alpha');
  const dialog = taskDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.newAtTitle(2));
  await expect(dialog).toHaveAccessibleName('New task at position 2');
  const f = fieldsOf(dialog);
  await expect(f.title).toBeFocused();
  // Cancel first: nothing is written and the focus returns to the line
  await f.cancel.click();
  await expect(dialog).toHaveCount(0);
  await expect(insertButtonOf(page, 'Alpha'), 'the focus goes back to the line that opened it').toBeFocused();
  expect(await taskWrites(page)).toEqual([]);

  await insertOf(page, 'Alpha');
  await expect(dialog).toBeVisible();
  await f.title.fill('Delta');
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toHaveText(`${WORDS.added('Delta')}Undo`);
  // `insertAt` tries `before` first: right before Bravo, after the completed Xray
  await storedIdsAre(page, ['t_a', 't_x', 'Delta', 't_b', 't_y', 't_c']);
  await titlesAre(page, 'active', ['Alpha', 'Delta', 'Bravo', 'Charlie']);
  const list = await storedList(page);
  expect(list.map((t) => t.title)).toEqual(['Alpha', 'Xray', 'Delta', 'Bravo', 'Yankee', 'Charlie']);
  expect(list.filter((t) => t.title !== 'Delta').map((t) => JSON.stringify(t)), 'the other entries are untouched').toEqual(JSON.parse(seeded).map((t) => JSON.stringify(t)));
  expect(list[2].id).toMatch(/^t_/);
  await expect(insertButtonOf(page, 'Alpha'), 'the focus is back on Alpha\'s line').toBeFocused();
  await undoButton(page).click();
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Charlie']);
  expect(await rawList(page), 'Undo leaves the list as it was').toBe(seeded);
});

test('MI3. the last card\'s line puts the new task after it; with Event pressed the heading says "New event at position 4" and the event goes there too', async ({ page }) => {
  await seedList(page, INTERLEAVED());
  await openList(page);
  await insertOf(page, 'Charlie');
  const dialog = taskDialog(page);
  await expect(dialog).toHaveAccessibleName('New task at position 4');
  const f = fieldsOf(dialog);
  await f.title.fill('Echo');
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toHaveText(`${WORDS.added('Echo')}Undo`);
  await storedIdsAre(page, ['t_a', 't_x', 't_b', 't_y', 't_c', 'Echo']);
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Charlie', 'Echo']);

  // an event from the same line: the heading follows the Task | Event segment, the place stays
  await insertOf(page, 'Charlie');
  await expect(dialog).toHaveAccessibleName('New task at position 4');
  await f.event.click();
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.newEventAtTitle(4));
  await expect(dialog).toHaveAccessibleName('New event at position 4');
  await dialog.getByLabel('Date', { exact: true }).fill('2026-12-19'); // an event needs a date (the dialog's date field is empty from a line: it keeps the task's)
  await f.title.fill('Meetup');
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toHaveText(`${WORDS.added('Meetup')}Undo`);
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Charlie', 'Meetup', 'Echo']);
  const list = await storedList(page);
  expect(list.map((t) => t.title)).toEqual(['Alpha', 'Xray', 'Bravo', 'Yankee', 'Charlie', 'Meetup', 'Echo']);
  expect(list[5].kind).toBe('event');
});

test('MI4. an id-less card has no line, and the line above it puts the new task right after its own card', async ({ page }) => {
  const anon = { title: 'Anon', due: '', description: '', completed: false };
  await seedList(page, [item('t_a', 'Alpha'), anon, item('t_b', 'Bravo')]);
  await openList(page);
  await titlesAre(page, 'active', ['Alpha', 'Anon', 'Bravo']);
  await expect(cardOfApp(page, 'Anon').first().locator('.ins'), 'no line under a card with no id').toHaveCount(0);
  await expect(page.locator('#list .ins')).toHaveCount(2);
  await insertOf(page, 'Alpha');
  const dialog = taskDialog(page);
  await expect(dialog).toHaveAccessibleName('New task at position 2');
  const f = fieldsOf(dialog);
  await f.title.fill('Delta');
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  // the next card can't be named (it has no id): the new task goes right after Alpha
  await storedIdsAre(page, ['t_a', 'Delta', 'Anon', 't_b']);
  await titlesAre(page, 'active', ['Alpha', 'Delta', 'Anon', 'Bravo']);
});

// ---------- MI5: the touch sizes ----------

test('MI5. on a touch screen the lines are shown at rest, at least 24 px tall and inside the gap, centred on a phone; a tap opens the dialog', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'the mobile project is the touch project at 390 px');
  await seedList(page, INTERLEAVED());
  await openList(page);
  expect(await isTouch(page)).toBe(true);
  for (const title of ['Alpha', 'Bravo', 'Charlie']) {
    const pill = insertButtonOf(page, title);
    await expect(pill).toBeVisible();
    expect(await pill.evaluate((el) => getComputedStyle(el).opacity), `${title}: shown at rest`).toBe('1');
    const p = await pillOf(page, title);
    expect(p.height, `${title}: at least 24 px tall (WCAG 2.5.8)`).toBeGreaterThanOrEqual(24);
    expect(p.y, `${title}: inside the gap`).toBeGreaterThanOrEqual(p.insTop - 0.5);
    expect(p.y + p.height, `${title}: inside the gap`).toBeLessThanOrEqual(p.insBottom + 0.5);
    expect(Math.abs(p.centre.x - (p.cardX + p.cardWidth / 2)), `${title}: centred on a phone`).toBeLessThanOrEqual(2);
    expect(await pillHit(page, title, p.centre.x, p.centre.y), `${title}: its centre is the pill`).toBe(true);
  }
  await insertButtonOf(page, 'Alpha').tap();
  const dialog = taskDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleName('New task at position 2');
});

/** A touch context of Chromium (`hasTouch` and `isMobile`) at a size, guarded and without WebGL, with `list` seeded and `/` open: resolves `{ context, page, guard }`. */
async function touchContext(browser, testInfo, size, list) {
  const { baseURL, locale } = testInfo.project.use;
  const context = await browser.newContext({ baseURL, viewport: size, hasTouch: true, isMobile: true, locale, deviceScaleFactor: 1 });
  const handle = createGuard({ origin: baseURL }).attach(context);
  await handle.ready;
  await noWebGL(context);
  const page = await context.newPage();
  await seedList(page, list);
  await openList(page);
  return { context, page, guard: handle };
}

for (const [width, height] of [[1024, 768], [768, 1024]]) {
  test(`MI5. a touch screen of ${width} x ${height}: the lines are shown at rest and the pill above an event card and above a task card is hit at its centre and opens the dialog by a tap`, async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'the context sets its own size and touch, so one Chromium project runs it (Firefox rejects isMobile)');
    const { context, page, guard: handle } = await touchContext(browser, testInfo, { width, height }, [item('t_a', 'Alpha'), item('t_b', 'Bravo'), standup(), item('t_c', 'Charlie')]);
    try {
      expect(await isTouch(page), `${width} x ${height} matches (hover: none)`).toBe(true);
      await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Standup', 'Charlie']);
      // the line under Alpha is above Bravo (a task card) and the line under Bravo above Standup (an event card with the longest bar): neither bar covers the pill
      for (const [title, position] of [['Alpha', 2], ['Bravo', 3]]) {
        const pill = insertButtonOf(page, title);
        await expect(pill).toBeVisible();
        expect(await pill.evaluate((el) => getComputedStyle(el).opacity), `${title}: shown at rest`).toBe('1');
        const p = await pillOf(page, title);
        expect(p.height).toBeGreaterThanOrEqual(24);
        // the whole height of the pill at its centre column, not only its middle row: the next card's bar starts a few pixels above that card's top edge
        for (const y of [p.y + 3, p.centre.y, p.y + p.height - 3]) {
          expect(await pillHit(page, title, p.centre.x, y), `${title}: the next card's bar does not cover the pill (y ${Math.round(y - p.y)} of ${Math.round(p.height)})`).toBe(true);
        }
        await pill.tap();
        const dialog = taskDialog(page);
        await expect(dialog).toHaveAccessibleName(`New task at position ${position}`);
        await fieldsOf(dialog).cancel.tap();
        await expect(dialog).toHaveCount(0);
      }
    } finally {
      await context.close();
      handle.assertClean();
    }
  });
}

test('MI5. a touch screen of 561 x 900: the pill is hit at its left quarter (the right end can sit under an event\'s bar, the accepted overlap)', async ({ browser }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the context sets its own size and touch, so one Chromium project runs it (Firefox rejects isMobile)');
  const { context, page, guard: handle } = await touchContext(browser, testInfo, { width: 561, height: 900 }, [item('t_a', 'Alpha'), standup(), item('t_c', 'Charlie')]);
  try {
    expect(await isTouch(page)).toBe(true);
    await titlesAre(page, 'active', ['Alpha', 'Standup', 'Charlie']);
    const p = await pillOf(page, 'Alpha');
    expect(await pillHit(page, 'Alpha', p.x + p.width / 4, p.centre.y), 'the pill\'s left quarter is the pill').toBe(true);
    await insertButtonOf(page, 'Alpha').tap({ position: { x: p.width / 4, y: p.height / 2 } });
    await expect(taskDialog(page)).toHaveAccessibleName('New task at position 2');
  } finally {
    await context.close();
    handle.assertClean();
  }
});

// ---------- MI6 and MI7: N, and 320 px ----------

test('MI6. N with the focus on a line still opens New task, and the item goes to the top', async ({ page }) => {
  await seedList(page, INTERLEAVED());
  await openList(page);
  await insertButtonOf(page, 'Bravo').focus();
  await page.keyboard.press('n');
  const dialog = taskDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.newTitle);
  const f = fieldsOf(dialog);
  await f.title.fill('Zulu');
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  await storedIdsAre(page, ['Zulu', 't_a', 't_x', 't_b', 't_y', 't_c']);
  await titlesAre(page, 'active', ['Zulu', 'Alpha', 'Bravo', 'Charlie']);
  await storeIdle(page);
});

test('MI7. at 320 px the lines add no sideways scroll and the pill stays inside the viewport', async ({ page }) => {
  await seedList(page, [item('t_a', 'Alpha'), standup(), item('t_b', 'A rather long title that has to wrap on a very narrow screen, with more words after it'), item('t_c', 'Charlie')]);
  await openList(page);
  await page.setViewportSize({ width: 320, height: 700 });
  await expect(page.locator('#list .ins')).toHaveCount(4);
  const m = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    pills: [...document.querySelectorAll('#list .ins-btn')].map((el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right }; }),
  }));
  expect(m.scrollWidth, 'the page scrolls sideways').toBeLessThanOrEqual(m.clientWidth);
  for (const p of m.pills) {
    expect(p.left).toBeGreaterThanOrEqual(0);
    expect(p.right).toBeLessThanOrEqual(m.clientWidth);
  }
});
