// Reminders with two tabs (v1.8.2, item 3, "Other tabs"; the brief's Tests, "reminders-tabs"): a Pause, a Resume, an unlock or a Turn off in one tab is obeyed by
// every other one, whatever that one had under way. No full schedule may be asked for after the user paused.
//
// The server is `mockReminders` (reminders-support.js) on the context's route, so the network is never used. The clock is the context's (one for all its pages),
// installed at 2026-12-19 10:00: no case waits for a debounce in real time. Tab A is the seed page, tab B a second page of the context; `sentBy(B)` is what B
// itself asked. Desktop only: storage and requests don't depend on the width. "Unfocused" (`document.hasFocus` false) gives a tab the 60 s debounce and the
// 180 s between two sends, so after its load's send its next one can be held back for 3 minutes while the other tab acts.
//
// Mutations each case must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   RT1  another tab's change of the keys not followed by a send
//   RT2  the keys read before the send lock is taken (the send that was waiting goes out in full)
//   RT3  sends without the send lock: the empty one doesn't wait for the full one that is under way
//   RT4  the mode taken from what the page last saw, not from the hold that reads the list
//   RT5  an unlock or a Turn off in another tab not seen
//   RT6  an outdated tab not following
//   RT7, RT8  another tab's Pause or Turn off not finished when that tab is closed offline
//   RT9  another tab's Resume not making this page forget that its empty schedule landed
//   RT10 a page restored from the back/forward cache trusting keys that look as they were

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { holdStale } from '../classic/store-support.js';
import { REMINDER_WORDS as W } from '../../../src/ui/reminders-model.js';
import { ALWAYS_CLASSIC_TEXT, CLASSIC_REMINDER_WORDS as CW } from '../../../src/ui/settings/about.js';
import { noWebGL, storeIdle, waitBooted } from './support.js';
import { ACCESS_KEY, mockReminders, remindersState, remindersStored, seedReminders } from './reminders-support.js';

const NOW = new Date(2026, 11, 19, 10, 0, 0);

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
  await context.clock.install({ time: NOW });
});

guard({ allow: (testInfo) => (testInfo.title.startsWith('RT9. ') ? [{ match: /net::ERR_FAILED/, reason: 'the test aborts the sends of a Pause on purpose' }] : []) });

test.beforeEach(({}, testInfo) => test.skip(testInfo.project.name !== 'desktop', 'storage and requests do not depend on the width (brief v1.8.2, Tests)'));

const item = (id, title) => ({
  id, title, due: '2026-12-24', dueTime: '10:00', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, reminders: [60],
});
const LIST = () => [item('t_a', 'Alpha'), item('t_b', 'Bravo')];

async function openReady(page) {
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
}

/** The schedules this one page asks for from now on: the `reminders` of each PUT. */
function sentBy(page) {
  const sent = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/reminders/schedule') sent.push(JSON.parse(request.postData()).reminders);
  });
  return sent;
}

/** `count` schedules have arrived and the page has nothing under way. */
async function landed(server, page, count) {
  await expect.poll(() => server.count('schedule')).toBe(count);
  await expect.poll(async () => (await remindersState(page)).running).toBe(false);
}

/** A profile in `mode` with tab A ready and its load's send over, then tab B the same. `stale`: B hears no `storage` event. */
async function twoTabs(page, context, { mode = 'on', stale = false } = {}) {
  const server = await mockReminders(context, { now: NOW.getTime() });
  await seedReminders(page, { mode, list: LIST() });
  await openReady(page);
  if (mode !== 'locked') await landed(server, page, 1);
  const other = await context.newPage();
  if (stale) await holdStale(other);
  await openReady(other);
  if (mode !== 'locked') await landed(server, other, 2);
  return { server, other, fromB: sentBy(other) };
}

/** Settings on the Notifications tab: { dialog, panel }. */
async function openTab(page) {
  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await dialog.getByRole('tab', { name: 'Notifications', exact: true }).click();
  return { dialog, panel: dialog.locator('#settings-panel-notifications') };
}

