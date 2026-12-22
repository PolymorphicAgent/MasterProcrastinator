// The first-load steps, the inline-data move and undo of src/core/ (v1.2.4: migrate.js, inline.js, undo.js and the store under them) on the real storage
// of Chromium, Firefox and WebKit, beside classic 1.1 in the same origin (brief item 23 and the Tests list).
//
// The page is a dev-only harness (tests/harness/migrate.html): it imports the modules under classic's CSP and puts them on window.__migrate, with
// `raw.make()` building a real-mode (or preview-mode) store and its `createFirstLoad` over the page's own storage. The unit tests run the same
// code over v1.2.1's fakes; this spec is what the fakes can't say: the real Web Lock between three pages, a real put that throws or never
// completes, the preview's copy, and what classic 1.1 makes of what the move wrote.
//
//   1  the page loads every module, and window.__migrate, raw and the three modules' exports are the brief's                             (@smoke)
//   2  section 7 test 15: three pages, one pre2, one hw.schema write, then one prerelease for a new build                                (@smoke)
//   3  section 7 test 11: a put that fails keeps its item inline byte for byte, a later load moves it; the same in preview on the copy   (@smoke)
//   4  section 7 test 13: puts that never settle: the list shows, an edit saves at once, the move ends at the first deadline             (@smoke, @timing)
//   5  classic reads what the move wrote: references, no write, no notice                                                                  (@smoke)
//
// Projects: desktop, tablet and mobile run every test; firefox and webkit run the @smoke ones; the timing pass (`MP_E2E_PASS=timing`) runs test 4.
// Playwright's WebKit cannot store a Blob in IndexedDB: every backup and every file put fails there, so tests 2 to 4 run reduced (the pre2 fails, so
// the hard gate holds: the store is read-only 'first-load', the move is skipped, every item is byte for byte) with an `untestable` annotation, and
// test 5 is skipped there (nothing is moved where no Blob can be stored, so there is nothing for classic to read).

import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { classicVersion } from '../../helpers/classic-version.js';
import { readLocal, seed } from '../../helpers/seed.js';
import { sealedLocal } from '../../helpers/seal.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { waitForLoaded } from '../classic/ready.js';
import { noWebGL } from '../classic/store-support.js';
import { watchVersionNotes } from '../classic/version-notes-support.js';

guard();

const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), 'utf8'));
const LEGACY = fixture('v1-classic-legacy-inline.json');
const untestable = (testInfo, description) => testInfo.annotations.push({ type: 'untestable', description });

async function openHarness(page) {
  await page.goto('/tests/harness/migrate.html'); // a dev-only page (specs-grep allows this form)
  await expect(page.locator('#status')).toHaveText('ready');
  await page.waitForFunction(() => window.__migrate?.ready === true);
}

const canStoreBlob = (page) => page.evaluate(() => window.__migrate.raw.canStoreBlob());

/** Make a store (`options` as `raw.make` takes them) and load it with the first-load hooks; resolves its state in short. */
const makeAndLoad = (page, options = {}) => page.evaluate(async (o) => {
  const s = window.__migrate.raw.make(o);
  const st = await s.load({ backups: window.__fl.backups, migrate: window.__fl.migrate });
  return { phase: st.phase, readOnly: st.readOnly ?? null, files: st.files };
}, options);

/** The move of the page's store, then its idle. */
const moveAndIdle = (page) => page.evaluate(async () => {
  const r = await window.__migrate.inline.moveInlineFiles(window.__s);
  await window.__s.idle();
  return JSON.parse(JSON.stringify(r));
});

