// O3 (= B16): "export needs two clicks". Nobody has reproduced the owner's report yet (v1.1.4's Log records a timeboxed attempt
// on large fixtures). What the code does show: the export handler is a plain async function, so there is no busy state
// and no single-flight: every click starts a full export, and clicks made while one is still encoding each end in a
// download of their own. v1.1.4 makes export single-flight (the button is disabled and reads "Exporting…" while files
// are encoded, and one click gives one download). Fixed in v1.1.4 (item 18); the two tests below were test.fail()s until then.
//
// The fixture has a 4 MB attachment, and an init script slows FileReader.readAsDataURL (the encoder classic uses) by
// 700 ms, so that the busy window is long enough to observe on any machine.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { gotoClassic } from './ready.js';
import { WORDS, bootWith, dialogsOf, legacy } from './inline-support.js';
import { LOADED, seedSealed, task as listTask, waitForLoaded } from './store-support.js';
import { exportJson } from './files-support.js';
import { classicVersion } from '../../helpers/classic-version.js';

guard();

const task = {
  id: 't_o3',
  title: 'Big attachment',
  due: '',
  description: '',
  color: '#6d28d9',
  iconId: null,
  attachments: [{ id: 'f_o3big', name: 'big.bin', type: 'application/octet-stream' }],
  completed: false,
  createdAt: 1767225600000,
};

async function boot(page) {
  await page.addInitScript(() => {
    const read = FileReader.prototype.readAsDataURL;
    FileReader.prototype.readAsDataURL = function (blob) {
      setTimeout(() => read.call(this, blob), 700);
    };
  });
  await seed(page, {
    local: { noFirstVisit: 'true', lastLoadedVersion: classicVersion(), 'hw.tasks': [task] },
    files: [{ id: 'f_o3big', name: 'big.bin', type: 'application/octet-stream', bytes: new Uint8Array(4 * 1024 * 1024) }],
  });
  await gotoClassic(page);
  await expect(page.locator('.todo-item')).toHaveCount(1);
}

test('B16 (O3): while an export is encoding, the Export button is disabled and says so, and it comes back with its text', async ({ page }) => {
  const downloads = [];
  page.on('download', (d) => downloads.push(d.suggestedFilename()));
  await boot(page);
  await expect(page.locator('#exportBtn')).toHaveText('⭳ Export');
  await page.locator('#exportBtn').click();
  await expect(page.locator('#exportBtn')).toBeDisabled({ timeout: 500 });
  await expect(page.locator('#exportBtn')).toHaveText('Exporting…', { timeout: 500 });
  await expect.poll(() => downloads.length, { timeout: 10_000 }).toBe(1);
  await expect(page.locator('#exportBtn')).toBeEnabled();
  await expect(page.locator('#exportBtn')).toHaveText('⭳ Export');
});

