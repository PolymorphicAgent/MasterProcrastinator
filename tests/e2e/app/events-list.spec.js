// The new app's list with events (v1.4.0, the brief's EL1 to EL12): the event card, the three sections, Dismiss and Restore, the type filter, the
// query, hostile text, Duplicate, inline data, kinds this version doesn't know, a read-only store and Settings > Data's second row.
//
// Real mode at `REAL_URL` on `v2-events` (tests/fixtures/v2-events.json: dated around 2026-12-19 10:00 local, which is `NOW` here and the fixture's own
// `t0`), with the clock fixed by `page.clock.setFixedTime` before the `goto`, so no section changes as the real date passes. The words come from `WORDS`,
// `TASK_WORDS` and `DATA_WORDS` (pure modules, imported instead of copied). Playwright's WebKit cannot store a Blob in IndexedDB: the pre2 fails and the
// store is read-only there, so the tests that write run reduced (an `untestable` annotation, gated on `canStoreBlob`) or skip; EL1 only reads.
//
// What the fixture puts where at NOW (Sat 2026-12-19 10:00), in stored order:
//   Active (11)   Team sync, Library day, Dinner with Sam, Coffee with Alex (undated), Game night (overnight), Spring kickoff, A note from a later version,
//                 the hostile event, Conference trip, Finish problem set, Clean the desk
//   Completed (2) A finished note from a later version, Return library books (completed tasks; a note is a task)
//   Past (4)      Office hours (over), Career fair (dismissed, not over), Study group (dismissed, over), Lab report window (end-only: over at 09:00)
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   EL2  a dismiss that writes no `completedAt`
//   EL5  the filter written at load
//   EL12 targets taken from every past view (the held and the repeated ones too)
//   EL13 the 560 px block's `white-space: nowrap` and `flex-wrap` left out of the bar (Edit and Dismiss break mid-word at 320 and 340 px)

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { STORAGE_SPY, spyLog } from '../classic/store-support.js';
import { fakes, legacy } from '../classic/inline-support.js';
import { DATA_WORDS } from '../../../src/ui/data-model.js';
import { WORDS } from '../../../src/ui/list-model.js';
import {
  bar, canStoreBlob, cardOfApp, cardTitles, completedSummary, dragCard, fixtureLocalOf, noWebGL, openCardMenu, openData, pastSummary, seedApp, seedFixtureLocal, seedList,
  selectBoxOf, selectCard, selectMode, storedList, storedSettings, storeIdle, untestable, waitBooted, withSettings,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const FIXTURE = 'v2-events';
const NOW = new Date(2026, 11, 19, 10, 0, 0);
const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the pre2 fails and the store is read-only (first-load)";

const ACTIVE = [
  'Team sync', 'Library day', 'Dinner with Sam', 'Coffee with Alex', 'Game night', 'Spring kickoff', 'A note from a later version',
  '<img src=x onerror="window.__pwned=1">', 'Conference trip', 'Finish problem set', 'Clean the desk',
];
const COMPLETED = ['A finished note from a later version', 'Return library books'];
const PAST = ['Office hours', 'Career fair', 'Study group', 'Lab report window'];

/** Seed `v2-events` and open `/` at NOW with the Storage spy; resolves `{ blobs, list }` (`list`: the seeded items). */
async function openEvents(page, { local = {}, now = NOW } = {}) {
  const { blobs, list } = await seedApp(page, FIXTURE, { local });
  await page.addInitScript(STORAGE_SPY);
  await page.clock.setFixedTime(now);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  return { blobs, list };
}

/** Click a button of a card's bar: the bar shows on hover (the card is hovered first, as `openEdit` does). */
async function clickBar(page, title, button) {
  await cardOfApp(page, title).first().hover();
  await button.click();
}
const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const undoButton = (page) => page.locator('.toast').getByRole('button', { name: 'Undo', exact: true });
const titlesAre = (page, section, expected) => expect.poll(() => cardTitles(page, section), { message: `the ${section} cards` }).toEqual(expected);
const rawList = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];
const itemOf = async (page, title) => (await storedList(page)).find((t) => t !== null && typeof t === 'object' && t.title === title);
const dismissOf = (page, title) => page.getByRole('button', { name: WORDS.dismissLabel(title), exact: true });
const restoreOf = (page, title) => page.getByRole('button', { name: WORDS.restoreLabel(title), exact: true });
const taskWrites = async (page) => (await spyLog(page)).filter((w) => w.key === 'hw.tasks' || w.key === 'hw.tasksSeal');
const settingsWrites = async (page) => (await spyLog(page)).filter((w) => w.key === 'mp.settings');
const typeSelect = (page) => page.getByRole('combobox', { name: 'Filter by type', exact: true });
/** The ⋯ menu's Filter… item: opens the bar with the type select focused. */
async function openFilter(page) {
  await page.getByRole('button', { name: 'More options', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Filter…/ }).click();
  await expect(page.locator('#search-bar')).toBeVisible();
  await expect(typeSelect(page)).toBeFocused();
}
/** An item as v2 and classic store it. */
const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });
/** `{ dismissed, active, past }` order of the three `ul`s and `details` in `#list`: Active, Completed, Past. */
const sectionOrder = (page) => page.evaluate(() => {
  const list = document.querySelector('#list');
  const at = (sel) => [...list.children].findIndex((el) => el.matches(sel) || el.querySelector(sel) !== null);
  return [at('.active-cards'), at('.completed-cards'), at('.past-cards')];
});

