// An event that goes over while the page is open (v1.4.0, the brief's EO1 to EO5): "past" is derived at each draw, never stored, so the list's one timer
// (the earlier of the next local midnight and the smallest event end, plus a second) moves a card from Active to Past with no storage write of any key.
//
// Every test installs the page's clock (`page.clock.install`, before the `goto`: the timers must run, and the test moves them with `runFor`,
// `fastForward` and `setSystemTime`) a few seconds before an instant it names, in local time (`new Date(y, m, d, h, mi, s)`). The list is built here
// (no fixture: the instants are the point). Real mode at `REAL_URL`, no WebGL. DST is `time-dst.test.js`'s: no Chromium e2e could fail a gap or an overlap row.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   EO1  the clock armed at midnight only (the card stays in Active at 14:00:02)
//   EO5  no `visibilitychange` handler (the card stays in Active when the page is shown again)
//   EO6  the Data tab not registered with the page's clock (the row stays at 0 and Clear stays disabled)

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { STORAGE_SPY, spyLog } from '../classic/store-support.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { DATA_WORDS } from '../../../src/ui/data-model.js';
import { cardOfApp, cardTitles, noWebGL, openData, pastSummary, seedList, storeIdle, waitBooted } from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });
const titlesAre = (page, section, expected) => expect.poll(() => cardTitles(page, section), { message: `the ${section} cards` }).toEqual(expected);
const taskWrites = async (page) => (await spyLog(page)).filter((w) => w.key === 'hw.tasks' || w.key === 'hw.tasksSeal');

/**
 * Seed `list`, install the clock at `now` (a Date) and open `/` with the Storage spy; resolves once the boot is ready and the store idle (the first load's
 * own writes are done, so the spy's log is the baseline).
 */
async function openAt(page, list, now, { before = null } = {}) {
  await seedList(page, list);
  await page.addInitScript(STORAGE_SPY);
  if (before !== null) await page.addInitScript(before);
  await page.clock.install({ time: now });
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
}

const eventsOf = () => [
  item('t_two', 'Ends at two', { kind: 'event', due: '2026-12-19', dueTime: '13:00', endTime: '14:00', location: 'Room 9' }),
  item('t_eve', 'Evening', { kind: 'event', due: '2026-12-19', dueTime: '18:00', endTime: '19:00' }),
  item('t_task', 'A task', { due: '2026-12-19' }),
];

test('EO1. an event ending at 14:00 moves to Past at 14:00:01 with no storage write of any key', async ({ page }) => {
  await openAt(page, eventsOf(), new Date(2026, 11, 19, 13, 59, 30));
  await titlesAre(page, 'active', ['Ends at two', 'Evening', 'A task']);
  await expect(page.locator('#active-count')).toHaveText('3');
  await expect(pastSummary(page)).toHaveText(WORDS.pastSummary(0));
  const baseline = await spyLog(page);
  const listWrites = (await taskWrites(page)).length;

  await page.clock.runFor(32_000); // 14:00:02: past the end and the second after it
  await titlesAre(page, 'active', ['Evening', 'A task']);
  await titlesAre(page, 'past', ['Ends at two']);
  await expect(page.locator('#active-count')).toHaveText('2');
  await expect(pastSummary(page)).toHaveText(WORDS.pastSummary(1));
  await pastSummary(page).click();
  const card = cardOfApp(page, 'Ends at two').first();
  await expect(card.locator('.evtag')).toHaveText('Past event');
  await expect(card.getByRole('button')).toHaveText(['Edit', '⋯']); // over, not dismissed: nothing to Dismiss or Restore
  await expect(page.locator('#progress-text'), 'an event never counts in x / y').toHaveText('0 / 1 done');
  // past is derived, never stored: nothing was written, of any key
  await storeIdle(page);
  expect(await spyLog(page), 'the clock writes nothing').toEqual(baseline);
  expect((await taskWrites(page)).length).toBe(listWrites);
  // the item is as it was seeded: not completed
  const stored = JSON.parse(await page.evaluate(() => localStorage.getItem('hw.tasks')));
  expect(stored.find((t) => t.id === 't_two')).toMatchObject({ completed: false });
});

