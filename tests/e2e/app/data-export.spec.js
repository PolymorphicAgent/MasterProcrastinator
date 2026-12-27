// Export in the new app's real mode (v1.3.8, items 9, 10, 13, 22; roadmap sections 4.12, 4.13; owner decisions O3, U8, B7, D6): the Data tab's button, the toolbar's ⋯ item and
// Ctrl+S from anywhere are one export (the page's single-flight exporter), the "Include attachments in exports" switch decides the files, and an export that
// has to leave something out says so. Real mode at `/` with fixture data, no WebGL (`noWebGL`), the console guard with no allowance.
//
// Playwright's WebKit cannot store a Blob in IndexedDB: the profile's file records cannot be seeded there and the store opens read-only (`first-load`), so the tests that
// need stored files skip there (`NO_BLOB`), and E1, the one WebKit smoke case, runs reduced with an `untestable` annotation.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   E1  the exporter's `save` not called (no download); `exportFileName` given another date format
//   E2  `wireExportKey` without `preventDefault()` (the late window listener sees `defaultPrevented` false); Shift or Alt accepted by `exportKeyAllowed`; a field or dialog guard added
//   E3  the exporter's flag set after the first `await` (two downloads); the flag cleared before the export has finished
//   E4  the ⋯ item missing, or placed after Settings
//   E5  the switch's write dropped (the stored setting stays on); `includeAttachments` ignored by `io.exportData`
//   E6  `Export without files` calling `exportData()` without `withoutFiles` (the question comes back); Cancel exporting anyway
//   E7  `exportGaps` ignoring `skipped` (no dialog)

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { fakes } from '../classic/inline-support.js';
import {
  downloadOf, noWebGL, openData, seedApp, stampOf, storeIdle, storedSettings, taskDialog, untestable, waitBooted,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the profile's files can't be seeded and the store is read-only (first-load)";
const FIXTURE = 'v1-classic-shared-files';
/** The fixed clock of these tests: the file name's date. Local noon, so the local date is the same in every time zone. */
const TODAY = new Date(2026, 11, 19, 12, 0, 0);
const NAME = 'todo-list-2026-12-19.json';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const TXT = (text) => `data:text/plain;base64,${Buffer.from(text, 'utf8').toString('base64')}`;

const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const exportButton = (dialog) => dialog.getByRole('button', { name: /^(Export all tasks|Exporting…)/ });

/** Slow every `Blob.arrayBuffer` of the page by `ms` (the export's file reads), so a started export stays running long enough to be seen. */
const slowReads = (page, ms) => page.addInitScript((delay) => {
  const original = Blob.prototype.arrayBuffer;
  Blob.prototype.arrayBuffer = function slowed(...args) {
    return new Promise((resolve, reject) => setTimeout(() => original.apply(this, args).then(resolve, reject), delay));
  };
}, ms);

/** Seed the fixture and open `/` (clock fixed to TODAY), once ready. Resolves the seeded list. */
async function open(page, { local = {}, config = null, slow = 0 } = {}) {
  const { list } = await seedApp(page, FIXTURE, { local });
  if (config !== null) await fakes(page, config);
  if (slow > 0) await slowReads(page, slow);
  await page.clock.setFixedTime(TODAY);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  return list;
}

/** Whether the page's exporter is running (its flag is set synchronously by a click or a key). */
const running = (page) => page.evaluate(async () => {
  const { boot } = await import('/src/main.js');
  return (await boot).exporter.running();
});

/** Count the downloads of `page` (a counter that only grows). */
function countDownloads(page) {
  const seen = [];
  page.on('download', (d) => seen.push(d.suggestedFilename()));
  return seen;
}

test('E1. the Data tab exports every task with its files inlined, named by the day, and says so @smoke', async ({ page }, testInfo) => {
  const list = await open(page);
  const dialog = await openData(page, 'export');
  await expect(exportButton(dialog)).toContainText(NAME); // the file name, in the button's small text
  if (testInfo.project.name === 'webkit') {
    // the files could not be seeded: the references point at nothing, the store is read-only and the export still saves the list
    untestable(testInfo, NO_BLOB);
    const got = await downloadOf(page, () => exportButton(dialog).click());
    expect(got.name).toBe(NAME);
    expect(JSON.parse(got.text).tasks.map((t) => t.id)).toEqual(list.map((t) => t.id));
    return;
  }
  const got = await downloadOf(page, () => exportButton(dialog).click());
  expect(got.name).toBe(NAME);
  const file = JSON.parse(got.text);
  expect(file.format).toBe('master-procrastinator');
  expect(file.version).toBe(2);
  expect(file.app).toBe(stampOf().version);
  expect(file.exportedAt).toBe(TODAY.toISOString());
  expect(file.tasks.map((t) => t.id)).toEqual(list.map((t) => t.id));
  // the stored files are inlined as data URLs (the attachments' ids are gone; the icon's `iconId` stays beside its data, as in every export)
  const [first, second, third] = file.tasks;
  expect(first.iconDataURL).toBe(PNG);
  expect(first.attachments.map((a) => ({ name: a.name, dataURL: a.dataURL }))).toEqual([
    { name: 'shared.txt', dataURL: TXT('shared bytes') },
    { name: 'solo.txt', dataURL: TXT('solo bytes') },
  ]);
  expect(second.attachments.map((a) => a.dataURL)).toEqual([TXT('shared bytes')]);
  expect(third.iconDataURL).toBe(PNG);
  expect(JSON.stringify(file.tasks.flatMap((t) => t.attachments)), 'an attachment carries its bytes, not an id').not.toMatch(/"id"|f_(sharedatt|solo0001)/);
  for (const key of ['tiles', 'defaults', 'themes', 'settings']) expect(file, `the v2 file has ${key}`).toHaveProperty(key);
  await expect(toastOf(page)).toHaveText(`Exported ${NAME}`);
  await expect(exportButton(dialog)).toHaveText(/^Export all tasks/);
});

test('E2. Ctrl+S exports from the page, a text field and a dialog, and nothing but Ctrl+S does', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await open(page, { slow: 400 });
  const downloads = countDownloads(page);
  // a listener added after the app's (a `window` listener runs in the order they were added): it sees what the app did to the event
  await page.evaluate(() => {
    window.__keys = [];
    window.addEventListener('keydown', (e) => window.__keys.push({ key: e.key, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey, prevented: e.defaultPrevented }));
  });
  await page.evaluate(() => document.body.focus());
  // (the modifier's own keydown is dropped: only the key's)
  const keysOf = () => page.evaluate(() => window.__keys.splice(0).filter((k) => k.key !== 'Control' && k.key !== 'Shift' && k.key !== 'Alt'));
  const press = (combo) => downloadOf(page, () => page.keyboard.press(combo));

  // 1. from the page itself
  expect((await press('Control+s')).name).toBe(NAME);
  expect(await keysOf()).toEqual([{ key: 's', ctrl: true, shift: false, alt: false, prevented: true }]);
  await expect(toastOf(page)).toHaveText(`Exported ${NAME}`);

  // 2. from the search field
  await page.getByRole('button', { name: 'More options', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Search tasks…/ }).click();
  const search = page.getByRole('searchbox', { name: 'Search tasks', exact: true });
  await search.fill('abc');
  await expect(search).toBeFocused();
  await expect.poll(() => running(page)).toBe(false);
  await keysOf();
  expect((await press('Control+s')).name).toBe(NAME);
  expect((await keysOf()).at(-1)).toMatchObject({ key: 's', ctrl: true, prevented: true });
  await expect(search).toHaveValue('abc'); // the key typed nothing
  await expect.poll(() => running(page)).toBe(false);

  // 3. from the task dialog's description (the key does not close or change it)
  await search.fill('');
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('n');
  const task = taskDialog(page);
  await expect(task).toBeVisible();
  const description = task.getByRole('textbox', { name: /^Description/ });
  await description.fill('draft');
  await expect(description).toBeFocused();
  await keysOf();
  expect((await press('Control+s')).name).toBe(NAME);
  expect((await keysOf()).at(-1)).toMatchObject({ key: 's', ctrl: true, prevented: true });
  await expect(task).toBeVisible();
  await expect(description).toHaveValue('draft');
  await page.keyboard.press('Escape');
  await expect(task).toHaveCount(0);
  await expect.poll(() => running(page)).toBe(false);

  // 4. over Settings
  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(settings).toBeVisible();
  await keysOf();
  expect((await press('Control+s')).name).toBe(NAME);
  expect((await keysOf()).at(-1)).toMatchObject({ key: 's', ctrl: true, prevented: true });
  await expect(settings).toBeVisible();
  await expect.poll(() => running(page)).toBe(false);
  expect(downloads).toEqual([NAME, NAME, NAME, NAME]);

  // 5. the keys that are not Ctrl+S: nothing starts (the exporter's flag is set in the key's own task), and the browser's own meaning is left alone
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await keysOf();
  for (const combo of ['Control+Shift+S', 'Control+Alt+s', 's', 'Control+a']) {
    await page.keyboard.press(combo);
    expect(await running(page), `${combo} starts no export`).toBe(false);
  }
  const rest = await keysOf();
  expect(rest.map((k) => k.prevented), 'the app prevents none of them').toEqual([false, false, false, false]);
  expect(rest.map((k) => k.key.toLowerCase())).toEqual(['s', 's', 's', 'a']);
  await storeIdle(page);
  expect(downloads, 'no download besides the four Ctrl+S').toHaveLength(4);
});