// ---------- EL1: the cards and the sections ----------

test('EL1. the event cards and the three sections, in order, with their counts @smoke', async ({ page }, testInfo) => {
  await openEvents(page);
  await titlesAre(page, 'active', ACTIVE);
  await titlesAre(page, 'completed', COMPLETED);
  await titlesAre(page, 'past', PAST);
  // Active, Completed, Past: in that order in the list
  expect(await sectionOrder(page)).toEqual([0, 1, 2]);
  await expect(page.locator('#list .active-cards')).toHaveAttribute('aria-label', WORDS.activeLabel);
  await expect(page.locator('#list .past-cards')).toHaveAttribute('aria-label', WORDS.pastLabel);
  await expect(page.locator('#list')).toHaveAccessibleName('Tasks and events');
  // the counts: Active leaves completed tasks and past events out, Completed counts tasks, Past counts events; x / y counts tasks only (a note is a task)
  await expect(page.locator('#active-count')).toHaveText('11');
  await expect(completedSummary(page)).toHaveText('Completed (2)');
  await expect(pastSummary(page)).toHaveText(WORDS.pastSummary(4));
  await expect(page.locator('#progress-text')).toHaveText('2 / 5 done');
  await expect(page.locator('#app-status')).toContainText('Loaded 17 items.'); // (WebKit adds the read-only reason)

  // a timed event with a location: the mark, the badge, the tag, the place and the label (no relative text, no overdue or today colour)
  const card = cardOfApp(page, 'Team sync').first();
  await expect(card).toHaveClass(/\bevent\b/);
  await expect(card).not.toHaveClass(/\b(done|past)\b/);
  await expect(card.getByRole('checkbox')).toHaveCount(0);
  await expect(card.locator('img.thumb')).toHaveCount(0);
  await expect(card.locator('.evmark')).toHaveText('◷');
  await expect(card.locator('.evmark')).toHaveAttribute('title', WORDS.eventMark);
  await expect(card.locator('.datebadge')).toHaveAttribute('aria-hidden', 'true');
  await expect(card.locator('.datebadge b')).toHaveText('DEC');
  await expect(card.locator('.datebadge span')).toHaveText('19');
  await expect(card.locator('.evtag')).toHaveText('Event');
  await expect(card.locator('.loc')).toHaveText('📍 Room 204, Engineering Hall');
  await expect(card.locator('.due')).toHaveText('Sat, Dec 19 • 2:00 PM – 4:00 PM');
  await expect(card.locator('.due')).toHaveClass('due');
  for (const word of ['today', 'overdue', 'tomorrow', 'due ']) expect(await card.locator('.due').textContent(), `no "${word}" in an event's label`).not.toContain(word);
  await expect(card.locator('.drag-handle')).toHaveCount(1);
  // Changes on purpose in v1.4.2: an Active event's bar is Edit, ↑ Move to top, ⇄ Swap with…, ✕ Dismiss, ⋯ (the two new buttons are `display: none` at 560 px and
  // narrower, where ⋯ has them, so only the visible ones are in the accessibility tree there: EL13's narrow bar is unchanged)
  expect(await card.locator('.acts button').evaluateAll((els) => els.map((el) => el.textContent)), 'the bar in DOM order').toEqual(['Edit', '↑ Move to top', '⇄ Swap with…', '✕ Dismiss', '⋯']);
  await expect(card.locator('.acts').getByRole('button')).toHaveText(page.viewportSize().width > 560 ? ['Edit', '↑ Move to top', '⇄ Swap with…', '✕ Dismiss', '⋯'] : ['Edit', '✕ Dismiss', '⋯']);
  await expect(card.getByRole('button'), 'and the insert line\'s pill after the bar').toHaveText([...(page.viewportSize().width > 560 ? ['Edit', '↑ Move to top', '⇄ Swap with…', '✕ Dismiss', '⋯'] : ['Edit', '✕ Dismiss', '⋯']), '＋ New task here']);
  // an all-day event and a start-only event
  await expect(cardOfApp(page, 'Library day').first().locator('.due')).toHaveText('Sat, Dec 19');
  await expect(cardOfApp(page, 'Library day').first().locator('.loc')).toHaveCount(0);
  await expect(cardOfApp(page, 'Dinner with Sam').first().locator('.due')).toHaveText('Wed, Dec 23 • 6:00 PM');
  await expect(cardOfApp(page, 'Spring kickoff').first().locator('.due')).toHaveText('Tue, Jan 5, 2027 • 6:00 PM');
  // a task card is unchanged: checkbox, no event parts
  const task = cardOfApp(page, 'Finish problem set').first();
  await expect(task.getByRole('checkbox')).toHaveCount(1);
  await expect(task.locator('.evmark, .datebadge, .evtag')).toHaveCount(0);
  await expect(task.locator('.due')).toHaveText('Dec 21, 2026 • due in 2 days');

  // Past: the over event (no Dismiss, no Restore), the dismissed ones (Restore only while not over), never the strike-through of a done task
  await pastSummary(page).click(); // a closed accordion's cards are out of the accessibility tree
  const over = cardOfApp(page, 'Office hours').first();
  await expect(over).toHaveClass(/\bevent\b.*\bpast\b|\bpast\b.*\bevent\b/);
  await expect(over).not.toHaveClass(/\bdone\b/);
  await expect(over.locator('.evtag')).toHaveText('Past event');
  await expect(over.locator('.evmark')).toHaveText('◷');
  await expect(over.getByRole('button')).toHaveText(['Edit', '⋯']);
  const dismissed = cardOfApp(page, 'Career fair').first();
  await expect(dismissed.locator('.evtag')).toHaveText('Dismissed');
  await expect(dismissed.locator('.evmark')).toHaveText('⊘');
  await expect(dismissed.getByRole('button')).toHaveText(['Edit', '↺ Restore', '⋯']);
  await expect(dismissed.locator('.drag-handle')).toHaveCount(0);
  await expect(cardOfApp(page, 'Study group').first().getByRole('button')).toHaveText(['Edit', '⋯']);

  // the badge's day sits fully inside its box on a phone (the 560 px rule: 12 + 22 px lines in 34 px)
  if (testInfo.project.name === 'mobile') {
    for (const title of ['Team sync', 'Library day']) {
      const [badge, day, month] = await Promise.all(['.datebadge', '.datebadge span', '.datebadge b'].map((sel) => cardOfApp(page, title).first().locator(sel).boundingBox()));
      for (const part of [day, month]) {
        expect(part.y, `${title}: inside the badge (top)`).toBeGreaterThanOrEqual(badge.y - 0.5);
        expect(part.y + part.height, `${title}: inside the badge (bottom)`).toBeLessThanOrEqual(badge.y + badge.height + 0.5);
        expect(part.x + part.width, `${title}: inside the badge (right)`).toBeLessThanOrEqual(badge.x + badge.width + 0.5);
      }
    }
  }
});

