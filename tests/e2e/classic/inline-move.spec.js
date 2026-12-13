// v1.1.3, item 6 (B24, roadmap §4.4): the load's inline move. Legacy items hold their icon and attachments inline (iconDataURL,
// attachments[].dataURL); on every load classic moves them into IndexedDB, atomically per item: a failed put leaves the item's inline
// fields byte for byte and deletes the records already written for it, the first expiry (a put that never settles) ends the move for
// the load, one commit patches the items whose puts all succeeded (a compare-and-swap per entry), and a failed hw.tasks write changes
// nothing on screen. The causes are kept per load (state.inlineCauses) and named by the notice.
//
// The fakes are in inline-support.js: a quota error on chosen puts (with a switch that frees the disk across a reload), a real put that
// is aborted with a quota error, transactions that never settle, a transaction held open whose abort() throws, a hold on `complete`, and
// a failing localStorage write. bugs-b24.spec.js has the original B24 tests (which turned green in this version).
//
// Project choice: desktop, tablet and mobile run everything. No browser-specific behaviour is asserted.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readFiles } from '../../helpers/seed.js';
import { cardOf, noWebGL, seedSealed, storedTasks, task } from './store-support.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { memoryTasks, exportJson } from './files-support.js';
import { PNG_DATA, TXT, WORDS, bootWith, dialogsOf, fakeLog, fakes, heldCount, legacy, legacyOne, rawTasks, releaseHeld, releaseOpen, setFake, switchOff } from './inline-support.js';
import { waitForLoaded } from './ready.js';

// a move that fails only logs console.warn, which is no guard problem
guard();

const noticeRow = (page) => page.locator('#notice [data-notice="inline"]');
const FILE_ID = /^f_[a-z0-9]{8,}$/;
const fileIds = async (page) => (await readFiles(page)).map((f) => f.id);
const fileTexts = async (page) => (await readFiles(page)).map((f) => Buffer.from(f.base64, 'base64').toString('utf8')).sort();

test.describe('a quota error on one put', () => {
  const three = () => [legacyOne('t_m1', 'First', 'one'), legacyOne('t_m2', 'Second', 'two'), legacyOne('t_m3', 'Third', 'three')];

  test('the second of three items keeps its inline data byte for byte while the first and the third move; a reload with storage freed moves it too, and nothing is lost', async ({ page }) => {
    const list = three();
    await bootWith(page, list, { config: { putFail: [2] } });

    let stored = await storedTasks(page);
    expect(stored[0].attachments).toEqual([{ id: expect.stringMatching(FILE_ID), name: 't_m1.txt', type: 'text/plain' }]);
    expect(JSON.stringify(stored[1])).toBe(JSON.stringify(list[1])); // byte for byte, the dataURL included
    expect(stored[2].attachments).toEqual([{ id: expect.stringMatching(FILE_ID), name: 't_m3.txt', type: 'text/plain' }]);
    expect(await fileTexts(page)).toEqual(['one', 'three']);
    expect(await memoryTasks(page)).toEqual(stored); // the screen holds what is stored
    // the notice names the cause, and the item is read-only
    await expect(noticeRow(page).locator('p')).toHaveText(WORDS.notice(WORDS.FULL));
    expect(await page.evaluate(() => [...state.inlineCauses])).toEqual(['full']);

    // storage is freed: the next load moves the second item too
    await switchOff(page);
    await page.reload();
    await waitForLoaded(page);
    stored = await storedTasks(page);
    for (const t of stored) expect(t.attachments).toEqual([{ id: expect.stringMatching(FILE_ID), name: `${t.id}.txt`, type: 'text/plain' }]);
    expect(await fileTexts(page)).toEqual(['one', 'three', 'two']); // nothing lost, and no copy of anything
    await expect(noticeRow(page)).toHaveCount(0);
  });

  test('an item with two attachments whose second put fails keeps both inline and leaves no new record: the record of the first put is deleted again', async ({ page }) => {
    const list = [legacy('t_m4', 'Two files', { atts: [{ name: 'a.txt', text: 'aaa' }, { name: 'b.txt', text: 'bbb' }] }), task('t_m5', 'Plain')];
    await bootWith(page, list, { config: { putFail: [2] } });
    const stored = await storedTasks(page);
    expect(JSON.stringify(stored[0])).toBe(JSON.stringify(list[0]));
    await expect.poll(() => fileIds(page)).toEqual([]);
    const puts = await fakeLog(page, 'puts');
    expect(puts).toHaveLength(1); // the first put went through
    expect(await fakeLog(page, 'deletes')).toContain(puts[0]); // and its record was deleted by the clean-up
  });

  test('a decode failure (bad base64 in a legacy item): that item is read-only with the cause "unreadable", nothing is put for it, and the others move', async ({ page }) => {
    const bad = legacy('t_m6', 'Bad data', { atts: [{ name: 'fine.txt', text: 'fine' }, { name: 'bad.txt', dataURL: 'data:text/plain;base64,@@@@' }] });
    const list = [bad, legacyOne('t_m7', 'Good', 'good')];
    await bootWith(page, list, { config: {} });
    const stored = await storedTasks(page);
    expect(JSON.stringify(stored[0])).toBe(JSON.stringify(bad)); // unmoved, byte for byte (even the readable attachment: atomic per item)
    expect(stored[1].attachments).toEqual([{ id: expect.stringMatching(FILE_ID), name: 't_m7.txt', type: 'text/plain' }]);
    expect(await fileTexts(page)).toEqual(['good']);
    expect(await fakeLog(page, 'puts')).toHaveLength(1); // only the good item's file was put: nothing at all for the unreadable item
    await expect(noticeRow(page).locator('p')).toHaveText(WORDS.notice(WORDS.UNREADABLE));
    const seen = dialogsOf(page);
    await cardOf(page, 'Bad data').locator('.edit-btn').click();
    await expect.poll(() => seen.length).toBe(1);
    expect(seen[0]).toEqual({ type: 'alert', message: WORDS.readOnly(WORDS.UNREADABLE) });
    await expect(page.locator('#itemDialog')).toBeHidden();
  });

  test('a real quota error (a put that succeeds, then its transaction is aborted and tx.error is a QuotaExceededError): the cause is "full"', async ({ page }) => {
    const list = [legacyOne('t_m8', 'Aborted', 'x')];
    await bootWith(page, list, { config: { putAbortQuota: true } });
    expect(await rawTasks(page)).toBe(JSON.stringify(list)); // untouched
    await expect(noticeRow(page).locator('p')).toHaveText(WORDS.notice(WORDS.FULL));
    expect(await page.evaluate(() => [...state.inlineCauses])).toEqual(['full']);
    await expect.poll(() => fileIds(page)).toEqual([]);
  });
});