test('E3. one click, one download: a second request while an export runs is ignored (O3)', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await open(page, { slow: 300 });
  const downloads = countDownloads(page);
  const dialog = await openData(page, 'export');
  const button = exportButton(dialog);

  // two clicks in one task: the flag is set in the first synchronous step of the first
  await button.evaluate((el) => { el.click(); el.click(); });
  await expect(button).toHaveText(/^Exporting…/);
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  await expect(button).toHaveAccessibleDescription('An export is running.');
  expect(await running(page)).toBe(true);
  // a click and Ctrl+S meanwhile, and the ⋯ item (disabled with the same reason)
  await button.evaluate((el) => el.click());
  await page.keyboard.press('Control+s');
  await expect.poll(() => downloads.length).toBe(1);
  await expect(button).toHaveText(/^Export all tasks/);
  await expect(button).not.toHaveAttribute('aria-disabled', 'true');
  expect(await running(page)).toBe(false);
  await storeIdle(page);
  expect(downloads).toEqual([NAME]);

  // a click, then Ctrl+S
  await button.evaluate((el) => el.click());
  await expect(button).toHaveText(/^Exporting…/);
  await page.keyboard.press('Control+s');
  await expect.poll(() => downloads.length).toBe(2);
  await expect(button).toHaveText(/^Export all tasks/);

  // the ⋯ item while a Data-tab export runs is disabled with the reason, and while it runs a key press does nothing
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press('Control+s');
  await expect.poll(() => running(page)).toBe(true);
  await page.getByRole('button', { name: 'More options', exact: true }).click();
  const item = page.getByRole('menuitem', { name: /^Export all tasks/ });
  await expect(item).toHaveAttribute('aria-disabled', 'true');
  await expect(item).toHaveAttribute('title', 'An export is running.');
  await item.click({ force: true });
  await page.keyboard.press('Escape');
  await expect.poll(() => downloads.length).toBe(3);
  await expect.poll(() => running(page)).toBe(false);

  // the item exports when nothing runs: the third request of this test, the ⋯ menu's
  await page.getByRole('button', { name: 'More options', exact: true }).click();
  const free = page.getByRole('menuitem', { name: /^Export all tasks/ });
  await expect(free).not.toHaveAttribute('aria-disabled', 'true');
  await free.click();
  await expect.poll(() => downloads.length).toBe(4);
  await storeIdle(page);
  expect(downloads).toEqual([NAME, NAME, NAME, NAME]);
});