// ---------- EL2: Dismiss ----------

test('EL2. Dismiss by keyboard moves the event to Past with a toast and an Undo that gives back completed and completedAt @smoke', async ({ page }, testInfo) => {
  const { blobs, list } = await openEvents(page);
  const seeded = list.find((t) => t.title === 'Team sync');
  const seededRaw = await rawList(page);
  if (!blobs) {
    untestable(testInfo, NO_BLOB);
    await expect(dismissOf(page, 'Team sync')).toHaveAttribute('aria-disabled', 'true');
    await expect(dismissOf(page, 'Team sync')).toHaveAttribute('title', WORDS.readOnly['first-load']);
    await dismissOf(page, 'Team sync').click({ force: true });
    await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.readOnly['first-load']); // Changes on purpose in v1.9.0: Report this
    expect(await rawList(page)).toBe(seededRaw);
    return;
  }
  await dismissOf(page, 'Team sync').focus();
  await expect(dismissOf(page, 'Team sync')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(toastOf(page)).toHaveText(`${WORDS.dismissed('Team sync')}Undo`);
  await titlesAre(page, 'active', ACTIVE.slice(1));
  await titlesAre(page, 'past', ['Team sync', ...PAST]); // the stored order
  // the focus: the same control of the card that took its place (item 10)
  await expect(dismissOf(page, 'Library day'), 'the focus went to the next card\'s Dismiss').toBeFocused();
  await pastSummary(page).click();
  const card = cardOfApp(page, 'Team sync').first();
  await expect(card.locator('.evmark')).toHaveText('⊘');
  await expect(card.locator('.evtag')).toHaveText('Dismissed');
  await expect(card).not.toHaveClass(/\bdone\b/);
  await expect(page.locator('#active-count')).toHaveText('10');
  await expect(pastSummary(page)).toHaveText(WORDS.pastSummary(5));
  await expect(completedSummary(page)).toHaveText('Completed (2)');
  await expect(page.locator('#progress-text'), 'an event never counts in x / y').toHaveText('2 / 5 done');
  const dismissedItem = await itemOf(page, 'Team sync');
  expect(dismissedItem.completed).toBe(true);
  expect(dismissedItem.completedAt, 'completedAt is stored').toBe(NOW.getTime());
  expect(dismissedItem.updatedAt).toBe(NOW.getTime());
  expect((await storedList(page)).map((t) => t.title), 'nothing moved in the stored list').toEqual((JSON.parse(seededRaw)).map((t) => t.title));

  await undoButton(page).click();
  await titlesAre(page, 'active', ACTIVE);
  await titlesAre(page, 'past', PAST);
  const back = await itemOf(page, 'Team sync');
  expect(back.completed).toBe(seeded.completed);
  expect(back.completedAt).toBe(seeded.completedAt);
  expect(JSON.stringify({ ...back, updatedAt: 0 }), 'every other field is as seeded').toBe(JSON.stringify({ ...seeded, updatedAt: 0 }));
  expect(back.updatedAt, 'an undo is a content change: a fresh stamp').toBeGreaterThan(seeded.updatedAt);
  expect(back.updatedAt).toBeGreaterThanOrEqual(dismissedItem.updatedAt);
});

