// The file layer of src/core/ (v1.2.2: db.js, blobs.js, refs.js, backups.js and src/ui/raster.js) on the real storage of Chromium, Firefox and
// WebKit, beside classic 1.1 in the same origin (brief items 17 and 18).
//
// The page is a dev-only harness (tests/harness/files.html): it imports the modules under classic's CSP and puts them on window.__files. The
// unit tests run the same code over v1.2.1's fakes; this spec is what the fakes can't say: a record that v2 wrote and classic reads, classic's
// processor working through v2's queue and its protected set, a preview that writes only its own database, a put that never completes inside
// the lock, the rasterizer in a real image decoder, and a backup on real IndexedDB.
//
//   1  the page loads every module, and window.__files has the keys of item 18                                           (@smoke)
//   2  a v2 record that classic reads: its icon, its export, and the record afterwards, unchanged
//   3  preview mode writes only mpPreview                                                                                (@smoke)
//   4  classic processes a v2 queue (fake page clock)
//   5  a v2 load whose IndexedDB open times out leaves the protected set, and then a classic tick; the unreadable-set variant
//   6  a put that never completes inside the lock releases it within the deadline (real 10 s)                           (@smoke, @timing)
//   7  the rasterizer                                                                                                    (@smoke; tracing is off for the file)
//   8  a backup of each kind on real IndexedDB                                                                           (@smoke)
//
// Projects: desktop, tablet and mobile run every test; firefox and webkit run the @smoke ones. Playwright's WebKit cannot store a Blob in
// IndexedDB (the same engine limit as tests/e2e/classic/smoke-engines.spec.js and core-contract.spec.js), so tests 3, 6 and 8 run reduced
// there and say so in an `untestable` annotation. The timing pass (`MP_E2E_PASS=timing`) runs test 6.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal } from '../../helpers/seed.js';
import { sealOf } from '../../helpers/seal.js';
import { classicVersion } from '../../helpers/classic-version.js';
import { exportJson, png, task } from '../classic/files-support.js';
import { fileIds, pastTheDay, processNow, queueOf } from '../classic/queue-support.js';
import { gotoClassic } from '../classic/ready.js';
import { noWebGL } from '../classic/store-support.js';

// Tracing is off for the whole file: with the config's `trace: 'retain-on-failure'`, Playwright's trace recorder reports a connect-src violation
// for the revoked blob: URL of an image that fails to load as an SVG, which the guard fails on (tests/e2e/classic/untrusted-svg-error.spec.js says
// why and does the same), and test 7 loads one on purpose. Playwright refuses `test.use({ trace })` inside a describe (it forces a new worker), so
// it is top-level here; nothing is allowed in the guard.
test.use({ trace: 'off' });
guard();

const DAY = 24 * 60 * 60 * 1000;
const PNG_B64 = png(8, 8, [200, 40, 40]).toString('base64');
const VERSION_JSON = JSON.stringify(classicVersion());

async function openHarness(page) {
  await page.goto('/tests/harness/files.html'); // a dev-only page (specs-grep allows this form)
  await expect(page.locator('#status')).toHaveText('ready');
  await page.waitForFunction(() => window.__files?.ready === true);
}

/** Can this page's engine store a Blob in IndexedDB? (Playwright's WebKit cannot.) */
const canStoreBlob = (page) => page.evaluate(() => window.__files.raw.canStoreBlob());

/** The annotation of a reduced run. */
const untestable = (testInfo, description) => testInfo.annotations.push({ type: 'untestable', description });

// ---------------------------------------------------------------------------------------------------------------------------------
test('the page loads every module with no console error, and window.__files has the keys of the brief', { tag: '@smoke' }, async ({ page }) => {
  await openHarness(page);
  expect(await page.evaluate(() => Object.keys(window.__files).sort())).toEqual(['adapters', 'backups', 'blobs', 'db', 'ids', 'raster', 'raw', 'ready', 'refs']);
  const raw = await page.evaluate(() => Object.keys(window.__files.raw).sort());
  expect(raw).toEqual(['canStoreBlob', 'dbVersion', 'holdStore', 'memoryStorage', 'neverFactory', 'previewEnv', 'realEnv', 'records', 'reset']);
  // Changes on purpose in v1.3.8 (item 2): openPreviewCopy joins db.js' exports.
  expect(await page.evaluate(() => Object.keys(window.__files.db).sort())).toEqual(['FILE_PUT_STEP_BYTES', 'openFileStore', 'openPreviewCopy', 'putDeadlineMs']);
});

