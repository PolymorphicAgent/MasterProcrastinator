// The keys of the task dialog and the page's `N` (v1.3.7; roadmap section 7, O2, B10, B32): `n` opens New only where no field, dialog, menu or drag holds the
// key; Esc closes without a write; Enter in the title or the date saves and anywhere else does what the browser does (Enter never activates Cancel);
// Ctrl+Enter and Cmd+Enter save from anywhere; a Save is single-flight however it is started; Ctrl+Z in a field stays the field's. Real mode at `/`,
// the three Chromium projects (K1 `@smoke` also in Firefox, and in WebKit reduced: its store is read-only there).
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   K1   `wireNewKey` without `preventDefault()` (the title holds `n`)
//   K2a  `newKeyAllowed` comparing `e.key.toLowerCase()` (Shift+N opens)
//   K2b  the `dialog[open]` guard, the `menuOpen` guard and the `dragActive` guard dropped
//   K2c  an `N` listener wired before ready (a page that is not ready toasts or opens a dialog; it is wired in the same synchronous step as `createList`, so
//        `live` and `S.dead` after ready are covered by tests/unit/ui-keyboard.test.js only)
//   K4   Enter saving from any input (the description saves, Enter on Cancel...)
//   K6   the in-flight flag and `setBusy` set after the first `await` (both double submits make two tasks)
//   K6b  Escape closing a busy dialog (the keydown not prevented and the `cancel` listener ignoring `busy`: dialogs.js has three layers, one alone is not seen)
//   K3   closing the dialog saving the draft;  K5  no Ctrl+Enter handler;  K7  `isTextEntry` not counting a textarea
//   K8   (v1.4.4) the × of a tile without `tabindex="-1"` (two Tab stops per tile)

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { sealedLocal } from '../../helpers/seal.js';
import { STORAGE_SPY } from '../classic/store-support.js';
import { fakeLog, fakes, heldCount, releaseHeld } from '../classic/inline-support.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { TASK_WORDS } from '../../../src/ui/task-model.js';
import {
  cardOfApp, colorTile, dragCard, iconTile, noWebGL, openCardMenu, openEdit, particleControls, pickFiles, saveCurrentColorButton, saveCurrentIconButton, seedApp, seedList,
  seedTiles, storeIdle, storedList, taskDialog, untestable, waitBooted,
} from './support.js';
import { taskWrites } from './tabs-support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const SMOKE = { tag: '@smoke' };
const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });
const FOUR = () => [item('t_a', 'Alpha'), item('t_b', 'Bravo'), item('t_c', 'Charlie'), item('t_d', 'Delta')];

const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const rawList = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];
const titlesOf = async (page) => (await storedList(page)).map((t) => t.title);
const newButton = (page) => page.getByRole('button', { name: 'New task', exact: true });
const openDialogs = (page) => page.locator('dialog[open]');
const fieldsOf = (dialog) => ({
  title: dialog.getByRole('textbox', { name: 'Title', exact: true }),
  due: dialog.getByLabel('Due date', { exact: true }),
  description: dialog.getByRole('textbox', { name: /^Description/ }),
  save: dialog.getByRole('button', { name: 'Save', exact: true }),
  cancel: dialog.getByRole('button', { name: 'Cancel', exact: true }),
  close: dialog.getByRole('button', { name: 'Close', exact: true }),
});
const textFile = (name, text = name) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text, 'utf8') });
/** The number of `hw.tasks` writes the spy saw (a write of the list is one entry, its seal another). */
const listWrites = async (page) => (await taskWrites(page)).filter((w) => w.key === 'hw.tasks').length;

/** Seed `list` and open `/` with the Storage spy (and `config` for `fakes()` when given), ready. Resolves `{ blobs }`. */
async function open(page, list, { local = {}, config = null, files = [] } = {}) {
  const { blobs } = await seedList(page, list, { local, files });
  if (config !== null) await fakes(page, config);
  await page.addInitScript(STORAGE_SPY);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  return { blobs };
}