test('EL2b. a dismissed event that had no completedAt gets one, and its Undo leaves none', async ({ page }, testInfo) => {
  const original = item('t_nc', 'No stamp yet', { kind: 'event', due: '2026-12-25', dueTime: '10:00' });
  expect(Object.hasOwn(original, 'completedAt')).toBe(false);
  const { blobs } = await seedList(page, [original, item('t_after', 'After it', { kind: 'event', due: '2026-12-26' })]);
  await page.clock.setFixedTime(NOW);
  await page.addInitScript(STORAGE_SPY);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  if (!blobs) {
    untestable(testInfo, NO_BLOB);
    return;
  }
  await clickBar(page, 'No stamp yet', dismissOf(page, 'No stamp yet'));
  await expect(toastOf(page)).toHaveText(`${WORDS.dismissed('No stamp yet')}Undo`);
  await titlesAre(page, 'past', ['No stamp yet']);
  expect((await itemOf(page, 'No stamp yet')).completedAt).toBe(NOW.getTime());
  await undoButton(page).click();
  await titlesAre(page, 'active', ['No stamp yet', 'After it']);
  const back = await itemOf(page, 'No stamp yet');
  expect(back.completed).toBe(false);
  expect(Object.hasOwn(back, 'completedAt'), 'an absent completedAt is absent again').toBe(false);
});

// ---------- EL3: Restore ----------

test('EL3. Restore puts a dismissed upcoming event back in Active; a dismissed event that is over has none', async ({ page }, testInfo) => {
  const { blobs } = await openEvents(page);
  if (!blobs) {
    untestable(testInfo, NO_BLOB);
    await expect(restoreOf(page, 'Career fair')).toHaveAttribute('aria-disabled', 'true');
    return;
  }
  await expect(restoreOf(page, 'Study group'), 'a dismissed event that is over has no Restore').toHaveCount(0);
  await expect(restoreOf(page, 'Office hours')).toHaveCount(0);
  await pastSummary(page).click();
  await clickBar(page, 'Career fair', restoreOf(page, 'Career fair'));
  await expect(toastOf(page)).toHaveText(`${WORDS.restored('Career fair')}Undo`);
  await titlesAre(page, 'past', ['Office hours', 'Study group', 'Lab report window']);
  await expect.poll(() => cardTitles(page, 'active')).toContain('Career fair');
  const restored = await itemOf(page, 'Career fair');
  expect(restored.completed).toBe(false);
  expect(restored.completedAt).toBeNull();
  await expect(page.locator('#active-count')).toHaveText('12');
  await expect(cardOfApp(page, 'Career fair').first().locator('.evtag')).toHaveText('Event');
  await expect(dismissOf(page, 'Career fair')).toBeVisible();
  await undoButton(page).click();
  await titlesAre(page, 'past', PAST);
  expect((await itemOf(page, 'Career fair')).completed).toBe(true);
});

// ---------- EL4: an undated event ----------

test('EL4. an undated event is in Active with "No date • set a date" and a placeholder badge', async ({ page }) => {
  await openEvents(page);
  const card = cardOfApp(page, 'Coffee with Alex').first();
  await expect(card.locator('.due')).toHaveText('No date • set a date');
  await expect(card.locator('.due')).toHaveClass('due');
  await expect(card.locator('.datebadge b')).toHaveText('---');
  await expect(card.locator('.datebadge span')).toHaveText('?');
  await expect(card.locator('.loc')).toHaveText('📍 Cafe Nero');
  await expect(card.locator('.evtag')).toHaveText('Event');
  expect(await cardTitles(page, 'active')).toContain('Coffee with Alex');
  // an overnight event is still Active at 10:00 on its start day, an end-only one is over
  await expect(cardOfApp(page, 'Game night').first().locator('.due')).toHaveText('Sat, Dec 19 • 10:00 PM – 1:00 AM');
  await pastSummary(page).click();
  await expect(cardOfApp(page, 'Lab report window').first().locator('.evtag')).toHaveText('Past event');
});

// ---------- EL5: the type filter ----------

