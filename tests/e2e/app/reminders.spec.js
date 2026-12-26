// Reminders in the app (v1.8.2; the brief's Tests, "RM"): Settings > Notifications, what is sent to the reminder server and what never is.
//
// The server is `mockReminders` (reminders-support.js) on the context's route, so the network is never used. The clock is the context's, installed at
// 2026-12-19 10:00: no case waits for a debounce, a retry or a tick in real time. Desktop unless said: storage and requests don't depend on the width.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   RM1  the tab not given the engine; a title sent after an unlock; the status not asked again once the first schedule landed
//   RM2  a send at the load, or at a change, without a device
//   RM2b main.js not telling the engine of the load, the page hidden or shown, `online` or the tick
//   RM3  a refusal that clears the key field; a 403 or a 409 said as no answer; a lost write of the device that leaves it on the server
//   RM4  no toast at `forgotten`; the toast's button opening another tab; the device not removed, or `enabled` left true
//   RM5  a change of "Include titles" or of the all-day time that sends nothing; the held-titles line never drawn
//   RM6  Test enabled while the topic field differs; a topic saved on this side only; a Forget answered 404 said as a failure
//   RM7  an offline Turn off that keeps no `leaving` state, or never deletes later; an unlock that keeps the old "Include titles"
//   RM8  an unreadable list sent as an empty one; the old-tab question not asked for; the tab not saying why nothing is sent
//   RM9  a 409 or 413 retried on a timer; a 429 retried before Retry-After; each answer's sentence not shown
//   RM10 main.js not handing the list the engine; the defaults given to an Edit or while locked
//   RM11 a row of the tab that doesn't wrap at 390 or 320 px; a control that can't be reached or pressed by keyboard; the focus lost
//   RM12 the raw export holding a reminder key (classic's twin is in sync-notices.spec.js); an unreadable list sent as an empty one

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL, SEED_URL } from '../../helpers/urls.js';
import { snapshot } from '../../helpers/snapshot.js';
import { setFake, fakes } from '../classic/inline-support.js';
import { cardOfApp, downloadOf, noWebGL, openEdit, storedList, storeIdle, waitBooted } from './support.js';
import {
  ACCESS_KEY, DEVICE_ID, NEW_TOKEN, OFF, TOKEN, TOPIC, UNAUTHORIZED, mockReminders, remindersState, remindersStored, seedReminders, tooMany,
} from './reminders-support.js';
import { TASK_WORDS } from '../../../src/ui/task-model.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { REMINDER_WORDS as W } from '../../../src/ui/reminders-model.js';
import { ALWAYS_CLASSIC_TEXT, CLASSIC_REMINDER_WORDS as CW } from '../../../src/ui/settings/about.js';

const NOW = new Date(2026, 11, 19, 10, 0, 0);
const PERIOD_MS = 20 * 60 * 1000; // main.js' PERIOD_MS (its module boots the page when imported, so it is not imported here)

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
  await context.clock.install({ time: NOW });
});

const aborted = { match: /net::ERR_FAILED/, reason: 'the test aborts a send on purpose' };

/** The browser's own console line for an answer the test gives with a refused status (only that test's). */
const refused = (statuses, why) => ({ match: new RegExp(`status of (${statuses})`), reason: `the test answers ${why}` });

/** By a test's name: what its own refused and aborted requests print. */
const ALLOWED = {
  RM2b: [aborted],
  RM3: [aborted, refused('403|404|409|429|500', 'an unlock with each refusal')],
  RM4: [refused('401', 'the load\'s send with the server\'s own 401')],
  RM6: [aborted, refused('404|429', 'a test, a Forget and a topic with refusals')],
  RM9: [refused('404|409|413|429', 'sends, a press and the status with each refusal')],
  RM11: [aborted],
};

guard({ allow: (testInfo) => ALLOWED[testInfo.title.split('.')[0]] ?? [] });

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

