// v1.1.3, R10 (OPS-4): a field of a stored task that is not the type classic expects never makes the draw or the Edit dialog throw.
//
// A hand edit, a file from another tool or an import can leave any JSON value in a field. Before, an object whose toString is not callable
// (`{"toString":0}`) in `color`, `title` or an attachment's name, or a name that is a long array, threw out of render(): no task was drawn
// on any load, the ordinary ones included, and the user had no way to reach Export, Clear completed or the dialog. Now the card shows
// what the field would show if it were empty ('(Untitled)', the default color, 'file'), the dialog fills its control with '' for it, and
// nothing is written back by showing it. `due` and `description` were made tolerant in v1.1.2 (R5).
//
// Project choice: desktop, tablet and mobile run everything.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { bytesOfDataURL, exportJson, storedFiles } from './files-support.js';
import { queueRaw } from './queue-support.js';
import { cardOf, storedTasks, task } from './store-support.js';
import { dragCard } from './tasks-support.js';
import { TXT, bootWith, dialogsOf, rawTasks } from './inline-support.js';

guard(); // no allowance: a page error or a console error fails the test

const NO_TOSTRING = { toString: 0 };
const LONG = Array.from({ length: 60 }, () => 'x');

/** A task whose fields hold `value` (and a long array where a long name matters). Its attachment ids have no record, so nothing else is read. */
const oddTask = (id, value) => ({
  ...task(id, 'unused'),
  title: value,
  color: value,
  description: value,
  due: value,
  attachments: [{ id: `f_${id.slice(2)}a`, name: value, type: 'text/plain' }, { id: `f_${id.slice(2)}b`, name: LONG, type: 'text/plain' }],
});

const ODD = [oddTask('t_objs', NO_TOSTRING), oddTask('t_arrs', LONG), oddTask('t_nums', 7)];
// the last one has an id that can't be made a string: its card is found by its task object, not by data-id
const ODD_LIST = () => [task('t_ok', 'Ordinary', { due: '2030-01-01' }), ...ODD, { ...task('t_x', 'Odd id'), id: NO_TOSTRING }];
const cards = (page) => page.locator('#todoList .todo-item');

/** All five cards are drawn, in whatever order the sort gives: the ordinary ones as they are, the odd ones with the defaults. */
async function expectDrawn(page) {
  await expect(cards(page)).toHaveCount(5);
  await expect.poll(() => cards(page).locator('.title').allTextContents().then((t) => t.sort())).toEqual(['(Untitled)', '(Untitled)', '(Untitled)', 'Odd id', 'Ordinary']);
  const odd = cards(page).filter({ has: page.locator('.title', { hasText: '(Untitled)' }) });
  await expect(odd).toHaveCount(3);
  for (let i = 0; i < 3; i++) {
    const c = odd.nth(i);
    await expect(c.locator('.color-strip')).toHaveAttribute('style', /^background: var\(--primary\);$/); // the default color
    await expect(c.locator('.attachment-pill span')).toHaveText(['file', 'file']);
    expect(await c.locator('.attachment-pill').evaluateAll((pills) => pills.map((a) => [a.title, a.download]))).toEqual([['file', 'file'], ['file', 'file']]);
  }
}

test.describe('a stored list with a task whose fields have the wrong types', () => {
  test('all the tasks are drawn under each sort option, the filter works, and nothing is written', async ({ page }) => {
    await bootWith(page, ODD_LIST());
    const before = await rawTasks(page);
    expect(before).toContain('"title":{"toString":0}'); // the odd values really are in storage
    for (const sort of ['manual', 'dueAsc', 'dueDesc', 'title']) {
      await page.selectOption('#sortSelect', sort);
      await expectDrawn(page);
    }
    expect(await page.evaluate(() => document.getElementById('progressBar').style.width)).toBe('0%'); // the draw reached the progress bar
    await page.locator('#searchInput').fill('ord');
    await expect(cards(page)).toHaveCount(1);
    await page.locator('#searchInput').fill('');
    await expect(cards(page)).toHaveCount(5);
    expect(await rawTasks(page)).toBe(before);
    // and a reload draws them again
    await page.reload();
    await expect(cards(page)).toHaveCount(5);
    expect(await rawTasks(page)).toBe(before);
  });

  test('Edit opens on each odd task with empty fields, the default color and a card per attachment, and Cancel leaves hw.tasks byte for byte', async ({ page }) => {
    await bootWith(page, ODD_LIST());
    const before = await rawTasks(page);
    for (let i = 1; i < 4; i++) {
      await cards(page).nth(i).locator('.edit-btn').click();
      await expect(page.locator('#itemDialog')).toHaveJSProperty('open', true);
      await expect(page.locator('#titleInput')).toHaveValue('');
      await expect(page.locator('#dueInput')).toHaveValue('');
      await expect(page.locator('#descInput')).toHaveValue('');
      await expect(page.locator('#colorInput')).toHaveValue('#6d28d9');
      await expect(page.locator('#attachmentPreview .preview-card div')).toHaveText(['file', 'file']);
      await page.locator('#cancelItemBtn').click();
      await expect(page.locator('#itemDialog')).toHaveJSProperty('open', false);
    }
    expect(await rawTasks(page)).toBe(before);
  });

  test('the same list, imported, is drawn: both tasks, and the attachments with names that are not strings are named "file"', async ({ page }) => {
    await bootWith(page, []);
    const imported = ODD_LIST().map((t) => ({
      ...t,
      attachments: t.attachments.map((a) => ({ name: a.name, type: 'text/plain', dataURL: TXT('odd') })),
    }));
    dialogsOf(page, true);
    await page.setInputFiles('#importFile', { name: 'todo-list.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ version: 1, tasks: imported })) });
    await expectDrawn(page);
    const stored = await storedTasks(page);
    expect(stored[1].title).toEqual(NO_TOSTRING); // what the file said is stored as it was
    expect(stored[1].attachments.map((a) => a.name)).toEqual(['file', 'file']); // R2: a name is stored as a string
    await page.reload();
    await expectDrawn(page);
  });
});

test.describe('IMP-1\'s file imported with nothing planted (R10)', () => {
  test('both items are drawn, the bare reference without a name shows as "file", and every record is kept', async ({ page }) => {
    await bootWith(page, [], { files: [{ id: 'f_ref1', name: 'ref.txt', type: 'text/plain', text: 'referenced' }], config: {} });
    const seen = dialogsOf(page, true);
    await page.setInputFiles('#importFile', { name: 'todo-list.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ version: 1, tasks: [
      { id: 't_r1a', title: 'R1 item one', attachments: [{ id: 'f_ref1' }] },
      { id: 't_r1b', title: 'R1 item two', attachments: [{ name: 'new.txt', type: 'text/plain', dataURL: TXT('new bytes') }] },
    ] })) });
    await expect(page.locator('#todoList .title')).toHaveText(['R1 item one', 'R1 item two']);
    await expect(cardOf(page, 'R1 item one').locator('.attachment-pill span')).toHaveText('file');
    await expect(cardOf(page, 'R1 item two').locator('.attachment-pill span')).toHaveText('new.txt');
    const stored = await storedTasks(page);
    expect(stored[0].attachments).toEqual([{ id: 'f_ref1', name: 'file', type: '' }]);
    const newId = stored[1].attachments[0].id;
    expect((await storedFiles(page)).map((f) => f.id).sort()).toEqual(['f_ref1', newId].sort()); // the reference's record and the new one are kept
    expect(await queueRaw(page)).toBeNull();
    expect(seen.filter((d) => d.type === 'alert')).toEqual([]);
  });
});

