// v1.1.2 (brief item 3): classic's `storage` listener. It acts only on the keys classic owns: hw.tasks and hw.tasksSeal (the
// seal check, then adopt the stored list), the two theme keys (refresh the custom themes and the tiles, apply the stored active
// theme, never write), and an event with no key (another tab cleared storage: both). Every other key is ignored. While the item
// dialog has unsaved input nothing is adopted until it closes (Save, Cancel, the cross and Esc); with no unsaved input the list is
// adopted at once without touching the dialog or its previews. A drag in progress is a UI draft: the adopted list updates
// state.tasks and its draw waits for dragend, and so does the Put back question.
//
// Two pages in one context share localStorage. `listenStorage` (store-support.js) records the keys of the storage events of a
// page after classic's own listener has run, so `heardKey` is a signal that classic has handled that event (no fixed wait).

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import {
  PNG_1X1, answer, bootA, cardOf, endDrag, heardKey, listenStorage, memoryTitles, openClassic, openLive1, plainOriginPage, settledOnStored,
  PUT_BACK, renameIn, seedSealed, spiedWrites, spyWrites, startDrag, storedRaw, storedTasks, storedTitles, tap, task,
  waitForLoaded, writeKey,
} from './store-support.js';

guard(); // both pages are in the test's context

const THREE = () => [task('t_y1alpha', 'Alpha'), task('t_y1beta', 'Beta'), task('t_y1gamma', 'Gamma')];
const todoTitles = (page) => page.locator('#todoList .todo-item .title');

/** Tab B (classic 1.1, not held stale) renames a task, and tab A has heard the write. */
async function bRenames(page, b, from, to) {
  await listenStorage(page);
  await renameIn(b, from, to);
  await settledOnStored(page);
}

