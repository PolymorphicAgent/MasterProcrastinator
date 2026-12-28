// The new app's task dialog (v1.3.7; roadmap sections 4.3, 4.4, 4.8, 4.11 and 7; B9, B24, O4): ＋ New and Edit, the changed fields only, the icon and the
// attachments staged until Save, the failures, the read-only view and the focus. Real mode at `/`, the three Chromium projects (the `@smoke` tests D1
// and D2 also in Firefox, and in WebKit reduced: every WebKit store opens read-only `first-load` here, because the `pre2` backup needs a Blob).
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   D1, D3  `changedFields` sending the color always (a new task gets a color; a stored #abc is rewritten as #aabbcc)
//   D1b     the new task's place a list of ids again (an id-less first item is skipped: the task lands after it)
//   D2      `patchItem` rebuilding the item from the fields it knows (the fields no version knows are lost)
//   D4      `titleError` answering null;  D4b  the error back below the attachments, or without `[aria-invalid]`'s border rule, or without `aria-describedby`
//   D3b     `colorTouched` ignored (a pick equal to the shown value is dropped), or the "Theme color" caption never hidden
//   D13     task.css's rows wrapping again (`flex-wrap: wrap`, the pill growing); D9 also the `[readonly]` look removed; D8c the hint never shown
//   D5      the icon removal without `LEGACY_INLINE` (the store refuses: guard 2)
//   D6      `freedFiles` queueing a file another task still references; the new files put before the kept ones
//   D7      task.css without the textarea's `max-height`;  D12  task.css without `overflow-wrap: anywhere` (the staged icon's long name), or a row's pill or staged
//           name without `overflow: hidden`
//   D8      `putPlan` not cleaning the id of the put that failed;  D8b  `saveTask` not cleaning up after a failed list write
//   D8c     `filesRefusal` never refusing (the chooser opens)
//   D9      the dialog never in view mode (D9b too);  D9c  `editReason` answering null for an id-less task with an exact twin
//   D10     list.js not sending the focus to `#list` when the opener is gone
//   D11     the target sent as `{ index }` instead of `{ json }`;  D11c  saveTask's id-less scan stopping at `views.length`
//   D1      (v1.4.4) the tile rows shown with no saved tile
//   D14     (v2.0.0) the Created line reads the clock instead of the item's createdAt

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { sealedLocal } from '../../helpers/seal.js';
import { STORAGE_SPY, spyLog } from '../classic/store-support.js';
import { PNG_DATA, fakeLog, fakes, heldCount, releaseHeld, setFake } from '../classic/inline-support.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { TASK_WORDS } from '../../../src/ui/task-model.js';
import {
  cardOfApp, cardTitles, dragCard, noWebGL, openCardMenu, openEdit, pickFiles, realRecordIds, saveCurrentColorButton, saveCurrentIconButton, savedColors, savedIcons, seedApp,
  seedList, stampOf, storeIdle, storedList, taskDialog, untestable, waitBooted,
} from './support.js';
import { openV2, taskWrites } from './tabs-support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const SMOKE = { tag: '@smoke' };
const PNG = PNG_DATA.slice('data:image/png;base64,'.length);
const DAY = 24 * 60 * 60 * 1000;

const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });
const FOUR = () => [item('t_a', 'Alpha'), item('t_b', 'Bravo'), item('t_c', 'Charlie'), item('t_d', 'Delta')];

const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const undoButton = (page) => page.locator('.toast').getByRole('button', { name: 'Undo', exact: true });
const rawList = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];
const pendingOf = async (page) => JSON.parse((await readLocal(page, ['mp.pendingDeletes']))['mp.pendingDeletes'] ?? '[]');
const newButton = (page) => page.getByRole('button', { name: 'New task', exact: true });
const fieldsOf = (dialog) => ({
  title: dialog.getByRole('textbox', { name: 'Title', exact: true }),
  due: dialog.getByLabel('Due date', { exact: true }),
  color: dialog.getByLabel('Task color', { exact: true }),
  description: dialog.getByRole('textbox', { name: /^Description/ }),
  save: dialog.getByRole('button', { name: 'Save', exact: true }),
  cancel: dialog.getByRole('button', { name: 'Cancel', exact: true }),
  // the title's error is the first `.task-error`; the event's date and time errors (v1.4.0) follow it in the dialog
  error: dialog.locator('.task-error').first(),
  eventDate: dialog.getByLabel('Date', { exact: true }), // the date control's name while Event is pressed (the caption reads `Date`)
  location: dialog.getByRole('textbox', { name: 'Location', exact: true }),
  start: dialog.getByLabel('Start time', { exact: true }), // the event's start time (v1.4.1: a task's time input is `dueTime`)
  dueTime: dialog.getByLabel('Due time', { exact: true }), // v1.4.1: the time row is both kinds'; a task's is named Due time
  end: dialog.getByLabel('End time', { exact: true }),
  task: dialog.getByRole('button', { name: 'Task', exact: true }),
  event: dialog.getByRole('button', { name: 'Event', exact: true }),
});
/** `item` without the keys that a write of the same item may change. */
const without = (obj, ...keys) => JSON.stringify(Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k))));

/**
 * Seed `list` (with `files` and `local`), add the fakes when `config` is given and the Storage spy, open `/` and wait until it is ready. Resolves
 * `{ blobs }`: where a Blob can't be stored (Playwright's WebKit) the store opens read-only.
 */
async function open(page, list, { files = [], local = {}, config = null } = {}) {
  const { blobs } = await seedList(page, list, { files, local });
  if (config !== null) await fakes(page, config);
  await page.addInitScript(STORAGE_SPY);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  return { blobs };
}

/** The same over a fixture (`seedApp`): `list` replaces the fixture's list when given. */
async function openFixture(page, fixture, { list = null, local = {}, files = [], config = null } = {}) {
  const { blobs } = await seedApp(page, fixture, { files, local: { ...(list === null ? {} : sealedLocal(list)), ...local } });
  if (config !== null) await fakes(page, config);
  await page.addInitScript(STORAGE_SPY);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  return { blobs };
}

test('D1. ＋ New: the title has the focus; Save puts the task first with its stamps and no color; Added has an Undo that leaves the list as it was @smoke', SMOKE, async ({ page }, testInfo) => {
  const { blobs } = await open(page, FOUR());
  const seeded = await rawList(page);
  if (!blobs) {
    untestable(testInfo, "Playwright's WebKit cannot store a Blob in IndexedDB: the store is read-only (first-load), so ＋ New shows the store's reason and nothing can be saved");
    await newButton(page).click();
    await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.readOnly['first-load']); // Changes on purpose in v1.9.0: Report this
    await expect(taskDialog(page)).toHaveCount(0);
    return;
  }
  await newButton(page).click();
  const dialog = taskDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.newTitle);
  const f = fieldsOf(dialog);
  await expect(f.title).toBeFocused();
  await expect(f.title).toHaveValue('');
  // v1.4.0: the Task | Event segment follows the title (so the title keeps the first focus); Task is pressed on ＋ New and the event's controls are hidden
  await expect(dialog.getByRole('group', { name: TASK_WORDS.kindGroup })).toBeVisible();
  await expect(f.task).toHaveAttribute('aria-pressed', 'true');
  await expect(f.event).toHaveAttribute('aria-pressed', 'false');
  await expect(f.location).toBeHidden();
  // Changes on purpose in v1.4.1: a New task shows the time row as `Due time` (no `to`, no end input); `Start time` is the event's
  await expect(f.dueTime).toBeVisible();
  await expect(f.dueTime).toHaveValue('');
  await expect(f.start).toHaveCount(0);
  await expect(f.end).toBeHidden();
  // Changes on purpose in v1.4.4: the Color and Icon fields have "+ Save current"; with no saved tile there is no tile row
  await expect(saveCurrentColorButton(dialog)).toBeVisible();
  await expect(saveCurrentIconButton(dialog)).toBeVisible();
  await expect(savedColors(dialog)).toHaveCount(0);
  await expect(savedIcons(dialog)).toHaveCount(0);
  await f.title.fill('Brand new');
  const before = Date.now();
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toHaveText(`${WORDS.added('Brand new')}Undo`);
  const list = await storedList(page);
  expect(list.map((t) => t.title)).toEqual(['Brand new', 'Alpha', 'Bravo', 'Charlie', 'Delta']);
  const made = list[0];
  expect(made.id).toMatch(/^t_/);
  expect(made.createdAt).toBe(made.updatedAt);
  expect(made.createdAt).toBeGreaterThanOrEqual(before);
  expect(made.completedAt).toBeNull();
  expect(made.completed).toBe(false);
  expect(Object.hasOwn(made, 'color'), 'an untouched color writes no color: the card follows the theme').toBe(false);
  await undoButton(page).click();
  await expect.poll(() => rawList(page), 'the Undo leaves hw.tasks byte for byte the seed').toBe(seeded);
});

