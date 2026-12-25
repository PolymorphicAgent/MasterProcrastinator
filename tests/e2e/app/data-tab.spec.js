// The Data tab's own controls in the new app's real mode (v1.3.8, items 13, 15, 17; roadmap sections 4.9, 4.12, 5; owner decisions S1, S5, D6, D31): its sections in order, the
// storage readout and the persistent-storage request, Clear completed with its Undo, and the gates of every control per store state. (Export, Import and the backups have their own
// specs: data-export, data-import, data-backups.) Real mode at `/` with fixture data, no WebGL (`noWebGL`), the console guard with no allowance.
//
// Playwright's WebKit cannot store a Blob in IndexedDB: the store opens read-only (`first-load`) there. T1 runs in WebKit and Firefox (the sections do not need a writable store);
// the tests that write or need a writable store skip in WebKit (`NO_BLOB`); T2's readout is tested in the three Chromium projects only (its fake replaces `navigator.storage`
// and Firefox's own never-settling `persist()` is simulated by the fake).
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   T1  `SECTION_TITLES` reordered; the copy row drawn with no copy; the switch's label changed; the Stored files section left out (v1.7.3)
//   T2  `persist()` called on open (the counter is not 0 before the click); the meter's width not set; the 5 s deadline's sentence not shown; the Safari line dropped
//   T3  the targets taken from every `clearable` view (the repeated ids go too and Undo can not bring them back); the kept count dropped; Clear enabled at 0
//   T4  Import enabled under `schema-newer`; Export enabled over an unreadable list with no shown list; the switch not gated; Find unused files enabled
//       in a read-only store (v1.7.3)

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { sealedLocal } from '../../helpers/seal.js';
import { fakes, legacy } from '../classic/inline-support.js';
import { task } from '../classic/store-support.js';
import { readOnlyText } from '../../../src/ui/list-model.js';
import { DATA_WORDS } from '../../../src/ui/data-model.js';
import {
  downloadOf, fakeStorage, noWebGL, openData, seedApp, seedFixtureLocal, seedKeys, seedList, seedPreviewDb, stampOf, storageCalls, storedList, untestable, waitBooted,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the pre2 fails and the store is read-only (first-load)";
const NOW = new Date(2026, 11, 20, 12, 0, 0);
const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const undoButton = (page) => page.locator('.toast').getByRole('button', { name: 'Undo', exact: true });
const rawOf = async (page, key) => (await readLocal(page, [key]))[key] ?? null;
const titlesOf = (dialog) => dialog.locator('.data-panel h3.sec-title:visible').allTextContents();
const exportButton = (dialog) => dialog.getByRole('button', { name: /^(Export all tasks|Exporting…)/ });
const clearButton = (dialog) => dialog.getByRole('button', { name: 'Clear completed', exact: true });
const importButton = (dialog) => dialog.getByRole('button', { name: 'Import a file…', exact: true });
// v1.7.3: the Stored files section's button (with no recorded look, "Find unused files"; "Delete unused files" is hidden)
const findButton = (dialog) => dialog.getByRole('button', { name: 'Find unused files', exact: true });
const attachSwitch = (dialog) => dialog.getByRole('switch', { name: 'Include attachments in exports', exact: true });
// v1.4.0: two rows share the class (Completed tasks, then Past & dismissed events)
const completedRow = (dialog) => dialog.locator('.completed-text').first();
const eventsRow = (dialog) => dialog.locator('.completed-text').nth(1);
const clearEventsButton = (dialog) => dialog.getByRole('button', { name: 'Clear past & dismissed events', exact: true });

/** Assert that `button` is disabled with `reason`: `aria-disabled`, the `title`, the accessible description; a click does nothing. */
async function expectDisabled(button, reason) {
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  await expect(button).toHaveAttribute('title', reason);
  await expect(button).toHaveAccessibleDescription(reason);
  await expect(button).not.toHaveAttribute('disabled', /.*/);
  // it looks disabled too: dimmed, with the not-allowed cursor (FX8-6)
  await expect(button).toHaveCSS('opacity', '0.5');
  await expect(button).toHaveCSS('cursor', 'not-allowed');
}
const expectEnabled = async (button) => {
  await expect(button).not.toHaveAttribute('aria-disabled', 'true');
  await expect(button).not.toHaveAttribute('title', /.+/);
  await expect(button).toHaveCSS('opacity', '1');
};

// Changes on purpose in v1.7.3: the Stored files section, after Backups and before Preview copy
test('T1. the Data tab shows Storage, Export, Import, Completed tasks, Backups and Stored files in that order, and Preview copy last only when a copy exists @smoke', async ({ page, context, browserName }, testInfo) => {
  await seedApp(page, 'v1-classic-shared-files');
  if (browserName === 'webkit') untestable(testInfo, NO_BLOB); // the store is read-only here; the sections are drawn all the same
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const dialog = await openData(page);
  await expect(dialog.getByRole('tab', { name: 'Data', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(dialog.locator('h3#data-backups')).toBeVisible();
  expect(await titlesOf(dialog)).toEqual(['Storage', 'Export', 'Import', 'Completed tasks', 'Backups', 'Stored files']);
  for (const id of ['storage', 'export', 'import', 'completed', 'backups', 'files']) await expect(dialog.locator(`h3#data-${id}`)).toHaveAttribute('tabindex', '-1');
  await expect(dialog.locator('h3#data-copy')).toBeHidden();
  // the Export row, the switch (a switch role, labelled, on by default) and the Import row
  await expect(exportButton(dialog)).toContainText(/^Export all tasks\s*todo-list-\d{4}-\d{2}-\d{2}\.json$/);
  await expect(attachSwitch(dialog)).toBeChecked();
  await expect(importButton(dialog)).toBeVisible();
  await expect(dialog.locator('.safari-line, .hint-line').filter({ hasText: "Safari may delete this site's data after 7 days" })).toBeVisible();
  await page.close();

  // a preview copy from an earlier visit to /next.html: a seventh section, last
  const copyPage = await context.newPage();
  await noWebGL(copyPage);
  await seedApp(copyPage, 'v1-classic-shared-files');
  await seedPreviewDb(copyPage, { kv: { ...sealedLocal([task('t_copy', 'Only in the preview')]), 'preview.copiedAt': String(NOW.getTime() - 86400000) } });
  await copyPage.clock.setFixedTime(NOW);
  await copyPage.goto(REAL_URL);
  expect(await waitBooted(copyPage)).toBe('ready');
  const withCopy = await openData(copyPage);
  await expect(withCopy.locator('h3#data-copy')).toBeVisible();
  expect(await titlesOf(withCopy)).toEqual(['Storage', 'Export', 'Import', 'Completed tasks', 'Backups', 'Stored files', 'Preview copy']);
  await expect(withCopy.locator('.copy-text')).toContainText('Your copy from trying the new version at /next.html. It is deleted automatically on ');
  await expect(withCopy.getByRole('button', { name: 'Delete now', exact: true })).toBeVisible();
});

test('T2. the storage readout: values with a meter, the request only on its click and its answers, a browser that never answers, one that fails, one with no storage API', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'the readout is checked with fakes in the Chromium projects');
  await seedApp(page, 'v1-classic-shared-files');
  // Changes on purpose in v1.7.0: the last sentence, on an app installed from Safari
  const SAFARI = "Safari may delete this site's data after 7 days without a visit unless the app is installed to the Home Screen. On an iPhone or iPad, install it or export regularly. An app installed from Safari starts empty: export your tasks first, then import them in it.";

  // 1. values: used of quota, a meter, not persistent; no persist() until the click; "no" from the browser
  await fakeStorage(page, { usage: 12_345_678, quota: 1_000_000_000, persisted: false, persist: false });
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  let dialog = await openData(page, 'storage');
  await expect(dialog).toContainText('Used on this device: 11.8 MB of 953.7 MB');
  const meter = dialog.locator('.meter');
  await expect(meter).toBeVisible();
  await expect(meter).toHaveAttribute('aria-hidden', 'true');
  await expect(meter.locator('i')).toHaveAttribute('style', /width:\s*1\.23\d*%/);
  await expect(dialog).toContainText('Persistent storage: not granted');
  await expect(dialog).toContainText(SAFARI);
  expect(await storageCalls(page)).toEqual({ estimate: 1, persisted: 1, persist: 0 });
  const request = dialog.getByRole('button', { name: 'Request', exact: true });
  await request.click();
  await expect(dialog).toContainText('The browser said no. It may allow it later, for example once the site is bookmarked or installed.');
  expect(await storageCalls(page)).toEqual({ estimate: 1, persisted: 1, persist: 1 });
  await expect(request).toBeVisible(); // it may be asked again
  await page.keyboard.press('Escape');

  // 2. the browser says yes
  const granted = await page.context().newPage();
  await noWebGL(granted);
  await fakeStorage(granted, { usage: 0, quota: 1024 * 1024 * 1024, persisted: false, persist: true });
  await granted.goto(REAL_URL);
  expect(await waitBooted(granted)).toBe('ready');
  const grantedDialog = await openData(granted, 'storage');
  await grantedDialog.getByRole('button', { name: 'Request', exact: true }).focus();
  await granted.keyboard.press('Enter');
  await expect(grantedDialog).toContainText('Persistent storage: granted');
  await expect(grantedDialog.getByRole('button', { name: 'Request', exact: true })).toBeHidden();
  // the focus stays in the dialog (on the readout, not on the page's body) and the answer is in a polite status region (FX8-7)
  await expect.poll(() => granted.evaluate(() => {
    const a = document.activeElement;
    return a !== null && a.tagName === 'SPAN' && a.getAttribute('tabindex') === '-1' ? a.textContent : (a?.tagName ?? 'none');
  })).toBe('Persistent storage: granted');
  await expect(grantedDialog.locator('.persist-live[role="status"][aria-live="polite"]')).toHaveText('Persistent storage: granted');
  expect((await storageCalls(granted)).persist).toBe(1);
  await granted.close();

  // 3. a browser that never settles (Firefox's persist() waits for a prompt): the 5 s deadline, on the page's own clock
  const slow = await page.context().newPage();
  await noWebGL(slow);
  await fakeStorage(slow, { estimate: 'never', persisted: 'never', persist: 'never' });
  await slow.clock.install();
  await slow.goto(REAL_URL);
  expect(await waitBooted(slow)).toBe('ready');
  const slowDialog = await openData(slow, 'storage');
  await expect(slowDialog).not.toContainText('Used on this device');
  await slow.clock.runFor(5001);
  await expect(slowDialog).toContainText("Your browser doesn't say how much space is used.");
  await expect(slowDialog).toContainText('Persistent storage: unknown');
  await expect(slowDialog.locator('.meter')).toBeHidden();
  expect((await storageCalls(slow)).persist, 'the readout never asks for it').toBe(0);
  await slowDialog.getByRole('button', { name: 'Request', exact: true }).click();
  await slow.clock.runFor(5001);
  await expect(slowDialog).toContainText("The browser didn't answer. It may be asking you in its address bar.");
  expect(await storageCalls(slow)).toEqual({ estimate: 1, persisted: 1, persist: 1 });
  await slow.close();

  // 4. a browser whose calls reject: the same unknown state, and "didn't answer" for the request
  const broken = await page.context().newPage();
  await noWebGL(broken);
  await fakeStorage(broken, { estimate: 'reject', persisted: 'reject', persist: 'reject' });
  await broken.goto(REAL_URL);
  expect(await waitBooted(broken)).toBe('ready');
  const brokenDialog = await openData(broken, 'storage');
  await expect(brokenDialog).toContainText("Your browser doesn't say how much space is used.");
  await expect(brokenDialog).toContainText('Persistent storage: unknown');
  await brokenDialog.getByRole('button', { name: 'Request', exact: true }).click();
  await expect(brokenDialog).toContainText("The browser didn't answer. It may be asking you in its address bar.");
  await broken.close();

  // 5. no storage API at all (an insecure origin): no number, no Request, the §4.9 sentence; the Safari line still shows
  const none = await page.context().newPage();
  await noWebGL(none);
  await fakeStorage(none, { absent: true });
  await none.goto(REAL_URL);
  expect(await waitBooted(none)).toBe('ready');
  const noneDialog = await openData(none, 'storage');
  await expect(noneDialog).toContainText("Your browser doesn't say how much space is used.");
  await expect(noneDialog).toContainText("This browser can't keep the site's data for good.");
  await expect(noneDialog.getByRole('button', { name: 'Request', exact: true })).toBeHidden();
  await expect(noneDialog).toContainText(SAFARI);
  expect(await rawOf(none, 'mp.settings')).toBeNull(); // the readout wrote nothing
});

test('T3. Clear completed counts the tasks it can bring back, leaves the others and says why, and its Undo restores the list byte for byte', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const twin = { title: 'Identical, no id', due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: true, createdAt: 1700000000000 };
  const list = [
    task('t_done1', 'Done one', { completed: true, completedAt: 1700000100000 }),
    task('t_active', 'Still to do'),
    task('t_done2', 'Done two', { completed: true, completedAt: 1700000200000 }),
    task('t_event', 'A past event', { kind: 'event', due: '2026-12-01', completed: true }),
    task('t_note', 'A note that is done', { kind: 'note', completed: true }),
    task('t_dup', 'Shares its id (done)', { completed: true }),
    task('t_dup', 'Shares its id (active)'),
    { ...twin },
    { ...twin },
  ];
  await seedList(page, list);
  await page.clock.setFixedTime(NOW); // v1.4.0: the Past count follows the clock
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const seededRaw = await rawOf(page, 'hw.tasks');
  const dialog = await openData(page, 'completed');
  // v1.4.0: the second row counts the dismissed event; Clear completed leaves it alone
  await expect(eventsRow(dialog)).toHaveText('Past & dismissed events: 1');
  await expectEnabled(clearEventsButton(dialog));

  // 2 can be cleared and brought back; 3 stay: the completed task whose id another task has, and the two with no id and the same content. Events and other kinds are not counted.
  await expect(completedRow(dialog)).toContainText('Completed tasks: 2');
  await expect(completedRow(dialog)).toContainText('3 stay: they share an id with another task; the classic version can clear them.');
  await expectEnabled(clearButton(dialog));
  await clearButton(dialog).click();
  await expect(toastOf(page)).toContainText('Cleared 2 completed tasks');
  await expect(undoButton(page)).toBeVisible();
  const after = await storedList(page);
  expect(after.map((t) => t.id ?? `(${t.title})`)).toEqual(['t_active', 't_event', 't_note', 't_dup', 't_dup', '(Identical, no id)', '(Identical, no id)']);
  expect(after.find((t) => t.id === 't_event').kind).toBe('event');
  await expect(completedRow(dialog)).toContainText('Completed tasks: 0');
  await expect(completedRow(dialog)).toContainText('3 stay');
  await expect(eventsRow(dialog)).toHaveText('Past & dismissed events: 1'); // Clear completed keeps events (§4.6)
  await expectDisabled(clearButton(dialog), 'Nothing to clear.'); // nothing left it may take
  await clearButton(dialog).click({ force: true });
  await expect(page.locator('.toast')).toHaveCount(1); // no second toast

  // Undo: all of it comes back, in its place, byte for byte
  await undoButton(page).click();
  await expect.poll(() => rawOf(page, 'hw.tasks')).toBe(seededRaw);
  await expect(completedRow(dialog)).toContainText('Completed tasks: 2');
  await expectEnabled(clearButton(dialog));
  await expect(eventsRow(dialog)).toHaveText('Past & dismissed events: 1');
});

test('T3b. completed tasks whose files are not in storage yet are not cleared and the row counts them', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const list = [
    legacy('t_in_done', 'Done, with a file kept inline', { completed: true, atts: [{ name: 'kept.txt', text: 'inline body' }] }),
    task('t_plain_done', 'Done, plain', { completed: true }),
    task('t_open', 'Open'),
  ];
  await seedList(page, list, { local: { 'hw.schema': '2', 'mp.lastBackupBuild': stampOf().build, 'mp.lastBackupVersion': stampOf().version } });
  await fakes(page, { putFail: 'files' });
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const dialog = await openData(page, 'completed');
  await expect(eventsRow(dialog)).toHaveText('Past & dismissed events: 0');
  await expectDisabled(clearEventsButton(dialog), DATA_WORDS.nothingToClear);
  await expect(completedRow(dialog)).toContainText('Completed tasks: 1');
  await expect(completedRow(dialog)).toContainText("1 stay: their files aren't in storage yet.");
  await clearButton(dialog).click();
  await expect(toastOf(page)).toContainText('Cleared 1 completed task');
  expect((await storedList(page)).map((t) => t.id)).toEqual(['t_in_done', 't_open']);
  await expect(completedRow(dialog)).toContainText('Completed tasks: 0');
  await expect(completedRow(dialog)).toContainText("1 stay: their files aren't in storage yet.");
});

