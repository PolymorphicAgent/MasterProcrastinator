// "Always open classic" and running reminders (v1.8.2, item 6; the brief's Tests, "reminders-pause"): the classic version sends nothing, so turning the choice on
// asks to pause the reminders first, and the switch turns on only while this browser's reminders are silent.
//
// The server is `mockReminders` (reminders-support.js) on the context's route, so the network is never used. The clock is the context's, installed at
// 2026-12-19 10:00: no case waits for a debounce or a retry in real time. Desktop only: storage and requests don't depend on the width (RM11 has the narrow one).
//
// Mutations each case must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   RP1  the choice written before the empty schedule landed; the dialog not busy; the next load sending a full schedule
//   RP2  the server's own 401 counted as a failed Pause
//   RP3  Keep them running sending or pausing
//   RP4  Cancel or Esc writing or sending
//   RP5  the choice written after a failed Pause; the line kept after the empty schedule landed; a second empty schedule missing
//   RP6  the same, offline
//   RP7  a locked or an already paused browser asked; a paused and unconfirmed one not asked
//   RP8  a pending or an in-flight full schedule landing after the empty one
//   RP9  a Turn off keeping the flag; Resume not sending the schedule again
//   RP10 another tab's Resume not seen before the write
//   RP11 a browser that turned reminders off without the server's word asked the question, or the switch turned on without the deletion

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL, withQuery } from '../../helpers/urls.js';
import { snapshot } from '../../helpers/snapshot.js';
import { ALWAYS_CLASSIC_TEXT, CLASSIC_REMINDER_WORDS as W } from '../../../src/ui/settings/about.js';
import { noWebGL, storeIdle, waitBooted } from './support.js';
import { UNAUTHORIZED, mockReminders, remindersState, remindersStored, seedReminders } from './reminders-support.js';

const NOW = new Date(2026, 11, 19, 10, 0, 0);

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
  await context.clock.install({ time: NOW });
});

const aborted = { match: /net::ERR_FAILED/, reason: 'the test aborts a send on purpose' };
const unauthorized = { match: /status of 401/, reason: 'the test answers a send with the server\'s own 401' };

guard({
  allow: (testInfo) => {
    if (/^RP(5|7|11)\. /.test(testInfo.title)) return [aborted];
    return testInfo.title.startsWith('RP2. ') ? [unauthorized] : [];
  },
});

test.beforeEach(({}, testInfo) => test.skip(testInfo.project.name !== 'desktop', 'storage and requests do not depend on the width (brief v1.8.2, Tests)'));

const item = (id, title) => ({
  id, title, due: '2026-12-24', dueTime: '10:00', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, reminders: [60],
});
const LIST = () => [item('t_a', 'Alpha'), item('t_b', 'Bravo')];

/** A profile in `mode` on a booted new app, with the load's send over. */
async function start(page, context, { mode = 'on' } = {}) {
  const server = await mockReminders(context, { now: NOW.getTime() });
  await seedReminders(page, { mode, list: LIST() });
  await openReady(page);
  return server;
}

async function openReady(page, url = REAL_URL) {
  await page.goto(url);
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
}

/** The load's send has landed and nothing is under way. */
async function landed(page, server, count) {
  await expect.poll(() => server.count('schedule')).toBe(count);
  await expect.poll(async () => (await remindersState(page)).running).toBe(false);
}

async function openAbout(page) {
  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settings.getByRole('tab', { name: 'About', exact: true }).click();
  const choice = settings.getByRole('switch', { name: ALWAYS_CLASSIC_TEXT, exact: true });
  await expect(choice).toBeVisible();
  const question = page.getByRole('dialog', { name: W.title, exact: true });
  return {
    settings, choice, question, line: settings.locator('.classic-note'),
    pause: question.locator('.primary-btn'), keep: question.getByRole('button', { name: W.keep, exact: true }), cancel: question.getByRole('button', { name: W.cancel, exact: true }),
  };
}

const classicOf = (page) => page.evaluate(() => localStorage.getItem('mp.classic'));
/**
 * Wait until what a press started has had both of its locks. Called before the clock is run on: the engine's waits for a lock end on the fake clock, so
 * running it first could end a Pause the press had started, and no request would show it.
 */
const locksPassed = (page) => page.evaluate(async () => {
  for (const name of ['mp.tasks', 'mp.reminders', 'mp.tasks', 'mp.reminders']) await navigator.locks.request(name, () => {});
});
const paused = async (page) => (await remindersStored(page)).settings.paused;