test('D1b. ＋ New puts the task first when the list starts with id-less tasks and a non-object entry (an index 0 in the lock, not a place by ids)', async ({ page }) => {
  const { id, ...idless } = item('x', 'Nameless');
  await open(page, [idless, null, item('t_a', 'Alpha'), item('t_b', 'Bravo')]);
  await newButton(page).click();
  const dialog = taskDialog(page);
  await fieldsOf(dialog).title.fill('Brand new');
  await fieldsOf(dialog).save.click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toHaveText(`${WORDS.added('Brand new')}Undo`);
  const list = await storedList(page);
  expect(list.map((t) => (t === null ? null : t.title))).toEqual(['Brand new', 'Nameless', null, 'Alpha', 'Bravo']);
});

test('D2. Edit (the bar\'s first button) on a classic-edited profile changes only the title and updatedAt; Undo restores every field but updatedAt @smoke', SMOKE, async ({ page }, testInfo) => {
  const { blobs, list: seeded } = await openFixtureOf(page);
  const seededItem = seeded.find((t) => t.title === 'Event with every v2 field');
  expect(Object.keys(seededItem), 'the item has fields the dialog does not know').toEqual(expect.arrayContaining(['kind', 'dueTime', 'endTime', 'location', 'reminders', 'importedFrom', 'zzFuture', 'aaNote']));
  if (!blobs) {
    untestable(testInfo, "Playwright's WebKit cannot store a Blob in IndexedDB: the store is read-only (first-load), so Edit opens the read-only view with the store's reason");
    // Changes on purpose in v1.4.0: the card is an event, so its dialog says "event"
    const dialog = await openEdit(page, 'Event with every v2 field');
    await expect(dialog).toHaveAccessibleName(TASK_WORDS.viewEventTitle);
    await expect(dialog.locator('.task-reason')).toHaveText(WORDS.readOnly['first-load']);
    return;
  }
  const dialog = await openEdit(page, 'Event with every v2 field');
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.editEventTitle);
  const f = fieldsOf(dialog);
  await expect(f.event).toHaveAttribute('aria-pressed', 'true');
  await expect(f.title).toHaveValue('Event with every v2 field');
  await f.title.fill('Event, renamed');
  const before = await page.evaluate(() => Date.now()); // the page's clock is fixed (openFixtureOf), not the test process's
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toHaveText(`${WORDS.saved('Event, renamed')}Undo`);
  const stored = (await storedList(page)).find((t) => t.id === seededItem.id);
  expect(stored.title).toBe('Event, renamed');
  expect(stored.updatedAt, 'a content change stamps updatedAt').toBeGreaterThanOrEqual(before);
  expect(without(stored, 'title', 'updatedAt'), 'every other field, the unknown ones too, byte for byte').toBe(without(seededItem, 'title', 'updatedAt'));
  expect((await storedList(page)).map((t) => t.id)).toEqual(seeded.map((t) => t.id));

  await undoButton(page).click();
  await expect.poll(async () => (await storedList(page)).find((t) => t.id === seededItem.id).title, 'the Undo wrote').toBe(seededItem.title);
  const back = (await storedList(page)).find((t) => t.id === seededItem.id);
  expect(back.title).toBe(seededItem.title);
  expect(without(back, 'updatedAt'), 'Undo restores every field but updatedAt').toBe(without(seededItem, 'updatedAt'));
  expect(back.updatedAt, 'the undo stamps a fresh updatedAt (§4.3)').toBeGreaterThanOrEqual(stored.updatedAt);
});

/**
 * `v2-classic-edited` opened in real mode with the Storage spy; resolves `{ blobs, list }`. The event with every v2 field also gets two fields that no
 * version knows (a later version's, or a tool's), so a patch that rebuilds the item from the fields the app knows is seen losing them.
 */
async function openFixtureOf(page) {
  const { list: base } = await seedApp(page, 'v2-classic-edited');
  const list = base.map((t) => (t.title === 'Event with every v2 field' ? { ...t, zzFuture: { nested: [1, 2, { a: 'b' }] }, aaNote: 'keep me' } : t));
  const { blobs } = await seedApp(page, 'v2-classic-edited', { local: sealedLocal(list) });
  await page.addInitScript(STORAGE_SPY);
  // v1.4.0: the list is time-aware, and the fixture's events pass on 2026-12-22 15:00 and 2026-12-23 19:30: pin the date
  await page.clock.setFixedTime(new Date(2026, 11, 20, 10, 0));
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  return { blobs, list };
}

test('D3. nothing changed: Save and Cancel close with no write and no toast; a stored #abc and an invalid stored due survive a description edit', async ({ page }) => {
  const quirky = item('t_q', 'Quirky', { color: '#abc', due: '2026-02-30', description: 'old' });
  await open(page, [item('t_a', 'Alpha'), quirky]);
  const seeded = await rawList(page);

  let dialog = await openEdit(page, 'Alpha');
  await fieldsOf(dialog).save.click();
  await expect(dialog).toHaveCount(0);
  // an immediate count, not a retrying one: a toast that shows and ends within the retry window must still fail the test
  expect(await page.locator('.toast').count(), 'an unchanged Save says nothing').toBe(0);
  dialog = await openEdit(page, 'Alpha');
  await fieldsOf(dialog).cancel.click();
  await expect(dialog).toHaveCount(0);
  // the controls read back what they hold: #abc is #aabbcc in a color input, an invalid date is '' in a date input
  dialog = await openEdit(page, 'Quirky');
  const f = fieldsOf(dialog);
  await expect(f.color).toHaveValue('#aabbcc');
  await expect(f.due).toHaveValue('');
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  await storeIdle(page);
  expect(await taskWrites(page), 'no write at all').toEqual([]);
  expect(await rawList(page)).toBe(seeded);

  dialog = await openEdit(page, 'Quirky');
  await fieldsOf(dialog).description.fill('new');
  await fieldsOf(dialog).save.click();
  await expect(toastOf(page)).toHaveText(`${WORDS.saved('Quirky')}Undo`);
  const stored = (await storedList(page)).find((t) => t.id === 't_q');
  expect(stored).toMatchObject({ description: 'new', color: '#abc', due: '2026-02-30' });
  expect(without(stored, 'description', 'updatedAt')).toBe(without(quirky, 'description', 'updatedAt'));
});