test('EO2. a start-only event is over at its start and a date-only event at the next midnight (fastForward past it)', async ({ page }) => {
  const list = [
    item('t_start', 'Starts at two', { kind: 'event', due: '2026-12-19', dueTime: '14:00' }),
    item('t_day', 'All day', { kind: 'event', due: '2026-12-19' }),
    item('t_keep', 'Next week', { kind: 'event', due: '2026-12-26' }),
  ];
  await openAt(page, list, new Date(2026, 11, 19, 13, 59, 30));
  await titlesAre(page, 'active', ['Starts at two', 'All day', 'Next week']);
  const baseline = await spyLog(page);
  await page.clock.runFor(32_000); // 14:00:02
  await titlesAre(page, 'active', ['All day', 'Next week']);
  await titlesAre(page, 'past', ['Starts at two']);
  // the all-day event lasts to the end of its date
  await page.clock.fastForward('10:00:00'); // 00:00:02 on Sunday the 20th: the midnight timer fires
  await titlesAre(page, 'active', ['Next week']);
  await titlesAre(page, 'past', ['Starts at two', 'All day']);
  await expect(page.locator('#active-count')).toHaveText('1');
  await expect(pastSummary(page)).toHaveText(WORDS.pastSummary(2));
  await storeIdle(page);
  expect(await spyLog(page), 'neither wrote anything').toEqual(baseline);
});

test('EO3. an overnight event stays Active at 23:30 and is Past at 01:00:01', async ({ page }) => {
  const list = [item('t_night', 'Game night', { kind: 'event', due: '2026-12-19', dueTime: '22:00', endTime: '01:00' })];
  await openAt(page, list, new Date(2026, 11, 19, 23, 30, 0));
  await titlesAre(page, 'active', ['Game night']);
  await page.clock.runFor('30:00'); // 00:00:00 on the 20th: its date has changed, the event has not ended
  await titlesAre(page, 'active', ['Game night']);
  await page.clock.runFor('59:00'); // 00:59:00
  await titlesAre(page, 'active', ['Game night']);
  await page.clock.runFor('01:02'); // 01:00:02, a second after the end
  await titlesAre(page, 'past', ['Game night']);
  await titlesAre(page, 'active', []);
  await expect(page.locator('#active-count')).toHaveText('0');
});

test('EO4. a dismissed upcoming event loses ↺ Restore at its end', async ({ page }) => {
  const list = [item('t_fair', 'Career fair', { kind: 'event', due: '2026-12-19', dueTime: '14:00', endTime: '15:00', completed: true, completedAt: 1 })];
  await openAt(page, list, new Date(2026, 11, 19, 14, 59, 30));
  await titlesAre(page, 'past', ['Career fair']);
  await pastSummary(page).click();
  const card = cardOfApp(page, 'Career fair').first();
  await expect(card.getByRole('button', { name: WORDS.restoreLabel('Career fair'), exact: true })).toBeVisible();
  await expect(card.locator('.evtag')).toHaveText('Dismissed');
  await page.clock.runFor(32_000); // 15:00:02
  await expect(card.getByRole('button', { name: WORDS.restoreLabel('Career fair'), exact: true })).toHaveCount(0);
  await expect(card.getByRole('button')).toHaveText(['Edit', '⋯']);
  await expect(card.locator('.evtag'), 'still dismissed').toHaveText('Dismissed');
  await titlesAre(page, 'past', ['Career fair']);
});

test('EO5. a page that was hidden when the event ended catches up when it is shown again', async ({ page }) => {
  // a getter for `document.visibilityState` the test steers (an init script: the page's own listeners see it)
  const stub = () => {
    window.__visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => window.__visibility });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__visibility !== 'visible' });
  };
  await openAt(page, eventsOf(), new Date(2026, 11, 19, 13, 59, 30), { before: stub });
  await titlesAre(page, 'active', ['Ends at two', 'Evening', 'A task']);
  await page.evaluate(() => { window.__visibility = 'hidden'; });
  await page.clock.setSystemTime(new Date(2026, 11, 19, 14, 5, 0)); // moves `Date`, fires no timer: the page slept past the end
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await titlesAre(page, 'active', ['Ends at two', 'Evening', 'A task']); // nothing has drawn
  await page.evaluate(() => {
    window.__visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await titlesAre(page, 'active', ['Evening', 'A task']);
  await titlesAre(page, 'past', ['Ends at two']);
  await expect(page.locator('#active-count')).toHaveText('2');
});

test('EO6. Settings > Data open while an event ends: the events row and Clear past & dismissed events follow the list\'s clock, with no reopen (FX10-3)', async ({ page }) => {
  await openAt(page, eventsOf(), new Date(2026, 11, 19, 13, 59, 30));
  const dialog = await openData(page, 'completed');
  const row = dialog.locator('.completed-text').nth(1);
  const clear = dialog.getByRole('button', { name: DATA_WORDS.clearEvents, exact: true });
  await expect(row).toHaveText('Past & dismissed events: 0');
  await expect(clear).toHaveAttribute('aria-disabled', 'true');
  await expect(clear).toHaveAttribute('title', DATA_WORDS.nothingToClear);
  await page.clock.runFor(32_000); // 14:00:02: the first event is over
  await expect(row).toHaveText('Past & dismissed events: 1');
  await expect(clear).not.toHaveAttribute('aria-disabled', 'true');
  await expect(clear).not.toHaveAttribute('title', /./);
});