const storedList = async (page) => JSON.parse((await readLocal(page, ['hw.tasks']))['hw.tasks']);
const idsOf = (list) => list.map((t) => t.id);
const referenced = (list) => {
  const ids = [];
  for (const t of list) {
    if (typeof t.iconId === 'string') ids.push(t.iconId);
    for (const a of t.attachments ?? []) if (a && typeof a.id === 'string') ids.push(a.id);
  }
  return ids.sort();
};
const hasInline = (t) => Boolean(t.iconDataURL) || (t.attachments ?? []).some((a) => a && a.dataURL && !a.id);
const REAL_DB = 'masterProcrastinator';
const backupIds = async (page) => ((await page.evaluate((db) => window.__migrate.raw.records(db, 'files'), REAL_DB)) ?? []).map((r) => r.id).filter((id) => id.startsWith('b_')).sort();

// ---------------------------------------------------------------------------------------------------------------------------------
test('the page loads every module with no console error, and window.__migrate, raw and the modules\' exports are the brief\'s', { tag: '@smoke' }, async ({ page }) => {
  await openHarness(page);
  expect(await page.evaluate(() => Object.keys(window.__migrate).sort())).toEqual(['adapters', 'inline', 'migrate', 'raw', 'ready', 'schema', 'store', 'undo']);
  expect(await page.evaluate(() => Object.keys(window.__migrate.raw).sort())).toEqual([
    'canStoreBlob', 'failPutsNamed', 'fileIds', 'holdStore', 'make', 'memoryStorage', 'putAttempts', 'records', 'reset',
  ]);
  expect(await page.evaluate(() => Object.keys(window.__migrate.migrate).sort())).toEqual([
    'FIRST_LOAD_KEYS', 'FIRST_LOAD_KINDS', 'NOT_COUNTED_KEYS', 'ROLL_OFF_KINDS', 'SCHEMA', 'backupCause', 'createFirstLoad', 'dailyDue', 'dailyTick', 'isEmptyProfile', 'isRollback', 'readRollOff',
    'rollOffCandidates',
  ]);
  expect(await page.evaluate(() => Object.keys(window.__migrate.inline).sort())).toEqual([
    'casPatch', 'cleanUp', 'dataURLToBlob', 'jobFileIds', 'moveInlineFiles', 'planItem', 'putPlan',
  ]);
  // Changes on purpose in v1.3.6: undoDuplicate joins the undo module. Changes on purpose in v1.3.7: so does undoAdd. Changes on purpose in v1.4.2: so does undoSwap.
  expect(await page.evaluate(() => Object.keys(window.__migrate.undo).sort())).toEqual(['attachmentsInverse', 'undoAdd', 'undoDuplicate', 'undoMoves', 'undoRemoval', 'undoSwap', 'undoUpdates']);
  expect(await page.evaluate(() => {
    const s = window.__migrate.raw.make({ build: 'harness-1', app: '1.4.0' });
    return {
      same: window.__s === s,
      phase: s.state().phase,
      flKeys: Object.keys(window.__fl).sort(),
      flSame: window.__fl.lastRun().backups === null || typeof window.__fl.lastRun().backups === 'object',
    };
  })).toEqual({ same: true, phase: 'new', flKeys: ['backups', 'daily', 'lastRun', 'migrate'], flSame: true });
});