test.describe('puts that never settle (the move\'s deadline of 5 s, on a fake clock)', () => {
  test('the load finishes after the first deadline: the inline items stay byte for byte and read-only, the others are untouched, and another task\'s completion saves', async ({ page }) => {
    const list = [legacyOne('t_n1', 'Stuck one', 'one'), legacyOne('t_n2', 'Never tried', 'two'), task('t_n3', 'Other')];
    await bootWith(page, list, { config: { neverPut: true }, clock: true, wait: false });
    await expect(page.locator('body')).toHaveClass(/loading/); // the load waits for the move
    await expect.poll(() => fakeLog(page, 'neverTx')).toBe(1); // the first put started: its transaction never settles
    await page.clock.fastForward(5100);
    await waitForLoaded(page);
    expect(await rawTasks(page)).toBe(JSON.stringify(list)); // not even re-serialized
    // three stub transactions: the put's, the expired put's own clean-up delete, and the move's clean-up of the item's records; nothing
    // was tried for the second item (it would have made a fourth), not even later
    expect(await fakeLog(page, 'neverTx')).toBe(3);
    await page.clock.fastForward(10000);
    expect(await fakeLog(page, 'neverTx')).toBe(3);
    await expect(noticeRow(page).locator('p')).toHaveText(WORDS.notice(WORDS.UNAVAILABLE));
    expect(await page.evaluate(() => [...state.inlineCauses])).toEqual(['unavailable']);

    // the inline items are read-only; the other task's completion saves
    await cardOf(page, 'Other').locator('.check').click();
    await expect.poll(async () => (await storedTasks(page))[2].completed).toBe(true);
    const after = await storedTasks(page);
    expect(JSON.stringify(after[0])).toBe(JSON.stringify(list[0]));
    expect(JSON.stringify(after[1])).toBe(JSON.stringify(list[1]));
  });
});

