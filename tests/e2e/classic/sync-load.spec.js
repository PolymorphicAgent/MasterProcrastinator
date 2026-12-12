// v1.1.2 (brief item 5, B23 and the load): hw.tasks is read and parsed before IndexedDB is opened; the list is drawn as soon as it is
// read; until the load has finished the list's controls and New Task are inert (the `loading` class) and the commit refuses; the load
// waits for IndexedDB only when an item holds inline data; IndexedDB opens with a timeout of about 5 s, and a failure or a timeout
// means file storage is unavailable for this page load: the inline move is skipped, icons and attachments show as unavailable, the
// editor still opens, the file actions say why in an alert, Save with a chosen file saves nothing, and the notice says so.
//
// An init script (added after seed(), which needs IndexedDB itself) makes indexedDB.open fail at once ('fail') or never settle
// ('hang'). The timeout runs on the page's fake clock (page.clock.install(): time flows), so a test moves it with fastForward.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal, seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { classicVersion } from '../../helpers/classic-version.js';
import { sealedLocal } from '../../helpers/seal.js';
import { answer, cardOf, task, PNG_1X1 } from './store-support.js';
import { waitForLoaded } from './ready.js';

guard();

const FILES_NOTICE = "File storage isn't available right now, so icons and attachments can't be shown or added. Your tasks are safe. Reload to try again.";
const LOADED = classicVersion();

const plainList = () => [
  task('t_l1icon', 'Has an icon', { iconId: 'f_l1icon' }),
  task('t_l1att', 'Has a file', { attachments: [{ id: 'f_l1att', name: 'a.txt', type: 'text/plain' }] }),
  task('t_l1plain', 'Plain'),
];
const FILES = [
  { id: 'f_l1icon', name: 'icon.png', type: 'image/png', base64: PNG_1X1 },
  { id: 'f_l1att', name: 'a.txt', type: 'text/plain', text: 'attachment' },
];

/** Seed a known user (sealed list, the files), make indexedDB.open `mode` from now on, and (for 'hang') put the page on a fake clock. */
async function bootWith(page, mode, { list = plainList(), files = FILES, local = {} } = {}) {
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: LOADED, ...sealedLocal(list), ...local }, files });
  await page.addInitScript((m) => {
    IDBFactory.prototype.open = function () {
      const request = {};
      if (m === 'fail') {
        request.error = new DOMException('Simulated IndexedDB failure', 'UnknownError');
        setTimeout(() => request.onerror && request.onerror({ target: request }), 0);
      }
      return request; // 'hang': neither onsuccess nor onerror ever fires
    };
  }, mode);
  await page.clock.install();
  await page.goto(CLASSIC_URL);
}

const stored = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];
const notice = (page) => page.locator('#notice');

