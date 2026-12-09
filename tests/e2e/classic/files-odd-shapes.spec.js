// v1.1.2: odd attachment shapes that classic keeps in storage (the normalizer never rewrites them) and must not choke on.
//  - R9 (FIL-4): Export reads `attachments` only when it is an array and skips entries that aren't objects; a value that isn't an
//    array exports as []. Stored data is untouched. Before, `[null]` and `{x:1}` threw in the click handler: no file, no message.
//  - R10 (FIL-5): the ✕ of an attachment that has no `id` (unmoved inline data, which a tab can hold after adopting another tab's
//    list) does nothing: such a pill has none, and removeAttachment(task, undefined) changes nothing. Before, the filter
//    `a.id === undefined` removed every id-less attachment of the task at once. v1.1.3 decided how such an item is edited: it is
//    read-only until its inline data has moved (B24; inline-readonly.spec.js has the gates), so the edit dialog never opens on it.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { sealOf } from '../../helpers/seal.js';
import { bytesOfDataURL, exportJson } from './files-support.js';
import { bootA, plainOriginPage, raw, seedSealed, storedRaw, tap, task, waitForLoaded, cardOf } from './store-support.js';
import { CLASSIC_URL } from '../../helpers/urls.js';

guard();

const SHAPES = [
  ['[null]', [null]],
  ['{x:1}', { x: 1 }],
  ['[5]', [5]],
];

for (const [label, attachments] of SHAPES) {
  test(`R9: export with attachments ${label} on one task downloads, holds every task, and leaves storage as it was`, async ({ page }) => {
    const list = [
      task('t_od1', 'Odd one', { attachments }),
      task('t_od2', 'Normal', { attachments: [{ id: 'f_od', name: 'ok.txt', type: 'text/plain' }] }),
      task('t_od3', 'Plain'),
    ];
    await seedSealed(page, list, { files: [{ id: 'f_od', name: 'ok.txt', type: 'text/plain', text: 'hello' }] });
    await page.goto(CLASSIC_URL);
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
  async function adoptInline(page, context) {
    await bootA(page, [task('t_od4', 'Two inline')]);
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
    const text = await adoptInline(page, context);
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
    const text = await adoptInline(page, context);
    const seen = [];
    page.on('dialog', async (d) => { seen.push({ type: d.type(), message: d.message() }); await d.accept(); });
    await tap(cardOf(page, 'Two inline').locator('.edit-btn'));
    await expect.poll(() => seen.length).toBe(1);
    expect(seen[0]).toEqual({ type: 'alert', message: "This task still holds files that couldn't be moved into storage (file storage isn't available), so it can't be changed until a reload moves them. You can still export it, or delete it." });
    await expect(page.locator('#itemDialog')).toBeHidden();
    expect(await storedRaw(page, 'hw.tasks')).toBe(text); // unmoved inline data is kept exactly as it is
  });
});
