// Reminders in the app (v1.8.2; the brief's Tests, "RM"): Settings > Notifications, what is sent to the reminder server and what never is.
//
// The server is `mockReminders` (reminders-support.js) on the context's route, so the network is never used. The clock is the context's, installed at
// 2026-12-19 10:00: no case waits for a debounce, a retry or a tick in real time. Desktop unless said: storage and requests don't depend on the width.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   RM1  the tab not given the engine; a title sent after an unlock; the status not asked again once the first schedule landed
//   RM2  a send at the load, or at a change, without a device
//   RM2b main.js not telling the engine of the load, the page hidden or shown, `online` or the tick
//   RM8  an unreadable list sent as an empty one; the old-tab question not asked for
//   RM10 main.js not handing the list the engine; the defaults given to an Edit or while locked

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL, SEED_URL } from '../../helpers/urls.js';
import { snapshot } from '../../helpers/snapshot.js';
import { setFake, fakes } from '../classic/inline-support.js';
import { cardOfApp, noWebGL, openEdit, storedList, storeIdle, waitBooted } from './support.js';
import { ACCESS_KEY, NEW_TOKEN, mockReminders, remindersState, remindersStored, seedReminders } from './reminders-support.js';
import { TASK_WORDS } from '../../../src/ui/task-model.js';
import { WORDS } from '../../../src/ui/list-model.js';

const NOW = new Date(2026, 11, 19, 10, 0, 0);
const PERIOD_MS = 20 * 60 * 1000; // main.js' PERIOD_MS (its module boots the page when imported, so it is not imported here)

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
  await context.clock.install({ time: NOW });
});

const aborted = { match: /net::ERR_FAILED/, reason: 'the test aborts a send on purpose' };

guard({ allow: (testInfo) => (testInfo.title.startsWith('RM2b. ') ? [aborted] : []) });

const desktopOnly = (testInfo) => test.skip(testInfo.project.name !== 'desktop', 'storage and requests do not depend on the width (brief v1.8.2, Tests)');

const item = (id, title, extra = {}) => ({
  id, title, due: '2026-12-24', dueTime: '10:00', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, reminders: [60], ...extra,
});
const LIST = () => [item('t_a', 'Alpha'), item('t_b', 'Bravo')];

async function openReady(page) {
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
}

/** A saved change of an item through the page's store. */
async function edit(page, title) {
  await page.evaluate(async (text) => {
    const { store } = await (await import('/src/main.js')).boot;
    const res = await store.updateItem(store.tasks().views[0].id, { title: text });
    if (res.status !== 'written') throw new Error(`the edit was ${res.status}`);
  }, title);
}

/** Run the fake clock on, and let the page do what that started. */
async function run(page, ms) {
  await page.clock.runFor(ms);
  await storeIdle(page);
}

/** Settings on the Notifications tab: { dialog, panel }. */
async function openTab(page) {
  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await dialog.getByRole('tab', { name: 'Notifications', exact: true }).click();
  return { dialog, panel: dialog.locator('#settings-panel-notifications') };
}

test('RM1. unlock with a generated topic and the access key: the first schedule, the status, and all of it again after a reload @smoke', async ({ page, context }) => {
  const server = await mockReminders(context, { now: NOW.getTime() });
  await seedReminders(page, { mode: 'locked', list: LIST() });
  await openReady(page);
  let { panel } = await openTab(page);
  await panel.getByRole('button', { name: 'Generate', exact: true }).click();
  const topic = await panel.getByRole('textbox', { name: 'ntfy topic' }).inputValue();
  expect(topic).toMatch(/^[A-Za-z0-9_-]{22}$/);
  await panel.getByLabel('Access key').fill(`  ${ACCESS_KEY} `);
  expect(server.calls, 'nothing is sent before Unlock').toEqual([]);
  await panel.getByRole('button', { name: 'Unlock', exact: true }).click();

  await expect(panel.getByText('Reminders are on.', { exact: true })).toBeVisible();
  await expect.poll(() => server.count('schedule')).toBe(1);
  expect(server.calls.filter((c) => c.route === 'unlock').map((c) => c.body)).toEqual([{ key: ACCESS_KEY, topic }]);
  expect(server.reminders.map((x) => x.title), 'no titles without the choice').toEqual([undefined, undefined]);
  await expect(panel.getByText('2 reminders on the server, last sent to it Dec 19, 2026, 10:00 AM.')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await expect(panel.getByRole('textbox', { name: 'ntfy topic' })).toHaveValue(topic);
  await expect(panel.getByText('This device', { exact: true })).toBeVisible();
  const stored = await remindersStored(page);
  expect(stored.settings).toMatchObject({ enabled: true, includeTitles: false });
  expect(stored.device).toMatchObject({ token: NEW_TOKEN, topic });
  expect(JSON.stringify(await snapshot(page)), 'the access key is stored nowhere').not.toContain(ACCESS_KEY);
  await expect(panel.locator('input[type="password"]')).toHaveValue('');

  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
  await expect.poll(() => server.count('schedule'), 'the load sends again').toBe(2);
  ({ panel } = await openTab(page));
  await expect(panel.getByText('Reminders are on.', { exact: true })).toBeVisible();
  await expect(panel.getByRole('textbox', { name: 'ntfy topic' })).toHaveValue(topic);
  await expect(panel.getByText('2 reminders on the server, last sent to it Dec 19, 2026, 10:00 AM.')).toBeVisible();
  expect(server.count('unlock')).toBe(1);
  expect(server.problems).toEqual([]);
});

test('RM2. a locked profile asks the reminder server nothing: at the boot, an edit, a tick, a look back and `online`; no new key', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  const server = await mockReminders(context, { now: NOW.getTime() });
  const asked = [];
  context.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/api/')) asked.push(request.url()); });
  await seedReminders(page, { mode: 'locked', list: LIST() });
  await openReady(page);
  const keys = async () => Object.keys((await snapshot(page)).local).sort();
  await run(page, 5000);
  const before = await keys();
  expect(before.filter((k) => k.startsWith('mp.reminders'))).toEqual([]);

  await edit(page, 'Alpha, changed');
  await run(page, 70_000);
  await run(page, PERIOD_MS);
  await page.evaluate(() => {
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('online'));
  });
  await run(page, 70_000);
  expect((await remindersState(page)).mode).toBe('locked');
  expect(asked).toEqual([]);
  expect(server.calls).toEqual([]);
  expect((await keys()).filter((k) => !before.includes(k)), 'an edit writes the keys it always wrote').toEqual([]);
});

