// v1.1.3 (B8, brief items 1, 2 and 3): the deferred deletion of files. An action that stops using a file queues it in
// `mp.pendingDeletes` ([{id, notBefore}], notBefore = now + 24 h, roadmap 4.8, frozen), and classic's processor deletes the due
// entries on load and in its 20-minute tick, if nothing uses the file. The pins of the actions themselves are in files-attach,
// tasks-persistence, store-two-tabs and bugs-b08; this spec is the processor's rules, the later-entry rule across two pages, the
// settle, what Put back queues, a failed append, and the deadlines of the file transactions.
//
// Time: the tests that let a day pass install a fake clock before the first navigation (time still flows) and use queue-support.js.
// A test that checks that nothing was deleted, or that the queue was kept, first awaits `processDueDeletes()` in the page
// (`processNow`), so it reads the state after the processing and not before it.
// Not here (other parts of v1.1.3): an imported `b_...` reference (import's rules), the move's puts and its deadlines.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { sealOf } from '../../helpers/seal.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { answerDialogs } from './tasks-support.js';
import { afterFirstDelete, DAY, fileIds, PROTECTED_KEY, pastTheDay, processNow, queueOf, queueRaw, queuedIds, QUEUE_KEY, recordDeletes, writeQueue } from './queue-support.js';
import { PNG_1X1, answerQuestion, cardOf, expectQuestion, openClassic, openLive1, plainOriginPage, seedSealed, storedRaw, storedTasks, task, waitForLoaded, writeKey } from './store-support.js';

guard(); // every page is in the test's context

const rec = (id, text = 'x', extra = {}) => ({ id, name: id + '.txt', type: 'text/plain', text, ...extra });
const att = (id) => ({ id, name: id + '.txt', type: 'text/plain' });
/** Seed a known user with a sealed list, the files and extra keys, and open classic. */
async function boot(page, list, { files = [], local = {} } = {}) {
  await seedSealed(page, list, { files, local });
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
}
const pastEntry = (id, ago = 1000) => ({ id, notBefore: Date.now() - ago });

test.describe('a freed file survives 24 hours and is deleted after', () => {
  test('a file freed by a delete is still there at 23:59:00, and gone once the boundary is past (two clock steps)', async ({ page }) => {
    await page.clock.install(); // time still flows; the test jumps ahead
    await boot(page, [task('t_qp1', 'Has a file', { attachments: [att('f_qp1a')] })], { files: [rec('f_qp1a')] });
    answerDialogs(page, true);
    await page.locator('.todo-item .delete-btn').click();
    await expect.poll(() => queuedIds(page)).toEqual(['f_qp1a']);
    const [entry] = await queueOf(page);
    expect(entry.notBefore - (await page.evaluate(() => Date.now()))).toBeGreaterThan(DAY - 60_000);

    await page.clock.fastForward('23:59:00');
    await processNow(page);
    expect(await fileIds(page)).toEqual(['f_qp1a']); // a minute short of the day: the record is there, and so is the entry
    expect(await queueOf(page)).toEqual([entry]);

    await page.clock.fastForward('00:02:00'); // past the boundary
    await processNow(page);
    expect(await fileIds(page)).toEqual([]);
    expect(await queueOf(page)).toEqual([]); // the processed entry was removed, and nothing else written
  });

  test('a malformed queue plus a task delete gives a valid queue (only the new entry) and a completed delete', async ({ page }) => {
    await page.clock.install();
    const warnings = [];
    page.on('console', (m) => { if (m.type() === 'warning') warnings.push(m.text()); });
    await boot(page, [task('t_qp2', 'Has a file', { attachments: [att('f_qp2a')] })], { files: [rec('f_qp2a')], local: { [QUEUE_KEY]: '{not json' } });
    const dialogs = answerDialogs(page, true);
    await page.locator('.todo-item .delete-btn').click();
    await expect.poll(() => storedTasks(page)).toEqual([]); // the delete completed
    expect(await queuedIds(page)).toEqual(['f_qp2a']); // and the queue is a valid array of only the new entry
    expect(dialogs.map((d) => d.message)).toEqual(['Delete this task?']); // no alert: it never blocks an action
    expect(warnings.some((w) => w.includes('mp.pendingDeletes'))).toBe(true); // logged
    await pastTheDay(page);
    expect(await fileIds(page)).toEqual([]);
  });
});

test.describe('the later-entry rule (§4.8, frozen): a due entry deletes nothing while another entry for the id is still in the future', () => {
  test('delete, save as new from a second page, delete again 20 hours later: the record goes only when the second entry is due', async ({ page, context }) => {
    await context.clock.install(); // one clock for both pages
    await boot(page, [task('t_le1', 'Keeps a file', { attachments: [att('f_le1')] })], { files: [rec('f_le1')] });
    const b = await openClassic(context);
    // B opens the edit dialog and types: it holds its copy of the task and adopts nothing
    await cardOf(b, 'Keeps a file').locator('.edit-btn').click();
    await expect(b.locator('#itemDialog')).toBeVisible();
    await b.fill('#titleInput', 'Revived');
    // A deletes the task: the file is queued
    answerDialogs(page, true);
    await cardOf(page, 'Keeps a file').locator('.delete-btn').click();
    await expect.poll(() => queuedIds(page)).toEqual(['f_le1']);
    const [first] = await queueOf(page);
    // B saves it as a new task (the task is gone elsewhere): the new task references the file again
    answerDialogs(b, true);
    await b.locator('#saveItemBtn').click();
    await expect(b.locator('#itemDialog')).toBeHidden();
    await expect.poll(async () => (await storedTasks(b)).map((t) => t.title)).toEqual(['Revived']);

    await context.clock.fastForward('20:00:00');
    await cardOf(b, 'Revived').locator('.delete-btn').click(); // deleted again: a second entry, 20 hours later
    await expect.poll(() => queuedIds(b)).toEqual(['f_le1', 'f_le1']);
    const [, second] = await queueOf(b);
    expect(second.notBefore).toBeGreaterThan(first.notBefore + 19 * 60 * 60 * 1000);

    await context.clock.fastForward('04:00:05'); // past the first entry's due time, short of the second's
    await processNow(b);
    expect(await fileIds(b)).toEqual(['f_le1']); // the record survives
    expect(await queueOf(b)).toEqual([second]); // the due entry is dropped all the same; the later one decides

    await context.clock.fastForward('20:00:05');
    await processNow(b);
    expect(await fileIds(b)).toEqual([]);
    expect(await queueOf(b)).toEqual([]);
  });
});