// ---------------------------------------------------------------------------------------------------------------------------------
test('a v2 record that classic reads: the icon shows from a blob: URL, Export holds its data URL, and the record is unchanged afterwards', async ({ page }) => {
  await noWebGL(page);
  await openHarness(page);
  const list = [task('t_v2icon', 'Has a v2 icon', { iconId: 'f_v2icon' }), task('t_v2plain', 'Plain', {})];
  await page.evaluate(async ([b64, text, version]) => {
    const { adapters, raw } = window.__files;
    const { env, files } = await raw.realEnv();
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    await files.putFile({ id: 'f_v2icon', blob: new Blob([bytes], { type: 'image/png' }), name: 'v2.png', type: 'image/png' });
    env.local.set('noFirstVisit', 'true');
    env.local.set('lastLoadedVersion', version);
    env.local.set('hw.tasksSeal', adapters.sealOf(text)); // the seal first, then the list
    env.local.set('hw.tasks', text);
    files.close();
  }, [PNG_B64, JSON.stringify(list), VERSION_JSON]);
  const before = await page.evaluate(() => window.__files.raw.records('masterProcrastinator', 'files'));
  expect(before).toHaveLength(1);
  expect(Object.keys(before[0])).toEqual(['id', 'blob', 'name', 'type', 'addedAt']);

  await gotoClassic(page);
  await expect(page.locator('#todoList .todo-item .icon[src^="blob:"]')).toHaveCount(1);
  await expect(page.locator('#notice')).toBeEmpty();
  const exported = await exportJson(page);
  const withIcon = exported.json.tasks.find((t) => t.id === 't_v2icon');
  expect(withIcon.iconDataURL.startsWith('data:image/png;base64,')).toBe(true);
  expect(withIcon.iconDataURL.endsWith(PNG_B64)).toBe(true);

  await openHarness(page); // back to a page that can read the database again
  expect(await page.evaluate(() => window.__files.raw.records('masterProcrastinator', 'files'))).toEqual(before);
});

