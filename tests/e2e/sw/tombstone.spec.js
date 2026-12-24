// The tombstone, end to end (roadmap §7 v1.1.5, brief item 14). Real browsers, real time: a worker's timers ignore the page's
// clock, so the 10 s of the tombstone are waited out. Every test carries @timing (the second pass, one worker); the case that
// firefox and webkit run also carries @smoke.
//
// One activation covers several pages. A harness page (tests/harness/sw-page.html) registers /sw.js while the dev fault
// `dummy-sw` serves a dummy worker there; the dummy doesn't claim, so each page that should be controlled reloads after the
// registration (and the test asserts it is controlled before the update); the uncontrolled page is opened before the
// registration and never reloaded. Then the switch goes off and the page's registration.update() installs the tombstone.
//
//   A  answers mp-retire with mp-retire-handled (like the app that has booted will, v1.7.2)
//   B  controlled, never answers, opened with a #fragment: the tombstone navigates it, to its own URL without the fragment
//   U  never controlled, a <dialog> open: neither messaged nor navigated
//
// The frozen and hidden page cases need pages that Playwright does not emulate: tombstone-frozen.spec.js.

import { expect, test } from '../../helpers/swserver.js';
import { guard } from '../../helpers/guard.js';
import { deploy } from '../../helpers/deploy.js';

// firefox and webkit scan this folder under their own `use` (serviceWorkers: 'block' from the config): this file allows them.
test.use({ serviceWorkers: 'allow' });
guard();

const T_NAV_MIN = 9_000; // the tombstone waits 10 s; a navigation earlier than this is a bug (the margin is the poll's grain and the clock's)
const T_NAV_MAX = 20_000; // and one this late is too: the worker's pass runs at 10 s (WebKit needs a second or two more for its own steps)

/** Read a value from the page's own record, whatever document it is now (a navigation in between gives null). */
const record = async (page, fn) => {
  try {
    return await page.evaluate(fn);
  } catch {
    return null;
  }
};