test('D4. an empty and a blank title say so, mark the field invalid, keep the dialog open and write nothing; typing clears the message', async ({ page }) => {
  await open(page, FOUR());
  await newButton(page).click();
  let dialog = taskDialog(page);
  let f = fieldsOf(dialog);
  await expect(f.error).toBeHidden();
  for (const text of ['', '   ']) {
    await f.title.fill(text);
    await f.save.click();
    await expect(f.error).toHaveText(TASK_WORDS.titleNeeded);
    await expect(f.error).toHaveAttribute('role', 'alert');
    await expect(f.title).toHaveAttribute('aria-invalid', 'true');
    await expect(f.title).toBeFocused();
    await expect(dialog).toBeVisible();
    expect(await taskWrites(page)).toEqual([]);
  }
  await f.title.fill('Fine');
  await expect(f.title).not.toHaveAttribute('aria-invalid', 'true');
  await expect(f.error).toBeHidden();
  await f.cancel.click();
  await expect(dialog).toHaveCount(0);

  // the same on an Edit whose title was cleared
  dialog = await openEdit(page, 'Alpha');
  f = fieldsOf(dialog);
  await f.title.fill('');
  await f.save.click();
  await expect(f.error).toHaveText(TASK_WORDS.titleNeeded);
  await expect(f.title).toHaveAttribute('aria-invalid', 'true');
  await f.cancel.click();
  await storeIdle(page);
  expect(await taskWrites(page)).toEqual([]);
  expect((await storedList(page)).map((t) => t.title)).toEqual(['Alpha', 'Bravo', 'Charlie', 'Delta']);
});

const pngFile = (name = 'new.png') => ({ name, mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') });
const textFile = (name, text = name) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text, 'utf8') });

test('D4b. the title error is under the Title field, inside the body\'s visible area even with many attachments at 390x600, and the invalid field has the danger border', async ({ page }) => {
  const names = Array.from({ length: 8 }, (_, i) => `attachment-${i + 1}.txt`);
  const attachments = names.map((name, i) => ({ id: `f_d4b00000${i}`, name, type: 'text/plain' }));
  const files = attachments.map((a) => ({ ...a, text: a.name }));
  await open(page, [item('t_many', 'Many', { attachments })], { files });
  await page.setViewportSize({ width: 390, height: 600 });
  const dialog = await openEdit(page, 'Many');
  const f = fieldsOf(dialog);
  const body = dialog.locator('.dlg-body');
  expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight), 'the body scrolls: the error below the attachments would be out of sight').toBe(true);
  const validBorder = await f.due.evaluate((el) => getComputedStyle(el).borderTopColor);
  await f.title.fill('');
  await f.save.click();
  await expect(f.error).toHaveText(TASK_WORDS.titleNeeded);
  const [errBox, titleBox, dateBox, bodyBox] = await Promise.all([f.error, f.title, f.due, body].map((l) => l.boundingBox()));
  expect(errBox.y, 'right under the Title field').toBeGreaterThanOrEqual(titleBox.y + titleBox.height - 1);
  expect(errBox.y + errBox.height, 'and above the next field').toBeLessThanOrEqual(dateBox.y + 1);
  expect(errBox.y, 'inside the body\'s visible area').toBeGreaterThanOrEqual(bodyBox.y);
  expect(errBox.y + errBox.height).toBeLessThanOrEqual(bodyBox.y + bodyBox.height);
  await expect(f.title).toHaveAttribute('aria-describedby', (await f.error.getAttribute('id')) ?? '');
  const colors = await f.title.evaluate((el) => ({ border: getComputedStyle(el).borderTopColor, text: getComputedStyle(el.closest('.fgrid').querySelector('.task-error')).color }));
  expect(colors.border, 'the invalid field\'s border is the danger token (the error text\'s color)').toBe(colors.text);
  expect(colors.border).not.toBe(validBorder);
  await f.title.fill('Fine');
  await expect(f.title).not.toHaveAttribute('aria-describedby', /.+/);
  expect(await f.title.evaluate((el) => getComputedStyle(el).borderTopColor)).not.toBe(colors.border);
});

test('D3b. a task without a color says "Theme color" until the user picks one; a pick of the very color the input shows is still written; an untouched color is not', async ({ page }) => {
  await open(page, [item('t_nc', 'No color', { color: undefined }), item('t_hc', 'Has color', { color: '#336699' })]);
  await newButton(page).click();
  let dialog = taskDialog(page);
  let f = fieldsOf(dialog);
  const note = dialog.locator('.task-color-note');
  await expect(note).toHaveText(TASK_WORDS.themeColor);
  await expect(note).toBeVisible();
  await expect(f.color).toHaveAccessibleDescription(TASK_WORDS.themeColor);
  const shown = await f.color.inputValue();
  await f.title.fill('Picked purple');
  await f.color.fill(shown);
  await expect(note, 'a pick ends the caption').toBeHidden();
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  let list = await storedList(page);
  expect(list[0].title).toBe('Picked purple');
  expect(list[0].color, 'written although it equals what the input showed').toBe(shown);

  dialog = await openEdit(page, 'No color');
  f = fieldsOf(dialog);
  await expect(dialog.locator('.task-color-note')).toBeVisible();
  await f.title.fill('No color renamed');
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  list = await storedList(page);
  expect(Object.hasOwn(list.find((t) => t.id === 't_nc'), 'color'), 'untouched: still no color').toBe(false);

  dialog = await openEdit(page, 'Has color');
  await expect(dialog.locator('.task-color-note')).toBeHidden();
  await fieldsOf(dialog).cancel.click();
});

test('D13. attachment rows are one line each of the same width: the pill is as wide as its name (ellipsized when long), the note and the button sit at the end, and marking a row changes no pill', async ({ page }) => {
  const long = `${'Screenshot 2026-12-01 at 10.15.32 AM '.repeat(2)}.png`;
  const names = ['a.txt', 'shared.txt', long];
  const attachments = names.map((name, i) => ({ id: `f_d13000000${i}`, name, type: 'text/plain' }));
  await open(page, [item('t_rows', 'Rows', { attachments })], { files: attachments.map((a) => ({ ...a, text: a.name })) });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const dialog = await openEdit(page, 'Rows');
    const rows = dialog.locator('.task-files li');
    await expect(rows).toHaveCount(3);
    await expect(dialog.locator('.task-files a.attachment-pill')).toHaveCount(3);
    const measure = () => rows.evaluateAll((lis) => lis.map((li) => {
      const r = li.getBoundingClientRect();
      const pill = li.querySelector('.attachment-pill').getBoundingClientRect();
      const btn = li.querySelector('button').getBoundingClientRect();
      const note = li.querySelector('.task-file-note');
      return {
        w: Math.round(r.width), h: Math.round(r.height), pill: Math.round(pill.width), pillRight: pill.right, btnLeft: btn.left, btnRight: btn.right, right: r.right,
        btnInRow: btn.top >= r.top - 1 && btn.bottom <= r.bottom + 1, pillInRow: pill.top >= r.top - 1 && pill.bottom <= r.bottom + 1,
        noteShown: note !== null && !note.hidden, noteLeft: note !== null && !note.hidden ? note.getBoundingClientRect().left : null,
        clipped: li.querySelector('.attachment-pill').scrollWidth > li.querySelector('.attachment-pill').clientWidth + 1,
        ellipsis: getComputedStyle(li.querySelector('.attachment-pill')).overflowX === 'hidden' && getComputedStyle(li.querySelector('.attachment-pill')).textOverflow === 'ellipsis',
      };
    }));
    const before = await measure();
    for (const m of before) {
      expect(m.btnInRow && m.pillInRow, `${width}px: one line, the button beside its pill`).toBe(true);
      expect(Math.abs(m.btnRight - m.right), 'the button ends the row').toBeLessThanOrEqual(2);
      expect(m.pillRight, 'the pill ends before the button').toBeLessThanOrEqual(m.btnLeft + 1);
    }
    expect(new Set(before.map((m) => m.w)).size, 'every row is as wide as the others').toBe(1);
    expect(new Set(before.map((m) => m.h)).size, 'and as high').toBe(1);
    expect(before[0].pill, 'a short name gives a short pill').toBeLessThan(before[2].pill);
    expect(before[0].pill, 'not the row\'s width').toBeLessThan(before[0].w / 2);
    expect(before.map((m) => m.ellipsis), 'every pill clips with an ellipsis').toEqual([true, true, true]);
    if (width === 390) expect(before[2].clipped, 'a long name is ellipsized, not wrapped').toBe(true);
    // mark the middle row: its note shows at the end, no pill changes, no row changes width or height
    await dialog.getByRole('button', { name: TASK_WORDS.removeFile('shared.txt'), exact: true }).click();
    const after = await measure();
    expect(after[1].noteShown).toBe(true);
    expect(after[1].noteLeft, 'the note sits between the pill and the button').toBeGreaterThanOrEqual(after[1].pillRight);
    expect(after[1].btnInRow && after[1].pillInRow).toBe(true);
    expect(after.map((m) => m.pill), 'no pill changed').toEqual(before.map((m) => m.pill));
    expect(after.map((m) => [m.w, m.h]), 'no row changed').toEqual(before.map((m) => [m.w, m.h]));
    expect(Math.abs(after[1].btnRight - after[1].right)).toBeLessThanOrEqual(2);
    await fieldsOf(dialog).cancel.click();
    await expect(dialog).toHaveCount(0);
  }
});

