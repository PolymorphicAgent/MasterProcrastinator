// v1.1.3, item 7 (B24, roadmap §4.4): items that still hold inline data (a legacy icon or attachment whose move into IndexedDB did not
// happen) are read-only: no edit, completion, duplication, drop or attachment removal until a reload moves them, only an export, or a
// delete after its own confirmation. The gates are inside the commits, on the fresh item; openEditor checks the item in memory first.
// Clear completed skips such items and counts them. The notice names the cause and offers the same Export as the header's button.
//
// "The open fails" and "the open never settles" use the init-script fakes of inline-support.js (the second on a fake clock); "a quota
// fake that always fails" makes every put throw. Every dialog goes through the page's own dialog handling (storeDialog).
//
// Project choice: desktop, tablet and mobile run everything.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readFiles } from '../../helpers/seed.js';
import { cardOf, holdStale, plainOriginPage, sealedLocal, storedTasks, task, waitForLoaded } from './store-support.js';
import { dragCard } from './tasks-support.js';
import { exportJson } from './files-support.js';
import { queuedIds, queueRaw } from './queue-support.js';
import { PNG_DATA, WORDS, bootWith, dialogsOf, legacy, legacyOne, rawTasks } from './inline-support.js';

guard();

const noticeRow = (page) => page.locator('#notice [data-notice="inline"]');
const iconAtt = () => legacy('t_r1', 'Inline icon', { icon: { dataURL: PNG_DATA, name: 'dot.png', type: 'image/png' }, atts: [{ name: 'r1.txt', text: 'r1' }] });
const list3 = () => [iconAtt(), legacyOne('t_r2', 'Inline file', 'r2'), task('t_r3', 'Plain')];
const same = (a, b) => expect(JSON.stringify(a)).toBe(JSON.stringify(b));

/** Open classic with the legacy list, the move unable to run: the open `fail`s or never settles (`hang`, on a fake clock), or every put fails. */
async function bootStuck(page, how, list = list3(), extra = {}) {
  if (how === 'hang') {
    await bootWith(page, list, { config: { openMode: 'hang' }, clock: true, wait: false, ...extra });
    await expect(page.locator('body')).toHaveClass(/loading/); // the load waits for the open
    await page.clock.fastForward(5100); // the open's own timeout: file storage is unavailable for this load
    await waitForLoaded(page);
  } else if (how === 'fail') {
    await bootWith(page, list, { config: { openMode: 'fail' }, clock: true, ...extra });
  } else {
    await bootWith(page, list, { config: { putFail: 'all' }, ...extra });
  }
}

