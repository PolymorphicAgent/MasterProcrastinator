// The tombstone and pages that are not in front (roadmap §7 v1.1.5, brief item 14): a page frozen through CDP isn't navigated and
// receives mp-retire once it resumes; a hidden background page is messaged at once and isn't navigated either; only a visible
// page that did not answer is navigated.
//
// Playwright keeps every page it drives 'visible' (focus emulation) and then ignores Page.setWebLifecycleState('frozen'), so the
// pages of this test are opened over a plain DevTools connection (tests/helpers/rawchrome.js) in the new headless Chromium,
// where a tab behind another is 'hidden' and 'frozen' really freezes. The case fails loudly if a page that should be hidden is
// not: it reads, from the page's own record, that it was 'hidden' while frozen. Chromium only (CDP); skipped elsewhere.
//
// The server is the swServer fixture (its own mp-server --dev); the guard is fed by hand from the raw pages.

import { expect, test } from '../../helpers/swserver.js';
import { createGuard, guard } from '../../helpers/guard.js';
import { launchRawChrome } from '../../helpers/rawchrome.js';

test.use({ serviceWorkers: 'allow' });
// The pages of this test are raw ones that the hook can't see; they feed a createGuard() instance by hand (below). guard() is here for
// the rule that every spec is under the guard, and for any Playwright page a later case adds.
guard();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test.describe('the tombstone and pages that are not in front', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', "Page.setWebLifecycleState is Chromium's DevTools protocol: no other engine can freeze a page this way (listed under \"Untestable here\")");

  test('a frozen page is not navigated and gets mp-retire when it resumes; a hidden page is messaged at once and not navigated; a visible page that does not answer is navigated', { tag: ['@timing', '@smoke'] }, async ({ swServer }) => {
    test.setTimeout(150_000);
    const g = createGuard({ origin: swServer.url });
    const raw = await launchRawChrome();
    try {
      const ctx = await raw.newContext();
      const open = (query) => ctx.newPage(`${swServer.url}/tests/harness/sw-page.html?${query}`, { guard: g });

      // F registers the dummy worker and reloads: controlled. (Tabs: F in front.)
      await swServer.fault('dummy-sw', true);
      const F = await open('id=F');
      expect(await F.evaluate('window.__sw.register("/sw.js")')).toBe(true);
      await F.reload();
      expect(await F.evaluate('window.__sw.controlled()'), 'F is controlled after its reload').toBe(true);
      // H and G are opened after the registration, so they are controlled from their first load. Each new tab hides the one before.
      const H = await open('id=H');
      const G = await open('id=G');
      expect(await H.evaluate('window.__sw.controlled()')).toBe(true);
      expect(await G.evaluate('window.__sw.controlled()')).toBe(true);
      expect(await G.evaluate('document.visibilityState'), 'G is in front').toBe('visible');
      expect(await H.evaluate('document.visibilityState'), 'H is behind G: a background tab is hidden here').toBe('hidden');
      expect(await F.evaluate('document.visibilityState')).toBe('hidden');
      const loadIds = { F: await F.evaluate('window.__sw.loadId'), H: await H.evaluate('window.__sw.loadId'), G: await G.evaluate('window.__sw.loadId') };
      await F.evaluate('window.__sw.makeCaches(["mp-frozen-one", "mp-frozen-two"])');

      // F is frozen (a frozen page can't answer evaluate: nothing is asked of it until it resumes)
      await F.freeze();
      await sleep(300);

      // The update installs the tombstone.
      await swServer.fault('dummy-sw', false);
      expect(await G.evaluate('window.__sw.update()')).toBe(true);
      await expect.poll(() => H.evaluate('window.__sw.retires.length'), { timeout: 15_000, message: 'the hidden page H is messaged without waiting' }).toBe(1);
      await expect.poll(() => G.evaluate('window.__sw.retires.length'), { timeout: 15_000 }).toBe(1);
      const t0 = await H.evaluate('window.__sw.retires[0].at');
      const retireOfH = await H.evaluate('window.__sw.retires[0]');
      const retireOfG = await G.evaluate('window.__sw.retires[0]');
      expect(retireOfH.visibility, 'H was hidden when the message reached it').toBe('hidden');
      expect(retireOfG.visibility).toBe('visible');
      expect(Math.abs(retireOfH.at - retireOfG.at), 'the hidden page got the message with the visible one (one activation), not at the 10 s mark').toBeLessThan(3_000);

      // After the mark: G (visible, never answered) is navigated; H (hidden) and F (frozen) are not
      await expect.poll(async () => {
        try {
          return await G.evaluate('window.__sw.loadId');
        } catch {
          return null; // mid-navigation
        }
      }, { timeout: Math.max(3_000, 17_000 - (Date.now() - t0)), intervals: [100], message: 'G, visible and silent, is navigated' }).not.toBe(loadIds.G);
      expect(Date.now() - t0, 'G was navigated at the 10 s mark, not earlier').toBeGreaterThanOrEqual(9_000);
      await sleep(Math.max(0, 12_500 - (Date.now() - t0)));
      expect(await H.evaluate('window.__sw.loadId'), 'H, hidden, is not navigated').toBe(loadIds.H);
      expect(await H.evaluate('window.__sw.retires.length')).toBe(1);

      // F resumes after the mark: it receives mp-retire now, was 'hidden' while frozen, and is still the same document
      const resumedAt = Date.now();
      expect(resumedAt - t0, 'F resumes after the 10 s mark').toBeGreaterThan(10_000);
      await F.resume();
      await expect.poll(() => F.evaluate('window.__sw.retires.length'), { timeout: 10_000, message: 'F receives mp-retire once resumed' }).toBe(1);
      const record = await F.evaluate('({ loadId: window.__sw.loadId, retires: window.__sw.retires, events: window.__sw.events })');
      const frozenEvent = record.events.find((e) => e.type === 'freeze');
      expect(frozenEvent, 'the page saw a freeze event (it was really frozen)').toBeTruthy();
      expect(frozenEvent.visibility, "the page was 'hidden' while frozen").toBe('hidden');
      expect(record.loadId, 'F is not navigated').toBe(loadIds.F);
      expect(record.retires[0].at, 'mp-retire arrived after the resume').toBeGreaterThanOrEqual(resumedAt);
      expect(record.retires[0].visibility).toBe('hidden');
      const resumeEvent = record.events.find((e) => e.type === 'resume');
      expect(resumeEvent && resumeEvent.at, 'the page saw its resume before the message').toBeLessThanOrEqual(record.retires[0].at);
      await sleep(2_000);
      expect(await F.evaluate('window.__sw.loadId'), 'and still not navigated afterwards').toBe(loadIds.F);

      // The caches are gone and the registration is removed, from the page that was frozen too
      expect(await F.evaluate('window.__sw.cacheNames()')).toEqual([]);
      expect(await F.evaluate('window.__sw.registrations()')).toBe(0);
      g.assertClean();
    } finally {
      await raw.close();
    }
  });
});