test('T4. each control is disabled with its reason in a read-only store: a newer schema, a list that can not be read; a click on one does nothing', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  // 1. a newer schema wrote the data (D31)
  await seedFixtureLocal(page, 'v2-future');
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  let dialog = await openData(page, 'export');
  const newer = readOnlyText('schema-newer');
  await expectDisabled(importButton(dialog), newer);
  await expectDisabled(clearButton(dialog), newer);
  await expectDisabled(clearEventsButton(dialog), newer); // v1.4.0: the second row has the same reason
  await expectDisabled(findButton(dialog), newer); // v1.7.3: and the cleanup
  await expectDisabled(attachSwitch(dialog), DATA_WORDS.includeAttachmentsReadOnly);
  await expectEnabled(exportButton(dialog)); // an export writes nothing
  const seeded = await rawOf(page, 'hw.tasks');
  await importButton(dialog).click({ force: true });
  await attachSwitch(dialog).click({ force: true });
  await clearButton(dialog).click({ force: true });
  await expect(attachSwitch(dialog)).toBeChecked(); // the switch did not move
  expect(await rawOf(page, 'mp.settings')).toBe('{"view":"list","showCreated":true,"futureSetting":{"a":1},"particles":{"on":true,"count":2000,"max":8000,"futureParticle":"z"}}');
  const got = await downloadOf(page, () => exportButton(dialog).click());
  expect(JSON.parse(got.text).tasks.length).toBeGreaterThan(0);
  expect(await rawOf(page, 'hw.tasks')).toBe(seeded);
  await page.close();

  // 2. a saved list that can not be read: nothing to export as a list, Clear and the switch are off, Import (Replace) is open
  const second = await page.context().newPage();
  await noWebGL(second);
  await seedKeys(second, { noFirstVisit: 'true', lastLoadedVersion: { major: 1, minor: 0, ver: 1 }, 'hw.tasks': '{"id":"t_obj","title":"an object, not a list"}' });
  await second.goto(REAL_URL);
  expect(await waitBooted(second)).toBe('ready');
  dialog = await openData(second, 'export');
  await expectDisabled(exportButton(dialog), DATA_WORDS.exportUnreadableReason);
  await expectDisabled(clearButton(dialog), readOnlyText('unreadable'));
  await expectDisabled(clearEventsButton(dialog), readOnlyText('unreadable'));
  await expectDisabled(findButton(dialog), readOnlyText('unreadable'));
  await expectDisabled(attachSwitch(dialog), DATA_WORDS.includeAttachmentsReadOnly);
  await expectEnabled(importButton(dialog));
  await exportButton(dialog).click({ force: true });
  await expect(second.locator('.toast')).toHaveCount(0); // a click on the disabled button did nothing
  expect(await rawOf(second, 'hw.tasks')).toBe('{"id":"t_obj","title":"an object, not a list"}');
});
