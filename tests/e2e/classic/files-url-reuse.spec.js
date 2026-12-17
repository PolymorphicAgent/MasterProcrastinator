// I1 (v1.1.4, item 24): one object URL per stored file and type across draws. Before it, every render() revoked every list URL and each
// card made a new typed copy and URL of its file, so every shown image was fetched and decoded again after each commit, adopted
// `storage` event, filter keystroke, sort change, return to the tab, cancelled drag, 20-minute tick and load. Now `listObjectURL` keeps one
// URL per file id and type in `_listURLs`, and render() revokes at its end the URLs of the files that no drawn card reads.
//
// An init script (files-view-support.js) records URL.createObjectURL and URL.revokeObjectURL and counts the `get` requests on the `files`
// store. The checks are about URLs: how many are made, which are revoked, and that after every draw the live ones are the shown ones.
// The reads stay (each card reads its record on every draw: the existence check), so every draw still makes two reads per card.
//
// Pages here have no WebGL (store-support.js: noWebGL), as in every spec that opens two pages.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { characterize } from '../../helpers/characterize.js';
import { seed } from '../../helpers/seed.js';
import { KNOWN, png, task } from './files-support.js';
import { createdURLs, getCounts, liveURLs, shownURLs, watchFiles } from './files-view-support.js';
import { answer, cardOf, noWebGL, openClassic, waitForLoaded } from './store-support.js';

guard();

const PNG_A = png(8, 8, [0, 128, 255]).toString('base64');
const PNG_B = png(8, 8, [255, 128, 0]).toString('base64');
const PNG_C = png(8, 8, [0, 255, 0]).toString('base64');
const HTML = '<!doctype html><title>x</title><p>hello</p>';

const FILES = [
  { id: 'f_ura', name: 'a.png', type: 'image/png', base64: PNG_A },
  { id: 'f_urb', name: 'b.png', type: 'image/png', base64: PNG_B },
  { id: 'f_urh', name: 'page.html', type: 'text/html', text: HTML },
];

// One and Two share every file (Two is a duplicate of One); Three has files of its own. Each card has an icon, and so does each pill.
const pngRef = { id: 'f_ura', name: 'a.png', type: 'image/png' };
const htmlRef = { id: 'f_urh', name: 'page.html', type: 'text/html' };
const TASKS = [
  task('t_one', 'One', { iconId: 'f_ura', attachments: [pngRef, htmlRef] }),
  task('t_two', 'Two', { iconId: 'f_ura', attachments: [pngRef, htmlRef] }),
  task('t_three', 'Three', { iconId: 'f_urb', attachments: [{ id: 'f_urb', name: 'b.png', type: 'image/png' }] }),
];
const READS_PER_DRAW = 3 + 5; // three icons, five pills

async function open(page, base, { tasks = TASKS, files = FILES } = {}) {
  await noWebGL(page);
  await seed(page, { local: { ...KNOWN, 'hw.tasks': tasks }, files });
  await watchFiles(page);
  await page.goto(base);
  await waitForLoaded(page);
  await settled(page);
}

/** Every read that the draws made is delivered and the continuations that waited for them have run: the page is at rest. */
async function settled(page) {
  await expect.poll(async () => { const c = await getCounts(page); return c.delivered === c.requested && c.held === 0; }).toBe(true);
  await page.evaluate(async () => { for (let i = 0; i < 200; i++) await Promise.resolve(); });
}

/** What the cards show of their files: icon srcs, pill hrefs and pill thumbnails, in document order. */
const snapshot = (page) => page.evaluate(() => ({
  icons: [...document.querySelectorAll('#todoList .todo-item .icon')].map((i) => i.getAttribute('src')),
  hrefs: [...document.querySelectorAll('#todoList .attachment-pill')].map((a) => a.getAttribute('href')),
  thumbs: [...document.querySelectorAll('#todoList .attachment-pill img')].map((i) => i.getAttribute('src')),
}));

/** The blob: URLs that the cards of the two lists show (the item dialog's previews stay in the page after it closes, with revoked URLs). */
const listShown = (page) => page.evaluate(() => {
  const out = new Set();
  for (const el of document.querySelectorAll('#todoList img, #completedList img')) if ((el.getAttribute('src') || '').startsWith('blob:')) out.add(el.getAttribute('src'));
  for (const el of document.querySelectorAll('#todoList a, #completedList a')) if ((el.getAttribute('href') || '').startsWith('blob:')) out.add(el.getAttribute('href'));
  return [...out];
});