test('D5. (B9) the icon: Upload then Cancel stores nothing; Upload and Save queues the old record; Remove icon clears a leftover inline icon; Keep icon takes it back', async ({ page }) => {
  const FILES = [{ id: 'f_oldicon01', name: 'old.png', type: 'image/png', base64: PNG }, { id: 'f_sharedico', name: 'dot.png', type: 'image/png', base64: PNG }];
  const LEFT = item('t_left', 'Leftover icon', { iconId: 'f_sharedico', iconDataURL: PNG_DATA, iconName: 'dot.png', iconType: 'image/png' });
  await open(page, [item('t_i', 'Iconic', { iconId: 'f_oldicon01' }), LEFT], { files: FILES });
  const seededIds = await realRecordIds(page);
  const seeded = await rawList(page);

  // Upload then Cancel: the file is staged only
  let dialog = await openEdit(page, 'Iconic');
  const caption = dialog.locator('.task-icon-caption');
  await expect(caption).toHaveText(TASK_WORDS.currentIcon);
  await pickFiles(page, TASK_WORDS.upload, pngFile());
  await expect(caption).toHaveText('new.png');
  await fieldsOf(dialog).cancel.click();
  await expect(dialog).toHaveCount(0);
  await storeIdle(page);
  expect(await realRecordIds(page), 'a cancelled upload stored nothing').toEqual(seededIds);
  expect(await rawList(page)).toBe(seeded);

  // Upload and Save: the new record is referenced, the old one stays and is queued for 24 h
  dialog = await openEdit(page, 'Iconic');
  await pickFiles(page, TASK_WORDS.upload, pngFile('second.png'));
  const before = Date.now();
  await fieldsOf(dialog).save.click();
  await expect(toastOf(page)).toHaveText(`${WORDS.saved('Iconic')}Undo`);
  const stored = (await storedList(page)).find((t) => t.id === 't_i');
  expect(stored.iconId).toMatch(/^f_[a-z0-9]+$/);
  expect(stored.iconId).not.toBe('f_oldicon01');
  await storeIdle(page);
  const ids = await realRecordIds(page);
  expect(ids).toEqual(expect.arrayContaining(['f_oldicon01', stored.iconId]));
  expect(ids.length).toBe(seededIds.length + 1);
  const queue = await pendingOf(page);
  const queued = queue.find((e) => e.id === 'f_oldicon01');
  expect(queued, 'the released icon is queued, not deleted').toBeDefined();
  expect(queued.notBefore).toBeGreaterThanOrEqual(before + DAY);
  expect(queue.some((e) => e.id === stored.iconId)).toBe(false);

  // Remove icon on the leftover: iconId null, the three legacy keys gone, the record queued; Keep icon takes the removal back (nothing to save then)
  dialog = await openEdit(page, 'Leftover icon');
  const remove = dialog.getByRole('button', { name: TASK_WORDS.removeIcon, exact: true });
  await remove.click();
  await expect(dialog.getByRole('button', { name: TASK_WORDS.keepIcon, exact: true })).toBeVisible();
  await expect(caption).toHaveText(TASK_WORDS.noIcon);
  await dialog.getByRole('button', { name: TASK_WORDS.keepIcon, exact: true }).click();
  await expect(remove).toBeVisible();
  await expect(caption).toHaveText(TASK_WORDS.currentIcon);
  const writes = (await taskWrites(page)).length;
  await fieldsOf(dialog).save.click();
  await expect(dialog).toHaveCount(0);
  expect((await taskWrites(page)).length, 'a taken-back removal is nothing to save').toBe(writes);
  dialog = await openEdit(page, 'Leftover icon');
  await remove.click();
  await fieldsOf(dialog).save.click();
  await expect(toastOf(page)).toHaveText(`${WORDS.saved('Leftover icon')}Undo`);
  const left = (await storedList(page)).find((t) => t.id === 't_left');
  expect(left.iconId).toBeNull();
  for (const key of ['iconDataURL', 'iconName', 'iconType']) expect(Object.hasOwn(left, key), `${key} is gone`).toBe(false);
  const queue2 = await pendingOf(page);
  expect(queue2.map((e) => e.id)).toContain('f_sharedico');
});

const A_FILES = [
  { id: 'f_attaa0001', name: 'a.txt', type: 'text/plain', text: 'a bytes' },
  { id: 'f_attbb0001', name: 'b.txt', type: 'text/plain', text: 'b bytes' },
  { id: 'f_attcc0001', name: 'c.txt', type: 'text/plain', text: 'c bytes' },
];
const ref = (f) => ({ id: f.id, name: f.name, type: f.type });