// ---------------------------------------------------------------------------------------------------------------------------------
test('three pages load together: one pre2 and one hw.schema write; a new build then takes exactly one prerelease', { tag: '@smoke' }, async ({ page, context }, testInfo) => {
  await seed(page, { local: LEGACY.local });
  const pages = [page, await context.newPage(), await context.newPage()];
  for (const p of pages) await openHarness(p);
  const blobs = await canStoreBlob(page);

  const first = await Promise.all(pages.map((p) => makeAndLoad(p, { build: 'b1' })));
  if (!blobs) {
    untestable(testInfo, 'WebKit: no Blob can be stored in IndexedDB, so no backup can be written; the hard gate is checked instead: all three stores are read-only first-load, hw.schema is absent and no b_ record exists');
    for (const st of first) expect(st).toMatchObject({ phase: 'read-only', readOnly: 'first-load' });
    expect((await readLocal(page, ['hw.schema']))['hw.schema']).toBeUndefined();
    expect(await backupIds(page)).toEqual([]);
    return;
  }
  for (const st of first) expect(st.phase).toBe('ready');
  await Promise.all(pages.map((p) => p.evaluate(() => window.__s.idle())));
  const stored = await readLocal(page, ['hw.schema', 'mp.lastBackupBuild', 'mp.lastBackupVersion']);
  expect(stored).toEqual({ 'hw.schema': '2', 'mp.lastBackupBuild': 'b1', 'mp.lastBackupVersion': '1.3.0' });
  expect((await backupIds(page)).filter((id) => id.startsWith('b_pre2_'))).toHaveLength(1);
  const runs = await Promise.all(pages.map((p) => p.evaluate(() => JSON.parse(JSON.stringify(window.__fl.lastRun())))));
  expect(runs.filter((r) => r.backups.pre2 === 'written')).toHaveLength(1);
  expect(runs.filter((r) => r.migrate === 'written')).toHaveLength(1);

  // a new build of a new version, loaded by the three pages together: one prerelease
  const second = await Promise.all(pages.map((p) => p.evaluate(async () => {
    await window.__s.close();
    const s = window.__migrate.raw.make({ app: '1.3.1', build: 'b2' });
    const st = await s.load({ backups: window.__fl.backups, migrate: window.__fl.migrate });
    await s.idle();
    return st.phase;
  })));
  expect(second).toEqual(['ready', 'ready', 'ready']);
  expect((await backupIds(page)).filter((id) => id.startsWith('b_prerelease_'))).toHaveLength(1);
  expect((await backupIds(page)).filter((id) => id.startsWith('b_pre2_'))).toHaveLength(1);
  expect(await readLocal(page, ['mp.lastBackupBuild', 'mp.lastBackupVersion'])).toEqual({ 'mp.lastBackupBuild': 'b2', 'mp.lastBackupVersion': '1.3.1' });
  for (const p of pages) await p.evaluate(() => window.__s.close());
});