test.describe('the processor\'s rules', () => {
  test('mp.protectedFiles protects a due entry: the record stays and the entry is dropped; unprotected, the next due entry deletes it', async ({ page }) => {
    await boot(page, [task('t_pr1', 'Alpha')], { files: [rec('f_prot1'), rec('f_free1')], local: { [PROTECTED_KEY]: JSON.stringify(['f_prot1', 'f_other']) } });
    await writeQueue(page, [pastEntry('f_prot1'), pastEntry('f_free1')]);
    await processNow(page);
    expect(await fileIds(page)).toEqual(['f_prot1']); // f_free1 was deleted, f_prot1 is protected
    expect(await queueOf(page)).toEqual([]);

    await page.evaluate((key) => localStorage.setItem(key, '[]'), PROTECTED_KEY); // no longer protected
    await writeQueue(page, [pastEntry('f_prot1')]);
    await processNow(page);
    expect(await fileIds(page)).toEqual([]);
  });

  test('the load processes the due entries by itself (no explicit run), and so does the 20-minute tick', async ({ page }) => {
    await page.clock.install();
    await seedSealed(page, [task('t_pr0', 'Alpha')], {
      files: [rec('f_load1'), rec('f_tick1')],
      local: { [QUEUE_KEY]: JSON.stringify([{ id: 'f_load1', notBefore: Date.now() - 1000 }]) }, // due before the load
    });
    await page.goto(CLASSIC_URL);
    await waitForLoaded(page);
    await expect.poll(() => fileIds(page)).toEqual(['f_tick1']); // the load's own run deleted f_load1
    expect(await queueOf(page)).toEqual([]);

    await writeQueue(page, [pastEntry('f_tick1')]); // due after the load: only the tick can pick it up
    await page.clock.fastForward('20:30');
    await expect.poll(() => fileIds(page)).toEqual([]);
    expect(await queueOf(page)).toEqual([]);
  });

  test('a file that hw.tasks still references is not deleted, and its entry is dropped', async ({ page }) => {
    await boot(page, [task('t_pr2', 'Uses it', { iconId: 'f_ref1', attachments: [att('f_ref2')] })], { files: [{ id: 'f_ref1', name: 'icon.png', type: 'image/png', base64: PNG_1X1 }, rec('f_ref2'), rec('f_gone1')] }); // the icon is a real image: a text file as an icon is B21's
    await writeQueue(page, [pastEntry('f_ref1'), pastEntry('f_ref2'), pastEntry('f_gone1')]);
    await processNow(page);
    expect(await fileIds(page)).toEqual(['f_ref1', 'f_ref2']);
    expect(await queueOf(page)).toEqual([]);
  });

  test('an entry that is not due yet stays untouched, and a load or a tick with nothing due writes nothing at all', async ({ page, context }) => {
    const writes = [];
    await context.exposeBinding('__queueSpy', (_source, op, key) => { writes.push(`${op} ${key}`); });
    await context.addInitScript(() => {
      for (const name of ['setItem', 'removeItem', 'clear']) {
        const original = Storage.prototype[name];
        Storage.prototype[name] = function (...args) {
          try { window.__queueSpy(name, name === 'clear' ? '' : String(args[0])); } catch (e) { /* the page must not notice the spy */ }
          return original.apply(this, args);
        };
      }
    });
    await page.clock.install();
    const future = [{ id: 'f_nd1', notBefore: Date.now() + DAY }];
    await seedSealed(page, [task('t_pr3', 'Alpha')], { files: [rec('f_nd1')], local: { [QUEUE_KEY]: JSON.stringify(future) } });
    writes.length = 0; // the seed's own writes
    await page.goto(CLASSIC_URL);
    await waitForLoaded(page);
    await processNow(page);
    expect(writes, 'the load').toEqual([]);
    await page.clock.fastForward('20:30');
    await processNow(page);
    expect(writes, 'the 20-minute tick').toEqual([]);
    expect(await queueOf(page)).toEqual(future);
    expect(await fileIds(page)).toEqual(['f_nd1']);

    // no queue at all, and an empty string: also nothing written
    for (const raw of [null, '']) {
      await page.evaluate(([key, v]) => (v === null ? localStorage.removeItem(key) : localStorage.setItem(key, v)), [QUEUE_KEY, raw]);
      writes.length = 0;
      await page.clock.fastForward('20:30');
      await processNow(page);
      expect(writes, `a tick with the queue ${raw === null ? 'absent' : 'empty'}`).toEqual([]);
    }
  });

  test('entries that are not well-formed, or whose id is not a file id, are dropped without a delete, and their records stay', async ({ page }) => {
    await boot(page, [task('t_pr4', 'Alpha')], { files: [rec('b_pre2_x'), rec('f_UPPER'), rec('f_two_parts'), rec('f_str1'), rec('f_ok1')] });
    await writeQueue(page, [
      pastEntry('b_pre2_x'), pastEntry('f_UPPER'), pastEntry('f_two_parts'), { id: 'f_str1', notBefore: String(Date.now() - 1000) },
      null, 7, 'f_ok1', { notBefore: 1 }, { id: 'f_ok1' }, pastEntry('f_ok1'),
    ]);
    await processNow(page);
    expect(await fileIds(page)).toEqual(['b_pre2_x', 'f_UPPER', 'f_str1', 'f_two_parts']); // only the well-formed file id was deleted
    expect(await queueOf(page)).toEqual([]); // all processed or dropped
  });

  test('an entry for a backup record (b_pre2_...) can never delete it, however often it is queued', async ({ page }) => {
    await boot(page, [task('t_pr5', 'Alpha')], { files: [rec('b_pre2_1700000000000', '{}', { type: 'application/json' })] });
    const calls = await recordDeletes(page);
    await writeQueue(page, [pastEntry('b_pre2_1700000000000'), pastEntry('b_pre2_1700000000000', 5000)]);
    await processNow(page);
    expect(await fileIds(page)).toEqual(['b_pre2_1700000000000']);
    expect(await calls()).toEqual([]);
    expect(await queueOf(page)).toEqual([]);
  });

  for (const [name, protectedRaw] of [['does not parse', '{not json'], ['is empty', ''], ['is an object', '{"f_a":1}'], ['is a string', '"f_a"']]) {
    test(`an mp.protectedFiles that ${name}: nothing is deleted and the queue is kept as it is`, async ({ page }) => {
      await boot(page, [task('t_pr6', 'Alpha')], { files: [rec('f_pp1')], local: { [PROTECTED_KEY]: protectedRaw } });
      const calls = await recordDeletes(page);
      const queue = JSON.stringify([pastEntry('f_pp1')]);
      await writeQueue(page, queue);
      await processNow(page);
      expect(await fileIds(page)).toEqual(['f_pp1']);
      expect(await calls()).toEqual([]);
      expect(await queueRaw(page)).toBe(queue); // byte for byte
    });
  }

  test('an unreadable hw.tasks: nothing is deleted and the queue is kept', async ({ page }) => {
    await boot(page, [], { files: [rec('f_un1')] });
    // a tab that loads unreadable data (the load refuses mutations and the processor stands down)
    await page.evaluate(() => localStorage.setItem('hw.tasks', '{broken'));
    const queue = JSON.stringify([pastEntry('f_un1')]);
    await writeQueue(page, queue);
    await page.reload();
    await waitForLoaded(page);
    await processNow(page);
    expect(await fileIds(page)).toEqual(['f_un1']);
    expect(await queueRaw(page)).toBe(queue);
    expect(await storedRaw(page)).toBe('{broken');
  });

  test('while this tab asks the Put back question nothing is deleted; after the answer the next run does the delete', async ({ page, context }) => {
    await boot(page, [task('t_pr7', 'Alpha')], { files: [rec('f_pb1')] });
    const oldTab = await plainOriginPage(context);
    await writeKey(oldTab, 'hw.tasks', JSON.stringify([task('t_pr7', 'Alpha'), task('t_pr7b', 'Only the old tab has this')])); // no seal update
    await expectQuestion(page);
    await writeQueue(page, [pastEntry('f_pb1')]);
    await processNow(page);
    expect(await fileIds(page)).toEqual(['f_pb1']); // the question is open: the list can't be trusted yet
    expect(await queuedIds(page)).toEqual(['f_pb1']);
    await answerQuestion(page, false); // keep the other tab's list
    // Changes on purpose in v1.1.4 (B33): Keep reseals the old tab's list, so it writes the marker first, and v1.1.3's R6 then holds the
    // run for 24 hours (a 1.1 tab may still put back a list that references the file); it used to delete at once. The marker made 25
    // hours old lets the next run delete.
    await processNow(page);
    expect(await fileIds(page)).toEqual(['f_pb1']);
    expect(await queuedIds(page)).toEqual(['f_pb1']);
    await writeKey(page, 'hw.tasksSealBroken', String(Date.now() - 25 * 3600_000));
    await expect.poll(async () => { await processNow(page); return fileIds(page); }).toEqual([]);
    expect(await queueOf(page)).toEqual([]);
  });

  test('a stored list whose seal does not match stops the run, in a tab that has not heard of the write (no question is open)', async ({ page, context }) => {
    await seedSealed(page, [task('t_sb1', 'Alpha')], { files: [rec('f_sb1')] }); // `page` only seeds; the tab under test is stale on purpose
    const a = await openClassic(context, { stale: true }); // its `storage` events are stopped: it never asks, and never decides anything
    const oldTab = await plainOriginPage(context);
    const oldList = JSON.stringify([task('t_sb1', 'Alpha'), task('t_sb1b', 'Only the old tab has this')]); // no seal update, and no reference to f_sb1
    await writeKey(oldTab, 'hw.tasks', oldList);
    await a.waitForFunction((v) => localStorage.getItem('hw.tasks') === v, oldList);
    const queue = JSON.stringify([pastEntry('f_sb1')]);
    await writeQueue(a, queue);
    await processNow(a);
    expect(await fileIds(a)).toEqual(['f_sb1']); // the list is not one this tab can trust: nothing is deleted
    expect(await queueRaw(a)).toBe(queue);
    expect(await storedRaw(a)).toBe(oldList);
  });

  test('while the question is open the run stands down even when the seal matches again (a third tab resealed the old tab\'s string)', async ({ page, context }) => {
    await boot(page, [task('t_q1', 'Alpha')], { files: [rec('f_q1')] });
    const oldTab = await plainOriginPage(context);
    await writeKey(oldTab, 'hw.tasks', JSON.stringify([task('t_q1', 'Alpha'), task('t_q1b', 'Only the old tab has this')]));
    await expectQuestion(page);
    await openClassic(context); // a third tab: its load reseals the old tab's string and writes hw.tasksSealBroken (that is no answer)
    await expect.poll(async () => (await storedRaw(page, 'hw.tasksSeal')) === sealOf(await storedRaw(page))).toBe(true); // the old tab's string is sealed again
    await expectQuestion(page); // still asked
    const queue = JSON.stringify([pastEntry('f_q1')]); // written after the third tab's own load run
    await writeQueue(page, queue);
    await processNow(page);
    expect(await fileIds(page)).toEqual(['f_q1']);
    expect(await queueRaw(page)).toBe(queue);
    await answerQuestion(page, false); // Keep the other tab's list
    // Changes on purpose in v1.1.3 (R6): the third tab's load wrote hw.tasksSealBroken, so the run keeps waiting for 24 hours after the
    // answer too; it used to delete at once. The marker made 25 hours old lets the next run delete.
    await processNow(page);
    expect(await fileIds(page)).toEqual(['f_q1']);
    expect(await queueRaw(page)).toBe(queue);
    await writeKey(page, 'hw.tasksSealBroken', String(Date.now() - 25 * 3600_000));
    await expect.poll(async () => { await processNow(page); return fileIds(page); }).toEqual([]);
  });

  test('a delete that never settles is aborted after 5 s: the run stops, the entry is kept and a warning is logged', async ({ page }) => {
    await page.clock.install();
    const warnings = [];
    page.on('console', (m) => { if (m.type() === 'warning') warnings.push(m.text()); });
    await boot(page, [task('t_pr8', 'Alpha')], { files: [rec('f_hang1'), rec('f_hang2')] });
    // the page never hears the delete transaction's `complete` (the transaction itself commits)
    await page.evaluate(() => {
      const transaction = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (...args) {
        const tx = transaction.apply(this, args);
        if (args[1] === 'readwrite') Object.defineProperty(tx, 'oncomplete', { configurable: true, get: () => null, set() {} });
        return tx;
      };
    });
    const calls = await recordDeletes(page);
    const queue = [pastEntry('f_hang1'), pastEntry('f_hang2')];
    await writeQueue(page, queue);
    const run = page.evaluate(() => processDueDeletes());
    await expect.poll(async () => (await calls()).length).toBe(1);
    await page.clock.runFor(5100);
    await run; // it resolves: it never rejects
    expect(await calls()).toEqual([{ id: 'f_hang1', abortOnDeadline: true }]); // the second entry was not tried
    expect(await queueOf(page)).toEqual(queue); // nothing was removed: both entries are kept for the next run
    expect(warnings.some((w) => w.includes('f_hang1') && w.includes('stays queued'))).toBe(true);
  });

  // v1.1.3, R6: after a broken seal (a classic 1.0 tab's write: a 1.1 load wrote hw.tasksSealBroken and resealed) another 1.1 tab may
  // still put back a list that references a file which the 1.0 list dropped, so the processor deletes nothing for 24 hours.
  for (const [name, age, stops] of [
    ['is 1 hour old', 3600_000, true],
    ['is 25 hours old', 25 * 3600_000, false],
    ['is 1 hour ahead of now (a clock set back)', -3600_000, true],
    ['is 3 days ahead of now (not within 24 hours)', -3 * 24 * 3600_000, false],
    ['is not a number', 'x', false],
  ]) {
    test(`hw.tasksSealBroken that ${name}: a due entry ${stops ? 'is kept, nothing is deleted and nothing is written' : 'is deleted as usual'}`, async ({ page }) => {
      await boot(page, [task('t_mk1', 'Alpha')], { files: [rec('f_mk1')] });
      await writeKey(page, 'hw.tasksSealBroken', typeof age === 'string' ? age : String(Date.now() - age));
      const calls = await recordDeletes(page);
      const queue = JSON.stringify([pastEntry('f_mk1')]);
      await writeQueue(page, queue);
      await processNow(page);
      if (stops) {
        expect(await fileIds(page)).toEqual(['f_mk1']);
        expect(await calls()).toEqual([]);
        expect(await queueRaw(page)).toBe(queue); // byte for byte
      } else {
        expect(await fileIds(page)).toEqual([]);
        expect(await queueOf(page)).toEqual([]);
      }
    });
  }

  // v1.1.4, B33: a load whose marker write throws (storage full, so the marker can't be stored) still reseals, and holds this page's own
  // processor for 24 hours (storeMarkerHold, which dueDeletesMayRead asks): another tab can't see a marker that was never written
  test('a load that finds a broken seal while the marker can\'t be written reseals and holds this page\'s processor: a due entry stays', async ({ page }) => {
    const list = [task('t_b33', 'Alpha')];
    const oldTabsList = [task('t_b33', 'Alpha'), task('t_b33b', 'Only the old tab has this')]; // references no file
    await seedSealed(page, oldTabsList, { files: [rec('f_b33')], local: { 'hw.tasksSeal': sealOf(JSON.stringify(list)) } }); // a seal that doesn't match
    await page.addInitScript(() => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === 'hw.tasksSealBroken') throw new DOMException('full', 'QuotaExceededError');
        return setItem.call(this, key, value);
      };
    });
    await page.goto(CLASSIC_URL);
    await waitForLoaded(page);
    expect(await storedRaw(page, 'hw.tasksSeal')).toBe(sealOf(await storedRaw(page))); // the load resealed
    expect(await storedRaw(page, 'hw.tasksSealBroken')).toBeUndefined(); // and the marker could not be written
    const calls = await recordDeletes(page);
    const queue = JSON.stringify([pastEntry('f_b33')]);
    await writeQueue(page, queue);
    await processNow(page);
    expect(await fileIds(page)).toEqual(['f_b33']);
    expect(await calls()).toEqual([]);
    expect(await queueRaw(page)).toBe(queue);
  });

  // v1.1.3, R17 (QUE-1): the run reads hw.tasks and the queue again between two entries. Another tab's write lands after the first
  // delete has resolved (afterFirstDelete); the file ids have no second underscore (f_mida), so they are file ids.
  test('between two entries the run sees a commit of another tab: a file that the stored list now references is not deleted', async ({ page }) => {
    await boot(page, [task('t_m1', 'Alpha')], { files: [rec('f_mida'), rec('f_midb')] });
    await afterFirstDelete(page, { reference: 'f_midb' });
    await writeQueue(page, [pastEntry('f_mida'), pastEntry('f_midb')]);
    await processNow(page);
    expect(await fileIds(page)).toEqual(['f_midb']); // the first was deleted; the second is used now
    expect(await queueOf(page)).toEqual([]); // both entries were processed (the second needed no delete)
  });

  test('between two entries the run sees an entry another tab appended: even one for an id it processed stays in the queue', async ({ page }) => {
    await boot(page, [task('t_m1', 'Alpha')], { files: [rec('f_mida'), rec('f_midb')] });
    const appended = { id: 'f_mida', notBefore: Date.now() + DAY };
    await afterFirstDelete(page, { append: appended });
    await writeQueue(page, [pastEntry('f_mida')]);
    await processNow(page);
    expect(await queueOf(page)).toEqual([appended]); // the run removes what it processed, matched against a fresh read, never the rest
  });

  test('between two entries a later entry for the second id appended by another tab defers that delete', async ({ page }) => {
    await boot(page, [task('t_m1', 'Alpha')], { files: [rec('f_mida'), rec('f_midb')] });
    const appended = { id: 'f_midb', notBefore: Date.now() + DAY };
    await afterFirstDelete(page, { append: appended });
    await writeQueue(page, [pastEntry('f_mida'), pastEntry('f_midb')]);
    await processNow(page);
    expect(await fileIds(page)).toEqual(['f_midb']); // the later entry says it was released again: its day starts then
    expect(await queueOf(page)).toEqual([appended]);
  });

  // v1.1.3, R19 (QUE-3): a missing seal is accepted only for the list this tab holds
  test('a stored list with no seal that this tab does not hold stops the run, in a tab that has not heard of the write', async ({ page, context }) => {
    await seedSealed(page, [task('t_sl1', 'Alpha')], { files: [rec('f_sl1')] }); // `page` only seeds; the tab under test is stale on purpose
    const a = await openClassic(context, { stale: true });
    const other = await plainOriginPage(context);
    const written = JSON.stringify([task('t_sl1', 'Alpha'), task('t_sl1b', 'Written by another tab')]); // not a reference to f_sl1
    await other.evaluate((v) => { localStorage.setItem('hw.tasks', v); localStorage.removeItem('hw.tasksSeal'); }, written);
    await a.waitForFunction((v) => localStorage.getItem('hw.tasks') === v && localStorage.getItem('hw.tasksSeal') === null, written);
    const queue = JSON.stringify([pastEntry('f_sl1')]);
    await writeQueue(a, queue);
    await processNow(a);
    expect(await fileIds(a)).toEqual(['f_sl1']); // not the list this tab holds: nothing is deleted
    expect(await queueRaw(a)).toBe(queue);
    expect(await storedRaw(a)).toBe(written);
    expect(await a.evaluate(() => localStorage.getItem('hw.tasksSeal'))).toBeNull(); // still no seal: the run wrote nothing
  });
});

