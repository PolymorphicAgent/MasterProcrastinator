// A rollback and the tabs that are not in front (v1.7.2): a frozen tab with an open dialog and a frozen tab whose app did not start hear `mp-retire` only when
// they resume, and then go back to v1.3 as the tabs in front do: the first keeps its text and reloads at the close, the second at once. The tombstone
// (frozen, server/lib/tombstone.mjs) does not navigate a page that isn't visible, so nothing but the page's own listener can move the second.
//
// Playwright keeps every page it drives 'visible' and then ignores a freeze (tombstone-frozen.spec.js), so the tabs are raw ones (tests/helpers/rawchrome.js)
// in the new headless Chromium, where a tab behind another is 'hidden'. Chromium only (CDP); skipped elsewhere. The case fails if a tab that should have been
// frozen while hidden was not: each notes its visibility at its own `freeze` event. The server is the swServer fixture, restarted as the tag v1.3 (writeRef);
// the guard is fed by hand from the raw pages and from the service workers of their context.
//
// Time. Every check hangs on an event. The tombstone's 10 s are counted from the moment the tab in front has reloaded, which is after its activation, so the
// mark can't come later than that plus 10 s.
//
// Mutations the test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   F1   no listener in src/boot/classic.js; a failed page that answers and does not reload; no dialog rule; the tabs not frozen
// Not one of them: a failed page that reloads without answering. The answer only holds off the tombstone's navigate, which leaves a hidden page alone anyway
// (R1c, R2 and R3 of retire.spec.js are what an unanswered visible page fails).

import { deploy, writeRef } from '../../helpers/deploy.js';
import { createGuard, guard } from '../../helpers/guard.js';
import { launchRawChrome } from '../../helpers/rawchrome.js';
import { expect, test } from '../../helpers/swserver.js';
import { REAL_URL } from '../../helpers/urls.js';
import { UPDATE_WORDS } from '../../../src/ui/update-prompt.js';
import { noWebGL, realRecordIds, seedList, storeIdle, storedList } from '../app/support.js';
import { SABOTAGE, V13, buildOf, countSettledUpdates, item, sabotage, sabotageBoot, updatesSettled, workerOf } from './support.js';

test.use({ serviceWorkers: 'allow' });
// The pages of this test are raw ones that the hook can't see; they feed a createGuard() instance by hand. guard() is here for the rule that every spec is
// under the guard.
guard();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const WITH_FILE = Object.freeze([item('t_a', 'Alpha', { attachments: [{ id: 'f_att0001', name: 'a.txt', type: 'text/plain' }] }), item('t_b', 'Bravo')]);
const FILES = Object.freeze([{ id: 'f_att0001', name: 'a.txt', type: 'text/plain', text: 'attached' }]);
const TYPED = 'typed before the rollback';
const TITLE = "document.querySelector('dialog[open] input[type=text]')";

/** The source of the init script that `helper` would add to a Playwright context, for a raw page. */
async function sourceOf(helper) {
  let source;
  await helper({ addInitScript: (fn, arg) => { source = `(${fn})(${arg === undefined ? '' : JSON.stringify(arg)});`; } });
  return source;
}

/** What each tab's visibility was when it was frozen, kept over its reload. */
const noteFreeze = "document.addEventListener('freeze', () => sessionStorage.setItem('__frozen', document.visibilityState));";

/**
 * A raw page as the helpers that take a Playwright page use it: `evaluate(fn, arg)`, and for seed() a blank same-origin page to go to (`/version.json`,
 * which runs no app) with nothing to route.
 */
const driven = (raw, origin) => ({
  raw,
  evaluate: (fn, arg) => raw.evaluate(typeof fn === 'function' ? `(${fn})(${arg === undefined ? '' : JSON.stringify(arg)})` : fn),
  goto: () => raw.navigate(`${origin}/version.json`),
  route: async () => {},
  unroute: async () => {},
});

/** Poll what `read` gives. A read can fail while the tab's document is being replaced: that is one more "not yet". */
const eventually = (read, message, timeout = 15_000) => expect.poll(() => read().catch((err) => err.message), { message, timeout });

const bootOf = (page) => page.evaluate('document.documentElement.dataset.mpBoot');

/** The tab is a ready page of v1.3: the network's, with no worker and no registration, and the data whole. */
async function rolledBack(page, name) {
  await eventually(() => buildOf(page), `${name}: v1.3's build`).toBe(V13.build);
  await eventually(() => bootOf(page), `${name} is ready`).toBe('ready');
  await storeIdle(page);
  await eventually(() => workerOf(page), `${name}: no controller and no registration`).toMatchObject({ controlled: false, registered: false });
  expect(await storedList(page), `${name}: the tasks`).toEqual(WITH_FILE);
  expect(await realRecordIds(page), `${name}: the file`).toContain('f_att0001');
}