const pauseButton = (panel) => panel.getByRole('button', { name: W.pause, exact: true });
const resumeButton = (panel) => panel.getByRole('button', { name: W.resume, exact: true });

async function turnOff(page, panel) {
  await panel.getByRole('button', { name: W.turnOff, exact: true }).click();
  await page.getByRole('dialog', { name: W.turnOffTitle, exact: true }).getByRole('button', { name: W.turnOffConfirm, exact: true }).click();
}

/** A saved change of the first item through the page's store. */
const edit = (page, title) => page.evaluate(async (text) => {
  const { store } = await (await import('/src/main.js')).boot;
  const res = await store.updateItem(store.tasks().views[0].id, { title: text, due: '2026-12-26' });
  if (res.status !== 'written') throw new Error(`the edit was ${res.status}`);
}, title);

const unfocus = (page) => page.evaluate(() => { document.hasFocus = () => false; });

/** Run the context's fake clock on, and let `page` do what that started. */
async function run(page, ms) {
  await page.clock.runFor(ms);
  await storeIdle(page);
}

/** Take the send lock from `page`, as a slow send of another tab would. Resolves once it is held, with the release. */
async function holdSendLock(page) {
  await page.evaluate(() => new Promise((held) => {
    navigator.locks.request('mp.reminders', () => new Promise((release) => {
      window.__releaseSend = release;
      held();
    }));
  }));
  return () => page.evaluate(() => window.__releaseSend());
}

/** How many sends of any tab wait for the send lock. */
const waiting = (page) => page.evaluate(async () => (await navigator.locks.query()).pending.filter((l) => l.name === 'mp.reminders').length);

const paused = async (page) => (await remindersStored(page)).settings.paused;
const full = (schedules) => schedules.filter((reminders) => reminders.length > 0);

test('RT1. a Pause while the other tab has a change not sent yet: that tab follows with the empty schedule, and nothing full comes', async ({ page, context }) => {
  const { server, other, fromB } = await twoTabs(page, context);
  await unfocus(other);
  await edit(other, 'not sent yet');
  await run(page, 3000); // this tab heard the change and sends it; the other, unfocused, waits 3 minutes after its load's send
  await landed(server, page, 3);
  expect(fromB).toEqual([]);

  const { panel } = await openTab(page);
  await pauseButton(panel).click();
  await expect(panel.getByText(W.paused, { exact: true })).toBeVisible();
  await landed(server, page, 4);
  await run(page, 6000); // the other tab's send follows 5 s after the keys changed, long before its own would be due
  await expect.poll(() => fromB).toEqual([[]]);
  await run(page, 200_000);
  expect(full(server.schedules().slice(3))).toEqual([]);
  expect(server.reminders).toEqual([]);
  expect(server.problems).toEqual([]);
});

test('RT2. a Pause while the other tab\'s send waits for the send lock: it goes out empty', async ({ page, context }) => {
  const { server, other, fromB } = await twoTabs(page, context);
  const { panel } = await openTab(page);
  const release = await holdSendLock(page);
  await edit(other, 'waiting');
  await run(page, 2500);
  await expect.poll(() => waiting(page), 'both tabs\' sends wait').toBe(2);
  expect(server.count('schedule')).toBe(2);
  await pauseButton(panel).click();
  await expect.poll(() => paused(page)).toBe(true);
  await release();
  await expect.poll(() => fromB.length).toBeGreaterThanOrEqual(1);
  await expect(panel.getByText(W.paused, { exact: true })).toBeVisible();
  await expect.poll(() => server.count('schedule')).toBeGreaterThanOrEqual(4);
  await run(page, 30_000);
  expect(full(server.schedules().slice(2))).toEqual([]);
  expect(full(fromB)).toEqual([]);
  expect(server.reminders).toEqual([]);
  expect(server.problems).toEqual([]);
});

