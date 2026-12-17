// v1.1.2: odd attachment shapes that classic keeps in storage (the normalizer never rewrites them) and must not choke on.
//  - R9 (FIL-4): Export reads `attachments` only when it is an array and skips entries that aren't objects; a value that isn't an
//    array exports as []. Stored data is untouched. Before, `[null]` and `{x:1}` threw in the click handler: no file, no message.
//  - R10 (FIL-5): the ✕ of an attachment that has no `id` (unmoved inline data, which a tab can hold after adopting another tab's
//    list) does nothing: such a pill has none, and removeAttachment(task, undefined) changes nothing. Before, the filter
//    `a.id === undefined` removed every id-less attachment of the task at once. v1.1.3 decided how such an item is edited: it is
//    read-only until its inline data has moved (B24; inline-readonly.spec.js has the gates), so the edit dialog never opens on it.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { characterize } from '../../helpers/characterize.js';
import { sealOf } from '../../helpers/seal.js';
import { KNOWN, bytesOfDataURL, exportJson, png, waitForApp } from './files-support.js';
import { seed } from '../../helpers/seed.js';
import { createdURLs, getCounts, putRawFile, rawFiles, watchFiles } from './files-view-support.js';
import { bootA, plainOriginPage, raw, seedSealed, storedRaw, task, waitForLoaded, cardOf } from './store-support.js';

guard();

const SHAPES = [
  ['[null]', [null]],
  ['{x:1}', { x: 1 }],
  ['[5]', [5]],
];