test('RM3. each refusal of an unlock has its own sentence and keeps the key; after a success the key is nowhere', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  const server = await mockReminders(context, { now: NOW.getTime() });
  await seedReminders(page, { mode: 'locked', list: LIST() });
  await openReady(page);
  const { panel } = await openTab(page);
  const topic = panel.getByRole('textbox', { name: 'ntfy topic' });
  const key = panel.getByLabel('Access key');
  const unlock = panel.getByRole('button', { name: 'Unlock', exact: true });
  const line = panel.locator('.notify-status'); // the tab's role="status" line

  await test.step('a topic or a key this browser can see is wrong: said before anything is sent', async () => {
    await unlock.click();
    await expect(line).toHaveText(W.topicShape);
    await topic.fill('too-short');
    await unlock.click();
    await expect(line).toHaveText(W.topicShape);
    await expect(topic).toBeFocused();
    await topic.fill(`  ${TOPIC} `);
    await unlock.click();
    await expect(line).toHaveText(W.keyNeeded);
    await expect(key).toBeFocused();
    expect(server.calls).toEqual([]);
  });

  await test.step('each refusal of the server', async () => {
    const cases = [
      ['403, the mock\'s own for a wrong key', 'not-the-key', null, W.refused],
      ['409', ACCESS_KEY, { status: 409, body: { error: 'too many devices' } }, W.many],
      ['429', ACCESS_KEY, tooMany(300), W.tries('5 minutes')],
      ['404', ACCESS_KEY, OFF, W.off],
      ['500', ACCESS_KEY, { status: 500, body: { error: 'error' } }, W.noAnswer],
      ['a proxy\'s page', ACCESS_KEY, { status: 200, body: '<!doctype html><title>a portal</title>', headers: { 'Content-Type': 'text/html' } }, W.noAnswer],
      ['no answer', ACCESS_KEY, 'abort', W.noAnswer],
    ];
    let sent = 0;
    for (const [name, typed, answer, words] of cases) {
      await key.fill(typed);
      if (answer !== null) server.answer('unlock', answer, { times: 1 });
      await unlock.click();
      sent += 1;
      await expect(line, name).toHaveText(words);
      expect(server.count('unlock'), name).toBe(sent);
      await expect(key, `${name}: the key stays, to be corrected`).toHaveValue(typed);
      expect((await remindersStored(page)), name).toEqual({ settings: null, device: null });
    }
    await server.offline(true);
    await unlock.click();
    await expect(line).toHaveText(W.offline);
    expect(server.count('unlock')).toBe(sent);
    await server.offline(false);
  });

  await test.step('a device that can\'t be saved here is removed from the server again', async () => {
    await page.evaluate(() => {
      const set = Storage.prototype.setItem;
      window.__setItem = set;
      Storage.prototype.setItem = function (name, value) {
        if (name === 'mp.reminders.device') throw new DOMException('full', 'QuotaExceededError');
        set.call(this, name, value);
      };
    });
    await unlock.click();
    await expect(line).toHaveText(W.unlockStorage);
    await expect(key).toHaveValue(ACCESS_KEY);
    expect(server.calls.filter((c) => c.route === 'device').map((c) => c.token)).toEqual([NEW_TOKEN]);
    expect([...server.devices.keys()]).toEqual([TOKEN]);
    expect((await remindersStored(page)).device).toBeNull();
    await page.evaluate(() => { Storage.prototype.setItem = window.__setItem; });
  });

  await test.step('the right key: on, and the key is in no field, no element and no storage entry', async () => {
    await unlock.click();
    await expect(panel.getByText(W.on, { exact: true })).toBeVisible();
    await expect.poll(() => server.count('schedule')).toBe(1);
    await expect(panel.locator('input[type="password"]')).toHaveValue('');
    const held = await page.evaluate(() => [document.documentElement.outerHTML, ...[...document.querySelectorAll('input, textarea')].map((e) => e.value)].join('\n'));
    expect(held).not.toContain(ACCESS_KEY);
    expect(JSON.stringify(await snapshot(page))).not.toContain(ACCESS_KEY);
  });
  expect(server.problems).toEqual([]);
});