// Changes on purpose in v1.9.0: Send feedback follows Settings, so the menu has seven items and End reaches it.
test('E4. the ⋯ menu has seven items and "Export all tasks" comes before Settings, by mouse and by keyboard', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await open(page);
  const menuItems = () => page.getByRole('menuitem');
  const more = page.getByRole('button', { name: 'More options', exact: true });

  await more.click();
  // Changes on purpose in v1.4.3: Select items (hint "multi-select") joins the menu first, so there are six `menuitem`s and every index below is one further (five before)
  await expect(menuItems()).toHaveCount(7);
  const names = (await menuItems().allTextContents()).map((n) => n.replace(/\s+/g, ' ').trim());
  expect(names[0]).toBe('Select itemsmulti-select');
  expect(names.slice(1, 4)).toEqual(['Search tasks… search bar', 'Filter… by type', 'Sort… manual by default'].map((n) => n.replace('… ', '…')));
  expect(names[4]).toMatch(/^Export all tasks\s?Ctrl\+S$/);
  expect(names[5]).toBe('Settings');
  expect(names[6]).toBe('Send feedback'); // Changes on purpose in v1.9.0
  // Changes on purpose in v1.4.1: the menu starts with the checkbox "Show date created" (a `menuitemcheckbox`, not counted above) and a separator, so
  // there are two separators (one after it, one before Export all tasks)
  await expect(page.getByRole('menuitemcheckbox', { name: 'Show date created', exact: true })).toHaveCount(1);
  await expect(page.getByRole('separator')).toHaveCount(2);

  // by mouse
  const byMouse = await downloadOf(page, () => page.getByRole('menuitem', { name: /^Export all tasks/ }).click());
  expect(byMouse.name).toBe(NAME);
  await expect(page.getByRole('menu')).toHaveCount(0);

  // by keyboard: End goes to Send feedback (v1.9.0), ArrowUp to Settings, ArrowUp to Export all tasks, Enter exports
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(menuItems()).toHaveCount(7);
  await page.keyboard.press('End');
  await expect(page.getByRole('menuitem', { name: 'Send feedback', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('menuitem', { name: 'Settings', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('menuitem', { name: /^Export all tasks/ })).toBeFocused();
  const byKey = await downloadOf(page, () => page.keyboard.press('Enter'));
  expect(byKey.name).toBe(NAME);
});

test('E5. "Include attachments in exports" (B7, D6): off puts markers in the file and is stored; on puts the files back', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await open(page);
  let dialog = await openData(page, 'export');
  const attach = dialog.getByRole('switch', { name: 'Include attachments in exports', exact: true });
  await expect(attach).toBeChecked(); // the default is on
  expect(await storedSettings(page)).toBeNull(); // showing it wrote nothing

  await attach.click();
  await expect(attach).not.toBeChecked();
  await expect.poll(async () => (await storedSettings(page))?.includeAttachments).toBe(false);

  // the stored value survives a reload and the switch shows it
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  dialog = await openData(page, 'export');
  const attachAgain = dialog.getByRole('switch', { name: 'Include attachments in exports', exact: true });
  await expect(attachAgain).not.toBeChecked();

  const off = await downloadOf(page, () => exportButton(dialog).click());
  const offFile = JSON.parse(off.text);
  const [first, second, third] = offFile.tasks;
  expect(first.attachments.every((a) => a.dataURL === undefined && a.omitted === true)).toBe(true);
  expect(first.attachments.map((a) => a.name)).toEqual(['shared.txt', 'solo.txt']);
  expect(second.attachments.every((a) => a.omitted === true)).toBe(true);
  expect(first.iconOmitted).toBe(true);
  expect(third.iconOmitted).toBe(true);
  expect(first.iconDataURL).toBeUndefined();
  await expect(toastOf(page)).toHaveText(`Exported ${NAME} (without attachments)`);

  await attachAgain.click();
  await expect(attachAgain).toBeChecked();
  await expect.poll(async () => (await storedSettings(page))?.includeAttachments).toBe(true);
  const on = JSON.parse((await downloadOf(page, () => exportButton(dialog).click())).text);
  expect(on.tasks[0].iconDataURL).toBe(PNG);
  expect(on.tasks[0].attachments.map((a) => a.dataURL)).toEqual([TXT('shared bytes'), TXT('solo bytes')]);
  expect(JSON.stringify(on.tasks)).not.toContain('omitted');
});

test('E6. with file storage down the export asks first: Cancel exports nothing, "Export without files" leaves placeholders', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  // a migrated profile (no pre2 is needed, so the store opens writable) whose file store fails to open: the list shows, the files can't be read
  const build = stampOf();
  await open(page, { local: { 'hw.schema': '2', 'mp.lastBackupBuild': build.build, 'mp.lastBackupVersion': build.version }, config: { openMode: 'fail' } });
  const down = page;
  await expect(down.locator('#notices')).toContainText("File storage isn't available");
  const downloads = countDownloads(down);

  await down.keyboard.press('Control+s');
  const question = down.getByRole('dialog', { name: "File storage isn't available", exact: true });
  await expect(question).toBeVisible();
  await expect(question).toContainText('Export your tasks without their stored files? Icons and attachments become placeholders that an import leaves out.');
  expect(await running(down), 'the flag stays set while the question is open').toBe(true);
  await question.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect.poll(() => running(down)).toBe(false);
  expect(downloads).toEqual([]);

  await down.keyboard.press('Control+s');
  await expect(question).toBeVisible();
  const got = await downloadOf(down, () => question.getByRole('button', { name: 'Export without files', exact: true }).click());
  expect(got.name).toBe(NAME);
  const file = JSON.parse(got.text);
  expect(file.tasks).toHaveLength(3);
  expect(file.tasks[0].iconOmitted).toBe(true);
  expect(file.tasks[0].attachments.every((a) => a.omitted === true && a.dataURL === undefined)).toBe(true);
  await expect(toastOf(down)).toHaveText(`Exported ${NAME} (without attachments)`);
  await expect.poll(() => running(down)).toBe(false);
  expect(downloads).toEqual([NAME]);
});

test('E7. a saved group that can not be read is left out of the export, and a dialog says which', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await open(page, { local: { 'mp.tiles': '{"colors": ["#fff"' } });
  const dialog = await openData(page, 'export');
  const got = await downloadOf(page, () => exportButton(dialog).click());
  expect(got.name).toBe(NAME);
  const file = JSON.parse(got.text);
  expect(file).not.toHaveProperty('tiles');
  expect(file.tasks).toHaveLength(3);
  const gaps = page.getByRole('dialog', { name: 'Exported, with gaps', exact: true });
  await expect(gaps).toBeVisible();
  await expect(gaps).toContainText("Your saved tiles can't be read, so the export leaves them out. Use Export raw data in the notice to keep them.");
  await expect(gaps).not.toContainText('These files');
  await gaps.locator('button.primary-btn', { hasText: 'Close' }).click();
  await expect(gaps).toHaveCount(0);
  // the key of the unreadable group is still stored as it was
  expect((await readLocal(page, ['mp.tiles']))['mp.tiles']).toBe('{"colors": ["#fff"');
});
