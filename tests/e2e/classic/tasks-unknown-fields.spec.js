// Characterization of classic's task list, part 4 (v1.1.0): what classic does with item fields it doesn't know, with
// inlined (legacy) files, and with the fields it rewrites, on load, on every save, and on import.
//
// What the code does today, pinned here (it differs a little from the roadmap's summary):
//   * item fields classic doesn't know are kept, in memory and in hw.tasks, through edit, duplicate and complete;
//   * every save rebuilds attachments as { id, name, type } (other keys of an attachment are dropped);
//   * a save drops `iconDataURL` only when it stores a chosen icon (v1.1.2), and an item that still holds inline data is read-only (v1.1.3);
//   * the load that moves inline data into IndexedDB deletes iconDataURL, iconName and iconType of that task;
//   * the import deletes all three on every item, and keeps a bare file reference only if it is a file id whose record exists;
//   * an attachment with neither a dataURL nor an id is dropped, by the load and by the import.
// B24 (a failed move into IndexedDB loses the inline data) is bugs-b24.spec.js and inline-move.spec.js.
//
// Project choice: desktop, tablet and mobile run everything. No @nowebgl subset (tasks-crud.spec.js has it).
// Not @forcedark: Force Dark changes how pixels are painted, and every assertion here reads the DOM, storage, files or
// text, never anything that depends on painting.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { characterize } from '../../helpers/characterize.js';
import { readFiles } from '../../helpers/seed.js';
import { answerDialogs, boot, dragCard, bootFixture, card, expectLists, expectStamp, fixture, fillDialog, openEdit, storedTasks, waitForApp, setChecked, within } from './tasks-support.js';

guard();

