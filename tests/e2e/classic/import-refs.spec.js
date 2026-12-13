// v1.1.3, item 4 (roadmap §4.4, §4.12, §4.13; B8's and B24's import half): what classic's import does with file references and with the
// questions it asks, and how it ends.
//
//   - A bare file id (no dataURL) is kept only if it is a file id (^f_[a-z0-9]+$) whose record exists; any other iconId is deleted from
//     the item (an absent key stays absent, null stays null). The markers iconOmitted and attachments[].omitted are never stored.
//   - Odd shapes are tolerated: a non-object entry is skipped, a non-array `attachments` counts as [].
//   - With file storage down, a file that holds file data is refused up front. Otherwise two questions come after the overwrite question
//     and the settle, before any put: the inline question (the stored list holds inline data) and the marker question (the file holds
//     markers and the stored list references files). The commit checks both again on its fresh list; a question that holds then and
//     wasn't asked is asked by `done`.
//   - An import that ends before it wrote hw.tasks (a failed put, a failed existence check, a refused or declined commit, Cancel at a
//     question, a failed hw.tasks write) changes nothing, in storage or on screen, and deletes the records it wrote.
//
// The fakes are in inline-support.js. Project choice: desktop, tablet and mobile run everything.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readFiles } from '../../helpers/seed.js';
import { sealOf } from '../../helpers/seal.js';
import { importPayload, storedFiles } from './files-support.js';
import { answerQuestion, expectQuestion, plainOriginPage, raw, storedTasks, task, waitForLoaded, writeKey, cardOf } from './store-support.js';
import { fileIds, pastTheDay, queuedIds, queueRaw } from './queue-support.js';
import { PNG_DATA, TXT, WORDS, bootWith, dialogsOf, fakeLog, heldCount, legacy, legacyOne, rawTasks, releaseHeld, setFake } from './inline-support.js';

// R1 plants one draw error (a page error) after the import's write; no other test of this file has one
guard({ allow: [
  { match: /R1: planted draw error/, kind: 'page error', reason: "R1: the test makes the page's draw throw once, after the import wrote hw.tasks" },
  { match: /R1: planted commit error/, kind: 'page error', reason: 'R1: the test makes the call of the import commit throw after the commit has run' },
] });

const FILE_ID = /^f_[a-z0-9]{8,}$/;
const asPayload = (obj) => ({ name: 'todo-list.json', mimeType: 'application/json', buffer: Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj), 'utf8') });
const titles = (page) => page.locator('#todoList .title');
const sealedWrite = (other, list) => {
  const text = raw(list);
  return other.evaluate(([r, s]) => { localStorage.setItem('hw.tasksSeal', s); localStorage.setItem('hw.tasks', r); }, [text, sealOf(text)]).then(() => text);
};