// ---------------------------------------------------------------------------------------------------------------------------------
test('preview mode writes only mpPreview: masterProcrastinator and localStorage are identical before and after', { tag: '@smoke' }, async ({ page }, testInfo) => {
  await openHarness(page);
  const blobs = await canStoreBlob(page);
  if (!blobs) untestable(testInfo, 'WebKit: IndexedDB cannot store a Blob here (engine); only the kv part of the preview runs, over real data made of localStorage keys and an empty real database');

  // Real data first, so that the snapshot holds something.
  await page.evaluate(async ([b64, withBlobs]) => {
    const { adapters, refs, raw } = window.__files;
    const { env, files } = await raw.realEnv();
    const text = JSON.stringify([{ id: 't_real', title: 'Real', iconId: withBlobs ? 'f_real1' : null, attachments: withBlobs ? [{ id: 'f_real2', name: 'r.txt', type: 'text/plain' }] : [] }]);
    if (withBlobs) {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      await files.putFile({ id: 'f_real1', blob: new Blob([bytes], { type: 'image/png' }), name: 'one.png', type: 'image/png' });
      await files.putFile({ id: 'f_real2', blob: new Blob(['two'], { type: 'text/plain' }), name: 'r.txt', type: 'text/plain' });
    }
    env.local.set('hw.tasksSeal', adapters.sealOf(text));
    env.local.set('hw.tasks', text);
    await adapters.withTasksLock((held) => refs.protectFiles(held, env, ['f_real1']));
    files.close();
  }, [PNG_B64, blobs]);

  const snapshot = () => page.evaluate(async () => {
    const { raw } = window.__files;
    const local = {};
    for (let i = 0; i < localStorage.length; i++) local[localStorage.key(i)] = localStorage.getItem(localStorage.key(i));
    return { records: await raw.records('masterProcrastinator', 'files'), version: await raw.dbVersion('masterProcrastinator'), local };
  });
  const before = await snapshot();
  expect(before.version).toBe(1);
  expect(before.records).toHaveLength(blobs ? 2 : 0);
  expect(Object.keys(before.local).sort()).toEqual(['hw.tasks', 'hw.tasksSeal', 'mp.protectedFiles']);

  const written = await page.evaluate(async ([b64, withBlobs]) => {
    const { adapters, backups, raw } = window.__files;
    const { env, files } = await raw.previewEnv();
    const out = { backup: null };
    await adapters.withTasksLock(async (held) => {
      if (withBlobs) {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        await files.putFile({ id: 'f_prev1', blob: new Blob([bytes], { type: 'image/png' }), name: 'p1.png', type: 'image/png' });
        await files.putFile({ id: 'f_prev2', blob: new Blob(['gone'], { type: 'text/plain' }), name: 'p2.txt', type: 'text/plain' });
        await files.delete('f_prev2');
        env.local.set('hw.tasks', JSON.stringify([{ id: 't_prev', title: 'Preview', iconId: 'f_prev1', attachments: [] }]));
        out.backup = await backups.createBackup(held, env, { kind: 'preimport', app: '1.2.2', build: 'files-spec' });
      }
      await files.kv.put('hw.sort', 'manual');
    }, { mode: 'preview' });
    files.close();
    out.memoryKeys = env.local.keys();
    return out;
  }, [PNG_B64, blobs]);

  expect(await snapshot()).toEqual(before);
  expect(await page.evaluate(() => window.__files.raw.dbVersion('mpPreview'))).toBe(1);
  const kv = await page.evaluate(() => window.__files.raw.records('mpPreview', 'kv'));
  expect(kv).toEqual([{ key: 'hw.sort', value: 'manual' }]);
  const previewFiles = await page.evaluate(() => window.__files.raw.records('mpPreview', 'files'));
  if (blobs) {
    expect(written.backup.status).toBe('written');
    expect(previewFiles.map((r) => r.id).sort()).toEqual(['f_prev1', written.backup.id].sort());
    expect(written.memoryKeys).toContain('mp.protectedFiles'); // the preview's own copy took the protection, not the page's localStorage
  } else {
    expect(previewFiles).toEqual([]);
  }
});