/** A saved change of the first item through the page's store. */
const edit = (page, title) => page.evaluate(async (text) => {
  const { store } = await (await import('/src/main.js')).boot;
  const res = await store.updateItem(store.tasks().views[0].id, { title: text, due: '2026-12-26' });
  if (res.status !== 'written') throw new Error(`the edit was ${res.status}`);
}, title);

async function run(page, ms) {
  await page.clock.runFor(ms);
  await storeIdle(page);
}

test('RP1. Pause: the question, the flag before the empty schedule, the switch on only once it landed; the next load sends only an empty schedule', async ({ page, context }) => {
  const server = await start(page, context);
  await landed(page, server, 1);
  expect(server.reminders).toHaveLength(2);
  const about = await openAbout(page);
  await about.choice.click();
  await expect(about.question.getByText(W.question, { exact: true })).toBeVisible();
  await expect(about.cancel).toBeFocused();
  await expect(about.question.locator('.dlg-actions button')).toHaveText([W.pause, W.keep, W.cancel]);
  await expect(about.choice).not.toBeChecked();
  expect(server.count('schedule'), 'the question sends nothing').toBe(1);

  const seen = [];
  server.answer('schedule', async (call) => { seen.push({ reminders: call.body.reminders, paused: await paused(page), classic: await classicOf(page) }); });
  const release = server.hold('schedule');
  await about.pause.click();
  await expect.poll(() => server.count('schedule')).toBe(2);
  await expect(about.pause).toHaveText(W.pausing);
  await expect(about.question).toHaveAttribute('aria-busy', 'true');
  await page.keyboard.press('Escape');
  await expect(about.question, 'Esc does nothing while it waits').toBeVisible();
  expect(await classicOf(page)).toBeNull();
  release();
  await expect(about.question).toBeHidden();
  await expect(about.choice).toBeChecked();
  await expect(about.line).toHaveText('');
  expect(await classicOf(page)).toBe('1');
  expect(seen).toEqual([{ reminders: [], paused: true, classic: null }]);
  expect(server.reminders).toEqual([]);

  await openReady(page, withQuery(REAL_URL, 'v2'));
  await expect.poll(() => server.count('schedule')).toBeGreaterThanOrEqual(3);
  await run(page, 30_000);
  expect(server.schedules().slice(1).filter((r) => r.length > 0), 'only empty schedules after the Pause').toEqual([]);
  expect(await paused(page)).toBe(true);
  expect(server.problems).toEqual([]);
});

test('RP2. Pause answered by the server\'s own 401: the device is gone already, and the switch turns on', async ({ page, context }) => {
  const server = await start(page, context);
  await landed(page, server, 1);
  const about = await openAbout(page);
  server.answer('schedule', UNAUTHORIZED);
  await about.choice.click();
  await about.pause.click();
  await expect(about.choice).toBeChecked();
  expect(await classicOf(page)).toBe('1');
  expect((await remindersStored(page)).device).toBeNull();
  expect(server.count('schedule')).toBe(2);
  expect(server.problems).toEqual([]);
});

test('RP3. Keep them running: the switch turns on at once, without a request and without a flag', async ({ page, context }) => {
  const server = await start(page, context);
  await landed(page, server, 1);
  const about = await openAbout(page);
  await about.choice.click();
  await about.keep.click();
  await expect(about.choice).toBeChecked();
  expect(await classicOf(page)).toBe('1');
  await locksPassed(page);
  expect(await paused(page)).toBe(false);
  await run(page, 120_000);
  expect(server.count('schedule')).toBe(1);
  expect(await paused(page)).toBe(false);
  expect(server.problems).toEqual([]);
});

test('RP4. Cancel and Esc: nothing is written or sent, Settings stays open and the focus is on the switch', async ({ page, context }) => {
  const server = await start(page, context);
  await landed(page, server, 1);
  const about = await openAbout(page);
  const before = await snapshot(page);
  for (const how of ['button', 'esc']) {
    await about.choice.click();
    await expect(about.question, how).toBeVisible();
    if (how === 'button') await about.cancel.click();
    else await page.keyboard.press('Escape');
    await expect(about.question, how).toBeHidden();
    await expect(about.settings, how).toBeVisible();
    await expect(about.choice, how).toBeFocused();
    await expect(about.choice, how).not.toBeChecked();
  }
  await locksPassed(page);
  await run(page, 70_000);
  expect(await snapshot(page)).toEqual(before);
  expect(server.count('schedule')).toBe(1);
  expect(server.problems).toEqual([]);
});