test('RM2b. with a device: sent at the load, 2 s after a change, at once when hidden, at `online`, when shown again, and at a tick after a day', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  const server = await mockReminders(context, { now: () => NOW.getTime() + 2 * 86_400_000 });
  await seedReminders(page, { mode: 'on', list: LIST() });
  await openReady(page);
  const landed = async (n, why) => {
    await expect.poll(() => server.count('schedule'), why).toBe(n);
    await expect.poll(async () => (await remindersState(page)).running, why).toBe(false);
    expect((await remindersState(page)).waiting, why).toBe(false);
  };
  const visibility = (value) => page.evaluate((to) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => to });
    document.dispatchEvent(new Event('visibilitychange'));
  }, value);
  await landed(1, 'the load');
  expect(server.reminders.map((x) => x.title), 'no titles without the choice').toEqual([undefined, undefined]);
  await edit(page, 'one');
  await run(page, 2500);
  await landed(2, 'the change');
  // A page without the focus waits 60 s, longer than any poll here.
  await page.evaluate(() => { document.hasFocus = () => false; });
  await edit(page, 'two');
  await run(page, 2500);
  expect(server.count('schedule')).toBe(2);
  await visibility('hidden');
  await landed(3, 'hidden, before the 60 s');
  await visibility('visible');
  await page.evaluate(() => { delete document.hasFocus; });

  await server.offline(true);
  await edit(page, 'three');
  await run(page, 2500);
  await expect.poll(async () => (await remindersState(page)).cause).toBe('offline');
  await server.offline(false);
  await landed(4, 'online');

  server.answer('schedule', 'abort', { times: 1 });
  await edit(page, 'four');
  await run(page, 2500);
  await expect.poll(async () => (await remindersState(page)).cause).toBe('failed');
  await visibility('visible');
  await landed(6, 'shown again, before the 30 s');

  await page.clock.fastForward(86_400_000); // the interval fires once; nothing more, or the deadline of its check would pass before the answer
  await landed(7, 'the heartbeat');
  expect(server.problems).toEqual([]);
});

