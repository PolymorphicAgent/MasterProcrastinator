// Shared by the files-*.spec.js specs (attachments, icons, export and import of classic, v1.1.0). Not a spec itself.
// Only what the stage-A helpers don't offer: fixtures, booting classic on seeded data, dialogs, and file reading.

import fs from 'node:fs';
import zlib from 'node:zlib';
import { expect, test } from '@playwright/test';
import { readFiles, readLocal, seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';

/** A user who has been here before at classic's version: no About dialog, no version notes. */
export const KNOWN = { noFirstVisit: 'true', lastLoadedVersion: { major: 1, minor: 0, ver: 1 } };

export const TODO = '#todoList .todo-item';
export const DONE = '#completedList .todo-item';

/** A fixture from tests/fixtures as text (data, never code: its strings only go into the browser under test). */
export function fixtureText(name) {
  return fs.readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), 'utf8');
}
export const fixture = (name) => JSON.parse(fixtureText(name));

/** What `setInputFiles` takes for a fixture used as the import file. */
export function importPayload(name, as = 'todo-list.json') {
  return { name: as, mimeType: 'application/json', buffer: Buffer.from(fixtureText(name), 'utf8') };
}

/** A task as classic's add dialog stores it. */
export function task(id, title, extra = {}) {
  return { id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra };
}

/**
 * Wait until classic's first render has run (render() always sets the progress bar's width) and the 3 s typing animation of
 * the title has finished: while it runs, the header covers the buttons on a narrow screen and clicks don't land.
 */
export async function waitForApp(page) {
  await page.waitForFunction(() => document.getElementById('progressBar')?.style.width !== '');
  await page.waitForFunction(() => {
    const el = document.querySelector('.typing-title');
    const typing = el?.getAnimations().find((a) => a.animationName === 'typing');
    return !typing || typing.playState === 'finished';
  });
}

/** Seed storage (known user by default), open classic, wait for its first render. */
export async function boot(page, { tasks, local = {}, files = [], known = true } = {}) {
  await seed(page, { local: { ...(known ? KNOWN : {}), ...(tasks ? { 'hw.tasks': tasks } : {}), ...local }, files });
  await page.goto(CLASSIC_URL);
  await waitForApp(page);
}

/** Boot on a { local, files } fixture such as v1-inline-legacy.json. */
export async function bootInline(page, name) {
  const fx = fixture(name);
  await boot(page, { local: fx.local, files: fx.files ?? [] });
  return fx;
}

/**
 * Click an element (a selector or a locator). On the mobile project classic's layout is 879 px wide on the 390 px screen
 * (the header's buttons sit at x=741, outside the header's own box), and once the visual viewport has been panned to a
 * button, Playwright's pointer clicks on the page and its dialogs land on whatever sits at that point (the header, the
 * dialog's own box). There, the click event is dispatched on the element itself; elsewhere a real click is made.
 */
export async function press(page, target) {
  const loc = typeof target === 'string' ? page.locator(target) : target;
  if (test.info().project.name === 'mobile') await loc.dispatchEvent('click');
  else await loc.click();
}

/** The parsed hw.tasks, or null if the key is missing. */
export async function storedTasks(page) {
  const raw = (await readLocal(page, ['hw.tasks']))['hw.tasks'];
  return raw == null ? null : JSON.parse(raw);
}

/** The file records as { id, name, type, size, text } (text is the UTF-8 decoding of the bytes). */
export async function storedFiles(page) {
  return (await readFiles(page)).map((f) => ({ id: f.id, name: f.name, type: f.type, size: f.size, base64: f.base64, text: Buffer.from(f.base64, 'base64').toString('utf8') }));
}

/** The bytes a data URL carries. */
export function bytesOfDataURL(dataURL) {
  const comma = dataURL.indexOf(',');
  const header = dataURL.slice(0, comma);
  const body = dataURL.slice(comma + 1);
  return header.includes('base64') ? Buffer.from(body, 'base64') : Buffer.from(decodeURIComponent(body), 'latin1');
}

/** A real PNG, w x h pixels of one color, as a buffer (for setInputFiles). */
export function png(w, h, [r, g, b]) {
  // the CRC comes from zlib.crc32 (Node 22+)
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [r, g, b]).flat())]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** The task card with this exact title (first match). */
export const card = (page, title) =>
  page.locator('.todo-item').filter({ has: page.locator('.title', { hasText: new RegExp(`^${escapeRegExp(title)}$`) }) }).first();

export function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Collect the dialogs (confirm, alert) the page opens. `answers` is what confirm() gets, in order (default: accept all).
 * Returns { seen: [{type, message}], answer(next) }.
 */
export function dialogs(page, answers = []) {
  const seen = [];
  const queue = [...answers];
  page.on('dialog', async (d) => {
    seen.push({ type: d.type(), message: d.message() });
    if (d.type() === 'confirm') {
      const a = queue.length ? queue.shift() : true;
      await (a ? d.accept() : d.dismiss());
    } else {
      await d.accept();
    }
  });
  return { seen, answer: (...next) => queue.push(...next) };
}

/** Open New Task, fill the title and optional files, and click Save (a click, never Enter: B10). */
export async function addTask(page, { title, due, description, icon, files } = {}) {
  await press(page, '#newItemBtn');
  await expect(page.locator('#itemDialog')).toHaveJSProperty('open', true);
  await page.fill('#titleInput', title);
  if (due !== undefined) await page.fill('#dueInput', due);
  if (description !== undefined) await page.fill('#descInput', description);
  if (icon) await page.setInputFiles('#iconInput', icon);
  if (files) await page.setInputFiles('#filesInput', files);
  await press(page, '#saveItemBtn');
  await expect(page.locator('#itemDialog')).toHaveJSProperty('open', false);
}

/** Open the editor of the card with this title. */
export async function openEdit(page, title) {
  await press(page, card(page, title).locator('.edit-btn'));
  await expect(page.locator('#itemDialog')).toHaveJSProperty('open', true);
  await expect(page.locator('#dialogTitle')).toHaveText('Edit Task');
}

/** Click Save in the open dialog and wait for it to close. */
export async function saveDialog(page) {
  await press(page, '#saveItemBtn');
  await expect(page.locator('#itemDialog')).toHaveJSProperty('open', false);
}

/** Click Export and return the downloaded JSON (parsed) with its raw text and the suggested file name. */
export async function exportJson(page) {
  const [download] = await Promise.all([page.waitForEvent('download'), press(page, '#exportBtn')]);
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const c of stream) chunks.push(c);
  const text = Buffer.concat(chunks).toString('utf8');
  return { name: download.suggestedFilename(), text, json: JSON.parse(text) };
}

/** The `type` of the Blob inside each file record (a record's own `type` field can differ), as { id: blobType }. */
export async function blobTypes(page) {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('masterProcrastinator', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const all = open.result.transaction('files').objectStore('files').getAll();
          all.onsuccess = () => {
            open.result.close();
            resolve(Object.fromEntries(all.result.map((r) => [r.id, r.blob.type])));
          };
          all.onerror = () => reject(all.error);
        };
      }),
  );
}

/** classic's in-memory task list (`state.tasks`), as plain JSON. */
export const memoryTasks = (page) => page.evaluate(() => JSON.parse(JSON.stringify(state.tasks)));