/** Record `defaultPrevented` of every keydown at the end of the window's bubble phase (a listener added after the page's own ones). */
const recordPrevented = (page) => page.evaluate(() => {
  window.__prevented = [];
  window.addEventListener('keydown', (e) => window.__prevented.push({ key: e.key, prevented: e.defaultPrevented }));
});
const preventedLog = (page) => page.evaluate(() => window.__prevented);

test('K1. n opens New with an empty title (the key is swallowed); a second n typed in the title is text @smoke', SMOKE, async ({ page }, testInfo) => {
  const { blobs } = await open(page, FOUR());
  await recordPrevented(page);
  await page.locator('body').click({ position: { x: 1, y: 1 } });
  await page.keyboard.press('n');
  if (!blobs) {
    untestable(testInfo, "Playwright's WebKit cannot store a Blob in IndexedDB: the store is read-only (first-load), so n shows the store's reason and opens no dialog");
    await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.readOnly['first-load']); // Changes on purpose in v1.9.0: Report this
    await expect(taskDialog(page)).toHaveCount(0);
    return;
  }
  const dialog = taskDialog(page);
  await expect(dialog).toBeVisible();
  await expect(openDialogs(page)).toHaveCount(1);
  const f = fieldsOf(dialog);
  await expect(f.title).toBeFocused();
  await expect(f.title, 'the key opened the dialog and was not typed into it').toHaveValue('');
  expect((await preventedLog(page)).find((e) => e.key === 'n').prevented, 'the key press is swallowed').toBe(true);
  await page.keyboard.press('n');
  await expect(f.title).toHaveValue('n');
  await expect(openDialogs(page)).toHaveCount(1);
});

test('K2a. n opens nothing in a field, a combobox, an editable element or on a card\'s checkbox, nor with Ctrl, Meta, Alt, Shift, in a composition or held down', async ({ page }) => {
  await open(page, FOUR());
  await recordPrevented(page);
  const nothing = async (what) => {
    await expect(openDialogs(page), what).toHaveCount(0);
  };
  // the search box, then the sort combobox (a native select: n only moves its typeahead)
  await page.getByRole('button', { name: 'More options', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Search tasks…/ }).click();
  const input = page.getByRole('searchbox', { name: 'Search tasks', exact: true });
  await expect(input).toBeFocused();
  await page.keyboard.press('n');
  await expect(input).toHaveValue('n');
  await nothing('the search box');
  await input.fill('');
  const sort = page.getByRole('combobox', { name: 'Sort', exact: true });
  await sort.focus();
  await page.keyboard.press('n');
  await nothing('the sort combobox');

  // an editable element and its child
  await page.evaluate(() => {
    const host = document.createElement('div');
    host.id = 'planted';
    host.setAttribute('contenteditable', 'true');
    const child = document.createElement('span');
    child.id = 'planted-child';
    child.tabIndex = -1;
    child.textContent = 'child';
    host.append(child);
    document.body.append(host);
  });
  await page.locator('#planted').focus();
  await page.keyboard.press('n');
  await nothing('a contenteditable');
  await page.locator('#planted-child').focus();
  await page.keyboard.press('n');
  await nothing("a contenteditable's child");

  // a card's checkbox (classic's rule: the field rule includes it)
  const box = cardOfApp(page, 'Alpha').first().getByRole('checkbox', { name: WORDS.markComplete('Alpha'), exact: true });
  await box.focus();
  await page.keyboard.press('n');
  await nothing("a card's checkbox");
  await expect(box).not.toBeChecked();

  // the modifiers, on the body
  await page.locator('body').click({ position: { x: 1, y: 1 } });
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  for (const combo of ['Control+n', 'Meta+n', 'Alt+n', 'Shift+N']) {
    await page.keyboard.press(combo);
    await nothing(combo);
  }
  // composition and held-down keys, as events (a real IME is not drivable): none may be prevented either
  const flags = await page.evaluate(() => [
    { key: 'n', isComposing: true },
    { key: 'n', keyCode: 229 },
    { key: 'n', repeat: true },
  ].map((init) => window.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true }))));
  expect(flags, 'dispatchEvent answers true when nobody prevented the event').toEqual([true, true, true]);
  await nothing('a composition, keyCode 229 and a repeat');
  const log = await preventedLog(page);
  expect(log.filter((e) => e.key === 'n' || e.key === 'N').every((e) => e.prevented === false), 'no n that opens nothing is prevented').toBe(true);

  // the control: a bare n on the body does open it (so the nothings above are the guards' work)
  await page.keyboard.press('n');
  await expect(taskDialog(page)).toBeVisible();
});