test.describe('a put that completes inside its deadline, and one whose abort() throws', () => {
  test('after a put completed, the clock passes the deadline: the record is still stored and nothing deleted it', async ({ page }) => {
    const list = [legacyOne('t_c1', 'Moved', 'payload')];
    await bootWith(page, list, { config: {}, clock: true });
    const stored = await storedTasks(page);
    const id = stored[0].attachments[0].id;
    await page.clock.fastForward(20000);
    await page.clock.fastForward(20000);
    expect(await fakeLog(page, 'deletes')).toEqual([]); // the deadline's timer was cleared by the completed put
    expect(await fileIds(page)).toEqual([id]);
    expect(await fileTexts(page)).toEqual(['payload']);
  });

  for (const lateMs of [2000, 7000]) {
    test(`a put whose abort() throws InvalidStateError and that commits ${lateMs / 1000} s after its deadline: the handler doesn't throw and the late record is deleted`, async ({ page }) => {
      const list = [legacyOne('t_c2', 'Late commit', 'late')];
      await bootWith(page, list, { config: { holdOpen: 1 }, clock: true, wait: false });
      await expect.poll(() => fakeLog(page, 'puts')).toHaveLength(1); // the put is issued in the held-open transaction
      const [id] = await fakeLog(page, 'puts');
      await page.clock.fastForward(5100); // the deadline: abort() throws, the delete of the id is started, the put rejects with a TimeoutError
      await waitForLoaded(page);
      expect(await fakeLog(page, 'abortCalls')).toBe(1);
      expect(await rawTasks(page)).toBe(JSON.stringify(list)); // the item stays inline
      await page.clock.fastForward(lateMs); // time passes; the held transaction is still open (the record is not visible yet)
      await releaseOpen(page); // it commits now: the record is written late ...
      await expect.poll(() => fileIds(page), { timeout: 15000 }).toEqual([]); // ... and the clean-up delete, queued behind it, removes it
      expect(await fakeLog(page, 'deletes')).toContain(id);
      await expect(noticeRow(page).locator('p')).toHaveText(WORDS.notice(WORDS.UNAVAILABLE));
    });
  }
});

test.describe('the move\'s commit', () => {
  const items = () => [
    legacy('t_w1', 'Icon and file', { icon: { dataURL: PNG_DATA, name: 'dot.png', type: 'image/png' }, atts: [{ name: 'w1.txt', text: 'w1' }] }),
    legacy('t_w2', 'File only', { atts: [{ name: 'w2.txt', text: 'w2' }] }),
  ];

  test('a failed hw.tasks write: nothing changes on screen and in storage, no storage-full alert, the notice says "browser storage is full", the records are deleted again, and a reload with storage freed moves everything', async ({ page }) => {
    const list = items();
    const seen = [];
    page.on('dialog', async (d) => { seen.push(d.message()); await d.dismiss(); });
    await bootWith(page, list, { config: { lsFail: ['hw.tasks'] } });
    const raw = JSON.stringify(list);
    expect(await rawTasks(page)).toBe(raw); // storage: byte for byte
    expect(JSON.stringify(await memoryTasks(page))).toBe(raw); // the screen's list: every inline icon and attachment, byte for byte
    await expect(noticeRow(page).locator('p')).toHaveText(WORDS.notice(WORDS.FULL));
    await expect(page.locator('.todo-item')).toHaveCount(2);
    expect(seen).toEqual([]); // no storage-full alert
    await expect.poll(() => fileIds(page)).toEqual([]); // the set of records is what it was before the load
    expect((await fakeLog(page, 'puts')).length).toBe(3); // the puts did happen
    // Export holds every inline icon and attachment byte for byte
    const { json } = await exportJson(page);
    expect(json.tasks[0].iconDataURL).toBe(PNG_DATA);
    expect(json.tasks[0].attachments).toEqual(list[0].attachments);
    expect(json.tasks[1].attachments).toEqual(list[1].attachments);

    await switchOff(page);
    await page.reload();
    await waitForLoaded(page);
    const stored = await storedTasks(page);
    expect(stored[0].iconId).toMatch(FILE_ID);
    expect(stored[0]).not.toHaveProperty('iconDataURL');
    for (const t of stored) expect(t.attachments[0].id).toMatch(FILE_ID);
    expect(await fileTexts(page)).toContain('w1');
    expect((await readFiles(page)).length).toBe(3);
    await expect(noticeRow(page)).toHaveCount(0);
  });

  test('a write failure leaves the load usable: another task can be completed once storage works again (the list shown was the stored one)', async ({ page }) => {
    const list = [...items(), task('t_w3', 'Other')];
    await bootWith(page, list, { config: { lsFail: ['hw.tasks'] } });
    await expect(noticeRow(page)).toHaveCount(1);
    await setFake(page, { lsFail: null }); // storage has room again
    await cardOf(page, 'Other').locator('.check').click();
    await expect.poll(async () => (await storedTasks(page))[2].completed).toBe(true);
    const after = await storedTasks(page);
    expect(JSON.stringify(after[0])).toBe(JSON.stringify(list[0])); // the inline items were written back exactly as they were
    expect(JSON.stringify(after[1])).toBe(JSON.stringify(list[1]));
  });
});

