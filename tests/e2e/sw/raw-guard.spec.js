// The guard feed of the raw pages (v1.1.5 review SW-2). tombstone-frozen.spec.js opens its pages over a plain DevTools connection
// (tests/helpers/rawchrome.js), where Playwright's guard hook can't see them: rawchrome feeds a createGuard() instance by hand
// (console, page errors, requests, and the CSP violations through the guard's init script). That spec ends with g.assertClean(),
// which passes just as well when the feed is dead, so this one shows the feed sees what it is for: all four kinds of problem on a
// raw page, and the error of a service worker.
//
// It lives under tests/e2e/sw/ (Chromium's DevTools only; the sw project runs it, and firefox and webkit don't select it: it carries
// no @smoke). Every test there carries @timing, this one too although it waits for nothing: the folder runs in the second pass.
//
// The page is served under the classic CSP (the harness page of the fixture server), so an inline script and a request to another
// host are what they would be in classic. The worker is a site file: /v1/js/app.js registered as a worker script of scope /v1/js/. It
// uses the page's globals, so it throws a ReferenceError when a worker first runs it; no fault mode and no change to the tombstone
// is needed. Mutations that fail here: attachGuard() made a no-op (both tests), an empty VIOLATION_REPORTER_SOURCE (the first),
// watchWorkers() made a no-op (the second). The first also shows that newPage's `initScript` runs before the page's own scripts
// (v1.7.2): it fails with the option ignored, or its source run after the load.

import { expect, test } from '../../helpers/swserver.js';
import { createGuard, guard, PROBLEM_KINDS } from '../../helpers/guard.js';
import { launchRawChrome } from '../../helpers/rawchrome.js';

test.use({ serviceWorkers: 'allow' });
guard(); // every spec is under the guard; the pages here are raw ones, and each test makes the guard instances it checks itself

test.describe('the guard feed of a raw page', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', "the raw pages are Chromium's DevTools protocol (listed under \"Untestable here\")");

  test('lists a console error, a page error, a request to another origin and an inline-script CSP violation', { tag: '@timing' }, async ({ swServer }) => {
    test.setTimeout(60_000);
    const g = createGuard({ origin: swServer.url });
    const raw = await launchRawChrome();
    try {
      const ctx = await raw.newContext();
      const page = await ctx.newPage(`${swServer.url}/tests/harness/sw-page.html?id=guard`, { guard: g, initScript: 'window.__early = typeof window.__sw' });
      expect(await page.evaluate('[window.__early, typeof window.__sw]'), 'the initScript ran before the page made window.__sw').toEqual(['undefined', 'object']);
      expect(g.problems(), 'a quiet page is quiet').toEqual([]);

      await page.evaluate(`(() => {
        console.error('raw-guard console error');
        setTimeout(() => { throw new Error('raw-guard page error'); }, 0);
        const script = document.createElement('script');
        script.textContent = 'window.rawGuardInline = 1';
        document.head.appendChild(script);
      })()`);

      // A request to another origin: localhost is not 127.0.0.1, so it is another origin, and a page navigation (unlike a
      // fetch or an image) is not held back by the page's CSP, so the request really leaves. The server answers localhost on its own port.
      const other = `http://localhost:${swServer.port}/tests/harness/sw-page.html?id=other`;
      await ctx.newPage(other, { guard: g });

      const text = (kind) => g.problems().filter((p) => p.kind === kind).map((p) => p.text).join('\n');
      await expect.poll(() => [...new Set(g.problems().map((p) => p.kind))].sort(), { timeout: 10_000, message: `the guard saw only ${JSON.stringify(g.problems())}` }).toEqual([...PROBLEM_KINDS].sort());
      expect(text('console.error')).toContain('raw-guard console error');
      expect(text('page error')).toContain('raw-guard page error');
      expect(text('request')).toContain(other);
      expect(text('csp violation')).toMatch(/script-src-elem blocked inline \(document http:\/\/127\.0\.0\.1:\d+\/tests\/harness\/sw-page\.html\?id=guard/);
      expect(() => g.assertClean(), 'and assertClean() throws').toThrow(/Console guard: \d+ problem/);
    } finally {
      await raw.close();
    }
  });

  test("a service worker's error reaches the guard (watchWorkers)", { tag: '@timing' }, async ({ swServer }) => {
    test.setTimeout(60_000);
    const g = createGuard({ origin: swServer.url });
    const raw = await launchRawChrome();
    try {
      const ctx = await raw.newContext();
      await ctx.watchWorkers(g);
      // The page itself is not fed: whatever the guard lists came from the worker's own target.
      const page = await ctx.newPage(`${swServer.url}/tests/harness/sw-page.html?id=worker`);
      const result = await page.evaluate('window.__sw.register("/v1/js/app.js").then((ok) => "registered " + ok, (err) => "rejected: " + err.message)');
      expect(result, 'the worker script throws when it first runs, so the registration fails').toMatch(/^rejected: .*evaluation failed/);
      await expect.poll(() => g.problems(), { timeout: 10_000, message: "the worker's exception reached the guard" }).toEqual(
        expect.arrayContaining([expect.objectContaining({ kind: 'page error', text: expect.stringMatching(/^ReferenceError: .* is not defined\n\s+at http:\/\/127\.0\.0\.1:\d+\/v1\/js\/app\.js/) })]),
      );
    } finally {
      await raw.close();
    }
  });
});