test.describe('file references (§4.12)', () => {
  const FILES = [
    { id: 'f_keepico1', name: 'kept.png', type: 'image/png', dataURL: PNG_DATA },
    { id: 'f_keepatt1', name: 'kept.txt', type: 'text/plain', text: 'kept' },
    { id: 'b_pre2_x', name: 'backup.bin', type: 'application/octet-stream', text: 'a backup record: never touched' },
    { id: 'f_odd_x', name: 'odd.txt', type: 'text/plain', text: 'a record whose id is not a file id' },
    { id: 'f_oldonly1', name: 'old.txt', type: 'text/plain', text: 'only the replaced list used it' },
  ];

  test('a bare file id whose record exists is kept; no record, a b_ id and a non-file id are dropped; null stays null and an absent key stays absent; an imported b_ reference is never deleted', async ({ page }) => {
    const old = [task('t_old', 'Old', { attachments: [{ id: 'f_oldonly1', name: 'old.txt', type: 'text/plain' }] })];
    await bootWith(page, old, { files: FILES, clock: true });
    const seen = dialogsOf(page, true);
    await page.setInputFiles('#importFile', asPayload({
      version: 1,
      tasks: [
        { id: 't_a', title: 'A', iconId: 'f_keepico1', attachments: [
          { id: 'f_keepatt1', name: 'kept.txt', type: 'text/plain', omitted: true },
          { id: 'f_norecord1', name: 'gone.txt', type: 'text/plain' },
          { id: 'b_pre2_x', name: 'backup.bin', type: 'x' },
          { id: 'f_odd_x', name: 'odd.txt', type: 'text/plain' },
          { id: '__proto__', name: 'p', type: 'x' },
          { id: 5, name: 'five', type: 'x' },
        ] },
        { id: 't_b', title: 'B', iconId: 'b_pre2_x' },
        { id: 't_c', title: 'C', iconId: 'f_norecord2' },
        { id: 't_d', title: 'D', iconId: 7 },
        { id: 't_e', title: 'E', iconId: null },
        { id: 't_f', title: 'F' },
        { id: 't_g', title: 'G', iconId: '' },
      ],
    }));
    await expect(titles(page)).toHaveText(['A', 'B', 'C', 'D', 'E', 'F', 'G']);
    // an attachment of the file carries `omitted: true` and the list it replaces references a file: the marker question follows the overwrite question
    expect(seen.map((d) => d.message)).toEqual([WORDS.overwrite, WORDS.importMarker]);
    const stored = await storedTasks(page);
    const by = Object.fromEntries(stored.map((t) => [t.id, t]));
    expect(by.t_a.iconId).toBe('f_keepico1');
    expect(by.t_a.attachments).toEqual([{ id: 'f_keepatt1', name: 'kept.txt', type: 'text/plain' }]); // `omitted` is not stored
    for (const id of ['t_b', 't_c', 't_d', 't_g']) expect(by[id]).not.toHaveProperty('iconId');
    expect(by.t_e.iconId).toBeNull();
    expect(by.t_f).not.toHaveProperty('iconId');

    // the old list's only file is queued (24 h), the dropped references are not, and a day later only the old file is gone
    expect(await queuedIds(page)).toEqual(['f_oldonly1']);
    await pastTheDay(page);
    await expect.poll(async () => (await fileIds(page)).sort()).toEqual(['b_pre2_x', 'f_keepatt1', 'f_keepico1', 'f_odd_x']);
    expect((await storedFiles(page)).find((f) => f.id === 'b_pre2_x').text).toBe('a backup record: never touched');
  });

  test('iconOmitted and attachments[].omitted are never stored, and entries with neither data nor id are dropped (a file exported without some files)', async ({ page }) => {
    await bootWith(page, [], { clock: false });
    const seen = dialogsOf(page, true);
    await page.setInputFiles('#importFile', importPayload('v1-export-markers.json'));
    await expect(titles(page)).toHaveText(['Icon left out', 'Only markers']);
    expect(seen).toEqual([]); // the stored list is empty: no overwrite question, and it references no files: no marker question
    const stored = await storedTasks(page);
    expect(JSON.stringify(stored)).not.toMatch(/omitted/i);
    expect(stored[0].attachments).toEqual([{ id: expect.stringMatching(FILE_ID), name: 'kept.txt', type: 'text/plain' }]);
    expect(stored[1].attachments).toEqual([]);
    expect(stored[1].iconId).toBeNull();
    expect(stored[0]).not.toHaveProperty('iconId');
    expect((await storedFiles(page)).map((f) => f.text)).toEqual(['kept by the export']);
  });

  test('an existence check that fails fails the import: the old list stays and none of its files is queued', async ({ page }) => {
    const old = [task('t_keep', 'Keep me', { attachments: [{ id: 'f_oldonly1', name: 'old.txt', type: 'text/plain' }] })];
    await bootWith(page, old, { files: FILES, config: {}, clock: true });
    const before = await rawTasks(page);
    const seen = dialogsOf(page, true);
    await setFake(page, { neverRead: true }); // a record read that never settles: its 5 s deadline rejects
    await page.setInputFiles('#importFile', asPayload({ tasks: [{ id: 't_x', title: 'X', iconId: 'f_keepico1' }] }));
    await expect.poll(() => fakeLog(page, 'neverTx')).toBeGreaterThan(0);
    await page.clock.fastForward(5100);
    await expect.poll(() => seen.length).toBe(2);
    expect(seen[0].message).toBe(WORDS.overwrite);
    expect(seen[1]).toEqual({ type: 'alert', message: 'Import failed: Reading a file timed out' });
    expect(await rawTasks(page)).toBe(before);
    await expect(titles(page)).toHaveText(['Keep me']);
    expect(await queueRaw(page)).toBeNull(); // a failed check is not "no record": the old list's files stay
  });

  test('a percent-encoded data URL with commas in it round-trips whole (the import used to cut it at the second comma)', async ({ page }) => {
    await bootWith(page, []);
    await page.setInputFiles('#importFile', asPayload({ tasks: [{ id: 't_p', title: 'Percent', attachments: [{ name: 'p.txt', type: 'text/plain', dataURL: 'data:text/plain;charset=utf-8,one,two%20three,%C3%A9' }] }] }));
    await expect(titles(page)).toHaveText(['Percent']);
    const files = await storedFiles(page);
    expect(files).toHaveLength(1);
    expect(files[0].text).toBe('one,two three,é');
  });
});