// ---------------------------------------------------------------------------------------------------------------------------------
test('a put that fails keeps its item inline byte for byte and leaves no record; a later load moves it, in the real mode and in preview on the copy', { tag: '@smoke' }, async ({ page }, testInfo) => {
  const SECOND = 'second.txt'; // t_inline001's second attachment: its icon and first attachment are put and then deleted again
  const items = LEGACY.local['hw.tasks'];
  const seeded = Object.fromEntries(items.map((t) => [t.id, JSON.stringify(t)]));
  await seed(page, { local: LEGACY.local });
  await openHarness(page);

  if (!(await canStoreBlob(page))) {
    untestable(testInfo, 'WebKit: no Blob can be stored in IndexedDB, so the pre2 put fails; the hard gate is checked instead: read-only first-load, the move skipped as not-ready, every item byte for byte, no file and no b_ record');
    const st = await makeAndLoad(page);
    expect(st).toMatchObject({ phase: 'read-only', readOnly: 'first-load' });
    expect(await page.evaluate(async () => (await window.__migrate.inline.moveInlineFiles(window.__s)))).toEqual({ status: 'skipped', reason: 'not-ready' });
    const list = await storedList(page);
    for (const t of list) expect(JSON.stringify(t)).toBe(seeded[t.id]);
    expect(await page.evaluate((db) => window.__migrate.raw.fileIds(db), REAL_DB)).toEqual([]);
    expect(await backupIds(page)).toEqual([]);
    await page.evaluate(() => window.__s.close());
    return;
  }

  // the adapter turns the page's synchronous QuotaExceededError into a rejected put: the cause 'full'
  expect(await makeAndLoad(page)).toMatchObject({ phase: 'ready' });
  const probe = await page.evaluate(async (name) => {
    window.__migrate.raw.failPutsNamed(name);
    try {
      await window.__s.fileStore().putFile({ id: 'f_probe1', blob: new Blob(['x']), name, type: 'text/plain' });
      return 'resolved';
    } catch (err) {
      return err.name;
    } finally {
      window.__migrate.raw.failPutsNamed(null);
    }
  }, SECOND);
  expect(probe).toBe('QuotaExceededError');
  expect(await page.evaluate((db) => window.__migrate.raw.fileIds(db), REAL_DB)).toEqual([]);
  await page.evaluate(() => window.__s.close());

  // the real half: a fault on one attachment's put
  await page.evaluate(async (name) => {
    window.__migrate.raw.failPutsNamed(name);
    window.__migrate.raw.make();
    await window.__s.load({ backups: window.__fl.backups, migrate: window.__fl.migrate });
    await window.__s.idle();
  }, SECOND);
  const faulted = await moveAndIdle(page);
  expect(faulted.status).toBe('done');
  expect(faulted.moved).toEqual(['t_inline002']);
  expect(faulted.failed.map((f) => f.id)).toEqual(['t_inline001']);
  let list = await storedList(page);
  expect(JSON.stringify(list.find((t) => t.id === 't_inline001'))).toBe(seeded.t_inline001); // byte for byte
  expect(JSON.stringify(list.find((t) => t.id === 't_inline003'))).toBe(seeded.t_inline003);
  expect(hasInline(list.find((t) => t.id === 't_inline002'))).toBe(false);
  expect(await page.evaluate((db) => window.__migrate.raw.fileIds(db), REAL_DB)).toEqual(referenced(list)); // no record without a reference
  await page.evaluate(() => window.__s.close());

  // a reload with no fault: the new store loads and moves it, and an edit of it writes
  await page.reload();
  await expect(page.locator('#status')).toHaveText('ready');
  await page.waitForFunction(() => window.__migrate?.ready === true);
  expect((await makeAndLoad(page)).phase).toBe('ready');
  const moved = await moveAndIdle(page);
  expect(moved).toMatchObject({ status: 'done', moved: ['t_inline001'] });
  list = await storedList(page);
  expect(list.some(hasInline)).toBe(false);
  expect(await page.evaluate((db) => window.__migrate.raw.fileIds(db), REAL_DB)).toEqual(referenced(list));
  const edit = await page.evaluate(() => window.__s.updateItem('t_inline001', { title: 'edited after the move' }).then((r) => r.status));
  expect(edit).toBe('written');
  expect((await storedList(page)).find((t) => t.id === 't_inline001').title).toBe('edited after the move');
  await page.evaluate(() => window.__s.close());

  // the preview half starts from a fresh state: the real half's list holds no inline data any more
  await page.evaluate(() => window.__migrate.raw.reset());
  await seed(page, { local: LEGACY.local });
  await openHarness(page);
  const realLocal = await readLocal(page);
  const realRecords = await page.evaluate((db) => window.__migrate.raw.records(db, 'files'), REAL_DB);
  expect(await page.evaluate(() => {
    window.__migrate.raw.make({ mode: 'preview' });
    return JSON.parse(window.__copy.getItem('hw.tasks')).filter((t) => t.iconDataURL || (t.attachments ?? []).some((a) => a.dataURL)).map((t) => t.id);
  })).toEqual(['t_inline001', 't_inline002']); // the copy held inline items before its move
  const previewFault = await page.evaluate(async (name) => {
    window.__migrate.raw.failPutsNamed(name);
    const st = await window.__s.load({ backups: window.__fl.backups, migrate: window.__fl.migrate });
    await window.__s.idle();
    return st.phase;
  }, SECOND);
  expect(previewFault).toBe('ready');
  const copyFaulted = await moveAndIdle(page);
  expect(copyFaulted).toMatchObject({ status: 'done', moved: ['t_inline002'] });
  const copyList = () => page.evaluate(() => JSON.parse(window.__copy.getItem('hw.tasks')));
  let inCopy = await copyList();
  expect(JSON.stringify(inCopy.find((t) => t.id === 't_inline001'))).toBe(seeded.t_inline001);
  expect(hasInline(inCopy.find((t) => t.id === 't_inline002'))).toBe(false);
  await page.evaluate(() => window.__s.close());

  // "reload" the preview: a new store over the same copy, no fault
  await page.evaluate(async () => {
    window.__migrate.raw.failPutsNamed(null);
    window.__migrate.raw.make({ mode: 'preview' });
    await window.__s.load({ backups: window.__fl.backups, migrate: window.__fl.migrate });
    await window.__s.idle();
  });
  expect(await moveAndIdle(page)).toMatchObject({ status: 'done', moved: ['t_inline001'] });
  inCopy = await copyList();
  expect(inCopy.some(hasInline)).toBe(false);
  expect(await page.evaluate(() => window.__s.updateItem('t_inline001', { title: 'edited in the preview' }).then((r) => r.status))).toBe('written');
  expect((await copyList()).find((t) => t.id === 't_inline001').title).toBe('edited in the preview');
  await page.evaluate(() => window.__s.close());
  // the real localStorage and the real database were never touched; the files and the backups are in mpPreview
  expect(await readLocal(page)).toEqual(realLocal);
  expect(await page.evaluate((db) => window.__migrate.raw.records(db, 'files'), REAL_DB)).toEqual(realRecords);
  const previewIds = ((await page.evaluate(() => window.__migrate.raw.records('mpPreview', 'files'))) ?? []).map((r) => r.id);
  expect(previewIds.some((id) => id.startsWith('f_'))).toBe(true);
  expect(previewIds.some((id) => id.startsWith('b_pre2_'))).toBe(true);
});