test('RM4. the server\'s own 401 at the load: the device is forgotten, a toast says so and opens Settings › Notifications', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  const server = await mockReminders(context, { now: NOW.getTime() });
  server.devices.delete(TOKEN); // forgotten from another device
  await seedReminders(page, { mode: 'on', list: LIST(), settings: { includeTitles: true, later: 'kept' } });
  await openReady(page);
  const toast = page.locator('.toast').filter({ hasText: 'Reminders stopped: this device was forgotten.' });
  await expect(toast).toBeVisible();
  expect(server.count('schedule')).toBe(1);
  expect(await remindersStored(page)).toEqual({ settings: { enabled: false, paused: false, includeTitles: true, later: 'kept' }, device: null });

  await toast.getByRole('button', { name: 'Open Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(dialog.getByRole('tab', { name: 'Notifications', exact: true })).toHaveAttribute('aria-selected', 'true');
  const panel = dialog.locator('#settings-panel-notifications');
  await expect(panel.getByText(W.forgotten, { exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Unlock', exact: true })).toBeVisible();
  await run(page, PERIOD_MS);
  expect(server.calls.map((c) => c.route), 'a forgotten browser asks nothing more').toEqual(['schedule']);

  await panel.getByRole('button', { name: 'Generate', exact: true }).click();
  await panel.getByLabel('Access key').fill(ACCESS_KEY);
  await panel.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(panel.getByText(W.on, { exact: true })).toBeVisible();
  await expect(panel.getByText(W.forgotten, { exact: true })).toBeHidden();
  await expect.poll(() => server.count('schedule')).toBe(2);
  expect(server.schedules()[1].map((r) => r.title), 'every unlock starts without titles').toEqual([undefined, undefined]);
  expect(server.problems).toEqual([]);
});

test('RM5. "Include titles" and the all-day time are sent at once, on and off', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  const server = await mockReminders(context, { now: NOW.getTime() });
  const list = [item('t_a', 'Alpha'), item('t_g', 'Gamma', { due: '2026-12-28', dueTime: '', reminders: [1440] })];
  await seedReminders(page, { mode: 'on', list });
  await openReady(page);
  await expect.poll(() => server.count('schedule')).toBe(1);
  const { panel } = await openTab(page);
  const titles = panel.getByRole('switch', { name: W.titlesLabel, exact: true });
  const allDay = panel.getByLabel(W.allDayLabel, { exact: true });
  const sentAt = (n) => server.schedules()[n - 1];
  const gamma = (n) => sentAt(n).at(-1).fireAt;
  const landed = async (n) => {
    await expect.poll(() => server.count('schedule')).toBe(n);
    await expect.poll(async () => (await remindersState(page)).running).toBe(false);
  };
  await expect(titles).not.toBeChecked();
  await expect(allDay).toHaveValue('09:00');
  expect(sentAt(1).map((r) => r.title)).toEqual([undefined, undefined]);
  expect(gamma(1)).toBe(new Date(2026, 11, 27, 9, 0).getTime());

  await titles.check();
  await landed(2);
  expect(sentAt(2).map((r) => r.title)).toEqual(['Alpha', 'Gamma']);
  expect((await remindersStored(page)).settings.includeTitles).toBe(true);
  await expect(panel.getByText(W.titlesHeld, { exact: true })).toBeHidden();

  const release = server.hold('schedule');
  await titles.uncheck();
  await expect.poll(() => server.count('schedule')).toBe(3);
  await expect(panel.getByText(W.titlesHeld, { exact: true })).toBeVisible();
  release();
  await landed(3);
  await expect(panel.getByText(W.titlesHeld, { exact: true })).toBeHidden();
  expect(sentAt(3).map((r) => r.title)).toEqual([undefined, undefined]);

  await allDay.fill('07:30');
  await landed(4);
  expect(gamma(4)).toBe(new Date(2026, 11, 27, 7, 30).getTime());
  expect((await remindersStored(page)).settings).toMatchObject({ includeTitles: false, allDayTime: '07:30' });

  await allDay.fill('');
  await expect(allDay, 'an empty value puts the stored one back').toHaveValue('07:30');
  await run(page, 3000);
  expect(server.count('schedule')).toBe(4);
  expect(server.problems).toEqual([]);
});

test('RM6. the test notification, a new topic, and the devices with Forget', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  const server = await mockReminders(context, { now: NOW.getTime() });
  const day = 86_400_000;
  const second = 'a'.repeat(43);
  const third = 'b'.repeat(43);
  server.devices.set(second, { id: '1111111111111111', created: NOW.getTime() - 3 * day, lastSync: NOW.getTime() - 2 * day });
  server.devices.set(third, { id: '2222222222222222', created: NOW.getTime() - 4 * day, lastSync: null });
  await seedReminders(page, { mode: 'on', list: LIST() });
  await openReady(page);
  await expect.poll(() => server.count('schedule')).toBe(1);
  const { panel } = await openTab(page);
  const line = panel.locator('.notify-status'); // the tab's role="status" line
  const test_ = panel.getByRole('button', { name: W.sendTest, exact: true });
  const topic = panel.getByRole('textbox', { name: 'ntfy topic' });
  const save = panel.getByRole('button', { name: W.saveTopic, exact: true });

  await test.step('a test: sent, not sent with why, too many, the daily limit', async () => {
    await test_.click();
    await expect(line).toHaveText(W.testSent);
    for (const [answer, words] of [
      [{ status: 200, body: { sent: false, error: { at: NOW.getTime(), reason: 'rejected', status: 404 } } }, `${W.testNotSent} ${W.errors.rejected}`],
      [tooMany(300), W.tests('5 minutes')],
      [{ status: 429, body: { error: 'daily limit reached' }, headers: { 'Retry-After': '60' } }, W.testLimit],
    ]) {
      server.answer('test', answer, { times: 1 });
      await test_.click();
      await expect(line).toHaveText(words);
    }
    expect(server.count('test')).toBe(4);
  });

  await test.step('a typed topic: no test until it is saved; Save sends and stores it', async () => {
    await expect(topic).toHaveValue(TOPIC);
    await topic.fill('another-topic_123456');
    await expect(test_).toHaveAttribute('aria-disabled', 'true');
    await expect(test_).toHaveAccessibleDescription(W.saveFirst);
    await test_.click({ force: true });
    await expect(line).toHaveText(W.saveFirst);
    expect(server.count('test')).toBe(4);
    server.answer('topic', 'abort', { times: 1 });
    await save.click();
    await expect(line).toHaveText(W.noAnswer);
    await expect(topic, 'the typed text stays').toHaveValue('another-topic_123456');
    expect((await remindersStored(page)).device.topic).toBe(TOPIC);
    await save.click();
    await expect(line).toHaveText(W.topicSaved);
    expect(server.calls.filter((c) => c.route === 'topic').map((c) => c.body)).toEqual([{ topic: 'another-topic_123456' }, { topic: 'another-topic_123456' }]);
    expect((await remindersStored(page)).device.topic).toBe('another-topic_123456');
    await expect(test_).not.toHaveAttribute('aria-disabled', /./);
  });

  const rows = panel.locator('.notify-device-row');
  const question = page.getByRole('dialog', { name: W.forgetTitle, exact: true });
  const forgetOf = (date) => panel.getByRole('button', { name: W.forgetName(date), exact: true });
  await test.step('the devices: each with its dates, this one marked', async () => {
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText(W.thisDevice);
    await expect(rows.nth(1)).toContainText(`${W.added('Dec 16, 2026')} · ${W.lastSent('Dec 17, 2026')}`);
    await expect(rows.nth(2)).toContainText(`${W.added('Dec 15, 2026')} · ${W.nothingSent}`);
    await panel.getByRole('button', { name: W.forgetOwnName, exact: true }).click();
    const off = page.getByRole('dialog', { name: W.turnOffTitle, exact: true });
    await expect(off, 'this device\'s Forget is Turn off').toContainText(W.turnOffText);
    await off.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(server.count('device')).toBe(0);
  });

  await test.step('Forget asks, keeps the row when it fails, and drops it', async () => {
    await forgetOf('Dec 16, 2026').click();
    await expect(question).toContainText(W.forgetText);
    await question.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(server.count('device')).toBe(0);
    server.answer('device', 'abort', { times: 1 });
    await forgetOf('Dec 16, 2026').click();
    await question.getByRole('button', { name: W.forget, exact: true }).click();
    await expect(line).toHaveText(W.noAnswer);
    await expect(rows).toHaveCount(3);
    await forgetOf('Dec 16, 2026').click();
    await question.getByRole('button', { name: W.forget, exact: true }).click();
    await expect(rows).toHaveCount(2);
    expect(server.calls.filter((c) => c.route === 'device').map((c) => c.id)).toEqual(['1111111111111111', '1111111111111111']);
  });

  await test.step('answered 404 (somebody else forgot it first): the row goes, with no error', async () => {
    server.answer('device', () => {
      server.devices.delete(third);
      return OFF;
    });
    const asked = server.count('devices');
    await forgetOf('Dec 15, 2026').click();
    await question.getByRole('button', { name: W.forget, exact: true }).click();
    await expect(rows).toHaveCount(1);
    await expect.poll(() => server.count('devices')).toBeGreaterThan(asked);
    await expect(line).toHaveText(W.deviceForgotten);
    await expect(rows.nth(0)).toContainText(W.thisDevice);
    expect(server.devices.get(TOKEN).id).toBe(DEVICE_ID);
  });
  expect(server.problems).toEqual([]);
});

test('RM7. Turn reminders off while offline: kept as leaving until the server can be told; a new unlock sends no title', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  const server = await mockReminders(context, { now: NOW.getTime() });
  await seedReminders(page, { mode: 'on', list: LIST(), settings: { includeTitles: true } });
  await openReady(page);
  await expect.poll(() => server.count('schedule')).toBe(1);
  expect(server.schedules()[0].map((r) => r.title)).toEqual(['Alpha', 'Bravo']);
  const { panel } = await openTab(page);
  const line = panel.locator('.notify-status'); // the tab's role="status" line
  const tryAgain = panel.getByRole('button', { name: W.tryAgain, exact: true });
  const unlock = panel.getByRole('button', { name: 'Unlock', exact: true });

  await server.offline(true);
  await panel.getByRole('button', { name: W.turnOff, exact: true }).click();
  const question = page.getByRole('dialog', { name: W.turnOffTitle, exact: true });
  await expect(question).toContainText(W.turnOffText);
  await question.getByRole('button', { name: W.turnOffConfirm, exact: true }).click();
  await expect(panel.getByText(W.leaving, { exact: true })).toBeVisible();
  await expect(line).toHaveText(W.offline);
  await expect(unlock, 'no unlock while the old device is still on the server').toBeHidden();
  const stored = await remindersStored(page);
  expect(stored.settings).toMatchObject({ enabled: false, paused: false });
  expect(stored.device.token).toBe(TOKEN);
  await tryAgain.click();
  await expect(line).toHaveText(W.offline);
  expect(server.count('device')).toBe(0);

  await server.offline(false);
  await expect.poll(() => server.count('device')).toBe(1);
  await expect(unlock).toBeVisible();
  await expect(panel.getByText(W.leaving, { exact: true })).toBeHidden();
  await expect(line, 'the offline sentence is not true any more').toHaveText('');
  expect((await remindersStored(page)).device).toBeNull();
  expect(server.calls.filter((c) => c.route === 'device')[0]).toMatchObject({ token: TOKEN, id: DEVICE_ID });

  await panel.getByRole('button', { name: 'Generate', exact: true }).click();
  await panel.getByLabel('Access key').fill(ACCESS_KEY);
  await unlock.click();
  await expect(panel.getByText(W.on, { exact: true })).toBeVisible();
  await expect.poll(() => server.count('schedule')).toBe(2);
  expect(server.schedules()[1]).toHaveLength(2);
  expect(server.schedules()[1].filter((r) => 'title' in r)).toEqual([]);
  await expect(panel.getByRole('switch', { name: W.titlesLabel, exact: true })).not.toBeChecked();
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
    const { panel } = await openTab(page);
    await expect(panel.getByText(W.unreadable, { exact: true })).toBeVisible();
    await expect(panel.getByText(W.waiting, { exact: true }), 'the reason replaces the general line').toHaveCount(0);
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
    const { panel } = await openTab(page); // open under the question: it says why nothing goes
    await expect(panel.getByText(W.unreadable, { exact: true })).toHaveCount(0);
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
    // a wait for a lock can end during that jump (the cause is then `storage`, and the tab says so); the next tries say why again
    await expect(async () => {
      await run(page, 30_000);
      await expect(panel.getByText(W.unreadable, { exact: true })).toBeVisible({ timeout: 100 });
    }).toPass();
    expect(server.count('schedule')).toBe(2);
    await question.getByRole('button', { name: "Keep the other tab's list", exact: true }).click();
    await expect(question).toBeHidden();
    await run(page, 3000);
    await expect.poll(() => server.count('schedule')).toBe(3);
    expect(server.reminders).toHaveLength(1);
    await expect.poll(async () => (await remindersState(page)).waiting).toBe(false);
    await expect(panel.getByText(W.unreadable, { exact: true })).toHaveCount(0);
  });
  expect(server.problems).toEqual([]);
});

