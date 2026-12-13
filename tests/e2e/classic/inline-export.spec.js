// v1.1.3, item 8 (B24's export half, and the owner's Q1 of 2026-12-07): Export.
//   - An item's inline icon and attachments (a dataURL and no id) are written exactly as stored.
//   - While file storage is down (the open failed, or reading a record failed or passed its deadline, or a record's blob can't be read)
//     and the list references stored files, Export asks "File storage isn't available, so the icons and attachments kept there can't be
//     included. Export your tasks without them?". Cancel exports nothing. OK writes the usual file with v2's markers (§4.13): a stored
//     icon becomes iconOmitted: true (no iconId, iconDataURL, iconName or iconType), a stored attachment {name, type, omitted: true}.
//   - With file storage up, Export writes no marker of its own, a missing record is skipped, and a stored iconOmitted is not copied.
//   - The inline notice's Export button runs the same export. A file written this way imports into classic 1.1 with no marker and no
//     reference stored, and asks first when it replaces a list that references files.
//
// The fakes are in inline-support.js. Project choice: desktop, tablet and mobile run everything.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readFiles } from '../../helpers/seed.js';
import { cardOf, task } from './store-support.js';
import { exportJson, storedFiles, bytesOfDataURL } from './files-support.js';
import { fileIds } from './queue-support.js';
import { PNG_DATA, WORDS, bootWith, dialogsOf, fakeLog, legacy, rawTasks, setFake } from './inline-support.js';

guard();

const FILES = [
  { id: 'f_exicon01', name: 'stored.png', type: 'image/png', dataURL: PNG_DATA },
  { id: 'f_exatt001', name: 'stored.txt', type: 'text/plain', text: 'stored attachment' },
];
const noticeRow = (page) => page.locator('#notice [data-notice="inline"]');
const inlineItem = () => legacy('t_e1', 'Inline', { icon: { dataURL: PNG_DATA, name: 'dot.png', type: 'image/png' }, atts: [{ name: 'inline.txt', text: 'inline bytes' }] });
const storedItem = () => task('t_e2', 'Stored', { iconId: 'f_exicon01', attachments: [{ id: 'f_exatt001', name: 'stored.txt', type: 'text/plain' }] });
const list = () => [inlineItem(), storedItem(), task('t_e3', 'Plain')];

/** Click an Export control and read the download (the file's text, parsed). */
async function download(page, control) {
  const [d] = await Promise.all([page.waitForEvent('download'), control.click()]);
  const chunks = [];
  for await (const c of await d.createReadStream()) chunks.push(c);
  const text = Buffer.concat(chunks).toString('utf8');
  return { name: d.suggestedFilename(), text, json: JSON.parse(text) };
}

/** What the file must hold when file storage is down: the inline item in full, markers for the stored one. */
function expectMarkerFile(json) {
  expect(json.version).toBe(1);
  expect(json.tasks.map((t) => t.id)).toEqual(['t_e1', 't_e2', 't_e3']);
  const [inline, stored, plain] = json.tasks;
  expect(inline.iconDataURL).toBe(PNG_DATA);
  expect(inline.iconName).toBe('dot.png');
  expect(inline.attachments).toEqual(inlineItem().attachments); // exactly as stored, in full
  expect(inline).not.toHaveProperty('iconOmitted');
  expect(stored.iconOmitted).toBe(true);
  for (const k of ['iconId', 'iconDataURL', 'iconName', 'iconType']) expect(stored).not.toHaveProperty(k);
  expect(stored.attachments).toEqual([{ name: 'stored.txt', type: 'text/plain', omitted: true }]); // no id, no dataURL
  expect(plain).toEqual({ ...task('t_e3', 'Plain'), attachments: [] });
}

