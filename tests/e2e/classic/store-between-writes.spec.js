// v1.1.2 (brief item 2, "the two between-writes cases"): another 1.1 tab writes the seal and then the list, and its two
// writes do not land in this tab's view at the same moment. Classic reads again after 250 ms before it declares a mismatch,
// on load and inside a commit. The page under test runs on a PAUSED clock, so the 250 ms timer fires only when the test
// says so (`page.clock.runFor(250)`): `install()` alone would let time flow and the timer would fire in real time.
//
// Each case has a control that skips the list write: after runFor(250) the prompt (or the marker) is there, so the window the
// case is about is known to be exercised.
//
// The "inside a mutation" cases run twice. In the first variant the page under test hears the other tab's seal write as a `storage`
// event, starts the re-read decision on its own, and the click is queued behind it. In the second (`holdStale`, the same helper as
// store-two-tabs) the page's `storage` events are stopped, so the click is the first thing in this tab that meets the mismatch:
// the commit's own branch (queue, re-read after 250 ms) is what runs. The test asserts `storeDeciding === false` just before the
// click and one queued commit just after it.
//
// Details: `page.clock` is the context's clock, so the second page is paused too (it has no app: a stylesheet as a document,
// and its writes are plain localStorage.setItem calls through page.evaluate). `pauseAt`'s time is later than `install`'s.
// Playwright's own waitForFunction polls with requestAnimationFrame, which the paused clock holds back, so everything here
// polls from the test side with expect.poll over page.evaluate (never with a wait that swallows its timeout).

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { sealOf } from '../../helpers/seal.js';
import { LOADED, PUT_BACK, answer, holdStale, plainOriginPage, raw, seedSealed, storedRaw, task, writeKey } from './store-support.js';

guard();

const L1 = () => [task('t_bw1', 'One'), task('t_bw2', 'Two')];
const L2 = () => [task('t_bw1', 'One'), task('t_bw2', 'Two'), task('t_bw3', 'Three, from the other tab')];

/** Install the fake clock and pause it a second later (before the page's first document). */
async function pausedClock(page) {
  const t0 = new Date('2026-12-06T12:00:00.000Z');
  await page.clock.install({ time: t0 });
  await page.clock.pauseAt(new Date(t0.getTime() + 1000));
}

/** The computed cursor of the first element that `selector` matches in `page`. */
const cursorOf = (page, selector) => page.evaluate((sel) => getComputedStyle(document.querySelector(sel)).cursor, selector);

/** Poll from the test side until `fn` (run in the page) is truthy. */
const poll = (page, fn, arg) => expect.poll(() => page.evaluate(fn, arg), { timeout: 10_000 }).toBeTruthy();
const holds = (page, key, value) => poll(page, ([k, v]) => localStorage.getItem(k) === v, [key, value]);
const loaded = (page) => poll(page, () => state.loaded === true);

test.describe('on load', () => {
  /** Seed hw.tasks = L1 with the seal of L2, start the load on a paused clock, and wait until it has read the list. */
  async function startLoad({ page, context }) {
    await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: LOADED, 'hw.tasks': raw(L1()), 'hw.tasksSeal': sealOf(raw(L2())) } });
    const dialogs = answer(page, false);
    await pausedClock(page);
    await page.goto(CLASSIC_URL);
    // the load has read the list (L1) and waits for the 250 ms re-read: not loaded, no marker
    await poll(page, () => state.tasks.length === 2 && state.loaded === false);
    expect(await page.evaluate(() => state.loaded)).toBe(false);
    expect(await storedRaw(page, 'hw.tasksSealBroken')).toBeUndefined();
    const other = await plainOriginPage(context);
    return { dialogs, other };
  }

  test('a seal and a list caught between their two writes are not reported: no marker, no prompt, the list is adopted', async ({ page, context }) => {
    const { dialogs, other } = await startLoad({ page, context });
    await writeKey(other, 'hw.tasks', raw(L2())); // the other tab's list lands
    await holds(page, 'hw.tasks', raw(L2()));
    await page.clock.runFor(250); // the re-read now matches the seal
    await loaded(page);
    expect(dialogs).toEqual([]);
    expect(await storedRaw(page, 'hw.tasksSealBroken')).toBeUndefined();
    expect(await storedRaw(page, 'hw.tasksSeal')).toBe(sealOf(raw(L2())));
    expect(await storedRaw(page)).toBe(raw(L2())); // nothing was written over it
    expect(await page.evaluate(() => state.tasks.map((t) => t.title))).toEqual(['One', 'Two', 'Three, from the other tab']);
    expect(await page.evaluate(() => state.unreadable)).toBe(false);
  });

  test('control: when the list never lands, the re-read declares the mismatch: the marker is written, the list is resealed', async ({ page, context }) => {
    const { dialogs } = await startLoad({ page, context });
    await page.clock.runFor(250);
    await loaded(page);
    expect(dialogs).toEqual([]); // on load there is no prompt: a marker and a notice
    expect(Number(await storedRaw(page, 'hw.tasksSealBroken'))).toBeGreaterThan(0);
    expect(await storedRaw(page, 'hw.tasksSeal')).toBe(sealOf(raw(L1())));
    expect(await storedRaw(page)).toBe(raw(L1())); // the list itself is not written
  });
});