test.describe('two tabs move the same legacy item (a compare-and-swap per entry)', () => {
  test('tab B has put its record but not committed when tab A moves the item and adds an attachment: nothing is lost, B logs no TimeoutError and deletes every record it wrote', async ({ page, context }) => {
    // one inline file only: the move's puts run one after another, so holding the first `complete` stops B before any later put
    const list = [legacyOne('t_x1', 'Shared item', 'inline bytes')];
    await seedSealed(page, list);
    // The clock is paused for both pages (the context's clock) from the first document, so B's deadline cannot fire while it is held.
    // Playwright's waitForFunction and locator clicks need requestAnimationFrame, which a paused clock holds back: this test polls and
    // clicks from the page (the way store-between-writes.spec.js does).
    const t0 = new Date('2026-12-06T12:00:00.000Z');
    await page.clock.install({ time: t0 });
    await page.clock.pauseAt(new Date(t0.getTime() + 1000));
    // B: its put transaction commits, but the delivery of its `complete` is held until the test releases it
    await fakes(page, { holdComplete: true });
    const logs = [];
    page.on('console', (m) => logs.push(m.text()));
    await page.goto(CLASSIC_URL);
    await expect.poll(() => heldCount(page)).toBe(1);
    const [bId] = await fakeLog(page, 'puts');

    // A: loads (moves and commits), then adds an attachment to the item and saves
    const a = await context.newPage();
    await noWebGL(a);
    await a.goto(CLASSIC_URL);
    await expect.poll(() => a.evaluate(() => state.loaded === true)).toBe(true);
    await expect.poll(async () => (await storedTasks(a))[0].attachments[0].id).toMatch(FILE_ID);
    const movedId = (await storedTasks(a))[0].attachments[0].id;
    const movedRaw = await rawTasks(a);
    await a.evaluate(() => document.querySelector('.todo-item .edit-btn').click());
    await expect.poll(() => a.evaluate(() => document.getElementById('itemDialog').open)).toBe(true);
    await a.setInputFiles('#filesInput', { name: 'extra.txt', mimeType: 'text/plain', buffer: Buffer.from('added in A') });
    await a.evaluate(() => document.getElementById('saveItemBtn').click());
    await expect.poll(() => a.evaluate(() => document.getElementById('itemDialog').open)).toBe(false);
    await expect.poll(async () => (await storedTasks(a))[0].attachments.length).toBe(2);
    expect(movedRaw).not.toBe(await rawTasks(a));
    const rawAfterA = await rawTasks(a);

    // release B: its compare-and-swap matches nothing, and it deletes its own record
    await releaseHeld(page);
    await expect.poll(() => fakeLog(page, 'deletes')).toContain(bId);
    await expect.poll(() => fileIds(a)).toHaveLength(2);
    expect(await rawTasks(a)).toBe(rawAfterA); // B's commit matched nothing and wrote nothing
    const after = await storedTasks(a);
    expect(after[0].attachments.map((x) => x.name)).toEqual(['t_x1.txt', 'extra.txt']);
    expect(after[0].attachments[0].id).toBe(movedId); // A's moved id is still the one stored
    expect(await fileIds(a)).toEqual(expect.arrayContaining([movedId, after[0].attachments[1].id]));
    expect(await fileIds(a)).not.toContain(bId); // every record B wrote was deleted
    expect(logs.filter((l) => /TimeoutError/.test(l))).toEqual([]);
    expect(await fileTexts(a)).toEqual(['added in A', 'inline bytes']);
    expect(await fakeLog(page, 'deletes')).toContain(bId);
  });
});