// R2 (OPD-1, OPS-3): the import stores a reference as {id, name, type} and nothing else, and a name or a type only as a string.
test.describe('what the import stores of a reference and of new entries (R2)', () => {
  const REF = { id: 'f_refkeep1', name: 'ref.txt', type: 'text/plain', text: 'the record' };
  const alertsOf = (seen) => seen.filter((d) => d.type === 'alert');

  test('a reference whose dataURL is a number or true, with omitted and an extra field, is stored as exactly {id, name, type}, and its item is editable after a reload', async ({ page }) => {
    await bootWith(page, [], { files: [REF] });
    const seen = dialogsOf(page, true);
    await page.setInputFiles('#importFile', asPayload({ tasks: [
      { id: 't_n1', title: 'Number', attachments: [{ id: 'f_refkeep1', name: 'ref.txt', type: 'text/plain', dataURL: 1, omitted: true, extra: 'x' }] },
      { id: 't_n2', title: 'True', attachments: [{ id: 'f_refkeep1', name: 'ref.txt', type: 'text/plain', dataURL: true, omitted: true, extra: { deep: 1 } }] },
    ] }));
    await expect(titles(page)).toHaveText(['Number', 'True']);
    const stored = await storedTasks(page);
    expect(stored.map((t) => t.attachments)).toEqual([[{ id: 'f_refkeep1', name: 'ref.txt', type: 'text/plain' }], [{ id: 'f_refkeep1', name: 'ref.txt', type: 'text/plain' }]]);
    expect(stored.map((t) => Object.keys(t.attachments[0]).sort())).toEqual([['id', 'name', 'type'], ['id', 'name', 'type']]);
    expect(await storedFiles(page)).toHaveLength(1); // the shared record is kept

    await page.reload();
    await waitForLoaded(page);
    await expect(page.locator('#notice [data-notice="inline"]')).toHaveCount(0); // not inline data: no notice, nothing read-only
    for (const title of ['Number', 'True']) {
      await cardOf(page, title).locator('.edit-btn').click();
      await expect(page.locator('#itemDialog')).toBeVisible();
      await page.locator('#cancelItemBtn').click();
      await expect(page.locator('#itemDialog')).toBeHidden();
    }
    expect(alertsOf(seen)).toEqual([]);
  });

  test('a name or a type that is an array, an object or a number is stored as "file", "icon" and the fallbacks, in the records and in the list', async ({ page }) => {
    await bootWith(page, [], { files: [REF] });
    await page.setInputFiles('#importFile', asPayload({ tasks: [
      { id: 't_o1', title: 'Odd icon', iconDataURL: PNG_DATA, iconName: ['x'], iconType: { a: 1 }, attachments: [
        { name: 7, type: ['t'], dataURL: TXT('hello') },
        { name: {}, type: 5, dataURL: PNG_DATA },
        { id: 'f_refkeep1', name: ['n'], type: { t: 1 } },
        { id: 'f_refkeep1', name: 42, type: 42 },
      ] },
    ] }));
    await expect(titles(page)).toHaveText(['Odd icon']);
    const [item] = await storedTasks(page);
    const [text, png, ref1, ref2] = item.attachments;
    expect(text).toEqual({ id: expect.stringMatching(FILE_ID), name: 'file', type: 'text/plain' }); // the blob's type
    expect(png).toEqual({ id: expect.stringMatching(FILE_ID), name: 'file', type: 'image/png' });
    expect(ref1).toEqual({ id: 'f_refkeep1', name: 'file', type: '' });
    expect(ref2).toEqual({ id: 'f_refkeep1', name: 'file', type: '' });
    const files = Object.fromEntries((await storedFiles(page)).map((f) => [f.id, f]));
    expect(files[item.iconId]).toMatchObject({ name: 'icon', type: 'image/png' });
    expect(files[text.id]).toMatchObject({ name: 'file', type: 'text/plain', text: 'hello' });
    expect(files[png.id]).toMatchObject({ name: 'file', type: 'image/png' });
    expect(Object.keys(files)).toHaveLength(4); // the icon, two new attachments and the kept record
    for (const key of ['iconName', 'iconType', 'iconDataURL']) expect(item).not.toHaveProperty(key);
  });
});