// ---------------------------------------------------------------------------------------------------------------------------------
test('puts that never settle: the list shows, an edit of another item saves at once, the move ends at the first deadline with one put, and the records stay unchanged', { tag: ['@smoke', '@timing'] }, async ({ page }, testInfo) => {
  const body = (n) => `data:text/plain;base64,${Buffer.from(`inline body number ${n}`).toString('base64')}`;
  const list = [];
  for (let n = 1; n <= 10; n++) {
    list.push({
      id: `t_slow${n}`, title: `Slow ${n}`, due: '', description: '', color: '#6d28d9', attachments: [{ name: `slow${n}.txt`, type: 'text/plain', dataURL: body(n) }],
      completed: false, createdAt: 1757450000000 + n,
    });
  }
  list.push({ id: 't_plain', title: 'Plain', due: '', description: '', color: '#10b981', iconId: null, attachments: [], completed: false, createdAt: 1757450999999 });
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: classicVersion(), ...sealedLocal(list) } });
  await openHarness(page);

  if (!(await canStoreBlob(page))) {
    untestable(testInfo, 'WebKit: no Blob can be stored in IndexedDB, so the pre2 put fails; the hard gate is checked instead: read-only first-load, the move skipped as not-ready, no put of an f_ record, every item byte for byte');
    expect(await makeAndLoad(page)).toMatchObject({ phase: 'read-only', readOnly: 'first-load' });
    expect(await page.evaluate(() => window.__migrate.inline.moveInlineFiles(window.__s))).toEqual({ status: 'skipped', reason: 'not-ready' });
    expect(await page.evaluate(() => window.__migrate.raw.putAttempts('f_'))).toBe(0);
    for (const t of await storedList(page)) expect(JSON.stringify(t)).toBe(JSON.stringify(list.find((x) => x.id === t.id)));
    await page.evaluate(() => window.__s.close());
    return;
  }

  expect((await makeAndLoad(page)).phase).toBe('ready');
  await page.evaluate(() => window.__s.idle()); // the load's maintenance may still hold the lock and read the files store
  const before = await page.evaluate((db) => window.__migrate.raw.fileIds(db), REAL_DB); // a read waits behind a held store, so it is taken first
  expect(before).toEqual([]);
  await page.evaluate(async (db) => {
    window.__release = await window.__migrate.raw.holdStore(db, 'files');
  }, REAL_DB);

  const shown = await page.evaluate(() => {
    window.__move = window.__migrate.inline.moveInlineFiles(window.__s);
    return window.__s.tasks().views.map((v) => v.id);
  });
  expect(shown).toEqual(list.map((t) => t.id)); // the list shows all 11 items while the move waits
  const edit = await page.evaluate(async () => {
    const t0 = performance.now();
    const r = await window.__s.updateItem('t_plain', { title: 'Plain, edited during the move' });
    return { status: r.status, ms: performance.now() - t0 };
  });
  expect(edit.status).toBe('written');
  expect(edit.ms).toBeLessThan(1000);

  // the first put passes its 10 s deadline (real time) and the move ends: the store has been told the files are unavailable, one put was made, and
  // every inline item is as it was. The summary itself comes only after the clean-up of that put, which waits behind the held store: after the release.
  await expect.poll(() => page.evaluate(() => window.__s.state().inline.causes), { timeout: 30000 }).toContain('unavailable');
  expect(await page.evaluate(() => window.__migrate.raw.putAttempts('f_'))).toBe(1);
  expect(await page.evaluate(() => window.__s.state().inline.moving)).toBe(true); // the clean-up has not settled
  const after = await storedList(page);
  for (const t of after.filter((x) => x.id.startsWith('t_slow'))) expect(JSON.stringify(t)).toBe(JSON.stringify(list.find((x) => x.id === t.id)));
  expect(after.find((t) => t.id === 't_plain').title).toBe('Plain, edited during the move');

  await page.evaluate(() => window.__release());
  const summary = await page.evaluate(async () => JSON.parse(JSON.stringify(await window.__move)));
  expect(summary).toMatchObject({ status: 'ended', moved: [] });
  expect(summary.failed).toHaveLength(10);
  await page.evaluate(() => window.__s.idle()); // the clean-up of the put that passed its deadline has run
  expect(await page.evaluate((db) => window.__migrate.raw.fileIds(db), REAL_DB)).toEqual(before);
  expect(await page.evaluate(() => window.__migrate.raw.putAttempts('f_'))).toBe(1); // and no second put was made
  await page.evaluate(() => window.__s.close());
});