test('K2b. n opens nothing with Settings (and a field of it), About, the inline Delete question or a ⋯ menu open, or during a drag', async ({ page }) => {
  const { list: base } = await seedApp(page, 'v1-classic-legacy-inline');
  const list = [...base, item('t_a', 'Alpha'), item('t_b', 'Bravo'), item('t_c', 'Charlie')];
  await seedApp(page, 'v1-classic-legacy-inline', { local: sealedLocal(list) });
  await fakes(page, { putFail: 'files' });
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const onlyOne = async (what, n = 1) => {
    await expect(openDialogs(page), what).toHaveCount(n);
    await expect(taskDialog(page), what).toHaveCount(0);
  };

  // Settings, a field of it, and its About tab
  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(settings).toBeVisible();
  await page.keyboard.press('n');
  await onlyOne('Settings');
  await page.getByRole('tab', { name: 'Appearance', exact: true }).click();
  const max = particleControls(settings).max;
  await max.focus();
  await page.keyboard.press('n');
  await onlyOne('a Settings field');
  await page.getByRole('tab', { name: 'About', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'About', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('n');
  await onlyOne('About');
  await page.keyboard.press('Escape');
  await expect(openDialogs(page)).toHaveCount(0);

  // the inline Delete question
  const menu = await openCardMenu(page, 'Inline icon and two attachments');
  await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  const ask = page.getByRole('dialog', { name: WORDS.inlineDeleteTitle, exact: true });
  await expect(ask).toBeVisible();
  await page.keyboard.press('n');
  await onlyOne('the inline Delete question');
  await ask.getByRole('button', { name: WORDS.inlineDeleteCancel, exact: true }).click();
  await expect(openDialogs(page)).toHaveCount(0);

  // a ⋯ menu
  const more = await openCardMenu(page, 'Alpha');
  await page.keyboard.press('n');
  await expect(more).toBeVisible();
  await expect(openDialogs(page), 'a menu is no dialog, and n is not for it').toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(more).toHaveCount(0);

  // a held drag
  await dragCard(page, 'Alpha', 'Charlie', { hold: true });
  await expect(page.locator('.drag-ghost')).toHaveCount(1);
  await page.keyboard.press('n');
  await expect(openDialogs(page), 'during a drag').toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('.drag-ghost')).toHaveCount(0);
  // and after it, n works again
  await page.locator('body').click({ position: { x: 1, y: 1 } });
  await page.keyboard.press('n');
  await expect(taskDialog(page)).toBeVisible();
});

test('K2c. n does nothing before the page is ready, shows the reason on a read-only store, and opens nothing over a first-load dialog', async ({ page, context }) => {
  // before ready: the store never opens (IndexedDB hangs), so the page is still booting
  await seedList(page, FOUR());
  await fakes(page, { openMode: 'hang' });
  await page.goto(REAL_URL);
  await expect(page.locator('html')).toHaveAttribute('data-mp-boot', 'booting');
  await page.locator('body').click({ position: { x: 1, y: 1 } });
  await page.keyboard.press('n');
  await newButton(page).click();
  await expect(taskDialog(page)).toHaveCount(0);
  // an immediate count, not a retrying one: a toast that shows and ends within the retry window must still fail the test
  expect(await page.locator('.toast').count(), 'no toast before ready').toBe(0);
  await expect(page.locator('html')).toHaveAttribute('data-mp-boot', 'booting');
  await page.close();

  // a read-only store (a newer schema): the reason as a toast, no dialog; and the key says it the same way
  const readOnly = await context.newPage();
  await seedList(readOnly, FOUR(), { local: { 'hw.schema': '3' } });
  await readOnly.goto(REAL_URL);
  expect(await waitBooted(readOnly)).toBe('ready');
  await readOnly.locator('body').click({ position: { x: 1, y: 1 } });
  await readOnly.keyboard.press('n');
  await expect(toastOf(readOnly).locator('.toast-text')).toHaveText(WORDS.readOnly['schema-newer']); // Changes on purpose in v1.9.0: Report this
  await expect(taskDialog(readOnly)).toHaveCount(0);

  // a first-load dialog is open (a profile that has not seen it): n opens nothing over it
  const fresh = await context.newPage();
  await seedList(fresh, FOUR(), { seen: false });
  await fresh.goto(REAL_URL);
  await expect(fresh.locator('dialog[open]')).toHaveCount(1);
  await fresh.keyboard.press('n');
  await expect(fresh.locator('dialog[open]')).toHaveCount(1);
  await expect(taskDialog(fresh)).toHaveCount(0);
});

test('K3. Esc closes New and Edit without a write, whatever was typed', async ({ page }) => {
  await open(page, FOUR());
  const seeded = await rawList(page);
  await newButton(page).click();
  let dialog = taskDialog(page);
  await fieldsOf(dialog).title.fill('Never saved');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  dialog = await openEdit(page, 'Bravo');
  await fieldsOf(dialog).title.fill('Bravo changed');
  await fieldsOf(dialog).description.fill('and a description');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await storeIdle(page);
  expect(await taskWrites(page)).toEqual([]);
  expect(await rawList(page)).toBe(seeded);
  expect(await page.locator('.toast').count(), 'Esc says nothing').toBe(0);
});

test('K4. Enter in the title or the date saves once; in the description it adds a line; on Cancel or ✕ it closes without a write; in a composition it saves nothing; it never activates Cancel', async ({ page }) => {
  await open(page, FOUR());
  const written = () => listWrites(page);

  // the title of a new task
  await newButton(page).click();
  let dialog = taskDialog(page);
  let f = fieldsOf(dialog);
  await f.title.fill('Entered');
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => titlesOf(page)).toEqual(['Entered', 'Alpha', 'Bravo', 'Charlie', 'Delta']);
  expect(await written(), 'one Save, one write').toBe(1);

  // the date of an edit
  dialog = await openEdit(page, 'Bravo');
  f = fieldsOf(dialog);
  await f.due.fill('2026-12-25');
  await f.due.focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await storedList(page)).find((t) => t.id === 't_b').due).toBe('2026-12-25');
  expect(await written()).toBe(2);

  // Enter in the description adds a line and the dialog stays
  dialog = await openEdit(page, 'Charlie');
  f = fieldsOf(dialog);
  await f.description.focus();
  await page.keyboard.type('one');
  await page.keyboard.press('Enter');
  await page.keyboard.type('two');
  await expect(f.description).toHaveValue('one\ntwo');
  await expect(dialog).toBeVisible();
  expect(await written()).toBe(2);

  // Enter on ✕ (the dialog's Close) and on Cancel closes and saves nothing
  await f.title.fill('Charlie changed');
  await dialog.getByRole('button', { name: 'Close', exact: true }).first().focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  dialog = await openEdit(page, 'Charlie');
  f = fieldsOf(dialog);
  await f.title.fill('Charlie changed');
  await f.cancel.focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await storeIdle(page);
  expect(await written(), 'closing wrote nothing').toBe(2);
  expect(await titlesOf(page)).toEqual(['Entered', 'Alpha', 'Bravo', 'Charlie', 'Delta']);

  // a composition: Enter chooses a candidate, it does not save
  dialog = await openEdit(page, 'Delta');
  f = fieldsOf(dialog);
  await f.title.fill('Delta composed');
  const results = await f.title.evaluate((el) => [{ isComposing: true }, { keyCode: 229 }].map((init) => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init }));
    return true;
  }));
  expect(results).toEqual([true, true]);
  await expect(dialog).toBeVisible();
  expect(await written()).toBe(2);
  await f.cancel.click();
  await expect(dialog).toHaveCount(0);
});

