// Characterization of classic's icons and attachments (v1.1.0): add, show, open (download), remove, replace, and what the
// storage looks like (hw.tasks holds { id, name, type } references, the bytes live in IndexedDB `files`).
//
// Steered around on purpose, because other parts own them: removal inside the edit dialog and what Cancel does to it (B9),
// opening HTML/SVG files (B21). Since v1.1.3 a file that an action stops using is queued in mp.pendingDeletes and deleted a day later
// (B8): the card's and the task's deletes pin that here, and bugs-b08.spec.js and queue-processor.spec.js hold the rest.
//
// Project choice: desktop, tablet and mobile run everything.
// @nowebgl: the test that adds a task with an icon and attachments (card, storage and reload): files go through IndexedDB
// and blob: URLs, which must work without WebGL.
// Not @forcedark: Force Dark changes how pixels are painted, and every assertion here reads the DOM, storage, files or
// text, never anything that depends on painting.

import crypto from 'node:crypto';
import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { characterize } from '../../helpers/characterize.js';
import { readFiles } from '../../helpers/seed.js';
import { countFileDeletions } from './file-deletes.js';
import { addTask, boot, card, dialogs, openEdit, png, saveDialog, storedFiles, storedTasks, task } from './files-support.js';
import { DAY, fileIds, pastTheDay, queueOf, queuedIds } from './queue-support.js';

guard();

const ICON_RED = { name: 'red.png', mimeType: 'image/png', buffer: png(8, 8, [220, 38, 38]) };
const ICON_GREEN = { name: 'green.png', mimeType: 'image/png', buffer: png(10, 10, [22, 163, 74]) };
const NOTES = { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('remember the chain rule\n') };
const BLUE = { name: 'blue.png', mimeType: 'image/png', buffer: png(12, 6, [37, 99, 235]) };
const BIN = { name: 'data.bin', mimeType: 'application/octet-stream', buffer: Buffer.from([0, 1, 2, 253, 254, 255]) };
const FILE_ID = /^f_[a-z0-9]{8,}$/;

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const b64 = (buf) => Buffer.from(buf).toString('base64');

