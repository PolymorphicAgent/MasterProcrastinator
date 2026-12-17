// Shared by the tasks-*.spec.js specs (the task-list characterization of classic, v1.1.0). Not a spec itself.
// Only helpers that the stage-A helpers don't offer: fixture loading, booting classic on seeded data, reading the lists,
// the add and edit dialogs, and dialog (confirm) handling.

import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { readLocal, seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { knownUser, withCurrentVersion } from '../../helpers/classic-version.js';
import { waitForLoaded } from './ready.js';

/** A user who has been here before at classic's version: no About dialog, no version notes. */
export const KNOWN = knownUser();

export const TODO = '#todoList .todo-item';
export const DONE = '#completedList .todo-item';

/** A fixture from tests/fixtures (data, never code: its strings only go into the browser under test). */
export function fixture(name) {
  return withCurrentVersion(JSON.parse(fs.readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), 'utf8'))); // a known user's lastLoadedVersion is classic's current VERSION
}

/** A task as classic's add dialog stores it, for seeding. */
export function task(id, title, extra = {}) {
  return { id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra };
}

/**
 * Run an action and return the page's clock before and after it: a stamp (updatedAt, completedAt, createdAt) that the
 * action wrote lies in [before, after] (v1.1.2's mutation stamps, §4.3).
 */
export async function within(page, action) {
  const before = await page.evaluate(() => Date.now());
  await action();
  const after = await page.evaluate(() => Date.now());
  return { before, after };
}

/** `value` is a stamp written inside the window that `within` returned. */
export function expectStamp(value, win) {
  expect(typeof value).toBe('number');
  expect(value).toBeGreaterThanOrEqual(win.before);
  expect(value).toBeLessThanOrEqual(win.after);
}

/** Tick or untick a checkbox (a click event on mobile, see tap). */
export async function setChecked(locator, checked) {
  if ((await locator.isChecked()) !== checked) await locator.click();
  await expect(locator).toBeChecked({ checked });
}

/** Wait until classic's first render has run and its load has finished (state.loaded, v1.1.2: see ready.js). */
export async function waitForApp(page) {
  await waitForLoaded(page);
}

/** Seed storage (known user by default), open classic at `base` (CLASSIC_URL, or a characterized test's base), wait for its first render. */
export async function boot(page, { tasks, local = {}, files = [], known = true, base = CLASSIC_URL } = {}) {
  await seed(page, { local: { ...(known ? KNOWN : {}), ...(tasks ? { 'hw.tasks': tasks } : {}), ...local }, files });
  await page.goto(base);
  await waitForApp(page);
}

/** Boot on a fixture file ({ local, files }). */
export async function bootFixture(page, name, extraLocal = {}, base = CLASSIC_URL) {
  const fx = fixture(name);
  await boot(page, { local: { ...fx.local, ...extraLocal }, files: fx.files ?? [], known: false, base });
  return fx;
}

/** Assert both lists at once (waits for them: the rendering is synchronous, but a click may be async). */
export async function expectLists(page, active, done) {
  await expect(page.locator(`${TODO} .title`)).toHaveText(active);
  await expect(page.locator(`${DONE} .title`)).toHaveText(done);
}

/** The parsed hw.tasks, or null if the key is missing. */
export async function storedTasks(page) {
  const raw = (await readLocal(page, ['hw.tasks']))['hw.tasks'];
  return raw == null ? null : JSON.parse(raw);
}

export const storedIds = async (page) => (await storedTasks(page)).map((t) => t.id);

/** The task card with this title (first match). */
export const card = (page, title) => page.locator('.todo-item').filter({ has: page.locator('.title', { hasText: new RegExp(`^${escapeRegExp(title)}$`) }) }).first();

export function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Fill the open item dialog; omitted fields are left as they are. */
export async function fillDialog(page, { title, due, description, color } = {}) {
  if (title !== undefined) await page.fill('#titleInput', title);
  if (due !== undefined) await page.fill('#dueInput', due);
  if (description !== undefined) await page.fill('#descInput', description);
  if (color !== undefined) await page.fill('#colorInput', color);
}

/** New Task, fill, Save (a click on Save, never Enter: B10). */
export async function addTask(page, fields) {
  await page.locator('#newItemBtn').click();
  await expect(page.locator('#itemDialog')).toBeVisible();
  await fillDialog(page, fields);
  await page.locator('#saveItemBtn').click();
  await expect(page.locator('#itemDialog')).toBeHidden();
}

/** Open the edit dialog of the card with this title. */
export async function openEdit(page, title) {
  await card(page, title).locator('.edit-btn').click();
  await expect(page.locator('#itemDialog')).toBeVisible();
  await expect(page.locator('#dialogTitle')).toHaveText('Edit Task');
}

/**
 * Answer every alert, confirm and prompt in this page from now on. Returns the list that fills with
 * { type, message } (a dialog nobody answers is dismissed by Playwright, which would be a confirm answering "Cancel").
 */
export function answerDialogs(page, accept = true) {
  const seen = [];
  const onDialog = async (dialog) => {
    seen.push({ type: dialog.type(), message: dialog.message() });
    if (accept) await dialog.accept();
    else await dialog.dismiss();
  };
  page.on('dialog', onDialog);
  seen.stop = () => page.off('dialog', onDialog);
  return seen;
}

/**
 * Drag the handle of one card onto a list (a selector such as '#completedList': dropped below its last card) or onto
 * another card (dropped above or below its middle). Desktop and tablet use a real mouse drag.
 *
 * Mobile: the same dragstart, dragover and drop events that a browser sends are dispatched on the elements, with the
 * clientY that a drop at that place would have (classic's handlers read only clientY and the DOM). v1.1.4 tried
 * Playwright's own dragTo in the mobile project after B26 was fixed (classic now fits the 390 px screen and no click is
 * refused): it finds the handle and the target and then does nothing, with no error. Chromium's mobile emulation
 * (`isMobile` with touch) doesn't turn mouse movements into an HTML5 drag, which is the emulation's limit and not our
 * page's, so the branch stays, for that reason and not the old one (the page wider than the screen).
 */
export async function dragCard(page, fromTitle, target, { where = 'above' } = {}) {
  const handle = card(page, fromTitle).locator('.drag-handle');
  const onList = typeof target === 'string' && target.startsWith('#');
  const list = onList ? page.locator(target) : card(page, target).locator('xpath=ancestor::ul[1]');
  const dest = onList ? list : card(page, target);
  const box = await dest.boundingBox();
  const offset = onList ? Math.max(box.height - 4, 2) : where === 'above' ? 3 : box.height - 3;

  if (test.info().project.name !== 'mobile') {
    await handle.dragTo(dest, { targetPosition: { x: box.width / 2, y: offset } });
    return;
  }
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  await handle.dispatchEvent('dragstart', { dataTransfer });
  await list.dispatchEvent('dragover', { dataTransfer, clientY: box.y + offset });
  await list.dispatchEvent('drop', { dataTransfer, clientY: box.y + offset });
}