test('K4b. from every field Enter never activates Cancel: the draft of a removal toggle and of the description is kept, the title and the date save it', async ({ page }) => {
  const A = { id: 'f_enteratt01', name: 'att.txt', type: 'text/plain' };
  const HAS = item('t_has', 'Has file', { attachments: [A] });
  await open(page, [HAS, item('t_b', 'Bravo')], { files: [{ ...A, text: 'x' }] });
  const dialog = await openEdit(page, 'Has file');
  const f = fieldsOf(dialog);
  // the ✕ toggle: Enter toggles it (a button's own click), the dialog stays, the draft is kept
  const toggle = dialog.getByRole('button', { name: 'Remove att.txt', exact: true });
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('button', { name: 'Keep att.txt', exact: true })).toBeVisible();
  await expect(dialog).toBeVisible();
  // the description
  await f.description.focus();
  await page.keyboard.type('kept');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await expect(f.description).toHaveValue('kept\n');
  // the title saves the whole draft: it is not discarded by a Cancel
  await f.title.focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  const saved = (await storedList(page)).find((t) => t.id === 't_has');
  expect(saved).toMatchObject({ description: 'kept\n', attachments: [] });
});

test('K5. Ctrl+Enter from the description and Meta+Enter from a button save', async ({ page }) => {
  await open(page, FOUR());
  let dialog = await openEdit(page, 'Alpha');
  let f = fieldsOf(dialog);
  await f.description.focus();
  await page.keyboard.type('by ctrl');
  await page.keyboard.press('Control+Enter');
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await storedList(page)).find((t) => t.id === 't_a').description).toBe('by ctrl');

  dialog = await openEdit(page, 'Bravo');
  f = fieldsOf(dialog);
  await f.title.fill('Bravo by meta');
  await f.cancel.focus();
  await page.keyboard.press('Meta+Enter');
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => titlesOf(page)).toEqual(['Alpha', 'Bravo by meta', 'Charlie', 'Delta']);
  expect(await listWrites(page)).toBe(2);
});