test.describe('the item dialog with unsaved input holds adoption back', () => {
  async function openWithTypedTitle(page) {
    await tap(cardOf(page, 'Alpha').locator('.edit-btn'));
    await expect(page.locator('#itemDialog')).toBeVisible();
    await page.fill('#titleInput', 'Alpha typed');
  }

  test('another tab\'s write is recorded but not adopted while the dialog has unsaved input; Cancel then adopts it', async ({ page, context }) => {
    await bootA(page, THREE());
    const b = await openClassic(context);
    await openWithTypedTitle(page);
    await bRenames(page, b, 'Beta', 'Beta from B');
    expect(await memoryTitles(page)).toEqual(['Alpha', 'Beta', 'Gamma']); // not adopted
    await expect(todoTitles(page)).toHaveText(['Alpha', 'Beta', 'Gamma']);
    await expect(page.locator('#titleInput')).toHaveValue('Alpha typed'); // the dialog is untouched

    await tap(page.locator('#cancelItemBtn'));
    await expect(page.locator('#itemDialog')).toBeHidden();
    await expect(todoTitles(page)).toHaveText(['Alpha', 'Beta from B', 'Gamma']); // applied when the dialog closed
    expect(await memoryTitles(page)).toEqual(['Alpha', 'Beta from B', 'Gamma']);
  });

  test('Esc closes the dialog (it has no handler of its own) and the held change applies', async ({ page, context }) => {
    await bootA(page, THREE());
    const b = await openClassic(context);
    await openWithTypedTitle(page);
    await bRenames(page, b, 'Beta', 'Beta from B');
    await expect(todoTitles(page)).toHaveText(['Alpha', 'Beta', 'Gamma']);
    await page.keyboard.press('Escape');
    await expect(page.locator('#itemDialog')).toBeHidden();
    await expect(todoTitles(page)).toHaveText(['Alpha', 'Beta from B', 'Gamma']);
  });

  test('the dialog\'s cross applies it too', async ({ page, context }) => {
    await bootA(page, THREE());
    const b = await openClassic(context);
    await openWithTypedTitle(page);
    await bRenames(page, b, 'Beta', 'Beta from B');
    await expect(todoTitles(page)).toHaveText(['Alpha', 'Beta', 'Gamma']);
    await tap(page.locator('#closeDialogBtn'));
    await expect(page.locator('#itemDialog')).toBeHidden();
    await expect(todoTitles(page)).toHaveText(['Alpha', 'Beta from B', 'Gamma']);
  });

  test('Save writes onto the stored list, so the other tab\'s edit is not lost, and the tab shows both', async ({ page, context }) => {
    await bootA(page, THREE());
    const b = await openClassic(context);
    await openWithTypedTitle(page);
    await bRenames(page, b, 'Beta', 'Beta from B');
    await tap(page.locator('#saveItemBtn'));
    await expect(page.locator('#itemDialog')).toBeHidden();
    await expect(todoTitles(page)).toHaveText(['Alpha typed', 'Beta from B', 'Gamma']);
    expect(await storedTitles(page)).toEqual(['Alpha typed', 'Beta from B', 'Gamma']);
  });

  test('Put back after a deferred adoption: tab A holds B\'s edit unadopted behind its dialog, 1.0 writes its stale list, and A asks only after the dialog closes, showing the last sealed list first, and its Put back keeps B\'s edit', async ({ page, context }) => {
    // confirm is replaced in tab A by a recorder that notes what the list shows at the moment of the question (a real prompt
    // would block the page, so nothing could be read from outside), and answers OK
    await page.addInitScript(() => {
      window.__confirms = [];
      window.confirm = (message) => {
        window.__confirms.push({ message, titles: [...document.querySelectorAll('#todoList .todo-item .title')].map((e) => e.textContent) });
        return true;
      };
    });
    await bootA(page, THREE());
    const old = await openLive1(context); // classic 1.0 holds the original list in memory
    // classic 1.1, held stale on purpose: it must not hear 1.0's write, or it would run its own Put back question (no handler: dismissed)
    // and reseal 1.0's list, which is not what this test is about
    const b = await openClassic(context, { stale: true });
    await openWithTypedTitle(page); // unsaved input: the dialog holds adoption back
    await bRenames(page, b, 'Beta', 'Beta from B'); // A records B's list as its last sealed list, and does not adopt it
    expect(await memoryTitles(page)).toEqual(['Alpha', 'Beta', 'Gamma']);
    const sealed = await storedRaw(page); // B's list: the last sealed list of A
    expect(sealed).toContain('Beta from B');

    await old.locator('#searchInput').fill('a'); // classic 1.0 writes its stale list (it doesn't know B's edit), unsealed
    await expect.poll(async () => (await storedRaw(page)) !== sealed).toBe(true);
    await page.waitForTimeout(600); // longer than the 250 ms re-read: the question must still be waiting for the dialog
    expect(await page.evaluate(() => window.__confirms)).toEqual([]);
    await expect(page.locator('#titleInput')).toHaveValue('Alpha typed'); // the dialog is untouched

    await tap(page.locator('#cancelItemBtn')); // only now does A ask
    await expect(page.locator('#itemDialog')).toBeHidden();
    await expect.poll(() => page.evaluate(() => window.__confirms.length)).toBe(1);
    const [asked] = await page.evaluate(() => window.__confirms);
    expect(asked.message).toMatch(PUT_BACK);
    expect(asked.titles).toEqual(['Alpha', 'Beta from B', 'Gamma']); // the last sealed list, with B's edit, shown before the question
    await expect.poll(() => storedRaw(page)).toBe(sealed); // OK: B's edit is back in storage, byte for byte
    await expect(todoTitles(page)).toHaveText(['Alpha', 'Beta from B', 'Gamma']);
    expect(await page.evaluate(() => window.__confirms.length)).toBe(1); // no second question
  });

  test('a seal mismatch while a Save waits for the dialog does not wait for the dialog it is itself closing: the Put back question comes, and the Save applies after it', async ({ page, context }) => {
    await bootA(page, THREE());
    const old = await openLive1(context); // holds the original list
    const dialogs = answer(page, true);
    await renameIn(page, 'Beta', 'Beta edited'); // the tab's last sealed list has this edit; 1.0 doesn't know it
    await openWithTypedTitle(page);
    await listenStorage(page);
    // classic 1.0 writes its stale list (unsealed): the seal no longer matches, and the question waits for the dialog
    await old.locator('#searchInput').fill('a');
    await heardKey(page, 'hw.tasks');
    await page.waitForTimeout(500); // longer than the 250 ms re-read
    expect(dialogs).toEqual([]);
    await tap(page.locator('#saveItemBtn'));
    await expect.poll(() => dialogs.length).toBe(1);
    expect(dialogs[0].message).toMatch(PUT_BACK);
    await expect(page.locator('#itemDialog')).toBeHidden();
    // Put back wrote the last sealed list (Beta edited), then the Save patched it
    await expect.poll(() => storedTitles(page)).toEqual(['Alpha typed', 'Beta edited', 'Gamma']);
  });
});