test.describe('the settle (R1): the processor reads storage only 250 ms after a dialog closed', () => {
  test('a write that another tab made while a dialog was open is seen: its reference protects the record', async ({ page, context }) => {
    const ID = 'f_settle1';
    // the record only: no queue entry before the load (each page's own load run would handle it), and hw.tasks doesn't reference it
    await boot(page, [task('t_st1', 'Alpha')], { files: [rec(ID)] });
    const b = await openClassic(context);
    await processNow(page);
    await processNow(b);
    await page.evaluate((id) => localStorage.setItem('mp.pendingDeletes', JSON.stringify([{ id, notBefore: Date.now() - 1000 }])), ID);
    page.on('dialog', async (dialog) => {
      // B writes a sealed list that references the id while the alert is open (as a 1.1 commit does: the seal, then the list)
      await b.evaluate((id) => {
        const list = JSON.parse(localStorage.getItem('hw.tasks'));
        list[0].attachments = [{ id, name: id + '.txt', type: 'text/plain' }];
        storeWriteTasks(JSON.stringify(list));
      }, ID);
      await dialog.accept();
    });
    // one task: an alert and then the run, as a tick right after a dialog would
    await page.evaluate(() => { storeDialog('alert', 'x'); return processDueDeletes(); });
    expect(await fileIds(page)).toEqual([ID]); // the first run may have stopped (this tab was still deciding B's two writes), but it deleted nothing
    // the next run finishes the job: the entry is gone, removed as done, and the record is still there
    await expect.poll(async () => { await processNow(page); return queueOf(page); }).toEqual([]);
    expect(await fileIds(page)).toEqual([ID]);
    expect((await storedTasks(page))[0].attachments).toEqual([att(ID)]);
  });
});

