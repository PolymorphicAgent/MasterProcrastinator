// Shared by the tasks-*.spec.js specs (the task-list characterization of classic, v1.1.0). Not a spec itself.
// Only helpers that the stage-A helpers don't offer: fixture loading, booting classic on seeded data, reading the lists,
// the add and edit dialogs, and dialog (confirm) handling.

import fs from 'node:fs';
import { expect } from '@playwright/test';
import { readLocal, seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';

/** A user who has been here before at classic's version: no About dialog, no version notes. */
export const KNOWN = { noFirstVisit: 'true', lastLoadedVersion: { major: 1, minor: 0, ver: 1 } };

export const TODO = '#todoList .todo-item';
export const DONE = '#completedList .todo-item';

/** A fixture from tests/fixtures (data, never code: its strings only go into the browser under test). */
export function fixture(name) {
  return JSON.parse(fs.readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), 'utf8'));
}

/** A task as classic's add dialog stores it, for seeding. */
export function task(id, title, extra = {}) {
  return { id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra };
}

/** Wait until classic's first render has run (render() always sets the progress bar's width). */
export async function waitForApp(page) {
  await page.waitForFunction(() => document.getElementById('progressBar')?.style.width !== '');
}

/** Seed storage (known user by default), open classic, wait for its first render. */
export async function boot(page, { tasks, local = {}, files = [], known = true } = {}) {
  await seed(page, { local: { ...(known ? KNOWN : {}), ...(tasks ? { 'hw.tasks': tasks } : {}), ...local }, files });
  await page.goto(CLASSIC_URL);
  await waitForApp(page);
}

/** Boot on a fixture file ({ local, files }). */
export async function bootFixture(page, name, extraLocal = {}) {
  const fx = fixture(name);
  await boot(page, { local: { ...fx.local, ...extraLocal }, files: fx.files ?? [], known: false });
  return fx;
}

export const titles = (page, selector) => page.locator(`${selector} .title`).allTextContents();
export const todoTitles = (page) => titles(page, TODO);
export const doneTitles = (page) => titles(page, DONE);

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
  await page.click('#newItemBtn');
  await expect(page.locator('#itemDialog')).toBeVisible();
  await fillDialog(page, fields);
  await page.click('#saveItemBtn');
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

/** Drag the handle of one card onto a list (or onto a card), dropping above or below the middle of the target. */
export async function dragCard(page, fromTitle, target, { where = 'above' } = {}) {
  const source = card(page, fromTitle).locator('.drag-handle');
  if (typeof target === 'string' && target.startsWith('#')) {
    // a list: drop at its end (below every card)
    const list = page.locator(target);
    const box = await list.boundingBox();
    await source.dragTo(list, { targetPosition: { x: box.width / 2, y: Math.max(box.height - 4, 2) } });
    return;
  }
  const dest = card(page, target);
  const box = await dest.boundingBox();
  await source.dragTo(dest, { targetPosition: { x: box.width / 2, y: where === 'above' ? 3 : box.height - 3 } });
}