test('RT3. a Pause while the other tab\'s full schedule is under way: the empty one waits for it and lands after it', async ({ page, context }) => {
  const { server, other, fromB } = await twoTabs(page, context);
  const { panel } = await openTab(page);
  const release = server.hold('schedule');
  await edit(other, 'under way');
  await run(page, 2500);
  await expect.poll(() => fromB.map((r) => r.length)).toEqual([2]);
  await expect.poll(() => server.count('schedule')).toBe(3);
  await pauseButton(panel).click();
  await expect.poll(() => paused(page)).toBe(true);
  await expect.poll(() => waiting(page), 'this tab\'s send waits for the other\'s').toBe(1);
  expect(server.count('schedule')).toBe(3);
  release();
  await expect.poll(() => server.count('schedule')).toBeGreaterThanOrEqual(4);
  await expect.poll(async () => (await remindersState(page)).waiting).toBe(false);
  expect(server.schedules()[3]).toEqual([]);
  await run(page, 30_000);
  expect(full(server.schedules().slice(3))).toEqual([]);
  expect(server.reminders).toEqual([]);
  expect(server.problems).toEqual([]);
});

test('RT4. a tab that heard nothing of the Pause reads the flag when it sends, and sends an empty schedule', async ({ page, context }) => {
  const { server, other, fromB } = await twoTabs(page, context, { stale: true });
  await unfocus(other);
  await edit(other, 'not sent yet');
  await run(page, 3000);
  await landed(server, page, 3);
  const { panel } = await openTab(page);
  await pauseButton(panel).click();
  await landed(server, page, 4);
  expect((await remindersState(other)).mode, 'the other tab is stale').toBe('on');
  expect(fromB).toEqual([]);

  await run(page, 200_000); // its own change is due
  await expect.poll(() => fromB).toEqual([[]]);
  await expect.poll(async () => (await remindersState(other)).mode).toBe('paused');
  expect(server.reminders).toEqual([]);
  expect(server.problems).toEqual([]);
});

test('RT5. an unlock, then a Turn off, in one tab: the other one shows each, sends after the first and asks nothing after the second', async ({ page, context }) => {
  const { server, other, fromB } = await twoTabs(page, context, { mode: 'locked' });
  const theirs = await openTab(other);
  const theirUnlock = theirs.panel.getByRole('button', { name: 'Unlock', exact: true });
  await expect(theirUnlock).toBeVisible();
  const { panel } = await openTab(page);
  await panel.getByRole('button', { name: 'Generate', exact: true }).click();
  await panel.getByLabel('Access key').fill(ACCESS_KEY);
  await panel.getByRole('button', { name: 'Unlock', exact: true }).click();
  await landed(server, page, 1);

  await expect(theirs.panel.getByText(W.on, { exact: true })).toBeVisible();
  await expect(theirUnlock).toBeHidden();
  await run(page, 6000);
  await expect.poll(() => fromB.map((r) => r.length)).toEqual([2]);

  await turnOff(page, panel);
  await expect(panel.getByRole('button', { name: 'Unlock', exact: true })).toBeVisible();
  await expect(theirUnlock).toBeVisible();
  await expect.poll(async () => (await remindersState(other)).mode).toBe('locked');
  const calls = server.calls.length;
  await edit(other, 'after the Turn off');
  await run(page, 200_000);
  expect(server.calls).toHaveLength(calls);
  expect(fromB).toHaveLength(1);
  expect(server.problems).toEqual([]);
});

test('RT6. an outdated tab follows a Pause and a Resume of another tab', async ({ page, context }) => {
  const { server, other, fromB } = await twoTabs(page, context);
  await other.evaluate(async () => (await (await import('/src/main.js')).boot).store.markOutdated());
  expect(await other.evaluate(async () => (await (await import('/src/main.js')).boot).store.state().outdated)).toBe(true);
  const { panel } = await openTab(page);

  await pauseButton(panel).click();
  await landed(server, page, 3);
  await run(page, 6000);
  await expect.poll(() => fromB).toEqual([[]]);

  await resumeButton(panel).click();
  await landed(server, page, 5);
  await run(page, 6000);
  await expect.poll(() => fromB.map((r) => r.length)).toEqual([0, 2]);
  expect(server.problems).toEqual([]);
});