// ---------------------------------------------------------------------------------------------------------------------------------
test('classic reads what the move wrote: every item holds references, classic shows the attachments, writes nothing and shows no notice', { tag: '@smoke' }, async ({ page, context }) => {
  await openHarness(page);
  test.skip(!(await canStoreBlob(page)), 'WebKit: no Blob can be stored in IndexedDB, so nothing is moved and there is nothing for classic to read (engine limit; the other tests run reduced there)');
  // the fixture holds classic 1.0's lastLoadedVersion, for which classic 1.1 would open its version notes and write the key: a known user instead
  await seed(page, { local: { ...LEGACY.local, lastLoadedVersion: classicVersion() } });
  await openHarness(page);
  expect((await makeAndLoad(page)).phase).toBe('ready');
  const summary = await moveAndIdle(page);
  expect(summary.status).toBe('done');
  expect(summary.failed).toEqual([]);
  const list = await storedList(page);
  expect(list.some(hasInline)).toBe(false);
  expect(idsOf(list)).toEqual(['t_inline001', 't_inline002', 't_inline003']);
  expect(referenced(list)).toHaveLength(4); // the icon, three attachments (the entry with no data was dropped)
  await page.evaluate(() => window.__s.close());
  const before = await readLocal(page);

  const classic = await context.newPage();
  await noWebGL(classic);
  const notes = await watchVersionNotes(classic);
  await classic.goto(CLASSIC_URL);
  await waitForLoaded(classic);
  await expect(classic.locator('.todo-item')).toHaveCount(3);
  for (const name of ['note.txt', 'second.txt', 'only.txt']) {
    await expect(classic.locator(`.attachment-pill[title="${name}"]`)).toHaveCount(1); // found, not "(unavailable)"
  }
  await expect(classic.locator('#notice')).toBeEmpty();
  expect(notes).toEqual([]); // no version notes were requested
  expect(await readLocal(classic)).toEqual(before); // classic wrote no list, no seal, no marker and no lastLoadedVersion
});