test('RP5. a failed Pause: paused here, the switch off with its two sentences; one empty schedule at the retry, the line goes and a second press asks nothing', async ({ page, context }) => {
  const server = await start(page, context);
  await landed(page, server, 1);
  const about = await openAbout(page);
  server.answer('schedule', 'abort', { times: 1 });
  await about.choice.click();
  await about.pause.click();
  await expect(about.question).toBeHidden();
  await expect(about.line).toHaveText(`${W.pausedUnconfirmed} ${W.again}`);
  await expect(about.line).toHaveAttribute('role', 'status');
  await expect(about.choice).not.toBeChecked();
  expect(await classicOf(page)).toBeNull();
  expect(await paused(page)).toBe(true);
  expect(server.count('schedule')).toBe(2);
  await run(page, 31_000);
  await expect(about.line).toHaveText('');
  expect(server.count('schedule')).toBe(3);
  expect(server.schedules()[2]).toEqual([]);
  expect(server.reminders).toEqual([]);
  await about.choice.click();
  await expect(about.choice).toBeChecked();
  await expect(about.question).toBeHidden();
  expect(await classicOf(page)).toBe('1');
  expect(server.count('schedule')).toBe(3);
  expect(server.problems).toEqual([]);
});

test('RP6. an offline Pause: the flag stays, and the empty schedule goes at `online`', async ({ page, context }) => {
  const server = await start(page, context);
  await landed(page, server, 1);
  const about = await openAbout(page);
  await server.offline(true);
  await about.choice.click();
  await about.pause.click();
  await expect(about.question).toBeHidden();
  await expect(about.line).toHaveText(`${W.pausedUnconfirmed} ${W.whenOnline}`);
  await expect(about.choice).not.toBeChecked();
  expect(await classicOf(page)).toBeNull();
  expect(await paused(page)).toBe(true);
  expect(server.count('schedule')).toBe(1);
  await server.offline(false);
  await expect.poll(() => server.count('schedule')).toBe(2);
  await expect(about.line).toHaveText('');
  expect(server.schedules()[1]).toEqual([]);
  await about.choice.click();
  await expect(about.choice).toBeChecked();
  await expect(about.question).toBeHidden();
  expect(await classicOf(page)).toBe('1');
  expect(server.count('schedule')).toBe(2);
  expect(server.problems).toEqual([]);
});

test('RP7. no question while locked or paused with the server told; a paused browser the server has not heard of is asked', async ({ page, context }) => {
  const atOnce = async (mode, count) => {
    const about = await openAbout(page);
    await about.choice.click();
    await expect(about.choice, mode).toBeChecked();
    await expect(about.question, mode).toBeHidden();
    expect(await classicOf(page), mode).toBe('1');
    await page.evaluate(() => localStorage.removeItem('mp.classic'));
    return count;
  };
  const server = await mockReminders(context, { now: NOW.getTime() });
  await test.step('locked: no request at all', async () => {
    await seedReminders(page, { mode: 'locked', list: LIST() });
    await openReady(page);
    await atOnce('locked', 0);
    expect(server.calls).toEqual([]);
  });
  await test.step('paused, and the load\'s empty schedule landed', async () => {
    await seedReminders(page, { mode: 'paused', list: LIST() });
    await openReady(page);
    await landed(page, server, 1);
    await atOnce('paused', 1);
    expect(server.count('schedule')).toBe(1);
  });
  await test.step('paused, the load\'s send failed: asked', async () => {
    server.answer('schedule', 'abort', { times: 1 });
    await openReady(page);
    await landed(page, server, 2);
    await expect.poll(async () => (await remindersState(page)).waiting).toBe(true);
    const about = await openAbout(page);
    await about.choice.click();
    await expect(about.question).toBeVisible();
    await expect(about.choice).not.toBeChecked();
    await about.pause.click();
    await expect(about.choice).toBeChecked();
    expect(server.count('schedule')).toBe(3);
  });
  expect(server.problems).toEqual([]);
});