test.describe('the tombstone retires an installed worker', () => {
  test('a page that answers is left alone; a visible page that does not is navigated after 10 s, to its URL without the fragment; an uncontrolled page with a dialog open is untouched; the caches and the registration are gone; requests do not wait for the activation', { tag: ['@timing', '@smoke'] }, async ({ context, page: A, swServer, browserName }, testInfo) => {
    test.setTimeout(150_000);
    // Changes on purpose in v1.7.1: the checkout has a sw.js, which the server answers in place of the tombstone: a site without one.
    await deploy(swServer, testInfo.outputPath('site'), { worker: false, harness: true });

    // U: opened first, before any worker exists, and never reloaded. It has a dialog open.
    const U = await context.newPage();
    await U.goto('/tests/harness/sw-page.html?id=U&dialog=1');
    test.skip(!(await U.evaluate(() => window.__sw.supported)), `'serviceWorker' is not in navigator in ${browserName} here: the tombstone's reply cannot be run in this engine (listed under "Untestable here")`);
    await expect(U.locator('#dlg')).toHaveAttribute('open', '');

    // The dummy worker is served at /sw.js; A registers it. It doesn't claim: nothing is controlled yet.
    await swServer.fault('dummy-sw', true);
    await A.goto('/tests/harness/sw-page.html?id=A&answer=1');
    const B = await context.newPage();
    await B.goto('/tests/harness/sw-page.html?id=B#x');
    expect(await A.evaluate(() => window.__sw.controlled())).toBe(false);
    expect(await B.evaluate(() => window.__sw.controlled())).toBe(false);
    expect(await A.evaluate(() => window.__sw.register('/sw.js'))).toBe(true);
    expect(await A.evaluate(() => window.__sw.controlled()), 'the dummy does not claim: the registering page is not controlled').toBe(false);

    // The pages that should be controlled reload; U does not.
    await A.reload();
    await B.reload();
    expect(B.url()).toMatch(/\?id=B#x$/);
    await expect.poll(() => A.evaluate(() => window.__sw.controlled()), { message: 'A is controlled after its reload' }).toBe(true);
    await expect.poll(() => B.evaluate(() => window.__sw.controlled()), { message: 'B is controlled after its reload' }).toBe(true);
    expect(await U.evaluate(() => window.__sw.controlled()), 'U was open before the registration and was never reloaded').toBe(false);

    // Two caches to see deleted.
    expect(await A.evaluate(() => window.__sw.makeCaches(['mp-test-one', 'mp-test-two']))).toEqual(['mp-test-one', 'mp-test-two']);
    const before = {
      A: await A.evaluate(() => window.__sw.loadId),
      B: await B.evaluate(() => window.__sw.loadId),
      U: await U.evaluate(() => window.__sw.loadId),
    };

    // The switch goes off; the update installs the tombstone (its bytes, hence its ETag, differ from the dummy's).
    await swServer.fault('dummy-sw', false);
    const updated = await A.evaluate(() => window.__sw.update());
    // Firefox rejects update() when the tombstone has already unregistered itself before the update job settled: the worker did run
    expect(updated === true || /uninstalled/.test(String(updated)), `update() answered ${updated}`).toBe(true);
    await expect.poll(() => A.evaluate(() => window.__sw.retires.length), { timeout: 15_000, message: 'A receives mp-retire' }).toBe(1);
    await expect.poll(() => B.evaluate(() => window.__sw.retires.length), { timeout: 15_000, message: 'B receives mp-retire' }).toBe(1);
    // t0: the moment the tombstone's message reached A, by A's own clock (the tombstone's 10 s start a few ms before)
    const t0 = await A.evaluate(() => window.__sw.retires[0].at);
    const since = () => Date.now() - t0;

    // A request from a controlled page during the 10 s window is not held up by the activation: the tombstone has no fetch listener.
    // (WebKit holds the first request for the whole 10 s if the worker has one; Chromium and Firefox do not, so there the unit test
    // of the listeners is what pins it.)
    const probe = await A.evaluate(() => window.__sw.probe('/v1/js/app.js'));
    expect(probe.status).toBe(200);
    expect(probe.ms, `a same-origin request from a controlled page took ${Math.round(probe.ms)} ms during the window`).toBeLessThan(2_000);
    expect(since(), 'the probe ran inside the 10 s window').toBeLessThan(T_NAV_MIN);

    // Just before the mark: nothing has moved, and both pages that matter report 'visible', so a hidden page can't pass for the wrong reason
    await new Promise((r) => setTimeout(r, Math.max(0, T_NAV_MIN - 500 - since())));
    expect(await B.evaluate(() => window.__sw.loadId), 'B is not navigated before about 9 s').toBe(before.B);
    expect(await A.evaluate(() => document.visibilityState)).toBe('visible');
    expect(await B.evaluate(() => document.visibilityState)).toBe('visible');

    // B did not answer and is visible: navigated, to its own URL without the fragment (its load id changes)
    let navigatedAt = null;
    await expect.poll(async () => {
      const id = await record(B, () => window.__sw.loadId);
      if (id !== null && id !== before.B && navigatedAt === null) navigatedAt = since();
      return navigatedAt !== null;
    }, { timeout: 15_000, intervals: [100], message: 'B is navigated after the 10 s' }).toBe(true);
    expect(navigatedAt, `B was navigated ${navigatedAt} ms after the message: not before about 9 s`).toBeGreaterThanOrEqual(T_NAV_MIN);
    expect(navigatedAt, `B was navigated ${navigatedAt} ms after the message: not much after 10 s`).toBeLessThanOrEqual(T_NAV_MAX);
    expect(B.url(), 'to its own URL, the fragment dropped').toMatch(/\/tests\/harness\/sw-page\.html\?id=B$/);
    expect(await B.evaluate(() => window.__sw.controlledAtLoad), 'and the registration is gone, so the new document is not controlled').toBe(false);

    // A answered: still the same document, after the mark, and it answered exactly once
    expect(await A.evaluate(() => window.__sw.loadId), 'A answered, so it is not navigated').toBe(before.A);
    expect(await A.evaluate(() => window.__sw.answered)).toBe(1);
    expect(await A.evaluate(() => window.__sw.retires.length)).toBe(1);

    // U: never controlled, so never messaged and never navigated; its dialog is still open
    expect(await U.evaluate(() => window.__sw.loadId), 'U is not navigated').toBe(before.U);
    expect(await U.evaluate(() => window.__sw.retires.length), 'U is not messaged').toBe(0);
    await expect(U.locator('#dlg')).toHaveAttribute('open', '');

    // Every cache is gone and the registration is removed
    await expect.poll(() => A.evaluate(() => window.__sw.cacheNames()), { message: 'the tombstone deleted every cache' }).toEqual([]);
    await expect.poll(() => A.evaluate(() => window.__sw.registrations()), { message: 'the registration is removed' }).toBe(0);
    expect(await U.evaluate(() => window.__sw.registrations())).toBe(0);
  });
});