characterize((base) => {
  test.describe('fields classic does not know, as stored', () => {
    // Changes on purpose in v1.1.2: untouched items are not re-serialized, and the load writes nothing unless the inline-data
    // move changed something (v1.1.0 pinned that the load rebuilt every attachment as { id, name, type }, dropping size and extra).
    test('the load leaves every field as stored: unknown fields, attachment extras and icon fields', async ({ page }) => {
      const fx = await bootFixture(page, 'v1-classic-unknown-fields.json', {}, base);
      const [t1, t2] = fx.local['hw.tasks'];
      const stored = await storedTasks(page);
      expect(stored[0]).toEqual(t1); // size and extra of the attachment are still there
      expect(stored[1]).toEqual(t2);
      // kept as they were, null and nested values included
      expect(stored[0].completedAt).toBeNull();
      expect(stored[0].nested).toEqual({ x: { y: [true, null] } });
      expect(stored[0].unicode).toBe('café ☕');
      // iconName and iconType are NOT removed when there is no iconDataURL to move
      expect(stored[0]).toMatchObject({ iconId: 'f_knownico', iconName: 'kept-icon-name.png', iconType: 'image/png' });
      expect(Object.keys(stored[0]).sort()).toEqual(Object.keys(t1).sort());
    });

    // Changes on purpose in v1.1.2: the mutation stamps (§4.3) add updatedAt (completedAt on completing) to the stored shape.
    test('edit keeps unknown fields and the icon, and Object.assign touches only the five edited fields plus attachments', async ({ page }) => {
      const fx = await bootFixture(page, 'v1-classic-unknown-fields.json', {}, base);
      const t1 = fx.local['hw.tasks'][0];
      await openEdit(page, 'Unknown fields kept');
      await fillDialog(page, { title: 'Edited', description: 'edited' });
      const win = await within(page, async () => {
        await page.locator('#saveItemBtn').click();
        await expect(page.locator('#itemDialog')).toBeHidden();
      });
      const stored = await storedTasks(page);
      const { updatedAt, ...edited } = stored[0];
      expect(edited).toEqual({
        ...t1, updatedAt: undefined,
        title: 'Edited', description: 'edited',
        attachments: [{ id: 'f_knownatt', name: 'a.txt', type: 'text/plain' }],
      });
      expectStamp(updatedAt, win); // the fixture's updatedAt is replaced by now (an edit is a content change)
    });

    test('duplicate copies unknown fields (deeply), and complete and drag keep them', async ({ page }) => {
      const fx = await bootFixture(page, 'v1-classic-unknown-fields.json', {}, base);
      const t1 = fx.local['hw.tasks'][0];
      await card(page, 'Unknown fields kept').locator('.duplicate-btn').click();
      await expectLists(page, ['Unknown fields kept', 'Unknown fields kept (copy)'], ['Attachment without a type']);
      const [orig, copy] = await storedTasks(page);
      // Changes on purpose in v1.1.2 (B13, item 8): the copy has its own createdAt and updatedAt (equal) and completedAt: null
      const { id: _i, title: _t, createdAt: _c1, updatedAt: _u1, ...origRest } = orig;
      const { id: _j, title: _u, createdAt: _c2, updatedAt: _u2, ...copyRest } = copy;
      expect(copy.createdAt).not.toBe(orig.createdAt);
      expect(copy.updatedAt).toBe(copy.createdAt);
      // The original is untouched, so it keeps its attachment extras as stored; the copy is a written item, so it goes through
      // the normalizer: its attachments become { id, name, type } (v1.1.0 pinned that every save did that to every task).
      expect(copyRest).toEqual({ ...origRest, attachments: origRest.attachments.map(({ id, name, type }) => ({ id, name, type })) });
      expect(copy.id).not.toBe(orig.id);
      expect(copy.kind).toBe('note');
      expect(copy.nested).toEqual(t1.nested);

      const win = await within(page, () => setChecked(card(page, 'Unknown fields kept (copy)').locator('.check'), true));
      const { completedAt, updatedAt, ...after } = (await storedTasks(page)).find((t) => t.id === copy.id);
      expect(after).toEqual({ ...copy, completed: true, completedAt: undefined, updatedAt: undefined });
      expectStamp(completedAt, win);
      expect(updatedAt).toBe(completedAt);

      await dragCard(page, 'Unknown fields kept (copy)', '#todoList');
      const dragged = (await storedTasks(page)).find((t) => t.id === copy.id);
      const { updatedAt: draggedAt, ...draggedRest } = dragged; // un-completed by the drag: completedAt null, a new updatedAt
      expect(draggedRest).toEqual({ ...copy, completed: false, completedAt: null, updatedAt: undefined });
      expect(draggedAt).toBeGreaterThanOrEqual(completedAt);
    });
  });

  test.describe('legacy inline data', () => {
    const byName = (files) => Object.fromEntries(files.map((f) => [f.name, f]));
    const b64 = (dataURL) => dataURL.slice(dataURL.indexOf(',') + 1);

    test('the load moves icons and attachments into IndexedDB and leaves { id, name, type } references', async ({ page }) => {
      const fx = await bootFixture(page, 'v1-classic-legacy-inline.json', {}, base);
      const [seeded1, seeded2, seeded3] = fx.local['hw.tasks'];
      const stored = await storedTasks(page);
      const files = byName(await readFiles(page));

      // four files, with the inline bytes, names and types
      expect(Object.keys(files).sort()).toEqual(['dot.png', 'note.txt', 'only.txt', 'second.txt']);
      expect(files['dot.png']).toMatchObject({ type: 'image/png', base64: b64(seeded1.iconDataURL) });
      expect(files['note.txt']).toMatchObject({ type: 'text/plain', base64: b64(seeded1.attachments[0].dataURL) });
      expect(files['second.txt']).toMatchObject({ type: 'text/plain', base64: b64(seeded1.attachments[1].dataURL) });
      expect(files['only.txt']).toMatchObject({ type: 'text/plain', base64: b64(seeded2.attachments[0].dataURL) });
      for (const f of Object.values(files)) expect(f.id).toMatch(/^f_[a-z0-9]{8,}$/);

      // task 1: no inline fields left, iconId and references in place
      expect(stored[0]).toEqual({
        id: 't_inline001', title: seeded1.title, due: '', description: 'legacy', color: '#6d28d9', createdAt: 1757450000000, completed: false,
        iconId: files['dot.png'].id,
        attachments: [
          { id: files['note.txt'].id, name: 'note.txt', type: 'text/plain' },
          { id: files['second.txt'].id, name: 'second.txt', type: 'text/plain' },
        ],
      });
      expect(stored[0]).not.toHaveProperty('iconDataURL');
      expect(stored[0]).not.toHaveProperty('iconName');
      expect(stored[0]).not.toHaveProperty('iconType');

      // task 2: the attachment with neither dataURL nor id is dropped; there never was an icon, so iconId is not invented
      expect(stored[1]).toEqual({
        id: 't_inline002', title: seeded2.title, due: '', description: '', color: '#10b981', createdAt: 1757450001000, completed: false,
        attachments: [{ id: files['only.txt'].id, name: 'only.txt', type: 'text/plain' }],
      });
      // task 3: nothing to move
      expect(stored[2]).toEqual(seeded3);
    });

    test('the cards show the moved icon and attachment pills', async ({ page }) => {
      await bootFixture(page, 'v1-classic-legacy-inline.json', {}, base);
      const first = card(page, 'Inline icon and two attachments');
      await expect(first.locator('.icon')).toHaveAttribute('src', /^blob:/);
      await expect(first.locator('.attachment-pill')).toHaveCount(2);
      await expect(first.locator('.attachment-pill span')).toHaveText(['note.txt', 'second.txt']);
      await expect(card(page, 'Attachment-only, one dropped').locator('.attachment-pill span')).toHaveText(['only.txt']);
    });

    test('a second load finds nothing left to move: same ids, same files', async ({ page }) => {
      await bootFixture(page, 'v1-classic-legacy-inline.json', {}, base);
      const storedBefore = await storedTasks(page);
      const filesBefore = await readFiles(page);
      await page.reload();
      await waitForApp(page);
      expect(await storedTasks(page)).toEqual(storedBefore);
      expect(await readFiles(page)).toEqual(filesBefore);
    });
  });

  test.describe('import', () => {
    const png = fixture('v1-classic-legacy-inline.json').local['hw.tasks'][0].iconDataURL;
    const txt = fixture('v1-classic-legacy-inline.json').local['hw.tasks'][0].attachments[0].dataURL;

    const exportFile = (tasks) => ({
      name: 'todo-list.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ version: 1, exportedAt: '2025-12-01T00:00:00.000Z', tasks }), 'utf8'),
    });

    const tasks = () => [
      {
        id: 't_imp00001', title: 'Inline icon and files', due: '2099-01-01', description: 'd', color: '#112233', completed: false, createdAt: 11,
        iconDataURL: png, iconName: 'pic.png', iconType: 'image/png',
        attachments: [
          { name: 'n.txt', type: 'text/plain', dataURL: txt },
          { name: 'nothing.txt', type: 'text/plain' }, // neither a dataURL nor an id: dropped
          { id: 'f_knownatt', name: 'a.txt', type: 'text/plain', size: 5 }, // an id with a record: kept (rebuilt on save)
          { id: 'f_odd_x', name: 'odd.txt', type: 'text/plain' }, // a record exists, but the id is not a file id (a second underscore): dropped
        ],
        extraField: { keep: ['me'] }, kind: 'note',
      },
      { title: 'No id, null attachments', completed: true, attachments: null, createdAt: 22 }, // gets a new id
      { id: 't_imp00003', title: 'Icon id and names without data', iconId: 'f_knownico', iconName: 'gone.png', iconType: 'image/gone', attachments: [], completed: false },
    ];

    const seedExisting = (page) =>
      boot(page, {
        base,
        tasks: [{ id: 't_existing1', title: 'Existing', due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1 }],
        files: [...fixture('v1-classic-unknown-fields.json').files, { id: 'f_odd_x', name: 'odd.txt', type: 'text/plain', text: 'odd' }],
      });

    test('with tasks present it asks first; Cancel changes nothing', async ({ page }) => {
      await seedExisting(page);
      const seen = answerDialogs(page, false);
      await page.setInputFiles('#importFile', exportFile(tasks()));
      await expect.poll(() => seen.length).toBe(1);
      expect(seen[0]).toEqual({ type: 'confirm', message: 'Importing will OVERWRITE your current tasks. This is not reversible. Continue?' });
      await expectLists(page, ['Existing'], []);
      expect(await page.locator('#importFile').inputValue()).toBe(''); // the input is cleared, so the same file can be chosen again
    });

    // Changes on purpose in v1.1.3 (§4.12): an import keeps a bare file reference only if it is a file id (^f_[a-z0-9]+$) whose record
    // exists. f_knownico and f_knownatt (renamed from f_known_ico and f_known_att, which are not file ids) are kept: their records exist.
    test('OK replaces the tasks: unknown fields kept, icon and attachment fields rebuilt, missing ids made', async ({ page }) => {
      await seedExisting(page);
      const seen = answerDialogs(page, true);
      await page.setInputFiles('#importFile', exportFile(tasks()));
      await expectLists(page, ['Inline icon and files', 'Icon id and names without data'], ['No id, null attachments']); // the import keeps the file's order
      expect(seen.map((d) => d.type)).toEqual(['confirm']);

      const files = (await readFiles(page)).filter((f) => ['pic.png', 'n.txt'].includes(f.name));
      const pic = files.find((f) => f.name === 'pic.png');
      const note = files.find((f) => f.name === 'n.txt');
      expect(pic).toMatchObject({ type: 'image/png', base64: png.slice(png.indexOf(',') + 1) });
      expect(note).toMatchObject({ type: 'text/plain', base64: txt.slice(txt.indexOf(',') + 1) });

      const stored = await storedTasks(page);
      expect(stored).toHaveLength(3);
      // task 1: iconDataURL, iconName and iconType are gone, iconId is new, unknown fields stay, attachments are { id, name, type }
      expect(stored[0]).toEqual({
        id: 't_imp00001', title: 'Inline icon and files', due: '2099-01-01', description: 'd', color: '#112233', completed: false, createdAt: 11,
        iconId: pic.id,
        attachments: [{ id: note.id, name: 'n.txt', type: 'text/plain' }, { id: 'f_knownatt', name: 'a.txt', type: 'text/plain' }],
        extraField: { keep: ['me'] }, kind: 'note',
      });
      // task 2: a fresh id, null attachments become []
      expect(stored[1].id).toMatch(/^t_[a-z0-9]{1,8}$/);
      expect(stored[1]).toEqual({ id: stored[1].id, title: 'No id, null attachments', completed: true, attachments: [], createdAt: 22 });
      // task 3: iconName and iconType are deleted by the import even with no iconDataURL (a save alone would keep them)
      expect(stored[2]).toEqual({ id: 't_imp00003', title: 'Icon id and names without data', iconId: 'f_knownico', attachments: [], completed: false });
      expect(stored[2]).not.toHaveProperty('iconName');
    });

    test('with no tasks present it imports without asking', async ({ page }) => {
      await boot(page, { base });
      const seen = answerDialogs(page, true);
      await page.setInputFiles('#importFile', exportFile(tasks().slice(2)));
      await expectLists(page, ['Icon id and names without data'], []);
      expect([...seen]).toEqual([]);
    });

    test('an imported file survives a reload', async ({ page }) => {
      await seedExisting(page);
      answerDialogs(page, true);
      await page.setInputFiles('#importFile', exportFile(tasks()));
      await expectLists(page, ['Inline icon and files', 'Icon id and names without data'], ['No id, null attachments']);
      const stored = await storedTasks(page);
      await page.reload();
      await waitForApp(page);
      await expectLists(page, ['Inline icon and files', 'Icon id and names without data'], ['No id, null attachments']);
      expect(await storedTasks(page)).toEqual(stored);
    });
  });
});
