// Reminders and the service worker (v1.8.2; the brief's Tests, "sw/reminders-offline"): after the Pause of "Always open classic", the page the worker serves
// offline, and then online, asks the reminder server for nothing but an empty schedule. A server of the test's own whose site is a stamped copy
// (tests/helpers/deploy.js); the reminder server is `mockReminders` on the context's route, so the network is never used. The clock is the real one: every
// send here goes at once (a load, a press, `online`), and the due times are counted from the real now.
//
// Mutations the test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   RO1  the flag not read at a send (the load of the kept page, or `online`, sends the full schedule); `online` not telling the engine

import { expect, test } from '../../helpers/swserver.js';
import { guard } from '../../helpers/guard.js';
import { deploy } from '../../helpers/deploy.js';
import { localDate } from '../../../src/core/time.js';
import { ALWAYS_CLASSIC_TEXT, CLASSIC_REMINDER_WORDS as CW } from '../../../src/ui/settings/about.js';
import { noWebGL, storeIdle, waitBooted } from '../app/support.js';
import { mockReminders, remindersState, remindersStored, seedReminders } from '../app/reminders-support.js';
import { item, openControlled, workerOf } from './support.js';

// firefox and webkit scan this folder under their own `use` (serviceWorkers: 'block' from the config): this file allows them.
test.use({ serviceWorkers: 'allow' });

guard();

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

test('RO1. after the Pause of "Always open classic", the kept page offline and then online asks for nothing but an empty schedule', { tag: '@timing' }, async ({ page, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  await deploy(swServer, testInfo.outputPath('b0'));
  const server = await mockReminders(context);
  const due = localDate(Date.now() + 3 * 86_400_000);
  await seedReminders(page, { mode: 'on', list: [item('t_a', 'Alpha', { due, dueTime: '10:00', reminders: [60] })] });
  const landed = async (count) => {
    await expect.poll(() => server.count('schedule')).toBe(count);
    await expect.poll(async () => (await remindersState(page)).running).toBe(false);
  };
  await openControlled(page); // two loads: the second is the worker's page, and each sends
  await landed(2);
  expect(server.reminders).toHaveLength(1);

  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settings.getByRole('tab', { name: 'About', exact: true }).click();
  const choice = settings.getByRole('switch', { name: ALWAYS_CLASSIC_TEXT, exact: true });
  await choice.click();
  await page.getByRole('dialog', { name: CW.title, exact: true }).getByRole('button', { name: CW.pause, exact: true }).click();
  await expect(choice).toBeChecked();
  await landed(3);
  expect(server.reminders).toEqual([]);

  await server.offline(true);
  await page.reload(); // the choice is classic, and offline the new app opens all the same
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
  expect((await workerOf(page)).controlled).toBe(true);
  await expect.poll(async () => (await remindersState(page)).cause).toBe('offline');
  expect(server.count('schedule'), 'offline: nothing is asked').toBe(3);

  await server.offline(false);
  await landed(4);
  await expect.poll(async () => (await remindersState(page)).waiting).toBe(false);
  expect(server.schedules().slice(2), 'from the Pause on').toEqual([[], []]);
  expect((await remindersStored(page)).settings.paused).toBe(true);
  expect(server.problems).toEqual([]);
});