// R1 (IMP-1): the import's commit is its point of no return. It writes hw.tasks and then draws; a draw that throws used to skip the
// commit's `done` and land in the import's catch, which deleted every record the import had put, while hw.tasks pointed at them.
test.describe('a draw error after the import wrote (R1)', () => {
  test('the records that the written list references are kept, nothing is queued for them, and no "Import failed" alert shows', async ({ page }) => {
    await bootWith(page, [], { files: [{ id: 'f_ref1', name: 'ref.txt', type: 'text/plain', text: 'referenced' }], config: {} });
    const seen = dialogsOf(page, true);
    await page.evaluate(() => {
      // one draw error, as soon as the imported list is stored (the commit writes first and draws after)
      const original = window.render;
      window.__planted = 0;
      window.render = function () {
        if (!window.__planted && (localStorage.getItem('hw.tasks') || '').includes('R1 item')) {
          window.__planted = 1;
          throw new Error('R1: planted draw error');
        }
        return original.apply(this, arguments);
      };
    });
    await page.setInputFiles('#importFile', asPayload({ version: 1, tasks: [
      { id: 't_r1a', title: 'R1 item one', attachments: [{ id: 'f_ref1', name: 'ref.txt', type: 'text/plain' }] },
      { id: 't_r1b', title: 'R1 item two', attachments: [{ name: 'new.txt', type: 'text/plain', dataURL: TXT('new bytes') }] },
    ] }));
    await expect.poll(() => page.evaluate(() => window.__planted)).toBe(1);
    await expect(page.locator('body')).not.toHaveClass(/busy/);
    const stored = await storedTasks(page);
    expect(stored.map((t) => t.title)).toEqual(['R1 item one', 'R1 item two']);
    const newId = stored[1].attachments[0].id;
    expect(newId).toMatch(FILE_ID);
    expect((await storedFiles(page)).map((f) => f.id).sort()).toEqual(['f_ref1', newId].sort()); // the new record exists, and so does the reference's
    expect(await fakeLog(page, 'deletes')).toEqual([]); // nothing was deleted
    expect(await queueRaw(page)).toBeNull(); // nothing is queued
    expect(seen.filter((d) => d.type === 'alert')).toEqual([]); // no "Import failed"
    await page.evaluate(() => { window.render(); }); // the list can be drawn afterwards
    await expect(titles(page)).toHaveText(['R1 item one', 'R1 item two']);
  });
});