test('RT7. a Pause made offline in a tab that is then closed: the other tab sends the empty schedule once online', async ({ page, context }) => {
  const { server, other, fromB } = await twoTabs(page, context);
  await server.offline(true);
  const { panel } = await openTab(page);
  await pauseButton(panel).click();
  await expect(panel.locator('.notify-status')).toHaveText(W.pauseOffline);
  await page.close();
  await run(other, 6000);
  expect(fromB, 'offline: nothing is asked').toEqual([]);

  await server.offline(false);
  await expect.poll(() => fromB).toEqual([[]]);
  await expect.poll(async () => (await remindersState(other)).waiting).toBe(false);
  expect(server.reminders).toEqual([]);
  expect(server.problems).toEqual([]);
});

test('RT8. a Turn off made offline in a tab that is then closed: the other tab deletes the device once online', async ({ page, context }) => {
  const { server, other, fromB } = await twoTabs(page, context);
  await server.offline(true);
  const { panel } = await openTab(page);
  await turnOff(page, panel);
  await expect(panel.getByText(W.leaving, { exact: true })).toBeVisible();
  await page.close();
  await run(other, 6000);
  expect(server.count('device')).toBe(0);

  await server.offline(false);
  await expect.poll(() => server.count('device')).toBe(1);
  await expect.poll(async () => (await remindersStored(other)).device).toBeNull();
  await expect.poll(async () => (await remindersState(other)).mode).toBe('locked');
  expect(fromB, 'no schedule after the Turn off').toEqual([]);
  expect(server.problems).toEqual([]);
});

test('RT9. paused here, resumed and paused again by another tab whose send fails: "Always open classic" asks', async ({ page, context }) => {
  const { server, other } = await twoTabs(page, context);
  const mine = await openTab(page);
  await pauseButton(mine.panel).click();
  await landed(server, page, 3);
  await expect.poll(async () => (await remindersState(page)).quiet, 'this tab knows the server is silent').toBe(true);
  await mine.dialog.getByRole('button', { name: 'Done', exact: true }).click();

  const theirs = await openTab(other);
  await resumeButton(theirs.panel).click();
  await expect.poll(() => server.reminders.length).toBe(2);
  server.answer('schedule', 'abort');
  await pauseButton(theirs.panel).click();
  await expect(theirs.panel.locator('.notify-status')).toHaveText(W.pauseUnconfirmed);
  expect(await paused(page)).toBe(true);
  expect(server.reminders, 'the server still holds the full schedule').toHaveLength(2);

  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settings.getByRole('tab', { name: 'About', exact: true }).click();
  const choice = settings.getByRole('switch', { name: ALWAYS_CLASSIC_TEXT, exact: true });
  await choice.click();
  const question = page.getByRole('dialog', { name: CW.title, exact: true });
  await expect(question).toBeVisible();
  await expect(choice).not.toBeChecked();
  await question.getByRole('button', { name: CW.cancel, exact: true }).click();
  expect(await page.evaluate(() => localStorage.getItem('mp.classic'))).toBeNull();
  expect(server.problems).toEqual([]);
});

// A real back/forward cache can't be driven here: the other tab's two writes are made in this page, which so hears no event of them, and the restore's
// `pageshow` is fired by hand.
test('RT10. a page restored from the back/forward cache after a Resume and a Pause it did not hear sends the empty schedule again', async ({ page, context }) => {
  const server = await mockReminders(context, { now: NOW.getTime() });
  await seedReminders(page, { mode: 'paused', list: LIST() });
  await openReady(page);
  await landed(server, page, 1);
  await page.evaluate(() => {
    const settings = JSON.parse(localStorage.getItem('mp.reminders'));
    for (const paused of [false, true]) localStorage.setItem('mp.reminders', JSON.stringify({ ...settings, paused }));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  await run(page, 4000);
  expect(server.count('schedule'), 'a little later than the tab that changed them').toBe(1);
  await run(page, 2000);
  await landed(server, page, 2);
  expect(server.schedules()[1]).toEqual([]);
  expect(server.problems).toEqual([]);
});