const DOUBLES = [
  ['two clicks in one task', (dialog) => dialog.evaluate((el) => { const b = [...el.querySelectorAll('button')].find((x) => x.classList.contains('primary-btn')); b.click(); b.click(); })],
  ['a click and Ctrl+Enter', (dialog) => dialog.evaluate((el) => {
    [...el.querySelectorAll('button')].find((x) => x.classList.contains('primary-btn')).click();
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
  })],
];

for (const [name, double] of DOUBLES) {
  test(`K6. (B10) double submit, ${name}, with a file: one task and one put`, async ({ page }) => {
    await open(page, FOUR(), { config: {} });
    await newButton(page).click();
    const dialog = taskDialog(page);
    await fieldsOf(dialog).title.fill('Once');
    await pickFiles(page, TASK_WORDS.addFiles, textFile('one.txt'));
    await double(dialog);
    await expect(dialog).toHaveCount(0);
    await storeIdle(page);
    const list = await storedList(page);
    expect(list.filter((t) => t.title === 'Once'), 'one task').toHaveLength(1);
    expect(list.length).toBe(5);
    expect((await fakeLog(page, 'puts')).filter((id) => String(id).startsWith('f_')), 'one put per file').toHaveLength(1);
    expect(await listWrites(page)).toBe(1);
  });
}

