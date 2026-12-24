// The tombstone's /v1/ rule in a real browser (v1.3.0, brief item 14). The frozen worker (server/lib/tombstone.mjs) never messages
// and never navigates a client whose path starts with /v1/ ("pages at /v1/ are network-only and may be in the middle of a save");
// until /v1/ was served, only the fake-client unit test (tests/unit/tombstone.test.js) covered it. This is the real case: classic 1.1
// at /v1/, controlled by a registered worker, stays untouched while the tombstone retires everything else.
//
//   A  the harness page that registers /sw.js (the dummy worker, while `dummy-sw` is on) and answers mp-retire, as tombstone.spec.js
//      does; it reloads after the registration and is polled as controlled, because the dummy never claims and the tombstone's
//      clients.matchAll() has no includeUncontrolled: an uncontrolled A would never get mp-retire and the wait would time out
//   P  classic at /v1/, opened after the registration, so it is controlled, and visible, so a hidden page can't pass for the
//      wrong reason (navigateStragglers skips a hidden page); it never answers
//
// The switch goes off, A's update() installs the tombstone, and once A has received mp-retire the test waits until T_NAV_MAX after that
// moment (the tombstone's navigation is due at 10 s). Then P still holds its marker (never navigated), has received no message, is at the
// URL it had, and the registration is gone. Chromium only (the sw project); real time, so the test carries @timing and not @smoke.

import { expect, test } from '../../helpers/swserver.js';
import { guard } from '../../helpers/guard.js';
import { deploy } from '../../helpers/deploy.js';
import { seed } from '../../helpers/seed.js';
import { knownUser } from '../../helpers/classic-version.js';
import { V1_URL } from '../../helpers/urls.js';
import { waitForLoaded } from '../classic/ready.js';

test.use({ serviceWorkers: 'allow' });
guard(); // nothing is allowed

const T_NAV_MAX = 20_000; // as tombstone.spec.js: the worker's pass runs at 10 s, and one this late is too late

test('the tombstone never messages or navigates a page of /v1/, which is controlled and visible', { tag: '@timing' }, async ({ context, page: A, swServer }, testInfo) => {
  test.setTimeout(150_000);
  // Changes on purpose in v1.7.1: the checkout has a sw.js, which the server answers in place of the tombstone: a site without one.
  await deploy(swServer, testInfo.outputPath('site'), { worker: false, harness: true });

  // A registers the dummy worker, then reloads and is polled as controlled.
  await swServer.fault('dummy-sw', true);
  await A.goto('/tests/harness/sw-page.html?id=A&answer=1');
  expect(await A.evaluate(() => window.__sw.register('/sw.js'))).toBe(true);
  await A.reload();
  await expect.poll(() => A.evaluate(() => window.__sw.controlled()), { message: 'A is controlled after its reload' }).toBe(true);

  // P: classic at /v1/, opened after the registration. Its init script keeps a record of every message the worker sends it.
  const P = await context.newPage();
  await P.addInitScript(() => {
    window.__messages = [];
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.addEventListener('message', (event) => window.__messages.push(event.data));
    navigator.serviceWorker.startMessages?.(); // listeners added with addEventListener only start receiving after this (or DOMContentLoaded)
  });
  await seed(P, { local: knownUser() });
  await P.goto(V1_URL);
  await waitForLoaded(P);
  expect(new URL(P.url()).pathname).toBe('/v1/');
  expect(await P.evaluate(() => navigator.serviceWorker.controller !== null), 'P is controlled by the registered worker').toBe(true);
  expect(await P.evaluate(() => document.visibilityState)).toBe('visible');
  await P.evaluate(() => { window.__mark = 1; });
  const urlBefore = P.url();

  // The switch goes off; the update installs the tombstone.
  await swServer.fault('dummy-sw', false);
  const updated = await A.evaluate(() => window.__sw.update());
  expect(updated === true || /uninstalled/.test(String(updated)), `update() answered ${updated}`).toBe(true);
  await expect.poll(() => A.evaluate(() => window.__sw.retires.length), { timeout: 15_000, message: 'A receives mp-retire' }).toBe(1);
  const t0 = await A.evaluate(() => window.__sw.retires[0].at); // by A's own clock, as tombstone.spec.js measures it

  // Wait out the tombstone's whole pass: its navigation of a visible page that did not answer is due at 10 s.
  await new Promise((r) => setTimeout(r, Math.max(0, T_NAV_MAX - (Date.now() - t0))));
  expect(await P.evaluate(() => document.visibilityState), 'P is still visible, so being left alone is not a hidden page').toBe('visible');

  // P was neither messaged nor navigated
  expect(await P.evaluate(() => window.__mark), 'P was not navigated: its marker is still there').toBe(1);
  expect(await P.evaluate(() => window.__messages), 'P received no message').toEqual([]);
  expect(P.url()).toBe(urlBefore);
  // and the tombstone did its work on the rest
  await expect.poll(() => A.evaluate(() => window.__sw.registrations()), { message: 'the registration is removed' }).toBe(0);
  expect(await A.evaluate(() => window.__sw.answered)).toBe(1);
});