characterize((base) => {
  test.describe('adding', () => {
    // Changes on purpose in v1.1.3 (B21): pills of types outside the safe list no longer have a blob: href (they download as octet-stream).
    test('a task with an icon and attachments: card, storage and reload', { tag: '@nowebgl' }, async ({ page }) => {
      await boot(page, { base });
      await addTask(page, { title: 'With files', icon: ICON_RED, files: [NOTES, BLUE, BIN] });

      const c = card(page, 'With files');
      // The icon: a blob URL, the real image, alt text is the file name.
      const icon = c.locator('.icon');
      await expect(icon).toHaveAttribute('src', /^blob:/);
      await expect(icon).toHaveAttribute('alt', 'red.png');
      expect(await icon.evaluate((i) => [i.naturalWidth, i.naturalHeight])).toEqual([8, 8]);

      // Three pills in the order the files were chosen; each has the file name as its label, title and download name.
      const pills = c.locator('.attachment-pill');
      await expect(pills).toHaveCount(3);
      await expect(pills.locator('span')).toHaveText(['notes.txt', 'blue.png', 'data.bin']);
      for (const [i, name] of ['notes.txt', 'blue.png', 'data.bin'].entries()) {
        await expect(pills.nth(i)).toHaveAttribute('title', name);
        await expect(pills.nth(i)).toHaveAttribute('download', name);
        await expect(pills.nth(i)).toHaveAttribute('href', /^blob:/);
      }
      // An image attachment is its own thumbnail; the others get the purple placeholder (a data: SVG).
      await expect(pills.nth(1).locator('img')).toHaveAttribute('src', /^blob:/);
      await expect(pills.nth(0).locator('img')).toHaveAttribute('src', /^data:image\/svg\+xml/);
      await expect(pills.nth(2).locator('img')).toHaveAttribute('src', /^data:image\/svg\+xml/);

      // hw.tasks: references only, no bytes.
      const [t] = await storedTasks(page);
      expect(t).toMatchObject({ title: 'With files', due: '', description: '', color: '#6d28d9', completed: false });
      expect(t.iconId).toMatch(FILE_ID);
      expect(t.attachments).toEqual([
        { id: expect.stringMatching(FILE_ID), name: 'notes.txt', type: 'text/plain' },
        { id: expect.stringMatching(FILE_ID), name: 'blue.png', type: 'image/png' },
        { id: expect.stringMatching(FILE_ID), name: 'data.bin', type: 'application/octet-stream' },
      ]);
      expect(new Set([t.iconId, ...t.attachments.map((a) => a.id)]).size).toBe(4);
      expect(JSON.stringify(t)).not.toContain('dataURL');
      // Changes on purpose in v1.1.2 (item 8): a task made in the dialog also holds updatedAt (= createdAt) and completedAt: null
      expect(Object.keys(t).sort()).toEqual(['attachments', 'color', 'completed', 'completedAt', 'createdAt', 'description', 'due', 'iconId', 'id', 'title', 'updatedAt']);
      expect(t.updatedAt).toBe(t.createdAt);
      expect(t.completedAt).toBeNull();

      // IndexedDB: one record per file with the exact bytes, the name and the type.
      const files = await storedFiles(page);
      expect(files).toHaveLength(4);
      const byId = Object.fromEntries(files.map((f) => [f.id, f]));
      expect(byId[t.iconId]).toMatchObject({ name: 'red.png', type: 'image/png', base64: b64(ICON_RED.buffer) });
      expect(byId[t.attachments[0].id]).toMatchObject({ name: 'notes.txt', type: 'text/plain', base64: b64(NOTES.buffer) });
      expect(byId[t.attachments[1].id]).toMatchObject({ name: 'blue.png', type: 'image/png', base64: b64(BLUE.buffer) });
      expect(byId[t.attachments[2].id]).toMatchObject({ name: 'data.bin', type: 'application/octet-stream', base64: b64(BIN.buffer) });

      // A reload renders the same thing from storage.
      await page.reload();
      const c2 = card(page, 'With files');
      await expect(c2.locator('.icon')).toHaveAttribute('src', /^blob:/);
      expect(await c2.locator('.icon').evaluate((i) => i.naturalWidth)).toBe(8);
      await expect(c2.locator('.attachment-pill span')).toHaveText(['notes.txt', 'blue.png', 'data.bin']);
      await expect(c2.locator('.attachment-pill').first()).toHaveAttribute('href', /^blob:/);
      expect(await storedFiles(page)).toEqual(files);
    });

    test('a task without files shows the placeholder icon, no pills, and writes nothing to IndexedDB', async ({ page }) => {
      await boot(page, { base });
      await addTask(page, { title: 'Plain' });
      const c = card(page, 'Plain');
      await expect(c.locator('.icon')).toHaveAttribute('src', 'img/placeholder.png');
      await expect(c.locator('.attachment-pill')).toHaveCount(0);
      const [t] = await storedTasks(page);
      expect(t.iconId).toBeNull();
      expect(t.attachments).toEqual([]);
      expect(await readFiles(page)).toEqual([]);
    });

    test('the dialog offers images for the icon and any number of files for attachments', async ({ page }) => {
      await boot(page, { base });
      await page.locator('#newItemBtn').click();
      await expect(page.locator('#iconInput')).toHaveAttribute('accept', 'image/*');
      await expect(page.locator('#iconInput')).not.toHaveAttribute('multiple', /.*/);
      await expect(page.locator('#filesInput')).toHaveAttribute('multiple', '');
      await expect(page.locator('#filesInput')).not.toHaveAttribute('accept', /.*/);
    });

    test('a long attachment name is shortened in the pill and kept whole in the title, the download name and storage', async ({ page }) => {
      const name = 'a very long attachment name that does not fit in a pill.txt';
      await boot(page, { base });
      await addTask(page, { title: 'Long name', files: [{ name, mimeType: 'text/plain', buffer: Buffer.from('x') }] });
      const pill = card(page, 'Long name').locator('.attachment-pill');
      // ensurePathLength(name, 35): the first 6 characters, "...", then the tail that makes it 35 characters long.
      await expect(pill.locator('span')).toHaveText('a very...does not fit in a pill.txt');
      await expect(pill).toHaveAttribute('title', name);
      await expect(pill).toHaveAttribute('download', name);
      expect((await storedTasks(page))[0].attachments[0].name).toBe(name);
    });

    test('a 1.5 MB binary attachment comes back byte for byte', async ({ page }) => {
      const buffer = crypto.randomBytes(1_500_000);
      await boot(page, { base });
      await addTask(page, { title: 'Big', files: [{ name: 'big.bin', mimeType: 'application/octet-stream', buffer }] });
      const [f] = await readFiles(page);
      expect(f).toMatchObject({ name: 'big.bin', type: 'application/octet-stream', size: 1_500_000 });
      expect(sha(Buffer.from(f.base64, 'base64'))).toBe(sha(buffer));
    });

    test('Cancel on a new task with files chosen saves nothing and writes no file', async ({ page }) => {
      await boot(page, { base });
      await page.locator('#newItemBtn').click();
      await page.fill('#titleInput', 'Never saved');
      await page.setInputFiles('#iconInput', ICON_RED);
      await page.setInputFiles('#filesInput', [NOTES]);
      await page.locator('#cancelItemBtn').click();
      await expect(page.locator('#itemDialog')).toHaveJSProperty('open', false);
      await expect(page.locator('.todo-item')).toHaveCount(0);
      expect(await storedTasks(page)).toBeNull(); // v1.1.2: nothing was written, so there is no list at all (it used to be '[]'): absent, not '[]'
      expect(await readFiles(page)).toEqual([]);
    });
  });

  test.describe('opening an attachment', () => {
    // Changes on purpose in v1.1.3 (B21): attachments of a safe type (plain text, images) open in a new tab; the others download as octet-stream.
    test('clicking a pill downloads the file under its own name', async ({ page }) => {
      await boot(page, { base });
      await addTask(page, { title: 'Download me', files: [NOTES, BIN] });
      const pills = card(page, 'Download me').locator('.attachment-pill');
      await expect(pills.first()).toHaveAttribute('href', /^blob:/);
      await expect(pills.nth(1)).toHaveAttribute('href', /^blob:/);

      for (const [i, file] of [NOTES, BIN].entries()) {
        const [download] = await Promise.all([page.waitForEvent('download'), pills.nth(i).click()]);
        expect(download.suggestedFilename()).toBe(file.name);
        const chunks = [];
        for await (const chunk of await download.createReadStream()) chunks.push(chunk);
        expect(Buffer.concat(chunks).equals(file.buffer)).toBe(true);
      }
      // The page itself stays where it was and no dialog opened.
      await expect(page.locator('#itemDialog')).toHaveJSProperty('open', false);
    });
  });

  test.describe('removing an attachment from the card', () => {
    // Changes on purpose in v1.1.3 (B8): a freed file is queued in mp.pendingDeletes and deleted after 24 hours, not at once.
    test('✕ asks first; "Cancel" keeps it, "OK" removes it and queues its stored file, which goes a day later', async ({ page }) => {
      const d = dialogs(page, [false, true]);
      await page.clock.install(); // time still flows; the test lets a day pass at the end
      await boot(page, { base });
      await addTask(page, { title: 'Remove one', files: [NOTES, BIN] });
      const before = (await storedTasks(page))[0].attachments;
      const pills = card(page, 'Remove one').locator('.attachment-pill');
      await expect(pills).toHaveCount(2);

      // Dismissed: nothing changes.
      await pills.first().locator('.remove-attachment-btn').click();
      await expect.poll(() => d.seen.length).toBe(1);
      expect(d.seen[0]).toEqual({ type: 'confirm', message: 'Remove this attachment?' });
      await expect(pills).toHaveCount(2);
      expect((await storedTasks(page))[0].attachments).toEqual(before);
      expect(await readFiles(page)).toHaveLength(2);

      // Accepted: the pill and the reference are gone, the file is queued for deletion a day later and still stored.
      await pills.first().locator('.remove-attachment-btn').click();
      await expect(pills).toHaveCount(1);
      await expect(pills.locator('span')).toHaveText('data.bin');
      const after = (await storedTasks(page))[0].attachments;
      expect(after).toEqual([before[1]]);
      expect(await queuedIds(page)).toEqual([before[0].id]);
      const [entry] = await queueOf(page);
      const now = await page.evaluate(() => Date.now());
      expect(entry.notBefore).toBeGreaterThan(now + DAY - 60_000);
      expect(entry.notBefore).toBeLessThanOrEqual(now + DAY);
      expect(Object.keys(entry).sort()).toEqual(['id', 'notBefore']);
      expect(await fileIds(page)).toEqual([before[0].id, before[1].id].sort());

      // A day later the processor deletes the queued file, and the other one stays.
      await pastTheDay(page);
      expect(await fileIds(page)).toEqual([before[1].id]);
      expect(await queueOf(page)).toEqual([]);
    });

    // Changes on purpose in v1.1.3 (B8): a freed file is queued in mp.pendingDeletes and deleted after 24 hours, not at once.
    test('removing an attachment keeps a file that a duplicate still uses, and queues it with the last use', async ({ page }) => {
      dialogs(page); // accept everything
      await page.clock.install();
      await boot(page, { base });
      await addTask(page, { title: 'Original', files: [NOTES] });
      await card(page, 'Original').locator('.duplicate-btn').click();
      const copy = card(page, 'Original (copy)');
      await expect(copy).toBeVisible();

      // Duplicating copies the references, so both tasks point at the same stored file.
      const [orig, dup] = await storedTasks(page);
      expect(orig.title).toBe('Original');
      expect(dup.title).toBe('Original (copy)');
      expect(dup.attachments).toEqual(orig.attachments);
      const fileId = orig.attachments[0].id;
      expect((await readFiles(page)).map((f) => f.id)).toEqual([fileId]);

      await card(page, 'Original').locator('.remove-attachment-btn').click();
      await expect(card(page, 'Original').locator('.attachment-pill')).toHaveCount(0);
      await expect(copy.locator('.attachment-pill')).toHaveCount(1);
      expect((await readFiles(page)).map((f) => f.id)).toEqual([fileId]); // the copy still needs it
      expect(await queueOf(page)).toEqual([]); // so nothing is queued either

      await copy.locator('.remove-attachment-btn').click();
      await expect(copy.locator('.attachment-pill')).toHaveCount(0);
      expect(await queuedIds(page)).toEqual([fileId]); // the last use: queued, and the record is still there
      expect((await readFiles(page)).map((f) => f.id)).toEqual([fileId]);
      await pastTheDay(page);
      expect(await fileIds(page)).toEqual([]);
    });
  });

  test.describe('the edit dialog', () => {
    test('previews the current icon and the attachments', async ({ page }) => {
      await boot(page, { base });
      await addTask(page, { title: 'Preview me', icon: ICON_RED, files: [NOTES, BLUE] });
      await openEdit(page, 'Preview me');

      const cards = page.locator('#attachmentPreview .preview-card');
      await expect(cards).toHaveCount(3);
      // The icon first, captioned "Current icon", as the real image.
      await expect(cards.nth(0).locator('div')).toHaveText('Current icon');
      await expect(cards.nth(0).locator('img')).toHaveAttribute('src', /^blob:/);
      // Then each attachment: images as themselves, other files as the placeholder; the caption is the (shortened) name.
      await expect(cards.nth(1).locator('div')).toHaveText('notes.txt');
      await expect(cards.nth(1).locator('img')).toHaveAttribute('src', /^data:image\/svg\+xml/);
      await expect(cards.nth(2).locator('div')).toHaveText('blue.png');
      await expect(cards.nth(2).locator('img')).toHaveAttribute('src', /^blob:/);
      // Each attachment card has a remove button (what removing does in this dialog is B9's business, not pinned here).
      await expect(cards.nth(1).locator('.remove-attachment-btn')).toHaveCount(1);
      await expect(cards.nth(2).locator('.remove-attachment-btn')).toHaveCount(1);
      // The file inputs start empty.
      expect(await page.locator('#iconInput').evaluate((i) => i.files.length)).toBe(0);
      expect(await page.locator('#filesInput').evaluate((i) => i.files.length)).toBe(0);
    });

    test('saving without choosing files keeps the icon and the attachments (same stored files)', async ({ page }) => {
      await boot(page, { base });
      await addTask(page, { title: 'Keep files', icon: ICON_RED, files: [NOTES] });
      const [before] = await storedTasks(page);
      const filesBefore = await storedFiles(page);

      await openEdit(page, 'Keep files');
      await page.fill('#titleInput', 'Keep files, renamed');
      await saveDialog(page);

      const [after] = await storedTasks(page);
      expect(after).toMatchObject({ id: before.id, title: 'Keep files, renamed', iconId: before.iconId, attachments: before.attachments, createdAt: before.createdAt });
      expect(await storedFiles(page)).toEqual(filesBefore);
      const c = card(page, 'Keep files, renamed');
      await expect(c.locator('.icon')).toHaveAttribute('src', /^blob:/);
      await expect(c.locator('.attachment-pill span')).toHaveText('notes.txt');
    });

    test('attachments chosen while editing are added after the existing ones', async ({ page }) => {
      await boot(page, { base });
      await addTask(page, { title: 'Grow', files: [NOTES] });
      const [before] = await storedTasks(page);

      await openEdit(page, 'Grow');
      await page.setInputFiles('#filesInput', [BLUE, BIN]);
      await saveDialog(page);

      const c = card(page, 'Grow');
      await expect(c.locator('.attachment-pill span')).toHaveText(['notes.txt', 'blue.png', 'data.bin']);
      const [after] = await storedTasks(page);
      expect(after.attachments.map((a) => a.name)).toEqual(['notes.txt', 'blue.png', 'data.bin']);
      expect(after.attachments[0]).toEqual(before.attachments[0]); // the first one is the same stored file
      expect(new Set(after.attachments.map((a) => a.id)).size).toBe(3);
      expect(await storedFiles(page)).toHaveLength(3);
    });

    test('a new icon replaces the old one on the card and in the task', async ({ page }) => {
      await boot(page, { base });
      await addTask(page, { title: 'Swap icon', icon: ICON_RED });
      const [before] = await storedTasks(page);

      await openEdit(page, 'Swap icon');
      await page.setInputFiles('#iconInput', ICON_GREEN);
      await saveDialog(page);

      const [after] = await storedTasks(page);
      expect(after.iconId).toMatch(FILE_ID);
      expect(after.iconId).not.toBe(before.iconId);
      const c = card(page, 'Swap icon');
      await expect(c.locator('.icon')).toHaveAttribute('alt', 'green.png');
      expect(await c.locator('.icon').evaluate((i) => [i.naturalWidth, i.naturalHeight])).toEqual([10, 10]);
      // The new file is stored with its bytes. (What happens to the old blob is bugs-b08.spec.js's: it is queued, and deleted a day later.)
      const newFile = (await storedFiles(page)).find((f) => f.id === after.iconId);
      expect(newFile).toMatchObject({ name: 'green.png', type: 'image/png', base64: b64(ICON_GREEN.buffer) });
    });

    test('Cancel on an edit with new files chosen changes nothing', async ({ page }) => {
      await boot(page, { base });
      await addTask(page, { title: 'Cancel edit', icon: ICON_RED, files: [NOTES] });
      const tasksBefore = await storedTasks(page);
      const filesBefore = await storedFiles(page);

      await openEdit(page, 'Cancel edit');
      await page.fill('#titleInput', 'changed but cancelled');
      await page.setInputFiles('#iconInput', ICON_GREEN);
      await page.setInputFiles('#filesInput', [BLUE]);
      await page.locator('#cancelItemBtn').click();
      await expect(page.locator('#itemDialog')).toHaveJSProperty('open', false);

      expect(await storedTasks(page)).toEqual(tasksBefore);
      expect(await storedFiles(page)).toEqual(filesBefore);
      await expect(card(page, 'Cancel edit')).toBeVisible();
    });
  });

  test.describe('deleting a task', () => {
    // Changes on purpose in v1.1.3 (B8): a freed file is queued in mp.pendingDeletes and deleted after 24 hours, not at once.
    test('deleting a task queues its icon and attachments, and a day later they are gone from IndexedDB', async ({ page }) => {
      const d = dialogs(page, [false, true]);
      await page.clock.install();
      await boot(page, { base });
      await addTask(page, { title: 'Doomed', icon: ICON_RED, files: [NOTES, BIN] });
      await addTask(page, { title: 'Survivor', files: [BLUE] });
      expect(await readFiles(page)).toHaveLength(4);

      // Dismissed: the task and its files stay.
      await card(page, 'Doomed').locator('.delete-btn').click();
      await expect.poll(() => d.seen.length).toBe(1);
      expect(d.seen[0]).toEqual({ type: 'confirm', message: 'Delete this task?' });
      await expect(card(page, 'Doomed')).toBeVisible();
      expect(await readFiles(page)).toHaveLength(4);

      // Accepted: the task's three files are queued and still stored; a day later only the survivor's file is left.
      const doomed = (await storedTasks(page)).find((t) => t.title === 'Doomed');
      await card(page, 'Doomed').locator('.delete-btn').click();
      await expect(card(page, 'Doomed')).toHaveCount(0);
      const [survivor] = await storedTasks(page);
      expect(survivor.title).toBe('Survivor');
      expect((await queuedIds(page)).sort()).toEqual([doomed.iconId, ...doomed.attachments.map((a) => a.id)].sort());
      expect(await readFiles(page)).toHaveLength(4);
      await pastTheDay(page);
      expect(await fileIds(page)).toEqual([survivor.attachments[0].id]);
    });

    // Changes on purpose in v1.1.3 (B8): a freed file is queued in mp.pendingDeletes and deleted after 24 hours, not at once.
    test('deleting the original keeps the files a duplicate uses; deleting the duplicate queues them, and a day later they go', async ({ page }) => {
      dialogs(page);
      await page.clock.install();
      await boot(page, { base });
      await addTask(page, { title: 'Twin', icon: ICON_RED, files: [NOTES] });
      await card(page, 'Twin').locator('.duplicate-btn').click();
      await expect(card(page, 'Twin (copy)')).toBeVisible();
      const [orig, dup] = await storedTasks(page);
      expect(dup.iconId).toBe(orig.iconId);
      expect(dup.attachments).toEqual(orig.attachments);
      expect(await readFiles(page)).toHaveLength(2);

      const deletions = await countFileDeletions(page);
      await card(page, 'Twin').locator('.delete-btn').click();
      await expect(card(page, 'Twin')).toHaveCount(0);
      // deleteTask decides synchronously which files to delete, so a wrong deletion has been called by now.
      expect(await deletions()).toEqual([]);
      expect(await readFiles(page)).toHaveLength(2);
      expect(await queueOf(page)).toEqual([]); // the copy still uses both files: nothing is queued
      const copy = card(page, 'Twin (copy)');
      await expect(copy.locator('.icon')).toHaveAttribute('src', /^blob:/);
      await expect(copy.locator('.attachment-pill')).toHaveAttribute('href', /^blob:/);

      await copy.locator('.delete-btn').click();
      await expect(copy).toHaveCount(0);
      expect((await queuedIds(page)).sort()).toEqual([orig.iconId, orig.attachments[0].id].sort());
      expect(await deletions()).toEqual([]); // queued, not deleted at once
      expect(await readFiles(page)).toHaveLength(2);
      await pastTheDay(page);
      expect(await fileIds(page)).toEqual([]);
      expect((await deletions()).sort()).toEqual([orig.iconId, orig.attachments[0].id].sort()); // the counter does see real deletions
    });
  });

  test.describe('references that point nowhere', () => {
    test('an icon or attachment whose file is missing renders as an empty icon and a pill without a link', async ({ page }) => {
      await boot(page, {
      base,
        tasks: [task('t_gone', 'Dangling', { iconId: 'f_missing1', attachments: [{ id: 'f_missing2', name: 'ghost.txt', type: 'text/plain' }] })],
      });
      const c = card(page, 'Dangling');
      // The icon keeps the empty src it gets while the blob is fetched, and is shown (display: block).
      await expect(c.locator('.icon')).toHaveAttribute('src', '');
      expect(await c.locator('.icon').evaluate((i) => getComputedStyle(i).display)).toBe('block');
      // The pill is there, but without an href, because there was no blob to point it at.
      const pill = c.locator('.attachment-pill');
      await expect(pill.locator('span')).toHaveText('ghost.txt');
      await expect(pill).not.toHaveAttribute('href', /.*/);
      // The reference is not repaired or dropped on save.
      expect((await storedTasks(page))[0]).toMatchObject({ iconId: 'f_missing1', attachments: [{ id: 'f_missing2', name: 'ghost.txt', type: 'text/plain' }] });
    });

    // Changes on purpose in v1.1.3 (R11): a missing record leaves its card as it was built (caption, the file placeholder and, for an attachment,
    // the cross), so the dialog keeps the height it opened at. It used to show no card for it.
    test('the edit dialog keeps a preview card, as built, for a missing file', async ({ page }) => {
      await boot(page, {
      base,
        tasks: [task('t_gone', 'Dangling', { iconId: 'f_missing1', attachments: [{ id: 'f_missing2', name: 'ghost.txt', type: 'text/plain' }] })],
      });
      await openEdit(page, 'Dangling');
      await expect(page.locator('#attachmentPreview .preview-card div')).toHaveText(['Current icon', 'ghost.txt']);
      const placeholder = await page.evaluate(() => FILE_PLACEHOLDER_SVG);
      expect(await page.locator('#attachmentPreview .preview-card img').evaluateAll((imgs) => imgs.map((i) => i.getAttribute('src')))).toEqual([placeholder, placeholder]);
    });
  });
});
