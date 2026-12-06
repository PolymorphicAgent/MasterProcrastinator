// The swServer fixture (tests/helpers/swserver.js) in a project that does NOT allow service workers (v1.1.5, brief item 13).
// §6 also gives the fixture to tests outside tests/e2e/sw/ that use /__dev/fault (v1.3.9's v1-missing, v1.7.1's fault cases):
// their pages must stay uncontrolled, so the fixture never touches `serviceWorkers` and the config's 'block' holds. The first
// test pins that: a page of the fixture's own server, with the dummy worker being served at /sw.js, tries to register it,
// reloads, and `navigator.serviceWorker.controller` is still null. tests/e2e/sw/ asserts the opposite on a controlled page
// (in the same engines), so neither half can pass by the other being broken.
//
// The other tests are the fixture's own promises that need a browser: its url and baseURL, the printed-root check, the port kept
// over a restart (and a restart in production mode), /__dev/fault from the Node side, the origin registered with the guard
// (the page is on a port other than the project's baseURL), and the stop at teardown. The promises that need no browser (the
// printed-root check, the retry on EADDRINUSE, a restart with another script) are tests/server/swserver.test.js.

import { expect, test } from '../../helpers/swserver.js';
import { guard } from '../../helpers/guard.js';

guard(); // the page is on the fixture's port, not the project's baseURL: the registered origin is what keeps the guard quiet

test.describe.configure({ mode: 'serial' }); // the last test reads what the one before it left

test.describe('swServer outside the sw project', () => {
  test('a page registers /sw.js (the dummy is on), reloads, and is still not controlled: serviceWorkers stay blocked', async ({ page, swServer }, testInfo) => {
    expect(testInfo.project.name).not.toBe('sw');
    expect(testInfo.project.use.serviceWorkers).toBe('block');
    await swServer.fault('dummy-sw', true);
    await page.goto('/tests/harness/sw-page.html?id=blocked');
    expect(page.url().startsWith(`${swServer.url}/tests/harness/sw-page.html`)).toBe(true);
    // the worker is really there to be registered: /sw.js is the dummy while the fault is on
    const served = await page.evaluate(async () => (await fetch('/sw.js', { cache: 'no-store' })).text());
    expect(served).toContain('dummy-sw');

    // Chromium refuses the registration when service workers are blocked; what an engine does with it does not matter, the page must not become controlled
    await page.evaluate(async () => {
      try {
        await window.__sw.register('/sw.js');
      } catch {
        // refused: that is the blocked case
      }
    });
    await page.reload();
    expect(await page.evaluate(() => navigator.serviceWorker?.controller ?? null)).toBeNull();
    expect(await page.evaluate(() => window.__sw.controlled())).toBe(false);
    await page.reload();
    expect(await page.evaluate(() => navigator.serviceWorker?.controller ?? null)).toBeNull();
  });

  test('url is http://127.0.0.1:<port>, the baseURL is it, and the server prints this checkout as its root, not the shared server', async ({ page, baseURL, swServer }) => {
    expect(swServer.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(baseURL).toBe(swServer.url);
    expect(swServer.alive()).toBe(true);
    const response = await page.goto('/tests/harness/sw-page.html');
    expect(response.status()).toBe(200);
    expect(decodeURIComponent(response.headers()['x-mp-root']).toLowerCase()).toBe(swServer.root.toLowerCase());
    expect(swServer.port).not.toBe(Number(process.env.MP_PORT));
  });

  test('restart keeps the port, clears the switch, and can start production mode; fault() is refused there', async ({ page, swServer }) => {
    const port = swServer.port;
    await swServer.fault('dummy-sw', true);
    expect(await (await fetch(`${swServer.url}/sw.js`)).text()).toContain('dummy-sw');
    await swServer.restart();
    expect(swServer.port).toBe(port);
    expect(swServer.url).toBe(`http://127.0.0.1:${port}`);
    expect(await (await fetch(`${swServer.url}/sw.js`)).text(), 'a restart clears the switch (in memory, per process)').not.toContain('dummy-sw');
    // the page's origin is still the allowed one after the restart (the guard stays quiet)
    await page.goto('/tests/harness/sw-page.html');
    await swServer.restart({ dev: false });
    expect(swServer.port).toBe(port);
    await expect(swServer.fault('dummy-sw', true)).rejects.toThrow(/405/); // production: no fault route
    await swServer.restart();
    await swServer.fault('dummy-sw', true); // dev again: it works
  });

  let lastPort = 0;
  test('the server stops with the test (part 1: remember the port)', async ({ swServer }) => {
    lastPort = swServer.port;
    expect(swServer.alive()).toBe(true);
  });

  test('the server stops with the test (part 2: nothing of this checkout listens there any more)', async () => {
    expect(lastPort).toBeGreaterThan(0);
    const answer = await fetch(`http://127.0.0.1:${lastPort}/`).then((r) => r.headers.get('x-mp-root'), () => null);
    expect(answer, 'the previous test server was stopped at its teardown').toBeNull();
  });
});