test('EL5. the type filter: Events and Tasks in the bar, one write of mp.settings, none at load; a reload keeps it; Close resets it; drag is off; sections hide', async ({ page }) => {
  const { blobs } = await openEvents(page);
  await expect(page.locator('#search-bar')).toBeHidden();
  await storeIdle(page); // a write the load queued has landed
  expect(await settingsWrites(page), 'the load writes no mp.settings').toEqual([]);
  await openFilter(page);
  await expect(typeSelect(page)).toHaveValue('all');
  await expect(typeSelect(page).locator('option')).toHaveText(['All types', 'Tasks', 'Events']);
  await expect(page.getByRole('searchbox', { name: 'Search tasks', exact: true })).toHaveAttribute('placeholder', 'Search tasks and events…');
  const mark = (await spyLog(page)).length;
  await typeSelect(page).selectOption('events');
  await titlesAre(page, 'active', ACTIVE.filter((t) => !['A note from a later version', 'Finish problem set', 'Clean the desk'].includes(t)));
  // Events hides the Completed section; Past shows; counts are the sections', not the filter's
  await expect(page.locator('#list details.b-acc:has(.completed-cards)')).toBeHidden();
  await expect(page.locator('#list details.b-acc:has(.past-cards)')).toBeVisible();
  await expect(page.locator('#active-count')).toHaveText('11');
  await expect(pastSummary(page)).toHaveText(WORDS.pastSummary(4));
  if (blobs) {
    await expect.poll(async () => (await storedSettings(page))?.filterType ?? null).toBe('events');
    expect((await spyLog(page)).slice(mark).filter((w) => w.key === 'mp.settings'), 'one write of mp.settings').toHaveLength(1);
  }
  // Tasks hides Past and shows Completed
  await typeSelect(page).selectOption('tasks');
  await titlesAre(page, 'active', ['A note from a later version', 'Finish problem set', 'Clean the desk']);
  await expect(page.locator('#list details.b-acc:has(.past-cards)')).toBeHidden();
  await expect(page.locator('#list details.b-acc:has(.completed-cards)')).toBeVisible();
  await titlesAre(page, 'completed', COMPLETED);
  // All types shows both again
  await typeSelect(page).selectOption('all');
  await titlesAre(page, 'active', ACTIVE);
  await expect(page.locator('#list details.b-acc:has(.completed-cards)')).toBeVisible();
  await expect(page.locator('#list details.b-acc:has(.past-cards)')).toBeVisible();
  if (!blobs) return; // the store is read-only: the choice applies to this page only, nothing is stored to reload

  // a drag is refused while a type is chosen: a toast and nothing written (Chromium only: the mouse drag)
  await typeSelect(page).selectOption('events');
  await expect.poll(async () => (await storedSettings(page))?.filterType ?? null).toBe('events');
  const seeded = await rawList(page);
  const writes = (await taskWrites(page)).length;
  await dragCard(page, 'Team sync', 'Dinner with Sam');
  await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.dragFilter); // Changes on purpose in v1.9.0: Report this
  expect(await rawList(page)).toBe(seeded);
  expect((await taskWrites(page)).length).toBe(writes);

  // a reload keeps the type, with the bar open, and writes no mp.settings at load
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  await expect(page.locator('#search-bar')).toBeVisible();
  await expect(typeSelect(page)).toHaveValue('events');
  await expect(page.locator('#list details.b-acc:has(.completed-cards)')).toBeHidden();
  await storeIdle(page);
  expect(await settingsWrites(page), 'the reload writes no mp.settings').toEqual([]);
  // Close resets the type (and the bar), written once
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('#search-bar')).toBeHidden();
  await titlesAre(page, 'active', ACTIVE);
  await expect.poll(async () => (await storedSettings(page))?.filterType ?? null).toBe('all');
  expect(await settingsWrites(page)).toHaveLength(1);
});

test('EL5b. Active\'s empty text says No matches. while a type filter hides every item, and the empty list still says it is empty (FX10-6)', async ({ page }) => {
  await seedList(page, [item('t_a', 'Task A'), item('t_b', 'Task B')], { local: { 'mp.settings': { filterType: 'events' } } });
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await expect(page.locator('#search-bar')).toBeVisible();
  await expect(page.locator('#list .active-cards .empty')).toHaveText(WORDS.noMatches);
  await typeSelect(page).selectOption('tasks');
  await titlesAre(page, 'active', ['Task A', 'Task B']);
  await expect(page.locator('#list .active-cards .empty')).toBeHidden();
});

// ---------- EL6: the query ----------

test('EL6. the query matches an event\'s location, in Active and in Past', async ({ page }) => {
  await openEvents(page);
  await page.getByRole('button', { name: 'More options', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Search tasks…/ }).click();
  const input = page.getByRole('searchbox', { name: 'Search tasks', exact: true });
  await pastSummary(page).click();
  await input.fill('engineering');
  await titlesAre(page, 'active', ['Team sync']);
  await titlesAre(page, 'past', []);
  await expect(page.locator('#list .past-cards .empty')).toHaveText(WORDS.noMatches);
  await input.fill('student center'); // Career fair (dismissed) in Past
  await titlesAre(page, 'active', []);
  await titlesAre(page, 'past', ['Career fair']);
  await input.fill('CAFE');
  await titlesAre(page, 'active', ['Coffee with Alex']);
  // the counts are the sections', not the matches'
  await expect(page.locator('#active-count')).toHaveText('11');
  await expect(pastSummary(page)).toHaveText(WORDS.pastSummary(4));
  await input.fill('');
  await titlesAre(page, 'active', ACTIVE);
});

// ---------- EL7: hostile text ----------