test('D6. (B9) attachments: a removal then Cancel changes nothing; a removal plus two files keeps the order, queues the removed file and not the shared one; Undo restores them', async ({ page }) => {
  const [A, B, C] = A_FILES;
  const ONE = item('t_one', 'Files task', { attachments: [ref(A), ref(B), ref(C)] });
  const TWO = item('t_two', 'Shares a', { attachments: [ref(A)] });
  await open(page, [ONE, TWO], { files: A_FILES, config: {} });
  const seededIds = await realRecordIds(page);
  const seeded = await rawList(page);

  let dialog = await openEdit(page, 'Files task');
  const rows = dialog.locator('.task-files li');
  await expect(rows).toHaveCount(3);
  await dialog.getByRole('button', { name: 'Remove b.txt', exact: true }).click();
  await expect(rows.nth(1)).toHaveClass(/removing/);
  await expect(rows.nth(1)).toContainText(TASK_WORDS.removedOnSave);
  await expect(dialog.getByRole('button', { name: 'Keep b.txt', exact: true })).toBeVisible();
  await fieldsOf(dialog).cancel.click();
  await expect(dialog).toHaveCount(0);
  await storeIdle(page);
  expect(await rawList(page)).toBe(seeded);
  expect(await pendingOf(page)).toEqual([]);

  dialog = await openEdit(page, 'Files task');
  await dialog.getByRole('button', { name: 'Remove b.txt', exact: true }).click();
  await dialog.getByRole('button', { name: 'Remove a.txt', exact: true }).click();
  await pickFiles(page, TASK_WORDS.addFiles, [textFile('n1.txt'), textFile('n2.txt')]);
  await expect(rows).toHaveCount(5);
  await expect(dialog.locator('.task-file.new')).toHaveCount(2);
  const before = Date.now();
  await fieldsOf(dialog).save.click();
  await expect(toastOf(page)).toHaveText(`${WORDS.saved('Files task')}Undo`);
  const one = (await storedList(page)).find((t) => t.id === 't_one');
  expect(one.attachments.map((a) => a.name), 'the kept file first, the new ones appended in the order chosen').toEqual(['c.txt', 'n1.txt', 'n2.txt']);
  expect(one.attachments[0]).toEqual(ref(C));
  const newIds = one.attachments.slice(1).map((a) => a.id);
  for (const id of newIds) expect(id).toMatch(/^f_[a-z0-9]+$/);
  expect(one.attachments.slice(1).map((a) => a.type)).toEqual(['text/plain', 'text/plain']);
  const two = (await storedList(page)).find((t) => t.id === 't_two');
  expect(JSON.stringify(two), 'the task that shares a.txt is as it was').toBe(JSON.stringify(TWO));
  await storeIdle(page);
  expect(await realRecordIds(page)).toEqual([...seededIds, ...newIds].sort());
  await expect.poll(async () => (await pendingOf(page)).map((e) => e.id), 'b.txt is queued; a.txt is shared and c.txt is kept').toEqual(['f_attbb0001']);
  expect((await pendingOf(page))[0].notBefore).toBeGreaterThanOrEqual(before + DAY);

  // Undo: every field but updatedAt as before the save; the two new records stay, queued for 24 h, none deleted
  await undoButton(page).click();
  // the Save already left three attachments, so the length cannot tell the Undo's write: the restored first one (a.txt, not c.txt) can
  await expect.poll(async () => (await storedList(page)).find((t) => t.id === 't_one').attachments.map((a) => a.name).join(), 'the Undo wrote').toBe('a.txt,b.txt,c.txt');
  const back = (await storedList(page)).find((t) => t.id === 't_one');
  expect(without(back, 'updatedAt')).toBe(without(ONE, 'updatedAt'));
  await storeIdle(page);
  expect(await realRecordIds(page), 'the new records are still there').toEqual([...seededIds, ...newIds].sort());
  const queue2 = await pendingOf(page);
  for (const id of newIds) {
    const entry = queue2.find((e) => e.id === id);
    expect(entry, `${id} is queued`).toBeDefined();
    expect(entry.notBefore).toBeGreaterThanOrEqual(before + DAY);
  }
  expect(await fakeLog(page, 'deletes'), 'nothing was deleted at once').not.toEqual(expect.arrayContaining(newIds));
  expect((await fakeLog(page, 'deletes')).filter((id) => String(id).startsWith('f_'))).toEqual([]);
});

test('D7. (O4) a long description: the textarea is bounded and scrolls, the scrollbar is thin where the engine has one, and the dialog fits the screen', async ({ page, browserName }) => {
  const lines = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join('\n');
  await open(page, [item('t_long', 'Long text', { description: lines })]);
  const dialog = await openEdit(page, 'Long text');
  const area = fieldsOf(dialog).description;
  const read = await area.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { maxHeight: cs.maxHeight, overflowY: cs.overflowY, scrollbarWidth: cs.scrollbarWidth, scrolls: el.scrollHeight > el.clientHeight };
  });
  expect(read.maxHeight).toBe('260px');
  expect(read.overflowY).toBe('auto');
  expect(read.scrolls, 'a 60-line text does not grow the field: it scrolls').toBe(true);
  if (browserName === 'chromium') expect(read.scrollbarWidth, "base.css' thin scrollbar applies").toBe('thin');
  const box = await dialog.boundingBox();
  const view = page.viewportSize();
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height, 'the dialog fits the viewport').toBeLessThanOrEqual(view.height);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width);
});

test('D8. a file put that fails keeps the draft and the list, cleans the record it attempted, and the draft saves once the disk has room', async ({ page }) => {
  // (a) the file put fails with a quota error
  await open(page, FOUR(), { config: { putFail: 'files' } });
  const seededIds = await realRecordIds(page);
  const seeded = await rawList(page);
  let dialog = await openEdit(page, 'Alpha');
  let f = fieldsOf(dialog);
  await f.title.fill('Alpha edited');
  await pickFiles(page, TASK_WORDS.addFiles, textFile('big.txt'));
  await expect(dialog.locator('.task-file.new')).toHaveCount(1);
  await f.save.click();
  await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.fileFull); // Changes on purpose in v1.9.0: Report this
  await expect(toastOf(page)).toHaveClass(/toast-error/);
  await expect(dialog, 'the draft is kept: the dialog stays open').toBeVisible();
  await expect(f.title).toHaveValue('Alpha edited');
  await expect(dialog.locator('.task-file.new')).toHaveCount(1);
  await expect(f.save).toHaveText(TASK_WORDS.save);
  await expect(dialog).not.toHaveAttribute('aria-busy', 'true');
  await storeIdle(page);
  expect(await rawList(page), 'hw.tasks is the seed, byte for byte').toBe(seeded);
  expect((await fakeLog(page, 'deletes')).filter((id) => String(id).startsWith('f_')), 'the one id the failed put attempted is cleaned').toHaveLength(1);
  expect(await realRecordIds(page)).toEqual(seededIds);
  // the draft saves once the disk has room
  await setFake(page, { putFail: null });
  // v1.3.8: fileFull is longer (it points to Settings > Data), so on a phone the error toast is taller than the space under the dialog and covers Save; the pointer
  // left over Save would hover the toast (which pauses its timer), so it is moved away and the toast is let go before Save is clicked again.
  await page.mouse.move(0, 0);
  await expect(toastOf(page)).toHaveCount(0);
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  const saved = (await storedList(page)).find((t) => t.id === 't_a');
  expect(saved.title).toBe('Alpha edited');
  expect(saved.attachments.map((a) => a.name)).toEqual(['big.txt']);
});

test('D8b. a hw.tasks write that fails deletes the records of the attempt at once and says the storage is full', async ({ page }) => {
  await open(page, FOUR(), { config: {} });
  const seededIds = await realRecordIds(page);
  const seeded = await rawList(page);
  const dialog = await openEdit(page, 'Alpha');
  const f = fieldsOf(dialog);
  await f.title.fill('Alpha edited');
  await pickFiles(page, TASK_WORDS.addFiles, textFile('one.txt'));
  await setFake(page, { lsFail: ['hw.tasks'] });
  await f.save.click();
  await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.full); // Changes on purpose in v1.9.0: Report this
  await expect(dialog).toBeVisible();
  await expect(f.title).toHaveValue('Alpha edited');
  await storeIdle(page);
  await expect.poll(() => realRecordIds(page), "the attempt's record was deleted at once, not queued").toEqual(seededIds);
  expect(await rawList(page)).toBe(seeded);
  expect(await pendingOf(page)).toEqual([]);
});

