// The tombstone and pages that are not in front (roadmap §7 v1.1.5, brief item 14): a page frozen through CDP isn't navigated and
// receives mp-retire once it resumes; a hidden background page is messaged at once and isn't navigated either; only a visible
// page that did not answer is navigated.
//
// Playwright keeps every page it drives 'visible' (focus emulation) and then ignores Page.setWebLifecycleState('frozen'), so the
// pages of this test are opened over a plain DevTools connection (tests/helpers/rawchrome.js) in the new headless Chromium,
// where a tab behind another is 'hidden' and 'frozen' really freezes. The case fails loudly if a page that should be hidden is
// not: it reads, from the page's own record, that it was 'hidden' while frozen. Chromium only (CDP); skipped elsewhere.
//
// The server is the swServer fixture (its own mp-server --dev); the guard is fed by hand from the raw pages (and from the service
// workers of their context: raw-guard.spec.js shows that this feed sees what it should).
//
// Time. Every check hangs on an event, never on how long a message took to arrive (a loaded machine delays any of them): the clock
// starts at `updateAt`, taken just before the update that installs the tombstone, so the activation, and with it the mark
// (activation + WAIT_MS), can't come earlier. "At once" is: the hidden page's message came less than WAIT_MS after updateAt (a message
// sent at the mark comes at least WAIT_MS after it). "At the mark" is: the visible page's new document was loaded at least WAIT_MS
// after updateAt (it can't fail while the tombstone waits, however slow the machine). A page's evidence is read in one evaluate that
// sees its message, and the harness page keeps each load's record in sessionStorage, so a read that a stall delayed past the
// navigation still finds what the page saw before it.

import { expect, test } from '../../helpers/swserver.js';
import { createGuard, guard } from '../../helpers/guard.js';
import { deploy } from '../../helpers/deploy.js';
import { launchRawChrome } from '../../helpers/rawchrome.js';
import { TOMBSTONE_JS } from '../../../server/lib/tombstone.mjs';

test.use({ serviceWorkers: 'allow' });
// The pages of this test are raw ones that the hook can't see; they feed a createGuard() instance by hand (below). guard() is here for
// the rule that every spec is under the guard, and for any Playwright page a later case adds.
guard();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The tombstone's wait, read from its source (`var WAIT_MS = 10000;`) so that this test follows it.
const WAIT_MS = Number(/var WAIT_MS = (\d+);/.exec(TOMBSTONE_JS)?.[1]);
const POLL_MS = 30_000; // far above the mark: a poll that is slow to see a message still sees it
const HOLD_MS = 2_500; // how long after G's navigation has been seen H is checked again

/**
 * One read of a page's evidence, in one evaluate: the first mp-retire its load `loadId` saw (null: none yet; once the page has been
 * navigated this comes from the harness page's sessionStorage record), the page's visibility now, and its current loadId.
 */
const evidence = (page, loadId) => page.evaluate(`(() => {
  const r = window.__sw;
  const rec = r.recordOf(${JSON.stringify(loadId)});
  return { retire: (rec && rec.retires[0]) || null, visibility: document.visibilityState, loadId: r.loadId };
})()`);

/** The read of `until` for "this load of the page has received mp-retire": its evidence, or null. */
const retired = (loadId) => async (page) => {
  const seen = await evidence(page, loadId);
  return seen.retire ? seen : null;
};

/** Poll until `read(page)` returns something other than null; a read that throws (mid-navigation) is tried again. */
async function until(page, label, read) {
  const end = Date.now() + POLL_MS;
  let last = null;
  for (;;) {
    try {
      const got = await read(page);
      if (got !== null) return got;
      last = 'nothing yet';
    } catch (err) {
      last = err.message;
    }
    if (Date.now() > end) throw new Error(`${label} did not happen in ${POLL_MS / 1000} s (last read: ${last})`);
    await sleep(100);
  }
}