test.describe('an error that comes out of the commit call of the import (R1)', () => {
  test('after the commit has written, the catch of the import deletes nothing and shows nothing; the error is a page error and nothing more', async ({ page }) => {
    await bootWith(page, [], { config: {} });
    const seen = dialogsOf(page, true);
    await page.evaluate(() => {
      const original = window.tasksCommit;
      window.__thrown = 0;
      window.tasksCommit = function (spec) {
        const result = original.apply(this, arguments);
        if (spec && spec.name === 'import') { window.__thrown = 1; throw new Error('R1: planted commit error'); }
        return result;
      };
    });
    await page.setInputFiles('#importFile', asPayload({ tasks: [{ id: 't_r1c', title: 'R1 commit', attachments: [{ name: 'new.txt', type: 'text/plain', dataURL: TXT('kept bytes') }] }] }));
    await expect.poll(() => page.evaluate(() => window.__thrown)).toBe(1);
    await expect(titles(page)).toHaveText(['R1 commit']);
    const stored = await storedTasks(page);
    const newId = stored[0].attachments[0].id;
    expect((await storedFiles(page)).map((f) => f.id)).toEqual([newId]); // the record the written list references is kept
    expect(await fakeLog(page, 'deletes')).toEqual([]);
    expect(seen.filter((d) => d.type === 'alert')).toEqual([]); // no "Import failed"
  });
});