/** After a draw that completed, the live list URLs are the shown ones. */
const liveEqualsShown = async (page) => expect.poll(async () => [...(await liveURLs(page))].sort()).toEqual((await listShown(page)).sort());

characterize((base) => {
  test('item 24: three render() calls and a sort change to the same value make no URL and revoke none; each draw still reads every file', async ({ page }) => {
    await open(page, base);
    const first = await snapshot(page);
    for (const src of first.icons) expect(src).toMatch(/^blob:/);
    for (const href of first.hrefs) expect(href).toMatch(/^blob:/);
    const created = await createdURLs(page);
    const revoked = () => page.evaluate(() => window.__urls.revoked.length);
    expect(await revoked()).toBe(0);
    const requested = (await getCounts(page)).requested;

    await page.evaluate(() => { render(); render(); render(); });
    await page.evaluate(() => { els.sortSelect.dispatchEvent(new Event('change', { bubbles: true })); }); // the same value: a draw, no write
    await expect.poll(() => snapshot(page)).toEqual(first); // the new cards have the old strings
    await settled(page);

    expect((await createdURLs(page)).length).toBe(created.length);
    expect(await revoked()).toBe(0);
    expect((await getCounts(page)).requested - requested).toBe(4 * READS_PER_DRAW); // the reads stay: four draws
    await liveEqualsShown(page);
  });

  test('item 24: two cards of one file, and an icon and a pill of one PNG, share one image/png URL; an HTML-labelled file has one octet-stream URL that no <img> has', async ({ page }) => {
    await open(page, base);
    const snap = await snapshot(page);
    const created = await createdURLs(page);
    const typeOf = (url) => created.find((c) => c.url === url)?.type;
    // One's icon, One's PNG pill, Two's icon and Two's PNG pill: one URL
    const pngURL = snap.icons[0];
    expect([snap.icons[1], snap.hrefs[0], snap.hrefs[2]]).toEqual([pngURL, pngURL, pngURL]);
    expect(snap.thumbs[0]).toBe(pngURL); // and the PNG pill's thumbnail
    expect(typeOf(pngURL)).toBe('image/png');
    expect(created.filter((c) => c.type === 'image/png')).toHaveLength(2); // the PNG of One and Two, and Three's other PNG
    // the HTML file: both pills, one octet-stream URL, and no <img> has it
    expect(snap.hrefs[1]).toBe(snap.hrefs[3]);
    expect(typeOf(snap.hrefs[1])).toBe('application/octet-stream');
    expect(created.filter((c) => c.type === 'application/octet-stream')).toHaveLength(1);
    expect(await page.evaluate((u) => [...document.querySelectorAll('img')].some((i) => i.getAttribute('src') === u), snap.hrefs[1])).toBe(false);
    expect(created).toHaveLength(3);
  });

  test('item 24: after a delete, Clear completed and a pill cross the live URLs are the shown ones; a file a duplicate keeps stays', async ({ page }) => {
    await open(page, base, { tasks: [...TASKS, task('t_done', 'Done', { completed: true, iconId: 'f_urc', attachments: [{ id: 'f_urc', name: 'c.png', type: 'image/png' }] })], files: [...FILES, { id: 'f_urc', name: 'c.png', type: 'image/png', base64: PNG_C }] });
    answer(page, true);
    const doneIcon = page.locator('#completedList .icon');
    await expect(doneIcon).toHaveAttribute('src', /^blob:/);
    const doneURL = await doneIcon.getAttribute('src');
    const snap = await snapshot(page);
    expect(await liveURLs(page)).toHaveLength(4); // PNG A, HTML, PNG B, PNG C
    await liveEqualsShown(page);

    // Clear completed: the completed task's files have no card any more
    await page.locator('#clearCompletedBtn').click();
    await expect(page.locator('#completedList .todo-item')).toHaveCount(0);
    await liveEqualsShown(page);
    expect(await liveURLs(page)).not.toContain(doneURL);
    expect(await liveURLs(page)).toHaveLength(3);

    // the cross of Two's HTML pill: One still shows the file, so its URL stays live and One's pill keeps its href
    await cardOf(page, 'Two').locator('.remove-attachment-btn').nth(1).click();
    await expect(cardOf(page, 'Two').locator('.attachment-pill')).toHaveCount(1);
    await settled(page);
    await liveEqualsShown(page);
    await expect(cardOf(page, 'One').locator('.attachment-pill').nth(1)).toHaveAttribute('href', snap.hrefs[1]);

    // deleting Two (the original of the duplicate's files here) keeps the URLs that One shares
    await cardOf(page, 'Two').locator('.delete-btn').click();
    await expect(page.locator('#todoList .todo-item')).toHaveCount(2);
    await settled(page);
    await liveEqualsShown(page);
    await expect(cardOf(page, 'One').locator('.icon')).toHaveAttribute('src', snap.icons[0]);
    expect(await liveURLs(page)).toContain(snap.hrefs[1]);

    // the cross of One's HTML pill takes the last card that shows it: its URL is revoked
    await cardOf(page, 'One').locator('.remove-attachment-btn').nth(1).click();
    await expect(cardOf(page, 'One').locator('.attachment-pill')).toHaveCount(1);
    await settled(page);
    await liveEqualsShown(page);
    expect(await liveURLs(page)).not.toContain(snap.hrefs[1]);

    // deleting One revokes the PNG A's URL, Three's stays
    await cardOf(page, 'One').locator('.delete-btn').click();
    await expect(page.locator('#todoList .todo-item')).toHaveCount(1);
    await settled(page);
    await liveEqualsShown(page);
    expect(await liveURLs(page)).toEqual([snap.icons[2]]);
  });

  test('item 24: a list adopted from another tab revokes the URLs of the cards it dropped, and keeps the others', async ({ page, context }) => {
    await open(page, base);
    const snap = await snapshot(page);
    const b = await openClassic(context, { base });
    answer(b, true);
    await cardOf(b, 'Two').locator('.delete-btn').click();
    await expect(cardOf(page, 'Two')).toHaveCount(0); // adopted by tab A
    await settled(page);
    await liveEqualsShown(page);
    await expect(cardOf(page, 'One').locator('.icon')).toHaveAttribute('src', snap.icons[0]); // One's URLs were kept
    await cardOf(b, 'Three').locator('.delete-btn').click();
    await expect(cardOf(page, 'Three')).toHaveCount(0);
    await settled(page);
    await liveEqualsShown(page);
    expect(await liveURLs(page)).not.toContain(snap.icons[2]);
  });

  test('item 24: a filter that hides a card revokes its URL and keeps the shown card\'s; clearing it gives the hidden card a new URL and the other its old one', async ({ page }) => {
    await open(page, base, { tasks: [TASKS[0], TASKS[2]] });
    const before = await snapshot(page);
    const [oneURL, threeURL] = before.icons; // One's icon, Three's icon
    expect(before.icons).toHaveLength(2);
    await page.locator('#searchInput').fill('One');
    await expect(page.locator('#todoList .todo-item')).toHaveCount(1);
    await settled(page);
    await liveEqualsShown(page);
    expect(await liveURLs(page)).not.toContain(threeURL);
    expect(await liveURLs(page)).toContain(oneURL);
    await page.locator('#searchInput').fill('');
    await expect(page.locator('#todoList .todo-item')).toHaveCount(2);
    await expect(page.locator('#todoList .todo-item .icon').nth(1)).toHaveAttribute('src', /^blob:/);
    await settled(page);
    const after = await snapshot(page);
    expect(after.icons[0]).toBe(oneURL);
    expect(after.icons[1]).not.toBe(threeURL); // a card the filter shows again gets a new URL
    await liveEqualsShown(page);
  });

  test('item 24: a new icon saved through Edit: the old URL stays live while the dialog is open and is revoked after Save', async ({ page }) => {
    await open(page, base, { tasks: [task('t_three', 'Three', { iconId: 'f_urb' })] }); // no pill shows the old icon's file
    const oldURL = (await snapshot(page)).icons[0];
    await cardOf(page, 'Three').locator('.edit-btn').click();
    await expect(page.locator('#itemDialog')).toHaveJSProperty('open', true);
    await page.locator('#iconInput').setInputFiles({ name: 'c.png', mimeType: 'image/png', buffer: Buffer.from(PNG_C, 'base64') });
    await expect(page.locator('#itemDialog')).toHaveJSProperty('open', true);
    expect(await liveURLs(page)).toContain(oldURL); // the list isn't drawn again while the dialog is open
    await page.locator('#saveItemBtn').click();
    await expect(page.locator('#itemDialog')).toHaveJSProperty('open', false);
    await expect(cardOf(page, 'Three').locator('.icon')).toHaveAttribute('src', /^blob:/);
    await expect.poll(async () => (await snapshot(page)).icons[0]).not.toBe(oldURL);
    await settled(page);
    await liveEqualsShown(page);
    expect(await liveURLs(page)).not.toContain(oldURL);
  });

  test('item 24: the dialog\'s URLs are its own: they differ from the list\'s, a render() with the dialog open revokes neither, and Cancel revokes the dialog\'s only', async ({ page }) => {
    await open(page, base, { tasks: [TASKS[0]] });
    const listURLs = await liveURLs(page);
    expect(listURLs).toHaveLength(2); // the PNG and the HTML file
    await cardOf(page, 'One').locator('.edit-btn').click();
    await expect(page.locator('#itemDialog')).toHaveJSProperty('open', true);
    const previews = page.locator('#attachmentPreview img');
    await expect(previews).toHaveCount(3); // the icon card and two attachment cards
    await expect.poll(() => previews.evaluateAll((imgs) => imgs.filter((i) => i.getAttribute('src').startsWith('blob:')).length)).toBe(2); // the icon and the PNG
    const dialogURLs = (await shownURLs(page)).filter((u) => !listURLs.includes(u));
    expect(dialogURLs).toHaveLength(2); // the dialog makes its own typed URL for the icon card and for the PNG card: neither is the list's
    const all = await liveURLs(page);
    await page.evaluate(() => render()); // a draw with the dialog open
    await settled(page);
    expect(await liveURLs(page)).toEqual(expect.arrayContaining(all));
    await page.locator('#cancelItemBtn').click();
    await expect(page.locator('#itemDialog')).toHaveJSProperty('open', false);
    await liveEqualsShown(page); // the dialog's are revoked, the list's are all still there
    for (const u of listURLs) expect(await liveURLs(page)).toContain(u);
  });

  test('item 24: a record deleted after the first draw draws as dangling at the next render(): no src, no href, the placeholder thumbnail', async ({ page }) => {
    await open(page, base, { tasks: [TASKS[0]] });
    const before = await snapshot(page);
    expect(before.icons[0]).toMatch(/^blob:/);
    await page.evaluate(() => new Promise((resolve, reject) => {
      const open = indexedDB.open('masterProcrastinator', 1);
      open.onsuccess = () => {
        const tx = open.result.transaction('files', 'readwrite');
        tx.objectStore('files').delete('f_ura');
        tx.oncomplete = () => { open.result.close(); resolve(); };
        tx.onabort = () => reject(tx.error);
      };
    }));
    await page.evaluate(() => render());
    await settled(page);
    const placeholder = await page.evaluate(() => FILE_PLACEHOLDER_SVG);
    const after = await snapshot(page);
    expect(after.icons[0]).toBe(''); // the read is the existence check: nothing is shown for a record that is gone
    expect(after.hrefs[0]).toBeNull();
    expect(after.thumbs[0]).toBe(placeholder);
    expect(after.hrefs[1]).toMatch(/^blob:/); // the HTML file is still there
  });

  test('item 24: a draw that throws midway leaves every shown URL live and loadable, and the next draw has live equal to shown', async ({ page }) => {
    await open(page, base, { tasks: [TASKS[0], { ...TASKS[1], description: 'boom' }, TASKS[2]] });
    const before = await snapshot(page);
    expect(before.icons[2]).toMatch(/^blob:/); // Three's own file has a URL before the draw that never reaches Three's card
    expect(await liveURLs(page)).toContain(before.icons[2]);
    // the wrapper removes itself only when it throws (DC-1: it used to go on the first call, One's card, and render() never threw)
    const threw = await page.evaluate(() => {
      const real = window.renderDescription;
      window.renderDescription = function (text) {
        if (text === 'boom') {
          window.renderDescription = real;
          throw new Error('planted draw error');
        }
        return real.call(this, text);
      };
      let thrown = false;
      try { render(); } catch (err) { thrown = err.message === 'planted draw error'; }
      window.renderDescription = real;
      return thrown;
    });
    expect(threw).toBe(true); // the planted error came out of render()
    await settled(page);
    const urls = await shownURLs(page);
    expect(urls.length).toBeGreaterThan(0); // One's card was drawn before the throw
    const live = await liveURLs(page);
    for (const u of urls) expect(live).toContain(u);
    // the try/finally in render(): the sweep ran against the ids recorded so far, so the file that only the unreached card reads is revoked
    expect(live).not.toContain(before.icons[2]);
    expect(await page.evaluate((u) => window.__urls.revoked.includes(u), before.icons[2])).toBe(true);
    expect(await page.evaluate(async (u) => { const img = new Image(); img.src = u; await img.decode(); return img.naturalWidth; }, before.icons[0])).toBe(8);
    await page.evaluate(() => render()); // no throw this time
    await expect(page.locator('#todoList .todo-item')).toHaveCount(3);
    await settled(page);
    await liveEqualsShown(page);
    expect((await snapshot(page)).icons.slice(0, 2)).toEqual(before.icons.slice(0, 2)); // the files that stayed in use keep their URL
  });
});