test('EL7. a hostile event shows as text: no element, no script, the location\'s markup literal', async ({ page }) => {
  await openEvents(page);
  const title = '<img src=x onerror="window.__pwned=1">';
  const card = cardOfApp(page, title).first();
  await expect(card).toBeVisible();
  await expect(card.locator('.title')).toHaveText(title);
  const loc = card.locator('.loc');
  expect(await loc.textContent()).toContain('<b>Room</b>');
  await expect(loc.locator('b'), 'no element made of the location').toHaveCount(0);
  await expect(card.locator('img')).toHaveCount(0);
  await expect(card.locator('.title img')).toHaveCount(0);
  // give an error handler that would exist a turn to run
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
  expect(await page.locator('#list img[src="x"]').count(), 'no img element made of the title').toBe(0);
});

// ---------- EL8: Duplicate ----------

test('EL8. Duplicate of an over event lands in Past, right after the original', async ({ page }, testInfo) => {
  const { blobs } = await openEvents(page);
  if (!blobs) {
    untestable(testInfo, NO_BLOB);
    return;
  }
  await pastSummary(page).click();
  // the card is near the bottom of the page: a click that scrolls it closes the menu, so bring it to the middle first
  await cardOfApp(page, 'Office hours').first().evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const menu = await openCardMenu(page, 'Office hours');
  await menu.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  await expect(toastOf(page)).toHaveText(`${WORDS.duplicated('Office hours (copy)')}Undo`);
  await titlesAre(page, 'past', ['Office hours', 'Office hours (copy)', ...PAST.slice(1)]);
  await titlesAre(page, 'active', ACTIVE);
  const copy = await itemOf(page, 'Office hours (copy)');
  expect(copy).toMatchObject({ kind: 'event', due: '2026-12-18', dueTime: '09:00', endTime: '10:00', location: 'Room 12', completed: false });
  await expect(cardOfApp(page, 'Office hours (copy)').first().locator('.evtag')).toHaveText('Past event');
  await expect(page.locator('#active-count')).toHaveText('11');
  await expect(pastSummary(page)).toHaveText(WORDS.pastSummary(5));
});

// ---------- EL9: an inline event ----------

test('EL9. an event that holds inline data: Dismiss is disabled with the card\'s reason and nothing is written', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const inline = { ...legacy('t_inl', 'Inline event', { atts: [{ name: 'kept.txt', text: 'inline body' }] }), kind: 'event', due: '2026-12-24', dueTime: '10:00' };
  await seedList(page, [inline, item('t_plain', 'Plain event', { kind: 'event', due: '2026-12-25' })]);
  await fakes(page, { putFail: 'files' });
  await page.addInitScript(STORAGE_SPY);
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const seeded = await rawList(page);
  const card = cardOfApp(page, 'Inline event').first();
  await expect(card.locator('.inline-mark')).toHaveText(WORDS.notStored);
  const dismiss = dismissOf(page, 'Inline event');
  await expect(dismiss).toHaveAttribute('aria-disabled', 'true');
  await expect(dismiss).toHaveAttribute('title', WORDS.inline);
  await expect(dismiss).toHaveAccessibleDescription(WORDS.inline);
  await dismiss.click({ force: true });
  await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.inline); // Changes on purpose in v1.9.0: Report this
  await expect(card.locator('.evtag')).toHaveText('Event');
  expect(await rawList(page), 'nothing written').toBe(seeded);
  // the plain event beside it dismisses
  await expect(dismissOf(page, 'Plain event')).not.toHaveAttribute('aria-disabled', 'true');
});

// ---------- EL10: kinds this version doesn't know ----------

test('EL10. a kind: "note" item shows as a task, in Completed when completed', async ({ page }) => {
  await openEvents(page);
  const active = cardOfApp(page, 'A note from a later version').first();
  await expect(active).not.toHaveClass(/\bevent\b/);
  await expect(active.getByRole('checkbox')).toHaveCount(1);
  await expect(active.locator('.evtag, .datebadge, .evmark')).toHaveCount(0);
  await expect(active.locator('.due')).toHaveText('Dec 24, 2026 • due in 5 days');
  await completedSummary(page).click();
  const done = cardOfApp(page, 'A finished note from a later version').first();
  await expect(done).toHaveClass(/\bdone\b/);
  await expect(done.getByRole('checkbox')).toBeChecked();
  expect(await cardTitles(page, 'completed')).toContain('A finished note from a later version');
  expect(await cardTitles(page, 'past')).not.toContain('A finished note from a later version');
});

// ---------- EL11: a read-only store ----------

