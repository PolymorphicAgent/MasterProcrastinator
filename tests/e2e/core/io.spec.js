// The export v2, the import, the restore and the storage readout of src/core/ (v1.2.5: io.js, storage.js and the store under them) on the real storage of
// Chromium, Firefox and WebKit, beside classic 1.1 in the same origin (brief item 25 and the Tests list).
//
// The page is a dev-only harness (tests/harness/io.html): it imports the modules under classic's CSP and puts them on window.__io, with `raw.make()`
// building a real-mode store, its first-load hooks and a `createIO` over the page's own storage. The unit tests run the same code over v1.2.1's fakes;
// this spec is what the fakes can't say: classic's own export and import as the other half of a round trip, real IndexedDB records and real Blobs,
// what classic 1.1 makes of what the new code wrote, and the browsers' own `navigator.storage`.
//
//   1  the round trip classic export -> v2 import -> v2 export -> classic import                                                        (@smoke)
//   2  "Include attachments" off: the file has markers, classic 1.1 and v2 both import it and store none                                  (@smoke)
//   3  an exported backup imports with its files                                                                                          (@smoke; not in WebKit)
//   4  storage.js on the real navigator.storage: estimate and persisted                                                                   (@smoke)
//   5  a restore beside classic: classic shows the restored list, its seal check passes and it writes nothing                            (@smoke; not in WebKit)
//   6  (added beside the brief's five) a restore of a pre2 that holds inline data moves it: no data URL is left, classic reads the references  (@smoke; not in WebKit)
//
// Projects: desktop, tablet and mobile run every test; firefox and webkit run the @smoke ones, which is all six. Playwright's WebKit cannot store a Blob
// in IndexedDB, so every backup put fails there and every v2 import stops at its `preimport` (the hard gate), whatever the list holds: tests 1 and 2 run
// reduced (classic's export and import halves and the v2 export run; the v2 import is asserted to stop at `stage: 'backup'` with nothing written, and the
// rest is annotated `untestable`), tests 3, 5 and 6 are skipped there. Tracing stays on (no blob is revoked on purpose here); nothing is allowed in the guard.

import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal, seed } from '../../helpers/seed.js';
import { sealedLocal } from '../../helpers/seal.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { KNOWN, bytesOfDataURL, dialogs, exportJson, png, storedFiles, waitForApp } from '../classic/files-support.js';
import { waitForLoaded } from '../classic/ready.js';
import { noWebGL } from '../classic/store-support.js';
import { watchVersionNotes } from '../classic/version-notes-support.js';

guard();

const untestable = (testInfo, description) => testInfo.annotations.push({ type: 'untestable', description });
const b64 = (text) => Buffer.from(text).toString('base64');
const PNG_B64 = png(3, 3, [200, 30, 30]).toString('base64');
const PNG_URL = `data:image/png;base64,${PNG_B64}`;
const textURL = (text, type = 'text/plain') => `data:${type};base64,${b64(text)}`;

async function openHarness(page) {
  await page.goto('/tests/harness/io.html'); // a dev-only page (specs-grep allows this form)
  await expect(page.locator('#status')).toHaveText('ready');
  await page.waitForFunction(() => window.__io?.ready === true);
}

const canStoreBlob = (page) => page.evaluate(() => window.__io.raw.canStoreBlob());

/** Make a store (and its first-load hooks and `createIO`) and load it; resolves its state in short. */
const makeAndLoad = (page, options = {}) => page.evaluate(async (o) => {
  const s = window.__io.raw.make(o);
  const st = await s.load({ backups: window.__fl.backups, migrate: window.__fl.migrate });
  await s.idle();
  return { phase: st.phase, readOnly: st.readOnly ?? null, files: st.files };
}, options);