for (const stale of [false, true]) test.describe(stale ? 'inside a mutation, in a tab held stale (the commit meets the mismatch itself)' : 'inside a mutation', () => {
  /** A loaded page with L1 sealed, on a paused clock, and the second page; then the other tab writes its seal only. */
  async function startMutation({ page, context }) {
    await seedSealed(page, L1());
    if (stale) await holdStale(page); // before the page's first document
    const dialogs = answer(page, false);
    await pausedClock(page);
    await page.goto(CLASSIC_URL);
    await loaded(page);
    const other = await plainOriginPage(context);
    await writeKey(other, 'hw.tasksSeal', sealOf(raw(L2()))); // the other tab's first write: the seal of its list
    await holds(page, 'hw.tasksSeal', sealOf(raw(L2())));
    // a tab that hears the seal write starts deciding on its own (the event may land a moment after the value); a tab held stale
    // never does, so its click is the first thing to meet the mismatch
    if (stale) expect(await page.evaluate(() => storeDeciding)).toBe(false);
    else await poll(page, () => storeDeciding === true);
    // the mutation: the checkbox of "One" (deleteTask has its own confirm, which would be a dialog here)
    await page.evaluate(() => document.querySelector('#todoList .todo-item .check').click());
    // it is pending: queued, nothing written, nothing asked, the busy state shown
    expect(await page.evaluate(() => storeQueue.length)).toBe(1);
    expect(await page.evaluate(() => document.body.classList.contains('busy'))).toBe(true);
    // and shows it: the progress cursor on New Task and on a card's checkbox
    expect(await cursorOf(page, '#newItemBtn')).toBe('progress');
    expect(await cursorOf(page, '#todoList .todo-item .check')).toBe('progress');
    expect(await storedRaw(page)).toBe(raw(L1()));
    expect(dialogs).toEqual([]);
    return { dialogs, other };
  }

  test('a mutation issued between the other tab\'s seal write and its list write is applied after the re-read: no prompt, nothing lost', async ({ page, context }) => {
    const { dialogs, other } = await startMutation({ page, context });
    await writeKey(other, 'hw.tasks', raw(L2())); // the list lands
    await holds(page, 'hw.tasks', raw(L2()));
    await page.clock.runFor(250);
    await poll(page, () => storeQueue.length === 0 && !storeDeciding);
    expect(dialogs).toEqual([]);
    expect(await storedRaw(page, 'hw.tasksSealBroken')).toBeUndefined();
    const stored = JSON.parse(await storedRaw(page));
    expect(stored.map((t) => t.title)).toEqual(['One', 'Two', 'Three, from the other tab']); // the other tab's task is there
    expect(stored[0].completed).toBe(true); // and the mutation applied to the list read then
    expect(stored[1].completed).toBe(false);
    expect(await storedRaw(page, 'hw.tasksSeal')).toBe(sealOf(await storedRaw(page)));
    expect(await page.evaluate(() => document.body.classList.contains('busy'))).toBe(false);
    expect(await page.evaluate(() => state.tasks.map((t) => t.title))).toEqual(['One', 'Two', 'Three, from the other tab']);
  });

  test('control: when the list never lands, the re-read declares the mismatch and asks "Put back"', async ({ page, context }) => {
    const { dialogs } = await startMutation({ page, context });
    await page.clock.runFor(250);
    // the question is a dialog of the page (R2); the paused clock holds back the rAF that a locator click waits for, so the test
    // looks and clicks from the page
    await poll(page, () => document.getElementById('putBackDialog').open);
    expect(await page.evaluate(() => document.getElementById('putBackText').textContent)).toMatch(PUT_BACK);
    expect(dialogs).toEqual([]); // no browser dialog
    // "Keep the other tab's list": the stored list stays L1's text, now sealed, and the waiting mutation runs on it, in the click's own task
    await page.evaluate(() => document.getElementById('putBackKeepBtn').click());
    await poll(page, () => storeQueue.length === 0 && !storeDeciding);
    const stored = JSON.parse(await storedRaw(page));
    expect(stored.map((t) => t.title)).toEqual(['One', 'Two']);
    expect(stored[0].completed).toBe(true);
  });
});