test('EL11. a newer schema: Dismiss is disabled with the store\'s reason and a click writes nothing', async ({ page }) => {
  // Changes on purpose in v1.4.1: `v2-future` stores `showCreated: true` (created lines on every card); EL11 is not about it, so it seeds `false`
  await seedFixtureLocal(page, 'v2-future', { local: withSettings(fixtureLocalOf('v2-future'), { showCreated: false }) });
  await page.addInitScript(STORAGE_SPY);
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const seeded = await rawList(page);
  const title = 'Item whose attachment has unknown fields';
  const dismiss = dismissOf(page, title);
  await expect(dismiss).toHaveAttribute('aria-disabled', 'true');
  await expect(dismiss).toHaveAttribute('title', WORDS.readOnly['schema-newer']);
  await expect(dismiss).toHaveAccessibleDescription(WORDS.readOnly['schema-newer']);
  await dismiss.click({ force: true });
  await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.readOnly['schema-newer']); // Changes on purpose in v1.9.0: Report this
  await expect(toastOf(page)).toHaveClass(/toast-error/);
  expect(await rawList(page)).toBe(seeded);
  expect(await taskWrites(page)).toEqual([]);
});

// ---------- EL12: Settings > Data ----------

test('EL12. Clear past & dismissed events: the row\'s count, the toast with Undo, Undo restores hw.tasks byte for byte, disabled at 0', async ({ page }, testInfo) => {
  const { blobs } = await openEvents(page);
  if (!blobs) {
    untestable(testInfo, NO_BLOB);
    return;
  }
  const seeded = await rawList(page);
  const dialog = await openData(page, 'completed');
  const row = dialog.locator('.completed-text').nth(1);
  const clear = dialog.getByRole('button', { name: DATA_WORDS.clearEvents, exact: true });
  await expect(row).toHaveText('Past & dismissed events: 4');
  await expect(clear).not.toHaveAttribute('aria-disabled', 'true');
  await clear.click();
  await expect(toastOf(page)).toContainText('Cleared 4 past or dismissed events');
  await expect(undoButton(page)).toBeVisible();
  const after = await storedList(page);
  expect(after.map((t) => t.title), 'the four are gone and nothing else').toEqual(JSON.parse(seeded).map((t) => t.title).filter((t) => !PAST.includes(t)));
  expect(JSON.stringify(after), 'the others are byte for byte').toBe(JSON.stringify(JSON.parse(seeded).filter((t) => !PAST.includes(t.title))));
  await expect(row).toHaveText('Past & dismissed events: 0');
  await expect(clear).toHaveAttribute('aria-disabled', 'true');
  await expect(clear).toHaveAttribute('title', DATA_WORDS.nothingToClear);
  await clear.click({ force: true });
  await expect(page.locator('.toast')).toHaveCount(1); // no second toast
  // Completed tasks are another row: nothing of it changed
  await expect(dialog.locator('.completed-text').first()).toContainText('Completed tasks: 1'); // a note is not counted

  await undoButton(page).click();
  await expect.poll(() => rawList(page), 'the Undo gives the list back byte for byte').toBe(seeded);
  await expect(row).toHaveText('Past & dismissed events: 4');
});

test('EL12b. the inline event and an event that shares an id stay, and the row says why', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const inline = { ...legacy('t_inl', 'Inline past event', { atts: [{ name: 'kept.txt', text: 'inline body' }] }), kind: 'event', due: '2026-12-01', completed: true, completedAt: 1 };
  const list = [
    item('t_gone', 'Gone', { kind: 'event', due: '2026-12-02', completed: true, completedAt: 2 }),
    inline,
    item('t_dup', 'Twin A', { kind: 'event', due: '2026-12-03', completed: true, completedAt: 3 }),
    item('t_dup', 'Twin B', { kind: 'event', due: '2026-12-04', completed: true, completedAt: 4 }),
    item('t_active', 'Still ahead', { kind: 'event', due: '2026-12-30' }),
  ];
  await seedList(page, list);
  await fakes(page, { putFail: 'files' });
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const seeded = await rawList(page);
  const dialog = await openData(page, 'completed');
  const row = dialog.locator('.completed-text').nth(1);
  const clear = dialog.getByRole('button', { name: DATA_WORDS.clearEvents, exact: true });
  await expect(row).toContainText('Past & dismissed events: 1');
  await expect(row).toContainText("1 kept: their files aren't in storage yet.");
  await expect(row).toContainText('2 stay: they share an id with another item; the classic version can delete them.');
  await clear.click();
  await expect(toastOf(page)).toContainText('Cleared 1 past or dismissed event');
  expect((await storedList(page)).map((t) => t.title), 'only the one it can bring back is gone').toEqual(['Inline past event', 'Twin A', 'Twin B', 'Still ahead']);
  await expect(row).toContainText('Past & dismissed events: 0');
  await expect(row).toContainText("1 kept: their files aren't in storage yet.");
  await expect(row).toContainText('2 stay');
  await expect(clear).toHaveAttribute('aria-disabled', 'true');
  await undoButton(page).click();
  await expect.poll(() => rawList(page)).toBe(seeded);
});

// ---------- EL13: the action bar at 320 and 340 px (FX10-4) ----------