test('K6b. (B10) Enter and repeated Esc presses during a held file put do nothing; the dialog closes on its result with one task and one put', async ({ page }) => {
  await open(page, FOUR(), { config: { holdComplete: 'files' } });
  await newButton(page).click();
  const dialog = taskDialog(page);
  const f = fieldsOf(dialog);
  await f.title.fill('Once');
  await pickFiles(page, TASK_WORDS.addFiles, textFile('one.txt'));
  await f.save.click();
  await expect.poll(() => heldCount(page), 'the put is held').toBe(1);
  await expect(dialog).toHaveAttribute('aria-busy', 'true');
  await f.title.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+Enter');
  // three Escs: Chromium lets two close requests be cancelled and closes at the third unless the keydown itself is prevented (components.spec D11)
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('Escape');
  await expect(dialog, 'Esc does nothing during the attempt').toBeVisible();
  expect(await heldCount(page), 'no second put began').toBe(1);
  await releaseHeld(page);
  await expect(dialog).toHaveCount(0);
  await storeIdle(page);
  const list = await storedList(page);
  expect(list.filter((t) => t.title === 'Once')).toHaveLength(1);
  expect(list.length).toBe(5);
  expect((await fakeLog(page, 'puts')).filter((id) => String(id).startsWith('f_'))).toHaveLength(1);
});

test('K7. Ctrl+Z in the description undoes the typing and leaves the list (and the list Undo that is shown) alone', async ({ page }) => {
  await open(page, FOUR());
  // a list toast with an Undo is shown: a completion
  await cardOfApp(page, 'Delta').first().getByRole('checkbox', { name: WORDS.markComplete('Delta'), exact: true }).click();
  await expect(toastOf(page)).toHaveText(`${WORDS.completed('Delta')}Undo`);
  await storeIdle(page);
  const afterComplete = await rawList(page);
  const dialog = await openEdit(page, 'Alpha');
  const f = fieldsOf(dialog);
  await f.description.focus();
  await page.keyboard.type('typed text');
  await expect(f.description).toHaveValue('typed text');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(f.description, "Ctrl+Z is the field's").toHaveValue('');
  await storeIdle(page);
  expect(await rawList(page), 'the list was not undone').toBe(afterComplete);
  await expect(toastOf(page), 'its Undo is still there').toHaveText(`${WORDS.completed('Delta')}Undo`);
  await f.cancel.click();
  await expect(dialog).toHaveCount(0);
});

// Changes on purpose in v1.4.4: the saved tiles and "+ Save current" sit in the Color and Icon fields, between the color input and Upload…
test('K8. Tab goes from the color input through one stop per saved color (never its ×) to + Save current, then through the saved icons, their + Save current and Upload…', async ({ page }) => {
  const ICON = { id: 'f_k8icon01', name: 'dot.png', type: 'image/png', base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' };
  await seedList(page, FOUR());
  await seedTiles(page, { colors: ['#111111', '#222222'], icons: [ICON.id], files: [ICON] });
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const dialog = await openEdit(page, 'Alpha');
  await expect(iconTile(dialog, 1, 'dot.png')).toBeVisible();
  await dialog.getByLabel('Task color', { exact: true }).focus();
  const stops = [
    colorTile(dialog, '#111111'), colorTile(dialog, '#222222'), saveCurrentColorButton(dialog),
    iconTile(dialog, 1, 'dot.png'), saveCurrentIconButton(dialog), dialog.getByRole('button', { name: TASK_WORDS.upload, exact: true }),
  ];
  for (const [i, stop] of stops.entries()) {
    await page.keyboard.press('Tab');
    await expect(stop, `Tab ${i + 1}`).toBeFocused();
  }
});