for (const how of ['fail', 'hang']) {
  test.describe(`the legacy inline list with the open ${how === 'fail' ? 'failing' : 'never settling'}`, () => {
    const cause = WORDS.UNAVAILABLE;

    test('the inline items refuse an edit (the alert, no dialog), a completion, a duplicate and a drop, and stay byte-identical; another task\'s completion saves', async ({ page }) => {
      const list = list3();
      await bootStuck(page, how, list);
      const raw = JSON.stringify(list);
      expect(await rawTasks(page)).toBe(raw);
      expect(await page.evaluate(() => [...state.inlineCauses])).toEqual(['unavailable']); // the open failed or timed out: the move was skipped
      const seen = dialogsOf(page);
      const readOnly = { type: 'alert', message: WORDS.readOnly(cause) };

      await cardOf(page, 'Inline icon').locator('.edit-btn').click();
      await expect.poll(() => seen.length).toBe(1);
      expect(seen[0]).toEqual(readOnly);
      await expect(page.locator('#itemDialog')).toBeHidden();

      await cardOf(page, 'Inline file').locator('.check').click();
      await expect.poll(() => seen.length).toBe(2);
      expect(seen[1]).toEqual(readOnly);
      await expect(cardOf(page, 'Inline file').locator('.check')).not.toBeChecked(); // the checkbox is put back

      await cardOf(page, 'Inline file').locator('.duplicate-btn').click();
      await expect.poll(() => seen.length).toBe(3);
      expect(seen[2]).toEqual(readOnly);
      await expect(page.locator('.todo-item')).toHaveCount(3);

      await dragCard(page, 'Inline icon', 'Plain', { where: 'below' });
      await expect.poll(() => seen.length).toBe(4);
      expect(seen[3]).toEqual(readOnly);
      await expect(page.locator('#todoList .title')).toHaveText(['Inline icon', 'Inline file', 'Plain']);

      expect(await rawTasks(page)).toBe(raw); // byte-identical

      // another task's completion saves, and writes the inline items back exactly as they were
      await cardOf(page, 'Plain').locator('.check').click();
      await expect.poll(async () => (await storedTasks(page))[2].completed).toBe(true);
      const after = await storedTasks(page);
      same(after[0], list[0]);
      same(after[1], list[1]);
      expect(seen).toHaveLength(4);
    });

    test('Export contains every inline icon and attachment, and the notice names the cause and its Export button exports the same', async ({ page }) => {
      const list = list3();
      await bootStuck(page, how, list);
      await expect(noticeRow(page).locator('p')).toHaveText(WORDS.notice(cause));
      await expect(noticeRow(page).locator('button')).toHaveText('Export');
      // the files notice is a row of its own next to it
      await expect(page.locator('#notice [data-notice="files"]')).toHaveCount(1);

      const header = await exportJson(page); // no stored files in this list: no question
      expect(header.json.tasks[0].iconDataURL).toBe(PNG_DATA);
      expect(header.json.tasks[0].iconName).toBe('dot.png');
      expect(header.json.tasks[0].attachments).toEqual(list[0].attachments);
      expect(header.json.tasks[1].attachments).toEqual(list[1].attachments);

      const [download] = await Promise.all([page.waitForEvent('download'), noticeRow(page).locator('button').click()]);
      expect(download.suggestedFilename()).toBe('todo-list.json');
      const chunks = [];
      for await (const c of await download.createReadStream()) chunks.push(c);
      const fromNotice = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      expect(fromNotice.tasks).toEqual(header.json.tasks);
    });

    test('an import of a file with no file data asks the inline question after the overwrite question: Cancel leaves hw.tasks byte-identical, OK imports', async ({ page }) => {
      const list = list3();
      await bootStuck(page, how, list);
      const raw = JSON.stringify(list);
      const file = { name: 'todo-list.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ version: 1, tasks: [{ id: 't_i1', title: 'Imported', attachments: [] }] })) };

      let acceptInline = false; // Cancel on the inline question first
      const seen = [];
      page.on('dialog', async (d) => {
        seen.push([d.type(), d.message()]);
        if (d.message() === WORDS.importInline && !acceptInline) await d.dismiss();
        else await d.accept();
      });
      await page.setInputFiles('#importFile', file);
      await expect.poll(() => seen.length).toBe(2);
      expect(seen).toEqual([['confirm', WORDS.overwrite], ['confirm', WORDS.importInline]]);
      await page.waitForTimeout(600); // the commit would have run by now
      expect(await rawTasks(page)).toBe(raw);
      await expect(page.locator('.todo-item')).toHaveCount(3);

      seen.length = 0;
      acceptInline = true;
      await page.setInputFiles('#importFile', file);
      await expect(page.locator('#todoList .title')).toHaveText(['Imported']);
      expect(seen).toEqual([['confirm', WORDS.overwrite], ['confirm', WORDS.importInline]]);
      expect((await storedTasks(page)).map((t) => t.id)).toEqual(['t_i1']);
      await expect(noticeRow(page)).toHaveCount(0); // no item holds inline data any more
    });
  });
}

test.describe('a quota fake that always fails', () => {
  const cause = WORDS.FULL;

  test('a draw whose causes did not change leaves the inline notice alone: no mutation for three keystrokes in the filter (R7); a new cause changes its one row in place', async ({ page }) => {
    await bootStuck(page, 'quota', list3());
    await expect(noticeRow(page)).toHaveCount(1);
    await page.evaluate(() => {
      window.__noticeMutations = [];
      new MutationObserver((rs) => { for (const r of rs) window.__noticeMutations.push(r.type + ':' + (r.target.nodeName || '')); })
        .observe(document.getElementById('notice'), { subtree: true, childList: true, characterData: true, attributes: true });
    });
    await page.locator('#searchInput').pressSequentially('Pla'); // three input events, three draws
    await expect(page.locator('#todoList .title')).toHaveText(['Plain']);
    expect(await page.evaluate(() => window.__noticeMutations)).toEqual([]);

    // a change of cause is still shown: the text of the same row changes, and no row is added
    await page.evaluate(() => { state.inlineCauses.add('unavailable'); render(); });
    await expect(noticeRow(page).locator('p')).toHaveText(WORDS.notice(`${WORDS.FULL} or ${WORDS.UNAVAILABLE}`));
    await expect(page.locator('#notice [data-notice="inline"]')).toHaveCount(1);
    await expect(page.locator('#notice > *')).toHaveCount(1);
    expect((await page.evaluate(() => window.__noticeMutations)).length).toBeGreaterThan(0);
  });

  test('completing another task and reloading: the inline data is byte-identical and the completion is kept', async ({ page }) => {
    const list = list3();
    await bootStuck(page, 'quota', list);
    await cardOf(page, 'Plain').locator('.check').click();
    await expect.poll(async () => (await storedTasks(page))[2].completed).toBe(true);
    await page.reload();
    await waitForLoaded(page);
    const after = await storedTasks(page);
    same(after[0], list[0]);
    same(after[1], list[1]);
    expect(after[2].completed).toBe(true);
    await expect(noticeRow(page).locator('p')).toHaveText(WORDS.notice(cause));
    expect(await readFiles(page)).toEqual([]);
  });

  test('deleting an inline item shows its own confirmation; after OK the item is gone, also after a reload, and the others are unchanged', async ({ page }) => {
    const list = list3();
    await bootStuck(page, 'quota', list);
    const seen = dialogsOf(page, true);
    await cardOf(page, 'Inline file').locator('.delete-btn').click();
    await expect(page.locator('.todo-item')).toHaveCount(2);
    expect(seen.map((d) => [d.type, d.message])).toEqual([['confirm', WORDS.deleteInline]]); // not "Delete this task?"
    await page.reload();
    await waitForLoaded(page);
    const after = await storedTasks(page);
    expect(after.map((t) => t.id)).toEqual(['t_r1', 't_r3']);
    same(after[0], list[0]);
    same(after[1], list[2]);
    await expect(noticeRow(page)).toHaveCount(1); // 'Inline icon' still holds inline data
  });

  test('Cancel on the inline delete confirmation keeps the item', async ({ page }) => {
    const list = list3();
    await bootStuck(page, 'quota', list);
    const raw = JSON.stringify(list);
    const seen = dialogsOf(page, false);
    await cardOf(page, 'Inline file').locator('.delete-btn').click();
    await expect.poll(() => seen.length).toBe(1);
    await page.waitForTimeout(400);
    expect(await rawTasks(page)).toBe(raw);
    await expect(page.locator('.todo-item')).toHaveCount(3);
  });

  test('a plain confirmation on a stale item is followed by the inline confirmation: OK deletes it, Cancel keeps it', async ({ page, context }) => {
    // this tab holds a plain item; another tab writes a sealed list in which it holds inline data, and this tab never hears of it
    const plain = [task('t_s1', 'Stale item'), task('t_s2', 'Other')];
    await holdStale(page);
    await bootWith(page, plain);
    const withInline = [legacyOne('t_s1', 'Stale item', 'inline now'), task('t_s2', 'Other')];
    const other = await plainOriginPage(context);
    const written = sealedLocal(withInline);
    await other.evaluate((kv) => { for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v); }, { 'hw.tasksSeal': written['hw.tasksSeal'], 'hw.tasks': written['hw.tasks'] });

    for (const [ok, finalTitles] of [[false, ['Stale item', 'Other']], [true, ['Other']]]) {
      const seen = dialogsOf(page, (message) => (message === WORDS.deletePlain ? true : ok));
      await cardOf(page, 'Stale item').locator('.delete-btn').click();
      await expect.poll(() => seen.length).toBe(2); // the plain question, then the inline one
      expect(seen.map((d) => [d.type, d.message])).toEqual([['confirm', WORDS.deletePlain], ['confirm', WORDS.deleteInline]]);
      await expect.poll(async () => (await storedTasks(page)).map((t) => t.title)).toEqual(finalTitles);
      page.removeAllListeners('dialog');
    }
  });

  test('Clear completed: the completed item with a stored file is removed and its file queued (not deleted), the inline ones stay byte-identical, and the alert counts them', async ({ page }) => {
    const list = [
      legacyOne('t_k1', 'Done inline one', 'k1'),
      { ...legacyOne('t_k2', 'Done inline two', 'k2'), completed: true },
      task('t_k3', 'Done stored', { completed: true, attachments: [{ id: 'f_k3stored', name: 'k3.txt', type: 'text/plain' }] }),
      task('t_k4', 'Open'),
    ];
    list[0].completed = true;
    await bootWith(page, list, { config: { putFail: 'all' }, files: [{ id: 'f_k3stored', name: 'k3.txt', type: 'text/plain', text: 'k3' }] });
    const seen = dialogsOf(page, true);
    await page.locator('#clearCompletedBtn').click();
    await expect.poll(() => seen.length).toBe(2);
    expect(seen.map((d) => [d.type, d.message])).toEqual([['confirm', 'Clear all completed tasks?'], ['alert', WORDS.clearKept(2)]]);
    const after = await storedTasks(page);
    expect(after.map((t) => t.id)).toEqual(['t_k1', 't_k2', 't_k4']);
    same(after[0], list[0]);
    same(after[1], list[1]);
    expect(await queuedIds(page)).toEqual(['f_k3stored']); // queued ...
    expect((await readFiles(page)).map((f) => f.id)).toEqual(['f_k3stored']); // ... and not deleted
  });

  test('Clear completed with one completed inline item and nothing else to remove (a no-op): the singular text shows and nothing is written', async ({ page }) => {
    const list = [{ ...legacyOne('t_k5', 'Done inline', 'k5'), completed: true }, task('t_k6', 'Open')];
    await bootWith(page, list, { config: { putFail: 'all' } });
    const raw = JSON.stringify(list);
    const seen = dialogsOf(page, true);
    await page.locator('#clearCompletedBtn').click();
    await expect.poll(() => seen.length).toBe(2);
    expect(seen[1]).toEqual({ type: 'alert', message: WORDS.clearKept(1) });
    expect(await rawTasks(page)).toBe(raw);
    expect(await queueRaw(page)).toBeNull();
  });

  test('an item with an inline attachment and a stored one: the stored one\'s cross shows the read-only alert, and nothing is written or queued', async ({ page }) => {
    const mixed = legacy('t_x1', 'Mixed', { atts: [{ name: 'inline.txt', text: 'inline' }] });
    mixed.attachments.unshift({ id: 'f_mixstore', name: 'stored.txt', type: 'text/plain' });
    const list = [mixed];
    await bootWith(page, list, { config: { putFail: 'all' }, files: [{ id: 'f_mixstore', name: 'stored.txt', type: 'text/plain', text: 'stored' }] });
    const raw = JSON.stringify(list);
    const seen = dialogsOf(page, true);
    await expect(cardOf(page, 'Mixed').locator('.remove-attachment-btn')).toHaveCount(1); // only the stored one has a cross
    await cardOf(page, 'Mixed').locator('.remove-attachment-btn').click();
    await expect.poll(() => seen.length).toBe(2);
    expect(seen.map((d) => [d.type, d.message])).toEqual([['confirm', 'Remove this attachment?'], ['alert', WORDS.readOnly(cause)]]);
    expect(await rawTasks(page)).toBe(raw);
    expect(await queueRaw(page)).toBeNull();
    expect((await readFiles(page)).map((f) => f.id)).toEqual(['f_mixstore']);
  });

  test('a stale Save: another page writes a list in which the item holds inline data while the dialog is open: the alert, the dialog stays open with its input and Save enabled, hw.tasks and the files are unchanged', async ({ page, context }) => {
    const plain = [task('t_v1', 'Has an icon', { iconId: 'f_vicon' }), task('t_v2', 'Other')];
    await bootWith(page, plain, { files: [{ id: 'f_vicon', name: 'v.png', type: 'image/png', base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }] });
    const seen = dialogsOf(page, true);
    await cardOf(page, 'Has an icon').locator('.edit-btn').click();
    await expect(page.locator('#itemDialog')).toBeVisible();
    await page.setInputFiles('#filesInput', { name: 'new.txt', mimeType: 'text/plain', buffer: Buffer.from('new attachment') }); // unsaved input holds adoption back

    const withInline = [legacy('t_v1', 'Has an icon', { atts: [{ name: 'inline.txt', text: 'now inline' }] }), task('t_v2', 'Other')];
    const other = await plainOriginPage(context);
    const written = sealedLocal(withInline);
    await other.evaluate((kv) => { for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v); }, { 'hw.tasksSeal': written['hw.tasksSeal'], 'hw.tasks': written['hw.tasks'] });
    await expect.poll(() => rawTasks(page)).toBe(written['hw.tasks']);
    const before = await readFiles(page);

    await page.locator('#saveItemBtn').click();
    await expect.poll(() => seen.length).toBe(1);
    expect(seen[0]).toEqual({ type: 'alert', message: WORDS.readOnly(WORDS.UNAVAILABLE) }); // no cause was recorded: the item arrived after the load
    await expect(page.locator('#itemDialog')).toBeVisible();
    await expect(page.locator('#saveItemBtn')).toBeEnabled();
    expect(await page.evaluate(() => document.getElementById('filesInput').files.length)).toBe(1); // the input is still there
    expect(await rawTasks(page)).toBe(written['hw.tasks']);
    await expect.poll(async () => (await readFiles(page)).map((f) => f.id)).toEqual(before.map((f) => f.id)); // Save's own record was deleted
  });

  test('the notice\'s lifetime: it leaves after the last inline item is deleted, and after an adoption that removes the inline items', async ({ page, context }) => {
    const list = [legacyOne('t_l1', 'Only inline', 'x'), task('t_l2', 'Plain')];
    await bootWith(page, list, { config: { putFail: 'all' } });
    await expect(noticeRow(page)).toHaveCount(1);
    const seen = dialogsOf(page, true);
    await cardOf(page, 'Only inline').locator('.delete-btn').click();
    await expect(page.locator('.todo-item')).toHaveCount(1);
    await expect(noticeRow(page)).toHaveCount(0);
    expect(seen.map((d) => d.message)).toEqual([WORDS.deleteInline]);

    // an adoption that brings inline items shows it again (no cause was recorded, so it says "file storage isn't available") ...
    const other = await plainOriginPage(context);
    const withInline = sealedLocal([legacyOne('t_l3', 'Adopted inline', 'y'), task('t_l2', 'Plain')]);
    await other.evaluate((kv) => { for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v); }, { 'hw.tasksSeal': withInline['hw.tasksSeal'], 'hw.tasks': withInline['hw.tasks'] });
    await expect(noticeRow(page).locator('p')).toHaveText(WORDS.notice(WORDS.FULL)); // the load's own cause (the first item) is still recorded for this load
    // ... and one that removes them takes it away
    const without = sealedLocal([task('t_l2', 'Plain')]);
    await other.evaluate((kv) => { for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v); }, { 'hw.tasksSeal': without['hw.tasksSeal'], 'hw.tasks': without['hw.tasks'] });
    await expect(noticeRow(page)).toHaveCount(0);
    await expect(page.locator('.todo-item')).toHaveCount(1);
  });
});
