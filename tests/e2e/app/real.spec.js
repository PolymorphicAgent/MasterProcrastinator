// The new app in real mode (v1.3.1): since the switch-over (v1.3.9) it is the root page, `REAL_URL` (`/`); until then `/real.html` was next.html in real
// mode, served by the dev server only. It runs the v1.2 store on the real storage with the first-load steps, so every later version's data-path e2e
// runs here on fixture data. These are not preview tests: they use `test` from @playwright/test (real storage is the point).
//
// Playwright's WebKit cannot store a Blob in IndexedDB: the `pre2` fails there, the store is read-only (`first-load`), test 1 runs reduced with
// an `untestable` annotation and tests 2, 4 and 5 are skipped there.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   1   serve the root page with the marker `preview` (the boot is preview); a main.js that ignores the meta (mode always preview)
//   2   take `mp.preview` in real mode too (B is not ready)
//   3   cspKindFor without the `index.html` case (the root gets the classic CSP; the planted assignment succeeds in Chromium)
//   4   drop the `pageshow` listener (the count stays)
//   5   drop the setInterval (the record stays); drop the dailyTick line of the interval (no b_daily_ record); drop its store.maintain line (the orphan stays)

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readLocal, readFiles } from '../../helpers/seed.js';
import { sealOf } from '../../helpers/seal.js';
import { countQuestions, holdStale, openClassic, questionsAsked, untilTasksInclude } from '../classic/store-support.js';
import {
  NEWAPP_CSP, addItem, bootOf, databaseNames, idsOf, noWebGL, openApp, realRecordIds, seedApp, stampOf, titlesOf, untestable, waitBooted,
} from './support.js';

// v1.3.4: no WebGL in this spec (tests/unit/app-webgl.test.js): the particle field is not its subject, a fake clock would step a running
// field once per frame, and every test here then also shows that a page without WebGL logs and throws nothing (guard()).
test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard({
  allow: (testInfo) => (testInfo.title.startsWith('3. ')
    ? [{ match: /require-trusted-types-for|TrustedHTML|injection sink/, kind: ['console.error', 'csp violation'], reason: 'test 3 plants a Trusted Types sink on purpose' }]
    : []),
});

const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the pre2 fails and the store is read-only (first-load)";
const objectItems = (list) => list.filter((x) => x !== null && typeof x === 'object' && !Array.isArray(x));
const openReal = (context, options) => openApp(context, (p) => p.goto(REAL_URL), options);
const countOf = (page) => page.locator('#app').getAttribute('data-count');

test('1. the root page reads and writes fixture data through the store @smoke', async ({ page, context }, testInfo) => {
  const { blobs, list, files } = await seedApp(page, 'v1-classic-shared-files');
  const seeded = await readLocal(page);
  const seededFiles = blobs ? await readFiles(page) : [];
  const response = await page.goto(REAL_URL);
  expect(response.headers()['content-security-policy']).toBe(NEWAPP_CSP);
  expect(await waitBooted(page)).toBe('ready');
  const stamp = stampOf();
  expect(await bootOf(page)).toEqual({ status: 'ready', mode: 'real', cause: null, version: stamp.version, build: stamp.build });
  await expect(page.locator('#preview-banner')).toBeHidden();
  await expect(page.locator('#boot-fallback')).toBeHidden();
  const shown = objectItems(list);
  expect(await idsOf(page)).toEqual(shown.map((t) => t.id));
  expect(await titlesOf(page)).toEqual(shown.map((t) => t.title));

  if (!blobs) {
    // The pre2 fails: the store is read-only. The list and its seal are byte for byte the seed's, and nothing first-load wrote is there.
    // (mp.protectedFiles and mp.lockGen may be written: a backup protects its file ids before its put, and a hold that wrote localStorage
    // publishes its receipt. The other keys are not compared.)
    await expect(page.locator('#app-status')).toHaveText(/Read-only \(first-load\)\.$/);
    const now = await readLocal(page);
    expect(now['hw.tasks']).toBe(seeded['hw.tasks']);
    expect(now['hw.tasksSeal']).toBe(seeded['hw.tasksSeal']);
    expect(now['hw.schema']).toBeUndefined();
    expect(now['mp.lastBackupBuild']).toBeUndefined();
    expect((await realRecordIds(page)).filter((id) => id.startsWith('b_'))).toEqual([]);
    untestable(testInfo, NO_BLOB);
    expect(await databaseNames(page)).not.toContain('mpPreview');
    return;
  }

  // The first-load ran on real storage.
  const local = await readLocal(page);
  expect(local['hw.schema']).toBe('2');
  expect(local['mp.lastBackupBuild']).toBe(stamp.build);
  const ids = await realRecordIds(page);
  expect(ids.filter((id) => id.startsWith('b_pre2_'))).toHaveLength(1);
  expect(ids.filter((id) => id.startsWith('f_'))).toEqual(files.map((f) => f.id).sort());
  expect((await readFiles(page)).filter((f) => f.id.startsWith('f_')).map(({ id, size }) => ({ id, size })))
    .toEqual(seededFiles.map(({ id, size }) => ({ id, size })));

  // Classic, open beside it, sees what real mode writes and asks no Put back question.
  const c = await openClassic(context);
  await countQuestions(c);
  expect(await addItem(page, 'from real mode')).toBe('written');
  const stored = (await readLocal(page, ['hw.tasks', 'hw.tasksSeal']));
  const storedList = JSON.parse(stored['hw.tasks']);
  expect(storedList[storedList.length - 1].title).toBe('from real mode');
  expect(stored['hw.tasksSeal']).toBe(sealOf(stored['hw.tasks']));
  await expect(c.locator('.todo-item .title', { hasText: 'from real mode' })).toHaveCount(1);
  expect(await questionsAsked(c)).toBe(0);

  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  expect(await titlesOf(page)).toContain('from real mode');
  expect(await databaseNames(page)).not.toContain('mpPreview');
});