characterize((base) => {
  for (const [label, attachments] of SHAPES) {
    test(`R9: export with attachments ${label} on one task downloads, holds every task, and leaves storage as it was`, async ({ page }) => {
      const list = [
        task('t_od1', 'Odd one', { attachments }),
        task('t_od2', 'Normal', { attachments: [{ id: 'f_od', name: 'ok.txt', type: 'text/plain' }] }),
        task('t_od3', 'Plain'),
      ];
      await seedSealed(page, list, { files: [{ id: 'f_od', name: 'ok.txt', type: 'text/plain', text: 'hello' }] });
      await page.goto(base);
      await waitForLoaded(page);
      await expect(page.locator('.todo-item')).toHaveCount(3);

      const { json } = await exportJson(page);
      expect(json.tasks.map((t) => t.title)).toEqual(['Odd one', 'Normal', 'Plain']);
      expect(json.tasks[0].attachments).toEqual([]); // the odd value is left out of the file
      expect(json.tasks[1].attachments.map((a) => [a.name, a.type, bytesOfDataURL(a.dataURL).toString('utf8')])).toEqual([['ok.txt', 'text/plain', 'hello']]);
      expect(json.tasks[2].attachments).toEqual([]);

      expect(await storedRaw(page, 'hw.tasks')).toBe(raw(list)); // the export wrote nothing
    });
  }

  test.describe('an attachment with no id', () => {
    const D1 = 'data:text/plain;base64,YWFhCg==';
    const D2 = 'data:text/plain;base64,YmJiCg==';
    const WITH_INLINE = () => [task('t_od4', 'Two inline', {
      attachments: [{ name: 'a.txt', type: 'text/plain', dataURL: D1 }, { name: 'b.txt', type: 'text/plain', dataURL: D2 }],
    })];

    /** Tab A holds a task with no attachments; another tab writes a sealed list where it has two inline ones; A adopts it. */
    async function adoptInline(page, context, base) {
      await bootA(page, [task('t_od4', 'Two inline')], { base });
      const other = await plainOriginPage(context);
      const text = raw(WITH_INLINE());
      await other.evaluate(([r, s]) => {
        localStorage.setItem('hw.tasksSeal', s);
        localStorage.setItem('hw.tasks', r);
      }, [text, sealOf(text)]);
      await page.waitForFunction(() => state.tasks[0].attachments.length === 2);
      return text;
    }

    test('R10: the two pills have no cross, and removeAttachment with no id (undefined, null, an empty string) changes nothing', async ({ page, context }) => {
      const text = await adoptInline(page, context, base);
      await expect(page.locator('.attachment-pill')).toHaveCount(2);
      await expect(page.locator('.attachment-pill .remove-attachment-btn')).toHaveCount(0);
      expect(await storedRaw(page, 'hw.tasks')).toBe(text);

      // a call from the page: a commit with no dialog before it runs at once, so a removal would show here
      for (const id of [undefined, null, '']) {
        await page.evaluate((fileId) => removeAttachment(state.tasks[0], fileId), id);
        expect(await storedRaw(page, 'hw.tasks')).toBe(text);
      }
      expect(await page.evaluate(() => state.tasks[0].attachments.length)).toBe(2);
      await expect(page.locator('.attachment-pill')).toHaveCount(2);
    });

    // Changes on purpose in v1.1.3 (B24's read-only gate): v1.1.2 opened the dialog on such an item, showed no cross for the id-less
    // attachments and kept both on a Save of another change. The item is read-only now: the alert says why, no dialog opens, and
    // nothing is written. The adopted item arrived after the load, so no cause was recorded: "file storage isn't available".
    test('R10: the edit button of an item that holds inline attachments (adopted from another tab) says why and opens no dialog; nothing is written', async ({ page, context }) => {
      const text = await adoptInline(page, context, base);
      const seen = [];
      page.on('dialog', async (d) => { seen.push({ type: d.type(), message: d.message() }); await d.accept(); });
      await cardOf(page, 'Two inline').locator('.edit-btn').click();
      await expect.poll(() => seen.length).toBe(1);
      expect(seen[0]).toEqual({ type: 'alert', message: "This task still holds files that couldn't be moved into storage (file storage isn't available), so it can't be changed until a reload moves them. You can still export it, or delete it." });
      await expect(page.locator('#itemDialog')).toBeHidden();
      expect(await storedRaw(page, 'hw.tasks')).toBe(text); // unmoved inline data is kept exactly as it is
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------
  // v1.1.3 (item 10): a file record without a Blob is a dangling reference. Two odd records are written raw after seed(), one with no
  // `blob` and one whose `blob` is a string (no version of classic writes either; a restore or a hand edit could). Each is used as an
  // icon (task "Icons") and as an attachment (task "Pills"), and a control attachment with a stored PNG comes after them on the same item.
  test.describe('a file record with no Blob is a dangling reference', () => {
    const CONTROL = png(6, 6, [200, 30, 30]);
    const NO_BLOB = { id: 'f_noblob', name: 'noblob.txt', type: 'text/plain' };
    const STRING_BLOB = { id: 'f_strblob', name: 'strblob.txt', type: 'text/plain', blob: 'not a Blob, a string' };
    const LIST = [
      task('t_pills', 'Pills', {
        iconId: 'f_noblob',
        attachments: [{ id: 'f_noblob', name: 'noblob.txt', type: 'text/plain' }, { id: 'f_strblob', name: 'strblob.txt', type: 'text/plain' }, { id: 'f_ctl', name: 'control.png', type: 'image/png' }],
      }),
      task('t_icons', 'Icons', { iconId: 'f_strblob' }),
    ];

    async function bootOdd(page, base) {
      await seed(page, { local: { ...KNOWN, 'hw.tasks': LIST }, files: [{ id: 'f_ctl', name: 'control.png', type: 'image/png', base64: CONTROL.toString('base64') }] });
      await putRawFile(page, NO_BLOB);
      await putRawFile(page, STRING_BLOB);
      await watchFiles(page);
      await page.goto(base);
      await waitForApp(page);
      await expect(page.locator('.todo-item')).toHaveCount(2);
      const control = page.locator('#todoList .todo-item', { hasText: 'Pills' }).locator('a.attachment-pill').nth(2);
      await expect(control).toHaveAttribute('href', /^blob:/);
      // every read of both draws has been delivered: 4 per draw for the first task (icon, three pills), 1 for the second
      await expect.poll(async () => (await getCounts(page)).delivered).toBeGreaterThanOrEqual(10);
    }

    test('a pill has no href, the file placeholder and its own name as title; an icon keeps src "" and has no title; only the control makes a URL', async ({ page }) => {
      await bootOdd(page, base);
      const pills = page.locator('#todoList .todo-item', { hasText: 'Pills' }).locator('a.attachment-pill');
      const placeholder = await page.evaluate(() => FILE_PLACEHOLDER_SVG);
      for (const [i, name] of ['noblob.txt', 'strblob.txt'].entries()) {
        expect(await pills.nth(i).evaluate((el) => el.hasAttribute('href')), name).toBe(false);
        await expect(pills.nth(i).locator('img')).toHaveAttribute('src', placeholder);
        expect(await pills.nth(i).getAttribute('title'), `${name}: not "(unavailable)"`).toBe(name);
      }
      await expect(pills.nth(2).locator('img')).toHaveAttribute('src', /^blob:/);
      for (const title of ['Pills', 'Icons']) {
        const icon = page.locator('#todoList .todo-item', { hasText: title }).locator('img.icon');
        expect(await icon.getAttribute('src'), title).toBe('');
        expect(await icon.getAttribute('title'), `${title}: no title`).toBeNull();
      }
      // the control's pill is the only one that made a URL (its href is the thumbnail's too)
      const created = await createdURLs(page);
      expect(created.map((c) => c.type)).toEqual(['image/png']);
      expect(created[0].url).toBe(await pills.nth(2).getAttribute('href'));
    });

    // Changes on purpose in v1.1.3 (R11): a record with no Blob leaves its preview card as it was built (caption, the file placeholder and, for an
    // attachment, the cross), so the dialog keeps the height it opened at. It used to show no card for such a record.
    test('the editor opens with no page error, makes no URL for those records, and previews them as a missing record: a card as built', async ({ page }) => {
      await bootOdd(page, base);
      const before = (await createdURLs(page)).length;
      const placeholder = await page.evaluate(() => FILE_PLACEHOLDER_SVG);
      const cards = page.locator('#attachmentPreview .preview-card');
      for (const title of ['Pills', 'Icons']) {
        await page.locator('#todoList .todo-item', { hasText: title }).locator('.edit-btn').first().click();
        await expect(page.locator('#itemDialog')).toHaveJSProperty('open', true);
        if (title === 'Pills') {
          await expect(cards.locator('div')).toHaveText(['Current icon', 'noblob.txt', 'strblob.txt', 'control.png']);
          await expect(cards.nth(3).locator('img')).toHaveAttribute('src', /^blob:/); // the control's own picture
          await expect(cards.locator('.remove-attachment-btn')).toHaveCount(3);
        } else {
          await expect(cards.locator('div')).toHaveText(['Current icon']);
          await page.waitForTimeout(300); // nothing to wait for: give a wrong picture its chance to show
        }
        const sources = await cards.locator('img').evaluateAll((imgs) => imgs.map((i) => i.getAttribute('src')));
        expect(sources.slice(0, title === 'Pills' ? 3 : 1), title).toEqual(title === 'Pills' ? [placeholder, placeholder, placeholder] : [placeholder]);
        await page.locator('#cancelItemBtn').click();
        await expect(page.locator('#itemDialog')).toHaveJSProperty('open', false);
      }
      const made = (await createdURLs(page)).slice(before);
      expect(made.map((c) => c.type)).toEqual(['image/png']); // the control's preview, and nothing for the odd records
    });

    test('Export with both records downloads a file with every task, and storage is unchanged', async ({ page }) => {
      await bootOdd(page, base);
      const tasksBefore = await storedRaw(page, 'hw.tasks');
      const filesBefore = await rawFiles(page);
      const { json } = await exportJson(page);
      expect(json.tasks.map((t) => t.title)).toEqual(['Pills', 'Icons']);
      expect(json.tasks[0].attachments.map((a) => a.name)).toEqual(['control.png']); // the two dangling ones are left out, as a missing record is
      expect(bytesOfDataURL(json.tasks[0].attachments[0].dataURL).equals(CONTROL)).toBe(true);
      for (const t of json.tasks) {
        expect(t.iconDataURL).toBeUndefined();
        expect(t.iconOmitted).toBeUndefined(); // file storage is up: no marker
      }
      expect(await storedRaw(page, 'hw.tasks')).toBe(tasksBefore);
      expect(await rawFiles(page)).toEqual(filesBefore);
    });
  });
});