/** Preview and apply an import file in the page; resolves the fields a spec asserts on. */
const importInPage = (page, text, options) => page.evaluate(async ([t, o]) => {
  const p = await window.__io2.previewImport(t);
  if (p.status !== 'ok') return { preview: { status: p.status, reason: p.reason ?? null, cause: p.cause ?? null } };
  const r = await window.__io2.applyImport(p.plan, o);
  return { status: r.status, stage: r.stage ?? null, cause: r.cause ?? null, reason: r.reason ?? null, backupId: r.backupId ?? null };
}, [text, options]);

/** The export of the page's store: { status, name, text }. */
const exportInPage = (page, options) => page.evaluate(async (o) => {
  const r = await window.__io2.exportData(o);
  return { status: r.status, name: r.name ?? null, withoutFiles: r.withoutFiles ?? null, text: r.status === 'ok' ? await r.blob.text() : null };
}, options);

const storedList = async (page) => JSON.parse((await readLocal(page, ['hw.tasks']))['hw.tasks']);
const recordIds = (page) => page.evaluate(() => window.__io.raw.records());

/** Classic's import of `text` through its file input, its questions accepted; resolves when the stored list has `count` entries. */
async function classicImport(page, text, count) {
  const d = dialogs(page);
  await page.setInputFiles('#importFile', { name: 'todo-list.json', mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') });
  // the key may not exist yet when the poll starts: an absent list counts as none
  await expect.poll(async () => {
    const raw = (await readLocal(page, ['hw.tasks']))['hw.tasks'];
    return raw === undefined ? 0 : JSON.parse(raw).length;
  }, { timeout: 15000 }).toBe(count);
  await expect.poll(() => page.locator('#importFile').evaluate((i) => i.value)).toBe('');
  return d;
}

const withoutIconId = (task) => {
  const { iconId, ...rest } = task;
  return rest;
};

// ---------------------------------------------------------------------------------------------------------------------------------
test('classic export -> v2 import -> v2 export -> classic import: classic\'s second export equals its first, item by item, with the same file bytes', { tag: '@smoke' }, async ({ page }, testInfo) => {
  await openHarness(page);
  const blobs = await canStoreBlob(page);
  // a stored PNG icon, a stored text attachment, an inline attachment, an event and an unknown field. Where no Blob can be stored (WebKit) the files are inline.
  const list = [
    blobs
      ? { id: 't_rt_files', title: 'With files', due: '2026-12-20', description: 'icon and text', color: '#6d28d9', iconId: 'f_rticon01', attachments: [{ id: 'f_rtnote01', name: 'note.txt', type: 'text/plain' }], completed: false, createdAt: 1797066000000 }
      : { id: 't_rt_files', title: 'With files', due: '2026-12-20', description: 'icon and text', color: '#6d28d9', iconDataURL: PNG_URL, iconName: 'dot.png', iconType: 'image/png', attachments: [{ name: 'note.txt', type: 'text/plain', dataURL: textURL('note body') }], completed: false, createdAt: 1797066000000 },
    { id: 't_rt_inline', title: 'Inline attachment', due: '', description: '', color: '#10b981', attachments: [{ name: 'inline.txt', type: 'text/plain', dataURL: textURL('inline body') }], completed: false, createdAt: 1797066000001 },
    { id: 't_rt_event', title: 'An event', due: '2026-12-21', description: '', color: '#f59e0b', iconId: null, attachments: [], completed: false, createdAt: 1797066000002, kind: 'event', dueTime: '09:30', endTime: '10:30', location: 'Room 4', reminders: [{ minutes: 15 }] },
    { id: 't_rt_future', title: 'An unknown field', due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: true, createdAt: 1797066000003, futureField: { nested: [1, 'two', null] } },
  ];
  const files = blobs
    ? [{ id: 'f_rticon01', name: 'dot.png', type: 'image/png', base64: PNG_B64 }, { id: 'f_rtnote01', name: 'note.txt', type: 'text/plain', text: 'note body' }]
    : [];

  // classic's own export of that profile
  await noWebGL(page);
  await seed(page, { local: { ...KNOWN, 'hw.tasks': list }, files });
  await page.goto(CLASSIC_URL);
  await waitForApp(page);
  const first = await exportJson(page);
  expect(first.json.tasks.map((t) => t.id)).toEqual(['t_rt_files', 't_rt_inline', 't_rt_event', 't_rt_future']);
  expect(first.json.tasks[0].iconDataURL).toMatch(/^data:image\/png;base64,/);
  expect(first.json.tasks[0].attachments[0].dataURL).toMatch(/^data:text\/plain;base64,/);
  expect(first.json.tasks[1].attachments[0].dataURL).toMatch(/^data:text\/plain;base64,/);

  // the v2 code imports it into a reset profile (Replace) and exports it with its files
  await openHarness(page);
  await page.evaluate(() => window.__io.raw.reset());
  expect(await makeAndLoad(page)).toMatchObject({ phase: 'ready' });
  const before = await readLocal(page);
  const imported = await importInPage(page, first.text, { mode: 'replace' });
  if (!blobs) {
    untestable(testInfo, 'WebKit: no Blob can be stored in IndexedDB, so the preimport backup cannot be written and no v2 import can run (the hard gate); the import is asserted to stop at stage backup with nothing written, and the rest of the round trip (v2 export, classic import, second export) is not run');
    expect(imported).toMatchObject({ status: 'failed', stage: 'backup' });
    expect(await readLocal(page)).toEqual(before);
    expect((await recordIds(page)) ?? []).toEqual([]); // no f_ and no b_ record
    await page.evaluate(() => window.__s.close());
    return;
  }
  expect(imported).toMatchObject({ status: 'written' });
  const second = await exportInPage(page, { includeAttachments: true });
  expect(second.status).toBe('ok');
  expect(second.name).toMatch(/^todo-list-\d{4}-\d{2}-\d{2}\.json$/);
  const file = JSON.parse(second.text);
  expect(Object.keys(file)).toEqual(['format', 'version', 'app', 'exportedAt', 'tasks', 'tiles', 'defaults', 'themes', 'settings']);
  expect(file).toMatchObject({ format: 'master-procrastinator', version: 2 });
  expect(file.tasks).toHaveLength(4);
  await page.evaluate(() => window.__s.close());

  // classic imports the v2 file into a reset profile and exports again
  await page.evaluate(() => window.__io.raw.reset());
  await seed(page, { local: { ...KNOWN } });
  await page.goto(CLASSIC_URL);
  await waitForApp(page);
  await classicImport(page, second.text, 4);
  const third = await exportJson(page);
  // the record ids are new, and so is each iconId; everything else, the files' bytes included (they are in the data URLs), is equal
  expect(third.json.tasks.map(withoutIconId)).toEqual(first.json.tasks.map(withoutIconId));
  for (const [a, b] of [[first.json.tasks[0].iconDataURL, third.json.tasks[0].iconDataURL], [first.json.tasks[0].attachments[0].dataURL, third.json.tasks[0].attachments[0].dataURL], [first.json.tasks[1].attachments[0].dataURL, third.json.tasks[1].attachments[0].dataURL]]) {
    expect(bytesOfDataURL(b).equals(bytesOfDataURL(a))).toBe(true);
  }
  // three records, one per file, holding the first profile's bytes
  expect((await storedFiles(page)).map((f) => f.base64).sort()).toEqual([PNG_B64, b64('note body'), b64('inline body')].sort());
});

// ---------------------------------------------------------------------------------------------------------------------------------
test('"Include attachments" off: the file holds markers, and classic 1.1 and the v2 import both store none of them', { tag: '@smoke' }, async ({ page }, testInfo) => {
  // items that reference stored files; no record is needed, because with the attachments off nothing is read
  const list = [
    { id: 't_off_1', title: 'Icon and file', due: '', description: '', color: '#6d28d9', iconId: 'f_nofile01', attachments: [{ id: 'f_nofile02', name: 'plan.pdf', type: 'application/pdf' }, { id: 'f_nofile03', name: 'notes.txt', type: 'text/plain' }], completed: false, createdAt: 1797066000000 },
    { id: 't_off_2', title: 'Plain', due: '', description: '', color: '#10b981', iconId: null, attachments: [], completed: false, createdAt: 1797066000001 },
  ];
  await seed(page, { local: { ...KNOWN, ...sealedLocal(list) } });
  await openHarness(page);
  const blobs = await canStoreBlob(page);
  const loaded = await makeAndLoad(page);
  if (blobs) expect(loaded.phase).toBe('ready');
  else {
    untestable(testInfo, 'WebKit: no Blob can be stored in IndexedDB, so the pre2 put fails: the harness store loads read-only first-load, still showing the seeded list; the export runs on it, classic\'s import is checked as elsewhere, and the harness\'s own import is asserted to stop at stage backup with nothing written');
    expect(loaded).toMatchObject({ phase: 'read-only', readOnly: 'first-load' });
  }
  const exported = await exportInPage(page, { includeAttachments: false });
  expect(exported.status).toBe('ok');
  expect(exported.withoutFiles).toBe(false); // nothing was asked: with the attachments off no record is read
  const file = JSON.parse(exported.text);
  expect(file.tasks[0]).toMatchObject({ iconOmitted: true, attachments: [{ name: 'plan.pdf', type: 'application/pdf', omitted: true }, { name: 'notes.txt', type: 'text/plain', omitted: true }] });
  expect(file.tasks[0]).not.toHaveProperty('iconId');
  expect(file.tiles.icons).toEqual([]);
  expect(file.defaults.icon).toBeNull();
  await page.evaluate(() => window.__s.close());

  // classic 1.1 imports it into a reset profile, its questions answered, and stores no marker
  await page.evaluate(() => window.__io.raw.reset());
  await seed(page, { local: { ...KNOWN } });
  await noWebGL(page);
  await page.goto(CLASSIC_URL);
  await waitForApp(page);
  await classicImport(page, exported.text, 2);
  const byClassic = await storedList(page);
  expect(JSON.stringify(byClassic)).not.toMatch(/omitted/i);
  expect(byClassic.map((t) => t.id)).toEqual(['t_off_1', 't_off_2']);
  expect(byClassic[0].attachments ?? []).toEqual([]);

  // the v2 import of the same file into a reset profile stores none either
  await openHarness(page);
  await page.evaluate(() => window.__io.raw.reset());
  expect(await makeAndLoad(page)).toMatchObject({ phase: 'ready' });
  const before = await readLocal(page);
  const imported = await importInPage(page, exported.text, { mode: 'replace' });
  if (!blobs) {
    expect(imported).toMatchObject({ status: 'failed', stage: 'backup' });
    expect(await readLocal(page)).toEqual(before);
    expect((await recordIds(page)) ?? []).toEqual([]);
  } else {
    expect(imported.status).toBe('written');
    const byV2 = await storedList(page);
    expect(JSON.stringify(byV2)).not.toMatch(/omitted/i);
    expect(byV2.map((t) => t.id)).toEqual(['t_off_1', 't_off_2']);
    expect(byV2[0].iconId ?? null).toBeNull();
    expect(byV2[0].attachments).toEqual([]);
    expect(await page.evaluate(() => window.__io.raw.fileIds())).toEqual([]); // no reference was kept and no record put
  }
  await page.evaluate(() => window.__s.close());
});

// ---------------------------------------------------------------------------------------------------------------------------------
test('an exported backup imports with its files: the new records hold the first profile\'s bytes', { tag: '@smoke' }, async ({ page }) => {
  await openHarness(page);
  test.skip(!(await canStoreBlob(page)), 'WebKit: no Blob can be stored in IndexedDB, so no backup can be written there (engine limit; tests 1 and 2 run reduced)');
  const list = [
    { id: 't_bk_1', title: 'Two files', due: '', description: '', color: '#6d28d9', iconId: 'f_bkicon01', attachments: [{ id: 'f_bknote01', name: 'note.txt', type: 'text/plain' }], completed: false, createdAt: 1797066000000 },
    { id: 't_bk_2', title: 'None', due: '', description: '', color: '#10b981', iconId: null, attachments: [], completed: false, createdAt: 1797066000001 },
  ];
  await seed(page, { local: { ...KNOWN, ...sealedLocal(list) }, files: [{ id: 'f_bkicon01', name: 'dot.png', type: 'image/png', base64: PNG_B64 }, { id: 'f_bknote01', name: 'note.txt', type: 'text/plain', text: 'backup note body' }] });
  await openHarness(page);
  expect(await makeAndLoad(page)).toMatchObject({ phase: 'ready' }); // the load takes the pre2
  const pre2 = (await recordIds(page)).filter((id) => id.startsWith('b_pre2_'));
  expect(pre2).toHaveLength(1);
  const iconBytes = await page.evaluate(() => window.__io.raw.recordBytes('f_bkicon01'));
  const noteBytes = await page.evaluate(() => window.__io.raw.recordBytes('f_bknote01'));
  expect(iconBytes).toBe(PNG_B64);
  expect(noteBytes).toBe(b64('backup note body'));

  const exported = await page.evaluate(async (id) => {
    const r = await window.__io2.exportBackup(id);
    return { status: r.status, raw: r.raw, name: r.name, text: r.status === 'ok' ? await r.blob.text() : null };
  }, pre2[0]);
  expect(exported).toMatchObject({ status: 'ok', raw: false });
  expect(exported.name).toMatch(/^todo-backup-pre2-\d{4}-\d{2}-\d{2}\.json$/);
  expect(JSON.parse(exported.text)).toMatchObject({ format: 'master-procrastinator', version: 2 });
  await page.evaluate(() => window.__s.close());

  await page.evaluate(() => window.__io.raw.reset());
  expect(await makeAndLoad(page)).toMatchObject({ phase: 'ready' });
  expect(await page.evaluate(() => window.__io.raw.fileIds())).toEqual([]);
  expect(await importInPage(page, exported.text, { mode: 'replace' })).toMatchObject({ status: 'written' });
  const stored = await storedList(page);
  expect(stored.map((t) => t.id)).toEqual(['t_bk_1', 't_bk_2']);
  const newIcon = stored[0].iconId;
  const newNote = stored[0].attachments[0].id;
  expect(newIcon).toMatch(/^f_/);
  expect(newNote).toMatch(/^f_/);
  expect([newIcon, newNote]).not.toContain('f_bkicon01');
  expect(await page.evaluate((id) => window.__io.raw.recordBytes(id), newIcon)).toBe(iconBytes);
  expect(await page.evaluate((id) => window.__io.raw.recordBytes(id), newNote)).toBe(noteBytes);
  expect(stored[0].attachments[0]).toEqual({ id: newNote, name: 'note.txt', type: 'text/plain' });
  await page.evaluate(() => window.__s.close());
});

// ---------------------------------------------------------------------------------------------------------------------------------
test('storage.js on the real navigator.storage: estimate gives usage and quota, persisted gives a boolean', { tag: '@smoke' }, async ({ page }) => {
  await openHarness(page);
  const result = await page.evaluate(async () => {
    const info = window.__io.storage.createStorageInfo();
    return { estimate: await info.estimate(), persisted: await info.persisted(), deadline: window.__io.storage.STORAGE_DEADLINE_MS };
  });
  expect(result.deadline).toBe(5000);
  expect(result.estimate.status).toBe('ok');
  expect(result.estimate.usage).toBeGreaterThanOrEqual(0);
  expect(result.estimate.quota).toBeGreaterThan(0);
  expect(result.estimate.usage).toBeLessThanOrEqual(result.estimate.quota);
  expect(result.persisted.status).toBe('ok');
  expect(typeof result.persisted.persisted).toBe('boolean');
  // persist() is not called here: a real browser may prompt for it (the unit tests cover it with fakes)
});

// ---------------------------------------------------------------------------------------------------------------------------------
test('a restore beside classic: the list is back, classic shows it, its seal check passes (no question, no notice) and it writes nothing', { tag: '@smoke' }, async ({ page, context }) => {
  await openHarness(page);
  test.skip(!(await canStoreBlob(page)), 'WebKit: no Blob can be stored in IndexedDB, so the pre2 cannot be written and there is nothing to restore (engine limit; tests 1 and 2 run reduced)');
  const titles = ['Restore one', 'Restore two', 'Restore three', 'Restore four'];
  const list = titles.map((title, i) => ({ id: `t_rs_${i + 1}`, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1797066000000 + i }));
  await seed(page, { local: { ...KNOWN, ...sealedLocal(list) } });
  await openHarness(page);
  expect(await makeAndLoad(page)).toMatchObject({ phase: 'ready' });
  const pre2 = (await recordIds(page)).filter((id) => id.startsWith('b_pre2_'));
  expect(pre2).toHaveLength(1);

  // two items edited through the store; the restore counts them and writes the list back
  for (const [id, title] of [['t_rs_2', 'Edited two'], ['t_rs_4', 'Edited four']]) {
    expect(await page.evaluate(([i, t]) => window.__s.updateItem(i, { title: t }).then((r) => r.status), [id, title])).toBe('written');
  }
  expect((await storedList(page)).map((t) => t.title)).toEqual(['Restore one', 'Edited two', 'Restore three', 'Edited four']);
  const preview = await page.evaluate(async (id) => {
    const p = await window.__io2.previewRestore(id);
    return p.status === 'ok' ? { status: p.status, tasks: JSON.parse(JSON.stringify(p.preview.tasks)) } : { status: p.status, reason: p.reason ?? null };
  }, pre2[0]);
  expect(preview.status).toBe('ok');
  expect(preview.tasks).toMatchObject({ count: 4, changedSince: 2, comeBack: 0 });
  const restored = await page.evaluate(async (id) => {
    const p = await window.__io2.previewRestore(id);
    const r = await window.__io2.applyRestore(p.plan, {}); // every box off: the list alone
    return { status: r.status, groups: JSON.parse(JSON.stringify(r.groups ?? null)) };
  }, pre2[0]);
  expect(restored.status).toBe('written');
  expect((await storedList(page)).map((t) => t.title)).toEqual(titles);
  await page.evaluate(() => window.__s.close()); // its debounced shadow backup must not write while classic loads
  const before = await readLocal(page);

  const classic = await context.newPage();
  await noWebGL(classic);
  const notes = await watchVersionNotes(classic);
  await classic.goto(CLASSIC_URL);
  await waitForLoaded(classic);
  await expect(classic.locator('#todoList .todo-item .title')).toHaveText(titles);
  await expect(classic.locator('#notice')).toBeEmpty(); // no seal-broken notice
  await expect(classic.locator('#putBackDialog')).toHaveJSProperty('open', false); // no Put back question
  expect(notes).toEqual([]);
  expect(await readLocal(classic)).toEqual(before); // classic wrote no list, no seal, no marker and no lastLoadedVersion
});

// ---------------------------------------------------------------------------------------------------------------------------------
test('restoring a pre2 that holds inline data moves it to files: no data URL is left in hw.tasks, the records hold the bytes, classic reads the references', { tag: '@smoke' }, async ({ page, context }) => {
  // The brief's test 5 counts two changed items over a list with no inline data; the restore's own move of inline data (item 19 and 20) needs a backup that holds
  // some and a local list in which classic has already moved it (a local item whose inline data never moved is kept, not replaced), so it is its own test.
  await openHarness(page);
  test.skip(!(await canStoreBlob(page)), 'WebKit: no Blob can be stored in IndexedDB, so the pre2 cannot be written and there is nothing to restore (engine limit; tests 1 and 2 run reduced)');
  const list = [
    { id: 't_ri_1', title: 'Plain', due: '', description: '', color: '#10b981', iconId: null, attachments: [], completed: false, createdAt: 1797066000000 },
    {
      id: 't_ri_2', title: 'Inline icon and file', due: '', description: '', color: '#6d28d9', iconDataURL: PNG_URL, iconName: 'dot.png', iconType: 'image/png',
      attachments: [{ name: 'inline.txt', type: 'text/plain', dataURL: textURL('restore inline body') }], completed: false, createdAt: 1797066000001,
    },
  ];
  await seed(page, { local: { ...KNOWN, ...sealedLocal(list) } });
  await openHarness(page);
  expect(await makeAndLoad(page)).toMatchObject({ phase: 'ready' }); // the load takes the pre2, which holds the inline list
  const pre2 = (await recordIds(page)).filter((id) => id.startsWith('b_pre2_'));
  expect(pre2).toHaveLength(1);
  expect(await page.evaluate(() => window.__io.raw.fileIds())).toEqual([]);
  await page.evaluate(() => window.__s.close());

  // classic moves the inline data into files at its own load: the local list now holds references
  const mover = await context.newPage();
  await noWebGL(mover);
  await mover.goto(CLASSIC_URL);
  await waitForLoaded(mover);
  const moved = await storedList(mover);
  expect(JSON.stringify(moved)).not.toMatch(/dataURL/i);
  expect(moved[1].iconId).toMatch(/^f_/);
  await mover.close();

  // the restore of the pre2 puts its list back and moves its inline data again, under new ids
  await openHarness(page);
  expect(await makeAndLoad(page)).toMatchObject({ phase: 'ready' });
  const preview = await page.evaluate(async (id) => {
    const p = await window.__io2.previewRestore(id);
    return p.status === 'ok' ? { status: p.status, tasks: JSON.parse(JSON.stringify(p.preview.tasks)) } : { status: p.status, reason: p.reason ?? null };
  }, pre2[0]);
  expect(preview.status).toBe('ok');
  expect(preview.tasks).toMatchObject({ count: 2, changedSince: 1, comeBack: 0, inline: 1, inlineKept: 0 });
  const restored = await page.evaluate(async (id) => {
    const p = await window.__io2.previewRestore(id);
    const r = await window.__io2.applyRestore(p.plan, {});
    return { status: r.status, stage: r.stage ?? null };
  }, pre2[0]);
  expect(restored).toMatchObject({ status: 'written' });
  const stored = await storedList(page);
  expect(JSON.stringify(stored)).not.toMatch(/dataURL/i); // no inline data is left in the list
  for (const k of ['iconDataURL', 'iconName', 'iconType']) expect(stored[1]).not.toHaveProperty(k);
  expect(stored[1].iconId).toMatch(/^f_/);
  expect(stored[1].attachments).toEqual([{ id: expect.stringMatching(/^f_/), name: 'inline.txt', type: 'text/plain' }]);
  expect(await page.evaluate((id) => window.__io.raw.recordBytes(id), stored[1].iconId)).toBe(PNG_B64);
  expect(await page.evaluate((id) => window.__io.raw.recordBytes(id), stored[1].attachments[0].id)).toBe(b64('restore inline body'));
  await page.evaluate(() => window.__s.close());
  const before = await readLocal(page);

  const classic = await context.newPage();
  await noWebGL(classic);
  await classic.goto(CLASSIC_URL);
  await waitForLoaded(classic);
  await expect(classic.locator('#todoList .todo-item .title')).toHaveText(['Plain', 'Inline icon and file']);
  await expect(classic.locator('.attachment-pill[title="inline.txt"]')).toHaveCount(1); // found, not "(unavailable)"
  await expect(classic.locator('#notice')).toBeEmpty();
  expect(await readLocal(classic)).toEqual(before); // classic found nothing to move, to reseal or to ask
});