test.describe('what Put back queues', () => {
  /** Tab A (classic 1.1) and classic 1.0 on one list; 1.0 adds an attachment to Alpha and writes it (unsealed). Returns the new file's id. */
  async function oldTabAddsAFile(page, context) {
    await boot(page, [task('t_pb1', 'Alpha'), task('t_pb2', 'Beta')]);
    const old = await openLive1(context);
    await cardOf(old, 'Alpha').locator('.edit-btn').click();
    await expect(old.locator('#itemDialog')).toBeVisible();
    await old.setInputFiles('#filesInput', { name: 'old.txt', mimeType: 'text/plain', buffer: Buffer.from('from the old tab') });
    // Classic 1.0 is the old build, which has no phone layout (B26 is fixed in 1.1 only): on the mobile project its dialog covers its own
    // Save button and a real click is refused. Nothing of ours can make that page right, so this one click on the 1.0 tab is made in the page.
    await old.evaluate(() => document.getElementById('saveItemBtn').click());
    await expectQuestion(page);
    const overwritten = JSON.parse(await storedRaw(page));
    const id = overwritten.find((t) => t.title === 'Alpha').attachments[0].id;
    expect(id).toMatch(/^f_[a-z0-9]+$/);
    return id;
  }

  test('Put back queues the attachment of the list it overwrote, 24 hours ahead, and its record is still there', async ({ page, context }) => {
    await context.clock.install();
    const id = await oldTabAddsAFile(page, context);
    await answerQuestion(page, true);
    expect((await storedTasks(page)).find((t) => t.title === 'Alpha').attachments).toEqual([]); // the list shown here is back
    const queue = await queueOf(page);
    expect(queue.map((e) => e.id)).toEqual([id]);
    const now = await page.evaluate(() => Date.now());
    expect(queue[0].notBefore).toBeGreaterThan(now + DAY - 60_000);
    expect(queue[0].notBefore).toBeLessThanOrEqual(now + DAY);
    expect(await fileIds(page)).toEqual([id]); // never deleted at once
    await pastTheDay(page);
    expect(await fileIds(page)).toEqual([]); // nothing references it, so a day later it goes
  });

  test('Keep the other tab\'s list queues nothing, and the file stays used', async ({ page, context }) => {
    const id = await oldTabAddsAFile(page, context);
    await answerQuestion(page, false);
    expect(await queueRaw(page)).toBeNull();
    expect((await storedTasks(page)).find((t) => t.title === 'Alpha').attachments.map((a) => a.id)).toEqual([id]);
    expect(await fileIds(page)).toEqual([id]);
  });
});