test('2. two real-mode pages are both ready and share the list', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const { list } = await seedApp(page, 'v1-classic-shared-files');
  const A = await openReal(context);
  const B = await openReal(context);
  expect((await bootOf(A)).status).toBe('ready');
  expect((await bootOf(B)).status).toBe('ready'); // no single-tab lock in real mode
  const base = objectItems(list).length;
  await expect(B.locator('#app')).toHaveAttribute('data-count', String(base));
  expect(await addItem(A, 'to the other tab')).toBe('written');
  await expect(B.locator('#app')).toHaveAttribute('data-count', String(base + 1)); // through the store's storage events
});

test('3. Trusted Types are enforced at the root @smoke', async ({ page }, testInfo) => {
  await seedApp(page, 'v1-classic-shared-files');
  await page.goto(REAL_URL);
  await waitBooted(page);
  const outcome = await page.evaluate(() => {
    try {
      document.body.innerHTML = '<b>x</b>';
      return 'assigned';
    } catch (e) {
      return e.name;
    }
  });
  if (outcome === 'assigned') {
    expect((await page.request.get(REAL_URL)).headers()['content-security-policy']).toContain("require-trusted-types-for 'script'");
    untestable(testInfo, 'this engine does not enforce Trusted Types: only the header is checked');
  } else {
    expect(outcome).toBe('TypeError');
  }
});

test('4. a page that comes back from the back/forward cache looks at the stored list again', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const { list } = await seedApp(page, 'v1-classic-shared-files');
  const A = await openReal(context);
  const B = await context.newPage();
  await holdStale(B); // B never hears a `storage` event
  await B.goto(REAL_URL);
  await waitBooted(B);
  const base = objectItems(list).length;
  expect(await countOf(B)).toBe(String(base));
  expect(await addItem(A, 'resync')).toBe('written');
  await untilTasksInclude(B, 'resync'); // the stored list has it
  expect(await countOf(B)).toBe(String(base)); // but B's page does not
  await B.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(B.locator('#app')).toHaveAttribute('data-count', String(base + 1));
});

test('5. the 20-minute tick runs both halves: the daily backup (dailyTick) and the file maintenance (store.maintain)', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  // The page's clock starts at 23:50 local time, so the tick at 00:10 is on another local day (a `daily` is due only on a day that has no
  // `pre2`, `prerelease` or `daily` yet, and the load's `pre2` is today's).
  const start = new Date();
  start.setHours(23, 50, 0, 0);
  const notBefore = start.getTime() + 5 * 60 * 1000;
  await seedApp(page, 'v1-classic-shared-files', {
    files: [{ id: 'f_orphan01', text: 'orphan' }],
    local: { 'mp.pendingDeletes': JSON.stringify([{ id: 'f_orphan01', notBefore }]) },
  });
  await page.clock.install({ time: start });
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const before = await realRecordIds(page);
  expect(before).toContain('f_orphan01'); // the load's own maintenance ran before the entry was due
  expect(before.some((id) => id.startsWith('b_pre2_'))).toBe(true); // the load took today's pre2
  expect(before.some((id) => id.startsWith('b_daily_'))).toBe(false); // and, on that day, no daily
  await page.clock.runFor(20 * 60 * 1000);
  await expect.poll(() => realRecordIds(page)).not.toContain('f_orphan01'); // store.maintain
  await expect.poll(async () => (await realRecordIds(page)).some((id) => id.startsWith('b_daily_'))).toBe(true); // dailyTick
  const queue = JSON.parse((await readLocal(page, ['mp.pendingDeletes']))['mp.pendingDeletes'] ?? '[]');
  expect(queue.map((e) => e.id)).not.toContain('f_orphan01');
});