// ---------------------------------------------------------------------------------------------------------------------------------
test('classic processes a v2 queue: nothing is deleted before the 24 hours, and then only the file nothing holds', async ({ page }) => {
  await page.clock.install(); // time still flows; the test jumps ahead
  await noWebGL(page);
  await openHarness(page);
  const list = JSON.stringify([task('t_q1', 'Holds f_task', { attachments: [{ id: 'f_task', name: 't.txt', type: 'text/plain' }] })]);
  const forBackup = JSON.stringify([task('t_q1', 'Holds f_bk', { attachments: [{ id: 'f_bk', name: 'b.txt', type: 'text/plain' }] })]);
  const { backupId } = await page.evaluate(async ([text, backupTasks, version]) => {
    const { adapters, refs, backups, raw } = window.__files;
    const { env, files } = await raw.realEnv();
    let backupId = null;
    await adapters.withTasksLock(async (held) => {
      for (const id of ['f_free', 'f_task', 'f_bk']) await files.putFile({ id, blob: new Blob([id], { type: 'text/plain' }), name: `${id}.txt`, type: 'text/plain' });
      env.local.set('noFirstVisit', 'true');
      env.local.set('lastLoadedVersion', version);
      env.local.set('hw.tasksSeal', adapters.sealOf(text));
      env.local.set('hw.tasks', text);
      const made = await backups.createBackup(held, env, { kind: 'daily', app: '1.2.2', build: 'files-spec', overrides: { 'hw.tasks': backupTasks } });
      backupId = made.id;
      refs.queueFileDeletes(held, env, ['f_free', 'f_task', 'f_bk']);
      // An entry that is not well formed (a backup id), written by the test: classic drops it without a delete.
      env.local.set('mp.pendingDeletes', JSON.stringify([...JSON.parse(env.local.get('mp.pendingDeletes')), { id: made.id, notBefore: 0 }]));
    });
    files.close();
    return { backupId };
  }, [list, forBackup, VERSION_JSON]);
  expect(JSON.parse((await readLocal(page, ['mp.protectedFiles']))['mp.protectedFiles'])).toEqual(['f_bk']);

  await gotoClassic(page);
  await processNow(page);
  const now = await page.evaluate(() => Date.now());
  expect(await fileIds(page)).toEqual([backupId, 'f_bk', 'f_free', 'f_task']); // sorted: b_ before f_
  const queue = await queueOf(page);
  expect(queue.map((e) => e.id).sort()).toEqual(['f_bk', 'f_free', 'f_task']); // the ill-formed entry is already dropped
  for (const entry of queue) {
    expect(Object.keys(entry)).toEqual(['id', 'notBefore']);
    expect(entry.notBefore).toBeGreaterThanOrEqual(now + DAY - 60_000);
  }

  await pastTheDay(page);
  expect(await fileIds(page)).toEqual([backupId, 'f_bk', 'f_task']); // f_free is gone; the one a task holds and the one a backup holds remain
  expect(await queueOf(page)).toEqual([]);
});

// ---------------------------------------------------------------------------------------------------------------------------------
for (const variant of ['a stored set that reads', 'an unreadable stored set']) {
  test(`a v2 load whose IndexedDB open times out leaves mp.protectedFiles alone, and classic's tick follows (${variant})`, async ({ page }) => {
    const unreadable = variant === 'an unreadable stored set';
    await page.clock.install();
    await noWebGL(page);
    await openHarness(page);
    const tasksText = JSON.stringify([task('t_o1', 'Plain', {})]);
    const forBackup = JSON.stringify([task('t_o1', 'Holds f_bk', { attachments: [{ id: 'f_bk', name: 'b.txt', type: 'text/plain' }] })]);
    const run = await page.evaluate(async ([text, backupTasks, version, seedEmpty]) => {
      const { adapters, refs, backups, raw } = window.__files;
      const { env, files } = await raw.realEnv();
      for (const id of ['f_bk', 'f_free']) await files.putFile({ id, blob: new Blob([id], { type: 'text/plain' }), name: `${id}.txt`, type: 'text/plain' });
      env.local.set('noFirstVisit', 'true');
      env.local.set('lastLoadedVersion', version);
      env.local.set('hw.tasksSeal', adapters.sealOf(text));
      env.local.set('hw.tasks', text);
      // A complete recompute (the create's retention) puts f_bk, which only the backup holds, into the protected set.
      await adapters.withTasksLock((held) => backups.createBackup(held, env, { kind: 'daily', app: '1.2.2', build: 'files-spec', overrides: { 'hw.tasks': backupTasks } }));
      files.close();
      if (seedEmpty) env.local.set('mp.protectedFiles', '');
      const protectedBefore = env.local.get('mp.protectedFiles');

      // The v2 "load": the open times out at 300 ms, so the file layer is unavailable (files: null).
      const loaded = await raw.realEnv({ factory: raw.neverFactory(), timeoutMs: 300 });
      const out = { error: loaded.error?.name ?? null, filesIsNull: loaded.files === null, protectedBefore };
      const maintenance = await refs.runFileMaintenance(loaded.env);
      out.protect = maintenance.protect.status;
      out.stopped = maintenance.process.stopped;
      out.protectedAfterMaintenance = env.local.get('mp.protectedFiles');
      if (seedEmpty) {
        // protection before removal, still with no file store: a commit that takes `f_new`
        const next = JSON.stringify([{ id: 't_o1', title: 'Plain', iconId: 'f_new', attachments: [] }]);
        out.withProtection = (await adapters.withTasksLock((held) => refs.withProtection(held, loaded.env, ['f_new'], () => {
          loaded.env.local.set('hw.tasksSeal', adapters.sealOf(next));
          loaded.env.local.set('hw.tasks', next);
          return 'committed';
        }))).status;
      }
      out.protectedAfter = env.local.get('mp.protectedFiles');
      // Both files are due, from the page's own clock.
      const due = Date.now() - 1000;
      env.local.set('mp.pendingDeletes', JSON.stringify([{ id: 'f_bk', notBefore: due }, { id: 'f_free', notBefore: due }]));
      out.queue = env.local.get('mp.pendingDeletes');
      return out;
    }, [tasksText, forBackup, VERSION_JSON, unreadable]);

    expect(run.error).toBe('TimeoutError');
    expect(run.filesIsNull).toBe(true);
    expect(run.stopped).toBe('unavailable');
    expect(run.protectedAfterMaintenance).toBe(run.protectedBefore); // byte for byte
    expect(run.protectedAfter).toBe(run.protectedBefore);
    if (unreadable) {
      expect(run.protectedBefore).toBe('');
      expect(run.protect).toBe('noop');
      expect(run.withProtection).toBe('committed');
    } else {
      expect(JSON.parse(run.protectedBefore)).toEqual(['f_bk']);
    }

    await gotoClassic(page);
    await page.clock.fastForward('20:00'); // classic's 20-minute tick
    await processNow(page);
    if (unreadable) {
      // classic trusts an unreadable set to protect every file: nothing is deleted and the entries stay queued
      expect(await fileIds(page)).toEqual([expect.stringMatching(/^b_daily_/), 'f_bk', 'f_free']);
      expect(JSON.stringify(await queueOf(page))).toBe(run.queue);
    } else {
      expect(await fileIds(page)).toEqual([expect.stringMatching(/^b_daily_/), 'f_bk']); // f_bk survives (the backup holds it), f_free was deleted
    }
    expect((await readLocal(page, ['mp.protectedFiles']))['mp.protectedFiles']).toBe(run.protectedBefore);
  });
}