test.describe('Export while file storage is down (the open failing)', () => {
  const boot = (page) => bootWith(page, list(), { files: FILES, config: { openMode: 'fail' }, clock: true });

  test('Export asks, and Cancel downloads nothing', async ({ page }) => {
    await boot(page);
    const seen = dialogsOf(page, false);
    const downloads = [];
    page.on('download', (d) => downloads.push(d.suggestedFilename()));
    await page.locator('#exportBtn').click();
    await expect.poll(() => seen.length).toBe(1);
    expect(seen[0]).toEqual({ type: 'confirm', message: WORDS.exportWithout });
    await page.waitForTimeout(500);
    expect(downloads).toEqual([]);
  });

  test('OK downloads the inline icon and attachment in full, iconOmitted: true for the stored icon, and {name, type, omitted: true} for the stored attachment', async ({ page }) => {
    await boot(page);
    const seen = dialogsOf(page, true);
    const before = await rawTasks(page);
    const { name, json } = await download(page, page.locator('#exportBtn'));
    expect(name).toBe('todo-list.json');
    expect(seen.map((d) => [d.type, d.message])).toEqual([['confirm', WORDS.exportWithout]]);
    expectMarkerFile(json);
    expect(await rawTasks(page)).toBe(before); // an export changes nothing
  });

  test('the notice\'s Export button asks the same question and writes the same file', async ({ page }) => {
    await boot(page);
    const seen = dialogsOf(page, true);
    const { json } = await download(page, noticeRow(page).locator('button'));
    expect(seen.map((d) => [d.type, d.message])).toEqual([['confirm', WORDS.exportWithout]]);
    expectMarkerFile(json);
  });

  test('that file imported into a classic page with file storage up and an empty list stores the inline files, no marker and no reference for the omitted ones', async ({ page, context }) => {
    await boot(page);
    dialogsOf(page, true);
    const { text } = await download(page, page.locator('#exportBtn'));

    {
      const fresh = await context.newPage();
      await bootWith(fresh, [], { clock: false });
      const seen = dialogsOf(fresh, true);
      await fresh.setInputFiles('#importFile', { name: 'todo-list.json', mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') });
      await expect(fresh.locator('#todoList .title')).toHaveText(['Inline', 'Stored', 'Plain']);
      expect(seen).toEqual([]); // an empty list: no questions
      const stored = JSON.parse(await rawTasks(fresh));
      expect(JSON.stringify(stored)).not.toMatch(/omitted/i);
      expect(stored[0].iconId).toMatch(/^f_[a-z0-9]+$/);
      expect(stored[0].attachments).toHaveLength(1);
      expect(stored[1]).not.toHaveProperty('iconId'); // the omitted icon has no reference
      expect(stored[1].attachments).toEqual([]);
      const files = await storedFiles(fresh);
      expect(files.find((f) => f.name === 'inline.txt').text).toBe('inline bytes');
      expect(files.find((f) => f.name === 'dot.png').base64).toBe(PNG_DATA.slice(PNG_DATA.indexOf(',') + 1));
      expect(files.map((f) => f.name).sort()).toEqual(['dot.png', 'inline.txt']);
    }
  });

  test('imported over a list that references files, it asks first, and Cancel changes nothing', async ({ page, context }) => {
    await boot(page);
    dialogsOf(page, true);
    const { text } = await download(page, page.locator('#exportBtn'));

    {
      const other = await context.newPage();
      await bootWith(other, [storedItem()], { files: FILES, clock: false });
      const before = await rawTasks(other);
      const seen = dialogsOf(other, (message) => message !== WORDS.importMarker);
      await other.setInputFiles('#importFile', { name: 'todo-list.json', mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') });
      await expect.poll(() => seen.length).toBe(2);
      expect(seen.map((d) => [d.type, d.message])).toEqual([['confirm', WORDS.overwrite], ['confirm', WORDS.importMarker]]);
      await other.waitForTimeout(500);
      expect(await rawTasks(other)).toBe(before);
      expect((await fileIds(other)).sort()).toEqual(['f_exatt001', 'f_exicon01']); // nothing was put, nothing was lost
    }
  });
});

test.describe('Export when a record read fails with file storage up', () => {
  test('a read that never settles: after its 5 s deadline Export asks the question (from the header and from the notice), and OK downloads the marker file; no page error', async ({ page }) => {
    // an inline item that can't move (every put fails) gives the notice a button; the stored item's icon read will never settle
    await bootWith(page, list(), { files: FILES, config: { putFail: 'all' }, clock: true });
    await setFake(page, { neverRead: true });
    const seen = dialogsOf(page, true);
    for (const control of [page.locator('#exportBtn'), noticeRow(page).locator('button')]) {
      seen.length = 0;
      const n = await fakeLog(page, 'neverTx');
      const downloaded = page.waitForEvent('download');
      await control.click();
      await expect.poll(() => fakeLog(page, 'neverTx')).toBeGreaterThan(n); // the icon's read started
      expect(seen).toEqual([]); // nothing is asked while the read is pending
      await page.clock.fastForward(5100); // its deadline
      const d = await downloaded;
      expect(d.suggestedFilename()).toBe('todo-list.json');
      expect(seen.map((x) => [x.type, x.message])).toEqual([['confirm', WORDS.exportWithout]]);
      const chunks = [];
      for await (const c of await d.createReadStream()) chunks.push(c);
      expectMarkerFile(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    }
  });

  // Changes on purpose in v1.1.4 (B35): a reader that fails with its own error no longer means that file storage is down. The files whose
  // bytes can't be read are left out with the marker, Export asks nothing, and one alert after the download names them.
  // (An encode that passes its deadline or is aborted still gets the question: bugs-o3 and export-unreadable.spec.js.)
  test('a record whose blob can\'t be read into a data URL (the FileReader fails): those files are left out with the marker, nothing is asked, and one alert after the download names them', async ({ page }) => {
    await bootWith(page, [storedItem(), task('t_e3', 'Plain')], { files: FILES });
    await page.evaluate(() => {
      FileReader.prototype.readAsDataURL = function () { setTimeout(() => this.onerror && this.onerror(new Event('error')), 0); };
    });
    const seen = dialogsOf(page, true);
    const { json } = await download(page, page.locator('#exportBtn'));
    await expect.poll(() => seen.length).toBe(1);
    expect(seen.map((d) => [d.type, d.message])).toEqual([['alert', WORDS.leftOut('stored.png, stored.txt')]]);
    expect(json.tasks[0].iconOmitted).toBe(true);
    for (const k of ['iconId', 'iconDataURL', 'iconName', 'iconType']) expect(json.tasks[0]).not.toHaveProperty(k);
    expect(json.tasks[0].attachments).toEqual([{ name: 'stored.txt', type: 'text/plain', omitted: true }]);
  });

  test('that export changes nothing in storage and the button is back', async ({ page }) => {
    await bootWith(page, [storedItem()], { files: FILES });
    await page.evaluate(() => {
      FileReader.prototype.readAsDataURL = function () { setTimeout(() => this.onerror && this.onerror(new Event('error')), 0); };
    });
    const before = await rawTasks(page);
    const seen = dialogsOf(page, true);
    const downloads = [];
    page.on('download', (d) => downloads.push(d.suggestedFilename()));
    await page.locator('#exportBtn').click();
    await expect.poll(() => seen.length).toBe(1);
    expect(seen[0].type).toBe('alert');
    await expect.poll(() => downloads).toEqual(['todo-list.json']); // (the alert comes after the download starts; its event may reach the test later)
    expect(await rawTasks(page)).toBe(before);
    expect((await fileIds(page)).sort()).toEqual(['f_exatt001', 'f_exicon01']);
    await expect(page.locator('#exportBtn')).toBeEnabled();
    await expect(page.locator('#exportBtn')).toHaveText('⭳ Export');
  });
});

test.describe('Export with file storage up', () => {
  test('writes no marker of its own, skips a missing record without a marker, passes inline data through, and drops a stored iconOmitted', async ({ page }) => {
    const items = [
      task('t_u1', 'Marker and a stored icon', { iconId: 'f_exicon01', iconOmitted: true }),
      task('t_u2', 'A stale marker, no icon', { iconOmitted: true }),
      task('t_u3', 'Missing records', { iconId: 'f_gone0001', attachments: [{ id: 'f_gone0002', name: 'gone.txt', type: 'text/plain' }] }),
      inlineItem(),
    ];
    await bootWith(page, items, { files: FILES });
    const seen = dialogsOf(page, true);
    const { json } = await exportJson(page);
    expect(seen).toEqual([]); // no question: file storage is up
    expect(JSON.stringify(json.tasks)).not.toMatch(/omitted/i);
    expect(json.tasks[0].iconDataURL).toBe(PNG_DATA); // the stored icon, with its data, and no iconOmitted
    expect(json.tasks[0].iconId).toBe('f_exicon01');
    expect(json.tasks[1]).not.toHaveProperty('iconOmitted');
    expect(json.tasks[2].attachments).toEqual([]); // a missing record is left out, no marker
    expect(json.tasks[2].iconId).toBe('f_gone0001');
    expect(json.tasks[3].iconDataURL).toBe(PNG_DATA);
    expect(json.tasks[3].attachments).toEqual(inlineItem().attachments);
    expect(await rawTasks(page)).toContain('"iconOmitted":true'); // storage still holds the markers: Export only leaves them out of its copy
  });

  test('an inline attachment with an id-less entry among stored ones keeps its place in the file', async ({ page }) => {
    const mixed = legacy('t_m1', 'Mixed', { atts: [{ name: 'first-inline.txt', text: 'first' }, { name: 'last-inline.txt', text: 'last' }] });
    mixed.attachments.splice(1, 0, { id: 'f_exatt001', name: 'stored.txt', type: 'text/plain' });
    await bootWith(page, [mixed], { files: FILES, config: { putFail: 'all' } });
    const { json } = await exportJson(page);
    expect(json.tasks[0].attachments.map((a) => a.name)).toEqual(['first-inline.txt', 'stored.txt', 'last-inline.txt']);
    expect(bytesOfDataURL(json.tasks[0].attachments[1].dataURL).toString('utf8')).toBe('stored attachment');
    expect(json.tasks[0].attachments[0]).toEqual(mixed.attachments[0]); // exactly as stored
    expect(json.tasks[0].attachments[2]).toEqual(mixed.attachments[2]);
    expect((await readFiles(page)).map((f) => f.id).sort()).toEqual(['f_exatt001', 'f_exicon01']);
  });
});