test.describe('a failed append', () => {
  test('a queue append that fails (only mp.pendingDeletes throws) leaves the delete done, with no alert and no console error', async ({ page }) => {
    await page.addInitScript(() => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === 'mp.pendingDeletes') throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        return setItem.call(this, key, value);
      };
    });
    const warnings = [];
    page.on('console', (m) => { if (m.type() === 'warning') warnings.push(m.text()); });
    await boot(page, [task('t_fa1', 'Has a file', { attachments: [att('f_fa1a')] }), task('t_fa2', 'Other')], { files: [rec('f_fa1a')] });
    const dialogs = answerDialogs(page, true);
    await cardOf(page, 'Has a file').locator('.delete-btn').click();
    await expect.poll(async () => (await storedTasks(page)).map((t) => t.title)).toEqual(['Other']); // the delete is done
    await expect(page.locator('.todo-item')).toHaveCount(1);
    expect(await queueRaw(page)).toBeNull();
    expect(dialogs.map((d) => d.message)).toEqual(['Delete this task?']); // no alert
    expect(warnings.some((w) => w.includes('mp.pendingDeletes'))).toBe(true); // it only warns (the guard fails the test on a console error)
    expect(await fileIds(page)).toEqual(['f_fa1a']); // an orphan, accepted (§4.4)
  });
});