// ---------------------------------------------------------------------------------------------------------------------------------
test('a put that never completes inside the lock releases it within the deadline, and a second tab\'s write then saves', { tag: ['@smoke', '@timing'] }, async ({ context }, testInfo) => {
  const a = await context.newPage();
  const b = await context.newPage();
  await openHarness(a);
  await openHarness(b);
  const blobs = await canStoreBlob(a);
  if (!blobs) untestable(testInfo, 'WebKit: IndexedDB cannot store a Blob here (engine); A\'s held put is a kv put into mpPreview, so the fresh put and its clean-up are not exercised (core-db.test.js has them over the fake)');

  // A: open the real file store (it creates masterProcrastinator), hold it, then run a put inside the real mp.tasks lock. In WebKit the put is
  // a kv put into mpPreview, held the same way. Both pages take the REAL mp.tasks lock (withTasksLock's default): a preview-mode lock is
  // page-local, so B would not wait and the test would check nothing about the lock.
  await a.evaluate(async (withBlobs) => {
    const { adapters, raw } = window.__files;
    const now = () => performance.timeOrigin + performance.now();
    const state = { started: false, err: null, putStart: null, rejectedAt: null, settledAt: null };
    window.__a = state;
    const opened = withBlobs ? await raw.realEnv() : await raw.previewEnv();
    if (opened.files === null) throw opened.error;
    if (!withBlobs) await raw.realEnv(); // the real database exists, as in the Blob case
    state.release = withBlobs ? await raw.holdStore('masterProcrastinator', 'files') : await raw.holdStore('mpPreview', 'kv');
    state.done = adapters.withTasksLock(async () => {
      state.started = true;
      state.putStart = now();
      try {
        if (withBlobs) await opened.files.putFile({ id: 'f_hold', blob: new Blob(['held'], { type: 'text/plain' }), name: 'held.txt', type: 'text/plain' });
        else await opened.files.kv.put('hw.sort', 'manual');
      } catch (err) {
        state.err = err;
      }
      state.rejectedAt = now();
    }).then(() => {
      state.settledAt = now();
    });
  }, blobs);
  await a.waitForFunction(() => window.__a.started === true);

  // B asks for the lock while A holds it, and queues f_b inside it.
  await b.evaluate(async () => {
    const { adapters, refs, raw } = window.__files;
    const now = () => performance.timeOrigin + performance.now();
    const state = { startedAt: null, finishedAt: null, result: null };
    window.__b = state;
    const { env } = await raw.realEnv();
    state.done = adapters.withTasksLock(async (held) => {
      state.startedAt = now();
      state.result = refs.queueFileDeletes(held, env, ['f_b']);
    }).then(() => {
      state.finishedAt = now();
    });
  });

  // The put's deadline is 10 s of real time; B's callback runs only after A's callback has settled.
  await b.waitForFunction(() => window.__b.finishedAt !== null, undefined, { timeout: 25_000 });
  const aState = await a.evaluate(() => ({ ...window.__a, release: undefined, done: undefined, err: window.__a.err === null ? null : { name: window.__a.err.name, hasCleanup: window.__a.err.cleanup instanceof Promise } }));
  const bState = await b.evaluate(() => ({ startedAt: window.__b.startedAt, finishedAt: window.__b.finishedAt, result: window.__b.result }));
  expect(aState.err?.name).toBe('TimeoutError');
  // Two pages' clocks are two readings of wall time: a few ms of tolerance; a lock that did not hold B back would put B about 10 s earlier.
  expect(bState.startedAt).toBeGreaterThanOrEqual(aState.rejectedAt - 50);
  expect(aState.settledAt - aState.putStart).toBeLessThan(15_000);
  expect(aState.rejectedAt - aState.putStart).toBeGreaterThanOrEqual(9_000);
  expect(bState.result.status).toBe('written');
  expect(JSON.parse((await readLocal(b, ['mp.pendingDeletes']))['mp.pendingDeletes']).map((e) => e.id)).toEqual(['f_b']);

  if (blobs) {
    expect(aState.err.hasCleanup, 'a fresh put that times out carries its clean-up promise').toBe(true);
    // The hold is still in place, so the clean-up delete is still waiting behind it.
    expect(await a.evaluate(() => Promise.race([window.__a.err.cleanup.then(() => 'resolved'), new Promise((resolve) => setTimeout(() => resolve('pending'), 500))]))).toBe('pending');
    await a.evaluate(() => window.__a.release());
    expect(await a.evaluate(() => window.__a.err.cleanup)).toBe(true);
    const records = await a.evaluate(() => window.__files.raw.records('masterProcrastinator', 'files'));
    expect(records.map((r) => r.id)).not.toContain('f_hold');
  } else {
    expect(aState.err.hasCleanup, 'a kv put is never fresh: no clean-up').toBe(false);
    await a.evaluate(() => window.__a.release());
  }
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Test 7 (tracing is off for the file, above).
test.describe('the rasterizer', () => {
  test('an SVG and a bitmap become 200 px PNG data URLs, a broken one gives null, every bitmap is closed, and no image enters the document', { tag: '@smoke' }, async ({ page }) => {
    await openHarness(page);
    const out = await page.evaluate(async () => {
      const { raster } = window.__files.raster;
      // The width and height of a PNG data URL, from its IHDR chunk.
      const sizeOf = (url) => {
        if (url === null) return null;
        const prefix = 'data:image/png;base64,';
        if (!url.startsWith(prefix)) return `not a PNG data URL: ${url.slice(0, 20)}`;
        const bin = atob(url.slice(prefix.length, prefix.length + 44));
        const word = (i) => ((bin.charCodeAt(i) << 24) | (bin.charCodeAt(i + 1) << 16) | (bin.charCodeAt(i + 2) << 8) | bin.charCodeAt(i + 3)) >>> 0;
        return { signature: [...bin.slice(0, 8)].map((c) => c.charCodeAt(0)), width: word(16), height: word(20) };
      };
      // A 2 x 2, 24-bit BMP.
      const bmp = new DataView(new ArrayBuffer(70));
      bmp.setUint8(0, 0x42);
      bmp.setUint8(1, 0x4d);
      bmp.setUint32(2, 70, true);
      bmp.setUint32(10, 54, true);
      bmp.setUint32(14, 40, true);
      bmp.setInt32(18, 2, true);
      bmp.setInt32(22, 2, true);
      bmp.setUint16(26, 1, true);
      bmp.setUint16(28, 24, true);
      bmp.setUint32(34, 16, true);
      for (let i = 54; i < 70; i++) bmp.setUint8(i, i % 2 === 0 ? 0xc0 : 0x30);

      const svg = (attrs) => new Blob([`<svg xmlns="http://www.w3.org/2000/svg"${attrs}><rect width="10" height="10" fill="#c33"/></svg>`], { type: 'image/svg+xml' });
      let resolved = 0;
      let closes = 0;
      const originalCreate = window.createImageBitmap;
      const originalClose = ImageBitmap.prototype.close;
      window.createImageBitmap = async function createImageBitmap(...args) {
        const bitmap = await originalCreate.apply(this, args);
        resolved++;
        return bitmap;
      };
      ImageBitmap.prototype.close = function close() {
        closes++;
        return originalClose.call(this);
      };
      const added = [];
      const observer = new MutationObserver((records) => added.push(...records));
      observer.observe(document, { childList: true, subtree: true });
      const result = {};
      try {
        result.svg100x50 = sizeOf(await raster.svg(svg(' width="100" height="50"')));
        result.svgNoSize = sizeOf(await raster.svg(svg('')));
        result.bmp = sizeOf(await raster.bitmap(new Blob([bmp.buffer], { type: 'image/bmp' })));
        result.brokenSvg = await raster.svg(new Blob(['<svg xmlns="http://www.w3.org/2000/svg"><rect></svg>'], { type: 'image/svg+xml' }));
        result.brokenBytes = await raster.bitmap(new Blob([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])], { type: 'image/png' }));
        await new Promise((resolve) => setTimeout(resolve, 50));
      } finally {
        window.createImageBitmap = originalCreate;
        ImageBitmap.prototype.close = originalClose;
        added.push(...observer.takeRecords());
        observer.disconnect();
      }
      result.resolved = resolved;
      result.closes = closes;
      result.mutations = added.length;
      result.images = document.images.length;
      return result;
    });
    const signature = [137, 80, 78, 71, 13, 10, 26, 10];
    expect(out.svg100x50).toEqual({ signature, width: 200, height: 100 });
    // An SVG with no width and height gets the engines' 300 x 150 default, which is scaled the same way (the natural-size-0 branch, kept for
    // parity with classic, can't be reached with a plain SVG here: Untestable).
    expect(out.svgNoSize).toEqual({ signature, width: 200, height: 100 });
    expect(out.bmp).toEqual({ signature, width: 200, height: 200 });
    expect(out.brokenSvg).toBeNull();
    expect(out.brokenBytes).toBeNull();
    expect(out.resolved).toBeGreaterThan(0);
    expect(out.closes).toBe(out.resolved); // every bitmap that was made was closed (a call on broken bytes rejects and makes none)
    expect(out.mutations).toBe(0);
    expect(out.images).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
test('a backup of each kind on real IndexedDB: the records, the blobs and the protected ids', { tag: '@smoke' }, async ({ page }, testInfo) => {
  await openHarness(page);
  const blobs = await canStoreBlob(page);
  if (!blobs) untestable(testInfo, 'WebKit: IndexedDB cannot store a Blob here (engine); the create fails and the test checks only that the failure is reported and no b_ record exists');
  const tasksText = JSON.stringify([task('t_b1', 'Has files', { iconId: 'f_bk1', attachments: [{ id: 'f_bk2', name: 'b.txt', type: 'text/plain' }] })]);
  const kinds = ['pre2', 'prerelease', 'daily', 'preimport', 'prerestore', 'foreign', 'shadow'];
  const out = await page.evaluate(async ([text, allKinds]) => {
    const { adapters, backups, raw } = window.__files;
    const { env, files } = await raw.realEnv();
    env.local.set('hw.tasksSeal', adapters.sealOf(text));
    env.local.set('hw.tasks', text);
    env.local.set('hw.sort', 'manual');
    env.local.set('mp.pendingDeletes', '[]'); // a key a backup never holds
    const results = [];
    for (const kind of allKinds) {
      results.push(await adapters.withTasksLock((held) => backups.createBackup(held, env, { kind, app: '1.2.2', build: 'files-spec' })));
    }
    const listing = await backups.listBackups(env);
    const records = (await raw.records('masterProcrastinator', 'files')) ?? [];
    files.close();
    return {
      results: results.map((r) => ({ status: r.status, cause: r.cause ?? null, id: r.id ?? null })),
      listing,
      records,
      protectedRaw: env.local.get('mp.protectedFiles'),
    };
  }, [tasksText, kinds]);

  if (!blobs) {
    for (const r of out.results) {
      expect(r.status).toBe('failed');
      expect(typeof r.cause).toBe('string');
    }
    expect(out.records.filter((r) => r.id.startsWith('b_'))).toEqual([]);
    expect(out.listing.backups).toEqual([]);
    return;
  }

  expect(out.results.map((r) => r.status)).toEqual(kinds.map(() => 'written'));
  expect(out.listing.complete).toBe(true);
  expect(out.listing.unreadable).toEqual([]);
  expect(out.listing.backups).toHaveLength(7);
  expect(out.listing.backups.map((b) => b.kind).sort()).toEqual([...kinds].sort());
  // Newest first: createdAt never increases down the list (kinds written in one millisecond order by id, descending).
  const times = out.listing.backups.map((b) => b.createdAt);
  expect(times).toEqual([...times].sort((x, y) => y - x));
  for (const b of out.listing.backups) {
    expect(Object.keys(b)).toEqual(['id', 'kind', 'createdAt', 'app', 'build', 'size', 'name', 'fileIds']);
    expect(b.id).toBe(`b_${b.kind}_${b.createdAt}`);
    expect(b.app).toBe('1.2.2');
    expect(b.build).toBe('files-spec');
    expect(b.fileIds).toEqual(['f_bk1', 'f_bk2']);
    expect(b.name).toMatch(new RegExp(`^todo-backup-${b.kind}-\\d{4}-\\d{2}-\\d{2}\\.json$`));
  }
  const stored = out.records.filter((r) => r.id.startsWith('b_'));
  expect(stored).toHaveLength(7);
  for (const rec of stored) {
    expect(Object.keys(rec)).toEqual(['id', 'blob', 'name', 'type', 'kind', 'createdAt', 'app', 'build', 'size', 'fileIds', 'addedAt']);
    expect(rec.type).toBe('application/json');
    expect(rec.addedAt).toBeGreaterThanOrEqual(rec.createdAt);
    expect(rec.size).toBe(rec.blob.size);
    const parsed = JSON.parse(rec.blob.text);
    expect(Object.keys(parsed)).toEqual(['format', 'version', 'kind', 'createdAt', 'app', 'build', 'keys']);
    expect(parsed).toMatchObject({ format: 'mp-backup', version: 1, kind: rec.kind, createdAt: rec.createdAt, app: '1.2.2', build: 'files-spec' });
    expect(Object.keys(parsed.keys)).toEqual(['hw.sort', 'hw.tasks', 'hw.tasksSeal']); // mp.pendingDeletes is never in a backup
    expect(parsed.keys['hw.tasks']).toBe(tasksText);
    expect(parsed.keys['hw.tasksSeal']).toBe(sealOf(tasksText));
  }
  expect(JSON.parse(out.protectedRaw)).toEqual(['f_bk1', 'f_bk2']);
});