test('EL13. the event card\'s action bar never breaks a word at 340 and 320 px: every button is one line', async ({ page }) => {
  await openEvents(page);
  await pastSummary(page).click();
  await completedSummary(page).click();
  for (const width of [360, 340, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const heights = [];
    for (const title of ['Team sync', 'Career fair', 'Return library books']) {
      const card = cardOfApp(page, title).first();
      await card.scrollIntoViewIfNeeded();
      const bar = await card.locator('.acts button').evaluateAll((els) => els.map((el) => ({ name: el.getAttribute('aria-label') ?? el.textContent, h: Math.round(el.getBoundingClientRect().height), lines: el.getClientRects().length, wrap: getComputedStyle(el).whiteSpace })));
      expect(bar.length, `${title}: the bar has buttons`).toBeGreaterThan(1);
      for (const b of bar) {
        expect(b.wrap, `${width} px, ${title}: ${b.name} does not wrap its text`).toBe('nowrap');
        heights.push(b.h);
      }
    }
    expect(Math.max(...heights), `${width} px: every bar button is one line of text (a task card's are 32 px, two lines are 51 px), got ${heights}`).toBeLessThanOrEqual(34);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `${width} px: the page does not scroll sideways`).toBeLessThanOrEqual(0);
  }
});

// ---------- EL14: an event card in select mode (v1.4.3) ----------

test('EL14. an event card in select mode has its box and no mark or bar; events in Active and Past are selected, Complete says it leaves events alone, and leaving brings the mark back (v1.4.3)', async ({ page }, testInfo) => {
  await openEvents(page);
  const seeded = await rawList(page);
  const sync = cardOfApp(page, 'Team sync').first();
  await expect(sync.locator('.evmark')).toBeVisible();
  await expect(selectBoxOf(page, 'Team sync')).toBeHidden(); // outside select mode the box is in the card and not drawn

  await selectMode(page, true);
  // the card of an event: the box in place of the mark; no mark, no checkbox (an event never has one), no action bar, no handle
  await expect(selectBoxOf(page, 'Team sync')).toBeVisible();
  await expect(selectBoxOf(page, 'Team sync')).not.toBeChecked();
  await expect(sync.locator('.evmark')).toBeHidden();
  expect(await sync.locator('.evmark').evaluate((el) => getComputedStyle(el).display)).toBe('none');
  await expect(sync.getByRole('checkbox'), 'only the selection box').toHaveCount(1);
  await expect(sync.locator('.drag-handle')).toBeHidden();
  await expect(sync.getByRole('button', { name: WORDS.dismissLabel('Team sync'), exact: true })).toBeHidden();
  await expect(sync.getByRole('button', { name: 'Edit Team sync', exact: true })).toBeHidden();
  // a task card beside it, for contrast: its Mark complete checkbox is gone too
  await expect(chkOfTask(page, 'Clean the desk')).toBeHidden();

  await selectCard(page, 'Team sync');
  await selectCard(page, 'Library day', { via: 'card' });
  await expect(selectBoxOf(page, 'Team sync')).toBeChecked();
  await expect(selectBoxOf(page, 'Library day')).toBeChecked();
  await expect(bar(page).count).toHaveText('2 selected');
  // two events: Complete leaves events alone, so it is disabled with its reason; Set color and Delete are not; the note is for a mix
  await expect(bar(page).complete).toHaveAttribute('aria-disabled', 'true');
  await expect(bar(page).complete).toHaveAttribute('title', WORDS.bulkOnlyEvents);
  await expect(bar(page).note).toBeHidden();
  await expect(bar(page).color).not.toHaveAttribute('aria-disabled', 'true');
  await expect(bar(page).remove).not.toHaveAttribute('aria-disabled', 'true');
  // a task joins: the note shows and Complete works
  await selectCard(page, 'Clean the desk');
  await expect(bar(page).note).toHaveText(WORDS.bulkEventsNote);
  await expect(bar(page).complete).not.toHaveAttribute('aria-disabled', 'true');
  await expect(bar(page).count).toHaveText('3 selected');

  // a Past event has its box too, and is selectable while its accordion is open
  await pastSummary(page).click();
  await expect(selectBoxOf(page, 'Office hours')).toBeVisible();
  await selectCard(page, 'Office hours');
  await expect(selectBoxOf(page, 'Office hours')).toBeChecked();
  await expect(bar(page).count).toHaveText('4 selected');
  await expect(cardOfApp(page, 'Office hours').first().locator('.evmark')).toBeHidden();
  // closing the accordion drops its card from the selection
  await pastSummary(page).click();
  await expect(bar(page).count).toHaveText('3 selected');

  await selectMode(page, false, { via: 'cancel' });
  await expect(sync.locator('.evmark')).toBeVisible();
  await expect(selectBoxOf(page, 'Team sync')).toBeHidden();
  await expect(cardOfApp(page, 'Clean the desk').first().getByRole('checkbox', { name: WORDS.markComplete('Clean the desk'), exact: true })).toBeVisible();
  // nothing was written by any of it
  if (await canStoreBlob(page)) {
    await storeIdle(page);
    expect(await rawList(page)).toBe(seeded);
    expect(await taskWrites(page)).toEqual([]);
    expect(await settingsWrites(page)).toEqual([]);
  } else {
    untestable(testInfo, NO_BLOB);
  }
});

const chkOfTask = (page, title) => cardOfApp(page, title).first().getByRole('checkbox', { name: WORDS.markComplete(title), exact: true });