test.describe('the tombstone and pages that are not in front', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', "Page.setWebLifecycleState is Chromium's DevTools protocol: no other engine can freeze a page this way (listed under \"Untestable here\")");

  test('a frozen page is not navigated and gets mp-retire when it resumes; a hidden page is messaged at once and not navigated; a visible page that does not answer is navigated', { tag: ['@timing', '@smoke'] }, async ({ swServer }, testInfo) => {
    test.setTimeout(150_000);
    // Changes on purpose in v1.7.1: the checkout has a sw.js, which the server answers in place of the tombstone: a site without one.
    await deploy(swServer, testInfo.outputPath('site'), { worker: false, harness: true });
    const g = createGuard({ origin: swServer.url });
    // A stall anywhere fails the test at 120 s and says where it was (the test's own timeout at 150 s would say nothing).
    let stage = 'launching Chromium';
    let watchdog;
    const stalled = new Promise((resolve, reject) => {
      watchdog = setTimeout(() => reject(new Error(`the test stalled at: ${stage}`)), 120_000);
    });
    const raw = await launchRawChrome();
    const run = async () => {
      const ctx = await raw.newContext();
      await ctx.watchWorkers(g);
      const open = (query) => ctx.newPage(`${swServer.url}/tests/harness/sw-page.html?${query}`, { guard: g });

      // F registers the dummy worker and reloads: controlled. (Tabs: F in front.)
      stage = 'opening the three pages';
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

      stage = 'freezing F';
      // F is frozen (a frozen page can't answer evaluate: nothing is asked of it until it resumes)
      await F.freeze();
      await sleep(300);

      // The update installs the tombstone.
      stage = 'waiting for the messages of the update';
      expect(Number.isFinite(WAIT_MS), "WAIT_MS was read from the tombstone's source").toBe(true);
      await swServer.fault('dummy-sw', false);
      const updateAt = Date.now();
      expect(await G.evaluate('window.__sw.update()')).toBe(true);
      const [seenH, seenG] = await Promise.all([
        until(H, 'the hidden page H was messaged without waiting', retired(loadIds.H)),
        until(G, 'the visible page G was messaged', retired(loadIds.G)),
      ]);
      expect(seenH.retire.visibility, 'H was hidden when the message reached it').toBe('hidden');
      expect(seenG.retire.visibility, 'G was visible when the message reached it').toBe('visible');
      expect(seenH.retire.at - updateAt, `H was messaged at once (with the visible page, one activation), not at the ${WAIT_MS} ms mark`).toBeLessThan(WAIT_MS);

      // After the mark: G (visible, never answered) is navigated; H (hidden) and F (frozen) are not
      stage = 'waiting for the mark (G is navigated)';
      const navigated = await until(G, 'G, visible and silent, was navigated', async (p) => {
        const r = await p.evaluate('({ loadId: window.__sw.loadId, loadAt: window.__sw.events[0].at })');
        return r.loadId === loadIds.G ? null : r;
      });
      expect(navigated.loadAt - updateAt, `G's new document was loaded ${navigated.loadAt - updateAt} ms after the update: at the ${WAIT_MS} ms mark, not earlier`).toBeGreaterThanOrEqual(WAIT_MS);
      await sleep(HOLD_MS);
      expect(await H.evaluate('window.__sw.loadId'), 'H, hidden, is not navigated').toBe(loadIds.H);
      expect(await H.evaluate('window.__sw.retires.length')).toBe(1);

      stage = 'resuming F';
      // F resumes after the mark: it receives mp-retire now, was 'hidden' while frozen, and is still the same document
      const resumedAt = Date.now();
      expect(resumedAt - updateAt, 'F resumes after the mark').toBeGreaterThanOrEqual(WAIT_MS);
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
      stage = 'closing';
      g.assertClean();
    };
    try {
      await Promise.race([run(), stalled]);
    } finally {
      clearTimeout(watchdog);
      await raw.close();
    }
  });
});