test('RM9. each refusal of a send or a press has its sentence; a 409 or a 413 waits for the next change, a 429 for its Retry-After', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  const server = await mockReminders(context, { now: NOW.getTime() });
  await seedReminders(page, { mode: 'on', list: LIST() });
  await openReady(page);
  await expect.poll(() => server.count('schedule')).toBe(1);
  const { dialog, panel } = await openTab(page);
  const warnings = panel.locator('.notify-lines.notify-warn li');
  const sent = async (n) => {
    await expect.poll(() => server.count('schedule')).toBe(n);
    await expect.poll(async () => (await remindersState(page)).running).toBe(false);
  };
  await expect(warnings).toHaveCount(0);

  await test.step('409 and 413: said, not retried on a timer, gone with the next change\'s send', async () => {
    let n = 1;
    for (const [status, words] of [[409, W.full], [413, W.large]]) {
      server.answer('schedule', { status, body: { error: 'refused' } }, { times: 1 });
      await edit(page, `${status}, the first change`);
      await run(page, 2500);
      await sent(n += 1);
      await expect(warnings).toHaveText([words]);
      await run(page, 200_000); // past a retry's 30 s and 2 min, and short of the 20-minute tick, which would send what waits
      expect(server.count('schedule'), `${status}: no retry`).toBe(n);
      await edit(page, `${status}, the next change`);
      await run(page, 2500);
      await sent(n += 1);
      await expect(warnings).toHaveCount(0);
    }
    expect(n).toBe(5);
  });

  await test.step('429: again after Retry-After, not before', async () => {
    await run(page, 700_000);
    server.answer('schedule', tooMany(120), { times: 1 });
    await edit(page, '429');
    await run(page, 2500);
    await sent(6);
    await expect(warnings).toHaveText([W.waiting]);
    await run(page, 110_000);
    expect(server.count('schedule'), 'before the 120 s').toBe(6);
    await run(page, 12_000);
    await sent(7);
    await expect(warnings).toHaveCount(0);
  });

  await test.step('404: the server doesn\'t send reminders; a press says the same, or how long to wait', async () => {
    await run(page, 700_000);
    server.answer('schedule', OFF, { times: 1 });
    await edit(page, '404');
    await run(page, 2500);
    await sent(8);
    await expect(warnings).toHaveText([W.off]);
    const line = panel.locator('.notify-status');
    const save = panel.getByRole('button', { name: W.saveTopic, exact: true });
    server.answer('topic', tooMany(120), { times: 1 });
    await save.click();
    await expect(line).toHaveText(W.tries('2 minutes'));
    server.answer('topic', OFF, { times: 1 });
    await save.click();
    await expect(line).toHaveText(W.off);
    await dialog.getByRole('button', { name: 'Done', exact: true }).click();
    server.answer('status', OFF);
    server.answer('devices', OFF);
    const again = await openTab(page);
    await expect(again.panel.locator('.notify-status')).toHaveText(W.off);
  });
  expect((await remindersStored(page)).device.token, 'no refusal forgets the device').toBe(TOKEN);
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

/** What doesn't fit in a dialog on a narrow screen: a sideways scroll (of the page, the dialog or a box in it), or a control outside the dialog. */
const misfits = (dialog) => dialog.evaluate((root) => {
  const box = root.getBoundingClientRect();
  const found = [];
  const page = document.scrollingElement;
  if (page.scrollWidth > page.clientWidth) found.push('the page scrolls sideways');
  if (box.left < -0.5 || box.right > window.innerWidth + 0.5) found.push('the dialog is wider than the screen');
  for (const node of [root, ...root.querySelectorAll('*')]) {
    if (node.tagName === 'INPUT' || node.clientWidth === 0) continue; // a long topic scrolls inside its own field
    if (getComputedStyle(node).overflowX !== 'visible' && node.scrollWidth > node.clientWidth + 1) found.push(`${node.className || node.tagName} scrolls sideways`);
  }
  for (const node of root.querySelectorAll('button, input, a, select, label.switch')) {
    const rect = node.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue; // hidden
    if (rect.left < box.left - 0.5 || rect.right > box.right + 0.5) found.push(`"${(node.textContent || node.type).slice(0, 30)}" is outside the dialog`);
  }
  return found;
});

test('RM11. at 390 and 320 px the tab (locked, on with a long topic and ten devices, leaving), About\'s question and its line fit: no sideways scroll, every control inside', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name === 'tablet', 'the narrow screens are set here; the desktop and the phone projects are enough (brief v1.8.2, Tests)');
  const server = await mockReminders(context, { now: NOW.getTime(), topic: 'W'.repeat(64) });
  for (let i = 1; i < 10; i += 1) server.devices.set(String(i).repeat(43), { id: String(i).repeat(16), created: NOW.getTime() - i * 86_400_000, lastSync: i % 2 ? NOW.getTime() : null });
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const at = `${width}px`;

    await test.step(`${at}: locked`, async () => {
      await seedReminders(page, { mode: 'locked', list: LIST() });
      await openReady(page);
      const { dialog, panel } = await openTab(page);
      await panel.getByRole('button', { name: 'Generate', exact: true }).click();
      await panel.getByRole('button', { name: 'Unlock', exact: true }).scrollIntoViewIfNeeded();
      expect(await misfits(dialog), at).toEqual([]);
    });

    await test.step(`${at}: on, a 64-character topic and ten devices`, async () => {
      await seedReminders(page, { mode: 'on', list: LIST(), device: { token: TOKEN, deviceId: DEVICE_ID, topic: 'W'.repeat(64) } });
      await openReady(page);
      const { dialog, panel } = await openTab(page);
      await expect(panel.locator('.notify-device-row')).toHaveCount(10);
      await expect(panel.getByRole('textbox', { name: 'ntfy topic' })).toHaveValue('W'.repeat(64));
      expect(await misfits(dialog), at).toEqual([]);
      await panel.getByRole('button', { name: W.turnOff, exact: true }).scrollIntoViewIfNeeded();
      expect(await misfits(dialog), `${at}, scrolled to the end`).toEqual([]);
    });

    await test.step(`${at}: About's question and the line of a failed Pause`, async () => {
      await seedReminders(page, { mode: 'on', list: LIST() });
      await openReady(page);
      await expect.poll(async () => (await remindersState(page)).running).toBe(false);
      await page.getByRole('button', { name: 'Open settings', exact: true }).click();
      const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
      await settings.getByRole('tab', { name: 'About', exact: true }).click();
      const choice = settings.getByRole('switch', { name: ALWAYS_CLASSIC_TEXT, exact: true });
      await choice.click();
      const question = page.getByRole('dialog', { name: CW.title, exact: true });
      await expect(question).toBeVisible();
      expect(await misfits(question), at).toEqual([]);
      server.answer('schedule', 'abort', { times: 1 });
      await question.getByRole('button', { name: CW.pause, exact: true }).click();
      const line = settings.locator('.classic-note');
      await expect(line).toHaveText(`${CW.pausedUnconfirmed} ${CW.again}`);
      await line.scrollIntoViewIfNeeded();
      expect(await misfits(settings), at).toEqual([]);
    });

    await test.step(`${at}: leaving`, async () => {
      server.answer('device', 'abort');
      await seedReminders(page, { mode: 'leaving', list: LIST() });
      await openReady(page);
      const { dialog, panel } = await openTab(page);
      await expect(panel.getByText(W.leaving, { exact: true })).toBeVisible();
      await panel.getByRole('button', { name: W.tryAgain, exact: true }).click();
      await expect(panel.locator('.notify-status')).toHaveText(W.noAnswer);
      expect(await misfits(dialog), at).toEqual([]);
      server.answer('device', null);
    });
  }
  expect(server.problems).toEqual([]);
});