test.describe('with no unsaved input the list is adopted at once and the dialog is not touched', () => {
  test('the dialog keeps its values and its preview (the preview\'s object URL is not revoked by the render)', async ({ page, context }) => {
    const list = [
      task('t_y2img', 'With image', { attachments: [{ id: 'f_y2img', name: 'one.png', type: 'image/png' }] }),
      task('t_y2other', 'Other'),
    ];
    await seedSealed(page, list, { files: [{ id: 'f_y2img', name: 'one.png', type: 'image/png', base64: PNG_1X1 }] });
    await page.goto(CLASSIC_URL);
    await waitForLoaded(page);
    const b = await openClassic(context);
    await tap(cardOf(page, 'With image').locator('.edit-btn'));
    await expect(page.locator('#itemDialog')).toBeVisible();
    const preview = page.locator('#attachmentPreview img');
    await expect(preview).toHaveCount(1);
    const url = await preview.getAttribute('src');
    expect(url).toMatch(/^blob:/);

    await bRenames(page, b, 'Other', 'Other from B');
    await expect(todoTitles(page)).toHaveText(['With image', 'Other from B']); // adopted at once, with the dialog open
    await expect(page.locator('#itemDialog')).toBeVisible();
    await expect(page.locator('#titleInput')).toHaveValue('With image');
    // the dialog's preview is the same image and its object URL still loads (a render used to revoke every URL, the dialog's too)
    await expect(preview).toHaveAttribute('src', url);
    const loads = await page.evaluate((u) => new Promise((resolve) => {
      const probe = new Image();
      probe.onload = () => resolve(true);
      probe.onerror = () => resolve(false);
      probe.src = u;
    }), url);
    expect(loads).toBe(true);
  });

  test('a task whose stored values the form cannot hold (a hostile color, CRLF) opened in tab A and changed in tab B: the form normalising them is no unsaved input, so it is adopted at once', async ({ page, context }) => {
    const hostile = 'red; background: url(javascript:window.__pwned=1)';
    const list = [task('t_y2host', 'Hostile color', { color: hostile, description: 'a\r\nb', due: 'not a date' }), task('t_y2beta', 'Beta')];
    await bootA(page, list);
    const b = await openClassic(context);
    await tap(cardOf(page, 'Hostile color').locator('.edit-btn'));
    await expect(page.locator('#itemDialog')).toBeVisible();
    await expect(page.locator('#colorInput')).toHaveValue('#000000'); // the input turned the invalid color into black
    await bRenames(page, b, 'Beta', 'Beta from B');
    await expect(todoTitles(page)).toHaveText(['Hostile color', 'Beta from B']); // adopted although the dialog is open
    await tap(page.locator('#saveItemBtn'));
    await expect(page.locator('#itemDialog')).toBeHidden();
    expect((await storedTasks(page))[0]).toEqual(list[0]); // nothing of the form was written into the task
  });

  test('a task opened in tab A and changed in tab B: adopted at once, and a Save with no edits writes nothing', async ({ page, context }) => {
    await bootA(page, THREE());
    const b = await openClassic(context);
    await tap(cardOf(page, 'Alpha').locator('.edit-btn'));
    await expect(page.locator('#itemDialog')).toBeVisible();
    await bRenames(page, b, 'Alpha', 'Alpha from B');
    await expect(todoTitles(page)).toHaveText(['Alpha from B', 'Beta', 'Gamma']);
    await expect(page.locator('#titleInput')).toHaveValue('Alpha'); // the dialog keeps the values it opened with
    const before = await storedRaw(page);
    await tap(page.locator('#saveItemBtn'));
    await expect(page.locator('#itemDialog')).toBeHidden();
    expect(await storedRaw(page)).toBe(before); // nothing was changed by the user, so nothing is written (the other tab's title stays)
    expect(await storedTitles(page)).toEqual(['Alpha from B', 'Beta', 'Gamma']);
  });
});