test('D8c. file storage down on a migrated profile: Upload and Add files refuse with their reason and open no chooser; a removal and a text edit still save', async ({ page }) => {
  const { build, version } = stampOf();
  const HAS = item('t_has', 'Has files', { attachments: [{ id: 'f_x1', name: 'x.txt', type: 'text/plain' }] });
  await open(page, [HAS, item('t_b', 'Bravo')], {
    local: { 'hw.schema': '2', 'mp.lastBackupBuild': build, 'mp.lastBackupVersion': version },
    config: { openMode: 'fail' },
  });
  const state = await page.evaluate(async () => {
    const { boot } = await import('/src/main.js');
    const s = (await boot).store.state();
    return { phase: s.phase, readOnly: s.readOnly, files: s.files };
  });
  expect(state, 'the store is writable, only its files are down').toEqual({ phase: 'ready', readOnly: null, files: 'unavailable' });

  const dialog = await openEdit(page, 'Has files');
  const upload = dialog.getByRole('button', { name: TASK_WORDS.upload, exact: true });
  const add = dialog.getByRole('button', { name: TASK_WORDS.addFiles, exact: true });
  let chooser = 0;
  page.on('filechooser', () => { chooser += 1; });
  for (const b of [upload, add]) {
    await expect(b).toHaveAttribute('aria-disabled', 'true');
    await expect(b).toHaveAttribute('title', WORDS.filesDown);
    await expect(b).toHaveAccessibleDescription(WORDS.filesDown);
    await b.click({ force: true });
  }
  // Changes on purpose in v1.4.1: Remind me has a `p.hint-line` too, so the files' hint is found by its id
  const filesHint = dialog.locator('p.hint-line[id^="task-files-hint-"]');
  await expect(filesHint, 'the reason is on the page, not only in a tooltip').toBeVisible();
  await expect(filesHint).toHaveText(WORDS.filesDown);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(chooser, 'a forced activation opens no chooser').toBe(0);

  const f = fieldsOf(dialog);
  await f.title.fill('Has files, renamed');
  await dialog.getByRole('button', { name: 'Remove x.txt', exact: true }).click();
  const before = Date.now();
  await f.save.click();
  await expect(toastOf(page)).toHaveText(`${WORDS.saved('Has files, renamed')}Undo`);
  const stored = (await storedList(page)).find((t) => t.id === 't_has');
  expect(stored).toMatchObject({ title: 'Has files, renamed', attachments: [] });
  const queued = (await pendingOf(page)).find((e) => e.id === 'f_x1');
  expect(queued, 'the removal queued the file').toBeDefined();
  expect(queued.notBefore).toBeGreaterThanOrEqual(before + DAY);
});

test('D9. view mode: a newer schema opens the read-only dialog with its reason and writes nothing; a repeated id opens the second card read-only and the first for edit', async ({ page }) => {
  await openFixture(page, 'v1-classic-shared-files', { local: { 'hw.schema': '3' } });
  const seeded = await rawList(page);
  await newButton(page).click();
  await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.readOnly['schema-newer']); // Changes on purpose in v1.9.0: Report this
  await expect(taskDialog(page)).toHaveCount(0);

  const dialog = await openEdit(page, 'Shares icon and attachment');
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.viewTitle);
  const reason = dialog.locator('p.task-reason');
  await expect(reason).toHaveText(WORDS.readOnly['schema-newer']);
  await expect(dialog).toHaveAccessibleDescription(WORDS.readOnly['schema-newer']);
  const f = fieldsOf(dialog);
  for (const field of [f.title, f.due, f.description]) await expect(field).toHaveJSProperty('readOnly', true);
  await expect(f.description, 'read-only text has no resize grip').toHaveCSS('resize', 'none');
  await expect(f.title, 'and a dashed, unfilled edge: it does not look like a field to type in').toHaveCSS('border-top-style', 'dashed');
  await expect(dialog.getByText(TASK_WORDS.markdown), 'no Markdown hint for text that cannot be typed').toHaveCount(0);
  await expect(f.color).toBeDisabled();
  // Changes on purpose in v1.4.0: the Task and Event buttons are in the dialog, both disabled with the view's reason
  // Changes on purpose in v1.9.0: Report this, the button of the error message that moved into the dialog, is the toast's, not the dialog's
  const buttons = await dialog.locator(':scope > :not(.toast-host)').getByRole('button').allTextContents();
  expect(buttons.sort(), 'Close (the action and the ✕), the disabled segment and nothing that changes anything').toEqual(['Close', '✕', 'Task', 'Event'].sort());
  await expect(f.task).toBeDisabled();
  await expect(f.event).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toHaveCount(2);
  await expect(dialog.locator('.task-files a.attachment-pill')).toHaveCount(2);
  await f.title.focus();
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).first().click();
  await expect(dialog).toHaveCount(0);
  await storeIdle(page);
  expect(await taskWrites(page)).toEqual([]);
  expect(await rawList(page)).toBe(seeded);
  expect(await pendingOf(page)).toEqual([]);
});

test('D9b. a task that shares an earlier task\'s id opens View task with its reason; the first of them edits', async ({ page }) => {
  await open(page, [item('t_dup', 'First dup'), item('t_dup', 'Second dup'), item('t_o', 'Other')]);
  let dialog = await openEdit(page, 'Second dup');
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.viewTitle);
  await expect(dialog.locator('p.task-reason')).toHaveText(WORDS.repeatedEdit);
  await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close', exact: true }).first().click();
  await expect(dialog).toHaveCount(0);
  dialog = await openEdit(page, 'First dup');
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.editTitle);
  await expect(dialog.locator('p.task-reason')).toHaveCount(0);
  await expect(fieldsOf(dialog).save).toBeVisible();
  await expect(fieldsOf(dialog).description, 'an editable textarea keeps its grip').toHaveCSS('resize', 'vertical');
  await expect(fieldsOf(dialog).title).toHaveCSS('border-top-style', 'solid');
});

test('D9c. an id-less task with an exactly identical twin opens View task with its reason, on either card, and writes nothing; a lone id-less task edits', async ({ page }) => {
  const { id, ...anon } = item('x', 'Twin', { description: 'same' });
  const { id: id2, ...lone } = item('y', 'Lone');
  await open(page, [anon, { ...anon }, lone]);
  const seeded = await rawList(page);
  for (const nth of [0, 1]) {
    const dialog = await openEdit(page, 'Twin', { nth });
    await expect(dialog).toHaveAccessibleName(TASK_WORDS.viewTitle);
    await expect(dialog.locator('p.task-reason')).toHaveText(WORDS.identicalTwinEdit);
    await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Close', exact: true }).first().click();
    await expect(dialog).toHaveCount(0);
  }
  expect(await rawList(page)).toBe(seeded);
  const dialog = await openEdit(page, 'Lone');
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.editTitle);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
});

test('D10. the focus goes back to Edit after Close and after Save, and to the list when a Save hides the card under a search', async ({ page }) => {
  await open(page, FOUR());
  const editOf = (title) => cardOfApp(page, title).first().getByRole('button', { name: `Edit ${title}`, exact: true });
  let dialog = await openEdit(page, 'Bravo');
  await fieldsOf(dialog).cancel.click();
  await expect(dialog).toHaveCount(0);
  await expect(editOf('Bravo')).toBeFocused();

  dialog = await openEdit(page, 'Bravo');
  await fieldsOf(dialog).title.fill('Bravo two');
  await fieldsOf(dialog).save.click();
  await expect(dialog).toHaveCount(0);
  await expect(editOf('Bravo two')).toBeFocused();

  // a search that the new title no longer matches hides the card
  await page.getByRole('button', { name: 'More options', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Search tasks…/ }).click();
  await page.getByRole('searchbox', { name: 'Search tasks', exact: true }).fill('Bravo');
  await expect.poll(() => cardTitles(page, 'active')).toEqual(['Bravo two']);
  dialog = await openEdit(page, 'Bravo two');
  await fieldsOf(dialog).title.fill('Zulu');
  await fieldsOf(dialog).save.click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => cardTitles(page, 'active')).toEqual([]);
  await expect(page.locator('#list'), 'the opener is gone: the focus goes to the list').toBeFocused();
});

