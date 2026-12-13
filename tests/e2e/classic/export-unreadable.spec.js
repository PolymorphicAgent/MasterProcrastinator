// v1.1.4, B35 (item 21): one stored file whose bytes can't be read no longer blocks a full export.
//
// Before, any failure to read a stored file was taken for file storage being down: Export asked "File storage isn't available ...
// Export your tasks without them?", and OK wrote the marker for every stored file, so one bad file (a damaged blob, in Chromium's blob
// storage a NotReadableError under load) cost the backup all the others, and Cancel gave no backup at all.
//
// Now an encode (`blobToDataURL`) that rejects with a name that is neither TimeoutError nor AbortError (the reader's own `error`) leaves
// that one file out with v2's marker (§4.13): an icon gets `iconOmitted: true` and loses iconId, iconDataURL, iconName and iconType; an
// attachment becomes { name, type, omitted: true }. Export goes on with the next file and asks nothing; after the download one alert names
// the files left out. A record read that fails, an encode that passes its deadline or is aborted, and a store that is down still get
// the files question. Export never writes storage.
//
// The tests store Blobs, so they run in the Chromium projects (desktop, tablet, mobile): WebKit on Windows can't store a Blob.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { bytesOfDataURL } from './files-support.js';
import { fileIds } from './queue-support.js';
import { task } from './store-support.js';
import { PNG_DATA, WORDS, bootWith, dialogsOf, rawTasks } from './inline-support.js';

guard();

const BAD_SIZE = 18; // the sizes tell the files apart in the page's fake reader: good.txt is 10 bytes, bad.txt 18, worse.txt 22 (the icon has its own)
const FILES = [
  { id: 'f_unricon1', name: 'stored.png', type: 'image/png', dataURL: PNG_DATA },
  { id: 'f_unrgood1', name: 'good.txt', type: 'text/plain', text: 'good bytes' },
  { id: 'f_unrbad01', name: 'bad.txt', type: 'text/plain', text: 'unreadable content' },
  { id: 'f_unrworse', name: 'worse.txt', type: 'text/plain', text: 'even worse content....' },
];
const att = (id, name) => ({ id, name, type: 'text/plain' });
const LIST = () => [
  task('t_u1', 'First', { iconId: 'f_unricon1', attachments: [att('f_unrgood1', 'good.txt')] }),
  task('t_u2', 'Second', { attachments: [att('f_unrbad01', 'bad.txt')] }),
];

/** From now on the page's reader fails with a NotReadableError for a blob of one of the `sizes`, and reads every other blob as usual. */
const failForSizes = (page, sizes) => page.evaluate((bad) => {
  const read = FileReader.prototype.readAsDataURL;
  FileReader.prototype.readAsDataURL = function (blob) {
    if (!bad.includes(blob.size)) return read.call(this, blob);
    setTimeout(() => {
      Object.defineProperty(this, 'error', { value: new DOMException('The requested file could not be read', 'NotReadableError'), configurable: true });
      if (this.onerror) this.onerror(new Event('error'));
    }, 0);
  };
}, sizes);

/** Click Export, collect the download (parsed). */
async function exportOnce(page) {
  const [d] = await Promise.all([page.waitForEvent('download'), page.locator('#exportBtn').click()]);
  const chunks = [];
  for await (const c of await d.createReadStream()) chunks.push(c);
  const text = Buffer.concat(chunks).toString('utf8');
  return { name: d.suggestedFilename(), text, json: JSON.parse(text) };
}

test('one file whose bytes can\'t be read is left out with the marker, nothing is asked, and one alert names it after the download', async ({ page }) => {
  await bootWith(page, LIST(), { files: FILES });
  await failForSizes(page, [BAD_SIZE]);
  const seen = dialogsOf(page, true);
  const before = await rawTasks(page);
  const { name, json } = await exportOnce(page);
  expect(name).toBe('todo-list.json');

  // the icon and good.txt hold their data; bad.txt is a marker with the item's name and type
  const [first, second] = json.tasks;
  expect(first.iconDataURL).toBe(PNG_DATA);
  expect(first.iconName).toBe('stored.png');
  expect(first).not.toHaveProperty('iconOmitted');
  expect(first.attachments).toHaveLength(1);
  expect(first.attachments[0]).toMatchObject({ name: 'good.txt', type: 'text/plain' });
  expect(bytesOfDataURL(first.attachments[0].dataURL).toString('utf8')).toBe('good bytes');
  expect(second.attachments).toEqual([{ name: 'bad.txt', type: 'text/plain', omitted: true }]);

  // nothing was asked before the download; one alert after it names the file
  await expect.poll(() => seen.length).toBe(1);
  expect(seen[0]).toEqual({ type: 'alert', message: WORDS.leftOut('bad.txt') });

  // an export changes nothing: the list and the files are as they were, and the button is back
  expect(await rawTasks(page)).toBe(before);
  expect((await fileIds(page)).sort()).toEqual(['f_unrbad01', 'f_unrgood1', 'f_unricon1', 'f_unrworse']);
  await expect(page.locator('#exportBtn')).toBeEnabled();
  await expect(page.locator('#exportBtn')).toHaveText('⭳ Export');
});