test.describe('a rollback and the tabs that are not in front', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', "Page.setWebLifecycleState is Chromium's DevTools protocol: no other engine can freeze a page this way (listed under \"Untestable here\")");

  test('F1. a frozen tab with a dialog and a frozen failed one hear of the retire when they resume: the first keeps its text and reloads at the close, the second at once', { tag: '@timing' }, async ({ swServer }, testInfo) => {
    test.setTimeout(150_000);
    const origin = swServer.url;
    await deploy(swServer, testInfo.outputPath('b0'));
    const old = await writeRef(testInfo.outputPath('v13'), 'cp2b');
    const initScript = [await sourceOf(noWebGL), await sourceOf(sabotageBoot), await sourceOf(countSettledUpdates), noteFreeze].join('\n');
    const g = createGuard({ origin, allow: [{ match: SABOTAGE, reason: 'the test makes this boot throw on purpose' }] });
    // A stall anywhere fails the test at 120 s and says where it was.
    let stage = 'launching Chromium';
    let watchdog;
    const stalled = new Promise((resolve, reject) => {
      watchdog = setTimeout(() => reject(new Error(`the test stalled at: ${stage}`)), 120_000);
    });
    const raw = await launchRawChrome();
    const run = async () => {
      const ctx = await raw.newContext();
      await ctx.watchWorkers(g);
      const openApp = async () => {
        const page = driven(await ctx.newPage(`${origin}${REAL_URL}`, { guard: g, initScript }), origin);
        await eventually(() => bootOf(page), 'a tab is ready').toBe('ready');
        return page;
      };

      stage = 'seeding';
      // Not under the guard: a JSON document asks for /favicon.ico, which the server does not have. It runs no app.
      await seedList(driven(await ctx.newPage(`${origin}/version.json`), origin), WITH_FILE, { files: FILES });

      stage = 'the tab with a dialog';
      const D = await openApp(); // the first load of the app: it registers the worker and is controlled after a reload
      await eventually(async () => (await workerOf(D)).active, 'a worker is active').toBe('activated');
      await storeIdle(D);
      await D.raw.reload();
      await eventually(() => D.evaluate('navigator.serviceWorker.controller !== null && document.documentElement.dataset.mpBoot'), 'D, controlled, is ready').toBe('ready');
      await storeIdle(D);
      await D.evaluate("document.querySelector('#new-button').click()");
      await eventually(() => D.evaluate(`${TITLE} !== null`), 'the dialog is open').toBe(true);
      await D.evaluate(`${TITLE}.focus()`);
      await D.raw.send('Input.insertText', { text: TYPED });
      expect(await D.evaluate(`${TITLE}.value`)).toBe(TYPED);

      stage = 'the tab that fails to start';
      const F = await openApp();
      await storeIdle(F);
      await sabotage(F, true);
      await F.raw.reload();
      await eventually(() => F.evaluate("document.querySelector('#boot-fallback')?.hidden === false && document.documentElement.dataset.mpBoot === 'booting' && window.__settled"), "the failed tab's own look has ended").toBe(1);
      expect(await updatesSettled(F)).toBe(1);
      expect(await workerOf(F)).toMatchObject({ controlled: true, installing: null, waiting: null });
      await sabotage(F, false); // or its reload fails too

      stage = 'the healthy tab in front';
      const H = await openApp();
      expect((await workerOf(H)).controlled).toBe(true);
      await storeIdle(H);
      await storeIdle(D);

      stage = 'freezing';
      for (const page of [D, F]) expect(await page.evaluate('document.visibilityState'), 'behind H: hidden').toBe('hidden');
      for (const page of [D.raw, F.raw]) await page.freeze();
      await sleep(300);

      stage = 'the rollback';
      await swServer.restart({ script: old.script });
      const documents = {};
      for (const [name, page] of Object.entries({ D, F, H })) {
        documents[name] = 0;
        page.raw.on('request', (url) => { if (url === `${origin}${REAL_URL}`) documents[name] += 1; });
      }
      // A frozen page can't answer evaluate: nothing is asked of D or F until it resumes.
      await H.evaluate("navigator.serviceWorker.getRegistration().then((reg) => reg.update()).catch(() => {}); true");
      await eventually(async () => documents.H, 'the tab in front was told and reloaded').toBe(1);
      await sleep(12_000); // past the tombstone's 10 s
      expect([documents.D, documents.F], 'frozen: no request').toEqual([0, 0]);

      stage = 'resuming the failed tab';
      await F.raw.resume();
      await eventually(async () => documents.F, 'the failed tab reloads at once', 5_000).toBe(1);
      await rolledBack(F, 'F');
      expect(await F.evaluate("sessionStorage.getItem('__frozen')"), 'F was frozen while hidden').toBe('hidden');

      stage = 'resuming the tab with a dialog';
      await D.raw.resume();
      await eventually(() => D.evaluate("document.querySelector('dialog[open] .update-note')?.textContent"), 'the dialog says that the update is ready').toBe(UPDATE_WORDS.note);
      await sleep(5_000); // past the 3 s of the other way in, the `controllerchange`
      expect(documents.D, 'the dialog holds the tab').toBe(0);
      expect(await D.evaluate(`${TITLE}.value`), 'the text is there').toBe(TYPED);
      expect(await D.evaluate("sessionStorage.getItem('__frozen')"), 'D was frozen while hidden').toBe('hidden');

      stage = 'closing the dialog';
      await D.raw.bringToFront();
      for (const type of ['rawKeyDown', 'keyUp']) await D.raw.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await eventually(async () => documents.D, 'at the close it reloads').toBe(1);
      await rolledBack(D, 'D');

      await rolledBack(H, 'H');
      expect(documents, 'one reload each').toEqual({ D: 1, F: 1, H: 1 });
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