test('B16 (O3): two clicks on Export in quick succession give one download', async ({ page }) => {
  const downloads = [];
  page.on('download', (d) => downloads.push(d.suggestedFilename()));
  await boot(page);
  await page.locator('#exportBtn').evaluate((btn) => {
    btn.click();
    btn.click();
  });
  await expect.poll(() => downloads.length, { timeout: 10_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(2000); // long enough for a second export (700 ms of encoding each) to land if one was started

  expect(downloads).toEqual(['todo-list.json']);
});

// ---- v1.1.4 (item 18): single flight, on every exit, and the encode always ends ----

const MB = 1024 * 1024;
const exportButton = (page) => page.locator('#exportBtn');
const LABEL = '⭳ Export';
const storedTask = (id, title, fileIds) => listTask(id, title, { attachments: fileIds.map((f) => ({ id: f, name: `${f}.bin`, type: 'application/octet-stream' })) });
const downloadsOf = (page) => { const names = []; page.on('download', (d) => names.push(d.suggestedFilename())); return names; };
/** An encode that never settles, as a FileReader whose read never starts. */
const neverReads = (page) => page.evaluate(() => { FileReader.prototype.readAsDataURL = function () {}; });

test('B16 (O3): one click gives one download with attachments of tens of MB (a double click through the DOM too)', async ({ page }) => {
  test.setTimeout(120_000);
  const downloads = downloadsOf(page);
  await seedSealed(page, [storedTask('t_big', 'Big', ['f_big1', 'f_big2'])], {
    files: [
      { id: 'f_big1', name: 'f_big1.bin', type: 'application/octet-stream', bytes: new Uint8Array(24 * MB).fill(7) },
      { id: 'f_big2', name: 'f_big2.bin', type: 'application/octet-stream', bytes: new Uint8Array(20 * MB).fill(9) },
    ],
  });
  await gotoClassic(page);
  await waitForLoaded(page);
  await exportButton(page).evaluate((btn) => { btn.click(); btn.click(); });
  await expect(exportButton(page)).toBeDisabled();
  await expect.poll(() => downloads.length, { timeout: 60_000 }).toBeGreaterThan(0);
  await expect(exportButton(page)).toBeEnabled({ timeout: 30_000 });
  await page.waitForTimeout(1500); // a second export, if one had started, would land by now
  expect(downloads).toEqual(['todo-list.json']);
  await page.locator('#exportBtn').click(); // the button works again: a second, deliberate click gives a second download
  await expect.poll(() => downloads.length, { timeout: 60_000 }).toBe(2);
});

test('B16 (O3): the header\'s and the notice\'s buttons are one flight: a click on the other while one runs does nothing, and each works in turn', async ({ page }) => {
  const downloads = downloadsOf(page);
  // an inline item that can't move (every put fails) gives the notice its Export button
  await bootWith(page, [legacy('t_e1', 'Inline', { atts: [{ name: 'inline.txt', text: 'inline bytes' }] }), storedTask('t_e2', 'Stored', ['f_o3a'])],
    { files: [{ id: 'f_o3a', name: 'f_o3a.bin', type: 'application/octet-stream', text: 'stored' }], config: { putFail: 'all' } });
  const notice = page.locator('#notice [data-notice="inline"] button');
  await expect(notice).toHaveCount(1);
  await page.evaluate(() => {
    const read = FileReader.prototype.readAsDataURL;
    FileReader.prototype.readAsDataURL = function (blob) { setTimeout(() => read.call(this, blob), 700); };
  });
  await exportButton(page).click();
  await expect(exportButton(page)).toBeDisabled();
  await notice.click(); // during the header's run: nothing
  await expect.poll(() => downloads.length, { timeout: 10_000 }).toBe(1);
  await expect(exportButton(page)).toBeEnabled();
  await page.waitForTimeout(1800);
  expect(downloads).toEqual(['todo-list.json']);
  await expect(notice).toHaveText('Export'); // the notice's button is never relabelled
  await expect(notice).toBeEnabled();
  await notice.click(); // in turn: the notice's own run
  await expect.poll(() => downloads.length, { timeout: 10_000 }).toBe(2);
  await expect(exportButton(page)).toHaveText(LABEL);
  await exportButton(page).click();
  await expect.poll(() => downloads.length, { timeout: 10_000 }).toBe(3);
});

test('B16 (O3): after Cancel at the files question the button is enabled with its text, and the next click asks again', async ({ page }) => {
  await bootWith(page, [storedTask('t_q', 'Stored', ['f_o3q'])], { files: [{ id: 'f_o3q', name: 'f_o3q.bin', type: 'application/octet-stream', text: 'stored' }], config: { openMode: 'fail' } });
  const seen = dialogsOf(page, false);
  const downloads = downloadsOf(page);
  for (let n = 1; n <= 2; n++) {
    await exportButton(page).click();
    await expect.poll(() => seen.length).toBe(n);
    expect(seen[n - 1]).toEqual({ type: 'confirm', message: WORDS.exportWithout });
    await expect(exportButton(page)).toBeEnabled();
    await expect(exportButton(page)).toHaveText(LABEL);
  }
  await page.waitForTimeout(300);
  expect(downloads).toEqual([]);
});

test('B16 (O3): after the unreadable alert the button is enabled with its text, and the next click alerts again', async ({ page }) => {
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: LOADED, 'hw.tasks': '[{"id":"t_x","tit' } });
  const seen = dialogsOf(page, true);
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  for (let n = 1; n <= 2; n++) {
    await exportButton(page).click();
    await expect.poll(() => seen.length).toBe(n);
    expect(seen[n - 1].type).toBe('alert');
    await expect(exportButton(page)).toBeEnabled();
    await expect(exportButton(page)).toHaveText(LABEL);
  }
});

test('B16 (O3): after a failure the button is back (the alert comes first) and a second click downloads', async ({ page }) => {
  await bootWith(page, [listTask('t_f', 'Plain')]);
  const seen = dialogsOf(page, true);
  const downloads = downloadsOf(page);
  await page.evaluate(() => {
    window.__build = window.buildExportTasks;
    window.buildExportTasks = async () => { throw new Error('boom'); };
  });
  await exportButton(page).click();
  await expect.poll(() => seen.length).toBe(1);
  expect(seen[0]).toEqual({ type: 'alert', message: 'Export failed: boom' });
  await expect(exportButton(page)).toBeEnabled();
  await expect(exportButton(page)).toHaveText(LABEL);
  await page.evaluate(() => { window.buildExportTasks = window.__build; });
  await exportButton(page).click();
  await expect.poll(() => downloads.length).toBe(1);
});

test('B16 (O3): an encode that never settles ends after its deadline with the files question; Cancel and OK both bring the button back', async ({ page }) => {
  await bootWith(page, [storedTask('t_n', 'Stored', ['f_o3n'])], { files: [{ id: 'f_o3n', name: 'f_o3n.bin', type: 'application/octet-stream', text: 'stored' }], clock: true });
  let answerWith = false;
  const seen = dialogsOf(page, () => answerWith);
  const downloads = downloadsOf(page);
  await neverReads(page);
  for (const accept of [false, true]) {
    answerWith = accept;
    const asked = seen.length;
    await exportButton(page).click();
    await expect(exportButton(page)).toBeDisabled();
    await expect(exportButton(page)).toHaveText('Exporting…');
    await page.waitForTimeout(200);
    expect(seen.length).toBe(asked); // nothing is asked while the read is pending
    await page.clock.fastForward(5100); // its deadline (5 s for a file of a few bytes)
    await expect.poll(() => seen.length).toBe(asked + 1);
    expect(seen[asked]).toEqual({ type: 'confirm', message: WORDS.exportWithout });
    await expect(exportButton(page)).toBeEnabled();
    await expect(exportButton(page)).toHaveText(LABEL);
  }
  await expect.poll(() => downloads.length).toBe(1); // OK downloaded the marker file; Cancel before it downloaded nothing
});

test('B16 (O3): after a download a second click downloads again', async ({ page }) => {
  await bootWith(page, [listTask('t_d', 'Plain')]);
  await exportJson(page);
  await expect(exportButton(page)).toBeEnabled();
  await expect(exportButton(page)).toHaveText(LABEL);
  const { json } = await exportJson(page);
  expect(json.tasks.map((t) => t.title)).toEqual(['Plain']);
});