test.describe('only a written commit queues', () => {
  test('a delete whose hw.tasks write fails (storage full) queues nothing: the task stays on screen and its file stays used', async ({ page }) => {
    await boot(page, [task('t_fw1', 'Has a file', { attachments: [att('f_fw1a')] })], { files: [rec('f_fw1a')] });
    const dialogs = answerDialogs(page, true);
    await page.evaluate(() => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === 'hw.tasks') throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        return setItem.call(this, key, value);
      };
    });
    await page.locator('.todo-item .delete-btn').click();
    await expect.poll(() => dialogs.map((d) => d.message)).toEqual(['Delete this task?', "Couldn't save: browser storage is full. Export your tasks now."]);
    expect(await queueRaw(page)).toBeNull(); // the write failed: the file is still referenced by the list that is stored
    expect(await fileIds(page)).toEqual(['f_fw1a']);
  });
});

test.describe('a Save whose own hw.tasks write fails (R18, R19)', () => {
  const STORAGE_FULL = "Couldn't save: browser storage is full. Export your tasks now.";
  const failTasksWrites = (page) => page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'hw.tasks') throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      return setItem.call(this, key, value);
    };
  });

  test('the new records are queued, 24 hours ahead: the change stays on screen, and nothing would reference them once it is dropped', async ({ page }) => {
    await boot(page, [task('t_s1', 'Alpha')]);
    const dialogs = answerDialogs(page, true);
    await failTasksWrites(page);
    await page.locator('#newItemBtn').click();
    await expect(page.locator('#itemDialog')).toBeVisible();
    await page.fill('#titleInput', 'Saved');
    await page.setInputFiles('#filesInput', { name: 'new.txt', mimeType: 'text/plain', buffer: Buffer.from('new file') });
    await page.locator('#saveItemBtn').click();
    await expect.poll(() => dialogs.map((d) => d.message)).toEqual([STORAGE_FULL]); // one alert
    await expect(page.locator('#itemDialog')).toBeHidden();
    await expect(cardOf(page, 'Saved')).toBeVisible(); // the change stays on screen
    expect((await storedTasks(page)).map((t) => t.title)).toEqual(['Alpha']); // and is not stored
    const ids = await fileIds(page);
    expect(ids).toHaveLength(1); // the record is still there: nothing is deleted at once
    const queue = await queueOf(page);
    expect(queue.map((e) => e.id)).toEqual(ids);
    const now = await page.evaluate(() => Date.now());
    expect(queue[0].notBefore).toBeGreaterThan(now + DAY - 60_000);
    expect(queue[0].notBefore).toBeLessThanOrEqual(now + DAY);
  });

  test('a replaced icon is not queued, only the new record is: the stored list still uses the old icon', async ({ page }) => {
    await boot(page, [task('t_s2', 'Alpha', { iconId: 'f_oldic1' })], { files: [{ id: 'f_oldic1', name: 'icon.png', type: 'image/png', base64: PNG_1X1 }] });
    const dialogs = answerDialogs(page, true);
    const before = await storedRaw(page);
    await failTasksWrites(page);
    await cardOf(page, 'Alpha').locator('.edit-btn').click();
    await expect(page.locator('#itemDialog')).toBeVisible();
    await page.setInputFiles('#iconInput', { name: 'new.png', mimeType: 'image/png', buffer: Buffer.from(PNG_1X1, 'base64') });
    await page.locator('#saveItemBtn').click();
    await expect.poll(() => dialogs.map((d) => d.message)).toEqual([STORAGE_FULL]);
    await expect(page.locator('#itemDialog')).toBeHidden();
    expect(await storedRaw(page)).toBe(before); // the stored list is unchanged
    const ids = await fileIds(page);
    expect(ids).toHaveLength(2);
    const created = ids.filter((id) => id !== 'f_oldic1');
    expect(created).toHaveLength(1);
    expect(await queuedIds(page)).toEqual(created); // the old icon is still used by the stored list: it is not queued
  });
});

