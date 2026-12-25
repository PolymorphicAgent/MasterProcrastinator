// The store of src/core/store.js (v1.2.3: brief items 23 and the Tests list) on the real storage of Chromium, Firefox and WebKit, beside classic in the
// same origin.
//
// The page is a dev-only harness (tests/harness/store.html): it imports the store and the modules under it under classic's CSP and puts them on
// window.__store, with `raw.make()` building a real-mode store over the page's own localStorage and IndexedDB. The unit tests run the same code over
// v1.2.1's fakes; this spec is what the fakes can't say: what classic (1.1, and 1.0 as the old tab) makes of what the store writes, what the store
// makes of what they write, the real lock, and the real `storage` events.
//
//   1  the page loads every module, and window.__store, `raw`, the store's exports and the store's functions are as the brief lists them       (@smoke)
//   2  a sealed v2-classic-edited.json, one store edit: the seal is sealOf of the list, and classic shows the edit with no notice and no write  (@smoke)
//   3  legacy inline data and an open that never settles: the list shows, nothing is written, the inline guard, a confirmed delete and its
//      reinsert leave hw.tasks byte for byte, an item without inline data saves                                                                (@smoke)
//   4  two pages and the real lock: busy after 1 s, then the write                                                                              (@smoke, @timing)
//   5  classic 1.0 as the old tab (desktop only): the store keeps a `foreign` backup of its memory, reseals and shows `foreign`
//   6  classic 1.1 saves an edit while the store page is open: the store adopts it with no `foreign` record                                     (@smoke)
//   7  classic 1.1 open while the store saves twice: it shows both edits, asks nothing, shows no notice and writes nothing                      (@smoke)
//
// Projects: desktop, tablet and mobile run every test; firefox and webkit run the @smoke ones; the timing pass (`MP_E2E_PASS=timing`) runs test 4.
// v1.2.1 found that Playwright's WebKit delivered no `storage` event between two harness pages of one context. Here it did, in tests 6 and 7 (the
// receiving page is the store's or classic's, the writer the other one; three runs each, v1.2.3 part 4), so both run in WebKit as they are. Test 6
// still falls back to `resync()` with an `untestable` annotation when no event arrives in 3 s in WebKit (and fails in any other engine); test 7
// has no fallback: classic's page must hear the store. Classic 1.0 runs in Chromium only (test 5 is desktop only, for the reason of
// tests/e2e/classic/compat-live1.spec.js).

import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal, seed } from '../../helpers/seed.js';
import { sealOf, sealedLocal } from '../../helpers/seal.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import {
  STORAGE_SPY, noWebGL, openClassic, openLive1, putBackDialog, renameIn, seedSealed, spyLog, storedRaw, task, waitForLoaded,
} from '../classic/store-support.js';

guard();