test('an icon and two attachments that can\'t be read are all left out, named in order after the download, and the readable ones stay', async ({ page }) => {
  // the icon is 70 bytes in the fake's terms: its size is read from the record in the page
  const list = [
    task('t_u1', 'First', { iconId: 'f_unricon1', attachments: [att('f_unrgood1', 'good.txt'), att('f_unrbad01', 'bad.txt'), att('f_unrworse', 'worse.txt')] }),
  ];
  await bootWith(page, list, { files: FILES });
  const iconSize = await page.evaluate(() => new Promise((resolve) => {
    const open = indexedDB.open('masterProcrastinator', 1);
    open.onsuccess = () => { const r = open.result.transaction('files').objectStore('files').get('f_unricon1'); r.onsuccess = () => resolve(r.result.blob.size); };
  }));
  await failForSizes(page, [iconSize, BAD_SIZE, 22]);
  const seen = dialogsOf(page, true);
  const { json } = await exportOnce(page);
  const [t] = json.tasks;
  expect(t.iconOmitted).toBe(true);
  for (const k of ['iconId', 'iconDataURL', 'iconName', 'iconType']) expect(t).not.toHaveProperty(k);
  expect(t.attachments.map((a) => [a.name, 'dataURL' in a, a.omitted ?? false])).toEqual([['good.txt', true, false], ['bad.txt', false, true], ['worse.txt', false, true]]);
  await expect.poll(() => seen.length).toBe(1);
  expect(seen[0]).toEqual({ type: 'alert', message: WORDS.leftOut('stored.png, bad.txt, worse.txt') });
});

test('a record read that fails still gets the files question: OK writes the markers for every stored file', async ({ page }) => {
  await bootWith(page, LIST(), { files: FILES });
  await page.evaluate(() => {
    const original = window.getFileRecord;
    window.getFileRecord = async function (id) {
      if (id === 'f_unrbad01') throw new DOMException('Simulated failure of the record read', 'UnknownError');
      return original.apply(this, arguments);
    };
  });
  const seen = dialogsOf(page, true);
  const { json } = await exportOnce(page);
  expect(seen.map((d) => [d.type, d.message])).toEqual([['confirm', WORDS.exportWithout]]); // the question only: no list of unreadable files
  expect(json.tasks[0].iconOmitted).toBe(true);
  expect(json.tasks[0].attachments).toEqual([{ name: 'good.txt', type: 'text/plain', omitted: true }]);
  expect(json.tasks[1].attachments).toEqual([{ name: 'bad.txt', type: 'text/plain', omitted: true }]);
});

test('an encode that is aborted still gets the files question, and so does one that never settles (after its deadline)', async ({ page }) => {
  await bootWith(page, LIST(), { files: FILES, clock: true });
  await page.evaluate(() => {
    FileReader.prototype.readAsDataURL = function () { setTimeout(() => this.onabort && this.onabort(new Event('abort')), 0); };
  });
  const seen = dialogsOf(page, false); // Cancel: nothing is exported
  const downloads = [];
  page.on('download', (d) => downloads.push(d.suggestedFilename()));
  await page.locator('#exportBtn').click();
  await expect.poll(() => seen.length).toBe(1);
  expect(seen[0]).toEqual({ type: 'confirm', message: WORDS.exportWithout });
  await expect(page.locator('#exportBtn')).toBeEnabled();

  await page.evaluate(() => { FileReader.prototype.readAsDataURL = function () {}; }); // never settles
  await page.locator('#exportBtn').click();
  await expect(page.locator('#exportBtn')).toBeDisabled();
  await page.clock.fastForward(5100);
  await expect.poll(() => seen.length).toBe(2);
  expect(seen[1]).toEqual({ type: 'confirm', message: WORDS.exportWithout });
  await page.waitForTimeout(300);
  expect(downloads).toEqual([]);
});