test.describe('putFileBlob, called directly (item 1)', () => {
  const put = (page, id, deadline) => page.evaluate(([i, d]) => putFileBlob(new Blob(['hello']), 'direct.txt', 'text/plain', i, d).then(() => 'resolved', (e) => e.name + ': ' + e.message), [id, deadline]);
  // the first readwrite transaction after this call is one the page never hears the end of (it commits all the same)
  const swallowNext = (page) => page.evaluate(() => {
    let swallow = true;
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args) {
      const tx = transaction.apply(this, args);
      if (swallow && args[1] === 'readwrite') {
        swallow = false;
        Object.defineProperty(tx, 'oncomplete', { configurable: true, get: () => null, set() {} });
      }
      return tx;
    };
  });

  test('an id that is not a file id is refused without any write', async ({ page }) => {
    await boot(page, [task('t_pf1', 'Alpha')]);
    for (const id of ['b_pre2_1700000000000', 'f_UPPER', 'f_two_parts', '__proto__', '', undefined, 'f_']) {
      expect(await put(page, id, 5000), String(id)).toBe('Error: putFileBlob: not a file id');
    }
    expect(await fileIds(page)).toEqual([]);
  });

  test('a file id is stored under exactly that id, and the put resolves with it', async ({ page }) => {
    await boot(page, [task('t_pf2', 'Alpha')]);
    expect(await page.evaluate(() => putFileBlob(new Blob(['hello']), 'direct.txt', 'text/plain', 'f_direct0', 5000))).toBe('f_direct0');
    expect(await fileIds(page)).toEqual(['f_direct0']);
  });

  test('an expired put aborts inside try/catch, starts a clean-up delete of its id (never aborted), and rejects with a TimeoutError', async ({ page }) => {
    await page.clock.install();
    await boot(page, [task('t_pf3', 'Alpha')]);
    const calls = await recordDeletes(page);
    await swallowNext(page);
    const result = put(page, 'f_direct1', 5000);
    await page.clock.runFor(4900);
    expect(await calls()).toEqual([]); // not before its deadline
    await page.clock.runFor(200);
    expect(await result).toBe('TimeoutError: Storing a file timed out');
    expect(await calls()).toEqual([{ id: 'f_direct1', abortOnDeadline: false }]);
    await expect.poll(() => fileIds(page)).toEqual([]); // the late commit left nothing behind
  });

  test('the deadline is the one the caller gives (a larger blob gets a longer one)', async ({ page }) => {
    await page.clock.install();
    await boot(page, [task('t_pf4', 'Alpha')]);
    await swallowNext(page);
    const result = put(page, 'f_direct2', 8000);
    await page.clock.runFor(5100);
    expect(await page.evaluate(() => 'still waiting')).toBe('still waiting');
    await page.clock.runFor(3000);
    expect(await result).toMatch(/^TimeoutError/);
  });

  test('a QuotaExceededError thrown by put() rejects with it, the classifier says "full", and nothing is stored', async ({ page }) => {
    await boot(page, [task('t_pf5', 'Alpha')]);
    await page.evaluate(() => {
      IDBObjectStore.prototype.put = function () { throw new DOMException('quota', 'QuotaExceededError'); };
    });
    const out = await page.evaluate(() => putFileBlob(new Blob(['x']), 'q.txt', 'text/plain', 'f_quota1', 5000).then(() => null, (e) => [e.name, fileCauseOf(e)]));
    expect(out).toEqual(['QuotaExceededError', 'full']);
    expect(await fileIds(page)).toEqual([]);
  });

  test('the put request\'s error rejects with req.error, before the transaction has ended', async ({ page }) => {
    await boot(page, [task('t_pf6', 'Alpha')]);
    const out = await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        const req = put.apply(this, args);
        // a request error that doesn't abort the transaction (a synthetic event): only the handler on the request can see it
        Object.defineProperty(req, 'error', { configurable: true, get: () => new DOMException('bad key', 'DataError') });
        queueMicrotask(() => req.dispatchEvent(new Event('error')));
        return req;
      };
      return putFileBlob(new Blob(['x']), 'a.txt', 'text/plain', 'f_reqerr1', 5000).then(() => null, (e) => [e.name, fileCauseOf(e)]);
    });
    expect(out).toEqual(['DataError', 'unavailable']);
  });

  test('a transaction that aborts with no error of its own rejects with an AbortError (it never resolves)', async ({ page }) => {
    await boot(page, [task('t_pf7', 'Alpha')]);
    const out = await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        const req = put.apply(this, args);
        // after the put's own success, while the transaction is still active: abort() leaves tx.error null
        req.addEventListener('success', () => this.transaction.abort());
        return req;
      };
      return putFileBlob(new Blob(['x']), 'a.txt', 'text/plain', 'f_abort01', 5000).then(() => null, (e) => [e.name, fileCauseOf(e)]);
    });
    expect(out).toEqual(['AbortError', 'unavailable']);
    expect(await fileIds(page)).toEqual([]);
  });
});