test.describe('a drag in progress is a UI draft', () => {
  test('an adopted list updates the tab\'s list at once, and is drawn once at dragend', async ({ page, context }) => {
    await bootA(page, THREE());
    const b = await openClassic(context);
    const dataTransfer = await startDrag(page, 'Alpha');
    await bRenames(page, b, 'Gamma', 'Gamma from B');
    expect(await memoryTitles(page)).toEqual(['Alpha', 'Beta', 'Gamma from B']); // adopted in memory
    await expect(todoTitles(page)).toHaveText(['Alpha', 'Beta', 'Gamma']); // not drawn: the dragged card stays where it is
    await expect(page.locator('.todo-item.dragging')).toHaveCount(1);
    await endDrag(page, 'Alpha', dataTransfer);
    await expect(todoTitles(page)).toHaveText(['Alpha', 'Beta', 'Gamma from B']); // one render at dragend
    await expect(page.locator('.todo-item.dragging')).toHaveCount(0);
  });

  test('the drop still lands, by id, in the adopted list', async ({ page, context }) => {
    await bootA(page, THREE());
    const b = await openClassic(context);
    const dataTransfer = await startDrag(page, 'Alpha');
    await bRenames(page, b, 'Gamma', 'Gamma from B');
    // drop at the bottom of the list: Alpha goes to the end
    const list = page.locator('#todoList');
    const box = await list.boundingBox();
    await list.dispatchEvent('dragover', { dataTransfer, clientY: box.y + box.height - 2 });
    await list.dispatchEvent('drop', { dataTransfer, clientY: box.y + box.height - 2 });
    await expect.poll(() => storedTitles(page)).toEqual(['Beta', 'Gamma from B', 'Alpha']);
    expect((await storedTasks(page)).map((t) => t.id)).toEqual(['t_y1beta', 't_y1gamma', 't_y1alpha']);
    await endDrag(page, 'Alpha', dataTransfer);
    await expect(todoTitles(page)).toHaveText(['Beta', 'Gamma from B', 'Alpha']);
  });

  test('the Put back question waits for dragend, and shows the last sealed list first', async ({ page, context }) => {
    await bootA(page, THREE());
    const old = await openLive1(context); // holds the original list
    const dialogs = answer(page, true);
    await renameIn(page, 'Alpha', 'Alpha edited'); // A's last sealed list now has the edit
    const sealed = await storedRaw(page);
    const dataTransfer = await startDrag(page, 'Beta');
    await old.locator('#searchInput').fill('a'); // 1.0 writes its stale list, unsealed
    await expect.poll(async () => (await storedRaw(page)) !== sealed).toBe(true);
    await page.waitForTimeout(600); // longer than the 250 ms re-read: the question must still be waiting
    expect(dialogs).toEqual([]);
    await endDrag(page, 'Beta', dataTransfer);
    await expect.poll(() => dialogs.length).toBe(1);
    expect(dialogs[0].message).toMatch(PUT_BACK);
    await expect.poll(() => storedRaw(page)).toBe(sealed); // OK: the last sealed list is back
  });
});