test('D11. an id-less task is editable: its first Save gives it a t_ id and touches no other task', async ({ page }) => {
  const { id, ...idless } = item('x', 'Nameless', { description: 'no id' });
  const ALPHA = item('t_a', 'Alpha');
  const CHARLIE = item('t_c', 'Charlie', { description: 'neighbour' });
  await open(page, [ALPHA, idless, CHARLIE]);
  const dialog = await openEdit(page, 'Nameless');
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.editTitle);
  await fieldsOf(dialog).title.fill('Nameless edited');
  await fieldsOf(dialog).save.click();
  await expect(toastOf(page)).toHaveText(`${WORDS.saved('Nameless edited')}Undo`);
  const list = await storedList(page);
  expect(list[1].title).toBe('Nameless edited');
  expect(list[1].id).toMatch(/^t_/);
  expect(JSON.stringify(list[0])).toBe(JSON.stringify(ALPHA));
  expect(JSON.stringify(list[2])).toBe(JSON.stringify(CHARLIE));
});

test('D11c. an id-less task after a non-object entry is editable: the list [null, Alpha, Nameless] saves the edit on it and keeps the null', async ({ page }) => {
  const { id, ...idless } = item('x', 'Nameless', { description: 'no id' });
  const ALPHA = item('t_a', 'Alpha');
  await open(page, [null, ALPHA, idless]);
  const dialog = await openEdit(page, 'Nameless');
  await fieldsOf(dialog).title.fill('Nameless edited');
  await fieldsOf(dialog).save.click();
  await expect(toastOf(page)).toHaveText(`${WORDS.saved('Nameless edited')}Undo`);
  await expect(page.locator('dialog')).toHaveCount(0);
  const list = await storedList(page);
  expect(list.length).toBe(3);
  expect(list[0]).toBeNull();
  expect(JSON.stringify(list[1])).toBe(JSON.stringify(ALPHA));
  expect(list[2].title).toBe('Nameless edited');
  expect(list[2].id).toMatch(/^t_/);
});

for (const other of ['reorders', 'deletes the item above']) {
  test(`D11b. an id-less task's edit with a staged file lands on that task while another page ${other} during the held put`, async ({ page, context }) => {
    const { id, ...idless } = item('x', 'Nameless', { description: 'no id' });
    const ALPHA = item('t_a', 'Alpha');
    const CHARLIE = item('t_c', 'Charlie', { description: 'neighbour' });
    await open(page, [ALPHA, idless, CHARLIE], { config: { holdComplete: 'files' } });
    const b = await openV2(context);
    const dialog = await openEdit(page, 'Nameless');
    const f = fieldsOf(dialog);
    await f.title.fill('Nameless edited');
    await pickFiles(page, TASK_WORDS.addFiles, textFile('held.txt'));
    await f.save.click();
    await expect.poll(() => heldCount(page), 'the file put is held').toBeGreaterThan(0);
    if (other === 'reorders') {
      await dragCard(b, 'Alpha', null);
      await expect.poll(async () => (await storedList(b)).map((t) => t.title)).toEqual(['Nameless', 'Charlie', 'Alpha']);
    } else {
      const menu = await openCardMenu(b, 'Alpha');
      await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
      await expect.poll(async () => (await storedList(b)).map((t) => t.title)).toEqual(['Nameless', 'Charlie']);
    }
    await releaseHeld(page);
    await expect(dialog).toHaveCount(0);
    const list = await storedList(page);
    const edited = list.find((t) => t.title === 'Nameless edited');
    expect(edited, 'the edit landed on the id-less task').toBeDefined();
    expect(edited.id).toMatch(/^t_/);
    expect(edited.attachments.map((a) => a.name)).toEqual(['held.txt']);
    expect(edited.description).toBe('no id');
    expect(JSON.stringify(list.find((t) => t.id === 't_c')), 'the neighbour is unchanged byte for byte').toBe(JSON.stringify(CHARLIE));
    expect(list.map((t) => t.title).filter((t) => t === 'Charlie' || t === 'Alpha').length).toBe(other === 'reorders' ? 2 : 1);
  });
}

test('D12. a 300-character title and file name wrap, as a task and as an event: no horizontal overflow in the dialog at 390 and 320 px', async ({ page }) => {
  const long = 'W'.repeat(300);
  const files = [{ id: 'f_longname01', name: `${long}.txt`, type: 'text/plain', text: 'x' }];
  await open(page, [item('t_long', long, { attachments: [{ id: 'f_longname01', name: `${long}.txt`, type: 'text/plain' }] })], { files });
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 });
    const dialog = await openEdit(page, long);
    await pickFiles(page, TASK_WORDS.addFiles, textFile(`${'v'.repeat(300)}.txt`));
    await pickFiles(page, TASK_WORDS.upload, { name: `${'i'.repeat(300)}.png`, mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') });
    await expect(dialog.locator('.task-file.new')).toHaveCount(1);
    await expect(dialog.locator('.task-icon-caption')).toHaveText(`${'i'.repeat(300)}.png`);
    const overflow = () => dialog.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const body = el.querySelector('.dlg-body');
      const wide = [...el.querySelectorAll('*')].filter((n) => n.getBoundingClientRect().right > box.right + 1 && getComputedStyle(n).position !== 'fixed').map((n) => n.className || n.tagName);
      return { scroll: el.scrollWidth - el.clientWidth, body: body.scrollWidth - body.clientWidth, page: Math.max(0, document.documentElement.scrollWidth - window.innerWidth), wide };
    });
    expect(await overflow(), `no overflow at ${width}px`).toEqual({ scroll: 0, body: 0, page: 0, wide: [] });
    // v1.4.0: the same dialog as an event, with a 300-character location and both times (the time row stays inside the dialog at 320 px)
    await fieldsOf(dialog).event.click();
    await fieldsOf(dialog).location.fill(`${'L'.repeat(150)} ${'M'.repeat(150)}`);
    await fieldsOf(dialog).eventDate.fill('2026-12-30');
    await fieldsOf(dialog).start.fill('12:00');
    await fieldsOf(dialog).end.fill('13:00');
    expect(await overflow(), `no overflow as an event at ${width}px`).toEqual({ scroll: 0, body: 0, page: 0, wide: [] });
    await fieldsOf(dialog).cancel.click();
    await expect(dialog).toHaveCount(0);
  }
});

// v2.0.0 (O16): "the date will show when you hit 'edit'"
test('D14. Edit and the read-only view show when the item was made without a scroll, whatever Show date created says; none in New or without createdAt; a Save writes no new field', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 19, 10, 0, 0));
  const made = new Date(2026, 10, 28, 12).getTime();
  const lastYear = new Date(2025, 10, 28, 12).getTime();
  const { createdAt, ...noStamp } = item('t_none', 'No stamp');
  const list = [
    item('t_task', 'Task made', { createdAt: made }), item('t_ev', 'Event made', { kind: 'event', due: '2026-12-30', createdAt: lastYear }), noStamp,
    item('t_task', 'Read only', { createdAt: made }),
  ];
  await open(page, list, { local: { 'mp.settings': JSON.stringify({ showCreated: false }) } });
  await expect(cardOfApp(page, 'Task made').locator('.created'), 'the card shows none').toHaveCount(0);
  const line = (dialog) => dialog.locator('p.task-created');
  // Changes on purpose in v2.0.0 (R1-1a-1): the line is in the foot, in view without a scroll at a desktop's and a phone's size (the fields scroll)
  const shown = async (dialog) => {
    const own = page.viewportSize();
    for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(size);
      await expect(line(dialog), `${size.width}x${size.height}`).toBeInViewport({ ratio: 1 });
    }
    await page.setViewportSize(own); // at a phone's size a toast lies over the dialog's Save for its few seconds
  };

  for (const [title, kind, text] of [['Task made', TASK_WORDS.editTitle, 'Created Nov 28'], ['Event made', TASK_WORDS.editEventTitle, 'Created Nov 28, 2025']]) {
    const dialog = await openEdit(page, title);
    await expect(dialog).toHaveAccessibleName(kind);
    await expect(line(dialog)).toHaveText(text);
    await shown(dialog);
    const before = (await storedList(page)).find((t) => t.title === title);
    await fieldsOf(dialog).title.fill(`${title}, renamed`);
    await fieldsOf(dialog).save.click();
    await expect(dialog).toHaveCount(0);
    const after = (await storedList(page)).find((t) => t.id === before.id);
    expect(after.title).toBe(`${title}, renamed`);
    expect(without(after, 'title', 'updatedAt'), 'nothing else is written').toBe(without(before, 'title', 'updatedAt'));
  }

  let dialog = await openEdit(page, 'No stamp');
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.editTitle);
  await expect(line(dialog)).toHaveCount(0);
  await fieldsOf(dialog).title.fill('No stamp, renamed');
  await fieldsOf(dialog).save.click();
  await expect(dialog).toHaveCount(0);
  expect(Object.keys((await storedList(page)).find((t) => t.id === 't_none')), 'no createdAt is made up').not.toContain('createdAt');

  await newButton(page).click();
  dialog = taskDialog(page);
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.newTitle);
  await expect(line(dialog)).toHaveCount(0);
  await fieldsOf(dialog).event.click();
  await expect(line(dialog)).toHaveCount(0);
  await fieldsOf(dialog).cancel.click();
  await expect(dialog).toHaveCount(0);

  // the second holder of a repeated id opens read-only
  dialog = await openEdit(page, 'Read only');
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.viewTitle);
  await expect(line(dialog)).toHaveText('Created Nov 28');
  await shown(dialog);
});