const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), 'utf8'));
const asStored = (local) => Object.fromEntries(Object.entries(local).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
const SEAL_BROKEN_NOTICE = 'Another tab running an older version changed your tasks';

async function openHarness(page) {
  await page.goto('/tests/harness/store.html'); // a dev-only page (specs-grep allows this form)
  await expect(page.locator('#status')).toHaveText('ready');
  await page.waitForFunction(() => window.__store?.ready === true);
}

/** A real-mode store on the page's own storage, loaded; resolves its state. */
const makeAndLoad = (page, options = {}) => page.evaluate(async (o) => {
  const s = window.__store.raw.make(o);
  const st = await s.load();
  return { phase: st.phase, files: st.files, notices: st.notices.map((n) => n.kind) };
}, options);

const titlesOf = (page) => page.evaluate(() => window.__s.tasks().views.map((v) => v.title));
const noticeKinds = (page) => page.evaluate(() => window.__s.state().notices.map((n) => n.kind));
const foreignRecords = async (page) => {
  const all = (await page.evaluate(() => window.__store.raw.records('masterProcrastinator', 'files'))) ?? [];
  return all.filter((r) => r.id.startsWith('b_foreign_')).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
};
const untestable = (testInfo, description) => testInfo.annotations.push({ type: 'untestable', description });

// ---------------------------------------------------------------------------------------------------------------------------------
test('the page loads every module with no console error, and window.__store, raw, the store\'s exports and its functions are the brief\'s', { tag: '@smoke' }, async ({ page }) => {
  await openHarness(page);
  expect(await page.evaluate(() => Object.keys(window.__store).sort())).toEqual(['adapters', 'backups', 'db', 'raw', 'ready', 'refs', 'schema', 'store']);
  expect(await page.evaluate(() => Object.keys(window.__store.raw).sort())).toEqual(['canStoreBlob', 'make', 'neverFactory', 'records', 'reset']);
  expect(await page.evaluate(() => Object.keys(window.__store.store).sort())).toEqual([
    'BUSY_AFTER_MS', 'FOREIGN_SEALS_MAX', 'GROUP_KEYS', 'INLINE_CAUSE_ORDER', 'LOCK_WAIT_MS', 'RAW_EXPORT_KEYS', 'SEAL_REREAD_MS', 'SHADOW_DEBOUNCE_MS', 'createStore', 'rawExportOf',
  ]);
  expect(await page.evaluate(() => {
    const s = window.__store.raw.make();
    return { same: window.__s === s, phase: s.state().phase, names: Object.keys(s).sort() };
  })).toEqual({
    same: true,
    phase: 'new', // make() builds the store and does not load it
    names: [
      // Changes on purpose in v1.7.3: cleanupInfo, deleteUnusedFiles and findUnusedFiles join the store's functions.
      // Changes on purpose in v1.7.0: markOutdated joins the store's functions.
      // Changes on purpose in v1.5.2: rescheduleItem joins the store's functions.
      // Changes on purpose in v1.4.3: moveItems, removeItems and updateItems join the store's functions.
      // Changes on purpose in v1.4.2: swapItems joins the store's functions.
      // Changes on purpose in v1.4.0: clearPastEvents joins the store's functions.
      // Changes on purpose in v1.3.7: itemJSON joins the store's functions.
      // Changes on purpose in v1.3.6: duplicateItem joins the store's functions.
      // Changes on purpose in v1.2.4: moveInlineItem, trackInlineMove, listBackups, deleteBackup and noteBackupFailure join the store's functions.
      'addItem', 'cleanupInfo', 'clearCompleted', 'clearPastEvents', 'close', 'deleteBackup', 'deleteItems', 'deleteUnusedFiles', 'dismissNotice', 'duplicateItem', 'fileStore', 'findUnusedFiles', 'group', 'idle', 'itemJSON', 'listBackups', 'load', 'maintain', 'markOutdated', 'moveInlineItem', 'moveItem',
      'moveItems', 'mutateKey', 'mutateTasks', 'noteBackupFailure', 'on', 'pending', 'rawExport', 'reinsertItems', 'removeItems', 'reportInlineFailure', 'rescheduleItem', 'resetGroup', 'resolveForeign', 'resync', 'run', 'state',
      'swapItems', 'tasks', 'track', 'trackInlineMove', 'updateItem', 'updateItems',
    ],
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
test('a sealed v2-classic-edited.json and one store edit: the stored seal is sealOf of the stored list, and classic shows the edit, no notice, and leaves hw.tasks alone', { tag: '@smoke' }, async ({ page, context }) => {
  const FX = fixture('v2-classic-edited.json');
  const list = FX.local['hw.tasks'];
  const target = list[0].id;
  await page.addInitScript(STORAGE_SPY); // the order of the store's writes: the seal, then the list
  await seed(page, { local: { ...FX.local, ...sealedLocal(list) } });
  await openHarness(page);
  const loaded = await makeAndLoad(page);
  expect(loaded.phase).toBe('ready');
  expect((await spyLog(page)).filter((w) => w.key === 'hw.tasks' || w.key === 'hw.tasksSeal')).toEqual([]); // the load writes neither
  const result = await page.evaluate(async (id) => {
    const r = await window.__s.updateItem(id, { title: 'v2 edit' });
    await window.__s.close(); // no shadow timer, no maintenance left running behind classic
    return { status: r.status };
  }, target);
  expect(result.status).toBe('written');
  const writes = (await spyLog(page)).filter((w) => w.op === 'setItem').map((w) => w.key);
  expect(writes.filter((k) => k === 'hw.tasksSeal' || k === 'hw.tasks')).toEqual(['hw.tasksSeal', 'hw.tasks']); // the seal first, then the list
  expect(writes.at(-1)).toBe('mp.lockGen'); // and the hold's counter last
  const stored = await readLocal(page, ['hw.tasks', 'hw.tasksSeal']);
  expect(JSON.parse(stored['hw.tasks']).find((t) => t.id === target).title).toBe('v2 edit');
  expect(stored['hw.tasksSeal']).toBe(sealOf(stored['hw.tasks']));

  const classic = await openClassic(context);
  await expect(classic.locator('#todoList .title', { hasText: 'v2 edit' })).toHaveCount(1);
  await expect(classic.locator('#notice')).toBeEmpty();
  expect(await classic.evaluate((t) => document.body.innerText.includes(t), SEAL_BROKEN_NOTICE)).toBe(false);
  expect(await readLocal(classic, ['hw.tasks', 'hw.tasksSeal'])).toEqual(stored); // classic's load wrote neither
});

// ---------------------------------------------------------------------------------------------------------------------------------
test('legacy inline data and an open that never settles: the list shows, nothing is written, the inline guard holds, a confirmed delete and its reinsert leave hw.tasks byte for byte, and a plain item saves', { tag: '@smoke' }, async ({ page }) => {
  const FX = fixture('v1-classic-legacy-inline.json');
  const list = FX.local['hw.tasks'];
  const sealed = { ...FX.local, ...sealedLocal(list) };
  const seedStrings = asStored(sealed);
  await seed(page, { local: sealed });
  await openHarness(page);

  const early = await page.evaluate(() => {
    const s = window.__store.raw.make({ factory: window.__store.raw.neverFactory(), timeoutMs: 300 });
    window.__loaded = s.load();
    return { ids: s.tasks().views.map((v) => v.id), files: s.state().files, phase: s.state().phase };
  });
  // the list shows while the open is still pending (B23), and nothing has been written
  await expect.poll(() => page.evaluate(() => window.__s.tasks().views.map((v) => v.id))).toEqual(list.map((t) => t.id));
  expect(early.files).toBe('opening');
  expect(early.phase).toBe('loading');
  expect(await readLocal(page)).toEqual(seedStrings);

  const state = await page.evaluate(async () => {
    const st = await window.__loaded;
    return { phase: st.phase, files: st.files, filesCause: st.filesCause, notices: st.notices.map((n) => n.kind), inline: st.inline.count };
  });
  expect(state).toMatchObject({ phase: 'ready', files: 'unavailable', filesCause: 'timeout' });
  expect(state.notices).toEqual(expect.arrayContaining(['files', 'inline']));
  expect(state.inline).toBe(2);
  expect(await readLocal(page)).toEqual(seedStrings); // byte for byte, every key, until the first edit

  const guarded = await page.evaluate(() => window.__s.updateItem('t_inline001', { title: 'edited inline item' }));
  expect(guarded).toMatchObject({ status: 'refused', reason: 'inline' });
  expect(await storedRaw(page, 'hw.tasks')).toBe(seedStrings['hw.tasks']);

  // the guard is the store's, whatever a caller's apply does: an edit in place and a drop with no confirmation are refused, and nothing is written
  const inPlace = await page.evaluate(() => window.__s.mutateTasks((l) => {
    l.find((t) => t.id === 't_inline001').title = 'edited in place';
    return l;
  }, { name: 'probe' }));
  expect(inPlace).toMatchObject({ status: 'refused', reason: 'inline' });
  const dropped = await page.evaluate(() => window.__s.mutateTasks((l) => l.filter((t) => t.id !== 't_inline002'), { name: 'probe' }));
  expect(dropped).toMatchObject({ status: 'refused', reason: 'inline' });
  expect(await storedRaw(page, 'hw.tasks')).toBe(seedStrings['hw.tasks']);

  const deleted = await page.evaluate(() => window.__s.deleteItems(['t_inline001'], { confirmedInline: ['t_inline001'] }));
  expect(deleted.status).toBe('written');
  expect(deleted.removed).toHaveLength(1);
  expect(JSON.parse(await storedRaw(page, 'hw.tasks')).map((t) => t.id)).toEqual(['t_inline002', 't_inline003']);
  const back = await page.evaluate((removed) => window.__s.reinsertItems(removed), deleted.removed);
  expect(back.status).toBe('written');
  expect(await storedRaw(page, 'hw.tasks')).toBe(seedStrings['hw.tasks']); // a confirmed delete and its reinsert: byte for byte

  const plain = await page.evaluate(() => window.__s.updateItem('t_inline003', { title: 'edited plain item' }));
  expect(plain.status).toBe('written');
  const after = JSON.parse(await storedRaw(page, 'hw.tasks'));
  expect(after.find((t) => t.id === 't_inline003').title).toBe('edited plain item');
  for (const id of ['t_inline001', 't_inline002']) expect(JSON.stringify(after.find((t) => t.id === id))).toBe(JSON.stringify(list.find((t) => t.id === id)));
  expect(await storedRaw(page, 'hw.tasksSeal')).toBe(sealOf(await storedRaw(page, 'hw.tasks')));
  await page.evaluate(() => window.__s.close());
});

// ---------------------------------------------------------------------------------------------------------------------------------
test('two pages, the real lock: a write waiting for the other page shows busy after 1 s, and writes once the lock is released', { tag: ['@smoke', '@timing'] }, async ({ page, context }) => {
  const list = [task('t_lk1', 'Lock one'), task('t_lk2', 'Lock two')];
  await seedSealed(page, list);
  await openHarness(page);
  await makeAndLoad(page);
  const other = await context.newPage();
  await openHarness(other);
  await other.evaluate(() => {
    window.__hold = { started: false, release: null };
    window.__hold.done = window.__store.adapters.withTasksLock(() => new Promise((resolve) => {
      window.__hold.started = true;
      window.__hold.release = resolve;
    }));
  });
  await other.waitForFunction(() => window.__hold.started === true);

  // The page's own clock: the samples say when busy turned true, whatever the machine does to the test's own timing.
  const watch = await page.evaluate(async () => {
    const s = window.__s;
    const t0 = performance.now();
    window.__update = s.updateItem('t_lk1', { title: 'Lock one, edited behind the other page' });
    window.__settled = false;
    window.__update.then(() => { window.__settled = true; }, () => { window.__settled = true; });
    const samples = [];
    while (!s.state().busy && performance.now() - t0 < 10000) {
      samples.push(Math.round(performance.now() - t0));
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return { samples, busyAt: Math.round(performance.now() - t0), busy: s.state().busy, settled: window.__settled };
  });
  expect(watch.busy).toBe(true);
  expect(watch.settled).toBe(false); // still waiting for the lock
  expect(watch.samples.some((ms) => ms >= 300 && ms < 990)).toBe(true); // not busy at about 500 ms
  expect(watch.busyAt).toBeGreaterThanOrEqual(990); // busy no earlier than BUSY_AFTER_MS
  expect(watch.busyAt).toBeLessThan(1500); // and by 1,500 ms
  expect(await storedRaw(page, 'hw.tasks')).toBe(JSON.stringify(list)); // nothing written while the other page holds the lock

  await other.evaluate(async () => {
    window.__hold.release();
    await window.__hold.done;
  });
  const result = await page.evaluate(async () => {
    const r = await window.__update;
    return { status: r.status, busy: window.__s.state().busy };
  });
  expect(result).toEqual({ status: 'written', busy: false });
  expect(JSON.parse(await storedRaw(page, 'hw.tasks'))[0].title).toBe('Lock one, edited behind the other page');
  await page.evaluate(() => window.__s.close());
});

// ---------------------------------------------------------------------------------------------------------------------------------
test('classic 1.0 as the old tab: the store keeps a foreign backup of its own list before adopting 1.0\'s, reseals, and shows foreign from memory', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'classic 1.0 runs in Chromium only (its page keeps its WebGL: tests/e2e/classic/compat-live1.spec.js says why); the unit tests model the old tab with origin.write');
  const FX = fixture('v1-classic-11-written.json');
  const list = FX.local['hw.tasks'];
  const [first, second] = list;
  await context.clock.install({ time: FX.t0 }); // the fixture's times are relative to T0: its queue is not due and its marker is more than 24 h old
  await seed(page, { local: { ...FX.local, ...sealedLocal(list) }, files: FX.files });
  await openHarness(page);
  expect((await makeAndLoad(page)).phase).toBe('ready');
  const EDIT = 'v2 edit not yet in a shadow';
  const written = await page.evaluate((args) => window.__s.updateItem(args.id, { title: args.title }), { id: second.id, title: EDIT });
  expect(written.status).toBe('written');
  expect(await foreignRecords(page)).toEqual([]);

  const old = await openLive1(context); // 1.0 boots on the list the store wrote
  await old.evaluate((id) => document.querySelector(`.todo-item[data-id="${id}"] .edit-btn`).click(), first.id);
  await expect(old.locator('#itemDialog')).toBeVisible();
  await old.locator('#titleInput').fill('edited by classic 1.0');
  await old.evaluate(() => document.getElementById('saveItemBtn').click());
  await expect(old.locator('#itemDialog')).toBeHidden();
  await expect.poll(() => storedRaw(old)).toContain('edited by classic 1.0'); // 1.0 stores its edit and leaves the old seal

  const foreignShown = () => page.evaluate(() => window.__s.state().notices.some((n) => n.kind === 'foreign'));
  const heard = await expect.poll(foreignShown, { timeout: 2000 }).toBe(true).then(() => true, () => false);
  if (!heard) await page.evaluate(() => window.__s.resync()); // no `storage` event in 2 s: the page-shown check
  await expect.poll(foreignShown).toBe(true);

  const notice = await page.evaluate(() => window.__s.state().notices.find((n) => n.kind === 'foreign'));
  expect(notice.source).toBe('memory');
  const records = await foreignRecords(page);
  expect(records.length).toBeGreaterThanOrEqual(1);
  expect(records.map((r) => r.id)).toContain(notice.backupId);
  // the first foreign record of the incident holds what the store had: its own edit, and not 1.0's
  const blob = JSON.parse(records[0].blob.text);
  expect(blob.kind).toBe('foreign');
  expect(blob.keys['hw.tasks']).toContain(EDIT);
  expect(blob.keys['hw.tasks']).not.toContain('edited by classic 1.0');
  // the store adopted 1.0's list and put a seal on it
  await expect.poll(async () => {
    const stored = await readLocal(page, ['hw.tasks', 'hw.tasksSeal']);
    return stored['hw.tasksSeal'] === sealOf(stored['hw.tasks']);
  }).toBe(true);
  expect(await titlesOf(page)).toContain('edited by classic 1.0');
  await page.evaluate(() => window.__s.close());
});

// ---------------------------------------------------------------------------------------------------------------------------------
test('classic 1.1 saves an edit while the store page is open: the store adopts it, with no foreign backup', { tag: '@smoke' }, async ({ page, context }, testInfo) => {
  const list = [task('t_ad1', 'Alpha'), task('t_ad2', 'Beta')];
  await seedSealed(page, list);
  await openHarness(page);
  await makeAndLoad(page);
  const classic = await openClassic(context);
  await expect(classic.locator('.todo-item')).toHaveCount(2);
  await renameIn(classic, 'Alpha', 'Alpha edited by classic');
  const adopted = () => titlesOf(page);
  const heard = await expect.poll(adopted, { timeout: 3000 }).toContain('Alpha edited by classic').then(() => true, () => false);
  if (!heard) {
    expect(testInfo.project.name, 'only WebKit is known to deliver no storage event between pages').toBe('webkit');
    untestable(testInfo, 'WebKit: no `storage` event reaches another page of the context (engine); the store adopts through resync() here, the events are covered by the unit tests over the fake');
    await page.evaluate(() => window.__s.resync());
  }
  await expect.poll(adopted).toContain('Alpha edited by classic');
  expect(await noticeKinds(page)).not.toContain('foreign');
  expect(await noticeKinds(page)).not.toContain('foreign-unsaved');
  expect(await foreignRecords(page)).toEqual([]);
  expect(await page.evaluate(() => window.__s.state().pendingForeign)).toBeNull();
  await page.evaluate(() => window.__s.close());
});

// ---------------------------------------------------------------------------------------------------------------------------------
test('classic 1.1 open while the store saves twice: it shows both edits, asks nothing, shows no seal-broken notice and writes nothing', { tag: '@smoke' }, async ({ page, context }) => {
  const list = [task('t_sv1', 'Alpha'), task('t_sv2', 'Beta')];
  await seedSealed(page, list);
  await openHarness(page);
  await makeAndLoad(page);
  const classic = await context.newPage();
  await noWebGL(classic);
  await classic.addInitScript(STORAGE_SPY);
  await classic.goto(CLASSIC_URL);
  await waitForLoaded(classic);
  await expect(classic.locator('.todo-item')).toHaveCount(2);

  const results = await page.evaluate(async () => {
    const one = await window.__s.updateItem('t_sv1', { title: 'Alpha saved by v2' });
    const two = await window.__s.updateItem('t_sv2', { title: 'Beta saved by v2' });
    return [one.status, two.status];
  });
  expect(results).toEqual(['written', 'written']);
  await expect(classic.locator('#todoList .title', { hasText: 'Alpha saved by v2' })).toHaveCount(1);
  await expect(classic.locator('#todoList .title', { hasText: 'Beta saved by v2' })).toHaveCount(1);
  // a Put back question would open 250 ms after the writes: wait out the settle in the page's own clock, then look
  await classic.evaluate(() => new Promise((resolve) => setTimeout(resolve, 600)));
  await expect(putBackDialog(classic)).toBeHidden();
  await expect(classic.locator('#notice')).toBeEmpty();
  expect(await classic.evaluate((t) => document.body.innerText.includes(t), SEAL_BROKEN_NOTICE)).toBe(false);
  expect(await spyLog(classic)).toEqual([]); // classic wrote nothing: not a list, a seal, a marker or a setting
  expect(await storedRaw(page, 'hw.tasksSealBroken')).toBeUndefined();
  await page.evaluate(() => window.__s.close());
});