test('RP8. a full schedule that was planned, or under way, never lands after the empty one', async ({ page, context }) => {
  const server = await start(page, context);
  await landed(page, server, 1);

  await test.step('a debounce pending (an unfocused page waits 60 s): cancelled', async () => {
    await page.evaluate(() => { document.hasFocus = () => false; });
    await edit(page, 'pending');
    const about = await openAbout(page);
    await about.choice.click();
    await about.pause.click();
    await expect(about.choice).toBeChecked();
    await run(page, 200_000);
    expect(server.schedules().slice(1).filter((r) => r.length > 0)).toEqual([]);
    expect(server.reminders).toEqual([]);
    await about.choice.click(); // off again
    await about.settings.getByRole('tab', { name: 'Notifications', exact: true }).click();
    await about.settings.getByRole('button', { name: 'Resume', exact: true }).click();
    await expect.poll(() => server.reminders.length).toBe(2);
    await about.settings.getByRole('button', { name: 'Done', exact: true }).click();
    await page.evaluate(() => { delete document.hasFocus; });
  });

  await test.step('one in flight: the empty one follows it', async () => {
    await run(page, 200_000);
    const before = server.count('schedule');
    const release = server.hold('schedule');
    await edit(page, 'in flight');
    await run(page, 3000);
    await expect.poll(() => server.count('schedule')).toBe(before + 1);
    const about = await openAbout(page);
    await about.choice.click();
    await about.pause.click();
    await expect.poll(() => paused(page)).toBe(true);
    expect(server.count('schedule'), 'the empty one waits for the send lock').toBe(before + 1);
    expect(await classicOf(page)).toBeNull();
    release();
    await expect(about.choice).toBeChecked();
    expect(server.schedules().slice(before).map((r) => r.length)).toEqual([2, 0]);
    expect(server.reminders).toEqual([]);
  });
  expect(server.problems).toEqual([]);
});

test('RP9. Resume sends the schedule again; Turn reminders off clears the flag, and then the switch asks nothing', async ({ page, context }) => {
  const server = await start(page, context, { mode: 'paused' });
  await landed(page, server, 1);
  const about = await openAbout(page);
  await about.settings.getByRole('tab', { name: 'Notifications', exact: true }).click();
  await about.settings.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect.poll(() => server.reminders.length).toBe(2);
  expect(await paused(page)).toBe(false);
  await about.settings.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect.poll(() => server.reminders.length).toBe(0);
  await about.settings.getByRole('button', { name: 'Turn reminders off', exact: true }).click();
  await page.getByRole('dialog', { name: 'Turn reminders off?', exact: true }).getByRole('button', { name: 'Turn off', exact: true }).click();
  await expect.poll(async () => (await remindersStored(page)).device).toBeNull();
  expect((await remindersStored(page)).settings).toMatchObject({ enabled: false, paused: false });
  const calls = server.calls.length;
  await about.settings.getByRole('tab', { name: 'About', exact: true }).click();
  await about.choice.click();
  await expect(about.choice).toBeChecked();
  await expect(about.question).toBeHidden();
  expect(server.calls).toHaveLength(calls);
  expect(server.problems).toEqual([]);
});

test('RP10. another tab resumes while the Pause is under way: the switch stays off and says so', async ({ page, context }) => {
  const server = await start(page, context);
  await landed(page, server, 1);
  const other = await context.newPage();
  await openReady(other);
  await landed(other, server, 2);
  const about = await openAbout(page);
  await about.choice.click();
  const release = server.hold('schedule');
  await about.pause.click();
  await expect.poll(() => server.count('schedule')).toBe(3);
  expect(await other.evaluate(async () => (await (await (await import('/src/main.js')).boot).reminders.state()).mode)).toBe('paused');
  // the other tab's Resume, as its Notifications tab's button does it
  await other.getByRole('button', { name: 'Open settings', exact: true }).click();
  const theirs = other.getByRole('dialog', { name: 'Settings', exact: true });
  await theirs.getByRole('tab', { name: 'Notifications', exact: true }).click();
  await theirs.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect.poll(() => paused(page)).toBe(false);
  release();
  await expect(about.question).toBeHidden();
  await expect(about.line).toHaveText(W.resumed);
  await expect(about.choice).not.toBeChecked();
  expect(await classicOf(page)).toBeNull();
  await expect.poll(() => server.reminders.length).toBe(2);
  expect(server.problems).toEqual([]);
});

test('RP11. turned off here without the server\'s word: no question; a press tries the deletion again, and turns on only once it worked', async ({ page, context }) => {
  const server = await mockReminders(context, { now: NOW.getTime() });
  server.answer('device', 'abort');
  await seedReminders(page, { mode: 'leaving', list: LIST() });
  await openReady(page);
  await expect.poll(() => server.count('device')).toBe(1);
  await expect.poll(async () => (await remindersState(page)).waiting).toBe(true);
  const about = await openAbout(page);
  await about.choice.click();
  await expect(about.question).toBeHidden();
  await expect(about.line).toHaveText(`${W.offUnconfirmed} ${W.again}`);
  await expect(about.choice).not.toBeChecked();
  expect(await classicOf(page)).toBeNull();
  expect(server.count('device')).toBe(2);
  server.answer('device', null);
  await about.choice.click();
  await expect(about.choice).toBeChecked();
  await expect(about.line).toHaveText('');
  expect(await classicOf(page)).toBe('1');
  expect((await remindersStored(page)).device).toBeNull();
  expect(server.count('device')).toBe(3);
  expect(server.problems).toEqual([]);
});