test.describe('what counts as inline data (R4, R5)', () => {
  // R4 (INL-2): inline data is an attachment with a dataURL and NO id (§4.4, the rule Export uses too). An entry with both is a stored
  // reference that happens to carry a dataURL: the move leaves it alone, its item stays editable, and the stored file isn't orphaned.
  test('an attachment with both an id and a dataURL is a stored reference: it is not moved, the item is editable, and the record keeps its own bytes', async ({ page }) => {
    const entry = { id: 'f_inl2a', name: 'both.txt', type: 'text/plain', dataURL: TXT('the dataURL') };
    const list = [task('t_r4', 'Both', { attachments: [entry] })];
    await bootWith(page, list, { config: {}, files: [{ id: 'f_inl2a', name: 'both.txt', type: 'text/plain', text: 'the stored bytes' }] });
    expect(await rawTasks(page)).toBe(JSON.stringify(list)); // untouched, byte for byte: nothing moved, nothing dropped
    expect(await fakeLog(page, 'puts')).toEqual([]);
    expect(await fileIds(page)).toEqual(['f_inl2a']); // no new record
    expect(await fileTexts(page)).toEqual(['the stored bytes']);
    await expect(noticeRow(page)).toHaveCount(0);
    const seen = dialogsOf(page);
    await cardOf(page, 'Both').locator('.edit-btn').click();
    await expect(page.locator('#itemDialog')).toBeVisible(); // editable: no read-only alert
    expect(seen).toEqual([]);
  });

  test('next to a real inline attachment, an entry with an id and a dataURL stays as it is while the inline one moves (the plan and the compare-and-swap use the same rule)', async ({ page }) => {
    // the reference comes first and carries the very bytes of the inline entry, so a compare-and-swap that matched by dataURL alone would take it
    const entry = { id: 'f_inl2b', name: 'both.txt', type: 'text/plain', dataURL: TXT('inline bytes') };
    const list = [task('t_r4b', 'Mixed', { attachments: [entry, { name: 'inline.txt', type: 'text/plain', dataURL: TXT('inline bytes') }] })];
    await bootWith(page, list, { config: {}, files: [{ id: 'f_inl2b', name: 'both.txt', type: 'text/plain', text: 'the stored bytes' }] });
    await expect.poll(async () => (await storedTasks(page))[0].attachments[1].id).toMatch(FILE_ID); // the inline entry moved
    const [stored] = await storedTasks(page);
    expect(stored.attachments[0]).toEqual(entry); // the reference is exactly as it was, its dataURL kept
    expect(stored.attachments[1]).toEqual({ id: expect.stringMatching(FILE_ID), name: 'inline.txt', type: 'text/plain' });
    expect(await fakeLog(page, 'puts')).toHaveLength(1); // one put: the inline entry's
    expect(await fileTexts(page)).toEqual(['inline bytes', 'the stored bytes']); // the stored record keeps its own bytes
    await expect(noticeRow(page)).toHaveCount(0);
  });

  // R5 (INL-3): classic finds a task by its first id everywhere (an edit, a completion, a delete), and the move follows that rule. A
  // list with two items of one id comes only from a hand edit or an odd import file, and nothing is lost. Pinned as it is, not a §10 bug.
  test('two legacy items with one id: the first moves, the second keeps its inline data and stays read-only, one record exists, and a reload gives the same (INL-3, pinned)', async ({ page }) => {
    const list = [legacyOne('t_dup', 'First', 'one'), legacyOne('t_dup', 'Second', 'two')];
    await bootWith(page, list, { config: {} });
    await expect.poll(() => fileIds(page)).toHaveLength(1); // the record the second item's move wrote was deleted again: its compare-and-swap found the first item
    const stored = await storedTasks(page);
    expect(stored[0].attachments).toEqual([{ id: expect.stringMatching(FILE_ID), name: 't_dup.txt', type: 'text/plain' }]);
    expect(JSON.stringify(stored[1])).toBe(JSON.stringify(list[1])); // byte for byte, the dataURL included
    expect(await fileTexts(page)).toEqual(['one']);
    await expect(noticeRow(page)).toHaveCount(1); // the second item is still inline, so the notice stays on every load
    const seen = dialogsOf(page);
    await cardOf(page, 'Second').locator('.edit-btn').click();
    await expect.poll(() => seen.length).toBe(1);
    expect(seen[0].type).toBe('alert'); // read-only
    await expect(page.locator('#itemDialog')).toBeHidden();

    const raw = await rawTasks(page);
    await page.reload();
    await waitForLoaded(page);
    expect(await rawTasks(page)).toBe(raw);
    await expect.poll(() => fileIds(page)).toHaveLength(1);
    await expect(noticeRow(page)).toHaveCount(1);
  });
});
