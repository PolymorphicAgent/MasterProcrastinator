// Characterization of what classic does with data it was handed (v1.1.0), from the fixtures:
//   - every historical export shape (v1-export-*.json), through Import;
//   - fields it doesn't know (v1-export-unknown-fields.json, v1-inline-odd-shapes.json);
//   - hostile input (v1-hostile-*.json): HTML and SVG as attachments and icons, __proto__ payloads;
//   - the legacy inline hw.tasks that the load moves into IndexedDB (v1-inline-*.json), small and near the 5 MB quota.
//
// The failure of that move (a put that fails) is B24 (bugs-b24.spec.js, inline-move.spec.js); opening an HTML or SVG file from its
// pill is B21 and belongs to the bugs part too. Nothing here opens a hostile file: they are imported, rendered, previewed
// in the editor and exported, and a canary (window.__pwned, plus the guard's request check) says whether anything ran.
//
// Project choice: desktop, tablet and mobile run everything. No @nowebgl subset (files-attach and files-export-import have it).
// Not @forcedark: Force Dark changes how pixels are painted, and every assertion here reads the DOM, storage, files or
// text, never anything that depends on painting.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { characterize } from '../../helpers/characterize.js';
import { readFiles, readLocal } from '../../helpers/seed.js';
import { addTask, blobTypes, boot, bootInline, bytesOfDataURL, card, dialogs, exportJson, fixture, importPayload, memoryTasks, openEdit, storedFiles, storedTasks } from './files-support.js';

guard(); // v1.1.3 (B21): no unsafe file is drawn from a blob: URL any more, so the hostile tests need no allowance

const FILE_ID = /^f_[a-z0-9]{8,}$/;
const mimeOf = (dataURL) => /^data:([^;,]*)/.exec(dataURL)?.[1];
const importFile = (page, name) => page.setInputFiles('#importFile', importPayload(name));
const tuple = (f) => [f.name, f.type, f.base64].join('|');

/**
 * What Import (or the legacy load) makes of one fixture item, with matchers for the new file ids. The unconditional delete of
 * iconDataURL is right for an import, and for the load of every fixture used here, whose icons all move; an unmoved
 * iconDataURL (v1-inline-odd-shapes) is asserted on its own, because B24 keeps it.
 */
function expectedItem(t) {
  const out = { ...t };
  delete out.iconDataURL;
  delete out.iconName;
  delete out.iconType;
  if (t.iconDataURL) out.iconId = expect.stringMatching(FILE_ID);
  out.attachments = (t.attachments ?? []).flatMap((a) => {
    if (a.dataURL) {
      const blobType = a.dataURL.includes(';') ? mimeOf(a.dataURL) : 'application/octet-stream';
      return [{ id: expect.stringMatching(FILE_ID), name: a.name || 'file', type: a.type || blobType }];
    }
    return a.id ? [{ id: a.id, name: a.name, type: a.type }] : [];
  });
  return out;
}

/** The file records the fixture's inline data should become, as sorted "name|type|base64" strings. */
function expectedFiles(tasks) {
  const out = [];
  for (const t of tasks) {
    if (t.iconDataURL) {
      const blobType = t.iconDataURL.includes(';') ? mimeOf(t.iconDataURL) : 'application/octet-stream';
      out.push([t.iconName || 'icon', t.iconType || blobType, bytesOfDataURL(t.iconDataURL).toString('base64')].join('|'));
    }
    for (const a of t.attachments ?? []) {
      if (!a.dataURL) continue;
      const blobType = a.dataURL.includes(';') ? mimeOf(a.dataURL) : 'application/octet-stream';
      out.push([a.name || 'file', a.type || blobType, bytesOfDataURL(a.dataURL).toString('base64')].join('|'));
    }
  }
  return out.sort();
}

const titlesOf = (page, list) => page.locator(`${list} .title`).allTextContents();