test.describe('the deadlines of a file put (Save)', () => {
  const NOTE = { name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('a chosen file') };

  async function openNewTaskDialog(page) {
    await page.locator('#newItemBtn').click();
    await expect(page.locator('#itemDialog')).toBeVisible();
    await page.fill('#titleInput', 'With a file');
    await page.setInputFiles('#filesInput', NOTE);
  }

  test('a put that completes inside its deadline is stored, and the clock passing the deadline later deletes nothing', async ({ page }) => {
    await page.clock.install();
    await boot(page, []);
    const calls = await recordDeletes(page);
    await openNewTaskDialog(page);
    await page.locator('#saveItemBtn').click();
    await expect(page.locator('#itemDialog')).toBeHidden();
    const [stored] = await storedTasks(page);
    const id = stored.attachments[0].id;
    expect(id).toMatch(/^f_[a-z0-9]{8,}$/);
    await page.clock.fastForward('00:30'); // far past the 5 s deadline
    await processNow(page);
    expect(await fileIds(page)).toEqual([id]); // the put completed: its own deadline never aborts or deletes it
    expect(await calls()).toEqual([]);
  });

  test('a put the page never hears the end of expires after 5 s: Save says so, saves nothing, and the record is deleted (never aborted)', async ({ page }) => {
    await page.clock.install();
    await boot(page, [task('t_dl1', 'Existing')]);
    const before = await storedRaw(page);
    const calls = await recordDeletes(page);
    // the first readwrite transaction is Save's put: the page never hears its `complete` (the transaction itself commits late)
    await page.evaluate(() => {
      let swallow = true;
      const transaction = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (...args) {
        const tx = transaction.apply(this, args);
        if (swallow && args[1] === 'readwrite') {
          swallow = false;
          Object.defineProperty(tx, 'oncomplete', { configurable: true, get: () => null, set() {} });
        }
        return tx;
      };
    });
    const dialogs = answerDialogs(page, true);
    await openNewTaskDialog(page);
    await page.locator('#saveItemBtn').click();
    await page.clock.runFor(5100);
    await expect.poll(() => dialogs.map((d) => d.message)).toEqual(["Couldn't store the chosen file, so nothing was saved. Your tasks are safe."]);
    expect(await storedRaw(page)).toBe(before); // nothing saved
    await expect.poll(async () => (await calls()).length).toBeGreaterThanOrEqual(1);
    const ids = (await calls()).map((c) => c.id);
    for (const c of await calls()) expect(c.abortOnDeadline).toBe(false); // a clean-up delete is never aborted
    expect(new Set(ids).size).toBe(1);
    expect(ids[0]).toMatch(/^f_[a-z0-9]{8,}$/);
    await expect.poll(() => fileIds(page)).toEqual([]); // the record the late commit wrote is gone
    await expect(page.locator('#itemDialog')).toBeVisible(); // the dialog stays open with the typed input
    await expect(page.locator('#saveItemBtn')).toBeEnabled();
  });
});