test.describe('odd shapes and the refusal while file storage is down', () => {
  test('a non-object entry is skipped, an attachments value that is not an array counts as [], non-object attachment entries are skipped; no alert', async ({ page }) => {
    await bootWith(page, [task('t_old', 'Old')]);
    const seen = dialogsOf(page, true);
    await page.setInputFiles('#importFile', asPayload({ tasks: [null, 5, 'x', [], { id: 't_o1', title: 'Odd one', attachments: 'nope' }, { id: 't_o2', title: 'Odd two', attachments: [null, 7, 'x', { name: 'neither' }] }] }));
    await expect(titles(page)).toHaveText(['Odd one', 'Odd two']);
    expect(seen.map((d) => d.type)).toEqual(['confirm']);
    const stored = await storedTasks(page);
    expect(stored.map((t) => t.attachments)).toEqual([[], []]);
  });

  test('with file storage down, a file that holds file data is refused up front (the files notice), nothing is written or put; a file with none imports', async ({ page }) => {
    const old = [task('t_old', 'Old')];
    await bootWith(page, old, { config: { openMode: 'fail' }, clock: true });
    const before = await rawTasks(page);
    const seen = dialogsOf(page, true);
    await page.setInputFiles('#importFile', asPayload({ tasks: [{ id: 't_f', title: 'With data', attachments: [{ name: 'a.txt', type: 'text/plain', dataURL: TXT('a') }] }] }));
    await expect.poll(() => seen.length).toBe(2);
    expect(seen[0].message).toBe(WORDS.overwrite);
    expect(seen[1].type).toBe('alert');
    expect(seen[1].message).toMatch(/^File storage isn't available right now/);
    await page.waitForTimeout(400);
    expect(seen).toHaveLength(2);
    expect(await rawTasks(page)).toBe(before);
    expect(await fakeLog(page, 'puts')).toEqual([]);
    // a bare reference counts as file data too
    seen.length = 0;
    await page.setInputFiles('#importFile', asPayload({ tasks: [{ id: 't_g', title: 'Reference', iconId: 'f_someone01' }] }));
    await expect.poll(() => seen.length).toBe(2);
    expect(seen[1].message).toMatch(/^File storage isn't available right now/);
    expect(await rawTasks(page)).toBe(before);
    // without file data it imports as usual
    seen.length = 0;
    await page.setInputFiles('#importFile', asPayload({ tasks: [{ id: 't_h', title: 'No files here' }] }));
    await expect(titles(page)).toHaveText(['No files here']);
    expect(seen.map((d) => d.type)).toEqual(['confirm']);
  });
});

test.describe('the marker question, and its re-check in the commit', () => {
  const FILES = [{ id: 'f_ref00001', name: 'ref.txt', type: 'text/plain', text: 'referenced by another tab' }];
  const withRef = () => [task('t_other', 'Another tab\'s task', { attachments: [{ id: 'f_ref00001', name: 'ref.txt', type: 'text/plain' }] })];

  test('the first check: the stored list references no file, another page adds a file reference while the overwrite question is open; the marker question comes before any put; Cancel changes nothing and writes no record', async ({ page, context }) => {
    let putsStarted = 0;
    await page.exposeFunction('__onPut', () => { putsStarted += 1; });
    await bootWith(page, [task('t_old', 'Old')], { files: FILES, config: {} });
    const other = await plainOriginPage(context);
    const written = raw(withRef());
    const questions = [];
    let putsAtMarker = null;
    page.on('dialog', async (dialog) => {
      questions.push(dialog.message());
      if (dialog.message() === WORDS.overwrite) {
        // the page is blocked by this dialog: another page writes meanwhile (a seal, then the list)
        await other.evaluate(([r, s]) => { localStorage.setItem('hw.tasksSeal', s); localStorage.setItem('hw.tasks', r); }, [written, sealOf(written)]);
        await dialog.accept();
      } else {
        putsAtMarker = putsStarted; // how many puts had started when the marker question appeared
        await dialog.dismiss();
      }
    });
    await page.setInputFiles('#importFile', importPayload('v1-export-markers.json'));
    await expect.poll(() => questions.length).toBe(2);
    expect(questions).toEqual([WORDS.overwrite, WORDS.importMarker]);
    expect(putsAtMarker).toBe(0); // the question came from the first check, after the settle: IDBObjectStore.prototype.put hadn't been called
    expect(await fakeLog(page, 'puts')).toEqual([]);
    await page.waitForTimeout(500);
    expect(await rawTasks(page)).toBe(written); // the other page's list, untouched
    expect(await fileIds(page)).toEqual(['f_ref00001']); // no record was written
  });

  test('the re-check: an import held at its put\'s complete while another page writes a sealed list that references a file: the marker question is asked once, from the commit; Cancel changes nothing and deletes the import\'s record', async ({ page, context }) => {
    await bootWith(page, [], { files: FILES, config: { holdComplete: true } }); // the stored list is empty: no overwrite question
    const seen = dialogsOf(page, false);
    await page.setInputFiles('#importFile', importPayload('v1-export-markers.json'));
    await expect.poll(() => heldCount(page)).toBe(1); // the put is made, its `complete` is held
    const other = await plainOriginPage(context);
    const written = await sealedWrite(other, withRef());
    await expect.poll(() => rawTasks(page)).toBe(written);
    await releaseHeld(page);
    await expect.poll(() => seen.length).toBe(1);
    expect(seen[0]).toEqual({ type: 'confirm', message: WORDS.importMarker });
    await expect.poll(() => fileIds(page)).toEqual(['f_ref00001']); // the import's record is deleted again
    expect(await rawTasks(page)).toBe(written);
    await page.waitForTimeout(400);
    expect(seen).toHaveLength(1);
  });

  test('the re-check with OK: the list is imported, no question repeats, and the other page\'s reference is queued', async ({ page, context }) => {
    await bootWith(page, [], { files: FILES, config: { holdComplete: true } });
    const seen = dialogsOf(page, true);
    await page.setInputFiles('#importFile', importPayload('v1-export-markers.json'));
    await expect.poll(() => heldCount(page)).toBe(1);
    const other = await plainOriginPage(context);
    const written = await sealedWrite(other, withRef());
    await expect.poll(() => rawTasks(page)).toBe(written);
    await releaseHeld(page);
    await expect(titles(page)).toHaveText(['Icon left out', 'Only markers']);
    expect(seen.map((d) => d.message)).toEqual([WORDS.importMarker]); // asked once
    expect(await queuedIds(page)).toEqual(['f_ref00001']); // the other page's reference, queued: the imported list doesn't use it
    expect((await fileIds(page)).sort()).toHaveLength(2); // the file of the other page, and the import's own record
    expect(JSON.stringify(await storedTasks(page))).not.toMatch(/omitted/i);
  });

  test('the re-check, inline variant: the other page writes an item that holds inline data, and the inline question is asked', async ({ page, context }) => {
    await bootWith(page, [], { config: { holdComplete: true } });
    const seen = dialogsOf(page, false);
    await page.setInputFiles('#importFile', asPayload({ tasks: [{ id: 't_n', title: 'Imported', attachments: [{ name: 'n.txt', type: 'text/plain', dataURL: TXT('n') }] }] }));
    await expect.poll(() => heldCount(page)).toBe(1);
    const other = await plainOriginPage(context);
    const written = await sealedWrite(other, [legacyOne('t_in', 'Inline now', 'inline')]);
    await expect.poll(() => rawTasks(page)).toBe(written);
    await releaseHeld(page);
    await expect.poll(() => seen.length).toBe(1);
    expect(seen[0]).toEqual({ type: 'confirm', message: WORDS.importInline });
    await expect.poll(() => fileIds(page)).toEqual([]); // Cancel: the import's record is deleted
    expect(await rawTasks(page)).toBe(written);
  });
});

test.describe('an import that fails changes nothing, in storage or on screen', () => {
  const OLD = () => [task('t_old1', 'Old one', { attachments: [{ id: 'f_oldfile1', name: 'o.txt', type: 'text/plain' }] }), task('t_old2', 'Old two')];
  const OLD_FILES = [{ id: 'f_oldfile1', name: 'o.txt', type: 'text/plain', text: 'old' }];
  const two = () => asPayload({ tasks: [
    { id: 't_n1', title: 'New one', attachments: [{ name: 'a.txt', type: 'text/plain', dataURL: TXT('first') }] },
    { id: 't_n2', title: 'New two', attachments: [{ name: 'b.txt', type: 'text/plain', dataURL: TXT('second') }] },
  ] });

  test('a quota error on the second put: the alert, hw.tasks and the list shown are unchanged, and the first record is deleted again', async ({ page }) => {
    await bootWith(page, OLD(), { files: OLD_FILES, config: { putFail: [2] } });
    const before = await rawTasks(page);
    const seen = dialogsOf(page, true);
    await page.setInputFiles('#importFile', two());
    await expect.poll(() => seen.length).toBe(2);
    expect(seen[1].type).toBe('alert');
    expect(seen[1].message).toMatch(/^Import failed: /);
    expect(await rawTasks(page)).toBe(before);
    await expect(titles(page)).toHaveText(['Old one', 'Old two']);
    await expect.poll(() => fileIds(page)).toEqual(['f_oldfile1']); // the set of records is what it was
    expect(await queueRaw(page)).toBeNull();
  });

  test('a later item that throws after an earlier put (bad base64): the same', async ({ page }) => {
    await bootWith(page, OLD(), { files: OLD_FILES });
    const before = await rawTasks(page);
    const seen = dialogsOf(page, true);
    await page.setInputFiles('#importFile', asPayload({ tasks: [
      { id: 't_n1', title: 'New one', attachments: [{ name: 'a.txt', type: 'text/plain', dataURL: TXT('first') }] },
      { id: 't_n2', title: 'New two', attachments: [{ name: 'b.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,@@@@' }] },
    ] }));
    await expect.poll(() => seen.length).toBe(2);
    expect(seen[1].message).toMatch(/^Import failed: /);
    expect(await rawTasks(page)).toBe(before);
    await expect(titles(page)).toHaveText(['Old one', 'Old two']);
    await expect.poll(() => fileIds(page)).toEqual(['f_oldfile1']);
  });

  test('a hw.tasks write that throws after every put succeeded: the storage-full alert shows over the old titles, nothing is imported, the records are deleted again', async ({ page }) => {
    await bootWith(page, OLD(), { files: OLD_FILES, config: {} });
    const before = await rawTasks(page);
    // what the alert's dialog sees on screen: the page is blocked while an alert is open, so the spy records the titles at the moment it is called
    await page.evaluate(() => {
      window.__alerts = [];
      window.alert = (message) => window.__alerts.push({ message, titles: [...document.querySelectorAll('#todoList .title')].map((e) => e.textContent) });
    });
    await setFake(page, { lsFail: ['hw.tasks'] });
    const seen = dialogsOf(page, true);
    await page.setInputFiles('#importFile', two());
    await expect.poll(() => page.evaluate(() => window.__alerts.length)).toBe(1);
    const [alert] = await page.evaluate(() => window.__alerts);
    expect(alert.message).toBe(WORDS.storageFull);
    expect(alert.titles).toEqual(['Old one', 'Old two']); // never the imported titles
    expect(seen.map((d) => d.message)).toEqual([WORDS.overwrite]);
    await setFake(page, { lsFail: null });
    expect(await rawTasks(page)).toBe(before);
    await expect(titles(page)).toHaveText(['Old one', 'Old two']);
    expect(await fakeLog(page, 'puts')).toHaveLength(2); // both puts succeeded
    await expect.poll(() => fileIds(page)).toEqual(['f_oldfile1']);
    expect(await queueRaw(page)).toBeNull();
    // and the tab still works: the next change saves
    await page.evaluate(() => document.querySelector('.todo-item .check').click());
    await expect.poll(async () => (await storedTasks(page)).filter((t) => t.completed).length).toBe(1);
  });

  test('Put back\'s write fails while an import waits: one storage-full alert, the import changes nothing and deletes its record, the busy state ends and nothing throws', async ({ page, context }) => {
    const L = [task('t_pb1', 'Alpha'), task('t_pb2', 'Beta')];
    await bootWith(page, L, { config: { holdComplete: true } });
    await page.evaluate(() => { window.__alerts = []; window.alert = (message) => window.__alerts.push(message); });
    const seen = dialogsOf(page, true);
    await page.setInputFiles('#importFile', asPayload({ tasks: [{ id: 't_imp', title: 'Imported', attachments: [{ name: 'i.txt', type: 'text/plain', dataURL: TXT('imported') }] }] }));
    await expect.poll(() => heldCount(page)).toBe(1); // the import's put is made, its `complete` held (well under the 6 s deadline)
    // an old tab writes a list with no seal update: the Put back question opens
    const oldTab = await plainOriginPage(context);
    await writeKey(oldTab, 'hw.tasks', raw([task('t_pb1', 'Alpha'), task('t_pb9', 'Only the old tab has this')]));
    await expectQuestion(page);
    await releaseHeld(page); // the import's commit queues behind the question
    await expect.poll(() => page.evaluate(() => storeQueue.length)).toBe(1);
    await expect(page.locator('body')).toHaveClass(/busy/);
    await setFake(page, { lsFail: ['hw.tasks'] });
    await answerQuestion(page, true); // Put back: its write fails
    await expect.poll(() => page.evaluate(() => window.__alerts.length)).toBe(1);
    expect(await page.evaluate(() => window.__alerts)).toEqual([WORDS.storageFull]);
    await expect(page.locator('body')).not.toHaveClass(/busy/);
    expect(await page.evaluate(() => storeQueue.length)).toBe(0);
    await expect.poll(() => fileIds(page)).toEqual([]); // the import's record is deleted: the set of f_ records is unchanged
    await expect(titles(page)).toHaveText(['Alpha', 'Beta']); // the list put back, as Put back drew it; the import changed nothing
    expect(seen.map((d) => d.message)).toEqual([WORDS.overwrite]); // and no second alert
    expect(await page.evaluate(() => window.__alerts.length)).toBe(1);
  });
});