// v2.0.0 (R1-7-1, R1-7-2): a half-typed or impossible date or time reads as '' from the control, so it must be refused, never saved as "cleared"
const HALF = (page, field) => field.evaluate((el) => ({ value: el.value, bad: el.validity.badInput }));
/** Type the digits into the control from its first segment (en-US: month, day, year; hour, minute, AM or PM). */
const typeInto = async (page, field, keys) => {
  await field.focus();
  await page.keyboard.type(keys);
};

test('D15. (R1-7-1) an impossible or half-typed date or time is refused under its field, keeps the stored value and writes nothing; a real one then saves', async ({ page, isMobile }) => {
  test.skip(isMobile, "Chromium's emulated phone takes no typed date or time (its controls are pickers there), so no half-typed value can be made");
  const list = [item('t_d', 'Dated', { due: '2027-06-05' }), item('t_t', 'Timed', { due: '2027-06-05', dueTime: '10:00', reminders: [60] })];
  await open(page, list);
  const before = await rawList(page);
  const dateError = (dialog) => dialog.locator('[id^="task-date-error-"]');
  const timeError = (dialog) => dialog.locator('[id^="task-time-error-"]');

  // the date: 06/31 does not exist
  let dialog = await openEdit(page, 'Dated');
  let f = fieldsOf(dialog);
  await typeInto(page, f.due, '06312027');
  expect(await HALF(page, f.due), 'the control holds no value').toEqual({ value: '', bad: true });
  await f.save.click();
  await expect(dateError(dialog)).toHaveText(TASK_WORDS.dateInvalid);
  await expect(dateError(dialog)).toHaveAttribute('role', 'alert');
  await expect(f.due).toHaveAttribute('aria-invalid', 'true');
  await expect(f.due).toBeFocused();
  await storeIdle(page);
  expect(await rawList(page), 'the stored date stays').toBe(before);
  // a real date typed over it takes the message away and saves
  await f.due.fill('2027-07-01');
  await expect(dateError(dialog)).toBeHidden();
  await f.cancel.click();
  await expect(dialog).toHaveCount(0);

  // the time: one segment cleared
  dialog = await openEdit(page, 'Timed');
  f = fieldsOf(dialog);
  await f.dueTime.focus();
  await page.keyboard.press('Backspace');
  expect(await HALF(page, f.dueTime)).toEqual({ value: '', bad: true });
  await f.save.click();
  await expect(timeError(dialog)).toHaveText(TASK_WORDS.timeInvalid);
  await expect(f.dueTime).toHaveAttribute('aria-invalid', 'true');
  await expect(f.dueTime).toBeFocused();
  await storeIdle(page);
  expect(await rawList(page), 'the stored time and reminders stay').toBe(before);
  await f.cancel.click();

  // New: nothing is added
  await newButton(page).click();
  dialog = taskDialog(page);
  f = fieldsOf(dialog);
  await f.title.fill('New one');
  await typeInto(page, f.due, '02302027');
  await f.save.click();
  await expect(dateError(dialog)).toHaveText(TASK_WORDS.dateInvalid);
  await expect(dialog).toBeVisible();
  await storeIdle(page);
  expect(await rawList(page)).toBe(before);

  // an event's end, half typed, is refused; a task never reads the event's hidden end
  await f.due.fill('2027-07-01');
  await f.event.click();
  await f.start.fill('09:00');
  await typeInto(page, f.end, '1');
  expect((await HALF(page, f.end)).bad).toBe(true);
  await f.save.click();
  await expect(timeError(dialog)).toHaveText(TASK_WORDS.timeInvalid);
  await expect(f.end).toHaveAttribute('aria-invalid', 'true');
  await expect(f.end).toBeFocused();
  await storeIdle(page);
  expect(await rawList(page)).toBe(before);
  await f.task.click();
  await f.save.click();
  await expect(dialog).toHaveCount(0);
  expect((await storedList(page))[0]).toMatchObject({ title: 'New one', due: '2027-07-01', dueTime: '09:00' });
});

test('D16. (R1-7-2) a year of five or six digits and a half-typed one are refused under the date and write nothing; a stored one that nobody touched does not block a title edit', async ({ page, isMobile }) => {
  await open(page, [item('t_a', 'Alpha', { due: '2027-06-05' }), item('t_far', 'Far', { due: '20277-01-05' }), item('t_old', 'Old', { due: '0277-01-05' })]);
  const before = await rawList(page);
  const dateError = (dialog) => dialog.locator('[id^="task-date-error-"]');
  const refused = async (dialog, f, message) => {
    await f.save.click();
    await expect(dateError(dialog), message).toHaveText(TASK_WORDS.dateInvalid);
    await expect(f.due).toHaveAttribute('aria-invalid', 'true');
    await expect(f.due).toBeFocused();
    await storeIdle(page);
    expect(await rawList(page), message).toBe(before);
    await f.cancel.click();
    await expect(dialog).toHaveCount(0);
  };

  await newButton(page).click();
  let dialog = taskDialog(page);
  let f = fieldsOf(dialog);
  await f.title.fill('Too far');
  await f.due.fill('20277-01-05');
  await refused(dialog, f, 'a five-digit year set at once');

  // as a person types it, segment by segment: a digit too many, two too many, and a year left half typed (the emulated phone takes no typed date)
  for (const year of isMobile ? [] : ['20277', '202777', '2', '20']) {
    await newButton(page).click();
    dialog = taskDialog(page);
    f = fieldsOf(dialog);
    await f.title.fill('Typed');
    await typeInto(page, f.due, `0105${year}`);
    await refused(dialog, f, `New, the year typed as ${year}`);

    dialog = await openEdit(page, 'Alpha');
    f = fieldsOf(dialog);
    await typeInto(page, f.due, `0605${year}`);
    await refused(dialog, f, `Edit, the year typed as ${year}`);
  }

  for (const [title, due] of [['Far', '20277-01-05'], ['Old', '0277-01-05']]) {
    dialog = await openEdit(page, title);
    f = fieldsOf(dialog);
    await f.title.fill(`${title} away`);
    await f.save.click();
    await expect(dialog).toHaveCount(0);
    expect((await storedList(page)).find((t) => t.title === `${title} away`)).toMatchObject({ due });
  }
});