// v1.1.4, B34 (item 20): three actions that still threw on a stored field of the wrong type. A hand edit or a hostile file makes such data.
// The guard has no allowance: a page error fails the test.
test.describe('Duplicate, the drag and Export survive stored fields of the wrong type (B34)', () => {
  test('Duplicate of a task whose title is an object that can\'t become a string adds a task titled "(copy)"; a string title keeps its " (copy)" suffix', async ({ page }) => {
    await bootWith(page, [{ ...task('t_dup1', 'unused'), title: NO_TOSTRING }, task('t_dup2', 'Plain')]);
    await expect(cards(page)).toHaveCount(2);
    await cards(page).filter({ has: page.locator('.title', { hasText: '(Untitled)' }) }).locator('.duplicate-btn').click();
    await expect.poll(async () => (await storedTasks(page)).length).toBe(3);
    const stored = await storedTasks(page);
    expect(stored.map((t) => t.title)).toEqual([NO_TOSTRING, '(copy)', 'Plain']);
    expect(stored[1].id).not.toBe('t_dup1');
    await cardOf(page, 'Plain').locator('.duplicate-btn').click();
    await expect.poll(async () => (await storedTasks(page)).length).toBe(4);
    expect((await storedTasks(page)).map((t) => t.title)).toEqual([NO_TOSTRING, '(copy)', 'Plain', 'Plain (copy)']);
  });

  // the card's id is {"toString":0}: an id {} becomes "[object Object]" in setData and throws in no engine, so only this one makes the fix testable
  test('a drag of a card whose id is an object moves it, with no page error', { tag: '@smoke' }, async ({ page }) => {
    await bootWith(page, [task('t_dr1', 'First'), { ...task('t_dr2', 'Odd id'), id: NO_TOSTRING }, task('t_dr3', 'Third')]);
    await expect(cards(page).locator('.title')).toHaveText(['First', 'Odd id', 'Third']);
    await dragCard(page, 'Odd id', 'First', { where: 'above' });
    await expect.poll(async () => (await storedTasks(page)).map((t) => t.title)).toEqual(['Odd id', 'First', 'Third']);
    await expect(cards(page).locator('.title')).toHaveText(['Odd id', 'First', 'Third']);
  });

  test('Export reads only file ids: one click asks nothing, keeps the real attachment\'s data and leaves out the entry whose id is an object', async ({ page }) => {
    const odd = { ...task('t_ex1', 'Stored and odd'), attachments: [
      { id: 'f_b34real', name: 'real.txt', type: 'text/plain' },
      { id: {}, name: 'bad.txt', type: 'text/plain' },
      { id: NO_TOSTRING, name: 'worse.txt', type: 'text/plain' },
    ] };
    await bootWith(page, [odd], { files: [{ id: 'f_b34real', name: 'real.txt', type: 'text/plain', text: 'real bytes' }] });
    const seen = dialogsOf(page, true);
    const before = await rawTasks(page);
    const { json } = await exportJson(page);
    expect(seen).toEqual([]); // no files question: file storage is up
    expect(json.tasks[0].attachments).toHaveLength(1);
    expect(json.tasks[0].attachments[0]).toMatchObject({ name: 'real.txt', type: 'text/plain' });
    expect(bytesOfDataURL(json.tasks[0].attachments[0].dataURL).toString('utf8')).toBe('real bytes');
    expect(JSON.stringify(json)).not.toMatch(/omitted|bad\.txt|worse\.txt/);
    expect(await rawTasks(page)).toBe(before); // Export changes nothing
  });
});