// The fixtures' shapes: what each historical export shows. Pure (no page): the same at every base, so outside characterize().
// The notes in the fixtures say which commit each shape comes from. `active` and `done` are what the two lists show.
const SHAPES = [
  {
    file: 'v1-export-fb25c75-initial.json',
    active: ['Calc homework 1', 'Buy graph paper'], done: ['Email the TA'],
    files: ['red.png', 'worksheet.pdf', 'notes.txt', 'draft.txt'],
  },
  {
    file: 'v1-export-0fdc3ed-edits.json',
    active: ['Lab report', 'Lab report (copy)', 'Attachment removed'], done: [],
    files: ['green.png', 'data.csv', 'green.png', 'data.csv'], // the duplicate pair brings its own copy of each
  },
  {
    file: 'v1-export-4ec1bc9-newest-first.json',
    active: ['Newest task', 'Middle task'], done: ['Oldest task'],
    files: ['blue.png', 'a very long attachment name that does not fit in a pill.txt'],
  },
  {
    file: 'v1-export-9b0bbe2-head.json',
    active: ['Current: icon and two files'], done: ['Current: no files'],
    files: ['red.png', 'blue.png', 'notes.txt'],
  },
];

test.describe('historical export shapes, imported', () => {
  // Not characterized: it reads fixture files only and never loads classic, so the entry check would fail it at both bases.
  test('the four shapes have the same keys: the export format never changed, only the data in it did', async () => {
    const keysOf = (t) => Object.keys(t).sort().join(',');
    const shapes = SHAPES.map((s) => fixture(s.file));
    const iconItems = shapes.flatMap((fx) => fx.tasks.filter((t) => t.iconDataURL)).map(keysOf);
    const bareItems = shapes.flatMap((fx) => fx.tasks.filter((t) => !t.iconDataURL)).map(keysOf);
    expect(new Set(iconItems).size).toBe(1);
    expect(new Set(bareItems).size).toBe(1);
    for (const fx of shapes) {
      expect(Object.keys(fx).filter((k) => !k.startsWith('_'))).toEqual(['version', 'exportedAt', 'tasks']);
      expect(fx.version).toBe(1);
    }
  });
});