test.describe('the theme keys and the keys classic does not own', () => {
  const theme = (id, name, bg) => ({
    id, name, description: 'from another tab',
    vars: { '--bg': bg, '--surface': '#202020', '--surface-2': '#181818', '--text': '#f0f0f0', '--primary': '#aa00aa', '--accent': '#00aaaa' },
    particles: { h: 200, s: 1, l: 0.5, opacity: 0.4 },
  });
  const bgOf = (page) => page.evaluate(() => document.documentElement.style.getPropertyValue('--bg'));

  test('another tab\'s custom theme shows as a tile and its active id is applied; nothing is written; an unknown id shows Midnight without writing', async ({ page, context }) => {
    await bootA(page, THREE());
    const other = await plainOriginPage(context);
    await listenStorage(page);
    await spyWrites(page);
    const themes = JSON.stringify([theme('custom_y_one', 'From B', '#123456')]);
    await writeKey(other, 'hw.mp_custom_themes_v1', themes);
    await heardKey(page, 'hw.mp_custom_themes_v1');
    await expect(page.locator('#theme-presets .theme-tile', { hasText: 'From B' })).toHaveCount(1);
    await writeKey(other, 'hw.mp_active_theme_v1', 'custom_y_one');
    await heardKey(page, 'hw.mp_active_theme_v1');
    expect(await bgOf(page)).toBe('#123456');
    await expect(page.locator('#theme-presets .theme-tile.active')).toHaveAttribute('data-theme-id', 'custom_y_one');

    // an id that no theme has: Midnight is shown, and the stored value stays as it is
    const midnightBg = await page.evaluate(() => PRESET_THEMES.find((t) => t.id === 'midnight').vars['--bg']);
    await writeKey(other, 'hw.mp_active_theme_v1', 'custom_y_gone');
    await expect.poll(() => bgOf(page)).toBe(midnightBg);
    expect(await spiedWrites(page)).toEqual([]); // the tab wrote nothing
    expect(await storedRaw(page, 'hw.mp_active_theme_v1')).toBe('custom_y_gone');
    expect(await storedRaw(page, 'hw.mp_custom_themes_v1')).toBe(themes);
  });

  test('a theme deleted in another tab leaves the tab\'s tiles', async ({ page, context }) => {
    const themes = JSON.stringify([theme('custom_y_two', 'Soon gone', '#223344')]);
    await seedSealed(page, THREE(), { local: { 'hw.mp_custom_themes_v1': themes } });
    await page.goto(CLASSIC_URL);
    await waitForLoaded(page);
    await expect(page.locator('#theme-presets .theme-tile', { hasText: 'Soon gone' })).toHaveCount(1);
    const other = await plainOriginPage(context);
    await listenStorage(page);
    await writeKey(other, 'hw.mp_custom_themes_v1', '[]');
    await heardKey(page, 'hw.mp_custom_themes_v1');
    await expect(page.locator('#theme-presets .theme-tile', { hasText: 'Soon gone' })).toHaveCount(0);
  });

  test('an event with no key (another tab cleared storage) is handled like both: an empty list and Midnight, and the tab writes nothing', async ({ page, context }) => {
    await seedSealed(page, THREE(), { local: { 'hw.mp_custom_themes_v1': JSON.stringify([theme('custom_y_three', 'Cleared', '#334455')]), 'hw.mp_active_theme_v1': 'custom_y_three' } });
    await page.goto(CLASSIC_URL);
    await waitForLoaded(page);
    expect(await bgOf(page)).toBe('#334455');
    const other = await plainOriginPage(context);
    await listenStorage(page);
    await spyWrites(page);
    await other.evaluate(() => localStorage.clear());
    await heardKey(page, null);
    await expect(page.locator('#todoList .todo-item')).toHaveCount(0);
    const midnightBg = await page.evaluate(() => PRESET_THEMES.find((t) => t.id === 'midnight').vars['--bg']);
    await expect.poll(() => bgOf(page)).toBe(midnightBg);
    await expect(page.locator('#theme-presets .theme-tile', { hasText: 'Cleared' })).toHaveCount(0);
    expect(await spiedWrites(page)).toEqual([]);
    expect(await page.evaluate(() => localStorage.length)).toBe(0);
  });

  test('every other key is ignored: a settings key written by another tab changes nothing in this one until the next load', async ({ page, context }) => {
    await bootA(page, THREE());
    const other = await plainOriginPage(context);
    await listenStorage(page);
    await spyWrites(page);
    await writeKey(other, 'hw.sort', 'title');
    await writeKey(other, 'hw.particles', '0');
    await writeKey(other, 'hw.particlesCount', '1234');
    await heardKey(page, 'hw.particlesCount');
    expect(await page.evaluate(() => [state.sort, state.particles])).toEqual(['manual', true]);
    expect(await spiedWrites(page)).toEqual([]);
    await expect(todoTitles(page)).toHaveText(['Alpha', 'Beta', 'Gamma']);
  });
});