test('RM8. a list that can\'t be read, and one the old-tab question is open for: nothing is sent', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  const server = await mockReminders(context, { now: NOW.getTime() });
  await test.step('an unreadable list: no request at the load, the retry or the tick', async () => {
    await seedReminders(page, { mode: 'on', list: '{"not":"a list"}' });
    await openReady(page);
    await expect.poll(async () => (await remindersState(page)).unreadable).toBe(true);
    await run(page, 31_000);
    await run(page, PERIOD_MS);
    expect(server.calls).toEqual([]);
    expect(await remindersState(page)).toMatchObject({ mode: 'on', waiting: true });
  });
  await test.step('an open question: no request until it is answered, then the kept list', async () => {
    await seedReminders(page, { mode: 'on', list: LIST() });
    await fakes(page, {});
    await openReady(page);
    await expect.poll(() => server.count('schedule')).toBe(1);
    expect(server.reminders).toHaveLength(2);
    // The page has a list of its own, no safety copy can be saved, and an old tab writes the list without its seal.
    await edit(page, 'Alpha, changed');
    await run(page, 3000);
    await expect.poll(() => server.count('schedule')).toBe(2);
    await setFake(page, { putFail: 'backups' });
    const old = await context.newPage();
    await old.route(`**${SEED_URL}`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>old</title>' }));
    await old.goto(SEED_URL);
    await old.evaluate((list) => localStorage.setItem('hw.tasks', JSON.stringify(list)), [item('t_c', 'From an old tab')]);
    const question = page.locator('dialog.mp-foreign');
    await expect(async () => {
      await page.clock.runFor(500);
      await expect(question).toBeVisible({ timeout: 100 });
    }).toPass();
    await page.clock.runFor(2500);
    await expect.poll(async () => (await remindersState(page)).unreadable).toBe(true);
    await run(page, PERIOD_MS + 60_000); // the waits for the locks end on this clock too, so the cause may change; what counts is that nothing goes
    expect((await remindersState(page)).waiting).toBe(true);
    expect(server.count('schedule')).toBe(2);
    await question.getByRole('button', { name: "Keep the other tab's list", exact: true }).click();
    await expect(question).toBeHidden();
    await run(page, 3000);
    await expect.poll(() => server.count('schedule')).toBe(3);
    expect(server.reminders).toHaveLength(1);
    await expect.poll(async () => (await remindersState(page)).waiting).toBe(false);
  });
  expect(server.problems).toEqual([]);
});

test('RM10. the task dialog says what becomes of the lead times; while unlocked every New starts with the default ones, an Edit does not', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  const server = await mockReminders(context, { now: NOW.getTime() });
  const list = [item('t_a', 'Alpha', { reminders: [] })];
  const defaults = [60, 4320];
  /** The open dialog: its hint and its lead times as the user sees them. */
  const dialogOf = (name) => page.getByRole('dialog', { name, exact: true });
  const shows = async (dialog, hint, set) => {
    await expect(dialog.getByRole('group', { name: 'Remind me (pick any number)' })).toHaveAccessibleDescription(hint);
    await expect(dialog.getByRole('checkbox', { name: '1 hour before', exact: true })).toBeChecked({ checked: set });
    await expect(dialog.getByRole('checkbox', { name: '1 day before', exact: true })).not.toBeChecked();
    await expect(dialog.locator('.rem-opt.on')).toHaveCount(set ? 1 : 0);
    if (set) await expect(dialog.locator('.rem-opt.on')).toContainText('3 days before');
  };
  const cancel = (dialog) => dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  const newButton = page.getByRole('button', { name: 'New task', exact: true });

  await test.step('on: ＋ New, N, ＋ Event and ＋ New task here start with them; a dated one is sent', async () => {
    await seedReminders(page, { mode: 'on', list, settings: { defaults } });
    await openReady(page);
    await newButton.click();
    await shows(dialogOf('New task'), TASK_WORDS.remindOn, true);
    await cancel(dialogOf('New task'));
    await page.keyboard.press('n');
    await shows(dialogOf('New task'), TASK_WORDS.remindOn, true);
    await cancel(dialogOf('New task'));
    await page.getByRole('button', { name: 'New event', exact: true }).click();
    await shows(dialogOf('New event'), TASK_WORDS.remindOn, true);
    await cancel(dialogOf('New event'));
    await cardOfApp(page, 'Alpha').locator('.ins').hover();
    await cardOfApp(page, 'Alpha').getByRole('button', { name: WORDS.insertLabel('Alpha'), exact: true }).click();
    await shows(dialogOf('New task at position 2'), TASK_WORDS.remindOn, true);
    await cancel(dialogOf('New task at position 2'));

    await newButton.click();
    const dialog = dialogOf('New task');
    await dialog.getByRole('textbox', { name: 'Title', exact: true }).fill('Dated');
    await dialog.getByLabel('Due date', { exact: true }).fill('2026-12-28');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();
    await run(page, 3000);
    await expect.poll(() => server.reminders?.length).toBe(2);
    expect((await storedList(page)).find((t) => t.title === 'Dated').reminders).toEqual(defaults);
  });

  await test.step('an Edit shows the item\'s own, none here', async () => {
    await openEdit(page, 'Alpha');
    await shows(dialogOf('Edit task'), TASK_WORDS.remindOn, false);
    await cancel(dialogOf('Edit task'));
  });

  await test.step('paused: the paused line, and the defaults still', async () => {
    await seedReminders(page, { mode: 'paused', list, settings: { defaults } });
    await openReady(page);
    await newButton.click();
    await shows(dialogOf('New task'), TASK_WORDS.remindPaused, true);
    await cancel(dialogOf('New task'));
  });

  await test.step('locked: the locked line and no defaults, stored or not', async () => {
    await seedReminders(page, { mode: 'locked', list, local: { 'mp.reminders': JSON.stringify({ enabled: true, defaults }) } });
    await openReady(page);
    await newButton.click();
    await shows(dialogOf('New task'), TASK_WORDS.remindLocked, false);
    await cancel(dialogOf('New task'));
  });
  expect(server.problems).toEqual([]);
});