characterize((base) => {
  // ---------------------------------------------------------------------------------------------------------------------
  test.describe('historical export shapes, imported', () => {
    for (const shape of SHAPES) {
      // Changes on purpose in v1.1.3 (B21): pills of types outside the safe list no longer have a blob: href (they download as octet-stream).
      test(`${shape.file}: imports as the fixture says, files stored, cards drawn, and today's export gives the same content back`, async ({ page }) => {
        const fx = fixture(shape.file);
        const d = dialogs(page);
        await boot(page, { base });
        await importFile(page, shape.file);
        await expect(page.locator('.todo-item')).toHaveCount(fx.tasks.length);
        expect(d.seen).toEqual([]);

        // Lists: active then completed, in the order of the file (the file's order is kept, whatever its createdAt says).
        expect(await titlesOf(page, '#todoList')).toEqual(shape.active);
        expect(await titlesOf(page, '#completedList')).toEqual(shape.done);

        // hw.tasks: the fixture's items with new file ids and without the inline fields; the file's ids are kept.
        const stored = await storedTasks(page);
        expect(stored).toEqual(fx.tasks.map(expectedItem));
        expect(stored.map((t) => t.id)).toEqual(fx.tasks.map((t) => t.id));
        for (const t of stored) for (const k of ['iconDataURL', 'iconName', 'iconType']) expect(t).not.toHaveProperty(k);
        // The stale iconId of the export is replaced for an item with an inlined icon.
        for (const [i, t] of fx.tasks.entries()) if (t.iconDataURL) expect(stored[i].iconId).not.toBe(t.iconId);

        // IndexedDB: exactly the files of the fixture, byte for byte.
        const files = await storedFiles(page);
        expect(files.map((f) => f.name).sort()).toEqual([...shape.files].sort());
        expect(files.map(tuple).sort()).toEqual(expectedFiles(fx.tasks));

        // The cards: every icon is a real image, every attachment pill is linked to its blob.
        for (const t of fx.tasks) {
          const c = card(page, t.title);
          if (t.iconDataURL) {
            await expect(c.locator('.icon')).toHaveAttribute('src', /^blob:/);
            expect(await c.locator('.icon').evaluate((i) => i.naturalWidth)).toBeGreaterThan(0);
          } else {
            await expect(c.locator('.icon')).toHaveAttribute('src', 'img/placeholder.png');
          }
          await expect(c.locator('.attachment-pill')).toHaveCount((t.attachments ?? []).length);
          for (const pill of await c.locator('.attachment-pill').all()) await expect(pill).toHaveAttribute('href', /^blob:/);
        }

        // Today's export of the imported data carries the same content as the old export (the file ids aside), in today's shape.
        const again = await exportJson(page);
        const strip = ({ iconId, ...rest }) => rest;
        expect(again.json.tasks.map(strip)).toEqual(fx.tasks.map(strip));
        expect(again.json.version).toBe(1);
      });
    }
  });

  // ---------------------------------------------------------------------------------------------------------------------
  test.describe('fields classic does not know', () => {
    // Changes on purpose in v1.1.3 (§4.12): an import keeps a bare file reference only if it is a file id whose record exists: f_unk_ref has
    // no record and is dropped, f_unkkept has one (seeded here) and is kept.
    test('import keeps unknown item fields, rebuilds attachments as {id,name,type}, deletes the icon fields and drops attachments with neither dataURL nor id', async ({ page }) => {
      const fx = fixture('v1-export-unknown-fields.json');
      const d = dialogs(page);
      await boot(page, { base, files: [{ id: 'f_unkkept', name: 'kept.txt', type: 'text/plain', text: 'kept' }] });
      await importFile(page, 'v1-export-unknown-fields.json');
      await expect(page.locator('.todo-item')).toHaveCount(6);
      expect(d.seen).toEqual([]);

      const stored = await storedTasks(page);
      const byId = Object.fromEntries(stored.map((t) => [t.id, t]));

      // Unknown fields, nested ones included, are kept as they are.
      expect(byId.t_unk_extra).toEqual({ ...fx.tasks[0] });
      expect(byId.t_unk_extra).toMatchObject({ priority: 'high', tags: ['a', 'b'], nested: { deep: [1, 2, { x: null }] } });
      // The import deletes iconName and iconType even though there was no iconDataURL (a save alone would keep them).
      expect(byId.t_unk_icon_fields).toEqual({ id: 't_unk_icon_fields', title: 'Icon fields without a data URL', color: '#6d28d9', completed: false, createdAt: 1757440000000, iconId: null, attachments: [] });
      // The extra top-level key of the file is ignored.
      expect(JSON.stringify(stored)).not.toContain('extraTopLevel');

      // Attachments: inline ones become stored files, an id-only one is kept when its record exists (f_unkkept) and dropped when it has none
      // (f_unk_ref), one with neither is dropped, and a dataURL wins over an id.
      expect(byId.t_unk_atts.attachments).toEqual([
        { id: expect.stringMatching(FILE_ID), name: 'inline.txt', type: 'text/plain' },
        { id: 'f_unkkept', name: 'kept.txt', type: 'text/plain' },
        { id: expect.stringMatching(FILE_ID), name: 'no-type.png', type: 'image/png' }, // type from the data URL
        { id: expect.stringMatching(FILE_ID), name: 'both.txt', type: 'text/plain' },
      ]);
      expect(byId.t_unk_atts.attachments[3].id).not.toBe('f_unk_ref2');
      // Extra keys of an inline attachment are dropped by the rebuild, and so are those of an id-only one. Changes on purpose in
      // v1.1.2: memory now equals the written list (state.tasks is parsed from what was stored), so it no longer holds the
      // `note` of the id-only attachment that v1.1.0 saw there (the old save rebuilt storage but left memory alone).
      const memory = (await memoryTasks(page)).find((t) => t.id === 't_unk_atts');
      expect(memory.attachments[1]).toEqual({ id: 'f_unkkept', name: 'kept.txt', type: 'text/plain' });
      expect(memory.attachments[0]).not.toHaveProperty('extra');

      // A missing id is generated (and put last in the object); a missing attachments key becomes [].
      const noId = stored.find((t) => t.title === 'No id, no other fields');
      expect(noId).toEqual({ title: 'No id, no other fields', attachments: [], id: expect.stringMatching(/^t_[a-z0-9]{1,8}$/) });
      expect(byId.t_unk_noatt.attachments).toEqual([]);

      // A plain-text data URL (no base64) is decoded as URL text; its blob type is the octet-stream default while the record keeps the given type.
      const plain = byId.t_unk_plain.attachments[0];
      const files = await storedFiles(page);
      expect(files.find((f) => f.id === plain.id)).toMatchObject({ name: 'plain.txt', type: 'text/plain', text: 'hello world' });
      expect((await blobTypes(page))[plain.id]).toBe('application/octet-stream');

      // Only the inline data became files (inline.txt, no-type.png, both.txt, plain.txt), next to the one seeded record.
      expect(files.map((f) => f.name).sort()).toEqual(['both.txt', 'inline.txt', 'kept.txt', 'no-type.png', 'plain.txt']);

      // The card of the item with the id-only attachment: four pills, each with a link (the dangling reference is gone).
      const pills = card(page, 'Attachment kinds').locator('.attachment-pill');
      await expect(pills).toHaveCount(4);
      await expect(pills.nth(1)).toHaveAttribute('href', /^blob:/);
      await expect(pills.nth(0)).toHaveAttribute('href', /^blob:/);
    });

    // Changes on purpose in v1.1.3 (item 4): a list entry that isn't an object is skipped (it used to become an untitled task whose keys were
    // the characters of the string), so the list is empty and hw.tasks is [].
    test('a list entry that is a string is skipped: the list is empty and hw.tasks is []', async ({ page }) => {
      const d = dialogs(page);
      await boot(page, { base });
      await page.setInputFiles('#importFile', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"tasks":["abc"]}') });
      await expect.poll(async () => await storedTasks(page)).toEqual([]);
      await expect(page.locator('.todo-item')).toHaveCount(0);
      expect(d.seen).toEqual([]);
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------
  test.describe('hostile input', () => {
    // Changes on purpose in v1.1.3 (B21): an SVG or HTML icon is no longer drawn from a blob: URL (it is rasterised to PNG), and unsafe attachments download as octet-stream.
    test('HTML and SVG attachments and icons, markup in names and titles: imported as data, nothing runs, nothing is requested', async ({ page }) => {
      const fx = fixture('v1-hostile-files.json');
      const d = dialogs(page);
      await boot(page, { base });
      await importFile(page, 'v1-hostile-files.json');
      await expect(page.locator('.todo-item')).toHaveCount(5);
      expect(d.seen).toEqual([]);
      await page.waitForTimeout(500); // let every blob load; a script that was going to run would have by now

      // Nothing ran: the canary is unset, we are still on the app's page, no new window opened. (Since v1.1.1 the CSP blocks inline
      // handlers, so the canary is unset whatever classic does; the markup checks below, [onerror] elements and names as text, are what
      // discriminate.)
      expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
      expect(new URL(page.url()).pathname).toBe(base);
      expect(page.context().pages()).toHaveLength(1);

      // Titles and names are shown as text, never as markup.
      await expect(page.locator('#todoList .title').nth(4)).toHaveText(fx.tasks[4].title);
      expect(await page.locator('#todoList img[onerror], #todoList [onerror]').count()).toBe(0);
      expect(await page.locator('#todoList .title img, #todoList .attachment-pill img[src="x"]').count()).toBe(0);
      const names = card(page, 'Hostile names and types').locator('.attachment-pill');
      await expect(names).toHaveCount(4);
      // The markup name is 47 characters, so it is shortened like any long name (6 characters, '...', the tail) - and still only text.
      await expect(names.nth(0).locator('span')).toHaveText(`<img s...indow.__pwned='name'">.txt`);
      expect(await names.nth(0).locator('span *').count()).toBe(0);
      await expect(names.nth(0)).toHaveAttribute('title', fx.tasks[3].attachments[0].name);
      await expect(names.nth(1).locator('span')).toHaveText(fx.tasks[3].attachments[1].name); // 33 characters, shown whole
      // A 304-character name is cut to 35 in the label and kept whole in the title and in storage.
      await expect(names.nth(3).locator('span')).toHaveText(/^xxxxxx\.\.\.x+\.txt$/);
      expect((await names.nth(3).locator('span').textContent()).length).toBe(35);
      await expect(names.nth(3)).toHaveAttribute('title', fx.tasks[3].attachments[3].name);

      // The files are stored verbatim: the bytes, the names and the types that the file claimed, even a PNG that is HTML.
      const files = await storedFiles(page);
      expect(files.map(tuple).sort()).toEqual(expectedFiles(fx.tasks));
      expect(files.find((f) => f.name === 'looks-like-png.png')).toMatchObject({ type: 'image/png' });
      expect(files.find((f) => f.name === 'looks-like-png.png').text).toContain('<script>');

      // Changes on purpose in v1.1.3 (B21): the SVG icon is rasterized (a data:image/png URL: no SVG document is ever the icon's source,
      // so the blob is never opened as one), and the HTML "icon" shows the placeholder. No <img> of the list has a blob: URL: none of
      // these files is a safe image.
      const svgCard = card(page, 'SVG attachment and SVG icon');
      await expect(svgCard.locator('.icon')).toHaveAttribute('src', /^data:image\/png/);
      await expect.poll(() => svgCard.locator('.icon').evaluate((i) => i.complete && i.naturalWidth)).toBeGreaterThan(0);
      const htmlIcon = card(page, 'HTML as the icon').locator('.icon');
      await expect(htmlIcon).toHaveAttribute('src', 'img/placeholder.png');
      expect(await page.locator('#todoList img[src^="blob:"]').count()).toBe(0);
      // every pill of these files has the file placeholder, and its href is an octet-stream copy (bugs-b21 checks the type)
      const placeholder = await page.evaluate(() => FILE_PLACEHOLDER_SVG);
      for (const img of await page.locator('#todoList .attachment-pill img').all()) expect(await img.getAttribute('src')).toBe(placeholder);

      // The color field is not trusted either: the invalid value changes nothing but the strip's own background.
      expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
    });

    test('the editor previews hostile files without running them, and Cancel leaves everything as it was', async ({ page }) => {
      await boot(page, { base });
      await importFile(page, 'v1-hostile-files.json');
      await expect(page.locator('.todo-item')).toHaveCount(5);
      const tasksBefore = await storedTasks(page);
      const filesBefore = await storedFiles(page);

      for (const title of ['SVG attachment and SVG icon', 'HTML attachment', 'HTML as the icon', 'Hostile names and types']) {
        await openEdit(page, title);
        await expect(page.locator('#attachmentPreview .preview-card').first()).toBeVisible();
        await page.waitForTimeout(200);
        // Changes on purpose in v1.1.3 (B21): the dialog's previews hold no blob: image either, and each file shows as the brief says
        expect(await page.locator('#attachmentPreview img[src^="blob:"]').count(), title).toBe(0);
        await expect(page.locator('#attachmentPreview .preview-card')).toHaveCount({ 'SVG attachment and SVG icon': 2, 'HTML attachment': 1, 'HTML as the icon': 1, 'Hostile names and types': 4 }[title]); // the previews fill in as they are ready
        const placeholder = await page.evaluate(() => FILE_PLACEHOLDER_SVG);
        const previews = await page.locator('#attachmentPreview .preview-card img').evaluateAll((imgs) => imgs.map((i) => i.getAttribute('src')));
        if (title === 'SVG attachment and SVG icon') {
          expect(previews).toHaveLength(2);
          expect(previews[0]).toMatch(/^data:image\/png/); // "Current icon": the rasterized SVG
          await expect.poll(() => page.locator('#attachmentPreview .preview-card img').first().evaluate((i) => i.complete && i.naturalWidth)).toBeGreaterThan(0);
          expect(previews[1]).toBe(placeholder); // the SVG attachment
        } else if (title === 'HTML as the icon') {
          expect(previews).toEqual(['img/placeholder.png']);
        } else {
          expect(previews.every((src) => src === placeholder), title).toBe(true); // HTML, text and looks-like-png.png: the file placeholder
        }
        // Since v1.1.1 the CSP blocks inline handlers, so this flag stays unset whatever the editor does with the files; here it is the
        // only evidence (the guard fails the test on the violation if a handler was ever attempted), not proof that nothing would run.
        expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
        await page.locator('#cancelItemBtn').click();
        await expect(page.locator('#itemDialog')).toHaveJSProperty('open', false);
      }
      expect(await storedTasks(page)).toEqual(tasksBefore);
      expect(await storedFiles(page)).toEqual(filesBefore);
    });

    test('exporting hostile data writes the bytes back unchanged', async ({ page }) => {
      const fx = fixture('v1-hostile-files.json');
      await boot(page, { base });
      await importFile(page, 'v1-hostile-files.json');
      await expect(page.locator('.todo-item')).toHaveCount(5);
      const { json } = await exportJson(page);
      const dataOf = (tasks) => tasks.flatMap((t) => [t.iconDataURL, ...(t.attachments ?? []).map((a) => a.dataURL)].filter(Boolean)).sort();
      expect(dataOf(json.tasks)).toEqual(dataOf(fx.tasks));
      expect(json.tasks.map((t) => t.id)).toEqual(fx.tasks.map((t) => t.id));
    });

    test('__proto__, constructor and prototype payloads: nothing is polluted, the odd keys are kept as plain data', async ({ page }) => {
      const d = dialogs(page);
      await boot(page, { base });
      await importFile(page, 'v1-hostile-proto.json');
      await expect(page.locator('.todo-item')).toHaveCount(3);
      expect(d.seen).toEqual([]);

      const clean = () =>
        page.evaluate(() => ({
          objectPollution: [({}).polluted, Object.prototype.polluted, ({}).tasks, ({}).completed],
          firstProto: Object.getPrototypeOf(state.tasks[0]) === Object.prototype,
          inherited: [state.tasks[0].polluted, state.tasks[2].polluted],
          ownProto: Object.prototype.hasOwnProperty.call(state.tasks[0], '__proto__'),
          stateProto: Object.getPrototypeOf(state) === Object.prototype,
        }));
      expect(await clean()).toEqual({ objectPollution: [undefined, undefined, undefined, undefined], firstProto: true, inherited: [undefined, undefined], ownProto: true, stateProto: true });

      // The item's own "__proto__" key is data: it is shown nothing of, but it is saved as a key of the task (an odd corner, pinned).
      await expect(page.locator('#todoList .title')).toHaveText(['Item with __proto__', 'An id that is __proto__', 'constructor and prototype keys']);
      await expect(page.locator('#completedList .todo-item')).toHaveCount(0); // "completed: true" in the payload did not apply
      const raw = (await readLocal(page, ['hw.tasks']))['hw.tasks'];
      const stored = JSON.parse(raw);
      expect(raw).toContain('"__proto__":{"polluted":"item"');
      expect(Object.prototype.hasOwnProperty.call(stored[0], '__proto__')).toBe(true);
      expect(stored[0]).toMatchObject({ id: 't_p_item', title: 'Item with __proto__', completed: false });
      expect(stored[0].attachments).toEqual([{ id: expect.stringMatching(FILE_ID), name: 'p.txt', type: 'text/plain' }]); // the attachment's own payload is gone
      expect(stored[1].id).toBe('__proto__');
      expect(stored[2]).toMatchObject({ constructor: { prototype: { polluted: 'item-constructor' } }, prototype: { polluted: 'item-prototype' }, toString: 'not a function', hasOwnProperty: 1 });
      // Changes on purpose in v1.1.3 (§4.12): bare ids that are not file ids (and have no record) are dropped on import
      expect(stored[2].attachments).toEqual([]);

      // The cards work: duplicate, edit-save and delete (an id of "__proto__" included) don't pollute anything either.
      await card(page, 'Item with __proto__').locator('.duplicate-btn').click();
      await expect(card(page, 'Item with __proto__ (copy)')).toBeVisible();
      await openEdit(page, 'constructor and prototype keys');
      await page.fill('#titleInput', 'constructor and prototype keys, edited');
      await page.locator('#saveItemBtn').click();
      await expect(page.locator('#itemDialog')).toHaveJSProperty('open', false);
      await expect(card(page, 'constructor and prototype keys, edited')).toBeVisible();
      await card(page, 'An id that is __proto__').locator('.delete-btn').click();
      await expect(card(page, 'An id that is __proto__')).toHaveCount(0);
      expect((await storedTasks(page)).map((t) => t.title)).toEqual(['Item with __proto__', 'Item with __proto__ (copy)', 'constructor and prototype keys, edited']);
      expect(await page.evaluate(() => [({}).polluted, Object.prototype.polluted, ({}).tasks, ({}).completed])).toEqual([undefined, undefined, undefined, undefined]);

      // After a reload the same: the saved "__proto__" key comes back as an own property, not as a prototype.
      await page.reload();
      await expect(page.locator('.todo-item')).toHaveCount(3);
      expect(await clean()).toMatchObject({ objectPollution: [undefined, undefined, undefined, undefined], firstProto: true, ownProto: true });
    });

    test('exporting __proto__ data keeps the key as data in the file', async ({ page }) => {
      await boot(page, { base });
      await importFile(page, 'v1-hostile-proto.json');
      await expect(page.locator('.todo-item')).toHaveCount(3);
      const { text } = await exportJson(page);
      const parsed = JSON.parse(text);
      expect(Object.prototype.hasOwnProperty.call(parsed.tasks[0], '__proto__')).toBe(true);
      expect(parsed.tasks[1].id).toBe('__proto__');
      expect(({}).polluted).toBeUndefined();
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------
  test.describe('legacy inline data, moved into IndexedDB by the load', () => {
    test('v1-inline-legacy: icons and attachments become stored files and hw.tasks shrinks to references', async ({ page }) => {
      const fx = fixture('v1-inline-legacy.json');
      const before = fx.local['hw.tasks'];
      expect(JSON.stringify(before)).toContain('iconDataURL'); // the fixture really is inline
      await bootInline(page, 'v1-inline-legacy.json', base);

      const stored = await storedTasks(page);
      expect(stored).toEqual(before.map(expectedItem));
      expect(JSON.stringify(stored)).not.toContain('dataURL');
      for (const t of stored) for (const k of ['iconDataURL', 'iconName', 'iconType']) expect(t).not.toHaveProperty(k);

      // Names and types: the given ones; the defaults ('icon', 'file') and the blob's own type when they are missing.
      const files = await storedFiles(page);
      expect(files.map(tuple).sort()).toEqual(expectedFiles(before));
      const byTitle = Object.fromEntries(stored.map((t) => [t.title, t]));
      const fileOf = (id) => files.find((f) => f.id === id);
      expect(fileOf(byTitle['Legacy: icon without name and type'].iconId)).toMatchObject({ name: 'icon', type: 'image/png' });
      expect(fileOf(byTitle['Legacy: attachment without name and type'].attachments[0].id)).toMatchObject({ name: 'file', type: 'image/png' });
      expect(byTitle['Legacy: attachment without name and type'].attachments[0]).toMatchObject({ name: 'file', type: 'image/png' });
      // Two attachments with the same bytes are two files.
      const same = byTitle['Legacy: same bytes twice'].attachments;
      expect(same[0].id).not.toBe(same[1].id);
      expect(fileOf(same[0].id).base64).toBe(fileOf(same[1].id).base64);

      // The cards show them.
      await expect(card(page, 'Legacy: icon and two files').locator('.icon')).toHaveAttribute('src', /^blob:/);
      expect(await card(page, 'Legacy: icon and two files').locator('.icon').evaluate((i) => i.naturalWidth)).toBe(8);
      await expect(card(page, 'Legacy: icon and two files').locator('.attachment-pill span')).toHaveText(['notes.txt', 'blue.png']);
      await expect(card(page, 'Legacy: same bytes twice').locator('.attachment-pill').first()).toHaveAttribute('href', /^blob:/);

      // Loading again changes nothing: no inline data is left to move, no new file is made.
      await page.reload();
      await expect(page.locator('.todo-item')).toHaveCount(4);
      expect(await storedTasks(page)).toEqual(stored);
      expect(await storedFiles(page)).toEqual(files);
    });

    test('v1-inline-odd-shapes: attachments with neither dataURL nor id are dropped, icon name and type without a data URL stay', async ({ page }) => {
      const fx = fixture('v1-inline-odd-shapes.json');
      await bootInline(page, 'v1-inline-odd-shapes.json', base);
      const stored = await storedTasks(page);
      const [one, two, three] = stored;

      expect(one.extra).toEqual({ keep: 'me' }); // unknown fields stay
      expect(one.attachments).toEqual([
        { id: 'f_odd_ref', name: 'by-id.txt', type: 'text/plain' }, // only an id: kept as it is
        { id: expect.stringMatching(FILE_ID), name: 'inline.txt', type: 'text/plain' },
        { id: expect.stringMatching(FILE_ID), name: 'plain.txt', type: 'text/plain' },
      ]); // "neither.txt" is gone

      // The load deletes iconName and iconType only together with a moved icon.
      expect(two).toMatchObject({ iconName: 'left-over.png', iconType: 'image/png' });
      expect(three).toMatchObject({ iconName: 'x.png' });
      // Changes on purpose in v1.1.2 (B24's icon half, brief item 1): no save strips iconDataURL any more (the whole-list
      // serializer is gone, and the move deletes it only once iconId is set), so the falsy iconDataURL stays as stored.
      expect(three).toHaveProperty('iconDataURL', '');
      for (const t of stored) expect(t).not.toHaveProperty('iconId'); // none had an icon to move

      const files = await storedFiles(page);
      expect(files.map((f) => f.name).sort()).toEqual(['inline.txt', 'plain.txt']);
      const plain = files.find((f) => f.name === 'plain.txt');
      expect(plain).toMatchObject({ type: 'text/plain', text: 'hello world' });
      expect((await blobTypes(page))[plain.id]).toBe('application/octet-stream'); // no ";" in the data URL header
      expect(fx.local['hw.tasks'][0].attachments).toHaveLength(4);
    });

    test('v1-inline-near-quota: a hw.tasks of about 5.1 million characters loads, moves everything into IndexedDB and shrinks to a few hundred', async ({ page }) => {
      test.setTimeout(90_000);
      const fx = fixture('v1-inline-near-quota.json');
      const seededLength = JSON.stringify(fx.local['hw.tasks']).length;
      // Chromium's quota is 5,242,880 characters for key and value together; the fixture stays close below it.
      expect(seededLength).toBeGreaterThan(5_000_000);
      expect(seededLength).toBeLessThan(5_242_880 - 'hw.tasks'.length - 1_000);

      await bootInline(page, 'v1-inline-near-quota.json', base);
      const raw = (await readLocal(page, ['hw.tasks']))['hw.tasks'];
      expect(raw.length).toBeLessThan(2_000);
      const stored = JSON.parse(raw);
      expect(stored).toEqual(fx.local['hw.tasks'].map(expectedItem));

      // Every payload is in IndexedDB, byte for byte (975,000 bytes for 1.3 million base64 characters).
      const files = await readFiles(page);
      expect(files.map((f) => f.size).sort((a, b) => a - b)).toEqual([8, 74, 900_000, 975_000, 975_000, 975_000]);
      const expectedBase64 = (name) => {
        const all = fx.local['hw.tasks'].flatMap((t) => t.attachments);
        return bytesOfDataURL(all.find((a) => a.name === name).dataURL).toString('base64');
      };
      for (const name of ['big-1.bin', 'big-4.bin', 'tail.txt']) expect(files.find((f) => f.name === name).base64).toBe(expectedBase64(name));

      // The page is usable afterwards: a new task with a file is added and persisted.
      await addTask(page, { title: 'After the big load', files: [{ name: 'after.txt', mimeType: 'text/plain', buffer: Buffer.from('after') }] });
      await page.reload();
      await expect(page.locator('.todo-item')).toHaveCount(4);
      await expect(card(page, 'After the big load').locator('.attachment-pill span')).toHaveText('after.txt');
    });
  });
});