test('RM11. by keyboard: unlock, Pause and Resume, Turn off; the focus stays on a button that stays, else goes to the heading', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  const server = await mockReminders(context, { now: NOW.getTime() });
  await seedReminders(page, { mode: 'locked', list: LIST() });
  await openReady(page);
  await page.getByRole('button', { name: 'Open settings', exact: true }).focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  const tab = dialog.getByRole('tab', { name: 'Notifications', exact: true });
  const panel = dialog.locator('#settings-panel-notifications');
  await dialog.getByRole('tab', { selected: true }).focus();
  for (let i = 0; i < 8 && (await tab.getAttribute('aria-selected')) !== 'true'; i += 1) await page.keyboard.press('ArrowDown');
  await expect(tab).toBeFocused();
  const heading = panel.getByRole('heading', { name: W.title, exact: true });
  const press = async (locator, key = 'Enter') => {
    for (let i = 0; i < 40; i += 1) {
      if (await locator.evaluate((e) => e === document.activeElement)) break;
      await page.keyboard.press('Tab');
    }
    await expect(locator).toBeFocused();
    await page.keyboard.press(key);
  };

  await press(panel.getByRole('button', { name: 'Generate', exact: true }));
  await expect(panel.getByRole('textbox', { name: 'ntfy topic' })).not.toHaveValue('');
  const key = panel.getByLabel('Access key');
  await press(key, 'Home');
  await page.keyboard.type(ACCESS_KEY);
  await page.keyboard.press('Enter');
  await run(page, 1000);
  expect(server.calls, 'Enter in the field sends nothing (B11)').toEqual([]);
  const said = panel.locator('.notify-status'); // what a screen reader hears
  await expect(said).toHaveRole('status');
  await press(panel.getByRole('button', { name: 'Unlock', exact: true }));
  await expect(panel.getByText(W.on, { exact: true })).toBeVisible();
  await expect(heading, 'Unlock is gone').toBeFocused();
  await expect(said).toHaveText(W.unlocked);

  const pause = panel.getByRole('button', { name: W.pause, exact: true });
  const resume = panel.getByRole('button', { name: W.resume, exact: true });
  await press(pause);
  await expect(panel.getByText(W.paused, { exact: true })).toBeVisible();
  await expect(resume, 'the same button, in the same place').toBeFocused();
  await expect(said).toHaveText(W.pausedNow);
  await page.keyboard.press('Space');
  await expect(panel.getByText(W.on, { exact: true })).toBeVisible();
  await expect(pause).toBeFocused();
  await expect(said).toHaveText(W.resumed);

  const off = panel.getByRole('button', { name: W.turnOff, exact: true });
  const question = page.getByRole('dialog', { name: W.turnOffTitle, exact: true });
  await press(off);
  await expect(question.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(question).toBeHidden();
  await expect(off).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(question).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(question.getByRole('button', { name: W.turnOffConfirm, exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('button', { name: 'Unlock', exact: true })).toBeVisible();
  await expect(heading, 'Turn off is gone').toBeFocused();
  await expect(said).toHaveText(W.turnedOff);
  expect(server.problems).toEqual([]);
});

test('RM12. Export raw data over a list that can\'t be read, with reminders on: only the list, no reminder key, token or topic, and nothing is sent', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  const server = await mockReminders(context, { now: NOW.getTime() });
  const raw = '[{"id":"t_x","title":"cut';
  await seedReminders(page, { mode: 'on', list: raw, settings: { includeTitles: true } });
  await openReady(page);
  const notice = page.locator('#notices [data-notice="read-only"]');
  const out = await downloadOf(page, () => notice.getByRole('button', { name: 'Export raw data', exact: true }).click());
  expect(JSON.parse(out.text).keys).toEqual({ 'hw.tasks': raw });
  for (const secret of ['mp.reminders', TOKEN, TOPIC, DEVICE_ID]) expect(out.text.includes(secret), secret).toBe(false);
  await run(page, 31_000);
  await run(page, PERIOD_MS);
  expect(server.calls).toEqual([]);
});