test.describe('IndexedDB fails to open', () => {
  test('the list shows, the notice says why, the icons and attachments show as unavailable, and hw.tasks is not written until the user edits', async ({ page }) => {
    const list = plainList();
    await bootWith(page, 'fail');
    await waitForLoaded(page);
    await expect(page.locator('#todoList .todo-item')).toHaveCount(3);
    await expect(notice(page)).toBeVisible();
    await expect(notice(page)).toContainText(FILES_NOTICE);
    await expect(page.locator('body')).not.toHaveClass(/loading/);
    await expect(cardOf(page, 'Has an icon').locator('.icon')).toHaveAttribute('title', 'Unavailable');
    await expect(cardOf(page, 'Has a file').locator('.attachment-pill')).toHaveAttribute('title', /unavailable/);
    expect(await stored(page)).toBe(JSON.stringify(list)); // untouched: the load writes no hw.tasks (it may write a missing seal)
  });

  test('editing the title of a task that has an icon saves, and its iconId is unchanged', async ({ page }) => {
    await bootWith(page, 'fail');
    await waitForLoaded(page);
    await cardOf(page, 'Has an icon').locator('.edit-btn').click();
    await expect(page.locator('#itemDialog')).toBeVisible(); // the editor opens although its file reads fail
    await expect(page.locator('#attachmentPreview')).toContainText('unavailable');
    await page.fill('#titleInput', 'Renamed');
    await page.locator('#saveItemBtn').click();
    await expect(page.locator('#itemDialog')).toBeHidden();
    const saved = JSON.parse(await stored(page));
    expect(saved[0].title).toBe('Renamed');
    expect(saved[0].iconId).toBe('f_l1icon');
    expect(saved.slice(1)).toEqual(plainList().slice(1)); // everything else as it was
  });

  // Changes on purpose in v1.1.3 (the owner's Q1): Export while file storage is down no longer refuses with the files notice: it asks
  // "... Export your tasks without them?", and OK writes the file with the omitted markers (inline-export.spec.js has the contents).
  test('the file actions say why instead of failing silently: open, the cross, Save with a chosen file; Export asks to leave the files out', async ({ page }) => {
    await bootWith(page, 'fail');
    await waitForLoaded(page);
    const before = await stored(page);
    const dialogs = answer(page, true);
    const downloads = [];
    page.on('download', (d) => downloads.push(d.suggestedFilename()));

    // open: the pill has no link
    await cardOf(page, 'Has a file').locator('.attachment-pill span').click();
    await expect.poll(() => dialogs.length).toBe(1);
    // the cross: it says why, asks nothing and removes nothing
    await cardOf(page, 'Has a file').locator('.remove-attachment-btn').click();
    await expect.poll(() => dialogs.length).toBe(2);
    // export with files: the question (accepted here), then the file without the stored files
    await page.locator('#exportBtn').click();
    await expect.poll(() => dialogs.length).toBe(3);
    await expect.poll(() => downloads).toEqual(['todo-list.json']);
    // Save with a chosen file: it alerts, saves nothing, and the dialog stays open
    await cardOf(page, 'Plain').locator('.edit-btn').click();
    await expect(page.locator('#itemDialog')).toBeVisible();
    await page.setInputFiles('#filesInput', { name: 'new.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
    await page.fill('#titleInput', 'Plain, edited');
    await page.locator('#saveItemBtn').click();
    await expect.poll(() => dialogs.length).toBe(4);
    expect(dialogs.map((d) => d.type)).toEqual(['alert', 'alert', 'confirm', 'alert']);
    expect(dialogs.map((d) => d.message)).toEqual([FILES_NOTICE, FILES_NOTICE, "File storage isn't available, so the icons and attachments kept there can't be included. Export your tasks without them?", FILES_NOTICE]);
    await expect(page.locator('#itemDialog')).toBeVisible();
    expect(await stored(page)).toBe(before);
    expect(downloads).toEqual(['todo-list.json']); // the export file was made, once
  });

  // v1.1.3, R11 (loop 2): the dialog's preview cards are built before any read, so a card of an attachment with an id has its cross while
  // file storage is down. That cross is a file action like the pill's: it alerts why, asks nothing, and removes and queues nothing.
  test('the cross of a preview card in the Edit dialog says why while file storage is down: no question, no removal, nothing queued', async ({ page }) => {
    await bootWith(page, 'fail');
    await waitForLoaded(page);
    const before = await stored(page);
    const dialogs = answer(page, true); // a confirm would be accepted: the test must see that none is asked
    await cardOf(page, 'Has a file').locator('.edit-btn').click();
    await expect(page.locator('#itemDialog')).toBeVisible();
    await expect(page.locator('#attachmentPreview .preview-card div')).toHaveText('a.txt (unavailable)');
    await page.locator('#attachmentPreview .preview-card .remove-attachment-btn').click();
    await expect.poll(() => dialogs.length).toBe(1);
    expect(dialogs).toEqual([{ type: 'alert', message: FILES_NOTICE }]);
    await expect(page.locator('#attachmentPreview .preview-card')).toHaveCount(1); // the card stays
    await expect(page.locator('#itemDialog')).toBeVisible();
    expect(await stored(page)).toBe(before);
    expect((await readLocal(page, ['mp.pendingDeletes']))['mp.pendingDeletes'] ?? null).toBeNull(); // nothing queued
  });

  test('a file-free mutation works (the checkbox)', async ({ page }) => {
    await bootWith(page, 'fail');
    await waitForLoaded(page);
    await cardOf(page, 'Plain').locator('.check').click();
    await expect(page.locator('#completedList .todo-item')).toHaveCount(1);
    expect(JSON.parse(await stored(page)).find((t) => t.id === 't_l1plain').completed).toBe(true);
  });
});

test.describe('IndexedDB never settles', () => {
  test('without inline data the load does not wait for it: the list shows, loaded is true, hw.tasks is not written; after the timeout the notice shows and an edit saves', async ({ page }) => {
    const list = plainList();
    await bootWith(page, 'hang');
    await waitForLoaded(page); // state.loaded is true although IndexedDB has not answered
    await expect(page.locator('#todoList .todo-item')).toHaveCount(3);
    await expect(page.locator('body')).not.toHaveClass(/loading/);
    await expect(notice(page)).toBeHidden(); // not failed yet
    expect(await stored(page)).toBe(JSON.stringify(list));

    // Changes on purpose in v1.1.3 (item 10, "the dialog opens first"): the editor of a task with an icon used to wait for IndexedDB (its file
    // read) and so opened only after the timeout. It opens at once now, with no previews; they fill in as they are ready, and after the
    // timeout the notice says why the icon's file can't be read.
    await cardOf(page, 'Has an icon').locator('.edit-btn').click();
    await expect(page.locator('#itemDialog')).toBeVisible();
    await expect(notice(page)).toBeHidden(); // not failed yet
    // Changes on purpose in v1.1.3 (R11): the icon's card is built before the dialog is shown, so it is there, with its caption and the placeholder (it was 0 cards)
    await expect(page.locator('#attachmentPreview .preview-card div')).toHaveText('Current icon');
    await page.clock.fastForward(5100); // about 5 s
    await expect(notice(page)).toContainText(FILES_NOTICE);
    await expect(page.locator('#attachmentPreview .preview-card div')).toHaveText('Current icon (unavailable)'); // the open's timeout is the read's answer
    await expect(page.locator('#itemDialog')).toBeVisible();
    await page.fill('#titleInput', 'Icon, retitled');
    await page.locator('#saveItemBtn').click();
    await expect(page.locator('#itemDialog')).toBeHidden();
    const saved = JSON.parse(await stored(page));
    expect(saved.map((t) => t.title)).toEqual(['Icon, retitled', 'Has a file', 'Plain']);
    expect(saved[0].iconId).toBe('f_l1icon');
  });

  test('with inline data the load waits: the list shows before state.loaded, the controls are inert and refuse, the settings widgets show the stored values; the timeout skips the move and nothing is lost', async ({ page }) => {
    const inline = task('t_l1inline', 'Inline icon', { iconDataURL: `data:image/png;base64,${PNG_1X1}`, iconName: 'i.png', iconType: 'image/png' });
    // a legacy attachment with no name at all: the list is drawn before the move gives it one, and must not stop on it
    const nameless = task('t_l1nameless', 'Inline nameless file', { attachments: [{ dataURL: 'data:text/plain;base64,aGk=' }] });
    const list = [inline, nameless, task('t_l1other', 'Other')];
    await bootWith(page, 'hang', { list, files: [], local: { 'hw.particles': '0', 'hw.autosaveAttachments': '0', 'hw.particlesCount': '1234' } });
    // the list shows while the load has not finished (this is observable only with inline data and an open that never settles)
    await expect(page.locator('#todoList .todo-item')).toHaveCount(3);
    await expect(cardOf(page, 'Inline nameless file').locator('.attachment-pill span')).toHaveText('file');
    expect(await page.evaluate(() => state.loaded)).toBe(false);
    await expect(page.locator('body')).toHaveClass(/loading/);
    await expect(page.locator('#newItemBtn')).toHaveCSS('pointer-events', 'none');
    await expect(cardOf(page, 'Other').locator('.check')).toHaveCSS('pointer-events', 'none');
    // and the cursor says why: progress on New Task and on a card's checkbox
    await expect(page.locator('#newItemBtn')).toHaveCSS('cursor', 'progress');
    await expect(cardOf(page, 'Other').locator('.check')).toHaveCSS('cursor', 'progress');
    // the widgets were synced right after the read, before the open
    expect(await page.evaluate(() => [
      document.getElementById('particlesToggle').checked,
      document.getElementById('autosaveAttachmentsToggle').checked,
      document.getElementById('particleCount').value,
    ])).toEqual([false, false, '1234']);
    // the commit's gate refuses (the dispatched click path of the mobile project reaches it too)
    await page.evaluate(() => document.querySelector('#todoList .todo-item .check').click());
    await page.evaluate(() => openEditor());
    await expect(page.locator('#itemDialog')).toBeHidden();
    expect(await stored(page)).toBe(JSON.stringify(list));

    await page.clock.fastForward(5100);
    await waitForLoaded(page);
    await expect(page.locator('body')).not.toHaveClass(/loading/); // off in the step that set state.loaded
    await expect(page.locator('#newItemBtn')).not.toHaveCSS('cursor', 'progress');
    await expect(notice(page)).toContainText(FILES_NOTICE);
    expect(await stored(page)).toBe(JSON.stringify(list)); // the move was skipped: the inline icon is still inline, byte for byte
    // and the tab works again
    await cardOf(page, 'Other').locator('.check').click();
    await expect(page.locator('#completedList .todo-item')).toHaveCount(1);
    const saved = JSON.parse(await stored(page));
    expect(saved[0]).toEqual(inline);
  });
});
